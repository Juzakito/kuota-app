import 'dotenv/config';
import { createApp } from './app.js';
import { closeDatabases } from './db/database.js';
import { verifyAuditChain } from './security/audit.js';
import { pruneSecurityTables } from './security/guards.js';
import { complaintsDigest } from './services/complaints.js';
import { runDueDailyCloses } from './services/dailyClose.service.js';
import { runOpenWaWatchdog } from './services/openWaWatchdog.service.js';
import { closeAllPaymentStreams, startRealtimeEventBridge, stopRealtimeEventBridge } from './services/paymentEventsBus.js';
import { closeAllCallingStreams } from './calling/callingEventsBus.js';
import { dispatchDueCallbackAlerts, performCallAction, runAllRunningCampaignTicks } from './calling/calling.service.js';
import { startAriEventBridge, stopAriEventBridge } from './calling/ariEventBridge.js';
import { processPendingOutboxJobs, reapExpiredAgenticCheckoutsAndOrders, withLeaderLock } from './services/resilience.service.js';

const PORT = Number(process.env.PORT) || 3001;

const app = await createApp();
await startRealtimeEventBridge();
const server = app.listen(PORT, () => {
  console.log(
    JSON.stringify({
      ts: new Date().toISOString(),
      level: 'info',
      event: 'server_started',
      port: PORT,
      version: '4.7.0',
      msg: `Kuota Backend API running on http://localhost:${PORT}/api/v1`
    })
  );
});

// Vigilancia de la bitácora inmutable (con candado distribuido multi-réplica).
async function watchAuditChain() {
  try {
    await withLeaderLock('cron:audit_chain', async () => {
      const r = await verifyAuditChain();
      if (!r.ok) console.error('[ALERTA-SEGURIDAD] La cadena de la bitácora está rota', JSON.stringify(r));
    });
  } catch (e) {
    console.error('[audit-watch]', e instanceof Error ? e.message : e);
  }
}
const tAuditInit = setTimeout(watchAuditChain, 30_000).unref();
const tAuditInt = setInterval(watchAuditChain, 60 * 60_000).unref();

// Reclamos por vencer (15 días hábiles): resumen diario a operaciones.
const watchComplaints = () =>
  void withLeaderLock('cron:complaints', () => complaintsDigest()).catch((e) => console.error('[reclamos]', e instanceof Error ? e.message : e));
const tCompInit = setTimeout(watchComplaints, 60_000).unref();
const tCompInt = setInterval(watchComplaints, 60 * 60_000).unref();

// Cierre de caja diario automático (hora de Lima): revisa cada 10 minutos qué comercios llegaron a su hora.
const watchDailyClose = () =>
  void withLeaderLock('cron:daily_close', () => runDueDailyCloses()).catch((e) => console.error('[daily-close]', e instanceof Error ? e.message : e));
const tCloseInit = setTimeout(watchDailyClose, 90_000).unref();
const tCloseInt = setInterval(watchDailyClose, 10 * 60_000).unref();

// Watchdog OpenWA (Kuota v4.0): detecta caídas de sesiones WhatsApp y alerta al comercio en vez de fallar en silencio.
const watchOpenWa = () =>
  void withLeaderLock('cron:openwa_watchdog', () => runOpenWaWatchdog()).catch((e) => console.error('[openwa-watchdog]', e instanceof Error ? e.message : e));
const tWaInit = setTimeout(watchOpenWa, 120_000).unref();
const tWaInt = setInterval(watchOpenWa, 10 * 60_000).unref();

// Purga periódica de tablas temporales de seguridad (rate_limit_buckets >1h, idempotency_keys >7d).
const watchPrune = () =>
  void withLeaderLock('cron:security_prune', () => pruneSecurityTables()).catch((e) => console.error('[security-prune]', e instanceof Error ? e.message : e));
const tPruneInit = setTimeout(watchPrune, 180_000).unref();
const tPruneInt = setInterval(watchPrune, 60 * 60_000).unref();

// Kuota v5.1 · Worker durable Outbox (reintentos exponenciales de alertas WhatsApp/eventos cada 15 s)
const watchOutbox = () =>
  void withLeaderLock('cron:outbox_worker', () => processPendingOutboxJobs(25)).catch((e) => console.error('[outbox-worker]', e instanceof Error ? e.message : e));
