// Agente Conversacional Inteligente de Compras + Comprensión Multimodal de Voz (Kuota v5.17)
// Potencia el modo Comprador ("Quiero comprar") con:
//  1) Transcripción nativa de notas de voz y archivos de audio (Gemini 2.5 Flash Multimodal Audio -> OpenAI Whisper fallback).
//  2) Razonamiento conversacional multi-turno (Gemini 2.5 Flash / Gemini 2.0 Flash / GPT-4o-mini + respaldo semántico conversacional)
//     conectado al inventario real de la Red Kuota Commerce, búsqueda vectorial híbrida y guardrails duros de presupuesto 360 Pay.
//  3) Cero alucinación financiera: precios, subtotales, envíos, stock y límites se verifican 100 % en servidor sobre filas reales de BD.
import { db } from '../db/database.js';
import { randomId } from '../security/crypto.js';
import { addMinutes, formatSoles, nowIso } from '../security/time.js';
import {
  ensureDefaultDeliveryMethods,
  getEnrichedStoreCatalog,
  type DeliveryType
} from './agenticCommerce.service.js';
import type { BuyerSpendState } from './buyerGuardrails.service.js';
import { hybridSemanticCatalogSearch } from './semanticSearch.service.js';
import { extractFirstJsonObject, extractGeminiResponseText } from './aiProductScanner.service.js';

export interface BuyerAgentProposalOut {
  id: string;
  group_id: string;
  store_slug: string;
  store_name: string;
  items: Array<{ product_id: string; name: string; price_cents: number; qty: number }>;
  subtotal_cents: number;
  shipping_cents: number;
  total_cents: number;
  delivery_type: DeliveryType;
  eta_text: string;
  reasoning: string;
  status: 'PROPOSED';
  expires_at: string;
}

export interface BuyerShoppingAgentResult {
  group_id: string;
  reply: string;
  intent: 'PROPOSE_PRODUCTS' | 'STORE_DISCOVERY' | 'BUDGET_INFO' | 'CLARIFY' | 'OVER_BUDGET';
  ai_provider: 'GEMINI_AGENT' | 'OPENAI_AGENT' | 'SEMANTIC_CONVERSATIONAL';
  proposals: BuyerAgentProposalOut[];
  suggested_replies: string[];
  budget_remaining_cents: number;
  per_order_max_cents: number;
}

const SUPPORTED_AUDIO_MIMES = new Set([
  'audio/webm',
  'audio/ogg',
  'audio/mp4',
  'audio/mpeg',
  'audio/mp3',
  'audio/wav',
  'audio/x-wav',
  'audio/aac',
  'audio/flac',
  'audio/3gpp'
]);

/** Detecta el contenedor real de audio por magic bytes y normaliza MIME compatible con Gemini/Whisper. */
export function detectAudioMimeType(buf: Buffer, declaredMime?: unknown): string | null {
  if (buf.length < 16) return null;
  // WAV: RIFF....WAVE
  if (
    buf[0] === 0x52 &&
    buf[1] === 0x49 &&
    buf[2] === 0x46 &&
    buf[3] === 0x46 &&
    buf[8] === 0x57 &&
    buf[9] === 0x41 &&
    buf[10] === 0x56 &&
    buf[11] === 0x45
  ) {
    return 'audio/wav';
  }
  // OGG / Opus (WhatsApp voice notes .ogg/.opus): OggS
  if (buf[0] === 0x4f && buf[1] === 0x67 && buf[2] === 0x67 && buf[3] === 0x53) {
    return 'audio/ogg';
  }
  // WebM / Matroska EBML (MediaRecorder Android/Chrome): 1A 45 DF A3
  if (buf[0] === 0x1a && buf[1] === 0x45 && buf[2] === 0xdf && buf[3] === 0xa3) {
    return 'audio/webm';
  }
  // FLAC: fLaC
  if (buf[0] === 0x66 && buf[1] === 0x4c && buf[2] === 0x61 && buf[3] === 0x43) {
    return 'audio/flac';
  }
  // MP3: ID3 o frame sync FF FB / FF F3 / FF F2
  if (
    (buf[0] === 0x49 && buf[1] === 0x44 && buf[2] === 0x33) ||
    (buf[0] === 0xff && (buf[1] === 0xfb || buf[1] === 0xf3 || buf[1] === 0xf2 || buf[1] === 0xe3))
  ) {
    return 'audio/mpeg';
  }
  // MP4 / M4A / 3GP: ....ftyp en offset 4
  if (buf[4] === 0x66 && buf[5] === 0x74 && buf[6] === 0x79 && buf[7] === 0x70) {
    return 'audio/mp4';
  }
  // AAC ADTS: FF F1 o FF F9
  if (buf[0] === 0xff && (buf[1] === 0xf1 || buf[1] === 0xf9)) {
    return 'audio/aac';
  }

  if (typeof declaredMime === 'string' && declaredMime.trim()) {
    const base = declaredMime.split(';')[0]!.trim().toLowerCase();
    if (base === 'audio/mp3') return 'audio/mpeg';
    if (base === 'audio/x-wav') return 'audio/wav';
    if (base === 'audio/x-m4a' || base === 'audio/m4a') return 'audio/mp4';
    if (SUPPORTED_AUDIO_MIMES.has(base)) return base;
  }
  return null;
}

/**
 * Transcribe una nota de voz grabada en vivo o un archivo de audio subido por el comprador
 * usando Gemini 2.5 Flash Multimodal Audio (con respaldo a Gemini 2.0 Flash y OpenAI Whisper).
 */
export async function transcribeBuyerVoiceAudio(params: {
  audioBase64: unknown;
  declaredMime?: unknown;
  testTranscriptHint?: unknown;
}): Promise<
  | { ok: true; transcript: string; provider: 'GEMINI_AUDIO' | 'OPENAI_WHISPER' | 'TEST_AUDIO'; mime_type: string; bytes: number }
  | { ok: false; status: number; code: string; message: string }
