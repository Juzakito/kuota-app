import React, { useEffect, useState } from 'react';
import { ArrowDownLeft, ArrowUpRight, X } from 'lucide-react';
import { KuotaNotifications, type DetectedAuditItem } from '../plugins/kuotaNotifications';
import { humanDirectionReason, type PaymentClassification } from '../services/paymentNotificationClassifier';

interface ValidatorTesterContentProps {
  onClose: () => void;
}

const soles = (cents: number) => `S/ ${(cents / 100).toFixed(2)}`;

const PRESETS = [
  {
    label: 'Yape recibido',
    tone: 'emerald' as const,
    title: 'Confirmación de Pago',
    text: 'Yape! Juan Pérez te envió un pago por S/ 25.00. El cód. de seguridad es: 482'
  },
  {
    label: 'Yapeo de pago',
    tone: 'amber' as const,
    title: 'Yapeo exitoso',
    text: 'Yapeaste S/ 18.50 a Bodega Don Pepe'
  },
  {
    label: 'Pago servicio',
    tone: 'amber' as const,
    title: 'Confirmación de Pago',
    text: 'Pago de servicio exitoso: Luz del Sur por S/ 125.40'
  },
  {
    label: 'Promo Yape',
    tone: 'slate' as const,
    title: 'Yape',
    text: '¡Gana S/ 50 yapeando tus servicios hoy!'
  }
];

