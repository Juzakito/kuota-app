// generate_cover.mjs — Genera una portada 9:16 (1080x1920) de alto CTR diseñada para la grilla 3:4 de TikTok.
//
// Uso:
//   node engine/pipeline/generate_cover.mjs --episode la-paca-rechazada
//   node engine/pipeline/generate_cover.mjs --episode la-paca-rechazada --headline "POS RECHAZADO" --badge "S/ 5,600 INTOCABLE"
import fs from 'fs';
import http from 'http';
import path from 'path';
import { fileURLToPath } from 'url';
import { chromium } from 'playwright-core';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '../..');

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.woff2': 'font/woff2',
};

function findChrome() {
  if (process.env.PLAYWRIGHT_CHROME && fs.existsSync(process.env.PLAYWRIGHT_CHROME)) return process.env.PLAYWRIGHT_CHROME;
  const local = process.env.LOCALAPPDATA || '';
  for (const cand of [
    'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
    'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe',
    path.join(local, 'Google\\Chrome\\Application\\chrome.exe'),
  ]) {
    if (fs.existsSync(cand)) return cand;
  }
  return undefined;
}

function startServer() {
  const srv = http.createServer((req, res) => {
    const urlPath = decodeURIComponent((req.url || '/').split('?')[0]);
    if (urlPath === '/favicon.ico') { res.writeHead(204); return res.end(); }
    let fp = null;
    if (urlPath.startsWith('/core/')) fp = path.join(ROOT, 'engine/lemo-opuscar', urlPath);
    else if (urlPath.startsWith('/episodes/')) fp = path.join(ROOT, urlPath);
    else fp = path.join(ROOT, 'engine/kuota-toon', urlPath === '/' ? 'cover.html' : urlPath);
    if (!fp || !fs.existsSync(fp) || fs.statSync(fp).isDirectory()) {
      res.writeHead(404); return res.end('Not found');
    }
    res.writeHead(200, { 'Content-Type': MIME[path.extname(fp).toLowerCase()] || 'application/octet-stream', 'Cache-Control': 'no-store' });
    fs.createReadStream(fp).pipe(res);
  });
  return new Promise(r => srv.listen(0, '127.0.0.1', () => r({ server: srv, port: srv.address().port })));
}

export async function generateCover(epSlug, overrides = {}) {
  const epDir = path.join(ROOT, 'episodes', epSlug);
  const epPath = path.join(epDir, 'episode.json');
  const renderDir = path.join(ROOT, 'Videos_redes/Renders', epSlug);
  fs.mkdirSync(renderDir, { recursive: true });
  if (!fs.existsSync(epPath)) throw new Error(`No existe ${epPath}`);

  // Persistir overrides opcionales de portada en episode.json si se pasan por CLI
  if (Object.keys(overrides).length > 0) {
    const ep = JSON.parse(fs.readFileSync(epPath, 'utf8'));
    ep.cover = { ...(ep.cover || {}), ...overrides };
    fs.writeFileSync(epPath, JSON.stringify(ep, null, 2), 'utf8');
  }

  const { server, port } = await startServer();
  try {
    const browser = await chromium.launch({
      executablePath: findChrome(),
      headless: true,
      args: ['--font-render-hinting=none', '--force-color-profile=srgb'],
    });
    const page = await browser.newPage({ viewport: { width: 1080, height: 1920 } });
    const errs = [];
    page.on('pageerror', e => errs.push(e.message));
    await page.goto(`http://127.0.0.1:${port}/cover.html?episode=/episodes/${epSlug}/episode.json`, { waitUntil: 'domcontentloaded', timeout: 60000 });
    await page.waitForFunction(() => window.READY === true, { timeout: 60000 });
    if (errs.length) throw new Error(`Error en cover.js: ${errs.join(' | ')}`);

    const b64 = await page.evaluate(() => document.getElementById('c').toDataURL('image/jpeg', 0.95).slice(23));
    await browser.close();

    const coverPath = path.join(renderDir, 'cover-tiktok.jpg');
    fs.writeFileSync(coverPath, Buffer.from(b64, 'base64'));
    // Actualizar tiktok-post.json con la ruta de la portada personalizada
    for (const postFile of [path.join(renderDir, 'tiktok-post.json'), path.join(epDir, 'tiktok-post.json')]) {
      if (fs.existsSync(postFile)) {
        const post = JSON.parse(fs.readFileSync(postFile, 'utf8'));
        post.coverPath = coverPath;
        post.coverFile = 'cover-tiktok.jpg';
        fs.writeFileSync(postFile, JSON.stringify(post, null, 2), 'utf8');
      }
    }
    console.log(`✓ Portada TikTok (1080x1920, zona 3:4 segura) -> ${coverPath}`);
    return coverPath;
  } finally {
    server.close();
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const argv = process.argv.slice(2);
  const flag = (k, d = null) => { const i = argv.indexOf(k); return i >= 0 ? argv[i + 1] : d; };
  const epSlug = flag('--episode', 'la-paca-rechazada');
  const overrides = {};
  if (flag('--headline')) overrides.headlineLines = flag('--headline').split('|');
  if (flag('--badge')) overrides.badge = flag('--badge');
  if (flag('--eyebrow')) overrides.eyebrow = flag('--eyebrow');
  if (flag('--subtitle')) overrides.subtitle = flag('--subtitle');
  await generateCover(epSlug, overrides);
}
