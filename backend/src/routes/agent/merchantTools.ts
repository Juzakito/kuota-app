// Operaciones MCP de administración de Tienda Agéntica para comercios autenticados (OAuth 2.1 / Bearer kmc_...)
// Incluye CRUD de tienda/productos, carga masiva transaccional (hasta 100 ítems), alojamiento propio de fotos y gestión de pedidos.
import crypto from 'node:crypto';
import { db } from '../../db/database.js';
import { randomId } from '../../security/crypto.js';
import { nowIso } from '../../security/time.js';
import {
  ensureDefaultDeliveryMethods,
  formatOrderRow,
  getEnrichedStoreCatalog,
  transitionAgenticOrder
} from '../../services/agenticCommerce.service.js';
import { emitMerchantSync } from '../../services/paymentEventsBus.js';
import { extForMime, getMediaStorageProvider, isObjectStorageConfigured, putMediaObject } from '../../services/mediaStorage.service.js';
import { upsertProductEmbedding } from '../../services/semanticSearch.service.js';
import {
  getMerchantReconciliationOverview,
  importBankStatementEntries,
  parseBankStatementCsv,
  type ParsedStatementRow,
  type PaymentChannel
} from '../../services/reconciliation.service.js';
import { slugifyStoreName } from '../store.routes.js';

export interface ResolvedAgent {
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
  guestSeed?: string | null;
}

export interface AgentOpResult {
  status: number;
  body: Record<string, unknown>;
}

const MAX_MEDIA_BYTES = 900 * 1024; // 900 KB decodificados

function detectImageMime(buf: Buffer): 'image/jpeg' | 'image/png' | 'image/webp' | null {
  if (buf.length < 16) return null;
  if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return 'image/jpeg';
  if (buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47 && buf[4] === 0x0d && buf[5] === 0x0a && buf[6] === 0x1a && buf[7] === 0x0a) {
    return 'image/png';
  }
  if (buf.subarray(0, 4).toString('ascii') === 'RIFF' && buf.subarray(8, 12).toString('ascii') === 'WEBP') {
    return 'image/webp';
  }
  return null;
}

function normalizePhotoUrls(photoUrl: unknown, photos: unknown): string[] {
  const isSafe = (u: string) => /^https:\/\//i.test(u) || u.startsWith('/api/v1/public/product-media/') || /^http:\/\/(127\.0\.0\.1|localhost)(:\d+)?\/api\/v1\/public\/product-media\//i.test(u);
  if (Array.isArray(photos)) {
    return photos
      .map((u) => String(u || '').trim().slice(0, 500))
      .filter(isSafe)
      .slice(0, 8);
  }
  if (typeof photoUrl === 'string' && isSafe(photoUrl.trim())) {
    return [photoUrl.trim().slice(0, 500)];
  }
  return [];
}

/** Valida bytes reales (JPEG/PNG/WebP) y persiste la foto en store_product_media con URL pública inmutable. */
export async function saveValidatedProductMedia(
  merchantId: string,
  rawBase64: unknown,
  origin: string
): Promise<
  | { ok: true; media_id: string; token: string; mime_type: string; bytes: number; media_url: string }
  | { ok: false; status: number; code: string; message: string }
