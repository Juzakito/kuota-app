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
  const store = (await db
    .prepare('SELECT * FROM merchant_stores WHERE merchant_id = ?')
    .get(merchant.id)) as Record<string, any> | undefined;

  const catalog = (await db
    .prepare('SELECT id, name, price_cents, is_frequent FROM products WHERE merchant_id = ? AND deleted_at IS NULL ORDER BY is_frequent DESC, sort_order ASC LIMIT 50')
    .all(merchant.id)) as Array<Record<string, any>>;

  const stats = (await db
    .prepare(
      `SELECT
         count(*) AS total_orders,
         coalesce(sum(CASE WHEN status IN ('PAID', 'FULFILLED') THEN 1 ELSE 0 END), 0) AS paid_orders,
         coalesce(sum(CASE WHEN status IN ('PAID', 'FULFILLED') THEN total_cents ELSE 0 END), 0) AS revenue_cents
       FROM store_orders WHERE merchant_id = ?`
    )
    .get(merchant.id)) as { total_orders: number; paid_orders: number; revenue_cents: number };

  const origin = requestOrigin(req);
  const suggestedSlug = store?.slug || slugifyStoreName(String(merchant.business_name || 'mi-tienda'), String(merchant.id));

  res.json({
    is_formal: isFormal,
    suggested_slug: suggestedSlug,
    store: store ?? null,
    storefront_url: store ? `${origin}/tienda/${store.slug}` : null,
    agent_manifest_url: store ? `${origin}/api/v1/store/public/${store.slug}/agent-manifest.json` : null,
    catalog_count: catalog.length,
    catalog,
    stats: {
      total_orders: Number(stats?.total_orders || 0),
      paid_orders: Number(stats?.paid_orders || 0),
      revenue_cents: Number(stats?.revenue_cents || 0)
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
    : existing?.tagline ?? `Compra directo en ${title} · Envíos y pagos con Kuota`;
  const whatsappPhone = typeof b.whatsapp_phone === 'string' && b.whatsapp_phone.trim()
    ? b.whatsapp_phone.trim().slice(0, 20)
    : existing?.whatsapp_phone ?? null;
  const active = typeof b.active === 'boolean' ? b.active : existing ? Boolean(existing.active) : true;
  const acceptAiAgents = typeof b.accept_ai_agents === 'boolean' ? b.accept_ai_agents : existing ? Boolean(existing.accept_ai_agents) : true;
  const themeColor = typeof b.theme_color === 'string' && /^#[0-9a-fA-F]{6}$/.test(b.theme_color.trim())
    ? b.theme_color.trim()
    : existing?.theme_color || '#1a3bb0';
  const ts = nowIso();

  await db
    .prepare(
      `INSERT INTO merchant_stores (merchant_id, slug, title, tagline, whatsapp_phone, active, accept_ai_agents, theme_color, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT (merchant_id) DO UPDATE SET
         slug = excluded.slug,
         title = excluded.title,
         tagline = excluded.tagline,
         whatsapp_phone = excluded.whatsapp_phone,
         active = excluded.active,
         accept_ai_agents = excluded.accept_ai_agents,
         theme_color = excluded.theme_color,
         updated_at = excluded.updated_at`
    )
    .run(merchant.id, rawSlug, title, tagline, whatsappPhone, active, acceptAiAgents, themeColor, ts, ts);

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
    storefront_url: `${origin}/tienda/${updated.slug}`,
    agent_manifest_url: `${origin}/api/v1/store/public/${updated.slug}/agent-manifest.json`
  });
});

storeRouter.get('/me/orders', async (req, res) => {
  const merchant = (await getMerchantProfile(req)) as Record<string, any>;
  const rows = (await db
    .prepare('SELECT * FROM store_orders WHERE merchant_id = ? ORDER BY created_at DESC LIMIT 50')
    .all(merchant.id)) as Array<Record<string, any>>;

  res.json({
    items: rows.map((r) => ({
      ...r,
      items: (() => {
        try { return JSON.parse(r.items_json || '[]'); } catch { return []; }
      })()
    }))
  });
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
    .prepare("UPDATE store_orders SET status = 'FULFILLED', paid_at = coalesce(paid_at, ?) WHERE id = ? AND merchant_id = ?")
    .run(ts, order.id, merchant.id);

  res.json({ id: order.id, status: 'FULFILLED' });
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

  const paymentMethod: 'KUOTA_PAYMENTS' | 'YAPE_PLIN' =
    b.payment_method === 'YAPE_PLIN' ? 'YAPE_PLIN' : 'KUOTA_PAYMENTS';
  const channel: 'WEB_STORE' | 'WHATSAPP_CATALOG' =
    b.channel === 'WHATSAPP_CATALOG' ? 'WHATSAPP_CATALOG' : 'WEB_STORE';
  const buyerName = typeof b.buyer_name === 'string' && b.buyer_name.trim() ? b.buyer_name.trim().slice(0, 80) : 'Cliente Web';
  const buyerPhone = typeof b.buyer_phone === 'string' && b.buyer_phone.trim() ? b.buyer_phone.trim().slice(0, 20) : null;

  const autoMarkPaid = paymentMethod === 'KUOTA_PAYMENTS' && config.sandboxEnabled;
  const order = await db.tx(() =>
    createStoreOrderAndReconcile({
      storeSlug: store.slug,
      merchantId: store.merchant_id,
      buyerName,
      buyerPhone,
      channel,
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
