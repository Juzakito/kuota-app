// Kuota Lens Global Standard Optical & GS1 Engine (Kuota v5.19)
// Arquitectura Edge de grado retail (estándar Google Lens + Scandit GS1 + Apple Visual Look Up):
//  1) Validación criptográfica/matemática GS1 GTIN Mod-10 (EAN-8, UPC-A, EAN-13, GTIN-14) + prefijo país (775 Perú) + GS1 Digital Link.
//  2) Telemetría óptica en tiempo real sobre visor (nitidez Laplaciana, exposición, reflejo especular en empaques y estabilidad de movimiento).
//  3) Captura en ráfaga anti-desenfoque (3 frames -> selección determinística del frame más nítido).
//  4) Pirámide Dual-Scale Multi-Crop: Escena Completa (1280 px, foto limpia de catálogo) + Recorte Macro 1:1 ROI de alta densidad para OCR fino.
//  5) Decodificación de código de barras Multi-Escala (frame completo + recorte central nativo, tanto en video en vivo como en fotos de galería).

export type Gs1Format = 'EAN-8' | 'UPC-A' | 'EAN-13' | 'GTIN-14';

export interface ValidatedGs1Gtin {
  valid: true;
  gtin: string;
  gtin14: string;
  format: Gs1Format;
  gs1Origin: string;
  isPeru775: boolean;
  digitalLinkUri: string;
}

export type OpticalHudStatus = 'LOCKED' | 'MOVING' | 'TOO_DARK' | 'GLARE' | 'SOFT_FOCUS';

export interface ProductOpticalTelemetry {
  status: OpticalHudStatus;
  ready: boolean;
  brightness: number; // 0..255
  sharpness: number; // varianza Laplaciana
  glareRatio: number; // 0..1
  motionDelta: number; // 0..255 diferencia media entre frames consecutivos
  qualityScore: number; // puntaje compuesto para selector de ráfaga anti-blur
  hint: string;
  grayBuffer: Float32Array;
}

export interface FocusPointNormalized {
  x: number; // 0..1
  y: number; // 0..1
}

export interface DualScaleCaptureResult {
  fullDataUrl: string;
  roiCropDataUrl: string;
  detectedBarcode: ValidatedGs1Gtin | null;
  bestSharpness: number;
  burstFramesEvaluated: number;
}

function resolveGs1PrefixOrigin(gtin13: string): { origin: string; isPeru775: boolean } {
  const p3 = Number(gtin13.slice(0, 3));
  if (p3 === 775) return { origin: 'GS1 Perú', isPeru775: true };
  if (p3 >= 770 && p3 <= 771) return { origin: 'GS1 Colombia', isPeru775: false };
  if (p3 === 773) return { origin: 'GS1 Uruguay', isPeru775: false };
  if (p3 === 777) return { origin: 'GS1 Bolivia', isPeru775: false };
  if (p3 >= 778 && p3 <= 779) return { origin: 'GS1 Argentina', isPeru775: false };
  if (p3 === 780) return { origin: 'GS1 Chile', isPeru775: false };
  if (p3 === 784) return { origin: 'GS1 Paraguay', isPeru775: false };
  if (p3 === 786) return { origin: 'GS1 Ecuador', isPeru775: false };
  if (p3 === 750) return { origin: 'GS1 México', isPeru775: false };
  if (p3 >= 789 && p3 <= 790) return { origin: 'GS1 Brasil', isPeru775: false };
  if (p3 >= 0 && p3 <= 139) return { origin: 'GS1 EE. UU. / Canadá', isPeru775: false };
  if (p3 >= 300 && p3 <= 379) return { origin: 'GS1 Francia', isPeru775: false };
  if (p3 >= 400 && p3 <= 440) return { origin: 'GS1 Alemania', isPeru775: false };
  if ((p3 >= 450 && p3 <= 459) || (p3 >= 490 && p3 <= 499)) return { origin: 'GS1 Japón', isPeru775: false };
  if (p3 >= 690 && p3 <= 699) return { origin: 'GS1 China', isPeru775: false };
  if (p3 >= 800 && p3 <= 839) return { origin: 'GS1 Italia', isPeru775: false };
  if (p3 >= 840 && p3 <= 849) return { origin: 'GS1 España', isPeru775: false };
  if (p3 === 880) return { origin: 'GS1 Corea del Sur', isPeru775: false };
  return { origin: 'GS1 Internacional', isPeru775: false };
}

