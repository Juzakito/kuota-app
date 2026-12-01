import React, { useEffect, useState } from 'react';
import { motion, useReducedMotion } from 'framer-motion';
import { AlertTriangle, Check, Flame, Pencil, Target } from 'lucide-react';
import { v2Api, type SalesGoalProgress } from '../api/v2';
import { hapticLight, hapticSuccess } from '../lib/haptics';

interface SalesGoalCardProps {
  onOpenCatalog?: () => void;
}

const soles = (cents: number) =>
  `S/ ${(cents / 100).toLocaleString('es-PE', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

/**
 * Kuota v4.0 · Meta diaria/mensual con racha y alerta automática de stock bajo (<= 3).
 */
export const SalesGoalCard: React.FC<SalesGoalCardProps> = ({ onOpenCatalog }) => {
  const reduced = useReducedMotion();
  const [data, setData] = useState<SalesGoalProgress | null>(null);
  const [editing, setEditing] = useState(false);
  const [dailyInput, setDailyInput] = useState('');
  const [monthlyInput, setMonthlyInput] = useState('');
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    let alive = true;
    v2Api
      .getSalesGoals()
      .then((r) => {
        if (!alive) return;
        setData(r);
        setDailyInput(r.daily_goal_cents > 0 ? String(Math.round(r.daily_goal_cents / 100)) : '');
        setMonthlyInput(r.monthly_goal_cents > 0 ? String(Math.round(r.monthly_goal_cents / 100)) : '');
      })
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, []);

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    try {
      const next = await v2Api.saveSalesGoals({
        daily_goal_cents: Math.max(0, Math.round(Number(dailyInput || 0) * 100)),
        monthly_goal_cents: Math.max(0, Math.round(Number(monthlyInput || 0) * 100))
      });
      setData(next);
      setEditing(false);
      hapticSuccess();
    } catch {
      /* noop */
    } finally {
      setSaving(false);
    }
  };

  if (!data) return null;

  const hasGoal = data.daily_goal_cents > 0 || data.monthly_goal_cents > 0;
  const lowStock = data.low_stock_products || [];

  return (
    <div className="space-y-2">
      {/* Meta diaria / mensual */}
      <div className="p-3.5 rounded-2xl bg-white border border-[#e1e8f8] shadow-xs space-y-2">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2 min-w-0">
            <span className="w-7 h-7 rounded-xl bg-[#eff3ff] text-[#00248b] flex items-center justify-center shrink-0">
              <Target size={14} />
            </span>
            <div className="min-w-0">
              <p className="text-xs font-black text-[#0b2545] leading-tight">
                {data.daily_goal_cents > 0 ? 'Meta de hoy' : 'Fija tu meta de ventas'}
              </p>
              {data.daily_goal_cents > 0 ? (
                <p className="text-[10px] text-[#4a5f7e]">
                  {soles(data.today_cents)} de {soles(data.daily_goal_cents)} ({data.daily_pct}%)
                </p>
              ) : (
                <p className="text-[10px] text-[#4a5f7e]">Mide tu avance diario y construye tu racha</p>
              )}
            </div>
          </div>
          <div className="flex items-center gap-1.5 shrink-0">
            {data.streak_days > 0 && (
              <span className="inline-flex items-center gap-0.5 px-2 py-0.5 rounded-full bg-amber-50 border border-amber-200 text-amber-800 text-[10px] font-black">
                <Flame size={11} /> {data.streak_days}d
              </span>
            )}
            <button
              type="button"
              onClick={() => {
                hapticLight();
                setEditing((v) => !v);
              }}
              className="px-2.5 py-1 rounded-xl bg-[#eff3ff] text-[#00248b] text-[10px] font-black inline-flex items-center gap-1 cursor-pointer"
            >
              <Pencil size={10} /> {hasGoal ? 'Editar' : 'Definir'}
            </button>
          </div>
        </div>

        {data.daily_goal_cents > 0 && (
          <div className="h-2 rounded-full bg-[#eef2ff] overflow-hidden">
            <motion.div
              initial={reduced ? false : { width: 0 }}
              animate={{ width: `${Math.min(100, Math.max(4, data.daily_pct))}%` }}
              transition={{ type: 'spring', stiffness: 200, damping: 24 }}
              className={`h-full rounded-full ${
                data.daily_achieved ? 'bg-emerald-500' : 'bg-gradient-to-r from-[#00248b] to-[#254bdb]'
              }`}
            />
          </div>
        )}

        {data.monthly_goal_cents > 0 && (
          <div className="flex items-center justify-between text-[10px] text-[#4a5f7e] pt-0.5">
            <span>Meta mes: {soles(data.month_cents)} / {soles(data.monthly_goal_cents)}</span>
            <strong className="text-[#00248b]">{data.monthly_pct}%</strong>
          </div>
        )}

        {editing && (
          <form onSubmit={handleSave} className="pt-2 border-t border-[#eef2fb] grid grid-cols-2 gap-2">
            <div>
              <label className="text-[9.5px] font-bold text-[#4a5f7e]">Meta diaria (S/)</label>
              <input
                type="number"
                min="0"
                step="10"
                value={dailyInput}
                onChange={(e) => setDailyInput(e.target.value)}
                placeholder="Ej. 500"
                className="w-full h-9 mt-0.5 px-2.5 rounded-xl border border-[#d3dcf2] text-xs font-bold"
              />
            </div>
            <div>
              <label className="text-[9.5px] font-bold text-[#4a5f7e]">Meta mensual (S/)</label>
              <input
                type="number"
                min="0"
                step="100"
                value={monthlyInput}
                onChange={(e) => setMonthlyInput(e.target.value)}
                placeholder="Ej. 15000"
                className="w-full h-9 mt-0.5 px-2.5 rounded-xl border border-[#d3dcf2] text-xs font-bold"
              />
            </div>
            <button
              type="submit"
              disabled={saving}
              className="col-span-2 h-9 rounded-xl bg-[#00248b] text-white text-xs font-black inline-flex items-center justify-center gap-1 cursor-pointer disabled:opacity-60"
            >
              <Check size={13} /> {saving ? 'Guardando…' : 'Guardar meta'}
            </button>
          </form>
        )}
      </div>

      {/* Alerta de stock bajo (<= 3 unidades) */}
      {lowStock.length > 0 && (
        <button
          type="button"
          onClick={onOpenCatalog}
          className="w-full p-3 rounded-2xl bg-amber-50 border border-amber-200 flex items-center justify-between gap-2 text-left cursor-pointer"
        >
          <div className="flex items-center gap-2 min-w-0">
            <AlertTriangle size={15} className="text-amber-700 shrink-0" />
            <div className="min-w-0">
              <p className="text-[11px] font-black text-amber-950">
                Stock bajo ({lowStock.length} {lowStock.length === 1 ? 'producto' : 'productos'})
              </p>
              <p className="text-[10px] text-amber-800 truncate">
                {lowStock
                  .slice(0, 3)
                  .map((p) => `${p.name} (${p.stock})`)
                  .join(' · ')}
              </p>
            </div>
          </div>
          <span className="text-[10px] font-black text-amber-900 shrink-0">Reponer →</span>
        </button>
      )}
    </div>
  );
};
