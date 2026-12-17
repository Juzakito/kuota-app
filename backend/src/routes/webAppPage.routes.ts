// Kuota v5.21 · Web App 24/7 en la nube (/app · Modo Dual "Quiero comprar" + "Soy comercio")
// Sirve el bundle compilado de Vite (backend/assets/webapp) tanto en kuota-studio.vercel.app/app como en kuota.pro/app,
// eliminando por completo la dependencia de localhost para probar o usar la app desde PC y navegadores móviles.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import express, { Router, type Request, type Response } from 'express';

export const webAppPageRouter = Router();

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const WEBAPP_DIR = path.resolve(__dirname, '../../assets/webapp');

const WEBAPP_CSP =
  "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; font-src 'self' data:; img-src 'self' https: data: blob:; media-src 'self' blob: data:; connect-src 'self' https:; worker-src 'self' blob:; frame-ancestors 'none'; base-uri 'self'; form-action 'self'";

function sendWebAppShell(_req: Request, res: Response) {
  const indexPath = path.join(WEBAPP_DIR, 'index.html');
  res.setHeader('Content-Type', 'text/html; charset=utf-8');
  res.setHeader('Cache-Control', 'no-cache');
  res.setHeader('Referrer-Policy', 'no-referrer');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('Content-Security-Policy', WEBAPP_CSP);

  if (!fs.existsSync(indexPath)) {
    return res
      .status(503)
      .send('<!doctype html><html lang="es"><head><meta charset="utf-8"><title>Kuota App</title></head><body>Ejecuta npm run build:webapp en frontend/ para generar el bundle web.</body></html>');
  }
  return res.sendFile(indexPath, { dotfiles: 'allow' });
}

// Servir shell directamente en /app sin redirección a /app/ (compatible con trailingSlash: false en kuota.pro)
webAppPageRouter.get('/', sendWebAppShell);

// Archivos estáticos con hash inmutable en /app/assets/*
webAppPageRouter.use(
  '/assets',
  express.static(path.join(WEBAPP_DIR, 'assets'), {
    fallthrough: false,
    redirect: false,
    immutable: true,
    maxAge: '365d',
    setHeaders(res) {
      res.setHeader('X-Content-Type-Options', 'nosniff');
    }
  })
);

// Otros recursos públicos dentro del bundle (/app/brand/*, /app/favicon.svg, /app/icons.svg)
webAppPageRouter.use(
  express.static(WEBAPP_DIR, {
    index: false,
    redirect: false,
    maxAge: '1h',
    setHeaders(res) {
      res.setHeader('X-Content-Type-Options', 'nosniff');
    }
  })
);

webAppPageRouter.get('/{*splat}', (req, res) => {
  // Si piden un archivo inexistente con extensión (.js, .css, .png), devolver 404 en vez de HTML
  if (/\.[a-z0-9]{2,6}$/i.test(req.path)) {
    return res.status(404).end();
  }
  return sendWebAppShell(req, res);
});
