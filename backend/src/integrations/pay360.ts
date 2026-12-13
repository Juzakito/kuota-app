// Cliente de la API pública de 360pay (https://api.360pay.pe/docs).
//   Sandbox:    https://sandbox.api.360pay.pe/v1
//   Producción: https://api.360pay.pe/v1
// Autenticación: cabecera x-api-key. Montos en soles (decimal), no en céntimos.
// Se activa solo si hay KUOTA_360PAY_API_KEY; si no, Kuota usa su simulador local.
import { MIN_FEE_CENTS } from '../security/pricing.js';

const BASE = (process.env.KUOTA_360PAY_BASE_URL || 'https://sandbox.api.360pay.pe/v1').replace(/\/+$/, '');
const TIMEOUT_MS = 10_000;

export const pay360Enabled = () => !!process.env.KUOTA_360PAY_API_KEY;
export const isPay360Production = () =>
  pay360Enabled() && !/sandbox|localhost|127\.0\.0\.1/i.test(process.env.KUOTA_360PAY_BASE_URL || BASE);

export class Pay360Error extends Error {
  constructor(
    readonly status: number,
    message: string,
    readonly body: unknown = null
  ) {
    super(message);
    this.name = 'Pay360Error';
  }
}

async function request<T>(method: string, path: string, body?: unknown): Promise<T> {
  const key = process.env.KUOTA_360PAY_API_KEY;
  if (!key) throw new Pay360Error(0, '360pay no está configurado (KUOTA_360PAY_API_KEY).');
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
  try {
    const res = await fetch(`${process.env.KUOTA_360PAY_BASE_URL?.replace(/\/+$/, '') || BASE}${path}`, {
      method,
      headers: { 'x-api-key': key, 'Content-Type': 'application/json', Accept: 'application/json' },
      body: body === undefined ? undefined : JSON.stringify(body),
      signal: controller.signal
    });
    const json = (await res.json().catch(() => null)) as { success?: boolean; data?: T; message?: string } | null;
    if (!res.ok || json?.success === false) {
      throw new Pay360Error(res.status, json?.message || `360pay respondió ${res.status}`, json);
    }
    return (json?.data ?? json) as T;
  } catch (e) {
    if (e instanceof Pay360Error) throw e;
    throw new Pay360Error(0, `No se pudo conectar con 360pay: ${(e as Error).name === 'AbortError' ? 'tiempo agotado' : (e as Error).message}`);
  } finally {
    clearTimeout(timer);
  }
}

export const centsToSoles = (cents: number) => Math.round(cents) / 100;
export const solesToCents = (soles: number) => Math.round(soles * 100);

/** Tarifa fija confirmada de 360 Pay por operación: S/ 3.82 sin IGV (ACTPRD §6). */
export const PAY360_FIXED_FEE_CENTS = 382;
/** Comisión Kuota Payments: 1 % con mínimo S/ 4.50 + IGV (= S/ 5.31, alineado con pricing.ts). */
export const KUOTA_MIN_FEE_CENTS = MIN_FEE_CENTS;

export function computeStorePaymentFees(amountCents: number) {
  const kuotaFeeCents = Math.max(KUOTA_MIN_FEE_CENTS, Math.round(amountCents * 0.01));
  const pay360FeeCents = PAY360_FIXED_FEE_CENTS;
  const kuotaMarginCents = Math.max(0, kuotaFeeCents - pay360FeeCents);
  const igvOnKuotaFeeCents = Math.round(kuotaFeeCents * 0.18);
  const netToMerchantCents = Math.max(0, amountCents - kuotaFeeCents - igvOnKuotaFeeCents);
  return {
    kuota_fee_cents: kuotaFeeCents,
    igv_cents: igvOnKuotaFeeCents,
    pay360_fee_cents: pay360FeeCents,
    kuota_margin_cents: kuotaMarginCents,
    net_to_merchant_cents: netToMerchantCents
  };
}

export interface Pay360Business {
  _id: string;
  name: string;
  ruc?: string;
  destination_account?: string;
  destination_bank?: string;
}

export interface Pay360Customer {
  _id: string;
  name: string;
  coupon_code: string;
}

export interface Pay360Coupon {
  _id: string;
  customer_id?: string;
  business_id?: string;
  coupon_code: string;
  external_ref: string;
  amount: number;
  status: string;
  due_date?: string;
  expiry_date?: string;
  qr_payload?: string;
}

export interface Pay360SettlementCoupon {
  _id: string;
  external_ref?: string;
  amount: number;
  status?: string;
  paid_at?: string;
}

export const pay360 = {
  // Partner API (ACTPRD §6 & §9): alta de cada comercio con su cuenta de abono + webhook
  registerBusiness: (input: {
    name: string;
    ruc: string;
    destination_account: string;
    destination_bank: string;
    email?: string;
    phone?: string;
  }) => request<Pay360Business>('POST', '/businesses', input),
  registerBusinessHook: (businessId: string, input: { url: string; events: string[] }) =>
    request<{ _id: string; secret?: string }>('POST', `/businesses/${encodeURIComponent(businessId)}/hooks`, input),

  // Public / Partner Coupons API
  createCustomer: (input: { name: string; coupon_code: string; email?: string; phone?: string; document_type?: string; document_number?: string }) =>
    request<Pay360Customer>('POST', '/customers', input),
  createCoupon: (input: {
    customer_id?: string;
    business_id?: string;
    amount: number;
    external_ref: string;
    description?: string;
    due_date?: string;
    expiry_date?: string;
  }) => request<Pay360Coupon>('POST', '/coupons', input),
  getCoupon: (id: string) => request<Pay360Coupon>('GET', `/coupons/${encodeURIComponent(id)}`),
  annulCoupon: (id: string) => request<Pay360Coupon>('PUT', `/coupons/${encodeURIComponent(id)}/annul`),
  listSettlements: (page = 1, limit = 50) => request<{ _id: string; [k: string]: unknown }[]>('GET', `/settlements?page=${page}&limit=${limit}`),
  settlementCoupons: (id: string) => request<Pay360SettlementCoupon[]>('GET', `/settlements/${encodeURIComponent(id)}/coupons`)
};
