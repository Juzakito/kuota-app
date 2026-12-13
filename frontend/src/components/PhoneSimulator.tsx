import React, { useEffect, useState } from 'react';
import { m, useReducedMotion } from 'framer-motion';
import { hapticLight, hapticMedium } from '../lib/haptics';
import {
  ArrowLeft,
  Battery,
  Bot,
  CreditCard,
  Home,
  Lock,
  Receipt,
  SlidersHorizontal,
  Store,
  User,
  Wifi
} from 'lucide-react';

interface PhoneSimulatorProps {
  children: React.ReactNode;
  activeScreenTitle?: string;
  onBack?: () => void;
  showBack?: boolean;
  currentScreenKey: string;
  onNavigate: (screenKey: string) => void;
  activeTab?: string;
  onTabChange?: (tab: string) => void;
  showBottomNav?: boolean;
  /** 'commerce' = 5 pestañas Comercio; 'buyer' = 4 pestañas Quiero comprar (Inicio, Comercios, Preferencias, Cuenta). */
  navMode?: 'commerce' | 'buyer';
  /** Muestra candado sobre el botón central Cobrar cuando el comercio es informal. */
  isFormal?: boolean;
  /** Teléfono real (APK / navegador móvil): pantalla completa, sin marco ni barra de estado simulada. */
  bare?: boolean;
}

const SAFE_TOP = 'var(--safe-area-inset-top, env(safe-area-inset-top, 0px))';
const SAFE_BOTTOM = 'var(--safe-area-inset-bottom, env(safe-area-inset-bottom, 0px))';
const SAFE_LEFT = 'var(--safe-area-inset-left, env(safe-area-inset-left, 0px))';
const SAFE_RIGHT = 'var(--safe-area-inset-right, env(safe-area-inset-right, 0px))';

// Proporción moderna de smartphone insignia (19.5:9) que evita cortes horizontales y verticales en escritorio.
const FRAME_W = 412;
const FRAME_H = 844;
function useFitScale() {
  const calc = () => {
    if (typeof window === 'undefined') return 1;
    const hFit = (window.innerHeight - 48) / FRAME_H;
    const wFit = (window.innerWidth - 36) / FRAME_W;
    return Math.max(0.54, Math.min(1.06, Math.min(hFit, wFit)));
  };
  const [scale, setScale] = useState(calc);
  useEffect(() => {
    const on = () => setScale(calc());
    window.addEventListener('resize', on);
    window.addEventListener('orientationchange', on);
    return () => {
      window.removeEventListener('resize', on);
      window.removeEventListener('orientationchange', on);
    };
  }, []);
  return scale;
}

