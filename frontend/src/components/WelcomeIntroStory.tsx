import React, { useRef, useState } from 'react';
import { Capacitor } from '@capacitor/core';
import { m, useReducedMotion } from 'framer-motion';
import { ArrowLeft, ArrowRight, CheckCircle2 } from 'lucide-react';
import { FEE_MIN_PEN, FEE_PCT } from '../config/fee';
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
      title: 'Valida Yape y Plin al instante',
      body: 'Escucha tus cobros reales con sonido y evita capturas falsas. 0\u00A0% comisión.',
      visual: (
        <div className="space-y-3">
          <div className="lg-hero-sapphire rounded-[28px] p-5 text-[#FFFEFF] flex items-center gap-3.5 text-left">
            <img
              src="/brand/rocki-wave.png"
              alt="Rocki"
              className="relative z-10 w-16 h-16 object-contain shrink-0"
            />
            <div className="relative z-10 min-w-0">
              <div className="flex items-center gap-1.5 flex-wrap">
                <p className="font-display text-xs font-semibold text-[#AFC5F6]">Yape validado</p>
                {!Capacitor.isNativePlatform() && (
                  <span className="px-2 py-0.5 rounded-full bg-[#FFFEFF]/18 text-[10.5px] font-semibold text-[#FFFEFF]">
                    App Android
                  </span>
                )}
              </div>
              <p className="font-display text-2xl font-bold tabular-nums mt-0.5">S/ 48.00</p>
              <p className="text-xs text-[#AFC5F6] mt-0.5 leading-snug">Cód. 482 · María Quispe</p>
            </div>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div className="kuota-card p-3.5 text-left">
              <p className="font-display text-sm font-semibold text-[#0B2545]">{'0\u00A0% comisión'}</p>
              <p className="text-xs text-[#4A5F7E] mt-0.5">Yape y Plin</p>
            </div>
            <div className="kuota-card-soft p-3.5 text-left">
              <p className="font-display text-sm font-semibold text-[#0B2545]">Sin estafas</p>
              <p className="text-xs text-[#4A5F7E] mt-0.5">Filtra envíos</p>
            </div>
          </div>
        </div>
      )
    },
    {
      title: 'Cobra al 1\u00A0% y vende con IA',
      body: `Cobra con tarjeta vía KuotaPay (${FEE_PCT}% + IGV, mín. S/ ${FEE_MIN_PEN.toFixed(2)} + IGV) y deja que tu Agente WhatsApp atienda 24/7.`,
      visual: (
        <div className="space-y-3">
          <div className="lg-hero-sapphire rounded-[28px] p-5 text-[#FFFEFF] flex items-center gap-4 text-left">
            <div className="relative z-10 w-16 h-16 rounded-[18px] bg-[#FFFEFF] p-1 flex items-center justify-center shrink-0">
              <img src="/brand/rocki-kuotapay.png" alt="KuotaPay" className="w-14 h-14 object-contain" />
            </div>
            <div className="relative z-10 min-w-0">
              <p className="font-display text-xs font-semibold text-[#AFC5F6]">
                KuotaPay · {FEE_PCT}% + IGV (mín. S/ {FEE_MIN_PEN.toFixed(2)})
              </p>
              <p className="font-display text-2xl font-bold tabular-nums mt-0.5">S/ 500.00</p>
              <p className="text-xs text-[#AFC5F6] mt-0.5 leading-snug">Abono 48 h · Boleta lista</p>
            </div>
          </div>
          <div className="kuota-card p-3.5 flex items-center gap-3 text-left">
            <div className="w-11 h-11 rounded-[14px] bg-[#FFFEFF] border border-[#AFC5F6]/50 flex items-center justify-center shrink-0 overflow-hidden">
              <img src="/brand/rocki-agente.png" alt="Agente IA" className="w-10 h-10 object-contain" />
            </div>
            <div className="min-w-0">
              <p className="font-display text-[13px] font-semibold text-[#0B2545]">Agente WhatsApp</p>
              <p className="text-xs text-[#4A5F7E] truncate">Cotiza stock y cobra con QR al toque.</p>
            </div>
          </div>
        </div>
      )
    },
    {
      title: 'Compra con límites seguros',
      body: 'Define tu tope mensual con PIN y paga directo con 360 Pay sin recargar saldo.',
      visual: (
        <div className="space-y-3">
          <div className="kuota-card p-4 text-left space-y-3">
            <div className="flex items-center justify-between">
              <span className="inline-flex items-center gap-1.5 font-display text-xs font-semibold text-[#1A3BB0]">
                <CheckCircle2 size={15} /> Topes protegidos con PIN
              </span>
              <img src="/brand/rocki-productos.png" alt="Compras" className="w-10 h-10 object-contain" />
            </div>
            <div className="grid grid-cols-2 gap-2.5">
              <div className="rounded-[16px] bg-[#E6EDFD] px-3.5 py-2.5">
                <p className="text-xs text-[#4A5F7E]">Por compra</p>
                <p className="font-display text-lg font-bold text-[#0B2545] tabular-nums">S/ 150</p>
              </div>
              <div className="rounded-[16px] bg-[#D6E3FC] px-3.5 py-2.5">
                <p className="text-xs text-[#4A5F7E]">Al mes</p>
                <p className="font-display text-lg font-bold text-[#0B2545] tabular-nums">S/ 600</p>
              </div>
            </div>
          </div>
        </div>
      )
    }
  ];

  const current = slides[index];

  return (
    <div
      className="flex-1 min-h-0 flex flex-col justify-between px-5 py-4 overflow-y-auto"
      onTouchStart={handleTouchStart}
      onTouchEnd={handleTouchEnd}
    >
      {/* Cabecera limpia */}
      <div className="space-y-4 pt-1">
        <div className="flex items-center justify-between gap-2 min-h-[44px]">
          <img
            src={`${import.meta.env.BASE_URL}brand/Kuotalogotiposvg.svg`}
            alt="Kuota"
            className="h-7 object-contain kuota-logo-light"
          />
          <img
            src={`${import.meta.env.BASE_URL}brand/Kuotalogotiposvg-dark.svg`}
            alt="Kuota"
            className="h-7 object-contain kuota-logo-dark"
          />
          {index < TOTAL_SLIDES - 1 && (
            <button
              type="button"
              onClick={() => {
                hapticLight();
                onFinish();
              }}
              className="min-h-[48px] px-5 rounded-full lg-pill font-display text-xs font-semibold text-[#0B2545] cursor-pointer"
            >
              Omitir
            </button>
          )}
        </div>

        {/* Progreso Periwinkle -> Persian Blue (DESIGN.md §6.9 · área táctil >= 32px) */}
        <div className="grid grid-cols-3 gap-2" role="group" aria-label={`Paso ${index + 1} de ${TOTAL_SLIDES}`}>
          {slides.map((s, i) => (
            <button
              key={s.title}
              type="button"
              aria-label={`Paso ${i + 1}`}
              aria-current={i === index ? 'step' : undefined}
              onClick={() => go(i)}
              className="py-3 cursor-pointer flex items-center"
            >
              <span className="block w-full h-1.5 rounded-full bg-[#AFC5F6]/55 overflow-hidden">
                <m.div
                  className="h-full rounded-full bg-[#1A3BB0]"
                  initial={false}
                  animate={{ width: i <= index ? '100%' : '0%' }}
                  transition={reduced ? { duration: 0 } : { duration: 0.25, ease: [0.22, 1, 0.36, 1] }}
                />
              </span>
            </button>
          ))}
        </div>
      </div>

      {/* Contenido central (sin mode="wait" para evitar cuadros en blanco en WebViews lentos) */}
      <div className="my-auto py-4">
        <m.div
          key={index}
          initial={reduced ? false : { opacity: 0.25, x: direction * 18 }}
          animate={{ opacity: 1, x: 0 }}
          transition={reduced ? { duration: 0 } : { duration: 0.2, ease: [0.22, 1, 0.36, 1] }}
          className="space-y-6"
        >
          {current.visual}

          <div className="space-y-2 text-center px-1">
            <h1 className="font-display text-[22px] font-bold text-[#0B2545] tracking-[-0.015em] leading-snug">
              {current.title}
            </h1>
            <p className="text-sm text-[#4A5F7E] leading-relaxed max-w-xs mx-auto">
              {current.body}
            </p>
          </div>
        </m.div>
      </div>

      {/* Controles inferiores (56px DESIGN.md §6.1) */}
      <div className="flex items-center gap-2.5 pb-2">
        {index > 0 && (
          <button
            type="button"
            onClick={() => go(index - 1)}
            aria-label="Anterior"
            className="h-14 w-14 rounded-full lg-pill text-[#0B2545] flex items-center justify-center shrink-0 cursor-pointer"
          >
            <ArrowLeft size={20} />
          </button>
        )}
        <m.button
          type="button"
          whileTap={reduced ? undefined : { scale: 0.98 }}
          onClick={() => go(index + 1)}
          className="flex-1 h-14 rounded-full lg-btn-primary text-[#FFFEFF] font-display font-semibold text-base flex items-center justify-center gap-2 cursor-pointer"
        >
          <span>{index === TOTAL_SLIDES - 1 ? 'Empezar' : 'Siguiente'}</span>
          <ArrowRight size={18} />
        </m.button>
      </div>
    </div>
  );
};
