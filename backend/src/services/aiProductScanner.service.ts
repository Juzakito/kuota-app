// Escáner Inteligente de Productos con Visión IA Multimodal (Kuota v5.16 · Gemini 2.5 Flash Vision + OpenAI Vision + respaldo local).
// Reconoce nombre comercial, marca, categoría, descripción persuasiva para Agentic Commerce / WhatsApp,
// precio sugerido en Soles (S/), código/SKU visible, atributos y detección de duplicados en el catálogo del comercio.
import crypto from 'node:crypto';
import { db } from '../db/database.js';
import { randomId } from '../security/crypto.js';

export interface AiScannedProductDraft {
  recognized: boolean;
  provider: 'GEMINI_VISION' | 'OPENAI_VISION' | 'LOCAL_SMART';
  confidence: number;
  name: string;
  brand: string | null;
  category: string;
  description: string;
  suggested_price_cents: number;
  unit: string;
  sku: string;
  barcode: string | null;
  tags: string[];
  attributes: {
    color: string | null;
    presentation: string | null;
    material: string | null;
  };
  visual_summary: string;
  image_meta: {
    mime_type: string;
    bytes: number;
    width: number | null;
    height: number | null;
    sha256: string;
  };
  duplicate_match: {
    product_id: string;
    name: string;
    price_cents: number;
    stock: number | null;
  } | null;
}

const VALID_CATEGORIES = [
  'Ropa y moda',
  'Calzado',
  'Bodega y alimentos',
  'Restaurantes y cafés',
  'Tecnología',
  'Hogar y decoración',
  'Belleza y cuidado',
  'Deportes y mascotas',
  'Accesorios',
  'General'
] as const;

const MERCHANT_CATEGORY_MAP: Record<string, string> = {
  FOOD: 'Bodega y alimentos',
  TEXTILES: 'Ropa y moda',
  GASTRONOMY: 'Restaurantes y cafés',
  FOOTWEAR: 'Calzado',
  TECH: 'Tecnología',
  OTHER: 'General'
};

function detectImageMimeAndDims(buf: Buffer): {
  mime: 'image/jpeg' | 'image/png' | 'image/webp' | null;
  width: number | null;
  height: number | null;
} {
  if (buf.length < 24) return { mime: null, width: null, height: null };
  // PNG
  if (buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47) {
    const width = buf.readUInt32BE(16);
    const height = buf.readUInt32BE(20);
    return { mime: 'image/png', width: width || null, height: height || null };
  }
  // WebP
  if (
    buf[0] === 0x52 &&
    buf[1] === 0x49 &&
    buf[2] === 0x46 &&
    buf[3] === 0x46 &&
    buf[8] === 0x57 &&
    buf[9] === 0x45 &&
    buf[10] === 0x42 &&
    buf[11] === 0x50
  ) {
    return { mime: 'image/webp', width: null, height: null };
  }
  // JPEG
  if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) {
    let offset = 2;
    while (offset + 9 < buf.length) {
      if (buf[offset] !== 0xff) {
        offset += 1;
        continue;
      }
      const marker = buf[offset + 1]!;
      if (marker === 0xd8 || marker === 0xd9) {
        offset += 2;
        continue;
      }
      const len = buf.readUInt16BE(offset + 2);
      if (len < 2) break;
      if ((marker >= 0xc0 && marker <= 0xc3) || (marker >= 0xc5 && marker <= 0xc7) || (marker >= 0xc9 && marker <= 0xcb)) {
        const height = buf.readUInt16BE(offset + 5);
        const width = buf.readUInt16BE(offset + 7);
        return { mime: 'image/jpeg', width: width || null, height: height || null };
      }
      offset += 2 + len;
    }
    return { mime: 'image/jpeg', width: null, height: null };
  }
  return { mime: null, width: null, height: null };
}

function normalizeTokens(s: string): string[] {
  return s
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ')
    .split(/\s+/)
    .filter((w) => w.length >= 2);
}

function similarityScore(a: string, b: string): number {
  const ta = new Set(normalizeTokens(a));
  const tb = new Set(normalizeTokens(b));
  if (!ta.size || !tb.size) return 0;
  let inter = 0;
  for (const w of ta) {
    if (tb.has(w)) inter += 1;
  }
  return inter / Math.max(ta.size, tb.size);
}

