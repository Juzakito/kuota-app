// Fase 3 · Tienda Agentic Commerce:
//   - Generación en 1 clic a partir de Mi catálogo (V5), solo comercios formales (RUC).
//   - API pública de catálogo (/public/:slug) + Manifiesto estructurado para agentes de IA (/public/:slug/agent-manifest.json).
//   - Creación de pedidos web / agente de compras con conciliación automática en sales, boleta electrónica y cashback 2.5%.
import { Router, type Request } from 'express';
import { v4 as uuidv4 } from 'uuid';
import { db } from '../db/database.js';
import { config } from '../security/config.js';
import { randomId } from '../security/crypto.js';
import { audit } from '../security/audit.js';
import { rateLimit } from '../security/guards.js';
import { clientIp, fail } from '../security/http.js';
import { getMerchantProfile } from '../security/merchantContext.js';
import { formatSoles, nowIso } from '../security/time.js';
import { emitElectronicBoleta } from '../integrations/sunatBilling.js';
import { creditCashbackForPosSale } from '../services/cashback.service.js';
import {
  buildPay360Instructions,
  createAgenticOrder,
  ensureDefaultDeliveryMethods,
  formatOrderRow,
  getEnrichedStoreCatalog,
  releaseExpiredReservations,
  transitionAgenticOrder,
  type DeliveryType
} from '../services/agenticCommerce.service.js';

export const storeRouter = Router();

const publicOrderLimiter = rateLimit({ name: 'store-public-orders', windowMs: 60_000, max: 60 });

export function slugifyStoreName(input: string, fallbackSuffix = 'tienda'): string {
  const cleaned = input
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 40);
  return cleaned.length >= 3 ? cleaned : `kuota-${fallbackSuffix.slice(-6).toLowerCase()}`;
}

export function requestOrigin(req: Request): string {
  const proto = String(req.headers['x-forwarded-proto'] || req.protocol || 'https').split(',')[0].trim();
  const host = String(req.headers['x-forwarded-host'] || req.get('host') || 'kuota-app-production.up.railway.app').split(',')[0].trim();
  return `${proto}://${host}`;
}

export interface StoreOrderItemInput {
  product_id: string;
  name: string;
  price_cents: number;
  qty: number;
}

export interface CreateStoreOrderParams {
  storeSlug: string;
  merchantId: string;
  buyerId?: string | null;
  buyerName: string | null;
  buyerPhone: string | null;
  channel: 'WEB_STORE' | 'BUYER_AGENT' | 'WHATSAPP_CATALOG';
  paymentMethod: 'KUOTA_BALANCE' | 'KUOTA_PAYMENTS' | 'YAPE_PLIN';
  items: StoreOrderItemInput[];
  autoMarkPaid: boolean;
}

/**
 * Crea un pedido en store_orders y, si queda pagado (KUOTA_BALANCE o KUOTA_PAYMENTS),
 * lo concilia en sales, emite boleta electrónica automática (si es comercio formal),
 * acumula cashback 2.5% y notifica al comercio.
 */
