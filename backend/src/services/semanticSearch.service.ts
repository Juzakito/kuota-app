// Kuota v5.4 · Motor de Búsqueda Semántica Vectorial Híbrida en PostgreSQL
// Combina embeddings L2-normalizados de 128 dimensiones (proyección de conceptos/sinónimos del comercio peruano + n-gramas),
// similitud coseno ejecutada en PostgreSQL (`kuota_cosine_sim`) y Full-Text Search español (`ts_rank_cd`),
// permitiendo que Claude/ChatGPT/UCP encuentren productos por intención ("algo abrigador para el frío", "camiseta fresca", "bebida fría").
import { db } from '../db/database.js';
import { nowIso } from '../security/time.js';
import { getEnrichedStoreCatalog } from './agenticCommerce.service.js';

type StoreProductView = Awaited<ReturnType<typeof getEnrichedStoreCatalog>>[number];

export const EMBEDDING_MODEL = 'kuota-es-pe-hybrid-128';
export const EMBEDDING_DIMENSIONS = 128;

// 24 conceptos semánticos del comercio peruano (dimensiones 0..23 dedicadas para alto recall por intención y sinónimos)
const CONCEPT_CLUSTERS: Array<{ id: string; terms: string[] }> = [
  { id: 'abrigo_invierno', terms: ['chompa', 'casaca', 'abrigo', 'sueter', 'sweater', 'polera', 'chaleco', 'chaqueta', 'cortaviento', 'cardigan', 'frio', 'invierno', 'abrigador', 'abrigadora', 'lana', 'alpaca', 'polar', 'tejida', 'tejido'] },
  { id: 'camiseta_polo', terms: ['polo', 'polos', 'camiseta', 'playera', 'tshirt', 'camisa', 'blusa', 'top', 'pima', 'algodon', 'lino', 'fresca', 'fresco', 'manga', 'cuello'] },
  { id: 'pantalon_jean', terms: ['jean', 'jeans', 'pantalon', 'pantalones', 'denim', 'mezclilla', 'jogger', 'cargo', 'short', 'bermuda', 'falda', 'leggins', 'slim', 'indigo'] },
  { id: 'calzado_deporte', terms: ['zapatilla', 'zapatillas', 'tenis', 'zapato', 'zapatos', 'botin', 'botas', 'sandalia', 'calzado', 'correr', 'running', 'caminar', 'cuero', 'suela', 'taco'] },
  { id: 'accesorios_moda', terms: ['gorra', 'gorro', 'sombrero', 'bolso', 'cartera', 'mochila', 'billetera', 'correa', 'cinturon', 'lentes', 'gafas', 'reloj', 'bufanda', 'chalina', 'joya', 'collar', 'arete', 'accesorio', 'accesorios'] },
  { id: 'moda_vestimenta', terms: ['ropa', 'moda', 'prenda', 'vestido', 'vestir', 'outfit', 'urbano', 'casual', 'formal', 'talla', 'gamarra', 'textil', 'confeccion'] },
  { id: 'bebidas_bodega', terms: ['gaseosa', 'cola', 'inca', 'coca', 'agua', 'jugo', 'nectar', 'cerveza', 'bebida', 'bebidas', 'refresco', 'hidratante', 'sed', 'fria', 'helada', 'botella', 'litro', 'lata', 'pack'] },
  { id: 'desayuno_cafe', terms: ['cafe', 'espresso', 'capuchino', 'molido', 'grano', 'leche', 'pan', 'mantequilla', 'mermelada', 'desayuno', 'avena', 'cacao', 'chocolate', 'te', 'infusion', 'tostado', 'cajamarca', 'cusco'] },
  { id: 'abarrotes_despensa', terms: ['arroz', 'azucar', 'aceite', 'fideo', 'pasta', 'menestra', 'lenteja', 'atun', 'conserva', 'harina', 'sal', 'despensa', 'cocina', 'bodega', 'abarrotes', 'alimentos', 'kilo', 'saco', 'mercado'] },
  { id: 'snacks_dulces', terms: ['galleta', 'snack', 'papa', 'chifle', 'mani', 'dulce', 'postre', 'torta', 'alfajor', 'helado', 'caramelo', 'antojo', 'lonchera'] },
  { id: 'comida_restaurante', terms: ['pollo', 'brasa', 'ceviche', 'menu', 'almuerzo', 'cena', 'hamburguesa', 'pizza', 'chaufa', 'salchipapa', 'lomo', 'restaurante', 'comida', 'hambre', 'plato', 'combo'] },
  { id: 'tecnologia_celular', terms: ['celular', 'smartphone', 'cargador', 'audifono', 'audifonos', 'auricular', 'cable', 'usb', 'laptop', 'mouse', 'teclado', 'funda', 'case', 'bateria', 'powerbank', 'tecnologia', 'electronica', 'bluetooth'] },
  { id: 'hogar_limpieza', terms: ['detergente', 'jabon', 'lejia', 'papel', 'escoba', 'limpieza', 'hogar', 'casa', 'cocina', 'sabana', 'toalla', 'almohada', 'cojin', 'lampara', 'decoracion', 'organizador'] },
  { id: 'belleza_cuidado', terms: ['perfume', 'colonia', 'crema', 'shampoo', 'acondicionador', 'maquillaje', 'labial', 'bloqueador', 'solar', 'serum', 'piel', 'rostro', 'cabello', 'belleza', 'cuidado', 'cosmetico'] },
  { id: 'regalo_artesanal', terms: ['regalo', 'obsequio', 'detalle', 'premium', 'artesanal', 'artesania', 'mano', 'hecho', 'cusco', 'edicion', 'especial', 'elegante', 'original', 'exclusivo'] },
  { id: 'economico_oferta', terms: ['barato', 'economico', 'economica', 'oferta', 'descuento', 'promo', 'promocion', 'basico', 'diario', 'accesible', 'rebaja'] },
  { id: 'mujer_dama', terms: ['mujer', 'dama', 'femenino', 'chica', 'senora', 'blusa', 'vestido', 'cartera', 'falda'] },
  { id: 'hombre_caballero', terms: ['hombre', 'caballero', 'masculino', 'varon', 'camisa', 'corbata', 'barba'] },
  { id: 'ninos_escolar', terms: ['nino', 'ninos', 'nina', 'bebe', 'infantil', 'escolar', 'cuaderno', 'lapicero', 'mochila', 'juguete', 'colegio'] },
  { id: 'deporte_fitness', terms: ['deporte', 'deportivo', 'gym', 'gimnasio', 'entrenar', 'fitness', 'proteina', 'bicicleta', 'futbol', 'yoga', 'running'] },
  { id: 'mascotas', terms: ['mascota', 'perro', 'gato', 'croqueta', 'comida', 'collar', 'arena', 'veterinaria'] },
  { id: 'ferreteria_herramienta', terms: ['ferreteria', 'martillo', 'taladro', 'clavo', 'pintura', 'brocha', 'llave', 'herramienta', 'foco', 'electrico'] },
  { id: 'salud_bienestar', terms: ['salud', 'vitamina', 'suplemento', 'natural', 'organico', 'miel', 'maca', 'quinua', 'chia', 'botiquin'] },
  { id: 'color_estilo', terms: ['negro', 'negra', 'blanco', 'blanca', 'azul', 'rojo', 'roja', 'verde', 'beige', 'gris', 'marron', 'rosado', 'estampado', 'oversize'] }
];

