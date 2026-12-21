// Verificación real de tokens Google Play Integrity API (APK-067).
// Requiere GOOGLE_PLAY_INTEGRITY_SA_JSON (JSON de cuenta de servicio Google Cloud) y GOOGLE_PLAY_PACKAGE_NAME.
import crypto from 'node:crypto';

export interface PlayIntegrityVerification {
  mode: 'GOOGLE_API' | 'HEURISTIC_LOCAL';
  verdict: 'PASS' | 'WARN' | 'BLOCK';
  app_verdict?: string;
  device_verdicts?: string[];
  reason?: string;
  /** true cuando el veredicto se aceptó por la allowlist de builds internas (certificado + versionCode). */
  internal_build?: boolean;
  /** SHA-256 de los certificados del APK, normalizados a base64url sin padding (formato de Play Integrity). */
  certificate_digests?: string[];
  version_code?: string;
}

interface ServiceAccount {
  client_email: string;
  private_key: string;
  token_uri?: string;
}

let cachedAccessToken: { token: string; expiresAt: number } | null = null;

/**
 * Normaliza el SHA-256 de un certificado de firma a base64url sin padding, que es el formato en el que
 * Play Integrity devuelve `certificateSha256Digest`. Acepta hex (con o sin dos puntos), base64 y base64url.
 * Devuelve '' cuando el valor no es un SHA-256 de 32 bytes.
 */
export function normalizeCertDigest(raw: string): string {
  const value = (raw || '').trim();
  if (!value) return '';
  const hex = value.replace(/:/g, '');
  if (/^[0-9a-fA-F]{64}$/.test(hex)) {
    return Buffer.from(hex, 'hex').toString('base64url');
  }
  const b64 = value.replace(/-/g, '+').replace(/_/g, '/').replace(/=+$/, '');
  if (!/^[A-Za-z0-9+/]{43}$/.test(b64)) return '';
  const bytes = Buffer.from(b64, 'base64');
  return bytes.length === 32 ? bytes.toString('base64url') : '';
}

export const DEFAULT_KUOTA_ANDROID_CERT_SHA256_COLON =
  'A6:AC:9D:5D:ED:5A:CD:78:79:EB:08:21:A8:68:FF:17:5E:EF:E1:91:48:C3:9B:D4:15:A3:BA:E9:C8:64:5F:32';

/**
 * Normaliza un SHA-256 (hex con o sin dos puntos, base64 o base64url) al formato `AA:BB:...:FF`
 * exigido por Android Digital Asset Links (`/.well-known/assetlinks.json`).
 */
export function formatCertSha256ColonUpper(raw: string): string {
  const b64url = normalizeCertDigest(raw);
  if (!b64url) return '';
  return Buffer.from(b64url, 'base64url')
    .toString('hex')
    .toUpperCase()
    .match(/.{2}/g)!
    .join(':');
}

/**
 * Devuelve las huellas SHA-256 normalizadas para `/.well-known/assetlinks.json` desde
 * `KUOTA_ANDROID_SHA256_CERT_FINGERPRINTS` (aceptando hex con o sin dos puntos o base64url).
 */
export function getAssetLinksCertFingerprints(envValue?: string): string[] {
  const raw = envValue !== undefined ? envValue : (process.env.KUOTA_ANDROID_SHA256_CERT_FINGERPRINTS || '');
  const seen = new Set<string>();
  const out: string[] = [];
  for (const part of raw.split(/[,;\s]+/)) {
    const colon = formatCertSha256ColonUpper(part);
    if (colon && !seen.has(colon)) {
      seen.add(colon);
      out.push(colon);
    }
  }
  if (out.length === 0 && envValue === undefined) {
    out.push(DEFAULT_KUOTA_ANDROID_CERT_SHA256_COLON);
  }
  return out;
}

export interface InternalBuildAllowlist {
  /** SHA-256 normalizados (base64url) de los certificados aceptados como build interna. */
  certificates: string[];
  /** versionCodes aceptados; lista vacía significa cualquier versión. */
  version_codes: string[];
}

/** Allowlist de builds internas, definida solo en el servidor (KUOTA_INTERNAL_BUILD_CERTS / _VERSION_CODES). */
export function internalBuildAllowlist(env: NodeJS.ProcessEnv = process.env): InternalBuildAllowlist {
  const certificates = (env.KUOTA_INTERNAL_BUILD_CERTS || '')
    .split(',')
    .map(normalizeCertDigest)
    .filter(Boolean);
  const version_codes = (env.KUOTA_INTERNAL_BUILD_VERSION_CODES || '')
    .split(',')
    .map((v) => v.trim())
    .filter((v) => /^\d+$/.test(v));
  return { certificates, version_codes };
}

