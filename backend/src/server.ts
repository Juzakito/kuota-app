import 'dotenv/config';
import { createApp } from './app.js';
import { closeDatabases } from './db/database.js';
import { verifyAuditChain } from './security/audit.js';
import { pruneSecurityTables } from './security/guards.js';
import { complaintsDigest } from './services/complaints.js';
import { runDueDailyCloses } from './services/dailyClose.service.js';
import { runOpenWaWatchdog } from './services/openWaWatchdog.service.js';
import { closeAllPaymentStreams } from './services/paymentEventsBus.js';

const PORT = Number(process.env.PORT) || 3001;

const app = await createApp();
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

// Vigilancia de la bitácora inmutable: si la cadena de hashes se rompe, alguien tocó la base.
async function watchAuditChain() {
  try {
    const r = await verifyAuditChain();
    if (!r.ok) console.error('[ALERTA-SEGURIDAD] La cadena de la bitácora está rota', JSON.stringify(r));
  } catch (e) {
    console.error('[audit-watch]', e instanceof Error ? e.message : e);
  }
}
const tAuditInit = setTimeout(watchAuditChain, 30_000).unref();
const tAuditInt = setInterval(watchAuditChain, 60 * 60_000).unref();

// Reclamos por vencer (15 días hábiles): resumen diario a operaciones.
const watchComplaints = () => void complaintsDigest().catch((e) => console.error('[reclamos]', e instanceof Error ? e.message : e));
const tCompInit = setTimeout(watchComplaints, 60_000).unref();
const tCompInt = setInterval(watchComplaints, 60 * 60_000).unref();

// Cierre de caja diario automático (hora de Lima): revisa cada 10 minutos qué comercios llegaron a su hora.
const watchDailyClose = () =>
  void runDueDailyCloses().catch((e) => console.error('[daily-close]', e instanceof Error ? e.message : e));
const tCloseInit = setTimeout(watchDailyClose, 90_000).unref();
const tCloseInt = setInterval(watchDailyClose, 10 * 60_000).unref();

// Watchdog OpenWA (Kuota v4.0): detecta caídas de sesiones WhatsApp y alerta al comercio en vez de fallar en silencio.
const watchOpenWa = () =>
  void runOpenWaWatchdog().catch((e) => console.error('[openwa-watchdog]', e instanceof Error ? e.message : e));
const tWaInit = setTimeout(watchOpenWa, 120_000).unref();
const tWaInt = setInterval(watchOpenWa, 10 * 60_000).unref();

// Purga periódica de tablas temporales de seguridad (rate_limit_buckets >1h, idempotency_keys >7d).
const watchPrune = () =>
  void pruneSecurityTables().catch((e) => console.error('[security-prune]', e instanceof Error ? e.message : e));
const tPruneInit = setTimeout(watchPrune, 180_000).unref();
const tPruneInt = setInterval(watchPrune, 60 * 60_000).unref();

// Graceful shutdown (Kuota v3.9): drena peticiones en vuelo, cierra streams SSE y pools de Postgres sin cortar 5xx.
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
  closeAllPaymentStreams();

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