export async function createStoreOrderAndReconcile(params: CreateStoreOrderParams) {
  const ts = nowIso();
  const orderId = 'ord_' + uuidv4().substring(0, 10);
  const totalCents = params.items.reduce((acc, it) => acc + it.price_cents * it.qty, 0);
  const concept = params.items
    .map((it) => (it.qty > 1 ? `${it.qty}x ${it.name}` : it.name))
    .join(', ')
    .slice(0, 140);

  const merchantRow = (await db
    .prepare(
      'SELECT id, ruc, ruc_verified, business_name, address, billing_series, billing_enabled FROM merchant_profiles WHERE id = ?'
    )
    .get(params.merchantId)) as Record<string, any> | undefined;

  let saleId: string | null = null;
  let boletaNumber: string | null = null;
  let cashbackCents = 0;

  if (params.autoMarkPaid) {
    saleId = 'sale_' + uuidv4().substring(0, 10);

    if (merchantRow?.ruc_verified === true && merchantRow.ruc && merchantRow.billing_enabled !== false) {
      const series = String(merchantRow.billing_series || 'B001').toUpperCase().slice(0, 4);
      await db.lock(`boleta:${params.merchantId}:${series}`);
      const seqRow = (await db
        .prepare('SELECT coalesce(max(correlative), 0) + 1 AS next_num FROM electronic_receipts WHERE merchant_id = ? AND series = ?')
        .get(params.merchantId, series)) as { next_num: number } | undefined;
      const correlative = Number(seqRow?.next_num || 1);
      boletaNumber = `${series}-${String(correlative).padStart(6, '0')}`;
      const igvCents = Math.round(totalCents - totalCents / 1.18);
      const emission = await emitElectronicBoleta({
        merchantRuc: String(merchantRow.ruc),
        merchantName: String(merchantRow.business_name || 'Comercio Kuota'),
        merchantAddress: merchantRow.address ?? null,
        series,
        correlative,
        customerName: params.buyerName || 'Cliente Tienda Kuota',
        concept: concept || 'Pedido Tienda Agentic',
        amountCents: totalCents,
        issuedAtIso: ts
      });

      await db
        .prepare(
          `INSERT INTO electronic_receipts
           (id, merchant_id, payment_link_id, sale_id, receipt_type, series, correlative, number, customer_name, customer_phone, concept, amount_cents, igv_cents, currency, issuer_ruc, issuer_name, provider_status, sunat_hash, pdf_url, xml_url, ose_provider, sunat_accepted, sent_via_whatsapp, issued_at)
           VALUES (?, ?, NULL, ?, 'BOLETA', ?, ?, ?, ?, ?, ?, ?, ?, 'PEN', ?, ?, ?, ?, ?, ?, ?, ?, FALSE, ?)`
        )
        .run(
          randomId('bol', 8),
          params.merchantId,
          saleId,
          series,
          correlative,
          boletaNumber,
          params.buyerName || 'Cliente Tienda Kuota',
          params.buyerPhone,
          concept || 'Pedido Tienda Agentic',
          totalCents,
          igvCents,
          String(merchantRow.ruc),
          String(merchantRow.business_name || 'Comercio Kuota'),
          emission.status,
          emission.sunat_hash,
          emission.pdf_url,
          emission.xml_url,
          emission.provider,
          emission.sunat_accepted,
          ts
        );
    }

    const saleSource = params.channel === 'BUYER_AGENT' ? 'AGENT_POS' : 'PAYMENT_LINK';
    await db
      .prepare(
        `INSERT INTO sales (id, merchant_id, source, amount_cents, concept, operation_ref, payer_name, channel_type, status, boleta_number, verified, occurred_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, 'ONLINE', 'VALIDATED', ?, 1, ?)`
      )
      .run(
        saleId,
        params.merchantId,
        saleSource,
        totalCents,
        `${params.channel === 'BUYER_AGENT' ? 'Agente IA · ' : 'Tienda · '}${concept}`.slice(0, 160),
        orderId.toUpperCase(),
        params.buyerName || 'Comprador Kuota',
        boletaNumber,
        ts
      );

    // Pre-scoring + Cashback 2.5%
    const pts = Math.max(5, Math.floor(totalCents / 1000));
    await db
      .prepare("INSERT INTO score_events (id, merchant_id, type, points, ref_id) VALUES (?, ?, 'VERIFIED_SALE', ?, ?)")
      .run(randomId('sev', 8), params.merchantId, pts, saleId);
    await db.prepare('UPDATE credit_scores SET score = LEAST(850, score + ?) WHERE merchant_id = ?').run(pts, params.merchantId);

    cashbackCents = await creditCashbackForPosSale(db, params.merchantId, saleId, totalCents, ts);

    await db
      .prepare(
        `INSERT INTO merchant_notifications (id, merchant_id, kind, title, body, ref_id, created_at)
         VALUES (?, ?, 'STORE_ORDER', ?, ?, ?, ?)`
      )
      .run(
        randomId('ntf', 8),
        params.merchantId,
        `Nuevo pedido ${params.channel === 'BUYER_AGENT' ? 'de Agente IA' : 'en tu Tienda'} · ${formatSoles(totalCents)}`,
        `${params.buyerName || 'Cliente'}: ${concept}${boletaNumber ? ` · Boleta ${boletaNumber}` : ''}${cashbackCents > 0 ? ` · +${formatSoles(cashbackCents)} cashback` : ''}`,
        saleId,
        ts
      );
  }

  const status = params.autoMarkPaid ? 'PAID' : 'PENDING';
  await db
    .prepare(
      `INSERT INTO store_orders (id, store_slug, merchant_id, buyer_id, buyer_name, buyer_phone, channel, items_json, total_cents, payment_method, status, sale_id, boleta_number, created_at, paid_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    )
    .run(
      orderId,
      params.storeSlug,
      params.merchantId,
      params.buyerId ?? null,
      params.buyerName,
      params.buyerPhone,
      params.channel,
      JSON.stringify(params.items),
      totalCents,
      params.paymentMethod,
      status,
      saleId,
      boletaNumber,
      ts,
      params.autoMarkPaid ? ts : null
    );

  return {
    id: orderId,
    store_slug: params.storeSlug,
    merchant_id: params.merchantId,
    channel: params.channel,
    items: params.items,
    total_cents: totalCents,
    payment_method: params.paymentMethod,
    status,
    sale_id: saleId,
    boleta_number: boletaNumber,
    cashback_cents: cashbackCents,
    created_at: ts,
    paid_at: params.autoMarkPaid ? ts : null
  };
}

// ── Rutas autenticadas del Comercio ───────────────────────────────────────────

storeRouter.get('/me', async (req, res) => {
  const merchant = (await getMerchantProfile(req)) as Record<string, any>;
  const isFormal = merchant.ruc_verified === true;
  await releaseExpiredReservations(String(merchant.id));

  const store = (await db
    .prepare('SELECT * FROM merchant_stores WHERE merchant_id = ?')
    .get(merchant.id)) as Record<string, any> | undefined;

  const catalog = await getEnrichedStoreCatalog(String(merchant.id), { onlyVisible: false, forAgent: false });
  const deliveryMethods = await ensureDefaultDeliveryMethods(String(merchant.id));

  const sub = (await db
    .prepare(
      "SELECT plan_code, status FROM merchant_subscriptions WHERE merchant_id = ? AND product_code = 'SALES_AGENT' AND status = 'ACTIVE' ORDER BY started_at DESC LIMIT 1"
    )
    .get(merchant.id)) as { plan_code: string; status: string } | undefined;

  const stats = (await db
    .prepare(
      `SELECT
         count(*) AS total_orders,
         coalesce(sum(CASE WHEN status IN ('PAID', 'ACCEPTED', 'SHIPPED', 'DELIVERED', 'FULFILLED') THEN 1 ELSE 0 END), 0) AS paid_orders,
         coalesce(sum(CASE WHEN status IN ('PAID', 'ACCEPTED', 'SHIPPED', 'DELIVERED', 'FULFILLED') THEN total_cents ELSE 0 END), 0) AS revenue_cents,
         coalesce(sum(CASE WHEN status IN ('PAID', 'ACCEPTED', 'SHIPPED', 'DELIVERED', 'FULFILLED') AND channel IN ('WEB', 'WEB_STORE') THEN total_cents ELSE 0 END), 0) AS web_cents,
         coalesce(sum(CASE WHEN status IN ('PAID', 'ACCEPTED', 'SHIPPED', 'DELIVERED', 'FULFILLED') AND channel IN ('WHATSAPP', 'WHATSAPP_CATALOG') THEN total_cents ELSE 0 END), 0) AS whatsapp_cents,
         coalesce(sum(CASE WHEN status IN ('PAID', 'ACCEPTED', 'SHIPPED', 'DELIVERED', 'FULFILLED') AND channel IN ('KUOTA_AGENT', 'BUYER_AGENT') THEN total_cents ELSE 0 END), 0) AS kuota_agent_cents,
         coalesce(sum(CASE WHEN status IN ('PAID', 'ACCEPTED', 'SHIPPED', 'DELIVERED', 'FULFILLED') AND channel = 'EXTERNAL_AGENT' THEN total_cents ELSE 0 END), 0) AS external_agent_cents,
         coalesce(sum(CASE WHEN status = 'PAID' THEN 1 ELSE 0 END), 0) AS awaiting_accept_count
       FROM store_orders WHERE merchant_id = ?`
    )
    .get(merchant.id)) as Record<string, any>;

  const refundsRow = (await db
    .prepare("SELECT count(*) AS cnt FROM order_refunds WHERE merchant_id = ? AND status IN ('REQUESTED', 'APPROVED_AWAITING_PROOF', 'DISPUTED')")
    .get(merchant.id)) as { cnt: number };

  const origin = requestOrigin(req);
  const suggestedSlug = store?.slug || slugifyStoreName(String(merchant.business_name || 'mi-tienda'), String(merchant.id));

  res.json({
    is_formal: isFormal,
    merchant_name: merchant.business_name,
    merchant_zone: merchant.zone ?? null,
    merchant_district: merchant.district ?? null,
    merchant_address: merchant.address ?? null,
    has_agent_store_plan: sub?.plan_code === 'AGENT_STORE',
    active_agent_plan: sub?.plan_code ?? null,
    plan_pricing: { code: 'AGENT_STORE', name: 'Agente + Tienda', monthly_cents: 33700, conversations: '1,500+' },
    suggested_slug: suggestedSlug,
    store: store ?? null,
    storefront_url: store ? `${origin}/t/${store.slug}` : null,
    legacy_storefront_url: store ? `${origin}/tienda/${store.slug}` : null,
    agent_manifest_url: store ? `${origin}/api/v1/store/public/${store.slug}/agent-manifest.json` : null,
    ucp_url: store ? `${origin}/api/v1/ucp/stores/${store.slug}` : null,
    mcp_url: `${origin}/api/v1/mcp`,
    catalog_count: catalog.length,
    catalog,
    delivery_methods: deliveryMethods,
    pending_refunds_count: Number(refundsRow?.cnt || 0),
    stats: {
      total_orders: Number(stats?.total_orders || 0),
      paid_orders: Number(stats?.paid_orders || 0),
      revenue_cents: Number(stats?.revenue_cents || 0),
      awaiting_accept_count: Number(stats?.awaiting_accept_count || 0),
      by_channel: {
        web_cents: Number(stats?.web_cents || 0),
        whatsapp_cents: Number(stats?.whatsapp_cents || 0),
        kuota_agent_cents: Number(stats?.kuota_agent_cents || 0),
        external_agent_cents: Number(stats?.external_agent_cents || 0)
      }
    }
  });
});

storeRouter.put('/me', async (req, res) => {
  const merchant = (await getMerchantProfile(req)) as Record<string, any>;
  if (merchant.ruc_verified !== true) {
    return fail(res, 403, 'RUC_REQUIRED', 'La Tienda Agentic Commerce requiere RUC verificado para cobrar con Kuota Payments y emitir boletas.');
  }

  const b = (req.body ?? {}) as Record<string, any>;
  const existing = (await db
    .prepare('SELECT * FROM merchant_stores WHERE merchant_id = ?')
    .get(merchant.id)) as Record<string, any> | undefined;

  const rawSlug = typeof b.slug === 'string' && b.slug.trim()
    ? slugifyStoreName(b.slug.trim(), String(merchant.id))
    : existing?.slug || slugifyStoreName(String(merchant.business_name || 'mi-tienda'), String(merchant.id));

  if (!/^[a-z0-9][a-z0-9-]{2,47}$/.test(rawSlug)) {
    return fail(res, 422, 'SLUG_INVALID', 'El enlace de tienda debe tener entre 3 y 48 caracteres (letras, números o guiones).');
  }

  const taken = (await db
    .prepare('SELECT merchant_id FROM merchant_stores WHERE slug = ? AND merchant_id <> ?')
    .get(rawSlug, merchant.id)) as { merchant_id: string } | undefined;
  if (taken) {
    return fail(res, 409, 'SLUG_TAKEN', 'Ese enlace de tienda ya está en uso por otro comercio. Prueba otro nombre.');
  }

  const title = typeof b.title === 'string' && b.title.trim().length >= 2
    ? b.title.trim().slice(0, 80)
    : existing?.title || String(merchant.business_name || 'Mi Tienda Kuota');
  const tagline = typeof b.tagline === 'string'
    ? b.tagline.trim().slice(0, 140)
    : existing?.tagline ?? `Compra directo en ${title} · Envíos y pagos con 360 Pay`;
  const whatsappPhone = typeof b.whatsapp_phone === 'string' && b.whatsapp_phone.trim()
    ? b.whatsapp_phone.trim().slice(0, 20)
    : existing?.whatsapp_phone ?? null;
  const logoUrl = typeof b.logo_url === 'string' ? b.logo_url.trim().slice(0, 300) || null : existing?.logo_url ?? null;

  const nextStatus =
    typeof b.status === 'string' && ['DRAFT', 'LIVE', 'PAUSED'].includes(b.status)
      ? b.status
      : typeof b.active === 'boolean'
        ? b.active
          ? 'LIVE'
          : 'PAUSED'
        : existing?.status || 'LIVE';
  const active = nextStatus === 'LIVE';

  const agentsMode =
    typeof b.agents_mode === 'string' && ['ALL', 'KUOTA_ONLY', 'NONE'].includes(b.agents_mode)
      ? b.agents_mode
      : typeof b.accept_ai_agents === 'boolean'
        ? b.accept_ai_agents
          ? 'ALL'
          : 'NONE'
        : existing?.agents_mode || 'ALL';
  const acceptAiAgents = agentsMode !== 'NONE';

  const agentMaxOrderCents =
    b.agent_max_order_cents !== undefined && Number.isFinite(Number(b.agent_max_order_cents))
      ? Math.max(1000, Math.min(5_000_000, Math.round(Number(b.agent_max_order_cents))))
      : Number(existing?.agent_max_order_cents || 200000);

  const scheduleText =
    typeof b.schedule_text === 'string' && b.schedule_text.trim()
      ? b.schedule_text.trim().slice(0, 140)
      : existing?.schedule_text || 'Lunes a sábado 9:00 a.m. – 8:00 p.m.';
  const returnPolicyText =
    typeof b.return_policy_text === 'string' && b.return_policy_text.trim()
      ? b.return_policy_text.trim().slice(0, 400)
      : existing?.return_policy_text || 'Cambios y devoluciones dentro de los 7 días calendario presentando tu boleta y el producto en buen estado.';
  const returnWindowDays =
    b.return_window_days !== undefined && Number.isFinite(Number(b.return_window_days))
      ? Math.max(1, Math.min(30, Math.round(Number(b.return_window_days))))
      : Number(existing?.return_window_days || 7);

  const themeColor = typeof b.theme_color === 'string' && /^#[0-9a-fA-F]{6}$/.test(b.theme_color.trim())
    ? b.theme_color.trim()
    : existing?.theme_color || '#1a3bb0';
  const ts = nowIso();
  const publishedAt = active ? existing?.published_at || ts : existing?.published_at || null;

  await db
    .prepare(
      `INSERT INTO merchant_stores (
         merchant_id, slug, title, tagline, whatsapp_phone, logo_url,
         active, status, accept_ai_agents, agents_mode, agent_max_order_cents,
         schedule_text, return_policy_text, return_window_days, theme_color,
         published_at, created_at, updated_at
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT (merchant_id) DO UPDATE SET
         slug = excluded.slug,
         title = excluded.title,
         tagline = excluded.tagline,
         whatsapp_phone = excluded.whatsapp_phone,
         logo_url = excluded.logo_url,
         active = excluded.active,
         status = excluded.status,
         accept_ai_agents = excluded.accept_ai_agents,
         agents_mode = excluded.agents_mode,
         agent_max_order_cents = excluded.agent_max_order_cents,
         schedule_text = excluded.schedule_text,
         return_policy_text = excluded.return_policy_text,
         return_window_days = excluded.return_window_days,
         theme_color = excluded.theme_color,
         published_at = COALESCE(merchant_stores.published_at, excluded.published_at),
         updated_at = excluded.updated_at`
    )
    .run(
      merchant.id,
      rawSlug,
      title,
      tagline,
      whatsappPhone,
      logoUrl,
      active,
      nextStatus,
      acceptAiAgents,
      agentsMode,
      agentMaxOrderCents,
      scheduleText,
      returnPolicyText,
      returnWindowDays,
      themeColor,
      publishedAt,
      ts,
      ts
    );

  await ensureDefaultDeliveryMethods(String(merchant.id));
  const updated = (await db.prepare('SELECT * FROM merchant_stores WHERE merchant_id = ?').get(merchant.id)) as Record<string, any>;
  await audit({
    actorType: 'MERCHANT',
    actorId: merchant.id,
    action: active ? 'STORE_ACTIVATED' : 'STORE_PAUSED',
    target: rawSlug,
    result: 'OK',
    ip: clientIp(req)
  });

  const origin = requestOrigin(req);
  res.json({
    store: updated,
    storefront_url: `${origin}/t/${updated.slug}`,
    legacy_storefront_url: `${origin}/tienda/${updated.slug}`,
    ucp_url: `${origin}/api/v1/ucp/stores/${updated.slug}`,
    mcp_url: `${origin}/api/v1/mcp`,
    agent_manifest_url: `${origin}/api/v1/store/public/${updated.slug}/agent-manifest.json`
  });
});

// T5 / T6 · Publicar o pausar tienda (modo vacaciones sin perder catálogo)
storeRouter.post('/me/publish', async (req, res) => {
  const merchant = (await getMerchantProfile(req)) as Record<string, any>;
  if (merchant.ruc_verified !== true) return fail(res, 403, 'RUC_REQUIRED', 'Requiere RUC verificado para publicar tu tienda.');
  const ts = nowIso();
  const upd = await db
    .prepare("UPDATE merchant_stores SET active = TRUE, status = 'LIVE', published_at = COALESCE(published_at, ?), updated_at = ? WHERE merchant_id = ?")
    .run(ts, ts, merchant.id);
  if (upd.changes === 0) return fail(res, 404, 'STORE_NOT_CREATED', 'Primero configura tu tienda en Crear mi tienda (T1).');
  const store = (await db.prepare('SELECT * FROM merchant_stores WHERE merchant_id = ?').get(merchant.id)) as Record<string, any>;
  const origin = requestOrigin(req);
  res.json({ status: 'LIVE', store, storefront_url: `${origin}/t/${store.slug}` });
});

storeRouter.post('/me/pause', async (req, res) => {
  const merchant = (await getMerchantProfile(req)) as Record<string, any>;
  const ts = nowIso();
  await db.prepare("UPDATE merchant_stores SET active = FALSE, status = 'PAUSED', updated_at = ? WHERE merchant_id = ?").run(ts, merchant.id);
  res.json({ status: 'PAUSED', paused: true });
});

// T2 · Productos de la tienda (foto, descripción, stock, variantes, categoría, visible y exclusión de agentes)
storeRouter.get('/me/products', async (req, res) => {
  const merchant = (await getMerchantProfile(req)) as Record<string, any>;
  const items = await getEnrichedStoreCatalog(String(merchant.id), { onlyVisible: false, forAgent: false });
  res.json({ items });
});

storeRouter.put('/me/products/:productId', async (req, res) => {
  const merchant = (await getMerchantProfile(req)) as Record<string, any>;
  const prod = (await db
    .prepare('SELECT id, name, price_cents FROM products WHERE id = ? AND merchant_id = ? AND deleted_at IS NULL')
    .get(req.params.productId, merchant.id)) as { id: string; name: string; price_cents: number } | undefined;
  if (!prod) return fail(res, 404, 'PRODUCT_NOT_FOUND', 'Producto no encontrado en Mi catálogo.');

  const b = (req.body ?? {}) as Record<string, any>;
  const description = typeof b.description === 'string' ? b.description.trim().slice(0, 400) : '';
  const photos = Array.isArray(b.photos)
    ? b.photos.map((u: unknown) => String(u).trim()).filter((u: string) => /^https?:\/\/|^data:image\//.test(u)).slice(0, 5)
    : [];
  const category = typeof b.category === 'string' && b.category.trim() ? b.category.trim().slice(0, 50) : 'General';
  const variants = Array.isArray(b.variants) ? b.variants.slice(0, 8) : [];
  const stock = b.stock === null || b.stock === '' || b.stock === undefined ? null : Math.max(0, Math.min(99999, Math.floor(Number(b.stock))));
  const visible = typeof b.visible === 'boolean' ? b.visible : true;
  const agentExcluded = typeof b.agent_excluded === 'boolean' ? b.agent_excluded : false;
  const ts = nowIso();

  await db
    .prepare(
      `INSERT INTO store_products (id, merchant_id, product_id, description, photos_json, category, variants_json, stock, visible, agent_excluded, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT (product_id) DO UPDATE SET
         description = excluded.description,
         photos_json = excluded.photos_json,
         category = excluded.category,
         variants_json = excluded.variants_json,
         stock = excluded.stock,
         visible = excluded.visible,
         agent_excluded = excluded.agent_excluded,
         updated_at = excluded.updated_at`
    )
    .run(randomId('sp', 8), merchant.id, prod.id, description, JSON.stringify(photos), category, JSON.stringify(variants), stock, visible, agentExcluded, ts);

  const all = await getEnrichedStoreCatalog(String(merchant.id), { onlyVisible: false, forAgent: false });
  res.json({ product: all.find((p) => p.product_id === prod.id) ?? null });
});

storeRouter.post('/me/products/:productId/suggest-description', async (req, res) => {
  const merchant = (await getMerchantProfile(req)) as Record<string, any>;
  const prod = (await db
    .prepare('SELECT id, name, price_cents FROM products WHERE id = ? AND merchant_id = ? AND deleted_at IS NULL')
    .get(req.params.productId, merchant.id)) as { id: string; name: string; price_cents: number } | undefined;
  if (!prod) return fail(res, 404, 'PRODUCT_NOT_FOUND', 'Producto no encontrado.');
  const cat = typeof req.body?.category === 'string' && req.body.category.trim() ? req.body.category.trim() : String(merchant.category || 'calidad');
  const suggestion = `${prod.name} de ${merchant.business_name} (${cat}). Precio final ${formatSoles(Number(prod.price_cents))} con IGV y boleta electrónica automática. Disponible para recojo o entrega coordinada.`;
  res.json({ suggestion });
});

// T3 · Métodos de entrega (PICKUP, LOCAL por zonas, PROVINCE)
storeRouter.get('/me/delivery', async (req, res) => {
  const merchant = (await getMerchantProfile(req)) as Record<string, any>;
  const methods = await ensureDefaultDeliveryMethods(String(merchant.id));
  res.json({ methods });
});

storeRouter.put('/me/delivery', async (req, res) => {
  const merchant = (await getMerchantProfile(req)) as Record<string, any>;
  const rawMethods = Array.isArray(req.body?.methods) ? req.body.methods : [];
  if (!rawMethods.length) return fail(res, 422, 'DELIVERY_REQUIRED', 'Configura al menos un método de entrega.');

  const ts = nowIso();
  await db.tx(async () => {
    await db.prepare('DELETE FROM delivery_methods WHERE merchant_id = ?').run(merchant.id);
    for (const m of rawMethods.slice(0, 6)) {
      const type: DeliveryType = ['PICKUP', 'LOCAL', 'PROVINCE'].includes(m?.type) ? m.type : 'PICKUP';
      const label = typeof m?.label === 'string' && m.label.trim() ? m.label.trim().slice(0, 60) : type === 'PICKUP' ? 'Recojo en tienda' : type === 'LOCAL' ? 'Delivery local' : 'Envío a provincia';
      const zones = Array.isArray(m?.zones)
        ? m.zones.map((z: unknown) => String(z).trim()).filter(Boolean).slice(0, 20)
        : typeof m?.zones === 'string'
          ? m.zones.split(',').map((z: string) => z.trim()).filter(Boolean).slice(0, 20)
          : [];
      const feeCents = type === 'PICKUP' ? 0 : Math.max(0, Math.min(50_000, Math.round(Number(m?.fee_cents || 0))));
      const etaText = typeof m?.eta_text === 'string' && m.eta_text.trim() ? m.eta_text.trim().slice(0, 60) : 'Mismo día (2 a 4 h)';
      const active = m?.active !== false;
      await db
        .prepare(
          `INSERT INTO delivery_methods (id, merchant_id, type, label, zones_json, fee_cents, eta_text, active, created_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
        )
        .run(randomId('del', 8), merchant.id, type, label, JSON.stringify(zones), feeCents, etaText, active, ts);
    }
  });
  const methods = await ensureDefaultDeliveryMethods(String(merchant.id));
  res.json({ methods });
});