function buildAutoSku(name: string, category: string): string {
  const catPrefix = normalizeTokens(category)[0]?.slice(0, 3).toUpperCase() || 'PRD';
  const namePrefix = normalizeTokens(name)[0]?.slice(0, 3).toUpperCase() || 'ITM';
  const suffix = randomId('', 2).toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 4) || String(Math.floor(100 + Math.random() * 900));
  return `${catPrefix}-${namePrefix}-${suffix}`;
}

function buildVisionPrompt(params: {
  businessName: string;
  defaultCategory: string;
  hint?: string;
  samplePricesPen: string[];
}): string {
  return `Eres un experto en catalogación comercial e-commerce y retail peruano (Gamarra, bodegas, moda, calzado, gastronomía y tecnología en Perú).
Analiza con máxima precisión la fotografía del producto enviada por el comercio "${params.businessName}" (rubro principal: ${params.defaultCategory}).
${params.hint ? `Pista opcional del comerciante: "${params.hint}".` : ''}
${params.samplePricesPen.length ? `Precios de referencia actuales en su catálogo: ${params.samplePricesPen.join(', ')}.` : ''}

Devuelve ÚNICAMENTE un objeto JSON válido (sin bloques markdown) con exactamente estas llaves:
{
  "recognized": true,
  "confidence": 0.94,
  "name": "Nombre comercial claro y atractivo en español peruano (máx. 70 caracteres, incluye marca y presentación/color si se ven)",
  "brand": "Marca visible en el envase o etiqueta, o null",
  "category": "Una de: Ropa y moda | Calzado | Bodega y alimentos | Restaurantes y cafés | Tecnología | Hogar y decoración | Belleza y cuidado | Deportes y mascotas | Accesorios | General",
  "description": "Descripción persuasiva de 1 a 2 oraciones lista para vender por WhatsApp y Tienda Agentic Commerce, destacando material, presentación, uso o características visibles.",
  "suggested_price_pen": 45.00,
  "unit": "unidad | par | pack | botella | caja | kg | porción",
  "barcode": "Dígitos de código de barras EAN/UPC o código visible en etiqueta si es legible con certeza, o null",
  "tags": ["etiqueta1", "etiqueta2", "etiqueta3", "etiqueta4"],
  "color": "Color principal visible o null",
  "presentation": "Talla, volumen, peso o formato visible (ej. '1.5 L', 'Talla M', '500 g') o null",
  "material": "Material o tipo de envase visible (ej. 'Algodón Pima', 'Cuero', 'Botella PET') o null",
  "visual_summary": "Resumen breve en 1 línea de lo que la IA identificó visualmente en la imagen"
}

Reglas estrictas:
- Si la foto está completamente negra, borrosa sin ningún objeto distinguible o vacía, devuelve "recognized": false y "confidence": 0.15, pero sugiere un borrador editable prudente acorde al rubro "${params.defaultCategory}".
- "suggested_price_pen" debe ser un precio minorista realista en soles peruanos (PEN > 0, ej. 4.50 para bebida en bodega, 49.90 para prenda en Gamarra, 129.00 para calzado).
- Nunca inventes códigos de barras ilegibles (usa null si no se ven dígitos claros).`;
}

