// K3–K5 · Monto y productos de Mi catálogo (V5), QR/código 360pay (K4), recordatorios WhatsApp y Pago recibido (K5).
import React, { useState, useEffect, useRef } from 'react';
import { motion, useReducedMotion } from 'framer-motion';
import { api, ApiError } from '../../api/client';
import { v2Api } from '../../api/v2';
import { profilesApi } from '../../api/profiles';
import { isCancelled, newIdempotencyKey, paymentsApi, type PaymentLink } from '../../api/payments';
import { dispatchEmergingAlert } from '../../services/notificationAlerts';
import { SuccessBurst } from '../../components/SuccessBurst';
import { track } from '../../lib/analytics';
import {
  ArrowRight,
  Copy,
  ArrowLeft,
  ShieldCheck,
  Clock,
  XCircle,
  Hourglass,
  Share2,
  Store,
  MessageCircle,
  Link2,
  Lock,
  Phone,
  User,
  Package,
  QrCode as QrIcon,
  Plus,
  BadgeCheck,
  RefreshCw,
  FileText,
  Bell,
  ListChecks
} from 'lucide-react';
import { useToast } from '../../components/toast-context';
import { QrCode } from '../../components/QrCode';
import { MIN_AMOUNT_CENTS, localQuote } from '../../config/fee';
import type { ChargeContact } from './CobrosHubScreen';

interface PaymentLinkScreenProps {
  onBack: () => void;
  onNavigateTab: (tab: string) => void;
  onOpenPosList?: () => void;
  contact?: ChargeContact | null;
  initialAmountCents?: number | null;
  initialConcept?: string | null;
}

