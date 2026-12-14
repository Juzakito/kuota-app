import React, { useState, useEffect, useRef } from 'react';
import { m, AnimatePresence } from 'framer-motion';
import { api } from '../../api/client';
import { YapePinPad } from '../../components/YapePinPad';
import { HelpCircle, KeyRound, X } from 'lucide-react';
import { useDialog } from '../../hooks/useDialog';

interface SecurityPinScreenProps {
  sessionId: string;
  role?: 'MERCHANT' | 'PROVIDER';
  initialStep?: 'create' | 'confirm';
  onComplete: () => void;
  onBack?: () => void;
}

const WEAK_PINS = [
  '123456',
  '654321',
  '000000',
  '111111',
  '222222',
  '333333',
  '444444',
  '555555',
  '666666',
  '777777',
  '888888',
  '999999'
];

export const SecurityPinScreen: React.FC<SecurityPinScreenProps> = ({
  sessionId,
  initialStep = 'create',
  onComplete,
  onBack
}) => {
  const [subStep, setSubStep] = useState<'create' | 'confirm'>(initialStep);
  const [createdPin, setCreatedPin] = useState<string[]>([]);
  const [confirmedPin, setConfirmedPin] = useState<string[]>([]);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [isSuccess, setIsSuccess] = useState(false);
  const [shakeKey, setShakeKey] = useState(0);
  const [showInfoModal, setShowInfoModal] = useState(false);
  const infoModalRef = useRef<HTMLDivElement>(null);
  useDialog(infoModalRef, () => setShowInfoModal(false), { enabled: showInfoModal });

  const currentPin = subStep === 'create' ? createdPin : confirmedPin;

  const submitFinal = async (pinA: string, pinB: string) => {
    if (pinA !== pinB) {
      setShakeKey((k) => k + 1);
      setErrorMessage('Los PIN no coinciden. Inténtalo de nuevo.');
      setTimeout(() => setConfirmedPin([]), 550);
      return;
    }
    setIsSubmitting(true);
    setErrorMessage(null);
    try {
      await api.setSecurityPin(sessionId, pinA);
      setIsSuccess(true);
      setTimeout(() => onComplete(), 750);
    } catch (err: any) {
      setIsSubmitting(false);
      setConfirmedPin([]);
      setShakeKey((k) => k + 1);
      setErrorMessage(err?.message || 'No pudimos guardar tu PIN. Inténtalo nuevamente.');
    }
  };

  const handleDigitPress = (digit: string) => {
    if (isSubmitting || isSuccess) return;
    setErrorMessage(null);
    if (subStep === 'create') {
      if (createdPin.length >= 6) return;
      const next = [...createdPin, digit];
      setCreatedPin(next);
      if (next.length === 6) {
        const pinStr = next.join('');
        if (WEAK_PINS.includes(pinStr)) {
          setShakeKey((k) => k + 1);
          setErrorMessage('Evita claves obvias como 123456 o dígitos repetidos.');
          setTimeout(() => setCreatedPin([]), 550);
          return;
        }
        setTimeout(() => {
          setConfirmedPin([]);
          setSubStep('confirm');
        }, 160);
      }
    } else {
      if (confirmedPin.length >= 6) return;
      const next = [...confirmedPin, digit];
      setConfirmedPin(next);
      if (next.length === 6) {
        void submitFinal(createdPin.join(''), next.join(''));
      }
    }
  };

  const handleBackspace = () => {
    if (isSubmitting || isSuccess) return;
    setErrorMessage(null);
    if (subStep === 'create') setCreatedPin((prev) => prev.slice(0, -1));
    else setConfirmedPin((prev) => prev.slice(0, -1));
  };

  const handleClear = () => {
    if (isSubmitting || isSuccess) return;
    setErrorMessage(null);
    if (subStep === 'create') setCreatedPin([]);
    else setConfirmedPin([]);
  };

  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (showInfoModal) return;
      if (/^[0-9]$/.test(e.key)) handleDigitPress(e.key);
      else if (e.key === 'Backspace') handleBackspace();
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  });

  return (
    <div className="flex-1 min-h-0 flex flex-col relative">
      <YapePinPad
        title={subStep === 'create' ? 'Crea tu PIN de 6 dígitos' : 'Confirma tu PIN'}
        subtitle={
          subStep === 'create'
            ? 'Paso 1 de 2 · Protege tu acceso, cobros y cuenta de abono'
            : 'Paso 2 de 2 · Ingresa los mismos 6 dígitos'
        }
        pinLength={currentPin.length}
        shakeKey={shakeKey}
        busy={isSubmitting}
        success={isSuccess}
        error={errorMessage}
        onDigit={handleDigitPress}
        onDelete={handleBackspace}
        leftActionLabel={currentPin.length > 0 ? 'Limpiar' : undefined}
        onLeftAction={currentPin.length > 0 ? handleClear : undefined}
        onBack={() => {
          if (subStep === 'confirm') {
            setSubStep('create');
            setConfirmedPin([]);
            setCreatedPin([]);
            setErrorMessage(null);
          } else if (onBack) {
            onBack();
          }
        }}
        topRight={
          <button
            type="button"
            onClick={() => setShowInfoModal(true)}
            aria-label="Información del PIN"
            className="w-10 h-10 rounded-full bg-[#FFFEFF] border border-[#AFC5F6]/70 flex items-center justify-center text-[#4A5F7E] cursor-pointer"
          >
            <HelpCircle size={18} />
          </button>
        }
        footer={
          subStep === 'confirm' ? (
            <button
              type="button"
              onClick={() => {
                setSubStep('create');
                setCreatedPin([]);
                setConfirmedPin([]);
                setErrorMessage(null);
              }}
              className="w-full text-center text-xs font-semibold text-[#1A3BB0] py-1.5 cursor-pointer"
            >
              Cambiar el PIN que ingresé
            </button>
          ) : (
            <button
              type="button"
              onClick={() => setShowInfoModal(true)}
              className="w-full text-center text-xs font-semibold text-[#1A3BB0] py-1.5 cursor-pointer"
            >
              ¿Por qué necesito un PIN?
            </button>
          )
        }
      />

      <AnimatePresence>
        {showInfoModal && (
          <m.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            className="fixed inset-0 z-50 bg-[#0B2545]/50 flex items-end sm:items-center justify-center p-4"
            onClick={() => setShowInfoModal(false)}
          >
            <m.div
              initial={{ y: 36, opacity: 0 }}
              animate={{ y: 0, opacity: 1 }}
              exit={{ y: 36, opacity: 0 }}
              ref={infoModalRef}
              role="dialog"
              aria-modal="true"
              aria-labelledby="pin-info-title"
              onClick={(e) => e.stopPropagation()}
              className="w-full max-w-sm bg-[#FFFEFF] rounded-[28px] p-5 border border-[#AFC5F6]/60 shadow-2xl space-y-4"
            >
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-2 font-display text-sm font-bold text-[#0B2545]">
                  <KeyRound size={17} className="text-[#1A3BB0]" />
                  <span id="pin-info-title">¿Para qué sirve tu PIN?</span>
                </div>
                <button
                  type="button"
                  aria-label="Cerrar"
                  onClick={() => setShowInfoModal(false)}
                  className="w-8 h-8 rounded-full bg-[#E6EDFD] flex items-center justify-center text-[#0B2545] cursor-pointer"
                >
                  <X size={16} />
                </button>
              </div>

              <div className="space-y-2.5 text-xs text-[#4A5F7E]">
                <div className="p-3 rounded-[16px] bg-[#E6EDFD]/70">
                  <strong className="text-[#0B2545] block">Cobros protegidos</strong>
                  Confirma tus cobros KuotaPay y cambios en tu cuenta bancaria (CCI).
                </div>
                <div className="p-3 rounded-[16px] bg-[#E6EDFD]/70">
                  <strong className="text-[#0B2545] block">Acceso seguro</strong>
                  Bloquea tu cuenta tras inactividad (5 intentos fallidos bloquean 5 min).
                </div>
              </div>

              <button
                type="button"
                onClick={() => setShowInfoModal(false)}
                className="w-full h-12 lg-btn-primary text-white rounded-full font-semibold text-sm cursor-pointer"
              >
                Entendido
              </button>
            </m.div>
          </m.div>
        )}
      </AnimatePresence>
    </div>
  );
};
