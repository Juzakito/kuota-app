import React, { useCallback, useEffect, useRef, useState } from 'react';
import { AnimatePresence, motion, useReducedMotion } from 'framer-motion';
import { BookOpenCheck, CheckCircle2, Clock, MessageCircle, Plus, Trash2, X } from 'lucide-react';
import { v2Api, type ReceivableItem, type ReceivablesResponse } from '../api/v2';
import { useToast } from './toast-context';
import { useDialog } from '../hooks/useDialog';
import { hapticLight, hapticSuccess } from '../lib/haptics';

interface FiadoSheetProps {
  open: boolean;
  onClose: () => void;
  onDataChanged?: () => void;
}

const soles = (cents: number) =>
  `S/ ${(cents / 100).toLocaleString('es-PE', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

export const FiadoSheet: React.FC<FiadoSheetProps> = ({ open, onClose, onDataChanged }) => {
  const toast = useToast();
  const reduced = useReducedMotion();
  const sheetRef = useRef<HTMLDivElement>(null);
  useDialog(sheetRef, onClose, { enabled: open });

  const [tab, setTab] = useState<'open' | 'paid'>('open');
  const [data, setData] = useState<ReceivablesResponse | null>(null);
  const [showForm, setShowForm] = useState(false);
  const [busy, setBusy] = useState(false);

  // Nuevo fiado
  const [name, setName] = useState('');
  const [phone, setPhone] = useState('');
  const [amount, setAmount] = useState('');
  const [concept, setConcept] = useState('');
  const [dueDate, setDueDate] = useState('');

  // Abono parcial inline
  const [payingItem, setPayingItem] = useState<ReceivableItem | null>(null);
  const [payAmount, setPayAmount] = useState('');
  const [payChannel, setPayChannel] = useState<'YAPE' | 'PLIN' | 'CASH' | 'BANK'>('YAPE');

  const load = useCallback(() => {
    v2Api
      .getReceivables(tab)
      .then(setData)
      .catch(() => toast.error('No pudimos cargar tu cuaderno de fiado.'));
  }, [tab, toast]);

  useEffect(() => {
    if (!open) return;
    load();
  }, [open, load]);

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    const totalCents = Math.round(Number(amount.replace(',', '.')) * 100);
    if (name.trim().length < 2 || !Number.isFinite(totalCents) || totalCents < 100) {
      toast.error('Ingresa nombre del cliente y monto mínimo S/ 1.00.');
      return;
    }
    setBusy(true);
    try {
      await v2Api.createReceivable({
        customer_name: name.trim(),
        customer_phone: phone.trim() || undefined,
        concept: concept.trim() || undefined,
        total_cents: totalCents,
        due_date: dueDate || undefined
      });
      setName('');
      setPhone('');
      setAmount('');
      setConcept('');
      setDueDate('');
      setShowForm(false);
      hapticSuccess();
      toast.success('Fiado anotado en tu cuaderno.');
      load();
    } catch (err: any) {
      toast.error(err?.message || 'No pudimos guardar el fiado.');
    } finally {
      setBusy(false);
    }
  };

  const handleConfirmPayment = async () => {
    if (!payingItem) return;
    const cents = Math.round(Number(payAmount.replace(',', '.')) * 100);
    if (!Number.isFinite(cents) || cents <= 0) {
      toast.error('Ingresa un monto de abono válido.');
      return;
    }
    setBusy(true);
    try {
      const res = await v2Api.payReceivable(payingItem.id, { amount_cents: cents, channel: payChannel });
      setPayingItem(null);
      hapticSuccess();
      toast.success(
        res.status === 'PAID'
          ? '¡Deuda cancelada y sumada a tus ventas de hoy!'
          : `Abono registrado. Resta ${soles(res.remaining_cents)}.`
      );
      load();
      onDataChanged?.();
    } catch (err: any) {
      toast.error(err?.message || 'No pudimos registrar el abono.');
    } finally {
      setBusy(false);
    }
  };

  const handleRemind = async (item: ReceivableItem) => {
    hapticLight();
    try {
      const res = await v2Api.remindReceivable(item.id);
      if (res.delivered) {
        toast.success(`Recordatorio enviado por WhatsApp a ${item.customer_name}.`);
      } else {
        window.open(res.whatsapp_url, '_blank', 'noopener,noreferrer');
        toast.info('Abriendo WhatsApp con recordatorio listo.');
      }
      load();
    } catch (err: any) {
      toast.error(err?.message || 'No pudimos preparar el recordatorio.');
    }
  };

  const handleCancel = async (item: ReceivableItem) => {
    try {
      await v2Api.cancelReceivable(item.id);
      toast.info('Registro eliminado del cuaderno.');
      load();
    } catch {
      toast.error('No pudimos eliminar el registro.');
    }
  };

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
            aria-label="Cuaderno de Fiado"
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
                  <BookOpenCheck size={18} />
                </span>
                <div>
                  <h3 className="text-base font-black text-[#0b2545] leading-tight">Cuaderno de Fiado</h3>
                  <p className="text-[10.5px] text-[#4a5f7e]">Cobra a tiempo con recordatorio WhatsApp</p>
                </div>
              </div>
              <button
                type="button"
                aria-label="Cerrar fiado"
                onClick={onClose}
                className="w-8 h-8 rounded-full bg-white border border-[#e1e8f8] flex items-center justify-center text-[#4a5f7e] cursor-pointer"
              >
                <X size={16} />
              </button>
            </div>

            {/* Resumen por cobrar */}
            <div className="p-4 rounded-3xl bg-gradient-to-br from-[#00248b] to-[#1a3bb0] text-white flex items-center justify-between gap-3">
              <div>
                <p className="text-[10px] font-bold uppercase tracking-wider text-blue-200">Total por cobrar</p>
                <p className="text-2xl font-black tabular-nums mt-0.5">
                  {soles(data?.summary.total_pending_cents ?? 0)}
                </p>
                <p className="text-[10.5px] text-blue-100 mt-0.5">
                  {data?.summary.open_count ?? 0} pendiente(s)
                  {(data?.summary.overdue_count ?? 0) > 0 ? ` · ${data?.summary.overdue_count} vencido(s)` : ''}
                </p>
              </div>
              <button
                type="button"
                onClick={() => {
                  hapticLight();
                  setShowForm((v) => !v);
                }}
                className="px-3.5 py-2.5 rounded-2xl bg-emerald-500 text-white text-xs font-black inline-flex items-center gap-1 shadow-sm cursor-pointer shrink-0"
              >
                <Plus size={14} /> Anotar
              </button>
            </div>

            {/* Formulario rápido nuevo fiado */}
            {showForm && (
              <form onSubmit={handleCreate} className="p-3.5 rounded-2xl bg-white border border-[#d3dcf2] space-y-2.5">
                <p className="text-xs font-black text-[#0b2545]">Nuevo fiado</p>
                <div className="grid grid-cols-2 gap-2">
                  <input
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                    placeholder="Nombre del cliente *"
                    required
                    className="h-10 px-3 rounded-xl border border-[#d3dcf2] text-xs font-semibold"
                  />
                  <input
                    type="number"
                    step="0.10"
                    min="1"
                    value={amount}
                    onChange={(e) => setAmount(e.target.value)}
                    placeholder="Monto S/ *"
                    required
                    className="h-10 px-3 rounded-xl border border-[#d3dcf2] text-xs font-bold"
                  />
                </div>
                <div className="grid grid-cols-2 gap-2">
                  <input
                    value={phone}
                    onChange={(e) => setPhone(e.target.value.replace(/\D/g, '').slice(0, 9))}
                    placeholder="WhatsApp (9 dígitos)"
                    inputMode="numeric"
                    className="h-10 px-3 rounded-xl border border-[#d3dcf2] text-xs"
                  />
                  <input
                    type="date"
                    value={dueDate}
                    onChange={(e) => setDueDate(e.target.value)}
                    className="h-10 px-3 rounded-xl border border-[#d3dcf2] text-xs"
                  />
                </div>
                <input
                  value={concept}
                  onChange={(e) => setConcept(e.target.value)}
                  placeholder="Detalle (ej. Abarrotes, 2 sacos arroz)"
                  className="w-full h-10 px-3 rounded-xl border border-[#d3dcf2] text-xs"
                />
                <button
                  type="submit"
                  disabled={busy}
                  className="w-full h-10 rounded-xl bg-[#00248b] text-white text-xs font-black cursor-pointer disabled:opacity-60"
                >
                  {busy ? 'Guardando…' : 'Guardar en cuaderno'}
                </button>
              </form>
            )}

            {/* Modal inline de abono */}
            {payingItem && (
              <div className="p-3.5 rounded-2xl bg-emerald-50 border border-emerald-200 space-y-2.5">
                <div className="flex items-center justify-between">
                  <p className="text-xs font-black text-emerald-950">
                    Registrar pago · {payingItem.customer_name}
                  </p>
                  <button type="button" onClick={() => setPayingItem(null)} className="text-emerald-800 cursor-pointer">
                    <X size={14} />
                  </button>
                </div>
                <div className="grid grid-cols-2 gap-2">
                  <input
                    type="number"
                    step="0.10"
                    min="0.10"
                    value={payAmount}
                    onChange={(e) => setPayAmount(e.target.value)}
                    className="h-10 px-3 rounded-xl bg-white border border-emerald-300 text-xs font-black"
                  />
                  <select
                    value={payChannel}
                    onChange={(e) => setPayChannel(e.target.value as 'YAPE' | 'PLIN' | 'CASH' | 'BANK')}
                    className="h-10 px-2.5 rounded-xl bg-white border border-emerald-300 text-xs font-bold"
                  >
                    <option value="YAPE">Yape</option>
                    <option value="PLIN">Plin</option>
                    <option value="CASH">Efectivo</option>
                    <option value="BANK">Transferencia</option>
                  </select>
                </div>
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => void handleConfirmPayment()}
                  className="w-full h-10 rounded-xl bg-emerald-600 text-white text-xs font-black cursor-pointer disabled:opacity-60"
                >
                  {busy ? 'Registrando…' : 'Confirmar pago y sumar a ventas'}
                </button>
              </div>
            )}

            {/* Tabs Pendientes / Cobrados */}
            <div className="grid grid-cols-2 gap-1 p-1 rounded-2xl bg-[#eaf0ff]">
              {(['open', 'paid'] as const).map((t) => (
                <button
                  key={t}
                  type="button"
                  onClick={() => setTab(t)}
                  className={`py-1.5 rounded-xl text-xs font-black cursor-pointer transition ${
                    tab === t ? 'bg-white text-[#00248b] shadow-xs' : 'text-[#4a5f7e]'
                  }`}
                >
                  {t === 'open' ? 'Por cobrar' : 'Cobrados'}
                </button>
              ))}
            </div>

            {/* Lista */}
            <div className="space-y-2">
              {!data || data.items.length === 0 ? (
                <div className="p-6 rounded-2xl bg-white border border-dashed border-[#c5cfe8] text-center text-xs text-[#4a5f7e]">
                  {tab === 'open'
                    ? 'No tienes cuentas por cobrar pendientes.'
                    : 'Aún no hay fiados cobrados registrados.'}
                </div>
              ) : (
                data.items.map((item) => (
                  <div key={item.id} className="p-3.5 rounded-2xl bg-white border border-[#e1e8f8] space-y-2">
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <p className="text-sm font-black text-[#0b2545] truncate">{item.customer_name}</p>
                        <p className="text-[11px] text-[#4a5f7e] truncate">{item.concept}</p>
                        {item.due_date && (
                          <span
                            className={`inline-flex items-center gap-1 mt-1 px-2 py-0.5 rounded-full text-[9.5px] font-black ${
                              item.is_overdue ? 'bg-rose-50 text-rose-700' : 'bg-slate-100 text-slate-600'
                            }`}
                          >
                            <Clock size={10} /> {item.is_overdue ? `Vencido · ${item.due_date}` : `Vence ${item.due_date}`}
                          </span>
                        )}
                      </div>
                      <div className="text-right shrink-0">
                        <p className="text-base font-black text-[#00248b] tabular-nums">
                          {soles(item.status === 'PAID' ? item.total_cents : item.remaining_cents)}
                        </p>
                        {item.paid_cents > 0 && item.status !== 'PAID' && (
                          <p className="text-[10px] font-bold text-emerald-700">Abonó {soles(item.paid_cents)}</p>
                        )}
                      </div>
                    </div>

                    {item.status !== 'PAID' && (
                      <div className="flex items-center gap-1.5 pt-1">
                        <button
                          type="button"
                          onClick={() => {
                            setPayingItem(item);
                            setPayAmount((item.remaining_cents / 100).toFixed(2));
                          }}
                          className="flex-1 py-2 rounded-xl bg-emerald-600 text-white text-[11px] font-black inline-flex items-center justify-center gap-1 cursor-pointer"
                        >
                          <CheckCircle2 size={13} /> Cobrar / Abono
                        </button>
                        <button
                          type="button"
                          onClick={() => void handleRemind(item)}
                          className="flex-1 py-2 rounded-xl bg-[#eff3ff] text-[#00248b] text-[11px] font-black inline-flex items-center justify-center gap-1 cursor-pointer"
                        >
                          <MessageCircle size={13} /> Recordar WA
                        </button>
                        <button
                          type="button"
                          aria-label="Eliminar registro"
                          onClick={() => void handleCancel(item)}
                          className="p-2 rounded-xl bg-rose-50 text-rose-600 cursor-pointer"
                        >
                          <Trash2 size={13} />
                        </button>
                      </div>
                    )}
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
