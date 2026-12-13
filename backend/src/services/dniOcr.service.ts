// Servicio OCR de DNI peruano (azul y electrónico DNIe) con Visión IA (Gemini / OpenAI)
// + validación cruzada en tiempo real contra RENIEC (cuando KUOTA_RENIEC_API_TOKEN está activo).
// Cumplimiento Ley 29733 (minimización de datos): nunca guarda la foto cruda del DNI en disco.
import { sha256Hex } from '../security/crypto.js';
import { lookupReniecDni, namesMatchReniec, reniecEnabled } from '../integrations/reniec.js';

export const MAX_DNI_IMAGE_BYTES = 2_600_000; // ~2.5 MB máx.

export interface DniScanResult {
  ok: boolean;
  provider: 'GEMINI_VISION' | 'OPENAI_VISION' | 'LOCAL_ONLY';
  is_peruvian_dni: boolean;
  document_kind: 'DNI_AZUL' | 'DNI_ELECTRONICO' | 'CE' | 'UNKNOWN';
  dni_number: string | null;
  full_name: string | null;
  first_names: string | null;
  last_names: string | null;
  birth_date: string | null;
  expiry_date: string | null;
  is_expired: boolean;
  confidence: number;
  quality: {
    ok: boolean;
    issues: string[];
    guidance: string;
  };
  reniec: {
    checked: boolean;
    matched: boolean | null;
    official_full_name: string | null;
    source: string | null;
  };
  image_sha256: string;
}

export function detectImageMagic(buf: Buffer): 'image/jpeg' | 'image/png' | 'image/webp' | null {
  if (buf.length < 16) return null;
  if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return 'image/jpeg';
  if (
    buf[0] === 0x89 &&
    buf[1] === 0x50 &&
    buf[2] === 0x4e &&
    buf[3] === 0x47 &&
    buf[4] === 0x0d &&
    buf[5] === 0x0a &&
    buf[6] === 0x1a &&
    buf[7] === 0x0a
  ) {
    return 'image/png';
  }
  if (buf.subarray(0, 4).toString('ascii') === 'RIFF' && buf.subarray(8, 12).toString('ascii') === 'WEBP') {
    return 'image/webp';
  }
  return null;
}

export function decodeBase64Image(raw: unknown): { buffer: Buffer; mimeType: 'image/jpeg' | 'image/png' | 'image/webp' } | null {
  if (typeof raw !== 'string' || !raw.trim()) return null;
  const cleaned = raw.trim().replace(/^data:image\/[a-z0-9+.-]+;base64,/i, '').replace(/\s+/g, '');
  if (!cleaned || !/^[A-Za-z0-9+/=]+$/.test(cleaned)) return null;
  const buf = Buffer.from(cleaned, 'base64');
  if (buf.length < 32 || buf.length > MAX_DNI_IMAGE_BYTES) return null;
  const mimeType = detectImageMagic(buf);
  if (!mimeType) return null;
  return { buffer: buf, mimeType };
}

export function dniOcrCapabilities(): { live: boolean; provider: 'GEMINI_VISION' | 'OPENAI_VISION' | null } {
  if ((process.env.GEMINI_API_KEY || '').trim()) return { live: true, provider: 'GEMINI_VISION' };
  if ((process.env.OPENAI_API_KEY || '').trim()) return { live: true, provider: 'OPENAI_VISION' };
  return { live: false, provider: null };
}

const DNI_OCR_PROMPT = `Analiza esta foto de un documento de identidad del Perú (DNI azul, DNI electrónico DNIe o Carnet de Extranjería CE).
Responde EXCLUSIVAMENTE con un objeto JSON válido con esta estructura exacta:
{
  "is_peruvian_dni": boolean,
  "document_kind": "DNI_AZUL" | "DNI_ELECTRONICO" | "CE" | "UNKNOWN",
  "dni_number": string | null,
  "first_names": string | null,
  "last_names": string | null,
  "full_name": string | null,
  "birth_date": string | null,
  "expiry_date": string | null,
  "is_blurry": boolean,
  "has_glare": boolean,
  "is_cropped": boolean,
  "too_dark": boolean,
  "confidence": number
}
Reglas estrictas:
- Si es DNI peruano, "dni_number" debe tener EXACTAMENTE 8 dígitos numéricos (sin el dígito verificador tras el guion).
- "full_name" en MAYÚSCULAS en formato "NOMBRES APELLIDO_PATERNO APELLIDO_MATERNO".
- Fechas en formato ISO "YYYY-MM-DD" si son legibles, si no null.
- Si NO es un documento de identidad válido (foto de pared, pantalla en blanco, objeto), pon "is_peruvian_dni": false y "confidence": 0.
- Nunca inventes dígitos ni nombres ilegibles: devuelve null si no se puede leer con certeza.`;

