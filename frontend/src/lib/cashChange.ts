export const PERU_CASH_BILLS_CENTS = [1000, 2000, 5000, 10000] as const;

export interface CashChangeResult {
  status: 'EMPTY' | 'EXACT' | 'CHANGE' | 'SHORT';
  changeCents: number;
  missingCents: number;
}

/** Calcula vuelto o faltante en efectivo en céntimos sin errores de punto flotante. */
export function calculateCashChange(totalCents: number, receivedCents: number): CashChangeResult {
  const safeTotal = Number.isFinite(totalCents) ? Math.max(0, Math.round(totalCents)) : 0;
  const safeRec = Number.isFinite(receivedCents) ? Math.max(0, Math.round(receivedCents)) : 0;

  if (safeTotal === 0 || safeRec === 0) {
    return { status: 'EMPTY', changeCents: 0, missingCents: 0 };
  }
  if (safeRec === safeTotal) {
    return { status: 'EXACT', changeCents: 0, missingCents: 0 };
  }
  if (safeRec > safeTotal) {
    return { status: 'CHANGE', changeCents: safeRec - safeTotal, missingCents: 0 };
  }
  return { status: 'SHORT', changeCents: 0, missingCents: safeTotal - safeRec };
}

/** Devuelve los billetes peruanos sugeridos según el total a cobrar (agrega S/ 200 si supera S/ 100). */
export function cashBillSuggestions(totalCents: number): number[] {
  const bills: number[] = [...PERU_CASH_BILLS_CENTS];
  if (Number.isFinite(totalCents) && totalCents > 10000) {
    bills.push(20000);
  }
  return bills;
}
