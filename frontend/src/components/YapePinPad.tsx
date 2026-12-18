// Teclado y encuadre de PIN estilo Yape (Kuota v5.15 · ergonómico a pantalla completa, modo claro y oscuro).
import React, { useEffect } from 'react';
import { m } from 'framer-motion';
import { AlertCircle, ArrowLeft, CheckCircle2, Delete, Fingerprint, Loader2, X } from 'lucide-react';
import { hapticLight } from '../lib/haptics';

interface YapePinPadProps {
  title: string;
  subtitle?: string | null;
  /** Etiqueta breve de resumen (ej. "Cobrar S/ 45.00 a Ana") para autorizaciones sensibles. */
  actionSummary?: string | null;
  /** Alerta de seguridad del dispositivo si aplica. */
  warning?: string | null;
  pinLength: number;
  maxLength?: number;
  shakeKey?: number | boolean;
  busy?: boolean;
  success?: boolean;
  locked?: boolean;
  error?: string | null;
  /** Texto auxiliar bajo los puntos (ej. "Te quedan 2 intentos" solo cuando baja). */
  hint?: string | null;
  onDigit: (digit: string) => void;
  onDelete: () => void;
  /** Acción en esquina inferior izquierda (huella o limpiar). */
  biometricAvailable?: boolean;
  onBiometric?: () => void;
  leftActionLabel?: string;
  onLeftAction?: () => void;
  /** Botón superior izquierdo (volver o cerrar). */
  backIcon?: 'arrow' | 'close';
  onBack?: () => void;
  /** Slot opcional arriba a la derecha (ej. ayuda o paso). */
  topRight?: React.ReactNode;
  /** Acción secundaria limpia al pie (ej. "¿Olvidaste tu PIN?" o botón Continuar en creación). */
  footer?: React.ReactNode;
}

const KEYS = ['1', '2', '3', '4', '5', '6', '7', '8', '9', 'LEFT', '0', 'DEL'] as const;