> {
  if (typeof rawBase64 !== 'string' || !rawBase64.trim()) {
    return { ok: false, status: 422, code: 'IMAGE_REQUIRED', message: 'Envía image_base64 con una imagen JPEG, PNG o WebP.' };
  }
  const cleaned = rawBase64.trim().replace(/^data:image\/(jpeg|jpg|png|webp);base64,/i, '').replace(/\s+/g, '');
  if (!/^[A-Za-z0-9+/=]+$/.test(cleaned)) {
    return { ok: false, status: 422, code: 'IMAGE_BASE64_INVALID', message: 'La cadena base64 de la imagen no es válida.' };
  }
  const buf = Buffer.from(cleaned, 'base64');
  if (buf.length < 32) {
    return { ok: false, status: 422, code: 'IMAGE_TOO_SMALL', message: 'La imagen es demasiado pequeña o está dañada.' };
  }
  if (buf.length > MAX_MEDIA_BYTES) {
    return { ok: false, status: 413, code: 'IMAGE_TOO_LARGE', message: 'La foto supera el máximo permitido de 900 KB.' };
  }
  const mime = detectImageMime(buf);
  if (!mime) {
    return { ok: false, status: 422, code: 'IMAGE_FORMAT_UNSUPPORTED', message: 'Solo se permiten imágenes reales JPEG, PNG o WebP.' };
  }

  const mediaId = randomId('pmed', 8);
  const token = crypto.randomBytes(16).toString('hex'); // 32 hex chars
  const ts = nowIso();
  const s3Key = `merchants/${merchantId}/media/${token}.${extForMime(mime)}`;
  let storageProvider: 'S3' | 'VERCEL_BLOB' | 'POSTGRES' = 'POSTGRES';
  let storageKey: string | null = null;
  let storedB64 = '';

  if (isObjectStorageConfigured()) {
    const uploaded = await putMediaObject(s3Key, buf, mime);
    if (uploaded) {
      storageProvider = getMediaStorageProvider() === 'vercel_blob' ? 'VERCEL_BLOB' : 'S3';
      storageKey = s3Key;
    } else {
      storedB64 = buf.toString('base64');
    }
  } else {
    storedB64 = buf.toString('base64');
  }

  await db
    .prepare(
      `INSERT INTO store_product_media (id, merchant_id, token, mime_type, image_b64, size_bytes, storage_provider, storage_key, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
    )
    .run(mediaId, merchantId, token, mime, storedB64, buf.length, storageProvider, storageKey, ts);

  return {
    ok: true,
    media_id: mediaId,
    token,
    mime_type: mime,
    bytes: buf.length,
    media_url: `${origin}/api/v1/public/product-media/${token}`
  };
}

export async function recordMerchantMcpActivity(params: {
  merchantId: string;
  connectorId?: string | null;
  clientName: string;
  toolName: string;
  summary: string;
  statusCode: number;
}): Promise<void> {
  await db
    .prepare(
      `INSERT INTO merchant_mcp_activity (id, merchant_id, connector_id, client_name, tool_name, summary, status_code, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
    )
    .run(
      randomId('mact', 8),
      params.merchantId,
      params.connectorId ?? null,
      params.clientName.slice(0, 60),
      params.toolName.slice(0, 60),
      params.summary.slice(0, 220),
      params.statusCode,
      nowIso()
    )
    .catch(() => {});
}

export function isMerchantAdminOperation(op: string): boolean {
  return op.startsWith('merchant_');
}

export async function runMerchantAdminOperation(
  op: string,
  args: Record<string, any>,
  origin: string,
  agent: ResolvedAgent
): Promise<AgentOpResult | null> {
  if (!isMerchantAdminOperation(op)) return null;

  if (!agent.merchantId) {
    return {
      status: 401,
      body: {
        error: {
          code: 'MERCHANT_CONNECTOR_REQUIRED',
          message: 'Inicia sesión con tu cuenta de comercio por OAuth 2.1 en /mcp/store (Bearer kmc_...) para gestionar tu tienda.'
        }
      }
    };
  }

  const merchantId = agent.merchantId;

  if (op === 'merchant_get_store') {
    const store = (await db.prepare('SELECT * FROM merchant_stores WHERE merchant_id = ?').get(merchantId)) as Record<string, any> | undefined;
    const products = await getEnrichedStoreCatalog(merchantId, { onlyVisible: false, includeHidden: true, forAgent: false });
    const orders = (await db
      .prepare('SELECT id, status, total_cents, buyer_name, channel, created_at FROM store_orders WHERE merchant_id = ? ORDER BY created_at DESC LIMIT 10')
      .all(merchantId)) as Array<Record<string, any>>;
    return {
      status: 200,
      body: {
        merchant_id: merchantId,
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
    if (!agent.rucVerified) {
      return { status: 403, body: { error: { code: 'RUC_REQUIRED', message: 'Formaliza tu RUC 10/20 en Kuota antes de publicar tu Tienda Agéntica.' } } };
    }
    const existing = (await db.prepare('SELECT * FROM merchant_stores WHERE merchant_id = ?').get(merchantId)) as Record<string, any> | undefined;
    const title = typeof args.title === 'string' && args.title.trim().length >= 2
      ? args.title.trim().slice(0, 80)
      : String(existing?.title || agent.merchantName || 'Mi Tienda Kuota');
    const rawSlug = slugifyStoreName(typeof args.slug === 'string' && args.slug.trim() ? args.slug : existing?.slug || title, merchantId);
    const conflict = (await db.prepare('SELECT merchant_id FROM merchant_stores WHERE slug = ? AND merchant_id <> ?').get(rawSlug, merchantId)) as { merchant_id: string } | undefined;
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
      .run(merchantId, rawSlug, title, tagline, whatsappPhone, publish, status, agentsMode !== 'NONE', agentsMode, scheduleText, themeColor, heroTitle, heroSubtitle, publish ? ts : null, ts, ts);

    await ensureDefaultDeliveryMethods(merchantId);
    emitMerchantSync(merchantId, 'store', 'store.updated', rawSlug, 'agent');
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
    const photos = normalizePhotoUrls(args.photo_url, args.photos);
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
        .run(prodId, merchantId, name, priceCents, stock, ts, ts);
      await db
        .prepare(
          `INSERT INTO store_products
             (id, merchant_id, product_id, description, category, photos_json, variants_json, stock, reserved_stock, visible, status, hidden_from_storefront, agent_excluded, sku, tags_json, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, 0, TRUE, 'PUBLISHED', FALSE, FALSE, ?, ?, ?)`
        )
        .run(spId, merchantId, prodId, description, category, JSON.stringify(photos), JSON.stringify(variants), stock, sku, JSON.stringify(tags), ts);
    });

    await upsertProductEmbedding(merchantId, prodId).catch(() => {});
    emitMerchantSync(merchantId, 'catalog', 'product.created', prodId, 'agent');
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
    const productId = String(args.product_id || '').trim();
    const existing = (await db
      .prepare('SELECT * FROM products WHERE id = ? AND merchant_id = ? AND deleted_at IS NULL')
      .get(productId, merchantId)) as Record<string, any> | undefined;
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
    const hasPhotos = Object.prototype.hasOwnProperty.call(args, 'photos') || Object.prototype.hasOwnProperty.call(args, 'photo_url');
    const nextPhotos = hasPhotos ? normalizePhotoUrls(args.photo_url, args.photos) : null;
    const ts = nowIso();

    await db.tx(async () => {
      await db
        .prepare('UPDATE products SET name = ?, price_cents = ?, stock = ?, updated_at = ? WHERE id = ? AND merchant_id = ?')
        .run(nextName, nextPrice, nextStock, ts, productId, merchantId);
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
          merchantId
        );
    });

    await upsertProductEmbedding(merchantId, productId).catch(() => {});
    emitMerchantSync(merchantId, 'catalog', 'product.updated', productId, 'agent');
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
    const productId = String(args.product_id || '').trim();
    const ts = nowIso();
    const upd = await db
      .prepare('UPDATE products SET deleted_at = ?, updated_at = ? WHERE id = ? AND merchant_id = ? AND deleted_at IS NULL')
      .run(ts, ts, productId, merchantId);
    if (upd.changes === 0) {
      return { status: 404, body: { error: { code: 'PRODUCT_NOT_FOUND', message: 'Producto no encontrado en tu catálogo.' } } };
    }
    await db
      .prepare("UPDATE store_products SET visible = FALSE, status = 'ARCHIVED', updated_at = ? WHERE product_id = ? AND merchant_id = ?")
      .run(ts, productId, merchantId);
    emitMerchantSync(merchantId, 'catalog', 'product.deleted', productId, 'agent');
    return { status: 200, body: { product_id: productId, deleted: true, synced_to_app_and_studio: true } };
  }

  if (op === 'merchant_bulk_upsert_products') {
    const rawItems = Array.isArray(args.items) ? args.items : [];
    if (rawItems.length === 0) {
      return { status: 422, body: { error: { code: 'ITEMS_REQUIRED', message: 'Envía un arreglo items con al menos 1 producto.' } } };
    }
    if (rawItems.length > 100) {
      return { status: 422, body: { error: { code: 'BATCH_TOO_LARGE', message: 'Máximo 100 productos por lote. Divide el catálogo en bloques de 100.' } } };
    }
    const mode = args.mode === 'create_only' ? 'create_only' : 'upsert';
    const ts = nowIso();

    const existingRows = (await db
      .prepare(
        `SELECT p.id, p.name, p.price_cents, p.stock, sp.sku, sp.description, sp.category, sp.photos_json, sp.variants_json, sp.tags_json, sp.visible
         FROM products p
         LEFT JOIN store_products sp ON sp.product_id = p.id AND sp.merchant_id = p.merchant_id
         WHERE p.merchant_id = ? AND p.deleted_at IS NULL`
      )
      .all(merchantId)) as Array<Record<string, any>>;

    const bySku = new Map<string, Record<string, any>>();
    const byName = new Map<string, Record<string, any>>();
    for (const r of existingRows) {
      if (r.sku) bySku.set(String(r.sku).trim().toLowerCase(), r);
      byName.set(String(r.name).trim().toLowerCase(), r);
    }

    let createdCount = 0;
    let updatedCount = 0;
    let skippedCount = 0;
    const errors: Array<{ index: number; name?: string; error: string }> = [];
    const results: Array<Record<string, unknown>> = [];

    await db.tx(async () => {
      for (let i = 0; i < rawItems.length; i++) {
        const it = (rawItems[i] && typeof rawItems[i] === 'object' ? rawItems[i] : {}) as Record<string, any>;
        const name = typeof it.name === 'string' ? it.name.replace(/[\u0000-\u001f<>]/g, '').trim().slice(0, 90) : '';
        if (name.length < 2) {
          errors.push({ index: i, error: 'Nombre requerido (mín. 2 caracteres).' });
          continue;
        }
        const priceCents = Number.isFinite(Number(it.price_cents)) && Number(it.price_cents) > 0
          ? Math.round(Number(it.price_cents))
          : Number.isFinite(Number(it.price_soles)) && Number(it.price_soles) > 0
            ? Math.round(Number(it.price_soles) * 100)
            : 0;
        if (priceCents < 100) {
          errors.push({ index: i, name, error: 'Precio inválido (mín. S/ 1.00).' });
          continue;
        }
        const sku = typeof it.sku === 'string' && it.sku.trim() ? it.sku.trim().slice(0, 40) : null;
        const stock = it.stock === null || it.stock === undefined || it.stock === ''
          ? null
          : Math.max(0, Math.min(100_000, Math.round(Number(it.stock))));
        const category = typeof it.category === 'string' && it.category.trim() ? it.category.trim().slice(0, 40) : 'General';
        const description = typeof it.description === 'string' ? it.description.trim().slice(0, 500) : '';
        const tags = Array.isArray(it.tags) ? it.tags.map((t: unknown) => String(t).trim().slice(0, 28)).filter(Boolean).slice(0, 10) : [];
        const photos = normalizePhotoUrls(it.photo_url, it.photos);
        const variants = Array.isArray(it.variants) ? it.variants.slice(0, 8) : [];
        const visible = typeof it.visible === 'boolean' ? it.visible : true;

        const matched = (sku ? bySku.get(sku.toLowerCase()) : undefined) ?? byName.get(name.toLowerCase());
        if (matched) {
          if (mode === 'create_only') {
            skippedCount++;
            results.push({ index: i, action: 'skipped', product_id: matched.id, name: matched.name, sku: matched.sku ?? null });
            continue;
          }
          const prodId = String(matched.id);
          await db
            .prepare('UPDATE products SET name = ?, price_cents = ?, stock = ?, updated_at = ? WHERE id = ? AND merchant_id = ?')
            .run(name, priceCents, stock, ts, prodId, merchantId);

          const hasSp = matched.category !== null || matched.sku !== null || matched.photos_json !== null;
          if (hasSp) {
            await db
              .prepare(
                `UPDATE store_products
                 SET stock = ?,
                     description = CASE WHEN ? <> '' THEN ? ELSE description END,
                     category = ?,
                     photos_json = CASE WHEN ? THEN ? ELSE photos_json END,
                     variants_json = CASE WHEN ? THEN ? ELSE variants_json END,
                     tags_json = CASE WHEN ? THEN ? ELSE tags_json END,
                     sku = COALESCE(?, sku),
                     visible = ?,
                     status = 'PUBLISHED',
                     updated_at = ?
                 WHERE product_id = ? AND merchant_id = ?`
              )
              .run(
                stock,
                description,
                description,
                category,
                photos.length > 0,
                JSON.stringify(photos),
                variants.length > 0,
                JSON.stringify(variants),
                tags.length > 0,
                JSON.stringify(tags),
                sku,
                visible,
                ts,
                prodId,
                merchantId
              );
          } else {
            await db
              .prepare(
                `INSERT INTO store_products
                   (id, merchant_id, product_id, description, category, photos_json, variants_json, stock, reserved_stock, visible, status, hidden_from_storefront, agent_excluded, sku, tags_json, updated_at)
                 VALUES (?, ?, ?, ?, ?, ?, ?, ?, 0, ?, 'PUBLISHED', FALSE, FALSE, ?, ?, ?)
                 ON CONFLICT (product_id) DO UPDATE SET
                   stock = excluded.stock, category = excluded.category, visible = excluded.visible, updated_at = excluded.updated_at`
              )
              .run(randomId('sp', 8), merchantId, prodId, description, category, JSON.stringify(photos), JSON.stringify(variants), stock, visible, sku, JSON.stringify(tags), ts);
          }
          updatedCount++;
          results.push({ index: i, action: 'updated', product_id: prodId, name, price_cents: priceCents, price_soles: Number((priceCents / 100).toFixed(2)), stock, sku });
        } else {
          const prodId = randomId('prod', 8);
          const spId = randomId('sp', 8);
          await db
            .prepare(
              `INSERT INTO products (id, merchant_id, name, price_cents, stock, is_frequent, created_at, updated_at)
               VALUES (?, ?, ?, ?, ?, 0, ?, ?)`
            )
            .run(prodId, merchantId, name, priceCents, stock, ts, ts);
          await db
            .prepare(
              `INSERT INTO store_products
                 (id, merchant_id, product_id, description, category, photos_json, variants_json, stock, reserved_stock, visible, status, hidden_from_storefront, agent_excluded, sku, tags_json, updated_at)
               VALUES (?, ?, ?, ?, ?, ?, ?, ?, 0, ?, 'PUBLISHED', FALSE, FALSE, ?, ?, ?)`
            )
            .run(spId, merchantId, prodId, description, category, JSON.stringify(photos), JSON.stringify(variants), stock, visible, sku, JSON.stringify(tags), ts);

          const createdRow = { id: prodId, name, sku, category, photos_json: JSON.stringify(photos) };
          if (sku) bySku.set(sku.toLowerCase(), createdRow);
          byName.set(name.toLowerCase(), createdRow);
          createdCount++;
          results.push({ index: i, action: 'created', product_id: prodId, name, price_cents: priceCents, price_soles: Number((priceCents / 100).toFixed(2)), stock, sku });
        }
      }
    });

    if (createdCount > 0 || updatedCount > 0) {
      for (const r of results) {
        if ((r.action === 'created' || r.action === 'updated') && typeof r.product_id === 'string') {
          await upsertProductEmbedding(merchantId, r.product_id).catch(() => {});
        }
      }
      emitMerchantSync(merchantId, 'catalog', 'catalog.bulk_upserted', `${createdCount}+${updatedCount}`, 'agent');
    }

    return {
      status: createdCount > 0 || updatedCount > 0 ? 200 : errors.length > 0 ? 422 : 200,
      body: {
        mode,
        total_received: rawItems.length,
        created_count: createdCount,
        updated_count: updatedCount,
        skipped_count: skippedCount,
        error_count: errors.length,
        errors,
        items: results,
        synced_to_app_and_studio: createdCount > 0 || updatedCount > 0
      }
    };
  }

  if (op === 'merchant_upload_product_photo') {
    const saved = await saveValidatedProductMedia(merchantId, args.image_base64, origin);
    if (!saved.ok) {
      return { status: saved.status, body: { error: { code: saved.code, message: saved.message } } };
    }

    let attachedProductId: string | null = null;
    const productId = typeof args.product_id === 'string' ? args.product_id.trim() : '';
    if (productId) {
      const sp = (await db
        .prepare('SELECT product_id, photos_json FROM store_products WHERE product_id = ? AND merchant_id = ?')
        .get(productId, merchantId)) as { product_id: string; photos_json?: string | null } | undefined;
      if (!sp) {
        return {
          status: 404,
          body: {
            error: { code: 'PRODUCT_NOT_FOUND', message: 'La imagen se subió pero el product_id no existe en tu tienda.' },
            media_url: saved.media_url
          }
        };
      }
      const prevPhotos: string[] = sp.photos_json ? JSON.parse(String(sp.photos_json)) : [];
      const nextPhotos = args.replace_existing === true ? [saved.media_url] : [saved.media_url, ...prevPhotos.filter((u) => u !== saved.media_url)].slice(0, 8);
      await db
        .prepare('UPDATE store_products SET photos_json = ?, updated_at = ? WHERE product_id = ? AND merchant_id = ?')
        .run(JSON.stringify(nextPhotos), nowIso(), productId, merchantId);
      attachedProductId = productId;
      emitMerchantSync(merchantId, 'catalog', 'product.photo_uploaded', productId, 'agent');
    }

    return {
      status: 201,
      body: {
        media_id: saved.media_id,
        media_url: saved.media_url,
        mime_type: saved.mime_type,
        bytes: saved.bytes,
        attached_product_id: attachedProductId,
        synced_to_app_and_studio: Boolean(attachedProductId)
      }
    };
  }

  if (op === 'merchant_list_orders') {
    const statusFilter = typeof args.status === 'string' && args.status.trim() ? args.status.trim().toUpperCase() : null;
    const limit = Math.max(1, Math.min(50, Number(args.limit) || 20));
    const rows = statusFilter
      ? ((await db
          .prepare('SELECT * FROM store_orders WHERE merchant_id = ? AND status = ? ORDER BY created_at DESC LIMIT ?')
          .all(merchantId, statusFilter, limit)) as Array<Record<string, any>>)
      : ((await db
          .prepare('SELECT * FROM store_orders WHERE merchant_id = ? ORDER BY created_at DESC LIMIT ?')
          .all(merchantId, limit)) as Array<Record<string, any>>);
    return { status: 200, body: { count: rows.length, orders: rows.map(formatOrderRow) } };
  }

  if (op === 'merchant_update_order_status') {
    const orderId = String(args.order_id || '').trim();
    const action = String(args.action || '').toLowerCase();
    if (!['accept', 'ship', 'reject'].includes(action)) {
      return { status: 422, body: { error: { code: 'INVALID_ACTION', message: 'Usa action: accept, ship o reject.' } } };
    }
    const tr = await transitionAgenticOrder(orderId, action as 'accept' | 'ship' | 'reject', {
      merchantId,
      reason: typeof args.reason === 'string' ? args.reason.trim().slice(0, 180) : undefined
    });
    if (!tr.ok) return { status: tr.status, body: { error: { code: tr.code, message: tr.message } } };
    return { status: 200, body: { order: tr.order, synced_to_app_and_studio: true } };
  }

  if (op === 'merchant_reconcile_status') {
    const overview = await getMerchantReconciliationOverview(merchantId);
    return { status: 200, body: overview };
  }

  if (op === 'merchant_import_bank_statement') {
    const defaultBank = typeof args.default_bank === 'string' && args.default_bank.trim() ? args.default_bank.trim().toUpperCase().slice(0, 24) : 'BCP';
    let entries: ParsedStatementRow[] = [];
    let skipped = 0;

    if (typeof args.csv === 'string' && args.csv.trim()) {
      const parsed = parseBankStatementCsv(args.csv, defaultBank);
      entries = parsed.entries;
      skipped = parsed.skipped;
    } else if (Array.isArray(args.entries)) {
      for (const raw of args.entries.slice(0, 500)) {
        if (!raw || typeof raw !== 'object') { skipped++; continue; }
        const amountCents = Number.isFinite(Number(raw.amount_cents)) && Number(raw.amount_cents) >= 50
          ? Math.round(Number(raw.amount_cents))
          : Number.isFinite(Number(raw.amount_soles)) && Number(raw.amount_soles) >= 0.5
            ? Math.round(Number(raw.amount_soles) * 100)
            : 0;
        if (amountCents < 50) { skipped++; continue; }
        const ch = ['YAPE', 'PLIN', 'BANK'].includes(String(raw.channel || '').toUpperCase())
          ? (String(raw.channel).toUpperCase() as PaymentChannel)
          : 'BANK';
        entries.push({
          bank_name: String(raw.bank_name || defaultBank).toUpperCase().slice(0, 24),
          channel: ch,
          amount_cents: amountCents,
          operation_ref: typeof raw.operation_ref === 'string' && raw.operation_ref.trim() ? raw.operation_ref.trim().toUpperCase().slice(0, 40) : null,
          security_code: typeof raw.security_code === 'string' && /^\d{3}$/.test(raw.security_code.trim()) ? raw.security_code.trim() : null,
          payer_name: typeof raw.payer_name === 'string' && raw.payer_name.trim() ? raw.payer_name.trim().slice(0, 80) : null,
          description: typeof raw.description === 'string' ? raw.description.trim().slice(0, 200) : '',
          occurred_at: typeof raw.occurred_at === 'string' && !Number.isNaN(Date.parse(raw.occurred_at)) ? new Date(raw.occurred_at).toISOString() : nowIso()
        });
      }
    } else {
      return { status: 422, body: { error: { code: 'STATEMENT_INPUT_REQUIRED', message: 'Envía csv o entries con los abonos del estado de cuenta.' } } };
    }

    if (entries.length === 0) {
      return { status: 422, body: { error: { code: 'NO_VALID_CREDITS', message: 'No se encontraron abonos entrantes válidos en el extracto.' } } };
    }

    const res = await importBankStatementEntries({
      merchantId,
      source: 'MCP_IMPORT',
      entries
    });
    return { status: 201, body: { ...res, skipped_rows: skipped, synced_to_app_and_studio: true } };
  }

  return null;
}
