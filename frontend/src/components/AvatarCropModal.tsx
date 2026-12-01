// Editor interactivo de foto de perfil y catálogo inspirado en Telegram:
// marco circular/cuadrado con arrastre, zoom por pellizco o deslizador, rotación 90°,
// cuadrícula de composición al ajustar, vista previa en vivo y límites claros.
import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Check, RotateCcw, RotateCw, ShieldCheck, X, ZoomIn, ZoomOut } from 'lucide-react';
import {
  PHOTO_OUTPUT_SIZE,
  clampCropOffset,
  computeCropBounds,
  decodePhotoFile,
  renderCroppedPhoto
} from '../utils/image';
import { useDialog } from '../hooks/useDialog';

const VIEWPORT = 280;
const MIN_ZOOM = 1;
const MAX_ZOOM = 3.5;

export interface AvatarCropModalProps {
  file: File;
  shape?: 'circle' | 'square';
  title?: string;
  outputSize?: number;
  onConfirm: (dataUrl: string) => void | Promise<void>;
  onCancel: () => void;
}

export const AvatarCropModal: React.FC<AvatarCropModalProps> = ({
  file,
  shape = 'circle',
  title = 'Ajustar foto',
  outputSize = PHOTO_OUTPUT_SIZE,
  onConfirm,
  onCancel
}) => {
  const dialogRef = useRef<HTMLDivElement>(null);
  useDialog(dialogRef, onCancel, { enabled: true });

  const [imgState, setImgState] = useState<{
    img: HTMLImageElement;
    width: number;
    height: number;
    url: string;
  } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [zoom, setZoom] = useState(1);
  const [rotation, setRotation] = useState(0);
  const [offset, setOffset] = useState({ x: 0, y: 0 });
  const [interacting, setInteracting] = useState(false);
  const [saving, setSaving] = useState(false);

  // Gestos multi-touch y mouse (arrastre 1 dedo + pinch zoom 2 dedos)
  const dragRef = useRef<{
    active: boolean;
    startX: number;
    startY: number;
    origX: number;
    origY: number;
  }>({ active: false, startX: 0, startY: 0, origX: 0, origY: 0 });

  const pinchRef = useRef<{
    active: boolean;
    startDist: number;
    startZoom: number;
  }>({ active: false, startDist: 0, startZoom: 1 });

  useEffect(() => {
    let alive = true;
    let urlToRevoke: string | null = null;
    decodePhotoFile(file)
      .then((res) => {
        urlToRevoke = res.objectUrl;
        if (!alive) {
          URL.revokeObjectURL(res.objectUrl);
          return;
        }
        setImgState({ img: res.img, width: res.width, height: res.height, url: res.objectUrl });
        setZoom(1);
        setRotation(0);
        setOffset({ x: 0, y: 0 });
        setError(null);
      })
      .catch((e: any) => {
        if (alive) setError(e?.message || 'No pudimos abrir esta imagen.');
      });
    return () => {
      alive = false;
      if (urlToRevoke) URL.revokeObjectURL(urlToRevoke);
    };
  }, [file]);

  const applyZoom = useCallback(
    (nextZoom: number) => {
      const clampedZ = Math.max(MIN_ZOOM, Math.min(MAX_ZOOM, Math.round(nextZoom * 100) / 100));
      setZoom(clampedZ);
      if (imgState) {
        setOffset((prev) => clampCropOffset(prev.x, prev.y, imgState.width, imgState.height, VIEWPORT, clampedZ, rotation));
      }
    },
    [imgState, rotation]
  );

  const handleRotate = () => {
    const nextRot = (rotation + 90) % 360;
    setRotation(nextRot);
    if (imgState) {
      setOffset((prev) => clampCropOffset(prev.x, prev.y, imgState.width, imgState.height, VIEWPORT, zoom, nextRot));
    }
  };

  const handleReset = () => {
    setZoom(1);
    setRotation(0);
    setOffset({ x: 0, y: 0 });
  };

  // Mouse drag
  const onPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.pointerType === 'touch') return; // touch se maneja con onTouch* para soportar 2 dedos
    e.currentTarget.setPointerCapture(e.pointerId);
    setInteracting(true);
    dragRef.current = {
      active: true,
      startX: e.clientX,
      startY: e.clientY,
      origX: offset.x,
      origY: offset.y
    };
  };

  const onPointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.pointerType === 'touch' || !dragRef.current.active || !imgState) return;
    const dx = e.clientX - dragRef.current.startX;
    const dy = e.clientY - dragRef.current.startY;
    setOffset(
      clampCropOffset(
        dragRef.current.origX + dx,
        dragRef.current.origY + dy,
        imgState.width,
        imgState.height,
        VIEWPORT,
        zoom,
        rotation
      )
    );
  };

  const onPointerUp = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.pointerType === 'touch') return;
    dragRef.current.active = false;
    setInteracting(false);
  };

  // Touch drag (1 dedo) + pinch-to-zoom (2 dedos)
  const touchDist = (t1: React.Touch, t2: React.Touch) => Math.hypot(t1.clientX - t2.clientX, t1.clientY - t2.clientY);

  const onTouchStart = (e: React.TouchEvent<HTMLDivElement>) => {
    setInteracting(true);
    if (e.touches.length === 2) {
      dragRef.current.active = false;
      pinchRef.current = {
        active: true,
        startDist: touchDist(e.touches[0], e.touches[1]),
        startZoom: zoom
      };
    } else if (e.touches.length === 1) {
      pinchRef.current.active = false;
      dragRef.current = {
        active: true,
        startX: e.touches[0].clientX,
        startY: e.touches[0].clientY,
        origX: offset.x,
        origY: offset.y
      };
    }
  };

  const onTouchMove = (e: React.TouchEvent<HTMLDivElement>) => {
    if (!imgState) return;
    if (e.touches.length === 2 && pinchRef.current.active) {
      const dist = touchDist(e.touches[0], e.touches[1]);
      if (pinchRef.current.startDist > 0) {
        const nextZ = pinchRef.current.startZoom * (dist / pinchRef.current.startDist);
        applyZoom(nextZ);
      }
    } else if (e.touches.length === 1 && dragRef.current.active) {
      const dx = e.touches[0].clientX - dragRef.current.startX;
      const dy = e.touches[0].clientY - dragRef.current.startY;
      setOffset(
        clampCropOffset(
          dragRef.current.origX + dx,
          dragRef.current.origY + dy,
          imgState.width,
          imgState.height,
          VIEWPORT,
          zoom,
          rotation
        )
      );
    }
  };

  const onTouchEnd = (e: React.TouchEvent<HTMLDivElement>) => {
    if (e.touches.length === 0) {
      dragRef.current.active = false;
      pinchRef.current.active = false;
      setInteracting(false);
    } else if (e.touches.length === 1) {
      pinchRef.current.active = false;
      dragRef.current = {
        active: true,
        startX: e.touches[0].clientX,
        startY: e.touches[0].clientY,
        origX: offset.x,
        origY: offset.y
      };
    }
  };

  const onWheel = (e: React.WheelEvent<HTMLDivElement>) => {
    e.preventDefault();
    const delta = e.deltaY < 0 ? 0.14 : -0.14;
    applyZoom(zoom + delta);
  };

  const handleConfirm = async () => {
    if (!imgState || saving) return;
    setSaving(true);
    try {
      const { dataUrl } = renderCroppedPhoto({
        img: imgState.img,
        viewportSize: VIEWPORT,
        offsetX: offset.x,
        offsetY: offset.y,
        zoom,
        rotation,
        outputSize
      });
      await onConfirm(dataUrl);
    } catch (e: any) {
      setError(e?.message || 'No pudimos guardar el recorte.');
      setSaving(false);
    }
  };

  const bounds = imgState
    ? computeCropBounds(imgState.width, imgState.height, VIEWPORT, zoom, rotation)
    : null;

  const previewScale = 40 / VIEWPORT;

  return (
    <div
      className="fixed inset-0 z-[80] flex items-center justify-center bg-[#070b14]/95 backdrop-blur-sm p-4 select-none"
      onClick={onCancel}
    >
      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-label={title}
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-sm rounded-[32px] bg-[#0f1626] border border-white/10 text-white overflow-hidden shadow-2xl flex flex-col"
      >
        {/* Cabecera minimalista */}
        <div className="px-4 pt-4 pb-3 flex items-center justify-between gap-2 border-b border-white/10">
          <button
            type="button"
            onClick={onCancel}
            aria-label="Cancelar recorte"
            className="w-9 h-9 rounded-full bg-white/10 hover:bg-white/15 flex items-center justify-center cursor-pointer"
          >
            <X size={18} />
          </button>
          <div className="text-center min-w-0">
            <h2 className="text-sm font-black tracking-tight truncate">{title}</h2>
            <p className="text-[10px] text-blue-200/80">
              {imgState ? `${imgState.width}×${imgState.height} px · Salida ${outputSize}×${outputSize}` : 'Cargando imagen…'}
            </p>
          </div>
          {/* Vista previa circular en vivo */}
          <div
            className={`w-10 h-10 overflow-hidden bg-white/10 border border-white/30 relative shrink-0 ${
              shape === 'circle' ? 'rounded-full' : 'rounded-xl'
            }`}
            title="Vista previa"
          >
            {imgState && bounds && (
              <img
                src={imgState.url}
                alt=""
                draggable={false}
                style={{
                  position: 'absolute',
                  left: '50%',
                  top: '50%',
                  width: imgState.width,
                  height: imgState.height,
                  maxWidth: 'none',
                  transformOrigin: 'center center',
                  transform: `translate(-50%, -50%) translate(${offset.x * previewScale}px, ${offset.y * previewScale}px) rotate(${rotation}deg) scale(${bounds.scale * previewScale})`
                }}
              />
            )}
          </div>
        </div>

        {/* Lienzo interactivo de encuadre */}
        <div className="px-4 py-5 flex flex-col items-center justify-center">
          {error ? (
            <div className="w-full p-5 rounded-2xl bg-red-500/15 border border-red-400/30 text-center space-y-3">
              <p className="text-xs font-bold text-red-200">{error}</p>
              <button
                type="button"
                onClick={onCancel}
                className="px-4 py-2 rounded-full bg-white text-[#0f1626] text-xs font-black cursor-pointer"
              >
                Elegir otra foto
              </button>
            </div>
          ) : !imgState || !bounds ? (
            <div
              className="rounded-3xl bg-white/5 animate-pulse flex items-center justify-center text-xs text-blue-200"
              style={{ width: VIEWPORT, height: VIEWPORT }}
            >
              Preparando vista previa…
            </div>
          ) : (
            <div
              className="relative overflow-hidden rounded-3xl bg-[#070b14] touch-none cursor-grab active:cursor-grabbing shadow-inner"
              style={{ width: VIEWPORT, height: VIEWPORT }}
              onPointerDown={onPointerDown}
              onPointerMove={onPointerMove}
              onPointerUp={onPointerUp}
              onPointerCancel={onPointerUp}
              onTouchStart={onTouchStart}
              onTouchMove={onTouchMove}
              onTouchEnd={onTouchEnd}
              onWheel={onWheel}
            >
              {/* Imagen transformada */}
              <img
                src={imgState.url}
                alt="Encuadre de foto"
                draggable={false}
                style={{
                  position: 'absolute',
                  left: '50%',
                  top: '50%',
                  width: imgState.width,
                  height: imgState.height,
                  maxWidth: 'none',
                  transformOrigin: 'center center',
                  transform: `translate(-50%, -50%) translate(${offset.x}px, ${offset.y}px) rotate(${rotation}deg) scale(${bounds.scale})`
                }}
              />

              {/* Máscara estilo Telegram (recorte circular o cuadrado suave) */}
              <svg
                width={VIEWPORT}
                height={VIEWPORT}
                viewBox={`0 0 ${VIEWPORT} ${VIEWPORT}`}
                className="absolute inset-0 pointer-events-none"
                aria-hidden="true"
              >
                <defs>
                  <mask id="kuota-crop-mask">
                    <rect width={VIEWPORT} height={VIEWPORT} fill="white" />
                    {shape === 'circle' ? (
                      <circle cx={VIEWPORT / 2} cy={VIEWPORT / 2} r={VIEWPORT / 2 - 10} fill="black" />
                    ) : (
                      <rect x={10} y={10} width={VIEWPORT - 20} height={VIEWPORT - 20} rx={22} fill="black" />
                    )}
                  </mask>
                </defs>
                <rect width={VIEWPORT} height={VIEWPORT} fill="rgba(7,11,20,0.62)" mask="url(#kuota-crop-mask)" />
                {shape === 'circle' ? (
                  <circle
                    cx={VIEWPORT / 2}
                    cy={VIEWPORT / 2}
                    r={VIEWPORT / 2 - 10}
                    fill="none"
                    stroke="rgba(255,255,255,0.92)"
                    strokeWidth="2"
                  />
                ) : (
                  <rect
                    x={10}
                    y={10}
                    width={VIEWPORT - 20}
                    height={VIEWPORT - 20}
                    rx={22}
                    fill="none"
                    stroke="rgba(255,255,255,0.92)"
                    strokeWidth="2"
                  />
                )}
                {/* Cuadrícula 3×3 visible durante arrastre/zoom */}
                <g opacity={interacting ? 0.45 : 0} className="transition-opacity duration-150" stroke="white" strokeWidth="0.75">
                  <line x1={VIEWPORT / 3} y1={10} x2={VIEWPORT / 3} y2={VIEWPORT - 10} />
                  <line x1={(VIEWPORT * 2) / 3} y1={10} x2={(VIEWPORT * 2) / 3} y2={VIEWPORT - 10} />
                  <line x1={10} y1={VIEWPORT / 3} x2={VIEWPORT - 10} y2={VIEWPORT / 3} />
                  <line x1={10} y1={(VIEWPORT * 2) / 3} x2={VIEWPORT - 10} y2={(VIEWPORT * 2) / 3} />
                </g>
              </svg>

              <span className="pointer-events-none absolute bottom-2.5 left-1/2 -translate-x-1/2 px-2.5 py-0.5 rounded-full bg-black/55 text-[10px] font-bold text-white/90">
                Arrastra o pellizca para encuadrar
              </span>
            </div>
          )}
        </div>

        {/* Controles de zoom y rotación */}
        {!error && (
          <div className="px-5 pb-5 space-y-3.5">
            <div className="flex items-center gap-2.5">
              <button
                type="button"
                aria-label="Alejar"
                onClick={() => applyZoom(zoom - 0.25)}
                className="w-8 h-8 rounded-full bg-white/10 hover:bg-white/15 flex items-center justify-center cursor-pointer"
              >
                <ZoomOut size={15} />
              </button>
              <input
                type="range"
                min={MIN_ZOOM}
                max={MAX_ZOOM}
                step={0.05}
                value={zoom}
                aria-label="Nivel de zoom"
                onChange={(e) => applyZoom(Number(e.target.value))}
                onPointerDown={() => setInteracting(true)}
                onPointerUp={() => setInteracting(false)}
                className="flex-1 accent-[#5b8cff] cursor-pointer"
              />
              <button
                type="button"
                aria-label="Acercar"
                onClick={() => applyZoom(zoom + 0.25)}
                className="w-8 h-8 rounded-full bg-white/10 hover:bg-white/15 flex items-center justify-center cursor-pointer"
              >
                <ZoomIn size={15} />
              </button>
              <span className="w-10 text-right text-[11px] font-black tabular-nums text-blue-200">
                {zoom.toFixed(1)}×
              </span>
            </div>

            <div className="flex items-center justify-between gap-2">
              <div className="flex gap-1.5">
                <button
                  type="button"
                  onClick={handleRotate}
                  className="px-3 py-2 rounded-xl bg-white/10 hover:bg-white/15 text-[11px] font-bold flex items-center gap-1.5 cursor-pointer"
                >
                  <RotateCw size={13} /> Rotar
                </button>
                <button
                  type="button"
                  onClick={handleReset}
                  className="px-3 py-2 rounded-xl bg-white/10 hover:bg-white/15 text-[11px] font-bold flex items-center gap-1.5 cursor-pointer"
                >
                  <RotateCcw size={13} /> Centrar
                </button>
              </div>
              <span className="inline-flex items-center gap-1 text-[10px] text-emerald-300 font-bold">
                <ShieldCheck size={12} /> Sin GPS
              </span>
            </div>

            <button
              type="button"
              disabled={saving || !imgState}
              onClick={() => void handleConfirm()}
              className="w-full h-12 rounded-2xl bg-gradient-to-r from-[#2563eb] to-[#1a3bb0] text-white font-black text-sm flex items-center justify-center gap-2 shadow-lg cursor-pointer disabled:opacity-50"
            >
              <Check size={17} /> {saving ? 'Guardando foto…' : 'Usar esta foto'}
            </button>
          </div>
        )}
      </div>
    </div>
  );
};