export const PhoneSimulator: React.FC<PhoneSimulatorProps> = ({
  children,
  activeScreenTitle,
  onBack,
  showBack = false,
  currentScreenKey,
  activeTab = 'inicio',
  onTabChange,
  showBottomNav = true,
  navMode = 'commerce',
  isFormal = false,
  bare = false,
}) => {
  const isOnboarding = currentScreenKey.startsWith('onboarding') || currentScreenKey === 'formalization';
  const dockVisible =
    showBottomNav && !isOnboarding && currentScreenKey !== 'welcome' && currentScreenKey !== 'login';
  const scale = useFitScale();
  const reduced = useReducedMotion();
  const navSpring = { type: 'spring' as const, stiffness: 500, damping: 34 };
  const handleNavTap = (tab: string, heavy = false) => {
    if (heavy) hapticMedium();
    else hapticLight();
    onTabChange?.(tab);
  };

  const frame = (
    <div
      style={bare ? undefined : { width: FRAME_W, height: FRAME_H, transform: `scale(${scale})`, transformOrigin: 'top left' }}
      className={
        bare
          ? 'fixed inset-0 w-full h-[100dvh] kuota-liquid-canvas flex flex-col items-center overflow-hidden select-none'
          : 'relative shrink-0 bg-slate-950 rounded-[48px] p-2.5 shadow-2xl border-[7px] border-slate-900 flex flex-col overflow-hidden select-none'
      }
    >
      {!bare && (
        <div className="absolute top-2.5 left-1/2 -translate-x-1/2 w-24 h-5 rounded-full bg-black ring-1 ring-slate-800/70 z-50 flex items-center justify-end pr-2 pointer-events-none shadow-xs">
          <div className="w-2.5 h-2.5 rounded-full bg-[#0d1830] ring-1 ring-slate-800" />
        </div>
      )}

      <div
        className={`relative w-full h-full kuota-liquid-canvas kuota-lg-scope flex flex-col overflow-hidden text-[#0b2545] [transform:translateZ(0)] ${
          bare
            ? 'max-w-[540px] sm:border-x sm:border-white/55 sm:shadow-[0_0_54px_rgba(11,37,69,0.12)]'
            : 'rounded-[38px]'
        }`}
        style={bare ? { paddingTop: SAFE_TOP, paddingLeft: SAFE_LEFT, paddingRight: SAFE_RIGHT } : undefined}
      >
        {!bare && (
          <div aria-hidden="true" className="pt-2.5 px-6 pb-1 flex justify-between items-center text-[11px] font-semibold select-none text-[#0b2545]/80 z-40 bg-transparent">
            <span className="font-bold tracking-tight">9:41</span>
            <div className="flex items-center gap-1.5">
              <span className="text-[10px] font-black tracking-tighter bg-white/60 px-1.5 py-0.5 rounded-md">5G</span>
              <Wifi size={12} strokeWidth={2.5} />
              <div className="flex items-center gap-0.5">
                <span className="text-[10px] font-bold">98%</span>
                <Battery size={13} strokeWidth={2.5} />
              </div>
            </div>
          </div>
        )}

        {showBack && (
          <div className="px-3.5 py-2.5 flex items-center justify-between lg-header z-30">
            <button
              type="button"
              onClick={onBack}
              className="px-2.5 py-1.5 -ml-1 text-[#1a3bb0] lg-pill rounded-full transition flex items-center gap-1 text-xs font-bold cursor-pointer"
            >
              <ArrowLeft size={15} aria-hidden="true" />
              <span>Atrás</span>
            </button>
            {activeScreenTitle ? (
              <span className="font-black text-xs tracking-tight text-[#0b2545] truncate max-w-[210px]">
                {activeScreenTitle}
              </span>
            ) : (
              <div />
            )}
            <div className="w-12" />
          </div>
        )}

        {/* Área principal: el contenido fluye detrás del Dock Liquid Glass con margen seguro al final del scroll */}
        <div
          className={`flex-1 min-h-0 min-w-0 overflow-y-auto overflow-x-hidden relative flex flex-col ${dockVisible ? 'kuota-has-dock' : ''}`}
          style={!dockVisible && bare ? { paddingBottom: SAFE_BOTTOM } : undefined}
        >
          {children}
        </div>

        {/* Barra inferior flotante Apple iOS 26 Liquid Glass · Comercio */}
        {dockVisible && navMode === 'commerce' && (
          <div
            className="pointer-events-none absolute inset-x-0 z-40 px-3 flex justify-center"
            style={{ bottom: `calc(${bare ? '10px' : '14px'} + ${SAFE_BOTTOM})` }}
          >
            <nav
              aria-label="Navegación principal del comercio"
              className="pointer-events-auto w-full max-w-[420px] lg-dock rounded-[30px] px-1.5 py-1.5 grid grid-cols-5 items-center"
            >
              {/* 1. Inicio */}
              <m.button
                type="button"
                whileTap={reduced ? undefined : { scale: 0.9 }}
                onClick={() => handleNavTap('inicio')}
                aria-current={activeTab === 'inicio' ? 'page' : undefined}
                className={`relative flex flex-col items-center justify-center gap-0.5 py-1.5 rounded-[22px] transition-colors cursor-pointer min-w-0 ${
                  activeTab === 'inicio' ? 'text-[#1a3bb0] font-extrabold' : 'text-[#4a5f7e] font-semibold'
                }`}
              >
                {activeTab === 'inicio' && (
                  <m.span
                    layoutId="kuota-nav-pill"
                    transition={reduced ? { duration: 0 } : navSpring}
                    className="absolute inset-0.5 rounded-[22px] lg-dock-pill pointer-events-none"
                  />
                )}
                <span className="relative z-10 flex flex-col items-center gap-0.5">
                  <Home size={20} strokeWidth={activeTab === 'inicio' ? 2.5 : 2} aria-hidden="true" />
                  <span className="text-[10px] tracking-tight truncate">Inicio</span>
                </span>
              </m.button>

              {/* 2. Ventas */}
              <m.button
                type="button"
                whileTap={reduced ? undefined : { scale: 0.9 }}
                onClick={() => handleNavTap('ventas')}
                aria-current={activeTab === 'ventas' ? 'page' : undefined}
                className={`relative flex flex-col items-center justify-center gap-0.5 py-1.5 rounded-[22px] transition-colors cursor-pointer min-w-0 ${
                  activeTab === 'ventas' ? 'text-[#1a3bb0] font-extrabold' : 'text-[#4a5f7e] font-semibold'
                }`}
              >
                {activeTab === 'ventas' && (
                  <m.span
                    layoutId="kuota-nav-pill"
                    transition={reduced ? { duration: 0 } : navSpring}
                    className="absolute inset-0.5 rounded-[22px] lg-dock-pill pointer-events-none"
                  />
                )}
                <span className="relative z-10 flex flex-col items-center gap-0.5">
                  <Receipt size={20} strokeWidth={activeTab === 'ventas' ? 2.5 : 2} aria-hidden="true" />
                  <span className="text-[10px] tracking-tight truncate">Ventas</span>
                </span>
              </m.button>

              {/* 3. Botón Central Liquid Sapphire Orb: Cobrar */}
              <m.button
                type="button"
                whileTap={reduced ? undefined : { scale: 0.9 }}
                onClick={() => handleNavTap('cobros', true)}
                className="relative -top-2.5 flex flex-col items-center justify-center group cursor-pointer min-w-0"
                title={isFormal ? 'Cobrar con tarjeta' : 'Requiere RUC para cobrar con tarjeta'}
              >
                <div className="relative w-12 h-12 lg-orb-sapphire text-white rounded-full flex items-center justify-center">
                  {!reduced && isFormal && (
                    <m.span
                      aria-hidden="true"
                      animate={{ scale: [1, 1.22, 1], opacity: [0.32, 0, 0.32] }}
                      transition={{ duration: 2.8, repeat: Infinity, ease: 'easeInOut' }}
                      className="absolute inset-0 rounded-full ring-2 ring-[#3b82f6]/55 pointer-events-none"
                    />
                  )}
                  <CreditCard size={21} strokeWidth={2.3} aria-hidden="true" />
                  {!isFormal && (
                    <span
                      aria-label="Requiere RUC"
                      className="absolute -top-0.5 -right-0.5 w-5 h-5 rounded-full bg-amber-400 text-[#0b2545] flex items-center justify-center ring-2 ring-white shadow-xs"
                    >
                      <Lock size={10} strokeWidth={2.8} />
                    </span>
                  )}
                </div>
                <span className="text-[9.5px] font-black text-[#1a3bb0] mt-0.5 tracking-tight truncate">
                  Cobrar
                </span>
              </m.button>

              {/* 4. Agente */}
              <m.button
                type="button"
                whileTap={reduced ? undefined : { scale: 0.9 }}
                onClick={() => handleNavTap('agente')}
                aria-current={activeTab === 'agente' ? 'page' : undefined}
                className={`relative flex flex-col items-center justify-center gap-0.5 py-1.5 rounded-[22px] transition-colors cursor-pointer min-w-0 ${
                  activeTab === 'agente' ? 'text-[#1a3bb0] font-extrabold' : 'text-[#4a5f7e] font-semibold'
                }`}
              >
                {activeTab === 'agente' && (
                  <m.span
                    layoutId="kuota-nav-pill"
                    transition={reduced ? { duration: 0 } : navSpring}
                    className="absolute inset-0.5 rounded-[22px] lg-dock-pill pointer-events-none"
                  />
                )}
                <span className="relative z-10 flex flex-col items-center gap-0.5">
                  <Bot size={20} strokeWidth={activeTab === 'agente' ? 2.5 : 2} aria-hidden="true" />
                  <span className="text-[10px] tracking-tight truncate">Agente</span>
                </span>
              </m.button>

              {/* 5. Cuenta */}
              <m.button
                type="button"
                whileTap={reduced ? undefined : { scale: 0.9 }}
                onClick={() => handleNavTap('perfil')}
                aria-current={activeTab === 'perfil' || currentScreenKey === 'profile' ? 'page' : undefined}
                className={`relative flex flex-col items-center justify-center gap-0.5 py-1.5 rounded-[22px] transition-colors cursor-pointer min-w-0 ${
                  activeTab === 'perfil' || currentScreenKey === 'profile'
                    ? 'text-[#1a3bb0] font-extrabold'
                    : 'text-[#4a5f7e] font-semibold'
                }`}
              >
                {(activeTab === 'perfil' || currentScreenKey === 'profile') && (
                  <m.span
                    layoutId="kuota-nav-pill"
                    transition={reduced ? { duration: 0 } : navSpring}
                    className="absolute inset-0.5 rounded-[22px] lg-dock-pill pointer-events-none"
                  />
                )}
                <span className="relative z-10 flex flex-col items-center gap-0.5">
                  <User
                    size={20}
                    strokeWidth={activeTab === 'perfil' || currentScreenKey === 'profile' ? 2.5 : 2}
                    aria-hidden="true"
                  />
                  <span className="text-[10px] tracking-tight truncate">Cuenta</span>
                </span>
              </m.button>
            </nav>
          </div>
        )}

        {/* Barra inferior flotante Apple iOS 26 Liquid Glass · Quiero comprar */}
        {dockVisible && navMode === 'buyer' && (
          <div
            className="pointer-events-none absolute inset-x-0 z-40 px-3 flex justify-center"
            style={{ bottom: `calc(${bare ? '10px' : '14px'} + ${SAFE_BOTTOM})` }}
          >
            <nav
              aria-label="Navegación del comprador"
              className="pointer-events-auto w-full max-w-[420px] lg-dock rounded-[30px] px-2 py-1.5 grid grid-cols-4 items-center"
            >
              {[
                { id: 'buyer_home', Icon: Home, label: 'Inicio' },
                { id: 'buyer_network', Icon: Store, label: 'Comercios' },
                { id: 'buyer_prefs', Icon: SlidersHorizontal, label: 'Prefs' },
                { id: 'buyer_account', Icon: User, label: 'Cuenta' }
              ].map(({ id, Icon, label }) => (
                <m.button
                  key={id}
                  type="button"
                  whileTap={reduced ? undefined : { scale: 0.9 }}
                  onClick={() => handleNavTap(id)}
                  aria-current={activeTab === id ? 'page' : undefined}
                  className={`relative flex flex-col items-center justify-center gap-0.5 py-1.5 rounded-[22px] transition-colors cursor-pointer min-w-0 ${
                    activeTab === id ? 'text-[#1a3bb0] font-extrabold' : 'text-[#4a5f7e] font-semibold'
                  }`}
                >
                  {activeTab === id && (
                    <m.span
                      layoutId="kuota-buyer-pill"
                      transition={reduced ? { duration: 0 } : navSpring}
                      className="absolute inset-0.5 rounded-[22px] lg-dock-pill pointer-events-none"
                    />
                  )}
                  <span className="relative z-10 flex flex-col items-center gap-0.5">
                    <Icon size={20} strokeWidth={activeTab === id ? 2.5 : 2} aria-hidden="true" />
                    <span className="text-[10px] tracking-tight truncate">{label}</span>
                  </span>
                </m.button>
              ))}
            </nav>
          </div>
        )}

        {!bare && (
          <div aria-hidden="true" className="pointer-events-none absolute bottom-1.5 inset-x-0 flex justify-center z-50">
            <div className="w-32 h-1 bg-[#0b2545]/20 rounded-full" />
          </div>
        )}
      </div>
    </div>
  );

  return bare ? frame : <div style={{ width: FRAME_W * scale, height: FRAME_H * scale }}>{frame}</div>;
};
