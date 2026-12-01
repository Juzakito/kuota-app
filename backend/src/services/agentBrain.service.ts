// Cerebro IA generativa + Motor de Horarios (America/Lima) + Escudo Personales vs. Clientes
// para el Agente de Ventas por WhatsApp de Kuota (OpenWA + Meta Cloud API).
// Soporta Google Gemini (GEMINI_API_KEY o llave propia del comercio), OpenAI-compatible (OPENAI_API_KEY)
// y motor inteligente local (SMART_LOCAL) como respaldo determinista sin dependencias externas.
import { decryptSecret } from '../security/crypto.js';
import { formatSoles } from '../security/time.js';
import type { WhatsAppReplyButton } from '../integrations/messaging.js';

export interface BusinessHoursConfig {
  tz: string;
  days: number[]; // 0 = Domingo, 1 = Lunes ... 6 = Sábado
  start: string; // "08:00"
  end: string; // "20:00"
}

export interface BusinessHoursEval {
  enabled: boolean;
  isOpen: boolean;
  mode: 'AUTO_REPLY' | 'AWAY_MESSAGE' | 'SILENT';
  currentLimaDay: number;
  currentLimaTime: string;
  awayMessage: string;
}

export interface ContactPolicyEval {
  allow: boolean;
  contactType: 'CUSTOMER' | 'PERSONAL';
  reason:
    | 'ALLOWED'
    | 'EXISTING_CUSTOMER'
    | 'COMMERCIAL_INTENT'
    | 'EXCLUDED_LIST'
    | 'NOT_IN_ALLOWLIST'
    | 'PERSONAL_CHAT_FILTERED';
}

export interface AgentCatalogItem {
  product_id: string;
  name: string;
  price_cents: number;
  available_stock: number | null;
  category?: string | null;
  description?: string | null;
  photos?: string[];
}

export interface AgentBrainInput {
  cfg: Record<string, any>;
  merchant: Record<string, any>;
  customerName: string;
  text: string;
  buttonReplyId?: string;
  catalog: AgentCatalogItem[];
  storeUrl: string | null;
  deliverySummary: string | null;
  history: Array<{ sender: string; body: string }>;
  isAfterHoursNote?: boolean;
  forceDeterministic?: boolean;
}

export interface AgentBrainDecision {
  engine: 'GEMINI' | 'OPENAI' | 'SMART_LOCAL';
  intent: 'GREETING' | 'CATALOG' | 'PRODUCT_INFO' | 'ORDER' | 'FAQ' | 'HANDOFF' | 'PERSONAL' | 'OTHER';
  reply: string | null;
  productId: string | null;
  qty: number;
  shouldCreateOrder: boolean;
  shouldSendPhoto: boolean;
  isPersonal: boolean;
  buttons: WhatsAppReplyButton[];
}

const DEFAULT_HOURS: BusinessHoursConfig = {
  tz: 'America/Lima',
  days: [1, 2, 3, 4, 5, 6],
  start: '08:00',
  end: '20:00'
};

const stripAccents = (s: string) =>
  s
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase();

const cleanPhone9 = (v: unknown) => String(v ?? '').replace(/\D/g, '').replace(/^51(?=\d{9}$)/, '');

export function parsePhoneList(raw: unknown): string[] {
  let arr: unknown[] = [];
  if (Array.isArray(raw)) {
    arr = raw;
  } else if (typeof raw === 'string' && raw.trim()) {
    try {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) arr = parsed;
      else arr = raw.split(/[\n,;]+/);
    } catch {
      arr = raw.split(/[\n,;]+/);
    }
  }
  const out = new Set<string>();
  for (const item of arr) {
    const p = cleanPhone9(item);
    if (p.length === 9 && p.startsWith('9')) out.add(p);
  }
  return Array.from(out).slice(0, 200);
}

export function parseKeywordList(raw: unknown): string[] {
  let arr: unknown[] = [];
  if (Array.isArray(raw)) arr = raw;
  else if (typeof raw === 'string' && raw.trim()) {
    try {
      const parsed = JSON.parse(raw);
      arr = Array.isArray(parsed) ? parsed : raw.split(/[\n,;]+/);
    } catch {
      arr = raw.split(/[\n,;]+/);
    }
  }
  return Array.from(
    new Set(
      arr
        .map((x) => String(x ?? '').trim().slice(0, 40))
        .filter((x) => x.length >= 2)
    )
  ).slice(0, 40);
}

