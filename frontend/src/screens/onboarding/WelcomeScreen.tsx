import React, { useState } from 'react';
import { m, useReducedMotion } from 'framer-motion';
import { API_ORIGIN, api } from '../../api/client';
import { FEE_PCT } from '../../config/fee';
import { hapticLight, hapticMedium } from '../../lib/haptics';
import {
  ArrowRight,
  Compass,
  ShoppingBag,
  Store
} from 'lucide-react';

interface WelcomeScreenProps {
  /** A1 v2: "Soy comercio" (MERCHANT) o "Quiero comprar" (BUYER). */
  onSelectRole: (role: 'MERCHANT' | 'BUYER', sessionId: string) => void;
  onLogin: () => void;
  onSessionResolved?: (sessionId: string) => void;
  onOpenIntro?: () => void;
}

export const WelcomeScreen: React.FC<WelcomeScreenProps> = ({
  onSelectRole,
  onLogin,
  onSessionResolved,
  onOpenIntro
}) => {
  const [creatingRole, setCreatingRole] = useState<'MERCHANT' | 'BUYER' | null>(null);
  const reduced = useReducedMotion();

  const handleChoose = async (role: 'MERCHANT' | 'BUYER') => {
    if (creatingRole) return;
    hapticMedium();
    if (role === 'BUYER') {
      onSelectRole(role, `ses_buyer_${Date.now()}`);
      return;
    }
    setCreatingRole(role);
    try {
      const res: any = await api.createSession(role);
      const sid = res?.session_id || `ses_merchant_${Date.now()}`;
      onSessionResolved?.(sid);
      onSelectRole(role, sid);
    } catch {
      onSelectRole(role, `ses_merchant_${Date.now()}`);
    } finally {
      setCreatingRole(null);
    }
  };

  return (
    <div className="flex-1 min-h-0 flex flex-col justify-between px-5 py-4 overflow-y-auto">
      <div className="space-y-5 pt-1">
        {/* Encabezado limpio DESIGN.md §6.2 */}
        <div className="flex items-center justify-between gap-2">
          <img
            src="/brand/Kuotalogotiposvg.svg"
            alt="Kuota"
            className="h-8 object-contain"
          />
          {onOpenIntro && (
            <button
              type="button"
              onClick={() => {
                hapticLight();
                onOpenIntro();
              }}
              aria-label="Ver guía rápida"
              className="h-10 px-3.5 rounded-full lg-pill text-[#0B2545] text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
            >
              <Compass size={15} className="text-[#1A3BB0]" />
              <span>Guía</span>
            </button>
          )}
        </div>

        {/* Hero oficial DESIGN.md §2.6 + §6.14 con Rocki */}
        <m.div
          initial={reduced ? false : { opacity: 0, y: 10 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.28, ease: [0.22, 1, 0.36, 1] }}
          className="relative overflow-hidden kuota-splash-gradient rounded-[28px] p-6 text-[#FFFEFF] shadow-[0_8px_24px_rgba(11,37,69,0.16)]"
        >
          {/* Píldoras decorativas sutiles DESIGN.md §5 */}
          <span aria-hidden="true" className="pointer-events-none absolute -top-5 right-8 w-8 h-28 rounded-full bg-[#AFC5F6]/15" />
          <span aria-hidden="true" className="pointer-events-none absolute top-6 -right-2 w-8 h-24 rounded-full bg-[#FFFEFF]/10" />

          <div className="relative z-10 flex items-center gap-4">
            <img
              src="/brand/rocki-wave.png"
              alt="Rocki, mascota de Kuota"
              className="w-20 h-20 object-contain shrink-0 drop-shadow-[0_6px_12px_rgba(11,37,69,0.28)]"
            />
            <div className="min-w-0 flex-1 space-y-1.5">
              <p className="font-display text-xs font-semibold uppercase tracking-[0.06em] text-[#AFC5F6]">
                Kuota Perú
              </p>
              <h1 className="font-display text-[22px] font-bold leading-[1.2] tracking-[-0.015em] text-[#FFFEFF]">
                Tu negocio y tus compras en un solo lugar.
              </h1>
            </div>
          </div>
        </m.div>
      </div>

      {/* Dos caminos limpios (Soy comercio / Quiero comprar) + Iniciar sesión */}
      <div className="space-y-3 pt-5 pb-2">
        <p className="font-display text-sm font-semibold text-[#0B2545] px-1">
          Elige cómo empezar
        </p>

        {/* Opción 1: Soy comercio — Acción principal Persian Blue */}
        <m.button
          type="button"
          whileTap={reduced ? undefined : { scale: 0.98 }}
          disabled={!!creatingRole}
          onClick={() => void handleChoose('MERCHANT')}
          className="w-full text-left p-4 lg-btn-primary text-[#FFFEFF] rounded-[24px] cursor-pointer disabled:opacity-70"
        >
          <div className="flex items-center gap-3.5">
            <div className="w-11 h-11 rounded-full bg-[#FFFEFF]/15 flex items-center justify-center shrink-0">
              <Store size={20} strokeWidth={2} />
            </div>
            <div className="flex-1 min-w-0">
              <span className="block font-display font-semibold text-[16px] leading-snug">Soy comercio</span>
              <p className="text-[13px] text-[#AFC5F6] mt-0.5 leading-snug">
                Yape/Plin, KuotaPay ({FEE_PCT}%) y agente IA
              </p>
            </div>
            <span className="w-9 h-9 rounded-full bg-[#FFFEFF] text-[#0B2545] flex items-center justify-center shrink-0">
              <ArrowRight size={17} />
            </span>
          </div>
        </m.button>

        {/* Opción 2: Quiero comprar — Tarjeta estándar White */}
        <m.button
          type="button"
          whileTap={reduced ? undefined : { scale: 0.98 }}
          onClick={() => handleChoose('BUYER')}
          className="w-full text-left p-4 kuota-card cursor-pointer"
        >
          <div className="flex items-center gap-3.5">
            <div className="w-11 h-11 rounded-full bg-[#E6EDFD] text-[#0B2545] flex items-center justify-center shrink-0">
              <ShoppingBag size={20} strokeWidth={2} />
            </div>
            <div className="flex-1 min-w-0">
              <span className="block font-display font-semibold text-[16px] leading-snug text-[#0B2545]">
                Quiero comprar
              </span>
              <p className="text-[13px] text-[#4A5F7E] mt-0.5 leading-snug">
                Compra con tu agente IA y límites seguros
              </p>
            </div>
            <span className="w-9 h-9 rounded-full bg-[#0B2545] text-[#FFFEFF] flex items-center justify-center shrink-0">
              <ArrowRight size={17} />
            </span>
          </div>
        </m.button>

        {/* Ya tengo cuenta — Botón secundario Periwinkle */}
        <m.button
          type="button"
          whileTap={reduced ? undefined : { scale: 0.98 }}
          onClick={() => {
            hapticLight();
            onLogin();
          }}
          className="w-full h-13 rounded-full bg-[#AFC5F6]/55 hover:bg-[#AFC5F6]/75 text-[#0B2545] font-display font-semibold text-[15px] flex items-center justify-center gap-2 cursor-pointer"
        >
          <span>Ya tengo cuenta · Iniciar sesión</span>
        </m.button>

        <p className="text-xs leading-relaxed text-center text-[#4A5F7E] px-2 pt-1">
          Al continuar, aceptas nuestros{' '}
          <a
            href={`${API_ORIGIN}/legal/terminos`}
            target="_blank"
            rel="noopener noreferrer"
            className="underline font-medium text-[#1A3BB0]"
          >
            Términos
          </a>{' '}
          y{' '}
          <a
            href={`${API_ORIGIN}/legal/privacidad`}
            target="_blank"
            rel="noopener noreferrer"
            className="underline font-medium text-[#1A3BB0]"
          >
            Privacidad
          </a>
          .
        </p>
      </div>
    </div>
  );
};
