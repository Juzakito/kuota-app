import React from 'react';
import { Fingerprint, KeyRound, Lock, ShieldCheck } from 'lucide-react';

interface AppLockOverlayProps {
  open: boolean;
  biometricEnabled: boolean;
  onUnlock: () => void;
  onUnlockPin: () => void;
  onLogout: () => void;
}

/**
 * Kuota · Pantalla de bloqueo por inactividad con estética Apple Liquid Glass.
 * Conectada al motor biométrico EC P-256 + PIN de 6 dígitos y FLAG_SECURE en App.tsx.
 */
export const AppLockOverlay: React.FC<AppLockOverlayProps> = ({
  open,
  biometricEnabled,
  onUnlock,
  onUnlockPin,
  onLogout
}) => {
  if (!open) return null;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Kuota bloqueada"
      className="fixed inset-0 z-[60] flex flex-col items-center justify-center text-white px-6 text-center overflow-hidden"
      style={{
        background:
          'radial-gradient(80% 50% at 15% 10%, rgba(59,130,246,0.38) 0%, transparent 60%), radial-gradient(70% 45% at 88% 88%, rgba(16,185,129,0.24) 0%, transparent 60%), linear-gradient(165deg, #040d28 0%, #001f7a 52%, #0a1f5e 100%)'
      }}
    >
      <div className="w-full max-w-xs rounded-[32px] bg-white/10 backdrop-blur-2xl border border-white/22 shadow-[inset_0_1px_0_rgba(255,255,255,0.34),0_24px_60px_rgba(0,0,0,0.45)] p-6 flex flex-col items-center">
        <div className="relative mb-5">
          <div className="p-1.5 rounded-[26px] bg-white/15 border border-white/25 shadow-lg">
            <img
              src="/brand/LogoKuota_.png"
              alt="Kuota"
              className="w-18 h-18 rounded-[20px] object-contain"
            />
          </div>
          <span className="absolute -bottom-1.5 -right-1.5 w-8 h-8 rounded-full bg-white text-[#00248b] flex items-center justify-center shadow-lg ring-2 ring-white/40">
            <Lock size={14} strokeWidth={2.5} />
          </span>
        </div>

        <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-emerald-400/18 border border-emerald-300/30 text-[10px] font-black uppercase tracking-wider text-emerald-200 mb-2">
          <ShieldCheck size={12} /> Protección activa
        </span>
        <h1 className="text-2xl font-black tracking-tight">Kuota bloqueada</h1>
        <p className="text-xs text-blue-100/85 mt-1.5 leading-relaxed">
          Valida tu identidad para continuar protegiendo tus ventas, cobros y sesiones.
        </p>

        <div className="mt-6 w-full space-y-2.5">
          <button
            type="button"
            onClick={onUnlock}
            className="w-full py-3.5 rounded-full bg-white text-[#00248b] font-black text-sm shadow-lg inline-flex items-center justify-center gap-2 cursor-pointer"
          >
            {biometricEnabled ? <Fingerprint size={18} /> : <KeyRound size={17} />}
            {biometricEnabled ? 'Desbloquear con huella o rostro' : 'Desbloquear con PIN'}
          </button>

          {biometricEnabled && (
            <button
              type="button"
              onClick={onUnlockPin}
              className="w-full py-2.5 rounded-full bg-white/12 border border-white/22 text-white text-xs font-bold inline-flex items-center justify-center gap-1.5 cursor-pointer"
            >
              <KeyRound size={14} /> Usar PIN de 6 dígitos
            </button>
          )}

          <button
            type="button"
            onClick={onLogout}
            className="mt-1 text-xs font-semibold text-blue-100/80 underline cursor-pointer"
          >
            Cerrar sesión
          </button>
        </div>
      </div>
    </div>
  );
};
