// Agente de venta por WhatsApp con Meta WhatsApp Business Cloud API v21.0 (G1–G6, G8–G9).
// La conversación ocurre en WhatsApp real: los mensajes entrantes llegan por webhook de Meta,
// el agente responde con mensajes interactivos (botones) en WhatsApp, cobra con QR Yape/Plin o
// Kuota Payments (solo formales), concilia automáticamente en Ventas (V1) y la app Kuota actúa
// como panel de control, monitoreo y toma de control ("Abrir en WhatsApp" o envío vía Meta API).
import { Router, type Request } from 'express';
import { randomInt } from 'node:crypto';
import { v4 as uuidv4 } from 'uuid';
import { db } from '../db/database.js';
import { config } from '../security/config.js';
import { decryptSecret, encryptSecret, safeEqual } from '../security/crypto.js';
import { rateLimit } from '../security/guards.js';
import { getMerchantProfile } from '../security/merchantContext.js';
import { agentPlanOf } from '../security/pricing.js';
import { formatSoles, nowIso } from '../security/time.js';
import { fail, headerString } from '../security/http.js';
import {
  exchangeMetaEmbeddedSignupCode,
  markWhatsAppAsRead,
  sanitizeMetaAccessToken,
  sendWhatsAppImage,
  sendWhatsAppInteractiveButtons,
  sendWhatsAppTemplate,
  sendWhatsAppText,
  verifyMetaCloudCredentials,
  verifyMetaSignature,
  whatsappCloudEnabled,
  type MessagingResult,
  type MetaCloudCredentials,
  type WhatsAppReplyButton
} from '../integrations/messaging.js';
import {
  buildOpenWaSessionName,
  formatButtonsAsOpenWaText,
  isRecentBotOutboundEcho,
  openWaCreateOrGetSession,
  openWaEnsureWebhook,
  openWaGetQr,
  openWaGetSession,
  openWaLogoutSession,
  openWaRequestPairingCode,
  openWaSendImage,
  openWaSendText,
  openWaStartSession,
  platformOpenWaEnabled,
  resolveOpenWaGateway,
  validateCustomOpenWaUrl,
  verifyOpenWaSignature,
  type OpenWaGatewayConfig
} from '../integrations/openwa.js';
import { createAgenticOrder, getEnrichedStoreCatalog } from '../services/agenticCommerce.service.js';
import {
  describeAiBrainStatus,
  evaluateBusinessHours,
  evaluateContactPolicy,
  generateAgentDecision,
  parseBusinessHours,
  parseKeywordList,
  parsePhoneList
} from '../services/agentBrain.service.js';

export const agentRouter = Router();

const agentMsgLimiter = rateLimit({ name: 'agent-outbound', windowMs: 60_000, max: 30 });
const agentWebhookLimiter = rateLimit({ name: 'agent-webhook', windowMs: 60_000, max: 300 });

const cleanPhone = (v: unknown) => String(v ?? '').replace(/\D/g, '').replace(/^51(?=\d{9}$)/, '');
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

function requestOrigin(req: Request): string {
  const proto = String(req.headers['x-forwarded-proto'] || req.protocol || 'https').split(',')[0].trim();
  const host = String(req.headers['x-forwarded-host'] || req.get('host') || 'kuota-app-production.up.railway.app').split(',')[0].trim();
  return `${proto}://${host}`;
}

export function merchantMetaCreds(cfg: Record<string, any> | undefined): MetaCloudCredentials | undefined {
  if (!cfg?.meta_phone_number_id || !cfg?.meta_access_token_enc) return undefined;
  const tok = decryptSecret(String(cfg.meta_access_token_enc));
  if (!tok) return undefined;
  return { phoneNumberId: String(cfg.meta_phone_number_id), accessToken: tok };
}

export function merchantOpenWaReady(cfg: Record<string, any> | undefined): { gw: OpenWaGatewayConfig; sessionId: string } | null {
  if (!cfg?.openwa_session_id || cfg?.openwa_status !== 'ready') return null;
  const gw = resolveOpenWaGateway(cfg);
  if (!gw) return null;
  return { gw, sessionId: String(cfg.openwa_session_id) };
}

/** Envía un texto WhatsApp por el canal activo del comercio: OpenWA (si está vinculado) → Meta Cloud API → Sandbox. */
export async function sendMerchantWhatsAppText(
  cfg: Record<string, any> | undefined,
  toPhone: string,
  text: string
): Promise<MessagingResult> {
  const owa = merchantOpenWaReady(cfg);
  if (owa && (cfg?.wa_provider !== 'META_CLOUD' || !merchantMetaCreds(cfg))) {
    return openWaSendText(owa.gw, owa.sessionId, toPhone, text);
  }
  return sendWhatsAppText(toPhone, text, merchantMetaCreds(cfg));
}

/** Envía opciones interactivas: menú numerado vía OpenWA o botones nativos vía Meta Cloud API. */
export async function sendMerchantWhatsAppInteractive(
  cfg: Record<string, any> | undefined,
  toPhone: string,
  body: string,
  buttons: WhatsAppReplyButton[],
  footer?: string
): Promise<MessagingResult> {
  const owa = merchantOpenWaReady(cfg);
  if (owa && (cfg?.wa_provider !== 'META_CLOUD' || !merchantMetaCreds(cfg))) {
    return openWaSendText(owa.gw, owa.sessionId, toPhone, formatButtonsAsOpenWaText(body, buttons, footer));
  }
  return sendWhatsAppInteractiveButtons(toPhone, body, buttons, footer, merchantMetaCreds(cfg));
}

/** Envía una imagen de producto por el canal activo del comercio (OpenWA o Meta Cloud API). */
export async function sendMerchantWhatsAppImage(
  cfg: Record<string, any> | undefined,
  toPhone: string,
  imageUrl: string,
  caption: string
): Promise<MessagingResult> {
  const owa = merchantOpenWaReady(cfg);
  if (owa && (cfg?.wa_provider !== 'META_CLOUD' || !merchantMetaCreds(cfg))) {
    return openWaSendImage(owa.gw, owa.sessionId, toPhone, imageUrl, caption);
  }
  return sendWhatsAppImage(toPhone, imageUrl, caption, merchantMetaCreds(cfg));
}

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

