// Parser de notificaciones bancarias y de billeteras peruanas (espejo TS de KuotaNotificationService.kt · APK-004..006).
// Permite ejecutar suites de regresión automáticas con notificaciones reales de muestra y validar formatos en servidor.

export const ALLOWED_PAYMENT_PACKAGES = new Set([
  'com.bcp.innovacxion.yapeapp',
  'pe.com.yape.android',
  'com.yape.android',
  'com.bcp.bank.bcp',
  'pe.com.interbank.mobilebanking',
  'pe.bhp.interbank.homebanking',
  'com.bbva.nxt_peru',
  'pe.bbva.homebanking',
  'com.bbva.lukita',
  'pe.com.billetera.lukita',
  'pe.com.scotiabank.blpm.android.client',
  'pe.com.scotiabank.banca_movil',
  'pe.com.banbif.app',
  'pe.com.cajaarequipa.movil'
]);

const OUTGOING_PATTERN = /(enviaste|yapeaste|plineaste|pagaste|transferiste|retiraste|debitamos|compra aprobada|consumo)/i;
const INCOMING_PATTERN = /(te\s+yape[oó]|te\s+pline[oó]|te\s+envi[oó]|te\s+pag[oó]|recibiste|abono|dep[oó]sito|pago\s+recibido|transferencia\s+recibida|yape recibido|plin recibido)/i;
const AMOUNT_PATTERN = /(?:S\/\.?|PEN)\s*([0-9]{1,3}(?:,[0-9]{3})*(?:\.[0-9]{1,2})?|[0-9]+(?:\.[0-9]{1,2})?)/i;
const OP_REF_PATTERN = /(?:op(?:eraci[oó]n)?|n[°ºo.]?\s*op|cod(?:igo)?|ref(?:erencia)?)\s*[:#.-]?\s*([A-Z0-9-]{4,24})/i;
const PAYER_PATTERNS = [
  /^([A-Za-zÁÉÍÓÚÑáéíóúñ][A-Za-zÁÉÍÓÚÑáéíóúñ.\s]{1,50}?)\s+te\s+(?:yape[oó]|pline[oó]|envi[oó]|pag[oó])(?:\s|$|[.,!])/i,
  /(?:recibiste\s+(?:un\s+)?(?:yape|plin|abono|pago)\s+de|transferencia\s+de|de\s+parte\s+de)\s+([A-Za-zÁÉÍÓÚÑáéíóúñ][A-Za-zÁÉÍÓÚÑáéíóúñ.\s]{1,50}?)(?:\s+por\b|\s+S\/|[.,!]|$)/i
];

export interface ParsedPaymentNotification {
  accepted: boolean;
  reason?: 'PACKAGE_NOT_ALLOWED' | 'OUTGOING_IGNORED' | 'NOT_A_PAYMENT' | 'NO_AMOUNT';
  channel?: 'YAPE' | 'PLIN' | 'BANK';
  amount_cents?: number;
  payer_name?: string | null;
  operation_ref?: string | null;
}

export function parsePaymentNotification(appPackage: string, title: string, text: string): ParsedPaymentNotification {
  if (!ALLOWED_PAYMENT_PACKAGES.has(appPackage)) {
    return { accepted: false, reason: 'PACKAGE_NOT_ALLOWED' };
  }
  const combined = `${title || ''} ${text || ''}`.trim();
  if (OUTGOING_PATTERN.test(combined)) {
    return { accepted: false, reason: 'OUTGOING_IGNORED' };
  }
  if (!INCOMING_PATTERN.test(combined)) {
    return { accepted: false, reason: 'NOT_A_PAYMENT' };
  }
  const amtMatch = combined.match(AMOUNT_PATTERN);
  if (!amtMatch) {
    return { accepted: false, reason: 'NO_AMOUNT' };
  }
  const numeric = Number(amtMatch[1].replace(/,/g, ''));
  if (!Number.isFinite(numeric) || numeric <= 0) {
    return { accepted: false, reason: 'NO_AMOUNT' };
  }

  let payerName: string | null = null;
  for (const rx of PAYER_PATTERNS) {
    const m = (text || combined).match(rx) ?? combined.match(rx);
    if (m?.[1]) {
      const cleaned = m[1].replace(/^(yape!|plin|bcp|interbank|bbva|scotiabank)\s*/i, '').trim();
      if (cleaned.length >= 2) {
        payerName = cleaned.slice(0, 60);
        break;
      }
    }
  }
  const opMatch = combined.match(OP_REF_PATTERN);

  const lower = `${appPackage} ${combined}`.toLowerCase();
  const channel: 'YAPE' | 'PLIN' | 'BANK' = lower.includes('yape')
    ? 'YAPE'
    : lower.includes('plin') || lower.includes('interbank') || lower.includes('lukita')
      ? 'PLIN'
      : 'BANK';

  return {
    accepted: true,
    channel,
    amount_cents: Math.round(numeric * 100),
    payer_name: payerName,
    operation_ref: opMatch?.[1] ?? null
  };
}
