// Capa 2 · API Pública para Agentes de IA Externos (UCP + servidor MCP JSON-RPC 2.0 · ACTPRD §4 & §9).
// Expone las 7 operaciones estándar sobre el mismo Núcleo de Kuota que la app y la tienda web:
//   1. store.describe
//   2. catalog.search
//   3. cart.quote
//   4. order.create
//   5. order.payment
//   6. order.status
//   7. order.cancel
import { Router, type Request } from 'express';
import { db } from '../db/database.js';
import { randomId, randomToken, sha256Hex } from '../security/crypto.js';
import { rateLimit } from '../security/guards.js';
import { fail, headerString } from '../security/http.js';
import { nowIso } from '../security/time.js';
import {
  buildPay360Instructions,
  createAgenticOrder,
  describeStorePublic,
  formatOrderRow,
  getEnrichedStoreCatalog,
  getLiveStoreBySlug,
  quoteStoreCart,
  transitionAgenticOrder,
  type DeliveryType
} from '../services/agenticCommerce.service.js';
import { requestOrigin } from './store.routes.js';

export const ucpRouter = Router();
export const mcpRouter = Router();
export const wellKnownUcpRouter = Router();

const agentPublicLimiter = rateLimit({ name: 'ucp-mcp-agents', windowMs: 60_000, max: 120 });

interface ResolvedAgent {
  id: string;
  name: string;
  type: 'KUOTA' | 'EXTERNAL';
  protocol: string;
}

/** Identifica al agente externo si envía credencial (`X-Kuota-Agent-Key` o `Bearer kag_...`) y bloquea agentes suspendidos. */
async function resolveExternalAgent(req: Request, protocol: 'UCP' | 'MCP'): Promise<{ ok: true; agent: ResolvedAgent } | { ok: false; status: number; code: string; message: string }> {
  const auth = headerString(req, 'authorization') || '';
  const rawKey =
    headerString(req, 'x-kuota-agent-key') ||
    (auth.startsWith('Bearer kag_') ? auth.slice(7).trim() : '');

  if (rawKey) {
    const hash = sha256Hex(rawKey);
    const row = (await db
      .prepare('SELECT id, name, type, protocol, status, unpaid_strikes FROM external_agents WHERE credential_hash = ? LIMIT 1')
      .get(hash)) as Record<string, any> | undefined;
    if (!row) {
      return { ok: false, status: 401, code: 'AGENT_KEY_INVALID', message: 'Credencial de agente inválida.' };
    }
    if (row.status === 'SUSPENDED') {
      return { ok: false, status: 403, code: 'AGENT_SUSPENDED', message: 'Este agente fue suspendido por pedidos impagos o abuso.' };
    }
    await db.prepare('UPDATE external_agents SET last_used_at = ? WHERE id = ?').run(nowIso(), row.id);
    return { ok: true, agent: { id: String(row.id), name: String(row.name), type: row.type === 'KUOTA' ? 'KUOTA' : 'EXTERNAL', protocol: String(row.protocol) } };
  }

  // Acceso de descubrimiento/pruebas públicas con identificación declarada por cabecera (sujeto a rate limit)
  const declaredName = (headerString(req, 'x-agent-name') || (protocol === 'MCP' ? 'Agente MCP externo' : 'Agente UCP externo'))
    .replace(/[\u0000-\u001f<>]/g, '')
    .slice(0, 60);
  return { ok: true, agent: { id: `anon_${protocol.toLowerCase()}`, name: declaredName, type: 'EXTERNAL', protocol } };
}

/** Verifica abuso: si el agente acumula >= 10 pedidos abiertos sin pagar, suspende o bloquea nuevos pedidos. */
async function checkAgentOpenOrdersLimit(agentId: string): Promise<string | null> {
  if (!agentId || agentId.startsWith('anon_')) {
    return 'Se requiere una credencial X-Kuota-Agent-Key válida para crear pedidos.';
  }
  const open = (await db
    .prepare("SELECT count(*) AS cnt FROM store_orders WHERE agent_id = ? AND status IN ('PENDING', 'PENDING_PAYMENT')")
    .get(agentId)) as { cnt: number };
  if (Number(open?.cnt || 0) >= 10) {
    await db.prepare("UPDATE external_agents SET status = 'SUSPENDED', unpaid_strikes = unpaid_strikes + 1 WHERE id = ?").run(agentId);
    return 'Agente suspendido por superar el límite de pedidos abiertos sin pagar.';
  }
  return null;
}

