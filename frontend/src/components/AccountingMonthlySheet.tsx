import React, { useEffect, useRef, useState } from 'react';
import { AnimatePresence, motion, useReducedMotion } from 'framer-motion';
import { ChevronLeft, ChevronRight, Download, FileSpreadsheet, MessageCircle, X } from 'lucide-react';
import { v2Api, type MonthlyAccountingReport } from '../api/v2';
import { exportOrShareTextFile } from '../plugins/kuotaFiles';
import { useToast } from './toast-context';
import { useDialog } from '../hooks/useDialog';
import { hapticLight, hapticSuccess } from '../lib/haptics';

interface AccountingMonthlySheetProps {
  open: boolean;
  onClose: () => void;
}

const soles = (cents: number) =>
  `S/ ${(cents / 100).toLocaleString('es-PE', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

function shiftMonth(ym: string, delta: number): string {
  const [y, m] = ym.split('-').map(Number);
  const d = new Date(Date.UTC(y, m - 1 + delta, 15));
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`;
}

function currentLimaMonth(): string {
  const d = new Date(Date.now() - 5 * 3600_000);
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`;
}

/**
 * Kuota v4.0 · Reporte Contable Mensual para Contador / SUNAT (Ingresos, Gastos, Utilidad e IGV 18%).
 */
export const AccountingMonthlySheet: React.FC<AccountingMonthlySheetProps> = ({ open, onClose }) => {
  const toast = useToast();
  const reduced = useReducedMotion();
  const sheetRef = useRef<HTMLDivElement>(null);
  useDialog(sheetRef, onClose, { enabled: open });

  const [month, setMonth] = useState(currentLimaMonth);
  const [report, setReport] = useState<MonthlyAccountingReport | null>(null);

  useEffect(() => {
    if (!open) return;
    let alive = true;
    v2Api
      .getMonthlyAccounting(month)
      .then((r) => alive && setReport(r))
      .catch(() => alive && toast.error('No pudimos cargar el resumen contable.'));
    return () => {
      alive = false;
    };
  }, [open, month, toast]);

  const handleExportCsv = async () => {
    if (!report) return;
    hapticLight();
    try {
      await exportOrShareTextFile({
        filename: report.filename,
        content: report.csv,
        mimeType: 'text/csv',
        title: `Reporte contable ${report.month}`
      });
      hapticSuccess();
      toast.success('Archivo CSV contable listo para tu contador.');
    } catch {
      toast.error('No pudimos exportar el CSV contable.');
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
            aria-label="Reporte Contable Mensual"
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
                  <FileSpreadsheet size={18} />
                </span>
                <div>
                  <h3 className="text-base font-black text-[#0b2545] leading-tight">Reporte Contable</h3>
                  <p className="text-[10.5px] text-[#4a5f7e]">Listo para tu contador y control SUNAT</p>
                </div>
              </div>
              <button
                type="button"
                aria-label="Cerrar contable"
                onClick={onClose}
                className="w-8 h-8 rounded-full bg-white border border-[#e1e8f8] flex items-center justify-center text-[#4a5f7e] cursor-pointer"
              >
                <X size={16} />
              </button>
            </div>

            {/* Selector de mes */}
            <div className="flex items-center justify-between bg-white border border-[#e1e8f8] rounded-2xl px-3 py-2">
              <button
                type="button"
                aria-label="Mes anterior"
                onClick={() => setMonth((m) => shiftMonth(m, -1))}
                className="w-8 h-8 rounded-xl bg-[#eff3ff] text-[#00248b] flex items-center justify-center cursor-pointer"
              >
                <ChevronLeft size={16} />
              </button>
              <span className="text-sm font-black text-[#0b2545] tabular-nums">{month}</span>
              <button
                type="button"
                aria-label="Mes siguiente"
                onClick={() => setMonth((m) => shiftMonth(m, 1))}
                className="w-8 h-8 rounded-xl bg-[#eff3ff] text-[#00248b] flex items-center justify-center cursor-pointer"
              >
                <ChevronRight size={16} />
              </button>
            </div>

            {report && (
              <>
                <div className="grid grid-cols-2 gap-2">
                  <div className="p-3 rounded-2xl bg-white border border-[#e1e8f8]">
                    <p className="text-[10px] font-bold text-[#4a5f7e]">Ingresos ({report.sales_count})</p>
                    <p className="text-base font-black text-[#00248b] tabular-nums mt-0.5">
                      {soles(report.gross_sales_cents)}
                    </p>
                  </div>
                  <div className="p-3 rounded-2xl bg-white border border-[#e1e8f8]">
                    <p className="text-[10px] font-bold text-[#4a5f7e]">Gastos ({report.expenses_count})</p>
                    <p className="text-base font-black text-rose-700 tabular-nums mt-0.5">
                      -{soles(report.total_expenses_cents)}
                    </p>
                  </div>
                </div>

                <div className="p-4 rounded-2xl bg-gradient-to-br from-[#00248b] to-[#1a3bb0] text-white space-y-1.5">
                  <p className="text-[10px] font-bold uppercase tracking-wider text-blue-200">Utilidad neta del mes</p>
                  <p className="text-2xl font-black tabular-nums">{soles(report.net_profit_cents)}</p>
                  {report.is_formal && (
                    <p className="text-[11px] text-blue-100 pt-1 border-t border-white/15">
                      Base imponible ref.: {soles(report.tax_base_cents)} · IGV 18% est.:{' '}
                      <strong>{soles(report.estimated_igv_cents)}</strong>
                    </p>
                  )}
                  {report.pending_fiado_cents > 0 && (
                    <p className="text-[10.5px] text-amber-200">
                      Por cobrar (fiado): {soles(report.pending_fiado_cents)}
                    </p>
                  )}
                </div>

                <div className="grid grid-cols-2 gap-2">
                  <button
                    type="button"
                    onClick={() => void handleExportCsv()}
                    className="py-2.5 px-3 rounded-2xl bg-[#00248b] text-white text-xs font-black inline-flex items-center justify-center gap-1.5 cursor-pointer"
                  >
                    <Download size={14} /> CSV Contador
                  </button>
                  <a
                    href={report.whatsapp_url}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="py-2.5 px-3 rounded-2xl bg-emerald-600 text-white text-xs font-black inline-flex items-center justify-center gap-1.5"
                  >
                    <MessageCircle size={14} /> Enviar por WA
                  </a>
                </div>
              </>
            )}
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  );
};
