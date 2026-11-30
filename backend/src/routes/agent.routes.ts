// Agente de venta por WhatsApp (Kuota App v2 · G1–G6, G8–G9).
// Atiende clientes por WhatsApp, cobra con el QR de Yape/Plin del comercio o con Kuota Payments
// (solo formales), confirma pagos automáticamente cuando el validador o Kuota Payments los detecta
// y concilia todo en Ventas (V1). El agente NO emite boletas: Kuota Payments las genera solas.
import { Router } from 'express';
import { randomInt } from 'node:crypto';
import { v4 as uuidv4 } from 'uuid';
import { db } from '../db/database.js';
import { config } from '../security/config.js';
import { safeEqual } from '../security/crypto.js';
import { rateLimit } from '../security/guards.js';
import { getMerchantProfile } from '../security/merchantContext.js';
import { agentPlanOf } from '../security/pricing.js';
import { formatSoles, nowIso } from '../security/time.js';
import { fail, headerString } from '../security/http.js';
import { sendWhatsAppText, verifyMetaSignature } from '../integrations/messaging.js';

export const agentRouter = Router();

const agentMsgLimiter = rateLimit({ name: 'agent-outbound', windowMs: 60_000, max: 30 });
const agentWebhookLimiter = rateLimit({ name: 'agent-webhook', windowMs: 60_000, max: 300 });

const cleanPhone = (v: unknown) => String(v ?? '').replace(/\D/g, '').replace(/^51(?=\d{9}$)/, '');

async function ensureConfig(merchantId: string) {
  let cfg = (await db.prepare('SELECT * FROM agent_configs WHERE merchant_id = ?').get(merchantId)) as Record<string, any> | undefined;
  if (!cfg) {
    const sub = (await db
      .prepare("SELECT plan_code FROM merchant_subscriptions WHERE merchant_id = ? AND product_code = 'SALES_AGENT' AND status = 'ACTIVE' ORDER BY started_at DESC LIMIT 1")
      .get(merchantId)) as { plan_code: string } | undefined;
    const plan = agentPlanOf(sub?.plan_code);
    await db
      .prepare(
        `INSERT INTO agent_configs (merchant_id, active, paused, plan_code, monthly_conversation_limit)
         VALUES (?, ?, FALSE, ?, ?) ON CONFLICT (merchant_id) DO NOTHING`
      )
      .run(merchantId, !!sub, plan.id, plan.monthly_conversations);
    cfg = (await db.prepare('SELECT * FROM agent_configs WHERE merchant_id = ?').get(merchantId)) as Record<string, any>;
  }
  return cfg;
}

