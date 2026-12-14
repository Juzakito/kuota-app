// P11 · Centro de notificaciones real (Kuota v5.15 · encuadre limpio con cabecera fija y cero botones simulados).
import React, { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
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

export const NotificationsSheet: React.FC<NotificationsSheetProps> = ({ isOpen, onClose, onSeen }) => {
  if (typeof document === 'undefined') return null;
  return createPortal(
    <AnimatePresence>{isOpen && <InboxSheetContent onClose={onClose} onSeen={onSeen} />}</AnimatePresence>,
    document.body
  );
};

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
    <div className="kuota-lg-scope fixed inset-0 z-[78] flex flex-col justify-end items-center">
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
        className="relative z-10 w-full max-w-md bg-[#FFFEFF] rounded-t-[24px] border-t border-[#AFC5F6]/60 shadow-[0_-8px_28px_rgba(11,37,69,0.16)] flex flex-col max-h-[68dvh] text-[#0B2545] overflow-hidden"
      >
        {/* Cabecera fija compacta */}
        <div className="px-4 pt-2.5 pb-2.5 border-b border-[#AFC5F6]/35 shrink-0 space-y-2">
          <button
            type="button"
            onClick={onClose}
            className="w-full flex justify-center py-0.5 cursor-pointer"
            aria-label="Cerrar notificaciones"
          >
            <div className="w-9 h-1 bg-[#AFC5F6] rounded-full" />
          </button>

          <div className="flex items-center justify-between gap-2.5">
            <div className="flex items-center gap-2.5 min-w-0">
              <div className="w-8 h-8 rounded-full bg-[#E6EDFD] flex items-center justify-center text-[#1A3BB0] shrink-0">
                <Bell size={16} />
              </div>
              <div className="min-w-0">
                <h2 id="notif-sheet-title" className="font-display text-sm font-bold text-[#0B2545] truncate leading-tight">
                  Notificaciones
                </h2>
                <p className="text-[11px] text-[#4A5F7E] leading-tight">
                  {unreadCount > 0 ? `${unreadCount} sin leer` : 'Todo al día'}
                </p>
              </div>
            </div>

            <div className="flex items-center gap-1.5 shrink-0">
              {unreadCount > 0 && (
                <button
                  type="button"
                  disabled={marking}
                  onClick={() => void markAllRead()}
                  className="inline-flex items-center gap-1 text-[11px] font-semibold text-[#1A3BB0] bg-[#E6EDFD] px-2.5 py-1 rounded-full cursor-pointer"
                >
                  <CheckCheck size={13} /> Leídas
                </button>
              )}
              <button
                ref={closeBtnRef}
                type="button"
                aria-label="Cerrar notificaciones"
                onClick={onClose}
                className="w-8 h-8 rounded-full bg-[#E6EDFD] flex items-center justify-center text-[#0B2545] cursor-pointer"
              >
                <X size={15} />
              </button>
            </div>
          </div>
        </div>

        {/* Lista compacta con scroll independiente */}
        <div className="overflow-y-auto overscroll-contain px-4 pt-3 pb-[max(18px,env(safe-area-inset-bottom))] space-y-2">
          {!postAllowed && Capacitor.isNativePlatform() && (
            <button
              type="button"
              onClick={() => void KuotaNotifications.openAppNotificationSettings()}
              className="w-full px-3 py-2.5 rounded-[16px] kuota-card-soft text-left text-xs font-semibold text-[#0B2545] cursor-pointer"
            >
              Activa las alertas de Kuota en Ajustes de Android →
            </button>
          )}

          {loading ? (
            <div className="py-7 flex justify-center">
              <div className="w-6 h-6 border-[2.5px] border-[#1A3BB0] border-t-transparent rounded-full motion-safe:animate-spin" />
            </div>
          ) : items.length === 0 ? (
            <div className="py-7 text-center space-y-1.5">
              <div className="w-10 h-10 mx-auto rounded-full bg-[#E6EDFD] text-[#1A3BB0] flex items-center justify-center">
                <Bell size={18} />
              </div>
              <p className="font-display text-xs font-bold text-[#0B2545]">Sin notificaciones aún</p>
              <p className="text-[11px] text-[#4A5F7E] max-w-[240px] mx-auto leading-snug">
                Pagos validados de Yape/Plin, cobros KuotaPay y avisos del Agente aparecerán aquí.
              </p>
            </div>
          ) : (
            <ul className="space-y-2">
              {items.map((it) => {
                const unread = !it.read_at;
                return (
                  <li key={it.id} className="kuota-list-item">
                    <button
                      type="button"
                      onClick={() => unread && void markOneRead(it.id)}
                      className={`w-full text-left px-3 py-2.5 rounded-[16px] border flex items-start gap-2.5 transition cursor-pointer ${
                        unread
                          ? 'bg-[#E6EDFD]/75 border-[#AFC5F6]'
                          : 'bg-[#FFFEFF] border-[#AFC5F6]/45'
                      }`}
                    >
                      <div
                        className={`w-8 h-8 rounded-full flex items-center justify-center shrink-0 ${
                          unread ? 'bg-[#1A3BB0] text-[#FFFEFF]' : 'bg-[#E6EDFD] text-[#0B2545]'
                        }`}
                      >
                        {iconForKind(it.kind)}
                      </div>
                      <div className="min-w-0 flex-1 space-y-0.5">
                        <div className="flex items-center justify-between gap-2">
                          <p className="font-display text-xs font-semibold text-[#0B2545] truncate">{it.title}</p>
                          {unread && <span className="w-2 h-2 rounded-full bg-[#1A3BB0] shrink-0" />}
                        </div>
                        {it.body && <p className="text-[11px] text-[#4A5F7E] leading-snug line-clamp-2">{it.body}</p>}
                        <p className="text-[10px] text-[#4A5F7E]/80">{formatWhen(it.created_at)}</p>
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
