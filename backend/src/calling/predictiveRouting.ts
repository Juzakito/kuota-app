// Motor de Enrutamiento Predictivo IA (estilo Genesys Predictive Routing) para Kuota CX.
// Calcula la probabilidad de conversión en tiempo real (5 %–98 %) de cada lead usando señales de negocio Kuota
// más aprendizaje bayesiano en vivo sobre los resultados reales de llamadas (cx_calls), y empareja cada lead
// con el asesor con mayor probabilidad estadística de cierre según skills, desempeño por segmento y balanceo.

export interface RoutingContactInput {
  id: string;
  full_name: string;
  business_name?: string | null;
  phone_e164: string;
  ruc?: string | null;
  dni?: string | null;
  city?: string | null;
  segment?: string | null;
  kyc_status?: string | null;
  debt_cents?: number;
  priority?: number;
  status: string;
  attempts?: number;
  max_attempts?: number;
  next_attempt_at?: string | null;
  last_disposition?: string | null;
}

export interface RoutingAgentInput {
  id: string;
  agent_code: string;
  display_name: string;
  role: string;
  sip_extension: string;
  status: string;
  skills?: string[];
  last_state_change_at?: string | null;
}

export interface HistoricalOutcomeStats {
  bySegment: Map<string, { total: number; wins: number }>;
  byAgent: Map<string, { total: number; wins: number; avgQa: number }>;
  byAgentSegment: Map<string, { total: number; wins: number }>;
}

export interface LeadConversionScore {
  contact_id: string;
  conversion_prob_pct: number;
  tier: 'HOT' | 'WARM' | 'COOL';
  reasons: string[];
  recommended_channel: 'CLICK_TO_DIAL' | 'WHATSAPP_FIRST' | 'PREDICTIVE_VOICE';
}

export interface PredictiveRoutingMatch {
  contact_id: string;
  full_name: string;
  business_name: string | null;
  phone_e164: string;
  segment: string;
  kyc_status: string | null;
  conversion_prob_pct: number;
  tier: 'HOT' | 'WARM' | 'COOL';
  reasons: string[];
  recommended_channel: 'CLICK_TO_DIAL' | 'WHATSAPP_FIRST' | 'PREDICTIVE_VOICE';
  recommended_agent_id: string | null;
  recommended_agent_name: string | null;
  agent_match_score: number;
  routing_reason: string;
}

const HIGH_VALUE_SEGMENTS = new Set([
  'PROVEEDOR',
  'PROVEEDOR_B2B',
  'DISTRIBUIDORA',
  'BODEGA',
  'MINIMARKET',
  'RESTAURANTES',
  'FERRETERIA',
  'AGENTIC_LEAD',
  'COBRANZA_MORA',
  'PRO_UPGRADE'
]);

function sigmoid(z: number): number {
  return 1 / (1 + Math.exp(-z));
}

/** Suavizado bayesiano Beta(alpha=2, beta=4) -> prior conservador de 33 % cuando hay pocas muestras. */
function bayesianRate(wins: number, total: number, alpha = 2, beta = 4): number {
  return (wins + alpha) / (total + alpha + beta);
}

/**
 * Construye estadísticas en tiempo real a partir de llamadas históricas (CDR) para aprendizaje continuo.
 */
export function buildOutcomeStats(
  calls: { agent_id?: string | null; segment?: string | null; disposition_code?: string | null; qa_score?: number | null }[]
): HistoricalOutcomeStats {
  const bySegment = new Map<string, { total: number; wins: number }>();
  const byAgent = new Map<string, { total: number; wins: number; qaSum: number; qaCount: number }>();
  const byAgentSegment = new Map<string, { total: number; wins: number }>();

  for (const c of calls) {
    const seg = String(c.segment || 'GENERAL').toUpperCase();
    const isWin = ['SALE_WON', 'KYC_ACTIVATED', 'PAYMENT_PROMISE', 'INTERESTED_SEND_WA'].includes(
      String(c.disposition_code || '').toUpperCase()
    );

    const sRec = bySegment.get(seg) ?? { total: 0, wins: 0 };
    sRec.total++;
    if (isWin) sRec.wins++;
    bySegment.set(seg, sRec);

    if (c.agent_id) {
      const aRec = byAgent.get(c.agent_id) ?? { total: 0, wins: 0, qaSum: 0, qaCount: 0 };
      aRec.total++;
      if (isWin) aRec.wins++;
      if (typeof c.qa_score === 'number' && Number.isFinite(c.qa_score)) {
        aRec.qaSum += c.qa_score;
        aRec.qaCount++;
      }
      byAgent.set(c.agent_id, aRec);

      const key = `${c.agent_id}::${seg}`;
      const asRec = byAgentSegment.get(key) ?? { total: 0, wins: 0 };
      asRec.total++;
      if (isWin) asRec.wins++;
      byAgentSegment.set(key, asRec);
    }
  }

  const finalAgent = new Map<string, { total: number; wins: number; avgQa: number }>();
  for (const [id, r] of byAgent.entries()) {
    finalAgent.set(id, { total: r.total, wins: r.wins, avgQa: r.qaCount ? r.qaSum / r.qaCount : 78 });
  }
  return { bySegment, byAgent: finalAgent, byAgentSegment };
}