// G3 · Panel principal del agente (incluye estado real de Meta Cloud API)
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
  const ownMeta = Boolean(cfg.meta_phone_number_id && cfg.meta_access_token_enc);
  const platformMeta = whatsappCloudEnabled();
  const metaMode = ownMeta ? 'MERCHANT_META_CLOUD' : platformMeta ? 'PLATFORM_META_CLOUD' : 'SANDBOX';
  const verifyToken = process.env.WHATSAPP_VERIFY_TOKEN || (config.isProd ? 'Configurar WHATSAPP_VERIFY_TOKEN' : 'kuota_wa_verify');

  const openWaGw = resolveOpenWaGateway(cfg);
  const openWaLive = Boolean(openWaGw && cfg.openwa_session_id && cfg.openwa_status === 'ready');
  const activeProvider: 'OPENWA' | 'META_WHATSAPP' | 'SANDBOX' = openWaLive
    ? 'OPENWA'
    : metaMode !== 'SANDBOX'
      ? 'META_WHATSAPP'
      : 'SANDBOX';

  res.json({
    active: isActive,
    paused: Boolean(cfg.paused),
    status: !isActive ? 'INACTIVE' : cfg.paused ? 'PAUSED' : 'ONLINE',
    is_formal: isFormal,
    sandbox: config.sandboxEnabled,
    active_provider: activeProvider,
    plan: {
      code: plan.id,
      name: plan.name,
      monthly_limit: plan.monthly_conversations,
      used_this_month: usedConvs,
      limit_reached: usedConvs >= plan.monthly_conversations
    },
    openwa: {
      gateway_configured: Boolean(openWaGw),
      platform_gateway_configured: platformOpenWaEnabled(),
      has_custom_gateway: Boolean(cfg.openwa_base_url && cfg.openwa_api_key_enc),
      custom_base_url: cfg.openwa_base_url ?? null,
      session_id: cfg.openwa_session_id ?? null,
      session_name: cfg.openwa_session_name ?? null,
      status: cfg.openwa_status ?? 'disconnected',
      live: openWaLive,
      phone: cfg.openwa_phone ?? null,
      push_name: cfg.openwa_push_name ?? null,
      connected_at: cfg.openwa_connected_at ?? null,
      webhook_url: `${requestOrigin(req)}/api/v1/agent/webhook/openwa`
    },
    meta_cloud: {
      mode: metaMode,
      live: metaMode !== 'SANDBOX',
      phone_number_id: cfg.meta_phone_number_id ?? (platformMeta ? process.env.WHATSAPP_PHONE_NUMBER_ID ?? null : null),
      waba_id: cfg.meta_waba_id ?? null,
      display_phone: cfg.meta_display_phone ?? cfg.whatsapp_phone ?? null,
      connected_at: cfg.meta_connected_at ?? null,
      has_custom_token: ownMeta,
      webhook_url: `${requestOrigin(req)}/api/v1/agent/webhook/whatsapp`,
      verify_token_hint: verifyToken,
      webhook_secret_configured: Boolean((process.env.WHATSAPP_APP_SECRET || process.env.META_APP_SECRET || '').trim())
    },
    config: {
      whatsapp_phone: cfg.openwa_phone ? `+${String(cfg.openwa_phone).replace(/^\+/, '')}` : (cfg.whatsapp_phone ?? merchant.phone ?? null),
      whatsapp_connected: Boolean(cfg.whatsapp_connected || openWaLive || ownMeta),
      pairing_code: cfg.pairing_code ?? null,
      qr_payload: cfg.pairing_code ? `kuota-wa-link://${merchant.id}/${cfg.pairing_code}` : null,
      agent_name: cfg.agent_name,
      tone: cfg.tone,
      schedule_text: cfg.schedule_text,
      accept_yape_plin: Boolean(cfg.accept_yape_plin),
      accept_kuota_payments: isFormal && Boolean(cfg.accept_kuota_payments),
      yape_qr_label: cfg.yape_qr_label ?? merchant.business_name ?? 'Mi negocio',
      auto_send_photos: cfg.auto_send_photos !== false,
      business_instructions: cfg.business_instructions ?? '',
      human_takeover_cooldown_min: Number(cfg.human_takeover_cooldown_min ?? 30)
    },
    ai_brain: describeAiBrainStatus(cfg),
    schedule: {
      enabled: Boolean(cfg.business_hours_enabled),
      hours: parseBusinessHours(cfg.business_hours_json),
      after_hours_mode: String(cfg.after_hours_mode || 'AWAY_MESSAGE').toUpperCase(),
      after_hours_message: cfg.after_hours_message ?? '',
      now_eval: evaluateBusinessHours(cfg)
    },
    contact_filter: {
      mode: String(cfg.contact_filter_mode || 'COMMERCIAL_ONLY').toUpperCase(),
      excluded_phones: parsePhoneList(cfg.excluded_phones_json),
      allowed_phones: parsePhoneList(cfg.allowed_phones_json),
      commercial_keywords: parseKeywordList(cfg.commercial_keywords_json)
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

// G1 · Conecta tu WhatsApp (número comercial + código de vinculación)
agentRouter.post('/connect', agentMsgLimiter, async (req, res) => {
  const merchant = (await getMerchantProfile(req)) as Record<string, any>;
  await ensureConfig(merchant.id);
  const phone = cleanPhone(req.body?.whatsapp_phone);
  if (phone.length !== 9 || !phone.startsWith('9')) {
    return fail(res, 422, 'PHONE_INVALID', 'Ingresa un número de WhatsApp peruano de 9 dígitos.');
  }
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
    qr_payload: `kuota-wa-link://${merchant.id}/${pairingCode}`,
    webhook_url: `${requestOrigin(req)}/api/v1/agent/webhook/whatsapp`
  });
});

// G1-META · Configurar credenciales oficiales de Meta WhatsApp Business Cloud API por comercio
agentRouter.put('/meta-cloud', agentMsgLimiter, async (req, res) => {
  const merchant = (await getMerchantProfile(req)) as Record<string, any>;
  await ensureConfig(merchant.id);
  const b = (req.body ?? {}) as Record<string, any>;

  if (b.disconnect === true) {
    await db
      .prepare(
        `UPDATE agent_configs
         SET wa_provider = 'OPENWA', meta_phone_number_id = NULL, meta_waba_id = NULL, meta_access_token_enc = NULL, meta_display_phone = NULL, meta_connected_at = NULL, updated_at = ?
         WHERE merchant_id = ?`
      )
      .run(nowIso(), merchant.id);
    return res.json({ disconnected: true, mode: whatsappCloudEnabled() ? 'PLATFORM_META_CLOUD' : 'SANDBOX' });
  }

  const phoneNumberId = typeof b.phone_number_id === 'string' ? b.phone_number_id.replace(/\D/g, '').trim() : '';
  const wabaId = typeof b.waba_id === 'string' && b.waba_id.replace(/\D/g, '').trim() ? b.waba_id.replace(/\D/g, '').trim().slice(0, 40) : null;
  const accessToken = sanitizeMetaAccessToken(b.access_token);
  const displayPhone = cleanPhone(b.display_phone);

  if (!/^\d{6,25}$/.test(phoneNumberId)) {
    return fail(res, 422, 'META_PHONE_ID_INVALID', 'Ingresa un Phone Number ID válido de Meta WhatsApp Cloud API (solo dígitos, cópialo de «Identificador de número de teléfono»).');
  }
  const verifyTokenEnv = (process.env.WHATSAPP_VERIFY_TOKEN || 'kuota_wa_verify').trim();
  if (accessToken === verifyTokenEnv || accessToken === 'kuota_meta_wa_2026' || accessToken === 'kuota_wa_verify') {
    return fail(
      res,
      422,
      'META_TOKEN_IS_VERIFY_TOKEN',
      'Pegaste el Verify Token del webhook. Aquí debes pegar el «Token de acceso» de Meta que empieza con EAA… (Meta for Developers → WhatsApp → Configuración de la API).'
    );
  }
  if (!/^EAA[A-Za-z0-9_-]{25,1020}$/.test(accessToken)) {
    return fail(
      res,
      422,
      'META_TOKEN_INVALID',
      'El Access Token de Meta debe empezar con «EAA…» (sin «Bearer » ni espacios). Cópialo en Meta for Developers → WhatsApp → Configuración de la API → Token de acceso.'
    );
  }

  // Valida en vivo contra Meta Graph API antes de guardar (evita almacenar tokens expirados o Phone Number IDs erróneos)
  const check = await verifyMetaCloudCredentials({ phoneNumberId, accessToken });
  if (!check.ok) {
    return fail(res, 422, 'META_CREDENTIALS_REJECTED', check.error);
  }

  const duplicate = await db
    .prepare('SELECT merchant_id FROM agent_configs WHERE meta_phone_number_id = ? AND merchant_id <> ? LIMIT 1')
    .get(phoneNumberId, merchant.id);
  if (duplicate) {
    return fail(res, 409, 'META_PHONE_ALREADY_CONNECTED', 'Ese Phone Number ID ya está vinculado a otro comercio.');
  }

  const ts = nowIso();
  const encrypted = encryptSecret(accessToken);
  const metaDisplayPhone = displayPhone ? `+51${displayPhone}` : (check.displayPhone ?? null);
  await db
    .prepare(
      `UPDATE agent_configs
       SET active = TRUE,
           paused = FALSE,
           wa_provider = 'META_CLOUD',
           whatsapp_connected = TRUE,
           whatsapp_phone = CASE WHEN ? <> '' THEN ? ELSE whatsapp_phone END,
           meta_phone_number_id = ?,
           meta_waba_id = ?,
           meta_access_token_enc = ?,
           meta_display_phone = COALESCE(?, meta_display_phone),
           meta_connected_at = ?,
           updated_at = ?
       WHERE merchant_id = ?`
    )
    .run(
      displayPhone,
      displayPhone ? `+51${displayPhone}` : null,
      phoneNumberId,
      wabaId,
      encrypted,
      metaDisplayPhone,
      ts,
      ts,
      merchant.id
    );

  res.json({
    connected: true,
    mode: 'MERCHANT_META_CLOUD',
    phone_number_id: phoneNumberId,
    waba_id: wabaId,
    display_phone: metaDisplayPhone,
    verified_name: check.verifiedName ?? null,
    webhook_url: `${requestOrigin(req)}/api/v1/agent/webhook/whatsapp`,
    connected_at: ts
  });
});

// ── G1-OPENWA · Conexión directa con OpenWA (QR real o Código de 8 dígitos · Sin Meta) ─────────
agentRouter.post('/openwa/connect', agentMsgLimiter, async (req, res) => {
  const merchant = (await getMerchantProfile(req)) as Record<string, any>;
  let cfg = await ensureConfig(merchant.id);
  const b = (req.body ?? {}) as Record<string, any>;

  // Opcional: guardar instancia propia de OpenWA del comercio (HTTPS pública)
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
    cfg = await ensureConfig(merchant.id);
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
  if (!created.ok) {
    return fail(res, 502, 'OPENWA_SESSION_FAILED', created.error);
  }
  let session = created.session;

  // Registrar webhook firmado apuntando al backend de Kuota
  const webhookUrl = `${requestOrigin(req)}/api/v1/agent/webhook/openwa`;
  const wh = await openWaEnsureWebhook(gw, session.id, webhookUrl, cfg.openwa_webhook_id);
  const webhookId = wh.ok ? wh.webhookId : (cfg.openwa_webhook_id ?? null);

  // Iniciar la sesión si no está lista ni esperando QR
  if (!['ready', 'qr_ready', 'authenticating'].includes(session.status)) {
    const started = await openWaStartSession(gw, session.id);
    if (!started.ok) {
      return fail(res, 502, 'OPENWA_START_FAILED', started.error);
    }
    session = started.session;
  }

  // Si aún está inicializando, esperamos brevemente hasta 2.4 s para entregar QR inmediato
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

  // Opcional: solicitar inmediatamente código de 8 dígitos para vincular desde el mismo celular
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

agentRouter.get('/openwa/status', async (req, res) => {
  const merchant = (await getMerchantProfile(req)) as Record<string, any>;
  const cfg = await ensureConfig(merchant.id);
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

agentRouter.post('/openwa/pairing-code', agentMsgLimiter, async (req, res) => {
  const merchant = (await getMerchantProfile(req)) as Record<string, any>;
  let cfg = await ensureConfig(merchant.id);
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
    cfg = await ensureConfig(merchant.id);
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

  if (!['ready', 'qr_ready', 'authenticating'].includes(session.status)) {
    const started = await openWaStartSession(gw, session.id);
    if (!started.ok) return fail(res, 502, 'OPENWA_START_FAILED', started.error);
    session = started.session;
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
  if (!pair.ok) {
    return fail(res, 502, 'OPENWA_PAIRING_FAILED', pair.error);
  }

  res.json({
    already_connected: false,
    session_id: session.id,
    status: pair.result.status,
    phone: `+51${phone9}`,
    pairing_code: pair.result.pairingCode,
    formatted_code: pair.result.formattedCode
  });
});

agentRouter.post('/openwa/disconnect', agentMsgLimiter, async (req, res) => {
  const merchant = (await getMerchantProfile(req)) as Record<string, any>;
  const cfg = await ensureConfig(merchant.id);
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

// G1-TEST · Enviar un mensaje de prueba real vía OpenWA (preferido) o Meta Cloud API
agentRouter.post('/whatsapp/test', agentMsgLimiter, async (req, res) => {
  const merchant = (await getMerchantProfile(req)) as Record<string, any>;
  const cfg = await ensureConfig(merchant.id);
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
    // OpenWA envía texto libre directo sin ventana de 24 h ni plantillas obligatorias
    result = await openWaSendText(owaReady.gw, owaReady.sessionId, toE164, text);
  } else {
    const metaLive = whatsappCloudEnabled(creds);
    if (metaLive && req.body?.mode !== 'text') {
      // Verifica si ya existe una ventana activa de 24 h (el usuario escribió primero al bot)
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
        // Sin ventana de 24 h abierta: usa la plantilla oficial `hello_world` de Meta para garantizar entrega real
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

// G2 & G9 · Configura / edita tu agente (IA generativa, horarios Lima, filtro personales vs clientes)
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

  const aiEnabled = typeof b.ai_enabled === 'boolean' ? b.ai_enabled : cfg.ai_enabled !== false;
  const aiProvider = ['AUTO', 'GEMINI', 'OPENAI', 'SMART_LOCAL'].includes(String(b.ai_provider || '').toUpperCase())
    ? String(b.ai_provider).toUpperCase()
    : (cfg.ai_provider || 'AUTO');
  const aiModel = typeof b.ai_model === 'string' ? (b.ai_model.trim().slice(0, 60) || null) : (cfg.ai_model ?? null);
  let aiApiKeyEnc: string | null = cfg.ai_api_key_enc ?? null;
  if (b.clear_ai_api_key === true) {
    aiApiKeyEnc = null;
  } else if (typeof b.ai_api_key === 'string' && b.ai_api_key.trim().length >= 16) {
    aiApiKeyEnc = encryptSecret(b.ai_api_key.trim().slice(0, 256));
  }
  const businessInstructions =
    typeof b.business_instructions === 'string'
      ? b.business_instructions.trim().slice(0, 1500)
      : (cfg.business_instructions ?? '');
  const autoSendPhotos = typeof b.auto_send_photos === 'boolean' ? b.auto_send_photos : cfg.auto_send_photos !== false;

  const businessHoursEnabled =
    typeof b.business_hours_enabled === 'boolean' ? b.business_hours_enabled : Boolean(cfg.business_hours_enabled);
  const businessHoursJson =
    b.business_hours !== undefined ? JSON.stringify(parseBusinessHours(b.business_hours)) : (cfg.business_hours_json ?? JSON.stringify(parseBusinessHours(null)));
  const afterHoursMode = ['AUTO_REPLY', 'AWAY_MESSAGE', 'SILENT'].includes(String(b.after_hours_mode || '').toUpperCase())
    ? String(b.after_hours_mode).toUpperCase()
    : (cfg.after_hours_mode || 'AWAY_MESSAGE');
  const afterHoursMessage =
    typeof b.after_hours_message === 'string' ? b.after_hours_message.trim().slice(0, 500) : (cfg.after_hours_message ?? '');

  const contactFilterMode = ['COMMERCIAL_ONLY', 'ALL_EXCEPT_EXCLUDED', 'ALLOWLIST_ONLY'].includes(String(b.contact_filter_mode || '').toUpperCase())
    ? String(b.contact_filter_mode).toUpperCase()
    : (cfg.contact_filter_mode || 'COMMERCIAL_ONLY');
  const excludedPhonesJson =
    b.excluded_phones !== undefined ? JSON.stringify(parsePhoneList(b.excluded_phones)) : (cfg.excluded_phones_json ?? '[]');
  const allowedPhonesJson =
    b.allowed_phones !== undefined ? JSON.stringify(parsePhoneList(b.allowed_phones)) : (cfg.allowed_phones_json ?? '[]');
  const commercialKeywordsJson =
    b.commercial_keywords !== undefined ? JSON.stringify(parseKeywordList(b.commercial_keywords)) : (cfg.commercial_keywords_json ?? '[]');
  const cooldownMin =
    b.human_takeover_cooldown_min !== undefined
      ? Math.max(0, Math.min(240, Math.round(Number(b.human_takeover_cooldown_min) || 0)))
      : Number(cfg.human_takeover_cooldown_min ?? 30);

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
           ai_enabled = ?,
           ai_provider = ?,
           ai_model = ?,
           ai_api_key_enc = ?,
           business_instructions = ?,
           auto_send_photos = ?,
           business_hours_enabled = ?,
           business_hours_json = ?,
           after_hours_mode = ?,
           after_hours_message = ?,
           contact_filter_mode = ?,
           excluded_phones_json = ?,
           allowed_phones_json = ?,
           commercial_keywords_json = ?,
           human_takeover_cooldown_min = ?,
           updated_at = ?
       WHERE merchant_id = ?`
    )
    .run(
      disconnect,
      paused,
      disconnect,
      agentName,
      tone,
      schedule,
      acceptYapePlin,
      acceptKuotaPayments,
      yapeQrLabel,
      aiEnabled,
      aiProvider,
      aiModel,
      aiApiKeyEnc,
      businessInstructions,
      autoSendPhotos,
      businessHoursEnabled,
      businessHoursJson,
      afterHoursMode,
      afterHoursMessage,
      contactFilterMode,
      excludedPhonesJson,
      allowedPhonesJson,
      commercialKeywordsJson,
      cooldownMin,
      nowIso(),
      merchant.id
    );

  const updatedCfg = await ensureConfig(merchant.id);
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
    yape_qr_label: yapeQrLabel,
    ai_brain: describeAiBrainStatus(updatedCfg),
    schedule: {
      enabled: businessHoursEnabled,
      hours: parseBusinessHours(businessHoursJson),
      after_hours_mode: afterHoursMode,
      after_hours_message: afterHoursMessage
    },
    contact_filter: {
      mode: contactFilterMode,
      excluded_phones: parsePhoneList(excludedPhonesJson),
      allowed_phones: parsePhoneList(allowedPhonesJson),
      commercial_keywords: parseKeywordList(commercialKeywordsJson),
      human_takeover_cooldown_min: cooldownMin
    }
  });
});

// G9-TEST · Probador seguro en vivo del cerebro IA (horarios + filtro personales vs clientes + catálogo) sin enviar WhatsApp real
agentRouter.post('/brain/test', agentMsgLimiter, async (req, res) => {
  const merchant = (await getMerchantProfile(req)) as Record<string, any>;
  const cfg = await ensureConfig(merchant.id);
  const b = (req.body ?? {}) as Record<string, any>;
  const text = typeof b.text === 'string' ? b.text.trim().slice(0, 600) : '';
  if (!text) return fail(res, 422, 'MESSAGE_REQUIRED', 'Escribe un mensaje para probar tu bot.');

  const phone9 = cleanPhone(b.customer_phone || '912345678') || '912345678';
  const customerName = typeof b.customer_name === 'string' && b.customer_name.trim() ? b.customer_name.trim().slice(0, 60) : 'Cliente Prueba';
  const simulateAfterHours = b.simulate_after_hours === true;

  const catalog = await getEnrichedStoreCatalog(String(merchant.id), { onlyVisible: true, forAgent: false });
  const liveStore = (await db
    .prepare("SELECT slug FROM merchant_stores WHERE merchant_id = ? AND (status = 'LIVE' OR (active = TRUE AND status <> 'PAUSED')) LIMIT 1")
    .get(merchant.id)) as { slug: string } | undefined;
  const storeUrl = liveStore ? `${requestOrigin(req)}/t/${liveStore.slug}` : null;

  const contactPolicy = evaluateContactPolicy({
    cfg,
    customerPhone9: phone9,
    text,
    hasActiveConv: false,
    catalog
  });

  const hoursEval = evaluateBusinessHours(cfg);
  const effectiveOpen = simulateAfterHours ? false : hoursEval.isOpen;

  if (!contactPolicy.allow) {
    return res.json({
      would_reply: false,
      reason: contactPolicy.reason,
      contact_policy: contactPolicy,
      hours_eval: { ...hoursEval, isOpen: effectiveOpen },
      engine: 'FILTER',
      intent: 'PERSONAL',
      reply: null,
      note: 'El escudo personales vs. clientes silenció este chat para no molestar contactos personales.'
    });
  }

  if (!effectiveOpen && hoursEval.mode === 'SILENT') {
    return res.json({
      would_reply: false,
      reason: 'AFTER_HOURS_SILENT',
      contact_policy: contactPolicy,
      hours_eval: { ...hoursEval, isOpen: false },
      engine: 'SCHEDULE',
      intent: 'OTHER',
      reply: null,
      note: 'Fuera de horario en modo Silencio: el bot guarda el mensaje sin responder.'
    });
  }

  if (!effectiveOpen && hoursEval.mode === 'AWAY_MESSAGE') {
    const awayReply = `${hoursEval.awayMessage}${storeUrl ? `\n🛍️ Tienda 24/7: ${storeUrl}` : ''}`;
    return res.json({
      would_reply: true,
      reason: 'AFTER_HOURS_AWAY',
      contact_policy: contactPolicy,
      hours_eval: { ...hoursEval, isOpen: false },
      engine: 'SCHEDULE',
      intent: 'OTHER',
      reply: awayReply,
      buttons: []
    });
  }

  const testDeliveryRows = (await db
    .prepare('SELECT type, fee_cents, eta_text FROM delivery_methods WHERE merchant_id = ? AND active = TRUE')
    .all(merchant.id)) as Array<{ type: string; fee_cents: number; eta_text: string | null }>;
  const testDeliverySummary = testDeliveryRows.length
    ? testDeliveryRows
        .map((d) => {
          const label = d.type === 'PICKUP' ? 'Recojo en tienda' : d.type === 'LOCAL' ? 'Envío local' : 'Envío a provincia';
          return `${label} (${Number(d.fee_cents) > 0 ? formatSoles(Number(d.fee_cents)) : 'gratis'}${d.eta_text ? `, ${d.eta_text}` : ''})`;
        })
        .join(' · ')
    : null;

  const decision = await generateAgentDecision({
    cfg,
    merchant,
    customerName,
    text,
    catalog,
    storeUrl,
    deliverySummary: testDeliverySummary,
    history: [],
    isAfterHoursNote: !effectiveOpen && hoursEval.mode === 'AUTO_REPLY'
  });

  if (decision.isPersonal && String(cfg.contact_filter_mode || '').toUpperCase() === 'COMMERCIAL_ONLY') {
    return res.json({
      would_reply: false,
      reason: 'AI_DETECTED_PERSONAL',
      contact_policy: { allow: false, contactType: 'PERSONAL', reason: 'PERSONAL_CHAT_FILTERED' },
      hours_eval: { ...hoursEval, isOpen: effectiveOpen },
      engine: decision.engine,
      intent: 'PERSONAL',
      reply: null,
      note: 'La IA detectó que es una conversación personal y decidió no responder.'
    });
  }

  const matched = decision.productId ? catalog.find((p) => p.product_id === decision.productId) : undefined;
  const fallbackReply =
    decision.reply ||
    (matched
      ? `Tenemos *${matched.name}* a *${formatSoles(matched.price_cents)}*${decision.shouldCreateOrder ? ` (listo para crear pedido x${decision.qty})` : ''}.${storeUrl ? ` Tienda: ${storeUrl}` : ''}`
      : `¡Hola ${customerName}! Soy ${cfg.agent_name || 'tu asistente'} de ${merchant.business_name || 'nuestro negocio'}.${storeUrl ? ` Mira nuestra tienda: ${storeUrl}` : ''}`);

  res.json({
    would_reply: true,
    reason: 'OK',
    contact_policy: contactPolicy,
    hours_eval: { ...hoursEval, isOpen: effectiveOpen },
    engine: decision.engine,
    intent: decision.intent,
    matched_product: matched?.name ?? null,
    qty: decision.qty,
    would_create_order: decision.shouldCreateOrder,
    reply: fallbackReply,
    buttons: decision.buttons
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

// G5 · Detalle de conversación (espejo en vivo del chat en WhatsApp + enlace directo wa.me)
agentRouter.get('/conversations/:id', async (req, res) => {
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
agentRouter.post('/conversations/:id/takeover', async (req, res) => {
  const merchant = (await getMerchantProfile(req)) as Record<string, any>;
  const taken = req.body?.taken !== false;
  const upd = await db
    .prepare('UPDATE agent_conversations SET taken_by_owner = ? WHERE id = ? AND merchant_id = ?')
    .run(taken, req.params.id, merchant.id);
  if (upd.changes === 0) return fail(res, 404, 'CONVERSATION_NOT_FOUND', 'Conversación no encontrada.');
  res.json({ id: req.params.id, taken_by_owner: taken });
});

// G5 · Enviar mensaje al WhatsApp del cliente (vía Meta Cloud API; devuelve wa.me como respaldo)
agentRouter.post('/conversations/:id/messages', agentMsgLimiter, async (req, res) => {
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

// G6 · Anular cobro pendiente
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

// G8 · Enviar cobro al WhatsApp del cliente (Meta Cloud API + enlace directo wa.me)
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

// ── Núcleo de procesamiento de mensajes entrantes desde WhatsApp (OpenWA + Meta Cloud API) ─────
type IncomingWhatsAppMessage = {
  wamid?: string;
  openWaSessionId?: string;
  metaPhoneNumberId?: string;
  businessPhone: string;
  merchantIdHint?: string;
  customerPhone: string;
  customerName: string;
  text: string;
  buttonReplyId?: string;
  sourceProvider?: 'OPENWA' | 'META_WHATSAPP';
};

async function processIncomingWhatsAppMessage(msg: IncomingWhatsAppMessage, origin = 'https://kuota-app-production.up.railway.app'): Promise<Record<string, unknown>> {
  if (msg.wamid) {
    const fresh = await db
      .prepare('INSERT INTO whatsapp_webhook_events (wamid, received_at) VALUES (?, ?) ON CONFLICT (wamid) DO NOTHING')
      .run(msg.wamid, nowIso());
    if (fresh.changes === 0) {
      return { wamid: msg.wamid, status: 'DUPLICATE' };
    }
  }

  let cfg: Record<string, any> | undefined;
  // 0. Enrutamiento exacto multi-comercio por OpenWA Session ID
  if (msg.openWaSessionId) {
    cfg = (await db
      .prepare('SELECT * FROM agent_configs WHERE openwa_session_id = ? LIMIT 1')
      .get(msg.openWaSessionId)) as Record<string, any> | undefined;
  }
  // 1. Enrutamiento exacto multi-comercio por Meta Phone Number ID
  if (!cfg && msg.metaPhoneNumberId) {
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
  // 3. Respaldo para simulador sandbox autenticado
  if (!cfg && msg.merchantIdHint) {
    cfg = (await db.prepare('SELECT * FROM agent_configs WHERE merchant_id = ?').get(msg.merchantIdHint)) as Record<string, any> | undefined;
  }
  if (!cfg || !cfg.active || cfg.paused) {
    return { customer_phone: `+51${msg.customerPhone}`, status: 'IGNORED_INACTIVE' };
  }

  const merchant = (await db.prepare('SELECT * FROM merchant_profiles WHERE id = ?').get(cfg.merchant_id)) as Record<string, any> | undefined;
  if (!merchant) return { status: 'MERCHANT_NOT_FOUND' };

  const inboundProvider = msg.sourceProvider ?? (msg.openWaSessionId ? 'OPENWA' : 'META_WHATSAPP');
  const creds = merchantMetaCreds(cfg);
  if (msg.wamid && inboundProvider === 'META_WHATSAPP') {
    void markWhatsAppAsRead(msg.wamid, creds);
  }

  const ts = nowIso();
  const customerE164 = `+51${msg.customerPhone}`;
  let conv = (await db
    .prepare('SELECT * FROM agent_conversations WHERE merchant_id = ? AND customer_phone = ? ORDER BY last_message_at DESC LIMIT 1')
    .get(merchant.id, customerE164)) as Record<string, any> | undefined;

  // Catálogo unificado v3.2 (cargado antes del filtro para detectar menciones de productos)
  const liveStore = (await db
    .prepare(
      `SELECT slug, title, active, status
       FROM merchant_stores
       WHERE merchant_id = ? AND (status = 'LIVE' OR (active = TRUE AND status <> 'PAUSED'))
       LIMIT 1`
    )
    .get(merchant.id)) as { slug: string; title: string; active: boolean; status: string } | undefined;

  const storeUrl = liveStore ? `${origin}/t/${liveStore.slug}` : null;
  const catalog = await getEnrichedStoreCatalog(String(merchant.id), { onlyVisible: true, forAgent: false });

  // Escudo Personales vs. Clientes (no consume cuota mensual ni responde a familia/amigos)
  const contactPolicy = evaluateContactPolicy({
    cfg,
    customerPhone9: msg.customerPhone,
    text: msg.text,
    buttonReplyId: msg.buttonReplyId,
    hasActiveConv: Boolean(conv),
    existingContactType: conv?.contact_type ?? null,
    catalog
  });
  if (!contactPolicy.allow) {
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
    .run('amsg_' + uuidv4().substring(0, 10), conv.id, msg.text, msg.wamid ?? null, inboundProvider, ts);

  // Resolver respuestas numéricas (1, 2, 3) del menú interactivo OpenWA usando last_options_json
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
      const awayText = `${hoursEval.awayMessage}${storeUrl ? `\n\n🛍️ Compra 24/7 en nuestra tienda online: ${storeUrl}` : ''}`;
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

  // Cargar historial reciente + métodos de envío para contextualizar al cerebro IA
  const historyRows = (await db
    .prepare('SELECT sender, body FROM agent_messages WHERE conversation_id = ? ORDER BY created_at DESC LIMIT 9')
    .all(conv.id)) as Array<{ sender: string; body: string }>;
  const history = historyRows.slice(1).reverse();

  const deliveryRows = (await db
    .prepare('SELECT type, fee_cents, eta_text FROM delivery_methods WHERE merchant_id = ? AND active = TRUE')
    .all(merchant.id)) as Array<{ type: string; fee_cents: number; eta_text: string | null }>;
  const deliverySummary = deliveryRows.length
    ? deliveryRows
        .map((d) => {
          const label = d.type === 'PICKUP' ? 'Recojo en tienda' : d.type === 'LOCAL' ? 'Envío local' : 'Envío a provincia';
          return `${label} (${Number(d.fee_cents) > 0 ? formatSoles(Number(d.fee_cents)) : 'gratis'}${d.eta_text ? `, ${d.eta_text}` : ''})`;
        })
        .join(' · ')
    : null;

  const decision = await generateAgentDecision({
    cfg,
    merchant,
    customerName: msg.customerName,
    text: msg.text,
    buttonReplyId: resolvedButtonReplyId,
    catalog,
    storeUrl,
    deliverySummary,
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
    const handoff =
      decision.reply ||
      `Perfecto ${msg.customerName}, acabo de avisar a ${merchant.business_name || 'nuestro equipo'} para que te responda directamente aquí en WhatsApp.`;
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
  const inStockCatalog = catalog.filter((p) => p.available_stock === null || p.available_stock > 0);

  if (matched && matchedOutOfStock) {
    const alternatives = inStockCatalog
      .filter((p) => p.product_id !== matched!.product_id)
      .sort((a, b) => (a.category === matched!.category ? -1 : 0) - (b.category === matched!.category ? -1 : 0))
      .slice(0, 2);
    if (alternatives.length > 0) {
      const altLines = alternatives.map((a) => `• ${a.name}: ${formatSoles(a.price_cents)}`).join('\n');
      replyText = `${greet} En este momento *${matched.name}* está agotado. Te propongo estas alternativas disponibles ahora:\n${altLines}${storeUrl ? `\n🛍️ Ver tienda: ${storeUrl}` : ''}`;
      buttons = [
        ...alternatives.map((a) => ({ id: `ORDER:${a.product_id}`, title: a.name.slice(0, 20) })),
        { id: 'HUMAN', title: 'Hablar con asesor' }
      ];
    } else {
      replyText = `${greet} En este momento *${matched.name}* está agotado y no tenemos otras unidades en stock. ¿Quieres que te avise un asesor cuando repongamos?`;
      buttons = [{ id: 'HUMAN', title: 'Hablar con asesor' }];
    }
  } else if (matched && buyIntent) {
    const lineTotalCents = matched.price_cents * orderQty;
    const itemLabel = orderQty > 1 ? `${orderQty}x ${matched.name}` : matched.name;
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
  } else if (matched) {
    if (cfg.auto_send_photos !== false && matched.photos?.[0] && /^https:\/\//i.test(matched.photos[0])) {
      await sendMerchantWhatsAppImage(cfg, customerE164, matched.photos[0], `${matched.name} · ${formatSoles(matched.price_cents)}`).catch(() => {});
    }
    const stockNote = matched.available_stock !== null ? ` (Stock disponible: ${matched.available_stock})` : '';
    replyText =
      decision.reply ||
      `${greet} Tenemos *${matched.name}* a *${formatSoles(matched.price_cents)}*${stockNote}.${matched.description ? `\n${matched.description}` : ''}\nSi deseas pedirlo responde "1" o "Quiero ${matched.name}" y ${payHint}.${storeUrl ? `\n🛍️ Tienda: ${storeUrl}` : ''}`;
    buttons = [
      { id: `ORDER:${matched.product_id}`, title: `Pedir ${formatSoles(matched.price_cents)}` },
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

// ── OpenWA (Open Source WhatsApp API Gateway) Webhook Oficial ─────────────────
// Recibe eventos firmados con `X-OpenWA-Signature: sha256=<hex>` desde OpenWA:
//   - session.authenticated / session.status / session.disconnected
//   - message.ack (sent / delivered / read / failed)
//   - message.received (mensajes entrantes 1:1 -> Agente Kuota + Tienda + O1)
agentRouter.post('/webhook/openwa', agentWebhookLimiter, async (req, res) => {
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
         WHERE openwa_session_id = ?`
      )
      .run(rawStatus, rawStatus, rawStatus, ts, ts, sessionId);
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
    const text = String(data.body || data.button?.text || '').trim();
    const buttonReplyId = typeof data.button?.id === 'string' ? data.button.id : undefined;
    const wamid = typeof data.id === 'string' && data.id.trim() ? data.id.trim().slice(0, 120) : undefined;
    const customerName = String(data.contact?.pushName || data.contact?.name || data.pushName || 'Cliente WhatsApp').slice(0, 80);

    if (customer9.length !== 9 || !text) {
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
        sourceProvider: 'OPENWA'
      },
      requestOrigin(req)
    );
    return res.status(200).json({ received: true, event, processed });
  }

  return res.status(200).json({ received: true, event, ignored: true });
});

// ── Meta WhatsApp Business Cloud API Webhook ──────────────────────────────────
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

// POST: recepción oficial de Meta Cloud API (mensajes entrantes + estados sent/delivered/read)
agentRouter.post('/webhook/whatsapp', agentWebhookLimiter, async (req, res) => {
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
          const text = String(m?.text?.body || m?.button?.text || m?.interactive?.button_reply?.title || m?.interactive?.list_reply?.title || '').trim();
          const from = cleanPhone(m?.from);
          const wamid = typeof m?.id === 'string' && m.id.trim() ? m.id.trim().slice(0, 120) : undefined;
          if (from.length === 9 && text) {
            incoming.push({
              wamid,
              metaPhoneNumberId,
              businessPhone: bizPhone,
              customerPhone: from,
              customerName: (contacts[String(m.from)] || 'Cliente WhatsApp').slice(0, 80),
              text: text.slice(0, 1000),
              buttonReplyId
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
agentRouter.post('/webhook/whatsapp/simulate', agentMsgLimiter, async (req, res) => {
  if (!config.sandboxEnabled) {
    return fail(res, 404, 'NOT_FOUND', 'Disponible solo en entorno sandbox.');
  }
  const merchant = (await getMerchantProfile(req)) as Record<string, any>;
  const cfg = await ensureConfig(merchant.id);
  const phone = cleanPhone(req.body?.customer_phone || '911223344');
  const text = typeof req.body?.text === 'string' ? req.body.text.trim().slice(0, 500) : '';
  if (phone.length !== 9 || !text) {
    return fail(res, 422, 'INVALID_INPUT', 'Envía celular de 9 dígitos y el mensaje de prueba.');
  }
  const result = await processIncomingWhatsAppMessage(
    {
      metaPhoneNumberId: cfg.meta_phone_number_id ?? undefined,
      businessPhone: cleanPhone(cfg.whatsapp_phone),
      merchantIdHint: merchant.id,
      customerPhone: phone,
      customerName: typeof req.body?.customer_name === 'string' && req.body.customer_name.trim() ? req.body.customer_name.trim().slice(0, 80) : 'Cliente Prueba',
      text
    },
    requestOrigin(req)
  );
  res.status(201).json({ sandbox: true, result });
});

// ── Meta Embedded Signup (Tech Provider · 1-clic para comercios sin tocar Meta for Developers) ──
agentRouter.get('/meta/embedded-signup/config', async (req, res) => {
  await getMerchantProfile(req);
  const origin = requestOrigin(req);
  const appId = (process.env.META_APP_ID || '').trim();
  const configId = (process.env.META_EMBEDDED_SIGNUP_CONFIG_ID || '').trim();
  const graphVersion = process.env.WHATSAPP_API_VERSION || 'v21.0';
  const redirectUri = `${origin}/api/v1/agent/meta/embedded-signup/callback`;
  const configured = Boolean(appId && configId);
  const oauthUrl = configured
    ? `https://www.facebook.com/${graphVersion}/dialog/oauth?client_id=${encodeURIComponent(appId)}&config_id=${encodeURIComponent(configId)}&response_type=code&override_default_response_type=true&redirect_uri=${encodeURIComponent(redirectUri)}`
    : null;

  res.json({
    configured,
    app_id: appId || null,
    config_id: configId || null,
    graph_version: graphVersion,
    redirect_uri: redirectUri,
    oauth_url: oauthUrl,
    webhook_url: `${origin}/api/v1/agent/webhook/whatsapp`,
    verify_token_hint: process.env.WHATSAPP_VERIFY_TOKEN || (config.isProd ? 'Configurar WHATSAPP_VERIFY_TOKEN' : 'kuota_wa_verify')
  });
});

// Callback HTML ligero para capturar `code` tras Facebook Login for Business en navegador/WebView
agentRouter.get('/meta/embedded-signup/callback', (req, res) => {
  const code = typeof req.query.code === 'string' ? req.query.code.replace(/[^A-Za-z0-9_.-]/g, '').slice(0, 400) : '';
  res.setHeader('Content-Type', 'text/html; charset=utf-8');
  res.send(
    `<!doctype html><html lang="es"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Meta Embedded Signup · Kuota</title><style>body{font-family:system-ui,sans-serif;background:#f5f7ff;color:#0b2545;display:flex;align-items:center;justify-content:center;min-height:100vh;margin:0;padding:20px}.card{background:#fff;border:1px solid #dbe3f6;border-radius:20px;padding:24px;max-width:420px;width:100%;text-align:center}.code{font-family:monospace;background:#eff3ff;padding:12px;border-radius:12px;word-break:break-all;font-size:12px;margin:12px 0}</style></head><body><div class="card"><h2>${code ? '¡Autorización de Meta lista!' : 'No se recibió código OAuth'}</h2><p style="font-size:13px;color:#4a5f7e">${code ? 'Copia este código y pégalo en Kuota → Agente → Configurar (G1) para terminar la conexión automática:' : 'Vuelve a intentarlo desde la app Kuota.'}</p>${code ? `<div class="code">${code}</div>` : ''}</div></body></html>`
  );
});

agentRouter.post('/meta/embedded-signup/exchange', agentMsgLimiter, async (req, res) => {
  const merchant = (await getMerchantProfile(req)) as Record<string, any>;
  await ensureConfig(merchant.id);
  const b = (req.body ?? {}) as Record<string, any>;
  const code = typeof b.code === 'string' ? b.code.trim() : '';
  if (!code) return fail(res, 422, 'OAUTH_CODE_REQUIRED', 'Ingresa el código devuelto por Meta Embedded Signup.');

  const exchanged = await exchangeMetaEmbeddedSignupCode({
    code,
    wabaId: typeof b.waba_id === 'string' ? b.waba_id : undefined,
    phoneNumberId: typeof b.phone_number_id === 'string' ? b.phone_number_id : undefined,
    displayPhone: typeof b.display_phone === 'string' ? b.display_phone : undefined
  });
  if (!exchanged.ok) {
    return fail(res, 422, 'META_EMBEDDED_SIGNUP_FAILED', exchanged.error);
  }

  const taken = (await db
    .prepare('SELECT merchant_id FROM agent_configs WHERE meta_phone_number_id = ? AND merchant_id <> ? LIMIT 1')
    .get(exchanged.phoneNumberId, merchant.id)) as { merchant_id: string } | undefined;
  if (taken) {
    return fail(res, 409, 'META_PHONE_IN_USE', 'Ese número de WhatsApp Business ya está vinculado a otro comercio en Kuota.');
  }

  const ts = nowIso();
  const encToken = encryptSecret(exchanged.accessToken);
  const cleanDisplay = exchanged.displayPhone ? cleanPhone(exchanged.displayPhone) : null;
  await db
    .prepare(
      `UPDATE agent_configs
       SET active = TRUE,
           paused = FALSE,
           wa_provider = 'META_CLOUD',
           whatsapp_connected = TRUE,
           whatsapp_phone = COALESCE(?, whatsapp_phone),
           meta_phone_number_id = ?,
           meta_waba_id = ?,
           meta_access_token_enc = ?,
           meta_display_phone = ?,
           meta_connected_at = ?,
           updated_at = ?
       WHERE merchant_id = ?`
    )
    .run(
      cleanDisplay && cleanDisplay.length === 9 ? `+51${cleanDisplay}` : null,
      exchanged.phoneNumberId,
      exchanged.wabaId || null,
      encToken,
      exchanged.displayPhone,
      ts,
      ts,
      merchant.id
    );

  res.json({
    connected: true,
    mode: 'MERCHANT_META_CLOUD',
    phone_number_id: exchanged.phoneNumberId,
    waba_id: exchanged.wabaId || null,
    display_phone: exchanged.displayPhone,
    webhook_subscribed: exchanged.webhookSubscribed,
    webhook_url: `${requestOrigin(req)}/api/v1/agent/webhook/whatsapp`
  });
});