/**
 * Valida dígito verificador oficial GS1 Mod-10 (pesos 3-1 desde la derecha)
 * para EAN-8, UPC-A (12), EAN-13 y GTIN-14. Descarta falsos positivos de OCR (RUCs, teléfonos, pesos).
 */
export function validateGs1Gtin(raw: unknown): ValidatedGs1Gtin | null {
  if (typeof raw !== 'string' && typeof raw !== 'number') return null;
  const digits = String(raw).trim().replace(/[\s-]+/g, '');
  if (!/^\d+$/.test(digits)) return null;
  if (digits.length !== 8 && digits.length !== 12 && digits.length !== 13 && digits.length !== 14) {
    return null;
  }
  if (/^0+$/.test(digits)) return null;

  let sum = 0;
  const payloadLen = digits.length - 1;
  for (let i = 0; i < payloadLen; i++) {
    const d = digits.charCodeAt(payloadLen - 1 - i) - 48;
    const weight = i % 2 === 0 ? 3 : 1;
    sum += d * weight;
  }
  const expectedCheck = (10 - (sum % 10)) % 10;
  const actualCheck = digits.charCodeAt(payloadLen) - 48;
  if (expectedCheck !== actualCheck) return null;

  const format: Gs1Format =
    digits.length === 8
      ? 'EAN-8'
      : digits.length === 12
        ? 'UPC-A'
        : digits.length === 13
          ? 'EAN-13'
          : 'GTIN-14';

  const gtin14 = digits.padStart(14, '0');
  const gtin13ForPrefix = digits.length === 14 ? digits.slice(1) : digits.padStart(13, '0');
  const { origin, isPeru775 } =
    digits.length === 8 ? { origin: 'GS1 EAN-8', isPeru775: digits.startsWith('775') } : resolveGs1PrefixOrigin(gtin13ForPrefix);

  return {
    valid: true,
    gtin: digits,
    gtin14,
    format,
    gs1Origin: origin,
    isPeru775,
    digitalLinkUri: `https://id.gs1.org/01/${gtin14}`
  };
}

/**
 * Evalúa nitidez Laplaciana, luminancia, reflejo especular y estabilidad entre frames
 * sobre una muestra reducida (ej. 160x120) en < 0.8 ms.
 */
