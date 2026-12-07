// Trazabilidad por petición (X-Request-Id) y logs JSON estructurados sin PII — Kuota v3.9.
import crypto from 'node:crypto';
import type { NextFunction, Request, Response } from 'express';
import { config } from './config.js';

const SAFE_REQ_ID = /^[A-Za-z0-9._-]{8,64}$/;

export function requestTracing() {
  return (req: Request, res: Response, next: NextFunction) => {
    const incoming = typeof req.headers['x-request-id'] === 'string' ? req.headers['x-request-id'].trim() : '';
    const reqId = SAFE_REQ_ID.test(incoming) ? incoming : `req_${crypto.randomBytes(8).toString('hex')}`;
    (req as Request & { requestId?: string }).requestId = reqId;
    res.setHeader('X-Request-Id', reqId);

    const startNs = process.hrtime.bigint();
    res.on('finish', () => {
      if (process.env.NODE_ENV === 'test' && process.env.KUOTA_ACCESS_LOGS !== '1') return;
      const ms = Math.round(Number(process.hrtime.bigint() - startNs) / 1e6);
      const pathOnly = (req.originalUrl || req.url || '/').split('?')[0];
      // Evita ruido de healthchecks exitosos rápidos; siempre registra errores, lentos o rutas operativas.
      if ((pathOnly === '/api/v1/health' || pathOnly === '/api/v1/health/deep') && res.statusCode < 400 && ms < 500) {
        return;
      }
      const level = res.statusCode >= 500 ? 'error' : res.statusCode >= 400 ? 'warn' : 'info';
      const entry = {
        ts: new Date().toISOString(),
        level,
        message: `${req.method} ${pathOnly} -> ${res.statusCode} (${ms}ms)`,
        event: 'http_request',
        req_id: reqId,
        method: req.method,
        path: pathOnly,
        status: res.statusCode,
        ms
      };
      if (config.isProd || process.env.KUOTA_ACCESS_LOGS === '1') {
        const line = JSON.stringify(entry);
        if (level === 'error') console.error(line);
        else console.log(line);
      }
    });
    next();
  };
}
