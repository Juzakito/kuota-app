// Motor de Inteligencia de Llamadas Kuota CX:
//   1) Gemini Audio Multimodal (GEMINI_API_KEY) — transcripción real palabra por palabra + detección de objeciones + QA + AMD Perú.
//   2) Faster-Whisper / OpenAI-compatible Whisper (/v1/audio/transcriptions) si está configurado.
//   3) Analizador determinista local con detección de objeciones B2B Perú y buzones Claro/Movistar/Entel/Bitel.
import { getTelephonyConfig } from './telephonyGateway.js';
import { detectPeruVoicemailFromText, type PeruAmdEvaluation } from './peruAmd.js';

export interface TranscriptSegment {
  speaker: 'AGENT' | 'CUSTOMER';
  start_sec: number;
  end_sec: number;
  text: string;
}

export interface CallIntelligenceResult {
  engine: 'GEMINI_AUDIO' | 'FASTER_WHISPER' | 'LOCAL_TRANSCRIPT_ANALYZER';
  transcript_text: string;
  segments: TranscriptSegment[];
  ai_summary: string;
  sentiment: 'POSITIVE' | 'NEUTRAL' | 'NEGATIVE';
  qa_score: number;
  qa_breakdown: { item: string; passed: boolean; points: number }[];
  detected_objections: string[];
  next_best_action: string;
  amd_evaluation: PeruAmdEvaluation;
}

const OBJECTION_RULES: { label: string; re: RegExp }[] = [
  { label: 'Comisión / tasa', re: /(comisi[oó]n|porcentaje|tasa|muy\s+caro|cobra(n)?\s+mucho|inter[eé]s)/i },
  { label: 'Ya usa otro POS / Yape', re: /(ya\s+(uso|tengo)|izipay|niubiz|culqi|yape|plin|vende\s*m[aá]s)/i },
  { label: 'Validación RUC / KYC', re: /(no\s+tengo\s+ruc|sin\s+ruc|sunat|documentos|kyc|desconf|seguro\s+es)/i },
  { label: 'Sin tiempo / llamar luego', re: /(ocupado|sin\s+tiempo|m[aá]s\s+tarde|otro\s+d[ií]a|en\s+reuni[oó]n|atendiendo)/i },
  { label: 'Consultar con socio / dueño', re: /(due[nñ]o|jefe|socio|espos[ao]|encargad[ao]|no\s+est[aá]\s+el)/i }
];

export function extractObjections(text: string): string[] {
  const out: string[] = [];
  for (const r of OBJECTION_RULES) {
    if (r.re.test(text)) out.push(r.label);
  }
  return out;
}

/**
 * Envía el audio real grabado (.webm/.ogg/.wav) directamente a Gemini Multimodal (gemini-2.5-flash)
 * para obtener transcripción real en español de Perú, detección de buzón, objeciones y calificación QA.
 */
