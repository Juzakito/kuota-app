// Agente WhatsApp · webhooks firmados de OpenWA y Meta Cloud API, verificación de Meta y simulador.
import { Router } from 'express';
import { v4 as uuidv4 } from 'uuid';
import { db } from '../../db/database.js';
import { config } from '../../security/config.js';
import { safeEqual } from '../../security/crypto.js';
import { getMerchantProfile } from '../../security/merchantContext.js';
import { nowIso } from '../../security/time.js';
import { fail, headerString } from '../../security/http.js';
import { verifyMetaSignature } from '../../integrations/messaging.js';
import { isRecentBotOutboundEcho, verifyOpenWaSignature } from '../../integrations/openwa.js';
import { cleanPhone, ensureAgentConfig as ensureConfig, requestOrigin } from '../../services/agentMessaging.service.js';
import { agentMsgLimiter, agentWebhookLimiter } from './limiters.js';
import { processIncomingWhatsAppMessage, type IncomingWhatsAppMessage } from '../../services/agentInbound.service.js';

export const agentWebhooksRouter = Router();

// ── OpenWA (Open Source WhatsApp API Gateway) Webhook Oficial ─────────────────
// Recibe eventos firmados con `X-OpenWA-Signature: sha256=<hex>` desde OpenWA:
//   - session.authenticated / session.status / session.disconnected
//   - message.ack (sent / delivered / read / failed)
//   - message.received (mensajes entrantes 1:1 -> Agente Kuota + Tienda + O1)
agentWebhooksRouter.post('/webhook/openwa', agentWebhookLimiter, async (req, res) => {
  const raw = req.rawBody ?? JSON.stringify(req.body ?? {});
  const sig = headerString(req, 'x-openwa-signature');
  if (!verifyOpenWaSignature(raw, sig)) {
    return fail(res, 401, 'INVALID_OPENWA_SIGNATURE', 'Firma X-OpenWA-Signature inválida.');
  }

  const body = (req.body ?? {}) as Record<string, any>;
  const event = typeof body.event === 'string' ? body.event : headerString(req, 'x-openwa-event') || '';
  const sessionId = typeof body.sessionId === 'string' ? body.sessionId.trim() : '';
  const data = (body.data && typeof body.data === 'object' ? body.data : {}) as Record<string, any>;

  if (event === 'test') {
    return res.status(200).json({ received: true, event: 'test', ok: true });
  }

  if (event === 'session.authenticated' && sessionId) {
    const phone = typeof data.phone === 'string' && data.phone.trim() ? data.phone.trim() : null;
    const pushName = typeof data.pushName === 'string' && data.pushName.trim() ? data.pushName.trim().slice(0, 80) : null;
    const phone9 = phone ? cleanPhone(phone) : '';
    const ts = nowIso();
    await db
      .prepare(
        `UPDATE agent_configs
         SET active = TRUE,
             paused = FALSE,
             wa_provider = 'OPENWA',
             whatsapp_connected = TRUE,
             whatsapp_phone = CASE WHEN ? <> '' THEN ? ELSE whatsapp_phone END,
             openwa_status = 'ready',
             openwa_phone = COALESCE(?, openwa_phone),
             openwa_push_name = COALESCE(?, openwa_push_name),
             openwa_connected_at = COALESCE(openwa_connected_at, ?),
             updated_at = ?
         WHERE openwa_session_id = ?`
      )
      .run(phone9, phone9 ? `+51${phone9}` : null, phone, pushName, ts, ts, sessionId);
    return res.status(200).json({ received: true, event, session_id: sessionId, status: 'ready' });
  }

  if ((event === 'session.status' || event === 'session.disconnected') && sessionId) {
    const rawStatus =
      event === 'session.disconnected'
        ? 'disconnected'
        : typeof data.status === 'string'
          ? data.status.toLowerCase()
          : 'disconnected';
    const ts = nowIso();
    await db
      .prepare(
        `UPDATE agent_configs
         SET openwa_status = ?,
             whatsapp_connected = CASE WHEN ? = 'ready' THEN TRUE ELSE whatsapp_connected END,
             openwa_connected_at = CASE WHEN ? = 'ready' THEN COALESCE(openwa_connected_at, ?) ELSE openwa_connected_at END,
             updated_at = ?
         WHERE openwa_session_id = ?
           AND (
             openwa_status IS DISTINCT FROM ?
             OR (? = 'ready' AND (whatsapp_connected IS DISTINCT FROM TRUE OR openwa_connected_at IS NULL))
           )`
      )
      .run(rawStatus, rawStatus, rawStatus, ts, ts, sessionId, rawStatus, rawStatus);
    return res.status(200).json({ received: true, event, session_id: sessionId, status: rawStatus });
  }

  if (event === 'message.ack' || event === 'message.failed') {
    const messageId = typeof data.messageId === 'string' ? data.messageId : typeof data.id === 'string' ? data.id : '';
    const statusRaw = String(data.status || (event === 'message.failed' ? 'FAILED' : '')).toUpperCase();
    if (messageId && ['SENT', 'DELIVERED', 'READ', 'FAILED'].includes(statusRaw)) {
      await db.prepare('UPDATE agent_messages SET delivery_status = ? WHERE wamid = ?').run(statusRaw, messageId);
    }
    return res.status(200).json({ received: true, event, updated: Boolean(messageId) });
  }

  if (event === 'message.sent' && sessionId) {
    // Detecta cuando el dueño responde manualmente desde su propio WhatsApp y pausa el bot en ese chat
    if (data.isGroup === true || (typeof data.kind === 'string' && data.kind !== 'individual')) {
      return res.status(200).json({ received: true, event, ignored: true });
    }
    const wamid = typeof data.id === 'string' ? data.id.trim() : '';
    const rawTo = data.to || data.chatId || '';
    const customer9 = cleanPhone(String(rawTo).split('@')[0]);
    const text = String(data.body || '').trim();
    if (customer9.length !== 9) return res.status(200).json({ received: true, event, ignored: true });

    if (wamid) {
      const botSent = await db.prepare('SELECT id FROM agent_messages WHERE wamid = ? LIMIT 1').get(wamid);
      if (botSent) return res.status(200).json({ received: true, event, echo: true });
    }
    if (isRecentBotOutboundEcho(sessionId, customer9, text)) {
      return res.status(200).json({ received: true, event, echo: true });
    }

    const cfg = (await db.prepare('SELECT * FROM agent_configs WHERE openwa_session_id = ? LIMIT 1').get(sessionId)) as Record<string, any> | undefined;
    if (!cfg) return res.status(200).json({ received: true, event, ignored: true });

    const customerE164 = `+51${customer9}`;
    const conv = (await db
      .prepare('SELECT id FROM agent_conversations WHERE merchant_id = ? AND customer_phone = ? ORDER BY last_message_at DESC LIMIT 1')
      .get(cfg.merchant_id, customerE164)) as { id: string } | undefined;

    if (conv) {
      const cooldownMin = Math.max(0, Number(cfg.human_takeover_cooldown_min ?? 30));
      const untilIso = cooldownMin > 0 ? new Date(Date.now() + cooldownMin * 60_000).toISOString() : null;
      const ts = nowIso();
      await db
        .prepare(
          `UPDATE agent_conversations
           SET taken_by_owner = TRUE, owner_takeover_until = ?, last_owner_reply_at = ?, last_message = ?, last_message_at = ?
           WHERE id = ?`
        )
        .run(untilIso, ts, (text || 'Respuesta del dueño').slice(0, 160), ts, conv.id);
      if (text) {
        await db
          .prepare(
            `INSERT INTO agent_messages (id, conversation_id, sender, body, wamid, delivery_status, delivery_provider, created_at)
             VALUES (?, ?, 'OWNER', ?, ?, 'SENT', 'OPENWA', ?)`
          )
          .run('amsg_' + uuidv4().substring(0, 10), conv.id, text.slice(0, 1000), wamid || null, ts);
      }
      return res.status(200).json({ received: true, event, owner_takeover: true, until: untilIso });
    }
    return res.status(200).json({ received: true, event, ignored: true });
  }

  if (event === 'message.received') {
    // Ignorar ecos propios, grupos, canales o estados
    if (data.fromMe === true || data.isGroup === true || (typeof data.kind === 'string' && data.kind !== 'individual')) {
      return res.status(200).json({ received: true, event, ignored: true });
    }
    const rawSender = data.senderPhone || data.contact?.phone || data.from || data.chatId || '';
    const customer9 = cleanPhone(String(rawSender).split('@')[0]);
    const caption = String(data.caption || '').trim();
    const text = String(data.body || caption || data.button?.text || '').trim();
    const buttonReplyId = typeof data.button?.id === 'string' ? data.button.id : undefined;
    const wamid = typeof data.id === 'string' && data.id.trim() ? data.id.trim().slice(0, 120) : undefined;
    const customerName = String(data.contact?.pushName || data.contact?.name || data.pushName || 'Cliente WhatsApp').slice(0, 80);

    const isImageMsg =
      data.type === 'image' ||
      data.hasMedia === true ||
      Boolean(data.media?.data || data.mediaBase64 || data.mediaUrl || data.media?.url);
    const media = isImageMsg
      ? {
          kind: 'image' as const,
          base64: typeof data.media?.data === 'string' ? data.media.data : typeof data.mediaBase64 === 'string' ? data.mediaBase64 : undefined,
          mediaUrl: typeof data.mediaUrl === 'string' ? data.mediaUrl : typeof data.media?.url === 'string' ? data.media.url : undefined,
          mimeType: typeof data.media?.mimetype === 'string' ? data.media.mimetype : typeof data.mimetype === 'string' ? data.mimetype : undefined,
          caption: caption || text || undefined
        }
      : undefined;

    if (customer9.length !== 9 || (!text && !media)) {
      return res.status(200).json({ received: true, event, ignored: true, reason: 'NON_PERU_OR_EMPTY' });
    }

    const processed = await processIncomingWhatsAppMessage(
      {
        wamid,
        openWaSessionId: sessionId || undefined,
        businessPhone: cleanPhone(String(data.to || '').split('@')[0]),
        customerPhone: customer9,
        customerName,
        text: text.slice(0, 1000),
        buttonReplyId,
        sourceProvider: 'OPENWA',
        media
      },
      requestOrigin(req)
    );
    return res.status(200).json({ received: true, event, processed });
  }

  return res.status(200).json({ received: true, event, ignored: true });
});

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
    processed.push(await processIncomingWhatsAppMessage(msg, origin));
  }

  res.status(200).json({
    received: true,
    processed_count: processed.length,
    statuses_updated: statusUpdates.length,
    processed
  });
});