/**
 * Una build interna se acepta solo si su certificado está en la allowlist del servidor y, cuando se
 * filtró la lista de versiones, si su versionCode está incluido. Nunca se acepta un flag que mande la app.
 */
export function isAllowedInternalBuild(
  certificateDigests: string[] | undefined,
  versionCode: string | undefined,
  allowlist: InternalBuildAllowlist = internalBuildAllowlist()
): boolean {
  if (allowlist.certificates.length === 0) return false;
  const digests = (certificateDigests || []).map(normalizeCertDigest).filter(Boolean);
  if (digests.length === 0) return false;
  if (allowlist.version_codes.length > 0 && (!versionCode || !allowlist.version_codes.includes(String(versionCode)))) {
    return false;
  }
  return digests.some((digest) => allowlist.certificates.includes(digest));
}

function b64url(input: string | Buffer): string {
  return Buffer.from(input).toString('base64').replace(/=/g, '').replace(/\+/g, '-').replace(/\//g, '_');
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
    const reqDetails = payload.requestDetails ?? {};
    if (reqDetails.requestPackageName && reqDetails.requestPackageName !== pkg) {
      return { mode: 'GOOGLE_API', verdict: 'BLOCK', reason: 'PACKAGE_NAME_MISMATCH' };
    }
    const appPkg = typeof payload.appIntegrity?.packageName === 'string' ? payload.appIntegrity.packageName : undefined;
    if (appPkg && appPkg !== pkg) {
      return { mode: 'GOOGLE_API', verdict: 'BLOCK', reason: 'APP_PACKAGE_NAME_MISMATCH' };
    }
    if (opts.expectedNonce && reqDetails.nonce !== opts.expectedNonce) {
      return { mode: 'GOOGLE_API', verdict: 'BLOCK', reason: 'NONCE_MISMATCH' };
    }
    const tsMillis = Number(reqDetails.timestampMillis || 0);
    const maxAgeMs = opts.maxAgeMs ?? 120_000;
    if (tsMillis > 0 && Math.abs(Date.now() - tsMillis) > maxAgeMs) {
      return { mode: 'GOOGLE_API', verdict: 'BLOCK', reason: 'INTEGRITY_TOKEN_STALE' };
    }
    const appVerdict: string = payload.appIntegrity?.appRecognitionVerdict ?? 'UNKNOWN';
    const deviceVerdicts: string[] = payload.deviceIntegrity?.deviceRecognitionVerdict ?? [];
    const certificateDigests: string[] = Array.isArray(payload.appIntegrity?.certificateSha256Digest)
      ? payload.appIntegrity.certificateSha256Digest.filter((d: unknown): d is string => typeof d === 'string')
      : [];
    const versionCode = payload.appIntegrity?.versionCode ? String(payload.appIntegrity.versionCode) : undefined;
    const deviceOk =
      deviceVerdicts.includes('MEETS_DEVICE_INTEGRITY') || deviceVerdicts.includes('MEETS_STRONG_INTEGRITY');
    const appOk = isProd ? appVerdict === 'PLAY_RECOGNIZED' : appVerdict === 'PLAY_RECOGNIZED' || appVerdict === 'UNRECOGNIZED_VERSION';
    // Builds internas (APK de pruebas firmado con un keystore propio): el servidor acepta el certificado desde
    // KUOTA_INTERNAL_BUILD_CERTS. La allowlist no exime de deviceOk, así que un equipo rooteado, un emulador o
    // un APK reempaquetado con otro certificado siguen bloqueados.
    const internalBuild = !appOk && deviceOk && isAllowedInternalBuild(certificateDigests, versionCode);
    const passed = deviceOk && (appOk || internalBuild);

    return {
      mode: 'GOOGLE_API',
      verdict: passed ? 'PASS' : 'BLOCK',
      app_verdict: appVerdict,
      device_verdicts: deviceVerdicts,
      internal_build: internalBuild,
      certificate_digests: certificateDigests,
      version_code: versionCode,
      reason: passed
        ? internalBuild
          ? 'INTERNAL_BUILD_ALLOWLIST'
          : undefined
        : `APP=${appVerdict};DEV=${deviceVerdicts.join(',')}`
    };
  } catch (e: any) {
    return { mode: 'GOOGLE_API', verdict: strict ? 'BLOCK' : 'WARN', reason: e?.message || 'INTEGRITY_CHECK_ERROR' };
  }
}
