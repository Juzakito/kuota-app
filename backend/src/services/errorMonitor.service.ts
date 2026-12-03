// Kuota v4.6 · Monitor de errores 5xx del servidor (sin PII).
//   - Registra cada respuesta >= 500 con método, ruta normalizada (ids -> :id), estado y X-Request-Id.
//     Nunca guarda cuerpos, query strings, cabeceras ni datos del usuario.
//   - Detecta picos: si hay >= KUOTA_5XX_ALERT_THRESHOLD errores (10 por defecto) en 5 minutos,
//     emite una alerta estructurada en el log y un correo a operaciones (KUOTA_COMPLAINTS_EMAIL /
//     KUOTA_CONTACT_EMAIL) con enfriamiento de 30 minutos para no inundar la bandeja.
//   - Expone un resumen para /api/v1/internal/ops/errors y la pestaña "Errores" de /ops.
import type { NextFunction, Request, Response } from 'express';
import { opsEmail } from './complaints.js';
import { esc, sendMail } from './mailer.js';

export interface ServerErrorEvent {
  ts: number;
  method: string;
  route: string;
  status: number;
  request_id: string | null;
}

export interface SpikeAlert {
  count: number;
  window_min: number;
  top_routes: Array<{ route: string; count: number }>;
}

const WINDOW_MS = 5 * 60_000;
const COOLDOWN_MS = 30 * 60_000;
const MAX_RECENT = 500;

const recent: ServerErrorEvent[] = [];
const totals = new Map<string, { count: number; last_at: number; last_status: number }>();
let lastAlertAt = 0;
let alertsSent = 0;
const startedAt = Date.now();

function threshold(): number {
  const n = Number(process.env.KUOTA_5XX_ALERT_THRESHOLD);
  return Number.isFinite(n) && n >= 2 ? Math.floor(n) : 10;
}

const ID_SEGMENT = /^(?:\d+|[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}|[a-z]{2,6}_[A-Za-z0-9_-]{4,}|[A-Za-z0-9_-]{16,})$/i;

/** Ruta sin identificadores ni query: /api/v1/merchants/me/sales/sale_ab12cd -> /api/v1/merchants/me/sales/:id */
export function normalizeRoute(baseUrl: string, routePath: string | undefined, originalUrl: string): string {
  if (routePath && typeof routePath === 'string') {
    const joined = `${baseUrl || ''}${routePath === '/' ? '' : routePath}` || '/';
    return joined.slice(0, 160);
  }
  const pathOnly = String(originalUrl || '/').split('?')[0] || '/';
  return (
    pathOnly
      .split('/')
      .map((seg) => (seg && ID_SEGMENT.test(seg) ? ':id' : seg))
      .join('/')
      .slice(0, 160) || '/'
  );
}

function pruneWindow(now: number) {
  while (recent.length && now - recent[0].ts > 24 * 60 * 60_000) recent.shift();
  while (recent.length > MAX_RECENT) recent.shift();
}

function countInWindow(now: number): ServerErrorEvent[] {
  return recent.filter((e) => now - e.ts <= WINDOW_MS);
}

function topRoutes(events: ServerErrorEvent[], limit = 5) {
  const by = new Map<string, number>();
  for (const e of events) {
    const key = `${e.method} ${e.route}`;
    by.set(key, (by.get(key) || 0) + 1);
  }
  return [...by.entries()]
    .sort((a, b) => b[1] - a[1])
    .slice(0, limit)
    .map(([route, count]) => ({ route, count }));
}

async function defaultNotify(alert: SpikeAlert): Promise<void> {
  console.error(
    JSON.stringify({ ts: new Date().toISOString(), level: 'error', event: 'server_5xx_spike', ...alert })
  );
  const to = opsEmail();
  if (!to) return;
  const rows = alert.top_routes.map((r) => `<li><code>${esc(r.route)}</code> · ${r.count}</li>`).join('');
  await sendMail({
    to,
    subject: `[Kuota] Pico de errores 5xx: ${alert.count} en ${alert.window_min} min`,
    html: `<p>El servidor de Kuota respondió <strong>${alert.count}</strong> errores 5xx en los últimos ${alert.window_min} minutos.</p><ul>${rows}</ul><p>Revisa la pestaña <strong>Errores</strong> en /ops y los logs de Railway (filtra por X-Request-Id).</p>`,
    text: `Pico de errores 5xx: ${alert.count} en ${alert.window_min} min. ${alert.top_routes.map((r) => `${r.route} (${r.count})`).join(', ')}`
  }).catch(() => false);
}

