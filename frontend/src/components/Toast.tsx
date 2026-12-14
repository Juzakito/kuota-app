import React, { useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { AnimatePresence, m, useReducedMotion } from 'framer-motion';
import { AlertCircle, CheckCircle2, Info, X } from 'lucide-react';
import { ToastContext, type ToastApi, type ToastItem, type ToastKind } from './toast-context';
import { playAlertSound } from '../services/notificationAlerts';

// Avisos emergentes dentro de la app con encuadre safe-area para cualquier pantalla Android.

const DURATION_MS: Record<ToastKind, number> = { success: 3200, info: 3200, error: 4600 };
const MAX_VISIBLE = 2;

export const ToastProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [items, setItems] = useState<ToastItem[]>([]);
  const nextId = useRef(1);
  const timers = useRef(new Map<number, number>());

  const dismiss = useCallback((id: number) => {
    setItems((list) => list.filter((t) => t.id !== id));
    const t = timers.current.get(id);
    if (t) clearTimeout(t);
    timers.current.delete(id);
  }, []);

  const push = useCallback(
    (kind: ToastKind, message: string) => {
      const id = nextId.current++;
      setItems((list) => [...list.filter((t) => t.message !== message), { id, kind, message }].slice(-MAX_VISIBLE));
      timers.current.set(id, window.setTimeout(() => dismiss(id), DURATION_MS[kind]));
      playAlertSound(kind === 'error' ? 'warning' : 'alert');
    },
    [dismiss]
  );

  useEffect(() => {
    const map = timers.current;
    return () => map.forEach((t) => clearTimeout(t));
  }, []);

  const api = useMemo<ToastApi>(
    () => ({
      success: (m) => push('success', m),
      error: (m) => push('error', m),
      info: (m) => push('info', m)
    }),
    [push]
  );

  const value = useMemo(() => ({ api, items, dismiss }), [api, items, dismiss]);
  return <ToastContext.Provider value={value}>{children}</ToastContext.Provider>;
};

const STYLE: Record<
  ToastKind,
  { Icon: React.ComponentType<{ size?: number; className?: string }>; iconBg: string }
> = {
  success: {
    Icon: CheckCircle2,
    iconBg: 'bg-[#1A3BB0] text-white'
  },
  error: {
    Icon: AlertCircle,
    iconBg: 'bg-red-500 text-white'
  },
  info: {
    Icon: Info,
    iconBg: 'bg-[#AFC5F6]/25 text-[#AFC5F6]'
  }
};

export const ToastViewport: React.FC = () => {
  const ctx = useContext(ToastContext);
  const reduceMotion = useReducedMotion();
  if (!ctx) return null;
  return (
    <div
      data-toast-viewport="1"
      className="pointer-events-none fixed top-[max(10px,calc(env(safe-area-inset-top,0px)+6px))] inset-x-0 z-[80] flex flex-col items-center gap-1.5 px-3"
    >
      <AnimatePresence initial={false}>
        {ctx.items.map((t) => {
          const { Icon, iconBg } = STYLE[t.kind];
          return (
            <m.button
              key={t.id}
              type="button"
              role={t.kind === 'error' ? 'alert' : 'status'}
              aria-live={t.kind === 'error' ? 'assertive' : 'polite'}
              initial={reduceMotion ? { opacity: 0 } : { opacity: 0, y: -12, scale: 0.96 }}
              animate={{ opacity: 1, y: 0, scale: 1 }}
              exit={reduceMotion ? { opacity: 0 } : { opacity: 0, y: -10, scale: 0.96 }}
              transition={{ duration: 0.16, ease: [0.16, 1, 0.3, 1] }}
              onClick={() => ctx.dismiss(t.id)}
              title="Cerrar aviso"
              className="pointer-events-auto w-auto max-w-[min(90vw,332px)] bg-[#0B2545] text-[#FFFEFF] pl-2 pr-3 py-1.5 rounded-full border border-[#AFC5F6]/25 shadow-[0_8px_22px_rgba(4,12,32,0.30)] flex items-center gap-2 text-left cursor-pointer"
            >
              <span className={`w-6 h-6 rounded-full flex items-center justify-center shrink-0 ${iconBg}`}>
                <Icon size={13} />
              </span>
              <span className="min-w-0 flex-1 text-xs font-medium leading-tight text-[#FFFEFF] line-clamp-2">
                {t.message}
              </span>
              <X size={13} className="text-[#AFC5F6]/80 shrink-0" />
            </m.button>
          );
        })}
      </AnimatePresence>
    </div>
  );
};
