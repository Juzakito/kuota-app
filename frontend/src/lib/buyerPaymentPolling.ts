export const BUYER_PAYMENT_POLL_INTERVAL_MS = 4_000;

export const isBuyerOrderPaymentPending = (status: string): boolean =>
  status === 'PENDING' || status === 'PENDING_PAYMENT';

const PAID_ORDER_STATUSES = ['PAID', 'ACCEPTED', 'SHIPPED', 'DELIVERED', 'FULFILLED'];

export const isBuyerOrderPaymentConfirmed = (status: string): boolean =>
  PAID_ORDER_STATUSES.includes(status);

export const isBuyerOrderPaymentFailed = (status: string): boolean =>
  status === 'FAILED';

export function hasBuyerPendingPaymentDetails<T extends { status: string; payment?: unknown | null }>(
  order: T | null | undefined
): order is T & { payment: NonNullable<T['payment']> } {
  return Boolean(order && isBuyerOrderPaymentPending(order.status) && order.payment);
}

export function startBuyerOrderPaymentPolling(
  view: string,
  status: string,
  refresh: () => void | Promise<void>,
  scheduler: Pick<Window, 'setInterval' | 'clearInterval'> = window
): () => void {
  if (view !== 'B4' || !isBuyerOrderPaymentPending(status)) return () => {};

  const timer = scheduler.setInterval(() => {
    void refresh();
  }, BUYER_PAYMENT_POLL_INTERVAL_MS);

  return () => scheduler.clearInterval(timer);
}
