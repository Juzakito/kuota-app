// Fase 3 / v5.6 · Tienda web pública sin app (W1–W5 en /t/:slug y /tienda/:slug · ACTPRD §3 & §8).
// Auto-generada desde Mi catálogo (V5) + store_products + delivery_methods, con assets estáticos cacheados
// y CSP estricta (sin 'unsafe-inline' en script-src ni style-src).
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Router } from 'express';
import { db } from '../db/database.js';
import { config } from '../security/config.js';
import { getEnrichedStoreCatalog, getLiveStoreBySlug } from '../services/agenticCommerce.service.js';
import { parseCustomSections, requestOrigin } from './store.routes.js';

export const storePageRouter = Router();

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const STOREFRONT_ASSETS_DIR = path.resolve(__dirname, '../../assets/storefront');

const ALLOWED_STOREFRONT_ASSETS: Record<string, string> = {
  'storefront.css': 'text/css; charset=utf-8',
  'storefront.js': 'application/javascript; charset=utf-8'
};

const ASSET_BUFFERS: Record<string, Buffer> = {};
const ASSET_VERSIONS: Record<string, string> = {};

for (const file of Object.keys(ALLOWED_STOREFRONT_ASSETS)) {
  try {
    const buf = fs.readFileSync(path.join(STOREFRONT_ASSETS_DIR, file));
    ASSET_BUFFERS[file] = buf;
    ASSET_VERSIONS[file] = crypto.createHash('sha256').update(buf).digest('hex').slice(0, 12);
  } catch {
    ASSET_VERSIONS[file] = 'dev';
  }
}

const FONT_MAP: Record<string, string> = {
  PLUS_JAKARTA: "'Plus Jakarta Sans', system-ui, -apple-system, 'Segoe UI', sans-serif",
  INTER: "'Inter', system-ui, -apple-system, 'Segoe UI', sans-serif",
  PLAYFAIR: "Georgia, 'Playfair Display', 'Times New Roman', serif",
  SPACE_GROTESK: "'Space Grotesk', system-ui, -apple-system, sans-serif",
  SYSTEM: "system-ui, -apple-system, 'Segoe UI', sans-serif"
};

const RADIUS_MAP: Record<string, string> = { SM: '8px', MD: '12px', FULL: '999px' };

