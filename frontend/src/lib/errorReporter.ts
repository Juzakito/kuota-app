// Reporte ligero de crashes JS/WebView compatible con Sentry.io (Envelope API oficial, ~1.5 kB, cero dependencias).
// Se activa automáticamente cuando VITE_SENTRY_DSN está definido al compilar el APK/Web.
import { Capacitor } from '@capacitor/core';
import { getAppVersionCode } from '../api/client';

interface ParsedDsn {
  publicKey: string;
  envelopeUrl: string;
  rawDsn: string;
}

function parseDsn(raw: string | undefined): ParsedDsn | null {
  if (!raw || typeof raw !== 'string') return null;
  try {
    const u = new URL(raw.trim());
    if (u.protocol !== 'https:' && u.protocol !== 'http:') return null;
    const publicKey = u.username;
    const parts = u.pathname.split('/').filter(Boolean);
    const projectId = parts.pop();
    if (!publicKey || !projectId || !/^\d+$/.test(projectId)) return null;
    const prefix = parts.length ? `/${parts.join('/')}` : '';
    return {
      publicKey,
      envelopeUrl: `${u.protocol}//${u.host}${prefix}/api/${projectId}/envelope/`,
      rawDsn: raw.trim()
    };
  } catch {
    return null;
  }
}

function scrub(s: string): string {
  return String(s || '')
    .replace(/Bearer\s+[A-Za-z0-9._~+/-]+=*/gi, 'Bearer [REDACTED]')
    .replace(/\b(?:kuota|kmc|kbm|kag|kpr|kpv)_[A-Za-z0-9._-]{8,}\b/gi, '[TOKEN_REDACTED]')
    .replace(/(x-(?:merchant|buyer|provider|admin)-token["':\s=]+)[A-Za-z0-9._-]+/gi, '$1[REDACTED]')
    .replace(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi, '[EMAIL_REDACTED]')
    .replace(/\b\d{20}\b/g, '[CCI_REDACTED]')
    .replace(/\b(?:10|15|17|20)\d{9}\b/g, '[RUC_REDACTED]')
    .replace(/\b(?:\+?51[\s-]?)?9\d{8}\b/g, '[PHONE_REDACTED]')
    .replace(/\b\d{8}\b/g, '[DNI_REDACTED]')
    .slice(0, 800);
}

function randomEventId(): string {
  const b = new Uint8Array(16);
  if (typeof crypto !== 'undefined' && crypto.getRandomValues) crypto.getRandomValues(b);
  return [...b].map((x) => x.toString(16).padStart(2, '0')).join('');
}

let installed = false;
let lastKey = '';
let lastTs = 0;

export function reportFrontendError(err: unknown, context?: string): void {
  const dsn = parseDsn(import.meta.env.VITE_SENTRY_DSN as string | undefined);
  if (!dsn) return;

  const message = scrub(err instanceof Error ? err.message : String(err ?? 'Unknown error'));
  const key = `${context || ''}:${message}`.slice(0, 120);
  const now = Date.now();
  if (key === lastKey && now - lastTs < 30_000) return;
  lastKey = key;
  lastTs = now;

  const eventId = randomEventId();
  const header = JSON.stringify({ event_id: eventId, sent_at: new Date().toISOString(), dsn: dsn.rawDsn });
  const itemHeader = JSON.stringify({ type: 'event' });
  const payload = JSON.stringify({
    event_id: eventId,
    timestamp: Math.floor(now / 1000),
    platform: 'javascript',
    level: 'error',
    release: `kuota-android@${getAppVersionCode()}`,
    environment: import.meta.env.MODE || 'production',
    tags: {
      platform: Capacitor.isNativePlatform() ? Capacitor.getPlatform() : 'web',
      context: context || 'global'
    },
    exception: {
      values: [
        {
          type: err instanceof Error ? err.name || 'Error' : 'Error',
          value: message
        }
      ]
    }
  });

  const body = `${header}\n${itemHeader}\n${payload}\n`;
  void fetch(dsn.envelopeUrl, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/x-sentry-envelope',
      'X-Sentry-Auth': `Sentry sentry_version=7, sentry_client=kuota-web/1.0, sentry_key=${dsn.publicKey}`
    },
    body,
    keepalive: true
  }).catch(() => {});
}

export function initFrontendErrorReporter(): void {
  if (installed || typeof window === 'undefined') return;
  installed = true;
  if (!parseDsn(import.meta.env.VITE_SENTRY_DSN as string | undefined)) return;

  window.addEventListener('error', (ev) => {
    reportFrontendError(ev.error ?? ev.message, 'window.error');
  });
  window.addEventListener('unhandledrejection', (ev) => {
    reportFrontendError(ev.reason, 'unhandledrejection');
  });
}
