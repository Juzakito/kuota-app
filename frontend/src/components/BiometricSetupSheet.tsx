import React, { useCallback, useEffect, useRef, useState } from 'react';
import { App as NativeApp } from '@capacitor/app';
import { Capacitor } from '@capacitor/core';
import { CheckCircle2, Cpu, Fingerprint, KeyRound, Loader2, MessageSquare, Settings, ShieldCheck, X } from 'lucide-react';
import { KuotaBiometric, biometricReasonText, type BiometricStatus } from '../plugins/kuotaBiometric';
import { useSecureScreen } from '../plugins/kuotaSecure';
import { completeBiometricEnrollment, startBiometricEnrollment } from '../services/biometricPin';
import { useDialog } from '../hooks/useDialog';

type Step = 'pin' | 'otp' | 'checking' | 'needs_phone' | 'ready' | 'registering' | 'done' | 'unsupported';

/**
 * Registro de huella / Face ID estilo Yape (Enclave Seguro / Android Keystore):
 *  Paso 1 · Prueba de identidad: PIN de 6 dígitos (verificado en servidor).
 *  Paso 2 · Código OTP de validación enviado por WhatsApp o SMS al celular del titular.
 *  Paso 3 · Generación de par de llaves criptográficas EC P-256 dentro del chip seguro del teléfono
 *           al colocar el dedo en el sensor. La llave privada NUNCA sale del hardware; solo la llave
 *           pública sube a Kuota para validar futuros inicios de sesión por desafío firmado.
 *  Nota: Si agregas o cambias huellas en Ajustes del teléfono, Android/iOS invalida la llave y
 *        Kuota pedirá volver a vincularla automáticamente.
 */