// T4 · Controles de Agentes de IA (ALL | KUOTA_ONLY | NONE + tope + productos excluidos)
storeRouter.put('/me/agents', async (req, res) => {
  const merchant = (await getMerchantProfile(req)) as Record<string, any>;
  const b = (req.body ?? {}) as Record<string, any>;
  const agentsMode = ['ALL', 'KUOTA_ONLY', 'NONE'].includes(b.agents_mode) ? b.agents_mode : 'ALL';
  const maxCents = Math.max(1000, Math.min(5_000_000, Math.round(Number(b.agent_max_order_cents || 200000))));
  const ts = nowIso();

  await db
    .prepare('UPDATE merchant_stores SET agents_mode = ?, accept_ai_agents = ?, agent_max_order_cents = ?, updated_at = ? WHERE merchant_id = ?')
    .run(agentsMode, agentsMode !== 'NONE', maxCents, ts, merchant.id);

  if (Array.isArray(b.excluded_product_ids)) {
    const excludedSet = new Set(b.excluded_product_ids.map((x: unknown) => String(x)));
    const prods = (await db.prepare('SELECT id FROM products WHERE merchant_id = ? AND deleted_at IS NULL').all(merchant.id)) as Array<{ id: string }>;
    for (const p of prods) {
      const ex = excludedSet.has(p.id);
      await db
        .prepare(
          `INSERT INTO store_products (id, merchant_id, product_id, agent_excluded, updated_at)
           VALUES (?, ?, ?, ?, ?)
           ON CONFLICT (product_id) DO UPDATE SET agent_excluded = excluded.agent_excluded, updated_at = excluded.updated_at`
        )
        .run(randomId('sp', 8), merchant.id, p.id, ex, ts);
    }
  }
  res.json({ agents_mode: agentsMode, agent_max_order_cents: maxCents, updated: true });
});

