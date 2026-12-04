// Compresión HTTP gzip sin dependencias externas (node:zlib) para reducir tráfico 4G en comercios.
import zlib from 'node:zlib';
import type { NextFunction, Request, Response } from 'express';

const COMPRESSIBLE_RE = /^(?:application\/(?:json|javascript|xml|xhtml\+xml|manifest\+json)|text\/(?!event-stream)|image\/svg\+xml)/i;

export function httpCompression(minBytes = 1024) {
  return (req: Request, res: Response, next: NextFunction) => {
    if (req.method === 'HEAD') return next();
    const accept = String(req.headers['accept-encoding'] || '');
    if (!/\bgzip\b/i.test(accept)) return next();

    const originalEnd = res.end.bind(res);
    const originalWrite = res.write.bind(res);
    const chunks: Buffer[] = [];
    let bypassed = false;

    const shouldBypass = (): boolean => {
      if (bypassed) return true;
      if (res.headersSent) return true;
      if (res.statusCode === 204 || res.statusCode === 304) return true;
      if (res.getHeader('Content-Encoding')) return true;
      const cc = String(res.getHeader('Cache-Control') || '');
      if (/\bno-transform\b/i.test(cc)) return true;
      const ct = String(res.getHeader('Content-Type') || '');
      if (!ct || !COMPRESSIBLE_RE.test(ct)) return true;
      return false;
    };

    const flushBypassed = () => {
      if (bypassed) return;
      bypassed = true;
      for (const c of chunks) originalWrite(c);
      chunks.length = 0;
    };

    res.write = ((chunk: any, encoding?: any, cb?: any): boolean => {
      if (bypassed) return originalWrite(chunk, encoding, cb);
      if (shouldBypass()) {
        flushBypassed();
        return originalWrite(chunk, encoding, cb);
      }
      if (chunk !== undefined && chunk !== null) {
        chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(String(chunk), typeof encoding === 'string' ? (encoding as BufferEncoding) : 'utf8'));
      }
      if (typeof encoding === 'function') encoding();
      else if (typeof cb === 'function') cb();
      return true;
    }) as typeof res.write;

    res.end = ((chunk?: any, encoding?: any, cb?: any): Response => {
      if (typeof chunk === 'function') {
        cb = chunk;
        chunk = undefined;
        encoding = undefined;
      } else if (typeof encoding === 'function') {
        cb = encoding;
        encoding = undefined;
      }

      if (bypassed) return originalEnd(chunk, encoding, cb);

      if (chunk !== undefined && chunk !== null) {
        chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(String(chunk), typeof encoding === 'string' ? (encoding as BufferEncoding) : 'utf8'));
      }

      const raw = chunks.length === 1 ? chunks[0] : Buffer.concat(chunks);
      chunks.length = 0;

      if (shouldBypass() || raw.length < minBytes) {
        bypassed = true;
        return originalEnd(raw, cb);
      }

      // P0-11: Compresión asíncrona en threadpool de libuv (no bloquea el event loop de Node).
      bypassed = true;
      zlib.gzip(raw, { level: zlib.constants.Z_DEFAULT_COMPRESSION }, (err, compressed) => {
        if (err || !compressed || compressed.length >= raw.length || res.headersSent || res.writableEnded) {
          if (!res.writableEnded) originalEnd(raw, cb);
          return;
        }
        res.removeHeader('Content-Length');
        res.setHeader('Content-Encoding', 'gzip');
        const vary = String(res.getHeader('Vary') || '');
        if (!/\baccept-encoding\b/i.test(vary)) {
          res.setHeader('Vary', vary ? `${vary}, Accept-Encoding` : 'Accept-Encoding');
        }
        originalEnd(compressed, cb);
      });
      return res;
    }) as typeof res.end;

    next();
  };
}
