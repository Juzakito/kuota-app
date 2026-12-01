import React, { useCallback, useEffect, useRef, useState } from 'react';
import { AnimatePresence, motion, useReducedMotion } from 'framer-motion';
import { Plus, Receipt, Trash2, X } from 'lucide-react';
import { v2Api, type ExpensesResponse } from '../api/v2';
import { useToast } from './toast-context';
import { useDialog } from '../hooks/useDialog';
import { hapticLight, hapticSuccess } from '../lib/haptics';

interface ExpensesSheetProps {
  open: boolean;
  onClose: () => void;
  onChanged?: () => void;
}

const soles = (cents: number) =>
  `S/ ${(cents / 100).toLocaleString('es-PE', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

const CATEGORIES = [
  { id: 'MERCADERIA', label: 'Mercadería' },
  { id: 'PROVEEDOR', label: 'Proveedor' },
  { id: 'SERVICIOS', label: 'Luz/Agua' },
  { id: 'PERSONAL', label: 'Personal' },
  { id: 'ALQUILER', label: 'Alquiler' },
  { id: 'OTROS', label: 'Otros' }
] as const;

const CHANNELS = [
  { id: 'CASH', label: 'Efectivo' },
  { id: 'YAPE', label: 'Yape' },
  { id: 'PLIN', label: 'Plin' },
  { id: 'BANK', label: 'Banco' }
] as const;

export const ExpensesSheet: React.FC<ExpensesSheetProps> = ({ open, onClose, onChanged }) => {
  const toast = useToast();
  const reduced = useReducedMotion();
  const sheetRef = useRef<HTMLDivElement>(null);
  useDialog(sheetRef, onClose, { enabled: open });

  const [period, setPeriod] = useState<'today' | 'week' | 'month'>('today');
  const [data, setData] = useState<ExpensesResponse | null>(null);
  const [category, setCategory] = useState<(typeof CATEGORIES)[number]['id']>('MERCADERIA');
  const [channel, setChannel] = useState<(typeof CHANNELS)[number]['id']>('CASH');
  const [description, setDescription] = useState('');
  const [amount, setAmount] = useState('');
  const [saving, setSaving] = useState(false);

  const load = useCallback(() => {
    v2Api
      .getExpenses(period)
      .then(setData)
      .catch(() => toast.error('No pudimos cargar tus gastos.'));
  }, [period, toast]);

  useEffect(() => {
    if (!open) return;
    load();
  }, [open, load]);

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    const cents = Math.round(Number(amount.replace(',', '.')) * 100);
    if (description.trim().length < 2 || !Number.isFinite(cents) || cents < 10) {
      toast.error('Ingresa descripción y monto del gasto.');
      return;
    }
    setSaving(true);
    try {
      await v2Api.createExpense({
        category,
        description: description.trim(),
        amount_cents: cents,
        channel
      });
      setDescription('');
      setAmount('');
      hapticSuccess();
      toast.success('Gasto registrado y descontado de tu utilidad neta.');
      load();
      onChanged?.();
    } catch (err: any) {
      toast.error(err?.message || 'No pudimos guardar el gasto.');
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = async (id: string) => {
    hapticLight();
    try {
      await v2Api.deleteExpense(id);
      load();
      onChanged?.();
      toast.info('Gasto eliminado.');
    } catch {
      toast.error('No pudimos eliminar el gasto.');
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
            aria-label="Gastos del negocio"
            initial={reduced ? false : { y: '100%' }}
            animate={{ y: 0 }}
            exit={reduced ? undefined : { y: '100%' }}
            transition={{ type: 'spring', stiffness: 400, damping: 34 }}
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-md max-h-[90dvh] overflow-y-auto bg-[#f9f9ff] rounded-t-3xl p-5 pb-7 space-y-3.5"
          >
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <span className="w-9 h-9 rounded-2xl bg-rose-600 text-white flex items-center justify-center shrink-0">
                  <Receipt size={18} />
                </span>
                <div>
                  <h3 className="text-base font-black text-[#0b2545] leading-tight">Gastos del día</h3>
                  <p className="text-[10.5px] text-[#4a5f7e]">Calcula tu ganancia real en Cierre de Caja</p>
                </div>
              </div>
              <button
                type="button"
                aria-label="Cerrar gastos"
                onClick={onClose}
                className="w-8 h-8 rounded-full bg-white border border-[#e1e8f8] flex items-center justify-center text-[#4a5f7e] cursor-pointer"
              >
                <X size={16} />
              </button>
            </div>

            {/* Formulario ultrarrápido */}
            <form onSubmit={handleSave} className="p-3.5 rounded-2xl bg-white border border-[#e1e8f8] space-y-2.5">
              <div className="flex flex-wrap gap-1.5">
                {CATEGORIES.map((c) => (
                  <button
                    key={c.id}
                    type="button"
                    onClick={() => setCategory(c.id)}
                    className={`px-2.5 py-1 rounded-full text-[10.5px] font-black cursor-pointer transition ${
                      category === c.id ? 'bg-[#00248b] text-white' : 'bg-[#eff3ff] text-[#4a5f7e]'
                    }`}
                  >
                    {c.label}
                  </button>
                ))}
              </div>
              <div className="grid grid-cols-3 gap-2">
                <input
                  value={description}
                  onChange={(e) => setDescription(e.target.value)}
                  placeholder="Ej. Panadero, bolsas…"
                  required
                  className="col-span-2 h-10 px-3 rounded-xl border border-[#d3dcf2] text-xs font-semibold"
                />
                <input
                  type="number"
                  step="0.10"
                  min="0.10"
                  value={amount}
                  onChange={(e) => setAmount(e.target.value)}
                  placeholder="S/ 0.00"
                  required
                  className="h-10 px-3 rounded-xl border border-[#d3dcf2] text-xs font-black"
                />
              </div>
              <div className="flex items-center justify-between gap-2">
                <div className="flex gap-1">
                  {CHANNELS.map((ch) => (
                    <button
                      key={ch.id}
                      type="button"
                      onClick={() => setChannel(ch.id)}
                      className={`px-2 py-1 rounded-lg text-[10px] font-bold cursor-pointer ${
                        channel === ch.id ? 'bg-slate-800 text-white' : 'bg-slate-100 text-slate-600'
                      }`}
                    >
                      {ch.label}
                    </button>
                  ))}
                </div>
                <button
                  type="submit"
                  disabled={saving}
                  className="px-4 py-2 rounded-xl bg-rose-600 text-white text-xs font-black inline-flex items-center gap-1 cursor-pointer disabled:opacity-60"
                >
                  <Plus size={13} /> {saving ? '…' : 'Anotar'}
                </button>
              </div>
            </form>

            {/* Total y periodo */}
            <div className="flex items-center justify-between gap-2 px-1">
              <div>
                <p className="text-[10px] font-black uppercase text-[#4a5f7e]">Total gastos</p>
                <p className="text-lg font-black text-rose-700 tabular-nums">{soles(data?.total_cents ?? 0)}</p>
              </div>
              <div className="flex gap-1 p-1 rounded-xl bg-[#eaf0ff]">
                {(['today', 'week', 'month'] as const).map((p) => (
                  <button
                    key={p}
                    type="button"
                    onClick={() => setPeriod(p)}
                    className={`px-2.5 py-1 rounded-lg text-[10.5px] font-black cursor-pointer ${
                      period === p ? 'bg-white text-[#00248b]' : 'text-[#4a5f7e]'
                    }`}
                  >
                    {p === 'today' ? 'Hoy' : p === 'week' ? '7 días' : 'Mes'}
                  </button>
                ))}
              </div>
            </div>

            {/* Lista de gastos */}
            <div className="space-y-1.5">
              {!data || data.items.length === 0 ? (
                <div className="p-5 rounded-2xl bg-white border border-dashed border-[#c5cfe8] text-center text-xs text-[#4a5f7e]">
                  Sin gastos registrados en este periodo.
                </div>
              ) : (
                data.items.map((g) => (
                  <div
                    key={g.id}
                    className="p-3 rounded-2xl bg-white border border-[#e1e8f8] flex items-center justify-between gap-2"
                  >
                    <div className="min-w-0">
                      <p className="text-xs font-black text-[#0b2545] truncate">{g.description}</p>
                      <p className="text-[10px] text-[#4a5f7e]">
                        {g.category} · {g.channel === 'CASH' ? 'Efectivo' : g.channel}
                      </p>
                    </div>
                    <div className="flex items-center gap-2 shrink-0">
                      <span className="text-sm font-black text-rose-700 tabular-nums">-{soles(g.amount_cents)}</span>
                      <button
                        type="button"
                        aria-label="Eliminar gasto"
                        onClick={() => void handleDelete(g.id)}
                        className="p-1.5 rounded-lg bg-rose-50 text-rose-600 cursor-pointer"
                      >
                        <Trash2 size={12} />
                      </button>
                    </div>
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
