import React, { useEffect, useState } from 'react';
import {
  ArrowLeft,
  Battery,
  Bot,
  CreditCard,
  Home,
  Lock,
  Receipt,
  SlidersHorizontal,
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
  /** 'commerce' = 5 pestañas Comercio v2; 'buyer' = 3 pestañas Comprador en espera. */
  navMode?: 'commerce' | 'buyer';
  /** Muestra candado sobre el botón central Cobrar cuando el comercio es informal. */
  isFormal?: boolean;
  /** Teléfono real (APK / navegador móvil): pantalla completa, sin marco ni barra de estado simulada. */
  bare?: boolean;
}

const SAFE_TOP = 'var(--safe-area-inset-top, env(safe-area-inset-top, 0px))';
const SAFE_BOTTOM = 'var(--safe-area-inset-bottom, env(safe-area-inset-bottom, 0px))';

const FRAME_W = 450;
const FRAME_H = 800;
function useFitScale() {
  const calc = () => Math.max(0.5, Math.min(1.5, (window.innerHeight - 96) / FRAME_H));
  const [scale, setScale] = useState(calc);
  useEffect(() => {
    const on = () => setScale(calc());
    window.addEventListener('resize', on);
    return () => window.removeEventListener('resize', on);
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
  const scale = useFitScale();

  const frame = (
    <div
      style={bare ? undefined : { width: FRAME_W, height: FRAME_H, transform: `scale(${scale})`, transformOrigin: 'top left' }}
      className={
        bare
          ? 'fixed inset-0 w-full h-[100dvh] bg-[#f9f9ff] flex flex-col overflow-hidden select-none'
          : 'relative shrink-0 bg-slate-950 rounded-[44px] p-2.5 shadow-2xl border-[7px] border-slate-900 flex flex-col overflow-hidden select-none'
      }
    >
      {!bare && (
        <div className="absolute top-2.5 left-1/2 -translate-x-1/2 w-3.5 h-3.5 rounded-full bg-black ring-1 ring-slate-800/60 z-50 flex items-center justify-center pointer-events-none shadow-xs">
          <div className="w-1.5 h-1.5 rounded-full bg-[#0a1120] ring-1 ring-slate-900" />
        </div>
      )}

      <div
        className={`relative w-full h-full bg-[#f9f9ff] flex flex-col overflow-hidden text-[#151c27] [transform:translateZ(0)] ${bare ? '' : 'rounded-[34px]'}`}
        style={bare ? { paddingTop: SAFE_TOP } : undefined}
      >
        {!bare && (
          <div aria-hidden="true" className="pt-2 px-5 pb-1 flex justify-between items-center text-[11px] font-semibold select-none text-slate-800 z-40 bg-transparent">
            <span className="font-bold tracking-tight">12:30</span>
            <div className="flex items-center gap-1.5 text-slate-700">
              <span className="text-[10px] font-black tracking-tighter bg-slate-200/90 px-1 py-0.2 rounded text-slate-800">5G</span>
              <Wifi size={12} strokeWidth={2.5} />
              <div className="flex items-center gap-0.5">
                <span className="text-[10px] font-bold">98%</span>
                <Battery size={13} strokeWidth={2.5} />
              </div>
            </div>
          </div>
        )}

        {showBack && (
          <div className="px-3.5 py-2 flex items-center justify-between border-b border-[#e7eefe] bg-white/95 backdrop-blur z-30 shadow-xs">
            <button
              type="button"
              onClick={onBack}
              className="p-1.5 -ml-1 text-[#1a3bb0] hover:bg-[#eff3ff] active:scale-95 rounded-xl transition flex items-center gap-1 text-xs font-bold cursor-pointer"
            >
              <ArrowLeft size={16} aria-hidden="true" />
              <span>Atrás</span>
            </button>
            {activeScreenTitle ? (
              <span className="font-black text-xs tracking-tight text-[#0b2545] truncate max-w-[210px]">
                {activeScreenTitle}
              </span>
            ) : (
              <div />
            )}
            <div className="w-8" />
          </div>
        )}

        <div className="flex-1 overflow-y-auto overflow-x-hidden relative flex flex-col">
          {children}
        </div>

        {/* Barra inferior v2 · Comercio (Inicio · Ventas · Cobrar · Agente · Cuenta) */}
        {showBottomNav && !isOnboarding && currentScreenKey !== 'welcome' && currentScreenKey !== 'login' && navMode === 'commerce' && (
          <nav aria-label="Navegación principal del comercio" className="bg-white border-t border-[#e1e8f8] px-1 py-1.5 grid grid-cols-5 items-center z-40 shadow-lg">
            {/* 1. Inicio */}
            <button
              type="button"
              onClick={() => onTabChange?.('inicio')}
              aria-current={activeTab === 'inicio' ? 'page' : undefined}
              className={`flex flex-col items-center justify-center gap-0.5 py-1 transition cursor-pointer active:scale-95 min-w-0 ${
                activeTab === 'inicio' ? 'text-[#1a3bb0] font-bold' : 'text-[#4a5f7e]'
              }`}
            >
              <Home size={21} strokeWidth={activeTab === 'inicio' ? 2.5 : 2} aria-hidden="true" />
              <span className="text-[10px] tracking-tight truncate">Inicio</span>
            </button>

            {/* 2. Ventas */}
            <button
              type="button"
              onClick={() => onTabChange?.('ventas')}
              aria-current={activeTab === 'ventas' ? 'page' : undefined}
              className={`flex flex-col items-center justify-center gap-0.5 py-1 transition cursor-pointer active:scale-95 min-w-0 ${
                activeTab === 'ventas' ? 'text-[#1a3bb0] font-bold' : 'text-[#4a5f7e]'
              }`}
            >
              <Receipt size={21} strokeWidth={activeTab === 'ventas' ? 2.5 : 2} aria-hidden="true" />
              <span className="text-[10px] tracking-tight truncate">Ventas</span>
            </button>

            {/* 3. Botón Central v2: Cobrar con tarjeta (V2-005 / V2-006) */}
            <button
              type="button"
              onClick={() => onTabChange?.('cobros')}
              className="relative -top-3.5 flex flex-col items-center justify-center group cursor-pointer active:scale-95 transition min-w-0"
              title={isFormal ? 'Cobrar con tarjeta' : 'Requiere RUC para cobrar con tarjeta'}
            >
              <div className="relative w-12 h-12 bg-gradient-to-tr from-[#00248b] to-[#1a3bb0] text-white rounded-full shadow-lg shadow-blue-900/35 group-active:scale-95 transition flex items-center justify-center ring-4 ring-white">
                <CreditCard size={22} strokeWidth={2.3} aria-hidden="true" />
                {!isFormal && (
                  <span
                    aria-label="Requiere RUC"
                    className="absolute -top-0.5 -right-0.5 w-5 h-5 rounded-full bg-amber-400 text-[#0b2545] flex items-center justify-center ring-2 ring-white shadow-xs"
                  >
                    <Lock size={11} strokeWidth={2.8} />
                  </span>
                )}
              </div>
              <span className="text-[10px] font-black text-[#1a3bb0] mt-0.5 tracking-tight truncate">
                Cobrar
              </span>
            </button>

            {/* 4. Agente */}
            <button
              type="button"
              onClick={() => onTabChange?.('agente')}
              aria-current={activeTab === 'agente' ? 'page' : undefined}
              className={`flex flex-col items-center justify-center gap-0.5 py-1 transition cursor-pointer active:scale-95 min-w-0 ${
                activeTab === 'agente' ? 'text-[#1a3bb0] font-bold' : 'text-[#4a5f7e]'
              }`}
            >
              <Bot size={21} strokeWidth={activeTab === 'agente' ? 2.5 : 2} aria-hidden="true" />
              <span className="text-[10px] tracking-tight truncate">Agente</span>
            </button>

            {/* 5. Cuenta */}
            <button
              type="button"
              onClick={() => onTabChange?.('perfil')}
              aria-current={activeTab === 'perfil' || currentScreenKey === 'profile' ? 'page' : undefined}
              className={`flex flex-col items-center justify-center gap-0.5 py-1 transition cursor-pointer active:scale-95 min-w-0 ${
                activeTab === 'perfil' || currentScreenKey === 'profile' ? 'text-[#1a3bb0] font-bold' : 'text-[#4a5f7e]'
              }`}
            >
              <User size={21} strokeWidth={activeTab === 'perfil' || currentScreenKey === 'profile' ? 2.5 : 2} aria-hidden="true" />
              <span className="text-[10px] tracking-tight truncate">Cuenta</span>
            </button>
          </nav>
        )}

        {/* Barra inferior v2 · Comprador en lista de espera (U6 · U7 · U8) */}
        {showBottomNav && !isOnboarding && currentScreenKey !== 'welcome' && currentScreenKey !== 'login' && navMode === 'buyer' && (
          <nav aria-label="Navegación del comprador" className="bg-white border-t border-[#e1e8f8] px-2 py-2 grid grid-cols-3 items-center z-40 shadow-lg">
            {[
              { id: 'buyer_home', Icon: Home, label: 'Inicio' },
              { id: 'buyer_prefs', Icon: SlidersHorizontal, label: 'Preferencias' },
              { id: 'buyer_account', Icon: User, label: 'Cuenta' }
            ].map(({ id, Icon, label }) => (
              <button
                key={id}
                type="button"
                onClick={() => onTabChange?.(id)}
                aria-current={activeTab === id ? 'page' : undefined}
                className={`flex flex-col items-center justify-center gap-0.5 py-1 transition cursor-pointer active:scale-95 min-w-0 ${
                  activeTab === id ? 'text-[#1a3bb0] font-bold' : 'text-[#4a5f7e]'
                }`}
              >
                <Icon size={21} strokeWidth={activeTab === id ? 2.5 : 2} aria-hidden="true" />
                <span className="text-[10px] tracking-tight truncate">{label}</span>
              </button>
            ))}
          </nav>
        )}

        {bare ? (
          <div aria-hidden="true" className="w-full bg-white shrink-0" style={{ height: SAFE_BOTTOM }} />
        ) : (
          <div aria-hidden="true" className="w-full flex justify-center pb-2 pt-1 bg-white">
            <div className="w-32 h-1 bg-slate-300 rounded-full" />
          </div>
        )}
      </div>
    </div>
  );

  return bare ? frame : <div style={{ width: FRAME_W * scale, height: FRAME_H * scale }}>{frame}</div>;
};