/** Oculta PII sensible y el código secreto de entrega al exponer pedidos a agentes externos (P0-07). */
function sanitizeOrderForExternalAgent(order: Record<string, any>): Record<string, any> {
  const { delivery_code: _dc, buyer_phone: _bp, delivery_address: _da, ...safe } = order;
  return safe;
}

/** Ejecuta cualquiera de las 7 operaciones estándar del ACTPRD §9 (compartido entre UCP y MCP). */
async function runAgentOperation(
  op: string,
  args: Record<string, any>,
  origin: string,
  agent: ResolvedAgent
): Promise<{ status: number; body: Record<string, any> }> {
  if (op === 'store.describe') {
    const slug = String(args.slug || '').trim().toLowerCase();
    if (!slug) return { status: 422, body: { error: { code: 'SLUG_REQUIRED', message: 'Indica el slug de la tienda.' } } };
    const desc = await describeStorePublic(slug, origin);
    if (!desc) return { status: 404, body: { error: { code: 'STORE_NOT_FOUND', message: 'Tienda no encontrada o pausada.' } } };
    return { status: 200, body: desc };
  }

  if (op === 'catalog.search') {
    const slug = String(args.slug || '').trim().toLowerCase();
    const q = typeof args.texto === 'string' ? args.texto : typeof args.q === 'string' ? args.q : '';
    const category = typeof args.categoria === 'string' ? args.categoria : typeof args.category === 'string' ? args.category : '';

    if (slug) {
      const store = await getLiveStoreBySlug(slug);
      if (!store) return { status: 404, body: { error: { code: 'STORE_NOT_FOUND', message: 'Tienda no disponible.' } } };
      const agentsMode = String(store.agents_mode || (store.accept_ai_agents ? 'ALL' : 'NONE'));
      if (agent.type === 'EXTERNAL' && agentsMode !== 'ALL') {
        return { status: 403, body: { error: { code: 'AGENTS_DISABLED', message: 'Esta tienda no expone su catálogo a agentes externos.' } } };
      }
      const products = await getEnrichedStoreCatalog(String(store.merchant_id), { onlyVisible: true, forAgent: true, q, category });
      return { status: 200, body: { store_slug: store.slug, store_name: store.title, currency: 'PEN', prices_include_igv: true, products } };
    }

    // Búsqueda abierta en todas las tiendas LIVE que aceptan agentes externos
    const stores = (await db
      .prepare(
        `SELECT ms.merchant_id, ms.slug, ms.title, mp.zone, mp.district
         FROM merchant_stores ms
         JOIN merchant_profiles mp ON mp.id = ms.merchant_id
         WHERE (ms.status = 'LIVE' OR (ms.active = TRUE AND ms.status <> 'PAUSED'))
           AND (ms.agents_mode = 'ALL' OR (ms.agents_mode IS NULL AND ms.accept_ai_agents = TRUE))
         LIMIT 30`
      )
      .all()) as Array<Record<string, any>>;

    const zoneFilter = String(args.zona || args.zone || '').trim().toLowerCase();
    const results: Array<Record<string, any>> = [];
    for (const st of stores) {
      if (zoneFilter && !`${st.zone || ''} ${st.district || ''}`.toLowerCase().includes(zoneFilter)) continue;
      const products = await getEnrichedStoreCatalog(String(st.merchant_id), { onlyVisible: true, forAgent: true, q, category });
      for (const p of products) {
        results.push({ store_slug: st.slug, store_name: st.title, zone: st.zone, district: st.district, ...p });
      }
    }
    return { status: 200, body: { currency: 'PEN', prices_include_igv: true, count: results.length, products: results.slice(0, 50) } };
  }

  if (op === 'cart.quote') {
    const slug = String(args.slug || '').trim().toLowerCase();
    const items = Array.isArray(args.items) ? args.items : Array.isArray(args.productos) ? args.productos : [];
    const deliveryType = (args.delivery_type || 'LOCAL') as DeliveryType;
    const district = typeof args.distrito === 'string' ? args.distrito : typeof args.district === 'string' ? args.district : undefined;
    const res = await quoteStoreCart({
      slug,
      items,
      deliveryType,
      district,
      agentType: agent.type,
      agentId: agent.id
    });
    if (!res.ok) return { status: res.status, body: { error: { code: res.code, message: res.message } } };
    return { status: 200, body: res.quote };
  }

  if (op === 'order.create') {
    if (agent.id.startsWith('anon_')) {
      return { status: 401, body: { error: { code: 'AGENT_KEY_REQUIRED', message: 'Envía tu credencial X-Kuota-Agent-Key para operar pedidos.' } } };
    }
    const abuseErr = await checkAgentOpenOrdersLimit(agent.id);
    if (abuseErr) return { status: 403, body: { error: { code: 'AGENT_SUSPENDED', message: abuseErr } } };

    let slug = String(args.slug || '').trim().toLowerCase();
    let items = Array.isArray(args.items) ? args.items : Array.isArray(args.productos) ? args.productos : [];
    let deliveryType = (args.delivery_type || 'LOCAL') as DeliveryType;
    let deliveryDistrict = typeof args.district === 'string' ? args.district : typeof args.distrito === 'string' ? args.distrito : null;
    const quoteId = typeof args.quote_id === 'string' ? args.quote_id.trim() : null;

    if (quoteId) {
      const qt = (await db.prepare('SELECT * FROM agent_quotes WHERE id = ?').get(quoteId)) as Record<string, any> | undefined;
      if (!qt) return { status: 404, body: { error: { code: 'QUOTE_NOT_FOUND', message: 'Cotización no encontrada.' } } };
      if (qt.used_order_id) return { status: 409, body: { error: { code: 'QUOTE_USED', message: 'Esta cotización ya fue usada.' } } };
      if (new Date(String(qt.expires_at)) < new Date()) return { status: 410, body: { error: { code: 'QUOTE_EXPIRED', message: 'La cotización venció. Solicita una nueva.' } } };
      slug = String(qt.store_slug);
      items = JSON.parse(String(qt.items_json || '[]'));
      deliveryType = (qt.delivery_type || 'LOCAL') as DeliveryType;
      deliveryDistrict = deliveryDistrict || qt.district || null;
    }

    const buyerName = String(args.buyer_name || args.comprador?.nombre || 'Cliente Agente IA').trim().slice(0, 80);
    const buyerPhone = typeof (args.buyer_phone || args.comprador?.celular) === 'string'
      ? String(args.buyer_phone || args.comprador?.celular).replace(/\D/g, '').slice(-11) || null
      : null;
    const deliveryAddress = typeof (args.delivery_address || args.entrega?.direccion) === 'string'
      ? String(args.delivery_address || args.entrega?.direccion).trim().slice(0, 200)
      : null;

    const created = await createAgenticOrder({
      slug,
      items,
      buyerName,
      buyerPhone,
      channel: agent.type === 'KUOTA' ? 'KUOTA_AGENT' : 'EXTERNAL_AGENT',
      paymentMethod: 'PAY360_COUPON',
      deliveryType,
      deliveryAddress,
      deliveryDistrict,
      agentId: agent.id,
      agentName: agent.name,
      quoteId,
      autoMarkPaid: false
    });
    if (!created.ok) return { status: created.status, body: { error: { code: created.code, message: created.message } } };
    return {
      status: 201,
      body: {
        order: sanitizeOrderForExternalAgent(created.order),
        payment: created.payment,
        tracking_url: `${origin}/t/${slug}?order=${created.order.id}`
      }
    };
  }

  if (op === 'order.payment') {
    if (agent.id.startsWith('anon_')) {
      return { status: 401, body: { error: { code: 'AGENT_KEY_REQUIRED', message: 'Envía tu credencial X-Kuota-Agent-Key para consultar pagos.' } } };
    }
    const orderId = String(args.order_id || args.id || '').trim();
    if (!orderId) return { status: 422, body: { error: { code: 'ORDER_ID_REQUIRED', message: 'Indica el order_id.' } } };
    const ord = (await db
      .prepare(
        `SELECT o.id, o.store_slug, o.status, o.total_cents, o.agent_id, ms.title AS store_name
         FROM store_orders o
         LEFT JOIN merchant_stores ms ON ms.merchant_id = o.merchant_id
         WHERE o.id = ?`
      )
      .get(orderId)) as Record<string, any> | undefined;
    if (!ord) return { status: 404, body: { error: { code: 'PAYMENT_NOT_FOUND', message: 'Instrucciones de pago no encontradas.' } } };
    if (String(ord.agent_id || '') !== agent.id) {
      return { status: 403, body: { error: { code: 'ORDER_FORBIDDEN', message: 'Este pedido pertenece a otro agente.' } } };
    }
    const pay = (await db.prepare('SELECT * FROM order_payments WHERE order_id = ?').get(orderId)) as Record<string, any> | undefined;
    if (!pay) return { status: 404, body: { error: { code: 'PAYMENT_NOT_FOUND', message: 'Instrucciones de pago no encontradas.' } } };
    return {
      status: 200,
      body: {
        order_id: ord.id,
        order_status: ord.status,
        payment_status: pay.status,
        provider: pay.provider,
        payment_code: pay.payment_code,
        qr_payload: pay.qr_payload,
        payment_link: `${origin}/t/${ord.store_slug}?order=${ord.id}`,
        expires_at: pay.expires_at,
        paid_at: pay.paid_at ?? null,
        instructions: buildPay360Instructions(String(pay.payment_code), Number(pay.amount_cents), String(pay.expires_at), String(ord.store_name || 'Tienda Kuota'))
      }
    };
  }

  if (op === 'order.status') {
    if (agent.id.startsWith('anon_')) {
      return { status: 401, body: { error: { code: 'AGENT_KEY_REQUIRED', message: 'Envía tu credencial X-Kuota-Agent-Key para consultar pedidos.' } } };
    }
    const orderId = String(args.order_id || args.id || '').trim();
    if (!orderId) return { status: 422, body: { error: { code: 'ORDER_ID_REQUIRED', message: 'Indica el order_id.' } } };
    const ord = (await db.prepare('SELECT * FROM store_orders WHERE id = ?').get(orderId)) as Record<string, any> | undefined;
    if (!ord) return { status: 404, body: { error: { code: 'ORDER_NOT_FOUND', message: 'Pedido no encontrado.' } } };
    if (String(ord.agent_id || '') !== agent.id) {
      return { status: 403, body: { error: { code: 'ORDER_FORBIDDEN', message: 'Este pedido pertenece a otro agente.' } } };
    }
    const pay = (await db.prepare('SELECT status, payment_code, expires_at, paid_at, settled_at FROM order_payments WHERE order_id = ?').get(orderId)) as Record<string, any> | undefined;
    return {
      status: 200,
      body: {
        order: sanitizeOrderForExternalAgent(formatOrderRow(ord)),
        payment: pay ?? null,
        tracking_url: `${origin}/t/${ord.store_slug}?order=${ord.id}`
      }
    };
  }

  if (op === 'order.cancel') {
    if (agent.id.startsWith('anon_')) {
      return { status: 401, body: { error: { code: 'AGENT_KEY_REQUIRED', message: 'Envía tu credencial X-Kuota-Agent-Key para cancelar pedidos.' } } };
    }
    const orderId = String(args.order_id || args.id || '').trim();
    if (!orderId) return { status: 422, body: { error: { code: 'ORDER_ID_REQUIRED', message: 'Indica el order_id.' } } };
    const ownerRow = (await db.prepare('SELECT agent_id FROM store_orders WHERE id = ?').get(orderId)) as { agent_id: string | null } | undefined;
    if (!ownerRow) return { status: 404, body: { error: { code: 'ORDER_NOT_FOUND', message: 'Pedido no encontrado.' } } };
    if (String(ownerRow.agent_id || '') !== agent.id) {
      return { status: 403, body: { error: { code: 'ORDER_FORBIDDEN', message: 'Este pedido pertenece a otro agente.' } } };
    }
    const res = await transitionAgenticOrder(orderId, 'cancel', { reason: typeof args.reason === 'string' ? args.reason : 'Cancelado por agente antes del pago' });
    if (!res.ok) return { status: res.status, body: { error: { code: res.code, message: res.message } } };
    return { status: 200, body: { cancelled: true, order: sanitizeOrderForExternalAgent(res.order) } };
  }

  return { status: 400, body: { error: { code: 'UNKNOWN_OPERATION', message: `Operación no soportada: ${op}` } } };
}

