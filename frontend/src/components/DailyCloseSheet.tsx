import React, { useEffect, useRef, useState } from 'react';
import { Capacitor } from '@capacitor/core';
import { m, AnimatePresence, useReducedMotion } from 'framer-motion';
import { BellRing, Clock, MessageCircle, Plus, Printer, Receipt, Sparkles, TrendingDown, TrendingUp, X } from 'lucide-react';
import { v2Api, type DailyCloseReport } from '../api/v2';
import { hapticLight } from '../lib/haptics';
import { buildDailyCloseTicket58mmHtml } from '../lib/receiptCanvas';
import { exportOrShareTextFile } from '../plugins/kuotaFiles';
import { AnimatedAmount } from './AnimatedAmount';
import { useToast } from './toast-context';
import { useDialog } from '../hooks/useDialog';

interface DailyCloseSheetProps {
  open: boolean;
  onClose: () => void;
  onOpenExpenses?: () => void;
}

const soles = (cents: number) =>
  `S/ ${(cents / 100).toLocaleString('es-PE', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

const HOUR_OPTIONS = [18, 19, 20, 21, 22, 23];

export const DailyCloseSheet: React.FC<DailyCloseSheetProps> = ({ open, onClose, onOpenExpenses }) => {
  const toast = useToast();
  const reduced = useReducedMotion();
  const sheetRef = useRef<HTMLDivElement>(null);
  useDialog(sheetRef, onClose, { enabled: open });

  const [report, setReport] = useState<DailyCloseReport | null>(null);
  const [saving, setSaving] = useState(false);
  const [sending, setSending] = useState(false);

  useEffect(() => {
    if (!open) return;
    let alive = true;
    v2Api
      .getDailyClose()
      .then((r) => {
        if (alive) setReport(r);
      })
      .catch(() => {
        if (alive) toast.error('No pudimos cargar el cierre de caja.');
      });
    return () => {
      alive = false;
    };
  }, [open, toast]);

  const updateSettings = async (patch: { enabled?: boolean; close_hour?: number; send_whatsapp?: boolean }) => {
    if (!report) return;
    setSaving(true);
    try {
      const res = await v2Api.saveDailyCloseSettings(patch);
      setReport({ ...report, settings: res.settings });
      toast.success('Horario de cierre actualizado.');
    } catch {
      toast.error('No pudimos guardar el ajuste.');
    } finally {
      setSaving(false);
    }
  };

  const handleSendNow = async () => {
    setSending(true);
    try {
      const res = await v2Api.sendDailyCloseNow();
      setReport(res.report);
      toast.success(
        res.whatsapp_delivered
          ? 'Cierre enviado a tu WhatsApp y notificaciones.'
          : 'Cierre de caja enviado a tus notificaciones.'
      );
    } catch {
      toast.error('No pudimos enviar el cierre.');
    } finally {
      setSending(false);
    }
  };

  const handlePrintDailyCloseTicket = async () => {
    if (!report) return;
    try {
      hapticLight();
      const html = buildDailyCloseTicket58mmHtml({
        businessName: report.business_name || 'Mi negocio Kuota',
        dateLabel: report.date,
        totalCents: report.total_cents,
        count: report.count,
        avgTicketCents: report.avg_ticket_cents,
        expensesCents: report.expenses_cents ?? 0,
        expensesCount: report.expenses_count ?? 0,
        netProfitCents: report.net_profit_cents ?? report.total_cents,
        channels: channelBars.map((c) => ({ label: c.label, count: c.count, cents: c.cents })),
        topConcept: report.top_concept
      });
      if (Capacitor.isNativePlatform()) {
        await exportOrShareTextFile({
          filename: `corte-z-${report.date}.html`,
          content: html,
          mimeType: 'text/html',
          title: 'Imprimir Corte Z 58mm'
        });
        toast.success('Ticket Corte Z 58mm listo para imprimir o compartir.');
        return;
      }
      const w = window.open('', '_blank', 'width=340,height=640');
      if (w) {
        w.document.open();
        w.document.write(html);
        w.document.close();
        w.focus();
        window.setTimeout(() => w.print(), 250);
      } else {
        await exportOrShareTextFile({
          filename: `corte-z-${report.date}.html`,
          content: html,
          mimeType: 'text/html',
          title: 'Corte Z 58mm'
        });
      }
    } catch {
      toast.error('No pudimos preparar el ticket térmico de cierre.');
    }
  };

  const channelBars = report
    ? [
        { key: 'yape', label: 'Yape', color: 'bg-purple-600', ...report.channels.yape },
        { key: 'plin', label: 'Plin', color: 'bg-cyan-600', ...report.channels.plin },
        { key: 'pos', label: 'Kuota POS', color: 'bg-[#1a3bb0]', ...report.channels.pos },
        { key: 'agent', label: 'Agente WA', color: 'bg-emerald-600', ...report.channels.agent },
        { key: 'store', label: 'Tienda online', color: 'bg-indigo-600', ...report.channels.store },
        { key: 'bank', label: 'Banco', color: 'bg-slate-600', ...report.channels.bank }
      ].filter((c) => c.count > 0)
    : [];

  return (
    <AnimatePresence>
      {open && (
        <m.div
          initial={reduced ? false : { opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={reduced ? undefined : { opacity: 0 }}
          transition={{ duration: 0.16 }}
          className="fixed inset-0 z-50 bg-black/50 flex items-end justify-center"
          onClick={onClose}
        >
          <m.div
            ref={sheetRef}
            role="dialog"
            aria-modal="true"
            aria-label="Cierre de caja diario"
            initial={reduced ? false : { y: '100%' }}
            animate={{ y: 0 }}
            exit={reduced ? undefined : { y: '100%' }}
            transition={{ type: 'spring', stiffness: 400, damping: 34 }}
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-md max-h-[88dvh] overflow-y-auto bg-white rounded-t-3xl p-5 pb-7 space-y-4"
          >
            <div className="flex items-center justify-between gap-2">
              <div>
                <h3 className="text-base font-black text-[#0b2545]">Cierre de caja de hoy</h3>
                <p className="text-[11px] text-[#4a5f7e]">{report?.date || 'Resumen automático · Hora Lima'}</p>
              </div>
              <button
                type="button"
                aria-label="Cerrar"
                onClick={onClose}
                className="w-8 h-8 rounded-full bg-[#eff3ff] flex items-center justify-center text-[#4a5f7e] cursor-pointer"
              >
                <X size={16} />
              </button>
            </div>

            {!report ? (
              <div className="py-10 flex flex-col items-center gap-2 text-xs text-[#4a5f7e]">
                <div className="w-7 h-7 border-[3px] border-[#1a3bb0] border-t-transparent rounded-full motion-safe:animate-spin" />
                Calculando tus ventas del día…
              </div>
            ) : (
              <>
                {/* Hero Total + vs ayer */}
                <div className="p-4 rounded-3xl bg-gradient-to-br from-[#00248b] to-[#1a3bb0] text-white space-y-2.5 shadow-md">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[10px] font-black uppercase tracking-wider text-blue-200">
                      Total validado hoy
                    </span>
                    {report.delta_pct !== null && (
                      <span
                        className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-black ${
                          report.delta_pct >= 0 ? 'bg-emerald-400/20 text-emerald-200' : 'bg-amber-400/20 text-amber-200'
                        }`}
                      >
                        {report.delta_pct >= 0 ? <TrendingUp size={11} /> : <TrendingDown size={11} />}
                        {report.delta_pct >= 0 ? `+${report.delta_pct}%` : `${report.delta_pct}%`} vs ayer
                      </span>
                    )}
                  </div>
                  <div className="text-3xl font-black tracking-tight">
                    <AnimatedAmount cents={report.total_cents} />
                  </div>
                  <div className="flex items-center justify-between text-[11px] text-blue-100 pt-1 border-t border-white/15">
                    <span>{report.count} {report.count === 1 ? 'venta' : 'ventas'}</span>
                    <span>Ticket prom.: {soles(report.avg_ticket_cents)}</span>
                  </div>
                </div>

                {/* v3.9 · Utilidad neta real del día (Ingresos - Gastos) */}
                <div className="p-3.5 rounded-2xl bg-white border border-[#e1e8f8] flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2.5 min-w-0">
                    <span className="w-8 h-8 rounded-xl bg-rose-50 text-rose-600 flex items-center justify-center shrink-0">
                      <Receipt size={15} />
                    </span>
                    <div className="min-w-0">
                      <p className="text-[10.5px] font-bold text-[#4a5f7e]">
                        Gastos hoy ({report.expenses_count ?? 0}):{' '}
                        <span className="text-rose-700 font-black">-{soles(report.expenses_cents ?? 0)}</span>
                      </p>
                      <p className="text-xs font-black text-[#0b2545]">
                        Utilidad neta:{' '}
                        <span
                          className={
                            (report.net_profit_cents ?? report.total_cents) >= 0 ? 'text-emerald-700' : 'text-rose-700'
                          }
                        >
                          {soles(report.net_profit_cents ?? report.total_cents)}
                        </span>
                      </p>
                    </div>
                  </div>
                  {onOpenExpenses && (
                    <button
                      type="button"
                      onClick={() => {
                        onClose();
                        onOpenExpenses();
                      }}
                      className="px-2.5 py-1.5 rounded-xl bg-rose-50 text-rose-700 text-[10.5px] font-black inline-flex items-center gap-1 shrink-0 cursor-pointer"
                    >
                      <Plus size={12} /> Gasto
                    </button>
                  )}
                </div>

                {/* Desglose por canal */}
                {channelBars.length > 0 ? (
                  <div className="p-3.5 rounded-2xl bg-[#f7f9ff] border border-[#e1e8f8] space-y-2.5">
                    <p className="text-[10px] font-black uppercase tracking-wider text-[#4a5f7e]">Desglose por canal</p>
                    {channelBars.map((c) => {
                      const pct = report.total_cents > 0 ? Math.max(6, Math.round((c.cents / report.total_cents) * 100)) : 0;
                      return (
                        <div key={c.key} className="space-y-1">
                          <div className="flex items-center justify-between text-xs">
                            <span className="font-bold text-[#0b2545]">
                              {c.label} <span className="text-[10px] text-[#4a5f7e]">({c.count})</span>
                            </span>
                            <span className="font-black text-[#0b2545] tabular-nums">{soles(c.cents)}</span>
                          </div>
                          <div className="h-1.5 rounded-full bg-white overflow-hidden">
                            <m.div
                              initial={reduced ? false : { scaleX: 0 }}
                              animate={{ scaleX: pct / 100 }}
                              transition={{ type: 'spring', stiffness: 220, damping: 24 }}
                              className={`h-full rounded-full origin-left ${c.color}`}
                            />
                          </div>
                        </div>
                      );
                    })}
                  </div>
                ) : (
                  <div className="p-4 rounded-2xl bg-[#f7f9ff] border border-dashed border-[#c5cfe8] text-center text-xs text-[#4a5f7e]">
                    Aún no hay ventas registradas hoy. Cada Yape, Plin o POS validado se suma aquí automáticamente.
                  </div>
                )}

                {report.top_concept && (
                  <div className="p-3 rounded-2xl bg-emerald-50 border border-emerald-200 flex items-center justify-between gap-2 text-xs">
                    <span className="inline-flex items-center gap-1.5 font-bold text-emerald-900 truncate">
                      <Sparkles size={14} className="shrink-0" /> Más vendido: {report.top_concept.label}
                    </span>
                    <strong className="text-emerald-800 shrink-0 tabular-nums">{soles(report.top_concept.cents)}</strong>
                  </div>
                )}

                {/* Configuración automática nocturna */}
                <div className="p-3.5 rounded-2xl bg-[#eff3ff] space-y-2.5">
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2 min-w-0">
                      <Clock size={15} className="text-[#1a3bb0] shrink-0" />
                      <div className="min-w-0">
                        <p className="text-xs font-black text-[#0b2545]">Resumen automático nocturno</p>
                        <p className="text-[10px] text-[#4a5f7e]">Llega como alerta con sonido y WhatsApp</p>
                      </div>
                    </div>
                    <button
                      type="button"
                      role="switch"
                      disabled={saving}
                      aria-checked={report.settings.enabled}
                      onClick={() => void updateSettings({ enabled: !report.settings.enabled })}
                      className={`relative inline-flex h-6 w-11 shrink-0 cursor-pointer rounded-full p-0.5 transition-colors ${
                        report.settings.enabled ? 'bg-[#1a3bb0]' : 'bg-slate-300'
                      }`}
                    >
                      <span
                        className={`inline-block h-5 w-5 rounded-full bg-white shadow transition-transform ${
                          report.settings.enabled ? 'translate-x-5' : 'translate-x-0'
                        }`}
                      />
                    </button>
                  </div>

                  {report.settings.enabled && (
                    <div className="flex items-center justify-between gap-1 pt-1">
                      <span className="text-[10px] font-bold text-[#4a5f7e]">Hora Lima:</span>
                      <div className="flex gap-1">
                        {HOUR_OPTIONS.map((h) => (
                          <button
                            key={h}
                            type="button"
                            disabled={saving}
                            onClick={() => void updateSettings({ close_hour: h })}
                            className={`px-2 py-1 rounded-lg text-[10px] font-black cursor-pointer transition ${
                              report.settings.close_hour === h ? 'bg-[#1a3bb0] text-white' : 'bg-white text-[#4a5f7e]'
                            }`}
                          >
                            {h}:00
                          </button>
                        ))}
                      </div>
                    </div>
                  )}
                </div>

                {/* Acciones */}
                <div className="space-y-2">
                  <div className="flex gap-2">
                    <a
                      href={report.whatsapp_url}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="flex-1 h-11 rounded-full bg-emerald-600 text-white text-xs font-black flex items-center justify-center gap-1.5 shadow-sm"
                    >
                      <MessageCircle size={15} /> Compartir WhatsApp
                    </a>
                    <button
                      type="button"
                      disabled={sending}
                      onClick={() => void handleSendNow()}
                      className="px-4 h-11 rounded-full bg-[#eff3ff] text-[#00248b] text-xs font-black flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-50"
                    >
                      <BellRing size={14} /> {sending ? 'Enviando…' : 'Probar alerta'}
                    </button>
                  </div>
                  <button
                    type="button"
                    onClick={() => void handlePrintDailyCloseTicket()}
                    className="w-full h-10 rounded-full bg-white border border-[#c5cfe8] text-[#0b2545] text-xs font-black flex items-center justify-center gap-1.5 cursor-pointer"
                  >
                    <Printer size={14} /> Ticket 58 mm (Corte Z)
                  </button>
                </div>
              </>
            )}
          </m.div>
        </m.div>
      )}
    </AnimatePresence>
  );
};