// G3 · Panel principal del agente
agentRouter.get('/overview', async (req, res) => {
  const merchant = (await getMerchantProfile(req)) as Record<string, any>;
  const cfg = await ensureConfig(merchant.id);
  const sub = (await db
    .prepare("SELECT * FROM merchant_subscriptions WHERE merchant_id = ? AND product_code = 'SALES_AGENT' AND status = 'ACTIVE' ORDER BY started_at DESC LIMIT 1")
    .get(merchant.id)) as Record<string, any> | undefined;

  const isActive = Boolean(cfg.active || sub);
  const isFormal = merchant.ruc_verified === true;
  const plan = agentPlanOf(sub?.plan_code ?? cfg.plan_code);

  const convStats = (await db
    .prepare(
      `SELECT
        count(*) AS total,
        count(*) FILTER (WHERE status = 'PAID') AS closed_sales,
        count(*) FILTER (WHERE status = 'WAITING_PAYMENT') AS waiting_payment,
        count(*) FILTER (WHERE status = 'NEEDS_HELP') AS needs_help
       FROM agent_conversations WHERE merchant_id = ?`
    )
    .get(merchant.id)) as Record<string, any>;

  const payStats = (await db
    .prepare(
      `SELECT
        count(*) FILTER (WHERE status = 'VALIDATED') AS confirmed_count,
        coalesce(sum(amount_cents) FILTER (WHERE status = 'VALIDATED'), 0) AS confirmed_cents,
        count(*) FILTER (WHERE status = 'PENDING') AS pending_count,
        coalesce(sum(amount_cents) FILTER (WHERE status = 'PENDING'), 0) AS pending_cents
       FROM agent_payment_requests WHERE merchant_id = ?`
    )
    .get(merchant.id)) as Record<string, any>;

  const catalogCount = (await db
    .prepare('SELECT count(*) AS n FROM products WHERE merchant_id = ? AND deleted_at IS NULL')
    .get(merchant.id)) as { n: number };

  const usedConvs = Math.max(Number(cfg.conversations_this_month || 0), Number(convStats?.total || 0));

  res.json({
    active: isActive,
    paused: Boolean(cfg.paused),
    status: !isActive ? 'INACTIVE' : cfg.paused ? 'PAUSED' : 'ONLINE',
    is_formal: isFormal,
    plan: {
      code: plan.id,
      name: plan.name,
      monthly_limit: plan.monthly_conversations,
      used_this_month: usedConvs,
      limit_reached: usedConvs >= plan.monthly_conversations
    },
    config: {
      whatsapp_phone: cfg.whatsapp_phone ?? merchant.phone ?? null,
      whatsapp_connected: Boolean(cfg.whatsapp_connected),
      pairing_code: cfg.pairing_code ?? null,
      qr_payload: cfg.pairing_code ? `kuota-wa-link://${merchant.id}/${cfg.pairing_code}` : null,
      agent_name: cfg.agent_name,
      tone: cfg.tone,
      schedule_text: cfg.schedule_text,
      accept_yape_plin: Boolean(cfg.accept_yape_plin),
      accept_kuota_payments: isFormal && Boolean(cfg.accept_kuota_payments),
      yape_qr_label: cfg.yape_qr_label ?? merchant.business_name ?? 'Mi negocio'
    },
    metrics: {
      conversations_today: Number(convStats?.total || 0),
      sales_closed: Number(convStats?.closed_sales || 0),
      payments_confirmed_count: Number(payStats?.confirmed_count || 0),
      payments_confirmed_cents: Number(payStats?.confirmed_cents || 0),
      payments_pending_count: Number(payStats?.pending_count || 0),
      payments_pending_cents: Number(payStats?.pending_cents || 0),
      needs_help_count: Number(convStats?.needs_help || 0),
      catalog_items: Number(catalogCount?.n || 0)
    }
  });
});

// G1 · Conecta tu WhatsApp
agentRouter.post('/connect', agentMsgLimiter, async (req, res) => {
  const merchant = (await getMerchantProfile(req)) as Record<string, any>;
  await ensureConfig(merchant.id);
  const phone = cleanPhone(req.body?.whatsapp_phone);
  if (phone.length !== 9 || !phone.startsWith('9')) {
    return fail(res, 422, 'PHONE_INVALID', 'Ingresa un número de WhatsApp peruano de 9 dígitos.');
  }
  // H1: Impedir que un comercio reclame el número WhatsApp ya conectado por otro comercio.
  const other = await db
    .prepare("SELECT merchant_id FROM agent_configs WHERE right(regexp_replace(coalesce(whatsapp_phone, ''), '[^0-9]', '', 'g'), 9) = ? AND merchant_id <> ? AND whatsapp_connected = TRUE LIMIT 1")
    .get(phone, merchant.id);
  if (other) {
    return fail(res, 409, 'WHATSAPP_ALREADY_CONNECTED', 'Este número de WhatsApp ya está vinculado a otro comercio en Kuota.');
  }
  const pairingCode = `KQ-${randomInt(1000, 10000)}`;
  await db
    .prepare(
      `UPDATE agent_configs
       SET active = TRUE, paused = FALSE, whatsapp_phone = ?, whatsapp_connected = TRUE, pairing_code = ?, updated_at = ?
       WHERE merchant_id = ?`
    )
    .run(`+51${phone}`, pairingCode, nowIso(), merchant.id);

  res.json({
    connected: true,
    whatsapp_phone: `+51${phone}`,
    pairing_code: pairingCode,
    qr_payload: `kuota-wa-link://${merchant.id}/${pairingCode}`
  });
});

