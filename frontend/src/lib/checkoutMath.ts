import type { BuyerNetworkDeliveryMethod } from '../api/v3';

export type CheckoutDeliveryType = 'PICKUP' | 'LOCAL' | 'PROVINCE';

export interface NormalizedDeliveryOption {
  type: CheckoutDeliveryType;
  label: string;
  feeCents: number;
  etaText: string;
}

const DEFAULT_LABELS: Record<CheckoutDeliveryType, string> = {
  PICKUP: 'Recojo en tienda',
  LOCAL: 'Delivery local',
  PROVINCE: 'Envío nacional'
};

const DEFAULT_ETAS: Record<CheckoutDeliveryType, string> = {
  PICKUP: 'Coordinado con la tienda',
  LOCAL: 'Hoy o mañana',
  PROVINCE: '2 a 5 días hábiles'
};

/** Normaliza los métodos de entrega de un comercio para el selector de compra. */
export function normalizeCheckoutDeliveryOptions(
  rawList: Array<string | BuyerNetworkDeliveryMethod> | undefined
): NormalizedDeliveryOption[] {
  if (!Array.isArray(rawList) || rawList.length === 0) {
    return [{ type: 'PICKUP', label: DEFAULT_LABELS.PICKUP, feeCents: 0, etaText: DEFAULT_ETAS.PICKUP }];
  }
  const seen = new Set<CheckoutDeliveryType>();
  const out: NormalizedDeliveryOption[] = [];
  for (const item of rawList) {
    const rawType = typeof item === 'string' ? item : item?.type;
    const upper = String(rawType || '').toUpperCase();
    if (upper !== 'PICKUP' && upper !== 'LOCAL' && upper !== 'PROVINCE') continue;
    const type = upper as CheckoutDeliveryType;
    if (seen.has(type)) continue;
    seen.add(type);
    const obj = typeof item === 'object' && item ? item : null;
    const feeCents = Math.max(0, Math.round(Number(obj?.fee_cents || 0)));
    out.push({
      type,
      label: (obj?.label && obj.label.trim()) || DEFAULT_LABELS[type],
      feeCents,
      etaText: (obj?.eta_text && obj.eta_text.trim()) || DEFAULT_ETAS[type]
    });
  }
  return out.length > 0
    ? out
    : [{ type: 'PICKUP', label: DEFAULT_LABELS.PICKUP, feeCents: 0, etaText: DEFAULT_ETAS.PICKUP }];
}

/** Etiqueta clara de disponibilidad para consumidores cotidianos (sin jerga técnica). */
export function availabilityBadge(stock: number | null | undefined): {
  label: string;
  tone: 'ok' | 'low' | 'out';
} {
  if (stock === null || stock === undefined) return { label: 'Disponible', tone: 'ok' };
  if (stock <= 0) return { label: 'Agotado', tone: 'out' };
  if (stock <= 3) return { label: stock === 1 ? '¡Última unidad!' : `¡Últimas ${stock}!`, tone: 'low' };
  return { label: 'Disponible ahora', tone: 'ok' };
}

/** Desglose exacto del total antes de confirmar la orden 360 Pay. */
export function computeCheckoutTotals(subtotalCents: number, deliveryFeeCents: number) {
  const safeSubtotal = Math.max(0, Math.round(subtotalCents));
  const safeDelivery = Math.max(0, Math.round(deliveryFeeCents));
  return {
    subtotalCents: safeSubtotal,
    deliveryFeeCents: safeDelivery,
    totalCents: safeSubtotal + safeDelivery,
    isFreeDelivery: safeDelivery === 0
  };
}
