// Sub-router modular OpenWA + Prueba de envío WhatsApp (extraído de agent.routes.ts en v3.8).
import { Router } from 'express';
import { db } from '../db/database.js';
import { encryptSecret } from '../security/crypto.js';
import { rateLimit } from '../security/guards.js';
import { fail } from '../security/http.js';
import { getMerchantProfile } from '../security/merchantContext.js';
import { nowIso } from '../security/time.js';
import {
  sendWhatsAppTemplate,
  sendWhatsAppText,
  whatsappCloudEnabled,
  type MessagingResult
} from '../integrations/messaging.js';
import {
  buildOpenWaSessionName,
  openWaCreateOrGetSession,
  openWaEnsureWebhook,
  openWaGetQr,
  openWaGetSession,
  openWaLogoutSession,
  openWaRequestPairingCode,
  openWaSendText,
  openWaStartSession,
  resolveOpenWaGateway,
  validateCustomOpenWaUrl
} from '../integrations/openwa.js';
import {
  cleanPhone,
  ensureAgentConfig,
  merchantMetaCreds,
  merchantOpenWaReady,
  requestOrigin,
  sleep
} from '../services/agentMessaging.service.js';
import { checkMerchantOpenWaHealth } from '../services/openWaWatchdog.service.js';

export const agentOpenWaRouter = Router();
const agentMsgLimiter = rateLimit({ name: 'agent-outbound', windowMs: 60_000, max: 30 });

agentOpenWaRouter.post('/openwa/connect', agentMsgLimiter, async (req, res) => {
  const merchant = (await getMerchantProfile(req)) as Record<string, any>;
  let cfg = await ensureAgentConfig(merchant.id);
  const b = (req.body ?? {}) as Record<string, any>;

  if (typeof b.custom_base_url === 'string' && b.custom_base_url.trim()) {
    const validUrl = validateCustomOpenWaUrl(b.custom_base_url);
    if (!validUrl.ok) return fail(res, 422, 'OPENWA_URL_INVALID', validUrl.error);
    const apiKey = typeof b.custom_api_key === 'string' ? b.custom_api_key.trim() : '';
    if (apiKey.length < 8 || apiKey.length > 512) {
      return fail(res, 422, 'OPENWA_API_KEY_INVALID', 'Ingresa la X-API-Key válida de tu servidor OpenWA.');
    }
    await db
      .prepare('UPDATE agent_configs SET openwa_base_url = ?, openwa_api_key_enc = ?, updated_at = ? WHERE merchant_id = ?')
      .run(validUrl.url, encryptSecret(apiKey), nowIso(), merchant.id);
    cfg = await ensureAgentConfig(merchant.id);
  }

  const gw = resolveOpenWaGateway(cfg);
  if (!gw) {
    return fail(
      res,
      503,
      'OPENWA_NOT_CONFIGURED',
      'El gateway OpenWA aún no está activo en el servidor. Activa el servicio openwa-gateway en Railway o ingresa tu propia URL + API Key de OpenWA.'
    );
  }

  const sessionName = cfg.openwa_session_name || buildOpenWaSessionName(String(merchant.id));
  const created = await openWaCreateOrGetSession(gw, sessionName, cfg.openwa_session_id);
  if (!created.ok) return fail(res, 502, 'OPENWA_SESSION_FAILED', created.error);
  let session = created.session;

  const webhookUrl = `${requestOrigin(req)}/api/v1/agent/webhook/openwa`;
  const wh = await openWaEnsureWebhook(gw, session.id, webhookUrl, cfg.openwa_webhook_id);
  const webhookId = wh.ok ? wh.webhookId : (cfg.openwa_webhook_id ?? null);

  if (!['ready', 'qr_ready', 'authenticating', 'initializing'].includes(session.status)) {
    const started = await openWaStartSession(gw, session.id);
    if (!started.ok) return fail(res, 502, 'OPENWA_START_FAILED', started.error);
    session = started.session;
  }

  let qrCode: string | null = null;
  if (session.status !== 'ready') {
    const attempts = process.env.NODE_ENV === 'test' ? 1 : 3;
    for (let i = 0; i < attempts; i++) {
      const qr = await openWaGetQr(gw, session.id);
      if (qr?.qrCode) {
        qrCode = qr.qrCode;
        session.status = qr.status;
        break;
      }
      const fresh = await openWaGetSession(gw, session.id);
      if (fresh.ok) {
        session = fresh.session;
        if (session.status === 'ready') break;
      }
      if (i < attempts - 1) await sleep(800);
    }
  }

  let pairingCode: string | null = null;
  let formattedPairingCode: string | null = null;
  const phone9 = cleanPhone(b.phone_number || cfg.whatsapp_phone || merchant.phone);
  if (b.request_pairing_code === true && session.status !== 'ready') {
    if (phone9.length !== 9) {
      return fail(res, 422, 'PHONE_INVALID', 'Ingresa un número peruano de 9 dígitos para obtener el código de vinculación.');
    }
    const pair = await openWaRequestPairingCode(gw, session.id, `51${phone9}`);
    if (pair.ok) {
      pairingCode = pair.result.pairingCode;
      formattedPairingCode = pair.result.formattedCode;
    }
  }

  const ts = nowIso();
  const isReady = session.status === 'ready';
  await db
    .prepare(
      `UPDATE agent_configs
       SET active = TRUE,
           paused = FALSE,
           wa_provider = 'OPENWA',
           whatsapp_connected = CASE WHEN ? THEN TRUE ELSE whatsapp_connected END,
           whatsapp_phone = CASE WHEN ? <> '' THEN ? ELSE whatsapp_phone END,
           openwa_session_id = ?,
           openwa_session_name = ?,
           openwa_status = ?,
           openwa_phone = COALESCE(?, openwa_phone),
           openwa_push_name = COALESCE(?, openwa_push_name),
           openwa_webhook_id = COALESCE(?, openwa_webhook_id),
           openwa_connected_at = CASE WHEN ? THEN COALESCE(openwa_connected_at, ?) ELSE openwa_connected_at END,
           updated_at = ?
       WHERE merchant_id = ?`
    )
    .run(
      isReady,
      phone9,
      phone9 ? `+51${phone9}` : null,
      session.id,
      session.name || sessionName,
      session.status,
      session.phone,
      session.pushName,
      webhookId,
      isReady,
      ts,
      ts,
      merchant.id
    );

  res.json({
    connected: isReady,
    gateway_source: gw.source,
    session_id: session.id,
    session_name: session.name || sessionName,
    status: session.status,
    qr_code: qrCode,
    pairing_code: pairingCode,
    formatted_pairing_code: formattedPairingCode,
    phone: session.phone,
    push_name: session.pushName,
    webhook_registered: wh.ok,
    webhook_url: webhookUrl
  });
});

