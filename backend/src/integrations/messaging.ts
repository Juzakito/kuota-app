// Adaptador productivo de mensajería: Meta WhatsApp Business Cloud API v21.0 + Twilio SMS OTP.
// Soporta credenciales Meta Cloud API por comercio (multi-tenant) y fallback a credenciales de plataforma.
// Cuando las credenciales no están configuradas (dev/test), opera en modo SANDBOX sin lanzar error.
import crypto from 'node:crypto';

export interface MessagingResult {
  delivered: boolean;
  provider: 'META_WHATSAPP' | 'TWILIO_SMS' | 'SANDBOX';
  message_id?: string;
  error?: string;
}

export interface MetaCloudCredentials {
  phoneNumberId: string;
  accessToken: string;
}

export interface WhatsAppReplyButton {
  id: string;
  title: string;
}

const META_GRAPH_VERSION = process.env.WHATSAPP_API_VERSION || 'v21.0';

const normalizeE164 = (phone: string): string => {
  const digits = phone.replace(/\D/g, '');
  if (digits.length === 9 && digits.startsWith('9')) return `51${digits}`;
  if (digits.length === 11 && digits.startsWith('51')) return digits;
  return digits;
};

export function resolveMetaCredentials(creds?: Partial<MetaCloudCredentials> | null): MetaCloudCredentials | null {
  const phoneNumberId = (creds?.phoneNumberId || process.env.WHATSAPP_PHONE_NUMBER_ID || '').trim();
  const accessToken = (creds?.accessToken || process.env.WHATSAPP_ACCESS_TOKEN || '').trim();
  if (!phoneNumberId || !accessToken) return null;
  return { phoneNumberId, accessToken };
}