> {
  if (typeof params.audioBase64 !== 'string' || !params.audioBase64.trim()) {
    return { ok: false, status: 422, code: 'AUDIO_REQUIRED', message: 'Graba o selecciona un audio de voz para enviarlo a tu agente.' };
  }

  let declaredFromDataUrl: string | undefined;
  let cleaned = params.audioBase64.trim();
  const dataUrlMatch = cleaned.match(/^data:([^;,]+)(?:;[^,]*)?;base64,([\s\S]+)$/i);
  if (dataUrlMatch) {
    declaredFromDataUrl = dataUrlMatch[1];
    cleaned = dataUrlMatch[2]!;
  }
  cleaned = cleaned.replace(/\s+/g, '');
  if (!/^[A-Za-z0-9+/=]+$/.test(cleaned)) {
    return { ok: false, status: 422, code: 'AUDIO_BASE64_INVALID', message: 'El formato del audio no es válido.' };
  }

  const buf = Buffer.from(cleaned, 'base64');
  if (buf.length < 36) {
    return { ok: false, status: 422, code: 'AUDIO_TOO_SHORT', message: 'El audio es demasiado corto. Mantén presionado al hablar o sube otro archivo.' };
  }
  if (buf.length > 1_900_000) {
    return { ok: false, status: 413, code: 'AUDIO_TOO_LARGE', message: 'El audio supera el límite de 1.9 MB (aprox. 2 minutos de voz).' };
  }

  const mimeType = detectAudioMimeType(buf, params.declaredMime || declaredFromDataUrl);
  if (!mimeType) {
    return {
      ok: false,
      status: 422,
      code: 'AUDIO_FORMAT_UNSUPPORTED',
      message: 'Formato de audio no compatible. Usa nota de voz WebM, MP4/M4A, OGG (WhatsApp), MP3 o WAV.'
    };
  }

  const geminiKey = (process.env.GEMINI_API_KEY || '').trim();
  const openaiKey = (process.env.OPENAI_API_KEY || '').trim();

  if (geminiKey) {
    const models = ['gemini-2.5-flash', 'gemini-2.0-flash'];
    const audioPrompt = `Escucha atentamente este mensaje de voz de un comprador en Perú hablando con su Agente de Compras Kuota.
Transcribe con precisión lo que dice en español peruano (incluyendo productos, marcas, cantidades, tallas, precios en soles o distritos como Miraflores, Surco, Gamarra, San Isidro, etc.).
Devuelve ÚNICAMENTE un JSON válido:
{"transcript":"Transcripción limpia y exacta de lo dicho por el usuario","intelligible":true}
Si el audio está completamente en silencio o solo tiene ruido sin voz humana, devuelve {"transcript":"","intelligible":false}.`;

    for (const model of models) {
      try {
        const supportsThinking = model.startsWith('gemini-2.5');
        const url = `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${encodeURIComponent(geminiKey)}`;
        const res = await fetch(url, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          signal: AbortSignal.timeout(16_000),
          body: JSON.stringify({
            contents: [
              {
                role: 'user',
                parts: [
                  { text: audioPrompt },
                  { inline_data: { mime_type: mimeType, data: buf.toString('base64') } }
                ]
              }
            ],
            generationConfig: {
              temperature: 0.05,
              responseMimeType: 'application/json',
              ...(supportsThinking ? { thinkingConfig: { thinkingBudget: 0 } } : {})
            }
          })
        });
        if (!res.ok) continue;
        const data = (await res.json()) as Record<string, any>;
        const rawText = extractGeminiResponseText(data);
        const parsed = extractFirstJsonObject(rawText);
        const transcript = typeof parsed?.transcript === 'string' ? parsed.transcript.trim() : '';
        if (parsed?.intelligible === false || transcript.length < 2) {
          return {
            ok: false,
            status: 422,
            code: 'AUDIO_UNINTELLIGIBLE',
            message: 'No escuchamos voz clara en el audio. Habla cerca del micrófono o escribe tu pedido.'
          };
        }
        return {
          ok: true,
          transcript: transcript.slice(0, 400),
          provider: 'GEMINI_AUDIO',
          mime_type: mimeType,
          bytes: buf.length
        };
      } catch {
        /* intentar siguiente modelo */
      }
    }
  }

  if (openaiKey) {
    try {
      const extMap: Record<string, string> = {
        'audio/webm': 'webm',
        'audio/ogg': 'ogg',
        'audio/mp4': 'm4a',
        'audio/mpeg': 'mp3',
        'audio/wav': 'wav',
        'audio/aac': 'aac',
        'audio/flac': 'flac'
      };
      const ext = extMap[mimeType] || 'webm';
      const baseUrl = (process.env.OPENAI_BASE_URL || 'https://api.openai.com/v1').replace(/\/+$/, '');
      const form = new FormData();
      form.append('file', new Blob([new Uint8Array(buf)], { type: mimeType }), `voice.${ext}`);
      form.append('model', 'whisper-1');
      form.append('language', 'es');
      const res = await fetch(`${baseUrl}/audio/transcriptions`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${openaiKey}` },
        signal: AbortSignal.timeout(16_000),
        body: form
      });
      if (res.ok) {
        const data = (await res.json()) as { text?: string };
        const transcript = String(data?.text || '').trim();
        if (transcript.length >= 2) {
          return {
            ok: true,
            transcript: transcript.slice(0, 400),
            provider: 'OPENAI_WHISPER',
            mime_type: mimeType,
            bytes: buf.length
          };
        }
      }
    } catch {
      /* continuar */
    }
  }

  // Modo de pruebas automatizadas offline (sin llaves externas en entorno CI/test)
  if (process.env.NODE_ENV === 'test') {
    const hintText =
      typeof params.testTranscriptHint === 'string' && params.testTranscriptHint.trim().length >= 2
        ? params.testTranscriptHint.trim().slice(0, 280)
        : 'Hola agente, ¿qué productos tienes disponibles hoy dentro de mi presupuesto?';
    return {
      ok: true,
      transcript: hintText,
      provider: 'TEST_AUDIO',
      mime_type: mimeType,
      bytes: buf.length
    };
  }

  return {
    ok: false,
    status: 503,
    code: 'VOICE_TRANSCRIPTION_UNAVAILABLE',
    message: 'El motor de transcripción de voz está ocupado en este instante. Intenta de nuevo o envía tu mensaje por texto.'
  };
}

export const ROCKI_AI_DISCLOSURE_RE =
  /\b(inteligencia artificial|asistente de ia|agente de ia|soy una ia)\b/i;

/**
 * Garantiza por diseño y cumplimiento normativo (Ley N.° 31814 / Transparencia IA)
 * que Rocki SIEMPRE avise explícitamente en el primer mensaje que el usuario habla con una Inteligencia Artificial (IA).
 */
export function ensureRockiFirstMessageAiDisclosure(reply: string, isFirstAgentTurn: boolean): string {
  const trimmed = reply.trim();
  if (!isFirstAgentTurn || !trimmed) return trimmed;
  if (ROCKI_AI_DISCLOSURE_RE.test(trimmed) && /\brocki\b/i.test(trimmed)) {
    return trimmed;
  }
  const greetMatch = trimmed.match(/^(¡?Hola(?:\s+[^!.,:\n]{1,30})?[!.,:])\s*/i);
  if (greetMatch) {
    const rest = trimmed
      .slice(greetMatch[0].length)
      .replace(/^Soy\s+(?:tu\s+)?(?:Rocki[,\s]+)?Agente\s+de\s+Compras\s+Kuota[.,!\s]*/i, '');
    return `${greetMatch[1]} Soy Rocki, una Inteligencia Artificial (IA) y tu asistente de compras en Kuota. ${rest}`.trim();
  }
  return `Hola, soy Rocki, una Inteligencia Artificial (IA) de Kuota. ${trimmed}`;
}

interface CatalogItemCandidate {
  merchant_id: string;
  store_slug: string;
  store_name: string;
  store_category: string;
  store_district: string | null;
  ruc_verified: boolean;
  product_id: string;
  product_name: string;
  description: string;
  category: string;
  price_cents: number;
  available_stock: number | null;
  shipping_cents: number;
  delivery_type: DeliveryType;
  eta_text: string;
  semantic_score: number;
}

function detectConversationalIntent(text: string): {
  isPureGreetingOrHelp: boolean;
  isBudgetQuestion: boolean;
  isStoreListQuestion: boolean;
  requestedQty: number;
  maxPriceFilterCents: number | null;
} {
  const norm = text
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .trim();

  const qtyMatch = norm.match(/\b([1-9])\s+(?:unidades?|pares?|packs?|cajas?|botellas?|sacos?|[a-z]{3,})\b/);
  const requestedQty = qtyMatch ? Math.min(10, Math.max(1, Number(qtyMatch[1]))) : 1;

  const priceFilterMatch = norm.match(/(?:menos de|maximo|hasta|por|con)\s*(?:s\/\.?\s*)?(\d{2,4})(?:\s*soles|\s*lucas)?/);
  const maxPriceFilterCents = priceFilterMatch ? Number(priceFilterMatch[1]) * 100 : null;

  const asksProducts = /\b(que productos|que opciones|que tienes|recomiendame|quiero|busco|necesito|cotiza)\b/.test(norm);
  const isBudgetQuestion =
    !asksProducts &&
    /\b(cuanto(?:\s+\w+)?\s+me\s+queda|cuanto\s+(?:cupo|presupuesto|saldo|limite)|mi\s+presupuesto|mis\s+limites|mi\s+cupo|cuanto\s+puedo\s+gastar|tope\s+mensual|saldo\s+disponible)\b/.test(
      norm
    );
  const isStoreListQuestion =
    /\b(que tiendas|que comercios|cuales tiendas|tiendas disponibles|comercios abiertos|donde puedo comprar|lista de tiendas)\b/.test(
      norm
    );
  const isPureGreetingOrHelp =
    /^(hola+|buenas?(?:\s+tardes|\s+noches|\s+dias)?|hey|ola|ayuda|como funcionas?|que haces|que puedes hacer)[?!.\s]*$/.test(
      norm
    );

  return {
    isPureGreetingOrHelp,
    isBudgetQuestion,
    isStoreListQuestion,
    requestedQty,
    maxPriceFilterCents
  };
}

async function callBuyerAgentLlm(params: {
  buyerFirstName: string;
  userText: string;
  channel: string;
  district: string;
  preferredStoreName: string | null;
  maxAllowedCents: number;
  remainingMonthCents: number;
  perOrderMaxCents: number;
  preferencesSummary: string;
  recentHistory: Array<{ sender: string; body: string }>;
  activeStoresSummary: string;
  catalogCandidates: CatalogItemCandidate[];
}): Promise<{
  provider: 'GEMINI_AGENT' | 'OPENAI_AGENT';
  intent: BuyerShoppingAgentResult['intent'];
  reply: string;
  selected_proposals: Array<{
    store_slug: string;
    items: Array<{ product_id: string; qty: number }>;
    reasoning: string;
  }>;
  suggested_replies: string[];
} | null> {
  const geminiKey = (process.env.GEMINI_API_KEY || '').trim();
  const openaiKey = (process.env.OPENAI_API_KEY || '').trim();
  if (!geminiKey && !openaiKey) return null;

  const catalogBlock = params.catalogCandidates.length
    ? params.catalogCandidates
        .slice(0, 28)
        .map(
          (c) =>
            `- product_id="${c.product_id}" | store_slug="${c.store_slug}" | tienda="${c.store_name}" (${c.store_district || 'Lima'}) | producto="${c.product_name}" | cat="${c.category}" | precio=S/${(c.price_cents / 100).toFixed(2)} | envio=S/${(c.shipping_cents / 100).toFixed(2)} (${c.eta_text}) | stock=${c.available_stock ?? 'disponible'} | desc="${c.description.slice(0, 90)}"`
        )
        .join('\n')
    : '(Sin productos coincidentes actualmente en catálogo)';

  const historyBlock = params.recentHistory.length
    ? params.recentHistory
        .slice(-8)
        .map((m) => `${m.sender === 'BUYER' ? 'Comprador' : 'Agente'}: ${m.body.slice(0, 240)}`)
        .join('\n')
    : '(Inicio de conversación)';

  const isFirstTurn = !params.recentHistory.some((m) => m.sender === 'AGENT');
  const systemPrompt = `Eres **Rocki, el Agente Personal de Compras de Inteligencia Artificial (IA) de Kuota** en Perú (Agentic Commerce con 360 Pay · Modo A cero custodia).
Atiendes a ${params.buyerFirstName} por ${params.channel === 'VOICE' ? 'nota de voz recién transcrita' : 'chat en la app'}.
${isFirstTurn ? 'REGLA LEGAL OBLIGATORIA DE PRIMER MENSAJE (Ley N.° 31814): Este es tu PRIMER mensaje con el usuario; inicia SIEMPRE avisando explícitamente que eres Rocki, una Inteligencia Artificial (IA) de Kuota.' : ''}

CONTEXTO FINANCIERO Y REGLAS DURAS:
- Tope máximo disponible para su siguiente orden (incluyendo envío): **${formatSoles(params.maxAllowedCents)}** (Tope por compra: ${formatSoles(params.perOrderMaxCents)}, Cupo mensual restante: ${formatSoles(params.remainingMonthCents)}).
- CERO CUSTODIA: Kuota no recarga saldo; cuando el usuario elige una propuesta tuya, la app genera un código/QR oficial **360 Pay** para que él mismo lo apruebe en su banco, Yape o Plin con boleta electrónica.
- Preferencias del comprador: ${params.preferencesSummary}
${params.district ? `- Distrito indicado para entrega: ${params.district}` : ''}
${params.preferredStoreName ? `- Comercio seleccionado por el usuario: ${params.preferredStoreName}` : ''}

COMERCIOS ACTIVOS EN LA RED KUOTA COMMERCE:
${params.activeStoresSummary || 'No hay tiendas activas en este instante.'}

PRODUCTOS REALES EN STOCK DISPONIBLES AHORA:
${catalogBlock}

HISTORIAL RECIENTE:
${historyBlock}

INSTRUCCIONES DE COMPORTAMIENTO INTELIGENTE:
1. Sé cálido, ágil, natural y muy útil en español peruano (tutea con respeto, conciso de 2 a 4 oraciones claras, sin sonar robótico).
2. Si el comprador saluda, pregunta qué tiendas hay, qué recomiendas o cuánto cupo le queda, respóndele conversacionalmente mencionando las tiendas/productos reales disponibles y su cupo actual. Si pide recomendaciones generales (ej. "¿qué hay para tomar / vestir / regalar?"), PUEDES proponer hasta 3 opciones reales de \`PRODUCTOS REALES EN STOCK\` que encajen dentro de ${formatSoles(params.maxAllowedCents)}.
3. Si el comprador pide uno o varios productos concretos (ej. "quiero 2 cafés" o "una casaca y un polo"):
   - Arma de **1 a 3 propuestas** en \`selected_proposals\` usando ÚNICAMENTE \`product_id\` y \`store_slug\` exactos de la lista \`PRODUCTOS REALES EN STOCK\`.
   - Cada propuesta pertenece a un solo \`store_slug\` (pero puede incluir varios \`items\` de esa misma tienda si pidió varios artículos).
   - La suma \`(precio * qty) + envio\` de cada propuesta NO debe superar **${formatSoles(params.maxAllowedCents)}**. Si todos los productos que coinciden superan ese tope, devuelve \`selected_proposals: []\`, \`intent: "OVER_BUDGET"\`, menciona el producto real encontrado y su precio con envío, y sugiere ajustar su límite con PIN en la pestaña «Límites» o elegir una alternativa más económica.
   - Si no existe en la lista ningún producto relacionado a lo que pidió, NUNCA inventes IDs ni productos falsos: dilo con transparencia y menciona qué categorías/productos reales sí están disponibles hoy en las tiendas activas.
4. Incluye siempre de 2 a 3 \`suggested_replies\` cortos (máx. 34 caracteres cada uno) relevantes al siguiente paso natural de la conversación.

Devuelve ÚNICAMENTE un objeto JSON válido con esta forma exacta:
{
  "intent": "PROPOSE_PRODUCTS",
  "reply": "Tu respuesta conversacional clara para el comprador",
  "selected_proposals": [
    {
      "store_slug": "slug-exacto",
      "items": [{ "product_id": "id-exacto", "qty": 1 }],
      "reasoning": "Por qué elegiste esta opción (precio, stock, envío y ajuste a sus gustos)"
    }
  ],
  "suggested_replies": ["Ver otras opciones", "¿Cuánto demora el envío?", "Tiendas disponibles"]
}`;

  const userTurn = `Mensaje actual del comprador: "${params.userText}"`;

  if (geminiKey) {
    const models = ['gemini-2.5-flash', 'gemini-2.0-flash'];
    for (const model of models) {
      try {
        const supportsThinking = model.startsWith('gemini-2.5');
        const url = `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${encodeURIComponent(geminiKey)}`;
        const res = await fetch(url, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          signal: AbortSignal.timeout(13_500),
          body: JSON.stringify({
            systemInstruction: { parts: [{ text: systemPrompt }] },
            contents: [{ role: 'user', parts: [{ text: userTurn }] }],
            generationConfig: {
              temperature: 0.25,
              responseMimeType: 'application/json',
              maxOutputTokens: 900,
              ...(supportsThinking ? { thinkingConfig: { thinkingBudget: 0 } } : {})
            }
          })
        });
        if (!res.ok) continue;
        const data = (await res.json()) as Record<string, any>;
        const rawText = extractGeminiResponseText(data);
        const parsed = extractFirstJsonObject(rawText);
        if (parsed && typeof parsed.reply === 'string' && parsed.reply.trim().length >= 5) {
          return {
            provider: 'GEMINI_AGENT',
            intent: (['PROPOSE_PRODUCTS', 'STORE_DISCOVERY', 'BUDGET_INFO', 'CLARIFY', 'OVER_BUDGET'].includes(parsed.intent)
              ? parsed.intent
              : 'CLARIFY') as BuyerShoppingAgentResult['intent'],
            reply: parsed.reply.trim().slice(0, 750),
            selected_proposals: Array.isArray(parsed.selected_proposals) ? parsed.selected_proposals.slice(0, 3) : [],
            suggested_replies: Array.isArray(parsed.suggested_replies)
              ? parsed.suggested_replies
                  .map((s: unknown) => String(s || '').trim().slice(0, 42))
                  .filter(Boolean)
                  .slice(0, 4)
              : []
          };
        }
      } catch {
        /* siguiente modelo */
      }
    }
  }

  if (openaiKey) {
    try {
      const baseUrl = (process.env.OPENAI_BASE_URL || 'https://api.openai.com/v1').replace(/\/+$/, '');
      const model = (process.env.OPENAI_MODEL || 'gpt-4o-mini').trim();
      const res = await fetch(`${baseUrl}/chat/completions`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${openaiKey}` },
        signal: AbortSignal.timeout(13_500),
        body: JSON.stringify({
          model,
          temperature: 0.25,
          response_format: { type: 'json_object' },
          messages: [
            { role: 'system', content: systemPrompt },
            { role: 'user', content: userTurn }
          ]
        })
      });
      if (res.ok) {
        const data = (await res.json()) as Record<string, any>;
        const rawText = String(data?.choices?.[0]?.message?.content || '').trim();
        const parsed = extractFirstJsonObject(rawText);
        if (parsed && typeof parsed.reply === 'string' && parsed.reply.trim().length >= 5) {
          return {
            provider: 'OPENAI_AGENT',
            intent: (['PROPOSE_PRODUCTS', 'STORE_DISCOVERY', 'BUDGET_INFO', 'CLARIFY', 'OVER_BUDGET'].includes(parsed.intent)
              ? parsed.intent
              : 'CLARIFY') as BuyerShoppingAgentResult['intent'],
            reply: parsed.reply.trim().slice(0, 750),
            selected_proposals: Array.isArray(parsed.selected_proposals) ? parsed.selected_proposals.slice(0, 3) : [],
            suggested_replies: Array.isArray(parsed.suggested_replies)
              ? parsed.suggested_replies
                  .map((s: unknown) => String(s || '').trim().slice(0, 42))
                  .filter(Boolean)
                  .slice(0, 4)
              : []
          };
        }
      }
    } catch {
      /* fallback conversacional semántico */
    }
  }

  return null;
}

export async function runBuyerShoppingAgent(params: {
  buyer: { id: string; full_name: string; phone: string; preferences_json: string | null };
  budget: BuyerSpendState;
  text: string;
  channel: 'APP' | 'VOICE' | 'WHATSAPP';
  district?: string;
  preferredStoreSlug?: string;
}): Promise<BuyerShoppingAgentResult> {
  const { buyer, budget, channel } = params;
  const text = params.text.trim().slice(0, 400);
  const district = (params.district || '').trim().slice(0, 80);
  const preferredStoreSlug = (params.preferredStoreSlug || '').trim().toLowerCase();

  const ts = nowIso();
  const groupId = randomId('pg', 8);

  // Cargar historial reciente antes de insertar el turno actual para contexto multi-turno limpio
  const recentHistory = (
    (await db
      .prepare('SELECT sender, body FROM buyer_agent_messages WHERE buyer_id = ? ORDER BY created_at DESC LIMIT 10')
      .all(buyer.id)) as Array<{ sender: string; body: string }>
  ).reverse();

  await db
    .prepare(
      "INSERT INTO buyer_agent_messages (id, buyer_id, sender, channel, body, proposal_group_id, created_at) VALUES (?, ?, 'BUYER', ?, ?, ?, ?)"
    )
    .run(randomId('bm', 8), buyer.id, channel, text, groupId, ts);

  let prefs: Record<string, any> = {};
  try {
    prefs = JSON.parse(buyer.preferences_json || '{}');
  } catch {
    prefs = {};
  }

  const vetoedMerchants = new Set(
    budget.learned_preferences.filter((lp) => lp.kind === 'VETOED_STORE' && lp.merchant_id).map((lp) => String(lp.merchant_id))
  );
  const favoriteMerchants = new Set(
    budget.learned_preferences.filter((lp) => lp.kind === 'FAVORITE_STORE' && lp.merchant_id).map((lp) => String(lp.merchant_id))
  );

  const stores = (await db
    .prepare(
      `SELECT ms.merchant_id, ms.slug, ms.title, ms.tagline, mp.category, mp.zone, mp.district, mp.ruc_verified
       FROM merchant_stores ms
       JOIN merchant_profiles mp ON mp.id = ms.merchant_id
       WHERE (ms.status = 'LIVE' OR (ms.active = TRUE AND ms.status <> 'PAUSED'))
         AND COALESCE(ms.agents_mode, CASE WHEN ms.accept_ai_agents THEN 'ALL' ELSE 'NONE' END) IN ('ALL', 'KUOTA_ONLY')`
    )
    .all()) as Array<Record<string, any>>;

  const eligibleStores = stores.filter((st) => {
    if (vetoedMerchants.has(String(st.merchant_id))) return false;
    if (preferredStoreSlug && String(st.slug).toLowerCase() !== preferredStoreSlug) return false;
    return true;
  });
  const storeById = new Map(eligibleStores.map((st) => [String(st.merchant_id), st]));
  const storeBySlug = new Map(eligibleStores.map((st) => [String(st.slug).toLowerCase(), st]));

  const convSignals = detectConversationalIntent(text);
  const maxAllowed = budget.effective_max_next_order_cents;

  // Si es seguimiento corto (ej. "y más barato?", "dame 2", "qué más tienen?"), enriquecer búsqueda semántica con el último pedido del usuario
  const lastBuyerTurn = [...recentHistory].reverse().find((h) => h.sender === 'BUYER')?.body || '';
  const searchQuery =
    text.split(/\s+/).length <= 4 && lastBuyerTurn && !convSignals.isPureGreetingOrHelp
      ? `${text} ${lastBuyerTurn}`.slice(0, 240)
      : text;

  const deliveryCache = new Map<string, { shippingCents: number; deliveryType: DeliveryType; etaText: string }>();
  const getDeliveryFor = async (merchantId: string) => {
    const hit = deliveryCache.get(merchantId);
    if (hit) return hit;
    const methods = (await ensureDefaultDeliveryMethods(merchantId)).filter((m) => m.active);
    const preferredDelivery =
      methods.find((m) => m.type === 'LOCAL') || methods.find((m) => m.type === 'PICKUP') || methods[0];
    const info = {
      shippingCents: Number(preferredDelivery?.fee_cents || 0),
      deliveryType: (preferredDelivery?.type || 'PICKUP') as DeliveryType,
      etaText: preferredDelivery?.eta_text || 'Hoy (2 a 4 h)'
    };
    deliveryCache.set(merchantId, info);
    return info;
  };

  // 1) Búsqueda semántica vectorial híbrida
  const sem = eligibleStores.length
    ? await hybridSemanticCatalogSearch({
        merchantIds: eligibleStores.map((st) => String(st.merchant_id)),
        query: searchQuery,
        inStockOnly: true,
        forAgent: true,
        limit: 36
      })
    : { mode: 'hybrid_vector', query_concepts: [], items: [] };

  const candidateMap = new Map<string, CatalogItemCandidate>();

  for (const p of sem.items) {
    const st = storeById.get(String(p.merchant_id));
    if (!st) continue;
    const deliv = await getDeliveryFor(String(p.merchant_id));
    candidateMap.set(p.product_id, {
      merchant_id: String(st.merchant_id),
      store_slug: String(st.slug),
      store_name: String(st.title),
      store_category: String(st.category || 'General'),
      store_district: st.district ? String(st.district) : st.zone ? String(st.zone) : null,
      ruc_verified: Boolean(st.ruc_verified),
      product_id: p.product_id,
      product_name: p.name,
      description: p.description || '',
      category: p.category || 'General',
      price_cents: Number(p.price_cents),
      available_stock: p.available_stock,
      shipping_cents: deliv.shippingCents,
      delivery_type: deliv.deliveryType,
      eta_text: deliv.etaText,
      semantic_score: Number(p.semantic_score || 0.5)
    });
  }

  // 2) Snapshot de inventario activo si la consulta es conversacional/exploratoria o devolvió pocos ítems
  if (candidateMap.size < 10 && eligibleStores.length > 0) {
    for (const st of eligibleStores.slice(0, 8)) {
      const cat = await getEnrichedStoreCatalog(String(st.merchant_id), { onlyVisible: true, forAgent: true });
      const deliv = await getDeliveryFor(String(st.merchant_id));
      for (const p of cat.slice(0, 6)) {
        if (p.available_stock !== null && p.available_stock <= 0) continue;
        if (candidateMap.has(p.product_id)) continue;
        candidateMap.set(p.product_id, {
          merchant_id: String(st.merchant_id),
          store_slug: String(st.slug),
          store_name: String(st.title),
          store_category: String(st.category || 'General'),
          store_district: st.district ? String(st.district) : st.zone ? String(st.zone) : null,
          ruc_verified: Boolean(st.ruc_verified),
          product_id: p.product_id,
          product_name: p.name,
          description: p.description || '',
          category: p.category || 'General',
          price_cents: Number(p.price_cents),
          available_stock: p.available_stock,
          shipping_cents: deliv.shippingCents,
          delivery_type: deliv.deliveryType,
          eta_text: deliv.etaText,
          semantic_score: 0.12
        });
      }
    }
  }

  const allCandidates = Array.from(candidateMap.values());
  const activeStoresSummary = eligibleStores
    .slice(0, 12)
    .map(
      (st) =>
        `• ${st.title} (slug: ${st.slug}, rubro: ${st.category || 'Comercio'}, zona: ${st.district || st.zone || 'Lima'}${st.tagline ? `, "${String(st.tagline).slice(0, 60)}"` : ''})`
    )
    .join('\n');

  const preferencesSummary = [
    Array.isArray(prefs.categories) && prefs.categories.length ? `Rubros favoritos: ${prefs.categories.join(', ')}` : '',
    prefs.brands_or_tastes ? `Gustos/marcas: ${prefs.brands_or_tastes}` : '',
    prefs.restrictions ? `Restricciones: ${prefs.restrictions}` : ''
  ]
    .filter(Boolean)
    .join(' · ') || 'Sin restricciones específicas';

  const preferredStoreRow = preferredStoreSlug ? storeBySlug.get(preferredStoreSlug) : null;
  const buyerFirstName = (buyer.full_name || 'amigo').trim().split(/\s+/)[0] || 'amigo';

  // Llamar al cerebro LLM Agentic (Gemini 2.5 Flash -> Gemini 2.0 Flash -> OpenAI)
  const llmPlan = await callBuyerAgentLlm({
    buyerFirstName,
    userText: text,
    channel,
    district,
    preferredStoreName: preferredStoreRow ? String(preferredStoreRow.title) : null,
    maxAllowedCents: maxAllowed,
    remainingMonthCents: budget.remaining_month_cents,
    perOrderMaxCents: budget.per_order_max_cents,
    preferencesSummary,
    recentHistory,
    activeStoresSummary,
    catalogCandidates: allCandidates
  });

  const expiresAt = addMinutes(new Date(), 30).toISOString();
  const savedProposals: BuyerAgentProposalOut[] = [];

  const persistVerifiedProposal = async (opts: {
    storeSlug: string;
    rawItems: Array<{ product_id: string; qty: number }>;
    reasoning: string;
  }): Promise<boolean> => {
    const cleanItems: Array<{ product_id: string; name: string; price_cents: number; qty: number }> = [];
    let storeRow: Record<string, any> | undefined;
    let shippingCents = 0;
    let deliveryType: DeliveryType = 'LOCAL';
    let etaText = 'Hoy (2 a 4 h)';

    for (const ri of opts.rawItems.slice(0, 6)) {
      const cand = candidateMap.get(String(ri.product_id || ''));
      if (!cand) continue;
      if (opts.storeSlug && cand.store_slug.toLowerCase() !== opts.storeSlug.toLowerCase() && storeRow) continue;
      const qty = Math.min(10, Math.max(1, Math.round(Number(ri.qty) || 1)));
      if (cand.available_stock !== null && cand.available_stock < qty) continue;
      if (!storeRow) {
        storeRow = storeById.get(cand.merchant_id);
        shippingCents = cand.shipping_cents;
        deliveryType = cand.delivery_type;
        etaText = cand.eta_text;
      } else if (String(storeRow.merchant_id) !== cand.merchant_id) {
        continue;
      }
      cleanItems.push({
        product_id: cand.product_id,
        name: cand.product_name,
        price_cents: cand.price_cents,
        qty
      });
    }

    if (!storeRow || cleanItems.length === 0) return false;
    const subtotalCents = cleanItems.reduce((acc, it) => acc + it.price_cents * it.qty, 0);
    const totalCents = subtotalCents + shippingCents;
    if (totalCents > maxAllowed) return false;
    if (convSignals.maxPriceFilterCents && totalCents > convSignals.maxPriceFilterCents) return false;

    // Evitar propuestas duplicadas exactas en el mismo turno
    const sig = `${storeRow.slug}:${cleanItems.map((i) => `${i.product_id}x${i.qty}`).join(',')}`;
    if (savedProposals.some((sp) => `${sp.store_slug}:${sp.items.map((i) => `${i.product_id}x${i.qty}`).join(',')}` === sig)) {
      return false;
    }

    const pid = randomId('prop', 8);
    const safeReasoning =
      opts.reasoning.trim().slice(0, 280) ||
      `Stock verificado en ${storeRow.title} · ${etaText} · 360 Pay con boleta`;

    await db
      .prepare(
        `INSERT INTO buyer_agent_proposals (
           id, group_id, buyer_id, merchant_id, store_slug, store_name, items_json,
           subtotal_cents, shipping_cents, total_cents, delivery_type, eta_text,
           reasoning, status, expires_at, created_at
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'PROPOSED', ?, ?)`
      )
      .run(
        pid,
        groupId,
        buyer.id,
        String(storeRow.merchant_id),
        String(storeRow.slug),
        String(storeRow.title),
        JSON.stringify(cleanItems),
        subtotalCents,
        shippingCents,
        totalCents,
        deliveryType,
        etaText,
        safeReasoning,
        expiresAt,
        ts
      );

    savedProposals.push({
      id: pid,
      group_id: groupId,
      store_slug: String(storeRow.slug),
      store_name: String(storeRow.title),
      items: cleanItems,
      subtotal_cents: subtotalCents,
      shipping_cents: shippingCents,
      total_cents: totalCents,
      delivery_type: deliveryType,
      eta_text: etaText,
      reasoning: safeReasoning,
      status: 'PROPOSED',
      expires_at: expiresAt
    });
    return true;
  };

  if (llmPlan && llmPlan.selected_proposals.length > 0) {
    for (const sp of llmPlan.selected_proposals) {
      if (savedProposals.length >= 3) break;
      await persistVerifiedProposal({
        storeSlug: String(sp?.store_slug || ''),
        rawItems: Array.isArray(sp?.items) ? sp.items : [],
        reasoning: typeof sp?.reasoning === 'string' ? sp.reasoning : ''
      });
    }
  }

  // Respaldo determinístico de propuestas semánticas verificadas (cuando no es saludo/pregunta pura o cuando corre offline)
  const overBudgetMatches: Array<{ cand: CatalogItemCandidate; totalCents: number }> = [];
  const isPureNonProductTurn =
    convSignals.isPureGreetingOrHelp || convSignals.isBudgetQuestion || convSignals.isStoreListQuestion;

  if (savedProposals.length === 0 && !isPureNonProductTurn) {
    const semMatches = sem.items
      .map((item) => candidateMap.get(item.product_id))
      .filter((x): x is CatalogItemCandidate => Boolean(x));

    const scored: Array<{ cand: CatalogItemCandidate; score: number; reasons: string[]; totalCents: number }> = [];
    for (const c of semMatches) {
      if (c.available_stock !== null && c.available_stock < convSignals.requestedQty) continue;
      const totalCents = c.price_cents * convSignals.requestedQty + c.shipping_cents;
      if (totalCents > maxAllowed) {
        overBudgetMatches.push({ cand: c, totalCents });
        continue;
      }
      if (convSignals.maxPriceFilterCents && totalCents > convSignals.maxPriceFilterCents) continue;

      let score = c.semantic_score * 100;
      const reasons: string[] = [];
      if (sem.query_concepts.length > 0) {
        reasons.push(`Coincidencia semántica (${sem.query_concepts.slice(0, 3).join(', ')})`);
      }
      if (favoriteMerchants.has(c.merchant_id)) {
        score += 18;
        reasons.push('Comercio favorito en tus compras');
      }
      if (district && (c.store_district || '').toLowerCase().includes(district.toLowerCase())) {
        score += 12;
        reasons.push(`Entrega rápida en ${district}`);
      }
      if (c.ruc_verified) {
        score += 6;
        reasons.push('360 Pay · boleta automática');
      }
      reasons.push(`Stock verificado · ${c.eta_text}`);
      scored.push({ cand: c, score: score - totalCents / 50000, reasons, totalCents });
    }

    scored.sort((a, b) => b.score - a.score);
    for (const s of scored.slice(0, 3)) {
      await persistVerifiedProposal({
        storeSlug: s.cand.store_slug,
        rawItems: [{ product_id: s.cand.product_id, qty: convSignals.requestedQty }],
        reasoning: s.reasons.join(' · ')
      });
    }
  }

  let agentReply = llmPlan?.reply || '';
  let intent: BuyerShoppingAgentResult['intent'] = llmPlan?.intent || 'CLARIFY';
  let suggestedReplies: string[] = llmPlan?.suggested_replies || [];

  if (!agentReply) {
    if (convSignals.isBudgetQuestion) {
      intent = 'BUDGET_INFO';
      agentReply = `Hola ${buyerFirstName}, tienes ${formatSoles(budget.remaining_month_cents)} disponibles este mes y un tope de hasta ${formatSoles(maxAllowed)} para tu próxima orden (con envío incluido). Pagas directo desde tu banco o Yape con código 360 Pay sin recargar saldo.`;
      suggestedReplies = ['¿Qué tiendas hay hoy?', 'Opciones menos de S/ 50', 'Ver catálogo de comercios'];
    } else if (convSignals.isPureGreetingOrHelp || convSignals.isStoreListQuestion) {
      intent = 'STORE_DISCOVERY';
      const storeNames = Array.from(new Set(eligibleStores.map((s) => String(s.title)))).slice(0, 4);
      const uniqueProdMap = new Map<string, CatalogItemCandidate>();
      for (const p of allCandidates) {
        const key = p.product_name.toLowerCase();
        if (!uniqueProdMap.has(key)) uniqueProdMap.set(key, p);
      }
      const uniqueProds = Array.from(uniqueProdMap.values());
      const sampleProds = uniqueProds.slice(0, 3).map((p) => `${p.product_name} (${formatSoles(p.price_cents)})`);
      agentReply = storeNames.length
        ? `¡Hola ${buyerFirstName}! Soy tu Agente de Compras Kuota. Hoy tenemos ${eligibleStores.length} ${eligibleStores.length === 1 ? 'comercio activo' : 'comercios activos'} (${storeNames.join(', ')})${sampleProds.length ? `, con opciones como ${sampleProds.join(', ')}` : ''}. Cuéntame por texto o nota de voz qué te gustaría pedir dentro de tu tope de ${formatSoles(maxAllowed)}.`
        : `¡Hola ${buyerFirstName}! Soy tu Agente de Compras Kuota. Tu cupo disponible por orden es de ${formatSoles(maxAllowed)}. En este momento no hay comercios abiertos, pero apenas publiquen stock podré cotizarte al instante.`;
      suggestedReplies = uniqueProds.slice(0, 2).map((p) => `Quiero ${p.product_name.slice(0, 24)}`);
      suggestedReplies.push('¿Cuánto cupo me queda?');
    } else if (savedProposals.length > 0) {
      intent = 'PROPOSE_PRODUCTS';
      const first = savedProposals[0]!;
      agentReply = `¡Listo, ${buyerFirstName}! Encontré ${savedProposals.length} ${savedProposals.length === 1 ? 'opción verificada' : 'opciones verificadas'} dentro de tu tope disponible (${formatSoles(maxAllowed)}), empezando por ${first.items.map((i) => `${i.qty}x ${i.name}`).join(' + ')} en ${first.store_name} por ${formatSoles(first.total_cents)}. Elige la que prefieras para generar tu código QR 360 Pay:`;
      suggestedReplies = ['¿Tienen algo más económico?', '¿Qué otras tiendas hay?', '¿Cuánto cupo me queda?'];
    } else if (overBudgetMatches.length > 0) {
      intent = 'OVER_BUDGET';
      const cheapest = overBudgetMatches.sort((a, b) => a.totalCents - b.totalCents)[0]!;
      agentReply = `Encontré «${cheapest.cand.product_name}» en ${cheapest.cand.store_name} a ${formatSoles(cheapest.totalCents)} (incluyendo envío), pero supera tu tope disponible de ${formatSoles(maxAllowed)}. Por tu seguridad nunca excedo tus límites: puedes ampliarlo con tu PIN en «Límites» o pedirme una alternativa más económica.`;
      suggestedReplies = ['Alternativas dentro de mi tope', '¿Cuánto cupo me queda?', 'Ver tiendas abiertas'];
    } else {
      intent = 'CLARIFY';
      const hints = allCandidates.slice(0, 3).map((c) => `${c.product_name} (${formatSoles(c.price_cents)} en ${c.store_name})`);
      agentReply = hints.length
        ? `No encontré una coincidencia exacta para «${text.slice(0, 48)}» ahora mismo, y nunca genero cobros de otro artículo sin tu visto bueno. Hoy sí tengo disponibles en stock: ${hints.join(', ')}. ¿Te gustaría cotizar alguno de ellos?`
        : 'No encontré productos disponibles que coincidan en las tiendas Kuota abiertas ahora. Dime si deseas buscar otra categoría o marca.';
      suggestedReplies = allCandidates.slice(0, 2).map((c) => `Cotizar ${c.product_name.slice(0, 22)}`);
      suggestedReplies.push('¿Qué tiendas hay?');
    }
  } else if (savedProposals.length > 0) {
    intent = 'PROPOSE_PRODUCTS';
  }

  suggestedReplies = Array.from(new Set(suggestedReplies.filter(Boolean))).slice(0, 4);
  if (suggestedReplies.length === 0) {
    suggestedReplies =
      savedProposals.length > 0
        ? ['¿Hay opción más económica?', '¿Qué otras tiendas hay?']
        : ['¿Qué tiendas hay disponibles?', '¿Cuánto cupo me queda?'];
  }

  const isFirstAgentTurn = !recentHistory.some((m) => m.sender === 'AGENT');
  agentReply = ensureRockiFirstMessageAiDisclosure(agentReply, isFirstAgentTurn);

  await db
    .prepare(
      "INSERT INTO buyer_agent_messages (id, buyer_id, sender, channel, body, proposal_group_id, created_at) VALUES (?, ?, 'AGENT', ?, ?, ?, ?)"
    )
    .run(randomId('bm', 8), buyer.id, channel, agentReply, groupId, nowIso());

  return {
    group_id: groupId,
    reply: agentReply,
    intent,
    ai_provider: llmPlan?.provider || 'SEMANTIC_CONVERSATIONAL',
    proposals: savedProposals,
    suggested_replies: suggestedReplies,
    budget_remaining_cents: budget.remaining_month_cents,
    per_order_max_cents: budget.per_order_max_cents
  };
}
