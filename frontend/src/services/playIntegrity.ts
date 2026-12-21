import { Capacitor, registerPlugin } from '@capacitor/core';

interface PlayIntegrityPlugin {
  requestToken(opts: { nonce: string; cloudProjectNumber?: string }): Promise<{ token: string }>;
}

const PlayIntegrity = registerPlugin<PlayIntegrityPlugin>('KuotaPlayIntegrity');
const native = Capacitor.isNativePlatform();
const CLOUD_PROJECT_NUM = ((import.meta.env.VITE_GOOGLE_CLOUD_PROJECT_NUMBER as string | undefined) || '').trim();

/**
 * Solicita un token de Play Integrity firmado por Google con el nonce dado.
 * El nonce debe ser el SHA-256 (base64url) de los datos de la operación en curso.
 * Devuelve null en web/dev (el backend acepta null solo en sandbox/web).
 */
export async function getIntegrityToken(nonce: string, timeoutMs = 2500): Promise<string | null> {
  if (!native) return null;
  try {
    const req = PlayIntegrity.requestToken({
      nonce,
      ...(CLOUD_PROJECT_NUM ? { cloudProjectNumber: CLOUD_PROJECT_NUM } : {})
    });
    const timer = new Promise<null>((resolve) => window.setTimeout(() => resolve(null), timeoutMs));
    const res = await Promise.race([req, timer]);
    return res && typeof res.token === 'string' && res.token ? res.token : null;
  } catch {
    return null;
  }
}

/** Nonce de 32 bytes en base64url sin padding, como exige Play Integrity. */
async function buildNonce(action: string): Promise<string> {
  const raw = `${action}:${Date.now()}:${Math.random().toString(36).slice(2)}`;
  const buf = new TextEncoder().encode(raw);
  const hash = await crypto.subtle.digest('SHA-256', buf);
  return btoa(String.fromCharCode(...new Uint8Array(hash)))
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/, '');
}

/**
 * Token + nonce para los endpoints que los reciben en el cuerpo (compras al crédito).
 * En web/dev devuelve solo el nonce: el backend lo acepta en sandbox.
 */
export async function buildIntegrityPayload(
  action: string
): Promise<{ integrity_token?: string; integrity_nonce: string }> {
  const integrity_nonce = await buildNonce(action);
  if (!native) return { integrity_nonce };
  const integrity_token = (await getIntegrityToken(integrity_nonce)) || undefined;
  return integrity_token ? { integrity_token, integrity_nonce } : { integrity_nonce };
}

/** Genera cabeceras Play Integrity firmadas para login o cobros POS en APK nativo (no-op en web). */
export async function buildPlayIntegrityHeaders(action: string): Promise<Record<string, string>> {
  if (!native) return {};
  try {
    const integrity_nonce = await buildNonce(action);
    const token = await getIntegrityToken(integrity_nonce);
    if (!token) return {};
    return {
      'X-Play-Integrity-Token': token,
      'X-Play-Integrity-Nonce': integrity_nonce
    };
  } catch {
    return {};
  }
}