export function evaluateProductOpticalFrame(
  rgba: Uint8ClampedArray,
  width: number,
  height: number,
  prevGray?: Float32Array | null,
  focusPoint: FocusPointNormalized = { x: 0.5, y: 0.5 }
): ProductOpticalTelemetry {
  if (width < 16 || height < 16 || rgba.length < width * height * 4) {
    return {
      status: 'SOFT_FOCUS',
      ready: false,
      brightness: 0,
      sharpness: 0,
      glareRatio: 0,
      motionDelta: 0,
      qualityScore: 0,
      hint: 'Activando lente óptico…',
      grayBuffer: new Float32Array(0)
    };
  }

  const cx = Math.max(0.25, Math.min(0.75, focusPoint.x));
  const cy = Math.max(0.25, Math.min(0.75, focusPoint.y));
  const halfW = 0.34;
  const halfH = 0.34;

  const x0 = Math.max(0, Math.floor(width * (cx - halfW)));
  const x1 = Math.min(width, Math.ceil(width * (cx + halfW)));
  const y0 = Math.max(0, Math.floor(height * (cy - halfH)));
  const y1 = Math.min(height, Math.ceil(height * (cy + halfH)));
  const rw = Math.max(4, x1 - x0);
  const rh = Math.max(4, y1 - y0);
  const total = rw * rh;

  const gray = new Float32Array(total);
  let lumSum = 0;
  let glarePixels = 0;
  let motionSum = 0;
  const canMeasureMotion = Boolean(prevGray && prevGray.length === total);

  let idx = 0;
  for (let y = y0; y < y0 + rh; y++) {
    for (let x = x0; x < x0 + rw; x++) {
      const p = (y * width + x) * 4;
      const lum = 0.299 * rgba[p]! + 0.587 * rgba[p + 1]! + 0.114 * rgba[p + 2]!;
      gray[idx] = lum;
      lumSum += lum;
      if (lum >= 247) glarePixels += 1;
      if (canMeasureMotion) {
        motionSum += Math.abs(lum - prevGray![idx]!);
      }
      idx += 1;
    }
  }

  const brightness = lumSum / total;
  const glareRatio = glarePixels / total;
  const motionDelta = canMeasureMotion ? motionSum / total : 0;

  let lapSum = 0;
  let lapSqSum = 0;
  let lapCount = 0;
  for (let y = 1; y < rh - 1; y++) {
    const row = y * rw;
    for (let x = 1; x < rw - 1; x++) {
      const c = row + x;
      const lap = -4 * gray[c]! + gray[c - 1]! + gray[c + 1]! + gray[c - rw]! + gray[c + rw]!;
      lapSum += lap;
      lapSqSum += lap * lap;
      lapCount += 1;
    }
  }

  const lapMean = lapCount > 0 ? lapSum / lapCount : 0;
  const sharpness = lapCount > 0 ? Math.max(0, lapSqSum / lapCount - lapMean * lapMean) : 0;

  // Puntaje compuesto para ráfaga anti-desenfoque
  const exposurePenalty = brightness < 38 ? 0.45 : brightness > 238 ? 0.6 : 1;
  const glarePenalty = Math.max(0.25, 1 - glareRatio * 1.8);
  const motionPenalty = Math.max(0.3, 1 - motionDelta / 38);
  const qualityScore = sharpness * exposurePenalty * glarePenalty * motionPenalty;

  if (brightness < 38) {
    return {
      status: 'TOO_DARK',
      ready: false,
      brightness: Math.round(brightness),
      sharpness: Math.round(sharpness),
      glareRatio: Number(glareRatio.toFixed(3)),
      motionDelta: Number(motionDelta.toFixed(1)),
      qualityScore: Math.round(qualityScore),
      hint: 'Poca luz · usa linterna',
      grayBuffer: gray
    };
  }

  if (glareRatio > 0.27) {
    return {
      status: 'GLARE',
      ready: false,
      brightness: Math.round(brightness),
      sharpness: Math.round(sharpness),
      glareRatio: Number(glareRatio.toFixed(3)),
      motionDelta: Number(motionDelta.toFixed(1)),
      qualityScore: Math.round(qualityScore),
      hint: 'Evita reflejo en envase',
      grayBuffer: gray
    };
  }

  if (motionDelta > 13.5) {
    return {
      status: 'MOVING',
      ready: false,
      brightness: Math.round(brightness),
      sharpness: Math.round(sharpness),
      glareRatio: Number(glareRatio.toFixed(3)),
      motionDelta: Number(motionDelta.toFixed(1)),
      qualityScore: Math.round(qualityScore),
      hint: 'Estabilizando pulso…',
      grayBuffer: gray
    };
  }

  if (sharpness < 34) {
    return {
      status: 'SOFT_FOCUS',
      ready: false,
      brightness: Math.round(brightness),
      sharpness: Math.round(sharpness),
      glareRatio: Number(glareRatio.toFixed(3)),
      motionDelta: Number(motionDelta.toFixed(1)),
      qualityScore: Math.round(qualityScore),
      hint: 'Toca el objeto para enfocar',
      grayBuffer: gray
    };
  }

  return {
    status: 'LOCKED',
    ready: true,
    brightness: Math.round(brightness),
    sharpness: Math.round(sharpness),
    glareRatio: Number(glareRatio.toFixed(3)),
    motionDelta: Number(motionDelta.toFixed(1)),
    qualityScore: Math.round(qualityScore),
    hint: 'Enfoque nítido · listo',
    grayBuffer: gray
  };
}