// O1 · Pedidos del comercio (filtrable por estado/canal, con datos de pago 360 Pay y devoluciones)
storeRouter.get('/me/orders', async (req, res) => {
  const merchant = (await getMerchantProfile(req)) as Record<string, any>;
  await releaseExpiredReservations(String(merchant.id));
  const statusFilter = typeof req.query.status === 'string' && req.query.status !== 'ALL' ? req.query.status.toUpperCase() : null;
  const channelFilter = typeof req.query.channel === 'string' && req.query.channel !== 'ALL' ? req.query.channel.toUpperCase() : null;

  const rows = (await db
    .prepare(
      `SELECT o.*,
              op.payment_code, op.status AS payment_status, op.expires_at AS payment_expires_at,
              op.paid_at AS payment_paid_at, op.settled_at AS payment_settled_at, op.pay360_fee_cents, op.kuota_fee_cents
       FROM store_orders o
       LEFT JOIN order_payments op ON op.order_id = o.id
       WHERE o.merchant_id = ?
       ORDER BY CASE WHEN o.status = 'PAID' THEN 0 ELSE 1 END, o.created_at DESC
       LIMIT 80`
    )
    .all(merchant.id)) as Array<Record<string, any>>;

  const refunds = (await db
    .prepare('SELECT * FROM order_refunds WHERE merchant_id = ? ORDER BY created_at DESC LIMIT 60')
    .all(merchant.id)) as Array<Record<string, any>>;
  const refundsByOrder = new Map<string, Record<string, any>[]>();
  for (const rf of refunds) {
    const list = refundsByOrder.get(String(rf.order_id)) || [];
    list.push(rf);
    refundsByOrder.set(String(rf.order_id), list);
  }

  const items = rows
    .filter((r) => (!statusFilter || String(r.status) === statusFilter) && (!channelFilter || String(r.channel) === channelFilter))
    .map((r) => ({
      ...formatOrderRow(r),
      payment: r.payment_code
        ? {
            payment_code: r.payment_code,
            status: r.payment_status,
            expires_at: r.payment_expires_at,
            paid_at: r.payment_paid_at,
            settled_at: r.payment_settled_at,
            pay360_fee_cents: Number(r.pay360_fee_cents || 382),
            kuota_fee_cents: Number(r.kuota_fee_cents || 500)
          }
        : null,
      refunds: refundsByOrder.get(String(r.id)) || []
    }));

  res.json({ items, refunds });
});

