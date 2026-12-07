// Agente WhatsApp · G3 panel, conexión, Meta Cloud API, configuración (G2/G9) y prueba del cerebro IA.
import { Router } from 'express';
import { randomInt } from 'node:crypto';
import { db } from '../../db/database.js';
import { config } from '../../security/config.js';
import { encryptSecret } from '../../security/crypto.js';
import { getMerchantProfile } from '../../security/merchantContext.js';
import { agentPlanOf } from '../../security/pricing.js';
import { formatSoles, nowIso } from '../../security/time.js';
import { fail } from '../../security/http.js';
import {
  sanitizeMetaAccessToken,
  verifyMetaCloudCredentials,
  whatsappCloudEnabled
} from '../../integrations/messaging.js';
import { platformOpenWaEnabled, resolveOpenWaGateway } from '../../integrations/openwa.js';
import { getEnrichedStoreCatalog } from '../../services/agenticCommerce.service.js';
import {
  describeAiBrainStatus,
  evaluateBusinessHours,
  evaluateContactPolicy,
  generateAgentDecision,
  parseBusinessHours,
  parseKeywordList,
  parsePhoneList
} from '../../services/agentBrain.service.js';
import { cleanPhone, ensureAgentConfig as ensureConfig, requestOrigin } from '../../services/agentMessaging.service.js';
import { agentMsgLimiter } from './limiters.js';

export const agentConfigRouter = Router();

// G3 · Panel principal del agente (incluye estado real de Meta Cloud API)
agentConfigRouter.get('/overview', async (req, res) => {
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

  const monthStart = new Date();
  monthStart.setUTCDate(1);
  monthStart.setUTCHours(0, 0, 0, 0);
  const monthlyConvs = (await db
    .prepare('SELECT count(*) AS n FROM agent_conversations WHERE merchant_id = ? AND created_at >= ?')
    .get(merchant.id, monthStart.toISOString())) as { n: number };
  const usedConvs = Number(monthlyConvs?.n || 0);
  const ownMeta = Boolean(cfg.meta_phone_number_id && cfg.meta_access_token_enc);
  const platformMeta = whatsappCloudEnabled();
  const metaMode = ownMeta ? 'MERCHANT_META_CLOUD' : platformMeta ? 'PLATFORM_META_CLOUD' : 'SANDBOX';
  const verifyTokenHint = process.env.WHATSAPP_VERIFY_TOKEN ? 'Configurado en servidor' : (config.isProd ? 'Pendiente configurar en servidor' : 'kuota_wa_verify');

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
      verify_token_hint: verifyTokenHint,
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
agentConfigRouter.post('/connect', agentMsgLimiter, async (req, res) => {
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
agentConfigRouter.put('/meta-cloud', agentMsgLimiter, async (req, res) => {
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

// G1-OPENWA y G1-TEST delegados a agentOpenWa.routes.ts (montado en agentRouter).

// G2 & G9 · Configura / edita tu agente (IA generativa, horarios Lima, filtro personales vs clientes)
agentConfigRouter.put('/config', async (req, res) => {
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
  let aiApiKeyEnc: string | null = cfg.ai_api_key_enc ?? null;
  if (b.clear_ai_api_key === true) {
    aiApiKeyEnc = null;
  } else if (typeof b.ai_api_key === 'string' && b.ai_api_key.trim().length >= 16) {
    aiApiKeyEnc = encryptSecret(b.ai_api_key.trim().slice(0, 256));
  }
  const ALLOWED_PLATFORM_AI_MODELS = new Set([
    'gemini-2.5-flash',
    'gemini-2.5-flash-lite',
    'gemini-2.0-flash',
    'gpt-4o-mini',
    'gpt-4.1-mini'
  ]);
  const requestedModel = typeof b.ai_model === 'string' ? (b.ai_model.trim().slice(0, 60) || null) : (cfg.ai_model ?? null);
  const aiModel = requestedModel && (aiApiKeyEnc || ALLOWED_PLATFORM_AI_MODELS.has(requestedModel)) ? requestedModel : null;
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
agentConfigRouter.post('/brain/test', agentMsgLimiter, async (req, res) => {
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
    .prepare(
      `SELECT slug, title, tagline, announcement_bar, announcement_enabled, return_policy_text, return_window_days
       FROM merchant_stores
       WHERE merchant_id = ? AND (status = 'LIVE' OR (active = TRUE AND status <> 'PAUSED'))
       LIMIT 1`
    )
    .get(merchant.id)) as
    | {
        slug: string;
        title?: string | null;
        tagline?: string | null;
        announcement_bar?: string | null;
        announcement_enabled?: boolean;
        return_policy_text?: string | null;
        return_window_days?: number | null;
      }
    | undefined;
  const storeUrl = liveStore ? `${requestOrigin(req)}/t/${liveStore.slug}` : null;
  const storeContext = liveStore
    ? {
        title: liveStore.title ?? null,
        tagline: liveStore.tagline ?? null,
        announcement_bar: liveStore.announcement_bar ?? null,
        announcement_enabled: liveStore.announcement_enabled !== false,
        return_policy_text: liveStore.return_policy_text ?? null,
        return_window_days: liveStore.return_window_days ?? 7
      }
    : null;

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
    .prepare('SELECT type, label, zones_json, fee_cents, eta_text FROM delivery_methods WHERE merchant_id = ? AND active = TRUE')
    .all(merchant.id)) as Array<{
    type: string;
    label: string | null;
    zones_json: string | null;
    fee_cents: number;
    eta_text: string | null;
  }>;
  const testDeliveryMethods = testDeliveryRows.map((d) => {
    let zones: string[] = [];
    try {
      const parsed = JSON.parse(String(d.zones_json || '[]'));
      if (Array.isArray(parsed)) zones = parsed.map((z) => String(z));
    } catch {
      /* ignorar */
    }
    return {
      type: d.type,
      label: d.label || (d.type === 'PICKUP' ? 'Recojo en tienda' : d.type === 'LOCAL' ? 'Envío local' : 'Envío a provincia'),
      zones,
      fee_cents: Number(d.fee_cents || 0),
      eta_text: d.eta_text
    };
  });
  const testDeliverySummary = testDeliveryMethods.length
    ? testDeliveryMethods
        .map((d) => `${d.label} (${d.fee_cents > 0 ? formatSoles(d.fee_cents) : 'gratis'}${d.eta_text ? `, ${d.eta_text}` : ''})`)
        .join(' · ')
    : null;

  const decision = await generateAgentDecision({
    cfg,
    merchant,
    customerName,
    text,
    catalog,
    storeUrl,
    storeContext,
    deliverySummary: testDeliverySummary,
    deliveryMethods: testDeliveryMethods,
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
    selected_variant: decision.selectedVariant ?? null,
    would_create_order: decision.shouldCreateOrder,
    reply: fallbackReply,
    buttons: decision.buttons
  });
});
