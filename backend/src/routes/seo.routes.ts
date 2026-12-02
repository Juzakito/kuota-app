// Kuota v4.3 · SEO público para tiendas Agentic Commerce: /robots.txt y /sitemap.xml dinámico.
import { Router } from 'express';
import { db } from '../db/database.js';
import { requestOrigin } from './store.routes.js';

export const seoRouter = Router();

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
      'Allow: /.well-known/ucp',
      'Disallow: /api/',
      'Disallow: /ops',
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

  const urls = rows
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