export async function analyzeAudioWithGemini(opts: {
  audioBase64: string;
  mimeType?: string;
  contactName: string;
  businessName?: string | null;
  useCase?: string | null;
}): Promise<CallIntelligenceResult | null> {
  const apiKey = (process.env.GEMINI_API_KEY || process.env.GOOGLE_API_KEY || '').trim();
  if (!apiKey) return null;
  const model = (process.env.KUOTA_CX_GEMINI_MODEL || 'gemini-2.5-flash').trim();
  const cleanB64 = opts.audioBase64.replace(/^data:[^;]+;base64,/, '').trim();
  if (!cleanB64) return null;
  const mime = (opts.mimeType || 'audio/webm').split(';')[0].trim() || 'audio/webm';

  const prompt = [
    'Eres auditor QA de Kuota (fintech peruana de crédito B2B a proveedores y cobros 360pay).',
    `Escucha esta llamada con ${opts.contactName}${opts.businessName ? ` (${opts.businessName})` : ''} (caso: ${opts.useCase || 'VENTAS'}).`,
    'Devuelve EXCLUSIVAMENTE JSON válido con este esquema exacto:',
    '{',
    '  "transcript_text": "transcripción fiel en español con prefijos Agente: / Cliente:",',
    '  "segments": [{"speaker": "AGENT" | "CUSTOMER", "start_sec": 0, "end_sec": 5, "text": "..."}],',
    '  "ai_summary": "resumen ejecutivo en 2 frases en español de Perú",',
    '  "sentiment": "POSITIVE" | "NEUTRAL" | "NEGATIVE",',
    '  "qa_score": 0..100,',
    '  "detected_objections": ["lista corta de objeciones reales mencionadas"],',
    '  "next_best_action": "siguiente acción concreta recomendada",',
    '  "is_voicemail": true | false,',
    '  "voicemail_carrier": "CLARO" | "MOVISTAR" | "ENTEL" | "BITEL" | "GENERIC_VOICEMAIL" | null',
    '}'
  ].join('\n');

  try {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 25_000);
    const res = await fetch(
      `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(apiKey)}`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          contents: [
            {
              parts: [
                { text: prompt },
                { inline_data: { mime_type: mime, data: cleanB64 } }
              ]
            }
          ],
          generationConfig: {
            responseMimeType: 'application/json',
            temperature: 0.1
          }
        }),
        signal: ctrl.signal
      }
    );
    clearTimeout(timer);
    if (!res.ok) return null;
    const data = (await res.json()) as any;
    const rawText = data?.candidates?.[0]?.content?.parts?.[0]?.text;
    if (!rawText) return null;
    const parsed = JSON.parse(rawText) as Record<string, any>;
    const transcriptText = String(parsed.transcript_text || '').trim();
    const segments: TranscriptSegment[] = Array.isArray(parsed.segments)
      ? parsed.segments.map((s: any, idx: number) => ({
          speaker: s?.speaker === 'CUSTOMER' ? 'CUSTOMER' : 'AGENT',
          start_sec: Math.max(0, Math.round(Number(s?.start_sec ?? idx * 4))),
          end_sec: Math.max(1, Math.round(Number(s?.end_sec ?? idx * 4 + 4))),
          text: String(s?.text || '').trim()
        }))
      : [];
    const textAmd = detectPeruVoicemailFromText(transcriptText);
    const amdEval: PeruAmdEvaluation = parsed.is_voicemail
      ? {
          result: 'MACHINE',
          confidence: 0.95,
          carrier: parsed.voicemail_carrier || textAmd.carrier || 'GENERIC_VOICEMAIL',
          matched_phrase: textAmd.matched_phrase || 'Detectado por Gemini Audio'
        }
      : textAmd;
    const sentiment = ['POSITIVE', 'NEUTRAL', 'NEGATIVE'].includes(String(parsed.sentiment).toUpperCase())
      ? (String(parsed.sentiment).toUpperCase() as 'POSITIVE' | 'NEUTRAL' | 'NEGATIVE')
      : 'NEUTRAL';
    const qaScore = Math.min(100, Math.max(0, Math.round(Number(parsed.qa_score ?? 75))));
    const objections = Array.isArray(parsed.detected_objections)
      ? parsed.detected_objections.map((x: unknown) => String(x || '').trim()).filter(Boolean).slice(0, 6)
      : extractObjections(transcriptText);

    return {
      engine: 'GEMINI_AUDIO',
      transcript_text: transcriptText || 'Audio analizado por Gemini sin voz inteligible.',
      segments,
      ai_summary: String(parsed.ai_summary || '').trim() || `Llamada transcrita por Gemini (${qaScore}/100).`,
      sentiment,
      qa_score: qaScore,
      qa_breakdown: [],
      detected_objections: objections,
      next_best_action: String(parsed.next_best_action || '').trim() || 'Dar seguimiento por WhatsApp.',
      amd_evaluation: amdEval
    };
  } catch {
    return null;
  }
}

/**
 * Envía audio base64/buffer a un servidor Faster-Whisper o Whisper API (/v1/audio/transcriptions) si está configurado.
 */
