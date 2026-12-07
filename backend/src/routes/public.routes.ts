import { Router } from 'express';
import { db } from '../db/database.js';
import { rateLimit } from '../security/guards.js';
import { getMediaObject } from '../services/mediaStorage.service.js';

export const publicRouter = Router();

publicRouter.get('/stats', (req, res) => {
  res.json({
    active_businesses: 18500,
    verified_providers: 2400,
    average_approval_minutes: 5,
    timestamp: new Date().toISOString()
  });
});

publicRouter.get('/legal/documents', (req, res) => {
  const origin = `${req.protocol}://${req.get('host')}`;
  res.json({
    terms: {
      version: '2026.1',
      title: 'Términos y Condiciones del Servicio Kuota Perú',
      url: `${origin}/legal/terminos`,
      published_at: '2026-01-01T00:00:00Z'
    },
    privacy: {
      version: '2026.1',
      title: 'Política de Privacidad y Tratamiento de Datos Personales (Ley 29733)',
      url: `${origin}/legal/privacidad`,
      published_at: '2026-01-01T00:00:00Z'
    }
  });
});

publicRouter.get(['/catalogs/business-categories', '/business-categories'], (req, res) => {
  res.json([
    { code: 'FASHION', label: 'Ropa y Moda', icon: 'apparel', description: 'Prendas de vestir, telas y confecciones' },
    { code: 'FOOD', label: 'Comida / Bodega', icon: 'storefront', description: 'Abarrotes, alimentos y restaurantes' },
    { code: 'BEAUTY', label: 'Belleza y Cuidado', icon: 'spa', description: 'Cosméticos, peluquería y cuidado personal' },
    { code: 'CRAFTS', label: 'Artesanías y Regalos', icon: 'palette', description: 'Artesanías, regalos y papelería' },
    { code: 'FOOTWEAR', label: 'Calzado', icon: 'roller_skating', description: 'Zapatos, zapatillas y marroquinería' },
    { code: 'OTHER', label: 'Otros productos', icon: 'category', description: 'Venta de diversos artículos y servicios' }
  ]);
});

publicRouter.get(['/catalogs/seniority-ranges', '/seniority-ranges'], (req, res) => {
  res.json([
    { code: 'STARTING', label: '0–6 meses', subtitle: 'Emprendimiento en fase inicial' },
    { code: 'GROWING', label: '6–12 meses', subtitle: 'Negocio con tracción y clientela fija' },
    { code: 'CONSOLIDATED', label: 'Más de 1 año', subtitle: 'Accede a cuotas extendidas sin comisiones iniciales' }
  ]);
});

publicRouter.get(['/catalogs/provider-categories', '/provider-categories'], (req, res) => {
  res.json([
    { code: 'TEXTILES', label: 'Textiles y Confecciones', subtitle: 'Telas, avíos, hilos y prendas mayoristas' },
    { code: 'FOOTWEAR', label: 'Calzado e Insumos', subtitle: 'Cueros, suelas y calzado terminado' },
    { code: 'FOOD_WHOLESALE', label: 'Alimentos al por mayor', subtitle: 'Abarrotes, granos, sacos y bebidas' },
    { code: 'HARDWARE', label: 'Ferretería y Herramientas', subtitle: 'Materiales, pinturas y equipos' },
    { code: 'TECH_PARTS', label: 'Tecnología / Repuestos', subtitle: 'Componentes, accesorios y electrónica' },
    { code: 'OTHER', label: 'Otro rubro', subtitle: 'Otros insumos y productos industriales' }
  ]);
});

publicRouter.get(['/catalogs/provider-seniority-ranges', '/provider-seniority-ranges'], (req, res) => {
  res.json([
    { code: 'LT_6M', label: 'Menos de 6 meses', subtitle: 'Lanzamiento y primeras ventas mayoristas' },
    { code: '6M_1Y', label: '6 meses a 1 año', subtitle: 'Tracción comercial temprana' },
    { code: '1Y_3Y', label: '1 a 3 años', subtitle: 'Operación consolidada con cartera fija' },
    { code: 'GT_3Y', label: 'Más de 3 años', subtitle: 'Madurez, alto volumen y padrón SUNAT continuo' }
  ]);
});