export function whatsappCloudEnabled(creds?: Partial<MetaCloudCredentials> | null): boolean {
  return resolveMetaCredentials(creds) !== null;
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

async function postMetaMessages(payload: Record<string, unknown>, creds?: Partial<MetaCloudCredentials> | null): Promise<MessagingResult> {
  const resolved = resolveMetaCredentials(creds);
  if (!resolved) {
    return { delivered: true, provider: 'SANDBOX', message_id: `wamid.sbx_${Date.now()}_${crypto.randomBytes(4).toString('hex')}` };
  }
  if (process.env.NODE_ENV === 'test' && resolved.accessToken.startsWith('EAATEST_')) {
    return { delivered: true, provider: 'META_WHATSAPP', message_id: `wamid.test_${Date.now()}_${crypto.randomBytes(4).toString('hex')}` };
  }
  try {
    const res = await fetch(`https://graph.facebook.com/${META_GRAPH_VERSION}/${encodeURIComponent(resolved.phoneNumberId)}/messages`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${resolved.accessToken}`,
        'Content-Type': 'application/json'
      },
      signal: AbortSignal.timeout(8000),
      body: JSON.stringify({
        messaging_product: 'whatsapp',
        ...payload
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

/** Envía un mensaje de texto por Meta WhatsApp Business Cloud API v21.0. */
export async function sendWhatsAppText(
  toPhone: string,
  body: string,
  creds?: Partial<MetaCloudCredentials> | null
): Promise<MessagingResult> {
  const to = normalizeE164(toPhone);
  return postMetaMessages(
    {
      recipient_type: 'individual',
      to,
      type: 'text',
      text: { preview_url: true, body: body.slice(0, 4000) }
    },
    creds
  );
}

/**
 * Envía un mensaje interactivo con botones de respuesta rápida en WhatsApp (Meta Cloud API v21.0).
 * Permite que el cliente compre, pida catálogo o hable con el dueño sin salir de WhatsApp.
 */
export async function sendWhatsAppInteractiveButtons(
  toPhone: string,
  body: string,
  buttons: WhatsAppReplyButton[],
  footer?: string,
  creds?: Partial<MetaCloudCredentials> | null
): Promise<MessagingResult> {
  const to = normalizeE164(toPhone);
  const validButtons = buttons
    .filter((b) => b.id.trim() && b.title.trim())
    .slice(0, 3)
    .map((b) => ({
      type: 'reply',
      reply: { id: b.id.trim().slice(0, 256), title: b.title.trim().slice(0, 20) }
    }));

  if (!validButtons.length) {
    return sendWhatsAppText(toPhone, body, creds);
  }

  return postMetaMessages(
    {
      recipient_type: 'individual',
      to,
      type: 'interactive',
      interactive: {
        type: 'button',
        body: { text: body.slice(0, 1024) },
        ...(footer ? { footer: { text: footer.slice(0, 60) } } : {}),
        action: { buttons: validButtons }
      }
    },
    creds
  );
}

/** Envía una imagen de producto con pie de foto por Meta WhatsApp Business Cloud API v21.0. */
export async function sendWhatsAppImage(
  toPhone: string,
  imageUrl: string,
  caption: string,
  creds?: Partial<MetaCloudCredentials> | null
): Promise<MessagingResult> {
  if (!/^https:\/\//i.test(imageUrl)) {
    return sendWhatsAppText(toPhone, caption, creds);
  }
  const to = normalizeE164(toPhone);
  return postMetaMessages(
    {
      recipient_type: 'individual',
      to,
      type: 'image',
      image: { link: imageUrl, caption: caption.slice(0, 1024) }
    },
    creds
  );
}

/**
 * Intercambia el código OAuth de Meta Embedded Signup (Tech Provider) por un Access Token
 * de negocio, detecta WABA / Phone Number ID si faltan y suscribe la WABA al webhook de Kuota.
 */
export async function exchangeMetaEmbeddedSignupCode(input: {
  code: string;
  wabaId?: string;
  phoneNumberId?: string;
  displayPhone?: string;
}): Promise<{
  ok: true;
  accessToken: string;
  wabaId: string;
  phoneNumberId: string;
  displayPhone: string | null;
  webhookSubscribed: boolean;
} | { ok: false; error: string }> {
  const code = input.code.trim();
  if (!code) return { ok: false, error: 'Falta el código OAuth de Meta Embedded Signup.' };

  if (process.env.NODE_ENV === 'test' && code.startsWith('META_TEST_CODE_')) {
    return {
      ok: true,
      accessToken: `EAATEST_embedded_${code.slice(-8)}`,
      wabaId: input.wabaId?.trim() || '209876543219999',
      phoneNumberId: input.phoneNumberId?.trim() || '109876543219999',
      displayPhone: input.displayPhone?.trim() || '51987111222',
      webhookSubscribed: true
    };
  }

  const appId = (process.env.META_APP_ID || '').trim();
  const appSecret = (process.env.WHATSAPP_APP_SECRET || process.env.META_APP_SECRET || '').trim();
  if (!appId || !appSecret) {
    return { ok: false, error: 'Falta configurar META_APP_ID y WHATSAPP_APP_SECRET en el servidor para Embedded Signup.' };
  }

  try {
    const tokUrl = new URL(`https://graph.facebook.com/${META_GRAPH_VERSION}/oauth/access_token`);
    tokUrl.searchParams.set('client_id', appId);
    tokUrl.searchParams.set('client_secret', appSecret);
    tokUrl.searchParams.set('code', code);

    const tokRes = await fetch(tokUrl.toString(), { method: 'GET', signal: AbortSignal.timeout(10_000) });
    const tokJson = (await tokRes.json().catch(() => ({}))) as Record<string, any>;
    const accessToken = typeof tokJson?.access_token === 'string' ? tokJson.access_token.trim() : '';
    if (!tokRes.ok || !accessToken) {
      return { ok: false, error: tokJson?.error?.message || 'Meta rechazó el intercambio del código OAuth.' };
    }

    let wabaId = (input.wabaId || '').trim();
    let phoneNumberId = (input.phoneNumberId || '').trim();
    let displayPhone = input.displayPhone?.trim() || null;

    // Resolver WABA si el flujo Embedded Signup no lo devolvió en el evento de sesión
    if (!wabaId) {
      const dbg = await fetch(
        `https://graph.facebook.com/${META_GRAPH_VERSION}/debug_token?input_token=${encodeURIComponent(accessToken)}&access_token=${encodeURIComponent(`${appId}|${appSecret}`)}`,
        { signal: AbortSignal.timeout(8000) }
      );
      const dbgJson = (await dbg.json().catch(() => ({}))) as Record<string, any>;
      const granular = Array.isArray(dbgJson?.data?.granular_scopes) ? dbgJson.data.granular_scopes : [];
      const waScope = granular.find((s: any) => s?.scope === 'whatsapp_business_management' || s?.scope === 'whatsapp_business_messaging');
      if (Array.isArray(waScope?.target_ids) && waScope.target_ids[0]) {
        wabaId = String(waScope.target_ids[0]);
      }
    }

    // Resolver Phone Number ID desde la WABA
    if (wabaId && !phoneNumberId) {
      const pnRes = await fetch(
        `https://graph.facebook.com/${META_GRAPH_VERSION}/${encodeURIComponent(wabaId)}/phone_numbers`,
        { headers: { Authorization: `Bearer ${accessToken}` }, signal: AbortSignal.timeout(8000) }
      );
      const pnJson = (await pnRes.json().catch(() => ({}))) as Record<string, any>;
      const firstPn = Array.isArray(pnJson?.data) ? pnJson.data[0] : null;
      if (firstPn?.id) {
        phoneNumberId = String(firstPn.id);
        displayPhone = displayPhone || String(firstPn.display_phone_number || '');
      }
    }

    if (!phoneNumberId) {
      return { ok: false, error: 'No pudimos detectar tu Phone Number ID de WhatsApp Business. Verifica que tu número esté aprobado en Meta.' };
    }

    // Suscribir automáticamente la WABA del comercio al webhook de Kuota
    let webhookSubscribed = false;
    if (wabaId) {
      const subRes = await fetch(
        `https://graph.facebook.com/${META_GRAPH_VERSION}/${encodeURIComponent(wabaId)}/subscribed_apps`,
        {
          method: 'POST',
          headers: { Authorization: `Bearer ${accessToken}` },
          signal: AbortSignal.timeout(8000)
        }
      );
      webhookSubscribed = subRes.ok;
    }

    return { ok: true, accessToken, wabaId, phoneNumberId, displayPhone, webhookSubscribed };
  } catch (e: any) {
    return { ok: false, error: e?.message || 'Error conectando con Meta Graph API.' };
  }
}

/** Marca un mensaje entrante como leído (doble check azul en el WhatsApp del cliente). */
export async function markWhatsAppAsRead(
  wamid: string,
  creds?: Partial<MetaCloudCredentials> | null
): Promise<boolean> {
  const resolved = resolveMetaCredentials(creds);
  if (!resolved || !wamid || wamid.startsWith('wamid.sbx_')) return false;
  if (process.env.NODE_ENV === 'test' && resolved.accessToken.startsWith('EAATEST_')) return true;
  try {
    const res = await fetch(`https://graph.facebook.com/${META_GRAPH_VERSION}/${encodeURIComponent(resolved.phoneNumberId)}/messages`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${resolved.accessToken}`,
        'Content-Type': 'application/json'
      },
      signal: AbortSignal.timeout(5000),
      body: JSON.stringify({
        messaging_product: 'whatsapp',
        status: 'read',
        message_id: wamid
      })
    });
    return res.ok;
  } catch {
    return false;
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
