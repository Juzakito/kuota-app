// V1 Ventas y conciliación · V2 Detalle de venta · V5 Mi catálogo · V7 Boletas · L1 Liquidaciones (Kuota App v2).
// Sin botón de registrar venta manual, sin OCR y sin tarjeta de Score visible.
import React, { useCallback, useEffect, useRef, useState } from 'react';
import { AnimatePresence, motion, useReducedMotion } from 'framer-motion';
import { Capacitor } from '@capacitor/core';
import { api, getMerchantId } from '../../api/client';
import { v2Api } from '../../api/v2';
import { AnimatedAmount } from '../../components/AnimatedAmount';
import { AccountingMonthlySheet } from '../../components/AccountingMonthlySheet';
import { BarcodeQuickPosSheet } from '../../components/BarcodeQuickPosSheet';
import { CounterModeSheet } from '../../components/CounterModeSheet';
import { CustomerCrmSheet } from '../../components/CustomerCrmSheet';
import { DailyCloseSheet } from '../../components/DailyCloseSheet';
import { ExpensesSheet } from '../../components/ExpensesSheet';
import { FiadoSheet } from '../../components/FiadoSheet';
import { PullToRefresh } from '../../components/PullToRefresh';
import { SalesInsightsCard } from '../../components/SalesInsightsCard';
import { SalesSkeleton } from '../../components/ScreenSkeleton';
import { useToast } from '../../components/toast-context';
import { LoadState } from '../../components/LoadState';
import { readSwr, writeSwr } from '../../lib/swrCache';
import { useDialog } from '../../hooks/useDialog';
import { exportOrShareImageDataUrl, exportOrShareTextFile } from '../../plugins/kuotaFiles';
import { buildThermalTicket58mmHtml, renderReceiptPngDataUrl } from '../../lib/receiptCanvas';
import { hapticLight, hapticSuccess } from '../../lib/haptics';
import { StoreOrdersPanel } from '../v3/StoreOrdersPanel';
import {
  BarChart3,
  BookOpenCheck,
  CheckCircle2,
  CreditCard,
  Download,
  FileSpreadsheet,
  FileText,
  Image as ImageIcon,
  Landmark,
  Lock,
  MessageCircle,
  Package,
  Pencil,
  Plus,
  Printer,
  Receipt,
  Search,
  Send,
  Share2,
  ShieldCheck,
  ShoppingBag,
  ShoppingCart,
  Trash2,
  Users,
  X
} from 'lucide-react';

interface SalesScreenProps {
  onOpenFormalize?: () => void;
  onOpenPosList?: () => void;
  initialSubTab?: 'movimientos' | 'pedidos' | 'boletas' | 'catalogo' | 'liquidaciones';
  /** V6 → V2: abre directamente el modal de detalle de una venta validada. */
  initialSaleId?: string | null;
  onConsumeInitialSale?: () => void;
}