// Simulador autenticado del webhook Meta (solo cuando KUOTA_SANDBOX=1) para probar el bot desde la app
agentWebhooksRouter.post('/webhook/whatsapp/simulate', agentMsgLimiter, async (req, res) => {
  if (!config.sandboxEnabled) {
    return fail(res, 404, 'NOT_FOUND', 'Disponible solo en entorno sandbox.');
  }
  const merchant = (await getMerchantProfile(req)) as Record<string, any>;
  const cfg = await ensureConfig(merchant.id);
  const phone = cleanPhone(req.body?.customer_phone || '911223344');
  const text = typeof req.body?.text === 'string' ? req.body.text.trim().slice(0, 500) : '';
  const imageBase64 = typeof req.body?.image_base64 === 'string' && req.body.image_base64.trim() ? req.body.image_base64.trim() : undefined;
  if (phone.length !== 9 || (!text && !imageBase64)) {
    return fail(res, 422, 'INVALID_INPUT', 'Envía celular de 9 dígitos y un mensaje o captura de prueba.');
  }
  const result = await processIncomingWhatsAppMessage(
    {
      metaPhoneNumberId: cfg.meta_phone_number_id ?? undefined,
      businessPhone: cleanPhone(cfg.whatsapp_phone),
      merchantIdHint: merchant.id,
      customerPhone: phone,
      customerName: typeof req.body?.customer_name === 'string' && req.body.customer_name.trim() ? req.body.customer_name.trim().slice(0, 80) : 'Cliente Prueba',
      text,
      media: imageBase64 ? { kind: 'image', base64: imageBase64, caption: text || undefined } : undefined
    },
    requestOrigin(req)
  );
  res.status(201).json({ sandbox: true, result });
});

// Meta Embedded Signup delegado a agentMetaSignup.routes.ts (montado en agentRouter).