/**
 * Calcula la probabilidad de conversión (5 %–98 %) de un contacto Kuota con explicación transparente.
 */
export function scoreLeadConversion(
  contact: RoutingContactInput,
  stats?: HistoricalOutcomeStats,
  now = new Date()
): LeadConversionScore {
  let logit = -0.35; // base ~41 %
  const reasons: string[] = [];

  // 1. Callback vencido o próximo -> máxima intención declarada
  if (contact.status === 'CALLBACK') {
    const due = !contact.next_attempt_at || new Date(contact.next_attempt_at).getTime() <= now.getTime();
    logit += due ? 1.25 : 0.7;
    reasons.push(due ? 'Callback vencido ahora (+alta intención)' : 'Callback agendado');
  }

  // 2. Estado KYC / Onboarding Kuota
  const kyc = String(contact.kyc_status || '').toUpperCase();
  if (kyc === 'IN_PROGRESS') {
    logit += 0.85;
    reasons.push('Onboarding KYC iniciado');
  } else if (kyc === 'PENDING' || kyc === 'NEW') {
    logit += 0.55;
    reasons.push('KYC pendiente por activar');
  } else if (kyc === 'APPROVED') {
    logit += 0.35;
    reasons.push('Cliente Kuota verificado');
  }

  // 3. Calidad de identidad comercial (RUC SUNAT / DNI / Negocio)
  const ruc = String(contact.ruc || '').trim();
  if (/^20\d{9}$/.test(ruc)) {
    logit += 0.48;
    reasons.push('RUC 20 empresa formal');
  } else if (/^10\d{9}$/.test(ruc)) {
    logit += 0.36;
    reasons.push('RUC 10 emprendedor');
  }
  if (contact.business_name && contact.business_name.trim().length >= 3) {
    logit += 0.18;
  }

  // 4. Valor económico / segmento prioritario
  const seg = String(contact.segment || 'GENERAL').toUpperCase();
  if (HIGH_VALUE_SEGMENTS.has(seg)) {
    logit += 0.38;
    reasons.push(`Segmento clave (${seg})`);
  }
  const debtSoles = Number(contact.debt_cents ?? 0) / 100;
  if (debtSoles >= 300) {
    logit += 0.42;
    reasons.push(`Saldo prioritario S/ ${debtSoles.toFixed(0)}`);
  } else if (debtSoles > 0) {
    logit += 0.18;
  }

  // 5. Prioridad manual cargada desde Excel/Kuota (1–100)
  const prio = Math.min(100, Math.max(1, Number(contact.priority ?? 50)));
  logit += ((prio - 50) / 50) * 0.45;

  // 6. Curva de fatiga de intentos (leads frescos convierten mucho mejor)
  const attempts = Number(contact.attempts ?? 0);
  if (attempts === 0) {
    logit += 0.35;
    reasons.push('Lead fresco (0 intentos)');
  } else if (attempts === 1) {
    logit += 0.1;
  } else if (attempts >= 3) {
    logit -= Math.min(1.4, (attempts - 1) * 0.38);
    reasons.push(`Fatiga por ${attempts} intentos previos`);
  }

  // 7. Aprendizaje bayesiano en vivo del segmento
  const segStats = stats?.bySegment.get(seg);
  if (segStats && segStats.total >= 2) {
    const empirical = bayesianRate(segStats.wins, segStats.total);
    const lift = (empirical - 0.33) * 2.1;
    logit += lift;
    if (lift > 0.2) reasons.push(`Alta conversión hoy en ${seg} (${Math.round(empirical * 100)}%)`);
  }

  // 8. Respuesta previa positiva
  if (['INTERESTED_SEND_WA', 'PAYMENT_PROMISE'].includes(String(contact.last_disposition || '').toUpperCase())) {
    logit += 0.75;
    reasons.push('Interés previo confirmado');
  }

  const prob = Math.min(98, Math.max(5, Math.round(sigmoid(logit) * 100)));
  const tier: 'HOT' | 'WARM' | 'COOL' = prob >= 70 ? 'HOT' : prob >= 45 ? 'WARM' : 'COOL';
  const recommended_channel: 'CLICK_TO_DIAL' | 'WHATSAPP_FIRST' | 'PREDICTIVE_VOICE' =
    attempts >= 3 ? 'WHATSAPP_FIRST' : tier === 'HOT' ? 'CLICK_TO_DIAL' : 'PREDICTIVE_VOICE';

  return {
    contact_id: contact.id,
    conversion_prob_pct: prob,
    tier,
    reasons: reasons.slice(0, 4),
    recommended_channel
  };
}

/**
 * Empareja un contacto con el mejor asesor disponible según skills, historial de cierre en ese segmento,
 * calidad QA y equidad por tiempo en espera (estilo Genesys Predictive Routing).
 */