// O2 · Transiciones del pedido (Aceptar, Rechazar con motivo, En camino/Listo, Entregado con código de entrega, Cancelar)
storeRouter.post('/me/orders/:id/accept', async (req, res) => {
  const merchant = (await getMerchantProfile(req)) as Record<string, any>;
  const r = await transitionAgenticOrder(req.params.id, 'accept', { merchantId: String(merchant.id) });
  if (!r.ok) return fail(res, r.status, r.code, r.message);
  res.json(r.order);
});

storeRouter.post('/me/orders/:id/reject', async (req, res) => {
  const merchant = (await getMerchantProfile(req)) as Record<string, any>;
  const reason = typeof req.body?.reason === 'string' ? req.body.reason : 'Sin disponibilidad';
  const r = await transitionAgenticOrder(req.params.id, 'reject', { merchantId: String(merchant.id), reason });
  if (!r.ok) return fail(res, r.status, r.code, r.message);
  res.json(r.order);
});

storeRouter.post('/me/orders/:id/ship', async (req, res) => {
  const merchant = (await getMerchantProfile(req)) as Record<string, any>;
  const r = await transitionAgenticOrder(req.params.id, 'ship', { merchantId: String(merchant.id) });
  if (!r.ok) return fail(res, r.status, r.code, r.message);
  res.json(r.order);
});

