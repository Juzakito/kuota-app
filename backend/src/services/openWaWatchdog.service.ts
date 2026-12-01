// Watchdog automático de sesiones OpenWA (Kuota App v4.0):
//   - Verifica periódicamente que las sesiones WhatsApp conectadas vía OpenWA sigan activas.
//   - Intenta recuperación automática limpia (openWaStartSession) si la sesión quedó detenida tras un reinicio.
//   - Si perdió vinculación (logged_out / disconnected / error), avisa al comercio con notificación emergente
//     deduplicada (máx. 1 aviso cada 6 h) para reconectar en 10 s sin perder clientes en silencio.
import { db } from '../db/database.js';
import { nowIso } from '../security/time.js';
import { openWaGetSession, openWaStartSession, resolveOpenWaGateway } from '../integrations/openwa.js';
import { createMerchantNotification } from './pushNotification.service.js';

const lastAlertByMerchant = new Map<string, number>();
const ALERT_COOLDOWN_MS = 6 * 3600_000;

export async function checkMerchantOpenWaHealth(merchantId: string, opts?: { attemptRecover?: boolean }) {
  const cfg = (await db
    .prepare(
      `SELECT merchant_id, wa_provider, openwa_base_url, openwa_api_key_enc, openwa_session_id, openwa_status, openwa_phone, openwa_push_name
       FROM agent_configs WHERE merchant_id = ?`
    )
    .get(merchantId)) as Record<string, any> | undefined;

  if (!cfg || !cfg.openwa_session_id) {
    return { configured: false, healthy: false, status: 'not_connected', recovered: false };
  }
  const gw = resolveOpenWaGateway(cfg);
  if (!gw) {
    return { configured: false, healthy: false, status: 'gateway_missing', recovered: false };
  }

  const info = await openWaGetSession(gw, String(cfg.openwa_session_id));
  if (!info.ok) {
    return {
      configured: true,
      healthy: false,
      status: 'gateway_unreachable',
      recovered: false,
      error: info.error
    };
  }

  let status = info.session.status;
  let recovered = false;

  if (opts?.attemptRecover && ['stopped', 'created', 'disconnected'].includes(status)) {
    const started = await openWaStartSession(gw, String(cfg.openwa_session_id));
    if (started.ok) {
      status = started.session.status;
      recovered = status === 'ready' || status === 'authenticating';
    }
  }

  const healthy = status === 'ready';
  if (status !== cfg.openwa_status) {
    await db
      .prepare('UPDATE agent_configs SET openwa_status = ?, updated_at = ? WHERE merchant_id = ?')
      .run(status, nowIso(), merchantId);
  }

  return {
    configured: true,
    healthy,
    status,
    recovered,
    phone: info.session.phone ?? cfg.openwa_phone ?? null,
    push_name: info.session.pushName ?? cfg.openwa_push_name ?? null,
    last_error: info.session.lastError ?? null
  };
}

export async function runOpenWaWatchdog() {
  if (process.env.NODE_ENV === 'test') return { checked: 0, recovered: 0, alerted: 0 };

  const rows = (await db
    .prepare(
      `SELECT merchant_id
       FROM agent_configs
       WHERE wa_provider = 'OPENWA'
         AND openwa_session_id IS NOT NULL
         AND openwa_status IN ('ready', 'authenticating')`
    )
    .all()) as Array<{ merchant_id: string }>;

  let recovered = 0;
  let alerted = 0;

  for (const r of rows) {
    try {
      const health = await checkMerchantOpenWaHealth(r.merchant_id, { attemptRecover: true });
      if (health.recovered) {
        recovered += 1;
        continue;
      }
      if (health.configured && !health.healthy) {
        const now = Date.now();
        const prev = lastAlertByMerchant.get(r.merchant_id) || 0;
        if (now - prev >= ALERT_COOLDOWN_MS) {
          lastAlertByMerchant.set(r.merchant_id, now);
          await createMerchantNotification(r.merchant_id, {
            kind: 'OPENWA_DISCONNECTED',
            title: 'Tu WhatsApp del Agente se desconectó',
            body: 'Toca aquí para reconectar tu sesión OpenWA en 10 segundos y seguir atendiendo clientes.',
            openTab: 'agente'
          });
          alerted += 1;
        }
      }
    } catch {
      /* continuar con el siguiente comercio */
    }
  }

  return { checked: rows.length, recovered, alerted };
}
