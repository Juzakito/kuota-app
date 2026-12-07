// Motor matemático del Marcador Predictivo / Progresivo / Power / Preview (estilo Genesys Cloud CX Outbound)
// + verificador de horarios legales de contacto en Perú (America/Lima, Ley N.° 29571 / Indecopi).

export type DialingMode = 'PREVIEW' | 'PROGRESSIVE' | 'POWER' | 'PREDICTIVE';

export interface PacingInput {
  mode: DialingMode;
  availableAgents: number;
  onCallAgents: number;
  inFlightDialing: number;
  configuredRatio: number;
  targetAbandonPct: number;
  recentAttempts: number;
  recentHumanAnswers: number;
  recentMachineAnswers: number;
  recentAbandoned: number;
  avgTalkSec: number;
  avgRingSec: number;
  amdEnabled: boolean;
}

export interface PacingDecision {
  mode: DialingMode;
  callsToLaunch: number;
  effectiveRatio: number;
  connectRatePct: number;
  humanRatePct: number;
  abandonRatePct: number;
  throttledByAbandonGuard: boolean;
  reason: string;
}

/**
 * Calcula cuántas llamadas salientes simultáneas debe lanzar el marcador en este ciclo.
 * - PREVIEW: 0 automáticas (el agente revisa la ficha y pulsa Marcar).
 * - PROGRESSIVE: 1 llamada exacta por cada agente AVAILABLE libre (descontando llamadas ya en vuelo).
 * - POWER: ratio fijo configurado por agente libre (cap 4.0x).
 * - PREDICTIVE: calcula el ratio óptimo dinámico en base a tasa real de contacto humano (ASR * HumanRate),
 *   tiempo estimado de liberación de agentes en llamada (AHT) y freno automático si la tasa de abandono
 *   supera el umbral legal/operativo (targetAbandonPct, por defecto 3.0 %).
 */
export function computePredictivePacing(input: PacingInput): PacingDecision {
  const avail = Math.max(0, Math.floor(input.availableAgents));
  const onCall = Math.max(0, Math.floor(input.onCallAgents));
  const inFlight = Math.max(0, Math.floor(input.inFlightDialing));
  const attempts = Math.max(0, input.recentAttempts);
  const answered = Math.max(0, input.recentHumanAnswers + input.recentMachineAnswers);

  // Priors conservadores cuando la campaña recién arranca (< 10 intentos)
  const connectRate = attempts >= 10 ? Math.min(0.95, Math.max(0.08, answered / attempts)) : 0.35;
  const humanRate =
    answered >= 5
      ? Math.min(0.98, Math.max(0.25, input.recentHumanAnswers / answered))
      : input.amdEnabled
        ? 0.72
        : 0.9;
  const abandonRate = input.recentHumanAnswers >= 5 ? (input.recentAbandoned / input.recentHumanAnswers) * 100 : 0;

  if (input.mode === 'PREVIEW') {
    return {
      mode: input.mode,
      callsToLaunch: 0,
      effectiveRatio: 1,
      connectRatePct: Number((connectRate * 100).toFixed(1)),
      humanRatePct: Number((humanRate * 100).toFixed(1)),
      abandonRatePct: Number(abandonRate.toFixed(2)),
      throttledByAbandonGuard: false,
      reason: 'Modo Preview: cada agente selecciona o solicita su próximo cliente antes de marcar.'
    };
  }

  if (avail === 0 && (input.mode !== 'PREDICTIVE' || onCall === 0)) {
    return {
      mode: input.mode,
      callsToLaunch: 0,
      effectiveRatio: 1,
      connectRatePct: Number((connectRate * 100).toFixed(1)),
      humanRatePct: Number((humanRate * 100).toFixed(1)),
      abandonRatePct: Number(abandonRate.toFixed(2)),
      throttledByAbandonGuard: false,
      reason: 'Sin agentes disponibles en cola.'
    };
  }

  if (input.mode === 'PROGRESSIVE') {
    const needed = Math.max(0, avail - inFlight);
    return {
      mode: input.mode,
      callsToLaunch: needed,
      effectiveRatio: 1,
      connectRatePct: Number((connectRate * 100).toFixed(1)),
      humanRatePct: Number((humanRate * 100).toFixed(1)),
      abandonRatePct: Number(abandonRate.toFixed(2)),
      throttledByAbandonGuard: false,
      reason: needed > 0 ? `Progresivo 1:1 lanzando ${needed} llamada(s) para ${avail} agente(s) libres.` : 'Cupo 1:1 cubierto en vuelo.'
    };
  }

  if (input.mode === 'POWER') {
    const ratio = Math.min(4, Math.max(1, Number(input.configuredRatio) || 1.5));
    const targetInFlight = Math.ceil(avail * ratio);
    const needed = Math.max(0, targetInFlight - inFlight);
    return {
      mode: input.mode,
      callsToLaunch: needed,
      effectiveRatio: Number(ratio.toFixed(2)),
      connectRatePct: Number((connectRate * 100).toFixed(1)),
      humanRatePct: Number((humanRate * 100).toFixed(1)),
      abandonRatePct: Number(abandonRate.toFixed(2)),
      throttledByAbandonGuard: false,
      reason: needed > 0 ? `Power Dialer (${ratio.toFixed(2)}x) lanzando ${needed} llamada(s).` : 'Capacidad Power cubierta.'
    };
  }

  // PREDICTIVE
  const maxConfigured = Math.min(5, Math.max(1, Number(input.configuredRatio) || 2.2));
  const targetAbandon = Math.min(10, Math.max(0.5, Number(input.targetAbandonPct) || 3.0));
  const effectiveHumanConnect = Math.max(0.1, connectRate * humanRate);

  // Ratio ideal inverso a la probabilidad de conectar con humano, amortiguado al 80% para evitar picos de abandono
  let dynamicRatio = Math.min(maxConfigured, Math.max(1.0, (1 / effectiveHumanConnect) * 0.8));
  let throttled = false;

  // Freno regulatorio automático: si el abandono observado supera el objetivo, baja inmediatamente a modo conservador 1:1
  if (abandonRate >= targetAbandon) {
    dynamicRatio = 1.0;
    throttled = true;
  } else if (abandonRate >= targetAbandon * 0.75) {
    dynamicRatio = Math.max(1.0, dynamicRatio * 0.7);
    throttled = true;
  }

  // Estimar agentes que se liberarán durante el tiempo promedio de timbrado (ringSec / avgTalkSec)
  const avgTalk = Math.max(30, input.avgTalkSec || 120);
  const avgRing = Math.max(8, input.avgRingSec || 18);
  const expectedFreeSoon = throttled ? 0 : Math.floor((onCall * avgRing) / avgTalk);
  const effectiveAgentCapacity = avail + expectedFreeSoon;

  const targetInFlight = Math.min(25, Math.ceil(effectiveAgentCapacity * dynamicRatio));
  const needed = Math.max(0, targetInFlight - inFlight);

  return {
    mode: input.mode,
    callsToLaunch: needed,
    effectiveRatio: Number(dynamicRatio.toFixed(2)),
    connectRatePct: Number((connectRate * 100).toFixed(1)),
    humanRatePct: Number((humanRate * 100).toFixed(1)),
    abandonRatePct: Number(abandonRate.toFixed(2)),
    throttledByAbandonGuard: throttled,
    reason: throttled
      ? `Guardia de abandono activa (${abandonRate.toFixed(1)}% vs límite ${targetAbandon}%): ratio reducido a ${dynamicRatio.toFixed(2)}x.`
      : needed > 0
        ? `Predictivo dinámico ${dynamicRatio.toFixed(2)}x lanzando ${needed} llamada(s) (capacidad efectiva ${effectiveAgentCapacity} agentes).`
        : `Predictivo en equilibrio (${inFlight}/${targetInFlight} llamadas en vuelo).`
  };
}