const STOPWORDS_ES = new Set([
  'de', 'la', 'el', 'en', 'y', 'a', 'los', 'las', 'un', 'una', 'unos', 'unas', 'por', 'para', 'con', 'sin',
  'del', 'al', 'lo', 'se', 'su', 'sus', 'es', 'son', 'que', 'me', 'mi', 'tu', 'algo', 'quiero', 'busco', 'necesito', 'comprar', 'tienen'
]);

const TERM_TO_CONCEPTS = new Map<string, number[]>();
CONCEPT_CLUSTERS.forEach((c, idx) => {
  for (const t of c.terms) {
    const arr = TERM_TO_CONCEPTS.get(t) ?? [];
    arr.push(idx);
    TERM_TO_CONCEPTS.set(t, arr);
  }
});

export function normalizeSpanishText(raw: string): string {
  return String(raw || '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function stemSpanishToken(tok: string): string {
  if (tok.length <= 4) return tok;
  if (tok.endsWith('iones') && tok.length > 6) return tok.slice(0, -5);
  if (tok.endsWith('es') && tok.length > 5 && !/[aeiou]es$/.test(tok)) return tok.slice(0, -2);
  if (tok.endsWith('s') && tok.length > 4 && !tok.endsWith('ss')) return tok.slice(0, -1);
  return tok;
}

function fnv1a(str: string): number {
  let h = 2166136261;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

/**
 * Calcula un embedding L2-normalizado de 128 dimensiones en español peruano:
 * - Dims 0..23: proyección sobre conceptos semánticos y sinónimos de comercio Perú.
 * - Dims 24..127: proyección hash firmada de tokens normalizados, stems, bigramas y 3-gramas de caracteres.
 */
export function computeSemanticEmbedding(text: string): { vector: number[]; concepts: string[]; normalized: string } {
  const vec = new Float64Array(EMBEDDING_DIMENSIONS);
  const normalized = normalizeSpanishText(text);
  const rawTokens = normalized.split(' ').filter((t) => t.length >= 2 && !STOPWORDS_ES.has(t));
  const matchedConceptIdx = new Set<number>();

  const projectHash = (feature: string, weight: number) => {
    const h = fnv1a(feature);
    const bucket = 24 + (h % (EMBEDDING_DIMENSIONS - 24));
    const sign = (h & 1) === 0 ? 1 : -1;
    vec[bucket] += sign * weight;
  };

  for (let i = 0; i < rawTokens.length; i++) {
    const tok = rawTokens[i];
    const stem = stemSpanishToken(tok);

    // 1. Coincidencia exacta o por raíz contra conceptos semánticos
    const direct = TERM_TO_CONCEPTS.get(tok) || TERM_TO_CONCEPTS.get(stem);
    if (direct) {
      for (const cIdx of direct) {
        vec[cIdx] += 2.6;
        matchedConceptIdx.add(cIdx);
      }
    } else if (tok.length >= 4) {
      for (const [term, indices] of TERM_TO_CONCEPTS.entries()) {
        if (term.length >= 4 && (tok.startsWith(term) || term.startsWith(tok))) {
          for (const cIdx of indices) {
            vec[cIdx] += 1.6;
            matchedConceptIdx.add(cIdx);
          }
          break;
        }
      }
    }

    // 2. Proyección de token, raíz y bigramas
    projectHash(`w:${tok}`, 1.8);
    if (stem !== tok) projectHash(`s:${stem}`, 1.3);
    if (i + 1 < rawTokens.length) {
      projectHash(`bg:${stem}_${stemSpanishToken(rawTokens[i + 1])}`, 1.1);
    }

    // 3. Trigramas de caracteres (tolerancia a errores tipográficos ej. "kasaca", "alpaka")
    if (tok.length >= 3) {
      const padded = `^${tok}$`;
      for (let g = 0; g <= padded.length - 3; g++) {
        projectHash(`c3:${padded.slice(g, g + 3)}`, 0.35);
      }
    }
  }

  let normSq = 0;
  for (let i = 0; i < EMBEDDING_DIMENSIONS; i++) normSq += vec[i] * vec[i];
  const norm = Math.sqrt(normSq);
  const vector: number[] = new Array(EMBEDDING_DIMENSIONS);
  for (let i = 0; i < EMBEDDING_DIMENSIONS; i++) {
    vector[i] = norm > 0 ? Number((vec[i] / norm).toFixed(6)) : 0;
  }

  const concepts = Array.from(matchedConceptIdx).map((idx) => CONCEPT_CLUSTERS[idx].id);
  return { vector, concepts, normalized };
}

export function cosineSimilarityJs(a: number[], b: number[]): number {
  let s = 0;
  const n = Math.min(a.length, b.length);
  for (let i = 0; i < n; i++) s += a[i] * b[i];
  return s;
}

function buildProductSearchText(row: Record<string, any>): string {
  const tags: string[] = (() => {
    try { return row.tags_json ? JSON.parse(String(row.tags_json)) : []; } catch { return []; }
  })();
  const variants: Array<{ label?: string; options?: string[] }> = (() => {
    try { return row.variants_json ? JSON.parse(String(row.variants_json)) : []; } catch { return []; }
  })();
  const variantText = variants.map((v) => `${v.label || ''} ${(v.options || []).join(' ')}`).join(' ');
  const priceTag = Number(row.price_cents) > 0 && Number(row.price_cents) <= 5000 ? 'economico barato' : '';
  return [
    row.name,
    row.name, // refuerzo de peso al título
    row.category || '',
    row.description || '',
    row.sku || '',
    tags.join(' '),
    variantText,
    priceTag
  ]
    .filter(Boolean)
    .join(' ');
}

/** Indexa o actualiza el embedding vectorial + tsvector español de un producto específico en PostgreSQL. */
export async function upsertProductEmbedding(merchantId: string, productId: string): Promise<boolean> {
  const row = (await db
    .prepare(
      `SELECT p.id, p.merchant_id, p.name, p.price_cents, sp.category, sp.description, sp.sku, sp.tags_json, sp.variants_json
       FROM products p
       LEFT JOIN store_products sp ON sp.product_id = p.id AND sp.merchant_id = p.merchant_id
       WHERE p.id = ? AND p.merchant_id = ? AND p.deleted_at IS NULL
       LIMIT 1`
    )
    .get(productId, merchantId)) as Record<string, any> | undefined;
  if (!row) return false;

  const searchText = buildProductSearchText(row);
  const { vector, concepts, normalized } = computeSemanticEmbedding(searchText);
  const ts = nowIso();
  const conceptKeywords = concepts.flatMap((cid) => CONCEPT_CLUSTERS.find((c) => c.id === cid)?.terms.slice(0, 6) ?? []).join(' ');
  const enrichedTsvSource = `${normalized} ${conceptKeywords}`.trim();

  await db
    .prepare(
      `INSERT INTO store_product_embeddings
         (product_id, merchant_id, model, dimensions, embedding, search_text, search_tsv, concepts_json, updated_at)
       VALUES (?, ?, ?, ?, ?::double precision[], ?, to_tsvector('spanish', ?), ?, ?)
       ON CONFLICT (product_id) DO UPDATE SET
         model = excluded.model,
         dimensions = excluded.dimensions,
         embedding = excluded.embedding,
         search_text = excluded.search_text,
         search_tsv = excluded.search_tsv,
         concepts_json = excluded.concepts_json,
         updated_at = excluded.updated_at`
    )
    .run(productId, merchantId, EMBEDDING_MODEL, EMBEDDING_DIMENSIONS, vector, searchText.slice(0, 2000), enrichedTsvSource, JSON.stringify(concepts), ts);

  return true;
}

/** Reindexa todos los productos activos de un comercio en `store_product_embeddings`. */
export async function reindexMerchantCatalogEmbeddings(merchantId: string): Promise<number> {
  const rows = (await db
    .prepare('SELECT id FROM products WHERE merchant_id = ? AND deleted_at IS NULL LIMIT 500')
    .all(merchantId)) as Array<{ id: string }>;
  let indexed = 0;
  for (const r of rows) {
    if (await upsertProductEmbedding(merchantId, r.id)) indexed++;
  }
  return indexed;
}

/** Backfill perezoso: indexa únicamente productos sin embedding o desactualizados respecto a `products.updated_at`. */
async function ensureEmbeddingsUpToDate(merchantIds: string[]): Promise<void> {
  if (merchantIds.length === 0) return;
  const stale = (await db
    .prepare(
      `SELECT p.id, p.merchant_id
       FROM products p
       LEFT JOIN store_product_embeddings e ON e.product_id = p.id
       WHERE p.merchant_id = ANY(?::text[])
         AND p.deleted_at IS NULL
         AND (e.product_id IS NULL OR e.updated_at < p.updated_at)
       LIMIT 200`
    )
    .all(merchantIds)) as Array<{ id: string; merchant_id: string }>;

  for (const row of stale) {
    await upsertProductEmbedding(row.merchant_id, row.id);
  }
}

export interface SemanticCatalogSearchParams {
  merchantIds: string[];
  query: string;
  category?: string;
  collection?: string;
  maxPriceCents?: number | null;
  inStockOnly?: boolean;
  forAgent?: boolean;
  limit?: number;
}

export interface SemanticRankedProduct extends StoreProductView {
  merchant_id: string;
  semantic_score: number;
  vector_similarity: number;
  fts_rank: number;
  matched_concepts: string[];
}

/**
 * Búsqueda híbrida vectorial + FTS español ejecutada directamente en PostgreSQL (`kuota_cosine_sim` + `ts_rank_cd`).
 */
export async function hybridSemanticCatalogSearch(params: SemanticCatalogSearchParams): Promise<{
  mode: 'hybrid_vector_fts' | 'catalog_filter';
  query_concepts: string[];
  items: SemanticRankedProduct[];
}> {
  const limit = Math.max(1, Math.min(60, params.limit ?? 40));
  const cleanQ = String(params.query || '').trim();
  const inStockOnly = params.inStockOnly !== false;

  if (params.merchantIds.length === 0) {
    return { mode: 'catalog_filter', query_concepts: [], items: [] };
  }

  // Sin texto de consulta: devuelve catálogo filtrado normal
  if (!cleanQ) {
    const out: SemanticRankedProduct[] = [];
    for (const mid of params.merchantIds) {
      const cat = await getEnrichedStoreCatalog(mid, {
        onlyVisible: true,
        forAgent: params.forAgent !== false,
        category: params.category,
        collection: params.collection
      });
      for (const p of cat) {
        if (params.maxPriceCents != null && p.price_cents > params.maxPriceCents) continue;
        if (inStockOnly && p.available_stock !== null && p.available_stock <= 0) continue;
        out.push({ ...p, merchant_id: mid, semantic_score: 1, vector_similarity: 1, fts_rank: 0, matched_concepts: [] });
      }
    }
    return { mode: 'catalog_filter', query_concepts: [], items: out.slice(0, limit) };
  }

  await ensureEmbeddingsUpToDate(params.merchantIds);
  const qEmb = computeSemanticEmbedding(cleanQ);
  const qNorm = qEmb.normalized;

  // Ejecutar similitud coseno vectorial y FTS español directamente en PostgreSQL
  const scoredRows = (await db
    .prepare(
      `SELECT e.product_id, e.merchant_id, e.concepts_json,
              public.kuota_cosine_sim(e.embedding, ?::double precision[]) AS vec_sim,
              ts_rank_cd(e.search_tsv, plainto_tsquery('spanish', ?)) AS fts_rank
       FROM store_product_embeddings e
       JOIN products p ON p.id = e.product_id AND p.deleted_at IS NULL
       WHERE e.merchant_id = ANY(?::text[])
       ORDER BY (public.kuota_cosine_sim(e.embedding, ?::double precision[]) * 0.65 + LEAST(1.0, ts_rank_cd(e.search_tsv, plainto_tsquery('spanish', ?))) * 0.35) DESC
       LIMIT 160`
    )
    .all(qEmb.vector, qNorm || cleanQ, params.merchantIds, qEmb.vector, qNorm || cleanQ)) as Array<{
      product_id: string;
      merchant_id: string;
      concepts_json: string;
      vec_sim: number;
      fts_rank: number;
    }>;

  const scoreByProd = new Map<string, { vecSim: number; ftsRank: number; concepts: string[] }>();
  const matchedMerchants = new Set<string>();
  for (const r of scoredRows) {
    matchedMerchants.add(r.merchant_id);
    const concepts: string[] = (() => {
      try { return JSON.parse(String(r.concepts_json || '[]')); } catch { return []; }
    })();
    scoreByProd.set(r.product_id, {
      vecSim: Math.max(0, Number(r.vec_sim || 0)),
      ftsRank: Math.max(0, Number(r.fts_rank || 0)),
      concepts
    });
  }

  const ranked: SemanticRankedProduct[] = [];
  const qTokens = qNorm.split(' ').filter((t) => t.length >= 2 && !STOPWORDS_ES.has(t));

  for (const mid of matchedMerchants) {
    const cat = await getEnrichedStoreCatalog(mid, {
      onlyVisible: true,
      forAgent: params.forAgent !== false,
      category: params.category,
      collection: params.collection
    });
    for (const p of cat) {
      if (params.maxPriceCents != null && p.price_cents > params.maxPriceCents) continue;
      if (inStockOnly && p.available_stock !== null && p.available_stock <= 0) continue;

      const sc = scoreByProd.get(p.product_id);
      if (!sc) continue;

      const hay = normalizeSpanishText(`${p.name} ${p.description} ${p.category} ${p.sku || ''} ${(p.tags || []).join(' ')}`);
      const exactHit = qNorm.length >= 2 && hay.includes(qNorm) ? 1 : 0;
      const tokenHits = qTokens.length > 0 ? qTokens.filter((t) => hay.includes(t)).length / qTokens.length : 0;
      const lexicalScore = Math.max(exactHit, tokenHits);
      const sharedConcepts = sc.concepts.filter((c) => qEmb.concepts.includes(c));
      const ftsNorm = Math.min(1, sc.ftsRank * 2);

      // Score híbrido: 55% coseno vectorial + 25% FTS español + 20% lexical/prefijo
      const hybridScore = Number(Math.min(1, sc.vecSim * 0.55 + ftsNorm * 0.25 + lexicalScore * 0.20 + (sharedConcepts.length > 0 ? 0.08 : 0)).toFixed(4));

      // Umbral de relevancia: evita ruido totalmente ajeno cuando la consulta no coincide en nada
      if (hybridScore < 0.16 && exactHit === 0 && sharedConcepts.length === 0) continue;

      ranked.push({
        ...p,
        merchant_id: mid,
        semantic_score: hybridScore,
        vector_similarity: Number(sc.vecSim.toFixed(4)),
        fts_rank: Number(sc.ftsRank.toFixed(4)),
        matched_concepts: sharedConcepts
      });
    }
  }

  ranked.sort((a, b) => b.semantic_score - a.semantic_score || b.vector_similarity - a.vector_similarity);
  return {
    mode: 'hybrid_vector_fts',
    query_concepts: qEmb.concepts,
    items: ranked.slice(0, limit)
  };
}
