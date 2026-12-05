// Fase 3 · Tienda web pública sin app (W1–W5 en /t/:slug y /tienda/:slug · ACTPRD §3 & §8).
// Auto-generada desde Mi catálogo (V5) + store_products + delivery_methods, sin CDNs externos:
//   W1 Portada (nombre, logo, horario, zonas, buscador, categorías, botón WhatsApp, UCP/MCP, Libro de Reclamaciones)
//   W2 Ficha de producto (foto, descripción, precio con IGV, variantes, stock disponible, Agregar)
//   W3 Carrito y entrega (método PICKUP/LOCAL/PROVINCE, dirección/distrito, datos del comprador, total con envío)
//   W4 Pago 360 Pay Modo A (código de pago + QR + vencimiento + polling automático + botón Sandbox etiquetado)
//   W5 Estado del pedido en vivo (línea de tiempo, código de entrega de 6 caracteres y boleta electrónica)
import { Router } from 'express';
import { db } from '../db/database.js';
import { config } from '../security/config.js';
import { getEnrichedStoreCatalog, getLiveStoreBySlug } from '../services/agenticCommerce.service.js';
import { requestOrigin } from './store.routes.js';

export const storePageRouter = Router();

function esc(v: unknown): string {
  return String(v ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

storePageRouter.get('/:slug/og.svg', async (req, res) => {
  const slug = String(req.params.slug || '').toLowerCase().trim();
  const store = await getLiveStoreBySlug(slug);
  const title = store?.title || 'Tienda Kuota';
  const accent = /^#[0-9a-fA-F]{6}$/.test(String(store?.theme_color || '')) ? String(store?.theme_color) : '#1a3bb0';
  const sub = String(store?.tagline || store?.description || 'Pide online y paga con Yape, Plin o tarjeta').slice(0, 68);
  res.setHeader('Content-Type', 'image/svg+xml; charset=utf-8');
  res.setHeader('Cache-Control', 'public, max-age=300');
  res.send(
    `<svg xmlns="http://www.w3.org/2000/svg" width="1200" height="630" viewBox="0 0 1200 630">` +
      `<defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop offset="0%" stop-color="#00248b"/><stop offset="100%" stop-color="${accent}"/></linearGradient></defs>` +
      `<rect width="1200" height="630" fill="url(#g)"/>` +
      `<circle cx="1060" cy="110" r="220" fill="rgba(255,255,255,0.08)"/>` +
      `<rect x="72" y="72" width="210" height="48" rx="24" fill="rgba(255,255,255,0.18)"/>` +
      `<text x="177" y="103" text-anchor="middle" fill="#fff" font-family="system-ui,Segoe UI,sans-serif" font-size="22" font-weight="800">TIENDA KUOTA</text>` +
      `<text x="72" y="295" fill="#fff" font-family="system-ui,Segoe UI,sans-serif" font-size="68" font-weight="900">${esc(title.slice(0, 28))}</text>` +
      `<text x="72" y="365" fill="rgba(255,255,255,0.9)" font-family="system-ui,Segoe UI,sans-serif" font-size="32" font-weight="600">${esc(sub)}</text>` +
      `<rect x="72" y="470" width="430" height="68" rx="34" fill="#10b981"/>` +
      `<text x="287" y="514" text-anchor="middle" fill="#fff" font-family="system-ui,Segoe UI,sans-serif" font-size="28" font-weight="800">Yape · Plin · Tarjeta · Verificado</text>` +
      `</svg>`
  );
});

storePageRouter.get('/:slug/manifest.webmanifest', async (req, res) => {
  const slug = String(req.params.slug || '').toLowerCase().trim();
  const store = await getLiveStoreBySlug(slug);
  if (!store) {
    return res.status(404).json({ error: { code: 'STORE_NOT_FOUND', message: 'Tienda no encontrada.' } });
  }
  const accent = /^#[0-9a-fA-F]{6}$/.test(String(store.theme_color || '')) ? String(store.theme_color) : '#1a3bb0';
  const encodedSlug = encodeURIComponent(store.slug);
  res.setHeader('Content-Type', 'application/manifest+json; charset=utf-8');
  res.setHeader('Cache-Control', 'public, max-age=300');
  res.json({
    name: `${store.title} · Tienda Kuota`,
    short_name: String(store.title || 'Tienda Kuota').slice(0, 20),
    description: String(store.tagline || store.description || 'Pide online y paga con Yape, Plin o tarjeta').slice(0, 140),
    start_url: `/t/${encodedSlug}`,
    scope: `/t/${encodedSlug}`,
    display: 'standalone',
    background_color: '#f5f7ff',
    theme_color: accent,
    lang: 'es-PE',
    icons: [
      { src: '/brand/LogoKuota_.png', sizes: '528x528', type: 'image/png', purpose: 'any maskable' },
      { src: '/kuota-icon.svg', sizes: 'any', type: 'image/svg+xml', purpose: 'any' }
    ]
  });
});

storePageRouter.get('/:slug', async (req, res) => {
  const slug = String(req.params.slug || '').toLowerCase().trim();
  const store = await getLiveStoreBySlug(slug);

  res.setHeader('Content-Type', 'text/html; charset=utf-8');
  res.setHeader('Referrer-Policy', 'no-referrer');
  res.setHeader(
    'Content-Security-Policy',
    "default-src 'none'; font-src 'self'; manifest-src 'self'; img-src 'self' https: data:; style-src 'self' 'unsafe-inline'; script-src 'unsafe-inline'; connect-src 'self'; frame-ancestors 'self'"
  );

  if (!store) {
    return res
      .status(404)
      .send(
        `<!doctype html><html lang="es"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Tienda no disponible · Kuota</title><style>body{font-family:system-ui,-apple-system,sans-serif;background:#f8fafc;color:#0b2545;display:flex;align-items:center;justify-content:center;min-height:100vh;margin:0;padding:24px;text-align:center}.card{background:#fff;border:1px solid #e2e8f0;border-radius:20px;padding:28px;max-width:380px}</style></head><body><div class="card"><h2>Tienda no disponible</h2><p style="color:#4a5f7e;font-size:14px">Esta tienda Kuota no existe o está en modo vacaciones temporalmente.</p></div></body></html>`
      );
  }

  const requestedDirectId = typeof req.query.p === 'string' ? req.query.p.trim().slice(0, 64) : '';
  const allPublished = await getEnrichedStoreCatalog(String(store.merchant_id), {
    onlyVisible: true,
    includeHidden: Boolean(requestedDirectId),
    forAgent: false
  });
  const products = allPublished.filter((p) => !p.hidden_from_storefront);
  // Solo incluir un producto oculto si el visitante llegó con su enlace directo ?p=<product_id>
  const directProducts = requestedDirectId
    ? allPublished.filter((p) => !p.hidden_from_storefront || p.product_id === requestedDirectId)
    : products;
  const collections = (await db
    .prepare('SELECT id, slug, name, description, image_url FROM store_collections WHERE merchant_id = ? AND active = TRUE ORDER BY sort_order ASC, created_at DESC LIMIT 30')
    .all(store.merchant_id)) as Array<Record<string, any>>;

  const accent = /^#[0-9a-fA-F]{6}$/.test(String(store.theme_color || '')) ? String(store.theme_color) : '#00248b';
  const secondaryAccent = /^#[0-9a-fA-F]{6}$/.test(String(store.accent_color || '')) ? String(store.accent_color) : '#10b981';
  const bgColor = /^#[0-9a-fA-F]{6}$/.test(String(store.bg_color || '')) ? String(store.bg_color) : '#f9f9ff';
  const fontMap: Record<string, string> = {
    PLUS_JAKARTA: "'Plus Jakarta Sans', system-ui, -apple-system, 'Segoe UI', sans-serif",
    INTER: "'Inter', system-ui, -apple-system, 'Segoe UI', sans-serif",
    PLAYFAIR: "Georgia, 'Playfair Display', 'Times New Roman', serif",
    SPACE_GROTESK: "'Space Grotesk', system-ui, -apple-system, sans-serif",
    SYSTEM: "system-ui, -apple-system, 'Segoe UI', sans-serif"
  };
  const bodyFont = fontMap[String(store.font_family || 'PLUS_JAKARTA')] || fontMap.PLUS_JAKARTA;
  const radiusMap: Record<string, string> = { SM: '8px', MD: '12px', FULL: '999px' };
  const btnRadius = radiusMap[String(store.button_radius || 'MD')] || '12px';
  const layoutStyle = ['GRID', 'EDITORIAL', 'MINIMAL', 'CATALOG'].includes(String(store.layout_style || ''))
    ? String(store.layout_style)
    : 'GRID';
  const heroTitle = String(store.hero_title || store.title || 'Tienda Kuota');
  const heroSubtitle = String(store.hero_subtitle || store.tagline || 'Catálogo oficial · Precios en soles con IGV incluido');
  const bannerUrl = typeof store.banner_url === 'string' && /^https?:\/\/|^data:image\//i.test(store.banner_url) ? store.banner_url : '';
  const showAnnouncement = Boolean(store.announcement_enabled && store.announcement_bar);
  const showWa = store.show_whatsapp_fab !== false;
  const showAgentBadge = store.show_agent_badge !== false;

  const origin = requestOrigin(req);
  const pageUrl = `${origin}/t/${encodeURIComponent(store.slug)}`;
  const ogImage =
    bannerUrl && /^https?:\/\//i.test(bannerUrl)
      ? bannerUrl
      : typeof store.logo_url === 'string' && /^https?:\/\//i.test(store.logo_url)
        ? store.logo_url
        : `${origin}/t/${encodeURIComponent(store.slug)}/og.svg`;
  const ogTitle = String(store.seo_title || `${store.title} · Tienda Kuota`).slice(0, 90);
  const ogDescBase = String(store.seo_description || store.tagline || store.description || 'Catálogo actualizado · Paga con Yape, Plin o tarjeta en Kuota.').trim();
  const ogDesc = `${ogDescBase} (${products.length} ${products.length === 1 ? 'producto' : 'productos'})`.slice(0, 200);
  const manifestUrl = `${origin}/api/v1/store/public/${encodeURIComponent(store.slug)}/agent-manifest.json`;
  const ucpUrl = `${origin}/api/v1/ucp/stores/${encodeURIComponent(store.slug)}`;
  const cleanWa = String(store.whatsapp_phone || '').replace(/\D/g, '').replace(/^51(?=\d{9}$)/, '');
  const waHref = cleanWa.length === 9 ? `https://wa.me/51${cleanWa}?text=${encodeURIComponent(`Hola ${store.title}, vi tu tienda en Kuota y quiero hacer una consulta.`)}` : '';

  const productsJson = JSON.stringify(products).replace(/</g, '\\u003c');
  const directProductsJson = JSON.stringify(directProducts).replace(/</g, '\\u003c');
  const collectionsJson = JSON.stringify(collections).replace(/</g, '\\u003c');
  const deliveryJson = JSON.stringify(store.delivery_methods || []).replace(/</g, '\\u003c');

  const jsonLd = {
    '@context': 'https://schema.org',
    '@type': 'Store',
    name: store.title,
    description: ogDesc,
    url: pageUrl,
    image: ogImage,
    address: {
      '@type': 'PostalAddress',
      addressCountry: 'PE',
      ...(store.district ? { addressLocality: store.district } : {})
    },
    hasOfferCatalog: {
      '@type': 'OfferCatalog',
      name: `Catálogo ${store.title}`,
      itemListElement: (products as any[]).slice(0, 30).map((p) => ({
        '@type': 'Offer',
        priceCurrency: 'PEN',
        price: (Number(p.price_cents || 0) / 100).toFixed(2),
        availability: p.stock === 0 ? 'https://schema.org/OutOfStock' : 'https://schema.org/InStock',
        itemOffered: {
          '@type': 'Product',
          name: p.name
        }
      }))
    }
  };
  const jsonLdScript = JSON.stringify(jsonLd).replace(/</g, '\\u003c');

  const html = `<!doctype html>
<html lang="es">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width,initial-scale=1" />
  <meta name="theme-color" content="${accent}" />
  <meta name="mobile-web-app-capable" content="yes" />
  <meta name="apple-mobile-web-app-capable" content="yes" />
  <meta name="apple-mobile-web-app-title" content="${esc(String(store.title || 'Tienda').slice(0, 20))}" />
  <link rel="manifest" href="/t/${encodeURIComponent(store.slug)}/manifest.webmanifest" />
  <link rel="icon" type="image/png" href="/brand/LogoKuota_.png" />
  <link rel="icon" type="image/svg+xml" href="/kuota-icon.svg" />
  <link rel="apple-touch-icon" href="/brand/LogoKuota_.png" />
  <link rel="stylesheet" href="/fonts/kuota-fonts.css" />
  <meta name="description" content="${esc(ogDesc)}" />
  <link rel="canonical" href="${esc(pageUrl)}" />
  <meta property="og:type" content="website" />
  <meta property="og:site_name" content="Kuota" />
  <meta property="og:locale" content="es_PE" />
  <meta property="og:title" content="${esc(ogTitle)}" />
  <meta property="og:description" content="${esc(ogDesc)}" />
  <meta property="og:url" content="${esc(pageUrl)}" />
  <meta property="og:image" content="${esc(ogImage)}" />
  <meta name="twitter:card" content="summary_large_image" />
  <meta name="twitter:title" content="${esc(ogTitle)}" />
  <meta name="twitter:description" content="${esc(ogDesc)}" />
  <meta name="twitter:image" content="${esc(ogImage)}" />
  <title>${esc(ogTitle)}</title>
  <script type="application/ld+json">${jsonLdScript}</script>
  <style>
    :root { --accent: ${accent}; --accent2: ${secondaryAccent}; --bg: ${bgColor}; --btn-r: ${btnRadius}; --ink: #0b2545; --muted: #4a5f7e; --line: #e1e8f8; --info: #eff3ff; --ease: cubic-bezier(.16,1,.3,1); }
    * { box-sizing: border-box; }
    body { margin: 0; font-family: ${bodyFont}; background: var(--bg); color: var(--ink); -webkit-font-smoothing: antialiased; }
    @keyframes heroFade { from { opacity: 0; transform: translateY(14px); } to { opacity: 1; transform: translateY(0); } }
    @keyframes cardReveal { from { opacity: 0; transform: translateY(16px) scale(.98); } to { opacity: 1; transform: translateY(0) scale(1); } }
    @keyframes sheetSlideUp { from { opacity: 0; transform: translateY(28px); } to { opacity: 1; transform: translateY(0); } }
    @keyframes cartSlideUp { from { opacity: 0; transform: translateY(100%); } to { opacity: 1; transform: translateY(0); } }
    @keyframes pulseDot { 0% { transform: scale(1); opacity: .75; } 80%, 100% { transform: scale(2.2); opacity: 0; } }
    .announce { background: var(--info); color: var(--ink); text-align: center; padding: 9px 14px; font-size: 12.5px; font-weight: 700; letter-spacing: .01em; border-bottom: 1px solid #d4e0ff; animation: heroFade .35s var(--ease) both; }
    header { background: ${bannerUrl ? `linear-gradient(rgba(0,36,139,.72), rgba(11,37,69,.78)), url('${esc(bannerUrl)}') center/cover no-repeat` : 'linear-gradient(135deg, #00248b, var(--accent))'}; color: #ffffff; padding: ${bannerUrl ? '40px 16px 42px' : '28px 16px 32px'}; }
    header .wrap { animation: heroFade .45s var(--ease) both; }
    .wrap { max-width: 1040px; margin: 0 auto; }
    .top-row { display: flex; align-items: center; gap: 16px; }
    .logo { width: 58px; height: 58px; border-radius: 16px; background: rgba(255,255,255,.16); border: 1px solid rgba(255,255,255,.22); display: flex; align-items: center; justify-content: center; font-weight: 800; font-size: 22px; overflow: hidden; flex-shrink: 0; transition: transform .24s var(--ease); }
    .logo:hover { transform: scale(1.05); }
    .logo img { width: 100%; height: 100%; object-fit: cover; }
    .badge { display: inline-flex; align-items: center; gap: 7px; font-size: 11px; font-weight: 700; background: rgba(255,255,255,.16); padding: 4px 11px; border-radius: 999px; }
    .live-dot { width: 7px; height: 7px; border-radius: 99px; background: #34d399; position: relative; display: inline-block; }
    .live-dot::after { content: ''; position: absolute; inset: 0; border-radius: 99px; background: #34d399; animation: pulseDot 2s cubic-bezier(0,0,.2,1) infinite; }
    h1 { font-family: ${bodyFont}; margin: 8px 0 4px; font-size: 28px; font-weight: 800; letter-spacing: -.025em; }
    .sub { margin: 0; font-size: 14px; opacity: .92; max-width: 640px; line-height: 1.5; }
    .meta { display: flex; flex-wrap: wrap; gap: 16px; margin-top: 14px; font-size: 12.5px; opacity: .9; }
    .meta span { display: inline-flex; align-items: center; gap: 6px; }
    .wa-pill { display: inline-flex; align-items: center; gap: 7px; margin-top: 16px; background: #ffffff; color: var(--accent); padding: 10px 18px; border-radius: var(--btn-r); font-size: 12.5px; font-weight: 800; text-decoration: none; transition: transform .18s var(--ease), box-shadow .18s var(--ease); }
    .wa-pill:hover { transform: translateY(-2px); box-shadow: 0 8px 20px rgba(0,0,0,.18); }
    main { padding: 24px 16px 120px; }
    .search-row { display: flex; gap: 8px; margin-bottom: 14px; }
    .search-row input { flex: 1; padding: 11px 14px; border: 1px solid #d3dcf2; border-radius: var(--btn-r); font-size: 13.5px; background: #ffffff; color: var(--ink); transition: border-color .16s, box-shadow .16s; }
    .search-row input:focus { outline: none; border-color: var(--accent); box-shadow: 0 0 0 3px rgba(0,36,139,.10); }
    .chips { display: flex; gap: 7px; overflow-x: auto; padding-bottom: 8px; margin-bottom: 12px; }
    .chip { border: 1px solid #d3dcf2; background: #ffffff; color: var(--ink); border-radius: 999px; padding: 7px 14px; font-size: 12px; font-weight: 700; cursor: pointer; white-space: nowrap; transition: transform .15s var(--ease), background .15s, color .15s, border-color .15s; }
    .chip:hover { transform: translateY(-1px); border-color: var(--accent); }
    .chip.on { background: var(--accent); color: #ffffff; border-color: var(--accent); }
    .grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(${layoutStyle === 'EDITORIAL' ? '260px' : layoutStyle === 'CATALOG' ? '100%' : '220px'}, 1fr)); gap: ${layoutStyle === 'EDITORIAL' ? '18px' : '16px'}; }
    .card { background: #ffffff; border: ${layoutStyle === 'MINIMAL' ? '1px solid transparent' : '1px solid var(--line)'}; border-radius: 20px; overflow: hidden; display: flex; flex-direction: ${layoutStyle === 'CATALOG' ? 'row' : 'column'}; justify-content: space-between; box-shadow: ${layoutStyle === 'MINIMAL' ? 'none' : '0 2px 10px rgba(11,37,69,.05)'}; position: relative; animation: cardReveal .4s var(--ease) both; transition: transform .22s var(--ease), box-shadow .22s var(--ease), border-color .2s; }
    .card:hover { transform: translateY(-4px); box-shadow: 0 14px 28px rgba(0,36,139,.10); border-color: #b6ccfd; }
    .pimg { ${layoutStyle === 'CATALOG' ? 'width: 112px; min-height: 112px; flex-shrink: 0;' : `height: ${layoutStyle === 'EDITORIAL' ? '210px' : '160px'};`} background: #eff3ff; display: flex; align-items: center; justify-content: center; font-size: 28px; font-weight: 800; color: var(--accent); overflow: hidden; cursor: pointer; position: relative; }
    .pimg img { width: 100%; height: 100%; object-fit: cover; transition: transform .36s var(--ease); }
    .card:hover .pimg img { transform: scale(1.06); }
    .sale-badge { position: absolute; top: 10px; left: 10px; background: #dc2626; color: #ffffff; font-size: 10px; font-weight: 800; padding: 3px 8px; border-radius: 999px; }
    .pbody { padding: 14px; display: flex; flex-direction: column; gap: 6px; flex: 1; justify-content: space-between; }
    .pname { font-weight: 800; font-size: 14.5px; line-height: 1.3; cursor: pointer; color: var(--ink); }
    .pcat { font-size: 10.5px; font-weight: 700; color: var(--muted); text-transform: uppercase; letter-spacing: .03em; }
    .ptags { display: flex; flex-wrap: wrap; gap: 4px; margin-top: 2px; }
    .ptag { font-size: 10px; background: #f7f9ff; color: var(--muted); border: 1px solid var(--line); padding: 2px 7px; border-radius: 6px; font-weight: 700; }
    .pstock { font-size: 11px; font-weight: 700; color: #059669; }
    .pstock.out { color: #dc2626; }
    .price-wrap { display: flex; align-items: baseline; gap: 6px; flex-wrap: wrap; }
    .price { font-size: 17px; font-weight: 800; color: var(--accent); }
    .price-old { font-size: 12px; font-weight: 600; color: #7c8fb0; text-decoration: line-through; }
    .row { display: flex; align-items: center; justify-content: space-between; gap: 6px; margin-top: 4px; }
    .btn { border: 0; border-radius: var(--btn-r); padding: 10px 16px; font-weight: 800; font-size: 12.5px; cursor: pointer; background: var(--accent); color: #ffffff; transition: transform .16s var(--ease), box-shadow .16s var(--ease), opacity .15s; }
    .btn:hover { transform: translateY(-1.5px); box-shadow: 0 6px 16px rgba(0,36,139,.18); }
    .btn:active { transform: scale(.96); }
    .btn:disabled { opacity: .45; cursor: not-allowed; transform: none; box-shadow: none; }
    .btn-ghost { background: #eff3ff; color: #00248b; border: 1px solid #d4e0ff; box-shadow: none; }
    .btn-green { background: var(--accent2); color: #ffffff; }
    .thumbs { display: flex; gap: 6px; overflow-x: auto; margin-bottom: 10px; }
    .thumbs img { width: 52px; height: 52px; object-fit: cover; border-radius: 10px; border: 2px solid transparent; cursor: pointer; transition: transform .16s, border-color .16s; }
    .thumbs img:hover { transform: scale(1.06); }
    .thumbs img.on { border-color: var(--accent); }
    .socials { display: flex; flex-wrap: wrap; gap: 14px; margin-top: 10px; }
    .socials a { color: var(--accent); font-weight: 700; font-size: 12px; text-decoration: none; }
    .qty-box { display: inline-flex; align-items: center; gap: 7px; background: #eff3ff; border: 1px solid #d4e0ff; border-radius: var(--btn-r); padding: 3px 7px; font-weight: 800; font-size: 12px; }
    .qty-box button { border: 0; background: #ffffff; color: var(--ink); width: 22px; height: 22px; border-radius: 7px; font-weight: 800; cursor: pointer; transition: transform .12s; }
    .qty-box button:active { transform: scale(.9); }
    .cart { position: fixed; left: 0; right: 0; bottom: 0; background: rgba(255,255,255,.96); backdrop-filter: blur(10px); border-top: 1px solid var(--line); padding: 12px 16px; box-shadow: 0 -8px 24px rgba(0,36,139,.10); z-index: 30; animation: cartSlideUp .3s var(--ease) both; }
    .cart-inner { max-width: 1040px; margin: 0 auto; display: flex; align-items: center; justify-content: space-between; gap: 10px; }
    .modal-bg { position: fixed; inset: 0; background: rgba(11,37,69,.52); backdrop-filter: blur(4px); display: none; align-items: flex-end; justify-content: center; z-index: 50; padding: 0; }
    .modal-bg.open { display: flex; }
    .sheet { background: #ffffff; width: 100%; max-width: 580px; max-height: 92vh; overflow-y: auto; border-radius: 24px 24px 0 0; padding: 22px 20px 28px; animation: sheetSlideUp .32s var(--ease) both; }
    .sheet h3 { font-family: ${bodyFont}; margin: 0 0 8px; font-size: 19px; font-weight: 800; color: var(--ink); }
    .field { margin-bottom: 10px; }
    .field label { display: block; font-size: 11.5px; font-weight: 700; color: var(--muted); margin-bottom: 4px; }
    .field input, .field select { width: 100%; padding: 10px 12px; border: 1px solid #d3dcf2; border-radius: 12px; font-size: 13px; color: var(--ink); }
    .pay-code { font-family: ui-monospace, SFMono-Regular, monospace; font-size: 26px; font-weight: 800; letter-spacing: .08em; background: var(--info); color: var(--accent); padding: 14px; border-radius: 16px; text-align: center; border: 1.5px dashed #93b4fb; margin: 10px 0; }
    .timeline { display: grid; grid-template-columns: repeat(4, 1fr); gap: 6px; margin: 14px 0; text-align: center; font-size: 10px; font-weight: 700; }
    .step { padding: 8px 4px; border-radius: 10px; background: #f1f5f9; color: var(--muted); transition: background .25s, color .25s; }
    .step.done { background: #d1fae5; color: #065f46; }
    .del-code { background: #ecfdf5; border: 1.5px solid #34d399; border-radius: 16px; padding: 12px; text-align: center; margin: 10px 0; }
    .agent-bar { margin-top: 20px; background: var(--info); border: 1px solid #c7d7fe; border-radius: 16px; padding: 13px 16px; font-size: 11.5px; color: var(--ink); display: flex; justify-content: space-between; align-items: center; gap: 10px; flex-wrap: wrap; }
    .agent-bar a { color: var(--accent); font-weight: 800; text-decoration: none; margin-right: 10px; }
    .policy { margin-top: 16px; font-size: 12px; color: var(--muted); background: #ffffff; border: 1px solid var(--line); border-radius: 16px; padding: 16px; line-height: 1.55; }
    .sbx-tag { display: inline-block; background: #fef3c7; color: #92400e; font-size: 10px; font-weight: 800; padding: 3px 8px; border-radius: 999px; }
    @media (prefers-reduced-motion: reduce) { *, *::before, *::after { animation-duration: .01ms !important; animation-iteration-count: 1 !important; transition-duration: .01ms !important; } }
  </style>
</head>
<body>
  ${showAnnouncement ? `<div class="announce">${esc(store.announcement_bar)}</div>` : ''}
  <header>
    <div class="wrap">
      <div class="top-row">
        <div class="logo">${store.logo_url ? `<img src="${esc(store.logo_url)}" alt="${esc(store.title)}" />` : esc(String(store.title || 'K').slice(0, 1).toUpperCase())}</div>
        <div>
          <div class="badge"><span class="live-dot"></span>Comercio formal verificado · 360 Pay (48 h hábiles) · Boleta automática</div>
          <h1>${esc(heroTitle)}</h1>
          <p class="sub">${esc(heroSubtitle)}</p>
        </div>
      </div>
      <div class="meta">
        <span>Horario: ${esc(store.schedule_text)}</span>
        <span>Ubicación: ${esc([store.zone, store.district].filter(Boolean).join(' · ') || 'Perú')}</span>
      </div>
      ${showWa && waHref ? `<a class="wa-pill" href="${esc(waHref)}" target="_blank" rel="noopener">Consultar por WhatsApp</a>` : ''}
    </div>
  </header>

  <main class="wrap">
    <!-- W1 · Buscador, colecciones y categorías -->
    <div class="search-row">
      <input id="searchInput" type="search" placeholder="Buscar productos, etiquetas o colecciones en ${esc(store.title)}…" />
    </div>
    <div class="chips" id="colChips" style="display:none"></div>
    <div class="chips" id="catChips"></div>
    <div class="grid" id="catalog"></div>

    <div class="policy">
      <strong>Política de cambios y devoluciones (${Number(store.return_window_days || 7)} días):</strong> ${esc(store.return_policy_text)}<br/>
      ${store.footer_text ? `<div style="margin-top:6px;color:#0b2545;font-weight:600">${esc(store.footer_text)}</div>` : ''}
      <div class="socials">
        <a href="/libro-de-reclamaciones" target="_blank" rel="noopener">Libro de Reclamaciones</a>
        ${store.instagram_url ? `<a href="${esc(store.instagram_url)}" target="_blank" rel="noopener noreferrer">Instagram</a>` : ''}
        ${store.tiktok_url ? `<a href="${esc(store.tiktok_url)}" target="_blank" rel="noopener noreferrer">TikTok</a>` : ''}
        ${store.facebook_url ? `<a href="${esc(store.facebook_url)}" target="_blank" rel="noopener noreferrer">Facebook</a>` : ''}
      </div>
    </div>

    ${showAgentBadge ? `<div class="agent-bar">
      <div style="display:flex;align-items:center;gap:9px">
        <img src="/brand/LogoKuota_.png" alt="Kuota" style="width:22px;height:22px;border-radius:6px;display:block;flex-shrink:0" />
        <span><strong>Agentic Commerce Ready (UCP + MCP)</strong> · Impulsado por Kuota · Compatible con Agente Kuota, Claude, ChatGPT y Gemini.</span>
      </div>
      <div>
        <a href="/agentic" target="_blank" rel="noopener">Kuota Agentic</a>
        <a href="${esc(ucpUrl)}" target="_blank" rel="noopener">UCP JSON</a>
        <a href="/api/v1/mcp" target="_blank" rel="noopener">MCP Server</a>
        <a href="${esc(manifestUrl)}" target="_blank" rel="noopener">agent-manifest.json</a>
      </div>
    </div>` : ''}
  </main>

  <!-- Barra fija de carrito -->
  <div class="cart" id="cartBar" style="display:none">
    <div class="cart-inner">
      <div>
        <div style="font-size:11px;color:#4a5f7e;font-weight:700">Tu carrito (<span id="cartCount">0</span>)</div>
        <div style="font-size:18px;font-weight:900;color:#0b2545" id="cartTotal">S/ 0.00</div>
      </div>
      <button class="btn" id="openCartBtn" type="button" style="padding:12px 18px">Continuar al envío →</button>
    </div>
  </div>

  <!-- W2 · Modal Ficha de producto -->
  <div class="modal-bg" id="productModal">
    <div class="sheet" id="productSheet"></div>
  </div>

  <!-- W3 · Modal Carrito y entrega -->
  <div class="modal-bg" id="checkoutModal">
    <div class="sheet">
      <div class="row" style="margin-bottom:10px">
        <h3>Carrito y entrega</h3>
        <button class="btn btn-ghost" type="button" onclick="closeModals()">Cerrar</button>
      </div>
      <div id="checkoutItems" style="font-size:13px;margin-bottom:12px"></div>
      <div class="field">
        <label>Método de entrega</label>
        <select id="deliverySelect"></select>
      </div>
      <div class="field" id="addrWrap">
        <label>Dirección y distrito de entrega</label>
        <input id="deliveryAddress" placeholder="Ej. Av. Larco 450, Miraflores" />
      </div>
      <div class="field">
        <label>Tu nombre</label>
        <input id="buyerName" placeholder="Nombre completo" />
      </div>
      <div class="field">
        <label>Tu celular (para boleta y código de entrega por WhatsApp)</label>
        <input id="buyerPhone" placeholder="9XXXXXXXX" inputmode="tel" />
      </div>
      <div style="background:#f8fafc;border-radius:14px;padding:12px;margin:12px 0;font-size:13px">
        <div class="row"><span>Subtotal (IGV inc.)</span><strong id="sumSub">S/ 0.00</strong></div>
        <div class="row"><span>Envío</span><strong id="sumShip">S/ 0.00</strong></div>
        <div class="row" style="font-size:16px;margin-top:6px;border-top:1px solid #e2e8f0;padding-top:6px">
          <span>Total a pagar</span><strong style="color:var(--accent)" id="sumTotal">S/ 0.00</strong>
        </div>
      </div>
      <div id="checkoutErr" style="color:#dc2626;font-size:12px;font-weight:700;margin-bottom:8px"></div>
      <button class="btn" id="createOrderBtn" type="button" style="width:100%;padding:13px;font-size:14px">Generar código de pago 360 Pay</button>
      <button class="btn btn-ghost" id="waOrderBtn" type="button" style="width:100%;padding:10px;margin-top:8px">Pedir por WhatsApp</button>
    </div>
  </div>

  <!-- W4 / W5 · Modal Pago 360 Pay y Estado del Pedido en Vivo -->
  <div class="modal-bg" id="orderModal">
    <div class="sheet" id="orderSheet"></div>
  </div>

  <script>
    const PRODUCTS = ${productsJson};
    const ALL_DIRECT = ${directProductsJson};
    const COLLECTIONS = ${collectionsJson};
    const DELIVERY = ${deliveryJson};
    const SLUG = ${JSON.stringify(String(store.slug))};
    const SANDBOX = ${JSON.stringify(Boolean(config.sandboxEnabled))};
    const cart = {};
    let activeCat = 'Todas';
    let activeCol = 'ALL';
    let query = '';
    const params = new URLSearchParams(location.search);
    let activeOrderId = params.get('order') || '';
    const directProductParam = params.get('p') || '';
    let pollTimer = null;
    const fmt = (c) => 'S/ ' + (Number(c || 0) / 100).toFixed(2);
    const escH = (s) => String(s || '').replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;');

    function closeModals() {
      document.querySelectorAll('.modal-bg').forEach((m) => m.classList.remove('open'));
    }

    function renderCollections() {
      const box = document.getElementById('colChips');
      if (!COLLECTIONS.length) { box.style.display = 'none'; return; }
      box.style.display = 'flex';
      const items = [{ slug: 'ALL', name: 'Todas las colecciones' }, ...COLLECTIONS];
      box.innerHTML = items.map((c) =>
        '<button class="chip ' + (c.slug === activeCol ? 'on' : '') + '" data-col="' + escH(c.slug) + '">' + escH(c.name) + '</button>'
      ).join('');
    }

    function renderCats() {
      const cats = ['Todas', ...Array.from(new Set(PRODUCTS.map((p) => p.category || 'General')))];
      document.getElementById('catChips').innerHTML = cats.map((c) =>
        '<button class="chip ' + (c === activeCat ? 'on' : '') + '" data-cat="' + escH(c) + '">' + escH(c) + '</button>'
      ).join('');
    }

    function renderCatalog() {
      const q = query.trim().toLowerCase();
      const filtered = PRODUCTS.filter((p) => {
        if (activeCat !== 'Todas' && (p.category || 'General') !== activeCat) return false;
        if (activeCol !== 'ALL') {
          const cols = Array.isArray(p.collections) ? p.collections : [];
          const colObj = COLLECTIONS.find((c) => c.slug === activeCol);
          const colName = colObj ? String(colObj.name).toLowerCase() : '';
          if (!cols.some((x) => String(x).toLowerCase() === activeCol.toLowerCase() || (colName && String(x).toLowerCase() === colName))) return false;
        }
        if (q) {
          const hay = (p.name + ' ' + (p.description || '') + ' ' + (p.category || '') + ' ' + (p.tags || []).join(' ') + ' ' + (p.sku || '')).toLowerCase();
          if (!hay.includes(q)) return false;
        }
        return true;
      });
      const el = document.getElementById('catalog');
      if (!filtered.length) {
        el.innerHTML = '<div class="card" style="padding:18px;grid-column:1/-1;color:#4a5f7e;font-size:13px">No encontramos productos con ese filtro.</div>';
      } else {
        el.innerHTML = filtered.map((p, idx) => {
          const qQty = cart[p.product_id] || 0;
          const out = p.available_stock !== null && p.available_stock <= 0;
          const stockTxt = p.available_stock === null ? 'Disponible' : out ? 'Agotado' : ('Stock: ' + p.available_stock);
          const hasSale = p.compare_at_price_cents && p.compare_at_price_cents > p.price_cents;
          const discPct = hasSale ? Math.round((1 - p.price_cents / p.compare_at_price_cents) * 100) : 0;
          const photo = (p.photos && p.photos[0]) ? '<img src="' + escH(p.photos[0]) + '" alt="' + escH(p.name) + '" />' : escH(p.name.slice(0, 2).toUpperCase());
          const tagsHtml = (p.tags && p.tags.length) ? '<div class="ptags">' + p.tags.slice(0, 3).map((t) => '<span class="ptag">#' + escH(t) + '</span>').join('') + '</div>' : '';
          return '<div class="card" style="animation-delay:' + Math.min(idx * 45, 360) + 'ms">'
            + '<div class="pimg" data-open="' + escH(p.product_id) + '">' + photo + (discPct > 0 ? '<span class="sale-badge">-' + discPct + '%</span>' : '') + '</div>'
            + '<div class="pbody"><div><div class="pcat">' + escH(p.category || 'General') + '</div>'
            + '<div class="pname" data-open="' + escH(p.product_id) + '">' + escH(p.name) + '</div>'
            + tagsHtml
            + '<div class="pstock ' + (out ? 'out' : '') + '">' + stockTxt + '</div></div>'
            + '<div class="row"><div class="price-wrap"><span class="price">' + fmt(p.price_cents) + '</span>' + (hasSale ? '<span class="price-old">' + fmt(p.compare_at_price_cents) + '</span>' : '') + '</div>'
            + (out ? '<button class="btn" disabled>Agotado</button>'
              : qQty > 0
                ? '<div class="qty-box"><button data-dec="' + escH(p.product_id) + '">−</button><span>' + qQty + '</span><button data-inc="' + escH(p.product_id) + '">+</button></div>'
                : '<button class="btn" data-inc="' + escH(p.product_id) + '">Agregar</button>')
            + '</div></div></div>';
        }).join('');
      }
      let count = 0, total = 0;
      for (const p of ALL_DIRECT) { const qty = cart[p.product_id] || 0; count += qty; total += qty * p.price_cents; }
      document.getElementById('cartCount').textContent = String(count);
      document.getElementById('cartTotal').textContent = fmt(total);
      document.getElementById('cartBar').style.display = count > 0 ? 'block' : 'none';
    }

    function openProductW2(pid) {
      const p = ALL_DIRECT.find((x) => x.product_id === pid);
      if (!p) return;
      const out = p.available_stock !== null && p.available_stock <= 0;
      const photos = Array.isArray(p.photos) ? p.photos : [];
      const mainImg = photos[0] ? '<img id="w2MainImg" src="' + escH(photos[0]) + '" style="width:100%;max-height:240px;object-fit:cover;border-radius:16px;margin-bottom:10px" />' : '';
      const thumbs = photos.length > 1
        ? '<div class="thumbs">' + photos.map((u, idx) => '<img src="' + escH(u) + '" class="' + (idx === 0 ? 'on' : '') + '" onclick="swapW2Img(this,\\'' + escH(u) + '\\')" />').join('') + '</div>'
        : '';
      const hasSale = p.compare_at_price_cents && p.compare_at_price_cents > p.price_cents;
      const variantsHtml = (p.variants && p.variants.length)
        ? '<div style="margin:8px 0;font-size:12px;color:#4a5f7e"><strong>Variantes:</strong> ' + p.variants.map((v) => escH(v.name) + ': ' + (v.options || []).map(escH).join(', ')).join(' · ') + '</div>'
        : '';
      const tagsHtml = (p.tags && p.tags.length)
        ? '<div class="ptags" style="margin:8px 0">' + p.tags.map((t) => '<span class="ptag">#' + escH(t) + '</span>').join('') + '</div>'
        : '';
      const metaSpecs = [p.sku ? 'SKU: ' + escH(p.sku) : '', p.weight_grams > 0 ? 'Peso: ' + (p.weight_unit === 'kg' ? (p.weight_grams / 1000).toFixed(2) + ' kg' : p.weight_grams + ' g') : ''].filter(Boolean).join(' · ');
      const descBlock = p.rich_description_html
        ? '<div style="font-size:13px;color:#334155;line-height:1.55;margin:8px 0">' + p.rich_description_html + '</div>'
        : '<p style="font-size:13px;color:#4a5f7e;line-height:1.5">' + escH(p.description || 'Producto oficial con boleta electrónica automática.') + '</p>';
      document.getElementById('productSheet').innerHTML =
        '<div class="row"><h3>' + escH(p.name) + '</h3><button class="btn btn-ghost" onclick="closeModals()">Cerrar</button></div>'
        + mainImg + thumbs
        + '<div class="price-wrap" style="margin:4px 0"><span class="price" style="font-size:22px">' + fmt(p.price_cents) + '</span>' + (hasSale ? '<span class="price-old" style="font-size:15px">' + fmt(p.compare_at_price_cents) + '</span>' : '') + '<span style="font-size:11px;color:#64748b;font-weight:700">IGV incluido</span></div>'
        + descBlock
        + variantsHtml
        + tagsHtml
        + (metaSpecs ? '<div style="font-size:11px;color:#64748b;margin:4px 0">' + metaSpecs + '</div>' : '')
        + '<p class="pstock ' + (out ? 'out' : '') + '">' + (p.available_stock === null ? 'Siempre disponible' : out ? 'Sin stock' : 'Stock disponible: ' + p.available_stock) + '</p>'
        + '<button class="btn" style="width:100%;padding:13px;margin-top:10px" ' + (out ? 'disabled' : 'onclick="addFromModal(\\'' + escH(p.product_id) + '\\')"') + '>' + (out ? 'Agotado' : 'Agregar al carrito') + '</button>';
      document.getElementById('productModal').classList.add('open');
    }

    window.swapW2Img = (el, url) => {
      const main = document.getElementById('w2MainImg');
      if (main) main.src = url;
      el.parentElement.querySelectorAll('img').forEach((i) => i.classList.remove('on'));
      el.classList.add('on');
    };

    window.addFromModal = (pid) => {
      cart[pid] = Math.min(50, (cart[pid] || 0) + 1);
      renderCatalog();
      closeModals();
    };

    function renderCheckoutW3() {
      const sel = document.getElementById('deliverySelect');
      const methods = DELIVERY.length ? DELIVERY : [{ type: 'PICKUP', label: 'Recojo en tienda', fee_cents: 0, eta_text: '1-2 h' }];
      if (!sel.options.length) {
        sel.innerHTML = methods.map((m) =>
          '<option value="' + escH(m.type) + '" data-fee="' + Number(m.fee_cents || 0) + '">' + escH(m.label) + ' · ' + (m.fee_cents ? fmt(m.fee_cents) : 'Gratis') + ' (' + escH(m.eta_text) + ')</option>'
        ).join('');
      }
      const chosenType = sel.value || methods[0].type;
      const chosen = methods.find((m) => m.type === chosenType) || methods[0];
      document.getElementById('addrWrap').style.display = chosen.type === 'PICKUP' ? 'none' : 'block';

      let sub = 0;
      const lines = [];
      for (const p of ALL_DIRECT) {
        const q = cart[p.product_id] || 0;
        if (!q) continue;
        sub += q * p.price_cents;
        lines.push('<div class="row" style="padding:4px 0;border-bottom:1px solid #f1f5f9"><span>' + q + 'x ' + escH(p.name) + '</span><strong>' + fmt(q * p.price_cents) + '</strong></div>');
      }
      const ship = Number(chosen.fee_cents || 0);
      document.getElementById('checkoutItems').innerHTML = lines.join('');
      document.getElementById('sumSub').textContent = fmt(sub);
      document.getElementById('sumShip').textContent = ship ? fmt(ship) : 'Gratis';
      document.getElementById('sumTotal').textContent = fmt(sub + ship);
    }

    async function loadOrderW4W5(orderId) {
      activeOrderId = orderId;
      const res = await fetch('/api/v1/store/public/' + encodeURIComponent(SLUG) + '/orders/' + encodeURIComponent(orderId));
      const data = await res.json();
      if (!res.ok) return;
      const o = data.order;
      const p = data.payment;
      const isPaid = ['PAID', 'ACCEPTED', 'SHIPPED', 'DELIVERED', 'FULFILLED'].includes(o.status);
      const isCancelled = ['CANCELLED', 'REJECTED', 'REFUNDED'].includes(o.status);

      let html = '<div class="row"><h3>Pedido ' + escH(o.id) + '</h3><button class="btn btn-ghost" onclick="closeModals()">Cerrar</button></div>';
      if (!isPaid && !isCancelled && p) {
        html += (SANDBOX ? '<span class="sbx-tag">Simulado · sandbox</span>' : '')
          + '<p style="font-size:13px;color:#4a5f7e;margin:8px 0"><strong>Modo A · Apruébalo en tu banco:</strong> busca <strong>360pay</strong> en Pago de servicios de tu banco o Yapear Servicios e ingresa este código:</p>'
          + '<div class="pay-code">' + escH(p.payment_code) + '</div>'
          + '<div class="row" style="font-size:12px;color:#4a5f7e"><span>Monto: <strong>' + fmt(o.total_cents) + '</strong></span><span>Vence: ' + new Date(p.expires_at).toLocaleTimeString('es-PE', { hour: '2-digit', minute: '2-digit' }) + '</span></div>'
          + '<p style="font-size:11px;color:#64748b;margin-top:8px">El estado cambia a «Pagado» automáticamente apenas 360 Pay confirme el pago.</p>'
          + '<div style="display:flex;gap:8px;margin-top:12px">'
          + '<button class="btn btn-ghost" style="flex:1" onclick="navigator.clipboard && navigator.clipboard.writeText(\\'' + escH(p.payment_code) + '\\')">Copiar código</button>'
          + (SANDBOX ? '<button class="btn btn-green" style="flex:1" onclick="simulatePay(\\'' + escH(o.id) + '\\')">Simular pago 360 Pay (Sandbox)</button>' : '')
          + '</div>';
      } else if (isPaid) {
        const steps = [
          { k: 'PAID', l: 'Pagado' },
          { k: 'ACCEPTED', l: 'Aceptado' },
          { k: 'SHIPPED', l: o.delivery_type === 'PICKUP' ? 'Listo' : 'En camino' },
          { k: 'DELIVERED', l: 'Entregado' }
        ];
        const idx = o.status === 'DELIVERED' || o.status === 'FULFILLED' ? 3 : o.status === 'SHIPPED' ? 2 : o.status === 'ACCEPTED' ? 1 : 0;
        html += '<div style="background:#ecfdf5;color:#065f46;padding:10px 12px;border-radius:12px;font-size:13px;font-weight:800">✓ Pago confirmado vía 360 Pay · ' + fmt(o.total_cents) + '</div>'
          + '<div class="timeline">' + steps.map((s, i) => '<div class="step ' + (i <= idx ? 'done' : '') + '">' + s.l + '</div>').join('') + '</div>'
          + (o.delivery_code ? '<div class="del-code"><div style="font-size:11px;color:#065f46;font-weight:700">TU CÓDIGO DE ENTREGA (muéstralo al recibir)</div><div style="font-family:monospace;font-size:26px;font-weight:900;letter-spacing:.12em;color:#065f46">' + escH(o.delivery_code) + '</div></div>' : '')
          + (o.boleta_number ? '<p style="font-size:13px"><strong>Boleta electrónica automática:</strong> ' + escH(o.boleta_number) + '</p>' : '')
          + '<p style="font-size:12px;color:#4a5f7e">Entrega: ' + escH(o.delivery_type) + (o.delivery_eta ? ' · ' + escH(o.delivery_eta) : '') + '</p>';
      } else {
        html += '<div style="background:#fef2f2;color:#991b1b;padding:12px;border-radius:12px;font-size:13px;font-weight:700">Estado: ' + escH(o.status) + (o.rejection_reason ? ' · ' + escH(o.rejection_reason) : '') + '</div>';
      }

      document.getElementById('orderSheet').innerHTML = html;
      document.getElementById('orderModal').classList.add('open');

      clearTimeout(pollTimer);
      if (!isPaid && !isCancelled) {
        pollTimer = setTimeout(() => loadOrderW4W5(orderId), 4000);
      }
    }

    window.simulatePay = async (orderId) => {
      await fetch('/api/v1/sandbox/360pay/pay-order', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ order_id: orderId, method: 'YAPE' })
      });
      await loadOrderW4W5(orderId);
    };

    async function submitOrder(method) {
      const items = Object.entries(cart).filter(([, q]) => q > 0).map(([product_id, qty]) => ({ product_id, qty }));
      if (!items.length) return;
      const buyer_name = (document.getElementById('buyerName').value || 'Cliente Web').trim();
      const buyer_phone = (document.getElementById('buyerPhone').value || '').trim();
      const delivery_type = document.getElementById('deliverySelect').value || 'PICKUP';
      const delivery_address = (document.getElementById('deliveryAddress').value || '').trim();
      document.getElementById('checkoutErr').textContent = '';

      const res = await fetch('/api/v1/store/public/' + encodeURIComponent(SLUG) + '/orders', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          items,
          buyer_name,
          buyer_phone,
          delivery_type,
          delivery_address,
          payment_method: method,
          channel: method === 'YAPE_PLIN' ? 'WHATSAPP' : 'WEB'
        })
      });
      const data = await res.json();
      if (!res.ok) {
        document.getElementById('checkoutErr').textContent = (data.error && data.error.message) || 'No pudimos crear el pedido.';
        return;
      }
      for (const k of Object.keys(cart)) delete cart[k];
      renderCatalog();
      closeModals();
      if (method === 'YAPE_PLIN' && data.whatsapp_url) {
        window.open(data.whatsapp_url, '_blank', 'noopener');
      } else {
        history.replaceState(null, '', '?order=' + encodeURIComponent(data.id));
        await loadOrderW4W5(data.id);
      }
    }

    document.addEventListener('click', (e) => {
      const t = e.target;
      if (!t || !t.getAttribute) return;
      const cat = t.getAttribute('data-cat');
      const col = t.getAttribute('data-col');
      const inc = t.getAttribute('data-inc');
      const dec = t.getAttribute('data-dec');
      const openPid = t.getAttribute('data-open');
      if (cat) { activeCat = cat; renderCats(); renderCatalog(); }
      if (col) { activeCol = col; renderCollections(); renderCatalog(); }
      if (inc) { cart[inc] = Math.min(50, (cart[inc] || 0) + 1); renderCatalog(); }
      if (dec) { cart[dec] = Math.max(0, (cart[dec] || 0) - 1); if (!cart[dec]) delete cart[dec]; renderCatalog(); }
      if (openPid) openProductW2(openPid);
    });

    document.getElementById('searchInput').addEventListener('input', (e) => { query = e.target.value; renderCatalog(); });
    document.getElementById('deliverySelect').addEventListener('change', renderCheckoutW3);
    document.getElementById('openCartBtn').addEventListener('click', () => { renderCheckoutW3(); document.getElementById('checkoutModal').classList.add('open'); });
    document.getElementById('createOrderBtn').addEventListener('click', () => submitOrder('PAY360_COUPON'));
    document.getElementById('waOrderBtn').addEventListener('click', () => submitOrder('YAPE_PLIN'));

    renderCollections();
    renderCats();
    renderCatalog();
    if (activeOrderId) loadOrderW4W5(activeOrderId);
    else if (directProductParam) openProductW2(directProductParam);

    // Vista previa en vivo desde Kuota Studio (same-origin postMessage, sin guardar en producción)
    window.addEventListener('message', (ev) => {
      if (ev.origin !== window.location.origin || !ev.data || ev.data.type !== 'kuota_studio_preview') return;
      const p = ev.data.payload || {};
      const root = document.documentElement;
      if (/^#[0-9a-fA-F]{6}$/.test(String(p.theme_color || ''))) root.style.setProperty('--accent', p.theme_color);
      if (/^#[0-9a-fA-F]{6}$/.test(String(p.accent_color || ''))) root.style.setProperty('--accent2', p.accent_color);
      if (/^#[0-9a-fA-F]{6}$/.test(String(p.bg_color || ''))) root.style.setProperty('--bg', p.bg_color);
      const rMap = { SM: '8px', MD: '12px', FULL: '999px' };
      if (rMap[p.button_radius]) root.style.setProperty('--btn-r', rMap[p.button_radius]);
      const fMap = {
        PLUS_JAKARTA: "'Plus Jakarta Sans', system-ui, -apple-system, 'Segoe UI', sans-serif",
        INTER: "'Inter', system-ui, -apple-system, 'Segoe UI', sans-serif",
        PLAYFAIR: "Georgia, 'Playfair Display', 'Times New Roman', serif",
        SPACE_GROTESK: "'Space Grotesk', system-ui, -apple-system, sans-serif",
        SYSTEM: "system-ui, -apple-system, 'Segoe UI', sans-serif"
      };
      if (fMap[p.font_family]) {
        document.body.style.fontFamily = fMap[p.font_family];
        document.querySelectorAll('h1, .sheet h3').forEach((el) => { el.style.fontFamily = fMap[p.font_family]; });
      }
      const h1 = document.querySelector('header h1');
      if (h1 && typeof p.hero_title === 'string') {
        if (!h1.getAttribute('data-default')) h1.setAttribute('data-default', h1.textContent || 'Tienda Kuota');
        h1.textContent = p.hero_title.trim() || h1.getAttribute('data-default') || 'Tienda Kuota';
      }
      const sub = document.querySelector('header .sub');
      if (sub && typeof p.hero_subtitle === 'string') sub.textContent = p.hero_subtitle.trim() || 'Catálogo oficial · Precios en soles con IGV incluido';
      const hdr = document.querySelector('header');
      if (hdr && typeof p.banner_url === 'string') {
        const b = p.banner_url.trim();
        if (/^https?:\\/\\//i.test(b)) {
          hdr.style.background = "linear-gradient(rgba(0,36,139,.72), rgba(11,37,69,.78)), url('" + b.replace(/'/g, '%27') + "') center/cover no-repeat";
          hdr.style.padding = '40px 16px 42px';
        } else {
          hdr.style.background = 'linear-gradient(135deg, #00248b, var(--accent))';
          hdr.style.padding = '28px 16px 32px';
        }
      }
      let ann = document.querySelector('.announce');
      if (p.announcement_enabled && typeof p.announcement_bar === 'string' && p.announcement_bar.trim()) {
        if (!ann) {
          ann = document.createElement('div');
          ann.className = 'announce';
          document.body.insertBefore(ann, document.body.firstChild);
        }
        ann.textContent = p.announcement_bar.trim();
        ann.style.display = '';
      } else if (ann) {
        ann.style.display = 'none';
      }
      const wa = document.querySelector('.wa-pill');
      if (wa && typeof p.show_whatsapp_fab === 'boolean') wa.style.display = p.show_whatsapp_fab ? '' : 'none';
      const ag = document.querySelector('.agent-bar');
      if (ag && typeof p.show_agent_badge === 'boolean') ag.style.display = p.show_agent_badge ? '' : 'none';
      const grid = document.getElementById('catalog');
      if (grid && p.layout_style) {
        grid.style.gridTemplateColumns = p.layout_style === 'EDITORIAL'
          ? 'repeat(auto-fill, minmax(260px, 1fr))'
          : p.layout_style === 'CATALOG'
            ? 'repeat(auto-fill, minmax(100%, 1fr))'
            : 'repeat(auto-fill, minmax(220px, 1fr))';
        grid.querySelectorAll('.card').forEach((c) => {
          c.style.flexDirection = p.layout_style === 'CATALOG' ? 'row' : 'column';
          c.style.boxShadow = p.layout_style === 'MINIMAL' ? 'none' : '';
          c.style.borderColor = p.layout_style === 'MINIMAL' ? 'transparent' : '';
        });
      }
    });
  </script>
</body>
</html>`;

  res.send(html);
});
