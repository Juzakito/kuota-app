// Panel móvil de Conciliación Bancaria en Tiempo Real (Kuota v5.5):
//   - KPIs en vivo: conciliados auto, pendientes, alertas de vouchers/capturas duplicadas y abonos bancarios.
//   - Escaneo de capturas de pantalla Yape/Plin/Bancos desde galería/cámara con Visión IA + huella SHA-256 anti-fraude.
//   - Importación de extractos CSV (BCP, BBVA, Interbank, Scotiabank, Yape, Plin) y aprobación/rechazo en 1 toque.
import React, { useCallback, useEffect, useRef, useState } from 'react';
import { v3Api, type ReconciliationOverviewResponse } from '../../api/v3';
import { useToast } from '../toast-context';
import { useMerchantSync } from '../../lib/merchantSync';
import {
  computeReconciliationRatePct,
  formatConfidenceLabel,
  formatOcrProviderLabel,
  formatVoucherStatusLabel
} from '../../lib/reconciliationHelper';
import {
  AlertTriangle,
  Camera,
  Check,
  CheckCircle2,
  ExternalLink,
  FileSpreadsheet,
  RefreshCw,
  ShieldAlert,
  X
} from 'lucide-react';

const soles = (cents: number) =>
  `S/ ${(Number(cents || 0) / 100).toLocaleString('es-PE', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

export const ReconciliationPanel: React.FC = () => {
  const toast = useToast();
  const fileRef = useRef<HTMLInputElement | null>(null);
  const [data, setData] = useState<ReconciliationOverviewResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);

  // Escaneo multimodal de screenshot de voucher
  const [showScan, setShowScan] = useState(false);
  const [scanPreview, setScanPreview] = useState<string>('');
  const [scanAmount, setScanAmount] = useState('');
  const [scanOpRef, setScanOpRef] = useState('');
  const [scanCaption, setScanCaption] = useState('');

  // Importador CSV bancario
  const [showCsv, setShowCsv] = useState(false);
  const [bank, setBank] = useState('BCP');
  const [csvText, setCsvText] = useState('');

  const reload = useCallback((showSpin = false) => {
    if (showSpin) setLoading(true);
    v3Api
      .getReconciliationOverview()
      .then((res) => setData(res))
      .catch(() => toast.error('No pudimos cargar la conciliación bancaria.'))
      .finally(() => setLoading(false));
  }, [toast]);

  useEffect(() => {
    let active = true;
    v3Api
      .getReconciliationOverview()
      .then((res) => { if (active) setData(res); })
      .catch(() => { if (active) toast.error('No pudimos cargar la conciliación bancaria.'); })
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [toast]);

  useMerchantSync(['sales', 'orders'], () => {
    reload(false);
  });

  const handleRunNow = async () => {
    setBusy(true);
    try {
      const res = await v3Api.runReconciliation();
      toast.success(`Cruce completado: ${res.auto_matched} conciliados automáticamente.`);
      reload(false);
    } catch (e: unknown) {
      toast.error(e instanceof Error ? e.message : 'No se pudo ejecutar el cruce.');
    } finally {
      setBusy(false);
    }
  };

  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    if (file.size > 3.5 * 1024 * 1024) {
      toast.error('La imagen supera 3.5 MB.');
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') setScanPreview(reader.result);
    };
    reader.readAsDataURL(file);
  };

  const handleScanSubmit = async () => {
    if (!scanPreview) {
      toast.error('Elige o toma la captura del voucher primero.');
      return;
    }
    setBusy(true);
    try {
      const amountNum = Number(scanAmount.replace(',', '.'));
      const res = await v3Api.scanVoucherScreenshot({
        image_base64: scanPreview,
        caption: scanCaption.trim() || undefined,
        amount_soles: Number.isFinite(amountNum) && amountNum >= 1 ? amountNum : undefined,
        operation_ref: scanOpRef.trim() || undefined
      });
      if (res.duplicate_fraud_alert) {
        toast.error('Alerta anti-fraude: esta captura de pantalla ya fue registrada antes.');
      } else {
        toast.success(`Captura analizada (${formatOcrProviderLabel(res.ocr_provider)}) y enviada al motor de cruce.`);
      }
      setScanPreview('');
      setScanAmount('');
      setScanOpRef('');
      setScanCaption('');
      setShowScan(false);
      reload(false);
    } catch (e: unknown) {
      toast.error(e instanceof Error ? e.message : 'No se pudo leer la captura.');
    } finally {
      setBusy(false);
    }
  };

  const handleImportCsv = async () => {
    if (!csvText.trim()) {
      toast.error('Pega el contenido CSV de tu estado de cuenta.');
      return;
    }
    setBusy(true);
    try {
      const res = await v3Api.importBankStatement({ csv: csvText.trim(), default_bank: bank });
      toast.success(`Importados ${res.imported} abonos · ${res.reconciliation?.auto_matched ?? 0} cruzados automáticamente.`);
      setCsvText('');
      setShowCsv(false);
      reload(false);
    } catch (e: unknown) {
      toast.error(e instanceof Error ? e.message : 'No se pudo importar el CSV.');
    } finally {
      setBusy(false);
    }
  };

  const handleApprove = async (id: string) => {
    setBusy(true);
    try {
      await v3Api.approveVoucher(id);
      toast.success('Voucher aprobado y conciliado.');
      reload(false);
    } catch (e: unknown) {
      toast.error(e instanceof Error ? e.message : 'No se pudo aprobar el voucher.');
    } finally {
      setBusy(false);
    }
  };

  const handleReject = async (id: string) => {
    setBusy(true);
    try {
      await v3Api.rejectVoucher(id, 'Rechazado por el comercio desde la app móvil');
      toast.success('Voucher rechazado.');
      reload(false);
    } catch (e: unknown) {
      toast.error(e instanceof Error ? e.message : 'No se pudo rechazar el voucher.');
    } finally {
      setBusy(false);
    }
  };

  const sm = data?.summary;
  const rate = sm ? computeReconciliationRatePct(sm) : 100;

  return (
    <div className="space-y-3">
      {/* Resumen KPI */}
      <div className="p-4 rounded-3xl bg-white border border-[#e1e8f8] space-y-3">
        <div className="flex items-start justify-between gap-2">
          <div>
            <h2 className="text-sm font-black text-[#0b2545]">Conciliación Bancaria en Vivo</h2>
            <p className="text-[11px] text-[#4a5f7e]">
              Cruza capturas de WhatsApp contra tus abonos Yape/Plin y bancos con anti-fraude SHA-256.
            </p>
          </div>
          <button
            type="button"
            onClick={() => reload(true)}
            aria-label="Actualizar conciliación"
            className="p-2 rounded-xl bg-[#eff3ff] text-[#00248b] cursor-pointer shrink-0"
          >
            <RefreshCw size={14} className={loading ? 'animate-spin' : ''} />
          </button>
        </div>

        <div className="grid grid-cols-2 gap-2">
          <div className="p-3 rounded-2xl bg-[#ecfdf5] border border-emerald-200">
            <p className="text-[10px] font-bold text-emerald-800">Conciliados ({rate}%)</p>
            <p className="text-base font-black text-emerald-900 mt-0.5">{sm?.matched_count ?? 0}</p>
            <p className="text-[10.5px] font-bold text-emerald-700">{soles(sm?.reconciled_cents ?? 0)}</p>
          </div>
          <div className="p-3 rounded-2xl bg-[#f7f9ff] border border-[#dbe3f6]">
            <p className="text-[10px] font-bold text-[#4a5f7e]">Pendientes / Revisar</p>
            <p className="text-base font-black text-[#00248b] mt-0.5">
              {(sm?.unmatched_count ?? 0) + (sm?.needs_review_count ?? 0)}
            </p>
            <p className="text-[10.5px] font-bold text-[#4a5f7e]">{soles(sm?.pending_cents ?? 0)}</p>
          </div>
          <div className="p-3 rounded-2xl bg-red-50 border border-red-200">
            <p className="text-[10px] font-bold text-red-800 flex items-center gap-1">
              <ShieldAlert size={11} /> Alertas duplicados
            </p>
            <p className="text-base font-black text-red-900 mt-0.5">{sm?.duplicate_alerts_count ?? 0}</p>
            <p className="text-[10px] text-red-700">Protección anti-fraude</p>
          </div>
          <div className="p-3 rounded-2xl bg-[#f8fafc] border border-[#e1e8f8]">
            <p className="text-[10px] font-bold text-[#4a5f7e]">Abonos bancarios</p>
            <p className="text-base font-black text-[#0b2545] mt-0.5">{sm?.bank_total_entries ?? 0}</p>
            <p className="text-[10.5px] font-bold text-[#4a5f7e]">{soles(sm?.bank_total_cents ?? 0)}</p>
          </div>
        </div>

        {/* Acciones rápidas */}
        <div className="grid grid-cols-3 gap-2">
          <button
            type="button"
            onClick={() => { setShowScan((v) => !v); setShowCsv(false); }}
            className="py-2.5 px-2 rounded-2xl bg-[#00248b] text-white text-[11px] font-black flex items-center justify-center gap-1 cursor-pointer"
          >
            <Camera size={13} /> Captura IA
          </button>
          <button
            type="button"
            onClick={() => { setShowCsv((v) => !v); setShowScan(false); }}
            className="py-2.5 px-2 rounded-2xl bg-[#eff3ff] text-[#00248b] text-[11px] font-black flex items-center justify-center gap-1 cursor-pointer"
          >
            <FileSpreadsheet size={13} /> CSV Banco
          </button>
          <button
            type="button"
            disabled={busy}
            onClick={() => void handleRunNow()}
            className="py-2.5 px-2 rounded-2xl bg-white border border-[#dbe3f6] text-[#0b2545] text-[11px] font-black flex items-center justify-center gap-1 cursor-pointer"
          >
            <CheckCircle2 size={13} /> Cruzar
          </button>
        </div>

        {/* Escáner de screenshot con Visión IA */}
        {showScan && (
          <div className="p-3 rounded-2xl bg-[#f7f9ff] border border-[#c7d7fe] space-y-2.5">
            <p className="text-xs font-black text-[#0b2545]">Validar captura de Yape, Plin o banco</p>
            <input ref={fileRef} type="file" accept="image/png,image/jpeg,image/webp" onChange={handleFileChange} className="hidden" />
            <button
              type="button"
              onClick={() => fileRef.current?.click()}
              className="w-full py-2.5 rounded-xl bg-white border border-dashed border-[#1a3bb0] text-[#00248b] text-xs font-black cursor-pointer"
            >
              {scanPreview ? 'Cambiar captura seleccionada' : 'Elegir captura de pantalla'}
            </button>
            {scanPreview && (
              <img src={scanPreview} alt="Vista previa de voucher" className="w-full max-h-40 object-contain rounded-xl border border-[#dbe3f6] bg-white" />
            )}
            <div className="grid grid-cols-2 gap-2">
              <input
                type="number"
                step="0.1"
                value={scanAmount}
                onChange={(e) => setScanAmount(e.target.value)}
                placeholder="Monto S/ (opcional)"
                className="px-3 py-2 rounded-xl bg-white border border-[#d3dcf2] text-xs"
              />
              <input
                value={scanOpRef}
                onChange={(e) => setScanOpRef(e.target.value)}
                placeholder="Nro. op / Cód. seg"
                className="px-3 py-2 rounded-xl bg-white border border-[#d3dcf2] text-xs"
              />
            </div>
            <input
              value={scanCaption}
              onChange={(e) => setScanCaption(e.target.value)}
              placeholder="Nota o mensaje del cliente (opcional)"
              className="w-full px-3 py-2 rounded-xl bg-white border border-[#d3dcf2] text-xs"
            />
            <button
              type="button"
              disabled={busy || !scanPreview}
              onClick={() => void handleScanSubmit()}
              className="w-full py-2.5 rounded-xl bg-[#1a3bb0] text-white text-xs font-black cursor-pointer disabled:opacity-50"
            >
              {busy ? 'Analizando…' : 'Escanear y conciliar'}
            </button>
          </div>
        )}

        {/* Importador CSV bancario */}
        {showCsv && (
          <div className="p-3 rounded-2xl bg-[#f7f9ff] border border-[#c7d7fe] space-y-2.5">
            <p className="text-xs font-black text-[#0b2545]">Importar estado de cuenta CSV</p>
            <select
              value={bank}
              onChange={(e) => setBank(e.target.value)}
              className="w-full px-3 py-2 rounded-xl bg-white border border-[#d3dcf2] text-xs font-bold"
            >
              <option value="BCP">BCP</option>
              <option value="BBVA">BBVA</option>
              <option value="INTERBANK">Interbank</option>
              <option value="SCOTIABANK">Scotiabank</option>
              <option value="YAPE">Yape</option>
              <option value="PLIN">Plin</option>
            </select>
            <textarea
              rows={4}
              value={csvText}
              onChange={(e) => setCsvText(e.target.value)}
              placeholder={'Fecha,Descripcion,Abono,Operacion,Pagador\n04/12/2026,Yape recibido,120.00,SEG-482,Juan Perez'}
              className="w-full px-3 py-2 rounded-xl bg-white border border-[#d3dcf2] text-[11px] font-mono"
            />
            <button
              type="button"
              disabled={busy}
              onClick={() => void handleImportCsv()}
              className="w-full py-2.5 rounded-xl bg-[#1a3bb0] text-white text-xs font-black cursor-pointer"
            >
              {busy ? 'Importando…' : 'Importar y conciliar ahora'}
            </button>
          </div>
        )}
      </div>

      {/* Lista de vouchers */}
      <div className="p-4 rounded-3xl bg-white border border-[#e1e8f8] space-y-2.5">
        <p className="text-xs font-black text-[#0b2545]">
          Vouchers recibidos ({data?.vouchers?.length ?? 0})
        </p>
        {!data?.vouchers?.length ? (
          <p className="text-[11px] text-[#4a5f7e] bg-[#f8fafc] p-3 rounded-2xl border border-[#e1e8f8]">
            Cuando tus clientes envíen capturas de Yape, Plin o banco por WhatsApp aparecerán aquí y se cruzarán automáticamente.
          </p>
        ) : (
          <div className="space-y-2">
            {data.vouchers.map((v) => {
              const isDup = v.status === 'DUPLICATE_SUSPECT';
              const isMatched = v.status === 'AUTO_MATCHED' || v.status === 'MANUAL_MATCHED';
              const canAct = ['UNMATCHED', 'NEEDS_REVIEW', 'DUPLICATE_SUSPECT'].includes(v.status);
              return (
                <div
                  key={v.id}
                  className={`p-3 rounded-2xl border space-y-2 ${
                    isDup
                      ? 'bg-red-50/70 border-red-200'
                      : isMatched
                        ? 'bg-emerald-50/50 border-emerald-200'
                        : 'bg-[#f7f9ff] border-[#dbe3f6]'
                  }`}
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <div className="flex items-center gap-1.5 flex-wrap">
                        <span className="text-sm font-black text-[#0b2545]">{soles(v.amount_cents)}</span>
                        <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-white border border-[#dbe3f6] text-[#00248b]">
                          {v.channel}
                        </span>
                        <span className="text-[9.5px] font-bold px-2 py-0.5 rounded-full bg-[#e6edfd] text-[#00248b]">
                          {formatOcrProviderLabel(v.ocr_provider)}
                        </span>
                      </div>
                      <p className="text-[11px] text-[#4a5f7e] mt-0.5 truncate">
                        {v.operation_ref ? `Ref ${v.operation_ref}` : 'Sin referencia'}
                        {v.payer_name ? ` · ${v.payer_name}` : ''}
                      </p>
                    </div>
                    <span
                      className={`text-[10px] font-black px-2 py-0.5 rounded-full shrink-0 ${
                        isDup
                          ? 'bg-red-600 text-white'
                          : isMatched
                            ? 'bg-emerald-600 text-white'
                            : 'bg-amber-100 text-amber-800'
                      }`}
                    >
                      {formatVoucherStatusLabel(v.status)}
                    </span>
                  </div>

                  {v.match_reason && (
                    <p className={`text-[10.5px] leading-snug flex items-start gap-1 ${isDup ? 'text-red-800 font-bold' : 'text-[#4a5f7e]'}`}>
                      {isDup && <AlertTriangle size={12} className="shrink-0 mt-0.5" />}
                      <span>
                        {v.confidence_score > 0 ? `${formatConfidenceLabel(v.confidence_score)} · ` : ''}
                        {v.match_reason}
                      </span>
                    </p>
                  )}

                  <div className="flex items-center justify-between gap-2 pt-0.5">
                    {v.image_url ? (
                      <a
                        href={v.image_url}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="text-[11px] font-black text-[#1a3bb0] flex items-center gap-1"
                      >
                        Ver captura <ExternalLink size={11} />
                      </a>
                    ) : (
                      <span className="text-[10px] text-[#4a5f7e]">{v.source}</span>
                    )}

                    {canAct && (
                      <div className="flex items-center gap-1.5">
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => void handleApprove(v.id)}
                          className="px-2.5 py-1 rounded-xl bg-emerald-600 text-white text-[10.5px] font-black flex items-center gap-1 cursor-pointer"
                        >
                          <Check size={11} /> Aprobar
                        </button>
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => void handleReject(v.id)}
                          className="px-2.5 py-1 rounded-xl bg-white border border-red-200 text-red-700 text-[10.5px] font-black flex items-center gap-1 cursor-pointer"
                        >
                          <X size={11} /> Rechazar
                        </button>
                      </div>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
};
