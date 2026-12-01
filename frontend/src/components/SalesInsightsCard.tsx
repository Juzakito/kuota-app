import React, { useEffect, useState } from 'react';
import { motion, useReducedMotion } from 'framer-motion';
import { MessageCircle, TrendingUp, Users } from 'lucide-react';
import { getMerchantId } from '../api/client';
import { v2Api, type SalesInsightsResponse } from '../api/v2';
import { readSwr, writeSwr } from '../lib/swrCache';
import { hapticLight } from '../lib/haptics';

const soles = (cents: number) =>
  `S/ ${(cents / 100).toLocaleString('es-PE', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

const shortSoles = (cents: number) => {
  const n = cents / 100;
  return n >= 1000 ? `S/${(n / 1000).toFixed(1)}k` : `S/${Math.round(n)}`;
};

export const SalesInsightsCard: React.FC = () => {
  const reduced = useReducedMotion();
  const scope = getMerchantId() || 'anon';
  const [data, setData] = useState<SalesInsightsResponse | null>(() => readSwr<SalesInsightsResponse>('sales_insights_7d', scope));
  const [selectedIdx, setSelectedIdx] = useState<number>(6);

  useEffect(() => {
    let alive = true;
    const sc = getMerchantId() || 'anon';
    v2Api
      .getSalesInsights(7)
      .then((res) => {
        if (!alive) return;
        setData(res);
        writeSwr('sales_insights_7d', res, sc);
      })
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, []);

  if (!data) return null;

  const maxCents = Math.max(100, ...data.days.map((d) => d.total_cents));
  const activeDay = data.days[selectedIdx] ?? data.days[data.days.length - 1];

  return (
    <div className="space-y-3">
      {/* Gráfica de tendencia 7 días */}
      <section className="p-4 rounded-3xl bg-white border border-[#e1e8f8] shadow-xs space-y-3">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-1.5">
            <TrendingUp size={15} className="text-[#1a3bb0]" />
            <h2 className="text-xs font-black text-[#0b2545]">Últimos 7 días</h2>
          </div>
          {activeDay && (
            <span className="text-[11px] font-black text-[#1a3bb0] tabular-nums">
              {activeDay.label}: {soles(activeDay.total_cents)} ({activeDay.count})
            </span>
          )}
        </div>

        <div className="grid grid-cols-7 gap-1.5 items-end h-24 pt-3">
          {data.days.map((d, idx) => {
            const ratio = d.total_cents > 0 ? Math.max(0.14, d.total_cents / maxCents) : 0.06;
            const isSelected = idx === selectedIdx;
            return (
              <button
                key={d.date}
                type="button"
                onClick={() => {
                  hapticLight();
                  setSelectedIdx(idx);
                }}
                className="flex flex-col items-center gap-1 h-full justify-end cursor-pointer group"
                aria-label={`${d.label}: ${soles(d.total_cents)}`}
              >
                <span className="text-[8.5px] font-bold text-[#4a5f7e] tabular-nums h-3 leading-none">
                  {d.total_cents > 0 && isSelected ? shortSoles(d.total_cents) : ''}
                </span>
                <div className="w-full flex-1 flex items-end justify-center px-0.5">
                  <motion.div
                    initial={reduced ? false : { scaleY: 0 }}
                    animate={{ scaleY: 1 }}
                    transition={{ type: 'spring', stiffness: 260, damping: 24, delay: idx * 0.03 }}
                    style={{ height: `${Math.round(ratio * 100)}%` }}
                    className={`w-full rounded-t-lg origin-bottom transition-colors ${
                      isSelected
                        ? 'bg-gradient-to-t from-[#00248b] to-[#1a3bb0]'
                        : d.is_today
                          ? 'bg-[#b6ccfd]'
                          : d.total_cents > 0
                            ? 'bg-[#dce6ff] group-hover:bg-[#b6ccfd]'
                            : 'bg-[#eef2fb]'
                    }`}
                  />
                </div>
                <span className={`text-[9.5px] font-bold ${isSelected ? 'text-[#00248b]' : 'text-[#4a5f7e]'}`}>
                  {d.label}
                </span>
              </button>
            );
          })}
        </div>

        <div className="flex items-center justify-between pt-2 border-t border-[#eef2fb] text-[10.5px] text-[#4a5f7e]">
          <span>
            Semana: <strong className="text-[#0b2545] tabular-nums">{soles(data.week_total_cents)}</strong> ({data.week_count})
          </span>
          {data.best_day && (
            <span>
              Mejor día: <strong className="text-emerald-700">{data.best_day.label}</strong>
            </span>
          )}
        </div>
      </section>

      {/* Clientes frecuentes automáticos */}
      {data.top_customers.length > 0 && (
        <section className="p-4 rounded-3xl bg-white border border-[#e1e8f8] shadow-xs space-y-2.5">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-1.5">
              <Users size={15} className="text-emerald-700" />
              <h2 className="text-xs font-black text-[#0b2545]">Clientes frecuentes</h2>
            </div>
            <span className="text-[10px] font-bold text-[#4a5f7e]">Últimos 60 días</span>
          </div>
          <div className="space-y-1.5">
            {data.top_customers.slice(0, 5).map((c) => {
              const initials = c.name
                .split(' ')
                .slice(0, 2)
                .map((p) => p[0]?.toUpperCase() || '')
                .join('');
              const promoText = encodeURIComponent(
                `¡Hola ${c.name.split(' ')[0]}! Gracias por elegirnos siempre 🙌 Tenemos novedades y promos especiales para ti hoy.`
              );
              return (
                <div
                  key={c.name}
                  className="p-2.5 rounded-2xl bg-[#f7f9ff] border border-[#e7eefe] flex items-center justify-between gap-2"
                >
                  <div className="flex items-center gap-2.5 min-w-0">
                    <span className="w-8 h-8 rounded-full bg-[#d8e2ff] text-[#00248b] text-[11px] font-black flex items-center justify-center shrink-0">
                      {initials || 'CL'}
                    </span>
                    <div className="min-w-0">
                      <p className="text-xs font-bold text-[#0b2545] truncate">{c.name}</p>
                      <p className="text-[10px] text-[#4a5f7e]">
                        {c.visits} {c.visits === 1 ? 'compra' : 'compras'} · {c.favorite_channel}
                      </p>
                    </div>
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    <span className="text-xs font-black text-[#00248b] tabular-nums">{soles(c.total_cents)}</span>
                    <a
                      href={`https://wa.me/?text=${promoText}`}
                      target="_blank"
                      rel="noopener noreferrer"
                      title={`Enviar agradecimiento a ${c.name}`}
                      className="w-7 h-7 rounded-full bg-emerald-100 text-emerald-700 flex items-center justify-center"
                    >
                      <MessageCircle size={13} />
                    </a>
                  </div>
                </div>
              );
            })}
          </div>
        </section>
      )}
    </div>
  );
};