// ── /.well-known/ucp (Descubrimiento Universal Commerce Protocol) ────────────
wellKnownUcpRouter.get('/', (req, res) => {
  const origin = requestOrigin(req);
  res.json({
    protocol: 'ucp/2026-01',
    platform: 'Kuota Agentic Commerce',
    country: 'PE',
    currency: 'PEN',
    payment_mode: 'MODE_A_360PAY_APPROVE_IN_BANK',
    custody: false,
    endpoints: {
      stores_directory: `${origin}/api/v1/ucp/stores`,
      store_describe: `${origin}/api/v1/ucp/stores/{slug}`,
      catalog_search: `${origin}/api/v1/ucp/stores/{slug}/catalog`,
      cart_quote: `${origin}/api/v1/ucp/stores/{slug}/quote`,
      order_create: `${origin}/api/v1/ucp/orders`,
      order_payment: `${origin}/api/v1/ucp/orders/{id}/payment`,
      order_status: `${origin}/api/v1/ucp/orders/{id}`,
      order_cancel: `${origin}/api/v1/ucp/orders/{id}/cancel`,
      agent_register: `${origin}/api/v1/ucp/agents/register`,
      mcp_server: `${origin}/api/v1/mcp`
    },
    operations: ['store.describe', 'catalog.search', 'cart.quote', 'order.create', 'order.payment', 'order.status', 'order.cancel']
  });
});

