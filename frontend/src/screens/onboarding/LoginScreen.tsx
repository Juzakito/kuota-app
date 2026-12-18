import { applyLoginProfiles, type ProfileKind } from '../../api/profiles';
import { setBuyerSession, v2Api } from '../../api/v2';
import { v3Api } from '../../api/v3';
import React, { useEffect, useState } from 'react';
import { m, AnimatePresence } from 'framer-motion';
import { apiRequest, setMerchantId, setMerchantToken, setRefreshToken, setProviderId, setProviderToken } from '../../api/client';
import { deviceId, hydratePosSession } from '../../api/payments';
import { biometricSigningAvailable, getBiometricLinkedMerchantId, loginWithBiometric } from '../../services/biometricPin';
import { buildPlayIntegrityHeaders } from '../../services/playIntegrity';
import { Capacitor } from '@capacitor/core';
import { YapePinPad } from '../../components/YapePinPad';
import {
  ArrowLeft,
  ArrowRight,
  BookOpen,
  Fingerprint,
  Phone,
  AlertCircle,
  CheckCircle2,
  IdCard,
  KeyRound,
  ShoppingBag,
  Store
} from 'lucide-react';
import { ComplaintsBookModal } from '../../components/ComplaintsBookModal';
import { LegalDocumentModal, type LegalDocTab } from '../../components/LegalDocumentModal';

export type V2AccountKind = 'COMMERCE' | 'BUYER';

interface LoginScreenProps {
  initialIntent?: V2AccountKind;
  onSuccess: (role?: 'PROVIDER' | 'BUYER', profiles?: ProfileKind[], accounts?: V2AccountKind[], preferredMode?: V2AccountKind) => void;
  onBack: () => void;
}

type LoginStep = 'phone' | 'pin' | 'recovery_dni' | 'recovery_otp' | 'recovery_didit' | 'recovery_pin';