/** Calcula el rectángulo de recorte en píxeles nativos alrededor del punto de enfoque (0..1). */
export function computeRoiCropRect(
  srcW: number,
  srcH: number,
  focusPoint: FocusPointNormalized = { x: 0.5, y: 0.5 },
  cropFraction = 0.54
): { sx: number; sy: number; sw: number; sh: number } {
  const frac = Math.max(0.28, Math.min(0.92, cropFraction));
  const sw = Math.max(64, Math.round(srcW * frac));
  const sh = Math.max(64, Math.round(srcH * frac));
  const cx = Math.max(0, Math.min(1, focusPoint.x)) * srcW;
  const cy = Math.max(0, Math.min(1, focusPoint.y)) * srcH;
  const sx = Math.max(0, Math.min(srcW - sw, Math.round(cx - sw / 2)));
  const sy = Math.max(0, Math.min(srcH - sh, Math.round(cy - sh / 2)));
  return { sx, sy, sw, sh };
}

/**
 * Adaptación cromática amortiguada Von Kries / Gray-World (65 %) sobre un buffer RGBA:
 * neutraliza dominantes extremas de iluminación LED interior (naranja/roja/azul/tungsteno, ej. R=165 vs B=30)
 * para que objetos blancos/grises conserven su color real de fábrica en el recorte macro enviado a Visión IA.
 */
export function applyVonKriesColorConstancy(rgba: Uint8ClampedArray, width: number, height: number): boolean {
  const pxCount = width * height;
  if (pxCount < 16 || rgba.length < pxCount * 4) return false;

  let sumR = 0;
  let sumG = 0;
  let sumB = 0;
  for (let i = 0; i < rgba.length; i += 4) {
    sumR += rgba[i]!;
    sumG += rgba[i + 1]!;
    sumB += rgba[i + 2]!;
  }
  const mR = Math.max(12, sumR / pxCount);
  const mG = Math.max(12, sumG / pxCount);
  const mB = Math.max(12, sumB / pxCount);
  const maxC = Math.max(mR, mG, mB);
  const minC = Math.min(mR, mG, mB);

  // Activar solo cuando hay dominante cromática marcada de iluminación ambiental (>= 1.38x entre canales)
  if (maxC / minC < 1.38) return false;

  const avg = (mR + mG + mB) / 3;
  const gR = Math.min(2.35, Math.max(0.55, 1 + 0.65 * (avg / mR - 1)));
  const gG = Math.min(2.35, Math.max(0.55, 1 + 0.65 * (avg / mG - 1)));
  const gB = Math.min(2.35, Math.max(0.55, 1 + 0.65 * (avg / mB - 1)));

  for (let i = 0; i < rgba.length; i += 4) {
    rgba[i] = Math.max(0, Math.min(255, Math.round(rgba[i]! * gR)));
    rgba[i + 1] = Math.max(0, Math.min(255, Math.round(rgba[i + 1]! * gG)));
    rgba[i + 2] = Math.max(0, Math.min(255, Math.round(rgba[i + 2]! * gB)));
  }
  return true;
}

/**
 * Corrección cromática Von Kries + estiramiento suave de contraste (percentiles 2 % – 98 %)
 * exclusivamente sobre el recorte macro OCR (la foto principal de catálogo permanece natural).
 */
function enhanceMacroLabelContrast(ctx: CanvasRenderingContext2D, width: number, height: number): void {
  try {
    const imgData = ctx.getImageData(0, 0, width, height);
    const d = imgData.data;
    let mutated = applyVonKriesColorConstancy(d, width, height);

    const hist = new Uint32Array(256);
    const pxCount = width * height;
    for (let i = 0; i < d.length; i += 4) {
      const lum = Math.round(0.299 * d[i]! + 0.587 * d[i + 1]! + 0.114 * d[i + 2]!);
      hist[Math.max(0, Math.min(255, lum))] += 1;
    }
    const lowTarget = pxCount * 0.02;
    const highTarget = pxCount * 0.98;
    let acc = 0;
    let minLum = 0;
    let maxLum = 255;
    for (let i = 0; i < 256; i++) {
      acc += hist[i]!;
      if (acc >= lowTarget) {
        minLum = i;
        break;
      }
    }
    acc = 0;
    for (let i = 0; i < 256; i++) {
      acc += hist[i]!;
      if (acc >= highTarget) {
        maxLum = i;
        break;
      }
    }
    const span = maxLum - minLum;
    if (span >= 45 && span <= 185) {
      const scale = 242 / span;
      for (let i = 0; i < d.length; i += 4) {
        d[i] = Math.max(0, Math.min(255, Math.round((d[i]! - minLum) * scale + 6)));
        d[i + 1] = Math.max(0, Math.min(255, Math.round((d[i + 1]! - minLum) * scale + 6)));
        d[i + 2] = Math.max(0, Math.min(255, Math.round((d[i + 2]! - minLum) * scale + 6)));
      }
      mutated = true;
    }
    if (mutated) {
      ctx.putImageData(imgData, 0, 0);
    }
  } catch {
    /* continuar sin filtro si el canvas está restringido */
  }
}

