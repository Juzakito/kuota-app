// Verificación real de tokens Google Play Integrity API (APK-067).
// Requiere GOOGLE_PLAY_INTEGRITY_SA_JSON (JSON de cuenta de servicio Google Cloud) y GOOGLE_PLAY_PACKAGE_NAME.
import crypto from 'node:crypto';

export interface PlayIntegrityVerification {
  mode: 'GOOGLE_API' | 'HEURISTIC_LOCAL';
  verdict: 'PASS' | 'WARN' | 'BLOCK';
  app_verdict?: string;
  device_verdicts?: string[];
  reason?: string;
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
  const pkg = process.env.GOOGLE_PLAY_PACKAGE_NAME || 'pe.kuota.app';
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
    const deviceOk =
      deviceVerdicts.includes('MEETS_DEVICE_INTEGRITY') || deviceVerdicts.includes('MEETS_STRONG_INTEGRITY');
    const appOk = isProd ? appVerdict === 'PLAY_RECOGNIZED' : appVerdict === 'PLAY_RECOGNIZED' || appVerdict === 'UNRECOGNIZED_VERSION';

    return {
      mode: 'GOOGLE_API',
      verdict: deviceOk && appOk ? 'PASS' : 'BLOCK',
      app_verdict: appVerdict,
      device_verdicts: deviceVerdicts,
      reason: deviceOk && appOk ? undefined : `APP=${appVerdict};DEV=${deviceVerdicts.join(',')}`
    };
  } catch (e: any) {
    return { mode: 'GOOGLE_API', verdict: strict ? 'BLOCK' : 'WARN', reason: e?.message || 'INTEGRITY_CHECK_ERROR' };
  }
}
