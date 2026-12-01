// Bus pub/sub ligero en memoria para eventos de pago en tiempo real (SSE < 100 ms) — Kuota v3.9.
import { EventEmitter } from 'node:events';
import type { CashierFeedItem } from './cashierLink.service.js';

const bus = new EventEmitter();
bus.setMaxListeners(500);

const paymentChannel = (merchantId: string) => `payment:${merchantId}`;
const revokeChannel = (merchantId: string) => `cashier-revoke:${merchantId}`;

export function emitMerchantPayment(merchantId: string, item: CashierFeedItem) {
  if (!merchantId) return;
  bus.emit(paymentChannel(merchantId), item);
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
