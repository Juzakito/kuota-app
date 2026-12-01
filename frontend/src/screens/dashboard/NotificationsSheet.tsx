// P11 · Centro de notificaciones real (Kuota App v2 · APK-064).
// Muestra la bandeja real del comercio (/merchants/me/notifications/inbox) sin copy de crédito.
import React, { useEffect, useRef, useState } from 'react';
import { Capacitor } from '@capacitor/core';
import { motion, AnimatePresence, useDragControls, useReducedMotion } from 'framer-motion';
import { v2Api } from '../../api/v2';
import { useDialog } from '../../hooks/useDialog';
import { KuotaNotifications } from '../../plugins/kuotaNotifications';
import { sendTestEmergingNotification } from '../../services/notificationAlerts';
import { Bell, CheckCheck, CreditCard, Bot, Radio, Sparkles, Volume2, X } from 'lucide-react';

interface NotificationsSheetProps {
  isOpen: boolean;
  onClose: () => void;
  onSeen?: () => void;
}

const iconForKind = (kind: string) => {
  switch (kind) {
    case 'PAYMENT_VALIDATED': return <Radio size={17} />;
    case 'POS_PAID': return <CreditCard size={17} />;
    case 'AGENT': return <Bot size={17} />;
    default: return <Sparkles size={17} />;
  }
};

const formatWhen = (iso: string) => {
  try {
    return new Date(iso).toLocaleString('es-PE', {
      timeZone: 'America/Lima',
      day: '2-digit',
      month: 'short',
      hour: '2-digit',
      minute: '2-digit'
    });
  } catch {
    return '';
  }
};

export const NotificationsSheet: React.FC<NotificationsSheetProps> = ({ isOpen, onClose, onSeen }) => (
  <AnimatePresence>{isOpen && <InboxSheetContent onClose={onClose} onSeen={onSeen} />}</AnimatePresence>
);

