// Bus pub/sub ligero en memoria para eventos de pago y sincronización Store Studio ↔ App en tiempo real (< 100 ms).
import { EventEmitter } from 'node:events';
import type { CashierFeedItem } from './cashierLink.service.js';

export type MerchantSyncTopic = 'store' | 'catalog' | 'collections' | 'orders' | 'delivery' | 'sales' | 'refunds';
export type MerchantSyncSource = 'studio' | 'app' | 'storefront' | 'agent' | 'system';

export interface MerchantSyncEvent {
  version: number;
  topic: MerchantSyncTopic;
  action: string;
  entity_id: string | null;
  source: MerchantSyncSource;
  ts: string;
}

const bus = new EventEmitter();
bus.setMaxListeners(1000);

const syncVersions = new Map<string, { version: number; lastEvent: MerchantSyncEvent | null }>();
const MAX_SYNC_STATES = 5000;

const paymentChannel = (merchantId: string) => `payment:${merchantId}`;
const revokeChannel = (merchantId: string) => `cashier-revoke:${merchantId}`;
const syncChannel = (merchantId: string) => `sync:${merchantId}`;

export function getMerchantSyncState(merchantId: string): { version: number; last_event: MerchantSyncEvent | null } {
  const st = syncVersions.get(merchantId);
  return { version: st?.version ?? 0, last_event: st?.lastEvent ?? null };
}

export function emitMerchantSync(
  merchantId: string,
  topic: MerchantSyncTopic,
  action: string,
  entityId: string | null = null,
  source: MerchantSyncSource = 'system'
): MerchantSyncEvent | null {
  if (!merchantId) return null;
  if (!syncVersions.has(merchantId) && syncVersions.size >= MAX_SYNC_STATES) {
    const oldestKey = syncVersions.keys().next().value;
    if (oldestKey) syncVersions.delete(oldestKey);
  }
  const prev = syncVersions.get(merchantId)?.version ?? 0;
  const ev: MerchantSyncEvent = {
    version: prev + 1,
    topic,
    action,
    entity_id: entityId,
    source,
    ts: new Date().toISOString()
  };
  syncVersions.set(merchantId, { version: ev.version, lastEvent: ev });
  bus.emit(syncChannel(merchantId), ev);
  return ev;
}

export function subscribeMerchantSync(
  merchantId: string,
  handler: (ev: MerchantSyncEvent) => void
): () => void {
  const ch = syncChannel(merchantId);
  bus.on(ch, handler);
  return () => {
    bus.off(ch, handler);
  };
}

export function emitMerchantPayment(merchantId: string, item: CashierFeedItem) {
  if (!merchantId) return;
  bus.emit(paymentChannel(merchantId), item);
  emitMerchantSync(merchantId, 'sales', 'payment.received', item.id ?? null, 'system');
}

export function subscribeMerchantPayments(
  merchantId: string,
  handler: (item: CashierFeedItem) => void
): () => void {
  const ch = paymentChannel(merchantId);
  bus.on(ch, handler);
  return () => {
    bus.off(ch, handler);
  };
}

export function emitCashierRevoked(merchantId: string) {
  if (!merchantId) return;
  bus.emit(revokeChannel(merchantId));
}

export function subscribeCashierRevoked(merchantId: string, handler: () => void): () => void {
  const ch = revokeChannel(merchantId);
  bus.on(ch, handler);
  return () => {
    bus.off(ch, handler);
  };
}

export function closeAllPaymentStreams() {
  bus.emit('shutdown');
}

export function onStreamShutdown(handler: () => void): () => void {
  bus.on('shutdown', handler);
  return () => {
    bus.off('shutdown', handler);
  };
}
