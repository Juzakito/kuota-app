import React, { useEffect, useState } from 'react';
import { m, useReducedMotion } from 'framer-motion';
import { API_ORIGIN, api } from '../../api/client';
import { FEE_PCT } from '../../config/fee';
import { hapticLight, hapticMedium } from '../../lib/haptics';
import {
  ArrowRight,
  CheckCircle2,
  Compass,
  KeyRound,
  ShieldCheck,
  ShoppingBag,
  Sparkles,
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
  const [stats, setStats] = useState({ active_businesses: 18500 });
  const [creatingRole, setCreatingRole] = useState<'MERCHANT' | 'BUYER' | null>(null);
  const reduced = useReducedMotion();

  useEffect(() => {
    api.getStats().then(setStats).catch(() => {});
  }, []);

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
    <div className="flex-1 min-h-0 flex flex-col justify-between p-4 sm:p-5 overflow-y-auto">
      <div className="space-y-4 pt-1">
        {/* Encabezado Apple HIG con logo + pill cristal */}
        <div className="flex items-center justify-between gap-2">
          <img
            src="/brand/Kuotalogotiposvg.svg"
            alt="Kuota"
            className="h-8 object-contain drop-shadow-xs"
          />
          <div className="flex items-center gap-1.5">
            {onOpenIntro && (
              <button
                type="button"
                onClick={() => {
                  hapticLight();
                  onOpenIntro();
                }}
                className="inline-flex items-center gap-1 text-[10.5px] font-extrabold px-2.5 py-1 rounded-full lg-pill text-[#1a3bb0] cursor-pointer"
              >
                <Compass size={12} /> Ver guía
              </button>
            )}
            <span className="inline-flex items-center gap-1 text-[10px] font-extrabold px-2.5 py-1 rounded-full lg-pill text-[#0b2545]">
              <Sparkles size={11} className="text-[#1a3bb0]" /> +{stats.active_businesses.toLocaleString()}
            </span>
          </div>
        </div>

        {/* Hero Liquid Sapphire */}
        <m.div
          initial={reduced ? false : { opacity: 0, y: 10 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.32, ease: [0.22, 1, 0.36, 1] }}
          className="lg-hero-sapphire rounded-[30px] p-5 text-white space-y-3.5"
        >
          <div className="relative z-10 flex items-center gap-3.5">
            <div className="w-16 h-16 rounded-[22px] bg-white/16 backdrop-blur-xl border border-white/28 flex flex-col items-center justify-center shrink-0 shadow-[inset_0_1px_0_rgba(255,255,255,0.45)]">
              <CheckCircle2 size={28} className="text-emerald-300" />
              <span className="text-[8.5px] font-black tracking-wider mt-0.5 text-blue-100">360 PAY</span>
            </div>
            <div className="min-w-0 flex-1 space-y-1.5">
              <div className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full bg-emerald-400/20 border border-emerald-300/35 text-[10px] font-black text-emerald-100">
                <ShieldCheck size={11} /> Kuota Agentic Commerce
              </div>
              <h1 className="text-[clamp(17px,4.8vw,21px)] font-black tracking-tight leading-[1.16] text-white">
                Tu negocio y tus compras IA en un solo lugar.
              </h1>
            </div>
          </div>

          <div className="relative z-10 grid grid-cols-3 gap-2 pt-1">
            {[
              { k: 'Yape / Plin', v: '0 % comisión' },
              { k: 'Tarjeta POS', v: `${FEE_PCT}% + IGV` },
              { k: 'Compras IA', v: 'Topes seguros' }
            ].map((item) => (
              <div
                key={item.k}
                className="rounded-2xl bg-white/12 backdrop-blur-md border border-white/18 px-2.5 py-2 text-center"
              >
                <p className="text-[9.5px] text-blue-100/85 font-semibold truncate">{item.k}</p>
                <p className="text-[11px] font-black text-white mt-0.5 truncate">{item.v}</p>
              </div>
            ))}
          </div>
        </m.div>
      </div>

      {/* Dos caminos claros (Soy comercio / Quiero comprar) + Iniciar sesión */}
      <div className="space-y-3 pt-5 pb-1">
        <p className="text-[11px] font-black uppercase tracking-wider text-[#4a5f7e] px-1">
          Elige cómo empezar
        </p>

        {/* Opción 1: Soy comercio */}
        <m.button
          type="button"
          whileTap={reduced ? undefined : { scale: 0.98 }}
          disabled={!!creatingRole}
          onClick={() => void handleChoose('MERCHANT')}
          className="w-full text-left p-4 lg-btn-primary text-white rounded-[26px] cursor-pointer disabled:opacity-70"
        >
          <div className="flex items-center gap-3.5">
            <div className="w-12 h-12 rounded-[18px] bg-white/16 border border-white/24 flex items-center justify-center shrink-0">
              <Store size={22} />
            </div>
            <div className="flex-1 min-w-0">
              <div className="flex items-center justify-between gap-2">
                <span className="font-black text-[15px] tracking-tight">Soy comercio</span>
                <span className="text-[10px] font-bold bg-white/20 border border-white/20 px-2.5 py-0.5 rounded-full shrink-0">
                  DNI o RUC · Gratis
                </span>
              </div>
              <p className="text-[11.5px] text-blue-100/95 mt-0.5 leading-snug">
                Validador Yape/Plin con sonido, WhatsApp IA, Kuota POS ({FEE_PCT}%) y Studio PC
              </p>
            </div>
            <ArrowRight size={17} className="text-blue-200 shrink-0" />
          </div>
        </m.button>

        {/* Opción 2: Quiero comprar */}
        <m.button
          type="button"
          whileTap={reduced ? undefined : { scale: 0.98 }}
          onClick={() => handleChoose('BUYER')}
          className="w-full text-left p-4 lg-surface rounded-[26px] cursor-pointer"
        >
          <div className="flex items-center gap-3.5">
            <div className="w-12 h-12 rounded-[18px] bg-emerald-500/12 border border-emerald-500/20 text-emerald-700 flex items-center justify-center shrink-0">
              <ShoppingBag size={22} />
            </div>
            <div className="flex-1 min-w-0">
              <div className="flex items-center justify-between gap-2">
                <span className="font-black text-[15px] tracking-tight text-[#0b2545]">Quiero comprar</span>
                <span className="text-[10px] font-bold text-emerald-800 bg-emerald-100/90 px-2.5 py-0.5 rounded-full shrink-0">
                  360 Pay · Activo
                </span>
              </div>
              <p className="text-[11.5px] text-[#4a5f7e] mt-0.5 leading-snug">
                Define tus topes, explora la red de comercios y compra con tu agente IA sin recargar saldo
              </p>
            </div>
            <ArrowRight size={17} className="text-[#1a3bb0] shrink-0" />
          </div>
        </m.button>

        {/* Ya tengo cuenta */}
        <m.button
          type="button"
          whileTap={reduced ? undefined : { scale: 0.98 }}
          onClick={() => {
            hapticLight();
            onLogin();
          }}
          className="w-full py-3.5 rounded-full lg-pill text-[#1a3bb0] font-black text-xs flex items-center justify-center gap-2 cursor-pointer"
        >
          <KeyRound size={15} />
          <span>Ya tengo cuenta · Iniciar sesión</span>
        </m.button>

        <p className="text-[11px] leading-relaxed text-center text-[#4a5f7e] px-2 pb-1">
          Al continuar, aceptas nuestros{' '}
          <a
            href={`${API_ORIGIN}/legal/terminos`}
            target="_blank"
            rel="noopener noreferrer"
            className="underline font-semibold text-[#1a3bb0]"
          >
            Términos
          </a>{' '}
          y la{' '}
          <a
            href={`${API_ORIGIN}/legal/privacidad`}
            target="_blank"
            rel="noopener noreferrer"
            className="underline font-semibold text-[#1a3bb0]"
          >
            Privacidad
          </a>
          .
        </p>
      </div>
    </div>
  );
};
