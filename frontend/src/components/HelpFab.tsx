import React, { useEffect, useState } from 'react';
import { ChevronDown, Compass, HelpCircle, MessageCircle, X } from 'lucide-react';
import { getMerchantId } from '../api/client';
import { whatsappLink } from '../config/support';
import { feeLabel } from '../config/fee';
import { hapticLight } from '../lib/haptics';

const FAQ: { q: string; a: string }[] = [
  {
    q: '¿Cómo valida Kuota mis Yape y Plin?',
    a: 'El Validador escucha únicamente las notificaciones oficiales de Yape, Plin y bancos autorizados en tu celular, filtra tus pagos salientes y registra automáticamente cada abono recibido con alerta de sonido.'
  },
  {
    q: '¿Cuándo me llega mi plata de cobros con tarjeta?',
    a: 'Los cobros con tarjeta o link de Kuota POS se liquidan en tu cuenta CCI en un plazo máximo de 48 horas hábiles.'
  },
  {
    q: '¿Cuánto cobra Kuota?',
    a: `El Validador Yape/Plin es 0 % comisión. Para cobros con tarjeta/link cobramos ${feeLabel} por transacción y siempre ves el monto neto antes de cobrar.`
  },
  {
    q: '¿Dónde edito mi tienda online y catálogo masivo?',
    a: 'En Kuota Studio (versión PC/web). Todo lo que edites allí se sincroniza en tiempo real con tu celular y con tus agentes de IA.'
  }
];

interface HelpFabProps {
  screenName: string;
  onStartTour?: () => void;
}

/** Botón flotante Liquid Glass de ayuda y guía rápida: 1 toque desde las pantallas principales. */
export const HelpFab: React.FC<HelpFabProps> = ({ screenName, onStartTour }) => {
  const [open, setOpen] = useState(false);
  const [openIdx, setOpenIdx] = useState<number | null>(null);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open]);

  const account = getMerchantId();
  const message = `Hola Kuota, necesito ayuda.\nPantalla: ${screenName}${account ? `\nCuenta: …${account.slice(-6)}` : ''}`;

  return (
    <>
      <button
        type="button"
        onClick={() => {
          hapticLight();
          setOpen(true);
        }}
        aria-label="Ayuda, guía rápida y soporte"
        className="fixed right-3.5 z-[55] w-11 h-11 rounded-full lg-pill text-[#1a3bb0] flex items-center justify-center cursor-pointer"
        style={{ bottom: 'calc(94px + env(safe-area-inset-bottom, 0px))' }}
      >
        <HelpCircle size={21} strokeWidth={2.2} />
      </button>

      {open && (
        <div
          className="fixed inset-0 z-[65] flex items-end justify-center bg-[#07132b]/45 backdrop-blur-sm"
          onClick={() => setOpen(false)}
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-label="Ayuda y soporte"
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-md lg-surface-strong rounded-t-[34px] p-5 pb-8 space-y-4 max-h-[85vh] overflow-y-auto"
          >
            <div className="w-10 h-1.5 bg-[#94a3b8]/45 rounded-full mx-auto -mt-1" />
            <div className="flex items-center justify-between">
              <div>
                <h2 className="text-lg font-black text-[#0b2545] tracking-tight">¿Necesitas ayuda?</h2>
                <p className="text-[11px] text-[#4a5f7e]">Guía interactiva, respuestas rápidas y soporte humano</p>
              </div>
              <button
                type="button"
                onClick={() => setOpen(false)}
                aria-label="Cerrar"
                className="w-9 h-9 rounded-full lg-pill flex items-center justify-center cursor-pointer"
              >
                <X size={17} className="text-[#0b2545]" />
              </button>
            </div>

            {onStartTour && (
              <button
                type="button"
                onClick={() => {
                  hapticLight();
                  setOpen(false);
                  onStartTour();
                }}
                className="w-full p-3.5 rounded-2xl lg-surface flex items-center justify-between gap-3 text-left cursor-pointer"
              >
                <div className="flex items-center gap-3 min-w-0">
                  <span className="w-10 h-10 rounded-2xl bg-[#1a3bb0]/12 text-[#1a3bb0] flex items-center justify-center shrink-0">
                    <Compass size={20} />
                  </span>
                  <div className="min-w-0">
                    <p className="text-xs font-black text-[#0b2545]">Ver guía interactiva de Kuota</p>
                    <p className="text-[11px] text-[#4a5f7e]">Recorrido paso a paso por todas las funciones</p>
                  </div>
                </div>
                <span className="text-[11px] font-black text-[#1a3bb0] shrink-0">Iniciar →</span>
              </button>
            )}

            <a
              href={whatsappLink(message)}
              target="_blank"
              rel="noopener noreferrer"
              className="w-full py-3.5 rounded-full lg-btn-primary text-white font-black text-sm flex items-center justify-center gap-2"
            >
              <MessageCircle size={18} />
              Escribir a soporte por WhatsApp
            </a>

            <div className="space-y-2">
              <p className="text-[10.5px] font-black text-[#4a5f7e] uppercase tracking-wider px-1">
                Preguntas frecuentes
              </p>
              {FAQ.map((f, i) => (
                <div key={f.q} className="rounded-2xl lg-surface overflow-hidden">
                  <button
                    type="button"
                    aria-expanded={openIdx === i}
                    onClick={() => setOpenIdx(openIdx === i ? null : i)}
                    className="w-full px-3.5 py-3 flex items-center justify-between gap-3 text-left text-xs font-bold text-[#0b2545] cursor-pointer"
                  >
                    {f.q}
                    <ChevronDown
                      size={16}
                      className={`shrink-0 text-[#4a5f7e] transition-transform ${openIdx === i ? 'rotate-180' : ''}`}
                    />
                  </button>
                  {openIdx === i && (
                    <p className="px-3.5 pb-3 text-[12.5px] text-[#4a5f7e] leading-relaxed">{f.a}</p>
                  )}
                </div>
              ))}
            </div>
          </div>
        </div>
      )}
    </>
  );
};