export function parseBusinessHours(raw: unknown): BusinessHoursConfig {
  if (raw && typeof raw === 'object' && !Array.isArray(raw)) {
    const o = raw as Record<string, any>;
    return normalizeHours(o);
  }
  if (typeof raw === 'string' && raw.trim()) {
    try {
      return normalizeHours(JSON.parse(raw));
    } catch {
      return { ...DEFAULT_HOURS };
    }
  }
  return { ...DEFAULT_HOURS };
}

function normalizeHours(o: Record<string, any>): BusinessHoursConfig {
  const days = Array.isArray(o.days)
    ? Array.from(new Set(o.days.map((d: any) => Number(d)).filter((d: number) => Number.isInteger(d) && d >= 0 && d <= 6))).sort()
    : [...DEFAULT_HOURS.days];
  const validTime = (t: unknown, fb: string) => (typeof t === 'string' && /^\d{2}:\d{2}$/.test(t.trim()) ? t.trim() : fb);
  return {
    tz: typeof o.tz === 'string' && o.tz.trim() ? o.tz.trim() : 'America/Lima',
    days: days.length ? days : [...DEFAULT_HOURS.days],
    start: validTime(o.start, DEFAULT_HOURS.start),
    end: validTime(o.end, DEFAULT_HOURS.end)
  };
}

const WEEKDAY_MAP: Record<string, number> = { Sun: 0, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6 };

/** Evalúa si el comercio está dentro de su horario de atención en hora oficial de Lima (UTC-5). */
export function evaluateBusinessHours(cfg: Record<string, any>, now = new Date()): BusinessHoursEval {
  const enabled = Boolean(cfg?.business_hours_enabled);
  const modeRaw = String(cfg?.after_hours_mode || 'AWAY_MESSAGE').toUpperCase();
  const mode = (['AUTO_REPLY', 'AWAY_MESSAGE', 'SILENT'].includes(modeRaw) ? modeRaw : 'AWAY_MESSAGE') as
    | 'AUTO_REPLY'
    | 'AWAY_MESSAGE'
    | 'SILENT';
  const hours = parseBusinessHours(cfg?.business_hours_json);

  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: hours.tz || 'America/Lima',
    weekday: 'short',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false
  }).formatToParts(now);

  const weekdayStr = parts.find((p) => p.type === 'weekday')?.value || 'Mon';
  const hh = parts.find((p) => p.type === 'hour')?.value || '12';
  const mm = parts.find((p) => p.type === 'minute')?.value || '00';
  const currentDay = WEEKDAY_MAP[weekdayStr] ?? 1;
  const normalizedHour = hh === '24' ? '00' : hh;
  const currentTime = `${normalizedHour}:${mm}`;

  let isOpen = true;
  if (enabled) {
    const dayMatches = hours.days.includes(currentDay);
    if (!dayMatches) {
      isOpen = false;
    } else if (hours.start <= hours.end) {
      isOpen = currentTime >= hours.start && currentTime <= hours.end;
    } else {
      // Turno nocturno que cruza medianoche (ej. 18:00 a 02:00)
      isOpen = currentTime >= hours.start || currentTime <= hours.end;
    }
  }

  const defaultAway = `Gracias por escribirnos 🙌 En este momento estamos fuera de nuestro horario de atención (${cfg?.schedule_text || `${hours.start} a ${hours.end}`}). Déjanos tu consulta o compra directo en nuestra tienda online y te atendemos a primera hora.`;
  const awayMessage =
    typeof cfg?.after_hours_message === 'string' && cfg.after_hours_message.trim()
      ? cfg.after_hours_message.trim()
      : defaultAway;

  return {
    enabled,
    isOpen,
    mode,
    currentLimaDay: currentDay,
    currentLimaTime: currentTime,
    awayMessage
  };
}

