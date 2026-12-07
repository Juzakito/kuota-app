// Bus de eventos en tiempo real (SSE) para Kuota CX: actualiza el Wallboard del supervisor,
// cambios de estado de agentes, eventos de llamadas, AMD y alertas del marcador predictivo en < 100 ms.
import { EventEmitter } from 'node:events';
import type { Response } from 'express';

export type CallingEventType =
  | 'call_updated'
  | 'agent_status'
  | 'campaign_updated'
  | 'list_refreshed'
  | 'dnc_updated'
  | 'pacer_tick'
  | 'transcript_ready'
  | 'callback_due'
  | 'inbound_call'
  | 'telephony_bridge';

export interface CallingRealtimeEvent {
  type: CallingEventType;
  ts: string;
  payload: Record<string, unknown>;
}

const emitter = new EventEmitter();
emitter.setMaxListeners(500);
const openStreams = new Set<Response>();

export function broadcastCallingEvent(type: CallingEventType, payload: Record<string, unknown>) {
  const ev: CallingRealtimeEvent = { type, ts: new Date().toISOString(), payload };
  emitter.emit('cx', ev);
}

export function attachCallingSseStream(res: Response) {
  res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
  res.setHeader('Cache-Control', 'no-cache, no-transform');
  res.setHeader('Connection', 'keep-alive');
  res.setHeader('X-Accel-Buffering', 'no');
  res.flushHeaders?.();
  openStreams.add(res);

  const send = (event: string, data: unknown) => {
    if (res.writableEnded) return;
    res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
  };

  send('connected', { ts: new Date().toISOString(), service: 'kuota-cx' });

  const onEvent = (ev: CallingRealtimeEvent) => send(ev.type, ev);
  emitter.on('cx', onEvent);

  const heartbeat = setInterval(() => {
    if (!res.writableEnded) res.write(': ping\n\n');
  }, 20_000);
  heartbeat.unref?.();

  const cleanup = () => {
    clearInterval(heartbeat);
    emitter.off('cx', onEvent);
    openStreams.delete(res);
  };
  res.on('close', cleanup);
  res.on('error', cleanup);
}

export function closeAllCallingStreams() {
  for (const res of openStreams) {
    try {
      res.end();
    } catch {
      /* ignorar al cerrar */
    }
  }
  openStreams.clear();
}

export function getActiveCallingStreamsCount() {
  return openStreams.size;
}
