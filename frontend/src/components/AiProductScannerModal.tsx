// Escáner Kuota Lens Global Standard v2 · Reconocimiento Multimodal Retail + GS1 + Dual-Scale ViT (Kuota v5.19).
// Sigue estrictamente DESIGN.md (#E6EDFD / #FFFEFF / #AFC5F6 / #1A3BB0 / #0B2545 / #4A5F7E):
//  - Telemetría óptica en tiempo real (nitidez Laplaciana, exposición, reflejo especular y estabilidad de pulso).
//  - Tap-to-Focus espacial + Zoom óptico/sensor 1x/2x + Lector GS1 Mod-10 multi-escala (prefijo 775 Perú + Digital Link).
//  - Ráfaga anti-desenfoque (3 frames -> selección del fotograma más nítido) + Pirámide Dual-Scale (Escena 1280px + Macro 1:1 ROI).
//  - Confirmación interactiva: Top-3 candidatos en 1 toque, multi-objeto `box_2d` y re-enfoque tocando cualquier punto de la foto.
import React, { useCallback, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { m, AnimatePresence, useReducedMotion } from 'framer-motion';
import {
  v3Api,
  type AiDetectedLensObject,
  type AiProductCandidate,
  type AiScannedProductDraft,
  type LensBox2D,
  type VisualProductArchetype
} from '../api/v3';
import {
  captureDualScaleProductFrames,
  cropDataUrlAroundPoint,
  detectGs1BarcodeMultiScale,
  evaluateProductOpticalFrame,
  type FocusPointNormalized,
  type OpticalHudStatus,
  type ValidatedGs1Gtin
} from '../lib/productOpticalEngine';
import { useToast } from './toast-context';
import { hapticLight, hapticMedium, hapticSuccess } from '../lib/haptics';
import {
  AlertCircle,
  Barcode,
  BookOpen,
  Camera,
  CheckCircle2,
  Crosshair,
  ExternalLink,
  Flashlight,
  Globe,
  ImagePlus,
  Layers,
  Loader2,
  MessageSquarePlus,
  Minus,
  Plus,
  RefreshCw,
  RotateCcw,
  ScanLine,
  ShieldCheck,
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

const ARCHETYPE_LABELS: Record<VisualProductArchetype, string> = {
  PACKAGED_CPG: 'Empaque CPG',
  FASHION_APPAREL: 'Moda y textil',
  FOOTWEAR: 'Calzado',
  ELECTRONICS_TECH: 'Tecnología',
  PREPARED_DISH: 'Gastronomía',
  FRESH_PRODUCE: 'Fresco / Granel',
  BEAUTY_PHARMA: 'Belleza y salud',
  HOME_HARDWARE: 'Hogar y ferretería',
  OTHER: 'Objeto comercial'
};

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
    badge: 'Pirámide Dual-Scale HD',
    title: 'Toca la etiqueta para anclar el recorte macro 1:1',
    detail:
      'Kuota Lens captura en ráfaga anti-blur la foto completa para tu tienda y un recorte macro a resolución nativa para leer gramos, sabores y modelos.',
    tip: 'Usa el botón 2x cuando el texto de peso o modelo sea muy pequeño.'
  },
  {
    id: 'barcode',
    badge: 'Estándar GS1 GTIN · 775 Perú',
    title: 'Verificación matemática Mod-10 y Grafo GS1',
    detail:
      'El lector valida códigos EAN-13 / UPC-A reales (descartando RUCs o teléfonos) y consulta en paralelo 6 registros globales más el grafo Kuota.',
    tip: 'Verás una píldora «GS1 Perú · 775...» apenas entre en foco.'
  },
  {
    id: 'grounding',
    badge: 'Multimodal Search Grounding',
    title: 'Contraste visual directo contra catálogos de Perú',
    detail:
      'El motor compara la fotografía real contra tiendas peruanas para confirmar la presentación exacta, ofrecer Top-3 variantes y sugerir el precio en S/.',
    tip: 'En la confirmación puedes cambiar entre variantes detectadas con 1 toque.'
  },
  {
    id: 'refocus',
    badge: 'Multi-objeto y Re-enfoque',
    title: 'Toca cualquier objeto en la foto capturada',
    detail:
      'Si fotografiaste una vitrina o varios artículos juntos, toca sobre la miniatura el objeto exacto que deseas identificar y catalogar.',
    tip: 'Ideal para registrar estantes o combos completos sin repetir la toma.'
  }
];