const PERSONAL_CHAT_RE =
  /\b(mama|papa|amor|mi vida|bebe|bb|almuerzo|almorzamos|cena|cenamos|ya llegue|donde estas|llamame|causa|bro|hermano|hermana|prima|primo|tio|tia|abuel[oa]|llaves|desayuno|jajaj+|jijij+|xd+)\b/i;

const SHORT_NON_COMMERCIAL_RE = /^(ok+|okay|ya+|si+|no+|dale|listo|gracias|vale|bien|chevere|genial|aja|mm+|jaja+|👍+|🙏+|😂+|❤️+)$/i;

const COMMERCIAL_INTENT_RE =
  /\b(precio|precios|cuanto|cuesta|valen?|catalogo|productos?|stock|disponib|talla|tallas|color|colores|modelo|modelos|delivery|envio|envios|yape|plin|pagar|pago|tarjeta|pedir|pedido|comprar|compra|quiero|dame|llevo|tienda|horario|ubicacion|direccion|boleta|factura|cotiz|info|informacion|promo|promocion|oferta|descuento|mayor|mayorista|negocio|venden|vendes|tienes|tienen|hacen|cuotas|asesor)\b/i;

/** Escudo Personales vs. Clientes: protege chats familiares/personales cuando se usa WhatsApp propio (OpenWA). */
export function evaluateContactPolicy(params: {
  cfg: Record<string, any>;
  customerPhone9: string;
  text: string;
  buttonReplyId?: string;
  hasActiveConv: boolean;
  existingContactType?: string | null;
  catalog: AgentCatalogItem[];
}): ContactPolicyEval {
  const { cfg, customerPhone9, text, buttonReplyId, hasActiveConv, existingContactType, catalog } = params;
  const modeRaw = String(cfg?.contact_filter_mode || 'ALL_EXCEPT_EXCLUDED').toUpperCase();
  const mode = ['COMMERCIAL_ONLY', 'ALL_EXCEPT_EXCLUDED', 'ALLOWLIST_ONLY'].includes(modeRaw)
    ? modeRaw
    : 'ALL_EXCEPT_EXCLUDED';

  const excluded = parsePhoneList(cfg?.excluded_phones_json);
  if (excluded.includes(customerPhone9)) {
    return { allow: false, contactType: 'PERSONAL', reason: 'EXCLUDED_LIST' };
  }

  if (mode === 'ALLOWLIST_ONLY') {
    const allowed = parsePhoneList(cfg?.allowed_phones_json);
    if (!allowed.includes(customerPhone9)) {
      return { allow: false, contactType: 'PERSONAL', reason: 'NOT_IN_ALLOWLIST' };
    }
    return { allow: true, contactType: 'CUSTOMER', reason: 'ALLOWED' };
  }

  if (mode === 'ALL_EXCEPT_EXCLUDED') {
    return { allow: true, contactType: 'CUSTOMER', reason: 'ALLOWED' };
  }

  // Modo COMMERCIAL_ONLY: ideal para celulares donde conviven chats personales y clientes
  if (buttonReplyId || /^[1-3]$/.test(text.trim())) {
    return { allow: true, contactType: 'CUSTOMER', reason: 'COMMERCIAL_INTENT' };
  }
  if (hasActiveConv && existingContactType !== 'PERSONAL') {
    return { allow: true, contactType: 'CUSTOMER', reason: 'EXISTING_CUSTOMER' };
  }

  const norm = stripAccents(text.trim());
  const customKeywords = parseKeywordList(cfg?.commercial_keywords_json).map(stripAccents);
  const matchesKeyword = customKeywords.some((kw) => norm.includes(kw));
  const matchesProduct = catalog.some((p) => {
    const tokens = stripAccents(p.name)
      .split(/\s+/)
      .filter((t) => t.length >= 3);
    return tokens.some((t) => norm.includes(t));
  });

  if (matchesKeyword || matchesProduct || COMMERCIAL_INTENT_RE.test(norm)) {
    return { allow: true, contactType: 'CUSTOMER', reason: 'COMMERCIAL_INTENT' };
  }

  if (PERSONAL_CHAT_RE.test(norm) || SHORT_NON_COMMERCIAL_RE.test(norm)) {
    return { allow: false, contactType: 'PERSONAL', reason: 'PERSONAL_CHAT_FILTERED' };
  }

  // Saludo comercial explícito ("buenos dias", "buenas tardes", "hola tienda") sí pasa; "hola" a secas en COMMERCIAL_ONLY no molesta a conocidos
  if (/^(buen[oa]s\s+(dias|tardes|noches)|saludos)\b/i.test(norm) && norm.length >= 12) {
    return { allow: true, contactType: 'CUSTOMER', reason: 'COMMERCIAL_INTENT' };
  }

  return { allow: false, contactType: 'PERSONAL', reason: 'PERSONAL_CHAT_FILTERED' };
}