// ── UCP REST Routes (/api/v1/ucp) ────────────────────────────────────────────
ucpRouter.post('/agents/register', agentPublicLimiter, async (req, res) => {
  const name = typeof req.body?.name === 'string' ? req.body.name.replace(/[\u0000-\u001f<>]/g, '').trim().slice(0, 60) : '';
  const owner = typeof req.body?.owner === 'string' ? req.body.owner.trim().slice(0, 80) : 'external';
  const protocol = ['UCP', 'MCP', 'ACP'].includes(req.body?.protocol) ? req.body.protocol : 'UCP';
  if (name.length < 2) return fail(res, 422, 'AGENT_NAME_REQUIRED', 'Indica el nombre de tu agente de IA.');

  const agentId = randomId('agt', 8);
  const rawKey = `kag_${randomToken(24)}`;
  const hash = sha256Hex(rawKey);
  await db
    .prepare(
      `INSERT INTO external_agents (id, type, name, owner, protocol, credential_hash, rate_limit, status, created_at)
       VALUES (?, 'EXTERNAL', ?, ?, ?, ?, 60, 'ACTIVE', ?)`
    )
    .run(agentId, name, owner, protocol, hash, nowIso());

  res.status(201).json({
    agent_id: agentId,
    name,
    protocol,
    api_key: rawKey,
    header: 'X-Kuota-Agent-Key',
    note: 'Guarda esta credencial: no volverá a mostrarse.'
  });
});