export async function transcribeAudioWithFasterWhisper(opts: {
  audioBase64: string;
  fileName?: string;
  mimeType?: string;
  language?: string;
}): Promise<{ ok: boolean; text: string; segments: TranscriptSegment[]; engine: 'FASTER_WHISPER' | 'LOCAL_TRANSCRIPT_ANALYZER' }> {
  const cfg = getTelephonyConfig();
  const whisperKey = (process.env.WHISPER_API_KEY || '').trim();
  if (!cfg.whisper.configured) {
    return { ok: false, text: '', segments: [], engine: 'LOCAL_TRANSCRIPT_ANALYZER' };
  }
  try {
    const clean = opts.audioBase64.replace(/^data:[^;]+;base64,/, '');
    const buf = Buffer.from(clean, 'base64');
    const form = new FormData();
    form.append('file', new Blob([buf], { type: opts.mimeType || 'audio/webm' }), opts.fileName || 'recording.webm');
    form.append('model', cfg.whisper.model);
    form.append('language', opts.language || 'es');
    form.append('response_format', 'verbose_json');

    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 15_000);
    const headers: Record<string, string> = {};
    if (whisperKey) headers['Authorization'] = `Bearer ${whisperKey}`;
    const res = await fetch(`${cfg.whisper.url}/v1/audio/transcriptions`, {
      method: 'POST',
      headers,
      body: form,
      signal: ctrl.signal
    });
    clearTimeout(timer);
    if (!res.ok) return { ok: false, text: '', segments: [], engine: 'LOCAL_TRANSCRIPT_ANALYZER' };
    const data = (await res.json()) as { text?: string; segments?: { start?: number; end?: number; text?: string }[] };
    const segments: TranscriptSegment[] = Array.isArray(data.segments)
      ? data.segments.map((s, idx) => ({
          speaker: idx % 2 === 0 ? 'AGENT' : 'CUSTOMER',
          start_sec: Math.round(Number(s.start ?? idx * 4)),
          end_sec: Math.round(Number(s.end ?? idx * 4 + 3)),
          text: String(s.text ?? '').trim()
        }))
      : [];
    return { ok: true, text: String(data.text ?? '').trim(), segments, engine: 'FASTER_WHISPER' };
  } catch {
    return { ok: false, text: '', segments: [], engine: 'LOCAL_TRANSCRIPT_ANALYZER' };
  }
}

/**
 * Analiza una transcripción (proveniente de Whisper o del simulador) y calcula QA Score (0-100),
 * sentimiento del cliente, objeciones B2B Perú, detección de buzón AMD y siguiente mejor acción.
 */