const tOutboxInit = setTimeout(watchOutbox, 10_000).unref();
const tOutboxInt = setInterval(watchOutbox, 15_000).unref();

// Kuota v5.1 · Liberador automático de stock reservado y checkouts expirados cada 2 min
const watchReaper = () =>
  void withLeaderLock('cron:agentic_reaper', () => reapExpiredAgenticCheckoutsAndOrders()).catch((e) => console.error('[agentic-reaper]', e instanceof Error ? e.message : e));
const tReaperInit = setTimeout(watchReaper, 45_000).unref();
const tReaperInt = setInterval(watchReaper, 2 * 60_000).unref();

// Kuota v5.3 · Marcador Predictivo / Progresivo Kuota CX + Watchdog de Callbacks + Puente ARI WebSocket
const watchCxDialer = () =>
  void withLeaderLock('cron:cx_dialer', () => runAllRunningCampaignTicks()).catch((e) => console.error('[cx-dialer]', e instanceof Error ? e.message : e));
const tCxInit = setTimeout(watchCxDialer, 15_000).unref();
const tCxInt = setInterval(watchCxDialer, 10_000).unref();

const watchCxCallbacks = () =>
  void withLeaderLock('cron:cx_callbacks', () => dispatchDueCallbackAlerts()).catch((e) => console.error('[cx-callbacks]', e instanceof Error ? e.message : e));
const tCxCbInt = setInterval(watchCxCallbacks, 30_000).unref();

startAriEventBridge((ev) => performCallAction(ev));

// Graceful shutdown (Kuota v3.9/v5.1): drena peticiones en vuelo, cierra streams SSE, puente PG LISTEN y pools sin cortar 5xx.
let shuttingDown = false;
async function gracefulShutdown(signal: string) {
  if (shuttingDown) return;
  shuttingDown = true;
  console.log(JSON.stringify({ ts: new Date().toISOString(), level: 'info', event: 'shutdown_start', signal }));

  clearTimeout(tAuditInit);
  clearInterval(tAuditInt);
  clearTimeout(tCompInit);
  clearInterval(tCompInt);
  clearTimeout(tCloseInit);
  clearInterval(tCloseInt);
  clearTimeout(tWaInit);
  clearInterval(tWaInt);
  clearTimeout(tPruneInit);
  clearInterval(tPruneInt);
  clearTimeout(tOutboxInit);
  clearInterval(tOutboxInt);
  clearTimeout(tReaperInit);
  clearInterval(tReaperInt);
  clearTimeout(tCxInit);
  clearInterval(tCxInt);
  clearInterval(tCxCbInt);
  stopAriEventBridge();
  closeAllPaymentStreams();
  closeAllCallingStreams();
  await stopRealtimeEventBridge().catch(() => {});

  const forceTimer = setTimeout(() => {
    console.error(JSON.stringify({ ts: new Date().toISOString(), level: 'error', event: 'shutdown_timeout' }));
    process.exit(1);
  }, 10_000);
  forceTimer.unref();

  await new Promise<void>((resolve) => {
    server.close(() => resolve());
    if (typeof (server as any).closeIdleConnections === 'function') {
      (server as any).closeIdleConnections();
    }
  });
  await closeDatabases().catch(() => {});
  clearTimeout(forceTimer);
  console.log(JSON.stringify({ ts: new Date().toISOString(), level: 'info', event: 'shutdown_complete', signal }));
  process.exit(0);
}

process.on('SIGTERM', () => void gracefulShutdown('SIGTERM'));
process.on('SIGINT', () => void gracefulShutdown('SIGINT'));
process.on('unhandledRejection', (reason) => {
  console.error(JSON.stringify({ ts: new Date().toISOString(), level: 'error', event: 'unhandled_rejection', message: reason instanceof Error ? reason.message : String(reason) }));
});
process.on('uncaughtException', (err) => {
  console.error(JSON.stringify({ ts: new Date().toISOString(), level: 'error', event: 'uncaught_exception', message: err.message }));
  void gracefulShutdown('uncaughtException');
});
