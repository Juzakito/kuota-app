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
import { addMinutes, nowIso } from '../security/time.js';
import {
  buildPay360Instructions,
  createAgenticOrder,
  describeStorePublic,
  ensureDefaultDeliveryMethods,
  formatOrderRow,
  getEnrichedStoreCatalog,
  getLiveStoreBySlug,
  quoteStoreCart,
  transitionAgenticOrder,
  type DeliveryType
} from '../services/agenticCommerce.service.js';
import { validateAndDebitAp2Mandate } from '../services/ap2Mandate.service.js';
import { emitMerchantSync, onStreamShutdown } from '../services/paymentEventsBus.js';
import { requestOrigin, slugifyStoreName } from './store.routes.js';

export const ucpRouter = Router();
export const mcpRouter = Router();
export const mcpStoreRouter = Router();
export const wellKnownUcpRouter = Router();

const agentPublicLimiter = rateLimit({ name: 'ucp-mcp-agents', windowMs: 60_000, max: 120 });

interface ResolvedAgent {
  id: string;
  name: string;
  type: 'KUOTA' | 'EXTERNAL';
  protocol: string;
  buyerId?: string | null;
  buyerName?: string | null;
  buyerPhone?: string | null;
  merchantId?: string | null;
  merchantName?: string | null;
  rucVerified?: boolean;
  connectorId?: string | null;
}

