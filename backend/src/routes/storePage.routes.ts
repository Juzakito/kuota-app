// Fase 3 · Página web pública de la Tienda Agentic Commerce (/tienda/:slug).
// Auto-generada desde Mi catálogo (V5), sin CDNs externos, lista para WhatsApp y agentes de IA.
import { Router } from 'express';
import { db } from '../db/database.js';
import { config } from '../security/config.js';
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

storePageRouter.get('/:slug', async (req, res) => {
  const slug = String(req.params.slug || '').toLowerCase().trim();
  const store = (await db
    .prepare(
      `SELECT ms.*, mp.business_name, mp.category, mp.zone, mp.district, mp.ruc_verified
       FROM merchant_stores ms
       JOIN merchant_profiles mp ON mp.id = ms.merchant_id
       WHERE ms.slug = ? AND ms.active = TRUE`
    )
    .get(slug)) as Record<string, any> | undefined;

  res.setHeader('Content-Type', 'text/html; charset=utf-8');
  res.setHeader('Referrer-Policy', 'no-referrer');
  res.setHeader('Content-Security-Policy', "default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'; connect-src 'self'; frame-ancestors 'none'");

  if (!store) {
    return res.status(404).send(`<!doctype html><html lang="es"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Tienda no disponible · Kuota</title><style>body{font-family:system-ui,-apple-system,sans-serif;background:#f8fafc;color:#0b2545;display:flex;align-items:center;justify-content:center;min-height:100vh;margin:0;padding:24px;text-align:center}.card{background:#fff;border:1px solid #e2e8f0;border-radius:20px;padding:28px;max-width:380px}</style></head><body><div class="card"><h2>Tienda no disponible</h2><p style="color:#4a5f7e;font-size:14px">Esta tienda Kuota no existe o se encuentra pausada temporalmente.</p></div></body></html>`);
  }

  const products = (await db
    .prepare('SELECT id, name, price_cents, is_frequent FROM products WHERE merchant_id = ? AND deleted_at IS NULL ORDER BY is_frequent DESC, sort_order ASC LIMIT 50')
    .all(store.merchant_id)) as Array<{ id: string; name: string; price_cents: number; is_frequent: number }>;

  const accent = /^#[0-9a-fA-F]{6}$/.test(String(store.theme_color || '')) ? String(store.theme_color) : '#1a3bb0';
  const origin = requestOrigin(req);
  const manifestUrl = `${origin}/api/v1/store/public/${encodeURIComponent(store.slug)}/agent-manifest.json`;
  const productsJson = JSON.stringify(
    products.map((p) => ({ id: p.id, name: p.name, price_cents: Number(p.price_cents) }))
  ).replace(/</g, '\\u003c');

  const html = `<!doctype html>
<html lang="es">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width,initial-scale=1" />
  <title>${esc(store.title)} · Tienda Kuota</title>
  <style>
    :root { --accent: ${accent}; }
    * { box-sizing: border-box; }
    body { margin: 0; font-family: system-ui, -apple-system, 'Segoe UI', sans-serif; background: #f5f7ff; color: #0b2545; }
    header { background: linear-gradient(135deg, #00248b, var(--accent)); color: #fff; padding: 28px 20px 32px; }
    .wrap { max-width: 680px; margin: 0 auto; }
    .badge { display: inline-flex; align-items: center; gap: 6px; font-size: 11px; font-weight: 700; background: rgba(255,255,255,.16); padding: 5px 10px; border-radius: 999px; }
    h1 { margin: 10px 0 6px; font-size: 26px; font-weight: 900; letter-spacing: -.02em; }
    .sub { margin: 0; font-size: 14px; opacity: .9; }
    main { padding: 18px 16px 120px; }
    .grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(220px, 1fr)); gap: 12px; }
    .card { background: #fff; border: 1px solid #e1e8f8; border-radius: 18px; padding: 14px; display: flex; flex-direction: column; justify-content: space-between; gap: 10px; box-shadow: 0 2px 8px rgba(11,37,69,.04); }
    .pname { font-weight: 800; font-size: 14px; line-height: 1.25; }
    .price { font-size: 18px; font-weight: 900; color: var(--accent); }
    .row { display: flex; align-items: center; justify-content: space-between; gap: 8px; }
    .btn { border: 0; border-radius: 12px; padding: 9px 14px; font-weight: 800; font-size: 12px; cursor: pointer; background: var(--accent); color: #fff; }
    .btn-ghost { background: #eff3ff; color: #00248b; }
    .qty-box { display: inline-flex; align-items: center; gap: 8px; background: #eff3ff; border-radius: 12px; padding: 4px 8px; font-weight: 800; }
    .qty-box button { border: 0; background: #fff; color: #0b2545; width: 24px; height: 24px; border-radius: 8px; font-weight: 900; cursor: pointer; }
    .cart { position: fixed; left: 0; right: 0; bottom: 0; background: #fff; border-top: 1px solid #d9e2f6; padding: 12px 16px; box-shadow: 0 -8px 24px rgba(11,37,69,.1); }
    .cart-inner { max-width: 680px; margin: 0 auto; display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 10px; }
    input { padding: 9px 12px; border: 1px solid #cbd5e1; border-radius: 10px; font-size: 13px; }
    .agent-bar { margin-top: 16px; background: #eff3ff; border: 1px solid #c7d7fe; border-radius: 14px; padding: 12px 14px; font-size: 12px; color: #1e3a8a; display: flex; justify-content: space-between; align-items: center; gap: 10px; flex-wrap: wrap; }
    .agent-bar a { color: #00248b; font-weight: 800; text-decoration: none; }
    .msg { margin-top: 12px; padding: 12px 14px; border-radius: 14px; background: #ecfdf5; border: 1px solid #a7f3d0; color: #065f46; font-size: 13px; font-weight: 700; display: none; }
  </style>
</head>
<body>
  <header>
    <div class="wrap">
      <div class="badge">✓ Comercio formal verificado · Kuota Payments</div>
      <h1>${esc(store.title)}</h1>
      <p class="sub">${esc(store.tagline || 'Catálogo oficial con pago seguro y boleta automática')}</p>
      <p style="font-size:12px;opacity:.8;margin:8px 0 0">${esc([store.zone, store.district].filter(Boolean).join(' · ') || 'Perú')}</p>
    </div>
  </header>

  <main class="wrap">
    <div id="feedback" class="msg"></div>
    ${
      products.length === 0
        ? '<div class="card"><p style="margin:0;color:#4a5f7e;font-size:14px">Este comercio aún está agregando productos a su catálogo.</p></div>'
        : `<div class="grid" id="catalog"></div>`
    }

    <div class="agent-bar">
      <div><strong>Agentic Commerce Ready</strong> · Los agentes de IA pueden leer precios y comprar en esta tienda.</div>
      <a href="${esc(manifestUrl)}" target="_blank" rel="noopener">Ver agent-manifest.json →</a>
    </div>
  </main>

  <div class="cart" id="cartBar" style="display:none">
    <div class="cart-inner">
      <div>
        <div style="font-size:11px;color:#4a5f7e;font-weight:700">Tu pedido (<span id="cartCount">0</span>)</div>
        <div style="font-size:18px;font-weight:900;color:#0b2545" id="cartTotal">S/ 0.00</div>
      </div>
      <div style="display:flex;gap:8px;flex-wrap:wrap;align-items:center">
        <input id="buyerName" placeholder="Tu nombre" style="width:140px" />
        <button class="btn" id="payBtn" type="button">${config.sandboxEnabled ? 'Pagar con Kuota (Sandbox)' : 'Pagar con Kuota Payments'}</button>
        <button class="btn btn-ghost" id="waBtn" type="button">Pedir por WhatsApp</button>
      </div>
    </div>
  </div>

  <script>
    const PRODUCTS = ${productsJson};
    const SLUG = ${JSON.stringify(String(store.slug))};
    const cart = {};
    const fmt = (c) => 'S/ ' + (c / 100).toFixed(2);
    const catalogEl = document.getElementById('catalog');

    function render() {
      if (catalogEl) {
        catalogEl.innerHTML = PRODUCTS.map((p) => {
          const q = cart[p.id] || 0;
          return '<div class="card"><div><div class="pname">' + p.name.replace(/</g,'&lt;') + '</div></div>'
            + '<div class="row"><span class="price">' + fmt(p.price_cents) + '</span>'
            + (q > 0
                ? '<div class="qty-box"><button data-dec="' + p.id + '">−</button><span>' + q + '</span><button data-inc="' + p.id + '">+</button></div>'
                : '<button class="btn" data-inc="' + p.id + '">Agregar</button>')
            + '</div></div>';
        }).join('');
      }
      let count = 0, total = 0;
      for (const p of PRODUCTS) { const q = cart[p.id] || 0; count += q; total += q * p.price_cents; }
      document.getElementById('cartCount').textContent = String(count);
      document.getElementById('cartTotal').textContent = fmt(total);
      document.getElementById('cartBar').style.display = count > 0 ? 'block' : 'none';
    }

    document.addEventListener('click', (e) => {
      const inc = e.target.getAttribute && e.target.getAttribute('data-inc');
      const dec = e.target.getAttribute && e.target.getAttribute('data-dec');
      if (inc) { cart[inc] = Math.min(50, (cart[inc] || 0) + 1); render(); }
      if (dec) { cart[dec] = Math.max(0, (cart[dec] || 0) - 1); if (!cart[dec]) delete cart[dec]; render(); }
    });

    async function checkout(method) {
      const items = Object.entries(cart).filter(([,q]) => q > 0).map(([product_id, qty]) => ({ product_id, qty }));
      if (!items.length) return;
      const buyer_name = (document.getElementById('buyerName').value || 'Cliente Web').trim();
      const res = await fetch('/api/v1/store/public/' + encodeURIComponent(SLUG) + '/orders', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ items, buyer_name, payment_method: method, channel: method === 'YAPE_PLIN' ? 'WHATSAPP_CATALOG' : 'WEB_STORE' })
      });
      const data = await res.json();
      const fb = document.getElementById('feedback');
      if (!res.ok) {
        fb.style.display = 'block';
        fb.style.background = '#fef2f2'; fb.style.color = '#991b1b';
        fb.textContent = (data.error && data.error.message) || 'No pudimos registrar el pedido.';
        return;
      }
      for (const k of Object.keys(cart)) delete cart[k];
      render();
      fb.style.display = 'block';
      fb.style.background = '#ecfdf5'; fb.style.color = '#065f46';
      fb.textContent = data.status === 'PAID'
        ? '¡Pedido ' + data.id + ' pagado! ' + (data.boleta_number ? 'Boleta automática: ' + data.boleta_number : '')
        : 'Pedido ' + data.id + ' creado. Abriendo WhatsApp para coordinar el pago…';
      if (method === 'YAPE_PLIN' && data.whatsapp_url) window.open(data.whatsapp_url, '_blank', 'noopener');
    }

    document.getElementById('payBtn').addEventListener('click', () => checkout('KUOTA_PAYMENTS'));
    document.getElementById('waBtn').addEventListener('click', () => checkout('YAPE_PLIN'));
    render();
  </script>
</body>
</html>`;

  res.send(html);
});
