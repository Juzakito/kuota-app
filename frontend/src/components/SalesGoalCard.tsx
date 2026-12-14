import React, { useEffect, useState } from 'react';
import { m, useReducedMotion } from 'framer-motion';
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
    <div className="space-y-3">
      {/* Meta diaria / mensual — DESIGN.md tarjeta estándar limpia sin subtexto ruidoso */}
      <div className="px-4 py-3.5 rounded-[24px] kuota-card space-y-2.5">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-3 min-w-0">
            <span className="w-10 h-10 rounded-full bg-[#E6EDFD] text-[#1A3BB0] flex items-center justify-center shrink-0">
              <Target size={18} strokeWidth={1.9} />
            </span>
            <div className="min-w-0">
              <p className="font-display font-semibold text-[15px] text-[#0B2545] leading-snug truncate">
                {data.daily_goal_cents > 0 ? 'Meta de hoy' : 'Meta de ventas'}
              </p>
              {data.daily_goal_cents > 0 && (
                <p className="text-xs text-[#4A5F7E] tabular-nums">
                  {soles(data.today_cents)} de {soles(data.daily_goal_cents)} · {data.daily_pct}%
                </p>
              )}
            </div>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            {data.streak_days > 0 && (
              <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-[#E6EDFD] text-[#0B2545] text-xs font-semibold">
                <Flame size={12} className="text-[#1A3BB0]" /> {data.streak_days}d
              </span>
            )}
            <button
              type="button"
              onClick={() => {
                hapticLight();
                setEditing((v) => !v);
              }}
              className="h-9 px-3.5 rounded-full bg-[#E6EDFD] hover:bg-[#AFC5F6]/50 text-[#0B2545] text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
            >
              <Pencil size={12} /> {hasGoal ? 'Editar' : 'Definir'}
            </button>
          </div>
        </div>

        {data.daily_goal_cents > 0 && (
          <div className="h-2 rounded-full bg-[#AFC5F6]/45 overflow-hidden">
            <m.div
              initial={reduced ? false : { width: 0 }}
              animate={{ width: `${Math.min(100, Math.max(4, data.daily_pct))}%` }}
              transition={{ type: 'spring', stiffness: 200, damping: 24 }}
              className="h-full rounded-full bg-[#1A3BB0]"
            />
          </div>
        )}

        {data.monthly_goal_cents > 0 && (
          <div className="flex items-center justify-between text-xs text-[#4A5F7E] tabular-nums pt-0.5">
            <span>Mes: {soles(data.month_cents)} / {soles(data.monthly_goal_cents)}</span>
            <strong className="text-[#1A3BB0] font-semibold">{data.monthly_pct}%</strong>
          </div>
        )}

        {editing && (
          <form onSubmit={handleSave} className="pt-3 border-t border-[#E6EDFD] grid grid-cols-2 gap-2.5">
            <div>
              <label className="text-xs font-semibold text-[#4A5F7E] font-display">Meta diaria (S/)</label>
              <input
                type="number"
                min="0"
                step="10"
                value={dailyInput}
                onChange={(e) => setDailyInput(e.target.value)}
                placeholder="500"
                className="w-full h-11 mt-1 px-3 rounded-[16px] border border-[#AFC5F6] text-sm font-medium text-[#0B2545]"
              />
            </div>
            <div>
              <label className="text-xs font-semibold text-[#4A5F7E] font-display">Meta mensual (S/)</label>
              <input
                type="number"
                min="0"
                step="100"
                value={monthlyInput}
                onChange={(e) => setMonthlyInput(e.target.value)}
                placeholder="15000"
                className="w-full h-11 mt-1 px-3 rounded-[16px] border border-[#AFC5F6] text-sm font-medium text-[#0B2545]"
              />
            </div>
            <button
              type="submit"
              disabled={saving}
              className="col-span-2 h-11 rounded-full bg-[#1A3BB0] text-[#FFFEFF] text-sm font-semibold inline-flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-60"
            >
              <Check size={15} /> {saving ? 'Guardando…' : 'Guardar meta'}
            </button>
          </form>
        )}
      </div>

      {/* Alerta de stock bajo (<= 3 unidades) */}
      {lowStock.length > 0 && (
        <button
          type="button"
          onClick={onOpenCatalog}
          className="w-full px-4 py-3 rounded-[24px] kuota-card-soft flex items-center justify-between gap-2 text-left cursor-pointer"
        >
          <div className="flex items-center gap-2.5 min-w-0">
            <AlertTriangle size={16} className="text-[#0B2545] shrink-0" />
            <div className="min-w-0">
              <p className="font-display text-xs font-semibold text-[#0B2545]">
                Stock bajo · {lowStock.length} {lowStock.length === 1 ? 'producto' : 'productos'}
              </p>
              <p className="text-xs text-[#4A5F7E] truncate">
                {lowStock
                  .slice(0, 3)
                  .map((p) => `${p.name} (${p.stock})`)
                  .join(' · ')}
              </p>
            </div>
          </div>
          <span className="font-display text-xs font-semibold text-[#1A3BB0] shrink-0">Studio ↗</span>
        </button>
      )}
    </div>
  );
};