// G2 & G9 · Configura / edita tu agente (sin configuración de boletas: las emite Kuota Payments)
agentRouter.put('/config', async (req, res) => {
  const merchant = (await getMerchantProfile(req)) as Record<string, any>;
  const cfg = await ensureConfig(merchant.id);
  const isFormal = merchant.ruc_verified === true;
  const b = (req.body ?? {}) as Record<string, any>;

  const agentName = typeof b.agent_name === 'string' && b.agent_name.trim() ? b.agent_name.trim().slice(0, 60) : cfg.agent_name;
  const tone = ['CERCANO', 'PROFESIONAL', 'DIRECTO'].includes(b.tone) ? b.tone : cfg.tone;
  const schedule = typeof b.schedule_text === 'string' && b.schedule_text.trim() ? b.schedule_text.trim().slice(0, 80) : cfg.schedule_text;
  const acceptYapePlin = typeof b.accept_yape_plin === 'boolean' ? b.accept_yape_plin : Boolean(cfg.accept_yape_plin);
  const acceptKuotaPayments = typeof b.accept_kuota_payments === 'boolean' ? (isFormal && b.accept_kuota_payments) : Boolean(cfg.accept_kuota_payments);
  const paused = typeof b.paused === 'boolean' ? b.paused : Boolean(cfg.paused);
  const disconnect = b.disconnect_whatsapp === true;
  const yapeQrLabel = typeof b.yape_qr_label === 'string' && b.yape_qr_label.trim() ? b.yape_qr_label.trim().slice(0, 60) : cfg.yape_qr_label;

  await db
    .prepare(
      `UPDATE agent_configs
       SET active = CASE WHEN ? THEN FALSE ELSE TRUE END,
           paused = ?,
           whatsapp_connected = CASE WHEN ? THEN FALSE ELSE whatsapp_connected END,
           agent_name = ?,
           tone = ?,
           schedule_text = ?,
           accept_yape_plin = ?,
           accept_kuota_payments = ?,
           yape_qr_label = ?,
           updated_at = ?
       WHERE merchant_id = ?`
    )
    .run(disconnect, paused, disconnect, agentName, tone, schedule, acceptYapePlin, acceptKuotaPayments, yapeQrLabel, nowIso(), merchant.id);

  res.json({
    success: true,
    active: !disconnect,
    paused,
    whatsapp_connected: disconnect ? false : Boolean(cfg.whatsapp_connected),
    agent_name: agentName,
    tone,
    schedule_text: schedule,
    accept_yape_plin: acceptYapePlin,
    accept_kuota_payments: acceptKuotaPayments,
    yape_qr_label: yapeQrLabel
  });
});

