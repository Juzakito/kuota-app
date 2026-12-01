// Servicio "Caja en Vivo" multi-celular (Kuota App v3.8):
//   - Permite al dueño generar un enlace / QR revocable de solo lectura para el celular del cajero.
//   - El cajero ve únicamente los pagos reales validados hoy (monto, pagador, canal, código de 3 dígitos y hora),
//     NUNCA totales diarios, saldos, líneas de crédito ni configuración de cuenta.
import { db } from '../db/database.js';
import { decryptSecret, encryptSecret, randomId, randomToken, sha256Hex } from '../security/crypto.js';
import { limaDate, nowIso } from '../security/time.js';
import { emitCashierRevoked } from './paymentEventsBus.js';

export interface CashierLinkInfo {
  id: string;
  label: string;
  token: string;
  path: string;
  active: boolean;
  created_at: string;
  last_used_at: string | null;
}

export interface CashierFeedItem {
  id: string;
  amount_cents: number;
  source: string;
  payer_name: string | null;
  concept: string | null;
  operation_ref: string | null;
  security_code: string | null;
  occurred_at: string;
}

export interface CashierFeedResponse {
  merchant_name: string;
  label: string;
  date_lima: string;
  server_time: string;
  items: CashierFeedItem[];
}

function limaTodayStartIso(): string {
  const [y, m, d] = limaDate().split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d, 5, 0, 0)).toISOString();
}

export function extractSecurityDigits(opRef: string | null | undefined): string | null {
  if (!opRef) return null;
  const m = /SEG-(\d{3,4})/i.exec(opRef);
  if (m?.[1]) return m[1];
  const digits = opRef.replace(/\D/g, '');
  return digits.length >= 3 && digits.length <= 4 ? digits : null;
}

export async function getActiveCashierLink(merchantId: string): Promise<CashierLinkInfo | null> {
  const row = (await db
    .prepare(
      `SELECT id, label, token_enc, active, created_at, last_used_at
       FROM cashier_access_tokens
       WHERE merchant_id = ? AND active = TRUE
       ORDER BY created_at DESC
       LIMIT 1`
    )
    .get(merchantId)) as
    | {
        id: string;
        label: string;
        token_enc: string;
        active: boolean | number;
        created_at: string;
        last_used_at: string | null;
      }
    | undefined;
  if (!row) return null;
  const token = decryptSecret(row.token_enc);
  if (!token) return null;
  return {
    id: row.id,
    label: row.label,
    token,
    path: `/caja/${token}`,
    active: Boolean(row.active),
    created_at: row.created_at,
    last_used_at: row.last_used_at
  };
}

export async function createOrRotateCashierLink(merchantId: string, labelInput?: string): Promise<CashierLinkInfo> {
  const now = nowIso();
  const label = (typeof labelInput === 'string' ? labelInput.trim().slice(0, 60) : '') || 'Caja principal';
  const token = randomToken(20); // 160 bits de entropía URL-safe
  const tokenHash = sha256Hex(token);
  const tokenEnc = encryptSecret(token);
  const id = randomId('caj');

  await db.tx(async () => {
    await db
      .prepare('UPDATE cashier_access_tokens SET active = FALSE, revoked_at = ? WHERE merchant_id = ? AND active = TRUE')
      .run(now, merchantId);
    await db
      .prepare(
        `INSERT INTO cashier_access_tokens (id, merchant_id, label, token_hash, token_enc, active, created_at)
         VALUES (?, ?, ?, ?, ?, TRUE, ?)`
      )
      .run(id, merchantId, label, tokenHash, tokenEnc, now);
  });
  emitCashierRevoked(merchantId);

  return {
    id,
    label,
    token,
    path: `/caja/${token}`,
    active: true,
    created_at: now,
    last_used_at: null
  };
}

export async function revokeCashierLinks(merchantId: string): Promise<{ revoked: boolean }> {
  const now = nowIso();
  await db
    .prepare('UPDATE cashier_access_tokens SET active = FALSE, revoked_at = ? WHERE merchant_id = ? AND active = TRUE')
    .run(now, merchantId);
  emitCashierRevoked(merchantId);
  return { revoked: true };
}

export async function resolveCashierToken(token: string): Promise<{
  id: string;
  merchant_id: string;
  merchant_name: string;
  label: string;
} | null> {
  const clean = String(token || '').trim();
  if (clean.length < 16 || clean.length > 96) return null;
  const hash = sha256Hex(clean);
  const row = (await db
    .prepare(
      `SELECT t.id, t.merchant_id, t.label, m.business_name
       FROM cashier_access_tokens t
       JOIN merchant_profiles m ON m.id = t.merchant_id
       WHERE t.token_hash = ? AND t.active = TRUE
       LIMIT 1`
    )
    .get(hash)) as { id: string; merchant_id: string; label: string; business_name: string } | undefined;
  if (!row) return null;

  await db.prepare('UPDATE cashier_access_tokens SET last_used_at = ? WHERE id = ?').run(nowIso(), row.id).catch(() => {});

  return {
    id: row.id,
    merchant_id: row.merchant_id,
    merchant_name: row.business_name || 'Comercio Kuota',
    label: row.label || 'Caja principal'
  };
}

export async function getCashierLiveFeed(token: string): Promise<CashierFeedResponse | null> {
  const ctx = await resolveCashierToken(token);
  if (!ctx) return null;

  const startIso = limaTodayStartIso();
  const rows = (await db
    .prepare(
      `SELECT id, amount_cents, source, payer_name, concept, operation_ref, occurred_at
       FROM sales
       WHERE merchant_id = ? AND status = 'VALIDATED' AND occurred_at >= ?
       ORDER BY occurred_at DESC
       LIMIT 30`
    )
    .all(ctx.merchant_id, startIso)) as Array<{
    id: string;
    amount_cents: number;
    source: string;
    payer_name: string | null;
    concept: string | null;
    operation_ref: string | null;
    occurred_at: string;
  }>;

  return {
    merchant_name: ctx.merchant_name,
    label: ctx.label,
    date_lima: limaDate(),
    server_time: nowIso(),
    items: rows.map((r) => ({
      id: r.id,
      amount_cents: Math.max(0, Number(r.amount_cents || 0)),
      source: String(r.source || 'YAPE').toUpperCase(),
      payer_name: r.payer_name || null,
      concept: r.concept || null,
      operation_ref: r.operation_ref || null,
      security_code: extractSecurityDigits(r.operation_ref),
      occurred_at: r.occurred_at
    }))
  };
}
