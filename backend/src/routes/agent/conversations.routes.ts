// Agente WhatsApp · G4/G5 conversaciones y toma de control, G6 cobros pendientes y G8 cobro por WhatsApp.
import { Router } from 'express';
import { v4 as uuidv4 } from 'uuid';
import { db } from '../../db/database.js';
import { config } from '../../security/config.js';
import { getMerchantProfile } from '../../security/merchantContext.js';
import { formatSoles, nowIso } from '../../security/time.js';
import { fail } from '../../security/http.js';
import { whatsappCloudEnabled } from '../../integrations/messaging.js';
import {
  cleanPhone,
  ensureAgentConfig as ensureConfig,
  merchantOpenWaReady,
  sendMerchantWhatsAppText
} from '../../services/agentMessaging.service.js';
import { agentMsgLimiter } from './limiters.js';

export const agentConversationsRouter = Router();

// G4 · Lista de conversaciones
agentConversationsRouter.get('/conversations', async (req, res) => {
  const merchant = (await getMerchantProfile(req)) as Record<string, any>;
  const status = typeof req.query.status === 'string' ? req.query.status.toUpperCase() : null;
  let sql = 'SELECT * FROM agent_conversations WHERE merchant_id = ?';
  const params: unknown[] = [merchant.id];
  if (status && ['ORDERING', 'WAITING_PAYMENT', 'PAID', 'NEEDS_HELP'].includes(status)) {
    sql += ' AND status = ?';
    params.push(status);
  }
  sql += ' ORDER BY last_message_at DESC LIMIT 50';
  const rows = await db.prepare(sql).all(...params);
  res.json({ data: rows });
});

// G5 · Detalle de conversación (espejo en vivo del chat en WhatsApp + enlace directo wa.me)
agentConversationsRouter.get('/conversations/:id', async (req, res) => {
  const merchant = (await getMerchantProfile(req)) as Record<string, any>;
  const cfg = await ensureConfig(merchant.id);
  const conv = (await db
    .prepare('SELECT * FROM agent_conversations WHERE id = ? AND merchant_id = ?')
    .get(req.params.id, merchant.id)) as Record<string, any> | undefined;
  if (!conv) return fail(res, 404, 'CONVERSATION_NOT_FOUND', 'Conversación no encontrada.');
  const messages = await db
    .prepare('SELECT * FROM agent_messages WHERE conversation_id = ? ORDER BY created_at ASC')
    .all(conv.id);
  const paymentRequest = await db
    .prepare('SELECT * FROM agent_payment_requests WHERE conversation_id = ? ORDER BY created_at DESC LIMIT 1')
    .get(conv.id);
  const phone9 = cleanPhone(conv.customer_phone);
  const ownMeta = Boolean(cfg.meta_phone_number_id && cfg.meta_access_token_enc);
  const openWaLive = Boolean(merchantOpenWaReady(cfg));
  const metaLive = openWaLive || ownMeta || whatsappCloudEnabled();

  res.json({
    conversation: conv,
    messages,
    payment_request: paymentRequest ?? null,
    whatsapp_chat_url: phone9.length === 9 ? `https://wa.me/51${phone9}` : null,
    meta_cloud_live: metaLive,
    active_provider: openWaLive ? 'OPENWA' : ownMeta || whatsappCloudEnabled() ? 'META_WHATSAPP' : 'SANDBOX'
  });
});

// G5 · Tomar o devolver conversación al agente
agentConversationsRouter.post('/conversations/:id/takeover', async (req, res) => {
  const merchant = (await getMerchantProfile(req)) as Record<string, any>;
  const taken = req.body?.taken !== false;
  const upd = await db
    .prepare('UPDATE agent_conversations SET taken_by_owner = ? WHERE id = ? AND merchant_id = ?')
    .run(taken, req.params.id, merchant.id);
  if (upd.changes === 0) return fail(res, 404, 'CONVERSATION_NOT_FOUND', 'Conversación no encontrada.');
  res.json({ id: req.params.id, taken_by_owner: taken });
});

