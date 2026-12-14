// Escáner de Cámara con Visión IA Multimodal para Tienda Agentic Commerce y Mi Catálogo (Kuota v5.16).
// Flujo en 4 pasos:
//  1) Visor de cámara trasera en vivo (con linterna, cambio de lente y galería de respaldo) + compresión inteligente.
//  2) Análisis multimodal en vivo con haz láser sobre la captura.
//  3) Confirmación explícita: "¿Es correcto este producto?" con edición rápida de nombre, precio S/, stock y categoría.
//  4) Alta automática en Mi catálogo + Tienda Agentic Commerce + índice semántico IA, con opción de escanear en lote.
import React, { useCallback, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { m, AnimatePresence } from 'framer-motion';
import { v3Api, type AiScannedProductDraft } from '../api/v3';
import { useToast } from './toast-context';
import { hapticLight, hapticMedium } from '../lib/haptics';
import {
  AlertCircle,
  Camera,
  CheckCircle2,
  Flashlight,
  ImagePlus,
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

async function compressImageToDataUrl(source: HTMLVideoElement | HTMLImageElement): Promise<string> {
  const srcW = source instanceof HTMLVideoElement ? source.videoWidth : source.naturalWidth;
  const srcH = source instanceof HTMLVideoElement ? source.videoHeight : source.naturalHeight;
  const maxDim = 920;
  const scale = Math.min(1, maxDim / Math.max(srcW || 1, srcH || 1));
  const targetW = Math.max(64, Math.round((srcW || 640) * scale));
  const targetH = Math.max(64, Math.round((srcH || 640) * scale));

  const canvas = document.createElement('canvas');
  canvas.width = targetW;
  canvas.height = targetH;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('No se pudo procesar la captura.');
  ctx.fillStyle = '#FFFFFF';
  ctx.fillRect(0, 0, targetW, targetH);
  ctx.drawImage(source, 0, 0, targetW, targetH);

  let quality = 0.82;
  let dataUrl = canvas.toDataURL('image/jpeg', quality);
  while (dataUrl.length > 520_000 && quality > 0.52) {
    quality -= 0.1;
    dataUrl = canvas.toDataURL('image/jpeg', quality);
  }
  return dataUrl;
}

export const AiProductScannerModal: React.FC<AiProductScannerModalProps> = ({
  open,
  onClose,
  onProductAdded
}) => {
  const toast = useToast();
  const videoRef = useRef<HTMLVideoElement>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);

  const [step, setStep] = useState<ScannerStep>('camera');
  const [facingMode, setFacingMode] = useState<'environment' | 'user'>('environment');
  const [cameraReady, setCameraReady] = useState(false);
  const [cameraError, setCameraError] = useState<string | null>(null);
  const [torchSupported, setTorchSupported] = useState(false);
  const [torchOn, setTorchOn] = useState(false);

  const [capturedDataUrl, setCapturedDataUrl] = useState<string | null>(null);
  const [draft, setDraft] = useState<AiScannedProductDraft | null>(null);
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
  const [useExistingUpdate, setUseExistingUpdate] = useState(false);

  const releaseStream = useCallback(() => {
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((t) => t.stop());
      streamRef.current = null;
    }
  }, []);

  const stopCamera = useCallback(() => {
    releaseStream();
    setCameraReady(false);
    setTorchSupported(false);
    setTorchOn(false);
  }, [releaseStream]);

  useEffect(() => {
    if (!open || step !== 'camera') {
      releaseStream();
      return;
    }
    let alive = true;
    void (async () => {
      releaseStream();
      setCameraReady(false);
      setTorchSupported(false);
      setTorchOn(false);
      setCameraError(null);
      if (typeof navigator === 'undefined' || !navigator.mediaDevices?.getUserMedia) {
        if (alive) setCameraError('Tu navegador no expone cámara en vivo. Toca «Elegir foto o abrir cámara» abajo.');
        return;
      }
      try {
        const stream = await navigator.mediaDevices.getUserMedia({
          audio: false,
          video: {
            facingMode: { ideal: facingMode },
            width: { ideal: 1280 },
            height: { ideal: 960 }
          }
        });
        if (!alive) {
          stream.getTracks().forEach((t) => t.stop());
          return;
        }
        streamRef.current = stream;
        if (videoRef.current) {
          videoRef.current.srcObject = stream;
          await videoRef.current.play().catch(() => {});
        }
        const track = stream.getVideoTracks()[0];
        const caps = (track?.getCapabilities?.() ?? {}) as Record<string, any>;
        setTorchSupported(Boolean(caps.torch));
        setCameraReady(true);
      } catch {
        if (alive) {
          setCameraError('Permite el acceso a la cámara o usa el botón inferior para tomar/subir la foto del producto.');
        }
      }
    })();
    return () => {
      alive = false;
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
      /* equipo sin soporte torch dinámico */
    }
  };

  const applyScannedDraft = (d: AiScannedProductDraft) => {
    setDraft(d);
    setName(d.name);
    setPricePen((d.suggested_price_cents / 100).toFixed(2));
    setCategory(d.category || 'General');
    setDescription(d.description || '');
    setStock(d.duplicate_match?.stock ?? 12);
    setSku(d.sku || '');
    setTags(d.tags || []);
    setUseExistingUpdate(Boolean(d.duplicate_match));
    setStep('confirm');
  };

  const analyzeImage = async (dataUrl: string, hint?: string) => {
    setCapturedDataUrl(dataUrl);
    setStep('analyzing');
    try {
      const res = await v3Api.scanProductWithAi({ image_base64: dataUrl, hint });
      hapticMedium();
      applyScannedDraft(res.scan);
    } catch (e: any) {
      toast.error(e?.message || 'No pudimos analizar la foto del producto.');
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
    const reader = new FileReader();
    reader.onload = () => {
      const img = new Image();
      img.onload = () => {
        compressImageToDataUrl(img)
          .then((dataUrl) => analyzeImage(dataUrl, file.name))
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
      toast.error('Verifica el nombre del producto.');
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
      hapticMedium();
      setSavedCount((c) => c + 1);
      setLastAddedName(cleanName);
      onProductAdded?.(res.catalog_count);
      toast.success(
        res.updated_existing
          ? `«${cleanName}» actualizado en tu catálogo.`
          : `«${cleanName}» agregado a tu catálogo.`
      );
      setStep('done');
    } catch (e: any) {
      toast.error(e?.message || 'No pudimos guardar el producto en tu catálogo.');
    } finally {
      setSaving(false);
    }
  };

  const resetForNextScan = () => {
    setCapturedDataUrl(null);
    setDraft(null);
    setStep('camera');
  };

  const handleCloseAll = () => {
    stopCamera();
    setCapturedDataUrl(null);
    setDraft(null);
    setStep('camera');
    onClose();
  };

  if (typeof document === 'undefined') return null;

  return createPortal(
    <AnimatePresence>
      {open && (
        <m.div
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          role="dialog"
          aria-modal="true"
          aria-label="Escáner IA de productos"
          className="fixed inset-0 z-[90] bg-[#060D1C] text-[#FFFEFF] flex flex-col justify-between overflow-hidden"
        >
          <input
            ref={fileInputRef}
            type="file"
            accept="image/jpeg,image/png,image/webp"
            capture="environment"
            onChange={handleFilePicked}
            className="hidden"
          />

          {/* Cabecera superior */}
          <div className="px-4 pt-[max(14px,env(safe-area-inset-top))] pb-2.5 flex items-center justify-between gap-2 shrink-0 border-b border-white/10">
            <div className="flex items-center gap-2.5 min-w-0">
              <span className="w-9 h-9 rounded-full bg-[#1A3BB0] text-white flex items-center justify-center shrink-0">
                <Sparkles size={17} />
              </span>
              <div className="min-w-0">
                <h2 className="font-display text-sm font-bold text-white truncate">Escáner IA de Productos</h2>
                <p className="text-[11px] text-[#AFC5F6] truncate">
                  {step === 'camera'
                    ? 'Apunta al producto y toma una foto'
                    : step === 'analyzing'
                      ? 'Visión IA reconociendo producto…'
                      : step === 'confirm'
                        ? 'Confirma si el producto reconocido es correcto'
                        : 'Guardado en Mi catálogo y Tienda Agentic'}
                </p>
              </div>
            </div>

            <div className="flex items-center gap-1.5 shrink-0">
              {savedCount > 0 && (
                <span className="px-2.5 py-1 rounded-full bg-emerald-500/20 border border-emerald-400/40 text-emerald-300 text-[11px] font-semibold">
                  +{savedCount}
                </span>
              )}
              <button
                type="button"
                aria-label="Cerrar escáner"
                onClick={handleCloseAll}
                className="w-9 h-9 rounded-full bg-white/12 text-white flex items-center justify-center cursor-pointer active:scale-95"
              >
                <X size={17} />
              </button>
            </div>
          </div>

          {/* PASO 1 · Visor de cámara en vivo */}
          {step === 'camera' && (
            <div className="flex-1 flex flex-col justify-between p-4 min-h-0">
              <div className="relative flex-1 min-h-[260px] rounded-[28px] overflow-hidden bg-[#0E1A30] border border-[#AFC5F6]/25 flex items-center justify-center">
                <video
                  ref={videoRef}
                  playsInline
                  muted
                  autoPlay
                  className={`w-full h-full object-cover ${cameraReady ? 'opacity-100' : 'opacity-0'}`}
                />

                {/* Retícula de encuadre inteligente */}
                <div className="pointer-events-none absolute inset-6 rounded-[24px] border border-white/25">
                  <span className="kuota-qr-corner tl !border-white !w-6 !h-6" />
                  <span className="kuota-qr-corner tr !border-white !w-6 !h-6" />
                  <span className="kuota-qr-corner bl !border-white !w-6 !h-6" />
                  <span className="kuota-qr-corner br !border-white !w-6 !h-6" />
                </div>

                {!cameraReady && (
                  <div className="absolute inset-0 p-6 flex flex-col items-center justify-center text-center space-y-3">
                    <div className="w-14 h-14 rounded-full bg-[#1A3BB0]/35 border border-[#AFC5F6]/30 flex items-center justify-center">
                      <Camera size={24} className="text-[#AFC5F6]" />
                    </div>
                    <p className="text-xs text-[#AFC5F6] max-w-[250px] leading-relaxed">
                      {cameraError || 'Iniciando cámara para escanear tu producto…'}
                    </p>
                    <button
                      type="button"
                      onClick={() => fileInputRef.current?.click()}
                      className="px-4 h-10 rounded-full bg-[#2B56E6] text-white font-display text-xs font-semibold inline-flex items-center gap-2 cursor-pointer"
                    >
                      <ImagePlus size={15} /> Elegir foto o abrir cámara
                    </button>
                  </div>
                )}

                {/* Controles flotantes de linterna y giro */}
                {cameraReady && (
                  <div className="absolute top-3 right-3 flex items-center gap-2">
                    {torchSupported && (
                      <button
                        type="button"
                        onClick={() => void toggleTorch()}
                        aria-label="Linterna"
                        className={`w-9 h-9 rounded-full flex items-center justify-center cursor-pointer ${
                          torchOn ? 'bg-amber-400 text-[#060D1C]' : 'bg-black/45 text-white border border-white/20'
                        }`}
                      >
                        <Flashlight size={16} />
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => setFacingMode((m) => (m === 'environment' ? 'user' : 'environment'))}
                      aria-label="Cambiar cámara"
                      className="w-9 h-9 rounded-full bg-black/45 text-white border border-white/20 flex items-center justify-center cursor-pointer"
                    >
                      <RefreshCw size={15} />
                    </button>
                  </div>
                )}
              </div>

              {/* Barra inferior de disparo + galería */}
              <div className="pt-4 pb-[max(12px,env(safe-area-inset-bottom))] flex items-center justify-between gap-4">
                <button
                  type="button"
                  onClick={() => fileInputRef.current?.click()}
                  className="h-11 px-4 rounded-full bg-white/10 border border-white/15 text-xs font-semibold text-white inline-flex items-center gap-1.5 cursor-pointer"
                >
                  <ImagePlus size={15} /> Galería
                </button>

                <button
                  type="button"
                  disabled={!cameraReady}
                  onClick={() => void handleCaptureVideo()}
                  aria-label="Capturar foto del producto"
                  className="w-16 h-16 rounded-full bg-white p-1.5 flex items-center justify-center shadow-[0_0_24px_rgba(43,86,230,0.55)] active:scale-92 transition cursor-pointer disabled:opacity-40"
                >
                  <span className="w-full h-full rounded-full bg-[#1A3BB0] flex items-center justify-center text-white">
                    <Camera size={24} />
                  </span>
                </button>

                <div className="w-[88px] text-right text-[11px] text-[#AFC5F6] leading-tight">
                  IA detecta nombre y precio
                </div>
              </div>
            </div>
          )}

          {/* PASO 2 · Analizando con Visión IA */}
          {step === 'analyzing' && (
            <div className="flex-1 flex flex-col items-center justify-center p-6 space-y-5 text-center">
              <div className="relative w-56 h-56 rounded-[28px] overflow-hidden border-2 border-[#2B56E6] shadow-[0_0_36px_rgba(43,86,230,0.45)] bg-[#0E1A30]">
                {capturedDataUrl && (
                  <img src={capturedDataUrl} alt="Producto capturado" className="w-full h-full object-cover" />
                )}
                <div className="kuota-kyc-beam" />
              </div>
              <div className="space-y-1.5">
                <p className="font-display text-base font-bold text-white flex items-center justify-center gap-2">
                  <Loader2 size={18} className="animate-spin text-[#AFC5F6]" />
                  Reconociendo producto con IA…
                </p>
                <p className="text-xs text-[#AFC5F6] max-w-[270px]">
                  Detectando marca, categoría, descripción comercial y precio sugerido en soles.
                </p>
              </div>
            </div>
          )}

          {/* PASO 3 · Confirmación explícita: ¿Es correcto el producto reconocido? */}
          {step === 'confirm' && draft && (
            <div className="flex-1 overflow-y-auto px-4 py-3 pb-[max(20px,env(safe-area-inset-bottom))] space-y-3.5">
              {/* Tarjeta superior de verificación visual */}
              <div className="p-3.5 rounded-[24px] bg-[#0E1A30] border border-[#AFC5F6]/25 flex items-center gap-3.5">
                {capturedDataUrl && (
                  <img
                    src={capturedDataUrl}
                    alt={name}
                    className="w-20 h-20 rounded-[18px] object-cover border border-white/15 shrink-0"
                  />
                )}
                <div className="min-w-0 flex-1 space-y-1">
                  <div className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full bg-[#2B56E6]/30 border border-[#AFC5F6]/30 text-[10.5px] font-semibold text-[#AFC5F6]">
                    <ScanLine size={12} />
                    <span>
                      {draft.provider === 'GEMINI_VISION'
                        ? `IA Gemini Vision · ${Math.round(draft.confidence * 100)}%`
                        : `IA Kuota Vision · ${Math.round(draft.confidence * 100)}%`}
                    </span>
                  </div>
                  <p className="font-display text-sm font-bold text-white leading-snug">
                    ¿Es correcto el producto reconocido?
                  </p>
                  <p className="text-[11px] text-[#97AECF] leading-snug line-clamp-2">
                    {draft.visual_summary}
                  </p>
                </div>
              </div>

              {/* Aviso inteligente si ya existe un producto similar */}
              {draft.duplicate_match && (
                <div className="p-3 rounded-[18px] bg-amber-500/15 border border-amber-400/35 space-y-2">
                  <div className="flex items-start gap-2">
                    <AlertCircle size={15} className="text-amber-300 shrink-0 mt-0.5" />
                    <p className="text-xs text-amber-100 leading-snug">
                      Encontramos <strong>{draft.duplicate_match.name}</strong> en tu catálogo (S/{' '}
                      {(draft.duplicate_match.price_cents / 100).toFixed(2)}).
                    </p>
                  </div>
                  <div className="grid grid-cols-2 gap-1.5">
                    <button
                      type="button"
                      onClick={() => setUseExistingUpdate(true)}
                      className={`py-1.5 rounded-full text-[11px] font-semibold cursor-pointer ${
                        useExistingUpdate ? 'bg-amber-400 text-[#060D1C]' : 'bg-white/10 text-white'
                      }`}
                    >
                      Actualizar existente
                    </button>
                    <button
                      type="button"
                      onClick={() => setUseExistingUpdate(false)}
                      className={`py-1.5 rounded-full text-[11px] font-semibold cursor-pointer ${
                        !useExistingUpdate ? 'bg-[#2B56E6] text-white' : 'bg-white/10 text-white'
                      }`}
                    >
                      Crear como nuevo
                    </button>
                  </div>
                </div>
              )}

              {/* Campos prellenados por la IA (editables en 1 toque antes de confirmar) */}
              <div className="p-4 rounded-[24px] bg-[#0E1A30] border border-[#AFC5F6]/20 space-y-3">
                <div>
                  <label htmlFor="ai-prod-name" className="text-[11px] font-semibold text-[#AFC5F6]">
                    Producto reconocido
                  </label>
                  <input
                    id="ai-prod-name"
                    type="text"
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                    className="mt-1 w-full h-11 px-3.5 rounded-[14px] bg-[#162746] border border-[#AFC5F6]/25 text-sm font-semibold text-white outline-none focus:border-[#2B56E6]"
                  />
                </div>

                <div className="grid grid-cols-2 gap-2.5">
                  <div>
                    <label htmlFor="ai-prod-price" className="text-[11px] font-semibold text-[#AFC5F6]">
                      Precio de venta (S/)
                    </label>
                    <input
                      id="ai-prod-price"
                      type="number"
                      step="0.10"
                      min="0.50"
                      value={pricePen}
                      onChange={(e) => setPricePen(e.target.value)}
                      className="mt-1 w-full h-11 px-3.5 rounded-[14px] bg-[#162746] border border-[#AFC5F6]/25 text-sm font-bold text-white tabular-nums outline-none focus:border-[#2B56E6]"
                    />
                  </div>

                  <div>
                    <span className="block text-[11px] font-semibold text-[#AFC5F6]">Stock disponible</span>
                    <div className="mt-1 h-11 px-2 rounded-[14px] bg-[#162746] border border-[#AFC5F6]/25 flex items-center justify-between">
                      <button
                        type="button"
                        aria-label="Restar stock"
                        onClick={() => setStock((s) => Math.max(0, s - 1))}
                        className="w-8 h-8 rounded-full bg-white/10 text-white flex items-center justify-center cursor-pointer"
                      >
                        <Minus size={14} />
                      </button>
                      <span className="font-display text-sm font-bold text-white tabular-nums">{stock}</span>
                      <button
                        type="button"
                        aria-label="Sumar stock"
                        onClick={() => setStock((s) => s + 1)}
                        className="w-8 h-8 rounded-full bg-[#2B56E6] text-white flex items-center justify-center cursor-pointer"
                      >
                        <Plus size={14} />
                      </button>
                    </div>
                  </div>
                </div>

                <div className="grid grid-cols-2 gap-2.5">
                  <div>
                    <label htmlFor="ai-prod-cat" className="text-[11px] font-semibold text-[#AFC5F6]">
                      Categoría
                    </label>
                    <select
                      id="ai-prod-cat"
                      value={category}
                      onChange={(e) => setCategory(e.target.value)}
                      className="mt-1 w-full h-10 px-3 rounded-[14px] bg-[#162746] border border-[#AFC5F6]/25 text-xs font-semibold text-white outline-none"
                    >
                      {PRODUCT_CATEGORIES.map((c) => (
                        <option key={c} value={c}>
                          {c}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label htmlFor="ai-prod-sku" className="text-[11px] font-semibold text-[#AFC5F6]">
                      Código / SKU
                    </label>
                    <input
                      id="ai-prod-sku"
                      type="text"
                      value={sku}
                      onChange={(e) => setSku(e.target.value)}
                      className="mt-1 w-full h-10 px-3 rounded-[14px] bg-[#162746] border border-[#AFC5F6]/25 font-mono text-xs text-white outline-none"
                    />
                  </div>
                </div>

                <div>
                  <label htmlFor="ai-prod-desc" className="text-[11px] font-semibold text-[#AFC5F6]">
                    Descripción para Tienda Agentic y WhatsApp
                  </label>
                  <textarea
                    id="ai-prod-desc"
                    rows={2}
                    value={description}
                    onChange={(e) => setDescription(e.target.value)}
                    className="mt-1 w-full p-3 rounded-[14px] bg-[#162746] border border-[#AFC5F6]/25 text-xs text-white outline-none"
                  />
                </div>

                {tags.length > 0 && (
                  <div className="flex items-center gap-1.5 flex-wrap">
                    <Tag size={12} className="text-[#AFC5F6]" />
                    {tags.map((tg) => (
                      <span
                        key={tg}
                        className="px-2.5 py-0.5 rounded-full bg-white/10 text-[10.5px] font-medium text-[#AFC5F6]"
                      >
                        #{tg}
                      </span>
                    ))}
                  </div>
                )}
              </div>

              {/* Botones de confirmación explícita */}
              <div className="space-y-2 pt-1">
                <button
                  type="button"
                  disabled={saving}
                  onClick={() => void handleConfirmSave()}
                  className="w-full h-13 rounded-full bg-[#2B56E6] hover:bg-[#1D44C8] text-white font-display font-semibold text-sm flex items-center justify-center gap-2 shadow-[0_6px_20px_rgba(43,86,230,0.4)] cursor-pointer disabled:opacity-60"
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
                </button>

                <button
                  type="button"
                  disabled={saving}
                  onClick={resetForNextScan}
                  className="w-full h-11 rounded-full bg-white/10 text-[#AFC5F6] font-display text-xs font-semibold flex items-center justify-center gap-1.5 cursor-pointer"
                >
                  <RotateCcw size={14} />
                  <span>No es este producto · Tomar otra foto</span>
                </button>
              </div>
            </div>
          )}

          {/* PASO 4 · Agregado con éxito (permite escaneo continuo en lote) */}
          {step === 'done' && (
            <div className="flex-1 flex flex-col items-center justify-center p-6 text-center space-y-5">
              <div className="w-16 h-16 rounded-full bg-emerald-500/20 border border-emerald-400/45 text-emerald-300 flex items-center justify-center">
                <CheckCircle2 size={34} />
              </div>
              <div className="space-y-1.5 max-w-[290px]">
                <h3 className="font-display text-lg font-bold text-white">¡Agregado a tu catálogo!</h3>
                <p className="text-xs text-[#AFC5F6] leading-relaxed">
                  <strong>{lastAddedName}</strong> ya está disponible con foto e índice semántico en tu Tienda Agentic Commerce, Agente WhatsApp y POS.
                </p>
              </div>
              <div className="w-full max-w-xs space-y-2.5 pt-2">
                <button
                  type="button"
                  onClick={resetForNextScan}
                  className="w-full h-13 rounded-full bg-[#2B56E6] text-white font-display font-semibold text-sm flex items-center justify-center gap-2 cursor-pointer"
                >
                  <Camera size={17} />
                  <span>Escanear otro producto</span>
                </button>
                <button
                  type="button"
                  onClick={handleCloseAll}
                  className="w-full h-11 rounded-full bg-white/10 text-white font-display text-xs font-semibold cursor-pointer"
                >
                  Terminar ({savedCount} {savedCount === 1 ? 'producto' : 'productos'})
                </button>
              </div>
            </div>
          )}
        </m.div>
      )}
    </AnimatePresence>,
    document.body
  );
};
