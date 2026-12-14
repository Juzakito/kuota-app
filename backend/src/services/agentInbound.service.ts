// Núcleo de mensajes entrantes del Agente WhatsApp (Meta WhatsApp Cloud API): escudo personal, horario,
// cerebro IA, catálogo/stock y pedidos. Extraído de routes/agent.routes.ts en v4.7.
import { v4 as uuidv4 } from 'uuid';
import { db } from '../db/database.js';
import { agentPlanOf } from '../security/pricing.js';
import { formatSoles, nowIso } from '../security/time.js';
import { markWhatsAppAsRead } from '../integrations/messaging.js';
import { createAgenticOrder, getEnrichedStoreCatalog, transitionAgenticOrder } from '../services/agenticCommerce.service.js';
import {
  ensureWhatsAppFirstMessageAiDisclosure,
  evaluateBusinessHours,
  evaluateContactPolicy,
  generateAgentDecision,
  type AgentCustomerContext,
  type AgentDeliveryOption,
  type AgentStoreContext
} from '../services/agentBrain.service.js';
import { ingestPaymentVoucher, parseWhatsAppVoucherText } from '../services/reconciliation.service.js';
import { analyzeVoucherScreenshot, type IncomingVoucherMedia } from '../services/voucherVision.service.js';
import {
  merchantMetaCreds,
  sendMerchantWhatsAppImage,
  sendMerchantWhatsAppInteractive,
  sendMerchantWhatsAppText
} from '../services/agentMessaging.service.js';

// ── Núcleo de procesamiento de mensajes entrantes desde WhatsApp (Meta Cloud API) ─────
export type IncomingWhatsAppMessage = {
  wamid?: string;
  metaPhoneNumberId?: string;
  businessPhone: string;
  merchantIdHint?: string;
  customerPhone: string;
  customerName: string;
  text: string;
  buttonReplyId?: string;
  sourceProvider?: 'META_WHATSAPP';
  media?: IncomingVoucherMedia;
};