export const LoginScreen: React.FC<LoginScreenProps> = ({ initialIntent = 'COMMERCE', onSuccess, onBack }) => {
  const [step, setStep] = useState<LoginStep>('phone');
  const [loginIntent, setLoginIntent] = useState<V2AccountKind>(initialIntent);
  const [phone, setPhone] = useState('');
  const [pin, setPin] = useState<string[]>([]);
  const [recoveryDni, setRecoveryDni] = useState('');
  const [recoveryPin, setRecoveryPin] = useState<string[]>([]);
  const [recoveryToken, setRecoveryToken] = useState<string | null>(null);
  const [recoveryDiditUrl, setRecoveryDiditUrl] = useState<string | null>(null);
  const [otpRecoveryId, setOtpRecoveryId] = useState<string>('');
  const [otpRecoveryCode, setOtpRecoveryCode] = useState<string>('');
  const [otpRecoveryNewPin, setOtpRecoveryNewPin] = useState<string>('');
  const [otpDevHint, setOtpDevHint] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [attemptsLeft, setAttemptsLeft] = useState<number>(5);
  const [pinLocked, setPinLocked] = useState<boolean>(false);
  const [shake, setShake] = useState(false);
  const [bioReady, setBioReady] = useState(false);
  const [complaintsOpen, setComplaintsOpen] = useState(false);
  const [legalTab, setLegalTab] = useState<LegalDocTab | null>(null);

  useEffect(() => {
    let alive = true;
    void biometricSigningAvailable().then((ok) => {
      if (alive) setBioReady(ok && Boolean(getBiometricLinkedMerchantId()));
    });
    return () => { alive = false; };
  }, []);

  const handleBiometricLogin = async () => {
    if (loading) return;
    setLoading(true);
    setError(null);
    try {
      const cleanDigits = phone.replace(/\D/g, '');
      const res = await loginWithBiometric({
        phone: cleanDigits.length === 9 ? `+51${cleanDigits}` : undefined,
        title: 'Ingresar a Kuota con huella',
        subtitle: 'Tu teléfono firmará el acceso con su chip seguro'
      });
      onSuccess(undefined, applyLoginProfiles(res), res.accounts ?? ['COMMERCE'], loginIntent);
    } catch (err: any) {
      if (err?.code === 'INVALIDATED' || err?.code === 'NOT_REGISTERED' || err?.code === 'BIOMETRIC_KEY_NOT_FOUND') {
        setBioReady(false);
        setError('Las huellas de tu teléfono cambiaron o no están vinculadas. Ingresa con tu PIN y vuelve a activar la biometría en Mi cuenta.');
      } else if (err?.code !== 'CANCELED') {
        setError(err?.message || 'No pudimos autenticar tu huella. Ingresa con tu PIN.');
      }
    } finally {
      setLoading(false);
    }
  };

  const handlePhoneNext = () => {
    const digits = phone.replace(/\D/g, '');
    if (digits.length < 9) {
      setError('Ingresa tu número de celular (9 dígitos).');
      return;
    }
    setError(null);
    setStep('pin');
  };

  const triggerShake = () => {
    setShake(true);
    setTimeout(() => setShake(false), 500);
  };

  const handleBack = () => {
    setError(null);
    if (step === 'pin') { setStep('phone'); setPin([]); }
    else if (step === 'recovery_dni' || step === 'recovery_otp') { setStep('pin'); setRecoveryDni(''); setOtpRecoveryCode(''); setOtpRecoveryNewPin(''); }
    else if (step === 'recovery_didit') { setStep('recovery_dni'); setRecoveryToken(null); setRecoveryDiditUrl(null); }
    else if (step === 'recovery_pin') { setStep('recovery_didit'); setRecoveryPin([]); }
    else onBack();
  };

  const handleDigit = (d: string) => {
    if (d === 'del') {
      setPin((p) => p.slice(0, -1));
      setError(null);
      return;
    }
    if (pin.length >= 6) return;
    const next = [...pin, d];
    setPin(next);
    setError(null);
    if (next.length === 6) submitLogin(next.join(''));
  };

  const handleRecoveryDigit = (d: string) => {
    if (d === 'del') {
      setRecoveryPin((p) => p.slice(0, -1));
      setError(null);
      return;
    }
    if (recoveryPin.length >= 6) return;
    const next = [...recoveryPin, d];
    setRecoveryPin(next);
    setError(null);
    if (next.length === 6) submitRecovery(next.join(''));
  };

  const submitLogin = async (pinStr: string) => {
    setLoading(true);
    setError(null);
    setMerchantId(null);
    try {
      const piHeaders = await buildPlayIntegrityHeaders('AUTH_SESSION');
      const res = await apiRequest<{
        access_token?: string;
        merchant_id?: string;
        identity_token?: string;
        expires_at?: string;
        role?: 'PROVIDER' | 'BUYER';
        provider_id?: string;
        provider_token?: string;
        buyer_id?: string;
        buyer_token?: string;
        profiles?: ProfileKind[];
        accounts?: V2AccountKind[];
        provider?: { provider_id: string; provider_token: string } | null;
        buyer?: { buyer_id: string; buyer_token: string } | null;
      }>(
        '/auth/sessions',
        {
          method: 'POST',
          headers: piHeaders,
          body: JSON.stringify({
            pin: pinStr,
            phone: '+51' + phone.replace(/\D/g, ''),
            device_id: deviceId(),
            device_label: Capacitor.isNativePlatform() ? 'App Kuota (Android)' : 'Navegador (Web)',
          }),
        }
      );
      if (res.role === 'BUYER' && res.buyer_id && res.buyer_token) {
        setMerchantId(null);
        setProviderId(null);
        setBuyerSession(res.buyer_id, res.buyer_token);
        onSuccess('BUYER', undefined, ['BUYER'], 'BUYER');
        return;
      }
      if (res.role === 'PROVIDER' && res.provider_id && !res.merchant_id) {
        setMerchantId(null);
        setProviderId(res.provider_id);
        if (res.provider_token) setProviderToken(res.provider_token);
        setError('Esta cuenta fue migrada. Regístrate en «Soy comercio» para activar Kuota.');
        setPin([]);
        return;
      }
      if (res.merchant_id) setMerchantId(res.merchant_id);
      if (res.identity_token) setMerchantToken(res.identity_token);
      if ((res as any).refresh_token) setRefreshToken((res as any).refresh_token);
      hydratePosSession(res.access_token, res.expires_at);
      let resolvedAccounts: V2AccountKind[] = res.accounts ?? ['COMMERCE'];
      if (res.buyer?.buyer_id && res.buyer?.buyer_token) {
        setBuyerSession(res.buyer.buyer_id, res.buyer.buyer_token);
      } else if (loginIntent === 'BUYER' && res.merchant_id) {
        // Usuario comercio eligió entrar a "Quiero comprar": activar perfil comprador al vuelo con mismo celular y PIN
        try {
          const activated = await v3Api.activateBuyerFromMerchant({
            device_id: deviceId(),
            device_label: Capacitor.isNativePlatform() ? 'App Kuota (Android)' : 'Navegador (Web)'
          });
          setBuyerSession(activated.buyer_id, activated.buyer_token);
          resolvedAccounts = ['COMMERCE', 'BUYER'];
        } catch {
          setBuyerSession(null, null);
        }
      } else {
        setBuyerSession(null, null);
      }
      onSuccess(undefined, applyLoginProfiles(res), resolvedAccounts, loginIntent);
    } catch (err: any) {
      const msg: string = err?.message ?? '';
      const srvLeft = err?.data?.error?.attempts_left;
      if (msg.includes('bloqueado') || msg.includes('locked') || err?.code === 'PIN_LOCKED') {
        setPinLocked(true);
        setAttemptsLeft(0);
        setError('Tu PIN se bloqueó por 5 minutos tras varios intentos fallidos. Inténtalo nuevamente luego.');
      } else if (
        err?.status === 404 ||
        err?.code === 'MERCHANT_NOT_FOUND' ||
        err?.code === 'BUYER_NOT_FOUND' ||
        err?.code === 'ACCOUNT_NOT_FOUND'
      ) {
        setPinLocked(false);
        setError('No encontramos una cuenta con ese celular. Verifica el número o vuelve atrás para registrarte.');
      } else if (err?.code === 'PIN_INVALID' || msg.includes('incorrecto') || msg.includes('incorrect')) {
        setPinLocked(false);
        setAttemptsLeft((prev) => (typeof srvLeft === 'number' ? Math.max(0, srvLeft) : Math.max(0, prev - 1)));
        setError(msg || 'PIN incorrecto. Inténtalo de nuevo.');
      } else {
        setError(msg || 'Error al iniciar sesión. Verifica tu conexión.');
      }
      setPin([]);
      triggerShake();
    } finally {
      setLoading(false);
    }
  };

  const startRecovery = async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await apiRequest<{ recovery_token: string; didit_url: string }>(
        '/auth/pin/recover/start',
        {
          method: 'POST',
          body: JSON.stringify({
            phone: '+51' + phone.replace(/\D/g, ''),
            dni: recoveryDni,
            device_id: deviceId(),
          }),
        }
      );
      setRecoveryToken(res.recovery_token);
      setRecoveryDiditUrl(res.didit_url);
      window.open(res.didit_url, '_blank', 'noopener');
      setStep('recovery_didit');
    } catch (err: any) {
      if (err?.code === 'DNI_MISMATCH') {
        setError('Los datos no coinciden. Verifica tu número de celular y tu documento.');
      } else if (err?.code === 'RECOVERY_LOCKED') {
        setError('Demasiados intentos. Inténtalo de nuevo en 15 minutos.');
      } else if (err?.code === 'DIDIT_UNAVAILABLE') {
        setError('El servicio de verificación no está disponible. Intenta más tarde.');
      } else {
        setError(err?.message || 'Error al iniciar la verificación. Verifica tu conexión.');
      }
    } finally {
      setLoading(false);
    }
  };

  const submitRecovery = async (newPinStr: string) => {
    if (!recoveryToken) { setError('Sesión de verificación perdida. Vuelve a empezar.'); return; }
    setLoading(true);
    setError(null);
    setMerchantId(null);
    try {
      const res = await apiRequest<{ access_token: string; merchant_id: string; identity_token?: string; expires_at: string; role?: 'PROVIDER'; provider_id?: string; provider_token?: string; profiles?: ProfileKind[]; provider?: { provider_id: string; provider_token: string } | null }>(
        '/auth/pin/recover/complete',
        {
          method: 'POST',
          body: JSON.stringify({
            recovery_token: recoveryToken,
            new_pin: newPinStr,
            device_id: deviceId(),
            device_label: Capacitor.isNativePlatform() ? 'App Kuota (Android)' : 'Navegador (Web)',
          }),
        }
      );
      if (res.role === 'PROVIDER' && res.provider_id) {
        setMerchantId(null);
        setProviderId(res.provider_id);
        if (res.provider_token) setProviderToken(res.provider_token);
        onSuccess('PROVIDER');
        return;
      }
      if (res.merchant_id) setMerchantId(res.merchant_id);
      if (res.identity_token) setMerchantToken(res.identity_token);
      if ((res as any).refresh_token) setRefreshToken((res as any).refresh_token);
      hydratePosSession(res.access_token, res.expires_at);
      onSuccess();
    } catch (err: any) {
      const msg: string = err?.message ?? '';
      if (err?.code === 'IDENTITY_NOT_VERIFIED' || err?.code === 'LIVENESS_FAILED') {
        setError('La verificación de identidad no fue aprobada. Vuelve a intentarlo.');
        setStep('recovery_didit');
      } else if (err?.code === 'RECOVERY_TOKEN_INVALID') {
        setError('El enlace expiró. Vuelve a empezar.');
        setStep('recovery_dni');
        setRecoveryToken(null);
      } else {
        setError(msg || 'Error al recuperar el PIN. Verifica tu conexión.');
      }
      setRecoveryPin([]);
      triggerShake();
    } finally {
      setLoading(false);
    }
  };

  // APK-056 · Recuperación de PIN por OTP (alternativa sin depender solo de Didit)
  const startOtpRecovery = async () => {
    setLoading(true);
    setError(null);
    try {
      const r = await v2Api.startOtpPinRecovery(phone.replace(/\D/g, ''));
      setOtpRecoveryId(r.otp_id);
      setOtpDevHint(r.dev_code ?? null);
      setOtpRecoveryCode('');
      setOtpRecoveryNewPin('');
      setStep('recovery_otp');
    } catch (e: any) {
      setError(e?.message || 'No pudimos enviar el código OTP.');
    } finally {
      setLoading(false);
    }
  };

  const completeOtpRecovery = async () => {
    if (otpRecoveryCode.length !== 6) {
      setError('Ingresa el código OTP de 6 dígitos.');
      return;
    }
    if (otpRecoveryNewPin.length !== 6) {
      setError('Ingresa tu nuevo PIN de 6 dígitos.');
      return;
    }
    setLoading(true);
    setError(null);
    try {
      const res = await v2Api.completeOtpPinRecovery({
        otp_id: otpRecoveryId,
        code: otpRecoveryCode,
        new_pin: otpRecoveryNewPin,
        device_id: deviceId(),
        device_label: Capacitor.isNativePlatform() ? 'App Kuota (Android)' : 'Navegador Web'
      });
      if (res.merchant_id) {
        setMerchantId(res.merchant_id);
      } else {
        setMerchantId(null);
      }
      if (res.identity_token) setMerchantToken(res.identity_token);
      if (res.refresh_token) setRefreshToken(res.refresh_token);
      if (res.buyer?.buyer_id && res.buyer?.buyer_token) {
        setBuyerSession(res.buyer.buyer_id, res.buyer.buyer_token);
      } else if (!res.buyer) {
        setBuyerSession(null, null);
      }
      const accounts: V2AccountKind[] = Array.isArray(res.accounts) ? res.accounts : res.role === 'BUYER' ? ['BUYER'] : ['COMMERCE'];
      onSuccess(res.role === 'BUYER' ? 'BUYER' : undefined, undefined, accounts, loginIntent);
    } catch (e: any) {
      setError(e?.message || 'No pudimos restablecer tu PIN.');
    } finally {
      setLoading(false);
    }
  };

  if (step === 'pin') {
    return (
      <YapePinPad
        title="Ingresa tu PIN"
        subtitle={phone ? `+51 ${phone}` : 'Tu clave de 6 dígitos'}
        pinLength={pin.length}
        shakeKey={shake}
        busy={loading}
        locked={pinLocked}
        error={error}
        hint={pinLocked ? 'PIN bloqueado por 5 min' : attemptsLeft <= 2 ? `Te quedan ${attemptsLeft} intentos` : null}
        onDigit={(d) => handleDigit(d)}
        onDelete={() => handleDigit('del')}
        biometricAvailable={bioReady}
        onBiometric={() => void handleBiometricLogin()}
        onBack={handleBack}
        footer={
          <button
            type="button"
            onClick={() => {
              setError(null);
              setPin([]);
              setStep('recovery_dni');
            }}
            className="text-xs font-semibold text-[#1A3BB0] py-1.5 px-3 rounded-full active:scale-95 transition cursor-pointer"
          >
            ¿Olvidaste tu PIN?
          </button>
        }
      />
    );
  }

  if (step === 'recovery_pin') {
    return (
      <YapePinPad
        title="Elige tu nuevo PIN"
        subtitle="6 dígitos fáciles de recordar"
        pinLength={recoveryPin.length}
        shakeKey={shake}
        busy={loading}
        error={error}
        onDigit={(d) => handleRecoveryDigit(d)}
        onDelete={() => handleRecoveryDigit('del')}
        onBack={handleBack}
      />
    );
  }

  return (
    <div className="flex-1 min-h-0 flex flex-col overflow-y-auto">
      <ComplaintsBookModal
        open={complaintsOpen}
        onClose={() => setComplaintsOpen(false)}
        prefill={{ phone }}
      />
      <LegalDocumentModal
        open={legalTab !== null}
        initialTab={legalTab || 'privacy'}
        onClose={() => setLegalTab(null)}
      />
      {/* Header Apple Liquid Glass */}
      <div className="flex items-center gap-3 px-4 pt-3.5 sm:pt-5 pb-2 shrink-0">
        <button
          type="button"
          onClick={handleBack}
          aria-label="Volver"
          className="w-11 h-11 rounded-full lg-pill flex items-center justify-center cursor-pointer"
        >
          <ArrowLeft size={18} className="text-[#0b2545]" />
        </button>
        <img src="/brand/Kuotalogotiposvg.svg" alt="Kuota" className="h-7 object-contain drop-shadow-xs" />
      </div>

      <div className="flex-1 min-h-0 flex flex-col justify-between px-4 pb-4 sm:pb-5 pt-2">
        <AnimatePresence mode="wait">

          {/* Step: Phone */}
          {step === 'phone' && (
            <m.div
              key="phone-step"
              initial={{ opacity: 0, x: -20 }}
              animate={{ opacity: 1, x: 0 }}
              exit={{ opacity: 0, x: -20 }}
              className="flex flex-col flex-1 justify-between"
            >
              <div className="space-y-5 pt-3">
                <div>
                  <h1 className="font-display text-[26px] font-bold text-[#0B2545] tracking-[-0.015em]">
                    Iniciar sesión
                  </h1>
                  <p className="text-sm text-[#4A5F7E] mt-1">
                    Ingresa tu celular para continuar.
                  </p>
                </div>

                {/* Selector doble limpio DESIGN.md */}
                <div className="grid grid-cols-2 gap-2 p-1.5 rounded-[24px] bg-[#D6E3FC]/70" role="radiogroup" aria-label="Tipo de cuenta">
                  <button
                    type="button"
                    role="radio"
                    aria-checked={loginIntent === 'COMMERCE'}
                    onClick={() => setLoginIntent('COMMERCE')}
                    className={`p-3 rounded-[18px] text-left transition cursor-pointer flex items-center gap-2.5 ${
                      loginIntent === 'COMMERCE'
                        ? 'bg-[#FFFEFF] shadow-[0_2px_8px_rgba(11,37,69,0.08)]'
                        : 'bg-transparent'
                    }`}
                  >
                    <div className={`w-9 h-9 rounded-full flex items-center justify-center shrink-0 ${
                      loginIntent === 'COMMERCE' ? 'bg-[#1A3BB0] text-[#FFFEFF]' : 'bg-[#FFFEFF]/75 text-[#0B2545]'
                    }`}>
                      <Store size={17} />
                    </div>
                    <p className="font-display text-[13px] font-semibold text-[#0B2545] leading-tight">Soy comercio</p>
                  </button>
                  <button
                    type="button"
                    role="radio"
                    aria-checked={loginIntent === 'BUYER'}
                    onClick={() => setLoginIntent('BUYER')}
                    className={`p-3 rounded-[18px] text-left transition cursor-pointer flex items-center gap-2.5 ${
                      loginIntent === 'BUYER'
                        ? 'bg-[#FFFEFF] shadow-[0_2px_8px_rgba(11,37,69,0.08)]'
                        : 'bg-transparent'
                    }`}
                  >
                    <div className={`w-9 h-9 rounded-full flex items-center justify-center shrink-0 ${
                      loginIntent === 'BUYER' ? 'bg-[#1A3BB0] text-[#FFFEFF]' : 'bg-[#FFFEFF]/75 text-[#0B2545]'
                    }`}>
                      <ShoppingBag size={17} />
                    </div>
                    <p className="font-display text-[13px] font-semibold text-[#0B2545] leading-tight">Quiero comprar</p>
                  </button>
                </div>

                <div className="space-y-1.5">
                  <label htmlFor="login-phone-input" className="text-xs font-bold text-[#0b2545]">Número de celular</label>
                  <div className="relative">
                    <div className="absolute left-3.5 top-1/2 -translate-y-1/2 z-10 pointer-events-none flex items-center gap-1.5">
                      <Phone size={16} className="text-[#4a5f7e]" />
                      <span className="text-xs font-bold text-[#4a5f7e]">+51</span>
                      <span className="w-px h-4 bg-[#c5c5d6]" />
                    </div>
                    <input
                      id="login-phone-input"
                      type="tel"
                      inputMode="numeric"
                      maxLength={9}
                      aria-invalid={Boolean(error)}
                      value={phone}
                      onChange={(e) => {
                        setPhone(e.target.value.replace(/\D/g, '').slice(0, 9));
                        setError(null);
                      }}
                      onKeyDown={(e) => { if (e.key === 'Enter') handlePhoneNext(); }}
                      placeholder="9XXXXXXXX"
                      className={`w-full pl-20 pr-4 py-3.5 rounded-2xl bg-white border text-sm font-bold text-[#0b2545] focus:outline-none focus:border-[#1a3bb0] focus:ring-2 focus:ring-[#1a3bb0]/20 shadow-sm transition tracking-widest ${
                        error ? 'border-2 border-[#0B2545]' : 'border-[#c5c5d6]'
                      }`}
                    />
                  </div>
                </div>

                <AnimatePresence>
                  {error && (
                    <m.div
                      role="alert"
                      initial={{ opacity: 0, y: -4 }}
                      animate={{ opacity: 1, y: 0 }}
                      exit={{ opacity: 0 }}
                      className="flex items-center gap-2 text-xs font-semibold text-red-800 bg-red-50 border-2 border-red-700/60 rounded-2xl px-3 py-2.5"
                    >
                      <AlertCircle size={16} className="shrink-0" />
                      <span>{error}</span>
                    </m.div>
                  )}
                </AnimatePresence>
              </div>

              <div className="space-y-2.5">
                {bioReady && (
                  <m.button
                    whileTap={{ scale: 0.97 }}
                    type="button"
                    disabled={loading}
                    onClick={() => void handleBiometricLogin()}
                    className="w-full py-3.5 bg-white border-2 border-[#1a3bb0] text-[#00248b] rounded-2xl font-black text-sm shadow-sm flex items-center justify-center gap-2 cursor-pointer disabled:opacity-60"
                  >
                    <Fingerprint size={19} />
                    <span>{loading ? 'Verificando huella…' : 'Ingresar con huella / Face ID'}</span>
                  </m.button>
                )}
                <m.button
                  whileTap={{ scale: 0.97 }}
                  type="button"
                  onClick={handlePhoneNext}
                  className="w-full py-3.5 lg-btn-primary text-white rounded-full font-black text-sm flex items-center justify-center gap-2 cursor-pointer"
                >
                  <span>Continuar con PIN</span>
                  <ArrowRight size={16} />
                </m.button>

                <div className="pt-1 flex items-center justify-center gap-1.5 flex-wrap text-[11px] text-[#4A5F7E]">
                  <button type="button" onClick={() => setLegalTab('terms')} className="min-h-[32px] px-2.5 rounded-full underline font-semibold text-[#1A3BB0] inline-flex items-center cursor-pointer">
                    Términos
                  </button>
                  <span aria-hidden="true">·</span>
                  <button type="button" onClick={() => setLegalTab('privacy')} className="min-h-[32px] px-2.5 rounded-full underline font-semibold text-[#1A3BB0] inline-flex items-center cursor-pointer">
                    Privacidad
                  </button>
                  <span aria-hidden="true">·</span>
                  <button type="button" onClick={() => setComplaintsOpen(true)} className="min-h-[32px] px-2.5 rounded-full inline-flex items-center gap-1 underline font-semibold text-[#0B2545] cursor-pointer">
                    <BookOpen size={12} className="text-[#1A3BB0]" /> Libro de Reclamaciones
                  </button>
                </div>
              </div>
            </m.div>
          )}

          {/* Step: Recovery — ingresar DNI */}
          {step === 'recovery_dni' && (
            <m.div
              key="recovery-dni-step"
              initial={{ opacity: 0, x: 20 }}
              animate={{ opacity: 1, x: 0 }}
              exit={{ opacity: 0, x: 20 }}
              className="flex flex-col flex-1 justify-between"
            >
              <div className="space-y-5 pt-3">
                <div>
                  <div className="w-12 h-12 rounded-2xl bg-[#eff3ff] flex items-center justify-center mb-3">
                    <IdCard size={22} className="text-[#1a3bb0]" />
                  </div>
                  <h1 className="text-2xl font-black text-[#0b2545] tracking-tight">
                    Verifica tu identidad
                  </h1>
                  <p className="text-xs text-[#4a5f7e] mt-1 leading-relaxed">
                    Ingresa el DNI o carnet de extranjería que usaste al registrarte para restablecer tu PIN.
                  </p>
                </div>

                <div className="space-y-1.5">
                  <label htmlFor="recovery-doc" className="text-xs font-bold text-[#0b2545]">DNI o carnet de extranjería</label>
                  <input
                    id="recovery-doc"
                    type="text"
                    autoCapitalize="characters"
                    autoComplete="off"
                    maxLength={12}
                    value={recoveryDni}
                    onChange={(e) => {
                      setRecoveryDni(e.target.value.toUpperCase().replace(/[^0-9A-Z]/g, '').slice(0, 12));
                      setError(null);
                    }}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' && recoveryDni.length >= 8) {
                        setError(null);
                        startRecovery();
                      }
                    }}
                    placeholder="Ej. 47891234"
                    className="w-full px-4 py-3.5 rounded-2xl bg-white border border-[#c5c5d6] text-sm font-bold text-[#0b2545] focus:outline-none focus:border-[#1a3bb0] focus:ring-2 focus:ring-[#1a3bb0]/20 shadow-sm transition tracking-widest"
                    autoFocus
                  />
                </div>

                <AnimatePresence>
                  {error && (
                    <m.div
                      initial={{ opacity: 0, y: -4 }}
                      animate={{ opacity: 1, y: 0 }}
                      exit={{ opacity: 0 }}
                      className="flex items-center gap-2 text-xs text-red-700 bg-red-50 border border-red-200 rounded-2xl px-3 py-2.5"
                    >
                      <AlertCircle size={15} className="shrink-0" />
                      <span>{error}</span>
                    </m.div>
                  )}
                </AnimatePresence>
              </div>

              <div className="space-y-2">
                <m.button
                  whileTap={{ scale: 0.97 }}
                  type="button"
                  onClick={() => {
                    if (recoveryDni.length < 8) {
                      setError('Ingresa tu DNI (8 dígitos) o tu carnet de extranjería.');
                      return;
                    }
                    startRecovery();
                  }}
                  disabled={loading}
                  className="w-full py-3.5 bg-gradient-to-r from-[#00248b] to-[#1a3bb0] text-white rounded-2xl font-black text-sm shadow-lg shadow-blue-900/20 flex items-center justify-center gap-2 cursor-pointer"
                >
                  <span>Verificar con prueba de vida (Didit)</span>
                  <ArrowRight size={16} />
                </m.button>
                <button
                  type="button"
                  disabled={loading}
                  onClick={() => void startOtpRecovery()}
                  className="w-full py-3 rounded-2xl bg-white border border-[#c5cfe8] text-[#1a3bb0] text-xs font-black cursor-pointer"
                >
                  Recuperar con código OTP por WhatsApp / SMS
                </button>
              </div>
            </m.div>
          )}

          {/* Step: Recovery OTP (APK-056) */}
          {step === 'recovery_otp' && (
            <m.div
              key="recovery-otp-step"
              initial={{ opacity: 0, x: 20 }}
              animate={{ opacity: 1, x: 0 }}
              exit={{ opacity: 0, x: 20 }}
              className="flex flex-col flex-1 justify-between"
            >
              <div className="space-y-4 pt-3">
                <div>
                  <div className="w-12 h-12 rounded-2xl bg-[#eff3ff] flex items-center justify-center mb-3">
                    <KeyRound size={22} className="text-[#1a3bb0]" />
                  </div>
                  <h1 className="text-2xl font-black text-[#0b2545] tracking-tight">Restablece tu PIN</h1>
                  <p className="text-xs text-[#4a5f7e] mt-1">
                    Enviamos un código de 6 dígitos al <strong>+51 {phone}</strong>.
                  </p>
                </div>

                {otpDevHint && (
                  <div className="p-2.5 rounded-xl bg-blue-50 border border-blue-200 text-xs text-[#00248b]">
                    Código temporal: <strong className="font-mono text-sm">{otpDevHint}</strong>
                  </div>
                )}

                <div className="space-y-3">
                  <label className="block space-y-1">
                    <span className="text-xs font-bold text-[#0b2545]">Código OTP (6 dígitos)</span>
                    <input
                      type="tel"
                      inputMode="numeric"
                      maxLength={6}
                      value={otpRecoveryCode}
                      onChange={(e) => { setOtpRecoveryCode(e.target.value.replace(/\D/g, '').slice(0, 6)); setError(null); }}
                      placeholder="000000"
                      className="w-full h-12 px-4 rounded-2xl bg-white border border-[#c5cfe8] text-center font-mono text-lg font-black tracking-[0.35em]"
                    />
                  </label>
                  <label className="block space-y-1">
                    <span className="text-xs font-bold text-[#0b2545]">Nuevo PIN (6 dígitos)</span>
                    <input
                      type="password"
                      inputMode="numeric"
                      maxLength={6}
                      value={otpRecoveryNewPin}
                      onChange={(e) => { setOtpRecoveryNewPin(e.target.value.replace(/\D/g, '').slice(0, 6)); setError(null); }}
                      placeholder="••••••"
                      className="w-full h-12 px-4 rounded-2xl bg-white border border-[#c5cfe8] text-center font-mono text-lg font-black tracking-[0.35em]"
                    />
                  </label>
                </div>

                {error && (
                  <div className="flex items-center gap-2 text-xs text-red-700 bg-red-50 border border-red-200 rounded-2xl px-3 py-2.5">
                    <AlertCircle size={15} className="shrink-0" />
                    <span>{error}</span>
                  </div>
                )}
              </div>

              <button
                type="button"
                disabled={loading}
                onClick={() => void completeOtpRecovery()}
                className="w-full py-3.5 bg-gradient-to-r from-[#00248b] to-[#1a3bb0] text-white rounded-2xl font-black text-sm shadow-lg cursor-pointer disabled:opacity-60"
              >
                {loading ? 'Guardando…' : 'Confirmar y entrar'}
              </button>
            </m.div>
          )}

          {/* Step: Recovery — esperando verificación Didit */}
          {step === 'recovery_didit' && (
            <m.div
              key="recovery-didit-step"
              initial={{ opacity: 0, x: 20 }}
              animate={{ opacity: 1, x: 0 }}
              exit={{ opacity: 0, x: 20 }}
              className="flex flex-col flex-1 justify-between"
            >
              <div className="space-y-5 pt-3">
                <div>
                  <div className="w-12 h-12 rounded-2xl bg-[#eff3ff] flex items-center justify-center mb-3">
                    <CheckCircle2 size={22} className="text-[#1a3bb0]" />
                  </div>
                  <h1 className="text-2xl font-black text-[#0b2545] tracking-tight">
                    Verifica tu identidad
                  </h1>
                  <p className="text-xs text-[#4a5f7e] mt-1 leading-relaxed">
                    Abrimos la verificación en tu navegador. Completa la prueba de vida y vuelve aquí para elegir tu nuevo PIN.
                  </p>
                </div>
                <AnimatePresence>
                  {error && (
                    <m.div
                      initial={{ opacity: 0, y: -4 }}
                      animate={{ opacity: 1, y: 0 }}
                      exit={{ opacity: 0 }}
                      className="flex items-center gap-2 text-xs text-red-700 bg-red-50 border border-red-200 rounded-2xl px-3 py-2.5"
                    >
                      <AlertCircle size={15} className="shrink-0" />
                      <span>{error}</span>
                    </m.div>
                  )}
                </AnimatePresence>
              </div>
              <div className="space-y-3">
                <m.button
                  whileTap={{ scale: 0.97 }}
                  type="button"
                  onClick={() => setStep('recovery_pin')}
                  className="w-full py-3.5 bg-gradient-to-r from-[#00248b] to-[#1a3bb0] text-white rounded-2xl font-black text-sm shadow-lg shadow-blue-900/20 flex items-center justify-center gap-2 cursor-pointer"
                >
                  <span>Ya verifiqué — elegir nuevo PIN</span>
                  <ArrowRight size={16} />
                </m.button>
                <button
                  type="button"
                  onClick={() => recoveryDiditUrl && window.open(recoveryDiditUrl, '_blank', 'noopener')}
                  className="w-full text-center text-xs text-[#1a3bb0] font-bold py-2 cursor-pointer"
                >
                  Abrir verificación de nuevo
                </button>
              </div>
            </m.div>
          )}

        </AnimatePresence>
      </div>
    </div>
  );
};