function encodeCanvasBoundedJpeg(canvas: HTMLCanvasElement, initialQuality = 0.88, maxDataUrlLen = 760_000): string {
  let quality = initialQuality;
  let dataUrl = canvas.toDataURL('image/jpeg', quality);
  while (dataUrl.length > maxDataUrlLen && quality > 0.54) {
    quality -= 0.08;
    dataUrl = canvas.toDataURL('image/jpeg', quality);
  }
  return dataUrl;
}

/**
 * Decodifica códigos EAN-13 / UPC-A / EAN-8 / GTIN-14 en 2 escalas (imagen completa + recorte central nativo 1:1)
 * y filtra estrictamente mediante dígito verificador GS1 Mod-10.
 */
export async function detectGs1BarcodeMultiScale(
  source: HTMLVideoElement | HTMLImageElement | HTMLCanvasElement,
  focusPoint: FocusPointNormalized = { x: 0.5, y: 0.5 }
): Promise<ValidatedGs1Gtin | null> {
  if (typeof window === 'undefined') return null;
  const DetectorCtor = (window as any).BarcodeDetector;
  if (!DetectorCtor) return null;

  try {
    const detector = new DetectorCtor({
      formats: ['ean_13', 'ean_8', 'upc_a', 'upc_e', 'code_128', 'itf']
    });

    // 1) Intento directo sobre frame completo
    try {
      const directCodes = await detector.detect(source);
      if (Array.isArray(directCodes)) {
        for (const c of directCodes) {
          const validated = validateGs1Gtin(c?.rawValue);
          if (validated) return validated;
        }
      }
    } catch {
      /* intentar sobre recorte central */
    }

    // 2) Intento sobre recorte macro 1:1 a resolución nativa (detecta códigos pequeños hasta 2.5x más lejos)
    const srcW =
      source instanceof HTMLVideoElement
        ? source.videoWidth
        : source instanceof HTMLImageElement
          ? source.naturalWidth
          : source.width;
    const srcH =
      source instanceof HTMLVideoElement
        ? source.videoHeight
        : source instanceof HTMLImageElement
          ? source.naturalHeight
          : source.height;
    if (!srcW || !srcH) return null;

    const { sx, sy, sw, sh } = computeRoiCropRect(srcW, srcH, focusPoint, 0.56);
    const cropCanvas = document.createElement('canvas');
    const scale = Math.min(1, 960 / Math.max(sw, sh));
    cropCanvas.width = Math.max(120, Math.round(sw * scale));
    cropCanvas.height = Math.max(120, Math.round(sh * scale));
    const ctx = cropCanvas.getContext('2d');
    if (!ctx) return null;
    ctx.drawImage(source, sx, sy, sw, sh, 0, 0, cropCanvas.width, cropCanvas.height);

    const croppedCodes = await detector.detect(cropCanvas);
    if (Array.isArray(croppedCodes)) {
      for (const c of croppedCodes) {
        const validated = validateGs1Gtin(c?.rawValue);
        if (validated) return validated;
      }
    }
  } catch {
    /* BarcodeDetector no disponible en este entorno */
  }
  return null;
}

/**
 * Captura Piramidal Dual-Scale con Ráfaga Anti-Desenfoque (3 frames para video en vivo, 1 frame para imagen estática):
 *  - `fullDataUrl`: escena completa limpia (hasta 1280 px) ideal para foto de catálogo y contexto multi-objeto.
 *  - `roiCropDataUrl`: recorte macro 1:1 de alta densidad sobre el punto de enfoque con realce de contraste OCR.
 */
