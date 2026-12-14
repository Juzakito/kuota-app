// Escáner Kuota Lens IA · Reconocimiento Visual de Productos estilo Google Lens + Microsoft Visual Intelligence (Kuota v5.17).
// Sigue el ritmo visual Liquid Glass de Kuota (#E6EDFD / #FFFEFF / #1A3BB0 + modo oscuro Midnight Navy):
//  - Lector EAN-13/UPC en tiempo real mientras encuadras + captura de alta nitidez (1280 px) esperando frame real decodificado.
//  - Constelación animada de partículas Lens + telemetría óptica de 3 etapas (Lente EAN · OCR Denso · Google Search Grounding).
//  - Retícula espacial `box_2d` con física spring que se ajusta sobre el producto detectado + hotspots interactivos multi-producto.
//  - Guía interactiva integrada («Guía Lens») con animaciones fluidas para escaneo perfecto de abarrotes, moda, tecnología y platos.
import React, { useCallback, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { m, AnimatePresence, useReducedMotion } from 'framer-motion';
import {
  v3Api,
  type AiDetectedLensObject,
  type AiScannedProductDraft,
  type LensBox2D
} from '../api/v3';
import { useToast } from './toast-context';
import { hapticLight, hapticMedium, hapticSuccess } from '../lib/haptics';
import {
  AlertCircle,
  Barcode,
  BookOpen,
  Camera,
  CheckCircle2,
  Flashlight,
  Globe,
  ImagePlus,
  Layers,
  Loader2,
  Minus,
  Plus,
  RefreshCw,
  RotateCcw,
  ScanLine,
  Sparkles,
  Tag,
  X
} from 'lucide-react';

interface AiProductScannerModalProps {
  open: boolean;
  onClose: () => void;
  onProductAdded?: (catalogCount: number) => void;
  initialShowGuide?: boolean;
}

type ScannerStep = 'camera' | 'analyzing' | 'confirm' | 'done';

const PRODUCT_CATEGORIES = [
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
];

const LENS_SPARKLES = [
  { id: 1, x: '22%', y: '26%', delay: 0 },
  { id: 2, x: '74%', y: '22%', delay: 0.22 },
  { id: 3, x: '48%', y: '46%', delay: 0.44 },
  { id: 4, x: '28%', y: '70%', delay: 0.18 },
  { id: 5, x: '76%', y: '68%', delay: 0.36 },
  { id: 6, x: '54%', y: '80%', delay: 0.55 }
];

const LENS_GUIDE_STEPS = [
  {
    id: 'packaging',
    badge: 'Abarrotes y envases',
    title: 'Enfoca la cara frontal con marca y peso',
    detail: 'Nuestro motor OCR estilo Microsoft Read lee marca, variante y gramos/mililitros directamente de la etiqueta.',
    tip: 'Evita reflejos directos de foco sobre bolsas brillantes.'
  },
  {
    id: 'barcode',
    badge: 'Código de barras EAN',
    title: 'Bloqueo automático de código 775 / EAN-13',
    detail: 'Si el envase muestra su código de barras, el visor lo detecta en vivo y cruza el SKU oficial al instante.',
    tip: 'Aparecerá una píldora azul «EAN detectado» antes de disparar.'
  },
  {
    id: 'fashion_tech',
    badge: 'Moda, calzado y tecnología',
    title: 'Muestra el producto completo sobre fondo limpio',
    detail: 'Google Lens Grounding identifica modelos, cortes textiles, colores y sugiere precios reales en Soles (S/).',
    tip: 'Si tiene etiqueta colgante o caja con modelo, inclúyela en la toma.'
  },
  {
    id: 'multi',
    badge: 'Multi-objeto inteligente',
    title: 'Selecciona entre varios productos en una foto',
    detail: 'Si hay 2 o más artículos en el mostrador, toca los puntos luminosos sobre la foto para alternar entre ellos.',
    tip: 'Ideal para catalogar vitrinas o combos en segundos.'
  }
];

const PIPELINE_STAGES = [
  { id: 0, label: 'Lente óptico y detección espacial 2D' },
  { id: 1, label: 'Lectura OCR densa de marca y etiqueta' },
  { id: 2, label: 'Cruce comercial Google Lens y precio S/' }
];

async function compressImageToDataUrl(source: HTMLVideoElement | HTMLImageElement): Promise<string> {
  const srcW = source instanceof HTMLVideoElement ? source.videoWidth : source.naturalWidth;
  const srcH = source instanceof HTMLVideoElement ? source.videoHeight : source.naturalHeight;
  if (!srcW || !srcH) {
    throw new Error('La cámara aún está enfocando. Espera un instante e intenta de nuevo.');
  }
  const maxDim = 1280;
  const scale = Math.min(1, maxDim / Math.max(srcW, srcH));
  const targetW = Math.max(96, Math.round(srcW * scale));
  const targetH = Math.max(96, Math.round(srcH * scale));

  const canvas = document.createElement('canvas');
  canvas.width = targetW;
  canvas.height = targetH;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('No se pudo procesar la captura.');
  ctx.fillStyle = '#FFFFFF';
  ctx.fillRect(0, 0, targetW, targetH);
  ctx.drawImage(source, 0, 0, targetW, targetH);

  let quality = 0.86;
  let dataUrl = canvas.toDataURL('image/jpeg', quality);
  while (dataUrl.length > 780_000 && quality > 0.54) {
    quality -= 0.08;
    dataUrl = canvas.toDataURL('image/jpeg', quality);
  }
  return dataUrl;
}

function boxToCssPercent(box: LensBox2D | null | undefined): {
  top: string;
  left: string;
  width: string;
  height: string;
} {
  if (!box || box.length !== 4) {
    return { top: '12%', left: '14%', width: '72%', height: '76%' };
  }
  const [ymin, xmin, ymax, xmax] = box;
  const top = Math.max(4, Math.min(88, ymin / 10));
  const left = Math.max(4, Math.min(88, xmin / 10));
  const width = Math.max(12, Math.min(96 - left, (xmax - xmin) / 10));
  const height = Math.max(12, Math.min(96 - top, (ymax - ymin) / 10));
  return {
    top: `${top.toFixed(1)}%`,
    left: `${left.toFixed(1)}%`,
    width: `${width.toFixed(1)}%`,
    height: `${height.toFixed(1)}%`
  };
}

export const AiProductScannerModal: React.FC<AiProductScannerModalProps> = ({
  open,
  onClose,
  onProductAdded,
  initialShowGuide = false
}) => {
  const toast = useToast();
  const reduced = useReducedMotion();
  const videoRef = useRef<HTMLVideoElement>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const galleryInputRef = useRef<HTMLInputElement>(null);
  const nativeCameraInputRef = useRef<HTMLInputElement>(null);

  const [step, setStep] = useState<ScannerStep>('camera');
  const [showGuide, setShowGuide] = useState(initialShowGuide);
  const [guideIdx, setGuideIdx] = useState(0);
  const [pipelineStage, setPipelineStage] = useState(0);

  const [facingMode, setFacingMode] = useState<'environment' | 'user'>('environment');
  const [cameraReady, setCameraReady] = useState(false);
  const [cameraError, setCameraError] = useState<string | null>(null);
  const [torchSupported, setTorchSupported] = useState(false);
  const [torchOn, setTorchOn] = useState(false);
  const [liveBarcode, setLiveBarcode] = useState<string | null>(null);

  const [capturedDataUrl, setCapturedDataUrl] = useState<string | null>(null);
  const [draft, setDraft] = useState<AiScannedProductDraft | null>(null);
  const [selectedObjIdx, setSelectedObjIdx] = useState(0);
  const [saving, setSaving] = useState(false);
  const [savedCount, setSavedCount] = useState(0);
  const [lastAddedName, setLastAddedName] = useState('');

  // Campos editables de confirmación
  const [name, setName] = useState('');
  const [pricePen, setPricePen] = useState('');
  const [category, setCategory] = useState('General');
  const [description, setDescription] = useState('');
  const [stock, setStock] = useState<number>(12);
  const [sku, setSku] = useState('');
  const [tags, setTags] = useState<string[]>([]);
  const [activeBox, setActiveBox] = useState<LensBox2D | null>(null);
  const [useExistingUpdate, setUseExistingUpdate] = useState(false);

  useEffect(() => {
    if (!open || !initialShowGuide) return;
    const t = window.setTimeout(() => setShowGuide(true), 0);
    return () => window.clearTimeout(t);
  }, [open, initialShowGuide]);

  // Avance visual de telemetría de 3 capas mientras analiza
  useEffect(() => {
    if (!open || step !== 'analyzing') return;
    const t0 = window.setTimeout(() => setPipelineStage(0), 0);
    const t1 = window.setTimeout(() => setPipelineStage(1), 850);
    const t2 = window.setTimeout(() => setPipelineStage(2), 1900);
    return () => {
      window.clearTimeout(t0);
      window.clearTimeout(t1);
      window.clearTimeout(t2);
    };
  }, [open, step]);

  const releaseStream = useCallback(() => {
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((t) => t.stop());
      streamRef.current = null;
    }
  }, []);

  useEffect(() => {
    if (!open || step !== 'camera') {
      releaseStream();
      return;
    }
    let alive = true;
    let barcodeTimer: number | undefined;

    void (async () => {
      releaseStream();
      setCameraReady(false);
      setTorchSupported(false);
      setTorchOn(false);
      setCameraError(null);

      if (typeof navigator === 'undefined' || !navigator.mediaDevices?.getUserMedia) {
        if (alive) setCameraError('Usa «Tomar foto» o «Galería» abajo para capturar el producto.');
        return;
      }
      try {
        const stream = await navigator.mediaDevices.getUserMedia({
          audio: false,
          video: {
            facingMode: { ideal: facingMode },
            width: { ideal: 1600 },
            height: { ideal: 1200 }
          }
        });
        if (!alive) {
          stream.getTracks().forEach((t) => t.stop());
          return;
        }
        streamRef.current = stream;
        const videoEl = videoRef.current;
        if (videoEl) {
          videoEl.srcObject = stream;
          await new Promise<void>((resolve) => {
            if (videoEl.readyState >= 2 && videoEl.videoWidth > 0) {
              resolve();
              return;
            }
            const onLoaded = () => {
              videoEl.removeEventListener('loadeddata', onLoaded);
              resolve();
            };
            videoEl.addEventListener('loadeddata', onLoaded);
            window.setTimeout(() => {
              videoEl.removeEventListener('loadeddata', onLoaded);
              resolve();
            }, 1800);
          });
          await videoEl.play().catch(() => {});
        }
        if (!alive) return;

        const track = stream.getVideoTracks()[0];
        const caps = (track?.getCapabilities?.() ?? {}) as Record<string, any>;
        setTorchSupported(Boolean(caps.torch));
        if (Array.isArray(caps.focusMode) && caps.focusMode.includes('continuous')) {
          track.applyConstraints({ advanced: [{ focusMode: 'continuous' } as any] }).catch(() => {});
        }
        setCameraReady(true);

        // Escaneo continuo de códigos EAN-13 / UPC / QR estilo Google Lens en segundo plano
        const DetectorCtor = (window as any).BarcodeDetector;
        if (DetectorCtor && videoRef.current) {
          try {
            const detector = new DetectorCtor({
              formats: ['ean_13', 'ean_8', 'upc_a', 'upc_e', 'code_128', 'qr_code']
            });
            const pollBarcode = async () => {
              if (!alive || !streamRef.current || !videoRef.current) return;
              try {
                if (videoRef.current.readyState >= 2) {
                  const codes = await detector.detect(videoRef.current);
                  const rawVal = codes?.[0]?.rawValue ? String(codes[0].rawValue).trim() : '';
                  if (/^\d{8,14}$/.test(rawVal)) {
                    setLiveBarcode((prev) => {
                      if (prev !== rawVal) hapticLight();
                      return rawVal;
                    });
                  }
                }
              } catch {
                /* continuar */
              }
              if (alive && streamRef.current) {
                barcodeTimer = window.setTimeout(() => void pollBarcode(), 380);
              }
            };
            barcodeTimer = window.setTimeout(() => void pollBarcode(), 450);
          } catch {
            /* BarcodeDetector no soportado en este WebView */
          }
        }
      } catch {
        if (alive) {
          setCameraError('Permite el acceso a la cámara o usa «Tomar foto» / «Galería» abajo.');
        }
      }
    })();

    return () => {
      alive = false;
      if (barcodeTimer) window.clearTimeout(barcodeTimer);
      releaseStream();
    };
  }, [open, step, facingMode, releaseStream]);

  const toggleTorch = async () => {
    const track = streamRef.current?.getVideoTracks()?.[0];
    if (!track) return;
    const next = !torchOn;
    try {
      await track.applyConstraints({ advanced: [{ torch: next } as any] });
      setTorchOn(next);
    } catch {
      /* sin soporte torch dinámico */
    }
  };

  const applyDetectedObject = (obj: AiDetectedLensObject, parentDraft: AiScannedProductDraft, idx: number) => {
    setSelectedObjIdx(idx);
    setName(obj.name);
    setPricePen((obj.suggested_price_cents / 100).toFixed(2));
    setCategory(obj.category || parentDraft.category || 'General');
    setDescription(obj.description || parentDraft.description || '');
    setActiveBox(obj.box_2d ?? parentDraft.box_2d ?? null);
    if (idx > 0) {
      const catPre = (obj.category || 'PRD').slice(0, 3).toUpperCase();
      const nmPre = obj.name.replace(/[^A-Za-z0-9]/g, '').slice(0, 3).toUpperCase() || 'ITM';
      setSku(`${catPre}-${nmPre}-${Math.floor(100 + Math.random() * 899)}`);
      setUseExistingUpdate(false);
    } else {
      setSku(parentDraft.sku || '');
      setUseExistingUpdate(Boolean(parentDraft.duplicate_match));
    }
  };

  const applyScannedDraft = (d: AiScannedProductDraft) => {
    setDraft(d);
    setSelectedObjIdx(0);
    setName(d.name || '');
    setPricePen(((d.suggested_price_cents || 1500) / 100).toFixed(2));
    setCategory(d.category || 'General');
    setDescription(d.description || '');
    setStock(d.duplicate_match?.stock ?? 12);
    setSku(d.sku || '');
    setTags(d.tags || []);
    setActiveBox(d.box_2d ?? d.detected_objects?.[0]?.box_2d ?? null);
    setUseExistingUpdate(Boolean(d.duplicate_match));
    setStep('confirm');
  };

  const analyzeImage = async (dataUrl: string, hint?: string) => {
    setCapturedDataUrl(dataUrl);
    setStep('analyzing');
    try {
      const res = await v3Api.scanProductWithAi({
        image_base64: dataUrl,
        hint,
        detected_barcode: liveBarcode
      });
      hapticMedium();
      applyScannedDraft(res.scan);
    } catch (e: any) {
      toast.error(e?.message || 'No pudimos analizar la foto del producto. Intenta nuevamente.');
      setStep('camera');
    }
  };

  const handleCaptureVideo = async () => {
    if (!videoRef.current || !cameraReady) return;
    hapticLight();
    try {
      const dataUrl = await compressImageToDataUrl(videoRef.current);
      await analyzeImage(dataUrl);
    } catch (e: any) {
      toast.error(e?.message || 'No pudimos capturar la imagen.');
    }
  };

  const handleFilePicked = (ev: React.ChangeEvent<HTMLInputElement>) => {
    const file = ev.target.files?.[0];
    ev.target.value = '';
    if (!file) return;
    const isGenericCaptureName = /^(image|img|photo|captura|camera|dsc)[-_0-9]*\./i.test(file.name);
    const cleanHint = isGenericCaptureName ? undefined : file.name;
    const reader = new FileReader();
    reader.onload = () => {
      const img = new Image();
      img.onload = () => {
        compressImageToDataUrl(img)
          .then((dataUrl) => analyzeImage(dataUrl, cleanHint))
          .catch(() => toast.error('No pudimos procesar la foto seleccionada.'));
      };
      img.onerror = () => toast.error('Formato de imagen no compatible.');
      img.src = String(reader.result || '');
    };
    reader.readAsDataURL(file);
  };

  const handleConfirmSave = async () => {
    const cleanName = name.trim();
    const numericPen = Number(String(pricePen).replace(',', '.'));
    if (cleanName.length < 2) {
      toast.error('Ingresa o confirma el nombre del producto.');
      return;
    }
    if (!Number.isFinite(numericPen) || numericPen <= 0) {
      toast.error('Ingresa un precio válido en soles.');
      return;
    }
    setSaving(true);
    try {
      const res = await v3Api.confirmAiScannedProduct({
        name: cleanName,
        price_cents: Math.round(numericPen * 100),
        category,
        description: description.trim(),
        stock,
        sku: sku.trim() || null,
        tags,
        image_base64: capturedDataUrl,
        update_product_id: useExistingUpdate && draft?.duplicate_match ? draft.duplicate_match.product_id : null
      });
      hapticSuccess();
      setSavedCount((c) => c + 1);
      setLastAddedName(cleanName);
      onProductAdded?.(res.catalog_count);
      toast.success(res.updated_existing ? `Actualizado: ${cleanName}` : `Agregado: ${cleanName}`);
      setStep('done');
    } catch (e: any) {
      toast.error(e?.message || 'No pudimos guardar el producto en tu catálogo.');
    } finally {
      setSaving(false);
    }
  };

  const resetForNextScan = () => {
    setDraft(null);
    setCapturedDataUrl(null);
    setLiveBarcode(null);
    setActiveBox(null);
    setSelectedObjIdx(0);
    setStep('camera');
  };

  const handleCloseAll = () => {
    releaseStream();
    setStep('camera');
    setShowGuide(false);
    setDraft(null);
    setCapturedDataUrl(null);
    setLiveBarcode(null);
    setSavedCount(0);
    onClose();
  };

  if (typeof document === 'undefined') return null;

  const detectedList = draft?.detected_objects ?? [];
  const boxStyle = boxToCssPercent(activeBox);

  const providerBadgeLabel = !draft
    ? 'Kuota Lens IA'
    : draft.provider === 'KUOTA_LENS_GROUNDED'
      ? `Kuota Lens · Verificado Web (${Math.round(draft.confidence * 100)}%)`
      : draft.provider === 'BARCODE_REGISTRY'
        ? `Código EAN Verificado (${Math.round(draft.confidence * 100)}%)`
        : draft.provider === 'GEMINI_VISION'
          ? `Kuota Lens Vision · ${Math.round(draft.confidence * 100)}%`
          : `Visión IA · ${Math.round(draft.confidence * 100)}%`;

  return createPortal(
    <AnimatePresence>
      {open && (
        <m.div
          initial={{ opacity: 0, y: reduced ? 0 : 18 }}
          animate={{ opacity: 1, y: 0 }}
          exit={{ opacity: 0, y: reduced ? 0 : 14 }}
          transition={{ duration: 0.22, ease: [0.22, 1, 0.36, 1] }}
          role="dialog"
          aria-modal="true"
          aria-label="Escáner IA de productos"
          className="fixed inset-0 z-[90] bg-[#E6EDFD] text-[#0B2545] flex flex-col justify-between overflow-hidden"
        >
          {/* Dos selectores nativos separados: Galería (image/*) y Cámara nativa Android (capture) */}
          <input
            ref={galleryInputRef}
            type="file"
            accept="image/*"
            onChange={handleFilePicked}
            className="hidden"
          />
          <input
            ref={nativeCameraInputRef}
            type="file"
            accept="image/*"
            capture="environment"
            onChange={handleFilePicked}
            className="hidden"
          />

          {/* Cabecera Liquid Glass al mismo ritmo visual de toda la app Kuota */}
          <div className="px-4 pt-[max(14px,env(safe-area-inset-top))] pb-3 bg-[#E6EDFD]/92 backdrop-blur-md border-b border-[#AFC5F6]/50 flex items-center justify-between gap-2 shrink-0">
            <div className="flex items-center gap-2.5 min-w-0">
              <m.span
                animate={reduced ? undefined : { rotate: step === 'analyzing' ? [0, 12, -12, 0] : 0 }}
                transition={{ repeat: step === 'analyzing' ? Infinity : 0, duration: 1.6 }}
                className="w-9 h-9 rounded-full bg-[#1A3BB0] text-white flex items-center justify-center shrink-0 shadow-xs"
              >
                <Sparkles size={17} />
              </m.span>
              <div className="min-w-0">
                <h2 className="font-display text-sm font-bold text-[#0B2545] truncate">Escáner Kuota Lens IA</h2>
                <p className="text-[11px] text-[#4A5F7E] truncate">
                  {step === 'camera'
                    ? 'Lente óptico + OCR de empaque + EAN'
                    : step === 'analyzing'
                      ? 'Analizando imagen y verificando producto…'
                      : step === 'confirm'
                        ? 'Confirma si el producto reconocido es correcto'
                        : 'Guardado en tu catálogo y Tienda Agentic'}
                </p>
              </div>
            </div>

            <div className="flex items-center gap-1.5 shrink-0">
              <button
                type="button"
                onClick={() => {
                  hapticLight();
                  setShowGuide((v) => !v);
                }}
                className={`h-8 px-2.5 rounded-full text-[11px] font-semibold inline-flex items-center gap-1 cursor-pointer transition ${
                  showGuide
                    ? 'bg-[#1A3BB0] text-white'
                    : 'bg-[#FFFEFF] text-[#1A3BB0] border border-[#AFC5F6]/80'
                }`}
              >
                <BookOpen size={12} />
                <span>Guía</span>
              </button>

              {savedCount > 0 && (
                <span className="px-2.5 py-1 rounded-full bg-emerald-500/15 border border-emerald-500/35 text-emerald-700 text-[11px] font-bold">
                  +{savedCount}
                </span>
              )}

              <button
                type="button"
                aria-label="Cerrar escáner"
                onClick={handleCloseAll}
                className="w-9 h-9 rounded-full bg-[#FFFEFF] border border-[#AFC5F6]/75 text-[#0B2545] flex items-center justify-center cursor-pointer active:scale-95 transition"
              >
                <X size={17} />
              </button>
            </div>
          </div>

          {/* PASO 1 · Visor óptico en vivo estilo Google Lens */}
          {step === 'camera' && (
            <div className="flex-1 flex flex-col justify-between p-4 min-h-0 gap-3">
              <div className="relative flex-1 min-h-[260px] rounded-[28px] overflow-hidden bg-[#0A1833] border-2 border-[#AFC5F6]/75 shadow-[0_12px_32px_rgba(11,37,69,0.14)] flex items-center justify-center">
                <video
                  ref={videoRef}
                  playsInline
                  muted
                  autoPlay
                  className={`w-full h-full object-cover transition-opacity duration-300 ${cameraReady ? 'opacity-100' : 'opacity-0'}`}
                />

                {/* Retícula respirante estilo Google Lens + puntos de enfoque */}
                <m.div
                  animate={reduced ? undefined : { scale: [1, 1.018, 1] }}
                  transition={{ repeat: Infinity, duration: 2.6, ease: 'easeInOut' }}
                  className="pointer-events-none absolute inset-6 rounded-[24px] border border-white/25"
                >
                  <span className="kuota-qr-corner tl !border-white !w-7 !h-7" />
                  <span className="kuota-qr-corner tr !border-white !w-7 !h-7" />
                  <span className="kuota-qr-corner bl !border-white !w-7 !h-7" />
                  <span className="kuota-qr-corner br !border-white !w-7 !h-7" />
                </m.div>

                {/* Píldora animada cuando el lector EAN detecta un código de barras en vivo */}
                <AnimatePresence>
                  {liveBarcode && (
                    <m.div
                      initial={{ opacity: 0, y: -12, scale: 0.92 }}
                      animate={{ opacity: 1, y: 0, scale: 1 }}
                      exit={{ opacity: 0, y: -8 }}
                      className="absolute top-3 left-3 px-3 py-1.5 rounded-full bg-[#1A3BB0]/92 backdrop-blur-md border border-white/30 text-white text-[11px] font-semibold inline-flex items-center gap-1.5 shadow-md"
                    >
                      <Barcode size={13} />
                      <span>EAN detectado · {liveBarcode}</span>
                    </m.div>
                  )}
                </AnimatePresence>

                {!cameraReady && (
                  <div className="absolute inset-0 p-6 flex flex-col items-center justify-center text-center space-y-3.5">
                    <m.div
                      animate={reduced ? undefined : { scale: [1, 1.08, 1] }}
                      transition={{ repeat: Infinity, duration: 2 }}
                      className="w-14 h-14 rounded-full bg-[#1A3BB0]/45 border border-[#AFC5F6]/40 flex items-center justify-center"
                    >
                      <Camera size={24} className="text-white" />
                    </m.div>
                    <p className="text-xs text-[#E6EDFD] max-w-[255px] leading-relaxed">
                      {cameraError || 'Activando lente óptico de alta definición…'}
                    </p>
                    <div className="flex items-center gap-2 flex-wrap justify-center">
                      <button
                        type="button"
                        onClick={() => nativeCameraInputRef.current?.click()}
                        className="px-4 h-10 rounded-full bg-[#FFFEFF] text-[#1A3BB0] font-display text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer shadow-xs"
                      >
                        <Camera size={14} /> Tomar foto
                      </button>
                      <button
                        type="button"
                        onClick={() => galleryInputRef.current?.click()}
                        className="px-4 h-10 rounded-full bg-white/14 border border-white/25 text-white font-display text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
                      >
                        <ImagePlus size={14} /> Elegir de galería
                      </button>
                    </div>
                  </div>
                )}

                {/* Controles flotantes de linterna y cambio de lente */}
                {cameraReady && (
                  <div className="absolute top-3 right-3 flex items-center gap-2">
                    {torchSupported && (
                      <button
                        type="button"
                        onClick={() => void toggleTorch()}
                        aria-label="Linterna"
                        className={`w-9 h-9 rounded-full flex items-center justify-center cursor-pointer transition ${
                          torchOn ? 'bg-amber-400 text-[#0B2545]' : 'bg-black/45 text-white border border-white/25'
                        }`}
                      >
                        <Flashlight size={16} />
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => setFacingMode((mode) => (mode === 'environment' ? 'user' : 'environment'))}
                      aria-label="Cambiar cámara"
                      className="w-9 h-9 rounded-full bg-black/45 text-white border border-white/25 flex items-center justify-center cursor-pointer"
                    >
                      <RefreshCw size={15} />
                    </button>
                  </div>
                )}

                {/* Pista inferior estilo Google Lens dentro del visor */}
                <div className="pointer-events-none absolute bottom-3 inset-x-4 flex justify-center">
                  <span className="px-3 py-1 rounded-full bg-black/50 backdrop-blur-md border border-white/15 text-[11px] font-medium text-white/95">
                    Centra la marca, etiqueta o producto completo
                  </span>
                </div>
              </div>

              {/* Barra inferior Liquid Glass de disparo + galería + guía */}
              <div className="px-3 py-2.5 pb-[max(10px,env(safe-area-inset-bottom))] rounded-[24px] kuota-card flex items-center justify-between gap-3 shrink-0">
                <button
                  type="button"
                  onClick={() => galleryInputRef.current?.click()}
                  className="h-11 px-3.5 rounded-full bg-[#E6EDFD] text-[#0B2545] text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer active:scale-95 transition"
                >
                  <ImagePlus size={15} className="text-[#1A3BB0]" />
                  <span>Galería</span>
                </button>

                <m.button
                  type="button"
                  whileTap={reduced ? undefined : { scale: 0.91 }}
                  onClick={() => {
                    if (cameraReady) void handleCaptureVideo();
                    else nativeCameraInputRef.current?.click();
                  }}
                  aria-label="Capturar foto del producto"
                  className="w-16 h-16 rounded-full bg-[#FFFEFF] border-2 border-[#AFC5F6] p-1.5 flex items-center justify-center shadow-[0_6px_22px_rgba(26,59,176,0.28)] cursor-pointer"
                >
                  <span className="w-full h-full rounded-full lg-btn-primary flex items-center justify-center text-white">
                    <Camera size={24} />
                  </span>
                </m.button>

                <button
                  type="button"
                  onClick={() => setShowGuide(true)}
                  className="h-11 px-3.5 rounded-full bg-[#E6EDFD] text-[#1A3BB0] text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer active:scale-95 transition"
                >
                  <Sparkles size={14} />
                  <span>Consejos</span>
                </button>
              </div>
            </div>
          )}

          {/* PASO 2 · Análisis óptico con constelación Google Lens + telemetría de 3 capas */}
          {step === 'analyzing' && (
            <div className="flex-1 flex flex-col items-center justify-center p-5 space-y-5">
              <m.div
                initial={{ scale: 0.94, opacity: 0 }}
                animate={{ scale: 1, opacity: 1 }}
                className="relative w-60 h-60 rounded-[30px] overflow-hidden border-2 border-[#1A3BB0] shadow-[0_14px_38px_rgba(26,59,176,0.26)] bg-[#0A1833]"
              >
                {capturedDataUrl && (
                  <img src={capturedDataUrl} alt="Producto capturado" className="w-full h-full object-cover" />
                )}

                {/* Barrido láser óptico */}
                <div className="kuota-kyc-beam" />

                {/* Constelación de partículas luminosas estilo Google Lens */}
                {!reduced &&
                  LENS_SPARKLES.map((sp) => (
                    <m.span
                      key={sp.id}
                      style={{ left: sp.x, top: sp.y }}
                      animate={{
                        scale: [0.5, 1.35, 0.6],
                        opacity: [0.25, 1, 0.3]
                      }}
                      transition={{
                        repeat: Infinity,
                        duration: 1.5,
                        delay: sp.delay,
                        ease: 'easeInOut'
                      }}
                      className="pointer-events-none absolute w-2.5 h-2.5 rounded-full bg-white shadow-[0_0_12px_#60A5FA]"
                    />
                  ))}
              </m.div>

              {/* Tarjeta Liquid Glass de telemetría en vivo */}
              <div className="w-full max-w-xs p-4 rounded-[24px] kuota-card space-y-2.5">
                <p className="font-display text-sm font-bold text-[#0B2545] flex items-center gap-2">
                  <Loader2 size={16} className="animate-spin text-[#1A3BB0] shrink-0" />
                  <span>Identificando con Kuota Lens…</span>
                </p>
                <div className="space-y-1.5">
                  {PIPELINE_STAGES.map((st) => {
                    const done = pipelineStage > st.id;
                    const active = pipelineStage === st.id;
                    return (
                      <div
                        key={st.id}
                        className={`flex items-center gap-2 px-2.5 py-1.5 rounded-[12px] text-[11.5px] transition-all ${
                          active
                            ? 'bg-[#E6EDFD] text-[#1A3BB0] font-semibold'
                            : done
                              ? 'text-emerald-700 font-medium'
                              : 'text-[#4A5F7E]/70'
                        }`}
                      >
                        {done ? (
                          <CheckCircle2 size={13} className="text-emerald-600 shrink-0" />
                        ) : (
                          <span
                            className={`w-2 h-2 rounded-full shrink-0 ${
                              active ? 'bg-[#1A3BB0] animate-pulse' : 'bg-[#AFC5F6]'
                            }`}
                          />
                        )}
                        <span className="truncate">{st.label}</span>
                      </div>
                    );
                  })}
                </div>
              </div>
            </div>
          )}

          {/* PASO 3 · Confirmación visual con retícula espacial `box_2d` + edición rápida */}
          {step === 'confirm' && draft && (
            <m.div
              initial={{ opacity: 0, y: 12 }}
              animate={{ opacity: 1, y: 0 }}
              className="flex-1 overflow-y-auto px-4 py-3 pb-[max(20px,env(safe-area-inset-bottom))] space-y-3.5"
            >
              {/* Visor interactivo con encuadre espacial Google Lens (`box_2d`) y hotspots multi-objeto */}
              <div className="p-3.5 rounded-[26px] kuota-card space-y-3">
                <div className="flex items-start gap-3.5">
                  {capturedDataUrl && (
                    <div className="relative w-28 h-28 rounded-[20px] overflow-hidden bg-[#0A1833] border border-[#AFC5F6] shrink-0">
                      <img src={capturedDataUrl} alt={name || 'Captura'} className="w-full h-full object-cover" />

                      {/* Retícula animada `box_2d` ajustada al objeto detectado */}
                      {draft.recognized && (
                        <m.div
                          initial={
                            reduced
                              ? false
                              : { top: '6%', left: '6%', width: '88%', height: '88%', opacity: 0.4 }
                          }
                          animate={{
                            top: boxStyle.top,
                            left: boxStyle.left,
                            width: boxStyle.width,
                            height: boxStyle.height,
                            opacity: 1
                          }}
                          transition={{ type: 'spring', stiffness: 300, damping: 26 }}
                          className="pointer-events-none absolute rounded-[10px] border-2 border-white shadow-[0_0_0_200px_rgba(11,37,69,0.28)]"
                        />
                      )}

                      {/* Hotspots interactivos si Lens detectó 2+ productos en la misma foto */}
                      {detectedList.length > 1 &&
                        detectedList.map((obj, idx) => {
                          if (!obj.box_2d) return null;
                          const cy = Math.min(90, Math.max(10, (obj.box_2d[0] + obj.box_2d[2]) / 20));
                          const cx = Math.min(90, Math.max(10, (obj.box_2d[1] + obj.box_2d[3]) / 20));
                          const isSel = idx === selectedObjIdx;
                          return (
                            <button
                              key={obj.id}
                              type="button"
                              aria-label={`Seleccionar ${obj.name}`}
                              onClick={() => {
                                hapticLight();
                                applyDetectedObject(obj, draft, idx);
                              }}
                              style={{ top: `${cy}%`, left: `${cx}%` }}
                              className={`-translate-x-1/2 -translate-y-1/2 absolute w-5 h-5 rounded-full flex items-center justify-center cursor-pointer transition ${
                                isSel
                                  ? 'bg-[#1A3BB0] border-2 border-white scale-110 shadow-md'
                                  : 'bg-white/90 border border-[#1A3BB0]'
                              }`}
                            >
                              <span className={`w-1.5 h-1.5 rounded-full ${isSel ? 'bg-white' : 'bg-[#1A3BB0]'}`} />
                            </button>
                          );
                        })}
                    </div>
                  )}

                  <div className="min-w-0 flex-1 space-y-1.5">
                    <div className="flex items-center gap-1.5 flex-wrap">
                      <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full bg-[#E6EDFD] text-[#1A3BB0] text-[10.5px] font-bold">
                        {draft.grounding_verified ? <Globe size={11} /> : <ScanLine size={11} />}
                        <span>{providerBadgeLabel}</span>
                      </span>
                    </div>

                    <p className="font-display text-sm font-bold text-[#0B2545] leading-snug">
                      {draft.recognized
                        ? '¿Es correcto el producto reconocido?'
                        : 'No distinguimos el producto con nitidez'}
                    </p>
                    <p className="text-[11.5px] text-[#4A5F7E] leading-snug line-clamp-2">
                      {draft.visual_summary}
                    </p>

                    {draft.ocr_text && (
                      <p className="text-[10.5px] font-mono text-[#1A3BB0] bg-[#E6EDFD]/70 px-2 py-1 rounded-[10px] truncate">
                        OCR: {draft.ocr_text}
                      </p>
                    )}
                  </div>
                </div>

                {/* Selector rápido de objetos cuando hay 2+ productos en la toma */}
                {detectedList.length > 1 && (
                  <div className="pt-2 border-t border-[#AFC5F6]/40 space-y-1.5">
                    <p className="text-[11px] font-semibold text-[#1A3BB0] flex items-center gap-1">
                      <Layers size={12} /> Detectamos {detectedList.length} productos en la imagen · elige cuál agregar:
                    </p>
                    <div className="flex gap-1.5 overflow-x-auto pb-0.5">
                      {detectedList.map((obj, idx) => (
                        <button
                          key={obj.id}
                          type="button"
                          onClick={() => {
                            hapticLight();
                            applyDetectedObject(obj, draft, idx);
                          }}
                          className={`px-3 py-1.5 rounded-full text-[11px] font-semibold whitespace-nowrap cursor-pointer transition ${
                            selectedObjIdx === idx
                              ? 'bg-[#1A3BB0] text-white'
                              : 'bg-[#E6EDFD] text-[#0B2545]'
                          }`}
                        >
                          {obj.name}
                        </button>
                      ))}
                    </div>
                  </div>
                )}
              </div>

              {/* Aviso inteligente si ya existe un producto similar */}
              {draft.duplicate_match && (
                <div className="p-3.5 rounded-[22px] kuota-card-soft space-y-2">
                  <div className="flex items-start gap-2">
                    <AlertCircle size={15} className="text-[#1A3BB0] shrink-0 mt-0.5" />
                    <p className="text-xs text-[#0B2545] leading-snug">
                      Ya tienes <strong>{draft.duplicate_match.name}</strong> en tu catálogo (S/{' '}
                      {(draft.duplicate_match.price_cents / 100).toFixed(2)}).
                    </p>
                  </div>
                  <div className="grid grid-cols-2 gap-1.5">
                    <button
                      type="button"
                      onClick={() => setUseExistingUpdate(true)}
                      className={`py-2 rounded-full text-[11px] font-semibold cursor-pointer transition ${
                        useExistingUpdate ? 'bg-[#1A3BB0] text-white' : 'bg-[#FFFEFF] text-[#0B2545]'
                      }`}
                    >
                      Actualizar existente
                    </button>
                    <button
                      type="button"
                      onClick={() => setUseExistingUpdate(false)}
                      className={`py-2 rounded-full text-[11px] font-semibold cursor-pointer transition ${
                        !useExistingUpdate ? 'bg-[#1A3BB0] text-white' : 'bg-[#FFFEFF] text-[#0B2545]'
                      }`}
                    >
                      Crear como nuevo
                    </button>
                  </div>
                </div>
              )}

              {/* Campos prellenados por Kuota Lens (editables en 1 toque antes de confirmar) */}
              <div className="p-4 rounded-[24px] kuota-card space-y-3">
                <div>
                  <label htmlFor="ai-prod-name" className="text-[11px] font-semibold text-[#4A5F7E]">
                    Producto reconocido
                  </label>
                  <input
                    id="ai-prod-name"
                    type="text"
                    placeholder="Ej. Leche Gloria Azul 390 g"
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                    className="mt-1 w-full h-11 px-3.5 rounded-[14px] bg-[#E6EDFD]/60 border border-[#AFC5F6]/80 text-sm font-semibold text-[#0B2545] outline-none focus:border-[#1A3BB0]"
                  />
                </div>

                <div className="grid grid-cols-2 gap-2.5">
                  <div>
                    <label htmlFor="ai-prod-price" className="text-[11px] font-semibold text-[#4A5F7E]">
                      Precio de venta (S/)
                    </label>
                    <input
                      id="ai-prod-price"
                      type="number"
                      step="0.10"
                      min="0.50"
                      value={pricePen}
                      onChange={(e) => setPricePen(e.target.value)}
                      className="mt-1 w-full h-11 px-3.5 rounded-[14px] bg-[#E6EDFD]/60 border border-[#AFC5F6]/80 text-sm font-bold text-[#0B2545] tabular-nums outline-none focus:border-[#1A3BB0]"
                    />
                  </div>

                  <div>
                    <span className="block text-[11px] font-semibold text-[#4A5F7E]">Stock disponible</span>
                    <div className="mt-1 h-11 px-2 rounded-[14px] bg-[#E6EDFD]/60 border border-[#AFC5F6]/80 flex items-center justify-between">
                      <button
                        type="button"
                        aria-label="Restar stock"
                        onClick={() => setStock((s) => Math.max(0, s - 1))}
                        className="w-8 h-8 rounded-full bg-[#FFFEFF] text-[#0B2545] border border-[#AFC5F6]/70 flex items-center justify-center cursor-pointer"
                      >
                        <Minus size={14} />
                      </button>
                      <span className="font-display text-sm font-bold text-[#0B2545] tabular-nums">{stock}</span>
                      <button
                        type="button"
                        aria-label="Sumar stock"
                        onClick={() => setStock((s) => s + 1)}
                        className="w-8 h-8 rounded-full bg-[#1A3BB0] text-white flex items-center justify-center cursor-pointer"
                      >
                        <Plus size={14} />
                      </button>
                    </div>
                  </div>
                </div>

                <div className="grid grid-cols-2 gap-2.5">
                  <div>
                    <label htmlFor="ai-prod-cat" className="text-[11px] font-semibold text-[#4A5F7E]">
                      Categoría
                    </label>
                    <select
                      id="ai-prod-cat"
                      value={category}
                      onChange={(e) => setCategory(e.target.value)}
                      className="mt-1 w-full h-10 px-3 rounded-[14px] bg-[#E6EDFD]/60 border border-[#AFC5F6]/80 text-xs font-semibold text-[#0B2545] outline-none"
                    >
                      {PRODUCT_CATEGORIES.map((c) => (
                        <option key={c} value={c}>
                          {c}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label htmlFor="ai-prod-sku" className="text-[11px] font-semibold text-[#4A5F7E]">
                      Código EAN / SKU
                    </label>
                    <input
                      id="ai-prod-sku"
                      type="text"
                      value={sku}
                      onChange={(e) => setSku(e.target.value)}
                      className="mt-1 w-full h-10 px-3 rounded-[14px] bg-[#E6EDFD]/60 border border-[#AFC5F6]/80 font-mono text-xs text-[#0B2545] outline-none"
                    />
                  </div>
                </div>

                <div>
                  <label htmlFor="ai-prod-desc" className="text-[11px] font-semibold text-[#4A5F7E]">
                    Descripción para Tienda Agentic y WhatsApp
                  </label>
                  <textarea
                    id="ai-prod-desc"
                    rows={2}
                    value={description}
                    onChange={(e) => setDescription(e.target.value)}
                    className="mt-1 w-full p-3 rounded-[14px] bg-[#E6EDFD]/60 border border-[#AFC5F6]/80 text-xs text-[#0B2545] outline-none"
                  />
                </div>

                {tags.length > 0 && (
                  <div className="flex items-center gap-1.5 flex-wrap">
                    <Tag size={12} className="text-[#1A3BB0]" />
                    {tags.map((tg) => (
                      <span
                        key={tg}
                        className="px-2.5 py-0.5 rounded-full bg-[#E6EDFD] text-[10.5px] font-semibold text-[#1A3BB0]"
                      >
                        #{tg}
                      </span>
                    ))}
                  </div>
                )}
              </div>

              {/* Botones de confirmación explícita */}
              <div className="space-y-2 pt-0.5">
                <m.button
                  type="button"
                  whileTap={reduced ? undefined : { scale: 0.98 }}
                  disabled={saving}
                  onClick={() => void handleConfirmSave()}
                  className="w-full h-13 rounded-full lg-btn-primary text-white font-display font-semibold text-sm flex items-center justify-center gap-2 cursor-pointer disabled:opacity-60"
                >
                  {saving ? (
                    <>
                      <Loader2 size={17} className="animate-spin" />
                      <span>Agregando a tu catálogo…</span>
                    </>
                  ) : (
                    <>
                      <CheckCircle2 size={18} />
                      <span>Sí, es correcto · Agregar a mi catálogo</span>
                    </>
                  )}
                </m.button>

                <button
                  type="button"
                  disabled={saving}
                  onClick={resetForNextScan}
                  className="w-full h-11 rounded-full bg-[#FFFEFF] border border-[#AFC5F6] text-[#0B2545] font-display text-xs font-semibold flex items-center justify-center gap-1.5 cursor-pointer"
                >
                  <RotateCcw size={14} />
                  <span>No es este producto · Tomar otra foto</span>
                </button>
              </div>
            </m.div>
          )}

          {/* PASO 4 · Agregado con éxito (permite escaneo continuo en lote) */}
          {step === 'done' && (
            <m.div
              initial={{ opacity: 0, scale: 0.96 }}
              animate={{ opacity: 1, scale: 1 }}
              className="flex-1 flex flex-col items-center justify-center p-6 text-center space-y-5"
            >
              <div className="p-6 rounded-[28px] kuota-card w-full max-w-xs space-y-4 flex flex-col items-center">
                <m.div
                  initial={reduced ? false : { scale: 0.5 }}
                  animate={{ scale: 1 }}
                  transition={{ type: 'spring', stiffness: 360, damping: 20 }}
                  className="w-16 h-16 rounded-full bg-emerald-500/15 border border-emerald-500/35 text-emerald-600 flex items-center justify-center"
                >
                  <CheckCircle2 size={34} />
                </m.div>
                <div className="space-y-1.5">
                  <h3 className="font-display text-lg font-bold text-[#0B2545]">¡Agregado a tu catálogo!</h3>
                  <p className="text-xs text-[#4A5F7E] leading-relaxed">
                    <strong>{lastAddedName}</strong> ya está activo con foto e índice semántico en tu Tienda Agentic Commerce, Agente WhatsApp y POS.
                  </p>
                </div>
                <div className="w-full space-y-2 pt-1">
                  <button
                    type="button"
                    onClick={resetForNextScan}
                    className="w-full h-12 rounded-full lg-btn-primary text-white font-display font-semibold text-xs flex items-center justify-center gap-2 cursor-pointer"
                  >
                    <Camera size={16} />
                    <span>Escanear otro producto</span>
                  </button>
                  <button
                    type="button"
                    onClick={handleCloseAll}
                    className="w-full h-11 rounded-full bg-[#E6EDFD] text-[#0B2545] font-display text-xs font-semibold cursor-pointer"
                  >
                    Terminar ({savedCount} {savedCount === 1 ? 'producto' : 'productos'})
                  </button>
                </div>
              </div>
            </m.div>
          )}

          {/* Hoja flotante interactiva: Guía de Escaneo y Productos estilo Apple Liquid Glass */}
          <AnimatePresence>
            {showGuide && (
              <div className="fixed inset-0 z-[95] flex flex-col justify-end items-center p-3.5">
                <m.div
                  aria-hidden="true"
                  initial={{ opacity: 0 }}
                  animate={{ opacity: 1 }}
                  exit={{ opacity: 0 }}
                  onClick={() => setShowGuide(false)}
                  className="fixed inset-0 bg-[#061026]/45 backdrop-blur-[4px] cursor-pointer"
                />
                <m.section
                  role="dialog"
                  aria-modal="true"
                  aria-label="Guía de escaneo de productos"
                  initial={reduced ? { opacity: 0 } : { opacity: 0, y: 36, scale: 0.96 }}
                  animate={{ opacity: 1, y: 0, scale: 1 }}
                  exit={reduced ? { opacity: 0 } : { opacity: 0, y: 28, scale: 0.96 }}
                  transition={{ type: 'spring', stiffness: 350, damping: 28 }}
                  className="relative z-10 w-full max-w-sm lg-surface-strong rounded-[28px] p-4.5 space-y-3.5 text-[#0B2545]"
                >
                  <div className="flex items-center justify-between">
                    <span className="inline-flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wider text-[#1A3BB0]">
                      <Sparkles size={13} /> Guía Kuota Lens · {guideIdx + 1} / {LENS_GUIDE_STEPS.length}
                    </span>
                    <button
                      type="button"
                      onClick={() => setShowGuide(false)}
                      className="w-8 h-8 rounded-full bg-[#E6EDFD] text-[#0B2545] flex items-center justify-center cursor-pointer"
                      aria-label="Cerrar guía de escaneo"
                    >
                      <X size={15} />
                    </button>
                  </div>

                  <AnimatePresence mode="wait">
                    <m.div
                      key={LENS_GUIDE_STEPS[guideIdx]!.id}
                      initial={reduced ? { opacity: 0 } : { opacity: 0, x: 16 }}
                      animate={{ opacity: 1, x: 0 }}
                      exit={reduced ? { opacity: 0 } : { opacity: 0, x: -16 }}
                      transition={{ duration: 0.18 }}
                      className="space-y-2.5"
                    >
                      <span className="inline-block px-2.5 py-0.5 rounded-full bg-[#E6EDFD] text-[#1A3BB0] text-[11px] font-semibold">
                        {LENS_GUIDE_STEPS[guideIdx]!.badge}
                      </span>
                      <h3 className="font-display text-base font-bold text-[#0B2545] leading-snug">
                        {LENS_GUIDE_STEPS[guideIdx]!.title}
                      </h3>
                      <p className="text-xs text-[#4A5F7E] leading-relaxed">
                        {LENS_GUIDE_STEPS[guideIdx]!.detail}
                      </p>
                      <div className="p-3 rounded-[16px] bg-[#E6EDFD]/75 text-xs font-medium text-[#0B2545] flex items-start gap-2">
                        <CheckCircle2 size={15} className="text-[#1A3BB0] shrink-0 mt-0.5" />
                        <span>{LENS_GUIDE_STEPS[guideIdx]!.tip}</span>
                      </div>
                    </m.div>
                  </AnimatePresence>

                  <div className="flex items-center justify-between pt-1">
                    <div className="flex items-center gap-1.5">
                      {LENS_GUIDE_STEPS.map((g, i) => (
                        <button
                          key={g.id}
                          type="button"
                          aria-label={`Consejo ${i + 1}`}
                          onClick={() => setGuideIdx(i)}
                          className={`h-1.5 rounded-full transition-all cursor-pointer ${
                            i === guideIdx ? 'w-6 bg-[#1A3BB0]' : 'w-1.5 bg-[#0B2545]/20'
                          }`}
                        />
                      ))}
                    </div>
                    <div className="flex items-center gap-2">
                      {guideIdx < LENS_GUIDE_STEPS.length - 1 ? (
                        <button
                          type="button"
                          onClick={() => setGuideIdx((i) => i + 1)}
                          className="h-9 px-4 rounded-full lg-btn-primary text-white text-xs font-bold cursor-pointer"
                        >
                          Siguiente
                        </button>
                      ) : (
                        <button
                          type="button"
                          onClick={() => setShowGuide(false)}
                          className="h-9 px-4 rounded-full lg-btn-primary text-white text-xs font-bold cursor-pointer"
                        >
                          ¡Entendido!
                        </button>
                      )}
                    </div>
                  </div>
                </m.section>
              </div>
            )}
          </AnimatePresence>
        </m.div>
      )}
    </AnimatePresence>,
    document.body
  );
};