agentOpenWaRouter.get('/openwa/status', async (req, res) => {
  const merchant = (await getMerchantProfile(req)) as Record<string, any>;
  const cfg = await ensureAgentConfig(merchant.id);
  const gw = resolveOpenWaGateway(cfg);
  if (!gw || !cfg.openwa_session_id) {
    return res.json({
      gateway_configured: Boolean(gw),
      session_id: null,
      status: 'disconnected',
      connected: false,
      qr_code: null,
      phone: null,
      push_name: null,
      last_error: null
    });
  }

  const info = await openWaGetSession(gw, String(cfg.openwa_session_id));
  if (!info.ok) {
    return res.json({
      gateway_configured: true,
      session_id: cfg.openwa_session_id,
      status: cfg.openwa_status || 'disconnected',
      connected: cfg.openwa_status === 'ready',
      qr_code: null,
      phone: cfg.openwa_phone ?? null,
      push_name: cfg.openwa_push_name ?? null,
      last_error: info.error
    });
  }

  const session = info.session;
  const isReady = session.status === 'ready';
  let qrCode: string | null = null;
  if (!isReady && ['qr_ready', 'initializing', 'created'].includes(session.status)) {
    const qr = await openWaGetQr(gw, session.id);
    if (qr?.qrCode) qrCode = qr.qrCode;
  }

  const ts = nowIso();
  await db
    .prepare(
      `UPDATE agent_configs
       SET openwa_status = ?,
           openwa_phone = COALESCE(?, openwa_phone),
           openwa_push_name = COALESCE(?, openwa_push_name),
           whatsapp_connected = CASE WHEN ? THEN TRUE ELSE whatsapp_connected END,
           openwa_connected_at = CASE WHEN ? THEN COALESCE(openwa_connected_at, ?) ELSE openwa_connected_at END,
           updated_at = ?
       WHERE merchant_id = ?`
    )
    .run(session.status, session.phone, session.pushName, isReady, isReady, ts, ts, merchant.id);

  res.json({
    gateway_configured: true,
    session_id: session.id,
    status: session.status,
    connected: isReady,
    qr_code: qrCode,
    phone: session.phone ?? cfg.openwa_phone ?? null,
    push_name: session.pushName ?? cfg.openwa_push_name ?? null,
    last_error: session.lastError
  });
});