export const ValidatorTesterContent: React.FC<ValidatorTesterContentProps> = ({ onClose }) => {
  const [sampleTitle, setSampleTitle] = useState(PRESETS[0].title);
  const [sampleText, setSampleText] = useState(PRESETS[0].text);
  const [sampleResult, setSampleResult] = useState<PaymentClassification | null>(null);
  const [recentDetections, setRecentDetections] = useState<DetectedAuditItem[]>([]);

  useEffect(() => {
    let alive = true;
    KuotaNotifications.getRecentDetections()
      .then((r) => {
        if (alive) setRecentDetections(r?.items ?? []);
      })
      .catch(() => {});
    KuotaNotifications.classifySample({
      title: PRESETS[0].title,
      text: PRESETS[0].text,
      appPackage: 'com.bcp.innovacxion.yapeapp'
    })
      .then((r) => {
        if (alive) setSampleResult(r);
      })
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, []);

  const analyze = (t: string, body: string) => {
    void KuotaNotifications.classifySample({
      title: t,
      text: body,
      appPackage: 'com.bcp.innovacxion.yapeapp'
    })
      .then(setSampleResult)
      .catch(() => {});
  };

  return (
    <div className="space-y-3">
      <div className="flex items-center justify-between">
        <div>
          <h4 className="text-base font-black text-[#0b2545]">Detector Recibido vs. Pago</h4>
          <p className="text-[11px] text-[#4a5f7e]">Solo los ingresos reales se registran como ventas.</p>
        </div>
        <button type="button" onClick={onClose} className="w-7 h-7 rounded-full bg-[#eff3ff] flex items-center justify-center cursor-pointer">
          <X size={16} />
        </button>
      </div>

      <div className="grid grid-cols-2 gap-1.5">
        {PRESETS.map((preset) => (
          <button
            key={preset.label}
            type="button"
            onClick={() => {
              setSampleTitle(preset.title);
              setSampleText(preset.text);
              analyze(preset.title, preset.text);
            }}
            className={`px-2.5 py-2 rounded-xl border text-[11px] font-bold text-left cursor-pointer active:scale-[0.98] transition ${
              preset.tone === 'emerald'
                ? 'bg-emerald-50 border-emerald-200 text-emerald-900'
                : preset.tone === 'amber'
                  ? 'bg-amber-50 border-amber-200 text-amber-900'
                  : 'bg-slate-50 border-slate-200 text-slate-700'
            }`}
          >
            {preset.label}
          </button>
        ))}
      </div>

      <div className="space-y-1.5">
        <input
          type="text"
          value={sampleTitle}
          onChange={(e) => setSampleTitle(e.target.value)}
          placeholder="Título (ej. Confirmación de Pago)"
          className="w-full px-3 py-2 rounded-xl border border-[#d3dcf2] text-xs font-bold text-[#0b2545]"
        />
        <textarea
          rows={2}
          value={sampleText}
          onChange={(e) => setSampleText(e.target.value)}
          placeholder="Pega aquí el texto de tu notificación Yape, Plin o banco…"
          className="w-full px-3 py-2 rounded-xl border border-[#d3dcf2] text-xs text-[#0b2545]"
        />
        <button
          type="button"
          onClick={() => analyze(sampleTitle, sampleText)}
          className="w-full py-2.5 rounded-xl bg-[#1a3bb0] text-white text-xs font-black cursor-pointer active:scale-[0.98] transition"
        >
          Analizar notificación
        </button>
      </div>

      {sampleResult && (
        <div
          className={`p-3 rounded-2xl border space-y-1 ${
            sampleResult.direction === 'INCOMING'
              ? 'bg-emerald-50 border-emerald-200 text-emerald-950'
              : sampleResult.direction === 'OUTGOING'
                ? 'bg-amber-50 border-amber-200 text-amber-950'
                : 'bg-slate-100 border-slate-200 text-slate-800'
          }`}
        >
          <div className="flex items-center justify-between gap-2">
            <span className="inline-flex items-center gap-1.5 text-xs font-black">
              {sampleResult.direction === 'INCOMING' ? (
                <>
                  <ArrowDownLeft size={15} className="text-emerald-700" /> Ingreso recibido · Suma a ventas
                </>
              ) : sampleResult.direction === 'OUTGOING' ? (
                <>
                  <ArrowUpRight size={15} className="text-amber-700" /> Pago saliente · No suma a ventas
                </>
              ) : (
                'Aviso ignorado · No es venta'
              )}
            </span>
            {sampleResult.amountCents > 0 && (
              <span className="text-xs font-black tabular-nums">{soles(sampleResult.amountCents)}</span>
            )}
          </div>
          <p className="text-[11px] opacity-85">
            {humanDirectionReason(sampleResult.reason)}
            {sampleResult.payerName ? ` · De: ${sampleResult.payerName}` : ''}
            {sampleResult.operationRef ? ` · ${sampleResult.operationRef}` : ''}
          </p>
        </div>
      )}

      {recentDetections.length > 0 && (
        <div className="space-y-1.5 pt-2 border-t border-[#e1e8f8]">
          <div className="flex items-center justify-between">
            <span className="text-[10px] font-black uppercase tracking-wider text-[#4a5f7e]">
              Últimas detecciones en este celular
            </span>
            <button
              type="button"
              onClick={() => {
                void KuotaNotifications.clearRecentDetections().then(() => setRecentDetections([]));
              }}
              className="text-[10px] font-bold text-[#1a3bb0] cursor-pointer"
            >
              Limpiar
            </button>
          </div>
          <div className="space-y-1.5 max-h-40 overflow-y-auto">
            {recentDetections.slice(0, 6).map((d, idx) => (
              <div
                key={`${d.deviceTimestamp}-${idx}`}
                className="p-2 rounded-xl bg-[#f7f9ff] border border-[#e1e8f8] flex items-center justify-between gap-2 text-[11px]"
              >
                <div className="min-w-0">
                  <span
                    className={`inline-flex items-center gap-0.5 text-[9px] font-black uppercase px-1.5 py-0.5 rounded ${
                      d.direction === 'INCOMING' ? 'bg-emerald-100 text-emerald-800' : 'bg-amber-100 text-amber-900'
                    }`}
                  >
                    {d.direction === 'INCOMING' ? 'Recibido' : 'Pago saliente'} · {d.channel}
                  </span>
                  <p className="text-[10px] text-[#4a5f7e] truncate mt-0.5">{d.text || d.title}</p>
                </div>
                <span className="font-black text-[#0b2545] tabular-nums shrink-0">{soles(d.amountCents)}</span>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
};
