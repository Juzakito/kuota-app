// Cliente ligero compatible con Sentry.io (Envelope API oficial, cero dependencias externas).
// Se activa automáticamente al configurar SENTRY_DSN en producción y sanitiza cualquier PII/token.
import crypto from 'node:crypto';
import { KUOTA_API_VERSION } from '../version.js';

export interface ParsedSentryDsn {
  publicKey: string;
  host: string;
  projectId: string;
  envelopeUrl: string;
}

export function parseSentryDsn(raw: string | undefined | null): ParsedSentryDsn | null {
  if (!raw || typeof raw !== 'string') return null;
  try {
    const u = new URL(raw.trim());
    if (u.protocol !== 'https:' && u.protocol !== 'http:') return null;
    const publicKey = u.username;
    const segments = u.pathname.split('/').filter(Boolean);
    const projectId = segments.pop();
    if (!publicKey || !projectId || !/^\d+$/.test(projectId)) return null;
    const prefix = segments.length ? `/${segments.join('/')}` : '';
    const host = u.host;
    return {
      publicKey,
      host,
      projectId,
      envelopeUrl: `${u.protocol}//${host}${prefix}/api/${projectId}/envelope/`
    };
  } catch {
    return null;
  }
}

export function sentryEnabled(): boolean {
  return parseSentryDsn(process.env.SENTRY_DSN) !== null;
}

/** Redacta tokens, Bearer, secretos y documentos antes de salir del servidor. */
export function scrubSentryText(text: string): string {
  return String(text || '')
    .replace(/Bearer\s+[A-Za-z0-9._~+/-]+=*/gi, 'Bearer [REDACTED]')
    .replace(/(?:sk_live_|sk_test_|whsec_|re_|AIza)[A-Za-z0-9_-]{8,}/g, '[SECRET_REDACTED]')
    .replace(/\b\d{20}\b/g, '[CCI_REDACTED]')
    .slice(0, 1200);
}

let lastSentAt = 0;
let lastSentKey = '';

export function buildSentryEnvelope(
  dsn: ParsedSentryDsn,
  err: unknown,
  ctx: { route?: string; method?: string; status?: number; requestId?: string | null } = {}
): string {
  const eventId = crypto.randomBytes(16).toString('hex');
  const nowIso = new Date().toISOString();
  const isErr = err instanceof Error;
  const type = isErr ? err.name || 'Error' : 'Error';
  const value = scrubSentryText(isErr ? err.message : String(err ?? 'Unknown error'));
  const stack = isErr && err.stack ? scrubSentryText(err.stack) : undefined;

  const header = JSON.stringify({
    event_id: eventId,
    sent_at: nowIso,
    dsn: `${new URL(dsn.envelopeUrl).protocol}//${dsn.publicKey}@${dsn.host}/${dsn.projectId}`
  });
  const itemHeader = JSON.stringify({ type: 'event' });
  const payload = JSON.stringify({
    event_id: eventId,
    timestamp: Math.floor(Date.now() / 1000),
    platform: 'node',
    level: 'error',
    release: `kuota-backend@${KUOTA_API_VERSION}`,
    environment: process.env.NODE_ENV || 'production',
    tags: {
      route: ctx.route || 'unknown',
      method: ctx.method || 'UNKNOWN',
      status: String(ctx.status || 500)
    },
    extra: {
      request_id: ctx.requestId || null,
      stack_preview: stack
    },
    exception: {
      values: [{ type, value }]
    }
  });
  return `${header}\n${itemHeader}\n${payload}\n`;
}

/** Envía una excepción 5xx a Sentry de forma asíncrona, silenciosa y con anti-spam de 10 s. */
export async function captureBackendException(
  err: unknown,
  ctx: { route?: string; method?: string; status?: number; requestId?: string | null } = {}
): Promise<boolean> {
  const dsn = parseSentryDsn(process.env.SENTRY_DSN);
  if (!dsn) return false;

  const msgKey = `${ctx.route || ''}:${err instanceof Error ? err.message : String(err)}`.slice(0, 140);
  const now = Date.now();
  if (msgKey === lastSentKey && now - lastSentAt < 10_000) return false;
  lastSentKey = msgKey;
  lastSentAt = now;

  try {
    const body = buildSentryEnvelope(dsn, err, ctx);
    const res = await fetch(dsn.envelopeUrl, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/x-sentry-envelope',
        'X-Sentry-Auth': `Sentry sentry_version=7, sentry_client=kuota-lite/1.0, sentry_key=${dsn.publicKey}`
      },
      signal: AbortSignal.timeout(3000),
      body
    });
    return res.ok;
  } catch {
    return false;
  }
}