export async function processIncomingWhatsAppMessage(msg: IncomingWhatsAppMessage, origin = 'https://kuota-studio.vercel.app'): Promise<Record<string, unknown>> {
  if (msg.wamid) {
    const fresh = await db
      .prepare('INSERT INTO whatsapp_webhook_events (wamid, received_at) VALUES (?, ?) ON CONFLICT (wamid) DO NOTHING')
      .run(msg.wamid, nowIso());
    if (fresh.changes === 0) {
      return { wamid: msg.wamid, status: 'DUPLICATE' };
    }
  }

  let cfg: Record<string, any> | undefined;
  // 1. Enrutamiento exacto multi-comercio por Meta Phone Number ID
  if (msg.metaPhoneNumberId) {
    cfg = (await db
      .prepare('SELECT * FROM agent_configs WHERE meta_phone_number_id = ? LIMIT 1')
      .get(msg.metaPhoneNumberId)) as Record<string, any> | undefined;
  }
  // 2. Respaldo por número comercial registrado (9 dígitos)
  if (!cfg && msg.businessPhone) {
    cfg = (await db
      .prepare("SELECT * FROM agent_configs WHERE right(regexp_replace(coalesce(whatsapp_phone, ''), '[^0-9]', '', 'g'), 9) = ? LIMIT 1")
      .get(msg.businessPhone)) as Record<string, any> | undefined;
  }
  // 3. Respaldo por merchantIdHint en pruebas automatizadas
  if (!cfg && msg.merchantIdHint) {
    cfg = (await db.prepare('SELECT * FROM agent_configs WHERE merchant_id = ?').get(msg.merchantIdHint)) as Record<string, any> | undefined;
  }
  if (!cfg || !cfg.active || cfg.paused) {
    return { customer_phone: `+51${msg.customerPhone}`, status: 'IGNORED_INACTIVE' };
  }

  const merchant = (await db.prepare('SELECT * FROM merchant_profiles WHERE id = ?').get(cfg.merchant_id)) as Record<string, any> | undefined;
  if (!merchant) return { status: 'MERCHANT_NOT_FOUND' };

  const inboundProvider = msg.sourceProvider ?? 'META_WHATSAPP';
  const creds = merchantMetaCreds(cfg);
  if (msg.wamid) {
    void markWhatsAppAsRead(msg.wamid, creds);
  }

  const ts = nowIso();
  const customerE164 = `+51${msg.customerPhone}`;
  let conv = (await db
    .prepare('SELECT * FROM agent_conversations WHERE merchant_id = ? AND customer_phone = ? ORDER BY last_message_at DESC LIMIT 1')
    .get(merchant.id, customerE164)) as Record<string, any> | undefined;

  // Catálogo unificado v3.2 + metadatos completos de tienda para personalización automática v5.6
  const liveStore = (await db
    .prepare(
      `SELECT slug, title, tagline, active, status, announcement_bar, announcement_enabled, return_policy_text, return_window_days
       FROM merchant_stores
       WHERE merchant_id = ? AND (status = 'LIVE' OR (active = TRUE AND status <> 'PAUSED'))
       LIMIT 1`
    )
    .get(merchant.id)) as
    | {
        slug: string;
        title: string;
        tagline?: string | null;
        active: boolean;
        status: string;
        announcement_bar?: string | null;
        announcement_enabled?: boolean;
        return_policy_text?: string | null;
        return_window_days?: number | null;
      }
    | undefined;

  const storeContext: AgentStoreContext | null = liveStore
    ? {
        title: liveStore.title,
        tagline: liveStore.tagline ?? null,
        announcement_bar: liveStore.announcement_bar ?? null,
        announcement_enabled: liveStore.announcement_enabled !== false,
        return_policy_text: liveStore.return_policy_text ?? null,
        return_window_days: liveStore.return_window_days ?? 7
      }
    : null;

  const storeUrl = liveStore ? `${origin}/t/${liveStore.slug}` : null;

  // Kuota v5.0 Naked Commerce · Aprobación/rechazo/despacho de pedidos directo desde el WhatsApp del dueño (sin consumir cuota de cliente)
  const norm9 = (raw: unknown) => String(raw ?? '').replace(/\D/g, '').replace(/^51(?=\d{9}$)/, '').slice(-9);
  const storeWaPhoneRow = (await db
    .prepare('SELECT whatsapp_phone FROM merchant_stores WHERE merchant_id = ? LIMIT 1')
    .get(merchant.id)) as { whatsapp_phone?: string | null } | undefined;
  const ownerPhones = new Set(
    [merchant.phone, storeWaPhoneRow?.whatsapp_phone, cfg.whatsapp_phone].map(norm9).filter((p) => p.length === 9)
  );
  const sender9 = norm9(msg.customerPhone);
  const trimmedCmd = String(msg.text || '').trim();
  const cmdMatch =
    ownerPhones.has(sender9) &&
    trimmedCmd.match(/^(1|2|3|aceptar|rechazar|despachar|listo|enviado)(?:\s+(ord_[a-z0-9_-]+))?(?:\s+(.+))?$/i);

  if (cmdMatch) {
    const verb = cmdMatch[1].toLowerCase();
    const explicitOrderId = cmdMatch[2] ? cmdMatch[2].trim() : null;
    const extraReason = cmdMatch[3] ? cmdMatch[3].trim().slice(0, 180) : undefined;
    const action: 'accept' | 'reject' | 'ship' =
      verb === '1' || verb === 'aceptar'
        ? 'accept'
        : verb === '2' || verb === 'rechazar'
          ? 'reject'
          : 'ship';
    const targetStatus = action === 'ship' ? 'ACCEPTED' : 'PAID';

    const targetOrder = explicitOrderId
      ? ((await db.prepare('SELECT * FROM store_orders WHERE id = ? AND merchant_id = ?').get(explicitOrderId, merchant.id)) as Record<string, any> | undefined)
      : ((await db
          .prepare('SELECT * FROM store_orders WHERE merchant_id = ? AND status = ? ORDER BY created_at DESC LIMIT 1')
          .get(merchant.id, targetStatus)) as Record<string, any> | undefined);

    if (targetOrder) {
      const tr = await transitionAgenticOrder(String(targetOrder.id), action, {
        merchantId: String(merchant.id),
        reason: extraReason || (action === 'reject' ? 'Rechazado por el comercio vía WhatsApp' : undefined)
      });
      const reply = tr.ok
        ? action === 'accept'
          ? `Pedido ${targetOrder.id} ACEPTADO. Ya notificamos al cliente (${targetOrder.buyer_name || 'Cliente'}) y sincronizamos tu app Kuota y Studio.`
          : action === 'ship'
            ? `Pedido ${targetOrder.id} marcado EN CAMINO / LISTO. Enviamos el código de entrega al cliente.`
            : `Pedido ${targetOrder.id} RECHAZADO. Se registró la devolución pendiente en tu app Kuota.`
        : `No pudimos actualizar el pedido ${targetOrder.id}: ${tr.message}`;
      await sendMerchantWhatsAppText(cfg, customerE164, reply).catch(() => {});
      return {
        status: 'MERCHANT_ORDER_COMMAND',
        action,
        order_id: targetOrder.id,
        ok: tr.ok,
        order_status: tr.ok ? tr.order.status : targetOrder.status,
        reply
      };
    }
  }

  const catalog = await getEnrichedStoreCatalog(String(merchant.id), { onlyVisible: true, forAgent: false });

  // Escudo Personales vs. Clientes (no consume cuota mensual ni responde a familia/amigos, pero siempre admite vouchers/capturas de pago)
  const preParsedVoucher = parseWhatsAppVoucherText(msg.text);
  const hasIncomingImage = msg.media?.kind === 'image';
  const contactPolicy = evaluateContactPolicy({
    cfg,
    customerPhone9: msg.customerPhone,
    text: msg.text,
    buttonReplyId: msg.buttonReplyId,
    hasActiveConv: Boolean(conv),
    existingContactType: conv?.contact_type ?? null,
    catalog
  });
  if (!contactPolicy.allow && !preParsedVoucher.isVoucher && !hasIncomingImage) {
    return {
      customer_phone: customerE164,
      status: 'IGNORED_PERSONAL',
      reason: contactPolicy.reason
    };
  }

  const plan = agentPlanOf(cfg.plan_code);
  const isNewConv = !conv;

  if (isNewConv && Number(cfg.conversations_this_month || 0) >= plan.monthly_conversations) {
    const convId = 'aconv_' + uuidv4().substring(0, 10);
    await db
      .prepare(
        `INSERT INTO agent_conversations (id, merchant_id, customer_name, customer_phone, status, last_message, last_message_at, taken_by_owner, created_at)
         VALUES (?, ?, ?, ?, 'NEEDS_HELP', ?, ?, TRUE, ?)`
      )
      .run(convId, merchant.id, msg.customerName, customerE164, msg.text.slice(0, 160), ts, ts);
    await db
      .prepare(
        `INSERT INTO agent_messages (id, conversation_id, sender, body, wamid, delivery_status, delivery_provider, created_at)
         VALUES (?, ?, 'CUSTOMER', ?, ?, 'RECEIVED', ?, ?)`
      )
      .run('amsg_' + uuidv4().substring(0, 10), convId, msg.text, msg.wamid ?? null, inboundProvider, ts);
    await db
      .prepare("INSERT INTO merchant_notifications (id, merchant_id, kind, title, body, ref_id, created_at) VALUES (?, ?, 'AGENT_LIMIT', ?, ?, ?, ?)")
      .run(
        'ntf_' + uuidv4().substring(0, 10),
        merchant.id,
        'Límite mensual del Agente alcanzado',
        `Llegaste a ${plan.monthly_conversations} conversaciones este mes. Atiende a ${msg.customerName} desde WhatsApp o amplía tu plan.`,
        convId,
        ts
      );
    return { conversation_id: convId, status: 'MONTHLY_LIMIT_REACHED' };
  }

  if (!conv) {
    const convId = 'aconv_' + uuidv4().substring(0, 10);
    await db
      .prepare(
        `INSERT INTO agent_conversations (id, merchant_id, customer_name, customer_phone, status, last_message, last_message_at, contact_type, created_at)
         VALUES (?, ?, ?, ?, 'ORDERING', ?, ?, 'CUSTOMER', ?)`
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
    .prepare(
      `INSERT INTO agent_messages (id, conversation_id, sender, body, wamid, delivery_status, delivery_provider, created_at)
       VALUES (?, ?, 'CUSTOMER', ?, ?, 'RECEIVED', ?, ?)`
    )
    .run('amsg_' + uuidv4().substring(0, 10), conv.id, msg.text || '[Captura de pantalla enviada]', msg.wamid ?? null, inboundProvider, ts);

  // Cumplimiento Ley N.° 31814 · Detectar si es el primer mensaje de IA en la conversación para avisar siempre que habla con una IA
  const priorAgentRow = await db
    .prepare("SELECT 1 AS ok FROM agent_messages WHERE conversation_id = ? AND sender = 'AGENT' LIMIT 1")
    .get(conv.id);
  const isFirstAgentTurn = !priorAgentRow;
  const shopDisplayName = liveStore?.title || merchant.business_name || null;
  const withFirstTurnAiNotice = (rawReply: string) =>
    ensureWhatsAppFirstMessageAiDisclosure(rawReply, isFirstAgentTurn, cfg.agent_name, shopDisplayName);

  // Kuota v5.5 · OCR Multimodal (Visión IA + SHA-256 anti-fraude) para capturas de pantalla de vouchers por WhatsApp
  if (msg.media?.kind === 'image') {
    const vision = await analyzeVoucherScreenshot({
      merchantId: String(merchant.id),
      origin,
      media: msg.media,
      caption: msg.text,
      agentConfig: cfg,
      metaAccessToken: creds?.accessToken ?? null
    });

    if (vision.isVoucher && vision.amountCents && vision.amountCents >= 100) {
      const rec = await ingestPaymentVoucher({
        merchantId: String(merchant.id),
        source: 'WHATSAPP',
        rawText: vision.summaryText,
        channel: vision.channel,
        amountCents: vision.amountCents,
        operationRef: vision.operationRef,
        securityCode: vision.securityCode,
        payerName: vision.payerName || msg.customerName,
        customerPhone: msg.customerPhone,
        orderId: vision.orderIdHint,
        conversationId: String(conv.id),
        imageUrl: vision.imageUrl,
        imageSha256: vision.imageSha256,
        ocrProvider: vision.provider,
        ocrRawJson: vision.rawExtractedJson
      });

      const amtLabel = formatSoles(vision.amountCents);
      const refTag = rec.voucher.operation_ref ? ` (Ref: ${rec.voucher.operation_ref})` : '';
      const vReply = withFirstTurnAiNotice(
        rec.duplicate_fraud_alert
          ? `Alerta: esta captura de pago por ${amtLabel}${refTag} ya fue registrada anteriormente. El comercio verificará tu pago manualmente antes de despachar.`
          : rec.voucher.status === 'AUTO_MATCHED'
            ? `Captura verificada automáticamente por ${amtLabel}${refTag}.${rec.reconciled_order_id ? ` Tu pedido ${rec.reconciled_order_id} quedó confirmado.` : ' Gracias por tu compra.'}`
            : `Recibimos tu captura de pago por ${amtLabel}${refTag}. En cuanto figure el abono en ${vision.bankName} se validará automáticamente.`
      );

      const outMsgId = 'amsg_' + uuidv4().substring(0, 10);
      const sent = await sendMerchantWhatsAppText(cfg, customerE164, vReply);
      await db
        .prepare(
          `INSERT INTO agent_messages (id, conversation_id, sender, body, wamid, delivery_status, delivery_provider, created_at)
           VALUES (?, ?, 'AGENT', ?, ?, ?, ?, ?)`
        )
        .run(outMsgId, conv.id, vReply, sent.message_id ?? null, sent.delivered ? 'SENT' : 'PENDING', sent.provider, nowIso());

      return {
        conversation_id: conv.id,
        status: 'WHATSAPP_VOUCHER_IMAGE_PROCESSED',
        ocr_provider: vision.provider,
        image_url: vision.imageUrl,
        image_sha256: vision.imageSha256,
        voucher: rec.voucher,
        duplicate_fraud_alert: rec.duplicate_fraud_alert,
        reconciled_order_id: rec.reconciled_order_id,
        reply: vReply,
        delivery_provider: sent.provider
      };
    }

    // Imagen recibida sin monto legible: pedir confirmación breve sin dejar al cliente sin respuesta
    if (!msg.text.trim()) {
      const askReply = withFirstTurnAiNotice(
        'Recibimos tu imagen. Si es una captura de Yape, Plin o transferencia, indícanos el monto y el código de seguridad o nro. de operación para validarlo al instante.'
      );
      const sent = await sendMerchantWhatsAppText(cfg, customerE164, askReply);
      await db
        .prepare(
          `INSERT INTO agent_messages (id, conversation_id, sender, body, wamid, delivery_status, delivery_provider, created_at)
           VALUES (?, ?, 'AGENT', ?, ?, ?, ?, ?)`
        )
        .run('amsg_' + uuidv4().substring(0, 10), conv.id, askReply, sent.message_id ?? null, sent.delivered ? 'SENT' : 'PENDING', sent.provider, nowIso());
      return {
        conversation_id: conv.id,
        status: 'WHATSAPP_IMAGE_NEEDS_DETAILS',
        ocr_provider: vision.provider,
        image_url: vision.imageUrl,
        image_sha256: vision.imageSha256,
        reply: askReply,
        delivery_provider: sent.provider
      };
    }
  }

  // Kuota v5.4 · Captura y conciliación automática en tiempo real de vouchers enviados por WhatsApp
  const parsedVoucher = parseWhatsAppVoucherText(msg.text);
  if (parsedVoucher.isVoucher && parsedVoucher.amountCents && parsedVoucher.amountCents >= 100) {
    const rec = await ingestPaymentVoucher({
      merchantId: String(merchant.id),
      source: 'WHATSAPP',
      rawText: msg.text,
      channel: parsedVoucher.channel,
      amountCents: parsedVoucher.amountCents,
      operationRef: parsedVoucher.operationRef,
      securityCode: parsedVoucher.securityCode,
      payerName: parsedVoucher.payerName || msg.customerName,
      customerPhone: msg.customerPhone,
      orderId: parsedVoucher.orderIdHint,
      conversationId: String(conv.id)
    });
    const amtLabel = formatSoles(parsedVoucher.amountCents);
    const refTag = rec.voucher.operation_ref ? ` (Ref: ${rec.voucher.operation_ref})` : '';
    const vReply = withFirstTurnAiNotice(
      rec.duplicate_fraud_alert
        ? `Este comprobante por ${amtLabel}${refTag} ya fue registrado anteriormente. El comercio verificará tu pago manualmente antes de despachar.`
        : rec.voucher.status === 'AUTO_MATCHED'
          ? `Pago verificado automáticamente por ${amtLabel}${refTag}.${rec.reconciled_order_id ? ` Tu pedido ${rec.reconciled_order_id} quedó confirmado.` : ' Gracias por tu compra.'}`
          : `Recibimos tu comprobante de ${amtLabel}${refTag}. En cuanto figure el abono en ${parsedVoucher.bankName} se validará automáticamente.`
    );

    const outMsgId = 'amsg_' + uuidv4().substring(0, 10);
    const sent = await sendMerchantWhatsAppText(cfg, customerE164, vReply);
    await db
      .prepare(
        `INSERT INTO agent_messages (id, conversation_id, sender, body, wamid, delivery_status, delivery_provider, created_at)
         VALUES (?, ?, 'AGENT', ?, ?, ?, ?, ?)`
      )
      .run(outMsgId, conv.id, vReply, sent.message_id ?? null, sent.delivered ? 'SENT' : 'PENDING', sent.provider, nowIso());

    return {
      conversation_id: conv.id,
      status: 'WHATSAPP_VOUCHER_PROCESSED',
      voucher: rec.voucher,
      duplicate_fraud_alert: rec.duplicate_fraud_alert,
      reconciled_order_id: rec.reconciled_order_id,
      reply: vReply,
      delivery_provider: sent.provider
    };
  }

  // Resolver respuestas numéricas (1, 2, 3) del menú interactivo usando last_options_json
  let resolvedButtonReplyId = msg.buttonReplyId;
  if (!resolvedButtonReplyId && /^[1-3]$/.test(msg.text.trim()) && typeof conv.last_options_json === 'string') {
    try {
      const opts = JSON.parse(conv.last_options_json) as Array<{ id?: string }>;
      const picked = opts[Number(msg.text.trim()) - 1];
      if (picked && typeof picked.id === 'string' && picked.id.trim()) {
        resolvedButtonReplyId = picked.id.trim();
      }
    } catch {
      /* ignorar opciones mal formadas */
    }
  }

  // Si el dueño tomó la conversación manualmente o desde su celular, verificar si ya venció el cooldown automático
  if (conv.taken_by_owner) {
    if (conv.owner_takeover_until && new Date(conv.owner_takeover_until).getTime() <= Date.now()) {
      await db
        .prepare('UPDATE agent_conversations SET taken_by_owner = FALSE, owner_takeover_until = NULL WHERE id = ?')
        .run(conv.id);
      conv.taken_by_owner = false;
    } else {
      return { conversation_id: conv.id, status: 'OWNER_HANDLING', takeover_until: conv.owner_takeover_until ?? null };
    }
  }

  // Horario comercial oficial (America/Lima)
  const hoursEval = evaluateBusinessHours(cfg);
  if (!hoursEval.isOpen) {
    if (hoursEval.mode === 'SILENT') {
      return { conversation_id: conv.id, status: 'AFTER_HOURS_SILENT' };
    }
    if (hoursEval.mode === 'AWAY_MESSAGE') {
      const lastAwayMs = conv.last_away_sent_at ? new Date(conv.last_away_sent_at).getTime() : 0;
      const twoHoursMs = 2 * 60 * 60 * 1000;
      if (Date.now() - lastAwayMs < twoHoursMs) {
        return { conversation_id: conv.id, status: 'AFTER_HOURS_AWAY_COOLDOWN' };
      }
      const awayText = withFirstTurnAiNotice(
        `${hoursEval.awayMessage}${storeUrl ? `\n\n🛍️ Compra 24/7 en nuestra tienda online: ${storeUrl}` : ''}`
      );
      const delivery = await sendMerchantWhatsAppText(cfg, customerE164, awayText);
      const deliveryStatus = delivery.provider === 'SANDBOX' ? 'SANDBOX' : delivery.delivered ? 'SENT' : 'FAILED';
      await db
        .prepare(
          `INSERT INTO agent_messages (id, conversation_id, sender, body, wamid, delivery_status, delivery_provider, created_at)
           VALUES (?, ?, 'AGENT', ?, ?, ?, ?, ?)`
        )
        .run('amsg_' + uuidv4().substring(0, 10), conv.id, awayText, delivery.message_id ?? null, deliveryStatus, delivery.provider, nowIso());
      await db
        .prepare('UPDATE agent_conversations SET last_message = ?, last_message_at = ?, last_away_sent_at = ? WHERE id = ?')
        .run(awayText.slice(0, 160), nowIso(), nowIso(), conv.id);
      return {
        conversation_id: conv.id,
        status: 'AFTER_HOURS_AWAY_SENT',
        reply: awayText,
        delivery_provider: delivery.provider
      };
    }
  }

  // Cargar historial reciente (12 turnos), métodos de envío con zonas y memoria de pedidos del cliente (v5.6)
  const historyRows = (await db
    .prepare('SELECT sender, body FROM agent_messages WHERE conversation_id = ? ORDER BY created_at DESC LIMIT 13')
    .all(conv.id)) as Array<{ sender: string; body: string }>;
  const history = historyRows.slice(1).reverse();

  const deliveryRows = (await db
    .prepare('SELECT type, label, zones_json, fee_cents, eta_text FROM delivery_methods WHERE merchant_id = ? AND active = TRUE')
    .all(merchant.id)) as Array<{
    type: string;
    label: string | null;
    zones_json: string | null;
    fee_cents: number;
    eta_text: string | null;
  }>;
  const deliveryMethods: AgentDeliveryOption[] = deliveryRows.map((d) => {
    let zones: string[] = [];
    if (typeof d.zones_json === 'string' && d.zones_json.trim()) {
      try {
        const parsed = JSON.parse(d.zones_json);
        if (Array.isArray(parsed)) zones = parsed.map((z) => String(z));
      } catch {
        /* ignorar */
      }
    }
    return {
      type: d.type,
      label: d.label || (d.type === 'PICKUP' ? 'Recojo en tienda' : d.type === 'LOCAL' ? 'Envío local' : 'Envío a provincia'),
      zones,
      fee_cents: Number(d.fee_cents || 0),
      eta_text: d.eta_text
    };
  });
  const deliverySummary = deliveryMethods.length
    ? deliveryMethods
        .map(
          (d) =>
            `${d.label} (${d.fee_cents > 0 ? formatSoles(d.fee_cents) : 'gratis'}${d.eta_text ? `, ${d.eta_text}` : ''})`
        )
        .join(' · ')
    : null;

  // Memoria de pedidos previos/activos del cliente para seguimiento inteligente y saludo personalizado
  const recentOrderRows = (await db
    .prepare(
      `SELECT o.id, o.status, o.total_cents, o.items_json, o.delivery_code, o.boleta_number, o.created_at,
              op.payment_code AS pay360_code
       FROM store_orders o
       LEFT JOIN order_payments op ON op.order_id = o.id
       WHERE o.merchant_id = ?
         AND right(regexp_replace(coalesce(o.buyer_phone, ''), '[^0-9]', '', 'g'), 9) = ?
       ORDER BY o.created_at DESC
       LIMIT 5`
    )
    .all(merchant.id, sender9)) as Array<Record<string, any>>;

  const customerContext: AgentCustomerContext = {
    isReturning: recentOrderRows.length > 0 || history.length > 2,
    pastOrdersCount: recentOrderRows.length,
    recentOrders: recentOrderRows.map((o) => {
      let itemsSummary = 'Pedido';
      try {
        const arr = JSON.parse(String(o.items_json || '[]')) as Array<{ name?: string; qty?: number }>;
        if (Array.isArray(arr) && arr.length > 0) {
          itemsSummary = arr
            .slice(0, 3)
            .map((it) => `${Number(it.qty || 1) > 1 ? `${it.qty}x ` : ''}${it.name || 'Producto'}`)
            .join(', ');
        }
      } catch {
        /* fallback */
      }
      return {
        id: String(o.id),
        status: String(o.status),
        total_cents: Number(o.total_cents || 0),
        items_summary: itemsSummary,
        pay360_code: o.pay360_code ? String(o.pay360_code) : null,
        delivery_code: o.delivery_code ? String(o.delivery_code) : null,
        boleta_number: o.boleta_number ? String(o.boleta_number) : null,
        created_at: String(o.created_at)
      };
    })
  };

  const decision = await generateAgentDecision({
    cfg,
    merchant,
    customerName: msg.customerName,
    text: msg.text,
    buttonReplyId: resolvedButtonReplyId,
    catalog,
    storeUrl,
    storeContext,
    deliverySummary,
    deliveryMethods,
    customerContext,
    history,
    isAfterHoursNote: !hoursEval.isOpen && hoursEval.mode === 'AUTO_REPLY'
  });

  // Si la IA detectó conversación personal en modo COMMERCIAL_ONLY -> silenciar
  if (decision.isPersonal && String(cfg.contact_filter_mode || '').toUpperCase() === 'COMMERCIAL_ONLY') {
    await db.prepare("UPDATE agent_conversations SET contact_type = 'PERSONAL' WHERE id = ?").run(conv.id);
    return { conversation_id: conv.id, status: 'IGNORED_PERSONAL', reason: 'AI_DETECTED_PERSONAL' };
  }

  // Derivación a asesor humano
  if (decision.intent === 'HANDOFF' || resolvedButtonReplyId === 'HUMAN') {
    await db.prepare("UPDATE agent_conversations SET taken_by_owner = TRUE, status = 'NEEDS_HELP' WHERE id = ?").run(conv.id);
    const handoff = withFirstTurnAiNotice(
      decision.reply ||
        `Perfecto ${msg.customerName}, acabo de avisar a ${merchant.business_name || 'nuestro equipo'} para que te responda directamente aquí en WhatsApp.`
    );
    const delivery = await sendMerchantWhatsAppText(cfg, customerE164, handoff);
    await db
      .prepare(
        `INSERT INTO agent_messages (id, conversation_id, sender, body, wamid, delivery_status, delivery_provider, created_at)
         VALUES (?, ?, 'AGENT', ?, ?, ?, ?, ?)`
      )
      .run('amsg_' + uuidv4().substring(0, 10), conv.id, handoff, delivery.message_id ?? null, delivery.provider === 'SANDBOX' ? 'SANDBOX' : 'SENT', delivery.provider, nowIso());
    return { conversation_id: conv.id, status: 'HANDED_TO_OWNER', reply: handoff, delivery_provider: delivery.provider, engine: decision.engine };
  }

  const matched = decision.productId ? catalog.find((p) => p.product_id === decision.productId) : undefined;
  const orderQty = Math.max(1, Math.min(20, decision.qty || 1));
  const buyIntent = decision.shouldCreateOrder || Boolean(resolvedButtonReplyId?.startsWith('ORDER:'));
  const greet = cfg.tone === 'PROFESIONAL' ? `Estimado/a ${msg.customerName},` : cfg.tone === 'DIRECTO' ? `Hola ${msg.customerName}:` : `¡Hola ${msg.customerName}!`;
  const isFormal = merchant.ruc_verified === true;
  const payHint =
    isFormal && cfg.accept_kuota_payments
      ? `puedes pagar con Yape/Plin (${cfg.yape_qr_label || merchant.business_name}) o con 360 Pay / Kuota Payments (boleta electrónica automática)`
      : `puedes pagar escaneando nuestro QR de Yape o Plin (${cfg.yape_qr_label || merchant.business_name || 'nuestro negocio'})`;

  let replyText: string;
  let paymentRequestId: string | null = null;
  let storeOrderId: string | null = null;
  let pay360Code: string | null = null;
  let buttons: Array<{ id: string; title: string }> = decision.buttons.length ? decision.buttons : [];

  const matchedOutOfStock = Boolean(matched && matched.available_stock !== null && matched.available_stock <= 0);
  const matchedInsufficientStock = Boolean(
    matched && buyIntent && matched.available_stock !== null && matched.available_stock > 0 && orderQty > matched.available_stock
  );
  const inStockCatalog = catalog.filter((p) => p.available_stock === null || p.available_stock > 0);

  if (matched && matchedOutOfStock) {
    const alternatives = inStockCatalog
      .filter((p) => p.product_id !== matched!.product_id)
      .sort((a, b) => (a.category === matched!.category ? -1 : 0) - (b.category === matched!.category ? -1 : 0))
      .slice(0, 2);
    if (alternatives.length > 0) {
      const altLines = alternatives.map((a) => `• ${a.name}: ${formatSoles(a.price_cents)}`).join('\n');
      replyText = `${greet} En este momento *${matched.name}* está agotado. Te propongo estas alternativas disponibles ahora:\n${altLines}${storeUrl ? `\nVer tienda: ${storeUrl}` : ''}`;
      buttons = [
        ...alternatives.map((a) => ({ id: `ORDER:${a.product_id}`, title: a.name.slice(0, 20) })),
        { id: 'HUMAN', title: 'Hablar con asesor' }
      ];
    } else {
      replyText = `${greet} En este momento *${matched.name}* está agotado y no tenemos otras unidades en stock. ¿Quieres que te avise un asesor cuando repongamos?`;
      buttons = [{ id: 'HUMAN', title: 'Hablar con asesor' }];
    }
  } else if (matched && matchedInsufficientStock) {
    const avail = Number(matched.available_stock);
    replyText = `${greet} Actualmente nos quedan *${avail}* unidad${avail === 1 ? '' : 'es'} disponible${avail === 1 ? '' : 's'} de *${matched.name}* (${formatSoles(matched.price_cents)} c/u). ¿Deseas pedir ${avail === 1 ? 'esa unidad' : `las ${avail} unidades`} (${formatSoles(matched.price_cents * avail)}) o prefieres coordinar con un asesor?`;
    buttons = [
      { id: `ORDER:${matched.product_id}`, title: `Pedir ${avail} und.`.slice(0, 20) },
      { id: 'HUMAN', title: 'Hablar con asesor' }
    ];
  } else if (matched && buyIntent) {
    const lineTotalCents = matched.price_cents * orderQty;
    const variantSuffix = decision.selectedVariant ? ` (${decision.selectedVariant})` : '';
    const itemLabel = `${orderQty > 1 ? `${orderQty}x ` : ''}${matched.name}${variantSuffix}`;
    if (isFormal && liveStore && cfg.accept_kuota_payments) {
      const created = await createAgenticOrder({
        slug: liveStore.slug,
        items: [{ product_id: matched.product_id, qty: orderQty }],
        buyerName: msg.customerName,
        buyerPhone: customerE164,
        channel: 'WHATSAPP',
        paymentMethod: 'PAY360_COUPON',
        deliveryType: 'PICKUP',
        autoMarkPaid: false
      });
      if (created.ok) {
        storeOrderId = created.order.id;
        pay360Code = created.payment?.payment_code ?? null;
        const reqId = 'apay_' + uuidv4().substring(0, 10);
        paymentRequestId = reqId;
        await db.tx(async () => {
          await db
            .prepare(
              `INSERT INTO agent_payment_requests (id, merchant_id, conversation_id, customer_name, customer_phone, amount_cents, concept, method, status, sale_id, created_at)
               VALUES (?, ?, ?, ?, ?, ?, ?, 'KUOTA_PAYMENTS', 'PENDING', NULL, ?)`
            )
            .run(reqId, merchant.id, conv.id, msg.customerName, customerE164, lineTotalCents, `${itemLabel} (${storeOrderId})`, ts);
          await db
            .prepare("UPDATE agent_conversations SET status = 'WAITING_PAYMENT', order_summary = ?, order_amount_cents = ? WHERE id = ?")
            .run(`${itemLabel} · ${storeOrderId}`, lineTotalCents, conv.id);
        });
        const trackLink = `${origin}/t/${liveStore.slug}?order=${storeOrderId}`;
        replyText = `${greet} Creamos tu pedido *${storeOrderId}* (${itemLabel}) por *${formatSoles(lineTotalCents)}* con stock reservado por 24 h.\n\n💳 *Pago con 360 Pay:*\n1. Abre tu banco o Yape (Yapear Servicios) → *360pay*\n2. Ingresa el código: *${pay360Code}*\n\n🔗 Sigue tu pedido y boleta automática aquí: ${trackLink}`;
        buttons = [{ id: 'HUMAN', title: 'Hablar con asesor' }];
      } else {
        replyText = `${greet} ${created.message}`;
        buttons = [{ id: 'CATALOG', title: 'Ver catálogo' }, { id: 'HUMAN', title: 'Hablar con asesor' }];
      }
    } else {
      const reqId = 'apay_' + uuidv4().substring(0, 10);
      const saleId = 'sale_' + uuidv4().substring(0, 10);
      paymentRequestId = reqId;
      await db.tx(async () => {
        await db
          .prepare(
            `INSERT INTO sales (id, merchant_id, source, amount_cents, concept, payer_name, channel_type, status, verified, occurred_at)
             VALUES (?, ?, 'AGENT_QR', ?, ?, ?, 'ONLINE', 'PENDING', 0, ?)`
          )
          .run(saleId, merchant.id, lineTotalCents, itemLabel, msg.customerName, ts);
        await db
          .prepare(
            `INSERT INTO agent_payment_requests (id, merchant_id, conversation_id, customer_name, customer_phone, amount_cents, concept, method, status, sale_id, created_at)
             VALUES (?, ?, ?, ?, ?, ?, ?, 'YAPE_PLIN_QR', 'PENDING', ?, ?)`
          )
          .run(reqId, merchant.id, conv.id, msg.customerName, customerE164, lineTotalCents, itemLabel, saleId, ts);
        await db
          .prepare("UPDATE agent_conversations SET status = 'WAITING_PAYMENT', order_summary = ?, order_amount_cents = ? WHERE id = ?")
          .run(itemLabel, lineTotalCents, conv.id);
      });
      replyText = `${greet} Reservamos ${itemLabel} por *${formatSoles(lineTotalCents)}*. Para confirmar tu pedido, ${payHint}. Apenas llegue el pago te confirmamos al instante aquí en WhatsApp.`;
      buttons = [{ id: 'HUMAN', title: 'Hablar con asesor' }];
    }
  } else if (matched && decision.intent !== 'QUOTE' && decision.intent !== 'OFFERS' && decision.intent !== 'CATALOG') {
    if (cfg.auto_send_photos !== false && matched.photos?.[0] && /^https:\/\//i.test(matched.photos[0])) {
      await sendMerchantWhatsAppImage(cfg, customerE164, matched.photos[0], `${matched.name} · ${formatSoles(matched.price_cents)}`).catch(() => {});
    }
    const stockNote = matched.available_stock !== null ? ` (Stock disponible: ${matched.available_stock})` : '';
    replyText =
      decision.reply ||
      `${greet} Tenemos *${matched.name}* a *${formatSoles(matched.price_cents)}*${stockNote}.${matched.description ? `\n${matched.description}` : ''}\nSi deseas pedirlo responde "1" o "Quiero ${matched.name}" y ${payHint}.${storeUrl ? `\nTienda: ${storeUrl}` : ''}`;
    buttons = decision.buttons.length
      ? decision.buttons
      : [
          { id: `ORDER:${matched.product_id}`, title: `Pedir ${formatSoles(matched.price_cents)}`.slice(0, 20) },
          { id: 'CATALOG', title: 'Ver catálogo' },
          { id: 'HUMAN', title: 'Hablar con asesor' }
        ];
  } else if (decision.reply) {
    replyText = decision.reply;
    if (!buttons.length) {
      buttons = inStockCatalog.length
        ? [...inStockCatalog.slice(0, 2).map((p) => ({ id: `ORDER:${p.product_id}`, title: p.name.slice(0, 20) })), { id: 'HUMAN', title: 'Hablar con asesor' }]
        : [{ id: 'HUMAN', title: 'Hablar con asesor' }];
    }
  } else if (inStockCatalog.length > 0) {
    const top = inStockCatalog
      .slice(0, 3)
      .map((p) => `• ${p.name}: ${formatSoles(p.price_cents)}${p.available_stock !== null ? ` (${p.available_stock} disp.)` : ''}`)
      .join('\n');
    replyText = `${greet} Soy ${cfg.agent_name || 'el asistente'} de ${merchant.business_name || 'nuestro negocio'} (${cfg.schedule_text || 'Lun–Sáb'}). Destacados de hoy:\n${top}${storeUrl ? `\n\n🛍️ Mira todo el catálogo online: ${storeUrl}` : ''}\nElige una opción o dime qué deseas pedir.`;
    buttons = [
      ...inStockCatalog.slice(0, 2).map((p) => ({ id: `ORDER:${p.product_id}`, title: p.name.slice(0, 20) })),
      { id: 'HUMAN', title: 'Hablar con asesor' }
    ];
  } else {
    replyText = `${greet} Soy ${cfg.agent_name || 'el asistente'} de ${merchant.business_name || 'nuestro negocio'}.${storeUrl ? ` Visita nuestra tienda: ${storeUrl}` : ''} Cuéntame qué producto buscas y te ayudo al instante.`;
    buttons = [{ id: 'HUMAN', title: 'Hablar con asesor' }];
  }

  replyText = withFirstTurnAiNotice(replyText);

  const delivery =
    buttons.length > 0
      ? await sendMerchantWhatsAppInteractive(cfg, customerE164, replyText, buttons, 'Atendido por Kuota')
      : await sendMerchantWhatsAppText(cfg, customerE164, replyText);
  const deliveryStatus = delivery.provider === 'SANDBOX' ? 'SANDBOX' : delivery.delivered ? 'SENT' : 'FAILED';

  await db
    .prepare(
      `INSERT INTO agent_messages (id, conversation_id, sender, body, wamid, delivery_status, delivery_provider, created_at)
       VALUES (?, ?, 'AGENT', ?, ?, ?, ?, ?)`
    )
    .run('amsg_' + uuidv4().substring(0, 10), conv.id, replyText, delivery.message_id ?? null, deliveryStatus, delivery.provider, nowIso());
  await db
    .prepare('UPDATE agent_conversations SET last_message = ?, last_message_at = ?, last_options_json = ? WHERE id = ?')
    .run(replyText.slice(0, 160), nowIso(), buttons.length > 0 ? JSON.stringify(buttons) : null, conv.id);

  return {
    conversation_id: conv.id,
    matched_product: matched?.name ?? null,
    out_of_stock: matchedOutOfStock,
    payment_request_id: paymentRequestId,
    store_order_id: storeOrderId,
    pay360_code: pay360Code,
    store_url: storeUrl,
    reply: replyText,
    buttons,
    wamid: delivery.message_id ?? null,
    delivery_status: deliveryStatus,
    delivery_provider: delivery.provider
  };
}
