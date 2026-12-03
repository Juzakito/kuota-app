// Agente de venta por WhatsApp con Meta WhatsApp Business Cloud API v21.0 (G1–G6, G8–G9).
// La conversación ocurre en WhatsApp real: los mensajes entrantes llegan por webhook de Meta,
// el agente responde con mensajes interactivos (botones) en WhatsApp, cobra con QR Yape/Plin o
// Kuota Payments (solo formales), concilia automáticamente en Ventas (V1) y la app Kuota actúa
// como panel de control, monitoreo y toma de control ("Abrir en WhatsApp" o envío vía Meta API).
// v4.7: dividido por tema en ./agent/ (config, conversaciones, webhooks) y services/agentInbound.service.ts.
import { Router } from 'express';
import {
  merchantMetaCreds,
  merchantOpenWaReady,
  sendMerchantWhatsAppImage,
  sendMerchantWhatsAppInteractive,
  sendMerchantWhatsAppText
} from '../services/agentMessaging.service.js';
import { agentConfigRouter } from './agent/config.routes.js';
import { agentConversationsRouter } from './agent/conversations.routes.js';
import { agentWebhooksRouter } from './agent/webhooks.routes.js';
import { agentMetaSignupRouter } from './agentMetaSignup.routes.js';
import { agentOpenWaRouter } from './agentOpenWa.routes.js';

export {
  merchantMetaCreds,
  merchantOpenWaReady,
  sendMerchantWhatsAppText,
  sendMerchantWhatsAppInteractive,
  sendMerchantWhatsAppImage
};

export const agentRouter = Router();
agentRouter.use(agentOpenWaRouter);
agentRouter.use(agentMetaSignupRouter);
agentRouter.use(agentConfigRouter);
agentRouter.use(agentConversationsRouter);
agentRouter.use(agentWebhooksRouter);