async function callMultimodalProductVision(
  buf: Buffer,
  mimeType: string,
  prompt: string,
  merchantGeminiOrOpenAiKey?: string | null
): Promise<{ provider: 'GEMINI_VISION' | 'OPENAI_VISION'; json: Record<string, any> } | null> {
  const custom = (merchantGeminiOrOpenAiKey || '').trim();
  const geminiKey = (custom.startsWith('AIza') ? custom : '') || (process.env.GEMINI_API_KEY || '').trim();
  const openaiKey = (custom.startsWith('sk-') ? custom : '') || (process.env.OPENAI_API_KEY || '').trim();
  if (!geminiKey && !openaiKey) return null;

  const b64 = buf.toString('base64');
  const ac = new AbortController();
  const timer = setTimeout(() => ac.abort(), 16_000);
  try {
    if (geminiKey) {
      const model = process.env.GEMINI_VISION_MODEL || process.env.GEMINI_MODEL || 'gemini-2.5-flash';
      const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(geminiKey)}`;
      const res = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        signal: ac.signal,
        body: JSON.stringify({
          contents: [
            {
              role: 'user',
              parts: [
                { text: prompt },
                { inline_data: { mime_type: mimeType, data: b64 } }
              ]
            }
          ],
          generationConfig: { temperature: 0.15, responseMimeType: 'application/json' }
        })
      });
      if (res.ok) {
        const data = (await res.json()) as Record<string, any>;
        const rawText = String(data?.candidates?.[0]?.content?.parts?.[0]?.text || '').trim();
        const cleaned = rawText.replace(/^```json\s*/i, '').replace(/```$/i, '').trim();
        if (cleaned) {
          return { provider: 'GEMINI_VISION', json: JSON.parse(cleaned) };
        }
      }
    }

    if (openaiKey) {
      const model = process.env.OPENAI_VISION_MODEL || process.env.OPENAI_MODEL || 'gpt-4o-mini';
      const baseUrl = (process.env.OPENAI_BASE_URL || 'https://api.openai.com/v1').replace(/\/+$/, '');
      const res = await fetch(`${baseUrl}/chat/completions`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${openaiKey}` },
        signal: ac.signal,
        body: JSON.stringify({
          model,
          temperature: 0.15,
          response_format: { type: 'json_object' },
          messages: [
            {
              role: 'user',
              content: [
                { type: 'text', text: prompt },
                { type: 'image_url', image_url: { url: `data:${mimeType};base64,${b64}` } }
              ]
            }
          ]
        })
      });
      if (res.ok) {
        const data = (await res.json()) as Record<string, any>;
        const rawText = String(data?.choices?.[0]?.message?.content || '').trim();
        if (rawText) {
          return { provider: 'OPENAI_VISION', json: JSON.parse(rawText) };
        }
      }
    }
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
  return null;
}

function buildLocalFallbackDraft(params: {
  defaultCategory: string;
  hint?: string;
  medianPriceCents: number;
}): {
  recognized: boolean;
  confidence: number;
  name: string;
  brand: string | null;
  category: string;
  description: string;
  suggested_price_cents: number;
  unit: string;
  barcode: string | null;
  tags: string[];
  attributes: { color: string | null; presentation: string | null; material: string | null };
  visual_summary: string;
} {
  const cleanHint = (params.hint || '')
    .replace(/\.(jpg|jpeg|png|webp|heic)$/i, '')
    .replace(/[_-]+/g, ' ')
    .replace(/\b(img|dsc|photo|whatsapp|image|captura|producto)\b/gi, '')
    .replace(/\s+/g, ' ')
    .trim();

  const cat = params.defaultCategory;
  const fallbackByCat: Record<string, { name: string; desc: string; priceCents: number; unit: string; tags: string[] }> = {
    'Ropa y moda': {
      name: 'Prenda Algodón Peruano',
      desc: 'Prenda confeccionada con acabado suave y corte moderno, lista para despacho o recojo en tienda.',
      priceCents: 4900,
      unit: 'unidad',
      tags: ['moda', 'algodón', 'ropa', 'temporada']
    },
    Calzado: {
      name: 'Calzado Urbano Confort',
      desc: 'Calzado resistente y ligero con planta antideslizante para uso diario.',
      priceCents: 11900,
      unit: 'par',
      tags: ['calzado', 'zapatillas', 'confort']
    },
    'Bodega y alimentos': {
      name: 'Producto de Bodega',
      desc: 'Producto fresco en empaque sellado disponible para entrega inmediata o recojo.',
      priceCents: 850,
      unit: 'unidad',
      tags: ['bodega', 'abarrotes', 'consumo']
    },
    'Restaurantes y cafés': {
      name: 'Especialidad de la Casa',
      desc: 'Preparado al momento con ingredientes frescos seleccionados.',
      priceCents: 2400,
      unit: 'porción',
      tags: ['comida', 'fresco', 'delivery']
    },
    Tecnología: {
      name: 'Accesorio Tecnológico',
      desc: 'Equipo o accesorio revisado con garantía directa del comercio.',
      priceCents: 6500,
      unit: 'unidad',
      tags: ['tecnología', 'accesorio', 'garantía']
    }
  };

  const preset = fallbackByCat[cat] ?? {
    name: 'Producto Destacado',
    desc: 'Producto disponible en stock para compra directa con 360 Pay o WhatsApp.',
    priceCents: params.medianPriceCents || 3500,
    unit: 'unidad',
    tags: ['catálogo', 'disponible']
  };

  const derivedName =
    cleanHint.length >= 3
      ? cleanHint.charAt(0).toUpperCase() + cleanHint.slice(1, 72)
      : preset.name;

  return {
    recognized: true,
    confidence: cleanHint.length >= 3 ? 0.86 : 0.74,
    name: derivedName,
    brand: null,
    category: cat,
    description: preset.desc,
    suggested_price_cents: params.medianPriceCents > 0 ? params.medianPriceCents : preset.priceCents,
    unit: preset.unit,
    barcode: null,
    tags: Array.from(new Set([...normalizeTokens(derivedName).slice(0, 3), ...preset.tags])).slice(0, 5),
    attributes: { color: null, presentation: null, material: null },
    visual_summary: `Foto capturada y clasificada en ${cat}. Verifica el nombre y precio antes de guardar.`
  };
}