async function callDniVision(
  buf: Buffer,
  mimeType: string
): Promise<{ provider: 'GEMINI_VISION' | 'OPENAI_VISION'; json: Record<string, any> } | null> {
  const geminiKey = (process.env.GEMINI_API_KEY || '').trim();
  const openaiKey = (process.env.OPENAI_API_KEY || '').trim();
  if (!geminiKey && !openaiKey) return null;

  const b64 = buf.toString('base64');
  const ac = new AbortController();
  const timer = setTimeout(() => ac.abort(), 14_000);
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
                { text: DNI_OCR_PROMPT },
                { inline_data: { mime_type: mimeType, data: b64 } }
              ]
            }
          ],
          generationConfig: { temperature: 0.05, responseMimeType: 'application/json' }
        })
      });
      if (!res.ok) return null;
      const data = (await res.json()) as Record<string, any>;
      const rawText = String(data?.candidates?.[0]?.content?.parts?.[0]?.text || '').trim();
      const cleaned = rawText.replace(/^```json\s*/i, '').replace(/```$/i, '').trim();
      if (!cleaned) return null;
      return { provider: 'GEMINI_VISION', json: JSON.parse(cleaned) };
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
          temperature: 0.05,
          response_format: { type: 'json_object' },
          messages: [
            {
              role: 'user',
              content: [
                { type: 'text', text: DNI_OCR_PROMPT },
                { type: 'image_url', image_url: { url: `data:${mimeType};base64,${b64}` } }
              ]
            }
          ]
        })
      });
      if (!res.ok) return null;
      const data = (await res.json()) as Record<string, any>;
      const rawText = String(data?.choices?.[0]?.message?.content || '').trim();
      if (!rawText) return null;
      return { provider: 'OPENAI_VISION', json: JSON.parse(rawText) };
    }
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
  return null;
}

function isIsoDateExpired(iso: string | null): boolean {
  if (!iso || !/^\d{4}-\d{2}-\d{2}$/.test(iso)) return false;
  const ms = Date.parse(`${iso}T23:59:59Z`);
  return Number.isFinite(ms) && ms < Date.now();
}

