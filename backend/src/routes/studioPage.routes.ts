// Kuota Desktop Store Studio (/studio) · Editor web de escritorio para personalizar
// la Tienda Agentic Commerce (/t/:slug) con assets estáticos cacheados y CSP estricta (sin unsafe-inline).
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Router } from 'express';

export const studioPageRouter = Router();

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const STUDIO_ASSETS_DIR = path.resolve(__dirname, '../../assets/studio');

const ALLOWED_STUDIO_ASSETS: Record<string, string> = {
  'studio.css': 'text/css; charset=utf-8',
  'studio.js': 'application/javascript; charset=utf-8'
};

const ASSET_BUFFERS: Record<string, Buffer> = {};
const ASSET_VERSIONS: Record<string, string> = {};

for (const file of Object.keys(ALLOWED_STUDIO_ASSETS)) {
  try {
    const buf = fs.readFileSync(path.join(STUDIO_ASSETS_DIR, file));
    ASSET_BUFFERS[file] = buf;
    ASSET_VERSIONS[file] = crypto.createHash('sha256').update(buf).digest('hex').slice(0, 12);
  } catch {
    ASSET_VERSIONS[file] = 'dev';
  }
}

studioPageRouter.get('/assets/:file', (req, res) => {
  const file = path.basename(String(req.params.file || ''));
  const contentType = ALLOWED_STUDIO_ASSETS[file];
  if (!contentType) return res.status(404).end();
  const buf = ASSET_BUFFERS[file];
  if (!buf) return res.status(404).end();

  const ver = ASSET_VERSIONS[file] || 'dev';
  const etag = `"studio-${file}-${ver}"`;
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

studioPageRouter.get('/', (_req, res) => {
  const cssVer = ASSET_VERSIONS['studio.css'];
  const jsVer = ASSET_VERSIONS['studio.js'];

  res.setHeader('Content-Type', 'text/html; charset=utf-8');
  res.setHeader('X-Robots-Tag', 'noindex, nofollow');
  res.setHeader('Referrer-Policy', 'no-referrer');
  res.setHeader('Cache-Control', 'no-cache');
  res.setHeader(
    'Content-Security-Policy',
    "default-src 'self'; font-src 'self'; img-src 'self' https: data: blob:; style-src 'self'; script-src 'self'; connect-src 'self'; frame-src 'self'; frame-ancestors 'none'; base-uri 'self'; form-action 'self'"
  );

  res.send(`<!doctype html>
<html lang="es">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width,initial-scale=1" />
  <title>Kuota Studio · Editor Web de Escritorio</title>
  <link rel="icon" type="image/png" href="/brand/LogoKuota_.png" />
  <link rel="icon" type="image/svg+xml" href="/kuota-icon.svg" />
  <link rel="apple-touch-icon" href="/brand/LogoKuota_.png" />
  <link rel="stylesheet" href="/fonts/kuota-fonts.css" />
  <link rel="stylesheet" href="/studio/assets/studio.css?v=${cssVer}" />
</head>
<body>
  <div id="root"></div>
  <div id="modalHost"></div>
  <div id="toast" class="toast" role="status" aria-live="polite"></div>
  <script src="/studio/assets/studio.js?v=${jsVer}" defer></script>
</body>
</html>`);
});
