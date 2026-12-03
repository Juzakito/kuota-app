// Limitadores compartidos del Agente WhatsApp (contadores en Postgres por nombre + IP).
import { rateLimit } from '../../security/guards.js';

export const agentMsgLimiter = rateLimit({ name: 'agent-outbound', windowMs: 60_000, max: 30 });
export const agentWebhookLimiter = rateLimit({ name: 'agent-webhook', windowMs: 60_000, max: 300 });
