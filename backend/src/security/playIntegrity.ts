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

const GOOGLE_INTEGRITY_URL = 'https://playintegrity.googleapis.com/v1';
const PACKAGE_NAME = 'pe.kuota.app';

export interface IntegrityVerdict {
  ok: boolean;
  reason?: string;
  degraded?: boolean;
}

/**
 * Verifica el token de Play Integrity. Lanza/rechaza si el token es inválido en producción.
 * Con KUOTA_PLAY_INTEGRITY_STRICT=1 falla cerrado (fail-closed) incluso si Google no responde;
 * sin modo estricto marca `degraded: true` para auditar y disparar alerta operativa sin ocultar la falla.
 * @param token  Token devuelto por KuotaPlayIntegrityPlugin en el cliente.
 * @param nonce  Nonce esperado (el mismo que se pasó al cliente).
 */
export async function verifyIntegrityToken(
  token: string | undefined | null,
  nonce: string,
): Promise<IntegrityVerdict> {
  // En desarrollo, modo sandbox beta explícito o si el skip está activo, aceptar sin verificar.
  if (!isProd || config.sandboxEnabled || process.env.KUOTA_INTEGRITY_SKIP === '1') {
    return { ok: true };
  }
  const strict = process.env.KUOTA_PLAY_INTEGRITY_STRICT === '1';
  if (!token) {
    return { ok: false, reason: 'TOKEN_MISSING' };
  }
  const apiKey = process.env.KUOTA_PLAY_INTEGRITY_KEY;
  if (!apiKey) {
    console.warn('[play-integrity] KUOTA_PLAY_INTEGRITY_KEY no configurada en producción.');
    return strict
      ? { ok: false, reason: 'KEY_MISSING' }
      : { ok: true, degraded: true, reason: 'KEY_MISSING' };
  }
  try {
    const url = `${GOOGLE_INTEGRITY_URL}/${PACKAGE_NAME}:decodeIntegrityToken?key=${apiKey}`;
    const resp = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ integrity_token: token }),
      signal: AbortSignal.timeout(8000),
    });
    if (!resp.ok) {
      return { ok: false, reason: `GOOGLE_API_ERROR_${resp.status}` };
    }
    const data = (await resp.json()) as any;
    const details = data?.tokenPayloadExternal;

    // 1. Nonce correcto.
    const serverNonce = details?.requestDetails?.nonce;
    if (serverNonce !== nonce) {
      return { ok: false, reason: 'NONCE_MISMATCH' };
    }

    // 2. App reconocida por Play.
    const appVerdict = details?.appIntegrity?.appRecognitionVerdict;
    if (appVerdict !== 'PLAY_RECOGNIZED') {
      return { ok: false, reason: `APP_NOT_RECOGNIZED:${appVerdict}` };
    }

    // 3. Dispositivo con integridad básica (MEETS_DEVICE_INTEGRITY).
    const deviceVerdicts: string[] = details?.deviceIntegrity?.deviceRecognitionVerdict ?? [];
    if (!deviceVerdicts.includes('MEETS_DEVICE_INTEGRITY')) {
      return { ok: false, reason: `DEVICE_INTEGRITY_FAIL:${deviceVerdicts.join(',')}` };
    }

    return { ok: true };
  } catch (e) {
    console.error('[play-integrity] error al verificar token:', e);
    return strict
      ? { ok: false, reason: 'INTEGRITY_UNAVAILABLE' }
      : { ok: true, degraded: true, reason: 'INTEGRITY_UNAVAILABLE' };
  }
}