const InboxSheetContent: React.FC<{ onClose: () => void; onSeen?: () => void }> = ({ onClose, onSeen }) => {
  const reduceMotion = useReducedMotion();
  const dragControls = useDragControls();
  const sheetRef = useRef<HTMLElement>(null);
  const closeBtnRef = useRef<HTMLButtonElement>(null);

  const [loading, setLoading] = useState(true);
  const [items, setItems] = useState<any[]>([]);
  const [unreadCount, setUnreadCount] = useState(0);
  const [marking, setMarking] = useState(false);
  const [postAllowed, setPostAllowed] = useState(true);
  const [testingAlert, setTestingAlert] = useState(false);

  useEffect(() => {
    let alive = true;
    if (Capacitor.isNativePlatform()) {
      KuotaNotifications.checkPostPermission()
        .then((r) => alive && setPostAllowed(Boolean(r?.granted)))
        .catch(() => {});
    }
    v2Api
      .getNotificationsInbox()
      .then((res) => {
        if (!alive) return;
        setItems(Array.isArray(res.items) ? res.items : []);
        setUnreadCount(Number(res.unread_count || 0));
      })
      .catch(() => {
        if (alive) setItems([]);
      })
      .finally(() => {
        if (alive) setLoading(false);
      });
    return () => {
      alive = false;
    };
  }, []);

  useDialog(sheetRef, onClose, { initialFocus: closeBtnRef });

  const markAllRead = async () => {
    setMarking(true);
    try {
      await v2Api.markInboxRead('all');
      setUnreadCount(0);
      setItems((prev) => prev.map((it) => ({ ...it, read_at: it.read_at || new Date().toISOString() })));
      onSeen?.();
    } catch {
      /* ignore */
    } finally {
      setMarking(false);
    }
  };

  const markOneRead = async (id: string) => {
    try {
      await v2Api.markInboxRead(id);
      setItems((prev) => prev.map((it) => (it.id === id ? { ...it, read_at: it.read_at || new Date().toISOString() } : it)));
      setUnreadCount((c) => Math.max(0, c - 1));
      if (unreadCount <= 1) onSeen?.();
    } catch {
      /* ignore */
    }
  };

  const spring = reduceMotion ? { duration: 0 } : { type: 'spring' as const, damping: 28, stiffness: 280 };

  return (
    <div className="fixed inset-0 z-50 flex flex-col justify-end">
      <motion.div
        aria-hidden="true"
        initial={{ opacity: 0 }}
        animate={{ opacity: 1 }}
        exit={{ opacity: 0 }}
        transition={reduceMotion ? { duration: 0 } : { duration: 0.2 }}
        onClick={onClose}
        className="fixed inset-0 bg-[rgba(11,37,69,0.45)] backdrop-blur-sm cursor-pointer"
      />

      <motion.section
        ref={sheetRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby="notif-sheet-title"
        initial={{ y: '100%' }}
        animate={{ y: 0 }}
        exit={{ y: '100%' }}
        transition={spring}
        drag="y"
        dragControls={dragControls}
        dragListener={false}
        dragConstraints={{ top: 0, bottom: 0 }}
        dragElastic={{ top: 0, bottom: 0.7 }}
        onDragEnd={(_, info) => {
          if (info.offset.y > 110 || info.velocity.y > 550) onClose();
        }}
        className="relative z-10 w-full bg-[#FFFEFF] rounded-t-[28px] shadow-[0_8px_24px_rgba(11,37,69,0.18)] flex flex-col pt-3 pb-7 px-5 max-h-[88%] overflow-y-auto overscroll-contain text-[#151c27]"
      >
        <div
          onPointerDown={(e) => dragControls.start(e)}
          className="w-full flex justify-center py-1 touch-none cursor-grab active:cursor-grabbing"
          aria-hidden="true"
        >
          <div className="w-10 h-1 bg-[#b6ccfd] rounded-full" />
        </div>

        <div className="flex items-center justify-between mt-2 mb-3">
          <div className="flex items-center gap-2.5">
            <div className="w-10 h-10 rounded-full bg-[#e7eefe] flex items-center justify-center text-[#1a3bb0]">
              <Bell size={20} />
            </div>
            <div>
              <h2 id="notif-sheet-title" className="text-base font-black text-[#0b2545]">
                Centro de notificaciones
              </h2>
              <p className="text-[11px] text-[#4a5f7e]">
                {unreadCount > 0 ? `${unreadCount} sin leer` : 'Todo al día'}
              </p>
            </div>
          </div>

          <button
            ref={closeBtnRef}
            type="button"
            aria-label="Cerrar notificaciones"
            onClick={onClose}
            className="w-9 h-9 rounded-full bg-[#eff3ff] flex items-center justify-center text-[#4a5f7e] cursor-pointer"
          >
            <X size={18} />
          </button>
        </div>

        {/* Barra rápida: probar alerta emergente + activar permiso Android si falta */}
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
          <button
            type="button"
            disabled={testingAlert}
            onClick={async () => {
              setTestingAlert(true);
              try {
                const res = await sendTestEmergingNotification();
                setPostAllowed(res.granted);
              } finally {
                setTestingAlert(false);
              }
            }}
            className="inline-flex items-center gap-1.5 text-xs font-black text-[#00248b] bg-[#eff3ff] hover:bg-[#e1e8f8] px-3 py-1.5 rounded-full cursor-pointer disabled:opacity-60"
          >
            <Volume2 size={14} /> {testingAlert ? 'Probando…' : 'Probar alerta y sonido'}
          </button>

          {unreadCount > 0 && (
            <button
              type="button"
              disabled={marking}
              onClick={() => void markAllRead()}
              className="inline-flex items-center gap-1.5 text-xs font-bold text-[#1a3bb0] bg-[#eff3ff] px-3 py-1.5 rounded-full cursor-pointer"
            >
              <CheckCheck size={14} /> Marcar leídas
            </button>
          )}
        </div>

        {!postAllowed && Capacitor.isNativePlatform() && (
          <button
            type="button"
            onClick={() => void KuotaNotifications.openAppNotificationSettings()}
            className="mb-3 w-full p-2.5 rounded-2xl bg-amber-50 border border-amber-200 text-left text-[11px] font-bold text-amber-900 cursor-pointer"
          >
            Activa las notificaciones emergentes de Kuota en Ajustes de Android para ver alertas flotantes con sonido. →
          </button>
        )}

        {loading ? (
          <div className="py-10 flex justify-center">
            <div className="w-7 h-7 border-[3px] border-[#1a3bb0] border-t-transparent rounded-full motion-safe:animate-spin" />
          </div>
        ) : items.length === 0 ? (
          <div className="py-10 text-center space-y-2">
            <div className="w-12 h-12 mx-auto rounded-full bg-[#eff3ff] text-[#1a3bb0] flex items-center justify-center">
              <Bell size={22} />
            </div>
            <p className="text-sm font-black text-[#0b2545]">Aún no tienes avisos</p>
            <p className="text-xs text-[#4a5f7e] max-w-xs mx-auto leading-relaxed">
              Aquí verás cada pago validado por Yape o Plin, cobros con Kuota Payments, alertas de tu Agente WhatsApp y liquidaciones.
            </p>
          </div>
        ) : (
          <ul className="space-y-2 pb-2">
            {items.map((it) => {
              const unread = !it.read_at;
              return (
                <li key={it.id}>
                  <button
                    type="button"
                    onClick={() => unread && void markOneRead(it.id)}
                    className={`w-full text-left p-3.5 rounded-2xl border flex items-start gap-3 transition cursor-pointer ${
                      unread
                        ? 'bg-[#eff3ff] border-[#b6ccfd]'
                        : 'bg-white border-[#e7eefe]'
                    }`}
                  >
                    <div
                      className={`w-9 h-9 rounded-xl shrink-0 flex items-center justify-center mt-0.5 ${
                        unread ? 'bg-[#1a3bb0] text-white' : 'bg-[#e7eefe] text-[#1a3bb0]'
                      }`}
                    >
                      {iconForKind(it.kind)}
                    </div>
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center justify-between gap-2">
                        <p className="text-xs font-black text-[#0b2545] truncate">{it.title}</p>
                        {unread && <span className="w-2 h-2 rounded-full bg-[#1a3bb0] shrink-0" />}
                      </div>
                      <p className="text-[11px] text-[#4a5f7e] leading-snug mt-0.5">{it.body}</p>
                      <p className="text-[10px] text-[#4a5f7e]/80 mt-1">{formatWhen(it.created_at)}</p>
                    </div>
                  </button>
                </li>
              );
            })}
          </ul>
        )}

        <p className="text-[10px] text-center text-[#4a5f7e] pt-3">
          Configura qué canales quieres recibir desde Cuenta → Notificaciones.
        </p>
      </motion.section>
    </div>
  );
};
