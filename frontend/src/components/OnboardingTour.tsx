import React, { useEffect, useRef, useState } from 'react';
import { AnimatePresence, m, useReducedMotion } from 'framer-motion';
import {
  ArrowLeft,
  ArrowRight,
  Bot,
  CheckCircle2,
  CreditCard,
  Home,
  Radio,
  Receipt,
  ScanLine,
  ShieldCheck,
  Sparkles,
  Store,
  Wallet,
  X
} from 'lucide-react';
import {
  getTourSteps,
  type OnboardingTourRole,
  type TourStepDef
} from '../lib/onboardingTour';
import { hapticLight, hapticSuccess } from '../lib/haptics';
import { useDialog } from '../hooks/useDialog';

interface OnboardingTourProps {
  open: boolean;
  role: OnboardingTourRole;
  onClose: () => void;
  /** Cambia suavemente la pestaña visible detrás del cristal (sin pedir PIN). */
  onPreviewTab?: (tab: string) => void;
}

const ACCENT_STYLES: Record<TourStepDef['accent'], { badge: string; iconBox: string }> = {
  sapphire: {
    badge: 'bg-[#E6EDFD] text-[#1A3BB0]',
    iconBox: 'bg-[#1A3BB0] text-[#FFFEFF]'
  },
  emerald: {
    badge: 'bg-[#E6EDFD] text-[#0B2545]',
    iconBox: 'bg-[#0B2545] text-[#FFFEFF]'
  },
  indigo: {
    badge: 'bg-[#D6E3FC] text-[#0B2545]',
    iconBox: 'bg-[#1A3BB0] text-[#FFFEFF]'
  },
  violet: {
    badge: 'bg-[#D6E3FC] text-[#0B2545]',
    iconBox: 'bg-[#0B2545] text-[#FFFEFF]'
  }
};

function renderStepIcon(iconKey: TourStepDef['iconKey']) {
  switch (iconKey) {
    case 'home': return <Home size={22} />;
    case 'validator': return <Radio size={22} />;
    case 'sales': return <Receipt size={22} />;
    case 'pos': return <CreditCard size={22} />;
    case 'agent': return <Bot size={22} />;
    case 'shield': return <ShieldCheck size={22} />;
    case 'network': return <Store size={22} />;
    case 'pay360': return <Wallet size={22} />;
    case 'lens': return <ScanLine size={22} />;
  }
}

/**
 * Guía interactiva post-registro estilo Apple Liquid Glass.
 * Explica las funcionalidades clave de la app según el perfil ('commerce' o 'buyer')
 * y muestra suavemente de fondo la pestaña correspondiente para orientar al usuario nuevo.
 */
export const OnboardingTour: React.FC<OnboardingTourProps> = ({
  open,
  role,
  onClose,
  onPreviewTab
}) => (
  <AnimatePresence>
    {open && (
      <OnboardingTourDialog
        key={role}
        role={role}
        onClose={onClose}
        onPreviewTab={onPreviewTab}
      />
    )}
  </AnimatePresence>
);