storeRouter.post('/me/orders/:id/deliver', async (req, res) => {
  const merchant = (await getMerchantProfile(req)) as Record<string, any>;
  const code = typeof req.body?.delivery_code === 'string' ? req.body.delivery_code : '';
  const r = await transitionAgenticOrder(req.params.id, 'deliver', { merchantId: String(merchant.id), deliveryCode: code });
  if (!r.ok) return fail(res, r.status, r.code, r.message);
  res.json(r.order);
});

storeRouter.post('/me/orders/:id/fulfill', async (req, res) => {
  const merchant = (await getMerchantProfile(req)) as Record<string, any>;
  const order = (await db
    .prepare('SELECT * FROM store_orders WHERE id = ? AND merchant_id = ?')
    .get(req.params.id, merchant.id)) as Record<string, any> | undefined;
  if (!order) return fail(res, 404, 'ORDER_NOT_FOUND', 'Pedido no encontrado.');
  if (order.status === 'CANCELLED') return fail(res, 409, 'ORDER_CANCELLED', 'Este pedido está cancelado.');

  const ts = nowIso();
  await db
    .prepare("UPDATE store_orders SET status = 'FULFILLED', delivered_at = coalesce(delivered_at, ?), paid_at = coalesce(paid_at, ?) WHERE id = ? AND merchant_id = ?")
    .run(ts, ts, order.id, merchant.id);

  res.json({ id: order.id, status: 'FULFILLED' });
});

// O3 · Devoluciones y disputas (constancia de devolución por Yape/transferencia + Nota de Crédito)
storeRouter.get('/me/refunds', async (req, res) => {
  const merchant = (await getMerchantProfile(req)) as Record<string, any>;
  const rows = await db
    .prepare(
      `SELECT r.*, o.buyer_name, o.buyer_phone, o.boleta_number, o.total_cents AS order_total_cents
       FROM order_refunds r
       LEFT JOIN store_orders o ON o.id = r.order_id
       WHERE r.merchant_id = ?
       ORDER BY r.created_at DESC LIMIT 50`
    )
    .all(merchant.id);
  res.json({ items: rows });
});

storeRouter.post('/me/orders/:id/refunds/:refundId/resolve', async (req, res) => {
  const merchant = (await getMerchantProfile(req)) as Record<string, any>;
  const refund = (await db
    .prepare('SELECT * FROM order_refunds WHERE id = ? AND order_id = ? AND merchant_id = ?')
    .get(req.params.refundId, req.params.id, merchant.id)) as Record<string, any> | undefined;
  if (!refund) return fail(res, 404, 'REFUND_NOT_FOUND', 'Solicitud de devolución no encontrada.');

  const decision = req.body?.decision === 'REJECT' ? 'REJECT' : 'APPROVE';
  const ts = nowIso();

  if (decision === 'REJECT') {
    const responseText = typeof req.body?.response === 'string' && req.body.response.trim() ? req.body.response.trim().slice(0, 300) : 'Fuera de política de devolución.';
    await db
      .prepare("UPDATE order_refunds SET status = 'REJECTED', merchant_response = ?, resolved_at = ? WHERE id = ?")
      .run(responseText, ts, refund.id);
    return res.json({ id: refund.id, status: 'REJECTED', merchant_response: responseText });
  }

  const proofRef = typeof req.body?.proof_ref === 'string' ? req.body.proof_ref.trim().slice(0, 120) : '';
  const proofChannel = req.body?.proof_channel === 'TRANSFER' ? 'TRANSFER' : 'YAPE';
  if (proofRef.length < 3) {
    return fail(res, 422, 'PROOF_REQUIRED', 'Ingresa el número de operación o constancia de tu devolución (Yape/transferencia) ya que 360 Pay no procesa reembolsos por API.');
  }

  // Emitir correlativo de Nota de Crédito electrónica asociada
  const ncSeq = (await db
    .prepare("SELECT count(*) + 1 AS next_num FROM order_refunds WHERE merchant_id = ? AND credit_note_number IS NOT NULL")
    .get(merchant.id)) as { next_num: number };
  const creditNote = `NC01-${String(Number(ncSeq?.next_num || 1)).padStart(6, '0')}`;

  await db
    .prepare(
      `UPDATE order_refunds
       SET status = 'COMPLETED', proof_ref = ?, proof_channel = ?, merchant_response = ?, credit_note_number = ?, resolved_at = ?
       WHERE id = ?`
    )
    .run(proofRef, proofChannel, typeof req.body?.response === 'string' ? req.body.response.slice(0, 200) : 'Devolución completada con constancia', creditNote, ts, refund.id);

  await db.prepare("UPDATE store_orders SET status = 'REFUNDED' WHERE id = ?").run(refund.order_id);
  await db.prepare("UPDATE order_payments SET status = 'REFUNDED' WHERE order_id = ?").run(refund.order_id);

  res.json({ id: refund.id, status: 'COMPLETED', proof_ref: proofRef, proof_channel: proofChannel, credit_note_number: creditNote });
});

