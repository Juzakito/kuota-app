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
 * Kuota v4.1 · Pantalla de bloqueo por inactividad (estilo Yape/BCP).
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
      className="fixed inset-0 z-[60] bg-gradient-to-b from-[#00185c] via-[#00248b] to-[#0d2478] flex flex-col items-center justify-center text-white px-8 text-center"
    >
      <div className="w-20 h-20 rounded-3xl bg-white/15 border border-white/25 flex items-center justify-center mb-5 shadow-lg">
        <Lock size={34} />
      </div>
      <p className="inline-flex items-center gap-1 text-[10.5px] font-black uppercase tracking-wider text-emerald-300 mb-1">
        <ShieldCheck size={12} /> Protección activa
      </p>
      <h1 className="text-2xl font-black tracking-tight">Kuota está bloqueada</h1>
      <p className="text-xs text-white/80 mt-2 max-w-xs leading-relaxed">
        Valida tu identidad para continuar. Así protegemos tus cobros y saldos si dejas el celular desatendido.
      </p>

      <div className="mt-7 w-full max-w-xs space-y-2.5">
        <button
          type="button"
          onClick={onUnlock}
          className="w-full py-3.5 rounded-2xl bg-white text-[#00248b] font-black text-sm shadow-lg inline-flex items-center justify-center gap-2 cursor-pointer"
        >
          {biometricEnabled ? <Fingerprint size={18} /> : <KeyRound size={17} />}
          {biometricEnabled ? 'Desbloquear con huella o rostro' : 'Desbloquear con PIN'}
        </button>

        {biometricEnabled && (
          <button
            type="button"
            onClick={onUnlockPin}
            className="w-full py-2.5 rounded-2xl bg-white/10 border border-white/20 text-white text-xs font-bold inline-flex items-center justify-center gap-1.5 cursor-pointer"
          >
            <KeyRound size={14} /> Usar PIN de 6 dígitos
          </button>
        )}

        <button
          type="button"
          onClick={onLogout}
          className="mt-2 text-xs font-bold text-white/80 underline cursor-pointer"
        >
          Cerrar sesión
        </button>
      </div>
    </div>
  );
};