// G5 · Enviar mensaje al WhatsApp del cliente (vía Meta Cloud API; devuelve wa.me como respaldo)
agentConversationsRouter.post('/conversations/:id/messages', agentMsgLimiter, async (req, res) => {
  const merchant = (await getMerchantProfile(req)) as Record<string, any>;
  const cfg = await ensureConfig(merchant.id);
  const conv = (await db
    .prepare('SELECT * FROM agent_conversations WHERE id = ? AND merchant_id = ?')
    .get(req.params.id, merchant.id)) as Record<string, any> | undefined;
  if (!conv) return fail(res, 404, 'CONVERSATION_NOT_FOUND', 'Conversación no encontrada.');
  const body = typeof req.body?.body === 'string' ? req.body.body.trim().slice(0, 1000) : '';
  if (!body) return fail(res, 422, 'MESSAGE_REQUIRED', 'Escribe un mensaje para enviar.');
  const sender = !config.isProd && req.body?.sender === 'CUSTOMER' ? 'CUSTOMER' : 'OWNER';
  const id = 'amsg_' + uuidv4().substring(0, 10);
  const ts = nowIso();

  let delivery: { delivered: boolean; provider: string; message_id?: string; error?: string } = {
    delivered: false,
    provider: 'SANDBOX'
  };
  if (sender === 'OWNER' && conv.customer_phone) {
    delivery = await sendMerchantWhatsAppText(cfg, String(conv.customer_phone), body);
  }
  const deliveryStatus =
    sender === 'CUSTOMER'
      ? 'RECEIVED'
      : delivery.provider === 'SANDBOX'
        ? 'SANDBOX'
        : delivery.delivered
          ? 'SENT'
          : 'FAILED';

  await db
    .prepare(
      `INSERT INTO agent_messages (id, conversation_id, sender, body, wamid, delivery_status, delivery_provider, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
    )
    .run(id, conv.id, sender, body, delivery.message_id ?? null, deliveryStatus, delivery.provider, ts);
  await db
    .prepare(
      `UPDATE agent_conversations
       SET last_message = ?, last_message_at = ?, taken_by_owner = CASE WHEN ? = 'OWNER' THEN TRUE ELSE taken_by_owner END
       WHERE id = ?`
    )
    .run(body.slice(0, 160), ts, sender, conv.id);

  const phone9 = cleanPhone(conv.customer_phone);
  res.status(201).json({
    id,
    conversation_id: conv.id,
    sender,
    body,
    created_at: ts,
    wamid: delivery.message_id ?? null,
    delivery_status: deliveryStatus,
    delivered: delivery.delivered,
    delivery_provider: delivery.provider,
    delivery_error: delivery.error ?? null,
    whatsapp_url: phone9.length === 9 ? `https://wa.me/51${phone9}?text=${encodeURIComponent(body)}` : null
  });
});

// G6 · Pagos por confirmar
agentConversationsRouter.get('/payments', async (req, res) => {
  const merchant = (await getMerchantProfile(req)) as Record<string, any>;
  const status = typeof req.query.status === 'string' ? req.query.status.toUpperCase() : null;
  let sql = 'SELECT * FROM agent_payment_requests WHERE merchant_id = ?';
  const params: unknown[] = [merchant.id];
  if (status && ['PENDING', 'VALIDATED', 'CANCELLED'].includes(status)) {
    sql += ' AND status = ?';
    params.push(status);
  }
  sql += ' ORDER BY created_at DESC LIMIT 50';
  const rows = await db.prepare(sql).all(...params);
  res.json({ data: rows });
});

// G6 · Anular cobro pendiente
agentConversationsRouter.post('/payments/:id/cancel', async (req, res) => {
  const merchant = (await getMerchantProfile(req)) as Record<string, any>;
  const item = (await db
    .prepare('SELECT * FROM agent_payment_requests WHERE id = ? AND merchant_id = ?')
    .get(req.params.id, merchant.id)) as Record<string, any> | undefined;
  if (!item) return fail(res, 404, 'PAYMENT_REQUEST_NOT_FOUND', 'Cobro no encontrado.');
  if (item.status !== 'PENDING') {
    return fail(res, 409, 'PAYMENT_NOT_PENDING', 'Solo se pueden anular cobros pendientes.');
  }
  const ts = nowIso();
  await db
    .prepare("UPDATE agent_payment_requests SET status = 'CANCELLED', resolved_at = ? WHERE id = ?")
    .run(ts, item.id);
  if (item.sale_id) {
    await db.prepare("UPDATE sales SET status = 'CANCELLED' WHERE id = ? AND merchant_id = ?").run(item.sale_id, merchant.id);
  }
  res.json({ id: item.id, status: 'CANCELLED', resolved_at: ts });
});