const OnboardingTourDialog: React.FC<Omit<OnboardingTourProps, 'open'>> = ({
  role,
  onClose,
  onPreviewTab
}) => {
  const steps = getTourSteps(role);
  const [stepIdx, setStepIdx] = useState(0);
  const [dir, setDir] = useState(1);
  const cardRef = useRef<HTMLDivElement>(null);
  const touchStartX = useRef<number | null>(null);
  const reduced = useReducedMotion();

  useDialog(cardRef, onClose, { enabled: true });

  // Sincronizar la pestaña visible detrás del cristal en cada paso
  useEffect(() => {
    const tab = steps[stepIdx]?.previewTab;
    if (tab) onPreviewTab?.(tab);
  }, [stepIdx, steps, onPreviewTab]);

  const current = steps[Math.min(stepIdx, steps.length - 1)];
  const isLast = stepIdx >= steps.length - 1;

  const goStep = (next: number) => {
    if (next < 0) return;
    if (next >= steps.length) {
      hapticSuccess();
      onClose();
      return;
    }
    hapticLight();
    setDir(next > stepIdx ? 1 : -1);
    setStepIdx(next);
  };

  if (!current) return null;

  return (
    <div
      className="fixed inset-0 z-[64] flex flex-col justify-end items-center px-3 pt-3"
      style={{ paddingBottom: 'calc(84px + env(safe-area-inset-bottom, 0px))' }}
    >
          {/* Backdrop cristalino: deja ver suavemente la pantalla real detrás */}
          <m.div
            aria-hidden="true"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.2 }}
            onClick={onClose}
            className="fixed inset-0 bg-[#061026]/38 backdrop-blur-[5px]"
          />

          {/* Tarjeta flotante Apple Liquid Glass */}
          <m.div
            ref={cardRef}
            role="dialog"
            aria-modal="true"
            aria-labelledby="kuota-tour-title"
            initial={reduced ? { opacity: 0 } : { opacity: 0, y: 36, scale: 0.95 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={reduced ? { opacity: 0 } : { opacity: 0, y: 28, scale: 0.96 }}
            transition={{ type: 'spring', stiffness: 360, damping: 30 }}
            onTouchStart={(e) => {
              touchStartX.current = e.touches[0]?.clientX ?? null;
            }}
            onTouchEnd={(e) => {
              if (touchStartX.current === null) return;
              const delta = (e.changedTouches[0]?.clientX ?? touchStartX.current) - touchStartX.current;
              touchStartX.current = null;
              if (delta < -45 && !isLast) goStep(stepIdx + 1);
              else if (delta > 45 && stepIdx > 0) goStep(stepIdx - 1);
            }}
            className="relative z-10 w-full max-w-sm max-h-[calc(100dvh-100px)] flex flex-col overflow-hidden lg-surface-strong rounded-[28px] p-4 sm:p-5 gap-3"
          >
            {/* Cabecera fija: contador + cerrar */}
            <div className="flex items-center justify-between gap-2 shrink-0">
              <span className="inline-flex items-center gap-1.5 text-[10.5px] font-black uppercase tracking-wider text-[#1a3bb0]">
                <Sparkles size={12} />
                Guía rápida · {stepIdx + 1} de {steps.length}
              </span>
              <button
                type="button"
                onClick={() => {
                  hapticLight();
                  onClose();
                }}
                aria-label="Cerrar guía rápida"
                className="min-h-[32px] inline-flex items-center gap-1 px-3 py-1.5 rounded-full lg-pill text-[11px] font-bold text-[#4a5f7e] cursor-pointer"
              >
                <span>Saltar</span>
                <X size={13} />
              </button>
            </div>

            {/* Contenido desplazable del paso (nunca corta el botón Siguiente en pantallas de 568px) */}
            <div className="flex-1 min-h-0 overflow-y-auto pr-0.5">
              <AnimatePresence mode="wait" custom={dir}>
                <m.div
                  key={current.id}
                  initial={reduced ? { opacity: 0 } : { opacity: 0, x: dir * 20 }}
                  animate={{ opacity: 1, x: 0 }}
                  exit={reduced ? { opacity: 0 } : { opacity: 0, x: dir * -20 }}
                  transition={{ duration: 0.18, ease: [0.22, 1, 0.36, 1] }}
                  className="space-y-3"
                >
                <div className="flex items-center gap-3">
                  <m.div
                    initial={reduced ? false : { scale: 0.8, rotate: -6 }}
                    animate={{ scale: 1, rotate: 0 }}
                    transition={{ type: 'spring', stiffness: 360, damping: 22 }}
                    className={`w-12 h-12 rounded-full flex items-center justify-center shrink-0 ${ACCENT_STYLES[current.accent].iconBox}`}
                  >
                    {renderStepIcon(current.iconKey)}
                  </m.div>
                  <div className="min-w-0">
                    <h2
                      id="kuota-tour-title"
                      className="font-display text-[17px] font-semibold text-[#0B2545] leading-snug"
                    >
                      {current.title}
                    </h2>
                    <span className="font-display text-xs font-semibold text-[#1A3BB0]">
                      {current.badge}
                    </span>
                  </div>
                </div>

                <p className="text-[13px] text-[#4A5F7E] leading-relaxed">
                  {current.description}
                </p>

                <ul className="space-y-1.5">
                  {current.highlights.slice(0, 3).map((item, hIdx) => (
                    <m.li
                      key={item}
                      initial={reduced ? false : { opacity: 0, y: 8 }}
                      animate={{ opacity: 1, y: 0 }}
                      transition={{ duration: 0.2, delay: hIdx * 0.055 }}
                      className="flex items-start gap-2 rounded-[16px] bg-[#E6EDFD]/70 px-3 py-2 text-xs font-medium text-[#0B2545] leading-snug"
                    >
                      <CheckCircle2 size={15} className="text-[#1A3BB0] shrink-0 mt-0.5" />
                      <span>{item}</span>
                    </m.li>
                  ))}
                </ul>
                </m.div>
              </AnimatePresence>
            </div>

            {/* Pie fijo: indicadores (>= 28x28px) + botones siempre visibles */}
            <div className="space-y-2.5 pt-1 shrink-0 border-t border-[#AFC5F6]/30">
              <div className="flex items-center justify-center gap-1">
                {steps.map((s, i) => (
                  <button
                    key={s.id}
                    type="button"
                    aria-label={`Paso ${i + 1}: ${s.title}`}
                    aria-current={i === stepIdx ? 'step' : undefined}
                    onClick={() => goStep(i)}
                    className="min-w-[28px] min-h-[28px] flex items-center justify-center cursor-pointer"
                  >
                    <span
                      className={`block h-1.5 rounded-full transition-all ${
                        i === stepIdx ? 'w-6 bg-[#1a3bb0]' : 'w-1.5 bg-[#0b2545]/25'
                      }`}
                    />
                  </button>
                ))}
              </div>

              <div className="flex items-center gap-2">
                {stepIdx > 0 && (
                  <button
                    type="button"
                    onClick={() => goStep(stepIdx - 1)}
                    className="h-11 px-4 rounded-full lg-pill text-xs font-extrabold text-[#0b2545] inline-flex items-center gap-1 cursor-pointer"
                  >
                    <ArrowLeft size={14} /> Atrás
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => goStep(stepIdx + 1)}
                  className="flex-1 h-11 rounded-full lg-btn-primary text-white text-xs font-black inline-flex items-center justify-center gap-1.5 cursor-pointer"
                >
                  <span>{isLast ? '¡Listo, empezar!' : 'Siguiente'}</span>
                  {!isLast && <ArrowRight size={15} />}
                </button>
              </div>
            </div>
          </m.div>
        </div>
  );
};
