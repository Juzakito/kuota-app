// Agente WhatsApp · webhook oficial de Meta Cloud API v21.0 + auto-vinculación de comercios por código CONECTAR KQ-XXXX.
import { Router } from 'express';
import { db } from '../../db/database.js';
import { config } from '../../security/config.js';
import { safeEqual } from '../../security/crypto.js';
import { getMerchantProfile } from '../../security/merchantContext.js';
import { nowIso } from '../../security/time.js';
import { fail, headerString } from '../../security/http.js';
import { sendWhatsAppText, verifyMetaSignature } from '../../integrations/messaging.js';
import { cleanPhone, ensureAgentConfig, requestOrigin } from '../../services/agentMessaging.service.js';
import { agentMsgLimiter, agentWebhookLimiter } from './limiters.js';
import { processIncomingWhatsAppMessage, type IncomingWhatsAppMessage } from '../../services/agentInbound.service.js';

export const agentWebhooksRouter = Router();

/**
 * Auto-vinculación 1-tap por WhatsApp: si un comercio envía "CONECTAR KQ-1234" al WhatsApp
 * oficial de Kuota, el backend confirma la propiedad del número y activa el agente al instante.
 */
async function tryAutoVerifyMerchantConnectCode(msg: IncomingWhatsAppMessage): Promise<Record<string, unknown> | null> {
  const match = msg.text.trim().match(/^CONECTAR\s+(KQ-\d{4})$/i);
  if (!match) return null;
  const code = match[1].toUpperCase();
  const cfg = (await db
    .prepare('SELECT merchant_id, whatsapp_phone FROM agent_configs WHERE upper(pairing_code) = ? LIMIT 1')
    .get(code)) as { merchant_id: string; whatsapp_phone?: string | null } | undefined;
  if (!cfg) return null;

  const expected9 = cleanPhone(cfg.whatsapp_phone);
  if (expected9 && expected9 !== msg.customerPhone) {
    return { status: 'PAIRING_PHONE_MISMATCH', code };
  }

  const ts = nowIso();
  const e164 = `+51${msg.customerPhone}`;
  await db
    .prepare(
      `UPDATE agent_configs
       SET active = TRUE,
           paused = FALSE,
           wa_provider = 'META_CLOUD',
           whatsapp_connected = TRUE,
           whatsapp_phone = ?,
           pairing_code = NULL,
           updated_at = ?
       WHERE merchant_id = ?`
    )
    .run(e164, ts, cfg.merchant_id);

  const merchant = (await db
    .prepare('SELECT business_name FROM merchant_profiles WHERE id = ?')
    .get(cfg.merchant_id)) as { business_name?: string | null } | undefined;

  const reply = `¡Listo! Tu Agente Kuota ya está conectado a WhatsApp para ${merchant?.business_name || 'tu comercio'}.`;
  void sendWhatsAppText(e164, reply);

  return {
    status: 'MERCHANT_WHATSAPP_VERIFIED',
    merchant_id: cfg.merchant_id,
    whatsapp_phone: e164
  };
}

// ── Meta WhatsApp Business Cloud API Webhook ──────────────────────────────────
// GET: verificación de reto Meta (hub.mode=subscribe & hub.verify_token)
agentWebhooksRouter.get('/webhook/whatsapp', agentWebhookLimiter, (req, res) => {
  const mode = String(req.query['hub.mode'] ?? '');
  const token = String(req.query['hub.verify_token'] ?? '');
  const challenge = String(req.query['hub.challenge'] ?? '');
  const expected = process.env.WHATSAPP_VERIFY_TOKEN || (config.isProd ? '' : 'kuota_wa_verify');
  if (mode === 'subscribe' && expected && safeEqual(token, expected) && challenge) {
    res.setHeader('Content-Type', 'text/plain; charset=utf-8');
    return res.status(200).send(challenge);
  }
  return fail(res, 403, 'WEBHOOK_VERIFY_FAILED', 'Token de verificación de WhatsApp inválido.');
});

