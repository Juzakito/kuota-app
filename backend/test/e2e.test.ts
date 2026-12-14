// Kuota v4.1 · Suite E2E Web Smoke (rutas públicas HTML, OG SVG, SSE en vivo, Backoffice /ops y Go-Live Readiness).
// Ejecuta sobre servidor HTTP real (localhost puerto efímero) + PGlite para detectar regresiones antes de publicar.
import { after, before, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { AddressInfo } from 'node:net';

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'kuota-e2e-'));
process.env.KUOTA_DEV_SECRETS_FILE = path.join(tmp, 'secrets.json');
process.env.NODE_ENV = 'test';

const { useTestDatabase } = await import('./helpers.js');
const dropTestDatabase = await useTestDatabase();
const { createApp } = await import('../src/app.js');
const { closeDatabases } = await import('../src/db/database.js');
const { buildPgPoolConfig } = await import('../src/db/client.js');
const { errorMonitorSnapshot, flushErrorPersistence, normalizeRoute, recordServerError, resetErrorMonitor } = await import(
  '../src/services/errorMonitor.service.js'
);
const { secrets } = await import('../src/security/config.js');

let origin = '';
let base = '';
let server: ReturnType<Awaited<ReturnType<typeof createApp>>['listen']>;

before(async () => {
  const app = await createApp();
  await new Promise<void>((resolve) => {
    server = app.listen(0, () => resolve());
  });
  origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  base = `${origin}/api/v1`;
});

after(async () => {
  server?.close();
  await closeDatabases();
  await dropTestDatabase();
  fs.rmSync(tmp, { recursive: true, force: true });
});

type Json = Record<string, any>;
async function apiCall(method: string, url: string, body?: unknown, headers: Record<string, string> = {}) {
  const res = await fetch(`${base}${url}`, {
    method,
    headers: { 'Content-Type': 'application/json', ...headers },
    body: body === undefined ? undefined : JSON.stringify(body)
  });
  const text = await res.text();
  return { status: res.status, headers: res.headers, body: (text ? JSON.parse(text) : {}) as Json };
}

function validRuc10(dni: string): string {
  const base10 = `10${dni}`;
  const weights = [5, 4, 3, 2, 7, 6, 5, 4, 3, 2];
  const sum = weights.reduce((acc, w, i) => acc + Number(base10[i]) * w, 0);
  const rem = 11 - (sum % 11);
  const check = rem === 10 ? 0 : rem === 11 ? 1 : rem;
  return `${base10}${check}`;
}

