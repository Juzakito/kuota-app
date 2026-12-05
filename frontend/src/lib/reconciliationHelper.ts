// Utilidades puras de conciliación bancaria en tiempo real para UI móvil y pruebas unitarias.
export interface ReconciliationSummaryLike {
  matched_count: number;
  needs_review_count: number;
  unmatched_count: number;
  duplicate_alerts_count: number;
  reconciled_cents: number;
  pending_cents: number;
}

export function formatVoucherStatusLabel(status: string): string {
  switch (status) {
    case 'AUTO_MATCHED':
      return 'Conciliado automáticamente';
    case 'MANUAL_MATCHED':
      return 'Conciliado manualmente';
    case 'NEEDS_REVIEW':
      return 'Requiere revisión';
    case 'DUPLICATE_SUSPECT':
      return 'Alerta: voucher duplicado';
    case 'REJECTED':
      return 'Rechazado';
    default:
      return 'Esperando abono';
  }
}

export function formatConfidenceLabel(score: number): string {
  const s = Math.max(0, Math.min(100, Math.round(Number(score || 0))));
  if (s >= 85) return `Alta (${s}%)`;
  if (s >= 60) return `Media (${s}%)`;
  if (s > 0) return `Baja (${s}%)`;
  return 'Sin cruce';
}

export function computeReconciliationRatePct(summary: ReconciliationSummaryLike): number {
  const total = summary.matched_count + summary.needs_review_count + summary.unmatched_count;
  if (total <= 0) return 100;
  return Math.round((summary.matched_count / total) * 100);
}

export function formatOcrProviderLabel(provider?: string | null): string {
  switch (String(provider || '').toUpperCase()) {
    case 'GEMINI_VISION':
      return 'Visión IA (Gemini)';
    case 'OPENAI_VISION':
      return 'Visión IA (OpenAI)';
    case 'CAPTION_FALLBACK':
      return 'Captura WhatsApp';
    default:
      return 'Texto WhatsApp';
  }
}