agentOpenWaRouter.post('/openwa/pairing-code', agentMsgLimiter, async (req, res) => {
  const merchant = (await getMerchantProfile(req)) as Record<string, any>;
  let cfg = await ensureAgentConfig(merchant.id);
  const b = (req.body ?? {}) as Record<string, any>;

  const phone9 = cleanPhone(b.phone_number || cfg.whatsapp_phone || merchant.phone);
  if (phone9.length !== 9 || !phone9.startsWith('9')) {
    return fail(res, 422, 'PHONE_INVALID', 'Ingresa un número de WhatsApp peruano de 9 dígitos (ej. 933643445).');
  }

  if (typeof b.custom_base_url === 'string' && b.custom_base_url.trim()) {
    const validUrl = validateCustomOpenWaUrl(b.custom_base_url);
    if (!validUrl.ok) return fail(res, 422, 'OPENWA_URL_INVALID', validUrl.error);
    const apiKey = typeof b.custom_api_key === 'string' ? b.custom_api_key.trim() : '';
    if (apiKey.length < 8 || apiKey.length > 512) {
      return fail(res, 422, 'OPENWA_API_KEY_INVALID', 'Ingresa la X-API-Key válida de tu servidor OpenWA.');
    }
    await db
      .prepare('UPDATE agent_configs SET openwa_base_url = ?, openwa_api_key_enc = ?, updated_at = ? WHERE merchant_id = ?')
      .run(validUrl.url, encryptSecret(apiKey), nowIso(), merchant.id);
    cfg = await ensureAgentConfig(merchant.id);
  }

  const gw = resolveOpenWaGateway(cfg);
  if (!gw) {
    return fail(
      res,
      503,
      'OPENWA_NOT_CONFIGURED',
      'El gateway OpenWA aún no está activo en el servidor. Activa el servicio openwa-gateway en Railway o configura tu servidor OpenWA propio.'
    );
  }

  const sessionName = cfg.openwa_session_name || buildOpenWaSessionName(String(merchant.id));
  const created = await openWaCreateOrGetSession(gw, sessionName, cfg.openwa_session_id);
  if (!created.ok) return fail(res, 502, 'OPENWA_SESSION_FAILED', created.error);
  let session = created.session;

  const webhookUrl = `${requestOrigin(req)}/api/v1/agent/webhook/openwa`;
  const wh = await openWaEnsureWebhook(gw, session.id, webhookUrl, cfg.openwa_webhook_id);

  if (!['ready', 'qr_ready', 'authenticating', 'initializing'].includes(session.status)) {
    const started = await openWaStartSession(gw, session.id);
    if (!started.ok) return fail(res, 502, 'OPENWA_START_FAILED', started.error);
    session = started.session;
  }

  // Si la sesión ya estaba inicializando, esperar brevemente a que quede lista para emitir código
  if (session.status === 'initializing' && process.env.NODE_ENV !== 'test') {
    for (let i = 0; i < 3; i++) {
      await sleep(800);
      const fresh = await openWaGetSession(gw, session.id);
      if (fresh.ok) {
        session = fresh.session;
        if (session.status !== 'initializing') break;
      }
    }
  }

  await db
    .prepare(
      `UPDATE agent_configs
       SET active = TRUE,
           paused = FALSE,
           wa_provider = 'OPENWA',
           whatsapp_phone = ?,
           openwa_session_id = ?,
           openwa_session_name = ?,
           openwa_status = ?,
           openwa_webhook_id = COALESCE(?, openwa_webhook_id),
           updated_at = ?
       WHERE merchant_id = ?`
    )
    .run(`+51${phone9}`, session.id, session.name || sessionName, session.status, wh.ok ? wh.webhookId : null, nowIso(), merchant.id);

  if (session.status === 'ready') {
    return res.json({
      already_connected: true,
      session_id: session.id,
      status: 'ready',
      phone: session.phone ?? `+51${phone9}`,
      pairing_code: null,
      formatted_code: null
    });
  }

  let pair = await openWaRequestPairingCode(gw, session.id, `51${phone9}`);
  if (!pair.ok && process.env.NODE_ENV !== 'test') {
    await sleep(1500);
    pair = await openWaRequestPairingCode(gw, session.id, `51${phone9}`);
  }
  if (!pair.ok) return fail(res, 502, 'OPENWA_PAIRING_FAILED', pair.error);

  res.json({
    already_connected: false,
    session_id: session.id,
    status: pair.result.status,
    phone: `+51${phone9}`,
    pairing_code: pair.result.pairingCode,
    formatted_code: pair.result.formattedCode
  });
});

