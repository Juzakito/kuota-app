// P11 · Centro de notificaciones real (Kuota v5.15 · encuadre limpio con cabecera fija y cero botones simulados).
import React, { useEffect, useRef, useState } from 'react';
import { Capacitor } from '@capacitor/core';
import { m, AnimatePresence, useReducedMotion } from 'framer-motion';
import { v2Api } from '../../api/v2';
import { useDialog } from '../../hooks/useDialog';
import { KuotaNotifications } from '../../plugins/kuotaNotifications';
import { Bell, CheckCheck, CreditCard, MessageCircle, Radio, Sparkles, X } from 'lucide-react';

interface NotificationsSheetProps {
  isOpen: boolean;
  onClose: () => void;
  onSeen?: () => void;
}

const iconForKind = (kind: string) => {
  switch (kind) {
    case 'PAYMENT_VALIDATED': return <Radio size={17} />;
    case 'POS_PAID': return <CreditCard size={17} />;
    case 'AGENT': return <MessageCircle size={17} />;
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
  const sheetRef = useRef<HTMLElement>(null);
  const closeBtnRef = useRef<HTMLButtonElement>(null);

  const [loading, setLoading] = useState(true);
  const [items, setItems] = useState<any[]>([]);
  const [unreadCount, setUnreadCount] = useState(0);
  const [marking, setMarking] = useState(false);
  const [postAllowed, setPostAllowed] = useState(true);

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

  return (
    <div className="fixed inset-0 z-50 flex flex-col justify-end items-center">
      <m.div
        aria-hidden="true"
        initial={{ opacity: 0 }}
        animate={{ opacity: 1 }}
        exit={{ opacity: 0 }}
        transition={reduceMotion ? { duration: 0 } : { duration: 0.16 }}
        onClick={onClose}
        className="fixed inset-0 bg-[#0B2545]/50 cursor-pointer"
      />

      <m.section
        ref={sheetRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby="notif-sheet-title"
        initial={{ y: '100%' }}
        animate={{ y: 0 }}
        exit={{ y: '100%' }}
        transition={reduceMotion ? { duration: 0 } : { type: 'spring', damping: 30, stiffness: 320 }}
        className="relative z-10 w-full max-w-md bg-[#FFFEFF] rounded-t-[28px] border-t border-[#AFC5F6]/60 shadow-[0_-10px_32px_rgba(11,37,69,0.16)] flex flex-col max-h-[84dvh] text-[#0B2545] overflow-hidden"
      >
        {/* Cabecera fija con encuadre limpio */}
        <div className="px-5 pt-3 pb-3.5 border-b border-[#AFC5F6]/35 shrink-0 space-y-2.5">
          <button
            type="button"
            onClick={onClose}
            className="w-full flex justify-center py-0.5 cursor-pointer"
            aria-label="Cerrar notificaciones"
          >
            <div className="w-10 h-1 bg-[#AFC5F6] rounded-full" />
          </button>

          <div className="flex items-center justify-between gap-3">
            <div className="flex items-center gap-3 min-w-0">
              <div className="w-10 h-10 rounded-full bg-[#E6EDFD] flex items-center justify-center text-[#1A3BB0] shrink-0">
                <Bell size={19} />
              </div>
              <div className="min-w-0">
                <h2 id="notif-sheet-title" className="font-display text-base font-bold text-[#0B2545] truncate">
                  Notificaciones
                </h2>
                <p className="text-xs text-[#4A5F7E]">
                  {unreadCount > 0 ? `${unreadCount} sin leer` : 'Todo al día'}
                </p>
              </div>
            </div>

            <div className="flex items-center gap-2 shrink-0">
              {unreadCount > 0 && (
                <button
                  type="button"
                  disabled={marking}
                  onClick={() => void markAllRead()}
                  className="inline-flex items-center gap-1 text-xs font-semibold text-[#1A3BB0] bg-[#E6EDFD] px-3 py-1.5 rounded-full cursor-pointer"
                >
                  <CheckCheck size={14} /> Leídas
                </button>
              )}
              <button
                ref={closeBtnRef}
                type="button"
                aria-label="Cerrar notificaciones"
                onClick={onClose}
                className="w-9 h-9 rounded-full bg-[#E6EDFD] flex items-center justify-center text-[#0B2545] cursor-pointer"
              >
                <X size={17} />
              </button>
            </div>
          </div>
        </div>

        {/* Lista con scroll independiente y safe-area inferior */}
        <div className="flex-1 overflow-y-auto overscroll-contain px-5 pt-3.5 pb-[max(24px,env(safe-area-inset-bottom))] space-y-3">
          {!postAllowed && Capacitor.isNativePlatform() && (
            <button
              type="button"
              onClick={() => void KuotaNotifications.openAppNotificationSettings()}
              className="w-full p-3.5 rounded-[20px] kuota-card-soft text-left text-xs font-semibold text-[#0B2545] cursor-pointer"
            >
              Activa las alertas de Kuota en Ajustes de Android para escuchar cada pago →
            </button>
          )}

          {loading ? (
            <div className="py-12 flex justify-center">
              <div className="w-7 h-7 border-[3px] border-[#1A3BB0] border-t-transparent rounded-full motion-safe:animate-spin" />
            </div>
          ) : items.length === 0 ? (
            <div className="py-12 text-center space-y-2.5">
              <div className="w-12 h-12 mx-auto rounded-full bg-[#E6EDFD] text-[#1A3BB0] flex items-center justify-center">
                <Bell size={22} />
              </div>
              <p className="font-display text-sm font-bold text-[#0B2545]">Sin notificaciones aún</p>
              <p className="text-xs text-[#4A5F7E] max-w-[260px] mx-auto leading-relaxed">
                Aquí verás pagos validados de Yape y Plin, cobros KuotaPay, mensajes de tu Agente y abonos.
              </p>
            </div>
          ) : (
            <ul className="space-y-2.5">
              {items.map((it) => {
                const unread = !it.read_at;
                return (
                  <li key={it.id} className="kuota-list-item">
                    <button
                      type="button"
                      onClick={() => unread && void markOneRead(it.id)}
                      className={`w-full text-left p-3.5 rounded-[20px] border flex items-start gap-3 transition cursor-pointer ${
                        unread
                          ? 'bg-[#E6EDFD]/75 border-[#AFC5F6]'
                          : 'bg-[#FFFEFF] border-[#AFC5F6]/45'
                      }`}
                    >
                      <div
                        className={`w-10 h-10 rounded-full shrink-0 flex items-center justify-center ${
                          unread ? 'bg-[#1A3BB0] text-white' : 'bg-[#E6EDFD] text-[#1A3BB0]'
                        }`}
                      >
                        {iconForKind(it.kind)}
                      </div>
                      <div className="min-w-0 flex-1 space-y-0.5">
                        <div className="flex items-start justify-between gap-2">
                          <p className="font-display text-[13px] font-semibold text-[#0B2545] leading-snug line-clamp-2">
                            {it.title}
                          </p>
                          {unread && <span className="w-2 h-2 rounded-full bg-[#1A3BB0] shrink-0 mt-1.5" />}
                        </div>
                        <p className="text-xs text-[#4A5F7E] leading-snug line-clamp-2">{it.body}</p>
                        <p className="text-[11px] text-[#4A5F7E]/80 pt-0.5 tabular-nums">{formatWhen(it.created_at)}</p>
                      </div>
                    </button>
                  </li>
                );
              })}
            </ul>
          )}
        </div>
      </m.section>
    </div>
  );
};