/** Extrae cantidad solicitada en lenguaje natural ("quiero 2 polos", "dame x3 casacas", "tres unidades"). */
export function extractQuantity(text: string): number {
  const norm = stripAccents(text);
  const digitMatch = /\b(?:x\s*)?(\d{1,2})\s*(?:unid|uds?|u\b|pzas?|piezas?|docenas?|polos?|casacas?|pares?|cajas?|bolsas?|packs?|packs|combos?)?/i.exec(
    norm
  );
  if (digitMatch) {
    // Evita interpretar montos "S/ 50" como cantidad
    const idx = digitMatch.index;
    const before = norm.slice(Math.max(0, idx - 4), idx);
    if (!/s\/|sol/.test(before)) {
      const n = Number(digitMatch[1]);
      if (Number.isInteger(n) && n >= 1 && n <= 20) return n;
    }
  }
  const words: Record<string, number> = { dos: 2, tres: 3, cuatro: 4, cinco: 5, seis: 6 };
  for (const [w, n] of Object.entries(words)) {
    if (new RegExp(`\\b${w}\\b`, 'i').test(norm)) return n;
  }
  return 1;
}

/** Búsqueda inteligente tolerante a tildes y plurales sobre el catálogo real. */
function findBestProduct(text: string, catalog: AgentCatalogItem[], buttonReplyId?: string): AgentCatalogItem | undefined {
  if (buttonReplyId?.startsWith('ORDER:')) {
    const id = buttonReplyId.slice(6);
    return catalog.find((p) => p.product_id === id);
  }
  const norm = stripAccents(text);
  let best: { item: AgentCatalogItem; score: number } | undefined;
  for (const p of catalog) {
    const pNorm = stripAccents(p.name);
    if (norm.includes(pNorm)) {
      return p;
    }
    const tokens = pNorm
      .split(/\s+/)
      .filter((t) => t.length >= 3)
      .map((t) => t.replace(/s$/, ''));
    let score = 0;
    for (const t of tokens) {
      if (t.length >= 3 && norm.includes(t)) score += t.length;
    }
    if (score > 0 && (!best || score > best.score)) {
      best = { item: p, score };
    }
  }
  return best?.item;
}

function resolveAiProvider(cfg: Record<string, any>): {
  provider: 'GEMINI' | 'OPENAI' | 'SMART_LOCAL';
  apiKey: string | null;
  model: string;
  baseUrl?: string;
} {
  if (cfg?.ai_enabled === false) {
    return { provider: 'SMART_LOCAL', apiKey: null, model: 'smart-local-v3.5' };
  }
  const pref = String(cfg?.ai_provider || 'AUTO').toUpperCase();
  const customKey = cfg?.ai_api_key_enc ? decryptSecret(String(cfg.ai_api_key_enc)) : null;
  const geminiKey = (pref === 'GEMINI' && customKey) || (customKey?.startsWith('AIza') ? customKey : null) || (process.env.GEMINI_API_KEY || '').trim() || null;
  const openaiKey = (pref === 'OPENAI' && customKey) || (customKey?.startsWith('sk-') ? customKey : null) || (process.env.OPENAI_API_KEY || '').trim() || null;

  if (pref === 'SMART_LOCAL' || pref === 'DETERMINISTIC') {
    return { provider: 'SMART_LOCAL', apiKey: null, model: 'smart-local-v3.5' };
  }
  if ((pref === 'GEMINI' || pref === 'AUTO') && geminiKey) {
    return {
      provider: 'GEMINI',
      apiKey: geminiKey,
      model: (typeof cfg?.ai_model === 'string' && cfg.ai_model.trim()) || process.env.GEMINI_MODEL || 'gemini-2.5-flash'
    };
  }
  if ((pref === 'OPENAI' || pref === 'AUTO') && openaiKey) {
    return {
      provider: 'OPENAI',
      apiKey: openaiKey,
      model: (typeof cfg?.ai_model === 'string' && cfg.ai_model.trim()) || process.env.OPENAI_MODEL || 'gpt-4o-mini',
      baseUrl: (process.env.OPENAI_BASE_URL || 'https://api.openai.com/v1').replace(/\/+$/, '')
    };
  }
  return { provider: 'SMART_LOCAL', apiKey: null, model: 'smart-local-v3.5' };
}