function esc(v: unknown): string {
  return String(v ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function safeBannerCssUrl(raw: unknown): string {
  if (typeof raw !== 'string') return '';
  const trimmed = raw.trim();
  if (!/^https?:\/\/|^data:image\/(png|jpe?g|webp|gif);base64,/i.test(trimmed)) return '';
  return trimmed.replace(/['"\\()\r\n]/g, (c) => encodeURIComponent(c));
}

// Assets estáticos compartidos de todas las tiendas (/t/assets/storefront.{css,js})
storePageRouter.get('/assets/:file', (req, res) => {
  const file = path.basename(String(req.params.file || ''));
  const contentType = ALLOWED_STOREFRONT_ASSETS[file];
  if (!contentType) return res.status(404).end();
  const buf = ASSET_BUFFERS[file];
  if (!buf) return res.status(404).end();

  const ver = ASSET_VERSIONS[file] || 'dev';
  const etag = `"storefront-${file}-${ver}"`;
  if (req.headers['if-none-match'] === etag) {
    return res.status(304).end();
  }
  res.setHeader('Content-Type', contentType);
  res.setHeader('ETag', etag);
  res.setHeader(
    'Cache-Control',
    req.query.v === ver ? 'public, max-age=31536000, immutable' : 'public, max-age=300'
  );
  res.send(buf);
});

// Hoja de tema dinámica por tienda (permite CSP style-src 'self' sin 'unsafe-inline')
storePageRouter.get('/:slug/theme.css', async (req, res) => {
  const slug = String(req.params.slug || '').toLowerCase().trim();
  const store = await getLiveStoreBySlug(slug);
  res.setHeader('Content-Type', 'text/css; charset=utf-8');
  res.setHeader('Cache-Control', 'public, max-age=60');
  if (!store) return res.send('');

  const accent = /^#[0-9a-fA-F]{6}$/.test(String(store.theme_color || '')) ? String(store.theme_color) : '#00248b';
  const secondaryAccent = /^#[0-9a-fA-F]{6}$/.test(String(store.accent_color || '')) ? String(store.accent_color) : '#10b981';
  const bgColor = /^#[0-9a-fA-F]{6}$/.test(String(store.bg_color || '')) ? String(store.bg_color) : '#f9f9ff';
  const bodyFont = FONT_MAP[String(store.font_family || 'PLUS_JAKARTA')] || FONT_MAP.PLUS_JAKARTA;
  const btnRadius = RADIUS_MAP[String(store.button_radius || 'MD')] || '12px';
  const bannerSafe = safeBannerCssUrl(store.banner_url);

  let css = `:root{--accent:${accent};--accent2:${secondaryAccent};--bg:${bgColor};--btn-r:${btnRadius};--font-body:${bodyFont};}`;
  if (bannerSafe) {
    css += `.store-header.has-banner{background-image:linear-gradient(rgba(0,36,139,.72),rgba(11,37,69,.78)),url('${bannerSafe}');}`;
  }
  res.send(css);
});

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
  const cssVer = ASSET_VERSIONS['storefront.css'];
  const jsVer = ASSET_VERSIONS['storefront.js'];

  res.setHeader('Content-Type', 'text/html; charset=utf-8');
  res.setHeader('Referrer-Policy', 'no-referrer');
  res.setHeader(
    'Content-Security-Policy',
    "default-src 'none'; font-src 'self'; manifest-src 'self'; img-src 'self' https: data:; style-src 'self'; script-src 'self'; connect-src 'self'; frame-ancestors 'self'; base-uri 'self'; form-action 'self'"
  );

  if (!store) {
    return res
      .status(404)
      .send(
        `<!doctype html><html lang="es"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Tienda no disponible · Kuota</title><link rel="stylesheet" href="/t/assets/storefront.css?v=${cssVer}" /></head><body class="not-found-body"><div class="not-found-card"><h2>Tienda no disponible</h2><p>Esta tienda Kuota no existe o está en modo vacaciones temporalmente.</p></div></body></html>`
      );
  }

  const requestedDirectId = typeof req.query.p === 'string' ? req.query.p.trim().slice(0, 64) : '';
  const allPublished = await getEnrichedStoreCatalog(String(store.merchant_id), {
    onlyVisible: true,
    includeHidden: Boolean(requestedDirectId),
    forAgent: false
  });
  const products = allPublished.filter((p) => !p.hidden_from_storefront);
  const directProducts = requestedDirectId
    ? allPublished.filter((p) => !p.hidden_from_storefront || p.product_id === requestedDirectId)
    : products;
  const collections = (await db
    .prepare('SELECT id, slug, name, description, image_url FROM store_collections WHERE merchant_id = ? AND active = TRUE ORDER BY sort_order ASC, created_at DESC LIMIT 30')
    .all(store.merchant_id)) as Array<Record<string, any>>;

  const accent = /^#[0-9a-fA-F]{6}$/.test(String(store.theme_color || '')) ? String(store.theme_color) : '#00248b';
  const layoutStyle = ['GRID', 'EDITORIAL', 'MINIMAL', 'CATALOG'].includes(String(store.layout_style || ''))
    ? String(store.layout_style)
    : 'GRID';
  const heroTitle = String(store.hero_title || store.title || 'Tienda Kuota');
  const heroSubtitle = String(store.hero_subtitle || store.tagline || 'Catálogo oficial · Precios en soles con IGV incluido');
  const bannerUrl = typeof store.banner_url === 'string' && /^https?:\/\/|^data:image\//i.test(store.banner_url) ? store.banner_url : '';
  const showAnnouncement = Boolean(store.announcement_enabled && store.announcement_bar);
  const showWa = store.show_whatsapp_fab !== false;
  const showAgentBadge = store.show_agent_badge !== false;
  const customSections = parseCustomSections(store.custom_sections_json);

  const themeHash = crypto
    .createHash('sha256')
    .update(
      JSON.stringify([
        store.theme_color,
        store.accent_color,
        store.bg_color,
        store.font_family,
        store.button_radius,
        store.banner_url
      ])
    )
    .digest('hex')
    .slice(0, 10);

  const origin = requestOrigin(req);
  const encodedSlug = encodeURIComponent(store.slug);
  const pageUrl = `${origin}/t/${encodedSlug}`;
  const ogImage =
    bannerUrl && /^https?:\/\//i.test(bannerUrl)
      ? bannerUrl
      : typeof store.logo_url === 'string' && /^https?:\/\//i.test(store.logo_url)
        ? store.logo_url
        : `${origin}/t/${encodedSlug}/og.svg`;
  const ogTitle = String(store.seo_title || `${store.title} · Tienda Kuota`).slice(0, 90);
  const ogDescBase = String(store.seo_description || store.tagline || store.description || 'Catálogo actualizado · Paga con Yape, Plin o tarjeta en Kuota.').trim();
  const ogDesc = `${ogDescBase} (${products.length} ${products.length === 1 ? 'producto' : 'productos'})`.slice(0, 200);
  const manifestUrl = `${origin}/api/v1/store/public/${encodedSlug}/agent-manifest.json`;
  const ucpUrl = `${origin}/api/v1/ucp/stores/${encodedSlug}`;
  const cleanWa = String(store.whatsapp_phone || '').replace(/\D/g, '').replace(/^51(?=\d{9}$)/, '');
  const waHref = cleanWa.length === 9 ? `https://wa.me/51${cleanWa}?text=${encodeURIComponent(`Hola ${store.title}, vi tu tienda en Kuota y quiero hacer una consulta.`)}` : '';

  const storeDataJson = JSON.stringify({
    slug: String(store.slug),
    sandbox: Boolean(config.sandboxEnabled),
    products,
    directProducts,
    collections,
    delivery: store.delivery_methods || [],
    customSections
  }).replace(/</g, '\\u003c');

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
  <link rel="manifest" href="/t/${encodedSlug}/manifest.webmanifest" />
  <link rel="icon" type="image/png" href="/brand/LogoKuota_.png" />
  <link rel="icon" type="image/svg+xml" href="/kuota-icon.svg" />
  <link rel="apple-touch-icon" href="/brand/LogoKuota_.png" />
  <link rel="stylesheet" href="/fonts/kuota-fonts.css" />
  <link rel="stylesheet" href="/t/assets/storefront.css?v=${cssVer}" />
  <link rel="stylesheet" href="/t/${encodedSlug}/theme.css?v=${themeHash}" />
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
</head>
<body class="layout-${layoutStyle.toLowerCase()}">
  ${showAnnouncement ? `<div class="announce">${esc(store.announcement_bar)}</div>` : ''}
  <header class="store-header${bannerUrl ? ' has-banner' : ''}">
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
    <!-- W1 · Buscador, densidad, colecciones y categorías -->
    <div class="search-row">
      <input id="searchInput" type="search" aria-label="Buscar productos" placeholder="Buscar productos, etiquetas o colecciones en ${esc(store.title)}…" />
      <div class="density-pill" role="group" aria-label="Densidad de catálogo">
        <button type="button" class="density-opt on" data-density="cozy">Cómodo</button>
        <button type="button" class="density-opt" data-density="compact">Compacto</button>
      </div>
    </div>
    <div class="chips hidden" id="colChips"></div>
    <div class="chips" id="catChips"></div>
    <div class="grid" id="catalog"></div>

    <div class="custom-sections hidden" id="customSectionsHost"></div>

    <div class="policy">
      <strong>Política de cambios y devoluciones (${Number(store.return_window_days || 7)} días):</strong> ${esc(store.return_policy_text)}<br/>
      ${store.footer_text ? `<div class="footer-custom">${esc(store.footer_text)}</div>` : ''}
      <div class="socials">
        <a href="/libro-de-reclamaciones" target="_blank" rel="noopener">Libro de Reclamaciones</a>
        ${store.instagram_url ? `<a href="${esc(store.instagram_url)}" target="_blank" rel="noopener noreferrer">Instagram</a>` : ''}
        ${store.tiktok_url ? `<a href="${esc(store.tiktok_url)}" target="_blank" rel="noopener noreferrer">TikTok</a>` : ''}
        ${store.facebook_url ? `<a href="${esc(store.facebook_url)}" target="_blank" rel="noopener noreferrer">Facebook</a>` : ''}
      </div>
    </div>

    ${showAgentBadge ? `<div class="agent-bar">
      <div class="agent-bar-left">
        <img src="/brand/LogoKuota_.png" alt="Kuota" class="agent-bar-logo" />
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
  <div class="cart hidden" id="cartBar">
    <div class="cart-inner">
      <div>
        <div class="cart-k">Tu carrito (<span id="cartCount">0</span>)</div>
        <div class="cart-v" id="cartTotal">S/ 0.00</div>
      </div>
      <button class="btn btn-md" id="openCartBtn" type="button">Continuar al envío →</button>
    </div>
  </div>

  <!-- W2 · Modal Ficha de producto -->
  <div class="modal-bg" id="productModal">
    <div class="sheet" id="productSheet"></div>
  </div>

  <!-- W3 · Modal Carrito y entrega -->
  <div class="modal-bg" id="checkoutModal">
    <div class="sheet">
      <div class="row mb-10">
        <h3>Carrito y entrega</h3>
        <button class="btn btn-ghost" type="button" data-close-modal="1">Cerrar</button>
      </div>
      <div id="checkoutItems" class="checkout-items"></div>
      <div class="field">
        <label for="deliverySelect">Método de entrega</label>
        <select id="deliverySelect"></select>
      </div>
      <div class="field" id="addrWrap">
        <label for="deliveryAddress">Dirección y distrito de entrega</label>
        <input id="deliveryAddress" placeholder="Ej. Av. Larco 450, Miraflores" />
      </div>
      <div class="field">
        <label for="buyerName">Tu nombre</label>
        <input id="buyerName" placeholder="Nombre completo" />
      </div>
      <div class="field">
        <label for="buyerPhone">Tu celular (para boleta y código de entrega por WhatsApp)</label>
        <input id="buyerPhone" placeholder="9XXXXXXXX" inputmode="tel" />
      </div>
      <div class="checkout-summary">
        <div class="row"><span>Subtotal (IGV inc.)</span><strong id="sumSub">S/ 0.00</strong></div>
        <div class="row"><span>Envío</span><strong id="sumShip">S/ 0.00</strong></div>
        <div class="row checkout-total">
          <span>Total a pagar</span><strong id="sumTotal">S/ 0.00</strong>
        </div>
      </div>
      <div id="checkoutErr" class="checkout-err"></div>
      <button class="btn btn-full btn-lg" id="createOrderBtn" type="button">Generar código de pago 360 Pay</button>
      <button class="btn btn-ghost btn-full btn-md mt-8" id="waOrderBtn" type="button">Pedir por WhatsApp</button>
    </div>
  </div>

  <!-- W4 / W5 · Modal Pago 360 Pay y Estado del Pedido en Vivo -->
  <div class="modal-bg" id="orderModal">
    <div class="sheet" id="orderSheet"></div>
  </div>

  <script type="application/json" id="kuota-store-data">${storeDataJson}</script>
  <script src="/t/assets/storefront.js?v=${jsVer}" defer></script>
</body>
</html>`;

  res.send(html);
});