// G8 · Enviar cobro al WhatsApp del cliente (Meta Cloud API + enlace directo wa.me)
agentConversationsRouter.post('/charge', agentMsgLimiter, async (req, res) => {
  const merchant = (await getMerchantProfile(req)) as Record<string, any>;
  const cfg = await ensureConfig(merchant.id);
  const isFormal = merchant.ruc_verified === true;
  const b = (req.body ?? {}) as Record<string, any>;

  const customerName = typeof b.customer_name === 'string' && b.customer_name.trim() ? b.customer_name.trim().slice(0, 80) : 'Cliente WhatsApp';
  const phone = cleanPhone(b.customer_phone);
  if (phone.length !== 9 || !phone.startsWith('9')) {
    return fail(res, 422, 'PHONE_INVALID', 'Ingresa el celular WhatsApp del cliente (9 dígitos).');
  }
  const amountCents = Math.round(Number(b.amount_cents));
  if (!Number.isFinite(amountCents) || amountCents < 100 || amountCents > 100_000_000) {
    return fail(res, 422, 'AMOUNT_INVALID', 'Ingresa un monto válido desde S/ 1.00.');
  }
  const method = b.method === 'KUOTA_PAYMENTS' ? 'KUOTA_PAYMENTS' : 'YAPE_PLIN_QR';
  if (method === 'KUOTA_PAYMENTS' && !isFormal) {
    return fail(res, 403, 'RUC_REQUIRED', 'Cobrar con Kuota Payments por WhatsApp requiere RUC verificado.');
  }
  const concept = typeof b.concept === 'string' && b.concept.trim() ? b.concept.trim().slice(0, 120) : 'Pedido por WhatsApp';
  const paymentLinkId = typeof b.payment_link_id === 'string' ? b.payment_link_id.slice(0, 40) : null;
  const paymentUrl = typeof b.payment_url === 'string' && /^https?:\/\//i.test(b.payment_url) ? b.payment_url.slice(0, 300) : null;
  const paymentCode = typeof b.payment_code === 'string' && b.payment_code.trim() ? b.payment_code.trim().slice(0, 40) : null;

  const ts = nowIso();
  const convId = 'aconv_' + uuidv4().substring(0, 10);
  const reqId = 'apay_' + uuidv4().substring(0, 10);
  const saleId = 'sale_' + uuidv4().substring(0, 10);

  const amountText = formatSoles(amountCents);
  const payDetails = [paymentUrl ? `Paga aquí: ${paymentUrl}` : null, paymentCode ? `Código de pago: ${paymentCode}` : null].filter(Boolean).join(' · ');
  const agentMsg =
    method === 'KUOTA_PAYMENTS'
      ? `¡Hola ${customerName}! Tu pedido (${concept}) es de ${amountText}. ${payDetails ? `${payDetails}. ` : ''}Paga con tarjeta, billetera o código Kuota Payments. Al confirmarse te enviaremos tu boleta automáticamente.`
      : `¡Hola ${customerName}! Tu pedido (${concept}) es de ${amountText}. Escanea nuestro QR de Yape o Plin (${cfg.yape_qr_label || merchant.business_name || 'nuestro negocio'}) y te confirmamos apenas llegue el depósito.`;

  const whatsappUrl = `https://wa.me/51${phone}?text=${encodeURIComponent(agentMsg)}`;
  const delivery = await sendMerchantWhatsAppText(cfg, `+51${phone}`, agentMsg);
  const deliveryStatus = delivery.provider === 'SANDBOX' ? 'SANDBOX' : delivery.delivered ? 'SENT' : 'FAILED';

  await db.tx(async () => {
    await db
      .prepare(
        `INSERT INTO agent_conversations (id, merchant_id, customer_name, customer_phone, status, order_summary, order_amount_cents, last_message, last_message_at, created_at)
         VALUES (?, ?, ?, ?, 'WAITING_PAYMENT', ?, ?, ?, ?, ?)`
      )
      .run(convId, merchant.id, customerName, `+51${phone}`, concept, amountCents, agentMsg.slice(0, 160), ts, ts);

    await db
      .prepare(
        `INSERT INTO agent_messages (id, conversation_id, sender, body, wamid, delivery_status, delivery_provider, created_at)
         VALUES (?, ?, 'AGENT', ?, ?, ?, ?, ?)`
      )
      .run('amsg_' + uuidv4().substring(0, 10), convId, agentMsg, delivery.message_id ?? null, deliveryStatus, delivery.provider, ts);

    await db
      .prepare(
        `INSERT INTO sales (id, merchant_id, source, amount_cents, concept, payer_name, channel_type, status, verified, payment_link_id, occurred_at)
         VALUES (?, ?, ?, ?, ?, ?, 'ONLINE', 'PENDING', 0, ?, ?)`
      )
      .run(saleId, merchant.id, method === 'KUOTA_PAYMENTS' ? 'AGENT_POS' : 'AGENT_QR', amountCents, concept, customerName, paymentLinkId, ts);

    await db
      .prepare(
        `INSERT INTO agent_payment_requests (id, merchant_id, conversation_id, customer_name, customer_phone, amount_cents, concept, method, payment_link_id, status, sale_id, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'PENDING', ?, ?)`
      )
      .run(reqId, merchant.id, convId, customerName, `+51${phone}`, amountCents, concept, method, paymentLinkId, saleId, ts);

    await db
      .prepare('UPDATE agent_configs SET conversations_this_month = conversations_this_month + 1, updated_at = ? WHERE merchant_id = ?')
      .run(ts, merchant.id);
  });

  res.status(201).json({
    id: reqId,
    conversation_id: convId,
    sale_id: saleId,
    status: 'PENDING',
    method,
    amount_cents: amountCents,
    concept,
    message: agentMsg,
    whatsapp_url: whatsappUrl,
    wamid: delivery.message_id ?? null,
    delivery_status: deliveryStatus,
    delivered: delivery.delivered,
    delivery_provider: delivery.provider
  });
});
