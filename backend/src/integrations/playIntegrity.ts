// Verificación real de tokens Google Play Integrity API (APK-067) con allowlist de certificados SHA-256.
// Requiere GOOGLE_PLAY_INTEGRITY_SA_JSON (JSON de cuenta de servicio Google Cloud) y KUOTA_ANDROID_PACKAGE / GOOGLE_PLAY_PACKAGE_NAME.
import crypto from 'node:crypto';

// Certificado de firma de release de Kuota (pe.kuota.app, RSA-4096).
export const DEFAULT_KUOTA_ANDROID_CERT_SHA256_HEX =
  'a6ac9d5ded5acd7879eb0821a868ff175eefe19148c39bd415a3bae9c8645f32';

export interface NormalizedCertSha256 {
  hex: string;
  colonUpper: string;
  base64url: string;
}

export interface PlayIntegrityVerification {
  mode: 'GOOGLE_API' | 'HEURISTIC_LOCAL';
  verdict: 'PASS' | 'WARN' | 'BLOCK';
  app_verdict?: string;
  device_verdicts?: string[];
  cert_verified?: boolean;
  cert_sha256_hex?: string;
  app_version_code?: number;
  reason?: string;
}

export interface EvaluatePlayIntegrityOptions {
  expectedPackage?: string;
  expectedNonce?: string;
  maxAgeMs?: number;
  nowMs?: number;
  isProd?: boolean;
  allowedCertDigests?: NormalizedCertSha256[];
  requirePlayStore?: boolean;
  minVersionCode?: number;
}

interface ServiceAccount {
  client_email: string;
  private_key: string;
  token_uri?: string;
}

let cachedAccessToken: { token: string; expiresAt: number } | null = null;