function buildSystemPrompt(input: AgentBrainInput): string {
  const { cfg, merchant, catalog, storeUrl, deliverySummary, isAfterHoursNote } = input;
  const isFormal = merchant.ruc_verified === true;
  const toneGuide =
    cfg.tone === 'PROFESIONAL'
      ? 'Trato formal, cordial y preciso (usa "estimado/a", sin jerga).'
      : cfg.tone === 'DIRECTO'
        ? 'Respuestas breves, directas al grano, máximo 2-3 líneas.'
        : 'Trato cálido, peruano y amable (usa español natural del Perú, cercano pero respetuoso, 1-2 emojis moderados).';

  const catalogLines =
    catalog.length > 0
      ? catalog
          .slice(0, 35)
          .map(
            (p) =>
              `- id="${p.product_id}" | ${p.name} | ${formatSoles(p.price_cents)} | stock=${p.available_stock === null ? 'ilimitado' : p.available_stock}${p.category ? ` | cat=${p.category}` : ''}${p.description ? ` | ${p.description.slice(0, 90)}` : ''}`
          )
          .join('\n')
      : '(El comercio aún no cargó productos en su catálogo)';

  const paymentsDesc =
    isFormal && cfg.accept_kuota_payments
      ? 'Yape/Plin QR y 360 Pay / Kuota Payments (con boleta electrónica automática)'
      : `QR de Yape o Plin (${cfg.yape_qr_label || merchant.business_name || 'del negocio'})`;

  return [
    `Eres ${cfg.agent_name || 'Asistente Kuota'}, agente comercial experto de "${merchant.business_name || 'este negocio'}" en Perú, atendiendo por WhatsApp.`,
    `ESTILO: ${toneGuide}`,
    `HORARIO: ${cfg.schedule_text || 'Lun a Sáb · 8:00 a 20:00'}${isAfterHoursNote ? ' (NOTA: ahora mismo están fuera de horario; aclara amablemente que el despacho o atención humana retoma al abrir).' : ''}`,
    `MEDIOS DE PAGO: ${paymentsDesc}.`,
    deliverySummary ? `ENTREGAS Y ENVÍOS: ${deliverySummary}.` : '',
    merchant.address || merchant.district ? `UBICACIÓN: ${[merchant.address, merchant.district].filter(Boolean).join(', ')}.` : '',
    storeUrl ? `TIENDA ONLINE OFICIAL: ${storeUrl}` : '',
    cfg.business_instructions ? `REGLAS E INSTRUCCIONES DEL DUEÑO:\n${String(cfg.business_instructions).slice(0, 1200)}` : '',
    `CATÁLOGO EN VIVO (ÚNICA FUENTE DE VERDAD):\n${catalogLines}`,
    `REGLAS ESTRICTAS:`,
    `1. NUNCA inventes productos, precios, descuentos ni códigos de pago.`,
    `2. Si un producto tiene stock=0, indícalo amablemente y sugiere 1-2 alternativas disponibles del catálogo.`,
    `3. Si el cliente confirma que quiere comprar/pedir un producto con stock (ej. "quiero 2 polos", "dame la casaca"), pon should_create_order=true, product_id exacto y qty (entero 1-20). NO inventes el código de pago porque el sistema Kuota lo generará.`,
    `4. Si el cliente pide hablar con una persona/dueño/asesor o tiene un reclamo complejo, pon intent="HANDOFF".`,
    `5. Si el mensaje es claramente una charla personal/familiar ajena al negocio, pon is_personal=true e intent="PERSONAL".`,
    `6. Responde SIEMPRE en JSON válido con esta forma exacta:`,
    `{"intent":"GREETING|CATALOG|PRODUCT_INFO|ORDER|FAQ|HANDOFF|PERSONAL|OTHER","reply":"texto corto para WhatsApp (<600 chars)","product_id":null,"qty":1,"should_create_order":false,"should_send_photo":false,"is_personal":false,"buttons":[{"id":"CATALOG","title":"Ver catálogo"}]}`
  ]
    .filter(Boolean)
    .join('\n');
}