/** Registra un 5xx; devuelve la alerta emitida (o null si no hubo pico o está en enfriamiento). */
export function recordServerError(
  ev: Omit<ServerErrorEvent, 'ts'> & { ts?: number },
  notify: (alert: SpikeAlert) => Promise<void> | void = defaultNotify
): SpikeAlert | null {
  const now = ev.ts ?? Date.now();
  const event: ServerErrorEvent = {
    ts: now,
    method: String(ev.method || 'GET').toUpperCase().slice(0, 8),
    route: String(ev.route || '/').slice(0, 160),
    status: Number(ev.status) || 500,
    request_id: ev.request_id ? String(ev.request_id).slice(0, 64) : null
  };
  recent.push(event);
  pruneWindow(now);
  const key = `${event.method} ${event.route}`;
  const prev = totals.get(key);
  totals.set(key, { count: (prev?.count || 0) + 1, last_at: now, last_status: event.status });

  const inWindow = countInWindow(now);
  if (inWindow.length >= threshold() && now - lastAlertAt >= COOLDOWN_MS) {
    lastAlertAt = now;
    alertsSent += 1;
    const alert: SpikeAlert = { count: inWindow.length, window_min: WINDOW_MS / 60_000, top_routes: topRoutes(inWindow) };
    void Promise.resolve(notify(alert)).catch(() => {});
    return alert;
  }
  return null;
}

export function errorMonitorSnapshot(now = Date.now()) {
  pruneWindow(now);
  const last24h = recent.filter((e) => now - e.ts <= 24 * 60 * 60_000);
  const lastHour = recent.filter((e) => now - e.ts <= 60 * 60_000);
  const inWindow = countInWindow(now);
  return {
    checked_at: new Date(now).toISOString(),
    since: new Date(startedAt).toISOString(),
    threshold_5min: threshold(),
    window_5min: inWindow.length,
    last_hour: lastHour.length,
    last_24h: last24h.length,
    alerts_sent: alertsSent,
    last_alert_at: lastAlertAt ? new Date(lastAlertAt).toISOString() : null,
    status: inWindow.length >= threshold() ? 'SPIKE' : last24h.length > 0 ? 'ERRORS' : 'OK',
    top_routes_24h: topRoutes(last24h, 10),
    recent: [...recent]
      .slice(-25)
      .reverse()
      .map((e) => ({ at: new Date(e.ts).toISOString(), method: e.method, route: e.route, status: e.status, request_id: e.request_id })),
    totals: [...totals.entries()]
      .sort((a, b) => b[1].count - a[1].count)
      .slice(0, 20)
      .map(([route, v]) => ({ route, count: v.count, last_status: v.last_status, last_at: new Date(v.last_at).toISOString() }))
  };
}

/** Solo para pruebas automatizadas. */
export function resetErrorMonitor() {
  recent.length = 0;
  totals.clear();
  lastAlertAt = 0;
  alertsSent = 0;
}

/** Middleware: al terminar cada respuesta >= 500 la registra con su ruta normalizada. */
export function serverErrorTracker() {
  return (req: Request, res: Response, next: NextFunction) => {
    res.on('finish', () => {
      if (res.statusCode < 500) return;
      const requestId = res.getHeader('X-Request-Id');
      recordServerError({
        method: req.method,
        route: normalizeRoute(req.baseUrl, (req.route as { path?: string } | undefined)?.path, req.originalUrl),
        status: res.statusCode,
        request_id: typeof requestId === 'string' ? requestId : null
      });
    });
    next();
  };
}