export async function captureDualScaleProductFrames(
  source: HTMLVideoElement | HTMLImageElement,
  options?: {
    focusPoint?: FocusPointNormalized;
    digitalZoom?: number; // 1 o 2 (cuando el hardware no soporta zoom nativo)
    burstCount?: number;
  }
): Promise<DualScaleCaptureResult> {
  const focusPoint = options?.focusPoint ?? { x: 0.5, y: 0.5 };
  const digitalZoom = Math.max(1, Math.min(2.5, options?.digitalZoom ?? 1));
  const isVideo = source instanceof HTMLVideoElement;
  const srcW = isVideo ? source.videoWidth : source.naturalWidth;
  const srcH = isVideo ? source.videoHeight : source.naturalHeight;
  if (!srcW || !srcH) {
    throw new Error('La cámara aún está enfocando. Espera un instante e intenta de nuevo.');
  }

  const burstCount = isVideo ? Math.max(1, Math.min(3, options?.burstCount ?? 3)) : 1;
  let bestCanvas: HTMLCanvasElement | null = null;
  let bestScore = -1;
  let bestSharpness = 0;

  const sampleCanvas = document.createElement('canvas');
  sampleCanvas.width = 160;
  sampleCanvas.height = Math.max(90, Math.round((srcH / srcW) * 160));
  const sampleCtx = sampleCanvas.getContext('2d', { willReadFrequently: true });

  for (let i = 0; i < burstCount; i++) {
    if (i > 0) {
      await new Promise<void>((r) => window.setTimeout(r, 55));
    }
    const frameCanvas = document.createElement('canvas');
    // Si hay zoom digital activo (> 1x), recortamos la ventana de captura alrededor del centro/enfoque
    const viewFrac = 1 / digitalZoom;
    const viewRect = digitalZoom > 1.02 ? computeRoiCropRect(srcW, srcH, focusPoint, viewFrac) : { sx: 0, sy: 0, sw: srcW, sh: srcH };
    frameCanvas.width = viewRect.sw;
    frameCanvas.height = viewRect.sh;
    const fCtx = frameCanvas.getContext('2d');
    if (!fCtx) continue;
    fCtx.fillStyle = '#FFFFFF';
    fCtx.fillRect(0, 0, viewRect.sw, viewRect.sh);
    fCtx.drawImage(source, viewRect.sx, viewRect.sy, viewRect.sw, viewRect.sh, 0, 0, viewRect.sw, viewRect.sh);

    let score = 100;
    let sharp = 100;
    if (sampleCtx) {
      sampleCtx.drawImage(frameCanvas, 0, 0, sampleCanvas.width, sampleCanvas.height);
      const rgba = sampleCtx.getImageData(0, 0, sampleCanvas.width, sampleCanvas.height).data;
      const metrics = evaluateProductOpticalFrame(rgba, sampleCanvas.width, sampleCanvas.height, null, { x: 0.5, y: 0.5 });
      score = metrics.qualityScore;
      sharp = metrics.sharpness;
    }

    if (score > bestScore || !bestCanvas) {
      bestScore = score;
      bestSharpness = sharp;
      bestCanvas = frameCanvas;
    }
  }

  if (!bestCanvas) {
    throw new Error('No se pudo procesar el fotograma del producto.');
  }

  // 1) Escena completa (máx. 1280 px) — colores fieles sin filtros para foto oficial de catálogo
  const maxFullDim = 1280;
  const fullScale = Math.min(1, maxFullDim / Math.max(bestCanvas.width, bestCanvas.height));
  const fullW = Math.max(96, Math.round(bestCanvas.width * fullScale));
  const fullH = Math.max(96, Math.round(bestCanvas.height * fullScale));
  const fullCanvas = document.createElement('canvas');
  fullCanvas.width = fullW;
  fullCanvas.height = fullH;
  const fullCtx = fullCanvas.getContext('2d');
  if (!fullCtx) throw new Error('No se pudo codificar la escena del producto.');
  fullCtx.fillStyle = '#FFFFFF';
  fullCtx.fillRect(0, 0, fullW, fullH);
  fullCtx.drawImage(bestCanvas, 0, 0, fullW, fullH);
  const fullDataUrl = encodeCanvasBoundedJpeg(fullCanvas, 0.86, 620_000);

  // 2) Recorte Macro 1:1 ROI (máx. 960 px directo desde píxeles nativos) para lectura OCR densa y logotipos finos
  const relativeFocus = digitalZoom > 1.02 ? { x: 0.5, y: 0.5 } : focusPoint;
  const roiRect = computeRoiCropRect(bestCanvas.width, bestCanvas.height, relativeFocus, 0.54);
  const roiScale = Math.min(1, 960 / Math.max(roiRect.sw, roiRect.sh));
  const roiW = Math.max(96, Math.round(roiRect.sw * roiScale));
  const roiH = Math.max(96, Math.round(roiRect.sh * roiScale));
  const roiCanvas = document.createElement('canvas');
  roiCanvas.width = roiW;
  roiCanvas.height = roiH;
  const roiCtx = roiCanvas.getContext('2d', { willReadFrequently: true });
  if (!roiCtx) throw new Error('No se pudo codificar el recorte macro.');
  roiCtx.fillStyle = '#FFFFFF';
  roiCtx.fillRect(0, 0, roiW, roiH);
  roiCtx.drawImage(bestCanvas, roiRect.sx, roiRect.sy, roiRect.sw, roiRect.sh, 0, 0, roiW, roiH);
  enhanceMacroLabelContrast(roiCtx, roiW, roiH);
  const roiCropDataUrl = encodeCanvasBoundedJpeg(roiCanvas, 0.85, 320_000);

  // 3) Decodificación GS1 Multi-Escala sobre el mejor fotograma capturado
  const detectedBarcode = await detectGs1BarcodeMultiScale(bestCanvas, relativeFocus);

  return {
    fullDataUrl,
    roiCropDataUrl,
    detectedBarcode,
    bestSharpness,
    burstFramesEvaluated: burstCount
  };
}

