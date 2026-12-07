// Consola Web Kuota CX (/cx) · Identidad oficial Kuota (Plus Jakarta Sans + Inter, docs/DESIGN.md),
// arquitectura modular de assets (cx.css, store.js, webrtc.js, app.js) + fuentes WOFF2 servidas vía fs.readFileSync
// (inmune a restricciones de dot-directories en Windows), CSP segura sin 'unsafe-eval'.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Router } from 'express';
import { config, secrets } from '../security/config.js';

export const callingPageRouter = Router();

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const CX_DIR = path.resolve(__dirname, '../../assets/cx');
const CX_HTML_PATH = path.join(CX_DIR, 'index.html');
const FONTS_DIRS = [
  path.resolve(__dirname, '../../../calling-web/public/fonts'),
  path.resolve(__dirname, '../../assets/cx/fonts'),
  path.resolve(__dirname, '../../../frontend/public/fonts')
];

const MIME_MAP: Record<string, string> = {
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.woff2': 'font/woff2',
  '.svg': 'image/svg+xml',
  '.png': 'image/png'
};

function resolveAssetFile(subPath: string): string | null {
  const safe = subPath.replace(/\\/g, '/').replace(/^\/+/, '');
  if (!safe || safe.includes('..') || !/^[a-zA-Z0-9/_.-]+$/.test(safe)) return null;
  const candidate = path.resolve(CX_DIR, safe);
  if (candidate.startsWith(CX_DIR) && fs.existsSync(candidate) && fs.statSync(candidate).isFile()) {
    return candidate;
  }
  if (safe.startsWith('fonts/')) {
    const base = path.basename(safe);
    for (const dir of FONTS_DIRS) {
      const f = path.join(dir, base);
      if (fs.existsSync(f) && fs.statSync(f).isFile()) return f;
    }
  }
  return null;
}

callingPageRouter.get('/assets/{*assetPath}', (req, res) => {
  const sub = decodeURIComponent(req.path.replace(/^\/assets\/+/, ''));
  const fp = resolveAssetFile(sub);
  if (!fp) return res.status(404).end();
  const ext = path.extname(fp).toLowerCase();
  res.setHeader('Content-Type', MIME_MAP[ext] || 'application/octet-stream');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Cache-Control', ext === '.woff2' ? 'public, max-age=31536000, immutable' : 'public, max-age=60');
  return res.send(fs.readFileSync(fp));
});

callingPageRouter.get('/', (_req, res) => {
  res.setHeader('Content-Type', 'text/html; charset=utf-8');
  res.setHeader('X-Robots-Tag', 'noindex, nofollow');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('Referrer-Policy', 'no-referrer');
  res.setHeader(
    'Content-Security-Policy',
    "default-src 'self'; font-src 'self' data:; img-src 'self' data: blob:; style-src 'self' 'unsafe-inline'; script-src 'self' 'unsafe-inline'; connect-src 'self' ws: wss: https:; media-src 'self' blob: data: https:; frame-ancestors 'none'"
  );

  const raw = fs.readFileSync(CX_HTML_PATH, 'utf8');
  // En desarrollo local (nunca en producción ni en pruebas automatizadas) precarga el token local
  // para abrir http://localhost:3001/cx directamente sin pantalla de login.
  const injectDev = !config.isProd && process.env.NODE_ENV !== 'test' && Boolean(secrets.adminToken);
  const html = injectDev
    ? raw.replace('</head>', `<script>window.__KUOTA_CX_DEV_TOKEN__=${JSON.stringify(secrets.adminToken)};</script></head>`)
    : raw;
  res.send(html);
});
