// Cookies HttpOnly; SameSite=Strict para sesiones persistentes de Kuota Studio entre pestañas
// sin exponer tokens secretos (identity_token, access_token, refresh_token) a JS / sessionStorage.
import type { Request, Response } from 'express';
import { config } from './config.js';
import { headerString } from './http.js';

export const STUDIO_COOKIE_NAMES = {
  merchantId: 'kuota_st_mid',
  deviceId: 'kuota_st_did',
  identityToken: 'kuota_st_tok',
  accessToken: 'kuota_st_at',
  refreshToken: 'kuota_st_rt'
} as const;

const STUDIO_COOKIE_TTL_SEC = {
  merchantId: 90 * 24 * 3600,
  deviceId: 365 * 24 * 3600,
  identityToken: 30 * 24 * 3600,
  accessToken: 24 * 3600,
  refreshToken: 90 * 24 * 3600
} as const;

export function parseCookies(req: Request): Record<string, string> {
  const raw = headerString(req, 'cookie');
  if (!raw) return {};
  const out: Record<string, string> = {};
  for (const part of raw.split(';')) {
    const idx = part.indexOf('=');
    if (idx <= 0) continue;
    const k = part.slice(0, idx).trim();
    const v = part.slice(idx + 1).trim();
    if (!k) continue;
    try {
      out[k] = decodeURIComponent(v);
    } catch {
      out[k] = v;
    }
  }
  return out;
}

/** Verifica si la petición pertenece a Studio (header explícito o cookie Studio en petición same-site). */
export function isStudioCookieAllowed(req: Request): boolean {
  const client = (headerString(req, 'x-kuota-client') || '').toLowerCase();
  if (client === 'studio') return true;
  // Para peticiones seguras (GET/HEAD/OPTIONS), las cookies SameSite=Strict se aceptan directamente.
  if (req.method === 'GET' || req.method === 'HEAD' || req.method === 'OPTIONS') return true;
  // En mutaciones con cookies, exigimos X-Kuota-Client: studio (defensa CSRF extra sobre SameSite=Strict).
  return false;
}

export function studioCookieValue(req: Request, key: keyof typeof STUDIO_COOKIE_NAMES): string | undefined {
  if (!isStudioCookieAllowed(req)) return undefined;
  const cookies = parseCookies(req);
  const val = cookies[STUDIO_COOKIE_NAMES[key]];
  return typeof val === 'string' && val.trim() ? val.trim() : undefined;
}

function buildCookieHeader(name: string, value: string, maxAgeSec: number): string {
  const parts = [
    `${name}=${encodeURIComponent(value)}`,
    'Path=/',
    'HttpOnly',
    'SameSite=Strict',
    `Max-Age=${maxAgeSec}`
  ];
  if (config.isProd) parts.push('Secure');
  return parts.join('; ');
}

export function setStudioAuthCookies(
  res: Response,
  vals: {
    merchantId?: string | null;
    deviceId?: string | null;
    identityToken?: string | null;
    accessToken?: string | null;
    refreshToken?: string | null;
  }
): void {
  const headers: string[] = [];
  if (vals.merchantId) headers.push(buildCookieHeader(STUDIO_COOKIE_NAMES.merchantId, vals.merchantId, STUDIO_COOKIE_TTL_SEC.merchantId));
  if (vals.deviceId) headers.push(buildCookieHeader(STUDIO_COOKIE_NAMES.deviceId, vals.deviceId, STUDIO_COOKIE_TTL_SEC.deviceId));
  if (vals.identityToken) headers.push(buildCookieHeader(STUDIO_COOKIE_NAMES.identityToken, vals.identityToken, STUDIO_COOKIE_TTL_SEC.identityToken));
  if (vals.accessToken) headers.push(buildCookieHeader(STUDIO_COOKIE_NAMES.accessToken, vals.accessToken, STUDIO_COOKIE_TTL_SEC.accessToken));
  if (vals.refreshToken) headers.push(buildCookieHeader(STUDIO_COOKIE_NAMES.refreshToken, vals.refreshToken, STUDIO_COOKIE_TTL_SEC.refreshToken));
  if (headers.length) res.append('Set-Cookie', headers);
}

export function clearStudioAuthCookies(res: Response): void {
  const headers = Object.values(STUDIO_COOKIE_NAMES).map((name) => buildCookieHeader(name, '', 0));
  res.append('Set-Cookie', headers);
}