export const YapePinPad: React.FC<YapePinPadProps> = ({
  title,
  subtitle,
  actionSummary,
  warning,
  pinLength,
  maxLength = 6,
  shakeKey = 0,
  busy = false,
  success = false,
  locked = false,
  error = null,
  hint = null,
  onDigit,
  onDelete,
  biometricAvailable = false,
  onBiometric,
  leftActionLabel,
  onLeftAction,
  backIcon = 'arrow',
  onBack,
  topRight,
  footer
}) => {
  const shakeAnim = shakeKey ? { x: [-9, 9, -7, 7, -4, 4, 0] } : { x: 0 };

  // Soporte de teclado físico / accesibilidad (0–9, Backspace, Escape)
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (busy || locked) return;
      const tag = (e.target as HTMLElement | null)?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;
      if (/^[0-9]$/.test(e.key)) {
        e.preventDefault();
        hapticLight();
        onDigit(e.key);
      } else if (e.key === 'Backspace' || e.key === 'Delete') {
        e.preventDefault();
        hapticLight();
        onDelete();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [busy, locked, onDigit, onDelete]);

  return (
    <div className="flex-1 min-h-0 flex flex-col justify-between bg-[#E6EDFD] text-[#0B2545] px-4 sm:px-5 pt-[max(10px,env(safe-area-inset-top))] pb-[max(14px,env(safe-area-inset-bottom))] select-none overflow-y-auto overflow-x-hidden">
      {/* Cabecera limpia tipo Yape */}
      <div className="grid grid-cols-3 items-center shrink-0 min-h-[38px]">
        <div className="justify-self-start">
          {onBack && (
            <button
              type="button"
              disabled={busy}
              onClick={onBack}
              aria-label={backIcon === 'close' ? 'Cerrar' : 'Volver'}
              className="w-9 h-9 sm:w-10 sm:h-10 rounded-full bg-[#FFFEFF] border border-[#AFC5F6]/70 flex items-center justify-center text-[#0B2545] active:scale-95 transition cursor-pointer disabled:opacity-40"
            >
              {backIcon === 'close' ? <X size={18} /> : <ArrowLeft size={18} />}
            </button>
          )}
        </div>
        <div className="justify-self-center flex items-center gap-1.5">
          <img
            src="/brand/LogoKuota_.png"
            alt="Kuota"
            className="w-7 h-7 sm:w-8 sm:h-8 rounded-full object-contain"
          />
        </div>
        <div className="justify-self-end">{topRight}</div>
      </div>

      {/* Zona central superior: título + resumen opcional + 6 puntos circulares */}
      <div className="kuota-pinpad-center flex flex-col items-center text-center px-2 my-auto py-1.5 flex-col gap-3">
        <div className="space-y-0.5 max-w-[300px]">
          <h1 className="font-display text-[clamp(19px,5.4vw,22px)] leading-tight font-bold text-[#0B2545] tracking-[-0.01em]">
            {title}
          </h1>
          {subtitle && (
            <p className="text-xs text-[#4A5F7E] leading-snug">{subtitle}</p>
          )}
        </div>

        {actionSummary && (
          <div className="w-full max-w-[310px] px-3.5 py-2 rounded-[18px] kuota-card-soft text-center">
            <p className="font-display text-xs font-semibold text-[#0B2545] leading-snug">
              {actionSummary}
            </p>
          </div>
        )}

        {warning && (
          <div
            role="alert"
            className="w-full max-w-[310px] px-3 py-1.5 rounded-[16px] bg-amber-50 border border-amber-200 text-[11px] font-medium text-amber-900 leading-snug"
          >
            {warning}
          </div>
        )}

        {/* 6 puntos circulares centrados (estilo Yape) */}
        <m.div
          key={String(shakeKey)}
          animate={shakeAnim}
          transition={{ duration: 0.36 }}
          aria-live="polite"
          aria-label={`${pinLength} de ${maxLength} dígitos`}
          className="inline-flex items-center justify-center gap-3.5 sm:gap-4 px-5 py-3 sm:px-6 sm:py-3.5 rounded-full kuota-card"
        >
          {Array.from({ length: maxLength }, (_, i) => {
            const filled = i < pinLength;
            return (
              <m.span
                key={i}
                initial={false}
                animate={{
                  scale: success ? [1, 1.35, 1] : filled ? 1.12 : 1
                }}
                transition={{ duration: success ? 0.35 : 0.14, delay: success ? i * 0.04 : 0 }}
                className={`w-3.5 h-3.5 rounded-full transition-colors duration-150 ${
                  success
                    ? 'bg-[#1A3BB0]'
                    : error
                      ? 'bg-red-500/80 ring-2 ring-red-400/40'
                      : filled
                        ? 'bg-[#1A3BB0]'
                        : 'bg-[#AFC5F6]/55'
                }`}
              />
            );
          })}
        </m.div>

        {/* Línea de estado fija (evita saltos de encuadre) */}
        <div className="min-h-[20px] flex items-center justify-center px-2" role="alert">
          {success ? (
            <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#1A3BB0]">
              <CheckCircle2 size={15} /> Clave verificada
            </span>
          ) : busy ? (
            <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#1A3BB0]">
              <Loader2 size={14} className="motion-safe:animate-spin" /> Verificando…
            </span>
          ) : error ? (
            <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-red-50 border-2 border-red-700/60 text-xs font-semibold text-red-800 leading-snug">
              <AlertCircle size={14} className="shrink-0" />
              <span>{error}</span>
            </span>
          ) : hint ? (
            <span className="text-xs font-medium text-[#4A5F7E]">{hint}</span>
          ) : null}
        </div>
      </div>

      {/* Teclado numérico ergonómico estilo Yape en zona de pulgar */}
      <div className="w-full max-w-[312px] mx-auto shrink-0 space-y-2">
        <div className="kuota-pinpad-keys grid grid-cols-3 gap-x-3 sm:gap-x-4 gap-y-2">
          {KEYS.map((key) => {
            if (key === 'LEFT') {
              if (biometricAvailable && onBiometric) {
                return (
                  <button
                    key={key}
                    type="button"
                    disabled={busy || success || locked}
                    onClick={() => {
                      hapticLight();
                      onBiometric();
                    }}
                    aria-label="Usar huella o rostro"
                    className="h-[clamp(44px,6.8dvh,62px)] rounded-[20px] bg-[#D6E3FC] text-[#1A3BB0] flex items-center justify-center active:scale-95 transition cursor-pointer disabled:opacity-40"
                  >
                    <Fingerprint size={24} strokeWidth={2} />
                  </button>
                );
              }
              if (leftActionLabel && onLeftAction) {
                return (
                  <button
                    key={key}
                    type="button"
                    disabled={busy || success}
                    onClick={() => {
                      hapticLight();
                      onLeftAction();
                    }}
                    className="h-[clamp(44px,6.8dvh,62px)] rounded-[20px] bg-transparent text-xs font-semibold text-[#4A5F7E] flex items-center justify-center active:scale-95 transition cursor-pointer disabled:opacity-40"
                  >
                    {leftActionLabel}
                  </button>
                );
              }
              return <div key={key} />;
            }

            if (key === 'DEL') {
              return (
                <button
                  key={key}
                  type="button"
                  disabled={busy || success || locked || pinLength === 0}
                  onClick={() => {
                    hapticLight();
                    onDelete();
                  }}
                  aria-label="Borrar dígito"
                  className="h-[clamp(44px,6.8dvh,62px)] rounded-[20px] bg-transparent text-[#0B2545] flex items-center justify-center active:scale-90 transition cursor-pointer disabled:opacity-30"
                >
                  <Delete size={23} strokeWidth={2} />
                </button>
              );
            }

            return (
              <button
                key={key}
                type="button"
                disabled={busy || success || locked}
                onClick={() => {
                  hapticLight();
                  onDigit(key);
                }}
                className="h-[clamp(44px,6.8dvh,62px)] rounded-[20px] lg-key font-display text-[clamp(22px,5.8vw,26px)] font-semibold text-[#0B2545] flex items-center justify-center active:scale-95 transition cursor-pointer disabled:opacity-40 tabular-nums"
              >
                {key}
              </button>
            );
          })}
        </div>

        {footer && <div className="pt-0.5 flex items-center justify-center w-full">{footer}</div>}
      </div>
    </div>
  );
};