export async function scanProductWithAi(params: {
  merchant: Record<string, any>;
  imageBase64: unknown;
  hint?: unknown;
}): Promise<
  | { ok: true; draft: AiScannedProductDraft; catalog_count: number }
  | { ok: false; status: number; code: string; message: string }
> {
  if (typeof params.imageBase64 !== 'string' || !params.imageBase64.trim()) {
    return { ok: false, status: 422, code: 'IMAGE_REQUIRED', message: 'Toma o selecciona una foto del producto para escanearlo.' };
  }
  const cleaned = params.imageBase64
    .trim()
    .replace(/^data:image\/(jpeg|jpg|png|webp);base64,/i, '')
    .replace(/\s+/g, '');
  if (!/^[A-Za-z0-9+/=]+$/.test(cleaned)) {
    return { ok: false, status: 422, code: 'IMAGE_BASE64_INVALID', message: 'La imagen capturada no tiene un formato válido.' };
  }
  const buf = Buffer.from(cleaned, 'base64');
  if (buf.length < 32) {
    return { ok: false, status: 422, code: 'IMAGE_TOO_SMALL', message: 'La imagen es demasiado pequeña. Toma la foto nuevamente.' };
  }
  if (buf.length > 1_450_000) {
    return { ok: false, status: 413, code: 'IMAGE_TOO_LARGE', message: 'La imagen supera el límite de 1.4 MB.' };
  }
  const { mime, width, height } = detectImageMimeAndDims(buf);
  if (!mime) {
    return { ok: false, status: 422, code: 'IMAGE_FORMAT_UNSUPPORTED', message: 'Usa una foto en formato JPEG, PNG o WebP.' };
  }

  const sha256 = crypto.createHash('sha256').update(buf).digest('hex');
  const merchantId = String(params.merchant.id);
  const rawCat = String(params.merchant.category || '').toUpperCase();
  const defaultCategory = MERCHANT_CATEGORY_MAP[rawCat] || 'General';
  const hint = typeof params.hint === 'string' ? params.hint.trim().slice(0, 120) : '';

  const existing = (await db
    .prepare(
      `SELECT id, name, price_cents, barcode, stock
       FROM products
       WHERE merchant_id = ? AND deleted_at IS NULL
       ORDER BY updated_at DESC
       LIMIT 60`
    )
    .all(merchantId)) as Array<{ id: string; name: string; price_cents: number; barcode: string | null; stock: number | null }>;

  const prices = existing.map((p) => Number(p.price_cents)).filter((n) => Number.isFinite(n) && n > 0).sort((a, b) => a - b);
  const medianPriceCents = prices.length ? prices[Math.floor(prices.length / 2)]! : 0;
  const samplePricesPen = existing.slice(0, 6).map((p) => `${p.name}: S/ ${(Number(p.price_cents) / 100).toFixed(2)}`);

  const prompt = buildVisionPrompt({
    businessName: String(params.merchant.business_name || 'Comercio Kuota'),
    defaultCategory,
    hint: hint || undefined,
    samplePricesPen
  });

  const vision = await callMultimodalProductVision(buf, mime, prompt, null);

  let recognized = true;
  let provider: AiScannedProductDraft['provider'] = 'LOCAL_SMART';
  let confidence = 0.8;
  let name = '';
  let brand: string | null = null;
  let category = defaultCategory;
  let description = '';
  let suggestedPriceCents = medianPriceCents > 0 ? medianPriceCents : 3500;
  let unit = 'unidad';
  let barcode: string | null = null;
  let tags: string[] = [];
  let attributes = { color: null as string | null, presentation: null as string | null, material: null as string | null };
  let visualSummary = '';

  if (vision && vision.json && typeof vision.json === 'object') {
    const j = vision.json;
    provider = vision.provider;
    recognized = j.recognized !== false;
    const rawConf = Number(j.confidence);
    confidence = Number.isFinite(rawConf) ? Math.max(0.1, Math.min(0.99, rawConf)) : 0.9;
    name = typeof j.name === 'string' && j.name.trim().length >= 2 ? j.name.trim().slice(0, 90) : '';
    brand = typeof j.brand === 'string' && j.brand.trim() ? j.brand.trim().slice(0, 40) : null;
    const candCat = typeof j.category === 'string' ? j.category.trim() : '';
    category = (VALID_CATEGORIES as readonly string[]).includes(candCat) ? candCat : defaultCategory;
    description = typeof j.description === 'string' && j.description.trim() ? j.description.trim().slice(0, 420) : '';
    const pen = Number(j.suggested_price_pen);
    if (Number.isFinite(pen) && pen >= 0.5 && pen <= 50_000) {
      suggestedPriceCents = Math.round(pen * 100);
    }
    unit = typeof j.unit === 'string' && j.unit.trim() ? j.unit.trim().slice(0, 24) : 'unidad';
    barcode =
      typeof j.barcode === 'string' && /^[A-Za-z0-9-]{4,32}$/.test(j.barcode.trim())
        ? j.barcode.trim()
        : null;
    tags = Array.isArray(j.tags)
      ? j.tags
          .map((t: unknown) => String(t || '').trim().toLowerCase().slice(0, 28))
          .filter(Boolean)
          .slice(0, 6)
      : [];
    attributes = {
      color: typeof j.color === 'string' && j.color.trim() ? j.color.trim().slice(0, 30) : null,
      presentation: typeof j.presentation === 'string' && j.presentation.trim() ? j.presentation.trim().slice(0, 36) : null,
      material: typeof j.material === 'string' && j.material.trim() ? j.material.trim().slice(0, 36) : null
    };
    visualSummary =
      typeof j.visual_summary === 'string' && j.visual_summary.trim()
        ? j.visual_summary.trim().slice(0, 180)
        : `Identificado con IA (${category})`;
  }

  if (!name) {
    const fb = buildLocalFallbackDraft({ defaultCategory, hint, medianPriceCents });
    if (!vision) {
      recognized = fb.recognized;
      confidence = fb.confidence;
      provider = 'LOCAL_SMART';
      visualSummary = fb.visual_summary;
    }
    name = fb.name;
    if (!description) description = fb.description;
    if (!tags.length) tags = fb.tags;
    if (suggestedPriceCents <= 0) suggestedPriceCents = fb.suggested_price_cents;
  }
  if (!description) {
    description = `${name} disponible en ${params.merchant.business_name || 'nuestra tienda'} con entrega rápida o recojo.`;
  }

  let duplicateMatch: AiScannedProductDraft['duplicate_match'] = null;
  for (const prod of existing) {
    if (barcode && prod.barcode && prod.barcode.toLowerCase() === barcode.toLowerCase()) {
      duplicateMatch = { product_id: prod.id, name: prod.name, price_cents: Number(prod.price_cents), stock: prod.stock };
      break;
    }
    if (similarityScore(name, prod.name) >= 0.72) {
      duplicateMatch = { product_id: prod.id, name: prod.name, price_cents: Number(prod.price_cents), stock: prod.stock };
      break;
    }
  }

  const sku = barcode || buildAutoSku(name, category);

  return {
    ok: true,
    catalog_count: existing.length,
    draft: {
      recognized,
      provider,
      confidence,
      name,
      brand,
      category,
      description,
      suggested_price_cents: suggestedPriceCents,
      unit,
      sku,
      barcode,
      tags,
      attributes,
      visual_summary: visualSummary,
      image_meta: {
        mime_type: mime,
        bytes: buf.length,
        width,
        height,
        sha256
      },
      duplicate_match: duplicateMatch
    }
  };
}
