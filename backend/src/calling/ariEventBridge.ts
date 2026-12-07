// Puente de Eventos en Tiempo Real Asterisk ARI WebSocket (estilo Genesys Telephony Event Service).
// Escucha ChannelStateChange, ChannelDestroyed (causa Q.850) y ChannelDtmfReceived directamente
// desde Asterisk ARI con reconexión exponencial con jitter, sincronizando cx_calls y emitiendo SSE.
import { db } from '../db/database.js';
import { getTelephonyConfig } from './telephonyGateway.js';
import { mapQ850CauseToAction, isTerminalCallState } from './callStateMachine.js';
import { broadcastCallingEvent } from './callingEventsBus.js';

interface AriEventPayload {
  type?: string;
  cause?: number;
  cause_txt?: string;
  digit?: string;
  channel?: {
    id?: string;
    name?: string;
    state?: string;
    caller?: { number?: string };
    connected?: { number?: string };
  };
}

export interface AriBridgeStatus {
  enabled: boolean;
  connected: boolean;
  reconnect_attempts: number;
  events_processed: number;
  last_event_at: string | null;
  last_error: string | null;
}

type CallActionHandler = (opts: {
  callId: string;
  action: 'ANSWER' | 'HANGUP' | 'BUSY' | 'NO_ANSWER' | 'ABANDON' | 'DTMF';
  digit?: string;
  actor: string;
}) => Promise<unknown>;

let ws: WebSocket | null = null;
let reconnectTimer: ReturnType<typeof setTimeout> | null = null;
let stopped = true;
let connected = false;
let reconnectAttempts = 0;
let eventsProcessed = 0;
let lastEventAt: string | null = null;
let lastError: string | null = null;
let actionHandler: CallActionHandler | null = null;

async function handleAriEvent(ev: AriEventPayload) {
  const chId = ev.channel?.id;
  if (!chId) return;

  eventsProcessed += 1;
  lastEventAt = new Date().toISOString();

  // Buscar llamada en Kuota CX por external_call_id o id directo
  const call = await db.get<{ id: string; status: string; answered_at: string | null }>(
    'SELECT id, status, answered_at FROM cx_calls WHERE external_call_id = ? OR id = ? LIMIT 1',
    chId,
    chId
  );
  if (!call || !actionHandler) return;

  if (ev.type === 'ChannelStateChange' && ev.channel?.state === 'Up') {
    if (!isTerminalCallState(call.status) && call.status !== 'IN_PROGRESS' && call.status !== 'ON_HOLD') {
      await actionHandler({ callId: call.id, action: 'ANSWER', actor: 'asterisk-ari-bridge' }).catch(() => {});
    }
    return;
  }

  if (ev.type === 'ChannelDtmfReceived' && ev.digit) {
    if (!isTerminalCallState(call.status)) {
      await actionHandler({ callId: call.id, action: 'DTMF', digit: ev.digit, actor: 'asterisk-ari-bridge' }).catch(() => {});
    }
    return;
  }

  if (ev.type === 'ChannelDestroyed') {
    if (!isTerminalCallState(call.status) && call.status !== 'WRAP_UP') {
      const cause = Number(ev.cause ?? 16);
      const act = mapQ850CauseToAction(cause, Boolean(call.answered_at));
      await actionHandler({ callId: call.id, action: act, actor: 'asterisk-ari-bridge' }).catch(() => {});
    }
  }
}

function scheduleReconnect() {
  if (stopped || reconnectTimer) return;
  reconnectAttempts += 1;
  const base = Math.min(30_000, 1500 * Math.pow(1.8, Math.min(reconnectAttempts, 6)));
  const jitter = Math.round(Math.random() * 800);
  reconnectTimer = setTimeout(() => {
    reconnectTimer = null;
    connectOnce();
  }, base + jitter);
  reconnectTimer.unref?.();
}

function connectOnce() {
  if (stopped) return;
  const cfg = getTelephonyConfig();
  if (!cfg.asterisk.configured || cfg.activeProvider !== 'ASTERISK_ARI') return;
  if (typeof globalThis.WebSocket !== 'function') {
    lastError = 'WebSocket global no disponible en este runtime Node.';
    return;
  }

  const wsBase = cfg.asterisk.ariUrl.replace(/^http:/i, 'ws:').replace(/^https:/i, 'wss:');
  const qs = new URLSearchParams({
    api_key: `${cfg.asterisk.ariUser}:${cfg.asterisk.ariPassword}`,
    app: cfg.asterisk.ariApp,
    subscribeAll: 'true'
  });
  const url = `${wsBase}/ari/events?${qs.toString()}`;

  try {
    const sock = new WebSocket(url);
    ws = sock;

    sock.addEventListener('open', () => {
      connected = true;
      reconnectAttempts = 0;
      lastError = null;
      broadcastCallingEvent('telephony_bridge', { connected: true, provider: 'ASTERISK_ARI' });
    });

    sock.addEventListener('message', (msgEv) => {
      try {
        const parsed = JSON.parse(String(msgEv.data || '{}')) as AriEventPayload;
        void handleAriEvent(parsed).catch(() => {});
      } catch {
        /* ignorar frames no JSON */
      }
    });

    sock.addEventListener('error', () => {
      lastError = 'Error de socket hacia Asterisk ARI /ari/events';
    });

    sock.addEventListener('close', () => {
      if (ws === sock) ws = null;
      const wasConn = connected;
      connected = false;
      if (wasConn) broadcastCallingEvent('telephony_bridge', { connected: false, provider: 'ASTERISK_ARI' });
      scheduleReconnect();
    });
  } catch (e) {
    lastError = e instanceof Error ? e.message : String(e);
    scheduleReconnect();
  }
}

export function startAriEventBridge(onCallAction: CallActionHandler) {
  const cfg = getTelephonyConfig();
  actionHandler = onCallAction;
  if (!cfg.asterisk.configured || cfg.activeProvider !== 'ASTERISK_ARI') return;
  if (!stopped) return;
  stopped = false;
  connectOnce();
}

export function stopAriEventBridge() {
  stopped = true;
  connected = false;
  if (reconnectTimer) {
    clearTimeout(reconnectTimer);
    reconnectTimer = null;
  }
  if (ws) {
    try {
      ws.close();
    } catch {
      /* ignore */
    }
    ws = null;
  }
}

export function getAriBridgeStatus(): AriBridgeStatus {
  const cfg = getTelephonyConfig();
  return {
    enabled: cfg.asterisk.configured && cfg.activeProvider === 'ASTERISK_ARI',
    connected,
    reconnect_attempts: reconnectAttempts,
    events_processed: eventsProcessed,
    last_event_at: lastEventAt,
    last_error: lastError
  };
}
