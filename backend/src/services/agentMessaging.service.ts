// Helpers compartidos de mensajería y configuración del Agente WhatsApp (OpenWA + Meta Cloud API).
import type { Request } from 'express';
import { db } from '../db/database.js';
import { decryptSecret } from '../security/crypto.js';
import { agentPlanOf } from '../security/pricing.js';
import {
  sendWhatsAppImage,
  sendWhatsAppInteractiveButtons,
  sendWhatsAppText,
  type MessagingResult,
  type MetaCloudCredentials,
  type WhatsAppReplyButton
} from '../integrations/messaging.js';
import {
  formatButtonsAsOpenWaText,
  openWaSendImage,
  openWaSendText,
  resolveOpenWaGateway,
  type OpenWaGatewayConfig
} from '../integrations/openwa.js';

export const cleanPhone = (v: unknown) => String(v ?? '').replace(/\D/g, '').replace(/^51(?=\d{9}$)/, '');
export const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

export function requestOrigin(req: Request): string {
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

export async function ensureAgentConfig(merchantId: string) {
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
