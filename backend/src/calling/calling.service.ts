// Servicio central de Kuota CX: gestión de campañas, marcador predictivo/progresivo/power/preview,
// ciclo de vida completo de llamadas, cumplimiento DNC/horarios Perú, Wallboard en tiempo real y métricas Prometheus.
import { db } from '../db/database.js';
import { randomId } from '../security/crypto.js';
import { formatSoles, nowIso } from '../security/time.js';
import {
  analyzeAudioWithGemini,
  analyzeCallTranscript,
  transcribeAudioWithFasterWhisper,
  type CallIntelligenceResult,
  type TranscriptSegment
} from './aiTranscription.js';
import { getAriBridgeStatus } from './ariEventBridge.js';
import { broadcastCallingEvent, getActiveCallingStreamsCount } from './callingEventsBus.js';
import { validateCallTransition, type CallState } from './callStateMachine.js';
import { getAllTrunkHealthSnapshots } from './carrierRouter.js';
import { issueCallPaymentOrActivationLink, sendCallWhatsApp } from './kuotaSync.service.js';
import { computePredictivePacing, isWithinCallingWindow, type DialingMode } from './predictivePacer.js';
import {
  buildOutcomeStats,
  matchBestAgentForLead,
  rankAndMatchLeads,
  scoreLeadConversion,
  type HistoricalOutcomeStats,
  type RoutingAgentInput
} from './predictiveRouting.js';
import { normalizePeruPhone } from './spreadsheetParser.js';
import {
  getTelephonyConfig,
  maybeStartLiveKitAudioEgress,
  originateOutboundCall,
  sendTelephonyControl,
  signLiveKitJwt,
  type TelephonyProviderKind
} from './telephonyGateway.js';

export const DISPOSITION_CODES = [
  { code: 'SALE_WON', label: 'Venta / Alta cerrada', category: 'POSITIVE', terminal: true },
  { code: 'KYC_ACTIVATED', label: 'KYC activado / En proceso', category: 'POSITIVE', terminal: true },
  { code: 'INTERESTED_SEND_WA', label: 'Interesado · Enviar WhatsApp/Link', category: 'POSITIVE', terminal: false },
  { code: 'PAYMENT_PROMISE', label: 'Promesa de pago registrada', category: 'POSITIVE', terminal: false },
  { code: 'CALLBACK', label: 'Programar rellamada (Callback)', category: 'CALLBACK', terminal: false },
  { code: 'NO_ANSWER', label: 'No contesta', category: 'RETRY', terminal: false },
  { code: 'VOICEMAIL', label: 'Buzón de voz / Casilla', category: 'RETRY', terminal: false },
  { code: 'BUSY', label: 'Línea ocupada', category: 'RETRY', terminal: false },
  { code: 'WRONG_NUMBER', label: 'Número equivocado / Inexistente', category: 'NEGATIVE', terminal: true },
  { code: 'NOT_INTERESTED', label: 'No interesado', category: 'NEGATIVE', terminal: true },
  { code: 'DNC', label: 'No llamar (Lista Negra Indecopi)', category: 'DNC', terminal: true }
] as const;

const ACTIVE_CALL_STATUSES = ['QUEUED', 'DIALING', 'RINGING', 'AMD_CHECK', 'ANSWERED', 'IN_PROGRESS', 'ON_HOLD', 'WRAP_UP'];

