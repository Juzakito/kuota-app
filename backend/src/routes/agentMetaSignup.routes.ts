// Sub-router modular Meta Embedded Signup (extraído de agent.routes.ts en v3.8).
import { Router } from 'express';
import { db } from '../db/database.js';
import { config } from '../security/config.js';
import { encryptSecret } from '../security/crypto.js';
import { rateLimit } from '../security/guards.js';
import { fail } from '../security/http.js';
import { getMerchantProfile } from '../security/merchantContext.js';
import { nowIso } from '../security/time.js';
import { exchangeMetaEmbeddedSignupCode } from '../integrations/messaging.js';
import { cleanPhone, ensureAgentConfig, requestOrigin } from '../services/agentMessaging.service.js';

export const agentMetaSignupRouter = Router();
const agentMsgLimiter = rateLimit({ name: 'agent-outbound', windowMs: 60_000, max: 30 });

agentMetaSignupRouter.get('/meta/embedded-signup/config', async (req, res) => {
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
    verify_token_hint: process.env.WHATSAPP_VERIFY_TOKEN ? 'Configurado en servidor' : (config.isProd ? 'Pendiente configurar en servidor' : 'kuota_wa_verify')
  });
});

agentMetaSignupRouter.get('/meta/embedded-signup/callback', (req, res) => {
  const code = typeof req.query.code === 'string' ? req.query.code.replace(/[^A-Za-z0-9_.-]/g, '').slice(0, 400) : '';
  res.setHeader('Content-Type', 'text/html; charset=utf-8');
  res.send(
    `<!doctype html><html lang="es"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Meta Embedded Signup · Kuota</title><style>body{font-family:system-ui,sans-serif;background:#f5f7ff;color:#0b2545;display:flex;align-items:center;justify-content:center;min-height:100vh;margin:0;padding:20px}.card{background:#fff;border:1px solid #dbe3f6;border-radius:20px;padding:24px;max-width:420px;width:100%;text-align:center}.code{font-family:monospace;background:#eff3ff;padding:12px;border-radius:12px;word-break:break-all;font-size:12px;margin:12px 0}</style></head><body><div class="card"><h2>${code ? '¡Autorización de Meta lista!' : 'No se recibió código OAuth'}</h2><p style="font-size:13px;color:#4a5f7e">${code ? 'Copia este código y pégalo en Kuota → Agente → Configurar (G1) para terminar la conexión automática:' : 'Vuelve a intentarlo desde la app Kuota.'}</p>${code ? `<div class="code">${code}</div>` : ''}</div></body></html>`
  );
});

agentMetaSignupRouter.post('/meta/embedded-signup/exchange', agentMsgLimiter, async (req, res) => {
  const merchant = (await getMerchantProfile(req)) as Record<string, any>;
  await ensureAgentConfig(merchant.id);
  const b = (req.body ?? {}) as Record<string, any>;
  const code = typeof b.code === 'string' ? b.code.trim() : '';
  if (!code) return fail(res, 422, 'OAUTH_CODE_REQUIRED', 'Ingresa el código devuelto por Meta Embedded Signup.');

  const exchanged = await exchangeMetaEmbeddedSignupCode({
    code,
    wabaId: typeof b.waba_id === 'string' ? b.waba_id : undefined,
    phoneNumberId: typeof b.phone_number_id === 'string' ? b.phone_number_id : undefined,
    displayPhone: typeof b.display_phone === 'string' ? b.display_phone : undefined
  });
  if (!exchanged.ok) return fail(res, 422, 'META_EMBEDDED_SIGNUP_FAILED', exchanged.error);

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
