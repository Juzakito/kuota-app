// Clasificador determinista de notificaciones financieras peruanas (Yape, Plin, BCP, Interbank, BBVA, Scotiabank, etc.).
// Distingue con precisión:
//   - INCOMING: dinero realmente RECIBIDO en tu cuenta (valida venta).
//   - OUTGOING: yapeo/pago/transferencia SALIENTE que tú enviaste o pagaste (NUNCA se suma a ventas).
//   - IGNORED: promociones, créditos Yape, solicitudes de cobro, OTPs, recordatorios o pagos rechazados.
// Espejo exacto de pe.kuota.app.KuotaNotificationService en Android.

export type PaymentDirection = 'INCOMING' | 'OUTGOING' | 'IGNORED';

export interface PaymentClassification {
  direction: PaymentDirection;
  reason: string;
  channel: 'YAPE' | 'PLIN' | 'BANK';
  amountCents: number;
  payerName: string;
  operationRef: string;
  securityCode: string | null;
}

/** Normaliza texto eliminando diacríticos (tildes/diéresis), pasa a minúsculas y colapsa espacios. */
export function normalizeNotificationText(input: string): string {
  return String(input || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim();
}

const AMOUNT_PATTERNS: RegExp[] = [
  /(?:s\/\.?|pen)\s*(\d{1,3}(?:,\d{3})*(?:\.\d{1,2})?|\d+(?:[.,]\d{1,2})?)/i,
  /(\d{1,3}(?:,\d{3})*(?:\.\d{1,2})?|\d+(?:[.,]\d{1,2})?)\s*soles\b/i
];

export function extractAmountCents(text: string): number {
  for (const p of AMOUNT_PATTERNS) {
    const m = p.exec(text);
    if (!m?.[1]) continue;
    const token = m[1];
    let normalized: string;
    if (token.includes(',') && token.includes('.')) {
      normalized = token.replace(/,/g, '');
    } else if (/^\d{1,3}(,\d{3})+$/.test(token)) {
      normalized = token.replace(/,/g, '');
    } else {
      normalized = token.replace(',', '.');
    }
    const parsed = Number.parseFloat(normalized);
    if (Number.isFinite(parsed) && parsed > 0) {
      return Math.round(parsed * 100);
    }
  }
  return 0;
}

const SECURITY_CODE_PATTERN = /(?:c[oó]d(?:igo)?\.?\s*de\s*seguridad\s*(?:es)?\s*[:#.-]?\s*)(\d{3,4})\b/i;

export function extractSecurityCode(title: string, text: string): string | null {
  const m = SECURITY_CODE_PATTERN.exec(`${title} ${text}`);
  return m?.[1] ? m[1] : null;
}

// Exige al menos un dígito para no capturar palabras comunes como "SEGURIDAD" o "APROBACION".
const OP_REF_PATTERN = /(?:op(?:eraci[oó]n)?|nro\.?\s*op(?:eraci[oó]n)?|nro\.?|n[°º]|ref\.?)\s*[:#.-]?\s*((?=[A-Z0-9-]*\d)[A-Z0-9-]{4,20})\b/i;

export function extractOperationRef(title: string, text: string): string {
  const m = OP_REF_PATTERN.exec(`${title} ${text}`);
  if (m?.[1]) return m[1].toUpperCase();
  const sec = extractSecurityCode(title, text);
  return sec ? `SEG-${sec}` : '';
}

const PAYER_PREFIX_STRIP = /^(?:[¡!]?\s*(?:yape|plin|bcp|interbank|bbva|scotiabank|lukita|recibiste\s+un\s+(?:yapeo?|plin)|confirmaci[oó]n\s+de\s+pago)\s*[!:.\-–—]*\s*)+/i;
const PAYER_STOPWORDS = new Set([
  'pago',
  'un pago',
  'seguridad',
  'tu cuenta',
  'cuenta',
  'servicio',
  'servicios',
  'un yape',
  'un yapeo',
  'un plin',
  'una transferencia',
  'un deposito',
  'un abono',
  'yape',
  'plin',
  'soles',
  'confirmacion',
  'transferencia'
]);

export function extractPayerName(title: string, text: string): string {
  const patterns: RegExp[] = [
    /^([A-Za-zÁÉÍÓÚÑáéíóúñ.\s]{2,45}?)\s+te\s+(?:yape[oó]|pline[oó]|envi[oó]|pag[oó]|transfiri[oó]|deposit[oó]|abon[oó])(?=\s|$|[.,!])/i,
    /\bte\s+(?:yape[oó]|pline[oó]|envi[oó]|pag[oó]|transfiri[oó])\s+([A-Za-zÁÉÍÓÚÑáéíóúñ.\s]{2,45}?)\s+(?:por\s+)?(?:s\/|pen|\d)/i,
    /\b(?:de|por)\s+([A-Za-zÁÉÍÓÚÑáéíóúñ.\s]{2,45}?)(?:\s+por\s+s\/|\s+con\s+plin|\s+s\/|[.!,]|$)/i
  ];

  for (const rawCandidate of [text, title]) {
    const cleanedCandidate = String(rawCandidate || '').trim().replace(PAYER_PREFIX_STRIP, '').trim();
    for (const candidate of [cleanedCandidate, String(rawCandidate || '').trim()]) {
      if (!candidate) continue;
      for (const p of patterns) {
        const m = p.exec(candidate);
        if (!m?.[1]) continue;
        const name = m[1].trim().replace(/\s+/g, ' ');
        const normName = normalizeNotificationText(name);
        if (name.length >= 2 && !PAYER_STOPWORDS.has(normName) && !/^(s\/|pen|\d)/.test(normName)) {
          return name.slice(0, 60);
        }
      }
    }
  }
  return '';
}

export function classifyChannel(pkg: string, title: string, text: string): 'YAPE' | 'PLIN' | 'BANK' {
  const lower = normalizeNotificationText(`${pkg} ${title} ${text}`);
  if (lower.includes('yape')) return 'YAPE';
  if (lower.includes('plin') || lower.includes('interbank') || lower.includes('lukita')) return 'PLIN';
  return 'BANK';
}

// 1) Ruido / Promociones / Créditos / Solicitudes de cobro / OTP / Operaciones rechazadas -> IGNORED
const IGNORE_RULES: Array<{ re: RegExp; reason: string }> = [
  { re: /\b(te\s+solicita|te\s+solicito|solicitud\s+de\s+(?:pago|yape|yapeo|plin|dinero)|te\s+pide|te\s+pidio|cobro\s+pendiente|falta\s+confirmar)\b/, reason: 'PAYMENT_REQUEST' },
  { re: /\b(codigo\s+de\s+aprobacion|codigo\s+de\s+verificacion|clave\s+dinamica|clave\s+sms|token\s+digital|codigo\s+otp|no\s+compartas\s+este\s+codigo)\b/, reason: 'OTP_OR_SECURITY_ALERT' },
  { re: /\b(no\s+pudo\s+realizarse|no\s+se\s+pudo|operacion\s+rechazada|pago\s+rechazado|pago\s+fallido|transferencia\s+rechazada|saldo\s+insuficiente|operacion\s+cancelada|pago\s+cancelado|anulado|extorno)\b/, reason: 'FAILED_OR_REVERSED' },
  { re: /\b(promocion|yape\s+promos?|sorteo|participa\s+en|gana\s+s\/|ganate|cupon\s+de|%\s*(?:de\s*)?descuento|descuento\s+(?:en|de\s+hasta)|cashback|pide\s+tu\s+credito|credito\s+yape|prestamo\s+preaprobado|credito\s+preaprobado|tienes\s+un\s+prestamo|hasta\s+s\/|desde\s+s\/|ahorra\s+s\/)\b/, reason: 'PROMO_OR_LOAN_AD' },
  { re: /\b(recordatorio|vence\s+tu|por\s+vencer|cuota\s+pendiente|cuota\s+de\s+s\/|actualiza\s+tu)\b/, reason: 'REMINDER_OR_INFO' }
];

// 2) Patrones fuertes de PAGO SALIENTE (tú pagaste / yapeaste / enviaste / compraste / recargaste / retiraste) -> OUTGOING
// Evaluados antes de INCOMING para atrapar casos engañosos como "Recibiste tu comprobante de pago a Luz del Sur".
const STRONG_OUTGOING_RULES: Array<{ re: RegExp; reason: string }> = [
  { re: /\b(yapeaste|plineaste|enviaste|pagaste|transferiste|compraste|retiraste|recargaste|donaste|debitaste)\b/, reason: 'OUTGOING_SECOND_PERSON_VERB' },
  { re: /\b(?:has|acabas\s+de)\s+(?:yapeado|plineado|enviado|pagado|transferido|comprado|retirado|recargado)\b/, reason: 'OUTGOING_PERFECT_VERB' },
  { re: /\b(?:realizaste|hiciste|efectuaste|completaste)\s+(?:un|una|tu|el)\s+(?:yapeo?|plin|pago|envio|transferencia|compra|retiro|recarga|consumo)\b/, reason: 'OUTGOING_ACTION_COMPLETED' },
  { re: /\b(?:comprobante\s+de\s+pago|constancia\s+de\s+pago)\b/, reason: 'OUTGOING_RECEIPT' },
  { re: /\b(?:tu\s+yapeo?|tu\s+plin|tu\s+pago|tu\s+envio|tu\s+transferencia|tu\s+compra|tu\s+recarga|tu\s+retiro)\b/, reason: 'OUTGOING_POSSESSIVE' },
  { re: /\b(?:yapeo\s+exitoso|yapeo\s+realizado|yapeo\s+enviado|plin\s+exitoso|plin\s+enviado|envio\s+exitoso|envio\s+realizado|envio\s+de\s+dinero\s+a|enviando\s+s\/)\b/, reason: 'OUTGOING_TRANSFER_SENT' },
  { re: /\b(?:pago\s+de\s+servicio|pago\s+de\s+recibo|pago\s+exitoso|pago\s+realizado|pago\s+efectuado|pago\s+con\s+qr|pago\s+con\s+tarjeta|pago\s+a\s+cuenta)\b/, reason: 'OUTGOING_BILL_OR_MERCHANT_PAY' },
  { re: /\b(?:compra\s+aprobada|compra\s+exitosa|compra\s+realizada|compra\s+con\s+tarjeta|consumo\s+aprobado|consumo\s+con\s+|consumo\s+en\s+|consumo\s+por\s+)\b/, reason: 'OUTGOING_CARD_PURCHASE' },
  { re: /\b(?:cargo\s+en\s+tu\s+cuenta|cargo\s+en\s+cuenta|cargo\s+por\s+|cargo\s+de\s+s\/|debito\s+automatico|debito\s+en\s+|se\s+debito|se\s+cargo)\b/, reason: 'OUTGOING_ACCOUNT_DEBIT' },
  { re: /\b(?:retiro\s+en\s+|retiro\s+de\s+|retiro\s+por\s+|disposicion\s+de\s+efectivo)\b/, reason: 'OUTGOING_WITHDRAWAL' },
  { re: /\b(?:recarga\s+exitosa|recarga\s+de\s+celular|recarga\s+realizada|recarga\s+a\s+|recarga\s+por\s+)\b/, reason: 'OUTGOING_TOPUP' },
  { re: /\b(?:transferencia\s+realizada|transferencia\s+enviada|transferencia\s+exitosa\s+a|salida\s+de\s+dinero)\b/, reason: 'OUTGOING_BANK_TRANSFER' }
];

// 3) Patrones explícitos de DINERO RECIBIDO -> INCOMING
// Nota: Yape entrante real tiene título "Confirmación de Pago" y texto "Juan Pérez te envió un pago por S/ 25.00. El cód. de seguridad es: 482".
const INCOMING_RULES: Array<{ re: RegExp; reason: string }> = [
  { re: /\bte\s+(?:yapeo|plineo|envio|enviaron|pago|pagaron|transfirio|transfirieron|deposito|depositaron|abono|abonaron)\b/, reason: 'INCOMING_SENT_TO_YOU' },
  { re: /\b(?:recibiste|has\s+recibido|acabas\s+de\s+recibir)\b/, reason: 'INCOMING_RECEIVED_VERB' },
  { re: /\b(?:nuevo\s+yapeo\s+recibido|nuevo\s+plin\s+recibido|yapeo\s+recibido|yape\s+recibido|plin\s+recibido|pago\s+recibido|transferencia\s+recibida|deposito\s+recibido|abono\s+recibido|dinero\s+recibido)\b/, reason: 'INCOMING_EXPLICIT_NOUN' },
  { re: /\b(?:abono\s+en\s+tu\s+cuenta|abono\s+en\s+cuenta|abono\s+(?:por|de)\s+s\/|tienes\s+un\s+abono|ingreso\s+a\s+tu\s+cuenta|se\s+abono|te\s+llego\s+un\s+(?:yapeo?|plin|pago))\b/, reason: 'INCOMING_ACCOUNT_CREDIT' }
];

// 4) Patrones suaves de pago saliente (solo si NO hubo coincidencia entrante arriba)
const SOFT_OUTGOING_RULES: Array<{ re: RegExp; reason: string }> = [
  { re: /\b(?:yapeo\s+a\s+|plin\s+a\s+|envio\s+a\s+|pago\s+a\s+|pago\s+en\s+|compra\s+en\s+|consumo\s+|debito\s+|retiro\s+|recarga\s+)\b/, reason: 'OUTGOING_SOFT_DESTINATION' }
];

export function classifyPaymentNotification(
  title: string,
  text: string,
  appPackage = ''
): PaymentClassification {
  const combinedRaw = `${title || ''} ${text || ''}`.trim();
  const combined = normalizeNotificationText(combinedRaw);
  const channel = classifyChannel(appPackage, title, text);
  const amountCents = extractAmountCents(combinedRaw);
  const securityCode = extractSecurityCode(title, text);
  const operationRef = extractOperationRef(title, text);
  const payerName = extractPayerName(title, text);

  if (!combined) {
    return { direction: 'IGNORED', reason: 'EMPTY_TEXT', channel, amountCents: 0, payerName: '', operationRef: '', securityCode: null };
  }

  for (const rule of IGNORE_RULES) {
    if (rule.re.test(combined)) {
      return { direction: 'IGNORED', reason: rule.reason, channel, amountCents, payerName: '', operationRef, securityCode };
    }
  }

  for (const rule of STRONG_OUTGOING_RULES) {
    if (rule.re.test(combined)) {
      return { direction: 'OUTGOING', reason: rule.reason, channel, amountCents, payerName: '', operationRef, securityCode };
    }
  }

  for (const rule of INCOMING_RULES) {
    if (rule.re.test(combined)) {
      if (amountCents <= 0) {
        return { direction: 'IGNORED', reason: 'NO_AMOUNT_FOUND', channel, amountCents: 0, payerName, operationRef, securityCode };
      }
      return { direction: 'INCOMING', reason: rule.reason, channel, amountCents, payerName, operationRef, securityCode };
    }
  }

  for (const rule of SOFT_OUTGOING_RULES) {
    if (rule.re.test(combined)) {
      return { direction: 'OUTGOING', reason: rule.reason, channel, amountCents, payerName: '', operationRef, securityCode };
    }
  }

  // Por seguridad financiera, nunca adivinar que es ingreso solo por ver "S/".
  return { direction: 'IGNORED', reason: 'NO_INCOMING_SIGNAL', channel, amountCents, payerName: '', operationRef, securityCode };
}
