import React from 'react';
import { Fingerprint, KeyRound, Lock } from 'lucide-react';

interface AppLockOverlayProps {
  open: boolean;
  biometricEnabled: boolean;
  onUnlock: () => void;
  onUnlockPin: () => void;
  onLogout: () => void;
}

/**
 * Kuota · Pantalla de bloqueo por inactividad (encuadre limpio estilo Yape + DESIGN.md).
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
      className="fixed inset-0 z-[60] flex flex-col items-center justify-between bg-[#0B2545] text-[#FFFEFF] px-6 pt-[max(44px,calc(env(safe-area-inset-top)+24px))] pb-[max(28px,env(safe-area-inset-bottom))] text-center"
    >
      <div className="flex flex-col items-center gap-4 my-auto">
        <div className="relative">
          <div className="w-20 h-20 rounded-full bg-white/12 border border-[#AFC5F6]/30 flex items-center justify-center p-2.5">
            <img
              src="/brand/LogoKuota_.png"
              alt="Kuota"
              className="w-full h-full object-contain rounded-full"
            />
          </div>
          <span className="absolute -bottom-1 -right-1 w-8 h-8 rounded-full bg-[#1A3BB0] text-[#FFFEFF] flex items-center justify-center ring-2 ring-[#0B2545]">
            <Lock size={14} strokeWidth={2.3} />
          </span>
        </div>

        <div className="space-y-1.5 max-w-[260px]">
          <h1 className="font-display text-2xl font-bold tracking-[-0.02em]">Kuota bloqueada</h1>
          <p className="text-xs text-[#AFC5F6] leading-relaxed">
            Ingresa tu clave o huella para continuar.
          </p>
        </div>
      </div>

      <div className="w-full max-w-[320px] space-y-2.5">
        <button
          type="button"
          onClick={onUnlock}
          className="w-full h-14 rounded-full bg-[#FFFEFF] text-[#1A3BB0] font-display font-semibold text-sm inline-flex items-center justify-center gap-2 cursor-pointer active:scale-[0.98] transition"
        >
          {biometricEnabled ? <Fingerprint size={19} /> : <KeyRound size={18} />}
          {biometricEnabled ? 'Desbloquear con huella' : 'Ingresar mi PIN'}
        </button>

        {biometricEnabled && (
          <button
            type="button"
            onClick={onUnlockPin}
            className="w-full h-12 rounded-full bg-white/12 border border-[#AFC5F6]/25 text-[#FFFEFF] font-display text-xs font-semibold inline-flex items-center justify-center gap-1.5 cursor-pointer"
          >
            <KeyRound size={15} /> Usar PIN de 6 dígitos
          </button>
        )}

        <button
          type="button"
          onClick={onLogout}
          className="w-full py-2 text-xs font-medium text-[#AFC5F6] cursor-pointer"
        >
          Cerrar sesión
        </button>
      </div>
    </div>
  );
};