ucpRouter.get('/stores', agentPublicLimiter, async (req, res) => {
  const origin = requestOrigin(req);
  const rows = (await db
    .prepare(
      `SELECT ms.slug, ms.title, ms.tagline, ms.theme_color, ms.agents_mode, mp.category, mp.zone, mp.district
       FROM merchant_stores ms
       JOIN merchant_profiles mp ON mp.id = ms.merchant_id
       WHERE (ms.status = 'LIVE' OR (ms.active = TRUE AND ms.status <> 'PAUSED'))
         AND (ms.agents_mode = 'ALL' OR (ms.agents_mode IS NULL AND ms.accept_ai_agents = TRUE))
       ORDER BY ms.updated_at DESC LIMIT 50`
    )
    .all()) as Array<Record<string, any>>;
  res.json({
    protocol: 'ucp/2026-01',
    stores: rows.map((r) => ({
      ...r,
      url: `${origin}/t/${r.slug}`,
      describe_url: `${origin}/api/v1/ucp/stores/${r.slug}`,
      catalog_url: `${origin}/api/v1/ucp/stores/${r.slug}/catalog`
    }))
  });
});

ucpRouter.get('/stores/:slug', agentPublicLimiter, async (req, res) => {
  const resolved = await resolveExternalAgent(req, 'UCP');
  if (!resolved.ok) return fail(res, resolved.status, resolved.code, resolved.message);
  const r = await runAgentOperation('store.describe', { slug: req.params.slug }, requestOrigin(req), resolved.agent);
  res.status(r.status).json(r.body);
});