export const BiometricSetupSheet: React.FC<{ onRegistered: () => void; onClose: () => void }> = ({ onRegistered, onClose }) => {
  const ref = useRef<HTMLDivElement>(null);
  const [step, setStep] = useState<Step>('pin');
  const [pin, setPin] = useState('');
  const [channel, setChannel] = useState<'WHATSAPP' | 'SMS'>('WHATSAPP');
  const [otpId, setOtpId] = useState('');
  const [otpCode, setOtpCode] = useState('');
  const [phoneMasked, setPhoneMasked] = useState('');
  const [devCodeHint, setDevCodeHint] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState<BiometricStatus | null>(null);
  const [message, setMessage] = useState('');

  useSecureScreen(step === 'pin' || step === 'otp');
  useDialog(ref, onClose, { enabled: step !== 'registering' && !busy });

  const checkHardware = useCallback(async () => {
    setStep('checking');
    try {
      const st = await KuotaBiometric.status();
      setStatus(st);
      if (st.available) setStep('ready');
      else if (st.reason === 'NONE_ENROLLED') setStep('needs_phone');
      else setStep('unsupported');
    } catch {
      setStep('unsupported');
    }
  }, []);

  useEffect(() => {
    if (step !== 'needs_phone' || !Capacitor.isNativePlatform()) return;
    const sub = NativeApp.addListener('appStateChange', ({ isActive }) => {
      if (isActive) void checkHardware();
    });
    return () => {
      void sub.then((h) => h.remove());
    };
  }, [step, checkHardware]);

  const submitPin = async () => {
    if (!/^\d{6}$/.test(pin) || busy) return;
    setBusy(true);
    setMessage('');
    try {
      const otp = await startBiometricEnrollment(pin, channel);
      setOtpId(otp.otp_id);
      setPhoneMasked(otp.phone_masked);
      setDevCodeHint(otp.dev_code ?? null);
      setPin('');
      setStep('otp');
    } catch (e: any) {
      setMessage(e?.message || 'No pudimos verificar tu PIN.');
      setPin('');
    } finally {
      setBusy(false);
    }
  };

  const confirmOtpFormat = () => {
    if (!/^\d{6}$/.test(otpCode)) {
      setMessage('Ingresa el código de 6 dígitos enviado a tu celular.');
      return;
    }
    setMessage('');
    void checkHardware();
  };

  const enrollInSecureHardware = async () => {
    setMessage('');
    setStep('registering');
    try {
      await completeBiometricEnrollment({
        otpId,
        otpCode,
        phoneMasked,
        title: 'Vincular tu huella en Kuota',
        subtitle: 'Tu chip seguro creará una llave EC P-256 protegida con tu huella'
      });
      setStep('done');
      window.setTimeout(onRegistered, 1100);
    } catch (e: any) {
      if (e?.code === 'OTP_INVALID' || e?.code === 'OTP_EXPIRED' || e?.code === 'OTP_ALREADY_USED') {
        setStep('otp');
        setMessage(e?.message || 'El código OTP no es válido. Inténtalo de nuevo.');
      } else {
        setStep('ready');
        if (e?.code === 'CANCELED') setMessage('Cancelaste la lectura de huella. Inténtalo de nuevo cuando quieras.');
        else if (e?.code === 'LOCKOUT') setMessage('Demasiados intentos en el sensor. Espera unos segundos e inténtalo otra vez.');
        else setMessage(e?.message || 'No pudimos vincular tu huella. Inténtalo nuevamente.');
      }
    }
  };

  const openSettings = async () => {
    try {
      await KuotaBiometric.openEnrollment();
    } catch {
      setMessage('No pudimos abrir los ajustes. Entra a Ajustes › Seguridad › Huella digital.');
    }
  };

  const stepNumber = step === 'pin' ? 1 : step === 'otp' ? 2 : 3;
  const lockedUi = step === 'registering' || busy;

  return (
    <div className="fixed inset-0 z-[66] flex items-end justify-center bg-[#0b2545]/45" onClick={lockedUi ? undefined : onClose}>
      <div ref={ref} role="dialog" aria-modal="true" aria-label="Vincular huella o Face ID" onClick={(e) => e.stopPropagation()} className="w-full max-w-md bg-[#f9f9ff] rounded-t-[32px] px-5 pt-3 pb-7 space-y-4">
        <div className="mx-auto w-11 h-1.5 rounded-full bg-[#afc5f6]" aria-hidden="true" />
        <div className="flex items-center justify-between gap-2">
          <div>
            <p className="text-[10px] font-black uppercase tracking-wider text-[#1a3bb0]">
              {step === 'done' ? 'Completado' : `Paso ${stepNumber} de 3 · Seguridad bancaria`}
            </p>
            <h2 className="text-xl font-black text-[#151c27] tracking-tight">Activar huella / Face ID</h2>
          </div>
          {!lockedUi && (
            <button type="button" onClick={onClose} aria-label="Cerrar" className="w-10 h-10 rounded-full bg-[#e1e8f8] flex items-center justify-center cursor-pointer">
              <X size={18} aria-hidden="true" />
            </button>
          )}
        </div>

        {/* Paso 1: PIN de 6 dígitos */}
        {step === 'pin' && (
          <>
            <div className="p-4 rounded-2xl bg-white border border-[#e1e8f8] space-y-3">
              <p className="flex items-center gap-2 text-sm font-black text-[#151c27]">
                <KeyRound size={18} className="text-[#1a3bb0]" aria-hidden="true" /> 1. Confirma tu PIN de 6 dígitos
              </p>
              <p className="text-xs text-[#4a5f7e] leading-relaxed">
                Primero confirmamos que eres el titular y te enviaremos un código de validación a tu celular registrado.
              </p>
              <div className="grid grid-cols-2 gap-2">
                {(['WHATSAPP', 'SMS'] as const).map((c) => (
                  <button
                    key={c}
                    type="button"
                    onClick={() => setChannel(c)}
                    className={`py-2 rounded-xl text-xs font-black border cursor-pointer ${
                      channel === c ? 'bg-[#eff3ff] border-[#1a3bb0] text-[#00248b]' : 'bg-white border-[#e1e8f8] text-[#4a5f7e]'
                    }`}
                  >
                    Código por {c === 'WHATSAPP' ? 'WhatsApp' : 'SMS'}
                  </button>
                ))}
              </div>
              <input
                type="password"
                inputMode="numeric"
                autoComplete="off"
                maxLength={6}
                value={pin}
                onChange={(e) => setPin(e.target.value.replace(/\D/g, ''))}
                onKeyDown={(e) => e.key === 'Enter' && void submitPin()}
                aria-label="Tu PIN de 6 dígitos"
                placeholder="••••••"
                className="w-full h-12 px-4 rounded-2xl bg-[#eff3ff] text-center text-xl tracking-[0.5em] font-black text-[#0b2545] outline-none focus:ring-2 focus:ring-[#1a3bb0]/40"
              />
            </div>
            <button
              type="button"
              disabled={pin.length !== 6 || busy}
              onClick={() => void submitPin()}
              className="w-full h-12 rounded-full bg-gradient-to-r from-[#00248b] to-[#1a3bb0] text-white font-bold text-sm flex items-center justify-center gap-2 shadow-lg shadow-blue-900/20 cursor-pointer disabled:opacity-50"
            >
              {busy ? <><Loader2 size={17} className="animate-spin" aria-hidden="true" /> Verificando y enviando código…</> : 'Enviar código de validación'}
            </button>
          </>
        )}

        {/* Paso 2: Código de validación OTP */}
        {step === 'otp' && (
          <>
            <div className="p-4 rounded-2xl bg-white border border-[#e1e8f8] space-y-3">
              <p className="flex items-center gap-2 text-sm font-black text-[#151c27]">
                <MessageSquare size={18} className="text-[#1a3bb0]" aria-hidden="true" /> 2. Código enviado a {phoneMasked}
              </p>
              <p className="text-xs text-[#4a5f7e] leading-relaxed">
                Ingresa el código de 6 dígitos que enviamos por {channel === 'WHATSAPP' ? 'WhatsApp' : 'SMS'} para autorizar la vinculación biométrica de este equipo.
              </p>
              {devCodeHint && (
                <div className="p-2.5 rounded-xl bg-amber-50 border border-amber-200 text-xs text-amber-900 font-bold">
                  Código de verificación: <span className="font-mono text-sm">{devCodeHint}</span>
                </div>
              )}
              <input
                type="text"
                inputMode="numeric"
                autoComplete="one-time-code"
                maxLength={6}
                value={otpCode}
                onChange={(e) => setOtpCode(e.target.value.replace(/\D/g, ''))}
                onKeyDown={(e) => e.key === 'Enter' && confirmOtpFormat()}
                aria-label="Código OTP de 6 dígitos"
                placeholder="000000"
                className="w-full h-12 px-4 rounded-2xl bg-[#eff3ff] text-center text-xl tracking-[0.45em] font-mono font-black text-[#0b2545] outline-none focus:ring-2 focus:ring-[#1a3bb0]/40"
              />
            </div>
            <button
              type="button"
              disabled={otpCode.length !== 6}
              onClick={confirmOtpFormat}
              className="w-full h-12 rounded-full bg-gradient-to-r from-[#00248b] to-[#1a3bb0] text-white font-bold text-sm cursor-pointer disabled:opacity-50"
            >
              Continuar al sensor biométrico
            </button>
          </>
        )}

        {step === 'checking' && (
          <p className="flex items-center gap-2 text-sm text-[#4a5f7e]">
            <Loader2 size={16} className="animate-spin" aria-hidden="true" /> Comprobando chip seguro del teléfono…
          </p>
        )}

        {step === 'needs_phone' && (
          <>
            <div className="p-4 rounded-2xl bg-white border border-[#e1e8f8] space-y-2">
              <p className="flex items-center gap-2 text-sm font-black text-[#151c27]">
                <Fingerprint size={18} className="text-[#1a3bb0]" aria-hidden="true" /> {biometricReasonText('NONE_ENROLLED')}
              </p>
              <ol className="text-xs text-[#4a5f7e] leading-relaxed list-decimal pl-4 space-y-0.5">
                <li>Kuota nunca captura tu huella directamente; se registra primero en los ajustes de tu teléfono.</li>
                <li>Toca “Abrir ajustes de huella” y guárdala en tu sistema.</li>
                <li>Al volver a Kuota continuamos automáticamente.</li>
              </ol>
            </div>
            <button
              type="button"
              onClick={() => void openSettings()}
              className="w-full h-12 rounded-full bg-gradient-to-r from-[#00248b] to-[#1a3bb0] text-white font-bold text-sm flex items-center justify-center gap-2 shadow-lg cursor-pointer"
            >
              <Settings size={17} aria-hidden="true" /> Abrir ajustes de huella
            </button>
          </>
        )}

        {/* Paso 3: Generación de llave EC P-256 en Enclave Seguro / Android Keystore */}
        {(step === 'ready' || step === 'registering') && (
          <>
            <div className="p-4 rounded-2xl bg-white border border-[#e1e8f8] space-y-2.5">
              <p className="flex items-center gap-2 text-sm font-black text-[#151c27]">
                <Cpu size={18} className="text-[#1a3bb0]" aria-hidden="true" /> 3. Llave criptográfica en Enclave Seguro
              </p>
              <ul className="text-xs text-[#4a5f7e] leading-relaxed space-y-1.5 list-disc pl-4">
                <li><strong>Cero datos biométricos en la nube:</strong> tu huella permanece aislada en el chip seguro (Keystore / Secure Enclave).</li>
                <li><strong>Par de llaves EC P-256:</strong> la llave privada queda bloqueada en tu teléfono y solo la llave pública se registra en Kuota.</li>
                <li><strong>Protección automática:</strong> si agregas o cambias una huella en el teléfono, la llave se invalida y te pediremos volver a vincularla.</li>
              </ul>
              {status?.invalidated && (
                <p className="text-xs font-bold text-amber-800 bg-amber-50 rounded-xl p-2.5">
                  Detectamos un cambio en las huellas de tu teléfono: las llaves anteriores se invalidaron por seguridad.
                </p>
              )}
            </div>
            <button
              type="button"
              disabled={step === 'registering'}
              onClick={() => void enrollInSecureHardware()}
              className="w-full h-12 rounded-full bg-gradient-to-r from-[#00248b] to-[#1a3bb0] text-white font-bold text-sm flex items-center justify-center gap-2 shadow-lg shadow-blue-900/20 cursor-pointer disabled:opacity-70"
            >
              {step === 'registering' ? (
                <><Loader2 size={17} className="animate-spin" aria-hidden="true" /> Esperando tu huella…</>
              ) : (
                <><Fingerprint size={18} aria-hidden="true" /> Vincular con mi huella ahora</>
              )}
            </button>
          </>
        )}

        {step === 'done' && (
          <div className="py-4 text-center space-y-2" role="status">
            <span className="w-16 h-16 mx-auto rounded-full bg-emerald-500 text-white flex items-center justify-center">
              <CheckCircle2 size={34} aria-hidden="true" />
            </span>
            <p className="text-lg font-black text-[#151c27]">¡Huella vinculada con éxito!</p>
            <p className="text-xs text-[#4a5f7e]">
              Tu dispositivo ya firma inicios de sesión con su chip seguro (EC P-256) sin guardar ni exponer tu PIN.
            </p>
          </div>
        )}

        {step === 'unsupported' && (
          <div className="p-4 rounded-2xl bg-white border border-[#e1e8f8] space-y-1.5">
            <p className="text-xs font-black text-[#0b2545] flex items-center gap-1.5"><ShieldCheck size={16} className="text-[#1a3bb0]" /> Biometría nativa requerida</p>
            <p className="text-xs text-[#4a5f7e]">{biometricReasonText(status?.reason ?? 'UNSUPPORTED')}</p>
          </div>
        )}

        {message && <p role="alert" className="text-xs font-bold text-[#93000a] bg-[#ffdad6] rounded-xl p-2.5">{message}</p>}
      </div>
    </div>
  );
};