/**
 * Recorta una sub-región de alta nitidez alrededor de un punto `(x, y)` tocado por el usuario
 * en la pantalla de confirmación («Re-enfocar objeto aquí»).
 */
export async function cropDataUrlAroundPoint(
  sourceDataUrl: string,
  point: FocusPointNormalized,
  cropFraction = 0.5
): Promise<{ croppedDataUrl: string; focusBox2d: [number, number, number, number] }> {
  const img = await new Promise<HTMLImageElement>((resolve, reject) => {
    const el = new Image();
    el.onload = () => resolve(el);
    el.onerror = () => reject(new Error('No pudimos re-enfocar la captura.'));
    el.src = sourceDataUrl;
  });

  const srcW = img.naturalWidth || img.width;
  const srcH = img.naturalHeight || img.height;
  const rect = computeRoiCropRect(srcW, srcH, point, cropFraction);

  const canvas = document.createElement('canvas');
  const scale = Math.min(1, 960 / Math.max(rect.sw, rect.sh));
  canvas.width = Math.max(96, Math.round(rect.sw * scale));
  canvas.height = Math.max(96, Math.round(rect.sh * scale));
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) throw new Error('No pudimos preparar el recorte óptico.');
  ctx.fillStyle = '#FFFFFF';
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.drawImage(img, rect.sx, rect.sy, rect.sw, rect.sh, 0, 0, canvas.width, canvas.height);
  enhanceMacroLabelContrast(ctx, canvas.width, canvas.height);

  const ymin = Math.round((rect.sy / srcH) * 1000);
  const xmin = Math.round((rect.sx / srcW) * 1000);
  const ymax = Math.min(1000, Math.round(((rect.sy + rect.sh) / srcH) * 1000));
  const xmax = Math.min(1000, Math.round(((rect.sx + rect.sw) / srcW) * 1000));

  return {
    croppedDataUrl: encodeCanvasBoundedJpeg(canvas, 0.87, 340_000),
    focusBox2d: [ymin, xmin, ymax, xmax]
  };
}
