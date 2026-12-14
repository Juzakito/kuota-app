import React, { useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { AnimatePresence, m } from 'framer-motion';
import { ApiError } from '../api/client';
import { CancelledError, setPinHandler, type PinPromptOptions } from '../api/payments';
import { useSecureScreen } from '../plugins/kuotaSecure';
import { biometricPinAvailable, forgetBiometric, pinFromBiometric } from '../services/biometricPin';
import { deviceHasRisk } from '../services/deviceRisk';
import { DialogPanel } from './DialogPanel';
import { YapePinPad } from './YapePinPad';
import { PinPromptContext, type PinRequestState } from './pin-prompt-context';

// Pedido de PIN a pantalla completa estilo Yape para abrir sesión o confirmar una operación sensible.

export const PinPromptProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [request, setRequest] = useState<PinRequestState | null>(null);
  const busy = useRef(false);
  const nextId = useRef(1);

  useEffect(() => {
    setPinHandler(
      (opts: PinPromptOptions) =>
        new Promise<void>((resolve, reject) => {
          if (busy.current) {
            reject(new ApiError(0, 'PIN_BUSY', 'Ya hay una confirmación con PIN en curso.'));
            return;
          }
          busy.current = true;
          void deviceHasRisk()
            .then(({ safe, risks }) => {
              const riskWarning = !safe && risks.length > 0
                ? 'Verifica que ninguna app cubra la pantalla al ingresar tu PIN.'
                : null;
              const done = () => {
                busy.current = false;
                setRequest(null);
              };
              setRequest({
                id: nextId.current++,
                opts,
                riskWarning,
                resolve: () => {
                  done();
                  resolve();
                },
                reject: (e) => {
                  done();
                  reject(e);
                }
              });
            })
            .catch((e) => {
              busy.current = false;
              reject(e);
            });
        })
    );
    return () => setPinHandler(null);
  }, []);

  const close = useCallback(() => request?.reject(new CancelledError()), [request]);
  const value = useMemo(() => ({ request, close }), [request, close]);
  return <PinPromptContext.Provider value={value}>{children}</PinPromptContext.Provider>;
};

export const PinPromptHost: React.FC = () => {
  const ctx = useContext(PinPromptContext);
  const request = ctx?.request ?? null;
  useSecureScreen(!!request);
  return (
    <AnimatePresence>
      {request && <PinSheet key={request.id} request={request} onCancel={ctx!.close} />}
    </AnimatePresence>
  );
};

const PinSheet: React.FC<{ request: PinRequestState; onCancel: () => void }> = ({ request, onCancel }) => {
  const { opts } = request;
  const [pin, setPin] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [attemptsLeft, setAttemptsLeft] = useState<number>(5);
  const [locked, setLocked] = useState<boolean>(false);
  const [ok, setOk] = useState(false);
  const [shakeKey, setShakeKey] = useState(0);
  const [bio, setBio] = useState(false);

  useEffect(() => {
    let alive = true;
    void biometricPinAvailable().then((v) => alive && setBio(v));
    return () => {
      alive = false;
    };
  }, []);

  const submit = async (value: string, fromBio = false) => {
    setBusy(true);
    setError(null);
    try {
      await opts.verify(value);
      setOk(true);
      setBusy(false);
      await new Promise((r) => setTimeout(r, 420));
      request.resolve();
    } catch (e) {
      if (e instanceof ApiError) {
        const srvLeft = e.data?.error?.attempts_left;
        if (e.code === 'PIN_LOCKED') {
          setLocked(true);
          setAttemptsLeft(0);
        } else if (typeof srvLeft === 'number') {
          setAttemptsLeft(Math.max(0, srvLeft));
        } else if (e.code === 'PIN_INVALID') {
          setAttemptsLeft((prev) => Math.max(0, prev - 1));
        }
      }
      if (fromBio && e instanceof ApiError && e.code === 'PIN_INVALID') {
        await forgetBiometric();
        setBio(false);
        setError('Tu PIN cambió. Escríbelo y vuelve a registrar tu huella en Cuenta.');
      } else {
        setError(e instanceof Error ? e.message : 'PIN incorrecto. Inténtalo de nuevo.');
      }
      setShakeKey((k) => k + 1);
      setPin('');
      setBusy(false);
    }
  };

  const press = (key: string) => {
    if (busy || ok || locked) return;
    if (key === 'del') {
      setPin((p) => p.slice(0, -1));
      return;
    }
    if (pin.length >= 6) return;
    const next = pin + key;
    setPin(next);
    if (error) setError(null);
    if (next.length === 6) void submit(next);
  };

  const confirmWithFinger = async () => {
    if (busy || ok || locked) return;
    setError(null);
    let value: string;
    try {
      value = await pinFromBiometric({
        title: opts.kind === 'action' ? 'Confirmar con tu huella' : 'Confirmar tu identidad',
        subtitle: opts.kind === 'action' ? (opts.summary ?? undefined) : undefined
      });
    } catch (e: any) {
      if (e?.code === 'INVALIDATED') {
        setBio(false);
        setError('Cambiaron las huellas del teléfono. Usa tu PIN.');
      } else if (e?.code === 'NOT_REGISTERED') {
        setBio(false);
      } else if (e?.code === 'LOCKOUT') {
        setError('Demasiados intentos con huella. Usa tu PIN.');
      }
      return;
    }
    await submit(value, true);
  };

  const pressRef = useRef(press);
  useEffect(() => {
    pressRef.current = press;
  });
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (/^\d$/.test(e.key)) pressRef.current(e.key);
      else if (e.key === 'Backspace') pressRef.current('del');
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, []);

  const hint = locked
    ? 'Bloqueado 5 min por seguridad'
    : attemptsLeft <= 2
      ? `Te quedan ${attemptsLeft} intento${attemptsLeft === 1 ? '' : 's'}`
      : null;

  return (
    <m.div
      className="fixed inset-0 z-[70] flex flex-col bg-[#E6EDFD]"
      initial={{ opacity: 0, y: 24 }}
      animate={{ opacity: 1, y: 0 }}
      exit={{ opacity: 0, y: 24 }}
      transition={{ duration: 0.18, ease: [0.16, 1, 0.3, 1] }}
    >
      <DialogPanel
        onClose={busy ? () => {} : onCancel}
        labelledBy="pin-prompt-title"
        className="w-full h-full flex flex-col max-w-md mx-auto"
      >
        <YapePinPad
          title={opts.title || 'Ingresa tu PIN'}
          subtitle={opts.kind === 'session' ? (opts.summary || 'Clave de seguridad de 6 dígitos') : 'Ingresa tu PIN de 6 dígitos'}
          actionSummary={opts.kind === 'action' ? opts.summary : null}
          warning={request.riskWarning}
          pinLength={pin.length}
          shakeKey={shakeKey}
          busy={busy}
          success={ok}
          locked={locked}
          error={error}
          hint={hint}
          onDigit={(d) => press(d)}
          onDelete={() => press('del')}
          biometricAvailable={bio}
          onBiometric={() => void confirmWithFinger()}
          backIcon="close"
          onBack={busy ? undefined : onCancel}
        />
      </DialogPanel>
    </m.div>
  );
};
