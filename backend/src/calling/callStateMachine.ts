// Máquina de Estados Finitos (FSM) estricta estilo Genesys Cloud Conversations API.
// Impide transiciones ilegales (ej. poner en HOLD una llamada COMPLETED o BLOCKED_DNC),
// garantiza idempotencia ante eventos duplicados de Asterisk/WebRTC y mapea códigos Q.850/SIP.

export type CallState =
  | 'QUEUED'
  | 'DIALING'
  | 'RINGING'
  | 'AMD_CHECK'
  | 'ANSWERED'
  | 'IN_PROGRESS'
  | 'ON_HOLD'
  | 'WRAP_UP'
  | 'COMPLETED'
  | 'NO_ANSWER'
  | 'BUSY'
  | 'VOICEMAIL'
  | 'ABANDONED'
  | 'FAILED'
  | 'BLOCKED_DNC'
  | 'BLOCKED_HOURS';

export const TERMINAL_CALL_STATES = new Set<CallState>([
  'COMPLETED',
  'NO_ANSWER',
  'BUSY',
  'VOICEMAIL',
  'ABANDONED',
  'FAILED',
  'BLOCKED_DNC',
  'BLOCKED_HOURS'
]);

const ALLOWED_TRANSITIONS: Record<CallState, ReadonlySet<CallState>> = {
  QUEUED: new Set(['DIALING', 'RINGING', 'ABANDONED', 'FAILED', 'BLOCKED_DNC', 'BLOCKED_HOURS']),
  DIALING: new Set(['RINGING', 'AMD_CHECK', 'ANSWERED', 'IN_PROGRESS', 'NO_ANSWER', 'BUSY', 'VOICEMAIL', 'ABANDONED', 'FAILED']),
  RINGING: new Set(['AMD_CHECK', 'ANSWERED', 'IN_PROGRESS', 'NO_ANSWER', 'BUSY', 'VOICEMAIL', 'ABANDONED', 'FAILED']),
  AMD_CHECK: new Set(['ANSWERED', 'IN_PROGRESS', 'VOICEMAIL', 'ABANDONED', 'NO_ANSWER', 'FAILED']),
  ANSWERED: new Set(['IN_PROGRESS', 'ON_HOLD', 'WRAP_UP', 'COMPLETED', 'FAILED']),
  IN_PROGRESS: new Set(['ON_HOLD', 'WRAP_UP', 'COMPLETED', 'FAILED']),
  ON_HOLD: new Set(['IN_PROGRESS', 'WRAP_UP', 'COMPLETED', 'FAILED']),
  WRAP_UP: new Set(['COMPLETED']),
  COMPLETED: new Set([]),
  NO_ANSWER: new Set(['COMPLETED']),
  BUSY: new Set(['COMPLETED']),
  VOICEMAIL: new Set(['COMPLETED']),
  ABANDONED: new Set(['COMPLETED']),
  FAILED: new Set(['COMPLETED']),
  BLOCKED_DNC: new Set([]),
  BLOCKED_HOURS: new Set([])
};

export interface TransitionDecision {
  allowed: boolean;
  idempotent: boolean;
  from: CallState;
  to: CallState;
  reason?: string;
}

export function validateCallTransition(currentRaw: string, next: CallState): TransitionDecision {
  const from = (String(currentRaw || 'QUEUED').toUpperCase() as CallState);
  if (from === next) {
    return { allowed: true, idempotent: true, from, to: next };
  }
  const allowedTargets = ALLOWED_TRANSITIONS[from];
  if (!allowedTargets) {
    return { allowed: false, idempotent: false, from, to: next, reason: `Estado actual desconocido: ${from}` };
  }
  if (!allowedTargets.has(next)) {
    return {
      allowed: false,
      idempotent: false,
      from,
      to: next,
      reason: `Transición inválida ${from} → ${next} (la llamada ya está en estado ${from}).`
    };
  }
  return { allowed: true, idempotent: false, from, to: next };
}

export function isTerminalCallState(status: string): boolean {
  return TERMINAL_CALL_STATES.has(String(status || '').toUpperCase() as CallState);
}

/**
 * Traduce códigos estándar ITU-T Q.850 (Asterisk ChannelDestroyed.cause) a acciones de Kuota CX.
 */
export function mapQ850CauseToAction(
  cause: number,
  wasAnswered: boolean
): 'HANGUP' | 'BUSY' | 'NO_ANSWER' | 'ABANDON' {
  if (wasAnswered) return 'HANGUP';
  switch (cause) {
    case 17: // User busy
    case 34: // No circuit/channel available
      return 'BUSY';
    case 18: // No user responding
    case 19: // No answer from user
    case 20: // Subscriber absent
    case 102: // Recovery on timer expiry
      return 'NO_ANSWER';
    case 16: // Normal call clearing before answer (caller cancelled or remote hung up)
    case 21: // Call rejected
    default:
      return 'NO_ANSWER';
  }
}
