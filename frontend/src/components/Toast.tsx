import React, { useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { AnimatePresence, motion, useReducedMotion } from 'framer-motion';
import { AlertCircle, Bell, CheckCircle2, Info, X } from 'lucide-react';
import { ToastContext, type ToastApi, type ToastItem, type ToastKind } from './toast-context';
import { playAlertSound } from '../services/notificationAlerts';

// Avisos emergentes dentro de la app con sonido corto en cada notificación.
// `ToastViewport` va dentro de la pantalla del PhoneSimulator para mantenerse siempre visible arriba.

const DURATION_MS: Record<ToastKind, number> = { success: 3400, info: 3400, error: 4800 };
const MAX_VISIBLE = 3;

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
  { Icon: React.ComponentType<{ size?: number; className?: string }>; iconCls: string; ringCls: string; label: string }
> = {
  success: {
    Icon: CheckCircle2,
    iconCls: 'text-emerald-400',
    ringCls: 'border-emerald-400/40',
    label: 'Listo'
  },
  error: {
    Icon: AlertCircle,
    iconCls: 'text-rose-400',
    ringCls: 'border-rose-400/45',
    label: 'Atención'
  },
  info: {
    Icon: Info,
    iconCls: 'text-sky-300',
    ringCls: 'border-blue-400/40',
    label: 'Kuota'
  }
};

export const ToastViewport: React.FC = () => {
  const ctx = useContext(ToastContext);
  const reduceMotion = useReducedMotion();
  if (!ctx) return null;
  return (
    <div className="pointer-events-none fixed top-3 inset-x-0 z-[70] flex flex-col items-center gap-2 px-3">
      <AnimatePresence initial={false}>
        {ctx.items.map((t) => {
          const { Icon, iconCls, ringCls, label } = STYLE[t.kind];
          return (
            <motion.button
              key={t.id}
              type="button"
              layout={!reduceMotion}
              role={t.kind === 'error' ? 'alert' : 'status'}
              aria-live={t.kind === 'error' ? 'assertive' : 'polite'}
              initial={reduceMotion ? { opacity: 0 } : { opacity: 0, y: -22, scale: 0.96 }}
              animate={{ opacity: 1, y: 0, scale: 1 }}
              exit={reduceMotion ? { opacity: 0 } : { opacity: 0, y: -16, scale: 0.96 }}
              transition={{ type: 'spring', stiffness: 420, damping: 30 }}
              onClick={() => ctx.dismiss(t.id)}
              title="Cerrar aviso"
              className={`pointer-events-auto w-full max-w-sm bg-[#0b2545]/95 backdrop-blur-md text-white px-3.5 py-2.5 rounded-2xl shadow-2xl flex items-center gap-2.5 text-left border ${ringCls} cursor-pointer`}
            >
              <span className="w-8 h-8 rounded-xl bg-white/10 flex items-center justify-center shrink-0">
                <Icon size={17} className={iconCls} />
              </span>
              <span className="min-w-0 flex-1">
                <span className="flex items-center gap-1 text-[9.5px] font-black uppercase tracking-wider text-blue-200/90">
                  <Bell size={10} /> {label}
                </span>
                <span className="block text-xs font-bold leading-snug text-white">{t.message}</span>
              </span>
              <X size={14} className="text-white/60 shrink-0" />
            </motion.button>
          );
        })}
      </AnimatePresence>
    </div>
  );
};