const formatSoles = (cents: number) =>
  `S/ ${(cents / 100).toLocaleString('es-PE', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const formatWhen = (iso: string) =>
  new Date(iso).toLocaleString('es-PE', {
    timeZone: 'America/Lima',
    weekday: 'short',
    day: 'numeric',
    month: 'short',
    hour: 'numeric',
    minute: '2-digit'
  });

const Field: React.FC<{ icon: React.ReactNode; label: string; children: React.ReactNode }> = ({ icon, label, children }) => (
  <label className="block space-y-1.5">
    <span className="text-[11px] font-bold text-[#4a5f7e] tracking-wide">{label}</span>
    <span className="flex items-center gap-2.5 h-12 px-3.5 rounded-2xl bg-[#eff3ff] text-[#4a5f7e] focus-within:ring-2 focus-within:ring-[#1a3bb0]/40">
      {icon}
      {children}
    </span>
  </label>
);

export const PaymentLinkScreen: React.FC<PaymentLinkScreenProps> = ({
  onBack,
  onNavigateTab,
  onOpenPosList,
  contact = null,
  initialAmountCents = null,
  initialConcept = null
}) => {
  const toast = useToast();
  const reduced = useReducedMotion();
  const [amountStr, setAmountStr] = useState<string>(initialAmountCents ? String((initialAmountCents / 100).toFixed(2)) : '50');
  const [concept, setConcept] = useState<string>(initialConcept ?? '');
  const [catalog, setCatalog] = useState<Array<{ id: string; name: string; price_cents: number }>>([]);
  const [selectedProductId, setSelectedProductId] = useState<string | null>(null);
  const [apiQuote, setApiQuote] = useState<{ amount_cents: number; fee_cents: number; net_cents: number } | null>(null);
  const [link, setLink] = useState<PaymentLink | null>(null);
  const [expiredLink, setExpiredLink] = useState<PaymentLink | null>(null);
  const [loading, setLoading] = useState<boolean>(false);
  const [paying, setPaying] = useState<boolean>(false);
  const [schedulingRem, setSchedulingRem] = useState<boolean>(false);
  const [remindersScheduled, setRemindersScheduled] = useState<boolean>(false);
  const [paymentSuccess, setPaymentSuccess] = useState<boolean>(false);
  const [buyerName, setBuyerName] = useState<string>(contact?.name ?? '');
  const [buyerPhone, setBuyerPhone] = useState<string>(contact?.phone ?? '');
  const [businessName, setBusinessName] = useState<string | null>(null);
  const [isSandbox, setIsSandbox] = useState<boolean>(false);
  const pendingKey = useRef<{ fingerprint: string; key: string } | null>(null);

  useEffect(() => {
    profilesApi.access().then((a) => setBusinessName(a.business_name)).catch(() => {});
    v2Api.getHealth().then((h) => setIsSandbox(Boolean(h?.sandbox))).catch(() => {});
    api
      .getProducts()
      .then((res: any) => {
        const list = Array.isArray(res) ? res : res?.products ?? res?.data ?? [];
        setCatalog(list.slice(0, 12));
      })
      .catch(() => {});
  }, []);

  useEffect(() => {
    if (paymentSuccess) {
      void dispatchEmergingAlert({
        title: `¡Cobro POS recibido! ${formatSoles(link?.amount_cents ?? 0)}`,
        body: `${link?.concept || 'Pago confirmado'} · Boleta electrónica emitida.`,
        kind: 'payment',
        channel: 'payments',
        openTab: 'ventas',
        showInAppBanner: false
      });
      track('pos_charge_paid', { amount_cents: link?.amount_cents ?? 0 });
    }
  }, [paymentSuccess, link?.amount_cents, link?.concept]);

  const amountNumber = parseFloat(amountStr) || 0;
  const amountCents = Math.round(amountNumber * 100);

  const quote =
    amountCents <= 0
      ? null
      : apiQuote && apiQuote.amount_cents === amountCents
        ? apiQuote
        : localQuote(amountCents);

  useEffect(() => {
    if (amountCents < MIN_AMOUNT_CENTS) return;
    let alive = true;
    const t = window.setTimeout(() => {
      api
        .quotePaymentLink(amountCents)
        .then((q) => alive && setApiQuote({ ...q, amount_cents: q.amount_cents ?? amountCents }))
        .catch(() => {});
    }, 200);
    return () => {
      alive = false;
      clearTimeout(t);
    };
  }, [amountCents]);

  const linkId = link?.id;
  const watching = !!link && link.status === 'ACTIVE' && !paymentSuccess;
  useEffect(() => {
    if (!watching || !linkId) return;
    const timer = window.setInterval(() => {
      paymentsApi
        .pollLink(linkId)
        .then((l) => {
          if (l.status === 'PAID') {
            setPaymentSuccess(true);
          } else if (l.status === 'EXPIRED') {
            setExpiredLink(l);
            setLink(null);
            toast.info('El link venció sin pago. Puedes regenerar el cobro en un toque.');
          } else if (l.status === 'CANCELLED') {
            toast.info('El link fue cancelado.');
            setLink(null);
          }
        })
        .catch(() => {});
    }, 4000);
    return () => clearInterval(timer);
  }, [watching, linkId, toast]);

  const handleQuickAdd = (val: number) => {
    const current = parseFloat(amountStr) || 0;
    setAmountStr(String(current + val));
  };

  const handlePickCatalogItem = (item: { id: string; name: string; price_cents: number }) => {
    setSelectedProductId(item.id);
    setAmountStr((item.price_cents / 100).toFixed(2));
    setConcept(item.name);
  };

  const reportError = (err: unknown, fallback: string) => {
    if (isCancelled(err)) return;
    toast.error(err instanceof Error && err.message ? err.message : fallback);
  };

  const handleCreateAndIssue = async (forceNewKey = false) => {
    if (amountCents < MIN_AMOUNT_CENTS) return;
    const finalConcept = concept.trim() || 'Cobro de venta';
    const fingerprint = `${amountCents}|${finalConcept}`;
    if (forceNewKey || pendingKey.current?.fingerprint !== fingerprint) {
      pendingKey.current = { fingerprint, key: newIdempotencyKey() };
    }
    setLoading(true);
    setExpiredLink(null);
    setRemindersScheduled(false);
    try {
      const draft = await paymentsApi.createLink(
        {
          amount_cents: amountCents,
          concept: finalConcept,
          ...(selectedProductId ? { product_id: selectedProductId, quantity: 1 } : {})
        },
        pendingKey.current.key
      );
      // Guardar datos del cliente en borrador para historial y puntualidad en K6
      if (draft.status === 'DRAFT' && (buyerName.trim() || buyerPhone.trim())) {
        await paymentsApi
          .setCustomer(draft.id, {
            customer_name: buyerName.trim() || undefined,
            customer_phone: buyerPhone.replace(/\D/g, '') || undefined
          })
          .catch(() => {});
      }
      if (draft.status === 'ON_HOLD') {
        setLink(draft);
        pendingKey.current = null;
        return;
      }
      const issued = await paymentsApi.issueLink(draft.id);
      setLink(issued);
      pendingKey.current = null;
      track('pos_charge_created', { amount_cents: amountCents, has_catalog_item: !!selectedProductId });
    } catch (err) {
      reportError(err, 'No pudimos generar el cobro.');
    } finally {
      setLoading(false);
    }
  };

  const handleScheduleReminders = async () => {
    if (!link) return;
    setSchedulingRem(true);
    try {
      await paymentsApi.scheduleReminders(link.id, 'AUTO_PAIR');
      setRemindersScheduled(true);
      toast.success('Recordatorios programados (1 h antes y al vencer).');
    } catch (err) {
      reportError(err, 'No pudimos programar los recordatorios.');
    } finally {
      setSchedulingRem(false);
    }
  };

  const handleCopy = async () => {
    if (!link?.url) return;
    try {
      await navigator.clipboard.writeText(link.url);
      toast.success('Link de cobro copiado');
    } catch {
      toast.error('No se pudo copiar.');
    }
  };

  const handleCopyCode = async () => {
    const code = link?.payment_code ?? link?.code;
    if (!code) return;
    try {
      await navigator.clipboard.writeText(code);
      toast.success(link?.payment_code ? 'Código 360pay copiado' : 'Código de pago copiado');
    } catch {
      toast.error('No se pudo copiar el código.');
    }
  };

  const handleShare = async () => {
    if (!link?.url) return;
    try {
      await navigator.share({
        title: 'Cobro Kuota',
        text: `${link.concept ?? 'Cobro'} · ${formatSoles(link.amount_cents)}`,
        url: link.url
      });
    } catch {
      /* cancelado */
    }
  };

  const handleCancel = async () => {
    if (!link) return;
    try {
      await paymentsApi.cancelLink(link.id);
      toast.info('Cancelaste el cobro.');
      setLink(null);
    } catch (err) {
      reportError(err, 'No pudimos cancelar el link.');
    }
  };

  const handleSimulateClientPay = async () => {
    if (!link?.code) return;
    setPaying(true);
    try {
      const r = await paymentsApi.sandboxPay(link.code, 'YAPE');
      if (r.webhook.status === 'PROCESSED') setPaymentSuccess(true);
      else toast.error(`El pago fue rechazado (${r.webhook.reason ?? 'sin detalle'}).`);
    } catch (err) {
      if (err instanceof ApiError && err.code === 'LINK_ALREADY_PAID') {
        setPaymentSuccess(true);
        return;
      }
      reportError(err, 'Error al procesar el pago simulado.');
    } finally {
      setPaying(false);
    }
  };

  const resetFlow = () => {
    setLink(null);
    setExpiredLink(null);
    setPaymentSuccess(false);
    setRemindersScheduled(false);
  };

  const canShare = typeof navigator !== 'undefined' && typeof navigator.share === 'function';
  const [etaDate] = useState(() =>
    new Date(Date.now() + 48 * 3600_000).toLocaleDateString('es-PE', {
      timeZone: 'America/Lima',
      weekday: 'short',
      day: 'numeric',
      month: 'short'
    })
  );

  const buyerDigits = buyerPhone.replace(/\D/g, '').replace(/^51(?=\d{9}$)/, '');
  const whatsappHref = link?.url
    ? `https://wa.me/${buyerDigits.length === 9 ? '51' + buyerDigits : ''}?text=${encodeURIComponent(
        `Hola${buyerName.trim() ? ' ' + buyerName.trim() : ''}, te envío el código y link para pagar ${formatSoles(link.amount_cents)}${link.concept ? ' por ' + link.concept : ''}${link.payment_code ? ` (Código: ${link.payment_code})` : ''}: ${link.url}`
      )}`
    : '';
  const fieldInput = 'flex-1 min-w-0 bg-transparent outline-none text-sm font-semibold text-[#0b2545] placeholder:text-[#4a5f7e]/70';

  return (
    <div className="flex-1 p-4 space-y-3.5 bg-[#f9f9ff] flex flex-col overflow-y-auto pb-8">
      {/* Encabezado */}
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-2.5">
          <button
            type="button"
            onClick={onBack}
            aria-label="Volver"
            className="w-9 h-9 rounded-full bg-white border border-[#e1e8f8] flex items-center justify-center text-[#1a3bb0] active:scale-95 transition shadow-xs cursor-pointer"
          >
            <ArrowLeft size={18} aria-hidden="true" />
          </button>
          <h1 className="text-base font-black text-[#0b2545] tracking-tight">Cobrar con Kuota POS</h1>
        </div>
        {onOpenPosList && (
          <button
            type="button"
            onClick={onOpenPosList}
            className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-full bg-[#eff3ff] text-[#1a3bb0] text-[11px] font-bold cursor-pointer"
          >
            <ListChecks size={13} /> Mis cobros
          </button>
        )}
      </div>

      {/* Terminal activo */}
      <div className="flex items-center gap-3 p-3 rounded-3xl bg-[#eff3ff]">
        <span className="w-10 h-10 rounded-2xl bg-[#b6ccfd] text-[#1a3bb0] flex items-center justify-center shrink-0">
          <Store size={20} aria-hidden="true" />
        </span>
        <div className="min-w-0 flex-1">
          <p className="text-[10px] font-black tracking-[0.12em] text-[#4a5f7e]">TERMINAL ACTIVO</p>
          <p className="text-sm font-black text-[#0b2545] truncate">{businessName || 'Tu negocio'}</p>
        </div>
        <span className="px-2.5 py-1 rounded-full bg-[#b6ccfd] text-[#1a3bb0] text-[10px] font-black shrink-0">
          Boleta auto
        </span>
      </div>

      {contact && (
        <div className="flex items-center gap-3 p-3 rounded-3xl bg-white border border-[#e1e8f8] shadow-xs">
          <span className="w-9 h-9 rounded-xl bg-[#eff3ff] text-[#1a3bb0] font-black flex items-center justify-center shrink-0">
            <User size={16} aria-hidden="true" />
          </span>
          <div className="min-w-0 flex-1">
            <p className="text-[10px] font-black tracking-[0.12em] text-[#4a5f7e]">CLIENTE</p>
            <p className="font-black text-xs text-[#0b2545] truncate">
              {contact.name || `+51 ••• ••• ${contact.phone.slice(-3)}`}
            </p>
          </div>
          {contact.registered ? (
            <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-emerald-100 text-emerald-800 text-[10px] font-black shrink-0">
              <BadgeCheck size={11} /> Kuota
            </span>
          ) : (
            <span className="px-2 py-0.5 rounded-full bg-slate-100 text-slate-600 text-[10px] font-black shrink-0">
              Sin Kuota
            </span>
          )}
        </div>
      )}

      {expiredLink && !link && (
        <section className="p-5 bg-white rounded-3xl border border-amber-200 shadow-md text-center space-y-3">
          <div className="w-12 h-12 mx-auto rounded-full bg-amber-100 text-amber-700 flex items-center justify-center">
            <Clock size={26} />
          </div>
          <h2 className="text-base font-black text-[#0b2545]">El cobro venció sin pagarse</h2>
          <p className="text-xs text-[#4a5f7e]">
            El link por <strong>{formatSoles(expiredLink.amount_cents)}</strong> expiró. Puedes regenerar uno nuevo con los mismos datos.
          </p>
          <div className="flex gap-2">
            <button type="button" onClick={resetFlow} className="flex-1 h-10 rounded-full bg-[#eff3ff] text-[#1a3bb0] text-xs font-bold cursor-pointer">
              Cambiar monto
            </button>
            <button
              type="button"
              disabled={loading}
              onClick={() => void handleCreateAndIssue(true)}
              className="flex-1 h-10 rounded-full bg-[#1a3bb0] text-white text-xs font-bold flex items-center justify-center gap-1.5 cursor-pointer"
            >
              <RefreshCw size={14} /> Regenerar cobro
            </button>
          </div>
        </section>
      )}

      {!link && !expiredLink ? (
        <>
          <section className="p-4 rounded-3xl bg-white border border-[#e1e8f8] shadow-sm space-y-3.5">
            <div className="flex items-center justify-between">
              <h2 className="flex items-center gap-2 text-sm font-black text-[#0b2545]">
                <Package size={16} aria-hidden="true" /> Monto y concepto
              </h2>
              <span className="text-[10px] font-bold text-[#4a5f7e]">Abono est. {etaDate}</span>
            </div>

            {/* Selector rápido desde Mi catálogo */}
            {catalog.length > 0 && (
              <div className="space-y-1.5">
                <p className="text-[10px] font-black uppercase tracking-wider text-[#4a5f7e]">Elegir de mi catálogo</p>
                <div className="flex gap-1.5 overflow-x-auto pb-1">
                  {catalog.map((item) => (
                    <button
                      key={item.id}
                      type="button"
                      onClick={() => handlePickCatalogItem(item)}
                      className={`shrink-0 px-3 py-1.5 rounded-xl border text-left transition cursor-pointer ${
                        selectedProductId === item.id
                          ? 'bg-[#1a3bb0] text-white border-[#1a3bb0]'
                          : 'bg-[#f9f9ff] text-[#0b2545] border-[#d3dcf2] hover:bg-[#eff3ff]'
                      }`}
                    >
                      <p className="text-[11px] font-bold truncate max-w-[120px]">{item.name}</p>
                      <p className={`text-[10px] font-black ${selectedProductId === item.id ? 'text-blue-100' : 'text-[#1a3bb0]'}`}>
                        {formatSoles(item.price_cents)}
                      </p>
                    </button>
                  ))}
                </div>
              </div>
            )}

            <div className="rounded-2xl bg-[#eff3ff] px-4 py-3 text-center space-y-1">
              <span className="text-[11px] font-bold text-[#4a5f7e]">Monto a cobrar (PEN)</span>
              <div className="flex items-baseline justify-center gap-1">
                <span className="text-2xl font-black text-[#1a3bb0]">S/</span>
                <input
                  type="number"
                  inputMode="decimal"
                  value={amountStr === '0' ? '' : amountStr}
                  onChange={(e) => {
                    setAmountStr(e.target.value || '0');
                    setSelectedProductId(null);
                  }}
                  onFocus={(e) => e.target.select()}
                  placeholder="0.00"
                  aria-label="Monto a cobrar"
                  className="text-4xl font-black text-[#0b2545] tracking-tight tabular-nums bg-transparent outline-none text-center w-36 min-w-0"
                />
              </div>
              {quote && (
                <div className="pt-1.5 flex flex-wrap justify-center gap-x-4 gap-y-0.5 text-[11px] text-[#4a5f7e]">
                  <span>
                    Comisión (1% · mín. S/ 4.50 + IGV):{' '}
                    <strong className="text-red-600">S/ {(quote.fee_cents / 100).toFixed(2)}</strong>
                  </span>
                  <span>
                    Recibes neto:{' '}
                    <strong className="text-emerald-700">S/ {(quote.net_cents / 100).toFixed(2)}</strong>
                  </span>
                </div>
              )}
            </div>

            <div className="flex justify-between gap-1.5">
              {[20, 50, 100, 200].map((v) => (
                <motion.button
                  key={v}
                  whileTap={{ scale: 0.92 }}
                  type="button"
                  onClick={() => handleQuickAdd(v)}
                  className="flex-1 py-1.5 bg-white border border-[#e1e8f8] hover:border-[#1a3bb0] rounded-xl text-xs font-bold text-[#1a3bb0] cursor-pointer"
                >
                  +{v}
                </motion.button>
              ))}
            </div>

            <Field icon={<Package size={16} aria-hidden="true" />} label="Concepto o producto">
              <input
                type="text"
                value={concept}
                onChange={(e) => setConcept(e.target.value)}
                maxLength={80}
                aria-label="Concepto del cobro"
                placeholder="Ej. 10 rollos de tela Pima"
                className={fieldInput}
              />
            </Field>
            <Field icon={<User size={16} aria-hidden="true" />} label="Nombre del comprador (opcional)">
              <input
                type="text"
                value={buyerName}
                onChange={(e) => setBuyerName(e.target.value)}
                maxLength={60}
                aria-label="Nombre del comprador"
                placeholder="Ej. Juan Mendoza"
                className={fieldInput}
              />
            </Field>
            <Field icon={<Phone size={16} aria-hidden="true" />} label="Teléfono WhatsApp (opcional)">
              <input
                type="tel"
                inputMode="tel"
                value={buyerPhone}
                onChange={(e) => setBuyerPhone(e.target.value)}
                maxLength={16}
                aria-label="Teléfono WhatsApp del comprador"
                placeholder="+51 984 123 456"
                className={fieldInput}
              />
            </Field>
          </section>

          <div className="pt-1 space-y-2">
            <button
              type="button"
              onClick={() => void handleCreateAndIssue()}
              disabled={loading || amountCents < MIN_AMOUNT_CENTS}
              className="w-full py-3.5 px-4 bg-gradient-to-r from-[#00248b] to-[#1a3bb0] text-white rounded-full font-bold text-sm shadow-lg shadow-blue-900/20 active:scale-[0.98] transition flex items-center justify-center gap-2 disabled:opacity-50 cursor-pointer"
            >
              <QrIcon size={17} aria-hidden="true" />
              <span>{loading ? 'Generando cobro…' : 'Generar código y QR de cobro'}</span>
              <ArrowRight size={16} aria-hidden="true" />
            </button>
            <p className="text-[10px] text-center text-[#4a5f7e]">
              Al pagarse, Kuota Payments liquida en 48 h hábiles ({etaDate}) y genera la boleta electrónica automáticamente.
            </p>
          </div>
        </>
      ) : link && link.status === 'ON_HOLD' ? (
        <div className="p-5 bg-white rounded-3xl border border-amber-200 shadow-md space-y-3 text-center">
          <div className="w-12 h-12 mx-auto rounded-full bg-amber-100 text-amber-700 flex items-center justify-center">
            <Hourglass size={26} aria-hidden="true" />
          </div>
          <h2 className="text-base font-black text-[#0b2545]">Estamos revisando este cobro</h2>
          <p className="text-xs text-[#4a5f7e] leading-relaxed">
            Por tu seguridad validamos el cobro de <strong className="text-[#0b2545]">{formatSoles(link.amount_cents)}</strong> antes de activarlo.
          </p>
          <div className="flex gap-2">
            <button type="button" onClick={resetFlow} className="flex-1 h-10 rounded-full bg-[#eff3ff] text-[#1a3bb0] text-xs font-bold cursor-pointer">
              Entendido
            </button>
            <button type="button" onClick={() => void handleCancel()} className="flex-1 h-10 rounded-full text-red-600 text-xs font-bold cursor-pointer">
              Cancelar cobro
            </button>
          </div>
        </div>
      ) : link && !paymentSuccess ? (
        <motion.section
          initial={reduced ? false : { opacity: 0, y: 12, scale: 0.97 }}
          animate={{ opacity: 1, y: 0, scale: 1 }}
          transition={{ duration: 0.24, ease: [0.22, 1, 0.36, 1] }}
          className="p-4 rounded-3xl bg-white border border-[#e1e8f8] shadow-md space-y-3.5"
        >
          <div className="flex items-center justify-between gap-2">
            <h2 className="flex items-center gap-2 text-sm font-black text-[#0b2545]">
              <QrIcon size={18} aria-hidden="true" /> Cobro listo
            </h2>
            <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-[#eff3ff] text-[#1a3bb0] text-[10px] font-black">
              <Lock size={11} aria-hidden="true" /> Cifrado SSL
            </span>
          </div>

          {link.url && (
            <div className="flex justify-center p-3 bg-white rounded-2xl border border-[#e1e8f8]">
              <QrCode value={link.url} size={172} label={`QR para pagar ${formatSoles(link.amount_cents)}`} />
            </div>
          )}

          {(link.payment_code || link.code) && (
            <button
              type="button"
              onClick={() => void handleCopyCode()}
              aria-label="Copiar código de pago"
              className="w-full flex items-center justify-between gap-2 px-4 py-2.5 rounded-full bg-[#eff3ff] text-left cursor-pointer"
            >
              <span className="text-[11px] font-bold text-[#4a5f7e]">
                {link.payment_code ? 'CÓDIGO 360PAY' : 'CÓDIGO DE PAGO'}:{' '}
                <strong className="font-mono text-sm text-[#1a3bb0]">{link.payment_code ?? link.code}</strong>
              </span>
              <Copy size={15} className="text-[#4a5f7e] shrink-0" aria-hidden="true" />
            </button>
          )}

          <div className="rounded-2xl bg-[#eff3ff] p-3.5 text-sm space-y-1.5">
            {buyerName.trim() && (
              <div className="flex justify-between gap-3">
                <span className="text-[#4a5f7e]">Cliente:</span>
                <b className="text-[#0b2545] text-right">{buyerName.trim()}</b>
              </div>
            )}
            {link.concept && (
              <div className="flex justify-between gap-3">
                <span className="text-[#4a5f7e]">Concepto:</span>
                <b className="text-[#0b2545] text-right">{link.concept}</b>
              </div>
            )}
            <div className="flex justify-between gap-3 items-baseline">
              <span className="font-bold text-[#0b2545]">Total a cobrar:</span>
              <b className="text-xl text-[#1a3bb0] tabular-nums">{formatSoles(link.amount_cents)}</b>
            </div>
            <div className="flex justify-between gap-3 text-xs">
              <span className="text-[#4a5f7e]">Recibes neto (48 h):</span>
              <b className="text-emerald-700">{formatSoles(link.net_cents)}</b>
            </div>
          </div>

          <div className="flex items-center justify-center gap-3 text-[10px] text-[#4a5f7e]">
            <span className="inline-flex items-center gap-1">
              <ShieldCheck size={12} className="text-emerald-700" aria-hidden="true" /> Monto fijo · un solo pago
            </span>
            <span className="inline-flex items-center gap-1">
              <Clock size={12} aria-hidden="true" /> Vence {formatWhen(link.expires_at)}
            </span>
          </div>

          <a
            href={whatsappHref}
            target="_blank"
            rel="noopener noreferrer"
            className="w-full py-3.5 rounded-full bg-gradient-to-r from-[#00248b] to-[#1a3bb0] text-white font-bold text-sm flex items-center justify-center gap-2 shadow-lg shadow-blue-900/20 active:scale-[0.98] transition"
          >
            <MessageCircle size={18} aria-hidden="true" /> Enviar código por WhatsApp
          </a>

          {/* APK-018: programar recordatorios 1h antes y al vencer */}
          <button
            type="button"
            disabled={schedulingRem || remindersScheduled}
            onClick={() => void handleScheduleReminders()}
            className={`w-full py-2.5 rounded-full text-xs font-bold flex items-center justify-center gap-1.5 cursor-pointer transition ${
              remindersScheduled
                ? 'bg-emerald-50 text-emerald-800 border border-emerald-200'
                : 'bg-[#eff3ff] text-[#00248b] hover:bg-[#e1e8f8]'
            }`}
          >
            <Bell size={14} />
            {remindersScheduled ? 'Recordatorios activos (1 h antes y al vencer)' : 'Programar recordatorios WhatsApp (1 h antes / vencimiento)'}
          </button>

          <div className="flex gap-2">
            <button
              type="button"
              onClick={() => void handleCopy()}
              className="flex-1 py-2.5 rounded-full bg-[#b6ccfd]/60 text-[#1a3bb0] font-bold text-xs flex items-center justify-center gap-1.5 cursor-pointer"
            >
              <Link2 size={15} aria-hidden="true" /> Copiar link
            </button>
            {canShare && (
              <button
                type="button"
                onClick={() => void handleShare()}
                aria-label="Compartir link de cobro"
                className="w-11 rounded-full bg-[#b6ccfd]/60 text-[#1a3bb0] flex items-center justify-center cursor-pointer"
              >
                <Share2 size={15} aria-hidden="true" />
              </button>
            )}
          </div>

          {isSandbox && (
            <div className="pt-1 border-t border-dashed border-[#d3dcf2] space-y-1.5">
              <div className="flex items-center justify-center">
                <span className="px-2 py-0.5 rounded-full bg-purple-100 text-purple-800 text-[9px] font-black uppercase tracking-wider">
                  Simulado · sandbox
                </span>
              </div>
              <button
                type="button"
                onClick={() => void handleSimulateClientPay()}
                disabled={paying}
                className="w-full py-2.5 bg-gradient-to-r from-purple-600 to-indigo-600 text-white rounded-full text-xs font-bold shadow-md hover:opacity-95 flex items-center justify-center gap-2 cursor-pointer disabled:opacity-60"
              >
                <img src="/brand/yape-official.png" alt="" className="w-4 h-4 rounded-md object-cover inline" />
                <span>{paying ? 'Procesando pago sandbox…' : 'Simular pago del cliente (sandbox)'}</span>
              </button>
            </div>
          )}

          <div className="flex items-center justify-between pt-1">
            <button
              type="button"
              onClick={() => void handleCancel()}
              className="inline-flex items-center gap-1.5 text-[11px] font-bold text-red-600 cursor-pointer"
            >
              <XCircle size={13} aria-hidden="true" /> Cancelar cobro
            </button>
            <button
              type="button"
              onClick={resetFlow}
              className="inline-flex items-center gap-1 text-[11px] font-bold text-[#1a3bb0] cursor-pointer"
            >
              <Plus size={13} aria-hidden="true" /> Nuevo cobro
            </button>
          </div>
        </motion.section>
      ) : link ? (
        <motion.section
          initial={reduced ? false : { opacity: 0, scale: 0.94, y: 10 }}
          animate={{ opacity: 1, scale: 1, y: 0 }}
          transition={{ type: 'spring', stiffness: 360, damping: 26 }}
          className="p-6 bg-white rounded-3xl border border-emerald-200 shadow-md text-center space-y-3"
        >
          <SuccessBurst size="lg" />
          <h3 className="text-lg font-black text-[#0b2545]">
            {buyerName.trim() ? `¡Te pagó ${buyerName.trim()}!` : '¡Pago recibido!'}
          </h3>
          <p className="text-3xl font-black text-[#1a3bb0] tabular-nums">{formatSoles(link.amount_cents)}</p>
          <p className="text-xs text-[#4a5f7e]">
            Abono neto programado en 48 h: <strong className="text-emerald-700">{formatSoles(link.net_cents)}</strong>.
          </p>
          <div className="p-3 rounded-2xl bg-[#eff3ff] text-xs text-[#00248b] flex items-center justify-center gap-2 font-semibold">
            <FileText size={15} className="shrink-0" />
            <span>Kuota Payments generó la boleta electrónica automáticamente (ver en Ventas → Boletas).</span>
          </div>
          <div className="flex gap-2 pt-1">
            <button
              type="button"
              onClick={resetFlow}
              className="flex-1 h-11 rounded-full bg-[#eff3ff] text-[#1a3bb0] text-sm font-bold cursor-pointer active:scale-95 transition"
            >
              Nuevo cobro
            </button>
            <button
              type="button"
              onClick={() => {
                resetFlow();
                onNavigateTab('ventas');
              }}
              className="flex-1 h-11 rounded-full bg-gradient-to-r from-[#00248b] to-[#1a3bb0] text-white text-sm font-bold cursor-pointer active:scale-95 transition"
            >
              Ver ventas y boleta
            </button>
          </div>
        </motion.section>
      ) : null}
    </div>
  );
};
