// Kuota v4.3 · SEO público para tiendas Agentic Commerce: /robots.txt, /sitemap.xml dinámico y fuentes oficiales Kuota.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Router } from 'express';
import { db } from '../db/database.js';
import { requestOrigin } from './store.routes.js';

export const seoRouter = Router();

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const FONTS_DIR = path.resolve(__dirname, '../../assets/fonts');
const ALLOWED_FONTS = new Set([
  'plus-jakarta-sans-latin-500-normal.woff2',
  'plus-jakarta-sans-latin-600-normal.woff2',
  'plus-jakarta-sans-latin-700-normal.woff2',
  'plus-jakarta-sans-latin-800-normal.woff2',
  'inter-latin-400-normal.woff2',
  'inter-latin-500-normal.woff2',
  'inter-latin-600-normal.woff2',
  'inter-latin-700-normal.woff2'
]);

const KUOTA_FONTS_CSS = [
  "@font-face{font-family:'Plus Jakarta Sans';font-style:normal;font-weight:500;font-display:swap;src:url('/fonts/plus-jakarta-sans-latin-500-normal.woff2') format('woff2');}",
  "@font-face{font-family:'Plus Jakarta Sans';font-style:normal;font-weight:600;font-display:swap;src:url('/fonts/plus-jakarta-sans-latin-600-normal.woff2') format('woff2');}",
  "@font-face{font-family:'Plus Jakarta Sans';font-style:normal;font-weight:700;font-display:swap;src:url('/fonts/plus-jakarta-sans-latin-700-normal.woff2') format('woff2');}",
  "@font-face{font-family:'Plus Jakarta Sans';font-style:normal;font-weight:800;font-display:swap;src:url('/fonts/plus-jakarta-sans-latin-800-normal.woff2') format('woff2');}",
  "@font-face{font-family:'Inter';font-style:normal;font-weight:400;font-display:swap;src:url('/fonts/inter-latin-400-normal.woff2') format('woff2');}",
  "@font-face{font-family:'Inter';font-style:normal;font-weight:500;font-display:swap;src:url('/fonts/inter-latin-500-normal.woff2') format('woff2');}",
  "@font-face{font-family:'Inter';font-style:normal;font-weight:600;font-display:swap;src:url('/fonts/inter-latin-600-normal.woff2') format('woff2');}",
  "@font-face{font-family:'Inter';font-style:normal;font-weight:700;font-display:swap;src:url('/fonts/inter-latin-700-normal.woff2') format('woff2');}"
].join('\n');

seoRouter.get('/fonts/kuota-fonts.css', (_req, res) => {
  res.setHeader('Content-Type', 'text/css; charset=utf-8');
  res.setHeader('Cache-Control', 'public, max-age=86400');
  res.send(KUOTA_FONTS_CSS);
});

seoRouter.get('/fonts/:file', (req, res) => {
  const file = path.basename(String(req.params.file || ''));
  if (!ALLOWED_FONTS.has(file)) return res.status(404).end();
  const fullPath = path.join(FONTS_DIR, file);
  if (!fs.existsSync(fullPath)) return res.status(404).end();
  res.setHeader('Content-Type', 'font/woff2');
  res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
  res.sendFile(fullPath);
});

const KUOTA_ICON_SVG = `<svg xmlns="http://www.w3.org/2000/svg" width="512" height="512" viewBox="0 0 512 512">
  <defs>
    <linearGradient id="kuotaBg" x1="0" y1="0" x2="1" y2="1">
      <stop offset="0%" stop-color="#00248b"/>
      <stop offset="100%" stop-color="#1a3bb0"/>
    </linearGradient>
  </defs>
  <rect width="512" height="512" rx="116" fill="url(#kuotaBg)"/>
  <circle cx="386" cy="126" r="34" fill="#10b981"/>
  <path d="M156 132h62v110l104-110h78L278 258l128 122h-79L218 272v108h-62V132z" fill="#ffffff"/>
</svg>`;

seoRouter.get('/kuota-icon.svg', (_req, res) => {
  res.setHeader('Content-Type', 'image/svg+xml; charset=utf-8');
  res.setHeader('Cache-Control', 'public, max-age=86400');
  res.send(KUOTA_ICON_SVG);
});

function xmlEscape(v: string): string {
  return v
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

seoRouter.get('/robots.txt', (req, res) => {
  const origin = requestOrigin(req);
  res.setHeader('Content-Type', 'text/plain; charset=utf-8');
  res.setHeader('Cache-Control', 'public, max-age=3600');
  res.send(
    [
      'User-agent: *',
      'Allow: /t/',
      'Allow: /tienda/',
      'Allow: /agentic',
      'Allow: /.well-known/ucp',
      'Disallow: /api/',
      'Disallow: /ops',
      'Disallow: /studio',
      'Disallow: /caja/',
      'Disallow: /pay/',
      `Sitemap: ${origin}/sitemap.xml`,
      ''
    ].join('\n')
  );
});

seoRouter.get('/sitemap.xml', async (req, res) => {
  const origin = requestOrigin(req);
  let rows: Array<{ slug: string; updated_at?: string | null }> = [];
  try {
    rows = (await db
      .prepare(
        `SELECT slug, updated_at
         FROM merchant_stores
         WHERE status = 'LIVE' OR (active = TRUE AND coalesce(status, 'LIVE') <> 'PAUSED')
         ORDER BY updated_at DESC
         LIMIT 500`
      )
      .all()) as Array<{ slug: string; updated_at?: string | null }>;
  } catch {
    rows = [];
  }

  const agenticUrl = `<url><loc>${xmlEscape(`${origin}/agentic`)}</loc><changefreq>weekly</changefreq></url>`;
  const urls =
    agenticUrl +
    rows
      .filter((r) => r.slug)
      .map((r) => {
        const loc = xmlEscape(`${origin}/t/${encodeURIComponent(r.slug)}`);
        const lastmod =
          r.updated_at && !Number.isNaN(Date.parse(String(r.updated_at)))
            ? `<lastmod>${new Date(String(r.updated_at)).toISOString().slice(0, 10)}</lastmod>`
            : '';
        return `<url><loc>${loc}</loc>${lastmod}<changefreq>daily</changefreq></url>`;
      })
      .join('');

  res.setHeader('Content-Type', 'application/xml; charset=utf-8');
  res.setHeader('Cache-Control', 'public, max-age=600');
  res.send(
    `<?xml version="1.0" encoding="UTF-8"?><urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">${urls}</urlset>`
  );
});
