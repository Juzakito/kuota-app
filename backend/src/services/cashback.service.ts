// Servicio de Cashback 2.5% (Fase 4 · Documento de Producto Kuota pp. 5-6).
// Fórmula exacta: diferencia entre comisión promedio POS tradicional (3.5%) y comisión base Kuota Payments (1%, mín. S/ 4.50).
// Ejemplos verificados:
//   S/ 500   -> 3.5% = S/ 17.50, Kuota 1% = S/ 5.00  -> Cashback S/ 12.50
//   S/ 1,000 -> 3.5% = S/ 35.00, Kuota 1% = S/ 10.00 -> Cashback S/ 25.00
//   S/ 5,000 -> 3.5% = S/ 175.00, Kuota 1% = S/ 50.00 -> Cashback S/ 125.00
import type { db as coreDb } from '../db/client.js';
import { config } from '../security/config.js';
import { randomId } from '../security/crypto.js';
import { computeFees } from '../security/pricing.js';
import { formatSoles, nowIso } from '../security/time.js';

export const MARKET_POS_BENCHMARK_RATE = 0.035;

export function computeCashbackCents(amountCents: number, feeBps = config.feeBps): number {
  if (!Number.isFinite(amountCents) || amountCents <= 0) return 0;
  const marketFee = Math.round(amountCents * MARKET_POS_BENCHMARK_RATE);
  const kuotaBase = computeFees(amountCents, feeBps).base;
  return Math.max(0, marketFee - kuotaBase);
}

/**
 * Acredita de forma idempotente el Cashback 2.5% al comercio por un cobro Kuota Payments confirmado.
 * Compatible tanto con coreDb (kuota_core_rw) como con paymentsDb (kuota_payments_rw).
 */
export async function creditCashbackForPosSale(
  dbHandle: Pick<typeof coreDb, 'prepare'>,
  merchantId: string,
  saleId: string,
  amountCents: number,
  timestampIso = nowIso()
): Promise<number> {
  const cashbackCents = computeCashbackCents(amountCents);
  if (cashbackCents <= 0) return 0;

  const ins = await dbHandle
    .prepare(
      `INSERT INTO public.cashback_ledger (id, merchant_id, kind, amount_cents, discount_bonus_cents, ref_id, description, created_at)
       VALUES (?, ?, 'EARNED', ?, 0, ?, ?, ?)
       ON CONFLICT DO NOTHING`
    )
    .run(
      randomId('cbk', 8),
      merchantId,
      cashbackCents,
      saleId,
      `Cashback 2.5% por venta de ${formatSoles(amountCents)}`,
      timestampIso
    );

  if (ins.changes === 0) return 0;

  await dbHandle
    .prepare(
      `INSERT INTO public.merchant_cashback_wallets (merchant_id, balance_cents, total_earned_cents, total_spent_network_cents, total_withdrawn_cents, updated_at)
       VALUES (?, ?, ?, 0, 0, ?)
       ON CONFLICT (merchant_id) DO UPDATE SET
         balance_cents = public.merchant_cashback_wallets.balance_cents + excluded.balance_cents,
         total_earned_cents = public.merchant_cashback_wallets.total_earned_cents + excluded.total_earned_cents,
         updated_at = excluded.updated_at`
    )
    .run(merchantId, cashbackCents, cashbackCents, timestampIso);

  return cashbackCents;
}

/**
 * Revierte proporcionalmente (clawback P0-05) el Cashback 2.5% cuando un cobro es reembolsado o rechazado.
 * Idempotente por refundId; reduce balance_cents (piso 0 en wallet y registro inmutable 'REVERSED' en ledger).
 */
export async function reverseCashbackForRefund(
  dbHandle: Pick<typeof coreDb, 'prepare'>,
  merchantId: string,
  refundId: string,
  refundedAmountCents: number,
  originalAmountCents: number,
  timestampIso = nowIso()
): Promise<number> {
  if (!Number.isFinite(refundedAmountCents) || refundedAmountCents <= 0 || originalAmountCents <= 0) return 0;
  const fullCashback = computeCashbackCents(originalAmountCents);
  if (fullCashback <= 0) return 0;
  const clawbackCents = Math.min(fullCashback, Math.round((refundedAmountCents / originalAmountCents) * fullCashback));
  if (clawbackCents <= 0) return 0;

  const ins = await dbHandle
    .prepare(
      `INSERT INTO public.cashback_ledger (id, merchant_id, kind, amount_cents, discount_bonus_cents, ref_id, description, created_at)
       VALUES (?, ?, 'REVERSED', ?, 0, ?, ?, ?)
       ON CONFLICT DO NOTHING`
    )
    .run(
      randomId('cbkr', 8),
      merchantId,
      -clawbackCents,
      refundId,
      `Reversa cashback por reembolso de ${formatSoles(refundedAmountCents)}`,
      timestampIso
    );
  if (ins.changes === 0) return 0;

  await dbHandle
    .prepare(
      `UPDATE public.merchant_cashback_wallets
       SET balance_cents = GREATEST(0, balance_cents - ?),
           updated_at = ?
       WHERE merchant_id = ?`
    )
    .run(clawbackCents, timestampIso, merchantId);

  return clawbackCents;
}
