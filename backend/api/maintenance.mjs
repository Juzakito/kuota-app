// Vercel Schedules private function: ejecuta cada 15 min todas las tareas de mantenimiento de server.ts
// (outbox_worker, agentic_reaper, daily_close, openwa_watchdog, security_prune, complaints, audit_chain).
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { handleSchedule } from '@vercel/schedules';
import { initDatabase } from '../dist/db/database.js';
import { runMaintenanceCycle } from '../dist/services/maintenance.service.js';

const __dir = path.dirname(fileURLToPath(import.meta.url));
if (!process.env.KUOTA_MIGRATIONS_DIR) {
  process.env.KUOTA_MIGRATIONS_DIR = path.resolve(__dir, '../migrations');
}

export const POST = handleSchedule(async (metadata) => {
  await initDatabase();
  const summary = await runMaintenanceCycle({ executionId: metadata.executionId });
  console.log('[kuota-schedule]', JSON.stringify(summary));
});