// POST: recepción oficial de Meta Cloud API (mensajes entrantes + estados sent/delivered/read)
agentWebhooksRouter.post('/webhook/whatsapp', agentWebhookLimiter, async (req, res) => {
  const raw = req.rawBody ?? JSON.stringify(req.body ?? {});
  const sig = headerString(req, 'x-hub-signature-256');
  if (!verifyMetaSignature(raw, sig)) {
    return fail(res, 401, 'INVALID_SIGNATURE', 'Firma X-Hub-Signature-256 inválida.');
  }

  const incoming: IncomingWhatsAppMessage[] = [];
  const statusUpdates: Array<{ wamid: string; status: string }> = [];
  const body = (req.body ?? {}) as Record<string, any>;

  if (Array.isArray(body.entry)) {
    for (const entry of body.entry) {
      for (const change of Array.isArray(entry?.changes) ? entry.changes : []) {
        const val = change?.value ?? {};
        const bizPhone = cleanPhone(val?.metadata?.display_phone_number);
        const metaPhoneNumberId = typeof val?.metadata?.phone_number_id === 'string' ? val.metadata.phone_number_id.trim() : undefined;
        const contacts: Record<string, string> = {};
        for (const c of Array.isArray(val?.contacts) ? val.contacts : []) {
          if (c?.wa_id) contacts[String(c.wa_id)] = String(c?.profile?.name || 'Cliente WhatsApp');
        }
        for (const st of Array.isArray(val?.statuses) ? val.statuses : []) {
          const wamid = typeof st?.id === 'string' ? st.id.trim() : '';
          const statusRaw = String(st?.status || '').toUpperCase();
          if (wamid && ['SENT', 'DELIVERED', 'READ', 'FAILED'].includes(statusRaw)) {
            statusUpdates.push({ wamid, status: statusRaw });
          }
        }
        for (const m of Array.isArray(val?.messages) ? val.messages : []) {
          const buttonReplyId = typeof m?.interactive?.button_reply?.id === 'string' ? m.interactive.button_reply.id : undefined;
          const imgCaption = typeof m?.image?.caption === 'string' ? m.image.caption.trim() : '';
          const text = String(
            m?.text?.body ||
            imgCaption ||
            m?.button?.text ||
            m?.interactive?.button_reply?.title ||
            m?.interactive?.list_reply?.title ||
            ''
          ).trim();
          const from = cleanPhone(m?.from);
          const wamid = typeof m?.id === 'string' && m.id.trim() ? m.id.trim().slice(0, 120) : undefined;
          const media =
            m?.type === 'image' && (m?.image?.id || m?.image?.base64)
              ? {
                  kind: 'image' as const,
                  metaMediaId: typeof m.image.id === 'string' ? m.image.id : undefined,
                  base64: typeof m.image.base64 === 'string' ? m.image.base64 : undefined,
                  mimeType: typeof m.image.mime_type === 'string' ? m.image.mime_type : undefined,
                  caption: imgCaption || undefined,
                  externalSha256: typeof m.image.sha256 === 'string' ? m.image.sha256 : undefined
                }
              : undefined;
          if (from.length === 9 && (text || media)) {
            incoming.push({
              wamid,
              metaPhoneNumberId,
              businessPhone: bizPhone,
              customerPhone: from,
              customerName: (contacts[String(m.from)] || 'Cliente WhatsApp').slice(0, 80),
              text: text.slice(0, 1000),
              buttonReplyId,
              media
            });
          }
        }
      }
    }
  } else if (!config.isProd && typeof body.from_phone === 'string' && typeof body.text === 'string') {
    const from = cleanPhone(body.from_phone);
    if (from.length === 9 && body.text.trim()) {
      incoming.push({
        metaPhoneNumberId: typeof body.phone_number_id === 'string' ? body.phone_number_id.trim() : undefined,
        businessPhone: cleanPhone(body.business_phone),
        merchantIdHint: typeof body.merchant_id === 'string' ? body.merchant_id : undefined,
        customerPhone: from,
        customerName: typeof body.customer_name === 'string' && body.customer_name.trim() ? body.customer_name.trim().slice(0, 80) : 'Cliente WhatsApp',
        text: body.text.trim().slice(0, 1000),
        buttonReplyId: typeof body.button_reply_id === 'string' ? body.button_reply_id : undefined
      });
    }
  }

  for (const st of statusUpdates) {
    await db
      .prepare('UPDATE agent_messages SET delivery_status = ? WHERE wamid = ?')
      .run(st.status, st.wamid);
  }

  const origin = requestOrigin(req);
  const processed: Array<Record<string, unknown>> = [];
  for (const msg of incoming) {
    const autoVerified = await tryAutoVerifyMerchantConnectCode(msg);
    if (autoVerified) {
      processed.push(autoVerified);
      continue;
    }
    processed.push(await processIncomingWhatsAppMessage(msg, origin));
  }

  res.status(200).json({
    received: true,
    processed_count: processed.length,
    statuses_updated: statusUpdates.length,
    processed
  });
});

if (process.env.NODE_ENV === 'test') {
  agentWebhooksRouter.post('/webhook/whatsapp/simulate', agentMsgLimiter, async (req, res) => {
    const merchant = (await getMerchantProfile(req)) as Record<string, any>;
    const cfg = await ensureAgentConfig(merchant.id);
    const phone = cleanPhone(req.body?.customer_phone || '911223344');
    const text = typeof req.body?.text === 'string' ? req.body.text.trim().slice(0, 500) : '';
    const imageBase64 = typeof req.body?.image_base64 === 'string' && req.body.image_base64.trim() ? req.body.image_base64.trim() : undefined;
    if (phone.length !== 9 || (!text && !imageBase64)) {
      return fail(res, 422, 'INVALID_INPUT', 'Envía celular de 9 dígitos y un mensaje o captura.');
    }
    const result = await processIncomingWhatsAppMessage(
      {
        metaPhoneNumberId: cfg.meta_phone_number_id ?? undefined,
        businessPhone: cleanPhone(cfg.whatsapp_phone),
        merchantIdHint: merchant.id,
        customerPhone: phone,
        customerName: typeof req.body?.customer_name === 'string' && req.body.customer_name.trim() ? req.body.customer_name.trim().slice(0, 80) : 'Cliente WhatsApp',
        text,
        media: imageBase64 ? { kind: 'image', base64: imageBase64, caption: text || undefined } : undefined
      },
      requestOrigin(req)
    );
    res.status(201).json({ sandbox: true, result });
  });
}