function safeJsonParse<T>(raw: string | null | undefined, fallback: T): T {
  if (!raw) return fallback;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

/**
 * Inicializa únicamente la infraestructura operativa base (colas, guiones y perfiles de agente)
 * la primera vez que se accede a Kuota CX. No crea clientes ficticios (regla Kuota: nada inventado).
 */
export async function ensureCallingBootstrap() {
  const existingQueue = await db.get<{ id: string }>('SELECT id FROM cx_queues LIMIT 1');
  if (existingQueue) return;

  const ts = nowIso();
  const qSalesId = 'que_kuota_ventas';
  const qKycId = 'que_kuota_kyc';
  const qColId = 'que_kuota_cobranza';

  await db.run(
    `INSERT INTO cx_queues (id, name, skill_tag, sla_target_sec, timezone, allowed_days_json, window_start, window_end, wrap_up_sec, created_at, updated_at)
     VALUES (?, ?, ?, 20, 'America/Lima', '[1,2,3,4,5,6]', '08:00', '20:00', 30, ?, ?)
     ON CONFLICT (id) DO NOTHING`,
    qSalesId,
    'Ventas & Captación Emprendedores',
    'VENTAS_KUOTA',
    ts,
    ts
  );
  await db.run(
    `INSERT INTO cx_queues (id, name, skill_tag, sla_target_sec, timezone, allowed_days_json, window_start, window_end, wrap_up_sec, created_at, updated_at)
     VALUES (?, ?, ?, 15, 'America/Lima', '[1,2,3,4,5,6]', '08:00', '20:00', 25, ?, ?)
     ON CONFLICT (id) DO NOTHING`,
    qKycId,
    'Activación KYC & Onboarding RUC',
    'KYC_ACTIVATION',
    ts,
    ts
  );
  await db.run(
    `INSERT INTO cx_queues (id, name, skill_tag, sla_target_sec, timezone, allowed_days_json, window_start, window_end, wrap_up_sec, created_at, updated_at)
     VALUES (?, ?, ?, 25, 'America/Lima', '[1,2,3,4,5,6]', '08:00', '19:30', 35, ?, ?)
     ON CONFLICT (id) DO NOTHING`,
    qColId,
    'Cobranza Preventiva & Fiados',
    'COBRANZA_KUOTA',
    ts,
    ts
  );

  await db.run(
    `INSERT INTO cx_scripts (id, name, category, greeting, body_markdown, objections_json, checklist_json, whatsapp_template, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT (id) DO NOTHING`,
    'scr_ventas_kyc',
    'Captación & Activación KYC Kuota (Emprendedores)',
    'SALES_KYC',
    'Hola {{full_name}}, buenos días. Te saluda {{agent_name}} del equipo de Kuota Perú. ¿Converso con el titular de {{business_name}}?',
    [
      '1. **Contexto:** Vemos que tu negocio ({{business_name}} · RUC {{ruc}}) aplica para activar **Kuota** en menos de 3 minutos.',
      '2. **Beneficio Principal:** Compra mercadería a tus proveedores en **3 cuotas (aKuotas!)** y cobra a tus clientes por **Link, QR o código 360pay** con comisión desde **1% + IGV** (sin alquiler de POS).',
      '3. **Activación en vivo:** Te envío el enlace oficial por WhatsApp ahora mismo para completar tu verificación de identidad (DNI/CE + RUC) y desbloquear tu Nivel Brote.',
      '4. **Cierre:** ¿Te confirmo el envío a tu WhatsApp {{phone}} para acompañarte en el registro?'
    ].join('\n'),
    JSON.stringify([
      {
        objection: 'Ya uso Yape / Plin o POS tradicional',
        response: 'Kuota complementa Yape/Plin (incluso detecta tus abonos automáticamente) y cobra mucho menos que un POS tradicional (1% + IGV, sin renta mensual de equipo), además de construir tu Score Kuota para crédito rotativo.'
      },
      {
        objection: '¿Es seguro compartir mi DNI o RUC?',
        response: 'Sí, Kuota verifica identidad con validación biométrica certificada, PIN de 6 dígitos en bóveda segura del equipo y cumple con la Ley de Protección de Datos Personales del Perú.'
      },
      {
        objection: 'Ahora estoy atendiendo, llámame luego',
        response: 'Por supuesto, no te quito tiempo. Te dejo el resumen corto por WhatsApp y programo una llamada rápida para el horario que prefieras hoy o mañana.'
      }
    ]),
    JSON.stringify([
      'Confirmó identidad y titularidad del negocio',
      'Validó RUC / DNI y estado KYC actual',
      'Explicó aKuotas! (3 cuotas) y Kuota Payments (1% + IGV)',
      'Envió enlace de activación por WhatsApp o agendó Callback'
    ]),
    'Hola {{full_name}}, soy {{agent_name}} de Kuota Perú. Como conversamos para {{business_name}}, aquí tienes tu acceso para activar tu cuenta Kuota y cobrar con link/QR al 1% + IGV: {{payment_link}}',
    ts,
    ts
  );

  await db.run(
    `INSERT INTO cx_scripts (id, name, category, greeting, body_markdown, objections_json, checklist_json, whatsapp_template, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT (id) DO NOTHING`,
    'scr_proveedores_b2b',
    'Afiliación Proveedores Mayoristas B2B',
    'PROVIDERS',
    'Buen día {{full_name}}, le saluda {{agent_name}} de Kuota Empresas. Llamo respecto a {{business_name}} (RUC {{ruc}}).',
    [
      '1. **Propuesta B2B:** Con Kuota tus clientes emprendedores te compran a crédito en 3 cuotas, mientras tú recibes tu liquidación directa en tu cuenta bancaria (CCI) en 48h hábiles.',
      '2. **Ahorro real:** Sin riesgo de cobranza informal y con panel de conciliación en tiempo real.',
      '3. **Siguiente paso:** Activamos tu perfil Proveedor con RUC 20 o RUC 10 y revisamos tus pedidos pilotos esta semana.'
    ].join('\n'),
    JSON.stringify([
      {
        objection: '¿Cuándo recibo el dinero de la venta?',
        response: 'Las liquidaciones se depositan directo a tu CCI registrada en plazo de 48 horas hábiles tras la confirmación del pedido.'
      },
      {
        objection: '¿Qué comisión pagan los proveedores?',
        response: 'La comisión estándar es transparente (1% + IGV) con comparativo de ahorro frente a POS y sin costos ocultos.'
      }
    ]),
    JSON.stringify([
      'Validó RUC y representante legal',
      'Explicó flujo de liquidación a CCI',
      'Confirmó envío de propuesta/link por WhatsApp'
    ]),
    'Buen día {{full_name}}, gracias por atendernos. Le compartimos el acceso para afiliar a {{business_name}} como Proveedor en Kuota: {{payment_link}}',
    ts,
    ts
  );

  await db.run(
    `INSERT INTO cx_scripts (id, name, category, greeting, body_markdown, objections_json, checklist_json, whatsapp_template, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT (id) DO NOTHING`,
    'scr_cobranza_preventiva',
    'Cobranza Preventiva & Regularización de Cuotas',
    'COLLECTIONS',
    'Hola {{full_name}}, te saluda {{agent_name}} de Kuota. Te llamo con un recordatorio amable sobre tu saldo pendiente de {{debt_soles}}.',
    [
      '1. **Recordatorio cordial:** Regularizando hoy mantienes tu **Score Kuota** alto y conservas tu avance al siguiente nivel de línea de crédito.',
      '2. **Facilidad de pago:** Te envío ahora mismo tu **Link de Pago seguro Kuota (360pay)** por WhatsApp para que pagues en segundos.',
      '3. **Compromiso:** Si necesitas abonar en una fecha específica, registramos tu compromiso de pago y te enviamos un recordatorio.'
    ].join('\n'),
    JSON.stringify([
      {
        objection: 'Hoy no tengo el monto completo',
        response: 'Entiendo perfectamente. Podemos coordinar una fecha exacta de compromiso dentro de esta semana para cuidar tu historial en Kuota.'
      }
    ]),
    JSON.stringify([
      'Informó monto exacto pendiente',
      'Generó y envió link de pago Kuota por WhatsApp',
      'Registró fecha de compromiso o confirmación de abono'
    ]),
    'Hola {{full_name}}, desde Kuota te compartimos tu link seguro de pago por {{debt_soles}} para mantener tu Score Kuota activo: {{payment_link}}',
    ts,
    ts
  );

  await db.run(
    `INSERT INTO cx_agents (id, agent_code, display_name, role, sip_extension, skills_json, queue_ids_json, status, last_state_change_at, created_at, updated_at)
     VALUES (?, ?, ?, 'SUPERVISOR', '1001', '["VENTAS_KUOTA","KYC_ACTIVATION","COBRANZA_KUOTA"]', ?, 'AVAILABLE', ?, ?, ?)
     ON CONFLICT (id) DO NOTHING`,
    'agt_supervisor_1',
    'SUP-01',
    'Supervisor Kuota CX',
    JSON.stringify([qSalesId, qKycId, qColId]),
    ts,
    ts,
    ts
  );
  await db.run(
    `INSERT INTO cx_agents (id, agent_code, display_name, role, sip_extension, skills_json, queue_ids_json, status, last_state_change_at, created_at, updated_at)
     VALUES (?, ?, ?, 'AGENT', '1002', '["VENTAS_KUOTA","KYC_ACTIVATION"]', ?, 'AVAILABLE', ?, ?, ?)
     ON CONFLICT (id) DO NOTHING`,
    'agt_asesor_1',
    'AGT-02',
    'Asesor Comercial Kuota',
    JSON.stringify([qSalesId, qKycId]),
    ts,
    ts,
    ts
  );
}

/** Interpola variables del contacto/agente en un guion dinámico o mensaje WhatsApp. */
export function renderDynamicScript(
  template: string,
  ctx: {
    contact?: Record<string, any> | null;
    agentName?: string;
    paymentLink?: string;
  }
): string {
  const c = ctx.contact ?? {};
  const debtCents = Number(c.debt_cents ?? 0);
  const vars: Record<string, string> = {
    full_name: String(c.full_name || 'Cliente'),
    business_name: String(c.business_name || 'tu negocio'),
    ruc: String(c.ruc || 'sin RUC registrado'),
    dni: String(c.dni || 'por validar'),
    phone: String(c.phone_e164 || c.phone_raw || ''),
    city: String(c.city || 'Lima'),
    district: String(c.district || ''),
    segment: String(c.segment || 'GENERAL'),
    kyc_status: String(c.kyc_status || 'PENDIENTE'),
    debt_soles: debtCents > 0 ? formatSoles(debtCents) : 'S/ 0.00',
    agent_name: ctx.agentName || 'tu asesor Kuota',
    payment_link: ctx.paymentLink || 'https://kuota.pe/agentic'
  };
  return template.replace(/\{\{\s*([a-z0-9_]+)\s*\}\}/gi, (_m, k) => vars[k.toLowerCase()] ?? '');
}

async function logCallEvent(callId: string, eventType: string, actor: string, payload: Record<string, unknown> = {}) {
  await db.run(
    'INSERT INTO cx_call_events (id, call_id, event_type, actor, payload_json, created_at) VALUES (?, ?, ?, ?, ?, ?)',
    randomId('cev', 8),
    callId,
    eventType,
    actor,
    JSON.stringify(payload),
    nowIso()
  );
}

/**
 * Verifica DNC y horario legal antes de iniciar una llamada; origina vía Asterisk ARI / LiveKit SIP / Simulador.
 */
export async function dialContact(opts: {
  contactId?: string | null;
  toNumber?: string;
  campaignId?: string | null;
  agentId?: string | null;
  queueId?: string | null;
  dialingMode?: DialingMode;
  mediaMode?: 'BROWSER_WEBRTC' | 'SERVER_GATEWAY';
  bypassCallingHours?: boolean;
  actor: string;
}) {
  const ts = nowIso();
  const contact = opts.contactId
    ? await db.get<any>('SELECT * FROM cx_contacts WHERE id = ?', opts.contactId)
    : null;
  const campaign = opts.campaignId
    ? await db.get<any>('SELECT * FROM cx_campaigns WHERE id = ?', opts.campaignId)
    : null;
  const queueId = opts.queueId || campaign?.queue_id || 'que_kuota_ventas';
  const queue = await db.get<any>('SELECT * FROM cx_queues WHERE id = ?', queueId);
  const agent = opts.agentId ? await db.get<any>('SELECT * FROM cx_agents WHERE id = ?', opts.agentId) : null;

  const toNumber = contact?.phone_e164 || opts.toNumber || '';
  if (!toNumber) throw Object.assign(new Error('Número destino requerido para marcar.'), { status: 422, code: 'PHONE_REQUIRED' });

  const fromNumber = campaign?.caller_id || process.env.KUOTA_CX_CALLER_ID || '+5117000000';
  const callId = randomId('cal', 8);
  const mode: DialingMode = opts.dialingMode || campaign?.dialing_mode || 'PREVIEW';

  // 1. Validar DNC global (Indecopi / Opt-out)
  const dnc = await db.get<{ phone_e164: string; reason: string; expires_at: string | null }>(
    'SELECT phone_e164, reason, expires_at FROM cx_dnc_numbers WHERE phone_e164 = ?',
    toNumber
  );
  if (dnc && (!dnc.expires_at || dnc.expires_at > ts)) {
    await db.run(
      `INSERT INTO cx_calls (
         id, campaign_id, contact_id, queue_id, agent_id, direction, dialing_mode,
         telephony_provider, from_number, to_number, status, disposition_code, disposition_notes,
         queued_at, ended_at, created_at, updated_at
       ) VALUES (?, ?, ?, ?, ?, 'OUTBOUND', ?, ?, ?, ?, 'BLOCKED_DNC', 'DNC', ?, ?, ?, ?, ?)`,
      callId,
      campaign?.id ?? null,
      contact?.id ?? null,
      queue?.id ?? null,
      agent?.id ?? null,
      mode,
      getTelephonyConfig().activeProvider,
      fromNumber,
      toNumber,
      `Bloqueado por DNC: ${dnc.reason}`,
      ts,
      ts,
      ts,
      ts
    );
    if (contact) {
      await db.run("UPDATE cx_contacts SET status = 'DNC', updated_at = ? WHERE id = ?", ts, contact.id);
    }
    await logCallEvent(callId, 'BLOCKED_DNC', opts.actor, { reason: dnc.reason });
    const blocked = await db.get<any>('SELECT * FROM cx_calls WHERE id = ?', callId);
    broadcastCallingEvent('call_updated', { call: blocked });
    return { call: blocked, blocked: true, reason: `Número bloqueado en Lista Negra DNC (${dnc.reason}).` };
  }

  // 2. Validar horario legal Perú si la campaña lo exige y no hay bypass manual
  const respectHours = campaign ? campaign.respect_calling_hours === 1 : false;
  if (respectHours && !opts.bypassCallingHours && queue) {
    const win = isWithinCallingWindow({
      timezone: queue.timezone,
      allowedDays: safeJsonParse<number[]>(queue.allowed_days_json, [1, 2, 3, 4, 5, 6]),
      windowStart: queue.window_start,
      windowEnd: queue.window_end
    });
    if (!win.allowed) {
      await db.run(
        `INSERT INTO cx_calls (
           id, campaign_id, contact_id, queue_id, agent_id, direction, dialing_mode,
           telephony_provider, from_number, to_number, status, disposition_notes,
           queued_at, ended_at, created_at, updated_at
         ) VALUES (?, ?, ?, ?, ?, 'OUTBOUND', ?, ?, ?, ?, 'BLOCKED_HOURS', ?, ?, ?, ?, ?)`,
        callId,
        campaign?.id ?? null,
        contact?.id ?? null,
        queue.id,
        agent?.id ?? null,
        mode,
        getTelephonyConfig().activeProvider,
        fromNumber,
        toNumber,
        win.reason || 'Fuera de horario permitido',
        ts,
        ts,
        ts,
        ts
      );
      await logCallEvent(callId, 'BLOCKED_HOURS', opts.actor, { ...win });
      const blocked = await db.get<any>('SELECT * FROM cx_calls WHERE id = ?', callId);
      broadcastCallingEvent('call_updated', { call: blocked });
      return { call: blocked, blocked: true, reason: win.reason || 'Fuera de horario legal de llamadas.' };
    }
  }

  // 3. Originar en pasarela de telefonía (Asterisk ARI / LiveKit SIP / Simulador) o dejar señalización WebRTC al navegador
  const currentProvider = getTelephonyConfig().activeProvider;
  const clientOriginatesSip = opts.mediaMode === 'BROWSER_WEBRTC' && currentProvider !== 'LIVEKIT_SIP';
  const orig = clientOriginatesSip
    ? {
        provider: currentProvider,
        externalCallId: callId,
        roomName: null,
        agentWebRtcToken: null,
        livekitUrl: null,
        status: 'RINGING' as const,
        detail: 'Softphone WebRTC en navegador → Asterisk PJSIP → SIP Trunk'
      }
    : await originateOutboundCall({
        callId,
        toNumber,
        fromNumber,
        agentExtension: agent?.sip_extension ?? null,
        trunkName: campaign?.trunk_name ?? undefined,
        amdEnabled: campaign ? campaign.amd_enabled === 1 : true,
        recordingEnabled: campaign ? campaign.recording_enabled === 1 : true
      });

  const initialStatus = orig.status === 'FAILED' ? 'FAILED' : 'RINGING';
  await db.run(
    `INSERT INTO cx_calls (
       id, campaign_id, contact_id, queue_id, agent_id, direction, dialing_mode,
       telephony_provider, external_call_id, sip_room_name, from_number, to_number,
       status, queued_at, dialed_at, ended_at, created_at, updated_at
     ) VALUES (?, ?, ?, ?, ?, 'OUTBOUND', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    callId,
    campaign?.id ?? null,
    contact?.id ?? null,
    queue?.id ?? null,
    agent?.id ?? null,
    mode,
    orig.provider,
    orig.externalCallId,
    orig.roomName,
    fromNumber,
    toNumber,
    initialStatus,
    ts,
    ts,
    initialStatus === 'FAILED' ? ts : null,
    ts,
    ts
  );

  if (contact) {
    await db.run(
      `UPDATE cx_contacts
       SET status = ?, attempts = attempts + 1, last_attempt_at = ?, assigned_agent_id = COALESCE(?, assigned_agent_id), updated_at = ?
       WHERE id = ?`,
      initialStatus === 'FAILED' ? 'QUEUED' : 'DIALING',
      ts,
      agent?.id ?? null,
      ts,
      contact.id
    );
  }
  if (agent && initialStatus !== 'FAILED') {
    await db.run(
      `UPDATE cx_agents SET status = 'ON_CALL', current_call_id = ?, last_state_change_at = ?, updated_at = ? WHERE id = ?`,
      callId,
      ts,
      ts,
      agent.id
    );
    broadcastCallingEvent('agent_status', { agent_id: agent.id, status: 'ON_CALL', current_call_id: callId });
  }

  await logCallEvent(callId, 'ORIGINATED', opts.actor, {
    provider: orig.provider,
    external_call_id: orig.externalCallId,
    room_name: orig.roomName,
    detail: orig.detail
  });

  const call = await db.get<any>('SELECT * FROM cx_calls WHERE id = ?', callId);
  broadcastCallingEvent('call_updated', { call });
  return {
    call,
    contact,
    blocked: false,
    webrtc_token: orig.agentWebRtcToken ?? null,
    livekit_url: orig.livekitUrl ?? null,
    room_name: orig.roomName ?? null,
    detail: orig.detail
  };
}

export async function loadHistoricalOutcomeStats(): Promise<HistoricalOutcomeStats> {
  const rows = await db.all<{ agent_id: string | null; segment: string | null; disposition_code: string | null; qa_score: number | null }>(
    `SELECT c.agent_id, ct.segment, c.disposition_code, c.qa_score
     FROM cx_calls c
     LEFT JOIN cx_contacts ct ON ct.id = c.contact_id
     ORDER BY c.created_at DESC
     LIMIT 500`
  );
  return buildOutcomeStats(rows);
}

function toRoutingAgents(rows: any[]): RoutingAgentInput[] {
  return rows.map((a) => ({
    id: a.id,
    agent_code: a.agent_code,
    display_name: a.display_name,
    role: a.role,
    sip_extension: a.sip_extension,
    status: a.status,
    skills: safeJsonParse<string[]>(a.skills_json, []),
    last_state_change_at: a.last_state_change_at ?? null
  }));
}

/**
 * Selecciona el próximo contacto elegible de una campaña/lista ordenado en tiempo real
 * por probabilidad de conversión IA (Genesys Predictive Routing), respetando DNC y reintentos.
 */
export async function pickNextDialableContacts(campaign: any, limit: number): Promise<any[]> {
  const ts = nowIso();
  const poolLimit = Math.min(200, Math.max(limit * 8, 40));
  const pool = await db.all<any>(
    `SELECT c.*
     FROM cx_contacts c
     LEFT JOIN cx_dnc_numbers d ON d.phone_e164 = c.phone_e164 AND (d.expires_at IS NULL OR d.expires_at > ?)
     WHERE c.list_id = ?
       AND d.phone_e164 IS NULL
       AND c.status IN ('NEW', 'QUEUED', 'CALLBACK')
       AND c.attempts < LEAST(c.max_attempts, ?)
       AND (c.next_attempt_at IS NULL OR c.next_attempt_at <= ?)
     ORDER BY
       CASE WHEN c.status = 'CALLBACK' THEN 0 ELSE 1 END ASC,
       c.priority DESC,
       c.attempts ASC,
       c.created_at ASC
     LIMIT ?`,
    ts,
    campaign.list_id,
    Number(campaign.max_attempts ?? 5),
    ts,
    poolLimit
  );
  if (pool.length <= 1) return pool.slice(0, limit);
  const stats = await loadHistoricalOutcomeStats();
  const scored = pool.map((c) => ({ contact: c, score: scoreLeadConversion(c, stats) }));
  scored.sort((a, b) => b.score.conversion_prob_pct - a.score.conversion_prob_pct);
  return scored.slice(0, limit).map((x) => ({
    ...x.contact,
    conversion_prob_pct: x.score.conversion_prob_pct,
    conversion_tier: x.score.tier,
    routing_reasons: x.score.reasons
  }));
}

/**
 * Devuelve la tabla en vivo de recomendaciones de Enrutamiento Predictivo (Top Leads × Mejor Asesor).
 */
export async function getPredictiveRoutingBoard(opts: { listId?: string; limit?: number } = {}) {
  const ts = nowIso();
  const limit = Math.min(50, Math.max(1, opts.limit ?? 15));
  const whereList = opts.listId ? 'AND c.list_id = ?' : '';
  const params: unknown[] = opts.listId ? [ts, opts.listId] : [ts];

  const [contacts, agentRows, stats] = await Promise.all([
    db.all<any>(
      `SELECT c.*
       FROM cx_contacts c
       LEFT JOIN cx_dnc_numbers d ON d.phone_e164 = c.phone_e164 AND (d.expires_at IS NULL OR d.expires_at > ?)
       WHERE d.phone_e164 IS NULL
         AND c.status IN ('NEW', 'QUEUED', 'CALLBACK')
         ${whereList}
       ORDER BY c.priority DESC, c.updated_at DESC
       LIMIT 150`,
      ...params
    ),
    db.all<any>('SELECT * FROM cx_agents ORDER BY role DESC, display_name ASC'),
    loadHistoricalOutcomeStats()
  ]);

  return rankAndMatchLeads({
    contacts,
    agents: toRoutingAgents(agentRows),
    stats,
    limit
  });
}

/**
 * Evalúa el algoritmo del marcador para una campaña específica (telemetría en vivo + decisión).
 */
export async function evaluateCampaignPacing(campaignId: string) {
  const campaign = await db.get<any>('SELECT * FROM cx_campaigns WHERE id = ?', campaignId);
  if (!campaign) throw Object.assign(new Error('Campaña no encontrada.'), { status: 404, code: 'CAMPAIGN_NOT_FOUND' });

  const agents = await db.all<{ id: string; status: string; queue_ids_json: string }>(
    'SELECT id, status, queue_ids_json FROM cx_agents'
  );
  const queueAgents = agents.filter((a) => {
    const qIds = safeJsonParse<string[]>(a.queue_ids_json, []);
    return qIds.length === 0 || qIds.includes(campaign.queue_id);
  });
  const availableAgents = queueAgents.filter((a) => a.status === 'AVAILABLE');
  const onCallAgents = queueAgents.filter((a) => a.status === 'ON_CALL');

  const inFlightRow = await db.get<{ cnt: number }>(
    `SELECT COUNT(*) AS cnt FROM cx_calls
     WHERE campaign_id = ? AND status IN ('QUEUED', 'DIALING', 'RINGING', 'AMD_CHECK')`,
    campaignId
  );

  const stats = await db.get<{
    attempts: number;
    human_answers: number;
    machine_answers: number;
    abandoned: number;
    avg_talk: number;
    avg_ring: number;
  }>(
    `SELECT
       COUNT(*) AS attempts,
       SUM(CASE WHEN status IN ('ANSWERED', 'IN_PROGRESS', 'ON_HOLD', 'WRAP_UP', 'COMPLETED') AND COALESCE(amd_result, 'HUMAN') = 'HUMAN' THEN 1 ELSE 0 END) AS human_answers,
       SUM(CASE WHEN status = 'VOICEMAIL' OR amd_result = 'MACHINE' THEN 1 ELSE 0 END) AS machine_answers,
       SUM(CASE WHEN status = 'ABANDONED' THEN 1 ELSE 0 END) AS abandoned,
       COALESCE(AVG(NULLIF(talk_sec, 0)), 110) AS avg_talk,
       COALESCE(AVG(NULLIF(ring_sec, 0)), 16) AS avg_ring
     FROM cx_calls
     WHERE campaign_id = ?`,
    campaignId
  );

  const decision = computePredictivePacing({
    mode: campaign.dialing_mode as DialingMode,
    availableAgents: availableAgents.length,
    onCallAgents: onCallAgents.length,
    inFlightDialing: Number(inFlightRow?.cnt ?? 0),
    configuredRatio: Number(campaign.pacing_ratio ?? 1.5),
    targetAbandonPct: Number(campaign.target_abandon_pct ?? 3.0),
    recentAttempts: Number(stats?.attempts ?? 0),
    recentHumanAnswers: Number(stats?.human_answers ?? 0),
    recentMachineAnswers: Number(stats?.machine_answers ?? 0),
    recentAbandoned: Number(stats?.abandoned ?? 0),
    avgTalkSec: Number(stats?.avg_talk ?? 110),
    avgRingSec: Number(stats?.avg_ring ?? 16),
    amdEnabled: campaign.amd_enabled === 1
  });

  const queue = await db.get<any>('SELECT * FROM cx_queues WHERE id = ?', campaign.queue_id);
  const callingWindow = queue
    ? isWithinCallingWindow({
        timezone: queue.timezone,
        allowedDays: safeJsonParse<number[]>(queue.allowed_days_json, [1, 2, 3, 4, 5, 6]),
        windowStart: queue.window_start,
        windowEnd: queue.window_end
      })
    : { allowed: true, localTime: '12:00', localDayOfWeek: 1, timezone: 'America/Lima', window: '08:00-20:00' };

  return {
    campaign,
    availableAgents,
    onCallAgents,
    inFlightDialing: Number(inFlightRow?.cnt ?? 0),
    decision,
    callingWindow
  };
}

/**
 * Ejecuta un ciclo del marcador (manual o desde el cron con leader-lock) para una campaña en estado RUNNING.
 */
export async function runCampaignDialerTick(
  campaignId: string,
  opts: { actor?: string; bypassCallingHours?: boolean } = {}
) {
  const actor = opts.actor || 'pacer';
  const evalResult = await evaluateCampaignPacing(campaignId);
  const { campaign, availableAgents, decision, callingWindow } = evalResult;

  if (campaign.status !== 'RUNNING') {
    return { launched: 0, calls: [], decision, callingWindow, skipped_reason: `Campaña en estado ${campaign.status}` };
  }
  if (campaign.respect_calling_hours === 1 && !opts.bypassCallingHours && !callingWindow.allowed) {
    return { launched: 0, calls: [], decision, callingWindow, skipped_reason: callingWindow.reason };
  }
  if (decision.callsToLaunch <= 0) {
    return { launched: 0, calls: [], decision, callingWindow, skipped_reason: decision.reason };
  }

  const contacts = await pickNextDialableContacts(campaign, decision.callsToLaunch);
  if (contacts.length === 0) {
    // Si ya no quedan contactos marcables ni llamadas en vuelo, marcar campaña como COMPLETED
    if (evalResult.inFlightDialing === 0) {
      await db.run("UPDATE cx_campaigns SET status = 'COMPLETED', updated_at = ? WHERE id = ?", nowIso(), campaign.id);
      broadcastCallingEvent('campaign_updated', { campaign_id: campaign.id, status: 'COMPLETED' });
    }
    return { launched: 0, calls: [], decision, callingWindow, skipped_reason: 'No quedan contactos pendientes en la lista.' };
  }

  const launchedCalls: any[] = [];
  const stats = await loadHistoricalOutcomeStats();
  const fullAgents = await db.all<any>('SELECT * FROM cx_agents');
  const routingAgents = toRoutingAgents(fullAgents).filter((a) => availableAgents.some((av) => av.id === a.id));
  const usedAgentIds = new Set<string>();

  for (let i = 0; i < contacts.length; i++) {
    const contact = contacts[i];
    const remainingAgents = routingAgents.filter((a) => !usedAgentIds.has(a.id));
    const leadScore = scoreLeadConversion(contact, stats);
    const matched = matchBestAgentForLead(contact, leadScore, remainingAgents, stats);
    const assignedAgentId = matched.agent?.id ?? null;
    if (assignedAgentId) usedAgentIds.add(assignedAgentId);

    const res = await dialContact({
      contactId: contact.id,
      campaignId: campaign.id,
      queueId: campaign.queue_id,
      agentId: assignedAgentId,
      dialingMode: campaign.dialing_mode as DialingMode,
      bypassCallingHours: opts.bypassCallingHours,
      actor
    });
    if (!res.blocked) launchedCalls.push(res.call);
  }

  broadcastCallingEvent('pacer_tick', {
    campaign_id: campaign.id,
    launched: launchedCalls.length,
    effective_ratio: decision.effectiveRatio,
    abandon_rate_pct: decision.abandonRatePct
  });
  return { launched: launchedCalls.length, calls: launchedCalls, decision, callingWindow };
}

export async function runAllRunningCampaignTicks() {
  const running = await db.all<{ id: string }>(
    "SELECT id FROM cx_campaigns WHERE status = 'RUNNING' AND dialing_mode <> 'PREVIEW'"
  );
  for (const c of running) {
    await runCampaignDialerTick(c.id, { actor: 'cron-pacer' }).catch((e) =>
      console.error('[cx-pacer]', c.id, e instanceof Error ? e.message : e)
    );
  }
}

/**
 * Ejecuta una acción en tiempo real sobre una llamada activa (contestar, AMD, hold, mute, DTMF, transferir, colgar,
 * o supervisión Genesys: MONITOR silencioso, WHISPER susurro al agente, BARGE intervención tripartita).
 */
export async function performCallAction(opts: {
  callId: string;
  action:
    | 'ANSWER'
    | 'AMD_HUMAN'
    | 'AMD_MACHINE'
    | 'HOLD'
    | 'RESUME'
    | 'MUTE'
    | 'UNMUTE'
    | 'DTMF'
    | 'TRANSFER'
    | 'HANGUP'
    | 'NO_ANSWER'
    | 'BUSY'
    | 'ABANDON'
    | 'MONITOR'
    | 'WHISPER'
    | 'BARGE';
  digit?: string;
  target?: string;
  agentId?: string | null;
  actor: string;
}) {
  const call = await db.get<any>('SELECT * FROM cx_calls WHERE id = ?', opts.callId);
  if (!call) throw Object.assign(new Error('Llamada no encontrada.'), { status: 404, code: 'CALL_NOT_FOUND' });

  const ts = nowIso();
  const provider = call.telephony_provider as TelephonyProviderKind;
  let nextStatus: string = call.status;
  let amdResult: string | null = call.amd_result;
  let answeredAt: string | null = call.answered_at;
  let endedAt: string | null = call.ended_at;
  let ringSec = Number(call.ring_sec ?? 0);
  let talkSec = Number(call.talk_sec ?? 0);
  let agentId: string | null = opts.agentId ?? call.agent_id;
  let recordingUrl: string | null = call.recording_url;

  const elapsedSec = (fromIso: string | null | undefined) =>
    fromIso ? Math.max(0, Math.round((Date.now() - new Date(fromIso).getTime()) / 1000)) : 0;

  // Validar transición estricta con Máquina de Estados Finitos (FSM) e idempotencia ante eventos repetidos
  const targetFsmState: CallState | null =
    opts.action === 'ANSWER' || opts.action === 'AMD_HUMAN' || opts.action === 'RESUME'
      ? 'IN_PROGRESS'
      : opts.action === 'HOLD'
        ? 'ON_HOLD'
        : opts.action === 'AMD_MACHINE'
          ? 'VOICEMAIL'
          : opts.action === 'NO_ANSWER'
            ? 'NO_ANSWER'
            : opts.action === 'BUSY'
              ? 'BUSY'
              : opts.action === 'ABANDON'
                ? 'ABANDONED'
                : opts.action === 'HANGUP'
                  ? (answeredAt ? 'WRAP_UP' : 'NO_ANSWER')
                  : null;
  if (targetFsmState) {
    const decision = validateCallTransition(call.status, targetFsmState);
    if (!decision.allowed) {
      throw Object.assign(new Error(decision.reason || 'Transición de llamada no permitida.'), {
        status: 409,
        code: 'CALL_TRANSITION_INVALID'
      });
    }
    if (decision.idempotent) {
      return call;
    }
  }

  if (opts.action === 'ANSWER' || opts.action === 'AMD_HUMAN') {
    nextStatus = 'IN_PROGRESS';
    amdResult = 'HUMAN';
    if (!answeredAt) {
      answeredAt = ts;
      ringSec = Math.max(1, elapsedSec(call.dialed_at || call.queued_at));
    }
    // Asignar un agente AVAILABLE si la llamada predictiva contestó sin agente aún
    if (!agentId) {
      const freeAgent = await db.get<{ id: string }>(
        "SELECT id FROM cx_agents WHERE status = 'AVAILABLE' ORDER BY last_state_change_at ASC LIMIT 1"
      );
      if (freeAgent) {
        agentId = freeAgent.id;
        await db.run(
          "UPDATE cx_agents SET status = 'ON_CALL', current_call_id = ?, last_state_change_at = ?, updated_at = ? WHERE id = ?",
          call.id,
          ts,
          ts,
          agentId
        );
        broadcastCallingEvent('agent_status', { agent_id: agentId, status: 'ON_CALL', current_call_id: call.id });
      }
    }
    if (call.contact_id) {
      await db.run("UPDATE cx_contacts SET status = 'CONTACTED', updated_at = ? WHERE id = ?", ts, call.contact_id);
    }
  } else if (opts.action === 'AMD_MACHINE') {
    nextStatus = 'VOICEMAIL';
    amdResult = 'MACHINE';
    endedAt = ts;
    ringSec = Math.max(1, elapsedSec(call.dialed_at || call.queued_at));
    await scheduleContactRetry(call, 'VOICEMAIL');
    await releaseAgentToAvailable(agentId, ts);
  } else if (opts.action === 'NO_ANSWER' || opts.action === 'BUSY' || opts.action === 'ABANDON') {
    nextStatus = opts.action === 'ABANDON' ? 'ABANDONED' : opts.action;
    endedAt = ts;
    ringSec = Math.max(1, elapsedSec(call.dialed_at || call.queued_at));
    await scheduleContactRetry(call, nextStatus);
    await releaseAgentToAvailable(agentId, ts);
  } else if (opts.action === 'HOLD') {
    nextStatus = 'ON_HOLD';
    await sendTelephonyControl({ provider, externalCallId: call.external_call_id, action: 'HOLD' });
  } else if (opts.action === 'RESUME') {
    nextStatus = 'IN_PROGRESS';
    await sendTelephonyControl({ provider, externalCallId: call.external_call_id, action: 'RESUME' });
  } else if (opts.action === 'MUTE' || opts.action === 'UNMUTE' || opts.action === 'DTMF') {
    await sendTelephonyControl({
      provider,
      externalCallId: call.external_call_id,
      action: opts.action,
      digit: opts.digit
    });
  } else if (opts.action === 'TRANSFER') {
    await sendTelephonyControl({
      provider,
      externalCallId: call.external_call_id,
      roomName: call.sip_room_name,
      callId: call.id,
      action: 'TRANSFER',
      target: opts.target
    });
  } else if (opts.action === 'MONITOR' || opts.action === 'WHISPER' || opts.action === 'BARGE') {
    await sendTelephonyControl({
      provider,
      externalCallId: call.external_call_id,
      roomName: call.sip_room_name,
      callId: call.id,
      action: opts.action,
      target: opts.target
    });
  } else if (opts.action === 'HANGUP') {
    await sendTelephonyControl({
      provider,
      externalCallId: call.external_call_id,
      roomName: call.sip_room_name,
      callId: call.id,
      action: 'HANGUP'
    });
    endedAt = ts;
    if (answeredAt) {
      talkSec = Math.max(1, elapsedSec(answeredAt));
      nextStatus = 'WRAP_UP';
      const cfg = getTelephonyConfig();
      if (!recordingUrl) {
        recordingUrl = cfg.minio.configured
          ? `${cfg.minio.endpoint}/${cfg.minio.bucket}/${call.id}.wav`
          : `/api/v1/calling/calls/${call.id}/recording-meta`;
      }
      if (agentId) {
        await db.run(
          "UPDATE cx_agents SET status = 'WRAP_UP', last_state_change_at = ?, updated_at = ? WHERE id = ?",
          ts,
          ts,
          agentId
        );
        broadcastCallingEvent('agent_status', { agent_id: agentId, status: 'WRAP_UP', current_call_id: call.id });
      }
    } else {
      nextStatus = 'NO_ANSWER';
      ringSec = Math.max(1, elapsedSec(call.dialed_at || call.queued_at));
      await scheduleContactRetry(call, 'NO_ANSWER');
      await releaseAgentToAvailable(agentId, ts);
    }
  }

  await db.run(
    `UPDATE cx_calls
     SET status = ?, amd_result = ?, agent_id = ?, answered_at = ?, ended_at = ?,
         ring_sec = ?, talk_sec = ?, recording_url = ?, updated_at = ?
     WHERE id = ?`,
    nextStatus,
    amdResult,
    agentId,
    answeredAt,
    endedAt,
    ringSec,
    talkSec,
    recordingUrl,
    ts,
    call.id
  );

  await logCallEvent(call.id, opts.action, opts.actor, {
    digit: opts.digit ?? null,
    target: opts.target ?? null,
    status: nextStatus,
    amd_result: amdResult
  });

  // Auto-WhatsApp si la campaña tiene auto_whatsapp_on_no_answer activado
  if (
    (nextStatus === 'NO_ANSWER' || nextStatus === 'VOICEMAIL') &&
    call.campaign_id &&
    call.contact_id
  ) {
    const camp = await db.get<any>('SELECT auto_whatsapp_on_no_answer, script_id FROM cx_campaigns WHERE id = ?', call.campaign_id);
    if (camp?.auto_whatsapp_on_no_answer === 1) {
      const contact = await db.get<any>('SELECT * FROM cx_contacts WHERE id = ?', call.contact_id);
      const script = camp.script_id ? await db.get<any>('SELECT whatsapp_template FROM cx_scripts WHERE id = ?', camp.script_id) : null;
      if (contact) {
        const msg = renderDynamicScript(
          script?.whatsapp_template || 'Hola {{full_name}}, intentamos comunicarnos desde Kuota Perú respecto a {{business_name}}. ¿En qué horario podemos llamarte?',
          { contact }
        );
        await sendCallWhatsApp({
          callId: call.id,
          toPhone: call.to_number,
          message: msg,
          merchantId: contact.kuota_merchant_id,
          actor: 'auto-no-answer'
        }).catch(() => {});
      }
    }
  }

  const updated = await db.get<any>('SELECT * FROM cx_calls WHERE id = ?', call.id);
  broadcastCallingEvent('call_updated', { call: updated });
  return updated;
}

async function releaseAgentToAvailable(agentId: string | null, ts: string) {
  if (!agentId) return;
  await db.run(
    "UPDATE cx_agents SET status = 'AVAILABLE', current_call_id = NULL, last_state_change_at = ?, updated_at = ? WHERE id = ?",
    ts,
    ts,
    agentId
  );
  broadcastCallingEvent('agent_status', { agent_id: agentId, status: 'AVAILABLE', current_call_id: null });
}

async function scheduleContactRetry(call: any, reasonStatus: string) {
  if (!call.contact_id) return;
  const contact = await db.get<any>('SELECT * FROM cx_contacts WHERE id = ?', call.contact_id);
  if (!contact) return;
  const camp = call.campaign_id ? await db.get<any>('SELECT max_attempts, retry_delay_min FROM cx_campaigns WHERE id = ?', call.campaign_id) : null;
  const maxAtt = Math.min(Number(contact.max_attempts ?? 5), Number(camp?.max_attempts ?? 5));
  const retryDelayMin = Math.max(5, Number(camp?.retry_delay_min ?? 60));
  const ts = nowIso();
  if (Number(contact.attempts ?? 0) >= maxAtt) {
    await db.run(
      "UPDATE cx_contacts SET status = 'EXHAUSTED', last_disposition = ?, updated_at = ? WHERE id = ?",
      reasonStatus,
      ts,
      contact.id
    );
  } else {
    const nextIso = new Date(Date.now() + retryDelayMin * 60_000).toISOString();
    await db.run(
      "UPDATE cx_contacts SET status = 'QUEUED', next_attempt_at = ?, last_disposition = ?, updated_at = ? WHERE id = ?",
      nextIso,
      reasonStatus,
      ts,
      contact.id
    );
  }
}

/**
 * Cierra la tipificación (Wrap-Up / Disposition) de la llamada, agenda callback o agrega a DNC, y libera al agente.
 */
export async function completeCallDisposition(opts: {
  callId: string;
  dispositionCode: string;
  notes?: string;
  callbackAt?: string | null;
  addToDnc?: boolean;
  actor: string;
}) {
  const call = await db.get<any>('SELECT * FROM cx_calls WHERE id = ?', opts.callId);
  if (!call) throw Object.assign(new Error('Llamada no encontrada.'), { status: 404, code: 'CALL_NOT_FOUND' });

  const ts = nowIso();
  const code = opts.dispositionCode.trim().toUpperCase().slice(0, 40);
  const notes = (opts.notes || '').replace(/[\u0000-\u001f<>]/g, '').trim().slice(0, 1000) || null;
  const wrapSec = call.ended_at ? Math.max(0, Math.round((Date.now() - new Date(call.ended_at).getTime()) / 1000)) : 0;

  await db.run(
    `UPDATE cx_calls
     SET status = CASE WHEN status IN ('IN_PROGRESS', 'ON_HOLD', 'WRAP_UP', 'ANSWERED', 'RINGING', 'DIALING') THEN 'COMPLETED' ELSE status END,
         disposition_code = ?, disposition_notes = ?, callback_at = ?,
         ended_at = COALESCE(ended_at, ?), wrap_up_sec = ?, updated_at = ?
     WHERE id = ?`,
    code,
    notes,
    opts.callbackAt ?? null,
    ts,
    wrapSec,
    ts,
    call.id
  );

  // Actualizar contacto según tipificación
  if (call.contact_id) {
    if (code === 'DNC' || opts.addToDnc) {
      await db.run(
        `INSERT INTO cx_dnc_numbers (phone_e164, reason, source, added_by, created_at)
         VALUES (?, ?, 'AGENT_OPTOUT', ?, ?)
         ON CONFLICT (phone_e164) DO UPDATE SET reason = excluded.reason, added_by = excluded.added_by`,
        call.to_number,
        notes || 'Solicitud de no contactar durante llamada',
        opts.actor,
        ts
      );
      await db.run(
        "UPDATE cx_contacts SET status = 'DNC', last_disposition = ?, updated_at = ? WHERE phone_e164 = ?",
        code,
        ts,
        call.to_number
      );
      broadcastCallingEvent('dnc_updated', { phone_e164: call.to_number, action: 'ADD' });
    } else if (code === 'SALE_WON' || code === 'KYC_ACTIVATED') {
      await db.run(
        "UPDATE cx_contacts SET status = 'CONVERTED', last_disposition = ?, updated_at = ? WHERE id = ?",
        code,
        ts,
        call.contact_id
      );
    } else if (code === 'CALLBACK' && opts.callbackAt) {
      await db.run(
        "UPDATE cx_contacts SET status = 'CALLBACK', next_attempt_at = ?, last_disposition = ?, updated_at = ? WHERE id = ?",
        opts.callbackAt,
        code,
        ts,
        call.contact_id
      );
      await db.run(
        `INSERT INTO cx_callbacks (id, contact_id, campaign_id, agent_id, scheduled_at, reason, status, created_at)
         VALUES (?, ?, ?, ?, ?, ?, 'PENDING', ?)`,
        randomId('cbk', 8),
        call.contact_id,
        call.campaign_id,
        call.agent_id,
        opts.callbackAt,
        notes || 'Callback programado por agente',
        ts
      );
    } else if (code === 'NO_ANSWER' || code === 'VOICEMAIL' || code === 'BUSY') {
      await scheduleContactRetry(call, code);
    } else {
      const nextContactStatus = code === 'WRONG_NUMBER' || code === 'NOT_INTERESTED' ? 'EXHAUSTED' : 'CONTACTED';
      await db.run(
        'UPDATE cx_contacts SET status = ?, last_disposition = ?, updated_at = ? WHERE id = ?',
        nextContactStatus,
        code,
        ts,
        call.contact_id
      );
    }
  }

  await releaseAgentToAvailable(call.agent_id, ts);
  await logCallEvent(call.id, 'DISPOSITION', opts.actor, {
    disposition_code: code,
    notes,
    callback_at: opts.callbackAt ?? null,
    add_to_dnc: Boolean(opts.addToDnc || code === 'DNC')
  });

  const updated = await db.get<any>('SELECT * FROM cx_calls WHERE id = ?', call.id);
  broadcastCallingEvent('call_updated', { call: updated });
  return updated;
}

/**
 * Transcribe (vía Gemini Audio, Faster-Whisper o analizador local) y ejecuta análisis QA,
 * extracción de objeciones B2B Perú y detección AMD de buzones de voz.
 */
export async function runCallIntelligence(opts: {
  callId: string;
  audioBase64?: string;
  mimeType?: string;
  transcriptText?: string;
  segments?: TranscriptSegment[];
  actor: string;
}) {
  const call = await db.get<any>('SELECT * FROM cx_calls WHERE id = ?', opts.callId);
  if (!call) throw Object.assign(new Error('Llamada no encontrada.'), { status: 404, code: 'CALL_NOT_FOUND' });

  const contact = call.contact_id ? await db.get<any>('SELECT * FROM cx_contacts WHERE id = ?', call.contact_id) : null;
  const camp = call.campaign_id ? await db.get<any>('SELECT use_case FROM cx_campaigns WHERE id = ?', call.campaign_id) : null;

  let analysis: CallIntelligenceResult | null = null;
  if (opts.audioBase64) {
    analysis = await analyzeAudioWithGemini({
      audioBase64: opts.audioBase64,
      mimeType: opts.mimeType,
      contactName: contact?.full_name || 'Cliente Kuota',
      businessName: contact?.business_name,
      useCase: camp?.use_case
    });
  }

  if (!analysis) {
    let text = opts.transcriptText || call.transcript_text || '';
    let segments: TranscriptSegment[] = opts.segments || safeJsonParse<TranscriptSegment[]>(call.transcript_segments_json, []);
    let engine: 'FASTER_WHISPER' | 'LOCAL_TRANSCRIPT_ANALYZER' = 'LOCAL_TRANSCRIPT_ANALYZER';

    if (opts.audioBase64) {
      const fw = await transcribeAudioWithFasterWhisper({ audioBase64: opts.audioBase64, mimeType: opts.mimeType });
      if (fw.ok && fw.text) {
        text = fw.text;
        segments = fw.segments;
        engine = 'FASTER_WHISPER';
      }
    }

    analysis = {
      ...analyzeCallTranscript({
        transcriptText: text,
        segments,
        contactName: contact?.full_name || 'Cliente Kuota',
        businessName: contact?.business_name,
        useCase: camp?.use_case,
        dispositionCode: call.disposition_code,
        talkSec: call.talk_sec,
        whatsappSent: Number(call.whatsapp_sent_count ?? 0) > 0,
        paymentLinkSent: Boolean(call.payment_link_url)
      }),
      engine
    };
  }

  const ts = nowIso();
  const isMachine = analysis.amd_evaluation?.result === 'MACHINE';
  const nextAmdResult = isMachine ? 'MACHINE' : (call.amd_result || (analysis.amd_evaluation?.result === 'HUMAN' ? 'HUMAN' : null));
  const amdReason = isMachine
    ? `${analysis.amd_evaluation.carrier || 'VOICEMAIL'}: ${analysis.amd_evaluation.matched_phrase || 'Buzón detectado'}`
    : call.amd_reason || null;

  await db.run(
    `UPDATE cx_calls
     SET transcript_text = ?, transcript_segments_json = ?, ai_summary = ?,
         sentiment = ?, qa_score = ?, ai_objections_json = ?, ai_next_action = ?,
         amd_result = ?, amd_reason = ?, updated_at = ?
     WHERE id = ?`,
    analysis.transcript_text,
    JSON.stringify(analysis.segments),
    analysis.ai_summary,
    analysis.sentiment,
    analysis.qa_score,
    JSON.stringify(analysis.detected_objections || []),
    analysis.next_best_action,
    nextAmdResult,
    amdReason,
    ts,
    call.id
  );
  await logCallEvent(call.id, 'TRANSCRIPT_QA_READY', opts.actor, {
    engine: analysis.engine,
    qa_score: analysis.qa_score,
    sentiment: analysis.sentiment,
    objections: analysis.detected_objections,
    amd: analysis.amd_evaluation
  });

  const updated = await db.get<any>('SELECT * FROM cx_calls WHERE id = ?', call.id);
  broadcastCallingEvent('transcript_ready', {
    call_id: call.id,
    qa_score: analysis.qa_score,
    sentiment: analysis.sentiment,
    amd_result: nextAmdResult
  });
  return { call: updated, intelligence: analysis };
}

/**
 * Obtiene el siguiente contacto en modo Preview / Manual y opcionalmente lo marca de inmediato.
 */
export async function pullNextContactForAgent(opts: {
  campaignId: string;
  agentId: string;
  autoDial?: boolean;
  mediaMode?: 'BROWSER_WEBRTC' | 'SERVER_GATEWAY';
  bypassCallingHours?: boolean;
  actor: string;
}) {
  const campaign = await db.get<any>('SELECT * FROM cx_campaigns WHERE id = ?', opts.campaignId);
  if (!campaign) throw Object.assign(new Error('Campaña no encontrada.'), { status: 404, code: 'CAMPAIGN_NOT_FOUND' });
  const agent = await db.get<any>('SELECT * FROM cx_agents WHERE id = ?', opts.agentId);
  if (!agent) throw Object.assign(new Error('Agente no encontrado.'), { status: 404, code: 'AGENT_NOT_FOUND' });

  const candidates = await pickNextDialableContacts(campaign, 1);
  if (candidates.length === 0) {
    return { contact: null, call: null, script: null, message: 'No quedan contactos pendientes en esta campaña.' };
  }
  const contact = candidates[0];
  const scriptRow = campaign.script_id
    ? await db.get<any>('SELECT * FROM cx_scripts WHERE id = ?', campaign.script_id)
    : null;
  const renderedScript = scriptRow
    ? {
        ...scriptRow,
        greeting_rendered: renderDynamicScript(scriptRow.greeting, { contact, agentName: agent.display_name }),
        body_rendered: renderDynamicScript(scriptRow.body_markdown, { contact, agentName: agent.display_name }),
        whatsapp_rendered: renderDynamicScript(scriptRow.whatsapp_template || '', { contact, agentName: agent.display_name }),
        objections: safeJsonParse<any[]>(scriptRow.objections_json, []),
        checklist: safeJsonParse<string[]>(scriptRow.checklist_json, [])
      }
    : null;

  let callResult: any = null;
  if (opts.autoDial) {
    callResult = await dialContact({
      contactId: contact.id,
      campaignId: campaign.id,
      queueId: campaign.queue_id,
      agentId: agent.id,
      dialingMode: campaign.dialing_mode as DialingMode,
      mediaMode: opts.mediaMode,
      bypassCallingHours: opts.bypassCallingHours,
      actor: opts.actor
    });
  } else {
    await db.run('UPDATE cx_contacts SET assigned_agent_id = ?, updated_at = ? WHERE id = ?', agent.id, nowIso(), contact.id);
  }

  const stats = await loadHistoricalOutcomeStats();
  const allAgents = toRoutingAgents(await db.all<any>('SELECT * FROM cx_agents'));
  const leadScore = scoreLeadConversion(contact, stats);
  const bestMatch = matchBestAgentForLead(contact, leadScore, allAgents, stats);

  return {
    contact: { ...contact, conversion_prob_pct: leadScore.conversion_prob_pct, conversion_tier: leadScore.tier, routing_reasons: leadScore.reasons },
    call: callResult?.call ?? null,
    blocked: callResult?.blocked ?? false,
    reason: callResult?.reason ?? null,
    webrtc_token: callResult?.webrtc_token ?? null,
    livekit_url: callResult?.livekit_url ?? null,
    room_name: callResult?.room_name ?? null,
    detail: callResult?.detail ?? null,
    script: renderedScript,
    routing: {
      ...leadScore,
      recommended_agent_id: bestMatch.agent?.id ?? null,
      recommended_agent_name: bestMatch.agent?.display_name ?? null,
      agent_match_score: bestMatch.matchScore,
      routing_reason: bestMatch.reason
    }
  };
}

/**
 * Wallboard en tiempo real estilo Genesys Cloud CX (KPIs, llamadas activas, agentes, campañas, tipificaciones).
 */
export async function getWallboardMetrics() {
  const activeCalls = await db.all<any>(
    `SELECT c.*, ct.full_name AS contact_name, ct.business_name, ct.ruc, ct.segment,
            a.display_name AS agent_name, a.sip_extension, cp.name AS campaign_name
     FROM cx_calls c
     LEFT JOIN cx_contacts ct ON ct.id = c.contact_id
     LEFT JOIN cx_agents a ON a.id = c.agent_id
     LEFT JOIN cx_campaigns cp ON cp.id = c.campaign_id
     WHERE c.status IN ('QUEUED', 'DIALING', 'RINGING', 'AMD_CHECK', 'ANSWERED', 'IN_PROGRESS', 'ON_HOLD', 'WRAP_UP')
     ORDER BY c.created_at DESC
     LIMIT 100`
  );

  const totals = await db.get<{
    total_calls: number;
    answered_calls: number;
    answered_within_20s: number;
    human_calls: number;
    voicemail_calls: number;
    abandoned_calls: number;
    blocked_dnc: number;
    converted_calls: number;
    total_talk_sec: number;
    avg_talk_sec: number;
    avg_ring_sec: number;
    avg_wrap_sec: number;
    avg_qa_score: number;
    whatsapp_sent: number;
    payment_links_issued: number;
  }>(
    `SELECT
       COUNT(*) AS total_calls,
       SUM(CASE WHEN answered_at IS NOT NULL THEN 1 ELSE 0 END) AS answered_calls,
       SUM(CASE WHEN answered_at IS NOT NULL AND COALESCE(ring_sec, 0) <= 20 THEN 1 ELSE 0 END) AS answered_within_20s,
       SUM(CASE WHEN amd_result = 'HUMAN' OR (answered_at IS NOT NULL AND amd_result IS NULL) THEN 1 ELSE 0 END) AS human_calls,
       SUM(CASE WHEN status = 'VOICEMAIL' OR amd_result = 'MACHINE' THEN 1 ELSE 0 END) AS voicemail_calls,
       SUM(CASE WHEN status = 'ABANDONED' THEN 1 ELSE 0 END) AS abandoned_calls,
       SUM(CASE WHEN status = 'BLOCKED_DNC' THEN 1 ELSE 0 END) AS blocked_dnc,
       SUM(CASE WHEN disposition_code IN ('SALE_WON', 'KYC_ACTIVATED', 'PAYMENT_PROMISE') THEN 1 ELSE 0 END) AS converted_calls,
       COALESCE(SUM(COALESCE(talk_sec, 0)), 0) AS total_talk_sec,
       COALESCE(AVG(NULLIF(talk_sec, 0)), 0) AS avg_talk_sec,
       COALESCE(AVG(NULLIF(ring_sec, 0)), 0) AS avg_ring_sec,
       COALESCE(AVG(NULLIF(wrap_up_sec, 0)), 0) AS avg_wrap_sec,
       COALESCE(AVG(qa_score), 0) AS avg_qa_score,
       COALESCE(SUM(whatsapp_sent_count), 0) AS whatsapp_sent,
       SUM(CASE WHEN payment_link_url IS NOT NULL THEN 1 ELSE 0 END) AS payment_links_issued
     FROM cx_calls`
  );

  const totalCalls = Number(totals?.total_calls ?? 0);
  const answeredCalls = Number(totals?.answered_calls ?? 0);
  const answeredWithin20s = Number(totals?.answered_within_20s ?? 0);
  const humanCalls = Number(totals?.human_calls ?? 0);
  const abandonedCalls = Number(totals?.abandoned_calls ?? 0);
  const convertedCalls = Number(totals?.converted_calls ?? 0);
  const totalTalkSec = Number(totals?.total_talk_sec ?? 0);

  const asrPct = totalCalls > 0 ? Number(((answeredCalls / totalCalls) * 100).toFixed(1)) : 0;
  const sla20sPct = answeredCalls > 0 ? Number(((answeredWithin20s / answeredCalls) * 100).toFixed(1)) : 100;
  const abandonPct = humanCalls > 0 ? Number(((abandonedCalls / humanCalls) * 100).toFixed(2)) : 0;
  const conversionPct = answeredCalls > 0 ? Number(((convertedCalls / answeredCalls) * 100).toFixed(1)) : 0;
  const ahtSec = Math.round(Number(totals?.avg_talk_sec ?? 0) + Number(totals?.avg_wrap_sec ?? 0));
  // Costo estimado SIP Zadarma Perú (~$0.018 USD/min promedio por segundo hablado)
  const estimatedSipUsd = Number(((totalTalkSec / 60) * 0.018).toFixed(3));

  const rawAgents = await db.all<any>('SELECT * FROM cx_agents ORDER BY role DESC, display_name ASC');
  const agents = rawAgents.map(({ pin_hash, ...rest }: any) => ({ ...rest, has_pin: Boolean(pin_hash) }));
  const agentCounts: Record<string, number> = { AVAILABLE: 0, ON_CALL: 0, WRAP_UP: 0, BREAK: 0, AWAY: 0, OFFLINE: 0 };
  for (const a of agents) agentCounts[a.status] = (agentCounts[a.status] ?? 0) + 1;
  const staffedAgents = (agentCounts.AVAILABLE || 0) + (agentCounts.ON_CALL || 0) + (agentCounts.WRAP_UP || 0);
  const busyAgents = (agentCounts.ON_CALL || 0) + (agentCounts.WRAP_UP || 0);
  const occupancyPct = staffedAgents > 0 ? Number(((busyAgents / staffedAgents) * 100).toFixed(1)) : 0;

  const inboundRinging = await db.all<any>(
    `SELECT c.*, ct.full_name AS contact_name, ct.business_name, ct.ruc, ct.city, ct.segment, ct.priority
     FROM cx_calls c
     LEFT JOIN cx_contacts ct ON ct.id = c.contact_id
     WHERE c.direction = 'INBOUND' AND c.status = 'RINGING'
     ORDER BY c.created_at DESC
     LIMIT 10`
  );

  // Embudo de base + Ranking por asesor + Segmentación por zona/tier
  const [contactStats, agentLeaderboard, segmentBreakdown] = await Promise.all([
    db.get<{ total_leads: number; dialed_leads: number; contacted_leads: number; converted_leads: number }>(
      `SELECT COUNT(*) AS total_leads,
              SUM(CASE WHEN attempts > 0 THEN 1 ELSE 0 END) AS dialed_leads,
              SUM(CASE WHEN status IN ('CONTACTED', 'CONVERTED', 'CALLBACK') THEN 1 ELSE 0 END) AS contacted_leads,
              SUM(CASE WHEN status = 'CONVERTED' THEN 1 ELSE 0 END) AS converted_leads
       FROM cx_contacts`
    ),
    db.all<any>(
      `SELECT a.id, a.display_name, a.sip_extension, a.status,
              COUNT(c.id) AS total_calls,
              SUM(CASE WHEN c.answered_at IS NOT NULL THEN 1 ELSE 0 END) AS answered_calls,
              SUM(CASE WHEN c.disposition_code IN ('SALE_WON', 'KYC_ACTIVATED', 'PAYMENT_PROMISE') THEN 1 ELSE 0 END) AS converted_calls,
              ROUND(COALESCE(AVG(NULLIF(c.talk_sec, 0)), 0)) AS avg_talk_sec,
              ROUND(COALESCE(AVG(c.qa_score), 0)) AS avg_qa_score
       FROM cx_agents a
       LEFT JOIN cx_calls c ON c.agent_id = a.id
       GROUP BY a.id, a.display_name, a.sip_extension, a.status
       ORDER BY converted_calls DESC, answered_calls DESC, a.display_name ASC`
    ),
    db.all<any>(
      `SELECT COALESCE(NULLIF(city, ''), 'Lima') AS zone,
              COALESCE(NULLIF(kyc_status, ''), 'GENERAL') AS tier,
              COUNT(*) AS total_leads,
              SUM(CASE WHEN attempts > 0 THEN 1 ELSE 0 END) AS dialed_leads,
              SUM(CASE WHEN status = 'CONVERTED' THEN 1 ELSE 0 END) AS converted_leads
       FROM cx_contacts
       GROUP BY COALESCE(NULLIF(city, ''), 'Lima'), COALESCE(NULLIF(kyc_status, ''), 'GENERAL')
       ORDER BY total_leads DESC
       LIMIT 12`
    )
  ]);

  const dispositions = await db.all<{ disposition_code: string; cnt: number }>(
    `SELECT COALESCE(disposition_code, status) AS disposition_code, COUNT(*) AS cnt
     FROM cx_calls
     GROUP BY COALESCE(disposition_code, status)
     ORDER BY cnt DESC
     LIMIT 12`
  );

  const campaigns = await db.all<any>(
    `SELECT cp.*, l.name AS list_name, l.total_contacts, l.valid_contacts, q.name AS queue_name,
            (SELECT COUNT(*) FROM cx_contacts c WHERE c.list_id = cp.list_id AND c.status IN ('NEW','QUEUED','CALLBACK')) AS pending_contacts,
            (SELECT COUNT(*) FROM cx_contacts c WHERE c.list_id = cp.list_id AND c.status = 'CONVERTED') AS converted_contacts,
            (SELECT COUNT(*) FROM cx_calls cl WHERE cl.campaign_id = cp.id) AS total_dials
     FROM cx_campaigns cp
     LEFT JOIN cx_contact_lists l ON l.id = cp.list_id
     LEFT JOIN cx_queues q ON q.id = cp.queue_id
     ORDER BY (cp.status = 'RUNNING') DESC, cp.updated_at DESC`
  );

  const dncCount = await db.get<{ cnt: number }>('SELECT COUNT(*) AS cnt FROM cx_dnc_numbers');
  const pendingCallbacks = await db.all<any>(
    `SELECT cb.*, ct.full_name, ct.business_name, ct.phone_e164, a.display_name AS agent_name
     FROM cx_callbacks cb
     JOIN cx_contacts ct ON ct.id = cb.contact_id
     LEFT JOIN cx_agents a ON a.id = cb.agent_id
     WHERE cb.status = 'PENDING'
     ORDER BY cb.scheduled_at ASC
     LIMIT 20`
  );
  const predictiveRouting = await getPredictiveRoutingBoard({ limit: 12 });

  return {
    kpis: {
      active_calls: activeCalls.length,
      total_calls: totalCalls,
      answered_calls: answeredCalls,
      human_calls: humanCalls,
      voicemail_calls: Number(totals?.voicemail_calls ?? 0),
      abandoned_calls: abandonedCalls,
      blocked_dnc: Number(totals?.blocked_dnc ?? 0),
      converted_calls: convertedCalls,
      asr_pct: asrPct,
      service_level_20s_pct: sla20sPct,
      occupancy_pct: occupancyPct,
      abandon_rate_pct: abandonPct,
      conversion_pct: conversionPct,
      aht_sec: ahtSec,
      avg_talk_sec: Math.round(Number(totals?.avg_talk_sec ?? 0)),
      avg_ring_sec: Math.round(Number(totals?.avg_ring_sec ?? 0)),
      avg_wrap_sec: Math.round(Number(totals?.avg_wrap_sec ?? 0)),
      avg_qa_score: Math.round(Number(totals?.avg_qa_score ?? 0)),
      total_talk_min: Number((totalTalkSec / 60).toFixed(1)),
      estimated_sip_usd: estimatedSipUsd,
      whatsapp_sent: Number(totals?.whatsapp_sent ?? 0),
      payment_links_issued: Number(totals?.payment_links_issued ?? 0),
      dnc_registry_size: Number(dncCount?.cnt ?? 0),
      sse_clients: getActiveCallingStreamsCount()
    },
    funnel: {
      total_leads: Number(contactStats?.total_leads ?? 0),
      dialed_leads: Number(contactStats?.dialed_leads ?? 0),
      answered_calls: answeredCalls,
      omnichannel_touches: Number(totals?.whatsapp_sent ?? 0) + Number(totals?.payment_links_issued ?? 0),
      converted_leads: Math.max(convertedCalls, Number(contactStats?.converted_leads ?? 0))
    },
    agent_leaderboard: agentLeaderboard.map((r: any) => ({
      id: r.id,
      display_name: r.display_name,
      sip_extension: r.sip_extension,
      status: r.status,
      total_calls: Number(r.total_calls ?? 0),
      answered_calls: Number(r.answered_calls ?? 0),
      converted_calls: Number(r.converted_calls ?? 0),
      asr_pct: Number(r.total_calls ?? 0) > 0 ? Number(((Number(r.answered_calls ?? 0) / Number(r.total_calls ?? 0)) * 100).toFixed(1)) : 0,
      avg_talk_sec: Number(r.avg_talk_sec ?? 0),
      avg_qa_score: Number(r.avg_qa_score ?? 0)
    })),
    segment_breakdown: segmentBreakdown.map((r: any) => ({
      zone: r.zone,
      tier: r.tier,
      total_leads: Number(r.total_leads ?? 0),
      dialed_leads: Number(r.dialed_leads ?? 0),
      converted_leads: Number(r.converted_leads ?? 0)
    })),
    trunks: getAllTrunkHealthSnapshots(),
    ari_bridge: getAriBridgeStatus(),
    agent_counts: agentCounts,
    agents,
    active_calls: activeCalls,
    inbound_ringing: inboundRinging,
    campaigns,
    dispositions,
    pending_callbacks: pendingCallbacks,
    predictive_routing: predictiveRouting,
    telephony_provider: getTelephonyConfig().activeProvider,
    timestamp: nowIso()
  };
}

/**
 * Exporta métricas en formato Prometheus Exposition 0.0.4 para scrape directo desde Prometheus + Grafana.
 */
export async function renderPrometheusMetrics(): Promise<string> {
  const wb = await getWallboardMetrics();
  const lines: string[] = [
    '# HELP kuota_cx_active_calls Llamadas activas en curso en Kuota CX',
    '# TYPE kuota_cx_active_calls gauge',
    `kuota_cx_active_calls ${wb.kpis.active_calls}`,
    '# HELP kuota_cx_calls_total Total acumulado de llamadas procesadas',
    '# TYPE kuota_cx_calls_total counter',
    `kuota_cx_calls_total{outcome="total"} ${wb.kpis.total_calls}`,
    `kuota_cx_calls_total{outcome="answered"} ${wb.kpis.answered_calls}`,
    `kuota_cx_calls_total{outcome="human"} ${wb.kpis.human_calls}`,
    `kuota_cx_calls_total{outcome="voicemail"} ${wb.kpis.voicemail_calls}`,
    `kuota_cx_calls_total{outcome="abandoned"} ${wb.kpis.abandoned_calls}`,
    `kuota_cx_calls_total{outcome="blocked_dnc"} ${wb.kpis.blocked_dnc}`,
    `kuota_cx_calls_total{outcome="converted"} ${wb.kpis.converted_calls}`,
    '# HELP kuota_cx_asr_percent Tasa de respuesta / contacto (%)',
    '# TYPE kuota_cx_asr_percent gauge',
    `kuota_cx_asr_percent ${wb.kpis.asr_pct}`,
    '# HELP kuota_cx_sla_20s_percent Nivel de servicio SLA (contestadas <= 20s) (%)',
    '# TYPE kuota_cx_sla_20s_percent gauge',
    `kuota_cx_sla_20s_percent ${wb.kpis.service_level_20s_pct}`,
    '# HELP kuota_cx_agent_occupancy_percent Ocupación activa del equipo (%)',
    '# TYPE kuota_cx_agent_occupancy_percent gauge',
    `kuota_cx_agent_occupancy_percent ${wb.kpis.occupancy_pct}`,
    '# HELP kuota_cx_estimated_sip_usd Costo acumulado estimado de minutos SIP Zadarma (USD)',
    '# TYPE kuota_cx_estimated_sip_usd gauge',
    `kuota_cx_estimated_sip_usd ${wb.kpis.estimated_sip_usd}`,
    '# HELP kuota_cx_abandon_rate_percent Tasa de abandono predictivo (%)',
    '# TYPE kuota_cx_abandon_rate_percent gauge',
    `kuota_cx_abandon_rate_percent ${wb.kpis.abandon_rate_pct}`,
    '# HELP kuota_cx_aht_seconds Tiempo medio de atención AHT en segundos',
    '# TYPE kuota_cx_aht_seconds gauge',
    `kuota_cx_aht_seconds ${wb.kpis.aht_sec}`,
    '# HELP kuota_cx_qa_score_avg Puntaje promedio QA IA (0-100)',
    '# TYPE kuota_cx_qa_score_avg gauge',
    `kuota_cx_qa_score_avg ${wb.kpis.avg_qa_score}`,
    '# HELP kuota_cx_omnichannel_total Acciones omnicanal disparadas desde llamadas',
    '# TYPE kuota_cx_omnichannel_total counter',
    `kuota_cx_omnichannel_total{channel="whatsapp"} ${wb.kpis.whatsapp_sent}`,
    `kuota_cx_omnichannel_total{channel="payment_link"} ${wb.kpis.payment_links_issued}`,
    '# HELP kuota_cx_agents Agentes por estado operativo',
    '# TYPE kuota_cx_agents gauge'
  ];
  for (const [st, cnt] of Object.entries(wb.agent_counts)) {
    lines.push(`kuota_cx_agents{status="${st}"} ${cnt}`);
  }
  lines.push('# HELP kuota_cx_trunk_circuit_state Estado de Circuit Breaker por troncal SIP (0=CLOSED, 1=HALF_OPEN, 2=OPEN)');
  lines.push('# TYPE kuota_cx_trunk_circuit_state gauge');
  for (const tr of wb.trunks) {
    const val = tr.circuit_state === 'CLOSED' ? 0 : tr.circuit_state === 'HALF_OPEN' ? 1 : 2;
    lines.push(`kuota_cx_trunk_circuit_state{trunk="${tr.trunk}"} ${val}`);
  }
  lines.push('');
  return lines.join('\n');
}

/**
 * Watchdog distribuido de Callbacks vencidos: emite alertas SSE en tiempo real al asesor asignado
 * cuando una rellamada programada entra en ventana de ejecución (<= 2 min).
 */
const notifiedCallbackIds = new Set<string>();
export async function dispatchDueCallbackAlerts(): Promise<number> {
  const cutoffIso = new Date(Date.now() + 2 * 60_000).toISOString();
  const due = await db.all<any>(
    `SELECT cb.*, ct.full_name, ct.business_name, ct.phone_e164
     FROM cx_callbacks cb
     JOIN cx_contacts ct ON ct.id = cb.contact_id
     WHERE cb.status = 'PENDING' AND cb.scheduled_at <= ?
     ORDER BY cb.scheduled_at ASC
     LIMIT 15`,
    cutoffIso
  );
  let sent = 0;
  for (const cb of due) {
    if (notifiedCallbackIds.has(cb.id)) continue;
    notifiedCallbackIds.add(cb.id);
    if (notifiedCallbackIds.size > 500) notifiedCallbackIds.clear();
    broadcastCallingEvent('callback_due', {
      callback_id: cb.id,
      contact_id: cb.contact_id,
      agent_id: cb.agent_id,
      full_name: cb.full_name,
      business_name: cb.business_name,
      phone_e164: cb.phone_e164,
      scheduled_at: cb.scheduled_at,
      reason: cb.reason
    });
    sent += 1;
  }
  return sent;
}

/**
 * Procesa webhooks reales de LiveKit Cloud (outbound + inbound + egress) y mantiene sincronizado
 * el ciclo de vida de cada llamada en PostgreSQL aunque el navegador del agente pierda conexión.
 */
export async function handleLiveKitWebhookEvent(payload: Record<string, any>) {
  const ev = String(payload?.event || '').toLowerCase();
  const roomName = String(payload?.room?.name || '').trim();
  const participant = (payload?.participant || {}) as Record<string, any>;
  const attrs = (participant?.attributes || {}) as Record<string, string>;
  const identity = String(participant?.identity || '');
  const sipCallStatus = String(attrs['sip.callStatus'] || '').toLowerCase();
  const ts = nowIso();

  // 1. Buscar si la sala ya corresponde a una llamada registrada en Postgres
  let call = roomName
    ? await db.get<any>('SELECT * FROM cx_calls WHERE sip_room_name = ? ORDER BY created_at DESC LIMIT 1', roomName)
    : null;
  if (!call && roomName.startsWith('kuota-cx-')) {
    const inferredId = roomName.replace(/^kuota-cx-/, '');
    call = await db.get<any>('SELECT * FROM cx_calls WHERE id = ?', inferredId);
  }
  if (!call && payload?.call_id) {
    call = await db.get<any>('SELECT * FROM cx_calls WHERE id = ?', String(payload.call_id));
  }

  // 2. Detección de llamada ENTRANTE (Inbound SIP desde Zadarma -> LiveKit Inbound Trunk -> room "inbound-*")
  const isInboundEvent =
    !call &&
    ev === 'participant_joined' &&
    (roomName.startsWith('inbound-') || Boolean(attrs['sip.trunkID'] || attrs['sip.phoneNumber']));

  if (isInboundEvent && roomName) {
    const rawCaller =
      attrs['sip.phoneNumber'] ||
      attrs['sip.callFrom'] ||
      identity.replace(/^sip_/, '') ||
      'Desconocido';
    const norm = normalizePeruPhone(rawCaller);
    const fromNumber = norm.valid ? norm.e164 : rawCaller.slice(0, 30);
    const toNumber = attrs['sip.trunkPhoneNumber'] || process.env.KUOTA_CX_CALLER_ID || '+51993643445';

    // Cruce automático con la base de leads/ferreterías de Kuota
    const contact = norm.valid
      ? await db.get<any>(
          'SELECT * FROM cx_contacts WHERE phone_e164 = ? OR alt_phone_e164 = ? ORDER BY priority DESC, updated_at DESC LIMIT 1',
          norm.e164,
          norm.e164
        )
      : null;

    const callId = randomId('cal', 8);
    await db.run(
      `INSERT INTO cx_calls (
         id, contact_id, queue_id, direction, dialing_mode, telephony_provider,
         external_call_id, sip_room_name, from_number, to_number, status,
         queued_at, dialed_at, created_at, updated_at
       ) VALUES (?, ?, 'que_kuota_ventas', 'INBOUND', 'PREVIEW', 'LIVEKIT_SIP', ?, ?, ?, ?, 'RINGING', ?, ?, ?, ?)`,
      callId,
      contact?.id ?? null,
      attrs['sip.callID'] || participant.sid || callId,
      roomName,
      fromNumber,
      toNumber,
      ts,
      ts,
      ts,
      ts
    );
    await logCallEvent(callId, 'INBOUND_RINGING', 'livekit-sip', {
      room_name: roomName,
      from_number: fromNumber,
      matched_contact: contact?.full_name || null
    });
    const created = await db.get<any>('SELECT * FROM cx_calls WHERE id = ?', callId);
    broadcastCallingEvent('inbound_call', { call: created, contact });
    return { handled: true, inbound: true, call_id: callId, contact_id: contact?.id ?? null };
  }

  if (!call) {
    return { handled: false, ignored: true, event: ev, room: roomName };
  }

  // 3. Eventos de Egress (grabación server-side S3/R2 terminada)
  if (ev === 'egress_ended') {
    const fileUrl =
      payload?.egressInfo?.fileResults?.[0]?.location ||
      payload?.egressInfo?.file?.location ||
      null;
    if (fileUrl && !call.recording_url) {
      await db.run('UPDATE cx_calls SET recording_url = ?, recording_key = ?, updated_at = ? WHERE id = ?', fileUrl, payload?.egressInfo?.egressId || null, ts, call.id);
      await logCallEvent(call.id, 'SERVER_RECORDING_READY', 'livekit-egress', { location: fileUrl });
    }
    return { handled: true, call_id: call.id, event: ev };
  }

  // 4. Participante SIP contestó la llamada (outbound)
  if ((ev === 'participant_joined' || ev === 'sip_call_answered') && (!identity || identity.startsWith('callee-') || sipCallStatus === 'active')) {
    if (['QUEUED', 'DIALING', 'RINGING', 'AMD_CHECK'].includes(call.status)) {
      await performCallAction({ callId: call.id, action: 'ANSWER', actor: 'livekit-webhook' }).catch(() => {});
      if (roomName) void maybeStartLiveKitAudioEgress(roomName, call.id).catch(() => {});
    }
    return { handled: true, call_id: call.id, event: ev };
  }

  // 5. Participante SIP salió o sala cerrada (reconciliación server-side si se cayó el navegador)
  if (ev === 'participant_left' && (identity.startsWith('callee-') || identity.startsWith('sip_'))) {
    const reason = String(participant?.disconnectReason || attrs['sip.callStatus'] || '').toUpperCase();
    if (['QUEUED', 'DIALING', 'RINGING', 'AMD_CHECK', 'ANSWERED', 'IN_PROGRESS', 'ON_HOLD'].includes(call.status)) {
      const act = !call.answered_at && (reason.includes('BUSY') || reason.includes('REJECTED') || reason.includes('486'))
        ? 'BUSY'
        : 'HANGUP';
      await performCallAction({ callId: call.id, action: act, actor: 'livekit-webhook' }).catch(() => {});
    }
    return { handled: true, call_id: call.id, event: ev };
  }

  if (ev === 'room_finished' || ev === 'sip_call_ended') {
    if (['QUEUED', 'DIALING', 'RINGING', 'AMD_CHECK', 'ANSWERED', 'IN_PROGRESS', 'ON_HOLD'].includes(call.status)) {
      await performCallAction({ callId: call.id, action: 'HANGUP', actor: 'livekit-webhook' }).catch(() => {});
    }
    return { handled: true, call_id: call.id, event: ev };
  }

  return { handled: false, ignored: true, call_id: call.id, event: ev };
}

/**
 * Permite a un agente contestar una llamada ENTRANTE en timbre y unirse a su sala LiveKit Cloud con audio bidireccional.
 */
export async function answerInboundCall(opts: { callId: string; agentId: string; actor: string }) {
  const call = await db.get<any>('SELECT * FROM cx_calls WHERE id = ?', opts.callId);
  if (!call) throw Object.assign(new Error('Llamada entrante no encontrada.'), { status: 404, code: 'CALL_NOT_FOUND' });
  const agent = await db.get<any>('SELECT * FROM cx_agents WHERE id = ?', opts.agentId);
  if (!agent) throw Object.assign(new Error('Agente no encontrado.'), { status: 404, code: 'AGENT_NOT_FOUND' });

  const cfg = getTelephonyConfig();
  const updated = await performCallAction({
    callId: call.id,
    action: 'ANSWER',
    agentId: agent.id,
    actor: opts.actor
  });
  const contact = updated.contact_id ? await db.get<any>('SELECT * FROM cx_contacts WHERE id = ?', updated.contact_id) : null;
  const roomName = updated.sip_room_name || `inbound-${updated.id}`;
  const webrtcToken = cfg.livekit.configured
    ? signLiveKitJwt({
        apiKey: cfg.livekit.apiKey,
        apiSecret: cfg.livekit.apiSecret,
        identity: `agent-${agent.sip_extension || agent.id}`,
        name: agent.display_name,
        roomName,
        ttlSec: 3600
      })
    : null;

  return {
    call: updated,
    contact,
    webrtc_token: webrtcToken,
    livekit_url: cfg.livekit.configured ? cfg.livekit.wsUrl : null,
    room_name: roomName
  };
}

/**
 * Genera token LiveKit Cloud de supervisión en tiempo real (MONITOR silencioso oculto, WHISPER o BARGE tripartito).
 */
export async function createSupervisorRoomToken(opts: {
  callId: string;
  supervisorAgentId: string;
  mode: 'MONITOR' | 'WHISPER' | 'BARGE';
  actor: string;
}) {
  const call = await db.get<any>('SELECT * FROM cx_calls WHERE id = ?', opts.callId);
  if (!call) throw Object.assign(new Error('Llamada no encontrada.'), { status: 404, code: 'CALL_NOT_FOUND' });
  const sup = await db.get<any>('SELECT * FROM cx_agents WHERE id = ?', opts.supervisorAgentId);
  if (!sup || !['SUPERVISOR', 'ADMIN'].includes(sup.role)) {
    throw Object.assign(new Error('Solo un Supervisor o Admin puede monitorear llamadas en vivo.'), { status: 403, code: 'SUPERVISOR_REQUIRED' });
  }
  const cfg = getTelephonyConfig();
  const roomName = call.sip_room_name || `kuota-cx-${call.id}`;
  const isSilent = opts.mode === 'MONITOR';
  const token = cfg.livekit.configured
    ? signLiveKitJwt({
        apiKey: cfg.livekit.apiKey,
        apiSecret: cfg.livekit.apiSecret,
        identity: `sup-${sup.sip_extension || sup.id}`,
        name: `Supervisor · ${sup.display_name}`,
        roomName,
        canPublish: !isSilent,
        hidden: isSilent,
        ttlSec: 1800
      })
    : null;

  await logCallEvent(call.id, `SUPERVISE_${opts.mode}`, opts.actor, { supervisor_id: sup.id, room_name: roomName });
  return {
    call,
    mode: opts.mode,
    webrtc_token: token,
    livekit_url: cfg.livekit.configured ? cfg.livekit.wsUrl : null,
    room_name: roomName
  };
}

export { ACTIVE_CALL_STATUSES, issueCallPaymentOrActivationLink, sendCallWhatsApp };
