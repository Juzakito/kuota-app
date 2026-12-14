// Agente de venta por WhatsApp con Meta WhatsApp Business Cloud API v21.0 (G1–G6, G8–G9).
// Conexión fácil 100% gestionada en backend (Quick Connect + Meta Embedded Signup automático).
import { Router } from 'express';
import {
  merchantMetaCreds,
  sendMerchantWhatsAppImage,
  sendMerchantWhatsAppInteractive,
  sendMerchantWhatsAppText
} from '../services/agentMessaging.service.js';
import { agentConfigRouter } from './agent/config.routes.js';
import { agentConversationsRouter } from './agent/conversations.routes.js';
import { agentWebhooksRouter } from './agent/webhooks.routes.js';
import { agentMetaSignupRouter } from './agentMetaSignup.routes.js';

export {
  merchantMetaCreds,
  sendMerchantWhatsAppText,
  sendMerchantWhatsAppInteractive,
  sendMerchantWhatsAppImage
};

export const agentRouter = Router();
agentRouter.use(agentMetaSignupRouter);
agentRouter.use(agentConfigRouter);
agentRouter.use(agentConversationsRouter);
agentRouter.use(agentWebhooksRouter);