agentOpenWaRouter.post('/openwa/disconnect', agentMsgLimiter, async (req, res) => {
  const merchant = (await getMerchantProfile(req)) as Record<string, any>;
  const cfg = await ensureAgentConfig(merchant.id);
  const gw = resolveOpenWaGateway(cfg);
  if (gw && cfg.openwa_session_id) {
    await openWaLogoutSession(gw, String(cfg.openwa_session_id)).catch(() => false);
  }
  const clearCustom = req.body?.clear_custom === true;
  await db
    .prepare(
      `UPDATE agent_configs
       SET openwa_status = 'disconnected',
           openwa_phone = NULL,
           openwa_push_name = NULL,
           openwa_connected_at = NULL,
           openwa_base_url = CASE WHEN ? THEN NULL ELSE openwa_base_url END,
           openwa_api_key_enc = CASE WHEN ? THEN NULL ELSE openwa_api_key_enc END,
           updated_at = ?
       WHERE merchant_id = ?`
    )
    .run(clearCustom, clearCustom, nowIso(), merchant.id);

  res.json({ disconnected: true, status: 'disconnected' });
});

// Kuota v4.0 · Diagnóstico y recuperación 1-toque de sesión OpenWA
agentOpenWaRouter.get('/openwa/health', async (req, res) => {
  const merchant = (await getMerchantProfile(req)) as Record<string, any>;
  res.json(await checkMerchantOpenWaHealth(merchant.id, { attemptRecover: false }));
});

agentOpenWaRouter.post('/openwa/recover', agentMsgLimiter, async (req, res) => {
  const merchant = (await getMerchantProfile(req)) as Record<string, any>;
  res.json(await checkMerchantOpenWaHealth(merchant.id, { attemptRecover: true }));
});

agentOpenWaRouter.post('/whatsapp/test', agentMsgLimiter, async (req, res) => {
  const merchant = (await getMerchantProfile(req)) as Record<string, any>;
  const cfg = await ensureAgentConfig(merchant.id);
  const target9 = cleanPhone(req.body?.to_phone || cfg.openwa_phone || cfg.whatsapp_phone || merchant.phone);
  if (target9.length !== 9) {
    return fail(res, 422, 'PHONE_INVALID', 'Configura primero un número de WhatsApp peruano de 9 dígitos.');
  }
  const toE164 = `+51${target9}`;
  const owaReady = merchantOpenWaReady(cfg);
  const creds = merchantMetaCreds(cfg);
  const text = `Hola ${merchant.business_name || 'comercio'}! Tu agente de ventas Kuota está conectado a WhatsApp${owaReady ? ' (vía OpenWA)' : ' Business Cloud API'} y listo para atender pedidos.`;

  let usedTemplate: string | null = null;
  let result: MessagingResult;

  if (owaReady) {
    result = await openWaSendText(owaReady.gw, owaReady.sessionId, toE164, text);
  } else {
    const metaLive = whatsappCloudEnabled(creds);
    if (metaLive && req.body?.mode !== 'text') {
      const sinceIso = new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString();
      const recentInbound = (await db
        .prepare(
          `SELECT m.id
           FROM agent_messages m
           JOIN agent_conversations c ON c.id = m.conversation_id
           WHERE c.merchant_id = ? AND c.customer_phone = ? AND m.sender = 'CUSTOMER' AND m.created_at >= ?
           LIMIT 1`
        )
        .get(merchant.id, toE164, sinceIso)) as { id: string } | undefined;

      if (recentInbound) {
        result = await sendWhatsAppText(toE164, text, creds);
      } else {
        usedTemplate = 'hello_world';
        result = await sendWhatsAppTemplate(toE164, 'hello_world', 'en_US', creds);
        if (!result.delivered && result.error_code === 132001) {
          usedTemplate = null;
          result = await sendWhatsAppText(toE164, text, creds);
        }
      }
    } else {
      result = await sendWhatsAppText(toE164, text, creds);
    }
  }

  const note =
    result.delivered && result.provider === 'OPENWA'
      ? `Mensaje real enviado a ${toE164} vía OpenWA (sin Meta ni ventana de 24 h).`
      : result.delivered && usedTemplate === 'hello_world'
        ? `Enviamos la plantilla oficial "${usedTemplate}" de Meta a ${toE164} para abrir la ventana de 24 h. Respóndele «Hola» o «Catálogo» desde tu WhatsApp y tu agente Kuota te contestará al instante.`
        : null;

  res.json({
    to: toE164,
    delivered: result.delivered,
    provider: result.provider,
    message_id: result.message_id ?? null,
    used_template: usedTemplate,
    note,
    error: result.error ?? null,
    error_code: result.error_code ?? null,
    whatsapp_url: `https://wa.me/51${target9}?text=${encodeURIComponent(text)}`
  });
});
