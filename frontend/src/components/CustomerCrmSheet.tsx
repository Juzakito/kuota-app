import React, { useCallback, useEffect, useRef, useState } from 'react';
import { AnimatePresence, motion, useReducedMotion } from 'framer-motion';
import { MessageCircle, Search, Users, X } from 'lucide-react';
import { v2Api, type CustomerCrmResponse } from '../api/v2';
import { useDialog } from '../hooks/useDialog';
import { hapticLight } from '../lib/haptics';

interface CustomerCrmSheetProps {
  open: boolean;
  onClose: () => void;
}

const soles = (cents: number) =>
  `S/ ${(cents / 100).toLocaleString('es-PE', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

/**
 * Kuota v4.0 · Directorio CRM unificado de clientes (Ventas + Fiado + WhatsApp + Tienda).
 */
export const CustomerCrmSheet: React.FC<CustomerCrmSheetProps> = ({ open, onClose }) => {
  const reduced = useReducedMotion();
  const sheetRef = useRef<HTMLDivElement>(null);
  useDialog(sheetRef, onClose, { enabled: open });

  const [query, setQuery] = useState('');
  const [data, setData] = useState<CustomerCrmResponse | null>(null);

  const load = useCallback(() => {
    v2Api
      .getCustomersCrm(query.trim() || undefined)
      .then(setData)
      .catch(() => {});
  }, [query]);

  useEffect(() => {
    if (!open) return;
    const t = window.setTimeout(load, query ? 220 : 0);
    return () => clearTimeout(t);
  }, [open, query, load]);

  return (
    <AnimatePresence>
      {open && (
        <motion.div
          initial={reduced ? false : { opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={reduced ? undefined : { opacity: 0 }}
          transition={{ duration: 0.16 }}
          className="fixed inset-0 z-50 bg-black/55 flex items-end justify-center"
          onClick={onClose}
        >
          <motion.div
            ref={sheetRef}
            role="dialog"
            aria-modal="true"
            aria-label="Directorio de Clientes"
            initial={reduced ? false : { y: '100%' }}
            animate={{ y: 0 }}
            exit={reduced ? undefined : { y: '100%' }}
            transition={{ type: 'spring', stiffness: 400, damping: 34 }}
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-md max-h-[90dvh] overflow-y-auto bg-[#f9f9ff] rounded-t-3xl p-5 pb-7 space-y-3.5"
          >
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <span className="w-9 h-9 rounded-2xl bg-[#00248b] text-white flex items-center justify-center shrink-0">
                  <Users size={18} />
                </span>
                <div>
                  <h3 className="text-base font-black text-[#0b2545] leading-tight">Mis Clientes (CRM)</h3>
                  <p className="text-[10.5px] text-[#4a5f7e]">Yape, Plin, Fiado y WhatsApp unificados</p>
                </div>
              </div>
              <button
                type="button"
                aria-label="Cerrar clientes"
                onClick={onClose}
                className="w-8 h-8 rounded-full bg-white border border-[#e1e8f8] flex items-center justify-center text-[#4a5f7e] cursor-pointer"
              >
                <X size={16} />
              </button>
            </div>

            {data && (
              <div className="grid grid-cols-3 gap-2 text-center">
                <div className="p-2.5 rounded-2xl bg-white border border-[#e1e8f8]">
                  <p className="text-lg font-black text-[#00248b]">{data.total_customers}</p>
                  <p className="text-[9.5px] font-bold text-[#4a5f7e]">Clientes</p>
                </div>
                <div className="p-2.5 rounded-2xl bg-white border border-[#e1e8f8]">
                  <p className="text-lg font-black text-emerald-700">{data.vip_count}</p>
                  <p className="text-[9.5px] font-bold text-[#4a5f7e]">VIP</p>
                </div>
                <div className="p-2.5 rounded-2xl bg-white border border-[#e1e8f8]">
                  <p className="text-lg font-black text-amber-700">{data.with_fiado_count}</p>
                  <p className="text-[9.5px] font-bold text-[#4a5f7e]">Con fiado</p>
                </div>
              </div>
            )}

            <div className="relative">
              <Search size={14} className="absolute left-3.5 top-1/2 -translate-y-1/2 text-[#4a5f7e]" />
              <input
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="Buscar por nombre o celular…"
                className="w-full h-10 pl-9 pr-3 rounded-2xl bg-white border border-[#d3dcf2] text-xs font-semibold"
              />
            </div>

            <div className="space-y-2">
              {!data || data.customers.length === 0 ? (
                <div className="p-6 rounded-2xl bg-white border border-dashed border-[#c5cfe8] text-center text-xs text-[#4a5f7e]">
                  Aún no hay clientes registrados. Se completan automáticamente con tus pagos Yape, Plin, Fiado y WhatsApp.
                </div>
              ) : (
                data.customers.map((c) => (
                  <div key={c.key} className="p-3.5 rounded-2xl bg-white border border-[#e1e8f8] flex items-center justify-between gap-2.5">
                    <div className="min-w-0 space-y-0.5">
                      <div className="flex items-center gap-1.5 flex-wrap">
                        <p className="text-xs font-black text-[#0b2545] truncate">{c.name}</p>
                        {c.tags.map((t) => (
                          <span
                            key={t}
                            className={`px-1.5 py-0.5 rounded-full text-[8.5px] font-black ${
                              t === 'Con fiado'
                                ? 'bg-amber-50 text-amber-800'
                                : t === 'VIP'
                                  ? 'bg-emerald-50 text-emerald-700'
                                  : 'bg-[#eff3ff] text-[#00248b]'
                            }`}
                          >
                            {t}
                          </span>
                        ))}
                      </div>
                      <p className="text-[10.5px] text-[#4a5f7e]">
                        {c.orders_count} compra(s) · Total <strong className="text-[#0b2545]">{soles(c.total_spent_cents)}</strong>
                      </p>
                      {c.pending_fiado_cents > 0 && (
                        <p className="text-[10px] font-black text-amber-700">
                          Fiado pendiente: {soles(c.pending_fiado_cents)}
                        </p>
                      )}
                    </div>
                    <a
                      href={c.whatsapp_url}
                      target="_blank"
                      rel="noopener noreferrer"
                      onClick={() => hapticLight()}
                      className="px-3 py-2 rounded-xl bg-emerald-600 text-white text-[10.5px] font-black inline-flex items-center gap-1 shrink-0"
                    >
                      <MessageCircle size={12} /> WA
                    </a>
                  </div>
                ))
              )}
            </div>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  );
};