// ── Rutas públicas & Protocolo Agentic Commerce ───────────────────────────────

storeRouter.get('/public/directory', async (req, res) => {
  const rows = (await db
    .prepare(
      `SELECT ms.slug, ms.title, ms.tagline, ms.theme_color, ms.accept_ai_agents,
              mp.business_name, mp.category, mp.zone, mp.district,
              (SELECT count(*) FROM products p WHERE p.merchant_id = ms.merchant_id AND p.deleted_at IS NULL) AS product_count
       FROM merchant_stores ms
       JOIN merchant_profiles mp ON mp.id = ms.merchant_id
       WHERE ms.active = TRUE
       ORDER BY ms.updated_at DESC LIMIT 40`
    )
    .all()) as Array<Record<string, any>>;

  const origin = requestOrigin(req);
  res.json({
    stores: rows.map((r) => ({
      ...r,
      product_count: Number(r.product_count || 0),
      storefront_url: `${origin}/tienda/${r.slug}`,
      agent_manifest_url: `${origin}/api/v1/store/public/${r.slug}/agent-manifest.json`
    }))
  });
});

storeRouter.get('/public/:slug', async (req, res) => {
  const slug = String(req.params.slug || '').toLowerCase().trim();
  const row = (await db
    .prepare(
      `SELECT ms.*, mp.business_name, mp.category, mp.zone, mp.district, mp.ruc_verified
       FROM merchant_stores ms
       JOIN merchant_profiles mp ON mp.id = ms.merchant_id
       WHERE ms.slug = ? AND ms.active = TRUE`
    )
    .get(slug)) as Record<string, any> | undefined;

  if (!row) return fail(res, 404, 'STORE_NOT_FOUND', 'Esta tienda no existe o está pausada.');

  const products = (await db
    .prepare('SELECT id, name, price_cents, is_frequent FROM products WHERE merchant_id = ? AND deleted_at IS NULL ORDER BY is_frequent DESC, sort_order ASC LIMIT 50')
    .all(row.merchant_id)) as Array<Record<string, any>>;

  const origin = requestOrigin(req);
  res.json({
    store: {
      slug: row.slug,
      title: row.title,
      tagline: row.tagline,
      whatsapp_phone: row.whatsapp_phone,
      theme_color: row.theme_color,
      accept_ai_agents: Boolean(row.accept_ai_agents),
      business_name: row.business_name,
      category: row.category,
      zone: row.zone,
      district: row.district,
      ruc_verified: Boolean(row.ruc_verified)
    },
    currency: 'PEN',
    payment_methods: ['KUOTA_PAYMENTS', 'KUOTA_BALANCE', 'YAPE_PLIN'],
    products,
    storefront_url: `${origin}/tienda/${row.slug}`,
    agent_manifest_url: `${origin}/api/v1/store/public/${row.slug}/agent-manifest.json`
  });
});

storeRouter.get('/public/:slug/agent-manifest.json', async (req, res) => {
  const slug = String(req.params.slug || '').toLowerCase().trim();
  const row = (await db
    .prepare(
      `SELECT ms.*, mp.business_name, mp.category, mp.zone, mp.district, mp.ruc, mp.ruc_verified
       FROM merchant_stores ms
       JOIN merchant_profiles mp ON mp.id = ms.merchant_id
       WHERE ms.slug = ? AND ms.active = TRUE`
    )
    .get(slug)) as Record<string, any> | undefined;

  if (!row) return fail(res, 404, 'STORE_NOT_FOUND', 'Tienda no disponible.');

  const products = (await db
    .prepare('SELECT id, name, price_cents, is_frequent FROM products WHERE merchant_id = ? AND deleted_at IS NULL ORDER BY is_frequent DESC, sort_order ASC LIMIT 50')
    .all(row.merchant_id)) as Array<Record<string, any>>;

  const origin = requestOrigin(req);
  res.setHeader('Cache-Control', 'public, max-age=60');
  res.json({
    protocol: 'kuota-acp/1.0',
    generated_at: nowIso(),
    store: {
      slug: row.slug,
      title: row.title,
      tagline: row.tagline,
      accepts_ai_agents: Boolean(row.accept_ai_agents),
      storefront_url: `${origin}/tienda/${row.slug}`
    },
    merchant: {
      business_name: row.business_name,
      category: row.category,
      zone: row.zone,
      district: row.district,
      ruc_verified: Boolean(row.ruc_verified),
      ruc_masked: typeof row.ruc === 'string' && row.ruc.length === 11 ? `${'•'.repeat(8)}${row.ruc.slice(-3)}` : null
    },
    currency: 'PEN',
    catalog: products.map((p) => ({
      id: p.id,
      sku: `KUO-${String(p.id).slice(-6).toUpperCase()}`,
      name: p.name,
      price_cents: Number(p.price_cents),
      price_pen: Number((Number(p.price_cents) / 100).toFixed(2)),
      availability: 'IN_STOCK',
      frequent: Boolean(p.is_frequent)
    })),
    checkout: {
      order_endpoint: `${origin}/api/v1/store/public/${row.slug}/orders`,
      method: 'POST',
      accepted_payment_methods: ['KUOTA_BALANCE', 'KUOTA_PAYMENTS', 'YAPE_PLIN'],
      auto_electronic_boleta: Boolean(row.ruc_verified),
      commission_model: '1% + IGV Kuota Payments (0% recargo al comprador)'
    }
  });
});