async function callGenerativeLlm(
  resolved: { provider: 'GEMINI' | 'OPENAI'; apiKey: string; model: string; baseUrl?: string },
  input: AgentBrainInput
): Promise<AgentBrainDecision | null> {
  const systemPrompt = buildSystemPrompt(input);
  const historyLines = input.history
    .slice(-8)
    .map((h) => `${h.sender === 'CUSTOMER' ? input.customerName : 'Agente'}: ${h.body.slice(0, 300)}`)
    .join('\n');
  const userPrompt = [
    historyLines ? `HISTORIAL RECIENTE:\n${historyLines}` : '',
    `MENSAJE ACTUAL DE ${input.customerName}: ${input.text}`
  ]
    .filter(Boolean)
    .join('\n\n');

  try {
    let rawText = '';
    if (resolved.provider === 'GEMINI') {
      const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(resolved.model)}:generateContent?key=${encodeURIComponent(resolved.apiKey)}`;
      const res = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        signal: AbortSignal.timeout(10_000),
        body: JSON.stringify({
          systemInstruction: { parts: [{ text: systemPrompt }] },
          contents: [{ role: 'user', parts: [{ text: userPrompt }] }],
          generationConfig: {
            responseMimeType: 'application/json',
            temperature: 0.35,
            maxOutputTokens: 500
          }
        })
      });
      if (!res.ok) return null;
      const json = (await res.json()) as any;
      rawText = String(json?.candidates?.[0]?.content?.parts?.[0]?.text || '').trim();
    } else {
      const res = await fetch(`${resolved.baseUrl}/chat/completions`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${resolved.apiKey}`,
          'Content-Type': 'application/json'
        },
        signal: AbortSignal.timeout(10_000),
        body: JSON.stringify({
          model: resolved.model,
          temperature: 0.35,
          max_tokens: 500,
          response_format: { type: 'json_object' },
          messages: [
            { role: 'system', content: systemPrompt },
            { role: 'user', content: userPrompt }
          ]
        })
      });
      if (!res.ok) return null;
      const json = (await res.json()) as any;
      rawText = String(json?.choices?.[0]?.message?.content || '').trim();
    }

    if (!rawText) return null;
    const cleaned = rawText.replace(/^```json\s*/i, '').replace(/```$/i, '').trim();
    const parsed = JSON.parse(cleaned) as Record<string, any>;
    const validCatalogIds = new Set(input.catalog.map((p) => p.product_id));
    const productId = typeof parsed.product_id === 'string' && validCatalogIds.has(parsed.product_id) ? parsed.product_id : null;
    const qty = Number.isInteger(Number(parsed.qty)) ? Math.max(1, Math.min(20, Number(parsed.qty))) : 1;
    const buttons: WhatsAppReplyButton[] = Array.isArray(parsed.buttons)
      ? parsed.buttons
          .filter((b: any) => typeof b?.id === 'string' && typeof b?.title === 'string')
          .slice(0, 3)
          .map((b: any) => ({ id: b.id.slice(0, 64), title: b.title.slice(0, 20) }))
      : [];

    const intentRaw = String(parsed.intent || 'OTHER').toUpperCase();
    const intent = (['GREETING', 'CATALOG', 'PRODUCT_INFO', 'ORDER', 'FAQ', 'HANDOFF', 'PERSONAL', 'OTHER'].includes(intentRaw)
      ? intentRaw
      : 'OTHER') as AgentBrainDecision['intent'];

    return {
      engine: resolved.provider,
      intent,
      reply: typeof parsed.reply === 'string' && parsed.reply.trim() ? parsed.reply.trim().slice(0, 1200) : null,
      productId,
      qty,
      shouldCreateOrder: Boolean(parsed.should_create_order && productId),
      shouldSendPhoto: Boolean(parsed.should_send_photo && productId),
      isPersonal: Boolean(parsed.is_personal || intent === 'PERSONAL'),
      buttons
    };
  } catch {
    return null;
  }
}