/** Identifica al agente externo (`kag_...`), comprador BYO-Agent (`kbm_...`) o comercio MCP (`kmc_...`). */
async function resolveExternalAgent(req: Request, protocol: 'UCP' | 'MCP'): Promise<{ ok: true; agent: ResolvedAgent } | { ok: false; status: number; code: string; message: string }> {
  const auth = headerString(req, 'authorization') || '';
  const rawKey =
    headerString(req, 'x-kuota-agent-key') ||
    (auth.startsWith('Bearer kag_') || auth.startsWith('Bearer kbm_') || auth.startsWith('Bearer kmc_') ? auth.slice(7).trim() : '');

  if (rawKey.startsWith('kmc_')) {
    const hash = sha256Hex(rawKey);
    const conn = (await db
      .prepare(
        `SELECT c.id, c.merchant_id, c.client_name, c.status, m.business_name, m.ruc_verified
         FROM merchant_mcp_connectors c
         JOIN merchant_profiles m ON m.id = c.merchant_id
         WHERE c.token_hash = ? LIMIT 1`
      )
      .get(hash)) as Record<string, any> | undefined;
    if (!conn || conn.status !== 'ACTIVE') {
      return { ok: false, status: 401, code: 'MERCHANT_CONNECTOR_INVALID', message: 'Conector MCP de comercio inválido o revocado.' };
    }
    await db.prepare('UPDATE merchant_mcp_connectors SET last_used_at = ? WHERE id = ?').run(nowIso(), conn.id);
    return {
      ok: true,
      agent: {
        id: `merchant_${conn.merchant_id}`,
        name: `${conn.client_name} · ${conn.business_name || 'Comercio Kuota'}`.slice(0, 60),
        type: 'KUOTA',
        protocol,
        merchantId: String(conn.merchant_id),
        merchantName: String(conn.business_name || 'Comercio Kuota'),
        rucVerified: conn.ruc_verified === true,
        connectorId: String(conn.id)
      }
    };
  }

  if (rawKey.startsWith('kbm_')) {
    const hash = sha256Hex(rawKey);
    const conn = (await db
      .prepare(
        `SELECT c.id, c.buyer_id, c.client_name, c.status, b.full_name, b.phone, b.status AS buyer_status
         FROM buyer_mcp_connectors c
         JOIN buyer_profiles b ON b.id = c.buyer_id
         WHERE c.token_hash = ? LIMIT 1`
      )
      .get(hash)) as Record<string, any> | undefined;
    if (!conn || conn.status !== 'ACTIVE' || conn.buyer_status === 'CLOSED') {
      return { ok: false, status: 401, code: 'CONNECTOR_INVALID', message: 'Conector MCP personal inválido o revocado.' };
    }
    await db.prepare('UPDATE buyer_mcp_connectors SET last_used_at = ? WHERE id = ?').run(nowIso(), conn.id);
    return {
      ok: true,
      agent: {
        id: `buyer_${conn.buyer_id}`,
        name: `${conn.client_name} · ${conn.full_name}`.slice(0, 60),
        type: 'KUOTA',
        protocol,
        buyerId: String(conn.buyer_id),
        buyerName: String(conn.full_name || 'Comprador Kuota'),
        buyerPhone: conn.phone ? String(conn.phone) : null,
        connectorId: String(conn.id)
      }
    };
  }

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

  if (op === 'search_merchants') {
    const q = String(args.q || args.texto || '').trim().toLowerCase();
    const category = String(args.category || args.categoria || '').trim().toLowerCase();
    const district = String(args.district || args.distrito || args.zone || args.zona || '').trim().toLowerCase();
    const rows = (await db
      .prepare(
        `SELECT ms.merchant_id, ms.slug, ms.title, ms.tagline, ms.theme_color, ms.schedule_text, ms.agents_mode,
                mp.category, mp.zone, mp.district, mp.ruc_verified,
                (SELECT count(*) FROM products p WHERE p.merchant_id = ms.merchant_id AND p.deleted_at IS NULL) AS product_count
         FROM merchant_stores ms
         JOIN merchant_profiles mp ON mp.id = ms.merchant_id
         WHERE (ms.status = 'LIVE' OR (ms.active = TRUE AND ms.status <> 'PAUSED'))
           AND (ms.agents_mode = 'ALL' OR (ms.agents_mode IS NULL AND ms.accept_ai_agents = TRUE) OR (? = 'KUOTA' AND ms.agents_mode = 'KUOTA_ONLY'))
         ORDER BY ms.updated_at DESC
         LIMIT 60`
      )
      .all(agent.type)) as Array<Record<string, any>>;

    const filtered = rows.filter((r) => {
      if (category && !String(r.category || '').toLowerCase().includes(category)) return false;
      if (district && !`${r.zone || ''} ${r.district || ''}`.toLowerCase().includes(district)) return false;
      if (q) {
        const hay = `${r.title || ''} ${r.tagline || ''} ${r.category || ''} ${r.zone || ''} ${r.district || ''}`.toLowerCase();
        if (!q.split(/\s+/).filter(Boolean).every((t) => hay.includes(t))) return false;
      }
      return true;
    });

    return {
      status: 200,
      body: {
        protocol: 'ucp/2026-01',
        count: filtered.length,
        merchants: filtered.slice(0, 30).map((r) => ({
          slug: r.slug,
          name: r.title,
          tagline: r.tagline || '',
          category: r.category || 'General',
          zone: r.zone || null,
          district: r.district || null,
          schedule_text: r.schedule_text || null,
          ruc_verified: Boolean(r.ruc_verified),
          product_count: Number(r.product_count || 0),
          storefront_url: `${origin}/t/${r.slug}`,
          describe_url: `${origin}/api/v1/ucp/stores/${r.slug}`
        }))
      }
    };
  }

  if (op === 'catalog.search' || op === 'search_catalog') {
    const slug = String(args.slug || '').trim().toLowerCase();
    const q = typeof args.texto === 'string' ? args.texto : typeof args.q === 'string' ? args.q : '';
    const category = typeof args.categoria === 'string' ? args.categoria : typeof args.category === 'string' ? args.category : '';
    const collection = typeof args.collection === 'string' ? args.collection : typeof args.coleccion === 'string' ? args.coleccion : '';
    const maxPriceCents = Number.isFinite(Number(args.max_price_cents)) && Number(args.max_price_cents) > 0
      ? Math.round(Number(args.max_price_cents))
      : Number.isFinite(Number(args.presupuesto_max_soles)) && Number(args.presupuesto_max_soles) > 0
        ? Math.round(Number(args.presupuesto_max_soles) * 100)
        : null;
    const inStockOnly = args.in_stock_only !== false;

    const filterBudgetStock = (list: any[]) =>
      list.filter((p) => {
        if (maxPriceCents !== null && Number(p.price_cents) > maxPriceCents) return false;
        if (inStockOnly && p.available_stock !== null && Number(p.available_stock) <= 0) return false;
        return true;
      });

    if (slug) {
      const store = await getLiveStoreBySlug(slug);
      if (!store) return { status: 404, body: { error: { code: 'STORE_NOT_FOUND', message: 'Tienda no disponible.' } } };
      const agentsMode = String(store.agents_mode || (store.accept_ai_agents ? 'ALL' : 'NONE'));
      if (agent.type === 'EXTERNAL' && agentsMode !== 'ALL') {
        return { status: 403, body: { error: { code: 'AGENTS_DISABLED', message: 'Esta tienda no expone su catálogo a agentes externos.' } } };
      }
      const products = filterBudgetStock(
        await getEnrichedStoreCatalog(String(store.merchant_id), { onlyVisible: true, forAgent: true, q, category, collection })
      );
      return { status: 200, body: { store_slug: store.slug, store_name: store.title, currency: 'PEN', prices_include_igv: true, products } };
    }

    // Búsqueda abierta en todas las tiendas LIVE que aceptan agentes
    const stores = (await db
      .prepare(
        `SELECT ms.merchant_id, ms.slug, ms.title, mp.zone, mp.district, mp.category AS merchant_category
         FROM merchant_stores ms
         JOIN merchant_profiles mp ON mp.id = ms.merchant_id
         WHERE (ms.status = 'LIVE' OR (ms.active = TRUE AND ms.status <> 'PAUSED'))
           AND (ms.agents_mode = 'ALL' OR (ms.agents_mode IS NULL AND ms.accept_ai_agents = TRUE) OR (? = 'KUOTA' AND ms.agents_mode = 'KUOTA_ONLY'))
         LIMIT 40`
      )
      .all(agent.type)) as Array<Record<string, any>>;

    const zoneFilter = String(args.zona || args.zone || args.district || args.distrito || '').trim().toLowerCase();
    const results: Array<Record<string, any>> = [];
    for (const st of stores) {
      if (zoneFilter && !`${st.zone || ''} ${st.district || ''}`.toLowerCase().includes(zoneFilter)) continue;
      const products = filterBudgetStock(
        await getEnrichedStoreCatalog(String(st.merchant_id), { onlyVisible: true, forAgent: true, q, category, collection })
      );
      for (const p of products) {
        results.push({ store_slug: st.slug, store_name: st.title, merchant_category: st.merchant_category, zone: st.zone, district: st.district, ...p });
      }
    }
    return { status: 200, body: { currency: 'PEN', prices_include_igv: true, count: results.length, products: results.slice(0, 50) } };
  }

  // ── Grafo con estado multi-turno (UCP / Alter-style Checkout Sessions) ────
  if (op === 'create_checkout') {
    if (agent.id.startsWith('anon_')) {
      return { status: 401, body: { error: { code: 'AGENT_KEY_REQUIRED', message: 'Envía X-Kuota-Agent-Key (kag_... o kbm_...) para abrir un checkout con estado.' } } };
    }
    const slug = String(args.slug || '').trim().toLowerCase();
    const items = Array.isArray(args.items) ? args.items : Array.isArray(args.productos) ? args.productos : [];
    const deliveryType = (['PICKUP', 'LOCAL', 'PROVINCE'].includes(String(args.delivery_type || '').toUpperCase())
      ? String(args.delivery_type).toUpperCase()
      : 'LOCAL') as DeliveryType;
    const district = typeof args.district === 'string' ? args.district.trim() : typeof args.distrito === 'string' ? args.distrito.trim() : undefined;
    const address = typeof args.delivery_address === 'string' ? args.delivery_address.trim().slice(0, 200) : null;

    const qRes = await quoteStoreCart({ slug, items, deliveryType, district, agentType: agent.type, agentId: agent.id });
    if (!qRes.ok) return { status: qRes.status, body: { error: { code: qRes.code, message: qRes.message } } };

    const sessionId = randomId('cses', 10);
    const ts = nowIso();
    const expiresAt = addMinutes(new Date(ts), 30).toISOString();
    const buyerName = String(args.buyer_name || agent.buyerName || 'Cliente Agente IA').trim().slice(0, 80);
    const buyerPhone = typeof args.buyer_phone === 'string' && args.buyer_phone.trim()
      ? args.buyer_phone.replace(/\D/g, '').slice(-11)
      : agent.buyerPhone ?? null;
    const mandateId = typeof args.mandate_id === 'string' && args.mandate_id.trim() ? args.mandate_id.trim() : null;
    const ctx = args.context && typeof args.context === 'object' ? args.context : {};

    await db
      .prepare(
        `INSERT INTO agent_checkout_sessions (
           id, agent_id, buyer_id, merchant_id, store_slug, channel, status, items_json,
           delivery_type, delivery_district, delivery_address, buyer_name, buyer_phone,
           subtotal_cents, shipping_cents, total_cents, quote_id, mandate_id, context_json,
           expires_at, created_at, updated_at
         ) VALUES (?, ?, ?, ?, ?, ?, 'QUOTED', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        sessionId,
        agent.id,
        agent.buyerId ?? null,
        qRes.quote.merchant_id,
        qRes.quote.store_slug,
        agent.protocol,
        JSON.stringify(qRes.quote.items),
        deliveryType,
        district ?? null,
        address,
        buyerName,
        buyerPhone,
        qRes.quote.subtotal_cents,
        qRes.quote.shipping_cents,
        qRes.quote.total_cents,
        qRes.quote.quote_id,
        mandateId,
        JSON.stringify(ctx).slice(0, 2000),
        expiresAt,
        ts,
        ts
      );

    return {
      status: 201,
      body: {
        checkout_id: sessionId,
        status: 'QUOTED',
        store_slug: qRes.quote.store_slug,
        store_name: qRes.quote.store_name,
        buyer_linked: Boolean(agent.buyerId),
        items: qRes.quote.items,
        subtotal_cents: qRes.quote.subtotal_cents,
        shipping_cents: qRes.quote.shipping_cents,
        total_cents: qRes.quote.total_cents,
        delivery_type: deliveryType,
        delivery_district: district ?? null,
        delivery_eta: qRes.quote.eta_text,
        quote_id: qRes.quote.quote_id,
        mandate_id: mandateId,
        payment_rails: agent.buyerId ? ['AP2_KUOTA_BALANCE', 'PAY360_COUPON', 'YAPE_PLIN'] : ['PAY360_COUPON', 'YAPE_PLIN'],
        expires_at: expiresAt
      }
    };
  }

  if (op === 'get_checkout') {
    if (agent.id.startsWith('anon_')) {
      return { status: 401, body: { error: { code: 'AGENT_KEY_REQUIRED', message: 'Credencial requerida.' } } };
    }
    const checkoutId = String(args.checkout_id || args.id || '').trim();
    const sess = (await db.prepare('SELECT * FROM agent_checkout_sessions WHERE id = ?').get(checkoutId)) as Record<string, any> | undefined;
    if (!sess) return { status: 404, body: { error: { code: 'CHECKOUT_NOT_FOUND', message: 'Sesión de checkout no encontrada.' } } };
    const owns = String(sess.agent_id) === agent.id || (agent.buyerId && String(sess.buyer_id || '') === agent.buyerId);
    if (!owns) return { status: 403, body: { error: { code: 'CHECKOUT_FORBIDDEN', message: 'Esta sesión pertenece a otro agente.' } } };

    let orderSummary: Record<string, any> | null = null;
    if (sess.order_id) {
      const ord = (await db.prepare('SELECT * FROM store_orders WHERE id = ?').get(sess.order_id)) as Record<string, any> | undefined;
      if (ord) orderSummary = sanitizeOrderForExternalAgent(formatOrderRow(ord));
    }
    return {
      status: 200,
      body: {
        checkout_id: sess.id,
        status: orderSummary ? (['PAID', 'ACCEPTED', 'SHIPPED', 'DELIVERED', 'FULFILLED'].includes(String(orderSummary.status)) ? 'COMPLETED' : sess.status) : sess.status,
        store_slug: sess.store_slug,
        items: JSON.parse(String(sess.items_json || '[]')),
        delivery_type: sess.delivery_type,
        delivery_district: sess.delivery_district,
        delivery_address: sess.delivery_address,
        subtotal_cents: Number(sess.subtotal_cents),
        shipping_cents: Number(sess.shipping_cents),
        total_cents: Number(sess.total_cents),
        quote_id: sess.quote_id,
        order_id: sess.order_id,
        mandate_id: sess.mandate_id,
        payment_proof_ref: sess.payment_proof_ref,
        order: orderSummary,
        expires_at: sess.expires_at,
        updated_at: sess.updated_at
      }
    };
  }

  if (op === 'update_checkout') {
    if (agent.id.startsWith('anon_')) {
      return { status: 401, body: { error: { code: 'AGENT_KEY_REQUIRED', message: 'Credencial requerida.' } } };
    }
    const checkoutId = String(args.checkout_id || args.id || '').trim();
    const sess = (await db.prepare('SELECT * FROM agent_checkout_sessions WHERE id = ?').get(checkoutId)) as Record<string, any> | undefined;
    if (!sess) return { status: 404, body: { error: { code: 'CHECKOUT_NOT_FOUND', message: 'Sesión de checkout no encontrada.' } } };
    const owns = String(sess.agent_id) === agent.id || (agent.buyerId && String(sess.buyer_id || '') === agent.buyerId);
    if (!owns) return { status: 403, body: { error: { code: 'CHECKOUT_FORBIDDEN', message: 'Esta sesión pertenece a otro agente.' } } };
    if (['COMPLETED', 'CANCELLED'].includes(String(sess.status))) {
      return { status: 409, body: { error: { code: 'CHECKOUT_FINALIZED', message: 'Esta sesión de checkout ya fue cerrada.' } } };
    }

    const nextItems = Array.isArray(args.items) ? args.items : JSON.parse(String(sess.items_json || '[]'));
    const nextDelivery = (['PICKUP', 'LOCAL', 'PROVINCE'].includes(String(args.delivery_type || '').toUpperCase())
      ? String(args.delivery_type).toUpperCase()
      : sess.delivery_type) as DeliveryType;
    const nextDistrict = args.delivery_district !== undefined || args.district !== undefined
      ? String(args.delivery_district ?? args.district ?? '').trim() || null
      : sess.delivery_district;
    const nextAddress = args.delivery_address !== undefined ? String(args.delivery_address || '').trim().slice(0, 200) || null : sess.delivery_address;
    const nextBuyerName = typeof args.buyer_name === 'string' && args.buyer_name.trim() ? args.buyer_name.trim().slice(0, 80) : sess.buyer_name;
    const nextBuyerPhone = typeof args.buyer_phone === 'string' && args.buyer_phone.trim() ? args.buyer_phone.replace(/\D/g, '').slice(-11) : sess.buyer_phone;
    const nextMandateId = args.mandate_id !== undefined ? (typeof args.mandate_id === 'string' && args.mandate_id.trim() ? args.mandate_id.trim() : null) : sess.mandate_id;
    const nextProof = typeof args.payment_proof_ref === 'string' && args.payment_proof_ref.trim() ? args.payment_proof_ref.trim().slice(0, 120) : sess.payment_proof_ref;

    const qRes = await quoteStoreCart({
      slug: String(sess.store_slug),
      items: nextItems,
      deliveryType: nextDelivery,
      district: nextDistrict ?? undefined,
      agentType: agent.type,
      agentId: agent.id
    });
    if (!qRes.ok) return { status: qRes.status, body: { error: { code: qRes.code, message: qRes.message } } };

    const ts = nowIso();
    await db
      .prepare(
        `UPDATE agent_checkout_sessions
         SET items_json = ?, delivery_type = ?, delivery_district = ?, delivery_address = ?,
             buyer_name = ?, buyer_phone = ?, subtotal_cents = ?, shipping_cents = ?, total_cents = ?,
             quote_id = ?, mandate_id = ?, payment_proof_ref = ?, updated_at = ?
         WHERE id = ?`
      )
      .run(
        JSON.stringify(qRes.quote.items),
        nextDelivery,
        nextDistrict,
        nextAddress,
        nextBuyerName,
        nextBuyerPhone,
        qRes.quote.subtotal_cents,
        qRes.quote.shipping_cents,
        qRes.quote.total_cents,
        qRes.quote.quote_id,
        nextMandateId,
        nextProof,
        ts,
        sess.id
      );

    return {
      status: 200,
      body: {
        checkout_id: sess.id,
        status: sess.status,
        store_slug: qRes.quote.store_slug,
        items: qRes.quote.items,
        subtotal_cents: qRes.quote.subtotal_cents,
        shipping_cents: qRes.quote.shipping_cents,
        total_cents: qRes.quote.total_cents,
        delivery_type: nextDelivery,
        delivery_district: nextDistrict,
        quote_id: qRes.quote.quote_id,
        mandate_id: nextMandateId,
        payment_proof_ref: nextProof,
        updated_at: ts
      }
    };
  }

  if (op === 'complete_checkout') {
    if (agent.id.startsWith('anon_')) {
      return { status: 401, body: { error: { code: 'AGENT_KEY_REQUIRED', message: 'Credencial requerida para confirmar el checkout.' } } };
    }
    const checkoutId = String(args.checkout_id || args.id || '').trim();
    const sess = (await db.prepare('SELECT * FROM agent_checkout_sessions WHERE id = ?').get(checkoutId)) as Record<string, any> | undefined;
    if (!sess) return { status: 404, body: { error: { code: 'CHECKOUT_NOT_FOUND', message: 'Sesión de checkout no encontrada.' } } };
    const owns = String(sess.agent_id) === agent.id || (agent.buyerId && String(sess.buyer_id || '') === agent.buyerId);
    if (!owns) return { status: 403, body: { error: { code: 'CHECKOUT_FORBIDDEN', message: 'Esta sesión pertenece a otro agente.' } } };
    if (sess.order_id) {
      const existingOrd = (await db.prepare('SELECT * FROM store_orders WHERE id = ?').get(sess.order_id)) as Record<string, any> | undefined;
      return {
        status: 200,
        body: {
          checkout_id: sess.id,
          status: sess.status,
          already_completed: true,
          order: existingOrd ? sanitizeOrderForExternalAgent(formatOrderRow(existingOrd)) : null
        }
      };
    }

    const abuseErr = await checkAgentOpenOrdersLimit(agent.id);
    if (abuseErr && !agent.buyerId) return { status: 403, body: { error: { code: 'AGENT_SUSPENDED', message: abuseErr } } };

    const mandateId = typeof args.mandate_id === 'string' && args.mandate_id.trim()
      ? args.mandate_id.trim()
      : sess.mandate_id ? String(sess.mandate_id) : null;

    let autoPaidViaAp2 = false;
    let walletBalanceAfter: number | null = null;
    if (mandateId) {
      if (!agent.buyerId) {
        return { status: 401, body: { error: { code: 'BUYER_CONNECTOR_REQUIRED', message: 'Ejecutar un mandato AP2 requiere un conector personal de comprador (Bearer kbm_...).' } } };
      }
      const merchantRow = (await db.prepare('SELECT category FROM merchant_profiles WHERE id = ?').get(sess.merchant_id)) as { category?: string } | undefined;
      const ap2 = await validateAndDebitAp2Mandate({
        mandateId,
        buyerId: agent.buyerId,
        connectorId: agent.connectorId ?? null,
        storeSlug: String(sess.store_slug),
        merchantCategory: merchantRow?.category ?? null,
        amountCents: Number(sess.total_cents)
      });
      if (!ap2.ok) return { status: ap2.status, body: { error: { code: ap2.code, message: ap2.message } } };
      autoPaidViaAp2 = ap2.mandate.payment_rail === 'KUOTA_BALANCE';
      walletBalanceAfter = ap2.walletBalanceAfterCents;
    }

    const parsedItems = JSON.parse(String(sess.items_json || '[]'));
    const created = await createAgenticOrder({
      slug: String(sess.store_slug),
      items: parsedItems,
      buyerId: agent.buyerId ?? null,
      buyerName: String(args.buyer_name || sess.buyer_name || agent.buyerName || 'Cliente Agente IA'),
      buyerPhone: sess.buyer_phone ?? agent.buyerPhone ?? null,
      channel: agent.type === 'KUOTA' ? 'KUOTA_AGENT' : 'EXTERNAL_AGENT',
      paymentMethod: autoPaidViaAp2 ? 'KUOTA_BALANCE' : 'PAY360_COUPON',
      deliveryType: (sess.delivery_type || 'LOCAL') as DeliveryType,
      deliveryAddress: sess.delivery_address ?? null,
      deliveryDistrict: sess.delivery_district ?? null,
      agentId: agent.id,
      agentName: agent.name,
      quoteId: sess.quote_id ?? null,
      autoMarkPaid: autoPaidViaAp2
    });
    if (!created.ok) return { status: created.status, body: { error: { code: created.code, message: created.message } } };

    const nextStatus = autoPaidViaAp2 ? 'COMPLETED' : 'AWAITING_PAYMENT';
    await db
      .prepare('UPDATE agent_checkout_sessions SET status = ?, order_id = ?, mandate_id = ?, updated_at = ? WHERE id = ?')
      .run(nextStatus, created.order.id, mandateId, nowIso(), sess.id);

    return {
      status: 201,
      body: {
        checkout_id: sess.id,
        status: nextStatus,
        paid_via_ap2_mandate: autoPaidViaAp2,
        mandate_id: mandateId,
        wallet_balance_cents: walletBalanceAfter,
        order: sanitizeOrderForExternalAgent(created.order),
        payment: created.payment,
        tracking_url: `${origin}/t/${sess.store_slug}?order=${created.order.id}`
      }
    };
  }

  if (op === 'cancel_checkout') {
    if (agent.id.startsWith('anon_')) {
      return { status: 401, body: { error: { code: 'AGENT_KEY_REQUIRED', message: 'Credencial requerida.' } } };
    }
    const checkoutId = String(args.checkout_id || args.id || '').trim();
    const sess = (await db.prepare('SELECT * FROM agent_checkout_sessions WHERE id = ?').get(checkoutId)) as Record<string, any> | undefined;
    if (!sess) return { status: 404, body: { error: { code: 'CHECKOUT_NOT_FOUND', message: 'Sesión de checkout no encontrada.' } } };
    const owns = String(sess.agent_id) === agent.id || (agent.buyerId && String(sess.buyer_id || '') === agent.buyerId);
    if (!owns) return { status: 403, body: { error: { code: 'CHECKOUT_FORBIDDEN', message: 'Esta sesión pertenece a otro agente.' } } };

    if (sess.order_id) {
      const cRes = await transitionAgenticOrder(String(sess.order_id), 'cancel', {
        reason: typeof args.reason === 'string' ? args.reason : 'Checkout cancelado por agente'
      });
      if (!cRes.ok) return { status: cRes.status, body: { error: { code: cRes.code, message: cRes.message } } };
    }
    await db.prepare("UPDATE agent_checkout_sessions SET status = 'CANCELLED', updated_at = ? WHERE id = ?").run(nowIso(), sess.id);
    return { status: 200, body: { checkout_id: sess.id, status: 'CANCELLED', cancelled: true } };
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

  // ── Kuota v5.1 · Herramientas de administración de tienda/catálogo vía MCP (requiere Bearer kmc_...) ──
  if (op === 'merchant_get_store') {
    if (!agent.merchantId) {
      return {
        status: 401,
        body: { error: { code: 'MERCHANT_CONNECTOR_REQUIRED', message: 'Requiere un token personal de comercio (Bearer kmc_...) emitido con PIN desde Kuota.' } }
      };
    }
    const store = (await db.prepare('SELECT * FROM merchant_stores WHERE merchant_id = ?').get(agent.merchantId)) as Record<string, any> | undefined;
    const products = await getEnrichedStoreCatalog(agent.merchantId, { onlyVisible: false, includeHidden: true, forAgent: false });
    const orders = (await db
      .prepare('SELECT id, status, total_cents, buyer_name, channel, created_at FROM store_orders WHERE merchant_id = ? ORDER BY created_at DESC LIMIT 10')
      .all(agent.merchantId)) as Array<Record<string, any>>;
    return {
      status: 200,
      body: {
        merchant_id: agent.merchantId,
        merchant_name: agent.merchantName,
        ruc_verified: Boolean(agent.rucVerified),
        store: store
          ? {
              slug: store.slug,
              title: store.title,
              tagline: store.tagline,
              status: store.status,
              active: Boolean(store.active),
              theme_color: store.theme_color,
              agents_mode: store.agents_mode,
              storefront_url: `${origin}/t/${store.slug}`
            }
          : null,
        products_count: products.length,
        products: products.slice(0, 30),
        recent_orders: orders
      }
    };
  }

  if (op === 'merchant_upsert_store') {
    if (!agent.merchantId) {
      return {
        status: 401,
        body: { error: { code: 'MERCHANT_CONNECTOR_REQUIRED', message: 'Requiere un token personal de comercio (Bearer kmc_...) para crear o editar tu tienda.' } }
      };
    }
    if (!agent.rucVerified) {
      return { status: 403, body: { error: { code: 'RUC_REQUIRED', message: 'Formaliza tu RUC 10/20 en Kuota antes de publicar tu Tienda Agéntica.' } } };
    }
    const existing = (await db.prepare('SELECT * FROM merchant_stores WHERE merchant_id = ?').get(agent.merchantId)) as Record<string, any> | undefined;
    const title = typeof args.title === 'string' && args.title.trim().length >= 2
      ? args.title.trim().slice(0, 80)
      : String(existing?.title || agent.merchantName || 'Mi Tienda Kuota');
    const rawSlug = slugifyStoreName(typeof args.slug === 'string' && args.slug.trim() ? args.slug : existing?.slug || title, agent.merchantId);
    const conflict = (await db.prepare('SELECT merchant_id FROM merchant_stores WHERE slug = ? AND merchant_id <> ?').get(rawSlug, agent.merchantId)) as { merchant_id: string } | undefined;
    if (conflict) {
      return { status: 409, body: { error: { code: 'SLUG_TAKEN', message: `El enlace /t/${rawSlug} ya está en uso. Prueba con otro slug.` } } };
    }
    const tagline = typeof args.tagline === 'string' ? args.tagline.trim().slice(0, 160) : String(existing?.tagline || 'Catálogo oficial · Paga con Yape, Plin o tarjeta');
    const heroTitle = typeof args.hero_title === 'string' ? args.hero_title.trim().slice(0, 120) : (existing?.hero_title ?? title);
    const heroSubtitle = typeof args.hero_subtitle === 'string' ? args.hero_subtitle.trim().slice(0, 220) : (existing?.hero_subtitle ?? tagline);
    const themeColor = typeof args.theme_color === 'string' && /^#[0-9a-fA-F]{6}$/.test(args.theme_color) ? args.theme_color : String(existing?.theme_color || '#00248b');
    const scheduleText = typeof args.schedule_text === 'string' ? args.schedule_text.trim().slice(0, 120) : String(existing?.schedule_text || 'Lunes a sábado 9:00 a.m. – 8:00 p.m.');
    const whatsappPhone = typeof args.whatsapp_phone === 'string' && args.whatsapp_phone.trim() ? args.whatsapp_phone.trim().slice(0, 20) : (existing?.whatsapp_phone ?? null);
    const agentsMode = ['ALL', 'KUOTA_ONLY', 'NONE'].includes(String(args.agents_mode || '').toUpperCase())
      ? String(args.agents_mode).toUpperCase()
      : String(existing?.agents_mode || 'ALL');
    const publish = args.publish !== false;
    const status = publish ? 'LIVE' : 'DRAFT';
    const ts = nowIso();

    await db
      .prepare(
        `INSERT INTO merchant_stores
           (merchant_id, slug, title, tagline, whatsapp_phone, active, status, accept_ai_agents, agents_mode, schedule_text, theme_color, hero_title, hero_subtitle, published_at, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT (merchant_id) DO UPDATE SET
           slug = excluded.slug, title = excluded.title, tagline = excluded.tagline,
           whatsapp_phone = COALESCE(excluded.whatsapp_phone, merchant_stores.whatsapp_phone),
           active = excluded.active, status = excluded.status, accept_ai_agents = excluded.accept_ai_agents,
           agents_mode = excluded.agents_mode, schedule_text = excluded.schedule_text,
           theme_color = excluded.theme_color, hero_title = excluded.hero_title, hero_subtitle = excluded.hero_subtitle,
           published_at = COALESCE(merchant_stores.published_at, excluded.published_at), updated_at = excluded.updated_at`
      )
      .run(agent.merchantId, rawSlug, title, tagline, whatsappPhone, publish, status, agentsMode !== 'NONE', agentsMode, scheduleText, themeColor, heroTitle, heroSubtitle, publish ? ts : null, ts, ts);

    await ensureDefaultDeliveryMethods(agent.merchantId);
    emitMerchantSync(agent.merchantId, 'store', 'store.updated', rawSlug, 'agent');
    return {
      status: 200,
      body: {
        slug: rawSlug,
        title,
        tagline,
        status,
        agents_mode: agentsMode,
        storefront_url: `${origin}/t/${rawSlug}`,
        ucp_url: `${origin}/api/v1/ucp/stores/${rawSlug}`,
        synced_to_app_and_studio: true
      }
    };
  }

  if (op === 'merchant_create_product') {
    if (!agent.merchantId) {
      return {
        status: 401,
        body: { error: { code: 'MERCHANT_CONNECTOR_REQUIRED', message: 'Requiere un token personal de comercio (Bearer kmc_...) para crear productos.' } }
      };
    }
    const name = typeof args.name === 'string' ? args.name.replace(/[\u0000-\u001f<>]/g, '').trim().slice(0, 90) : '';
    if (name.length < 2) {
      return { status: 422, body: { error: { code: 'PRODUCT_NAME_REQUIRED', message: 'Indica el nombre del producto (mín. 2 caracteres).' } } };
    }
    const priceCents = Number.isFinite(Number(args.price_cents)) && Number(args.price_cents) > 0
      ? Math.round(Number(args.price_cents))
      : Number.isFinite(Number(args.price_soles)) && Number(args.price_soles) > 0
        ? Math.round(Number(args.price_soles) * 100)
        : 0;
    if (priceCents < 100) {
      return { status: 422, body: { error: { code: 'PRICE_INVALID', message: 'Indica un precio válido mayor o igual a S/ 1.00 (price_soles o price_cents).' } } };
    }
    const stock = args.stock === null || args.stock === undefined ? null : Math.max(0, Math.min(100_000, Math.round(Number(args.stock))));
    const category = typeof args.category === 'string' && args.category.trim() ? args.category.trim().slice(0, 40) : 'General';
    const description = typeof args.description === 'string' ? args.description.trim().slice(0, 500) : '';
    const sku = typeof args.sku === 'string' && args.sku.trim() ? args.sku.trim().slice(0, 40) : null;
    const tags = Array.isArray(args.tags) ? args.tags.map((t: unknown) => String(t).trim().slice(0, 28)).filter(Boolean).slice(0, 10) : [];
    const singlePhoto = typeof args.photo_url === 'string' && /^https:\/\//i.test(args.photo_url.trim()) ? args.photo_url.trim().slice(0, 500) : null;
    const photos = Array.isArray(args.photos)
      ? args.photos.map((u: unknown) => String(u || '').trim()).filter((u: string) => /^https:\/\//i.test(u)).slice(0, 8)
      : singlePhoto
        ? [singlePhoto]
        : [];
    const variants = Array.isArray(args.variants) ? args.variants.slice(0, 8) : [];
    const prodId = randomId('prod', 8);
    const spId = randomId('sp', 8);
    const ts = nowIso();

    await db.tx(async () => {
      await db
        .prepare(
          `INSERT INTO products (id, merchant_id, name, price_cents, stock, is_frequent, created_at, updated_at)
           VALUES (?, ?, ?, ?, ?, 0, ?, ?)`
        )
        .run(prodId, agent.merchantId, name, priceCents, stock, ts, ts);
      await db
        .prepare(
          `INSERT INTO store_products
             (id, merchant_id, product_id, description, category, photos_json, variants_json, stock, reserved_stock, visible, status, hidden_from_storefront, agent_excluded, sku, tags_json, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, 0, TRUE, 'PUBLISHED', FALSE, FALSE, ?, ?, ?)`
        )
        .run(spId, agent.merchantId, prodId, description, category, JSON.stringify(photos), JSON.stringify(variants), stock, sku, JSON.stringify(tags), ts);
    });

    emitMerchantSync(agent.merchantId, 'catalog', 'product.created', prodId, 'agent');
    return {
      status: 201,
      body: {
        product_id: prodId,
        name,
        price_cents: priceCents,
        price_soles: Number((priceCents / 100).toFixed(2)),
        stock,
        category,
        photo_url: photos[0] ?? null,
        photos,
        sku,
        tags,
        status: 'PUBLISHED',
        synced_to_app_and_studio: true
      }
    };
  }

  if (op === 'merchant_update_product') {
    if (!agent.merchantId) {
      return {
        status: 401,
        body: { error: { code: 'MERCHANT_CONNECTOR_REQUIRED', message: 'Requiere un token personal de comercio (Bearer kmc_...) para editar productos.' } }
      };
    }
    const productId = String(args.product_id || '').trim();
    const existing = (await db
      .prepare('SELECT * FROM products WHERE id = ? AND merchant_id = ? AND deleted_at IS NULL')
      .get(productId, agent.merchantId)) as Record<string, any> | undefined;
    if (!existing) {
      return { status: 404, body: { error: { code: 'PRODUCT_NOT_FOUND', message: 'Producto no encontrado en tu catálogo.' } } };
    }
    const nextName = typeof args.name === 'string' && args.name.trim().length >= 2 ? args.name.trim().slice(0, 90) : String(existing.name);
    const nextPrice = Number.isFinite(Number(args.price_cents)) && Number(args.price_cents) >= 100
      ? Math.round(Number(args.price_cents))
      : Number.isFinite(Number(args.price_soles)) && Number(args.price_soles) >= 1
        ? Math.round(Number(args.price_soles) * 100)
        : Number(existing.price_cents);
    const hasStock = Object.prototype.hasOwnProperty.call(args, 'stock');
    const nextStock = hasStock
      ? (args.stock === null ? null : Math.max(0, Math.min(100_000, Math.round(Number(args.stock)))))
      : (existing.stock === null || existing.stock === undefined ? null : Number(existing.stock));
    const ts = nowIso();

    await db.tx(async () => {
      await db
        .prepare('UPDATE products SET name = ?, price_cents = ?, stock = ?, updated_at = ? WHERE id = ? AND merchant_id = ?')
        .run(nextName, nextPrice, nextStock, ts, productId, agent.merchantId);
      const nextPhotos = Array.isArray(args.photos)
        ? args.photos.map((u: unknown) => String(u || '').trim()).filter((u: string) => /^https:\/\//i.test(u)).slice(0, 8)
        : typeof args.photo_url === 'string' && /^https:\/\//i.test(args.photo_url.trim())
          ? [args.photo_url.trim().slice(0, 500)]
          : null;
      await db
        .prepare(
          `UPDATE store_products
           SET stock = ?,
               description = COALESCE(?, description),
               category = COALESCE(?, category),
               photos_json = COALESCE(?, photos_json),
               visible = COALESCE(?, visible),
               updated_at = ?
           WHERE product_id = ? AND merchant_id = ?`
        )
        .run(
          nextStock,
          typeof args.description === 'string' ? args.description.trim().slice(0, 500) : null,
          typeof args.category === 'string' && args.category.trim() ? args.category.trim().slice(0, 40) : null,
          nextPhotos ? JSON.stringify(nextPhotos) : null,
          typeof args.visible === 'boolean' ? args.visible : null,
          ts,
          productId,
          agent.merchantId
        );
    });

    emitMerchantSync(agent.merchantId, 'catalog', 'product.updated', productId, 'agent');
    return {
      status: 200,
      body: {
        product_id: productId,
        name: nextName,
        price_cents: nextPrice,
        price_soles: Number((nextPrice / 100).toFixed(2)),
        stock: nextStock,
        synced_to_app_and_studio: true
      }
    };
  }

  if (op === 'merchant_delete_product') {
    if (!agent.merchantId) {
      return {
        status: 401,
        body: { error: { code: 'MERCHANT_CONNECTOR_REQUIRED', message: 'Inicia sesión por OAuth en /mcp/store (Bearer kmc_...) para eliminar productos.' } }
      };
    }
    const productId = String(args.product_id || '').trim();
    const ts = nowIso();
    const upd = await db
      .prepare('UPDATE products SET deleted_at = ?, updated_at = ? WHERE id = ? AND merchant_id = ? AND deleted_at IS NULL')
      .run(ts, ts, productId, agent.merchantId);
    if (upd.changes === 0) {
      return { status: 404, body: { error: { code: 'PRODUCT_NOT_FOUND', message: 'Producto no encontrado en tu catálogo.' } } };
    }
    await db
      .prepare("UPDATE store_products SET visible = FALSE, status = 'ARCHIVED', updated_at = ? WHERE product_id = ? AND merchant_id = ?")
      .run(ts, productId, agent.merchantId);
    emitMerchantSync(agent.merchantId, 'catalog', 'product.deleted', productId, 'agent');
    return { status: 200, body: { product_id: productId, deleted: true, synced_to_app_and_studio: true } };
  }

  if (op === 'merchant_list_orders') {
    if (!agent.merchantId) {
      return {
        status: 401,
        body: { error: { code: 'MERCHANT_CONNECTOR_REQUIRED', message: 'Inicia sesión por OAuth en /mcp/store (Bearer kmc_...) para ver los pedidos de tu tienda.' } }
      };
    }
    const statusFilter = typeof args.status === 'string' && args.status.trim() ? args.status.trim().toUpperCase() : null;
    const limit = Math.max(1, Math.min(50, Number(args.limit) || 20));
    const rows = statusFilter
      ? ((await db
          .prepare('SELECT * FROM store_orders WHERE merchant_id = ? AND status = ? ORDER BY created_at DESC LIMIT ?')
          .all(agent.merchantId, statusFilter, limit)) as Array<Record<string, any>>)
      : ((await db
          .prepare('SELECT * FROM store_orders WHERE merchant_id = ? ORDER BY created_at DESC LIMIT ?')
          .all(agent.merchantId, limit)) as Array<Record<string, any>>);
    return { status: 200, body: { count: rows.length, orders: rows.map(formatOrderRow) } };
  }

  if (op === 'merchant_update_order_status') {
    if (!agent.merchantId) {
      return {
        status: 401,
        body: { error: { code: 'MERCHANT_CONNECTOR_REQUIRED', message: 'Inicia sesión por OAuth en /mcp/store (Bearer kmc_...) para gestionar pedidos.' } }
      };
    }
    const orderId = String(args.order_id || '').trim();
    const action = String(args.action || '').toLowerCase();
    if (!['accept', 'ship', 'reject'].includes(action)) {
      return { status: 422, body: { error: { code: 'INVALID_ACTION', message: 'Usa action: accept, ship o reject.' } } };
    }
    const tr = await transitionAgenticOrder(orderId, action as 'accept' | 'ship' | 'reject', {
      merchantId: agent.merchantId,
      reason: typeof args.reason === 'string' ? args.reason.trim().slice(0, 180) : undefined
    });
    if (!tr.ok) return { status: tr.status, body: { error: { code: tr.code, message: tr.message } } };
    return { status: 200, body: { order: tr.order, synced_to_app_and_studio: true } };
  }

  return { status: 400, body: { error: { code: 'UNKNOWN_OPERATION', message: `Operación no soportada: ${op}` } } };
}

// ── /.well-known/ucp (Descubrimiento Universal Commerce Protocol) ────────────
wellKnownUcpRouter.get('/', (req, res) => {
  const origin = requestOrigin(req);
  res.json({
    protocol: 'ucp/2026-01',
    version: '5.2.0',
    platform: 'Kuota Agentic Commerce',
    country: 'PE',
    currency: 'PEN',
    payment_mode: 'MODE_A_360PAY_AND_AP2_MANDATES',
    custody: false,
    capabilities: {
      stateful_checkouts: true,
      byo_agent_mcp: true,
      merchant_admin_mcp: true,
      mcp_oauth21_login: true,
      mcp_idempotency: true,
      ap2_delegated_mandates: true,
      whatsapp_merchant_approval: true,
      durable_outbox_queue: true,
      auto_stock_reaper: true,
      auto_electronic_boleta_sunat: true
    },
    endpoints: {
      landing: `${origin}/agentic`,
      stores_directory: `${origin}/api/v1/ucp/stores`,
      merchants_search: `${origin}/api/v1/ucp/merchants/search`,
      catalog_global_search: `${origin}/api/v1/ucp/catalog/search`,
      store_describe: `${origin}/api/v1/ucp/stores/{slug}`,
      catalog_search: `${origin}/api/v1/ucp/stores/{slug}/catalog`,
      cart_quote: `${origin}/api/v1/ucp/stores/{slug}/quote`,
      checkout_create: `${origin}/api/v1/ucp/checkouts`,
      checkout_get: `${origin}/api/v1/ucp/checkouts/{id}`,
      checkout_update: `${origin}/api/v1/ucp/checkouts/{id}`,
      checkout_complete: `${origin}/api/v1/ucp/checkouts/{id}/complete`,
      checkout_cancel: `${origin}/api/v1/ucp/checkouts/{id}/cancel`,
      order_create: `${origin}/api/v1/ucp/orders`,
      order_payment: `${origin}/api/v1/ucp/orders/{id}/payment`,
      order_status: `${origin}/api/v1/ucp/orders/{id}`,
      order_cancel: `${origin}/api/v1/ucp/orders/{id}/cancel`,
      agent_register: `${origin}/api/v1/ucp/agents/register`,
      mcp_server: `${origin}/api/v1/mcp`,
      mcp_streamable_http: `${origin}/mcp`,
      mcp_store_oauth: `${origin}/mcp/store`,
      oauth_authorization_server: `${origin}/.well-known/oauth-authorization-server`
    },
    operations: [
      'search_merchants',
      'search_catalog',
      'create_checkout',
      'get_checkout',
      'update_checkout',
      'complete_checkout',
      'cancel_checkout',
      'store.describe',
      'catalog.search',
      'cart.quote',
      'order.create',
      'order.payment',
      'order.status',
      'order.cancel',
      'merchant_get_store',
      'merchant_upsert_store',
      'merchant_create_product',
      'merchant_update_product',
      'merchant_delete_product',
      'merchant_list_orders',
      'merchant_update_order_status'
    ]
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

ucpRouter.get('/merchants/search', agentPublicLimiter, async (req, res) => {
  const resolved = await resolveExternalAgent(req, 'UCP');
  if (!resolved.ok) return fail(res, resolved.status, resolved.code, resolved.message);
  const r = await runAgentOperation(
    'search_merchants',
    { q: req.query.q, category: req.query.category, district: req.query.district || req.query.zone },
    requestOrigin(req),
    resolved.agent
  );
  res.status(r.status).json(r.body);
});

ucpRouter.get('/catalog/search', agentPublicLimiter, async (req, res) => {
  const resolved = await resolveExternalAgent(req, 'UCP');
  if (!resolved.ok) return fail(res, resolved.status, resolved.code, resolved.message);
  const r = await runAgentOperation(
    'search_catalog',
    {
      q: req.query.q || req.query.texto,
      category: req.query.category || req.query.categoria,
      district: req.query.district || req.query.zona,
      max_price_cents: req.query.max_price_cents,
      presupuesto_max_soles: req.query.presupuesto_max_soles,
      collection: req.query.collection
    },
    requestOrigin(req),
    resolved.agent
  );
  res.status(r.status).json(r.body);
});

ucpRouter.post('/checkouts', agentPublicLimiter, async (req, res) => {
  const resolved = await resolveExternalAgent(req, 'UCP');
  if (!resolved.ok) return fail(res, resolved.status, resolved.code, resolved.message);
  const r = await runAgentOperation('create_checkout', req.body ?? {}, requestOrigin(req), resolved.agent);
  res.status(r.status).json(r.body);
});

ucpRouter.get('/checkouts/:id', agentPublicLimiter, async (req, res) => {
  const resolved = await resolveExternalAgent(req, 'UCP');
  if (!resolved.ok) return fail(res, resolved.status, resolved.code, resolved.message);
  const r = await runAgentOperation('get_checkout', { checkout_id: req.params.id }, requestOrigin(req), resolved.agent);
  res.status(r.status).json(r.body);
});

ucpRouter.patch('/checkouts/:id', agentPublicLimiter, async (req, res) => {
  const resolved = await resolveExternalAgent(req, 'UCP');
  if (!resolved.ok) return fail(res, resolved.status, resolved.code, resolved.message);
  const r = await runAgentOperation('update_checkout', { ...(req.body ?? {}), checkout_id: req.params.id }, requestOrigin(req), resolved.agent);
  res.status(r.status).json(r.body);
});

ucpRouter.post('/checkouts/:id/complete', agentPublicLimiter, async (req, res) => {
  const resolved = await resolveExternalAgent(req, 'UCP');
  if (!resolved.ok) return fail(res, resolved.status, resolved.code, resolved.message);
  const r = await runAgentOperation('complete_checkout', { ...(req.body ?? {}), checkout_id: req.params.id }, requestOrigin(req), resolved.agent);
  res.status(r.status).json(r.body);
});

ucpRouter.post('/checkouts/:id/cancel', agentPublicLimiter, async (req, res) => {
  const resolved = await resolveExternalAgent(req, 'UCP');
  if (!resolved.ok) return fail(res, resolved.status, resolved.code, resolved.message);
  const r = await runAgentOperation('cancel_checkout', { checkout_id: req.params.id, reason: req.body?.reason }, requestOrigin(req), resolved.agent);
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
    name: 'search_merchants',
    description: 'Descubre comercios verificados en Perú dentro de la red Kuota filtrando por texto, categoría, distrito o zona.',
    inputSchema: { type: 'object', properties: { q: { type: 'string' }, category: { type: 'string' }, district: { type: 'string' } } }
  },
  {
    name: 'search_catalog',
    description: 'Búsqueda multi-comercio en tiempo real con precio en soles (IGV incluido), stock disponible, presupuesto máximo y distrito.',
    inputSchema: {
      type: 'object',
      properties: {
        q: { type: 'string' },
        slug: { type: 'string' },
        category: { type: 'string' },
        collection: { type: 'string' },
        district: { type: 'string' },
        presupuesto_max_soles: { type: 'number' },
        max_price_cents: { type: 'integer' },
        in_stock_only: { type: 'boolean' }
      }
    }
  },
  {
    name: 'create_checkout',
    description: 'Abre una sesión de checkout con estado persistente (Persona ↔ Comercio ↔ Cotización) con reserva de precios por 30 minutos.',
    inputSchema: {
      type: 'object',
      properties: {
        slug: { type: 'string' },
        items: { type: 'array', items: { type: 'object', properties: { product_id: { type: 'string' }, qty: { type: 'integer' } }, required: ['product_id', 'qty'] } },
        delivery_type: { type: 'string', enum: ['PICKUP', 'LOCAL', 'PROVINCE'] },
        district: { type: 'string' },
        delivery_address: { type: 'string' },
        buyer_name: { type: 'string' },
        buyer_phone: { type: 'string' },
        mandate_id: { type: 'string' }
      },
      required: ['slug', 'items']
    }
  },
  {
    name: 'get_checkout',
    description: 'Consulta el estado actualizado de una sesión de checkout reconciliada con el pedido real del comercio.',
    inputSchema: { type: 'object', properties: { checkout_id: { type: 'string' } }, required: ['checkout_id'] }
  },
  {
    name: 'update_checkout',
    description: 'Actualiza productos, dirección, método de entrega, comprobante o mandato AP2 dentro de una sesión de checkout abierta.',
    inputSchema: {
      type: 'object',
      properties: {
        checkout_id: { type: 'string' },
        items: { type: 'array' },
        delivery_type: { type: 'string', enum: ['PICKUP', 'LOCAL', 'PROVINCE'] },
        delivery_district: { type: 'string' },
        delivery_address: { type: 'string' },
        mandate_id: { type: 'string' },
        payment_proof_ref: { type: 'string' }
      },
      required: ['checkout_id']
    }
  },
  {
    name: 'complete_checkout',
    description: 'Confirma y cierra la sesión de checkout: ejecuta pago delegado si incluye mandato AP2 válido del comprador o genera cupón 360 Pay (Yape/Plin/bancos) con boleta SUNAT.',
    inputSchema: {
      type: 'object',
      properties: {
        checkout_id: { type: 'string' },
        mandate_id: { type: 'string' },
        buyer_name: { type: 'string' }
      },
      required: ['checkout_id']
    }
  },
  {
    name: 'cancel_checkout',
    description: 'Cancela una sesión de checkout abierta o pedido antes del pago y libera el stock reservado.',
    inputSchema: { type: 'object', properties: { checkout_id: { type: 'string' }, reason: { type: 'string' } }, required: ['checkout_id'] }
  },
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
  },
  {
    name: 'merchant_get_store',
    description: 'Consulta la configuración de la Tienda Agéntica, catálogo y pedidos recientes del comercio autenticado (requiere Bearer kmc_...).',
    inputSchema: { type: 'object', properties: {} }
  },
  {
    name: 'merchant_upsert_store',
    description: 'Crea o actualiza la Tienda Agéntica del comercio (título, slug, colores, horario, WhatsApp, modo de agentes) sincronizando con la app y Studio.',
    inputSchema: {
      type: 'object',
      properties: {
        title: { type: 'string' },
        slug: { type: 'string' },
        tagline: { type: 'string' },
        hero_title: { type: 'string' },
        hero_subtitle: { type: 'string' },
        whatsapp_phone: { type: 'string' },
        theme_color: { type: 'string' },
        schedule_text: { type: 'string' },
        agents_mode: { type: 'string', enum: ['ALL', 'KUOTA_ONLY', 'NONE'] },
        publish: { type: 'boolean' },
        idempotency_key: { type: 'string' }
      }
    }
  },
  {
    name: 'merchant_create_product',
    description: 'Crea un producto publicado atómicamente en el catálogo móvil y la tienda web (/t/:slug) sincronizando por SSE. Soporta idempotency_key.',
    inputSchema: {
      type: 'object',
      properties: {
        name: { type: 'string' },
        price_soles: { type: 'number' },
        price_cents: { type: 'number' },
        stock: { type: 'number' },
        category: { type: 'string' },
        description: { type: 'string' },
        photo_url: { type: 'string' },
        sku: { type: 'string' },
        tags: { type: 'array', items: { type: 'string' } },
        variants: { type: 'array', items: { type: 'object' } },
        idempotency_key: { type: 'string' }
      },
      required: ['name']
    }
  },
  {
    name: 'merchant_update_product',
    description: 'Actualiza precio, stock, descripción o visibilidad de un producto existente del comercio sincronizando al instante con la app y Studio.',
    inputSchema: {
      type: 'object',
      properties: {
        product_id: { type: 'string' },
        name: { type: 'string' },
        price_soles: { type: 'number' },
        price_cents: { type: 'number' },
        stock: { type: 'number' },
        category: { type: 'string' },
        description: { type: 'string' },
        photo_url: { type: 'string' },
        visible: { type: 'boolean' },
        idempotency_key: { type: 'string' }
      },
      required: ['product_id']
    }
  },
  {
    name: 'merchant_delete_product',
    description: 'Elimina un producto del catálogo móvil y lo archiva en la tienda web sincronizando por SSE.',
    inputSchema: {
      type: 'object',
      properties: { product_id: { type: 'string' } },
      required: ['product_id']
    }
  },
  {
    name: 'merchant_list_orders',
    description: 'Lista los pedidos recientes de la Tienda Agéntica del comercio autenticado.',
    inputSchema: {
      type: 'object',
      properties: {
        status: { type: 'string', description: 'Filtro opcional: PENDING_PAYMENT, PAID, ACCEPTED, SHIPPED, DELIVERED, CANCELLED' },
        limit: { type: 'number' }
      }
    }
  },
  {
    name: 'merchant_update_order_status',
    description: 'Acepta, marca en camino o rechaza un pedido de tu tienda sincronizando con la app, Studio y WhatsApp del comprador.',
    inputSchema: {
      type: 'object',
      properties: {
        order_id: { type: 'string' },
        action: { type: 'string', enum: ['accept', 'ship', 'reject'] },
        reason: { type: 'string' }
      },
      required: ['order_id', 'action']
    }
  }
];

const SUPPORTED_MCP_VERSIONS = new Set(['2024-11-05', '2025-03-26', '2025-06-18', '2025-11-25']);

// CORS y cabeceras estándar MCP Streamable HTTP (Claude.ai, ChatGPT, Grok, MCP Inspector)
mcpRouter.use((req, res, next) => {
  const reqOrigin = headerString(req, 'origin');
  res.setHeader('Access-Control-Allow-Origin', reqOrigin || '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, DELETE, OPTIONS');
  res.setHeader(
    'Access-Control-Allow-Headers',
    'Content-Type, Accept, Authorization, X-Kuota-Agent-Key, X-Agent-Name, Mcp-Session-Id, MCP-Protocol-Version, Last-Event-ID'
  );
  res.setHeader('Access-Control-Expose-Headers', 'Mcp-Session-Id, MCP-Protocol-Version');
  res.setHeader('Vary', 'Origin, Accept');
  if (req.method === 'OPTIONS') return res.status(204).end();
  next();
});

mcpRouter.get('/', (req, res) => {
  const accept = (headerString(req, 'accept') || '').toLowerCase();
  const wantsSse = accept.includes('text/event-stream') && !accept.includes('text/html');
  if (wantsSse) {
    const incomingSid = headerString(req, 'mcp-session-id');
    res.status(200);
    res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
    res.setHeader('Cache-Control', 'no-cache, no-transform');
    res.setHeader('Connection', 'keep-alive');
    res.setHeader('X-Accel-Buffering', 'no');
    res.setHeader('MCP-Protocol-Version', '2025-06-18');
    if (incomingSid) res.setHeader('Mcp-Session-Id', incomingSid);
    res.flushHeaders?.();
    res.write(': kuota-mcp-streamable-http-ready\n\n');

    const heartbeat = setInterval(() => {
      if (!res.writableEnded) res.write(': ping\n\n');
    }, 20_000);
    heartbeat.unref?.();

    let closed = false;
    const cleanup = () => {
      if (closed) return;
      closed = true;
      clearInterval(heartbeat);
      unsubShut();
      if (!res.writableEnded) res.end();
    };
    const unsubShut = onStreamShutdown(cleanup);
    req.on('close', cleanup);
    req.on('aborted', cleanup);
    return;
  }

  res.setHeader('MCP-Protocol-Version', '2025-06-18');
  res.json({
    server: 'kuota-agentic-commerce-mcp',
    version: '5.2.0',
    protocolVersion: '2025-06-18',
    transport: 'streamable-http',
    oauth21: true,
    endpoints: ['/api/v1/mcp', '/mcp', '/mcp/store', '/mcp/merchant'],
    tools: MCP_TOOLS.map((t) => t.name)
  });
});

mcpRouter.delete('/', (_req, res) => {
  res.status(204).end();
});

async function handleMcpRpcItem(
  msg: Record<string, any>,
  req: Request
): Promise<{ notification: true } | { notification: false; httpStatus?: number; sessionId?: string; protocolVersion?: string; payload: Record<string, unknown> }> {
  const hasId = msg && Object.prototype.hasOwnProperty.call(msg, 'id') && msg.id !== undefined;
  const rpcId = hasId ? msg.id : null;
  const method = typeof msg?.method === 'string' ? msg.method : '';

  // Notificaciones JSON-RPC 2.0 (ej. notifications/initialized, notifications/cancelled): 202 Accepted sin cuerpo
  if (!hasId || method.startsWith('notifications/')) {
    return { notification: true };
  }

  if (method === 'initialize') {
    const requestedVer = typeof msg?.params?.protocolVersion === 'string' ? msg.params.protocolVersion : '';
    const protocolVersion = SUPPORTED_MCP_VERSIONS.has(requestedVer) ? requestedVer : '2025-06-18';
    const sessionId = headerString(req, 'mcp-session-id') || `mcp_${randomToken(16)}`;
    return {
      notification: false,
      sessionId,
      protocolVersion,
      payload: {
        jsonrpc: '2.0',
        id: rpcId,
        result: {
          protocolVersion,
          capabilities: {
            tools: { listChanged: false },
            resources: { listChanged: false },
            prompts: { listChanged: false }
          },
          serverInfo: { name: 'kuota-agentic-commerce-mcp', version: '5.2.0' },
          instructions:
            'Servidor MCP oficial de Kuota Agentic Commerce (Perú). Permite descubrir comercios verificados, buscar catálogos con stock real, cotizar envíos, completar checkouts (360 Pay o mandatos AP2) y, tras iniciar sesión con tu cuenta de comercio por OAuth 2.1 (/mcp/store), crear, editar o eliminar productos y gestionar pedidos de tu tienda directamente desde cualquier LLM.'
        }
      }
    };
  }

  if (method === 'ping') {
    return { notification: false, payload: { jsonrpc: '2.0', id: rpcId, result: {} } };
  }

  if (method === 'tools/list') {
    return { notification: false, payload: { jsonrpc: '2.0', id: rpcId, result: { tools: MCP_TOOLS } } };
  }

  if (method === 'resources/list') {
    return {
      notification: false,
      payload: {
        jsonrpc: '2.0',
        id: rpcId,
        result: {
          resources: [
            {
              uri: 'kuota://ucp',
              name: 'Kuota UCP Discovery',
              description: 'Manifiesto Universal Commerce Protocol v5.0 de Kuota Agentic Commerce Perú',
              mimeType: 'application/json'
            }
          ]
        }
      }
    };
  }

  if (method === 'resources/templates/list') {
    return { notification: false, payload: { jsonrpc: '2.0', id: rpcId, result: { resourceTemplates: [] } } };
  }

  if (method === 'resources/read') {
    const uri = String(msg?.params?.uri || '');
    if (uri === 'kuota://ucp') {
      const origin = requestOrigin(req);
      return {
        notification: false,
        payload: {
          jsonrpc: '2.0',
          id: rpcId,
          result: {
            contents: [
              {
                uri: 'kuota://ucp',
                mimeType: 'application/json',
                text: JSON.stringify({
                  protocol: 'ucp/2026-01',
                  version: '5.2.0',
                  platform: 'Kuota Agentic Commerce',
                  country: 'PE',
                  currency: 'PEN',
                  mcp_endpoints: [`${origin}/api/v1/mcp`, `${origin}/mcp`, `${origin}/mcp/store`],
                  oauth_authorization_server: `${origin}/.well-known/oauth-authorization-server`,
                  ucp_discovery: `${origin}/.well-known/ucp`,
                  tools: MCP_TOOLS.map((t) => t.name)
                })
              }
            ]
          }
        }
      };
    }
    return {
      notification: false,
      payload: { jsonrpc: '2.0', id: rpcId, error: { code: -32002, message: `Recurso no encontrado: ${uri}` } }
    };
  }

  if (method === 'prompts/list') {
    return {
      notification: false,
      payload: {
        jsonrpc: '2.0',
        id: rpcId,
        result: {
          prompts: [
            {
              name: 'comprar_en_kuota',
              description: 'Busca comercios y productos con stock real en Kuota Perú dentro de un presupuesto y crea un checkout.',
              arguments: [{ name: 'pedido', description: 'Qué busca el comprador, presupuesto y distrito', required: true }]
            }
          ]
        }
      }
    };
  }

  if (method === 'prompts/get') {
    const promptName = String(msg?.params?.name || '');
    if (promptName === 'comprar_en_kuota') {
      const pedido = String(msg?.params?.arguments?.pedido || 'productos disponibles');
      return {
        notification: false,
        payload: {
          jsonrpc: '2.0',
          id: rpcId,
          result: {
            description: 'Flujo guiado de compra agéntica en Kuota Perú',
            messages: [
              {
                role: 'user',
                content: {
                  type: 'text',
                  text: `Usa search_merchants y search_catalog para encontrar las mejores opciones verificadas en Kuota Perú para: "${pedido}". Luego cotiza con create_checkout antes de confirmar.`
                }
              }
            ]
          }
        }
      };
    }
    return {
      notification: false,
      payload: { jsonrpc: '2.0', id: rpcId, error: { code: -32602, message: `Prompt no encontrado: ${promptName}` } }
    };
  }

  if (method === 'logging/setLevel') {
    return { notification: false, payload: { jsonrpc: '2.0', id: rpcId, result: {} } };
  }

  if (method === 'tools/call') {
    const resolved = await resolveExternalAgent(req, 'MCP');
    if (!resolved.ok) {
      return {
        notification: false,
        httpStatus: resolved.status,
        payload: {
          jsonrpc: '2.0',
          id: rpcId,
          error: { code: -32001, message: resolved.message, data: { code: resolved.code } }
        }
      };
    }
    const toolName = String(msg?.params?.name || '');
    const toolArgs = (msg?.params?.arguments && typeof msg.params.arguments === 'object' ? msg.params.arguments : {}) as Record<string, any>;
    const rawIdemKey =
      (typeof toolArgs.idempotency_key === 'string' && toolArgs.idempotency_key.trim()) ||
      (headerString(req, 'idempotency-key') || '').trim();
    const idemKey = rawIdemKey ? rawIdemKey.slice(0, 96) : '';
    const isMutatingTool = new Set([
      'create_checkout',
      'complete_checkout',
      'order.create',
      'merchant_upsert_store',
      'merchant_create_product',
      'merchant_update_product',
      'merchant_delete_product',
      'merchant_update_order_status'
    ]).has(toolName);

    if (idemKey && isMutatingTool) {
      const cached = (await db
        .prepare(
          'SELECT response_status, response_json FROM mcp_tool_idempotency WHERE agent_id = ? AND tool_name = ? AND idempotency_key = ? AND expires_at > ?'
        )
        .get(resolved.agent.id, toolName, idemKey, nowIso())) as { response_status: number; response_json: string } | undefined;
      if (cached) {
        const body = { ...JSON.parse(cached.response_json), idempotent_replayed: true };
        return {
          notification: false,
          payload: {
            jsonrpc: '2.0',
            id: rpcId,
            result: {
              isError: cached.response_status >= 400,
              content: [{ type: 'text', text: JSON.stringify(body) }],
              structuredContent: body
            }
          }
        };
      }
    }

    const r = await runAgentOperation(toolName, toolArgs, requestOrigin(req), resolved.agent);
    if (idemKey && isMutatingTool && r.status < 500) {
      const ts = nowIso();
      const exp = addMinutes(new Date(ts), 24 * 60).toISOString();
      await db
        .prepare(
          `INSERT INTO mcp_tool_idempotency (agent_id, tool_name, idempotency_key, response_status, response_json, created_at, expires_at)
           VALUES (?, ?, ?, ?, ?, ?, ?)
           ON CONFLICT (agent_id, tool_name, idempotency_key) DO NOTHING`
        )
        .run(resolved.agent.id, toolName, idemKey, r.status, JSON.stringify(r.body), ts, exp)
        .catch(() => {});
    }

    return {
      notification: false,
      payload: {
        jsonrpc: '2.0',
        id: rpcId,
        result: {
          isError: r.status >= 400,
          content: [{ type: 'text', text: JSON.stringify(r.body) }],
          structuredContent: r.body
        }
      }
    };
  }

  return {
    notification: false,
    payload: { jsonrpc: '2.0', id: rpcId, error: { code: -32601, message: `Método MCP no soportado: ${method}` } }
  };
}

mcpRouter.post('/', agentPublicLimiter, async (req, res) => {
  const body = req.body;
  if (!body || typeof body !== 'object') {
    return res.status(400).json({ jsonrpc: '2.0', id: null, error: { code: -32600, message: 'Solicitud JSON-RPC 2.0 inválida.' } });
  }

  const incomingSid = headerString(req, 'mcp-session-id');
  const incomingVer = headerString(req, 'mcp-protocol-version') || '';
  if (incomingSid) res.setHeader('Mcp-Session-Id', incomingSid);
  res.setHeader('MCP-Protocol-Version', SUPPORTED_MCP_VERSIONS.has(incomingVer) ? incomingVer : '2025-06-18');

  if (Array.isArray(body)) {
    if (body.length === 0) {
      return res.status(400).json({ jsonrpc: '2.0', id: null, error: { code: -32600, message: 'Lote JSON-RPC vacío.' } });
    }
    const responses: Array<Record<string, unknown>> = [];
    for (const item of body) {
      const out = await handleMcpRpcItem(item, req);
      if (!out.notification) {
        if (out.sessionId) res.setHeader('Mcp-Session-Id', out.sessionId);
        if (out.protocolVersion) res.setHeader('MCP-Protocol-Version', out.protocolVersion);
        responses.push(out.payload);
      }
    }
    if (responses.length === 0) return res.status(202).end();
    return res.status(200).json(responses);
  }

  const out = await handleMcpRpcItem(body as Record<string, any>, req);
  if (out.notification) {
    return res.status(202).end();
  }
  if (out.sessionId) res.setHeader('Mcp-Session-Id', out.sessionId);
  if (out.protocolVersion) res.setHeader('MCP-Protocol-Version', out.protocolVersion);
  return res.status(out.httpStatus ?? 200).json(out.payload);
});

// ── /mcp/store (y /mcp/merchant) · Endpoint MCP con Login OAuth 2.1 obligatorio ──
// Al conectar esta URL en Claude.ai, ChatGPT o cualquier LLM, el reto HTTP 401 + WWW-Authenticate
// abre automáticamente la pantalla oficial de login Kuota (Celular + PIN) y vincula la tienda del comercio.
mcpStoreRouter.use((req, res, next) => {
  const reqOrigin = headerString(req, 'origin');
  res.setHeader('Access-Control-Allow-Origin', reqOrigin || '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, DELETE, OPTIONS');
  res.setHeader(
    'Access-Control-Allow-Headers',
    'Content-Type, Accept, Authorization, X-Kuota-Agent-Key, X-Agent-Name, Mcp-Session-Id, MCP-Protocol-Version, Last-Event-ID, Idempotency-Key'
  );
  res.setHeader('Access-Control-Expose-Headers', 'Mcp-Session-Id, MCP-Protocol-Version, WWW-Authenticate');
  res.setHeader('Vary', 'Origin, Accept');
  if (req.method === 'OPTIONS') return res.status(204).end();
  next();
});

mcpStoreRouter.use(async (req, res, next) => {
  const origin = requestOrigin(req);
  const basePath = req.baseUrl === '/mcp/merchant' ? '/mcp/merchant' : '/mcp/store';
  const resourceMetaUrl = `${origin}/.well-known/oauth-protected-resource${basePath}`;
  const challenge = `Bearer realm="Kuota Store MCP", resource_metadata="${resourceMetaUrl}", scope="store_read store_write catalog_write orders_manage"`;
  const resolved = await resolveExternalAgent(req, 'MCP');
  if (!resolved.ok || !resolved.agent.merchantId) {
    res.setHeader('WWW-Authenticate', challenge);
    return res.status(401).json({
      error: 'unauthorized',
      error_description: 'Inicia sesión con tu cuenta de comercio Kuota (OAuth 2.1) para gestionar tu tienda y agregar productos desde tu LLM.',
      resource_metadata: resourceMetaUrl,
      authorization_server: `${origin}/.well-known/oauth-authorization-server`
    });
  }
  next();
});

mcpStoreRouter.use('/', mcpRouter);