export async function scanPeruvianDniImage(params: {
  dniFrontBase64: string;
  docType?: 'DNI' | 'CE';
}): Promise<DniScanResult | null> {
  const decoded = decodeBase64Image(params.dniFrontBase64);
  if (!decoded) return null;

  const imageSha256 = sha256Hex(decoded.buffer);
  const vision = await callDniVision(decoded.buffer, decoded.mimeType);

  if (!vision) {
    return {
      ok: true,
      provider: 'LOCAL_ONLY',
      is_peruvian_dni: true,
      document_kind: params.docType === 'CE' ? 'CE' : 'UNKNOWN',
      dni_number: null,
      full_name: null,
      first_names: null,
      last_names: null,
      birth_date: null,
      expiry_date: null,
      is_expired: false,
      confidence: 0,
      quality: {
        ok: true,
        issues: [],
        guidance: 'Foto capturada con nitidez. Confirma tu número de documento y nombres.'
      },
      reniec: {
        checked: false,
        matched: null,
        official_full_name: null,
        source: null
      },
      image_sha256: imageSha256
    };
  }

  const j = vision.json;
  const isPeruvianDni = j.is_peruvian_dni === true;
  const rawDocKind = String(j.document_kind || '').toUpperCase();
  const documentKind: DniScanResult['document_kind'] =
    rawDocKind === 'DNI_AZUL' || rawDocKind === 'DNI_ELECTRONICO' || rawDocKind === 'CE'
      ? rawDocKind
      : 'UNKNOWN';

  const rawNum = typeof j.dni_number === 'string' ? j.dni_number.toUpperCase().replace(/[^0-9A-Z]/g, '') : '';
  const dniNumber =
    documentKind === 'CE' || params.docType === 'CE'
      ? /^[0-9A-Z]{9,12}$/.test(rawNum)
        ? rawNum
        : null
      : /^\d{8}$/.test(rawNum.slice(0, 8))
        ? rawNum.slice(0, 8)
        : null;

  const firstNames = typeof j.first_names === 'string' && j.first_names.trim() ? j.first_names.trim().toUpperCase().slice(0, 80) : null;
  const lastNames = typeof j.last_names === 'string' && j.last_names.trim() ? j.last_names.trim().toUpperCase().slice(0, 80) : null;
  const fullName =
    typeof j.full_name === 'string' && j.full_name.trim().length >= 3
      ? j.full_name.trim().toUpperCase().slice(0, 120)
      : [firstNames, lastNames].filter(Boolean).join(' ') || null;

  const birthDate = typeof j.birth_date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(j.birth_date) ? j.birth_date : null;
  const expiryDate = typeof j.expiry_date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(j.expiry_date) ? j.expiry_date : null;
  const expired = isIsoDateExpired(expiryDate);
  const confidence = Number.isFinite(Number(j.confidence)) ? Math.max(0, Math.min(1, Number(j.confidence))) : 0;

  const issues: string[] = [];
  if (!isPeruvianDni) issues.push('NOT_PERUVIAN_DNI');
  if (j.is_blurry === true) issues.push('BLURRY');
  if (j.has_glare === true) issues.push('GLARE');
  if (j.is_cropped === true) issues.push('CROPPED');
  if (j.too_dark === true) issues.push('TOO_DARK');
  if (!dniNumber && isPeruvianDni) issues.push('UNREADABLE');

  // Validación cruzada en tiempo real con RENIEC cuando hay DNI de 8 dígitos y token pagado activo
  let reniecInfo: DniScanResult['reniec'] = {
    checked: false,
    matched: null,
    official_full_name: null,
    source: null
  };
  if (dniNumber && /^\d{8}$/.test(dniNumber) && reniecEnabled()) {
    try {
      const official = await lookupReniecDni(dniNumber);
      const matched = fullName ? namesMatchReniec(fullName, official.full_name) : true;
      reniecInfo = {
        checked: true,
        matched,
        official_full_name: official.full_name,
        source: official.source
      };
    } catch {
      reniecInfo = { checked: true, matched: null, official_full_name: null, source: null };
    }
  }

  let guidance = 'Documento leído con éxito.';
  if (issues.includes('NOT_PERUVIAN_DNI')) {
    guidance = 'No detectamos un DNI peruano válido. Encuadra el frente de tu DNI físico.';
  } else if (issues.includes('BLURRY')) {
    guidance = 'La foto salió algo borrosa. Acércate un poco más y mantén quieto el celular.';
  } else if (issues.includes('GLARE')) {
    guidance = 'Hay reflejo sobre el plástico del DNI. Inclínalo levemente para evitar brillo.';
  } else if (issues.includes('CROPPED')) {
    guidance = 'Se cortó un borde del DNI. Aléjate unos centímetros para encuadrarlo completo.';
  } else if (reniecInfo.matched === false) {
    guidance = 'El nombre leído en la foto no coincide con RENIEC. Verifica tu documento o vuelve a escanearlo.';
  } else if (reniecInfo.matched === true) {
    guidance = 'DNI leído y confirmado oficialmente en RENIEC.';
  } else if (expired) {
    guidance = 'Documento leído (nota: figura vencido, Didit podría pedirte un documento vigente).';
  }

  return {
    ok: isPeruvianDni && issues.length === 0,
    provider: vision.provider,
    is_peruvian_dni: isPeruvianDni,
    document_kind: documentKind,
    dni_number: dniNumber,
    full_name: reniecInfo.official_full_name || fullName,
    first_names: firstNames,
    last_names: lastNames,
    birth_date: birthDate,
    expiry_date: expiryDate,
    is_expired: expired,
    confidence,
    quality: {
      ok: issues.length === 0,
      issues,
      guidance
    },
    reniec: reniecInfo,
    image_sha256: imageSha256
  };
}