export interface CallingWindowCheck {
  allowed: boolean;
  localTime: string;
  localDayOfWeek: number; // 0=Dom .. 6=Sab
  timezone: string;
  window: string;
  reason?: string;
}

const WEEKDAY_MAP: Record<string, number> = {
  Sun: 0,
  Mon: 1,
  Tue: 2,
  Wed: 3,
  Thu: 4,
  Fri: 5,
  Sat: 6
};

/**
 * Valida si la hora actual en la zona horaria de la cola (por defecto America/Lima)
 * está dentro de la ventana permitida para llamadas comerciales/cobranza.
 */
export function isWithinCallingWindow(opts: {
  now?: Date;
  timezone?: string;
  allowedDays?: number[];
  windowStart?: string; // "08:00"
  windowEnd?: string; // "20:00"
}): CallingWindowCheck {
  const tz = opts.timezone || 'America/Lima';
  const now = opts.now ?? new Date();
  const allowedDays = Array.isArray(opts.allowedDays) && opts.allowedDays.length > 0 ? opts.allowedDays : [1, 2, 3, 4, 5, 6];
  const start = opts.windowStart || '08:00';
  const end = opts.windowEnd || '20:00';

  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: tz,
    weekday: 'short',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false
  }).formatToParts(now);

  const wdStr = parts.find((p) => p.type === 'weekday')?.value ?? 'Mon';
  const hh = parts.find((p) => p.type === 'hour')?.value ?? '12';
  const mm = parts.find((p) => p.type === 'minute')?.value ?? '00';
  const localTime = `${hh === '24' ? '00' : hh}:${mm}`;
  const dow = WEEKDAY_MAP[wdStr] ?? 1;

  if (!allowedDays.includes(dow)) {
    return {
      allowed: false,
      localTime,
      localDayOfWeek: dow,
      timezone: tz,
      window: `${start}-${end}`,
      reason: `Día no habilitado en horario legal (${tz}, día ${wdStr}).`
    };
  }
  if (localTime < start || localTime > end) {
    return {
      allowed: false,
      localTime,
      localDayOfWeek: dow,
      timezone: tz,
      window: `${start}-${end}`,
      reason: `Fuera de horario permitido (${localTime} ${tz}; ventana ${start}-${end}).`
    };
  }
  return { allowed: true, localTime, localDayOfWeek: dow, timezone: tz, window: `${start}-${end}` };
}