storeRouter.post('/public/:slug/orders', publicOrderLimiter, async (req, res) => {
  const slug = String(req.params.slug || '').toLowerCase().trim();
  const store = (await db
    .prepare('SELECT * FROM merchant_stores WHERE slug = ? AND active = TRUE')
    .get(slug)) as Record<string, any> | undefined;
  if (!store) return fail(res, 404, 'STORE_NOT_FOUND', 'Esta tienda no existe o está pausada.');

  const b = (req.body ?? {}) as Record<string, any>;
  const rawItems = Array.isArray(b.items) ? b.items : [];
  if (!rawItems.length || rawItems.length > 25) {
    return fail(res, 422, 'ITEMS_REQUIRED', 'Agrega al menos 1 producto a tu pedido.');
  }

  const catalogRows = (await db
    .prepare('SELECT id, name, price_cents FROM products WHERE merchant_id = ? AND deleted_at IS NULL')
    .all(store.merchant_id)) as Array<{ id: string; name: string; price_cents: number }>;
  const catalogById = new Map(catalogRows.map((p) => [p.id, p]));

  const resolvedItems: StoreOrderItemInput[] = [];
  for (const item of rawItems) {
    const pid = String(item?.product_id || '').trim();
    const qty = Math.floor(Number(item?.qty ?? 1));
    const found = catalogById.get(pid);
    if (!found) return fail(res, 422, 'PRODUCT_NOT_IN_STORE', `Producto no encontrado en el catálogo de esta tienda.`);
    if (!Number.isFinite(qty) || qty < 1 || qty > 50) {
      return fail(res, 422, 'QTY_INVALID', 'Cantidad inválida (1 a 50 por producto).');
    }
    resolvedItems.push({
      product_id: found.id,
      name: found.name,
      price_cents: Number(found.price_cents),
      qty
    });
  }

  const paymentMethod = b.payment_method === 'PAY360_COUPON'
    ? 'PAY360_COUPON'
    : b.payment_method === 'YAPE_PLIN'
      ? 'YAPE_PLIN'
      : 'KUOTA_PAYMENTS';
  const channel = b.channel === 'WHATSAPP' || b.channel === 'WHATSAPP_CATALOG'
    ? 'WHATSAPP'
    : b.channel === 'WEB'
      ? 'WEB'
      : 'WEB_STORE';
  const buyerName = typeof b.buyer_name === 'string' && b.buyer_name.trim() ? b.buyer_name.trim().slice(0, 80) : 'Cliente Web';
  const buyerPhone = typeof b.buyer_phone === 'string' && b.buyer_phone.trim() ? b.buyer_phone.trim().slice(0, 20) : null;

  // Modo A oficial (ACTPRD §6): cupón 360 Pay con reserva de stock y código de entrega
  if (paymentMethod === 'PAY360_COUPON') {
    const created = await createAgenticOrder({
      slug: store.slug,
      items: rawItems.map((it: any) => ({
        product_id: String(it.product_id),
        qty: Math.max(1, Math.min(50, Math.floor(Number(it.qty || 1)))),
        ...(it.variant ? { variant: String(it.variant) } : {})
      })),
      buyerName,
      buyerPhone,
      channel: channel === 'WHATSAPP' ? 'WHATSAPP' : 'WEB',
      paymentMethod: 'PAY360_COUPON',
      deliveryType: (['PICKUP', 'LOCAL', 'PROVINCE'].includes(b.delivery_type) ? b.delivery_type : 'PICKUP') as DeliveryType,
      deliveryAddress: typeof b.delivery_address === 'string' ? b.delivery_address.trim().slice(0, 200) : null,
      deliveryDistrict: typeof b.delivery_district === 'string' ? b.delivery_district.trim().slice(0, 80) : null,
      autoMarkPaid: false
    });
    if (!created.ok) return fail(res, created.status, created.code, created.message);
    const cleanWa = String(store.whatsapp_phone || '').replace(/\D/g, '').replace(/^51(?=\d{9}$)/, '');
    const waText = `Hola ${store.title}, creé el pedido ${created.order.id} (código 360 Pay: ${created.payment?.payment_code}) por ${formatSoles(created.order.total_cents)}.`;
    return res.status(201).json({
      ...created.order,
      payment: created.payment,
      sandbox_mode: config.sandboxEnabled,
      whatsapp_url: `https://wa.me/${cleanWa.length === 9 ? '51' + cleanWa : ''}?text=${encodeURIComponent(waText)}`
    });
  }

  const autoMarkPaid = paymentMethod === 'KUOTA_PAYMENTS' && config.sandboxEnabled;
  const order = await db.tx(() =>
    createStoreOrderAndReconcile({
      storeSlug: store.slug,
      merchantId: store.merchant_id,
      buyerName,
      buyerPhone,
      channel: channel === 'WHATSAPP' ? 'WHATSAPP_CATALOG' : 'WEB_STORE',
      paymentMethod,
      items: resolvedItems,
      autoMarkPaid
    })
  );

  const summaryText = `Hola ${store.title}, hice el pedido ${order.id} (${resolvedItems.map((i) => `${i.qty}x ${i.name}`).join(', ')}) por ${formatSoles(order.total_cents)}.`;
  const cleanWa = String(store.whatsapp_phone || '').replace(/\D/g, '').replace(/^51(?=\d{9}$)/, '');
  const whatsappUrl = `https://wa.me/${cleanWa.length === 9 ? '51' + cleanWa : ''}?text=${encodeURIComponent(summaryText)}`;

  res.status(201).json({
    ...order,
    sandbox_mode: config.sandboxEnabled,
    whatsapp_url: whatsappUrl
  });
});

// W4 / W5 · Estado en vivo de un pedido web sin cuenta (polling automático 360 Pay + código de entrega + boleta)
storeRouter.get('/public/:slug/orders/:orderId', async (req, res) => {
  const slug = String(req.params.slug || '').toLowerCase().trim();
  const orderId = String(req.params.orderId || '').trim();
  const ord = (await db
    .prepare('SELECT * FROM store_orders WHERE id = ? AND store_slug = ?')
    .get(orderId, slug)) as Record<string, any> | undefined;
  if (!ord) return fail(res, 404, 'ORDER_NOT_FOUND', 'Pedido no encontrado.');
  const pay = (await db.prepare('SELECT * FROM order_payments WHERE order_id = ?').get(orderId)) as Record<string, any> | undefined;
  const store = (await db.prepare('SELECT title FROM merchant_stores WHERE slug = ?').get(slug)) as { title?: string } | undefined;
  const formatted = formatOrderRow(ord);
  res.json({
    order: {
      ...formatted,
      // El código de entrega solo se revela cuando el pago se confirmó
      delivery_code: ['PAID', 'ACCEPTED', 'SHIPPED', 'DELIVERED', 'FULFILLED'].includes(String(ord.status)) ? formatted.delivery_code : null
    },
    payment: pay
      ? {
          id: pay.id,
          provider: pay.provider,
          payment_code: pay.payment_code,
          qr_payload: pay.qr_payload,
          status: pay.status,
          expires_at: pay.expires_at,
          paid_at: pay.paid_at,
          mode: pay.mode,
          instructions: buildPay360Instructions(String(pay.payment_code), Number(pay.amount_cents), String(pay.expires_at), String(store?.title || 'Tienda Kuota'))
        }
      : null,
    sandbox_mode: config.sandboxEnabled
  });
});
