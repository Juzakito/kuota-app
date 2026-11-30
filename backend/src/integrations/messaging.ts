// Adaptador productivo de mensajería: Meta WhatsApp Business Cloud API v21.0 + Twilio SMS OTP.
// Cuando las credenciales no están configuradas (dev/test), opera en modo SANDBOX sin lanzar error.
import crypto from 'node:crypto';

export interface MessagingResult {
  delivered: boolean;
  provider: 'META_WHATSAPP' | 'TWILIO_SMS' | 'SANDBOX';
  message_id?: string;
  error?: string;
}

const normalizeE164 = (phone: string): string => {
  const digits = phone.replace(/\D/g, '');
  if (digits.length === 9 && digits.startsWith('9')) return `51${digits}`;
  if (digits.length === 11 && digits.startsWith('51')) return digits;
  return digits;
};

export function whatsappCloudEnabled(): boolean {
  return Boolean(process.env.WHATSAPP_PHONE_NUMBER_ID && process.env.WHATSAPP_ACCESS_TOKEN);
}

export function twilioSmsEnabled(): boolean {
  return Boolean(process.env.TWILIO_ACCOUNT_SID && process.env.TWILIO_AUTH_TOKEN && process.env.TWILIO_FROM_NUMBER);
}

/** Verifica firma HMAC-SHA256 `X-Hub-Signature-256` del webhook de Meta WhatsApp Cloud API. */
export function verifyMetaSignature(rawBody: string | Buffer, signatureHeader: string | undefined): boolean {
  const secret = process.env.WHATSAPP_APP_SECRET;
  if (!secret) {
    // En desarrollo/test sin secreto configurado permite pruebas locales; en producción exige firma.
    return process.env.NODE_ENV !== 'production';
  }
  if (!signatureHeader || !signatureHeader.startsWith('sha256=')) return false;
  const expected = 'sha256=' + crypto.createHmac('sha256', secret).update(rawBody).digest('hex');
  if (expected.length !== signatureHeader.length) return false;
  return crypto.timingSafeEqual(Buffer.from(expected), Buffer.from(signatureHeader));
}

/** Envía un mensaje de texto por Meta WhatsApp Business Cloud API v21.0. */
export async function sendWhatsAppText(toPhone: string, body: string): Promise<MessagingResult> {
  const to = normalizeE164(toPhone);
  if (!whatsappCloudEnabled()) {
    return { delivered: true, provider: 'SANDBOX', message_id: `wa_sbx_${Date.now()}` };
  }
  try {
    const phoneId = process.env.WHATSAPP_PHONE_NUMBER_ID!;
    const token = process.env.WHATSAPP_ACCESS_TOKEN!;
    const res = await fetch(`https://graph.facebook.com/v21.0/${encodeURIComponent(phoneId)}/messages`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json'
      },
      signal: AbortSignal.timeout(8000),
      body: JSON.stringify({
        messaging_product: 'whatsapp',
        recipient_type: 'individual',
        to,
        type: 'text',
        text: { preview_url: true, body: body.slice(0, 4000) }
      })
    });
    const json = (await res.json().catch(() => ({}))) as Record<string, any>;
    if (!res.ok) {
      return { delivered: false, provider: 'META_WHATSAPP', error: json?.error?.message || `HTTP ${res.status}` };
    }
    return { delivered: true, provider: 'META_WHATSAPP', message_id: json?.messages?.[0]?.id };
  } catch (e: any) {
    return { delivered: false, provider: 'META_WHATSAPP', error: e?.message || 'Network error' };
  }
}

/** Envía un SMS por Twilio REST API (respaldo OTP). */
export async function sendSms(toPhone: string, body: string): Promise<MessagingResult> {
  const to = `+${normalizeE164(toPhone)}`;
  if (!twilioSmsEnabled()) {
    return { delivered: true, provider: 'SANDBOX', message_id: `sms_sbx_${Date.now()}` };
  }
  try {
    const sid = process.env.TWILIO_ACCOUNT_SID!;
    const auth = process.env.TWILIO_AUTH_TOKEN!;
    const from = process.env.TWILIO_FROM_NUMBER!;
    const form = new URLSearchParams({ To: to, From: from, Body: body.slice(0, 1600) });
    const res = await fetch(`https://api.twilio.com/2010-04-01/Accounts/${encodeURIComponent(sid)}/Messages.json`, {
      method: 'POST',
      headers: {
        Authorization: `Basic ${Buffer.from(`${sid}:${auth}`).toString('base64')}`,
        'Content-Type': 'application/x-www-form-urlencoded'
      },
      signal: AbortSignal.timeout(8000),
      body: form.toString()
    });
    const json = (await res.json().catch(() => ({}))) as Record<string, any>;
    if (!res.ok) {
      return { delivered: false, provider: 'TWILIO_SMS', error: json?.message || `HTTP ${res.status}` };
    }
    return { delivered: true, provider: 'TWILIO_SMS', message_id: json?.sid };
  } catch (e: any) {
    return { delivered: false, provider: 'TWILIO_SMS', error: e?.message || 'Network error' };
  }
}

/** Envía código OTP priorizando el canal elegido con respaldo automático WhatsApp ↔ SMS. */
export async function sendOtpMessage(phone: string, code: string, channel: 'WHATSAPP' | 'SMS' = 'WHATSAPP'): Promise<MessagingResult> {
  const text = `Tu código de verificación Kuota es: ${code}. Válido por 10 minutos. Nunca lo compartas con nadie.`;
  if (channel === 'SMS') {
    const sms = await sendSms(phone, text);
    if (sms.delivered) return sms;
    return sendWhatsAppText(phone, text);
  }
  const wa = await sendWhatsAppText(phone, text);
  if (wa.delivered) return wa;
  return sendSms(phone, text);
}
