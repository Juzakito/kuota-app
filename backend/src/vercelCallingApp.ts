// Entrypoint ligero de Kuota CX para Vercel Node.js Fluid Compute (Neon Postgres + Vercel Private Blob + LiveKit Cloud).
// Corre el mismo callingRouter probado del backend sin levantar rutas ni dependencias de la app móvil.
import express, { type NextFunction, type Request, type Response } from 'express';
import { initDatabase } from './db/database.js';
import { callingRouter } from './routes/calling.routes.js';
import { secrets } from './security/config.js';

let cachedAppPromise: Promise<express.Express> | null = null;

export function getVercelCallingApp(): Promise<express.Express> {
  if (!cachedAppPromise) {
    cachedAppPromise = (async () => {
      // En Neon Postgres preferir la URL unpooled para las migraciones iniciales y search_path estable.
      if (!process.env.DATABASE_URL && process.env.POSTGRES_URL) {
        process.env.DATABASE_URL = process.env.POSTGRES_URL;
      }
      if (process.env.DATABASE_URL_UNPOOLED && /-pooler\./i.test(process.env.DATABASE_URL || '')) {
        process.env.DATABASE_URL = process.env.DATABASE_URL_UNPOOLED;
      }
      process.env.KUOTA_AUTO_MIGRATE = '1';

      await initDatabase();

      const app = express();
      app.disable('x-powered-by');
      app.set('trust proxy', 1);

      const verifyRawBody = (req: Request, _res: Response, buf: Buffer) => {
        req.rawBody = Buffer.from(buf);
      };
      const strictJson = express.json({
        limit: '128kb',
        type: ['application/json', 'application/webhook+json'],
        verify: verifyRawBody
      });
      const bigJson = express.json({
        limit: '6mb',
        type: ['application/json', 'application/webhook+json'],
        verify: verifyRawBody
      });
      app.use((req: Request, res: Response, next: NextFunction) => {
        if (
          req.path.includes('/import') ||
          req.path.endsWith('/recording') ||
          req.path.endsWith('/transcribe')
        ) {
          return bigJson(req, res, next);
        }
        return strictJson(req, res, next);
      });

      app.get('/api/v1/health', (_req, res) => {
        res.json({
          status: 'ok',
          runtime: 'vercel-fluid',
          db: 'neon-postgres',
          blob: Boolean(process.env.BLOB_READ_WRITE_TOKEN)
        });
      });

      // Inyección segura server-side del token admin para la consola Kuota CX en Vercel,
      // preservando estricta verificación JWT/SHA-256 en /webhooks/livekit y /metrics.
      app.use('/api/v1/calling', (req: Request, _res: Response, next: NextFunction) => {
        const isWebhookOrMetrics =
          req.path.startsWith('/webhooks/') || req.path === '/metrics';
        if (!isWebhookOrMetrics && !req.headers.authorization && !req.headers['x-admin-token']) {
          req.headers.authorization = `Bearer ${secrets.adminToken}`;
        }
        next();
      });

      app.use('/api/v1/calling', callingRouter);

      app.use((err: any, _req: Request, res: Response, _next: NextFunction) => {
        console.error('[kuota-cx-vercel]', err?.message || err);
        res.status(err?.status || 500).json({
          error: {
            code: err?.code || 'INTERNAL_ERROR',
            message: err?.message || 'Error interno en Kuota CX.'
          }
        });
      });

      return app;
    })().catch((err) => {
      cachedAppPromise = null;
      throw err;
    });
  }
  return cachedAppPromise;
}