/** Motor determinista inteligente (respaldo instantáneo cuando no hay llave LLM o en pruebas). */
function runSmartLocalBrain(input: AgentBrainInput): AgentBrainDecision {
  const { cfg, merchant, customerName, text, buttonReplyId, catalog, storeUrl, deliverySummary, isAfterHoursNote } = input;
  const norm = stripAccents(text);
  const greet =
    cfg.tone === 'PROFESIONAL'
      ? `Estimado/a ${customerName},`
      : cfg.tone === 'DIRECTO'
        ? `Hola ${customerName}:`
        : `¡Hola ${customerName}!`;
  const afterNote = isAfterHoursNote ? `\n⏰ _Nota: estamos fuera de horario (${cfg.schedule_text || 'Lun–Sáb'}); coordinamos tu entrega apenas abramos._` : '';

  if (buttonReplyId === 'HUMAN' || /\b(asesor|humano|duen[oa]|hablar con alguien|reclamo)\b/i.test(norm)) {
    return {
      engine: 'SMART_LOCAL',
      intent: 'HANDOFF',
      reply: `Perfecto ${customerName}, acabo de avisar a ${merchant.business_name || 'nuestro equipo'} para que te responda directamente aquí en WhatsApp.`,
      productId: null,
      qty: 1,
      shouldCreateOrder: false,
      shouldSendPhoto: false,
      isPersonal: false,
      buttons: []
    };
  }

  const matched = findBestProduct(text, catalog, buttonReplyId);
  const qty = extractQuantity(text);
  const buyIntent =
    Boolean(buttonReplyId?.startsWith('ORDER:')) ||
    /\b(quiero|dame|llevo|comprar|pedido|pedir|yape|plin|pagar|enviar|confirm|separa|reserva)\b/i.test(norm);

  if (matched && buyIntent) {
    return {
      engine: 'SMART_LOCAL',
      intent: 'ORDER',
      reply: null, // El orquestador de agent.routes.ts construye el mensaje exacto con stock/360 Pay o Yape
      productId: matched.product_id,
      qty,
      shouldCreateOrder: true,
      shouldSendPhoto: false,
      isPersonal: false,
      buttons: [{ id: 'HUMAN', title: 'Hablar con asesor' }]
    };
  }

  if (matched) {
    return {
      engine: 'SMART_LOCAL',
      intent: 'PRODUCT_INFO',
      reply: null,
      productId: matched.product_id,
      qty,
      shouldCreateOrder: false,
      shouldSendPhoto: Boolean(cfg.auto_send_photos !== false),
      isPersonal: false,
      buttons: [
        { id: `ORDER:${matched.product_id}`, title: `Pedir ${formatSoles(matched.price_cents)}` },
        { id: 'CATALOG', title: 'Ver catálogo' },
        { id: 'HUMAN', title: 'Hablar con asesor' }
      ]
    };
  }

  // FAQs de envío / ubicación / horario / pagos
  if (/\b(delivery|envio|envios|entrega|entregas|donde|ubicacion|direccion|distrito)\b/i.test(norm)) {
    const loc = [merchant.address, merchant.district].filter(Boolean).join(', ');
    const details = [
      deliverySummary ? `🚚 *Entregas:* ${deliverySummary}` : '🚚 Hacemos entregas coordinadas y recojo en tienda.',
      loc ? `📍 *Ubicación:* ${loc}` : null,
      `🕒 *Horario:* ${cfg.schedule_text || 'Lun a Sáb · 8:00 a 20:00'}`,
      storeUrl ? `🛍️ *Tienda online:* ${storeUrl}` : null
    ]
      .filter(Boolean)
      .join('\n');
    return {
      engine: 'SMART_LOCAL',
      intent: 'FAQ',
      reply: `${greet} Aquí tienes nuestra info de entrega:\n${details}${afterNote}`,
      productId: null,
      qty: 1,
      shouldCreateOrder: false,
      shouldSendPhoto: false,
      isPersonal: false,
      buttons: [
        { id: 'CATALOG', title: 'Ver catálogo' },
        { id: 'HUMAN', title: 'Hablar con asesor' }
      ]
    };
  }

  if (/\b(horario|hora|abren|cierran|atienden)\b/i.test(norm)) {
    return {
      engine: 'SMART_LOCAL',
      intent: 'FAQ',
      reply: `${greet} Nuestro horario de atención es *${cfg.schedule_text || 'Lun a Sáb · 8:00 a 20:00'}*.${storeUrl ? `\n🛍️ Puedes pedir 24/7 en nuestra tienda: ${storeUrl}` : ''}${afterNote}`,
      productId: null,
      qty: 1,
      shouldCreateOrder: false,
      shouldSendPhoto: false,
      isPersonal: false,
      buttons: [
        { id: 'CATALOG', title: 'Ver catálogo' },
        { id: 'HUMAN', title: 'Hablar con asesor' }
      ]
    };
  }

  if (/\b(pago|pagos|yape|plin|tarjeta|boleta|factura|metodo)\b/i.test(norm)) {
    const isFormal = merchant.ruc_verified === true;
    const payText =
      isFormal && cfg.accept_kuota_payments
        ? 'Aceptamos *Yape, Plin, bancos (360 Pay) y tarjetas*, con boleta electrónica automática.'
        : `Aceptamos *Yape y Plin* al instante (${cfg.yape_qr_label || merchant.business_name || 'nuestro QR'}).`;
    return {
      engine: 'SMART_LOCAL',
      intent: 'FAQ',
      reply: `${greet} ${payText}${storeUrl ? `\n🛍️ Ver catálogo: ${storeUrl}` : ''}${afterNote}`,
      productId: null,
      qty: 1,
      shouldCreateOrder: false,
      shouldSendPhoto: false,
      isPersonal: false,
      buttons: [
        { id: 'CATALOG', title: 'Ver catálogo' },
        { id: 'HUMAN', title: 'Hablar con asesor' }
      ]
    };
  }

  // Saludo o catálogo general
  return {
    engine: 'SMART_LOCAL',
    intent: buttonReplyId === 'CATALOG' || /\b(catalogo|productos|lista|menu|ver)\b/i.test(norm) ? 'CATALOG' : 'GREETING',
    reply: null,
    productId: null,
    qty: 1,
    shouldCreateOrder: false,
    shouldSendPhoto: false,
    isPersonal: false,
    buttons: []
  };
}

