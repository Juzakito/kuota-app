// Enrutador Resiliente de Troncales SIP estilo Genesys Cloud BYOC Trunks:
// Implementa Circuit Breaker (CLOSED -> OPEN -> HALF_OPEN), failover automático entre
// troncal principal (ej. Zadarma) y respaldo (ej. Telnyx/Twilio/carrier local Perú),
// y telemetría por troncal para Wallboard y Prometheus.

export type CircuitState = 'CLOSED' | 'OPEN' | 'HALF_OPEN';

export interface TrunkHealthSnapshot {
  trunk: string;
  priority: number;
  circuit_state: CircuitState;
  consecutive_failures: number;
  total_attempts: number;
  total_successes: number;
  total_failures: number;
  avg_latency_ms: number;
  last_error: string | null;
  opened_until: string | null;
  last_used_at: string | null;
}

interface TrunkStatsInternal {
  consecutiveFailures: number;
  totalAttempts: number;
  totalSuccesses: number;
  totalFailures: number;
  totalLatencyMs: number;
  openedUntilMs: number;
  lastError: string | null;
  lastUsedAt: string | null;
}

const FAILURE_THRESHOLD = Math.max(2, Number(process.env.KUOTA_CX_CB_FAILURE_THRESHOLD) || 3);
const COOLDOWN_MS = Math.max(10_000, Number(process.env.KUOTA_CX_CB_COOLDOWN_MS) || 45_000);

const trunkStats = new Map<string, TrunkStatsInternal>();

function getOrCreateStats(trunk: string): TrunkStatsInternal {
  let st = trunkStats.get(trunk);
  if (!st) {
    st = {
      consecutiveFailures: 0,
      totalAttempts: 0,
      totalSuccesses: 0,
      totalFailures: 0,
      totalLatencyMs: 0,
      openedUntilMs: 0,
      lastError: null,
      lastUsedAt: null
    };
    trunkStats.set(trunk, st);
  }
  return st;
}

export function getConfiguredTrunkChain(preferredTrunk?: string, env: NodeJS.ProcessEnv = process.env): string[] {
  const primary = (preferredTrunk || env.ASTERISK_SIP_TRUNK || 'peru-sip-trunk').trim();
  const fallbacks = (env.ASTERISK_SIP_FALLBACK_TRUNKS || '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
  const unique: string[] = [];
  for (const t of [primary, ...fallbacks]) {
    if (t && !unique.includes(t)) unique.push(t);
  }
  return unique.length > 0 ? unique : ['peru-sip-trunk'];
}

export function getCircuitState(trunk: string, nowMs = Date.now()): CircuitState {
  const st = getOrCreateStats(trunk);
  if (st.openedUntilMs > nowMs) return 'OPEN';
  if (st.openedUntilMs > 0 && st.openedUntilMs <= nowMs) return 'HALF_OPEN';
  return 'CLOSED';
}

export function selectOrderedTrunksForCall(preferredTrunk?: string, nowMs = Date.now()): string[] {
  const chain = getConfiguredTrunkChain(preferredTrunk);
  const healthy: string[] = [];
  const halfOpen: string[] = [];
  const open: string[] = [];

  for (const trunk of chain) {
    const state = getCircuitState(trunk, nowMs);
    if (state === 'CLOSED') healthy.push(trunk);
    else if (state === 'HALF_OPEN') halfOpen.push(trunk);
    else open.push(trunk);
  }

  // Preferir troncales sanos, luego pruebas HALF_OPEN; si todos están OPEN, intentar el primero como último recurso
  const candidates = [...healthy, ...halfOpen];
  return candidates.length > 0 ? candidates : open.slice(0, 1);
}

export function recordTrunkOutcome(opts: {
  trunk: string;
  ok: boolean;
  latencyMs: number;
  error?: string;
  nowMs?: number;
}): CircuitState {
  const now = opts.nowMs ?? Date.now();
  const st = getOrCreateStats(opts.trunk);
  st.totalAttempts += 1;
  st.totalLatencyMs += Math.max(0, Math.round(opts.latencyMs));
  st.lastUsedAt = new Date(now).toISOString();

  if (opts.ok) {
    st.totalSuccesses += 1;
    st.consecutiveFailures = 0;
    st.openedUntilMs = 0;
    st.lastError = null;
    return 'CLOSED';
  }

  st.totalFailures += 1;
  st.consecutiveFailures += 1;
  st.lastError = (opts.error || 'Trunk error').slice(0, 180);
  if (st.consecutiveFailures >= FAILURE_THRESHOLD) {
    st.openedUntilMs = now + COOLDOWN_MS;
    return 'OPEN';
  }
  return getCircuitState(opts.trunk, now);
}

export function getAllTrunkHealthSnapshots(nowMs = Date.now()): TrunkHealthSnapshot[] {
  const chain = getConfiguredTrunkChain();
  const allNames = Array.from(new Set([...chain, ...trunkStats.keys()]));
  return allNames.map((trunk, idx) => {
    const st = getOrCreateStats(trunk);
    const state = getCircuitState(trunk, nowMs);
    return {
      trunk,
      priority: idx + 1,
      circuit_state: state,
      consecutive_failures: st.consecutiveFailures,
      total_attempts: st.totalAttempts,
      total_successes: st.totalSuccesses,
      total_failures: st.totalFailures,
      avg_latency_ms: st.totalAttempts > 0 ? Math.round(st.totalLatencyMs / st.totalAttempts) : 0,
      last_error: st.lastError,
      opened_until: state === 'OPEN' ? new Date(st.openedUntilMs).toISOString() : null,
      last_used_at: st.lastUsedAt
    };
  });
}

export function resetCarrierRouterForTests() {
  trunkStats.clear();
}
