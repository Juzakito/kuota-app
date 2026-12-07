// Ciclo centralizado de mantenimiento (usado tanto por server.ts como por Vercel Schedules api/maintenance.mjs
// y POST /api/v1/internal/maintenance/run). Cada tarea usa candado distribuido withLeaderLock para idempotencia.
import { verifyAuditChain } from '../security/audit.js';
import { pruneSecurityTables } from '../security/guards.js';
import { complaintsDigest } from './complaints.js';
import { runDueDailyCloses } from './dailyClose.service.js';
import { runOpenWaWatchdog } from './openWaWatchdog.service.js';
import {
  processPendingOutboxJobs,
  reapExpiredAgenticCheckoutsAndOrders,
  withLeaderLock
} from './resilience.service.js';

export interface MaintenanceSummary {
  ok: boolean;
  execution_id: string | null;
  started_at: string;
  duration_ms: number;
  jobs: Record<string, { ok: boolean; result?: unknown; error?: string }>;
}

async function runLockedJob(
  lockKey: string,
  fn: () => Promise<unknown>
): Promise<{ ok: boolean; result?: unknown; error?: string }> {
  try {
    const res = await withLeaderLock(lockKey, fn);
    return { ok: true, result: res };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : String(err) };
  }
}

export async function runMaintenanceCycle(opts?: { executionId?: string }): Promise<MaintenanceSummary> {
  const startedAt = new Date().toISOString();
  const t0 = Date.now();
  const jobs: MaintenanceSummary['jobs'] = {};

  jobs.outbox = await runLockedJob('cron:outbox_worker', () => processPendingOutboxJobs(25));
  jobs.agentic_reaper = await runLockedJob('cron:agentic_reaper', () => reapExpiredAgenticCheckoutsAndOrders());
  jobs.daily_close = await runLockedJob('cron:daily_close', () => runDueDailyCloses());
  jobs.openwa_watchdog = await runLockedJob('cron:openwa_watchdog', () => runOpenWaWatchdog());
  jobs.security_prune = await runLockedJob('cron:security_prune', () => pruneSecurityTables());
  jobs.complaints = await runLockedJob('cron:complaints', () => complaintsDigest());
  jobs.audit_chain = await runLockedJob('cron:audit_chain', async () => {
    const r = await verifyAuditChain();
    if (!r.ok) console.error('[ALERTA-SEGURIDAD] La cadena de la bitácora está rota', JSON.stringify(r));
    return r;
  });

  const ok = Object.values(jobs).every((j) => j.ok);
  return {
    ok,
    execution_id: opts?.executionId ?? null,
    started_at: startedAt,
    duration_ms: Date.now() - t0,
    jobs
  };
}
