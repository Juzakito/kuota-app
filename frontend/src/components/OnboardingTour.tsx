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
    badge: 'bg-[#1a3bb0]/12 text-[#1a3bb0] border border-[#1a3bb0]/20',
    iconBox: 'lg-orb-sapphire text-white'
  },
  emerald: {
    badge: 'bg-emerald-500/14 text-emerald-800 border border-emerald-500/25',
    iconBox: 'bg-gradient-to-br from-emerald-400 to-emerald-600 text-white shadow-lg shadow-emerald-600/30 border border-white/40'
  },
  indigo: {
    badge: 'bg-indigo-500/14 text-indigo-800 border border-indigo-500/25',
    iconBox: 'bg-gradient-to-br from-indigo-500 to-blue-700 text-white shadow-lg shadow-indigo-600/30 border border-white/40'
  },
  violet: {
    badge: 'bg-violet-500/14 text-violet-800 border border-violet-500/25',
    iconBox: 'bg-gradient-to-br from-violet-500 to-indigo-700 text-white shadow-lg shadow-violet-600/30 border border-white/40'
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
      className="fixed inset-0 z-[64] flex flex-col justify-end items-center px-3.5 pb-24"
      style={{ paddingBottom: 'calc(94px + env(safe-area-inset-bottom, 0px))' }}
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
            className="relative z-10 w-full max-w-sm max-h-[82dvh] overflow-y-auto lg-surface-strong rounded-[30px] p-4 sm:p-5 space-y-3.5"
          >
            {/* Cabecera: contador + cerrar */}
            <div className="flex items-center justify-between gap-2">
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
                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full lg-pill text-[10.5px] font-bold text-[#4a5f7e] cursor-pointer"
              >
                <span>Saltar</span>
                <X size={13} />
              </button>
            </div>

            {/* Contenido del paso */}
            <AnimatePresence mode="wait" custom={dir}>
              <m.div
                key={current.id}
                initial={reduced ? { opacity: 0 } : { opacity: 0, x: dir * 20 }}
                animate={{ opacity: 1, x: 0 }}
                exit={reduced ? { opacity: 0 } : { opacity: 0, x: dir * -20 }}
                transition={{ duration: 0.18, ease: [0.22, 1, 0.36, 1] }}
                className="space-y-3.5"
              >
                <div className="flex items-center gap-3">
                  <div
                    className={`w-12 h-12 rounded-[18px] flex items-center justify-center shrink-0 ${ACCENT_STYLES[current.accent].iconBox}`}
                  >
                    {renderStepIcon(current.iconKey)}
                  </div>
                  <div className="min-w-0">
                    <span
                      className={`inline-block px-2.5 py-0.5 rounded-full text-[10px] font-black ${ACCENT_STYLES[current.accent].badge}`}
                    >
                      {current.badge}
                    </span>
                    <h2
                      id="kuota-tour-title"
                      className="text-[17px] font-black text-[#0b2545] tracking-tight leading-snug mt-0.5"
                    >
                      {current.title}
                    </h2>
                  </div>
                </div>

                <p className="text-[12.5px] text-[#4a5f7e] leading-relaxed">
                  {current.description}
                </p>

                <ul className="space-y-1.5">
                  {current.highlights.map((item) => (
                    <li
                      key={item}
                      className="flex items-start gap-2 rounded-2xl bg-[#eff3ff]/65 px-3 py-2 text-[11.5px] font-semibold text-[#0b2545] leading-snug"
                    >
                      <CheckCircle2 size={14} className="text-emerald-600 shrink-0 mt-0.5" />
                      <span>{item}</span>
                    </li>
                  ))}
                </ul>

                {current.dockHint && (
                  <div className="flex items-center justify-center gap-1.5 text-[10.5px] font-bold text-[#1a3bb0] pt-0.5">
                    <span>Ubícalo en tu barra inferior:</span>
                    <span className="px-2.5 py-0.5 rounded-full bg-[#1a3bb0]/12 border border-[#1a3bb0]/20 font-black">
                      {current.dockHint}
                    </span>
                  </div>
                )}
              </m.div>
            </AnimatePresence>

            {/* Indicadores + botones */}
            <div className="space-y-3 pt-1">
              <div className="flex items-center justify-center gap-1.5">
                {steps.map((s, i) => (
                  <button
                    key={s.id}
                    type="button"
                    aria-label={`Paso ${i + 1}: ${s.title}`}
                    onClick={() => goStep(i)}
                    className={`h-1.5 rounded-full transition-all cursor-pointer ${
                      i === stepIdx ? 'w-6 bg-[#1a3bb0]' : 'w-1.5 bg-[#0b2545]/20'
                    }`}
                  />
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
