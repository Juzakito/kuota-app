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
import type { Request } from 'express';
import { config, isProd } from './config.js';
import { verifyPlayIntegrityToken } from '../integrations/playIntegrity.js';
import { audit } from './audit.js';
import { clientIp, headerString } from './http.js';

export interface IntegrityVerdict {
  ok: boolean;
  reason?: string;
  degraded?: boolean;
}

export type PlayIntegrityMode = 'off' | 'warn' | 'enforce';

export interface IntegrityGateDecision {
  /** true solo en modo enforce: en warn/off la operación sigue y queda auditada. */
  block: boolean;
  mode: PlayIntegrityMode;
  degraded: boolean;
  reason?: string;
}

/**
 * Política única de las compuertas de integridad de la app (login, links, cobros POS y compras al crédito):
 * el veredicto bloquea solo en modo 'enforce'. En 'warn' (y en 'off') la operación se permite y se deja
 * rastro en la bitácora. Así el control se puede desplegar sin apagar la verificación en el servidor.
 */
export function integrityGate(
  verdict: 'PASS' | 'WARN' | 'BLOCK',
  mode: PlayIntegrityMode = playIntegrityMode()
): IntegrityGateDecision {
  if (verdict === 'PASS') return { block: false, mode, degraded: false };
  const reason = verdict === 'BLOCK' ? 'INTEGRITY_BLOCKED' : 'INTEGRITY_UNAVAILABLE';
  return { block: mode === 'enforce', mode, degraded: mode !== 'enforce', reason };
}

export function playIntegrityMode(): PlayIntegrityMode {
  const raw = (process.env.KUOTA_PLAY_INTEGRITY_MODE || '').trim().toLowerCase();
  if (raw === 'off' || raw === '0' || raw === 'false') return 'off';
  if (raw === 'enforce' || raw === 'strict') return 'enforce';
  if (raw === 'warn') return 'warn';
  if (process.env.KUOTA_PLAY_INTEGRITY_STRICT === '1') return 'enforce';
  if (isProd && !config.sandboxEnabled && process.env.GOOGLE_PLAY_INTEGRITY_SA_JSON) return 'warn';
  return 'off';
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
  const strict = playIntegrityMode() === 'enforce';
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

/**
 * Verificación gradual de Play Integrity para operaciones sensibles del APK (login / cobros POS).
 * - Solo aplica a tráfico del APK nativo (X-Kuota-Client: android-apk) o cuando se envía X-Play-Integrity-Token.
 * - En modo 'warn' registra auditoría sin bloquear; en modo 'enforce' rechaza APKs manipulados o emuladores.
 */
export async function verifyRequestPlayIntegrity(
  req: Request,
  action: 'AUTH_SESSION' | 'CREATE_LINK'
): Promise<{ allowed: boolean; mode: PlayIntegrityMode; reason?: string }> {
  const mode = playIntegrityMode();
  if (mode === 'off') return { allowed: true, mode };

  const client = (headerString(req, 'x-kuota-client') || '').toLowerCase();
  const token = headerString(req, 'x-play-integrity-token') || (typeof req.body?.integrity_token === 'string' ? req.body.integrity_token : undefined);
  const nonce = headerString(req, 'x-play-integrity-nonce') || (typeof req.body?.integrity_nonce === 'string' ? req.body.integrity_nonce : '') || '';

  // Tráfico web (Studio / navegador) no tiene Play Integrity
  if (client !== 'android-apk' && !token) {
    return { allowed: true, mode };
  }

  const verdict = await verifyIntegrityToken(token, nonce);
  if (verdict.ok) {
    return { allowed: true, mode, reason: verdict.reason };
  }

  await audit({
    actorType: 'SYSTEM',
    action: `PLAY_INTEGRITY_${action}`,
    result: mode === 'enforce' ? 'DENIED' : 'OK',
    ip: clientIp(req),
    details: { mode, reason: verdict.reason || 'INTEGRITY_FAILED', client }
  }).catch(() => {});

  if (mode === 'enforce') {
    return { allowed: false, mode, reason: verdict.reason || 'INTEGRITY_BLOCKED' };
  }
  return { allowed: true, mode, reason: verdict.reason };
}