/** Decide la mejor respuesta combinando LLM generativo (Gemini/OpenAI) con respaldo inteligente local. */
export async function generateAgentDecision(input: AgentBrainInput): Promise<AgentBrainDecision> {
  // Las pulsaciones exactas de botones ORDER:/HUMAN se resuelven en 0 ms sin gastar tokens LLM
  if (!input.forceDeterministic && !input.buttonReplyId && process.env.NODE_ENV !== 'test') {
    const resolved = resolveAiProvider(input.cfg);
    if (resolved.provider !== 'SMART_LOCAL' && resolved.apiKey) {
      const llm = await callGenerativeLlm(
        { provider: resolved.provider, apiKey: resolved.apiKey, model: resolved.model, baseUrl: resolved.baseUrl },
        input
      );
      if (llm) return llm;
    }
  }
  return runSmartLocalBrain(input);
}

/** Estado del motor IA configurado (sin filtrar nunca la API key). */
export function describeAiBrainStatus(cfg: Record<string, any>) {
  const resolved = resolveAiProvider(cfg);
  return {
    ai_enabled: cfg?.ai_enabled !== false,
    provider_preference: String(cfg?.ai_provider || 'AUTO').toUpperCase(),
    active_engine: resolved.provider,
    model: resolved.model,
    has_custom_api_key: Boolean(cfg?.ai_api_key_enc),
    has_platform_ai_key: Boolean((process.env.GEMINI_API_KEY || process.env.OPENAI_API_KEY || '').trim())
  };
}