const soles = (cents: number) =>
  `S/ ${(cents / 100).toLocaleString('es-PE', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

const saleChannelLabel = (source: string) => {
  switch (String(source || '').toUpperCase()) {
    case 'YAPE':
      return 'Yape';
    case 'PLIN':
      return 'Plin';
    case 'PAYMENT_LINK':
      return 'Kuota POS';
    case 'AGENT_POS':
      return 'Agente · 360 Pay';
    case 'AGENT_QR':
      return 'Agente · Yape/Plin';
    case 'STORE_WEB':
      return 'Tienda online';
    case 'BANK':
      return 'Banco';
    default:
      return source || 'Pago';
  }
};

const boletaStatusLabel = (status: string) => {
  switch (String(status || '').toUpperCase()) {
    case 'SIMULADA_SANDBOX':
      return 'Emitida (prueba)';
    case 'EMITIDA':
    case 'ACCEPTED':
      return 'Aceptada SUNAT';
    case 'PENDING':
      return 'En proceso';
    default:
      return status || 'Emitida';
  }
};

export const SalesScreen: React.FC<SalesScreenProps> = ({
  onOpenFormalize,
  onOpenPosList,
  initialSubTab = 'movimientos',
  initialSaleId = null,
  onConsumeInitialSale
}) => {
  const toast = useToast();
  const reduced = useReducedMotion();
  const scope = getMerchantId() || 'anon';
  const [subTab, setSubTab] = useState<'movimientos' | 'pedidos' | 'boletas' | 'catalogo' | 'liquidaciones'>(initialSubTab);
  const [period, setPeriod] = useState<'today' | 'week' | 'month'>('month');
  const [summary, setSummary] = useState<any>(() => readSwr('sales_summary_month', scope));
  const [summaryError, setSummaryError] = useState(false);
  const [sales, setSales] = useState<any[]>(() => readSwr<any[]>('sales_list_month', scope) ?? []);
  const [dailyCloseOpen, setDailyCloseOpen] = useState(false);
  const [counterOpen, setCounterOpen] = useState(false);
  const [fiadoOpen, setFiadoOpen] = useState(false);
  const [expensesOpen, setExpensesOpen] = useState(false);
  const [crmOpen, setCrmOpen] = useState(false);
  const [accountingOpen, setAccountingOpen] = useState(false);
  const [quickPosOpen, setQuickPosOpen] = useState(false);
  const [channelFilter, setChannelFilter] = useState('ALL');
  const [statusFilter, setStatusFilter] = useState('ALL');
  const [typeFilter, setTypeFilter] = useState('ALL');
  const [search, setSearch] = useState('');
  const [debouncedSearch, setDebouncedSearch] = useState('');

  // V2 · Detalle de venta y vista previa de boleta (compatible con Android WebView)
  const [detail, setDetail] = useState<any | null>(null);
  const [boletaPreview, setBoletaPreview] = useState<{ number: string; html: string } | null>(null);
  const detailRef = useRef<HTMLDivElement>(null);
  const boletaPreviewRef = useRef<HTMLDivElement>(null);
  useDialog(detailRef, () => setDetail(null), { enabled: !!detail && !boletaPreview });
  useDialog(boletaPreviewRef, () => setBoletaPreview(null), { enabled: !!boletaPreview });

  // V7 · Boletas automáticas (Kuota Payments)
  const [boletas, setBoletas] = useState<{ ruc_required: boolean; series?: string; items: any[] } | null>(null);

  // V5 · Mi catálogo (agregar, edición rápida inline y eliminar)
  const [catalog, setCatalog] = useState<any[]>([]);
  const [newProdName, setNewProdName] = useState('');
  const [newProdPrice, setNewProdPrice] = useState('');
  const [newProdBarcode, setNewProdBarcode] = useState('');
  const [newProdStock, setNewProdStock] = useState('');
  const [savingProd, setSavingProd] = useState(false);
  const [editingProdId, setEditingProdId] = useState<string | null>(null);
  const [editProdName, setEditProdName] = useState('');
  const [editProdPrice, setEditProdPrice] = useState('');
  const [editProdBarcode, setEditProdBarcode] = useState('');
  const [editProdStock, setEditProdStock] = useState('');

  // L1 · Liquidaciones 48h
  const [settlements, setSettlements] = useState<any>(null);

  useEffect(() => {
    const t = window.setTimeout(() => setDebouncedSearch(search.trim()), 250);
    return () => clearTimeout(t);
  }, [search]);

  const loadSummary = useCallback(() => {
    const sc = getMerchantId() || 'anon';
    v2Api
      .getSalesSummaryV2(period)
      .then((s) => {
        setSummary(s);
        writeSwr(`sales_summary_${period}`, s, sc);
        setSummaryError(false);
      })
      .catch(() => setSummaryError(true));
  }, [period]);

  useEffect(() => {
    loadSummary();
  }, [loadSummary]);

  useEffect(() => {
    let alive = true;
    const isUnfiltered = channelFilter === 'ALL' && statusFilter === 'ALL' && typeFilter === 'ALL' && !debouncedSearch;
    const sc = getMerchantId() || 'anon';
    v2Api
      .getSalesListV2({
        channel: channelFilter,
        status: statusFilter,
        channel_type: typeFilter,
        period,
        q: debouncedSearch || undefined
      })
      .then((list) => {
        if (!alive) return;
        setSales(list);
        if (isUnfiltered) writeSwr(`sales_list_${period}`, list, sc);
      })
      .catch(() => {});
    return () => { alive = false; };
  }, [channelFilter, statusFilter, typeFilter, period, debouncedSearch]);

  useEffect(() => {
    if (subTab === 'boletas') {
      v2Api.getBoletas().then(setBoletas).catch(() => setBoletas({ ruc_required: true, items: [] }));
    } else if (subTab === 'catalogo') {
      api.getProducts().then((r: any) => setCatalog(Array.isArray(r) ? r : r?.products ?? [])).catch(() => {});
    } else if (subTab === 'liquidaciones') {
      v2Api.getSettlements().then(setSettlements).catch(() => {});
    }
  }, [subTab]);

  // V6 → V2: abrir detalle de venta directo cuando llega un saleId desde el banner de pago validado
  useEffect(() => {
    if (!initialSaleId) return;
    let alive = true;
    v2Api
      .getSaleDetail(initialSaleId)
      .then((d) => {
        if (alive) setDetail(d);
      })
      .catch(() => {})
      .finally(() => {
        if (alive) onConsumeInitialSale?.();
      });
    return () => {
      alive = false;
    };
  }, [initialSaleId, onConsumeInitialSale]);

  const handleExportCsv = async (shareWhatsapp = false) => {
    try {
      const exp = await v2Api.exportSalesReport(period);
      if (shareWhatsapp) {
        window.open(`https://wa.me/?text=${encodeURIComponent(exp.whatsapp_summary)}`, '_blank', 'noopener');
        return;
      }
      await exportOrShareTextFile({
        filename: exp.filename,
        content: exp.csv,
        mimeType: 'text/csv',
        title: 'Exportar reporte de ventas CSV'
      });
      toast.success(
        Capacitor.isNativePlatform()
          ? `Reporte listo para compartir (${exp.totals.count} ventas).`
          : `Reporte descargado (${exp.totals.count} ventas).`
      );
    } catch {
      toast.error('No pudimos exportar el reporte.');
    }
  };

  const openDetail = async (id: string) => {
    try {
      const d = await v2Api.getSaleDetail(id);
      setDetail(d);
    } catch {
      toast.error('No pudimos cargar el detalle de esta venta.');
    }
  };

  const handleAddCatalogProduct = async (e: React.FormEvent) => {
    e.preventDefault();
    const price = parseFloat(newProdPrice);
    if (newProdName.trim().length < 2 || !Number.isFinite(price) || price <= 0) {
      toast.error('Escribe nombre y precio válido.');
      return;
    }
    setSavingProd(true);
    try {
      await api.addProduct({
        name: newProdName.trim(),
        price_cents: Math.round(price * 100),
        barcode: newProdBarcode.trim() || null,
        stock: newProdStock.trim() !== '' ? Math.max(0, Math.floor(Number(newProdStock) || 0)) : null
      });
      setNewProdName('');
      setNewProdPrice('');
      setNewProdBarcode('');
      setNewProdStock('');
      const refreshed = await api.getProducts();
      setCatalog(Array.isArray(refreshed) ? refreshed : refreshed?.products ?? []);
      toast.success('Producto agregado a Mi catálogo.');
    } catch (err: any) {
      toast.error(err?.message || 'No pudimos guardar el producto.');
    } finally {
      setSavingProd(false);
    }
  };

  const handleDeleteProduct = async (id: string) => {
    try {
      await v2Api.deleteProduct(id);
      setCatalog((prev) => prev.filter((p) => p.id !== id));
      if (editingProdId === id) setEditingProdId(null);
      toast.info('Producto quitado del catálogo.');
    } catch {
      toast.error('No pudimos eliminar el producto.');
    }
  };

  const startEditProduct = (p: { id: string; name: string; price_cents: number; barcode?: string | null; stock?: number | null }) => {
    setEditingProdId(p.id);
    setEditProdName(p.name);
    setEditProdPrice((Number(p.price_cents || 0) / 100).toFixed(2));
    setEditProdBarcode(p.barcode || '');
    setEditProdStock(p.stock !== null && p.stock !== undefined ? String(p.stock) : '');
  };

  const handleSaveEditProduct = async (id: string) => {
    const price = parseFloat(editProdPrice);
    if (editProdName.trim().length < 2 || !Number.isFinite(price) || price <= 0) {
      toast.error('Escribe nombre y precio válido.');
      return;
    }
    setSavingProd(true);
    try {
      const updated: any = await v2Api.updateProduct(id, {
        name: editProdName.trim(),
        price_cents: Math.round(price * 100),
        barcode: editProdBarcode.trim() || null,
        stock: editProdStock.trim() !== '' ? Math.max(0, Math.floor(Number(editProdStock) || 0)) : null
      });
      setCatalog((prev) =>
        prev.map((p) =>
          p.id === id
            ? {
                ...p,
                name: updated.name ?? editProdName.trim(),
                price_cents: updated.price_cents ?? Math.round(price * 100),
                barcode: updated.barcode ?? (editProdBarcode.trim() || null),
                stock: updated.stock !== undefined ? updated.stock : p.stock
              }
            : p
        )
      );
      setEditingProdId(null);
      toast.success('Producto actualizado.');
    } catch (err: any) {
      toast.error(err?.message || 'No pudimos actualizar el producto.');
    } finally {
      setSavingProd(false);
    }
  };

  const handleResendBoleta = async (id: string) => {
    try {
      const r = await v2Api.resendBoleta(id);
      toast.success(`Boleta ${r.number} lista para reenviar.`);
      if (r.whatsapp_url) window.open(r.whatsapp_url, '_blank', 'noopener');
    } catch (err: any) {
      toast.error(err?.message || 'No pudimos reenviar la boleta.');
    }
  };

  const handleOpenBoletaPdf = async (boleta: { id: string; number?: string; pdf_url?: string | null }) => {
    try {
      if (boleta.pdf_url) {
        window.open(boleta.pdf_url, '_blank', 'noopener');
        return;
      }
      const html = await v2Api.fetchBoletaHtml(boleta.id);
      setBoletaPreview({ number: boleta.number || 'Boleta electrónica', html });
    } catch (err: any) {
      toast.error(err?.message || 'No pudimos abrir el comprobante.');
    }
  };

  const handleShareBoletaFile = async () => {
    if (!boletaPreview) return;
    try {
      const safeNum = boletaPreview.number.replace(/[^A-Za-z0-9_-]/g, '_');
      await exportOrShareTextFile({
        filename: `boleta_${safeNum}.html`,
        content: boletaPreview.html,
        mimeType: 'text/html',
        title: `Compartir ${boletaPreview.number}`
      });
      toast.success('Comprobante listo.');
    } catch {
      toast.error('No pudimos compartir el comprobante.');
    }
  };

  const buildReceiptFromSale = (sale: any) => {
    const cachedHome = readSwr<{ business_name?: string }>('home_v2', getMerchantId() || 'anon');
    return {
      businessName: cachedHome?.business_name || 'Comercio Kuota',
      amountCents: Number(sale.amount_cents || 0),
      channelLabel: saleChannelLabel(sale.source),
      statusLabel: sale.status === 'PENDING' ? 'Pendiente' : 'Validada',
      concept: sale.matched_product?.name || sale.concept || 'Venta validada',
      payerName: sale.payer_name || null,
      operationRef: sale.operation_ref || null,
      boletaNumber: sale.boleta?.number || null,
      occurredAt: sale.occurred_at || new Date().toISOString(),
      saleId: String(sale.id || 'venta')
    };
  };

  const handleShareReceiptPng = async (sale: any) => {
    try {
      hapticLight();
      const receipt = buildReceiptFromSale(sale);
      const dataUrl = await renderReceiptPngDataUrl(receipt);
      const safeId = receipt.saleId.replace(/[^A-Za-z0-9_-]/g, '').slice(0, 14) || 'pago';
      await exportOrShareImageDataUrl({
        filename: `comprobante-kuota-${safeId}.png`,
        dataUrl,
        mimeType: 'image/png',
        title: 'Enviar comprobante por WhatsApp',
        text: `Comprobante ${soles(receipt.amountCents)} · ${receipt.businessName}`
      });
      hapticSuccess();
      toast.success(Capacitor.isNativePlatform() ? 'Comprobante PNG listo para WhatsApp.' : 'Comprobante PNG descargado.');
    } catch {
      toast.error('No pudimos generar la imagen del comprobante.');
    }
  };

  const handlePrintThermalTicket = async (sale: any) => {
    try {
      hapticLight();
      const receipt = buildReceiptFromSale(sale);
      const html = buildThermalTicket58mmHtml(receipt);
      if (Capacitor.isNativePlatform()) {
        await exportOrShareTextFile({
          filename: `ticket-58mm-${receipt.saleId.slice(0, 10)}.html`,
          content: html,
          mimeType: 'text/html',
          title: 'Imprimir ticket térmico 58mm'
        });
        toast.success('Ticket 58mm listo para imprimir o compartir.');
        return;
      }
      const w = window.open('', '_blank', 'width=340,height=600');
      if (w) {
        w.document.open();
        w.document.write(html);
        w.document.close();
        w.focus();
        window.setTimeout(() => w.print(), 250);
      } else {
        await exportOrShareTextFile({
          filename: `ticket-58mm-${receipt.saleId.slice(0, 10)}.html`,
          content: html,
          mimeType: 'text/html',
          title: 'Ticket térmico 58mm'
        });
      }
    } catch {
      toast.error('No pudimos preparar el ticket térmico.');
    }
  };

  const handleExportSettlementsCsv = async () => {
    try {
      const exp = await v2Api.exportSettlementsCsv();
      await exportOrShareTextFile({
        filename: exp.filename,
        content: exp.csv,
        mimeType: 'text/csv',
        title: 'Exportar liquidaciones CSV'
      });
      toast.success(
        Capacitor.isNativePlatform()
          ? `Liquidaciones listas para compartir (${exp.count} abonos).`
          : `Liquidaciones descargadas (${exp.count} abonos).`
      );
    } catch (err: any) {
      toast.error(err?.message || 'No pudimos exportar tus liquidaciones.');
    }
  };

  if (!summary && subTab === 'movimientos') {
    return summaryError ? <LoadState error={summaryError} onRetry={loadSummary} /> : <SalesSkeleton />;
  }

  return (
    <PullToRefresh onRefresh={loadSummary} className="flex-1 p-4 space-y-4 bg-[#f9f9ff] pb-8">
      <div className="pt-0.5">
        <h1 className="text-xl font-black text-[#0b2545] tracking-tight">Ventas</h1>
        <p className="text-[11px] text-[#4a5f7e]">Pagos físicos y online validados automáticamente.</p>
      </div>

      {/* Sub-pestañas deslizables con buen espacio táctil */}
      <div className="flex gap-1.5 overflow-x-auto pb-0.5 text-xs font-bold">
        {[
          { id: 'movimientos', label: 'Ventas' },
          { id: 'pedidos', label: 'Pedidos' },
          { id: 'boletas', label: 'Boletas' },
          { id: 'catalogo', label: 'Catálogo' },
          { id: 'liquidaciones', label: 'Abonos' }
        ].map((t) => (
          <button
            key={t.id}
            type="button"
            onClick={() => setSubTab(t.id as any)}
            className={`px-3.5 py-2 rounded-full whitespace-nowrap transition cursor-pointer border ${
              subTab === t.id
                ? 'bg-[#1a3bb0] text-white border-[#1a3bb0] shadow-xs font-black'
                : 'bg-white text-[#4a5f7e] border-[#e1e8f8]'
            }`}
          >
            {t.label}
          </button>
        ))}
      </div>

      {/* ── O1–O3 · Pedidos de Tienda, WhatsApp y Agentes IA ────────────────────────────── */}
      {subTab === 'pedidos' && <StoreOrdersPanel />}

      {/* ── V1 · Movimientos y conciliación ─────────────────────────────────────────────── */}
      {subTab === 'movimientos' && summary && (
        <>
          <div className="p-4 bg-white rounded-3xl border border-[#e1e8f8] shadow-xs space-y-3">
            <div className="flex items-center justify-between">
              <span className="text-[11px] font-black uppercase tracking-wider text-[#4a5f7e]">Total validado</span>
              <div className="flex gap-1 bg-[#eff3ff] p-0.5 rounded-xl text-[10px] font-bold">
                {(['today', 'week', 'month'] as const).map((p) => (
                  <button
                    key={p}
                    type="button"
                    onClick={() => setPeriod(p)}
                    className={`relative px-2.5 py-1 rounded-lg cursor-pointer transition-colors ${period === p ? 'text-white' : 'text-[#4a5f7e]'}`}
                  >
                    {period === p && (
                      <motion.span
                        layoutId="sales-period-pill"
                        transition={reduced ? { duration: 0 } : { type: 'spring', stiffness: 520, damping: 34 }}
                        className="absolute inset-0 rounded-lg bg-[#1a3bb0]"
                      />
                    )}
                    <span className="relative z-10">{p === 'today' ? 'Hoy' : p === 'week' ? 'Semana' : 'Mes'}</span>
                  </button>
                ))}
              </div>
            </div>

            <div className="text-3xl font-black text-[#0b2545] tabular-nums">
              <AnimatedAmount cents={summary.total_revenue_cents || 0} />
            </div>

            {/* APK-015 Exportar reporte + Cierre de caja diario + Modo Mostrador + K1 Mis cobros POS */}
            <div className="flex flex-wrap gap-1.5">
              <button
                type="button"
                onClick={() => setCounterOpen(true)}
                className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-xl bg-emerald-600 text-white text-[10px] font-bold cursor-pointer"
              >
                <ShieldCheck size={12} /> Mostrador
              </button>
              <button
                type="button"
                onClick={() => setDailyCloseOpen(true)}
                className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-xl bg-[#00248b] text-white text-[10px] font-bold cursor-pointer"
              >
                <BarChart3 size={12} /> Cierre de caja
              </button>
              <button
                type="button"
                onClick={() => setFiadoOpen(true)}
                className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-xl bg-indigo-50 text-indigo-800 border border-indigo-200 text-[10px] font-bold cursor-pointer"
              >
                <BookOpenCheck size={12} /> Fiado
              </button>
              <button
                type="button"
                onClick={() => setExpensesOpen(true)}
                className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-xl bg-rose-50 text-rose-800 border border-rose-200 text-[10px] font-bold cursor-pointer"
              >
                <Receipt size={12} /> Gastos
              </button>
              <button
                type="button"
                onClick={() => setQuickPosOpen(true)}
                className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-xl bg-teal-50 text-teal-800 border border-teal-200 text-[10px] font-bold cursor-pointer"
              >
                <ShoppingCart size={12} /> Venta rápida
              </button>
              <button
                type="button"
                onClick={() => setCrmOpen(true)}
                className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-xl bg-sky-50 text-sky-900 border border-sky-200 text-[10px] font-bold cursor-pointer"
              >
                <Users size={12} /> Clientes
              </button>
              <button
                type="button"
                onClick={() => setAccountingOpen(true)}
                className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-xl bg-violet-50 text-violet-900 border border-violet-200 text-[10px] font-bold cursor-pointer"
              >
                <FileSpreadsheet size={12} /> Contable
              </button>
              <button
                type="button"
                onClick={() => void handleExportCsv(false)}
                className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-xl bg-[#eff3ff] text-[#00248b] text-[10px] font-bold cursor-pointer"
              >
                <Download size={12} /> Exportar CSV
              </button>
              <button
                type="button"
                onClick={() => void handleExportCsv(true)}
                className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-xl bg-emerald-50 text-emerald-800 text-[10px] font-bold cursor-pointer"
              >
                <MessageCircle size={12} /> Compartir WhatsApp
              </button>
              {onOpenPosList && (
                <button
                  type="button"
                  onClick={onOpenPosList}
                  className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-xl bg-slate-100 text-[#0b2545] text-[10px] font-bold cursor-pointer"
                >
                  <CreditCard size={12} /> Cobros POS
                </button>
              )}
            </div>

            <div className="grid grid-cols-2 gap-2 pt-2 border-t border-[#e1e8f8] text-[11px]">
              <div className="p-2.5 rounded-xl bg-emerald-50/70">
                <p className="font-bold text-emerald-800">Validadas ({summary.verified?.count || 0})</p>
                <p className="text-sm font-black text-[#0b2545] mt-0.5">{soles(summary.verified?.total_cents || 0)}</p>
              </div>
              <div className="p-2.5 rounded-xl bg-amber-50/70">
                <p className="font-bold text-amber-800">Pendientes ({summary.pending?.count || 0})</p>
                <p className="text-sm font-black text-[#0b2545] mt-0.5">{soles(summary.pending?.total_cents || 0)}</p>
              </div>
            </div>

            {summary.by_channel && (
              <div className="grid grid-cols-4 gap-1.5 text-center pt-1 text-[10px]">
                <div className="p-1.5 rounded-xl bg-[#f7f9ff]">
                  <p className="text-[#4a5f7e]">Yape</p>
                  <p className="font-black text-[#0b2545]">{soles(summary.by_channel.yape_cents || 0)}</p>
                </div>
                <div className="p-1.5 rounded-xl bg-[#f7f9ff]">
                  <p className="text-[#4a5f7e]">Plin</p>
                  <p className="font-black text-[#0b2545]">{soles(summary.by_channel.plin_cents || 0)}</p>
                </div>
                <div className="p-1.5 rounded-xl bg-[#f7f9ff]">
                  <p className="text-[#4a5f7e]">POS</p>
                  <p className="font-black text-[#0b2545]">{soles(summary.by_channel.kuota_payments_cents || 0)}</p>
                </div>
                <div className="p-1.5 rounded-xl bg-[#f7f9ff]">
                  <p className="text-[#4a5f7e]">Agente</p>
                  <p className="font-black text-[#0b2545]">{soles(summary.by_channel.agent_cents || 0)}</p>
                </div>
              </div>
            )}
          </div>

          {/* v3.7 · Tendencia 7 días y Clientes frecuentes automáticos */}
          <SalesInsightsCard />

          {/* Buscador y chips de filtro por canal, estado y físico/online */}
          <div className="space-y-2">
            <div className="relative">
              <Search size={14} className="absolute left-3 top-1/2 -translate-y-1/2 text-[#4a5f7e]" />
              <input
                type="search"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Buscar por concepto, cliente u operación"
                className="w-full pl-8 pr-8 py-2.5 bg-white rounded-xl border border-[#e1e8f8] text-xs font-semibold text-[#0b2545] outline-none focus:border-[#1a3bb0]"
              />
              {search && (
                <button type="button" aria-label="Limpiar búsqueda" onClick={() => setSearch('')} className="absolute right-2 top-1/2 -translate-y-1/2 text-[#4a5f7e] cursor-pointer">
                  <X size={14} />
                </button>
              )}
            </div>

            <div className="flex gap-1.5 overflow-x-auto pb-1 text-[11px]">
              {[
                { id: 'ALL', label: 'Todos los canales' },
                { id: 'YAPE', label: 'Yape' },
                { id: 'PLIN', label: 'Plin' },
                { id: 'PAYMENT_LINK', label: 'Kuota Payments' },
                { id: 'AGENT', label: 'Agente' }
              ].map((c) => (
                <button
                  key={c.id}
                  type="button"
                  onClick={() => setChannelFilter(c.id)}
                  className={`px-3 py-1.5 rounded-xl font-bold whitespace-nowrap cursor-pointer ${
                    channelFilter === c.id ? 'bg-[#1a3bb0] text-white' : 'bg-white border border-[#e1e8f8] text-[#4a5f7e]'
                  }`}
                >
                  {c.label}
                </button>
              ))}
            </div>

            <div className="flex gap-1.5 overflow-x-auto pb-1 text-[10px]">
              {[
                { id: 'ALL', label: 'Todos los estados' },
                { id: 'VALIDATED', label: 'Validada' },
                { id: 'PENDING', label: 'Pendiente' }
              ].map((s) => (
                <button
                  key={s.id}
                  type="button"
                  onClick={() => setStatusFilter(s.id)}
                  className={`px-2.5 py-1 rounded-lg font-bold whitespace-nowrap cursor-pointer ${
                    statusFilter === s.id ? 'bg-[#0b2545] text-white' : 'bg-white border border-[#e1e8f8] text-[#4a5f7e]'
                  }`}
                >
                  {s.label}
                </button>
              ))}
              {[
                { id: 'ALL', label: 'Físico + Online' },
                { id: 'PHYSICAL', label: 'Físico' },
                { id: 'ONLINE', label: 'Online' }
              ].map((t) => (
                <button
                  key={t.id}
                  type="button"
                  onClick={() => setTypeFilter(t.id)}
                  className={`px-2.5 py-1 rounded-lg font-bold whitespace-nowrap cursor-pointer ${
                    typeFilter === t.id ? 'bg-indigo-700 text-white' : 'bg-white border border-[#e1e8f8] text-[#4a5f7e]'
                  }`}
                >
                  {t.label}
                </button>
              ))}
            </div>
          </div>

          <div className="space-y-2">
            {sales.length === 0 ? (
              <div className="p-6 bg-white rounded-2xl border border-dashed border-[#c5cfe8] text-center text-xs text-[#4a5f7e]">
                No hay pagos que coincidan con este filtro. Recuerda que en Kuota v2 todas las ventas se validan desde pagos reales.
              </div>
            ) : (
              sales.map((sale) => {
                const pending = sale.status === 'PENDING';
                return (
                  <button
                    key={sale.id}
                    type="button"
                    onClick={() => void openDetail(sale.id)}
                    className="w-full p-3 bg-white rounded-2xl border border-[#e1e8f8] hover:border-[#b6ccfd] flex items-center justify-between gap-2 text-left cursor-pointer transition"
                  >
                    <div className="flex items-center gap-2.5 min-w-0">
                      <div className="w-9 h-9 rounded-xl bg-[#eff3ff] text-[#1a3bb0] flex items-center justify-center shrink-0">
                        <ShoppingBag size={16} />
                      </div>
                      <div className="min-w-0">
                        <p className="text-xs font-bold text-[#0b2545] truncate">{sale.concept || 'Venta'}</p>
                        <p className="text-[10px] text-[#4a5f7e] truncate">
                          {saleChannelLabel(sale.source)} · {sale.channel_type === 'ONLINE' ? 'Online' : 'Físico'}
                          {sale.boleta_number ? ` · ${sale.boleta_number}` : ''}
                        </p>
                      </div>
                    </div>
                    <div className="text-right shrink-0">
                      <p className="text-xs font-black text-[#0b2545] tabular-nums">{soles(sale.amount_cents)}</p>
                      <span className={`text-[10px] font-bold px-1.5 py-0.5 rounded-full ${pending ? 'bg-amber-100 text-amber-800' : 'bg-emerald-50 text-emerald-700'}`}>
                        {pending ? 'Pendiente' : 'Validada'}
                      </span>
                    </div>
                  </button>
                );
              })
            )}
          </div>
        </>
      )}

      {/* ── V7 · Boletas electrónicas automáticas (Kuota Payments) ──────────────────────── */}
      {subTab === 'boletas' && (
        <div className="space-y-3">
          {boletas?.ruc_required ? (
            <div className="p-5 rounded-3xl bg-white border border-amber-200 text-center space-y-3">
              <div className="w-12 h-12 mx-auto rounded-2xl bg-amber-100 text-amber-700 flex items-center justify-center">
                <Lock size={22} />
              </div>
              <span className="inline-block px-2.5 py-0.5 rounded-full bg-amber-100 text-amber-900 text-[10px] font-black">Requiere RUC</span>
              <h2 className="text-base font-black text-[#0b2545]">Boletas automáticas con Kuota Payments</h2>
              <p className="text-xs text-[#4a5f7e]">
                Al formalizar tu comercio, Kuota Payments genera y envía la boleta electrónica sola al confirmarse cada pago.
              </p>
              {onOpenFormalize && (
                <button type="button" onClick={onOpenFormalize} className="w-full py-3 rounded-2xl bg-[#1a3bb0] text-white font-black text-xs cursor-pointer">
                  Formalizar mi negocio
                </button>
              )}
            </div>
          ) : (
            <>
              <div className="p-3 rounded-2xl bg-[#eff3ff] text-xs text-[#0b2545] flex items-center gap-2">
                <FileText size={16} className="text-[#1a3bb0] shrink-0" />
                <span>Generadas automáticamente por Kuota Payments (Serie <strong>{boletas?.series || 'B001'}</strong>).</span>
              </div>
              {(!boletas || boletas.items.length === 0) ? (
                <div className="p-6 bg-white rounded-2xl border border-dashed border-[#c5cfe8] text-center text-xs text-[#4a5f7e]">
                  Aún no hay boletas emitidas. Cada cobro confirmado en Kuota Payments genera su boleta aquí.
                </div>
              ) : (
                boletas.items.map((b) => (
                  <div key={b.id} className="p-3.5 bg-white rounded-2xl border border-[#e1e8f8] flex items-center justify-between gap-2">
                    <div className="min-w-0">
                      <p className="text-xs font-black text-[#0b2545]">{b.number}</p>
                      <p className="text-[11px] text-[#4a5f7e] truncate">{b.customer_name || 'Cliente'} · {b.concept}</p>
                      <p className="text-[10px] text-emerald-700 font-bold">{boletaStatusLabel(b.provider_status)}</p>
                    </div>
                    <div className="text-right shrink-0 space-y-1">
                      <p className="text-xs font-black text-[#0b2545]">{soles(b.amount_cents)}</p>
                      <div className="flex items-center justify-end gap-1">
                        <button
                          type="button"
                          onClick={() => void handleOpenBoletaPdf(b)}
                          className="inline-flex items-center gap-1 px-2 py-1 rounded-lg bg-slate-100 text-[#0b2545] text-[10px] font-bold cursor-pointer"
                        >
                          <Download size={11} /> PDF
                        </button>
                        <button
                          type="button"
                          onClick={() => void handleResendBoleta(b.id)}
                          className="inline-flex items-center gap-1 px-2 py-1 rounded-lg bg-[#eff3ff] text-[#1a3bb0] text-[10px] font-bold cursor-pointer"
                        >
                          <Send size={11} /> Reenviar
                        </button>
                      </div>
                    </div>
                  </div>
                ))
              )}
            </>
          )}
        </div>
      )}

      {/* ── V5 · Mi catálogo (2 columnas: producto y precio; alimenta al agente) ─────────── */}
      {subTab === 'catalogo' && (
        <div className="space-y-3">
          <div className="p-3 rounded-2xl bg-[#eff3ff] text-xs text-[#0b2545] flex items-center gap-2">
            <Package size={16} className="text-[#1a3bb0] shrink-0" />
            <span>Alimenta a tu Agente WhatsApp y a tu futura Tienda ({catalog.length}/50 ítems).</span>
          </div>

          <form onSubmit={handleAddCatalogProduct} className="p-3.5 bg-white rounded-2xl border border-[#e1e8f8] space-y-2.5">
            <div className="grid grid-cols-3 gap-2">
              <input
                type="text"
                value={newProdName}
                onChange={(e) => setNewProdName(e.target.value)}
                placeholder="Producto (ej. Polo Pima)"
                className="col-span-2 px-3 py-2 rounded-xl border border-[#c5cfe8] text-xs font-semibold outline-none focus:border-[#1a3bb0]"
              />
              <input
                type="number"
                step="0.01"
                min="0.50"
                value={newProdPrice}
                onChange={(e) => setNewProdPrice(e.target.value)}
                placeholder="S/ 0.00"
                className="px-3 py-2 rounded-xl border border-[#c5cfe8] text-xs font-bold outline-none focus:border-[#1a3bb0]"
              />
            </div>
            <div className="grid grid-cols-3 gap-2">
              <input
                type="text"
                value={newProdBarcode}
                onChange={(e) => setNewProdBarcode(e.target.value)}
                placeholder="Código barras (opc.)"
                className="col-span-2 px-3 py-2 rounded-xl border border-[#c5cfe8] text-xs font-mono outline-none focus:border-[#1a3bb0]"
              />
              <input
                type="number"
                min="0"
                value={newProdStock}
                onChange={(e) => setNewProdStock(e.target.value)}
                placeholder="Stock"
                className="px-3 py-2 rounded-xl border border-[#c5cfe8] text-xs font-bold outline-none focus:border-[#1a3bb0]"
              />
            </div>
            <button
              type="submit"
              disabled={savingProd}
              className="w-full py-2.5 rounded-xl bg-[#1a3bb0] text-white text-xs font-black flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-60"
            >
              <Plus size={14} /> Agregar a Mi catálogo
            </button>
          </form>

          <div className="bg-white rounded-2xl border border-[#e1e8f8] overflow-hidden">
            <div className="grid grid-cols-12 px-3.5 py-2 bg-[#f7f9ff] border-b border-[#e1e8f8] text-[10px] font-black uppercase text-[#4a5f7e]">
              <span className="col-span-6">Producto</span>
              <span className="col-span-4 text-right">Precio</span>
              <span className="col-span-2 text-right">Editar</span>
            </div>
            {catalog.length === 0 ? (
              <p className="p-5 text-center text-xs text-[#4a5f7e]">Aún no tienes productos en tu catálogo.</p>
            ) : (
              catalog.map((p) =>
                editingProdId === p.id ? (
                  <div key={p.id} className="p-2.5 border-b last:border-b-0 border-[#f0f4ff] bg-[#f7f9ff] space-y-2">
                    <div className="grid grid-cols-3 gap-2">
                      <input
                        type="text"
                        value={editProdName}
                        onChange={(e) => setEditProdName(e.target.value)}
                        aria-label="Nombre del producto"
                        className="col-span-2 px-2.5 py-1.5 rounded-xl bg-white border border-[#1a3bb0] text-xs font-bold outline-none"
                      />
                      <input
                        type="number"
                        step="0.01"
                        min="0.50"
                        value={editProdPrice}
                        onChange={(e) => setEditProdPrice(e.target.value)}
                        aria-label="Precio en soles"
                        className="px-2.5 py-1.5 rounded-xl bg-white border border-[#1a3bb0] text-xs font-black outline-none"
                      />
                    </div>
                    <div className="grid grid-cols-3 gap-2">
                      <input
                        type="text"
                        value={editProdBarcode}
                        onChange={(e) => setEditProdBarcode(e.target.value)}
                        placeholder="Código barras"
                        className="col-span-2 px-2.5 py-1.5 rounded-xl bg-white border border-[#c5cfe8] text-xs font-mono outline-none"
                      />
                      <input
                        type="number"
                        min="0"
                        value={editProdStock}
                        onChange={(e) => setEditProdStock(e.target.value)}
                        placeholder="Stock"
                        className="px-2.5 py-1.5 rounded-xl bg-white border border-[#c5cfe8] text-xs font-bold outline-none"
                      />
                    </div>
                    <div className="flex justify-end gap-1.5">
                      <button
                        type="button"
                        onClick={() => setEditingProdId(null)}
                        className="px-3 py-1 rounded-lg bg-white border border-[#d3dcf2] text-[11px] font-bold text-[#4a5f7e] cursor-pointer"
                      >
                        Cancelar
                      </button>
                      <button
                        type="button"
                        disabled={savingProd}
                        onClick={() => void handleSaveEditProduct(p.id)}
                        className="px-3 py-1 rounded-lg bg-[#1a3bb0] text-white text-[11px] font-black cursor-pointer disabled:opacity-60"
                      >
                        Guardar
                      </button>
                    </div>
                  </div>
                ) : (
                  <div key={p.id} className="grid grid-cols-12 items-center px-3.5 py-2.5 border-b last:border-b-0 border-[#f0f4ff] text-xs">
                    <div className="col-span-6 min-w-0 pr-1">
                      <p className="font-bold text-[#0b2545] truncate">{p.name}</p>
                      {(p.stock !== null && p.stock !== undefined) || p.barcode ? (
                        <div className="flex items-center gap-1.5 mt-0.5 flex-wrap">
                          {p.stock !== null && p.stock !== undefined && (
                            <span
                              className={`text-[9.5px] font-black px-1.5 py-0.5 rounded-full ${
                                Number(p.stock) <= 3 ? 'bg-amber-100 text-amber-800' : 'bg-slate-100 text-slate-600'
                              }`}
                            >
                              Stock: {p.stock}
                            </span>
                          )}
                          {p.barcode && <span className="text-[9.5px] font-mono text-[#4a5f7e]">{p.barcode}</span>}
                        </div>
                      ) : null}
                    </div>
                    <span className="col-span-4 text-right font-black text-[#1a3bb0] tabular-nums">{soles(p.price_cents)}</span>
                    <div className="col-span-2 flex justify-end items-center gap-2">
                      <button
                        type="button"
                        onClick={() => startEditProduct(p)}
                        aria-label={`Editar ${p.name}`}
                        className="text-[#1a3bb0] hover:text-[#00248b] cursor-pointer"
                      >
                        <Pencil size={13} />
                      </button>
                      <button
                        type="button"
                        onClick={() => void handleDeleteProduct(p.id)}
                        aria-label={`Eliminar ${p.name}`}
                        className="text-slate-400 hover:text-red-600 cursor-pointer"
                      >
                        <Trash2 size={14} />
                      </button>
                    </div>
                  </div>
                )
              )
            )}
          </div>
        </div>
      )}

      {/* ── L1 · Liquidaciones 48 h ──────────────────────────────────────────────────────── */}
      {subTab === 'liquidaciones' && (
        <div className="space-y-3">
          {settlements?.ruc_required ? (
            <div className="p-5 rounded-3xl bg-white border border-amber-200 text-center space-y-3">
              <div className="w-12 h-12 mx-auto rounded-2xl bg-amber-100 text-amber-700 flex items-center justify-center"><Lock size={22} /></div>
              <h2 className="text-base font-black text-[#0b2545]">Liquidaciones en 48 h</h2>
              <p className="text-xs text-[#4a5f7e]">Disponibles para comercios formales que cobran con Kuota POS.</p>
              {onOpenFormalize && (
                <button type="button" onClick={onOpenFormalize} className="w-full py-3 rounded-2xl bg-[#1a3bb0] text-white font-black text-xs cursor-pointer">
                  Formalizar mi negocio
                </button>
              )}
            </div>
          ) : (
            <>
              <div className="p-4 rounded-2xl bg-white border border-[#e1e8f8] space-y-2.5">
                <div className="flex items-center justify-between">
                  <div>
                    <p className="text-[10px] font-bold uppercase text-[#4a5f7e]">Por abonar en 48 h</p>
                    <p className="text-xl font-black text-[#00248b]">{soles(settlements?.pending_48h_cents || 0)}</p>
                    <p className="text-[10px] text-[#4a5f7e] mt-0.5">{settlements?.destination_account || 'Cuenta bancaria registrada'}</p>
                  </div>
                  <Landmark size={24} className="text-[#1a3bb0]" />
                </div>
                {(settlements?.items ?? []).length > 0 && (
                  <button
                    type="button"
                    onClick={() => void handleExportSettlementsCsv()}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-[#eff3ff] text-[#00248b] text-[11px] font-bold cursor-pointer"
                  >
                    <Download size={12} /> Descargar liquidaciones CSV
                  </button>
                )}
              </div>
              {(settlements?.items ?? []).length === 0 ? (
                <div className="p-5 bg-white rounded-2xl border border-dashed border-[#c5cfe8] text-center text-xs text-[#4a5f7e]">
                  Aún no tienes liquidaciones de Kuota POS.
                </div>
              ) : (
                settlements.items.map((it: any) => {
                  const statusTone =
                    it.status === 'ABONADO'
                      ? 'bg-emerald-50 text-emerald-700'
                      : it.status === 'RECHAZADO' || it.status === 'DEVUELTO'
                        ? 'bg-red-50 text-red-700'
                        : 'bg-amber-50 text-amber-800';
                  return (
                    <div key={it.sale_id} className="p-3.5 bg-white rounded-2xl border border-[#e1e8f8] space-y-1.5 text-xs">
                      <div className="flex justify-between font-black text-[#0b2545] gap-2">
                        <span className="truncate">{it.concept}</span>
                        <span className="text-emerald-700 shrink-0 tabular-nums">{soles(it.net_cents)}</span>
                      </div>
                      <div className="flex justify-between items-center text-[10px] text-[#4a5f7e] gap-2">
                        <span>Bruto {soles(it.gross_cents)} · Comisión {soles(it.fee_cents)}</span>
                        <span className={`px-2 py-0.5 rounded-full font-bold shrink-0 ${statusTone}`}>{it.status}</span>
                      </div>
                      <div className="flex justify-between items-center text-[10px] text-[#4a5f7e] pt-0.5 border-t border-[#f0f4ff] gap-2">
                        <span>
                          {it.occurred_at
                            ? new Date(it.occurred_at).toLocaleDateString('es-PE', { day: '2-digit', month: 'short', year: 'numeric' })
                            : '—'}
                        </span>
                        <span className="truncate text-right font-semibold">{it.destination_account || settlements?.destination_account || '—'}</span>
                      </div>
                      {it.rejection_reason && (
                        <p className="text-[10px] text-red-700 bg-red-50/70 rounded-lg px-2 py-1 mt-1">
                          Motivo: {it.rejection_reason}
                        </p>
                      )}
                    </div>
                  );
                })
              )}
            </>
          )}
        </div>
      )}

      {/* ── V2 · Modal Detalle de venta ─────────────────────────────────────────────────── */}
      <AnimatePresence>
        {detail && (
          <motion.div
            initial={reduced ? false : { opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={reduced ? undefined : { opacity: 0 }}
            transition={{ duration: 0.16 }}
            className="fixed inset-0 z-50 bg-black/45 flex items-end justify-center"
            onClick={() => setDetail(null)}
          >
            <motion.div
              ref={detailRef}
              role="dialog"
              aria-modal="true"
              aria-label="Detalle de venta"
              initial={reduced ? false : { y: '100%' }}
              animate={{ y: 0 }}
              exit={reduced ? undefined : { y: '100%' }}
              transition={{ type: 'spring', stiffness: 400, damping: 34 }}
              onClick={(e) => e.stopPropagation()}
              className="w-full max-w-md bg-white rounded-t-3xl p-5 pb-7 space-y-4"
            >
              <div className="flex items-center justify-between">
                <h3 className="text-base font-black text-[#0b2545]">Detalle de venta</h3>
                <button type="button" aria-label="Cerrar detalle" onClick={() => setDetail(null)} className="w-8 h-8 rounded-full bg-[#eff3ff] flex items-center justify-center text-[#4a5f7e] cursor-pointer">
                  <X size={16} />
                </button>
              </div>
              <div className="text-center py-2">
                <p className="text-3xl font-black text-[#00248b] tabular-nums">{soles(detail.amount_cents)}</p>
                <span className="inline-flex items-center gap-1 mt-1 px-2.5 py-0.5 rounded-full bg-emerald-50 text-emerald-700 text-[11px] font-bold">
                  <CheckCircle2 size={12} /> {detail.status === 'PENDING' ? 'Pendiente' : 'Validada'}
                </span>
              </div>
              <div className="p-3.5 rounded-2xl bg-[#f7f9ff] border border-[#e1e8f8] space-y-1.5 text-xs">
                <div className="flex justify-between gap-2"><span className="text-[#4a5f7e]">Canal</span><strong className="text-[#0b2545]">{saleChannelLabel(detail.source)}</strong></div>
                <div className="flex justify-between gap-2"><span className="text-[#4a5f7e]">Concepto</span><strong className="text-[#0b2545] text-right">{detail.concept || '—'}</strong></div>
                {detail.matched_product && (
                  <div className="flex justify-between gap-2">
                    <span className="text-[#4a5f7e]">Producto (Mi catálogo)</span>
                    <strong className="text-[#1a3bb0] text-right">{detail.matched_product.name}</strong>
                  </div>
                )}
                {detail.payer_name && <div className="flex justify-between gap-2"><span className="text-[#4a5f7e]">Cliente</span><strong className="text-[#0b2545] text-right">{detail.payer_name}</strong></div>}
                {detail.operation_ref && <div className="flex justify-between gap-2"><span className="text-[#4a5f7e]">Operación</span><strong className="font-mono text-[#0b2545]">{detail.operation_ref}</strong></div>}
                <div className="flex justify-between gap-2"><span className="text-[#4a5f7e]">Fecha y hora</span><strong className="text-[#0b2545]">{new Date(detail.occurred_at).toLocaleString('es-PE')}</strong></div>
              </div>

              {/* v3.8 · Comprobante visual PNG (WhatsApp) + Ticket térmico 58mm */}
              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  onClick={() => void handleShareReceiptPng(detail)}
                  className="py-2.5 px-3 rounded-2xl bg-gradient-to-r from-[#00248b] to-[#1a3bb0] text-white text-xs font-black flex items-center justify-center gap-1.5 shadow-sm cursor-pointer"
                >
                  <ImageIcon size={14} /> Comprobante PNG
                </button>
                <button
                  type="button"
                  onClick={() => void handlePrintThermalTicket(detail)}
                  className="py-2.5 px-3 rounded-2xl bg-[#eff3ff] border border-[#d3dcf2] text-[#00248b] text-xs font-black flex items-center justify-center gap-1.5 cursor-pointer"
                >
                  <Printer size={14} /> Ticket 58 mm
                </button>
              </div>

              {detail.boleta && (
                <div className="p-3.5 rounded-2xl bg-emerald-50 border border-emerald-200 flex items-center justify-between gap-2">
                  <div>
                    <p className="text-[10px] font-black uppercase text-emerald-800">Boleta automática Kuota Payments</p>
                    <p className="text-sm font-black text-[#0b2545]">{detail.boleta.number}</p>
                  </div>
                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => void handleOpenBoletaPdf(detail.boleta)}
                      className="px-2.5 py-2 rounded-xl bg-white border border-emerald-200 text-emerald-800 text-xs font-bold flex items-center gap-1 cursor-pointer"
                    >
                      <Download size={13} /> PDF
                    </button>
                    <button
                      type="button"
                      onClick={() => void handleResendBoleta(detail.boleta.id)}
                      className="px-3 py-2 rounded-xl bg-emerald-700 text-white text-xs font-bold flex items-center gap-1 cursor-pointer"
                    >
                      <Send size={13} /> Reenviar
                    </button>
                  </div>
                </div>
              )}
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* ── V7 · Modal Vista previa de Boleta Electrónica (in-app seguro para Android WebView) ── */}
      <AnimatePresence>
        {boletaPreview && (
          <motion.div
            initial={reduced ? false : { opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={reduced ? undefined : { opacity: 0 }}
            transition={{ duration: 0.16 }}
            className="fixed inset-0 z-[55] bg-black/55 flex items-end justify-center"
            onClick={() => setBoletaPreview(null)}
          >
            <motion.div
              ref={boletaPreviewRef}
              role="dialog"
              aria-modal="true"
              aria-label={`Comprobante ${boletaPreview.number}`}
              initial={reduced ? false : { y: '100%' }}
              animate={{ y: 0 }}
              exit={reduced ? undefined : { y: '100%' }}
              transition={{ type: 'spring', stiffness: 400, damping: 34 }}
              onClick={(e) => e.stopPropagation()}
              className="w-full max-w-md bg-white rounded-t-3xl p-4 pb-6 space-y-3"
            >
              <div className="flex items-center justify-between">
                <div>
                  <p className="text-[10px] font-black uppercase text-[#1a3bb0]">Comprobante electrónico</p>
                  <h3 className="text-base font-black text-[#0b2545]">{boletaPreview.number}</h3>
                </div>
                <button
                  type="button"
                  aria-label="Cerrar comprobante"
                  onClick={() => setBoletaPreview(null)}
                  className="w-8 h-8 rounded-full bg-[#eff3ff] flex items-center justify-center text-[#4a5f7e] cursor-pointer"
                >
                  <X size={16} />
                </button>
              </div>
              <iframe
                title={`Vista previa ${boletaPreview.number}`}
                srcDoc={boletaPreview.html}
                sandbox=""
                className="w-full h-[58vh] rounded-2xl border border-[#e1e8f8] bg-white"
              />
              <button
                type="button"
                onClick={() => void handleShareBoletaFile()}
                className="w-full h-11 rounded-full bg-gradient-to-r from-[#00248b] to-[#1a3bb0] text-white text-xs font-black flex items-center justify-center gap-2 cursor-pointer"
              >
                <Share2 size={15} /> {Capacitor.isNativePlatform() ? 'Compartir / Guardar comprobante' : 'Descargar comprobante'}
              </button>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>

      <DailyCloseSheet
        open={dailyCloseOpen}
        onClose={() => setDailyCloseOpen(false)}
        onOpenExpenses={() => setExpensesOpen(true)}
      />
      <CounterModeSheet open={counterOpen} onClose={() => setCounterOpen(false)} />
      <FiadoSheet open={fiadoOpen} onClose={() => setFiadoOpen(false)} onDataChanged={loadSummary} />
      <ExpensesSheet open={expensesOpen} onClose={() => setExpensesOpen(false)} />
      <CustomerCrmSheet open={crmOpen} onClose={() => setCrmOpen(false)} />
      <AccountingMonthlySheet open={accountingOpen} onClose={() => setAccountingOpen(false)} />
      <BarcodeQuickPosSheet
        open={quickPosOpen}
        onClose={() => setQuickPosOpen(false)}
        onSaleCompleted={() => {
          loadSummary();
          api
            .getProducts()
            .then((list) => setCatalog(Array.isArray(list) ? list : list?.products ?? []))
            .catch(() => {});
        }}
      />
    </PullToRefresh>
  );
};