// G4 · Lista de conversaciones
agentRouter.get('/conversations', async (req, res) => {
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

// G5 · Detalle de conversación
agentRouter.get('/conversations/:id', async (req, res) => {
  const merchant = (await getMerchantProfile(req)) as Record<string, any>;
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
  res.json({ conversation: conv, messages, payment_request: paymentRequest ?? null });
});

// G5 · Tomar o devolver conversación al agente
agentRouter.post('/conversations/:id/takeover', async (req, res) => {
  const merchant = (await getMerchantProfile(req)) as Record<string, any>;
  const taken = req.body?.taken !== false;
  const upd = await db
    .prepare('UPDATE agent_conversations SET taken_by_owner = ? WHERE id = ? AND merchant_id = ?')
    .run(taken, req.params.id, merchant.id);
  if (upd.changes === 0) return fail(res, 404, 'CONVERSATION_NOT_FOUND', 'Conversación no encontrada.');
  res.json({ id: req.params.id, taken_by_owner: taken });
});

// G5 · Responder en la conversación (cuando el dueño la tomó)
agentRouter.post('/conversations/:id/messages', agentMsgLimiter, async (req, res) => {
  const merchant = (await getMerchantProfile(req)) as Record<string, any>;
  const conv = (await db
    .prepare('SELECT * FROM agent_conversations WHERE id = ? AND merchant_id = ?')
    .get(req.params.id, merchant.id)) as Record<string, any> | undefined;
  if (!conv) return fail(res, 404, 'CONVERSATION_NOT_FOUND', 'Conversación no encontrada.');
  const body = typeof req.body?.body === 'string' ? req.body.body.trim().slice(0, 1000) : '';
  if (!body) return fail(res, 422, 'MESSAGE_REQUIRED', 'Escribe un mensaje para enviar.');
  // L2: En producción un comercio nunca puede falsificar mensajes con sender = CUSTOMER.
  const sender = !config.isProd && req.body?.sender === 'CUSTOMER' ? 'CUSTOMER' : 'OWNER';
  const id = 'amsg_' + uuidv4().substring(0, 10);
  const ts = nowIso();
  await db
    .prepare('INSERT INTO agent_messages (id, conversation_id, sender, body, created_at) VALUES (?, ?, ?, ?, ?)')
    .run(id, conv.id, sender, body, ts);
  await db
    .prepare('UPDATE agent_conversations SET last_message = ?, last_message_at = ?, taken_by_owner = CASE WHEN ? = \'OWNER\' THEN TRUE ELSE taken_by_owner END WHERE id = ?')
    .run(body.slice(0, 160), ts, sender, conv.id);

  let delivery: { delivered: boolean; provider: string } = { delivered: false, provider: 'SANDBOX' };
  if (sender === 'OWNER' && conv.customer_phone) {
    const resWa = await sendWhatsAppText(String(conv.customer_phone), body);
    delivery = { delivered: resWa.delivered, provider: resWa.provider };
  }
  res.status(201).json({
    id,
    conversation_id: conv.id,
    sender,
    body,
    created_at: ts,
    delivered: delivery.delivered,
    delivery_provider: delivery.provider
  });
});

// G6 · Pagos por confirmar (solo consulta y anulación; confirmación es SIEMPRE automática)
agentRouter.get('/payments', async (req, res) => {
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

// G6 · Anular cobro pendiente (nunca confirmar manualmente — regla v2)
agentRouter.post('/payments/:id/cancel', async (req, res) => {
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

// G8 · Enviar cobro por WhatsApp (QR Yape/Plin para todos; Kuota Payments solo para formales)
agentRouter.post('/charge', agentMsgLimiter, async (req, res) => {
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

  await db.tx(async () => {
    await db
      .prepare(
        `INSERT INTO agent_conversations (id, merchant_id, customer_name, customer_phone, status, order_summary, order_amount_cents, last_message, last_message_at, created_at)
         VALUES (?, ?, ?, ?, 'WAITING_PAYMENT', ?, ?, ?, ?, ?)`
      )
      .run(convId, merchant.id, customerName, `+51${phone}`, concept, amountCents, agentMsg.slice(0, 160), ts, ts);

    await db
      .prepare('INSERT INTO agent_messages (id, conversation_id, sender, body, created_at) VALUES (?, ?, \'AGENT\', ?, ?)')
      .run('amsg_' + uuidv4().substring(0, 10), convId, agentMsg, ts);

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

  const whatsappUrl = `https://wa.me/51${phone}?text=${encodeURIComponent(agentMsg)}`;
  const delivery = await sendWhatsAppText(`+51${phone}`, agentMsg);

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
    delivered: delivery.delivered,
    delivery_provider: delivery.provider
  });
});

// ── Meta WhatsApp Business Cloud API Webhook (V2-003 / V2-012 / V2-013 / V2-016) ────────────────
// GET: verificación de reto Meta (hub.mode=subscribe & hub.verify_token)
agentRouter.get('/webhook/whatsapp', agentWebhookLimiter, (req, res) => {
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

// POST: recepción de mensajes entrantes del cliente, cruce con Mi catálogo (V5), tope mensual y respuesta automática.
agentRouter.post('/webhook/whatsapp', agentWebhookLimiter, async (req, res) => {
  const raw = req.rawBody ?? JSON.stringify(req.body ?? {});
  const sig = headerString(req, 'x-hub-signature-256');
  if (!verifyMetaSignature(raw, sig)) {
    return fail(res, 401, 'INVALID_SIGNATURE', 'Firma X-Hub-Signature-256 inválida.');
  }

  type IncomingMsg = {
    wamid?: string;
    businessPhone: string;
    merchantIdHint?: string;
    customerPhone: string;
    customerName: string;
    text: string;
  };
  const incoming: IncomingMsg[] = [];
  const body = (req.body ?? {}) as Record<string, any>;

  if (Array.isArray(body.entry)) {
    for (const entry of body.entry) {
      for (const change of Array.isArray(entry?.changes) ? entry.changes : []) {
        const val = change?.value ?? {};
        const bizPhone = cleanPhone(val?.metadata?.display_phone_number);
        const contacts: Record<string, string> = {};
        for (const c of Array.isArray(val?.contacts) ? val.contacts : []) {
          if (c?.wa_id) contacts[String(c.wa_id)] = String(c?.profile?.name || 'Cliente WhatsApp');
        }
        for (const m of Array.isArray(val?.messages) ? val.messages : []) {
          const text = String(m?.text?.body || m?.button?.text || m?.interactive?.button_reply?.title || '').trim();
          const from = cleanPhone(m?.from);
          const wamid = typeof m?.id === 'string' && m.id.trim() ? m.id.trim().slice(0, 120) : undefined;
          if (from.length === 9 && text) {
            incoming.push({
              wamid,
              businessPhone: bizPhone,
              customerPhone: from,
              customerName: (contacts[String(m.from)] || 'Cliente WhatsApp').slice(0, 80),
              text: text.slice(0, 1000)
            });
          }
        }
      }
    }
  } else if (!config.isProd && typeof body.from_phone === 'string' && typeof body.text === 'string') {
    const from = cleanPhone(body.from_phone);
    if (from.length === 9 && body.text.trim()) {
      incoming.push({
        businessPhone: cleanPhone(body.business_phone),
        merchantIdHint: typeof body.merchant_id === 'string' ? body.merchant_id : undefined,
        customerPhone: from,
        customerName: typeof body.customer_name === 'string' && body.customer_name.trim() ? body.customer_name.trim().slice(0, 80) : 'Cliente WhatsApp',
        text: body.text.trim().slice(0, 1000)
      });
    }
  }

  const processed: Array<Record<string, unknown>> = [];

  for (const msg of incoming) {
    // H1: Idempotencia por wamid para reintentos de Meta Cloud API.
    if (msg.wamid) {
      const fresh = await db
        .prepare('INSERT INTO whatsapp_webhook_events (wamid, received_at) VALUES (?, ?) ON CONFLICT (wamid) DO NOTHING')
        .run(msg.wamid, nowIso());
      if (fresh.changes === 0) {
        processed.push({ wamid: msg.wamid, status: 'DUPLICATE' });
        continue;
      }
    }
    let cfg = msg.businessPhone
      ? ((await db
          .prepare("SELECT * FROM agent_configs WHERE right(regexp_replace(coalesce(whatsapp_phone, ''), '[^0-9]', '', 'g'), 9) = ? LIMIT 1")
          .get(msg.businessPhone)) as Record<string, any> | undefined)
      : undefined;
    if (!cfg && msg.merchantIdHint) {
      cfg = (await db.prepare('SELECT * FROM agent_configs WHERE merchant_id = ?').get(msg.merchantIdHint)) as Record<string, any> | undefined;
    }
    if (!cfg || !cfg.active || cfg.paused) {
      processed.push({ customer_phone: `+51${msg.customerPhone}`, status: 'IGNORED_INACTIVE' });
      continue;
    }

    const merchant = (await db.prepare('SELECT * FROM merchant_profiles WHERE id = ?').get(cfg.merchant_id)) as Record<string, any> | undefined;
    if (!merchant) continue;

    const ts = nowIso();
    const customerE164 = `+51${msg.customerPhone}`;
    let conv = (await db
      .prepare('SELECT * FROM agent_conversations WHERE merchant_id = ? AND customer_phone = ? ORDER BY last_message_at DESC LIMIT 1')
      .get(merchant.id, customerE164)) as Record<string, any> | undefined;

    const plan = agentPlanOf(cfg.plan_code);
    const isNewConv = !conv;

    // Tope mensual de conversaciones según plan (150 QR / 1,500 Tienda)
    if (isNewConv && Number(cfg.conversations_this_month || 0) >= plan.monthly_conversations) {
      const convId = 'aconv_' + uuidv4().substring(0, 10);
      await db
        .prepare(
          `INSERT INTO agent_conversations (id, merchant_id, customer_name, customer_phone, status, last_message, last_message_at, taken_by_owner, created_at)
           VALUES (?, ?, ?, ?, 'NEEDS_HELP', ?, ?, TRUE, ?)`
        )
        .run(convId, merchant.id, msg.customerName, customerE164, msg.text.slice(0, 160), ts, ts);
      await db
        .prepare("INSERT INTO agent_messages (id, conversation_id, sender, body, created_at) VALUES (?, ?, 'CUSTOMER', ?, ?)")
        .run('amsg_' + uuidv4().substring(0, 10), convId, msg.text, ts);
      await db
        .prepare("INSERT INTO merchant_notifications (id, merchant_id, kind, title, body, ref_id, created_at) VALUES (?, ?, 'AGENT_LIMIT', ?, ?, ?, ?)")
        .run(
          'ntf_' + uuidv4().substring(0, 10),
          merchant.id,
          'Límite mensual del Agente alcanzado',
          `Llegaste a ${plan.monthly_conversations} conversaciones este mes. Atiende a ${msg.customerName} desde Agente › Conversaciones o amplía tu plan.`,
          convId,
          ts
        );
      processed.push({ conversation_id: convId, status: 'MONTHLY_LIMIT_REACHED' });
      continue;
    }

    if (!conv) {
      const convId = 'aconv_' + uuidv4().substring(0, 10);
      await db
        .prepare(
          `INSERT INTO agent_conversations (id, merchant_id, customer_name, customer_phone, status, last_message, last_message_at, created_at)
           VALUES (?, ?, ?, ?, 'ORDERING', ?, ?, ?)`
        )
        .run(convId, merchant.id, msg.customerName, customerE164, msg.text.slice(0, 160), ts, ts);
      await db
        .prepare('UPDATE agent_configs SET conversations_this_month = conversations_this_month + 1, updated_at = ? WHERE merchant_id = ?')
        .run(ts, merchant.id);
      conv = (await db.prepare('SELECT * FROM agent_conversations WHERE id = ?').get(convId)) as Record<string, any>;
    } else {
      await db
        .prepare('UPDATE agent_conversations SET last_message = ?, last_message_at = ? WHERE id = ?')
        .run(msg.text.slice(0, 160), ts, conv.id);
    }

    await db
      .prepare("INSERT INTO agent_messages (id, conversation_id, sender, body, created_at) VALUES (?, ?, 'CUSTOMER', ?, ?)")
      .run('amsg_' + uuidv4().substring(0, 10), conv.id, msg.text, ts);

    // Si el dueño tomó la conversación en G5, el agente NO responde automáticamente.
    if (conv.taken_by_owner) {
      processed.push({ conversation_id: conv.id, status: 'OWNER_HANDLING' });
      continue;
    }

    // Buscar coincidencia con Mi catálogo (V5)
    const products = (await db
      .prepare('SELECT id, name, price_cents FROM products WHERE merchant_id = ? AND deleted_at IS NULL ORDER BY is_frequent DESC, sort_order ASC LIMIT 50')
      .all(merchant.id)) as Array<{ id: string; name: string; price_cents: number }>;

    const lower = msg.text.toLowerCase();
    const matched = products.find((p) => {
      const tokens = p.name.toLowerCase().split(/\s+/).filter((t) => t.length >= 3);
      return tokens.some((t) => lower.includes(t));
    });

    const buyIntent = /(quiero|dame|llevo|comprar|pedido|yape|plin|pagar|enviar|confirm)/i.test(lower);
    const greet = cfg.tone === 'PROFESIONAL' ? `Estimado/a ${msg.customerName},` : cfg.tone === 'DIRECTO' ? `Hola ${msg.customerName}:` : `¡Hola ${msg.customerName}!`;
    const isFormal = merchant.ruc_verified === true;
    const payHint =
      isFormal && cfg.accept_kuota_payments
        ? `puedes pagar con Yape/Plin (${cfg.yape_qr_label || merchant.business_name}) o con tarjeta vía Kuota Payments (con boleta electrónica automática)`
        : `puedes pagar escaneando nuestro QR de Yape o Plin (${cfg.yape_qr_label || merchant.business_name || 'nuestro negocio'})`;

    let replyText: string;
    let paymentRequestId: string | null = null;

    if (matched && buyIntent) {
      const reqId = 'apay_' + uuidv4().substring(0, 10);
      const saleId = 'sale_' + uuidv4().substring(0, 10);
      paymentRequestId = reqId;
      await db.tx(async () => {
        await db
          .prepare(
            `INSERT INTO sales (id, merchant_id, source, amount_cents, concept, payer_name, channel_type, status, verified, occurred_at)
             VALUES (?, ?, 'AGENT_QR', ?, ?, ?, 'ONLINE', 'PENDING', 0, ?)`
          )
          .run(saleId, merchant.id, matched.price_cents, matched.name, msg.customerName, ts);
        await db
          .prepare(
            `INSERT INTO agent_payment_requests (id, merchant_id, conversation_id, customer_name, customer_phone, amount_cents, concept, method, status, sale_id, created_at)
             VALUES (?, ?, ?, ?, ?, ?, ?, 'YAPE_PLIN_QR', 'PENDING', ?, ?)`
          )
          .run(reqId, merchant.id, conv.id, msg.customerName, customerE164, matched.price_cents, matched.name, saleId, ts);
        await db
          .prepare("UPDATE agent_conversations SET status = 'WAITING_PAYMENT', order_summary = ?, order_amount_cents = ? WHERE id = ?")
          .run(matched.name, matched.price_cents, conv.id);
      });
      replyText = `${greet} Reservamos ${matched.name} por ${formatSoles(matched.price_cents)}. Para confirmar tu pedido, ${payHint}. Apenas llegue el pago te confirmamos al instante.`;
    } else if (matched) {
      replyText = `${greet} Tenemos ${matched.name} a ${formatSoles(matched.price_cents)}. Si deseas pedirlo responde "Quiero ${matched.name}" y ${payHint}.`;
    } else if (products.length > 0) {
      const top = products.slice(0, 3).map((p) => `• ${p.name}: ${formatSoles(p.price_cents)}`).join('\n');
      replyText = `${greet} Soy ${cfg.agent_name || 'el asistente'} de ${merchant.business_name || 'nuestro negocio'} (${cfg.schedule_text || 'Lun–Sáb'}). Destacados de hoy:\n${top}\nCuéntame qué te gustaría pedir.`;
    } else {
      replyText = `${greet} Soy ${cfg.agent_name || 'el asistente'} de ${merchant.business_name || 'nuestro negocio'}. Cuéntame qué producto buscas y te ayudo al instante.`;
    }

    await db
      .prepare("INSERT INTO agent_messages (id, conversation_id, sender, body, created_at) VALUES (?, ?, 'AGENT', ?, ?)")
      .run('amsg_' + uuidv4().substring(0, 10), conv.id, replyText, nowIso());
    await db
      .prepare('UPDATE agent_conversations SET last_message = ?, last_message_at = ? WHERE id = ?')
      .run(replyText.slice(0, 160), nowIso(), conv.id);

    const delivery = await sendWhatsAppText(customerE164, replyText);
    processed.push({
      conversation_id: conv.id,
      matched_product: matched?.name ?? null,
      payment_request_id: paymentRequestId,
      reply: replyText,
      delivery_provider: delivery.provider
    });
  }

  res.status(200).json({ received: true, processed_count: processed.length, processed });
});