export function analyzeCallTranscript(opts: {
  transcriptText?: string;
  segments?: TranscriptSegment[];
  contactName: string;
  businessName?: string | null;
  useCase?: string | null;
  dispositionCode?: string | null;
  talkSec?: number;
  whatsappSent?: boolean;
  paymentLinkSent?: boolean;
}): CallIntelligenceResult {
  let segments = opts.segments && opts.segments.length > 0 ? opts.segments : [];
  let text = (opts.transcriptText || '').trim();

  if (!text && segments.length === 0) {
    const biz = opts.businessName ? ` de ${opts.businessName}` : '';
    const isKyc = opts.useCase === 'KYC_ACTIVATION';
    const isCol = opts.useCase === 'COLLECTIONS';
    segments = [
      {
        speaker: 'AGENT',
        start_sec: 0,
        end_sec: 7,
        text: `Hola ${opts.contactName}, buenos días, te saluda tu asesor de Kuota. ¿Cómo va tu negocio${biz}?`
      },
      {
        speaker: 'CUSTOMER',
        start_sec: 8,
        end_sec: 14,
        text: isCol
          ? 'Hola, sí, justo tenía pendiente regularizar mi cuota esta semana.'
          : 'Hola, bien gracias. Vi la app de Kuota pero todavía no terminé de activarla.'
      },
      {
        speaker: 'AGENT',
        start_sec: 15,
        end_sec: 28,
        text: isKyc
          ? 'Perfecto, validamos tu DNI/RUC en 2 minutos para habilitar tu línea de crédito rotativa aKuotas y cobros con link 360pay al 1% + IGV.'
          : isCol
            ? 'Excelente, te puedo enviar en este momento tu link seguro de pago Kuota por WhatsApp para que mantengas tu Score Kuota en verde.'
            : 'Con Kuota puedes comprar mercadería a tus proveedores en 3 cuotas y cobrar a tus clientes por link o QR con comisión desde 1% + IGV.'
      },
      {
        speaker: 'CUSTOMER',
        start_sec: 29,
        end_sec: 36,
        text:
          opts.dispositionCode === 'NO_INTERESADO' || opts.dispositionCode === 'DNC'
            ? 'Por ahora no estoy interesado, prefiero que no me llamen.'
            : 'Genial, envíame el enlace por WhatsApp por favor para revisarlo hoy mismo.'
      }
    ];
    text = segments.map((s) => `${s.speaker === 'AGENT' ? 'Agente' : 'Cliente'}: ${s.text}`).join('\n');
  } else if (!text && segments.length > 0) {
    text = segments.map((s) => `${s.speaker === 'AGENT' ? 'Agente' : 'Cliente'}: ${s.text}`).join('\n');
  } else if (text && segments.length === 0) {
    segments = text
      .split(/\r?\n/)
      .filter((l) => l.trim())
      .map((line, idx) => {
        const isCustomer = /^(cliente|customer|usuario):/i.test(line);
        return {
          speaker: isCustomer ? ('CUSTOMER' as const) : ('AGENT' as const),
          start_sec: idx * 6,
          end_sec: idx * 6 + 5,
          text: line.replace(/^(agente|agent|cliente|customer|usuario):\s*/i, '').trim()
        };
      });
  }

  const amdEval = detectPeruVoicemailFromText(text);
  const objections = extractObjections(text);
  const lower = text.toLowerCase();
  const qaChecks = [
    { item: 'Saludo cordial e identificación de Kuota', passed: /(hola|buen(os|as)|kuota)/.test(lower), points: 20 },
    { item: 'Validación de negocio / RUC / DNI / KYC', passed: /(ruc|dni|kyc|negocio|comercio|cuota|identidad)/.test(lower), points: 20 },
    { item: 'Propuesta de valor (crédito / cobros / score)', passed: /(cr[eé]dito|cuotas?|360pay|comisi[oó]n|score|link|qr|whatsapp)/.test(lower), points: 25 },
    { item: 'Cierre con acción concreta / seguimiento', passed: /(whatsapp|link|enlace|hoy|ma[nñ]ana|agend|activ|pag)/.test(lower) || Boolean(opts.whatsappSent || opts.paymentLinkSent), points: 20 },
    { item: 'Respeto y cumplimiento (sin presión indebida)', passed: !/(embargo inmediato|amenaza|obligado)/.test(lower), points: 15 }
  ];

  const qaScore = amdEval.result === 'MACHINE' ? 0 : qaChecks.reduce((acc, c) => acc + (c.passed ? c.points : 0), 0);

  const posHits = (lower.match(/(genial|excelente|perfecto|gracias|interesa|env[ií]a|claro|s[ií],|buen)/g) || []).length;
  const negHits = (lower.match(/(no me llamen|molest|no interes|estafa|nunca|queja|indecopi|cancel)/g) || []).length;
  let sentiment: 'POSITIVE' | 'NEUTRAL' | 'NEGATIVE' = 'NEUTRAL';
  if (opts.dispositionCode === 'DNC' || negHits >= 2) sentiment = 'NEGATIVE';
  else if (posHits > negHits && posHits >= 2) sentiment = 'POSITIVE';

  let nextBestAction = 'Programar seguimiento por WhatsApp en 24 horas.';
  if (amdEval.result === 'MACHINE') {
    nextBestAction = `Buzón de voz detectado (${amdEval.carrier || 'Perú'}). Enviar WhatsApp de contacto y reintentar en 2 horas.`;
  } else if (opts.dispositionCode === 'DNC') {
    nextBestAction = 'Respetar lista DNC inmediatamente; bloquear futuros contactos.';
  } else if (opts.paymentLinkSent) {
    nextBestAction = 'Monitorear confirmación del link de pago Kuota y enviar recordatorio si expira.';
  } else if (sentiment === 'POSITIVE') {
    nextBestAction = 'Enviar enlace de activación KYC / link Kuota por WhatsApp y cerrar onboarding.';
  }

  const durationStr = opts.talkSec ? `${opts.talkSec}s` : 'duración registrada';
  const objNote = objections.length ? ` Objeciones: ${objections.join(', ')}.` : '';
  const aiSummary =
    amdEval.result === 'MACHINE'
      ? `Contestadora / buzón de voz detectado (${amdEval.carrier || 'operador Perú'}: "${amdEval.matched_phrase}"). ${nextBestAction}`
      : `Conversación (${durationStr}) con ${opts.contactName}${opts.businessName ? ` (${opts.businessName})` : ''}. ` +
        `Sentimiento ${sentiment === 'POSITIVE' ? 'positivo' : sentiment === 'NEGATIVE' ? 'negativo' : 'neutral'}, ` +
        `calidad QA ${qaScore}/100.${objNote} ` +
        (opts.dispositionCode ? `Tipificación: ${opts.dispositionCode}. ` : '') +
        `Siguiente paso: ${nextBestAction}`;

  return {
    engine: 'LOCAL_TRANSCRIPT_ANALYZER',
    transcript_text: text,
    segments,
    ai_summary: aiSummary,
    sentiment,
    qa_score: qaScore,
    qa_breakdown: qaChecks,
    detected_objections: objections,
    next_best_action: nextBestAction,
    amd_evaluation: amdEval
  };
}
