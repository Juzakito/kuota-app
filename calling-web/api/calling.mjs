// Vercel Node.js Fluid Compute Handler para Kuota CX (/api/v1/calling/* y /api/v1/health).
// Ejecuta el backend real de Kuota CX sobre Neon Postgres + Vercel Private Blob + LiveKit Cloud SIP (cero Railway, cero localhost).
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { getVercelCallingApp } from './_kuota_cx_bundle.mjs';

const __dir = path.dirname(fileURLToPath(import.meta.url));
if (!process.env.KUOTA_MIGRATIONS_DIR) {
  process.env.KUOTA_MIGRATIONS_DIR = path.join(__dir, 'migrations');
}

export default async function handler(req, res) {
  try {
    const u = new URL(req.url || '/', 'http://localhost');
    const p = u.searchParams.get('path');
    if (p !== null) {
      u.searchParams.delete('path');
      const qs = u.searchParams.toString();
      if (p === '__health') {
        req.url = '/api/v1/health' + (qs ? `?${qs}` : '');
      } else {
        req.url = '/api/v1/calling/' + p.replace(/^\/+/, '') + (qs ? `?${qs}` : '');
      }
    }
    const app = await getVercelCallingApp();
    return app(req, res);
  } catch (err) {
    console.error('[kuota-cx-handler]', err);
    const hideDetail = process.env.NODE_ENV === 'production' || Boolean(process.env.VERCEL);
    res.statusCode = 500;
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    res.end(
      JSON.stringify({
        error: {
          code: 'SERVER_INIT_ERROR',
          message: hideDetail ? 'Error inicializando Kuota CX.' : (err instanceof Error ? err.message : 'Error inicializando Kuota CX.')
        }
      })
    );
  }
}
