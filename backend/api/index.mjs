// Vercel Node.js Fluid Compute entrypoint para Kuota Backend + Studio (/studio, /t/:slug, /pay, /api/v1/*, /mcp/*).
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createApp } from '../dist/app.js';
import { startRealtimeEventBridge } from '../dist/services/paymentEventsBus.js';

const __dir = path.dirname(fileURLToPath(import.meta.url));
if (!process.env.KUOTA_MIGRATIONS_DIR) {
  process.env.KUOTA_MIGRATIONS_DIR = path.resolve(__dir, '../migrations');
}

let appPromise = null;
function getApp() {
  if (!appPromise) {
    appPromise = (async () => {
      const app = await createApp();
      await startRealtimeEventBridge().catch((e) => {
        console.warn('[kuota-vercel-handler] realtime bridge skipped:', e instanceof Error ? e.message : e);
      });
      return app;
    })().catch((err) => {
      appPromise = null;
      throw err;
    });
  }
  return appPromise;
}

export default async function handler(req, res) {
  try {
    const app = await getApp();
    return app(req, res);
  } catch (err) {
    console.error('[kuota-vercel-handler]', err);
    res.statusCode = 500;
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    res.end(
      JSON.stringify({
        error: {
          code: 'SERVER_INIT_ERROR',
          message: err instanceof Error ? err.message : 'Error inicializando Kuota Backend en Vercel.'
        }
      })
    );
  }
}
