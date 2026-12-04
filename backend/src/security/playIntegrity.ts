/**
 * Verificación del token de Play Integrity de Google.
 *
 * El cliente Android solicita un token firmado por Google con un nonce (SHA-256 base64url de la
 * operación en curso). El backend lo verifica llamando a la API de Google y comprueba:
 *   1. appRecognitionVerdict == PLAY_RECOGNIZED
 *   2. deviceRecognitionVerdict incluye MEETS_DEVICE_INTEGRITY
 *   3. requestDetails.nonce == el nonce esperado
 *
 * En sandbox (isProd=false o KUOTA_INTEGRITY_SKIP=1) la verificación es un no-op para facilitar
 * el desarrollo con emuladores (que no tienen Play Services).
 *
 * Docs: https://developer.android.com/google/play/integrity/verdicts
 */
import { config, isProd } from './config.js';
import { verifyPlayIntegrityToken } from '../integrations/playIntegrity.js';

export interface IntegrityVerdict {
  ok: boolean;
  reason?: string;
  degraded?: boolean;
}

/**
 * Unificado (P0-08): delega en integrations/playIntegrity.ts (OAuth2 Service Account oficial)
 * validando nonce, requestPackageName y frescura (timestampMillis <= 120s).
 */
export async function verifyIntegrityToken(
  token: string | undefined | null,
  nonce: string,
): Promise<IntegrityVerdict> {
  if (!isProd || config.sandboxEnabled || process.env.KUOTA_INTEGRITY_SKIP === '1') {
    return { ok: true };
  }
  const strict = process.env.KUOTA_PLAY_INTEGRITY_STRICT === '1';
  if (!token) {
    return { ok: false, reason: 'TOKEN_MISSING' };
  }
  if (!process.env.GOOGLE_PLAY_INTEGRITY_SA_JSON) {
    console.warn('[play-integrity] GOOGLE_PLAY_INTEGRITY_SA_JSON no configurada en producción.');
    return strict
      ? { ok: false, reason: 'KEY_MISSING' }
      : { ok: true, degraded: true, reason: 'KEY_MISSING' };
  }
  const res = await verifyPlayIntegrityToken({
    token,
    rooted: false,
    emulator: false,
    expectedNonce: nonce,
    maxAgeMs: 120_000
  });
  if (res.verdict === 'PASS') return { ok: true };
  if (res.verdict === 'WARN') {
    return strict
      ? { ok: false, reason: res.reason || 'INTEGRITY_UNAVAILABLE' }
      : { ok: true, degraded: true, reason: res.reason || 'INTEGRITY_UNAVAILABLE' };
  }
  return { ok: false, reason: res.reason || 'INTEGRITY_BLOCKED' };
}