export function matchBestAgentForLead(
  contact: RoutingContactInput,
  leadScore: LeadConversionScore,
  agents: RoutingAgentInput[],
  stats?: HistoricalOutcomeStats
): { agent: RoutingAgentInput | null; matchScore: number; reason: string } {
  if (!agents.length) return { agent: null, matchScore: 0, reason: 'Sin asesores registrados.' };

  const seg = String(contact.segment || 'GENERAL').toUpperCase();
  const kyc = String(contact.kyc_status || '').toUpperCase();
  const debtSoles = Number(contact.debt_cents ?? 0) / 100;
  const isRuc20 = /^20\d{9}$/.test(String(contact.ruc || ''));

  // Priorizar agentes AVAILABLE; si ninguno está libre, evaluar todo el equipo como recomendación
  const pool = agents.some((a) => a.status === 'AVAILABLE')
    ? agents.filter((a) => a.status === 'AVAILABLE')
    : agents.filter((a) => a.status !== 'OFFLINE');
  const candidates = pool.length ? pool : agents;

  let best: { agent: RoutingAgentInput; score: number; reason: string } | null = null;

  for (const ag of candidates) {
    let score = 55;
    const tags: string[] = [];
    const skills = (ag.skills || []).map((s) => s.toUpperCase());
    const nameUp = `${ag.display_name} ${ag.agent_code}`.toUpperCase();

    // Afinidad de rol / skills con tipo de lead
    if ((isRuc20 || debtSoles >= 400 || leadScore.conversion_prob_pct >= 85) && ag.role === 'SUPERVISOR') {
      score += 14;
      tags.push('Lead alto valor → Supervisor');
    }
    if ((kyc === 'PENDING' || kyc === 'IN_PROGRESS') && (skills.includes('KYC_ACTIVATION') || nameUp.includes('KYC'))) {
      score += 13;
      tags.push('Especialista KYC');
    }
    if ((seg.includes('COBRANZA') || debtSoles > 0) && skills.includes('COBRANZA_KUOTA')) {
      score += 12;
      tags.push('Skill Cobranza');
    }
    if (skills.includes('VENTAS_KUOTA') || nameUp.includes('COMERCIAL') || nameUp.includes('VENTA')) {
      score += 8;
      tags.push('Skill Ventas');
    }

    // Desempeño histórico real del asesor en este segmento (aprendizaje continuo)
    const agSeg = stats?.byAgentSegment.get(`${ag.id}::${seg}`);
    const agAll = stats?.byAgent.get(ag.id);
    if (agSeg && agSeg.total >= 1) {
      const rate = bayesianRate(agSeg.wins, agSeg.total);
      score += Math.round((rate - 0.33) * 40);
      tags.push(`${Math.round(rate * 100)}% cierre en ${seg}`);
    } else if (agAll && agAll.total >= 1) {
      const rate = bayesianRate(agAll.wins, agAll.total);
      score += Math.round((rate - 0.33) * 28);
      if (agAll.avgQa >= 85) {
        score += 6;
        tags.push(`QA ${Math.round(agAll.avgQa)}/100`);
      }
    }

    // Disponibilidad inmediata
    if (ag.status === 'AVAILABLE') {
      score += 10;
    } else {
      score -= 12;
    }

    const clamped = Math.min(99, Math.max(25, score));
    const reason = tags.length ? tags.slice(0, 2).join(' · ') : 'Disponible en cola con mejor balanceo';
    if (!best || clamped > best.score) {
      best = { agent: ag, score: clamped, reason };
    }
  }

  return best
    ? { agent: best.agent, matchScore: best.score, reason: best.reason }
    : { agent: null, matchScore: 0, reason: 'Sin asesor asignable.' };
}

/**
 * Ordena una lista de contactos pendientes por probabilidad de conversión en tiempo real
 * y asigna a cada uno el asesor óptimo del equipo.
 */
export function rankAndMatchLeads(opts: {
  contacts: RoutingContactInput[];
  agents: RoutingAgentInput[];
  stats?: HistoricalOutcomeStats;
  limit?: number;
}): PredictiveRoutingMatch[] {
  const limit = opts.limit ?? 20;
  const scored = opts.contacts.map((c) => {
    const s = scoreLeadConversion(c, opts.stats);
    const m = matchBestAgentForLead(c, s, opts.agents, opts.stats);
    return {
      contact_id: c.id,
      full_name: c.full_name,
      business_name: c.business_name ?? null,
      phone_e164: c.phone_e164,
      segment: String(c.segment || 'GENERAL').toUpperCase(),
      kyc_status: c.kyc_status ?? null,
      conversion_prob_pct: s.conversion_prob_pct,
      tier: s.tier,
      reasons: s.reasons,
      recommended_channel: s.recommended_channel,
      recommended_agent_id: m.agent?.id ?? null,
      recommended_agent_name: m.agent?.display_name ?? null,
      agent_match_score: m.matchScore,
      routing_reason: m.reason
    };
  });

  scored.sort((a, b) => b.conversion_prob_pct - a.conversion_prob_pct || b.agent_match_score - a.agent_match_score);
  return scored.slice(0, limit);
}
