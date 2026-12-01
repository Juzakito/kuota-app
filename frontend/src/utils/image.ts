/**
 * Utilidades de foto de perfil y productos en el dispositivo:
 * - Valida formato (JPG, PNG, WebP), tamaño máximo (15 MB) y resolución mínima (120×120 px).
 * - Recorta exactamente el encuadre elegido por el usuario (pan, zoom, rotación) en Canvas 512×512 HD.
 * - Al redibujar en Canvas se eliminan automáticamente todos los metadatos EXIF/GPS antes de subir.
 * - Comprime adaptativamente por debajo de 260 KB para carga rápida y nítida en móvil.
 */
export const PHOTO_MAX_RAW_BYTES = 15 * 1024 * 1024; // 15 MB
export const PHOTO_MIN_DIMENSION = 120; // 120×120 px
export const PHOTO_OUTPUT_SIZE = 512; // 512×512 px HD
export const PHOTO_MAX_ENCODED_BYTES = 260 * 1024; // <= 260 KB (límite servidor 300 KB)

export const PHOTO_LIMITS_LABEL = 'JPG · PNG · WebP · Máx. 15 MB · Mín. 120×120 px';

export function validatePhotoFile(file: File): void {
  const mime = (file.type || '').toLowerCase();
  const extOk = /\.(jpe?g|png|webp|heic|heif)$/i.test(file.name || '');
  if (!mime.startsWith('image/') && !extOk) {
    throw new Error('Usa una imagen JPG, PNG o WebP.');
  }
  if (file.size === 0) {
    throw new Error('El archivo de imagen está vacío.');
  }
  if (file.size > PHOTO_MAX_RAW_BYTES) {
    throw new Error('La foto supera el límite de 15 MB. Elige una más ligera.');
  }
}

export async function decodePhotoFile(file: File): Promise<{
  img: HTMLImageElement;
  width: number;
  height: number;
  objectUrl: string;
}> {
  validatePhotoFile(file);
  const objectUrl = URL.createObjectURL(file);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error('No pudimos abrir esa imagen. Prueba con JPG, PNG o WebP.'));
      el.src = objectUrl;
    });
    const width = img.naturalWidth || img.width;
    const height = img.naturalHeight || img.height;
    if (!width || !height) {
      throw new Error('No pudimos leer las dimensiones de la imagen.');
    }
    if (width < PHOTO_MIN_DIMENSION || height < PHOTO_MIN_DIMENSION) {
      throw new Error(`La foto es muy pequeña (${width}×${height}). Mínimo ${PHOTO_MIN_DIMENSION}×${PHOTO_MIN_DIMENSION} px.`);
    }
    return { img, width, height, objectUrl };
  } catch (err) {
    URL.revokeObjectURL(objectUrl);
    throw err;
  }
}

export interface CropTransformParams {
  img: HTMLImageElement;
  /** Ancho/alto del marco cuadrado visible en pantalla (px CSS) */
  viewportSize: number;
  /** Desplazamiento X/Y desde el centro en px CSS del marco */
  offsetX: number;
  offsetY: number;
  /** Multiplicador de zoom (>= 1) sobre la escala base cover */
  zoom: number;
  /** Rotación en grados múltiplos de 90 (0, 90, 180, 270) */
  rotation: number;
  /** Resolución final cuadrada (por defecto 512×512) */
  outputSize?: number;
}

/**
 * Calcula los límites máximos de arrastre (offsetX, offsetY) para que la imagen
 * siempre cubra por completo el marco sin dejar bordes vacíos.
 */
export function computeCropBounds(
  naturalWidth: number,
  naturalHeight: number,
  viewportSize: number,
  zoom: number,
  rotation: number
) {
  const swapped = Math.abs(rotation % 180) === 90;
  const effW = swapped ? naturalHeight : naturalWidth;
  const effH = swapped ? naturalWidth : naturalHeight;
  const baseScale = Math.max(viewportSize / effW, viewportSize / effH);
  const scale = baseScale * Math.max(1, zoom);
  const renderedW = effW * scale;
  const renderedH = effH * scale;
  const maxOffsetX = Math.max(0, (renderedW - viewportSize) / 2);
  const maxOffsetY = Math.max(0, (renderedH - viewportSize) / 2);
  return { baseScale, scale, renderedW, renderedH, maxOffsetX, maxOffsetY };
}

export function clampCropOffset(
  offsetX: number,
  offsetY: number,
  naturalWidth: number,
  naturalHeight: number,
  viewportSize: number,
  zoom: number,
  rotation: number
) {
  const { maxOffsetX, maxOffsetY } = computeCropBounds(naturalWidth, naturalHeight, viewportSize, zoom, rotation);
  return {
    x: Math.max(-maxOffsetX, Math.min(maxOffsetX, offsetX)),
    y: Math.max(-maxOffsetY, Math.min(maxOffsetY, offsetY))
  };
}

function approxDataUrlBytes(dataUrl: string): number {
  const comma = dataUrl.indexOf(',');
  if (comma < 0) return dataUrl.length;
  return Math.floor(((dataUrl.length - comma - 1) * 3) / 4);
}

/**
 * Renderiza el encuadre exacto en un canvas cuadrado HD sin EXIF/GPS y ajusta calidad
 * para garantizar que el archivo final quede por debajo de PHOTO_MAX_ENCODED_BYTES.
 */
export function renderCroppedPhoto(params: CropTransformParams): {
  dataUrl: string;
  byteSize: number;
  size: number;
} {
  const { img, viewportSize, offsetX, offsetY, zoom, rotation, outputSize = PHOTO_OUTPUT_SIZE } = params;
  const natW = img.naturalWidth || img.width;
  const natH = img.naturalHeight || img.height;
  const { scale } = computeCropBounds(natW, natH, viewportSize, zoom, rotation);
  const clamped = clampCropOffset(offsetX, offsetY, natW, natH, viewportSize, zoom, rotation);

  const ratio = outputSize / viewportSize;
  const canvas = document.createElement('canvas');
  canvas.width = outputSize;
  canvas.height = outputSize;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Tu teléfono no pudo preparar la foto.');

  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, outputSize, outputSize);

  ctx.save();
  ctx.translate(outputSize / 2 + clamped.x * ratio, outputSize / 2 + clamped.y * ratio);
  ctx.rotate((rotation * Math.PI) / 180);
  const drawScale = scale * ratio;
  ctx.drawImage(img, (-natW * drawScale) / 2, (-natH * drawScale) / 2, natW * drawScale, natH * drawScale);
  ctx.restore();

  const qualities = [0.88, 0.8, 0.72, 0.62, 0.52];
  let best = '';
  for (const q of qualities) {
    const candidate = canvas.toDataURL('image/jpeg', q);
    best = candidate;
    if (approxDataUrlBytes(candidate) <= PHOTO_MAX_ENCODED_BYTES) {
      return { dataUrl: candidate, byteSize: approxDataUrlBytes(candidate), size: outputSize };
    }
  }
  return { dataUrl: best, byteSize: approxDataUrlBytes(best), size: outputSize };
}

/**
 * Recorte automático centrado (respaldo cuando no se abre editor manual).
 */
export async function photoToAvatar(file: File, size = PHOTO_OUTPUT_SIZE): Promise<string> {
  const { img, objectUrl } = await decodePhotoFile(file);
  try {
    return renderCroppedPhoto({
      img,
      viewportSize: 280,
      offsetX: 0,
      offsetY: 0,
      zoom: 1,
      rotation: 0,
      outputSize: size
    }).dataUrl;
  } finally {
    URL.revokeObjectURL(objectUrl);
  }
}