describe('Kuota v4.1 — E2E Web Smoke (Tienda /t, Checkout /pay, Caja SSE /caja, Ops /ops & Go-Live)', () => {
  const PIN = '842916';
  const DNI = '44123987';
  const DEVICE = 'dev_e2e_smoke_01';
  let merchantHeaders: Record<string, string> = {};
  let slug = 'bodega-e2e-lima';
  let prodId = '';

  test('1. Preparar comercio formal con catálogo y tienda activa', async () => {
    const s = await apiCall('POST', '/onboarding/sessions', {
      role: 'MERCHANT',
      device_id: DEVICE,
      accepted_terms_version: '2026.2',
      accepted_privacy_version: '2026.2'
    });
    assert.equal(s.status, 201);
    const sid = s.body.session_id;

    await apiCall('POST', `/onboarding/sessions/${sid}/merchant-identity`, {
      doc_type: 'DNI',
      dni: DNI,
      full_name: 'PEDRO SALAZAR E2E',
      phone: '988001122'
    });
    await apiCall('PUT', `/onboarding/sessions/${sid}/merchant-activity`, {
      category: 'FOOD',
      seniority_range: '1Y_3Y',
      business_name: 'Bodega E2E Lima'
    });
    const done = await apiCall('POST', `/onboarding/sessions/${sid}/complete`, {}, { 'X-Device-Id': DEVICE });
    assert.equal(done.status, 201);

    const pinRes = await apiCall('POST', `/onboarding/sessions/${sid}/security-pin`, { pin: PIN }, { 'X-Device-Id': DEVICE });
    assert.equal(pinRes.status, 200);

    merchantHeaders = {
      'X-Merchant-Id': done.body.merchant_id,
      'X-Merchant-Token': pinRes.body.identity_token,
      'X-Device-Id': DEVICE
    };

    const form = await apiCall(
      'POST',
      '/merchants/me/formalize',
      {
        ruc: validRuc10(DNI),
        fiscal_address: 'Av. Petit Thouars 1234, Lince',
        bank: 'BCP',
        account_type: 'Ahorros Soles',
        cci: '00219100998877665544',
        pin: PIN
      },
      merchantHeaders
    );
    assert.equal(form.status, 200);

    const prod = await apiCall(
      'POST',
      '/merchants/me/products',
      { name: 'Café Peruano 250g', price_cents: 2_800, barcode: '7750001112223', stock: 10 },
      merchantHeaders
    );
    assert.equal(prod.status, 201);
    prodId = prod.body.id;

    const store = await apiCall(
      'PUT',
      '/store/me',
      {
        slug,
        title: 'Bodega E2E Lima',
        tagline: 'Entregas el mismo día',
        whatsapp_phone: '988001122',
        active: true,
        accept_ai_agents: true
      },
      merchantHeaders
    );
    assert.equal(store.status, 200);
    slug = store.body.store.slug;
  });

  test('2. Tienda pública /t/:slug, OpenGraph SVG, agent-manifest.json y checkout web completo', async () => {
    const htmlRes = await fetch(`${origin}/t/${slug}`, { headers: { 'Accept-Encoding': 'gzip' } });
    assert.equal(htmlRes.status, 200);
    assert.ok(htmlRes.headers.get('x-request-id'));
    assert.equal(htmlRes.headers.get('x-content-type-options'), 'nosniff');
    const html = await htmlRes.text();
    assert.ok(html.includes('Bodega E2E Lima'));
    assert.ok(html.includes('property="og:title"'));
    assert.ok(html.includes(`/t/${slug}/og.svg`));
    assert.ok(html.includes('application/ld+json'));
    assert.ok(html.includes('"@type":"Store"'));
    assert.ok(html.includes('"PEN"'));
    assert.ok(html.includes(`/t/${slug}/manifest.webmanifest`));
    assert.ok(html.includes('/kuota-icon.svg'));

    const iconRes = await fetch(`${origin}/kuota-icon.svg`);
    assert.equal(iconRes.status, 200);
    assert.ok((iconRes.headers.get('content-type') || '').includes('image/svg+xml'));

    const pwaStoreManifestRes = await fetch(`${origin}/t/${slug}/manifest.webmanifest`);
    assert.equal(pwaStoreManifestRes.status, 200);
    assert.ok((pwaStoreManifestRes.headers.get('content-type') || '').includes('application/manifest+json'));
    const pwaStoreManifest = (await pwaStoreManifestRes.json()) as Json;
    assert.equal(pwaStoreManifest.display, 'standalone');
    assert.equal(pwaStoreManifest.start_url, `/t/${slug}`);

    const robotsRes = await fetch(`${origin}/robots.txt`);
    assert.equal(robotsRes.status, 200);
    const robotsTxt = await robotsRes.text();
    assert.ok(robotsTxt.includes('Disallow: /ops'));
    assert.ok(robotsTxt.includes('Sitemap:'));

    const sitemapRes = await fetch(`${origin}/sitemap.xml`);
    assert.equal(sitemapRes.status, 200);
    assert.ok((sitemapRes.headers.get('content-type') || '').includes('application/xml'));
    const sitemapXml = await sitemapRes.text();
    assert.ok(sitemapXml.includes('<urlset'));
    assert.ok(sitemapXml.includes(`/t/${slug}`));

    const ogRes = await fetch(`${origin}/t/${slug}/og.svg`);
    assert.equal(ogRes.status, 200);
    assert.ok((ogRes.headers.get('content-type') || '').includes('image/svg+xml'));
    const ogSvg = await ogRes.text();
    assert.ok(ogSvg.includes('Bodega E2E Lima'));

    const manifest = await apiCall('GET', `/store/public/${slug}/agent-manifest.json`);
    assert.equal(manifest.status, 200);
    assert.equal(manifest.body.protocol, 'kuota-acp/1.0');
    assert.equal(manifest.body.catalog.length, 1);

    const order = await apiCall('POST', `/store/public/${slug}/orders`, {
      buyer_name: 'María Prueba',
      buyer_phone: '944556677',
      payment_method: 'KUOTA_PAYMENTS',
      channel: 'WEB_STORE',
      items: [{ product_id: prodId, qty: 2 }]
    });
    assert.equal(order.status, 201);
    assert.equal(order.body.status, 'PAID');
    assert.equal(order.body.total_cents, 5_600);
    assert.ok(order.body.boleta_number);
  });

  test('3. Página de pago /pay/:code, OG SVG y endpoints well-known (security.txt & ucp)', async () => {
    const payRes = await fetch(`${origin}/pay/e2e-demo-link`);
    assert.equal(payRes.status, 200);
    const payHtml = await payRes.text();
    assert.ok(payHtml.includes('property="og:title"'));
    assert.ok(payHtml.includes('/pay/e2e-demo-link/og.svg'));

    const paySvgRes = await fetch(`${origin}/pay/e2e-demo-link/og.svg`);
    assert.equal(paySvgRes.status, 200);
    assert.ok((paySvgRes.headers.get('content-type') || '').includes('image/svg+xml'));

    const secTxt = await fetch(`${origin}/.well-known/security.txt`);
    assert.equal(secTxt.status, 200);
    assert.ok((await secTxt.text()).includes('mailto:seguridad@kuota.pro'));

    const ucp = await fetch(`${origin}/.well-known/ucp`);
    assert.equal(ucp.status, 200);
    const ucpJson = (await ucp.json()) as Json;
    assert.equal(ucpJson.protocol, 'ucp/2026-01');
    assert.equal(ucpJson.custody, false);
  });

  test('4. Caja en Vivo /caja/:token: HTML seguro, feed sin totales, stream SSE en vivo y revocación inmediata', async () => {
    const created = await apiCall('POST', '/merchants/me/cashier-link', { label: 'Caja E2E Turno 1' }, merchantHeaders);
    assert.equal(created.status, 201);
    const token = String(created.body.link.token);

    const htmlRes = await fetch(`${origin}/caja/${encodeURIComponent(token)}`);
    assert.equal(htmlRes.status, 200);
    const html = await htmlRes.text();
    assert.ok(html.includes('Caja E2E Turno 1'));
    assert.ok(html.includes('EventSource'));
    assert.ok(html.includes('wakeLock'));
    assert.ok(html.includes('wakeBtn'));
    assert.ok(html.includes(`/caja/${encodeURIComponent(token)}/manifest.webmanifest`));

    const cajaManifestRes = await fetch(`${origin}/caja/${encodeURIComponent(token)}/manifest.webmanifest`);
    assert.equal(cajaManifestRes.status, 200);
    assert.ok((cajaManifestRes.headers.get('content-type') || '').includes('application/manifest+json'));
    assert.ok((cajaManifestRes.headers.get('cache-control') || '').includes('no-store'));
    const cajaManifest = (await cajaManifestRes.json()) as Json;
    assert.equal(cajaManifest.display, 'standalone');
    assert.equal(cajaManifest.start_url, `/caja/${encodeURIComponent(token)}`);

    const feed = await apiCall('GET', `/public/cashier/${encodeURIComponent(token)}/feed`);
    assert.equal(feed.status, 200);
    assert.equal(feed.body.total_cents, undefined);

    const sseCtrl = new AbortController();
    const sseRes = await fetch(`${origin}/api/v1/public/cashier/${encodeURIComponent(token)}/stream`, {
      signal: sseCtrl.signal
    });
    assert.equal(sseRes.status, 200);
    assert.ok((sseRes.headers.get('content-type') || '').includes('text/event-stream'));

    const reader = sseRes.body!.getReader();
    const decoder = new TextDecoder();
    let buf = '';
    const readUntil = async (needle: string) => {
      for (let i = 0; i < 12; i++) {
        if (buf.includes(needle)) return;
        const { value, done } = await reader.read();
        if (value) buf += decoder.decode(value, { stream: true });
        if (done) break;
      }
    };

    await readUntil('event: connected');
    assert.ok(buf.includes('event: connected'));

    // Revocar y verificar cierre instantáneo
    const rev = await apiCall('DELETE', '/merchants/me/cashier-link', undefined, merchantHeaders);
    assert.equal(rev.status, 200);
    await readUntil('event: revoked');
    assert.ok(buf.includes('event: revoked'));
    sseCtrl.abort();

    const deadFeed = await apiCall('GET', `/public/cashier/${encodeURIComponent(token)}/feed`);
    assert.equal(deadFeed.status, 404);
    assert.equal(deadFeed.body.error.code, 'CASHIER_LINK_REVOKED');

    const deadManifest = await fetch(`${origin}/caja/${encodeURIComponent(token)}/manifest.webmanifest`);
    assert.equal(deadManifest.status, 404);
  });

  test('5. Backoffice /ops y diagnóstico Go-Live Readiness (/api/v1/internal/golive-readiness)', async () => {
    const opsRes = await fetch(`${origin}/ops`);
    assert.equal(opsRes.status, 200);
    assert.equal(opsRes.headers.get('x-robots-tag'), 'noindex, nofollow');
    assert.equal(opsRes.headers.get('x-frame-options'), 'DENY');
    const opsHtml = await opsRes.text();
    assert.ok(opsHtml.includes('Kuota Ops'));
    assert.ok(opsHtml.includes('Go-Live (Dinero Real)'));
    assert.ok(opsHtml.includes('/golive-readiness'));

    // Sin token admin debe rechazar con 401
    const unauth = await apiCall('GET', '/internal/golive-readiness');
    assert.equal(unauth.status, 401);

    // Con token admin retorna checklist completo sin exponer valores de secretos
    const ready = await apiCall('GET', '/internal/golive-readiness', undefined, {
      Authorization: `Bearer ${secrets.adminToken}`,
      'X-Admin-Actor': 'e2e.auditor'
    });
    assert.equal(ready.status, 200);
    assert.equal(typeof ready.body.ready_for_live, 'boolean');
    assert.equal(typeof ready.body.score_pct, 'number');
    assert.ok(Array.isArray(ready.body.checks) && ready.body.checks.length >= 10);
    const serialized = JSON.stringify(ready.body);
    assert.ok(!serialized.includes(secrets.adminToken), 'Nunca debe exponer secretos en golive-readiness');
    assert.ok(!serialized.includes(secrets.pinPepper), 'Nunca debe exponer pimienta en golive-readiness');
    const auditCheck = (ready.body.checks as Json[]).find((c) => c.id === 'audit_hmac_valid');
    assert.ok(auditCheck && auditCheck.ok === true);

    // Observabilidad SQL (/ops/db-stats): bloquea sin token y responde métricas con token admin
    const dbUnauth = await apiCall('GET', '/internal/ops/db-stats');
    assert.equal(dbUnauth.status, 401);

    const dbStats = await apiCall('GET', '/internal/ops/db-stats', undefined, {
      Authorization: `Bearer ${secrets.adminToken}`,
      'X-Admin-Actor': 'e2e.auditor'
    });
    assert.equal(dbStats.status, 200);
    assert.equal(typeof dbStats.body.pg_stat_statements_enabled, 'boolean');
    assert.ok(dbStats.body.connections && typeof dbStats.body.connections.total === 'number');
    assert.ok(Array.isArray(dbStats.body.top_tables));
  });

  test('6. Pool PostgreSQL aplica timeouts defensivos (connectionTimeoutMillis, idleTimeoutMillis, statement_timeout y lock_timeout)', () => {
    const def = buildPgPoolConfig('postgres://user:pass@localhost:5432/kuota', {});
    assert.equal(def.max, 10);
    assert.equal(def.connectionTimeoutMillis, 5000);
    assert.equal(def.idleTimeoutMillis, 30_000);
    assert.ok(def.options.includes('statement_timeout=15000'));
    assert.ok(def.options.includes('lock_timeout=5000'));
    assert.ok(def.options.includes('TimeZone=UTC'));

    const custom = buildPgPoolConfig('postgres://user:pass@localhost:5432/kuota', {
      KUOTA_PG_POOL_MAX: '18',
      KUOTA_PG_CONN_TIMEOUT_MS: '8000',
      KUOTA_PG_IDLE_TIMEOUT_MS: '45000',
      KUOTA_PG_STATEMENT_TIMEOUT_MS: '25000',
      KUOTA_PG_LOCK_TIMEOUT_MS: '3000'
    });
    assert.equal(custom.max, 18);
    assert.equal(custom.connectionTimeoutMillis, 8000);
    assert.equal(custom.idleTimeoutMillis, 45_000);
    assert.ok(custom.options.includes('statement_timeout=25000'));
    assert.ok(custom.options.includes('lock_timeout=3000'));
  });

  test('7. Monitor de errores 5xx: rutas sin ids, alerta única por pico (enfriamiento) y endpoint admin sin PII', async () => {
    assert.equal(
      normalizeRoute('', undefined, '/api/v1/merchants/me/sales/sale_ab12cd34ef/void?token=secreto'),
      '/api/v1/merchants/me/sales/:id/void'
    );
    assert.equal(normalizeRoute('/api/v1/merchants/me', '/sales/:id/void', '/x'), '/api/v1/merchants/me/sales/:id/void');
    assert.equal(normalizeRoute('', undefined, '/caja/AbCdEfGhIjKlMnOpQrSt12'), '/caja/:id');

    resetErrorMonitor();
    const alerts: Array<{ count: number }> = [];
    const notify = (a: { count: number }) => {
      alerts.push(a);
    };
    const base0 = Date.now();
    for (let i = 0; i < 9; i++) {
      assert.equal(
        recordServerError({ method: 'POST', route: '/api/v1/merchants/me/sales/:id/void', status: 500, request_id: `req_${i}`, ts: base0 + i }, notify),
        null
      );
    }
    const spike = recordServerError({ method: 'POST', route: '/api/v1/merchants/me/sales/:id/void', status: 503, request_id: 'req_9', ts: base0 + 9 }, notify);
    assert.ok(spike && spike.count === 10);
    assert.equal(spike!.top_routes[0].route, 'POST /api/v1/merchants/me/sales/:id/void');
    assert.equal(recordServerError({ method: 'GET', route: '/api/v1/x', status: 500, request_id: null, ts: base0 + 10 }, notify), null);
    assert.equal(alerts.length, 1, 'enfriamiento: una sola alerta por pico');

    const snap = errorMonitorSnapshot(base0 + 11);
    assert.equal(snap.status, 'SPIKE');
    assert.equal(snap.window_5min, 11);
    assert.equal(snap.alerts_sent, 1);

    const unauth = await apiCall('GET', '/internal/ops/errors');
    assert.equal(unauth.status, 401);
    await flushErrorPersistence();
    resetErrorMonitor(); // simula un reinicio/despliegue: la memoria se pierde, el historial persistente no
    const authed = await apiCall('GET', '/internal/ops/errors', undefined, {
      Authorization: `Bearer ${secrets.adminToken}`,
      'X-Admin-Actor': 'e2e.auditor'
    });
    assert.equal(authed.status, 200);
    assert.equal(authed.body.persistent, true);
    assert.ok(authed.body.last_24h >= 11, 'el historial sobrevive al reinicio');
    assert.ok(authed.body.last_7d >= 11);
    assert.equal(authed.body.top_routes_7d[0].route, 'POST /api/v1/merchants/me/sales/:id/void');
    assert.ok(Array.isArray(authed.body.recent) && authed.body.recent.length >= 11);
    const raw = JSON.stringify(authed.body);
    assert.ok(!raw.includes('sale_ab12cd34ef') && !raw.includes('secreto'), 'Nunca expone ids ni query strings');
    resetErrorMonitor();
  });
});