function b64url(input: string | Buffer): string {
  return Buffer.from(input).toString('base64').replace(/=/g, '').replace(/\+/g, '-').replace(/\//g, '_');
}

function bufferToNormalizedCert(buf: Buffer): NormalizedCertSha256 | null {
  if (buf.length !== 32) return null;
  const hex = buf.toString('hex').toLowerCase();
  const colonUpper = hex
    .toUpperCase()
    .match(/.{2}/g)!
    .join(':');
  return {
    hex,
    colonUpper,
    base64url: b64url(buf)
  };
}

/**
 * Normaliza una huella SHA-256 de certificado Android aceptando:
 *  - Hex de 64 chars sin dos puntos (mayúsculas o minúsculas)
 *  - Hex con dos puntos (AA:BB:...:FF)
 *  - Base64 / Base64url de 32 bytes (formato que devuelve Google Play Integrity en certificateSha256Digest)
 */
export function normalizeCertSha256(raw: string): NormalizedCertSha256 | null {
  const cleaned = raw.trim();
  if (!cleaned) return null;

  if (/^[0-9a-fA-F]{64}$/.test(cleaned)) {
    return bufferToNormalizedCert(Buffer.from(cleaned, 'hex'));
  }
  if (/^[0-9a-fA-F]{2}(:[0-9a-fA-F]{2}){31}$/.test(cleaned)) {
    return bufferToNormalizedCert(Buffer.from(cleaned.replace(/:/g, ''), 'hex'));
  }
  if (/^[A-Za-z0-9+/_-]{43,44}={0,2}$/.test(cleaned)) {
    const std = cleaned.replace(/-/g, '+').replace(/_/g, '/');
    const padLen = (4 - (std.length % 4)) % 4;
    const padded = std + '='.repeat(padLen);
    const buf = Buffer.from(padded, 'base64');
    if (buf.length === 32 && b64url(buf) === cleaned.replace(/=/g, '').replace(/\+/g, '-').replace(/\//g, '_')) {
      return bufferToNormalizedCert(buf);
    }
  }
  return null;
}

/**
 * Devuelve la allowlist normalizada de huellas SHA-256 configuradas en KUOTA_ANDROID_SHA256_CERT_FINGERPRINTS
 * (con fallback al certificado de release de Kuota si la variable no está definida).
 */
export function getAllowedAndroidCertDigests(envValue?: string): NormalizedCertSha256[] {
  const raw = envValue !== undefined ? envValue : (process.env.KUOTA_ANDROID_SHA256_CERT_FINGERPRINTS ?? '');
  const seen = new Set<string>();
  const out: NormalizedCertSha256[] = [];
  for (const part of raw.split(/[,;\s]+/)) {
    const norm = normalizeCertSha256(part);
    if (norm && !seen.has(norm.hex)) {
      seen.add(norm.hex);
      out.push(norm);
    }
  }
  if (out.length === 0 && envValue === undefined) {
    const def = normalizeCertSha256(DEFAULT_KUOTA_ANDROID_CERT_SHA256_HEX);
    if (def) out.push(def);
  }
  return out;
}

/**
 * Evalúa el payload decodificado `tokenPayloadExternal` de Google Play Integrity verificando:
 *  - packageName en requestDetails y appIntegrity
 *  - nonce y frescura (timestampMillis <= maxAgeMs)
 *  - allowlist de certificados de firma SHA-256 (certificateSha256Digest)
 *  - versión mínima del APK (KUOTA_MIN_APP_VERSION_CODE si está configurada)
 *  - veredicto de app (PLAY_RECOGNIZED o UNRECOGNIZED_VERSION solo si firma y paquete coinciden con allowlist)
 *  - integridad de dispositivo (MEETS_DEVICE_INTEGRITY / MEETS_STRONG_INTEGRITY)
 */
export function evaluatePlayIntegrityPayload(
  payload: Record<string, any>,
  opts: EvaluatePlayIntegrityOptions = {}
): PlayIntegrityVerification {
  const pkg = opts.expectedPackage || process.env.KUOTA_ANDROID_PACKAGE || process.env.GOOGLE_PLAY_PACKAGE_NAME || 'pe.kuota.app';
  const reqDetails = payload.requestDetails ?? {};
  const appIntegrity = payload.appIntegrity ?? {};
  const deviceIntegrity = payload.deviceIntegrity ?? {};

  if (reqDetails.requestPackageName && reqDetails.requestPackageName !== pkg) {
    return { mode: 'GOOGLE_API', verdict: 'BLOCK', reason: 'PACKAGE_NAME_MISMATCH' };
  }
  if (opts.expectedNonce && reqDetails.nonce !== opts.expectedNonce) {
    return { mode: 'GOOGLE_API', verdict: 'BLOCK', reason: 'NONCE_MISMATCH' };
  }
  const nowMs = opts.nowMs ?? Date.now();
  const tsMillis = Number(reqDetails.timestampMillis || 0);
  const maxAgeMs = opts.maxAgeMs ?? 120_000;
  if (tsMillis > 0 && Math.abs(nowMs - tsMillis) > maxAgeMs) {
    return { mode: 'GOOGLE_API', verdict: 'BLOCK', reason: 'INTEGRITY_TOKEN_STALE' };
  }

  const appPkg: string | undefined = typeof appIntegrity.packageName === 'string' ? appIntegrity.packageName : undefined;
  if (appPkg && appPkg !== pkg) {
    return { mode: 'GOOGLE_API', verdict: 'BLOCK', reason: 'APP_PACKAGE_NAME_MISMATCH' };
  }

  const appVersionCodeRaw = Number(appIntegrity.versionCode);
  const appVersionCode = Number.isFinite(appVersionCodeRaw) && appVersionCodeRaw > 0 ? appVersionCodeRaw : undefined;
  const minVersionCode = opts.minVersionCode ?? Number(process.env.KUOTA_MIN_APP_VERSION_CODE || 0);
  if (minVersionCode > 0 && appVersionCode !== undefined && appVersionCode < minVersionCode) {
    return {
      mode: 'GOOGLE_API',
      verdict: 'BLOCK',
      app_version_code: appVersionCode,
      reason: 'APP_VERSION_OUTDATED'
    };
  }

  const appVerdict: string = appIntegrity.appRecognitionVerdict ?? 'UNKNOWN';
  const deviceVerdicts: string[] = Array.isArray(deviceIntegrity.deviceRecognitionVerdict)
    ? deviceIntegrity.deviceRecognitionVerdict
    : [];
  const deviceOk =
    deviceVerdicts.includes('MEETS_DEVICE_INTEGRITY') || deviceVerdicts.includes('MEETS_STRONG_INTEGRITY');

  const allowedCerts = opts.allowedCertDigests ?? getAllowedAndroidCertDigests();
  const allowedHexSet = new Set(allowedCerts.map((c) => c.hex));
  const rawTokenDigests: unknown[] = Array.isArray(appIntegrity.certificateSha256Digest)
    ? appIntegrity.certificateSha256Digest
    : [];
  const tokenCerts = rawTokenDigests
    .filter((v): v is string => typeof v === 'string')
    .map((v) => normalizeCertSha256(v))
    .filter((v): v is NormalizedCertSha256 => v !== null);
  const matchedCert = tokenCerts.find((c) => allowedHexSet.has(c.hex)) ?? null;

  // Si Google devolvió certificados y la allowlist está configurada, exigir coincidencia siempre.
  if (allowedHexSet.size > 0 && rawTokenDigests.length > 0 && !matchedCert) {
    return {
      mode: 'GOOGLE_API',
      verdict: 'BLOCK',
      app_verdict: appVerdict,
      device_verdicts: deviceVerdicts,
      cert_verified: false,
      app_version_code: appVersionCode,
      reason: 'CERT_SHA256_MISMATCH'
    };
  }

  const requirePlayStore =
    opts.requirePlayStore ?? process.env.KUOTA_PLAY_INTEGRITY_REQUIRE_PLAY_STORE === '1';

  let appOk = false;
  let blockReason: string | undefined;

  if (appVerdict === 'PLAY_RECOGNIZED') {
    appOk = true;
  } else if (appVerdict === 'UNRECOGNIZED_VERSION') {
    if (requirePlayStore) {
      blockReason = 'APP_NOT_FROM_PLAY_STORE';
    } else if (rawTokenDigests.length === 0) {
      blockReason = 'APP_CERT_MISSING';
    } else if (matchedCert && (!appPkg || appPkg === pkg)) {
      // APK oficial firmado con nuestra llave de release (p. ej. GitHub Releases antes/en paralelo a Play Store).
      appOk = true;
    } else {
      blockReason = 'CERT_SHA256_MISMATCH';
    }
  }

  const ok = deviceOk && appOk;
  return {
    mode: 'GOOGLE_API',
    verdict: ok ? 'PASS' : 'BLOCK',
    app_verdict: appVerdict,
    device_verdicts: deviceVerdicts,
    cert_verified: Boolean(matchedCert),
    cert_sha256_hex: matchedCert?.hex,
    app_version_code: appVersionCode,
    reason: ok ? undefined : blockReason || `APP=${appVerdict};DEV=${deviceVerdicts.join(',')}`
  };
}

async function getGoogleAccessToken(sa: ServiceAccount): Promise<string> {
  if (cachedAccessToken && cachedAccessToken.expiresAt > Date.now() + 60_000) {
    return cachedAccessToken.token;
  }
  const now = Math.floor(Date.now() / 1000);
  const header = b64url(JSON.stringify({ alg: 'RS256', typ: 'JWT' }));
  const claim = b64url(
    JSON.stringify({
      iss: sa.client_email,
      scope: 'https://www.googleapis.com/auth/playintegrity',
      aud: sa.token_uri || 'https://oauth2.googleapis.com/token',
      iat: now,
      exp: now + 3600
    })
  );
  const sig = crypto.createSign('RSA-SHA256').update(`${header}.${claim}`).sign(sa.private_key);
  const assertion = `${header}.${claim}.${b64url(sig)}`;

  const res = await fetch(sa.token_uri || 'https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    signal: AbortSignal.timeout(8000),
    body: new URLSearchParams({
      grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer',
      assertion
    }).toString()
  });
  const json = (await res.json().catch(() => ({}))) as { access_token?: string; expires_in?: number };
  if (!res.ok || !json.access_token) {
    throw new Error('Google OAuth token exchange failed');
  }
  cachedAccessToken = { token: json.access_token, expiresAt: Date.now() + (json.expires_in ?? 3600) * 1000 };
  return json.access_token;
}

export async function verifyPlayIntegrityToken(opts: {
  token?: string;
  rooted: boolean;
  emulator: boolean;
  expectedNonce?: string;
  maxAgeMs?: number;
}): Promise<PlayIntegrityVerification> {
  if (opts.rooted) {
    return { mode: 'HEURISTIC_LOCAL', verdict: 'BLOCK', reason: 'ROOTED_DEVICE' };
  }

  const saRaw = process.env.GOOGLE_PLAY_INTEGRITY_SA_JSON;
  const pkg = process.env.KUOTA_ANDROID_PACKAGE || process.env.GOOGLE_PLAY_PACKAGE_NAME || 'pe.kuota.app';
  const isProd = process.env.NODE_ENV === 'production';
  const strict = process.env.KUOTA_PLAY_INTEGRITY_STRICT === '1';

  // C7 / P0-08: En producción con Play Integrity configurado (o modo estricto), omitir el token falla cerrado (BLOCK).
  if (isProd && (saRaw || strict) && !opts.token) {
    return { mode: 'GOOGLE_API', verdict: 'BLOCK', reason: 'INTEGRITY_TOKEN_MISSING' };
  }
  if (!saRaw || !opts.token) {
    const verdict = opts.emulator && isProd ? 'BLOCK' : opts.emulator ? 'WARN' : 'PASS';
    return { mode: 'HEURISTIC_LOCAL', verdict };
  }

  try {
    const sa = JSON.parse(saRaw) as ServiceAccount;
    const accessToken = await getGoogleAccessToken(sa);
    const res = await fetch(`https://playintegrity.googleapis.com/v1/${encodeURIComponent(pkg)}:decodeIntegrityToken`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${accessToken}`,
        'Content-Type': 'application/json'
      },
      signal: AbortSignal.timeout(8000),
      body: JSON.stringify({ integrityToken: opts.token })
    });
    const json = (await res.json().catch(() => ({}))) as Record<string, any>;
    if (!res.ok) {
      // P0-08: 4xx siempre bloquea; 5xx bloquea en modo estricto.
      return {
        mode: 'GOOGLE_API',
        verdict: (res.status >= 400 && res.status < 500) || strict ? 'BLOCK' : 'WARN',
        reason: `GOOGLE_HTTP_${res.status}`
      };
    }
    const payload = json.tokenPayloadExternal ?? {};
    return evaluatePlayIntegrityPayload(payload, {
      expectedPackage: pkg,
      expectedNonce: opts.expectedNonce,
      maxAgeMs: opts.maxAgeMs,
      isProd
    });
  } catch (e: any) {
    return { mode: 'GOOGLE_API', verdict: strict ? 'BLOCK' : 'WARN', reason: e?.message || 'INTEGRITY_CHECK_ERROR' };
  }
}
