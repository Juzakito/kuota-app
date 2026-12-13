import React, { useRef, useState } from 'react';
import { AnimatePresence, m, useReducedMotion } from 'framer-motion';
import {
  ArrowLeft,
  ArrowRight,
  Bot,
  CheckCircle2,
  CreditCard,
  Radio,
  ShieldCheck,
  Sparkles,
  Store,
  Wallet
} from 'lucide-react';
import { FEE_PCT } from '../config/fee';
import { hapticLight, hapticSuccess } from '../lib/haptics';

interface WelcomeIntroStoryProps {
  onFinish: () => void;
}

const TOTAL_SLIDES = 3;

/**
 * Historia introductoria de primer arranque con estética Apple iOS 26 Liquid Glass.
 * Explica en 3 pantallas visuales e interactivas (con gesto de deslizamiento) todo lo que
 * una persona nueva puede hacer en Kuota antes de registrarse.
 */
export const WelcomeIntroStory: React.FC<WelcomeIntroStoryProps> = ({ onFinish }) => {
  const [index, setIndex] = useState(0);
  const [direction, setDirection] = useState(1);
  const touchStartX = useRef<number | null>(null);
  const reduced = useReducedMotion();

  const go = (next: number) => {
    if (next < 0) return;
    if (next >= TOTAL_SLIDES) {
      hapticSuccess();
      onFinish();
      return;
    }
    hapticLight();
    setDirection(next > index ? 1 : -1);
    setIndex(next);
  };

  const handleTouchStart = (e: React.TouchEvent) => {
    touchStartX.current = e.touches[0]?.clientX ?? null;
  };

  const handleTouchEnd = (e: React.TouchEvent) => {
    if (touchStartX.current === null) return;
    const endX = e.changedTouches[0]?.clientX ?? touchStartX.current;
    const delta = endX - touchStartX.current;
    touchStartX.current = null;
    if (delta < -48 && index < TOTAL_SLIDES - 1) go(index + 1);
    else if (delta > 48 && index > 0) go(index - 1);
  };

  const slides = [
    {
      eyebrow: 'Paso 1 · Validador automático',
      title: 'Confirma cada Yape y Plin al instante',
      body: 'Escucha automáticamente los avisos oficiales de pago en tu celular, suena al cobrar y filtra tus envíos para evitar capturas falsas.',
      visual: (
        <div className="space-y-3">
          {/* Dynamic Island preview */}
          <div className="lg-island rounded-[24px] p-3.5 text-white flex items-center gap-3">
            <span className="w-10 h-10 rounded-2xl bg-emerald-400/20 border border-emerald-300/35 text-emerald-300 flex items-center justify-center shrink-0">
              <CheckCircle2 size={21} />
            </span>
            <div className="min-w-0 flex-1 text-left">
              <p className="text-[10px] font-black uppercase tracking-wider text-emerald-300">
                Yape validado · Cód. 482
              </p>
              <p className="text-sm font-black truncate">Te yapearon S/ 48.00</p>
              <p className="text-[11px] text-blue-100/80 truncate">María Quispe · Sonido activado</p>
            </div>
          </div>

          <div className="grid grid-cols-3 gap-2">
            {[
              { icon: Radio, label: '0 % comisión', sub: 'Yape y Plin' },
              { icon: ShieldCheck, label: 'Sin estafas', sub: 'Filtra envíos' },
              { icon: Sparkles, label: 'En segundo plano', sub: 'Aun bloqueado' }
            ].map(({ icon: Icon, label, sub }) => (
              <div key={label} className="lg-surface rounded-2xl p-2.5 text-center space-y-1">
                <span className="w-8 h-8 mx-auto rounded-xl bg-[#1a3bb0]/10 text-[#1a3bb0] flex items-center justify-center">
                  <Icon size={16} />
                </span>
                <p className="text-[10.5px] font-black text-[#0b2545] leading-tight">{label}</p>
                <p className="text-[9.5px] text-[#4a5f7e] leading-tight">{sub}</p>
              </div>
            ))}
          </div>
        </div>
      )
    },
    {
      eyebrow: 'Paso 2 · Cobros y Agente IA',
      title: 'Cobra con tarjeta al 1% y vende por WhatsApp',
      body: 'Genera QR o links con comisión baja, emite boletas SUNAT y deja que tu Agente WhatsApp cotice y cobre con tu catálogo 24/7.',
      visual: (
        <div className="space-y-3">
          <div className="lg-hero-sapphire rounded-[26px] p-4 text-white text-left space-y-2.5">
            <div className="relative z-10 flex items-center justify-between">
              <span className="inline-flex items-center gap-1.5 text-[10px] font-black uppercase tracking-wider text-blue-100">
                <CreditCard size={13} /> Kuota POS · {FEE_PCT}% + IGV
              </span>
              <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-white/18">Abono 48 h</span>
            </div>
            <p className="relative z-10 text-2xl font-black tabular-nums">S/ 120.00</p>
            <p className="relative z-10 text-[11px] text-blue-100/90">
              Recibes neto S/ 114.69 directo a tu CCI · Boleta lista
            </p>
          </div>

          <div className="lg-surface rounded-2xl p-3 flex items-center gap-3 text-left">
            <span className="w-10 h-10 rounded-2xl bg-emerald-500/14 text-emerald-700 flex items-center justify-center shrink-0">
              <Bot size={20} />
            </span>
            <div className="min-w-0">
              <p className="text-[11px] font-black text-[#0b2545]">Agente WhatsApp · En vivo</p>
              <p className="text-[11px] text-[#4a5f7e] leading-snug">
                “¡Hola! Sí tenemos talla M a S/ 65. Te envío el QR para confirmar tu pedido.”
              </p>
            </div>
          </div>
        </div>
      )
    },
    {
      eyebrow: 'Paso 3 · Kuota Commerce',
      title: 'Compra con tu Agente IA bajo tus propios topes',
      body: 'Si entras como comprador, defines tus límites obligatorios, exploras comercios verificados y pagas cada orden directo vía 360 Pay sin recargar saldo.',
      visual: (
        <div className="space-y-3">
          <div className="lg-surface rounded-[26px] p-4 text-left space-y-2.5">
            <div className="flex items-center justify-between">
              <span className="inline-flex items-center gap-1.5 text-[10.5px] font-black text-emerald-700 bg-emerald-100/90 px-2.5 py-0.5 rounded-full">
                <ShieldCheck size={12} /> Escudo de presupuesto activo
              </span>
              <Wallet size={16} className="text-[#1a3bb0]" />
            </div>
            <div className="grid grid-cols-2 gap-2 pt-1">
              <div className="rounded-2xl bg-[#eff3ff]/80 px-3 py-2">
                <p className="text-[10px] font-bold text-[#4a5f7e]">Máximo por orden</p>
                <p className="text-base font-black text-[#00248b] tabular-nums">S/ 150.00</p>
              </div>
              <div className="rounded-2xl bg-[#eff3ff]/80 px-3 py-2">
                <p className="text-[10px] font-bold text-[#4a5f7e]">Presupuesto mes</p>
                <p className="text-base font-black text-[#00248b] tabular-nums">S/ 600.00</p>
              </div>
            </div>
          </div>

          <div className="lg-surface rounded-2xl p-3 flex items-center gap-3 text-left">
            <span className="w-10 h-10 rounded-2xl bg-[#1a3bb0]/12 text-[#1a3bb0] flex items-center justify-center shrink-0">
              <Store size={19} />
            </span>
            <div className="min-w-0">
              <p className="text-[11px] font-black text-[#0b2545]">Red de Comercios + 360 Pay</p>
              <p className="text-[11px] text-[#4a5f7e] leading-snug">
                Cero recargas previas: tu agente crea la orden exacta y tú pagas directo en tu banco o Yape.
              </p>
            </div>
          </div>
        </div>
      )
    }
  ];

  const current = slides[index];

  return (
    <div
      className="flex-1 min-h-0 flex flex-col justify-between p-4 sm:p-5 overflow-y-auto"
      onTouchStart={handleTouchStart}
      onTouchEnd={handleTouchEnd}
    >
      {/* Cabecera con logo, indicadores de historia y Omitir */}
      <div className="space-y-4 pt-1">
        <div className="flex items-center justify-between gap-2">
          <img
            src="/brand/Kuotalogotiposvg.svg"
            alt="Kuota"
            className="h-7 object-contain drop-shadow-xs"
          />
          <button
            type="button"
            onClick={() => {
              hapticLight();
              onFinish();
            }}
            className="px-3.5 py-1.5 rounded-full lg-pill text-[11px] font-extrabold text-[#4a5f7e] cursor-pointer"
          >
            Omitir
          </button>
        </div>

        {/* Segmentos de progreso Apple Story */}
        <div className="grid grid-cols-3 gap-1.5" role="progressbar" aria-valuenow={index + 1} aria-valuemin={1} aria-valuemax={TOTAL_SLIDES}>
          {slides.map((s, i) => (
            <button
              key={s.eyebrow}
              type="button"
              aria-label={`Ir al paso ${i + 1}`}
              onClick={() => go(i)}
              className="h-1.5 rounded-full bg-[#0b2545]/12 overflow-hidden cursor-pointer"
            >
              <m.div
                className="h-full rounded-full bg-gradient-to-r from-[#00248b] to-[#2a59ee]"
                initial={false}
                animate={{ width: i <= index ? '100%' : '0%' }}
                transition={reduced ? { duration: 0 } : { duration: 0.28, ease: [0.22, 1, 0.36, 1] }}
              />
            </button>
          ))}
        </div>
      </div>

      {/* Contenido central animado */}
      <div className="my-auto py-4">
        <AnimatePresence mode="wait" custom={direction}>
          <m.div
            key={index}
            initial={reduced ? { opacity: 0 } : { opacity: 0, x: direction * 28, scale: 0.98 }}
            animate={{ opacity: 1, x: 0, scale: 1 }}
            exit={reduced ? { opacity: 0 } : { opacity: 0, x: direction * -28, scale: 0.98 }}
            transition={{ duration: 0.24, ease: [0.22, 1, 0.36, 1] }}
            className="space-y-5"
          >
            {current.visual}

            <div className="space-y-2 text-center px-1">
              <span className="inline-block px-3 py-1 rounded-full lg-pill text-[10.5px] font-black uppercase tracking-wider text-[#1a3bb0]">
                {current.eyebrow}
              </span>
              <h1 className="text-[clamp(18px,5.2vw,22px)] font-black text-[#0b2545] tracking-tight leading-tight">
                {current.title}
              </h1>
              <p className="text-[12.5px] text-[#4a5f7e] leading-relaxed max-w-xs mx-auto">
                {current.body}
              </p>
            </div>
          </m.div>
        </AnimatePresence>
      </div>

      {/* Controles inferiores */}
      <div className="space-y-2.5 pb-1">
        <div className="flex items-center gap-2.5">
          {index > 0 && (
            <button
              type="button"
              onClick={() => go(index - 1)}
              aria-label="Paso anterior"
              className="h-12 w-12 rounded-full lg-pill text-[#0b2545] flex items-center justify-center shrink-0 cursor-pointer"
            >
              <ArrowLeft size={18} />
            </button>
          )}
          <m.button
            type="button"
            whileTap={reduced ? undefined : { scale: 0.97 }}
            onClick={() => go(index + 1)}
            className="flex-1 h-12 rounded-full lg-btn-primary text-white font-black text-sm flex items-center justify-center gap-2 cursor-pointer"
          >
            <span>{index === TOTAL_SLIDES - 1 ? 'Empezar ahora' : 'Siguiente'}</span>
            <ArrowRight size={17} />
          </m.button>
        </div>
        <p className="text-[10.5px] text-center text-[#4a5f7e]">
          {index === TOTAL_SLIDES - 1
            ? 'Toca Empezar ahora · Puedes ver esta guía cuando quieras'
            : 'Desliza o toca Siguiente · Puedes ver esta guía cuando quieras'}
        </p>
      </div>
    </div>
  );
};
