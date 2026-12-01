import React, { useRef, useState } from 'react';
import { Camera, Image as ImageIcon, ShieldCheck, Trash2, X } from 'lucide-react';
import { useDialog } from '../hooks/useDialog';
import { AvatarCropModal } from './AvatarCropModal';
import { PHOTO_LIMITS_LABEL, PHOTO_OUTPUT_SIZE } from '../utils/image';

/**
 * Selector de foto estilo Telegram con recortador interactivo integrado (encuadre circular o cuadrado,
 * zoom, arrastre, rotación 90° y eliminación local de EXIF/GPS).
 * Mantiene montados los inputs nativos de cámara y galería hasta recibir la imagen.
 */
export const PhotoSourceSheet: React.FC<{
  hasPhoto: boolean;
  onFile?: (file: File) => void;
  onCropped?: (dataUrl: string) => void | Promise<void>;
  onRemove?: () => void;
  onClose: () => void;
  title?: string;
  shape?: 'circle' | 'square';
  outputSize?: number;
}> = ({
  hasPhoto,
  onFile,
  onCropped,
  onRemove,
  onClose,
  title = 'Foto de perfil',
  shape = 'circle',
  outputSize = PHOTO_OUTPUT_SIZE
}) => {
  const ref = useRef<HTMLDivElement>(null);
  const cameraRef = useRef<HTMLInputElement>(null);
  const galleryRef = useRef<HTMLInputElement>(null);
  const [pendingFile, setPendingFile] = useState<File | null>(null);

  useDialog(ref, onClose, { enabled: !pendingFile });

  const picked = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    if (onCropped) {
      setPendingFile(file);
    } else if (onFile) {
      onFile(file);
      onClose();
    }
  };

  if (pendingFile && onCropped) {
    return (
      <AvatarCropModal
        file={pendingFile}
        shape={shape}
        title={title}
        outputSize={outputSize}
        onCancel={() => setPendingFile(null)}
        onConfirm={async (dataUrl) => {
          await onCropped(dataUrl);
          setPendingFile(null);
          onClose();
        }}
      />
    );
  }

  return (
    <div className="fixed inset-0 z-[66] flex items-end justify-center bg-[#0b2545]/50 backdrop-blur-[2px]" onClick={onClose}>
      <div
        ref={ref}
        role="dialog"
        aria-modal="true"
        aria-label={title}
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-md bg-[#f9f9ff] rounded-t-[32px] px-5 pt-3 pb-7 space-y-3"
      >
        <div className="mx-auto w-11 h-1.5 rounded-full bg-[#afc5f6]" aria-hidden="true" />
        <div className="flex items-center justify-between">
          <h2 className="text-lg font-black text-[#151c27] tracking-tight">{title}</h2>
          <button
            type="button"
            onClick={onClose}
            aria-label="Cerrar"
            className="w-9 h-9 rounded-full bg-[#e1e8f8] flex items-center justify-center cursor-pointer"
          >
            <X size={17} aria-hidden="true" />
          </button>
        </div>

        <div className="grid grid-cols-2 gap-2.5">
          <button
            type="button"
            onClick={() => cameraRef.current?.click()}
            className="p-4 rounded-2xl bg-white border border-[#e1e8f8] flex flex-col items-center gap-2 text-center cursor-pointer active:scale-[0.98] transition hover:border-[#1a3bb0]/40"
          >
            <span className="w-12 h-12 rounded-2xl bg-[#eff3ff] text-[#00248b] flex items-center justify-center">
              <Camera size={22} aria-hidden="true" />
            </span>
            <b className="text-xs text-[#151c27]">Tomar foto</b>
          </button>

          <button
            type="button"
            onClick={() => galleryRef.current?.click()}
            className="p-4 rounded-2xl bg-white border border-[#e1e8f8] flex flex-col items-center gap-2 text-center cursor-pointer active:scale-[0.98] transition hover:border-[#1a3bb0]/40"
          >
            <span className="w-12 h-12 rounded-2xl bg-[#eff3ff] text-[#00248b] flex items-center justify-center">
              <ImageIcon size={22} aria-hidden="true" />
            </span>
            <b className="text-xs text-[#151c27]">Galería</b>
          </button>
        </div>

        {/* Límites claros y garantía de privacidad */}
        <div className="px-3 py-2 rounded-2xl bg-[#eff3ff] flex items-center justify-between gap-2 text-[10px] font-bold text-[#3b5278]">
          <span>{PHOTO_LIMITS_LABEL}</span>
          <span className="inline-flex items-center gap-1 text-emerald-700 shrink-0">
            <ShieldCheck size={12} /> Sin GPS
          </span>
        </div>

        {hasPhoto && onRemove && (
          <button
            type="button"
            onClick={() => {
              onRemove();
              onClose();
            }}
            className="w-full h-11 rounded-2xl bg-red-50 text-red-600 font-bold text-xs flex items-center justify-center gap-1.5 cursor-pointer"
          >
            <Trash2 size={15} aria-hidden="true" /> Quitar foto actual
          </button>
        )}

        <input ref={cameraRef} type="file" accept="image/*" capture="user" className="hidden" onChange={picked} aria-label="Tomar foto" />
        <input ref={galleryRef} type="file" accept="image/jpeg,image/png,image/webp,image/*" className="hidden" onChange={picked} aria-label="Elegir foto de la galería" />
      </div>
    </div>
  );
};