ucpRouter.get('/stores/:slug/catalog', agentPublicLimiter, async (req, res) => {
  const resolved = await resolveExternalAgent(req, 'UCP');
  if (!resolved.ok) return fail(res, resolved.status, resolved.code, resolved.message);
  const r = await runAgentOperation(
    'catalog.search',
    { slug: req.params.slug, q: req.query.q || req.query.texto, category: req.query.category || req.query.categoria },
    requestOrigin(req),
    resolved.agent
  );
  res.status(r.status).json(r.body);
});

ucpRouter.post('/stores/:slug/quote', agentPublicLimiter, async (req, res) => {
  const resolved = await resolveExternalAgent(req, 'UCP');
  if (!resolved.ok) return fail(res, resolved.status, resolved.code, resolved.message);
  const r = await runAgentOperation('cart.quote', { ...(req.body ?? {}), slug: req.params.slug }, requestOrigin(req), resolved.agent);
  res.status(r.status).json(r.body);
});

ucpRouter.post('/orders', agentPublicLimiter, async (req, res) => {
  const resolved = await resolveExternalAgent(req, 'UCP');
  if (!resolved.ok) return fail(res, resolved.status, resolved.code, resolved.message);
  const r = await runAgentOperation('order.create', req.body ?? {}, requestOrigin(req), resolved.agent);
  res.status(r.status).json(r.body);
});

ucpRouter.get('/orders/:id/payment', agentPublicLimiter, async (req, res) => {
  const resolved = await resolveExternalAgent(req, 'UCP');
  if (!resolved.ok) return fail(res, resolved.status, resolved.code, resolved.message);
  const r = await runAgentOperation('order.payment', { order_id: req.params.id }, requestOrigin(req), resolved.agent);
  res.status(r.status).json(r.body);
});

ucpRouter.get('/orders/:id', agentPublicLimiter, async (req, res) => {
  const resolved = await resolveExternalAgent(req, 'UCP');
  if (!resolved.ok) return fail(res, resolved.status, resolved.code, resolved.message);
  const r = await runAgentOperation('order.status', { order_id: req.params.id }, requestOrigin(req), resolved.agent);
  res.status(r.status).json(r.body);
});

ucpRouter.post('/orders/:id/cancel', agentPublicLimiter, async (req, res) => {
  const resolved = await resolveExternalAgent(req, 'UCP');
  if (!resolved.ok) return fail(res, resolved.status, resolved.code, resolved.message);
  const r = await runAgentOperation('order.cancel', { order_id: req.params.id, reason: req.body?.reason }, requestOrigin(req), resolved.agent);
  res.status(r.status).json(r.body);
});