// Foto de perfil pública (la ven quienes pagan o buscan al comercio). La URL lleva un token aleatorio que cambia con
// cada foto, así que puede guardarse en caché sin riesgo de mostrar una foto vieja.
publicRouter.get('/avatar/:token', rateLimit({ name: 'public-avatar', windowMs: 60_000, max: 120 }), async (req, res) => {
  const token = String(req.params.token);
  if (!/^[a-f0-9]{32}$/.test(token)) return res.status(404).end();
  const row = (await db
    .prepare(
      `SELECT image_b64, mime_type FROM merchant_avatars WHERE token = ?
       UNION ALL SELECT image_b64, mime_type FROM provider_avatars WHERE token = ?
       UNION ALL SELECT image_b64, mime_type FROM buyer_avatars WHERE token = ?
       LIMIT 1`
    )
    .get(token, token, token)) as { image_b64: string; mime_type?: string | null } | undefined;
  if (!row) return res.status(404).end();
  const mime = row.mime_type && ['image/jpeg', 'image/png', 'image/webp'].includes(row.mime_type) ? row.mime_type : 'image/jpeg';
  res.setHeader('Content-Type', mime);
  res.setHeader('Cache-Control', 'public, max-age=86400, immutable');
  res.setHeader('Cross-Origin-Resource-Policy', 'cross-origin');
  res.end(Buffer.from(row.image_b64, 'base64'));
});

// Kuota v5.3 / v5.6 · Fotos de productos alojadas en Kuota (Object Storage S3/R2 con respaldo Postgres + ETag inmutable).
publicRouter.get('/product-media/:token', rateLimit({ name: 'public-product-media', windowMs: 60_000, max: 240 }), async (req, res) => {
  const token = String(req.params.token);
  if (!/^[A-Za-z0-9_-]{16,64}$/.test(token)) return res.status(404).end();
  const etag = `"pmed-${token}"`;
  if (req.headers['if-none-match'] === etag) {
    res.setHeader('ETag', etag);
    res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
    return res.status(304).end();
  }
  const row = (await db
    .prepare('SELECT image_b64, mime_type, storage_provider, storage_key FROM store_product_media WHERE token = ? LIMIT 1')
    .get(token)) as { image_b64?: string | null; mime_type?: string | null; storage_provider?: string | null; storage_key?: string | null } | undefined;
  if (!row) return res.status(404).end();

  let buf: Buffer | null = null;
  if ((row.storage_provider === 'S3' || row.storage_provider === 'VERCEL_BLOB') && row.storage_key) {
    const obj = await getMediaObject(row.storage_key);
    if (obj) buf = obj.buffer;
  }
  if (!buf && row.image_b64) {
    buf = Buffer.from(row.image_b64, 'base64');
  }
  if (!buf || !buf.length) return res.status(404).end();

  const mime = row.mime_type && ['image/jpeg', 'image/png', 'image/webp'].includes(row.mime_type) ? row.mime_type : 'image/jpeg';
  res.setHeader('Content-Type', mime);
  res.setHeader('ETag', etag);
  res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
  res.setHeader('Cross-Origin-Resource-Policy', 'cross-origin');
  res.end(buf);
});

// APK-066 · FAQ remota editable sin republicar APK (sin copy de crédito activo)
publicRouter.get('/faq', (_req, res) => {
  res.json({
    version: '2026.2',
    items: [
      {
        id: 'faq_validator_privacy',
        category: 'Validador',
        question: '¿El Validador Yape y Plin lee mis chats personales?',
        answer:
          'No. El servicio solo escucha notificaciones de aplicaciones financieras en lista blanca (Yape, Plin, BCP, Interbank, BBVA, Scotiabank, Lukita, BanBif y Caja Arequipa) e ignora mensajes privados y envíos salientes.'
      },
      {
        id: 'faq_formalization',
        category: 'Formalidad',
        question: '¿Cuándo necesito registrar mi RUC?',
        answer:
          'Puedes registrarte solo con DNI para usar el Validador gratis y el Agente de venta con tu QR de Yape o Plin. Cuando quieras cobrar con tarjeta al 1% y emitir boletas electrónicas automáticas, formalizas tu negocio en 2 minutos desde Cuenta → Formalidad.'
      },
      {
        id: 'faq_boletas',
        category: 'Boletas',
        question: '¿Quién genera las boletas electrónicas?',
        answer:
          'Kuota Payments genera la boleta electrónica automáticamente al confirmarse cada pago (solo comercios formales). El Agente WhatsApp no emite boletas; todas tus boletas viven en Ventas → Boletas.'
      },
      {
        id: 'faq_settlement',
        category: 'Liquidaciones',
        question: '¿En cuánto tiempo llegan mis cobros con Kuota POS?',
        answer:
          'Los cobros con Kuota Payments se liquidan en 48 horas hábiles directo a la cuenta CCI verificada de tu negocio. Puedes revisar cada abono en Ventas → Liquidaciones.'
      },
      {
        id: 'faq_credit_upcoming',
        category: 'Productos',
        question: '¿Cómo funcionan BNPL diario 0% y Crédito por niveles?',
        answer:
          'Ya están activos desde Inicio y Mis productos: con BNPL diario repones mercadería al 0% (1 a 7 días de gracia según pagos puntuales) y con Crédito por niveles accedes a líneas rotativas en cuotas quincenales con proveedores de la red Kuota.'
      }
    ]
  });
});