const PIPELINE_STAGES = [
  { id: 0, label: 'Ráfaga anti-blur + Pirámide Dual-Scale 1:1' },
  { id: 1, label: 'Validación GS1 GTIN + Lectura OCR de evidencia' },
  { id: 2, label: 'Cruce visual Google Search Perú y precio S/' }
];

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
  const prevGrayRef = useRef<Float32Array | null>(null);
  const focusPointRef = useRef<FocusPointNormalized>({ x: 0.5, y: 0.5 });

  const [step, setStep] = useState<ScannerStep>('camera');
  const [showGuide, setShowGuide] = useState(initialShowGuide);
  const [guideIdx, setGuideIdx] = useState(0);
  const [pipelineStage, setPipelineStage] = useState(0);

  const [facingMode, setFacingMode] = useState<'environment' | 'user'>('environment');
  const [cameraReady, setCameraReady] = useState(false);
  const [cameraError, setCameraError] = useState<string | null>(null);
  const [torchSupported, setTorchSupported] = useState(false);
  const [torchOn, setTorchOn] = useState(false);

  // Zoom 1x / 2x (nativo por hardware si el sensor lo soporta, o recorte de sensor nativo sin pérdida)
  const [hwZoomSupported, setHwZoomSupported] = useState(false);
  const [zoomLevel, setZoomLevel] = useState<1 | 2>(1);

  // Punto de enfoque interactivo (Tap-to-Focus) + Telemetría óptica en vivo
  const [focusPoint, setFocusPoint] = useState<FocusPointNormalized>({ x: 0.5, y: 0.5 });
  const [focusPulseKey, setFocusPulseKey] = useState(0);
  const [hudStatus, setHudStatus] = useState<OpticalHudStatus>('LOCKED');
  const [hudHint, setHudHint] = useState('Centra la marca, etiqueta o producto completo');
  const [liveGs1, setLiveGs1] = useState<ValidatedGs1Gtin | null>(null);

  // Pista opcional rápida para artículos artesanales o sin etiqueta
  const [showHintInput, setShowHintInput] = useState(false);
  const [manualHint, setManualHint] = useState('');

  const [capturedDataUrl, setCapturedDataUrl] = useState<string | null>(null);
  const [draft, setDraft] = useState<AiScannedProductDraft | null>(null);
  const [selectedObjIdx, setSelectedObjIdx] = useState(0);
  const [selectedCandIdx, setSelectedCandIdx] = useState(0);
  const [saving, setSaving] = useState(false);
  const [savedCount, setSavedCount] = useState(0);
  const [lastAddedName, setLastAddedName] = useState('');

  // Campos editables de confirmación
  const [name, setName] = useState('');
  const [brand, setBrand] = useState<string | null>(null);
  const [presentation, setPresentation] = useState<string | null>(null);
  const [pricePen, setPricePen] = useState('');
  const [category, setCategory] = useState('General');
  const [description, setDescription] = useState('');
  const [stock, setStock] = useState<number>(12);
  const [sku, setSku] = useState('');
  const [tags, setTags] = useState<string[]>([]);
  const [activeBox, setActiveBox] = useState<LensBox2D | null>(null);
  const [useExistingUpdate, setUseExistingUpdate] = useState(false);

  useEffect(() => {
    focusPointRef.current = focusPoint;
  }, [focusPoint]);

  useEffect(() => {
    if (!open || !initialShowGuide) return;
    const t = window.setTimeout(() => setShowGuide(true), 0);
    return () => window.clearTimeout(t);
  }, [open, initialShowGuide]);

  // Avance visual de telemetría de 3 capas mientras analiza
  useEffect(() => {
    if (!open || step !== 'analyzing') return;
    const t0 = window.setTimeout(() => setPipelineStage(0), 0);
    const t1 = window.setTimeout(() => setPipelineStage(1), 780);
    const t2 = window.setTimeout(() => setPipelineStage(2), 1750);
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
    prevGrayRef.current = null;
  }, []);

  useEffect(() => {
    if (!open || step !== 'camera') {
      releaseStream();
      return;
    }
    let alive = true;
    let opticalTimer: number | undefined;

    void (async () => {
      releaseStream();
      if (alive) {
        setCameraReady(false);
        setTorchSupported(false);
        setTorchOn(false);
        setHwZoomSupported(false);
        setZoomLevel(1);
        setCameraError(null);
      }

      if (typeof navigator === 'undefined' || !navigator.mediaDevices?.getUserMedia) {
        if (alive) setCameraError('Usa «Tomar foto» o «Galería» abajo para capturar el producto.');
        return;
      }
      try {
        const stream = await navigator.mediaDevices.getUserMedia({
          audio: false,
          video: {
            facingMode: { ideal: facingMode },
            width: { ideal: 1920 },
            height: { ideal: 1440 }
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
        const canHwZoom = Boolean(caps.zoom && typeof caps.zoom.max === 'number' && caps.zoom.max >= 1.8);
        setHwZoomSupported(canHwZoom);

        if (Array.isArray(caps.focusMode) && caps.focusMode.includes('continuous')) {
          track.applyConstraints({ advanced: [{ focusMode: 'continuous' } as any] }).catch(() => {});
        }
        setCameraReady(true);

        // Bucle unificado de Telemetría Óptica (nitidez/exposición/reflejo/pulso) + Lector GS1 Multi-Escala
        const sampleCanvas = document.createElement('canvas');
        sampleCanvas.width = 160;
        sampleCanvas.height = 120;
        const sampleCtx = sampleCanvas.getContext('2d', { willReadFrequently: true });
        let tick = 0;

        const pollOpticalAndBarcode = async () => {
          if (!alive || !streamRef.current || !videoRef.current) return;
          const v = videoRef.current;
          try {
            if (v.readyState >= 2 && v.videoWidth > 0 && sampleCtx) {
              sampleCtx.drawImage(v, 0, 0, sampleCanvas.width, sampleCanvas.height);
              const rgba = sampleCtx.getImageData(0, 0, sampleCanvas.width, sampleCanvas.height).data;
              const metrics = evaluateProductOpticalFrame(
                rgba,
                sampleCanvas.width,
                sampleCanvas.height,
                prevGrayRef.current,
                focusPointRef.current
              );
              prevGrayRef.current = metrics.grayBuffer;
              setHudStatus(metrics.status);
              setHudHint(metrics.hint);

              // Escanear código GS1 multi-escala en frames alternados
              if (tick % 2 === 0) {
                const gs1 = await detectGs1BarcodeMultiScale(v, focusPointRef.current);
                if (gs1) {
                  setLiveGs1((prev) => {
                    if (prev?.gtin !== gs1.gtin) hapticLight();
                    return gs1;
                  });
                }
              }
              tick += 1;
            }
          } catch {
            /* continuar muestreo */
          }
          if (alive && streamRef.current) {
            opticalTimer = window.setTimeout(() => void pollOpticalAndBarcode(), 350);
          }
        };
        opticalTimer = window.setTimeout(() => void pollOpticalAndBarcode(), 380);
      } catch {
        if (alive) {
          setCameraError('Permite el acceso a la cámara o usa «Tomar foto» / «Galería» abajo.');
        }
      }
    })();

    return () => {
      alive = false;
      if (opticalTimer) window.clearTimeout(opticalTimer);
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

  const toggleZoom = async () => {
    const nextZoom: 1 | 2 = zoomLevel === 1 ? 2 : 1;
    hapticLight();
    setZoomLevel(nextZoom);
    if (hwZoomSupported) {
      const track = streamRef.current?.getVideoTracks()?.[0];
      const caps = (track?.getCapabilities?.() ?? {}) as Record<string, any>;
      if (track && caps.zoom) {
        const target = Math.min(Number(caps.zoom.max || 2), Math.max(Number(caps.zoom.min || 1), nextZoom));
        track.applyConstraints({ advanced: [{ zoom: target } as any] }).catch(() => {});
      }
    }
  };

  const handleViewfinderTap = (ev: React.MouseEvent<HTMLDivElement>) => {
    if (!cameraReady) return;
    const rect = ev.currentTarget.getBoundingClientRect();
    if (!rect.width || !rect.height) return;
    const nx = Math.max(0.12, Math.min(0.88, (ev.clientX - rect.left) / rect.width));
    const ny = Math.max(0.12, Math.min(0.88, (ev.clientY - rect.top) / rect.height));
    hapticLight();
    setFocusPoint({ x: nx, y: ny });
    setFocusPulseKey((k) => k + 1);
    prevGrayRef.current = null;

    const track = streamRef.current?.getVideoTracks()?.[0];
    if (track?.applyConstraints) {
      track
        .applyConstraints({
          advanced: [{ pointsOfInterest: [{ x: nx, y: ny }] } as any]
        })
        .catch(() => {});
    }
  };

  const applyCandidateChoice = (cand: AiProductCandidate, idx: number, parentDraft: AiScannedProductDraft) => {
    setSelectedCandIdx(idx);
    setName(cand.name);
    setBrand(cand.brand ?? parentDraft.brand ?? null);
    setPresentation(cand.presentation ?? parentDraft.attributes.presentation ?? null);
    setPricePen((cand.suggested_price_cents / 100).toFixed(2));
    setCategory(cand.category || parentDraft.category || 'General');
    if (idx > 0 && !parentDraft.barcode) {
      const catPre = (cand.category || 'PRD').slice(0, 3).toUpperCase();
      const nmPre = cand.name.replace(/[^A-Za-z0-9]/g, '').slice(0, 3).toUpperCase() || 'ITM';
      setSku(`${catPre}-${nmPre}-${Math.floor(100 + Math.random() * 899)}`);
    } else {
      setSku(parentDraft.sku || '');
    }
  };

  const applyDetectedObject = (obj: AiDetectedLensObject, parentDraft: AiScannedProductDraft, idx: number) => {
    setSelectedObjIdx(idx);
    setSelectedCandIdx(0);
    setName(obj.name);
    setBrand(obj.brand ?? parentDraft.brand ?? null);
    setPresentation(obj.presentation ?? null);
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
    setSelectedCandIdx(0);
    setName(d.name || '');
    setBrand(d.brand ?? null);
    setPresentation(d.attributes?.presentation ?? null);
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

  const analyzeDualScalePayload = async (params: {
    fullDataUrl: string;
    roiCropDataUrl?: string | null;
    focusBox2d?: LensBox2D | null;
    hint?: string;
    detectedBarcode?: string | null;
  }) => {
    setCapturedDataUrl(params.fullDataUrl);
    setStep('analyzing');
    const combinedHint = [manualHint.trim(), params.hint?.trim()].filter(Boolean).join(' · ') || undefined;
    try {
      const res = await v3Api.scanProductWithAi({
        image_base64: params.fullDataUrl,
        roi_crop_base64: params.roiCropDataUrl ?? null,
        focus_box_2d: params.focusBox2d ?? null,
        hint: combinedHint,
        detected_barcode: params.detectedBarcode ?? liveGs1?.gtin ?? null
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
      const digitalZoomFactor = !hwZoomSupported && zoomLevel > 1 ? zoomLevel : 1;
      const burst = await captureDualScaleProductFrames(videoRef.current, {
        focusPoint,
        digitalZoom: digitalZoomFactor,
        burstCount: 3
      });
      if (burst.detectedBarcode) {
        setLiveGs1(burst.detectedBarcode);
      }
      await analyzeDualScalePayload({
        fullDataUrl: burst.fullDataUrl,
        roiCropDataUrl: burst.roiCropDataUrl,
        detectedBarcode: burst.detectedBarcode?.gtin ?? liveGs1?.gtin ?? null
      });
    } catch (e: any) {
      toast.error(e?.message || 'No pudimos capturar la imagen.');
    }
  };

  const handleFilePicked = (ev: React.ChangeEvent<HTMLInputElement>) => {
    const file = ev.target.files?.[0];
    ev.target.value = '';
    if (!file) return;
    const isGenericCaptureName = /^(image|img|photo|captura|camera|dsc|whatsapp)[-_0-9\s]*\./i.test(file.name);
    const cleanHint = isGenericCaptureName ? undefined : file.name;
    const reader = new FileReader();
    reader.onload = () => {
      const img = new Image();
      img.onload = () => {
        captureDualScaleProductFrames(img, { focusPoint: { x: 0.5, y: 0.5 }, digitalZoom: 1, burstCount: 1 })
          .then((captured) => {
            if (captured.detectedBarcode) setLiveGs1(captured.detectedBarcode);
            return analyzeDualScalePayload({
              fullDataUrl: captured.fullDataUrl,
              roiCropDataUrl: captured.roiCropDataUrl,
              hint: cleanHint,
              detectedBarcode: captured.detectedBarcode?.gtin ?? null
            });
          })
          .catch(() => toast.error('No pudimos procesar la foto seleccionada.'));
      };
      img.onerror = () => toast.error('Formato de imagen no compatible.');
      img.src = String(reader.result || '');
    };
    reader.readAsDataURL(file);
  };

  const handleTapPhotoRefocus = async (ev: React.MouseEvent<HTMLDivElement>) => {
    if (!capturedDataUrl) return;
    const rect = ev.currentTarget.getBoundingClientRect();
    if (!rect.width || !rect.height) return;
    const nx = Math.max(0.08, Math.min(0.92, (ev.clientX - rect.left) / rect.width));
    const ny = Math.max(0.08, Math.min(0.92, (ev.clientY - rect.top) / rect.height));
    hapticLight();
    try {
      const { croppedDataUrl, focusBox2d } = await cropDataUrlAroundPoint(capturedDataUrl, { x: nx, y: ny }, 0.48);
      await analyzeDualScalePayload({
        fullDataUrl: capturedDataUrl,
        roiCropDataUrl: croppedDataUrl,
        focusBox2d,
        detectedBarcode: null
      });
    } catch {
      toast.error('No pudimos re-enfocar ese punto de la imagen.');
    }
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
        barcode: draft?.barcode || null,
        brand,
        presentation,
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
    setLiveGs1(null);
    setActiveBox(null);
    setSelectedObjIdx(0);
    setSelectedCandIdx(0);
    setFocusPoint({ x: 0.5, y: 0.5 });
    setManualHint('');
    setShowHintInput(false);
    setStep('camera');
  };

  const handleCloseAll = () => {
    releaseStream();
    setStep('camera');
    setShowGuide(false);
    setDraft(null);
    setCapturedDataUrl(null);
    setLiveGs1(null);
    setSavedCount(0);
    setManualHint('');
    setShowHintInput(false);
    onClose();
  };

  if (typeof document === 'undefined') return null;

  const detectedList = draft?.detected_objects ?? [];
  const candidateList = draft?.candidates ?? [];
  const boxStyle = boxToCssPercent(activeBox);
  const archetypeKey = draft?.evidence?.visual_archetype;
  const archetypeLabel = archetypeKey ? ARCHETYPE_LABELS[archetypeKey] : null;

  const providerBadgeLabel = !draft
    ? 'Kuota Lens v2'
    : draft.provider === 'KUOTA_GTIN_GRAPH'
      ? `Grafo GS1 Kuota · ${Math.round(draft.confidence * 100)}%`
      : draft.provider === 'KUOTA_LENS_GROUNDED'
        ? `Verificado Web Perú · ${Math.round(draft.confidence * 100)}%`
        : draft.provider === 'BARCODE_REGISTRY'
          ? `Registro GS1 Oficial · ${Math.round(draft.confidence * 100)}%`
          : `Kuota Lens Dual-HD · ${Math.round(draft.confidence * 100)}%`;

  const hudDotColor =
    hudStatus === 'LOCKED'
      ? 'bg-emerald-400 shadow-[0_0_8px_#34D399]'
      : hudStatus === 'TOO_DARK' || hudStatus === 'GLARE'
        ? 'bg-amber-400'
        : 'bg-[#AFC5F6]';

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

          {/* Cabecera Liquid Glass DESIGN.md */}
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
                <h2 className="font-display text-sm font-bold text-[#0B2545] truncate">Kuota Lens IA</h2>
                <p className="text-[11px] text-[#4A5F7E] truncate">
                  {step === 'camera'
                    ? 'Dual-Scale HD · GS1 Perú'
                    : step === 'analyzing'
                      ? 'Analizando recorte macro…'
                      : step === 'confirm'
                        ? 'Confirma tu producto'
                        : 'Guardado en tu catálogo'}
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

          {/* PASO 1 · Visor óptico en vivo con HUD de nitidez, Tap-to-Focus y Zoom 1x/2x */}
          {step === 'camera' && (
            <div className="flex-1 flex flex-col justify-between p-4 min-h-0 gap-2.5">
              <div
                onClick={handleViewfinderTap}
                className="relative flex-1 min-h-[250px] rounded-[28px] overflow-hidden bg-[#0A1833] border-2 border-[#AFC5F6]/75 shadow-[0_12px_32px_rgba(11,37,69,0.14)] flex items-center justify-center cursor-crosshair select-none"
              >
                <video
                  ref={videoRef}
                  playsInline
                  muted
                  autoPlay
                  style={
                    !hwZoomSupported && zoomLevel > 1
                      ? {
                          transform: `scale(${zoomLevel})`,
                          transformOrigin: `${(focusPoint.x * 100).toFixed(0)}% ${(focusPoint.y * 100).toFixed(0)}%`
                        }
                      : undefined
                  }
                  className={`w-full h-full object-cover transition-all duration-300 ${cameraReady ? 'opacity-100' : 'opacity-0'}`}
                />

                {/* Retícula respirante estilo Google Lens */}
                <m.div
                  animate={reduced ? undefined : { scale: [1, 1.015, 1] }}
                  transition={{ repeat: Infinity, duration: 2.6, ease: 'easeInOut' }}
                  className="pointer-events-none absolute inset-6 rounded-[24px] border border-white/25"
                >
                  <span className="kuota-qr-corner tl !border-white !w-7 !h-7" />
                  <span className="kuota-qr-corner tr !border-white !w-7 !h-7" />
                  <span className="kuota-qr-corner bl !border-white !w-7 !h-7" />
                  <span className="kuota-qr-corner br !border-white !w-7 !h-7" />
                </m.div>

                {/* Anillo interactivo Tap-to-Focus donde el usuario ancla el recorte Macro 1:1 */}
                {cameraReady && focusPulseKey > 0 && (
                  <m.div
                    key={focusPulseKey}
                    initial={{ scale: 1.45, opacity: 0.95 }}
                    animate={{ scale: 1, opacity: 0.88 }}
                    transition={{ type: 'spring', stiffness: 360, damping: 24 }}
                    style={{
                      left: `${(focusPoint.x * 100).toFixed(1)}%`,
                      top: `${(focusPoint.y * 100).toFixed(1)}%`
                    }}
                    className="pointer-events-none -translate-x-1/2 -translate-y-1/2 absolute w-14 h-14 rounded-2xl border-2 border-white shadow-[0_0_0_2px_rgba(26,59,176,0.65)] flex items-center justify-center"
                  >
                    <span className="w-2 h-2 rounded-full bg-white" />
                  </m.div>
                )}

                {/* Píldora animada cuando el lector GS1 Mod-10 valida un código real en vivo */}
                <AnimatePresence>
                  {liveGs1 && (
                    <m.div
                      initial={{ opacity: 0, y: -12, scale: 0.92 }}
                      animate={{ opacity: 1, y: 0, scale: 1 }}
                      exit={{ opacity: 0, y: -8 }}
                      onClick={(e) => e.stopPropagation()}
                      className="absolute top-3 left-3 px-3 py-1.5 rounded-full bg-[#1A3BB0]/95 backdrop-blur-md border border-white/30 text-white text-[11px] font-semibold inline-flex items-center gap-1.5 shadow-md"
                    >
                      <Barcode size={13} />
                      <span>
                        {liveGs1.gs1Origin} · {liveGs1.gtin}
                      </span>
                    </m.div>
                  )}
                </AnimatePresence>

                {!cameraReady && (
                  <div
                    onClick={(e) => e.stopPropagation()}
                    className="absolute inset-0 p-6 flex flex-col items-center justify-center text-center space-y-3.5"
                  >
                    <m.div
                      animate={reduced ? undefined : { scale: [1, 1.08, 1] }}
                      transition={{ repeat: Infinity, duration: 2 }}
                      className="w-14 h-14 rounded-full bg-[#1A3BB0]/45 border border-[#AFC5F6]/40 flex items-center justify-center"
                    >
                      <Camera size={24} className="text-white" />
                    </m.div>
                    <p className="text-xs text-[#E6EDFD] max-w-[255px] leading-relaxed">
                      {cameraError || 'Activando lente óptico Dual-Scale de alta definición…'}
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

                {/* Controles flotantes: Zoom 1x/2x, Linterna y Cambio de cámara */}
                {cameraReady && (
                  <div
                    onClick={(e) => e.stopPropagation()}
                    className="absolute top-3 right-3 flex items-center gap-1.5"
                  >
                    <button
                      type="button"
                      onClick={() => void toggleZoom()}
                      aria-label="Alternar zoom macro 2x"
                      className={`h-9 px-2.5 rounded-full text-[11px] font-display font-bold flex items-center justify-center cursor-pointer transition ${
                        zoomLevel === 2
                          ? 'bg-[#FFFEFF] text-[#1A3BB0] shadow-xs'
                          : 'bg-black/45 text-white border border-white/25'
                      }`}
                    >
                      {zoomLevel}x
                    </button>
                    {torchSupported && (
                      <button
                        type="button"
                        onClick={() => void toggleTorch()}
                        aria-label="Linterna"
                        className={`w-9 h-9 rounded-full flex items-center justify-center cursor-pointer transition ${
                          torchOn
                            ? 'bg-amber-400 text-[#0B2545]'
                            : hudStatus === 'TOO_DARK'
                              ? 'bg-amber-400/90 text-[#0B2545] animate-pulse'
                              : 'bg-black/45 text-white border border-white/25'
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

                {/* HUD inferior de telemetría óptica + botón rápido de pista */}
                <div
                  onClick={(e) => e.stopPropagation()}
                  className="absolute bottom-3 inset-x-3 flex items-center justify-between gap-2"
                >
                  <span className="px-3 py-1.5 rounded-full bg-black/55 backdrop-blur-md border border-white/15 text-[11px] font-medium text-white/95 inline-flex items-center gap-1.5 min-w-0">
                    <span className={`w-2 h-2 rounded-full shrink-0 ${hudDotColor}`} />
                    <span className="truncate">{cameraReady ? hudHint : 'Centra la marca o etiqueta'}</span>
                  </span>

                  <button
                    type="button"
                    onClick={() => setShowHintInput((v) => !v)}
                    className={`h-7 px-2.5 rounded-full text-[10.5px] font-semibold inline-flex items-center gap-1 shrink-0 cursor-pointer transition ${
                      showHintInput || manualHint.trim()
                        ? 'bg-[#FFFEFF] text-[#1A3BB0]'
                        : 'bg-black/50 text-white/90 border border-white/20'
                    }`}
                  >
                    <MessageSquarePlus size={11} />
                    <span>{manualHint.trim() ? 'Pista lista' : 'Pista'}</span>
                  </button>
                </div>
              </div>

              {/* Pista opcional para productos artesanales, platos o textiles sin marca impresa */}
              {showHintInput && (
                <div className="px-3 py-2 rounded-[18px] kuota-card flex items-center gap-2 shrink-0">
                  <input
                    type="text"
                    value={manualHint}
                    onChange={(e) => setManualHint(e.target.value)}
                    placeholder="Opcional: ej. Polera franela oversize, Menú lomo saltado…"
                    className="flex-1 bg-transparent text-xs font-medium text-[#0B2545] placeholder:text-[#4A5F7E]/75 outline-none"
                  />
                  {manualHint && (
                    <button
                      type="button"
                      onClick={() => setManualHint('')}
                      aria-label="Limpiar pista"
                      className="text-[#4A5F7E] hover:text-[#0B2545] cursor-pointer"
                    >
                      <X size={14} />
                    </button>
                  )}
                </div>
              )}

              {/* Barra inferior Liquid Glass de disparo en ráfaga + galería + guía */}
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

                <div className="kuota-kyc-beam" />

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

          {/* PASO 3 · Confirmación interactiva con Top-3 Candidatos, Evidencia GS1, Multi-Objeto y Re-Enfoque táctil */}
          {step === 'confirm' && draft && (
            <m.div
              initial={{ opacity: 0, y: 12 }}
              animate={{ opacity: 1, y: 0 }}
              className="flex-1 overflow-y-auto px-4 py-3 pb-[max(20px,env(safe-area-inset-bottom))] space-y-3"
            >
              {/* Visor interactivo con encuadre espacial `box_2d` + Tap-to-Refocus */}
              <div className="p-3.5 rounded-[26px] kuota-card space-y-3">
                <div className="flex items-start gap-3">
                  {capturedDataUrl && (
                    <div className="space-y-1 shrink-0">
                      <div
                        onClick={(e) => void handleTapPhotoRefocus(e)}
                        title="Toca cualquier punto de la foto para re-enfocar ese objeto"
                        className="relative w-28 h-28 rounded-[20px] overflow-hidden bg-[#0A1833] border border-[#AFC5F6] cursor-crosshair"
                      >
                        <img src={capturedDataUrl} alt={name || 'Captura'} className="w-full h-full object-cover" />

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
                                onClick={(e) => {
                                  e.stopPropagation();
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
                      <span className="text-[10px] text-[#4A5F7E] flex items-center justify-center gap-1">
                        <Crosshair size={10} className="text-[#1A3BB0]" /> Toca para re-enfocar
                      </span>
                    </div>
                  )}

                  <div className="min-w-0 flex-1 space-y-1.5">
                    <div className="flex items-center gap-1.5 flex-wrap">
                      <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full bg-[#E6EDFD] text-[#1A3BB0] text-[10.5px] font-bold">
                        {draft.grounding_verified ? <Globe size={11} /> : <ScanLine size={11} />}
                        <span>{providerBadgeLabel}</span>
                      </span>
                      {draft.evidence?.gs1_verified && (
                        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-emerald-500/15 text-emerald-800 text-[10px] font-bold">
                          <ShieldCheck size={10} />
                          <span>{draft.evidence.gs1_origin || 'GS1'}</span>
                        </span>
                      )}
                      {archetypeLabel && (
                        <span className="px-2 py-0.5 rounded-full bg-[#E6EDFD]/80 text-[#0B2545] text-[10px] font-semibold">
                          {archetypeLabel}
                        </span>
                      )}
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

                    {draft.grounding_sources && draft.grounding_sources.length > 0 && (
                      <div className="flex items-center gap-1.5 flex-wrap pt-0.5">
                        {draft.grounding_sources.slice(0, 2).map((src) => (
                          <a
                            key={src.url}
                            href={src.url}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-[#FFFEFF] border border-[#AFC5F6]/70 text-[10px] font-semibold text-[#1A3BB0] max-w-[165px] truncate"
                          >
                            <span className="truncate">{src.title}</span>
                            <ExternalLink size={9} className="shrink-0" />
                          </a>
                        ))}
                      </div>
                    )}
                  </div>
                </div>

                {/* Top-K Candidatos / Presentaciones alternativas en 1 toque */}
                {candidateList.length > 1 && (
                  <div className="pt-2 border-t border-[#AFC5F6]/40 space-y-1.5">
                    <p className="text-[11px] font-semibold text-[#1A3BB0] flex items-center gap-1">
                      <Sparkles size={12} /> Presentaciones detectadas · cambia en 1 toque:
                    </p>
                    <div className="flex gap-1.5 overflow-x-auto pb-0.5">
                      {candidateList.map((cand, idx) => (
                        <button
                          key={cand.id}
                          type="button"
                          onClick={() => {
                            hapticLight();
                            applyCandidateChoice(cand, idx, draft);
                          }}
                          className={`px-3 py-1.5 rounded-full text-[11px] font-semibold whitespace-nowrap cursor-pointer transition ${
                            selectedCandIdx === idx
                              ? 'bg-[#1A3BB0] text-white'
                              : 'bg-[#E6EDFD] text-[#0B2545]'
                          }`}
                        >
                          {cand.name} · S/ {(cand.suggested_price_cents / 100).toFixed(2)}
                        </button>
                      ))}
                    </div>
                  </div>
                )}

                {/* Selector rápido de objetos cuando hay 2+ productos distintos en la toma */}
                {detectedList.length > 1 && (
                  <div className="pt-2 border-t border-[#AFC5F6]/40 space-y-1.5">
                    <p className="text-[11px] font-semibold text-[#1A3BB0] flex items-center gap-1">
                      <Layers size={12} /> Detectamos {detectedList.length} objetos en la escena · elige cuál agregar:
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

              {/* Aviso inteligente si ya existe un producto de igual presentación/GTIN */}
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
                    placeholder="Ej. Leche Evaporada Gloria Azul 390 g"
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
                      Código GS1 GTIN / SKU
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

          {/* Hoja flotante interactiva: Guía Kuota Lens */}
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