// ── MCP JSON-RPC 2.0 Server (/api/v1/mcp) ────────────────────────────────────
const MCP_TOOLS = [
  {
    name: 'store.describe',
    description: 'Devuelve ficha pública, métodos de entrega, políticas y capacidades de una tienda Kuota por slug.',
    inputSchema: { type: 'object', properties: { slug: { type: 'string' } }, required: ['slug'] }
  },
  {
    name: 'catalog.search',
    description: 'Busca productos con precio en soles (con IGV), stock disponible, variantes y fotos en una tienda o en toda la red Kuota.',
    inputSchema: { type: 'object', properties: { slug: { type: 'string' }, texto: { type: 'string' }, categoria: { type: 'string' }, zona: { type: 'string' } } }
  },
  {
    name: 'cart.quote',
    description: 'Arma carrito, valida stock y cotiza envío y total final en soles con vencimiento de 30 minutos.',
    inputSchema: {
      type: 'object',
      properties: {
        slug: { type: 'string' },
        items: { type: 'array', items: { type: 'object', properties: { product_id: { type: 'string' }, qty: { type: 'integer' } }, required: ['product_id', 'qty'] } },
        delivery_type: { type: 'string', enum: ['PICKUP', 'LOCAL', 'PROVINCE'] },
        district: { type: 'string' }
      },
      required: ['slug', 'items']
    }
  },
  {
    name: 'order.create',
    description: 'Crea un pedido en estado Por pagar, reserva stock y genera el cupón 360 Pay (Modo A: el usuario paga en su banco/Yape).',
    inputSchema: {
      type: 'object',
      properties: {
        quote_id: { type: 'string' },
        slug: { type: 'string' },
        items: { type: 'array' },
        buyer_name: { type: 'string' },
        buyer_phone: { type: 'string' },
        delivery_type: { type: 'string', enum: ['PICKUP', 'LOCAL', 'PROVINCE'] },
        delivery_address: { type: 'string' },
        delivery_district: { type: 'string' }
      },
      required: ['buyer_name']
    }
  },
  {
    name: 'order.payment',
    description: 'Obtiene el código de pago, QR, link y vencimiento de 360 Pay para mostrar al usuario.',
    inputSchema: { type: 'object', properties: { order_id: { type: 'string' } }, required: ['order_id'] }
  },
  {
    name: 'order.status',
    description: 'Consulta estado del pedido, boleta electrónica y código de entrega.',
    inputSchema: { type: 'object', properties: { order_id: { type: 'string' } }, required: ['order_id'] }
  },
  {
    name: 'order.cancel',
    description: 'Cancela un pedido antes del pago, libera stock reservado y anula el cupón 360 Pay.',
    inputSchema: { type: 'object', properties: { order_id: { type: 'string' }, reason: { type: 'string' } }, required: ['order_id'] }
  }
];

mcpRouter.get('/', (_req, res) => {
  res.json({
    server: 'kuota-agentic-commerce-mcp',
    protocolVersion: '2025-06-18',
    transport: 'http-jsonrpc',
    tools: MCP_TOOLS.map((t) => t.name)
  });
});

mcpRouter.post('/', agentPublicLimiter, async (req, res) => {
  const rpcId = req.body?.id ?? null;
  const method = String(req.body?.method || '');

  if (method === 'initialize') {
    return res.json({
      jsonrpc: '2.0',
      id: rpcId,
      result: {
        protocolVersion: '2025-06-18',
        serverInfo: { name: 'kuota-agentic-commerce-mcp', version: '3.2.0' },
        capabilities: { tools: {} }
      }
    });
  }

  if (method === 'tools/list') {
    return res.json({ jsonrpc: '2.0', id: rpcId, result: { tools: MCP_TOOLS } });
  }

  if (method === 'tools/call') {
    const resolved = await resolveExternalAgent(req, 'MCP');
    if (!resolved.ok) {
      return res.status(resolved.status).json({
        jsonrpc: '2.0',
        id: rpcId,
        error: { code: -32001, message: resolved.message, data: { code: resolved.code } }
      });
    }
    const toolName = String(req.body?.params?.name || '');
    const toolArgs = (req.body?.params?.arguments && typeof req.body.params.arguments === 'object' ? req.body.params.arguments : {}) as Record<string, any>;
    const r = await runAgentOperation(toolName, toolArgs, requestOrigin(req), resolved.agent);
    return res.json({
      jsonrpc: '2.0',
      id: rpcId,
      result: {
        isError: r.status >= 400,
        content: [{ type: 'text', text: JSON.stringify(r.body) }],
        structuredContent: r.body
      }
    });
  }

  res.status(400).json({ jsonrpc: '2.0', id: rpcId, error: { code: -32601, message: `Método MCP no soportado: ${method}` } });
});
