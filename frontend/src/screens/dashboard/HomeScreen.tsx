// I1 · Inicio del Comercio (Kuota App v2 · sin crédito, centrado en ventas hoy y Mis productos).
import React, { useCallback, useEffect, useState } from 'react';
import { Capacitor } from '@capacitor/core';
import { m, useReducedMotion } from 'framer-motion';
import { getMerchantId, KUOTA_STUDIO_URL } from '../../api/client';
import { v2Api, type V2HomeData } from '../../api/v2';
import { KuotaNotifications } from '../../plugins/kuotaNotifications';
import { AnimatedAmount } from '../../components/AnimatedAmount';
import { Avatar } from '../../components/Avatar';
import { CounterModeSheet } from '../../components/CounterModeSheet';
import { DailyCloseSheet } from '../../components/DailyCloseSheet';
import { LoadState } from '../../components/LoadState';
import { PullToRefresh } from '../../components/PullToRefresh';
import { HomeSkeleton } from '../../components/ScreenSkeleton';
import { SalesGoalCard } from '../../components/SalesGoalCard';
import { ValidatorTesterContent } from '../../components/ValidatorTesterModal';
import { useToast } from '../../components/toast-context';
import { hapticLight } from '../../lib/haptics';
import { readSwr, writeSwr } from '../../lib/swrCache';
import { useMerchantSync } from '../../lib/merchantSync';
import {
  enableListener,
  flushOfflineQueue,
  listenerStatus,
  onListenerChange,
  openBatteryGuideSettings,
  pendingOfflineCount,
  refreshListener,
  type ListenerStatus
} from '../../services/paymentListener';
import {
  AlertTriangle,
  BarChart3,
  Bell,
  Bot,
  Calendar,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Compass,
  CreditCard,
  FlaskConical,
  LayoutGrid,
  Lock,
  Radio,
  Receipt,
  RefreshCw,
  ShieldCheck,
  Sparkles,
  Store,
  Wallet
} from 'lucide-react';

interface HomeScreenProps {
  onNavigateTab: (tab: string) => void;
  onOpenSaleDetail?: (saleId: string) => void;
  onOpenProducts: () => void;
  onOpenFormalize: () => void;
  onOpenCharge: () => void;
  onOpenStore?: () => void;
  onOpenPhase4?: (tab: 'bnpl' | 'credit' | 'cashback' | 'network') => void;
  onOpenProfile?: () => void;
  onOpenNotifications?: () => void;
  onOpenTour?: () => void;
  onFormalStatusChange?: (formal: boolean) => void;
  onLogout?: () => void;
  notificationsSeen?: boolean;
}

const soles = (cents: number) =>
  `S/ ${(cents / 100).toLocaleString('es-PE', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

const channelLabel = (source: string) => {
  switch (source) {
    case 'YAPE': return 'Yape';
    case 'PLIN': return 'Plin';
    case 'PAYMENT_LINK': return 'Kuota Payments';
    case 'AGENT_QR': return 'Agente · QR';
    case 'AGENT_POS': return 'Agente · POS';
    case 'BANK': return 'Banco';
    default: return source;
  }
};

export const HomeScreen: React.FC<HomeScreenProps> = ({
  onNavigateTab,
  onOpenSaleDetail,
  onOpenProducts,
  onOpenFormalize,
  onOpenCharge,
  onOpenStore,
  onOpenPhase4,
  onOpenProfile,
  onOpenNotifications,
  onOpenTour,
  onFormalStatusChange,
  onLogout,
  notificationsSeen
}) => {
  const cacheScope = getMerchantId() || 'anon';
  const [data, setData] = useState<V2HomeData | null>(() => readSwr<V2HomeData>('home_v2', cacheScope));
  const [loading, setLoading] = useState(() => !readSwr<V2HomeData>('home_v2', cacheScope));
  const [loadError, setLoadError] = useState(false);
  const [loadErrorMsg, setLoadErrorMsg] = useState<string | null>(null);
  const [valStatus, setValStatus] = useState<ListenerStatus>(listenerStatus());
  const [offlineQueued, setOfflineQueued] = useState<number>(pendingOfflineCount());
  const [dailyCloseOpen, setDailyCloseOpen] = useState(false);
  const [counterOpen, setCounterOpen] = useState(false);
  const [testerOpen, setTesterOpen] = useState(false);
  const [batteryRisk, setBatteryRisk] = useState<{ ignoring: boolean; manufacturer: string } | null>(null);
  const [batteryDismissed, setBatteryDismissed] = useState(false);
  const [syncingOffline, setSyncingOffline] = useState(false);
  const toast = useToast();
  const [expandAllTools, setExpandAllTools] = useState<boolean>(() => {
    try {
      return localStorage.getItem('kuota.home.expand_tools') === '1';
    } catch {
      return false;
    }
  });
  const reduced = useReducedMotion();

  const handleSyncOfflineNow = async () => {
    if (syncingOffline) return;
    hapticLight();
    setSyncingOffline(true);
    const before = pendingOfflineCount();
    try {
      await flushOfflineQueue();
      const after = pendingOfflineCount();
      setOfflineQueued(after);
      loadData();
      if (after === 0 && before > 0) {
        toast.success(`Se sincronizaron ${before} pago${before === 1 ? '' : 's'} pendiente${before === 1 ? '' : 's'}.`);
      } else if (after < before) {
        toast.info(`Sincronizados ${before - after}; quedan ${after} pendiente${after === 1 ? '' : 's'}.`);
      } else {
        toast.info('Sin conexión por ahora. Reintentaremos automáticamente al volver la red.');
      }
    } finally {
      setSyncingOffline(false);
    }
  };

  const cardEnter = (delay = 0) =>
    reduced
      ? {}
      : {
          initial: { opacity: 0, y: 10 },
          animate: { opacity: 1, y: 0 },
          transition: { duration: 0.24, delay, ease: [0.22, 1, 0.36, 1] as const }
        };

  const loadData = useCallback(() => {
    v2Api
      .getV2Home()
      .then((d) => {
        setData(d);
        writeSwr('home_v2', d, getMerchantId() || 'anon');
        setLoadError(false);
        setLoadErrorMsg(null);
        onFormalStatusChange?.(d.is_formal);
        if (Capacitor.isNativePlatform()) {
          const latest = d.recent_sales?.[0] as (V2HomeData['recent_sales'][number] & { operation_ref?: string | null }) | undefined;
          const secMatch = latest?.operation_ref ? /SEG-(\d{3,4})/i.exec(latest.operation_ref) : null;
          void KuotaNotifications.updateWidgetSummary({
            todayTotalCents: d.today_sales?.total_cents ?? 0,
            todayCount: d.today_sales?.count ?? 0,
            lastChannel: latest?.source || 'YAPE',
            lastAmountCents: latest?.amount_cents ?? 0,
            lastPayer: latest?.payer_name || latest?.concept || '',
            lastCode: secMatch?.[1] || ''
          }).catch(() => {});
        }
      })
      .catch((err: any) => {
        setLoadError(true);
        if (err?.status === 404) {
          setLoadErrorMsg('El servidor aún no tiene publicada la API v2. Despliega el backend v2 o vuelve a iniciar sesión.');
        } else {
          setLoadErrorMsg(err?.message || null);
        }
      })
      .finally(() => setLoading(false));
  }, [onFormalStatusChange]);

  useMerchantSync(['sales', 'orders', 'store', 'catalog'], () => {
    loadData();
  });

  useEffect(() => {
    loadData();
    void refreshListener().then(setValStatus);
    if (Capacitor.isNativePlatform()) {
      void KuotaNotifications.getBatteryOptimizationStatus()
        .then(setBatteryRisk)
        .catch(() => {});
    }
    const openCounterEv = () => setCounterOpen(true);
    const openDailyCloseEv = () => setDailyCloseOpen(true);
    window.addEventListener('kuota:open-counter', openCounterEv);
    window.addEventListener('kuota:open-daily-close', openDailyCloseEv);
    const unsub = onListenerChange(() => {
      setValStatus(listenerStatus());
      setOfflineQueued(pendingOfflineCount());
    });
    return () => {
      unsub();
      window.removeEventListener('kuota:open-counter', openCounterEv);
      window.removeEventListener('kuota:open-daily-close', openDailyCloseEv);
    };
  }, [loadData]);

  if (loading && !data) {
    return <HomeSkeleton />;
  }

  if (!data) {
    return (
      <div className="flex-1 flex flex-col items-center justify-center bg-[#f9f9ff] p-4 space-y-3">
        <LoadState error={loadError} onRetry={() => { setLoading(true); loadData(); }} />
        {loadError && loadErrorMsg && (
          <p className="text-xs text-center text-[#4a5f7e] max-w-xs">{loadErrorMsg}</p>
        )}
        {loadError && onLogout && (
          <button
            type="button"
            onClick={onLogout}
            className="px-5 py-2.5 rounded-full bg-white border border-[#c5cfe8] text-xs font-bold text-[#00248b] cursor-pointer"
          >
            Cerrar sesión e ingresar de nuevo
          </button>
        )}
      </div>
    );
  }

  const unread = notificationsSeen ? 0 : data.unread_notifications || 0;
  const validatorAlert = valStatus === 'NO_PERMISSION' || valStatus === 'OFF';
  const isDayOneMerchant =
    data.today_sales.count === 0 &&
    data.recent_sales.length === 0 &&
    !data.agent_active &&
    !data.store_active &&
    !data.pos_active;
  const showAdvancedCards = !isDayOneMerchant || expandAllTools;

  const toggleAdvancedTools = () => {
    setExpandAllTools((prev) => {
      const next = !prev;
      try {
        localStorage.setItem('kuota.home.expand_tools', next ? '1' : '0');
      } catch {
        /* sin almacenamiento */
      }
      return next;
    });
  };

  return (
    <PullToRefresh onRefresh={loadData} className="flex-1 p-4 space-y-4 bg-[#f9f9ff]">
      {/* 1. Encabezado: avatar, saludo, negocio, chip de formalidad y campana */}
      <div className="flex items-center justify-between pt-0.5 gap-2">
        <button
          type="button"
          onClick={onOpenProfile}
          className="flex items-center gap-2.5 min-w-0 text-left cursor-pointer"
        >
          <Avatar url={data.avatar_url} name={data.business_name} size={42} />
          <div className="min-w-0">
            <div className="text-[11px] font-semibold text-[#4a5f7e] truncate">
              {data.greeting_prefix}, {data.greeting_name}
            </div>
            <div className="text-base font-black text-[#0b2545] truncate leading-tight">
              {data.business_name}
            </div>
            <span
              className={`inline-flex items-center gap-1 mt-0.5 px-2 py-0.5 rounded-full text-[10px] font-black ${
                data.is_formal
                  ? 'bg-emerald-100 text-emerald-800'
                  : 'bg-amber-100 text-amber-900'
              }`}
            >
              {data.is_formal ? `Formal · RUC ${data.ruc?.slice(0, 4) ?? ''}…` : 'Informal'}
            </span>
          </div>
        </button>

        <div className="flex items-center gap-2 shrink-0">
          {onOpenTour && (
            <m.button
              type="button"
              whileTap={reduced ? undefined : { scale: 0.92 }}
              onClick={() => {
                hapticLight();
                onOpenTour();
              }}
              aria-label="Abrir guía rápida de Kuota"
              className="h-9 px-3 rounded-full lg-pill text-[#1a3bb0] text-[11px] font-extrabold inline-flex items-center gap-1 cursor-pointer"
            >
              <Compass size={14} />
              <span>Guía</span>
            </m.button>
          )}
          <m.button
            type="button"
            whileTap={reduced ? undefined : { scale: 0.9 }}
            onClick={onOpenNotifications}
            aria-label={unread > 0 ? `Notificaciones (${unread} sin leer)` : 'Notificaciones'}
            className="w-10 h-10 rounded-full lg-pill flex items-center justify-center text-[#0b2545] relative shrink-0 cursor-pointer"
          >
            <m.span
              animate={
                unread > 0 && !reduced
                  ? { rotate: [0, -14, 14, -8, 8, 0] }
                  : { rotate: 0 }
              }
              transition={{ duration: 0.65, repeat: unread > 0 ? Infinity : 0, repeatDelay: 4.5 }}
            >
              <Bell size={18} />
            </m.span>
            {unread > 0 && (
              <m.span
                initial={reduced ? false : { scale: 0 }}
                animate={{ scale: 1 }}
                transition={{ type: 'spring', stiffness: 520, damping: 22 }}
                className="absolute -top-0.5 -right-0.5 min-w-4 h-4 px-1 rounded-full bg-red-600 text-white text-[10px] font-black flex items-center justify-center ring-2 ring-white"
              >
                {unread > 9 ? '9+' : unread}
              </m.span>
            )}
          </m.button>
        </div>
      </div>

      {/* 3. Alerta roja fija si el Validador Yape/Plin está apagado */}
      {validatorAlert && (
        <div role="alert" className="p-3.5 rounded-2xl bg-red-600 text-white shadow-md space-y-2">
          <div className="flex items-start gap-2.5">
            <AlertTriangle size={18} className="shrink-0 mt-0.5" />
            <div className="flex-1 min-w-0">
              <p className="text-xs font-black">Validador Yape y Plin desactivado</p>
              <p className="text-[11px] text-red-100 leading-snug mt-0.5">
                Sin el permiso de notificaciones no podemos validar tus depósitos automáticamente.
              </p>
            </div>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => void enableListener().then(() => setValStatus(listenerStatus()))}
              className="px-3.5 py-1.5 rounded-xl bg-white text-red-700 font-black text-xs cursor-pointer"
            >
              Activar ahora
            </button>
            <button
              type="button"
              onClick={() => void openBatteryGuideSettings()}
              className="px-3 py-1.5 rounded-xl bg-red-700/80 text-white font-bold text-[11px] cursor-pointer"
            >
              Ajuste de batería
            </button>
          </div>
        </div>
      )}

      {offlineQueued > 0 && (
        <div className="p-3 rounded-2xl bg-amber-50 border border-amber-200 flex items-center justify-between gap-2.5">
          <div className="min-w-0">
            <p className="text-[11px] font-black text-amber-950">
              {offlineQueued} pago{offlineQueued === 1 ? '' : 's'} en cola offline
            </p>
            <p className="text-[10px] text-amber-800 leading-snug">
              Esperando conexión para sincronizar con tu historial.
            </p>
          </div>
          <button
            type="button"
            disabled={syncingOffline}
            onClick={() => void handleSyncOfflineNow()}
            className="px-3 py-1.5 rounded-xl bg-amber-600 text-white text-[10.5px] font-black inline-flex items-center gap-1 shrink-0 cursor-pointer disabled:opacity-60"
          >
            <RefreshCw size={12} className={syncingOffline ? 'animate-spin' : ''} />
            {syncingOffline ? 'Sincronizando…' : 'Sincronizar ahora'}
          </button>
        </div>
      )}

      {Capacitor.isNativePlatform() && valStatus === 'ACTIVE' && batteryRisk && !batteryRisk.ignoring && !batteryDismissed && (
        <div className="p-3 rounded-2xl bg-amber-50 border border-amber-200 flex items-center justify-between gap-2.5">
          <div className="min-w-0">
            <p className="text-[11px] font-black text-amber-950">Protege el detector en segundo plano</p>
            <p className="text-[10px] text-amber-800 leading-snug">
              Evita que {batteryRisk.manufacturer || 'tu equipo'} pause los Yapes al apagar la pantalla.
            </p>
          </div>
          <div className="flex items-center gap-1.5 shrink-0">
            <button
              type="button"
              onClick={() => {
                hapticLight();
                void KuotaNotifications.requestIgnoreBatteryOptimizations()
                  .then(() => KuotaNotifications.getBatteryOptimizationStatus().then(setBatteryRisk))
                  .catch(() => {});
              }}
              className="px-3 py-1.5 rounded-xl bg-amber-600 text-white text-[10.5px] font-black cursor-pointer"
            >
              Proteger
            </button>
            <button
              type="button"
              onClick={() => setBatteryDismissed(true)}
              aria-label="Ocultar aviso de batería"
              className="px-2 py-1.5 rounded-xl bg-white/80 text-amber-900 text-[10px] font-bold cursor-pointer"
            >
              Luego
            </button>
          </div>
        </div>
      )}

      {/* 2. Ventas de hoy (tarjeta principal Apple Liquid Glass Sapphire) */}
      <m.button
        type="button"
        {...cardEnter(0.03)}
        whileTap={reduced ? undefined : { scale: 0.985 }}
        onClick={() => onNavigateTab('ventas')}
        className="w-full text-left p-5 lg-hero-sapphire rounded-[28px] text-white space-y-3.5 cursor-pointer"
      >
        <div className="relative z-10 flex items-center justify-between">
          <span className="inline-flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wider text-blue-100/95">
            {valStatus === 'ACTIVE' && (
              <span className="relative flex h-2 w-2" aria-hidden="true">
                <span className="motion-safe:animate-ping absolute inline-flex h-full w-full rounded-full bg-emerald-300 opacity-75" />
                <span className="relative inline-flex rounded-full h-2 w-2 bg-emerald-300" />
              </span>
            )}
            Ventas de hoy
          </span>
          <span className="text-[11px] font-bold bg-white/16 backdrop-blur-md border border-white/20 px-2.5 py-0.5 rounded-full">
            {data.today_sales.count} validada{data.today_sales.count === 1 ? '' : 's'}
          </span>
        </div>

        <div className="relative z-10 kuota-hero-amount font-black tracking-tight tabular-nums">
          <AnimatedAmount cents={data.today_sales.total_cents} />
        </div>

        <div className="relative z-10 grid grid-cols-3 gap-1.5 sm:gap-2 pt-1 text-[10px]">
          <div className="rounded-2xl bg-white/12 backdrop-blur-md border border-white/16 px-2 sm:px-2.5 py-2 min-w-0">
            <p className="text-blue-100/90 font-semibold truncate">Yape / Plin</p>
            <p className="font-black text-[11px] sm:text-xs mt-0.5 tabular-nums truncate">{soles(data.today_sales.by_channel.yape_plin_cents)}</p>
          </div>
          <div className="rounded-2xl bg-white/12 backdrop-blur-md border border-white/16 px-2 sm:px-2.5 py-2 min-w-0">
            <p className="text-blue-100/90 font-semibold truncate">Kuota POS</p>
            <p className="font-black text-[11px] sm:text-xs mt-0.5 tabular-nums truncate">{soles(data.today_sales.by_channel.pos_cents)}</p>
          </div>
          <div className="rounded-2xl bg-white/12 backdrop-blur-md border border-white/16 px-2 sm:px-2.5 py-2 min-w-0">
            <p className="text-blue-100/90 font-semibold truncate">Agente</p>
            <p className="font-black text-[11px] sm:text-xs mt-0.5 tabular-nums truncate">{soles(data.today_sales.by_channel.agent_cents)}</p>
          </div>
        </div>

        {data.is_formal && (
          <div className="relative z-10 pt-2.5 border-t border-white/18 flex items-center justify-between text-[11px] text-emerald-200 font-bold">
            <span>Te llega en 48 h hábiles: {soles(data.today_sales.pending_48h_cents)}</span>
            <ChevronRight size={15} />
          </div>
        )}
      </m.button>

      {/* v4.0 · Meta diaria/mensual con racha y alerta de stock bajo (abre Inventario en Kuota Studio) */}
      <SalesGoalCard onOpenCatalog={() => window.open(KUOTA_STUDIO_URL, '_blank', 'noopener,noreferrer')} />

      {/* 4. Accesos rápidos (4) */}
      <m.div {...cardEnter(0.08)} className="grid grid-cols-4 gap-1.5 sm:gap-2">
        <button
          type="button"
          onClick={onOpenCharge}
          className="p-2.5 rounded-2xl bg-white border border-[#e1e8f8] shadow-xs flex flex-col items-center gap-1.5 text-center cursor-pointer active:scale-95 transition relative"
        >
          {!data.is_formal && (
            <span className="absolute top-1.5 right-1.5 text-amber-600" title="Requiere RUC">
              <Lock size={11} />
            </span>
          )}
          <div className="w-9 h-9 rounded-xl bg-[#eff3ff] text-[#1a3bb0] flex items-center justify-center">
            <CreditCard size={18} />
          </div>
          <span className="text-[10px] font-bold text-[#0b2545] leading-tight">Cobrar tarjeta</span>
        </button>

        <button
          type="button"
          onClick={() => onNavigateTab('agente')}
          className="p-2.5 rounded-2xl bg-white border border-[#e1e8f8] shadow-xs flex flex-col items-center gap-1.5 text-center cursor-pointer active:scale-95 transition"
        >
          <div className="w-9 h-9 rounded-xl bg-emerald-50 text-emerald-700 flex items-center justify-center">
            <Bot size={18} />
          </div>
          <span className="text-[10px] font-bold text-[#0b2545] leading-tight">Mi agente</span>
        </button>

        <button
          type="button"
          onClick={() => onNavigateTab('ventas')}
          className="p-2.5 rounded-2xl bg-white border border-[#e1e8f8] shadow-xs flex flex-col items-center gap-1.5 text-center cursor-pointer active:scale-95 transition"
        >
          <div className="w-9 h-9 rounded-xl bg-[#eff3ff] text-[#1a3bb0] flex items-center justify-center">
            <Receipt size={18} />
          </div>
          <span className="text-[10px] font-bold text-[#0b2545] leading-tight">Mis ventas</span>
        </button>

        <button
          type="button"
          onClick={onOpenProducts}
          className="p-2.5 rounded-2xl bg-white border border-[#e1e8f8] shadow-xs flex flex-col items-center gap-1.5 text-center cursor-pointer active:scale-95 transition"
        >
          <div className="w-9 h-9 rounded-xl bg-indigo-50 text-indigo-700 flex items-center justify-center">
            <LayoutGrid size={18} />
          </div>
          <span className="text-[10px] font-bold text-[#0b2545] leading-tight">Mis productos</span>
        </button>
      </m.div>

      {/* 4B. Modo Día 1 guiado (2 pasos simples) o Acceso rápido Cierre de Caja */}
      {isDayOneMerchant ? (
        <m.section {...cardEnter(0.1)} className="p-3.5 rounded-2xl bg-white border border-[#d8e2ff] shadow-xs space-y-2.5">
          <div className="flex items-center justify-between">
            <p className="text-xs font-black text-[#0b2545]">Tu primer paso hoy</p>
            <span className="px-2 py-0.5 rounded-full bg-[#eff3ff] text-[#1a3bb0] text-[9px] font-black">
              {valStatus === 'ACTIVE' ? '1 / 2 listo' : '0 / 2'}
            </span>
          </div>
          <div className="space-y-1.5">
            <button
              type="button"
              onClick={() => void enableListener().then(() => setValStatus(listenerStatus()))}
              className="w-full p-2.5 rounded-xl bg-[#f7f9ff] border border-[#e1e8f8] flex items-center justify-between gap-2 text-left cursor-pointer"
            >
              <span className="flex items-center gap-2 text-xs font-bold text-[#0b2545]">
                <CheckCircle2 size={16} className={valStatus === 'ACTIVE' ? 'text-emerald-600' : 'text-slate-300'} />
                1. Activa el Validador Yape y Plin
              </span>
              <span className={`text-[10px] font-black ${valStatus === 'ACTIVE' ? 'text-emerald-700' : 'text-[#1a3bb0]'}`}>
                {valStatus === 'ACTIVE' ? 'Activo' : 'Activar →'}
              </span>
            </button>
            <button
              type="button"
              onClick={() => setTesterOpen(true)}
              className="w-full p-2.5 rounded-xl bg-[#f7f9ff] border border-[#e1e8f8] flex items-center justify-between gap-2 text-left cursor-pointer"
            >
              <span className="flex items-center gap-2 text-xs font-bold text-[#0b2545]">
                <FlaskConical size={15} className="text-[#1a3bb0]" />
                2. Prueba cómo distingue Recibido vs. Pago
              </span>
              <span className="text-[10px] font-black text-[#1a3bb0]">Probar →</span>
            </button>
          </div>
          <button
            type="button"
            onClick={toggleAdvancedTools}
            className="w-full pt-1 flex items-center justify-center gap-1 text-[11px] font-bold text-[#4a5f7e] cursor-pointer"
          >
            <span>{showAdvancedCards ? 'Ocultar herramientas avanzadas' : 'Ver Tienda, BNPL, Crédito y más'}</span>
            <ChevronDown size={14} className={`transition-transform ${showAdvancedCards ? 'rotate-180' : ''}`} />
          </button>
        </m.section>
      ) : (
        <m.div {...cardEnter(0.1)} className="grid grid-cols-2 gap-2">
          <button
            type="button"
            onClick={() => {
              hapticLight();
              setCounterOpen(true);
            }}
            className="p-3 rounded-2xl bg-white border border-[#e1e8f8] hover:border-emerald-300 shadow-xs flex items-center gap-2.5 text-left cursor-pointer active:scale-[0.98] transition"
          >
            <span className="w-8 h-8 rounded-xl bg-emerald-50 text-emerald-700 flex items-center justify-center shrink-0">
              <ShieldCheck size={16} />
            </span>
            <div className="min-w-0">
              <p className="text-xs font-black text-[#0b2545] truncate">Mostrador</p>
              <p className="text-[9.5px] text-[#4a5f7e] truncate">Voz y cód. Yape</p>
            </div>
          </button>

          <button
            type="button"
            onClick={() => {
              hapticLight();
              setDailyCloseOpen(true);
            }}
            className="p-3 rounded-2xl bg-white border border-[#e1e8f8] hover:border-[#b6ccfd] shadow-xs flex items-center gap-2.5 text-left cursor-pointer active:scale-[0.98] transition"
          >
            <span className="w-8 h-8 rounded-xl bg-[#eff3ff] text-[#1a3bb0] flex items-center justify-center shrink-0">
              <BarChart3 size={16} />
            </span>
            <div className="min-w-0">
              <p className="text-xs font-black text-[#0b2545] truncate">Cierre de caja</p>
              <p className="text-[9.5px] text-[#4a5f7e] truncate">Resumen 9 PM</p>
            </div>
          </button>
        </m.div>
      )}

      {/* 5. Tarjeta Mis productos (con los íconos de los 6 productos) */}
      {showAdvancedCards && (
      <button
        type="button"
        onClick={onOpenProducts}
        className="w-full p-3.5 rounded-2xl bg-white border border-[#e1e8f8] shadow-xs flex items-center justify-between gap-2 text-left cursor-pointer hover:border-[#b6ccfd] transition"
      >
        <div className="min-w-0 flex-1 space-y-2">
          <div>
            <p className="text-xs font-black text-[#0b2545]">Mis productos</p>
            <p className="text-[11px] text-[#4a5f7e]">
              {data.products_summary.active_count} activos · {data.products_summary.available_count} disponibles
            </p>
          </div>
          <div className="flex items-center gap-1.5">
            <span title="Validador Yape y Plin" className="w-7 h-7 rounded-lg bg-emerald-50 text-emerald-700 border border-emerald-200 flex items-center justify-center">
              <Radio size={14} />
            </span>
            <span title="Kuota POS" className={`w-7 h-7 rounded-lg border flex items-center justify-center ${data.pos_active ? 'bg-emerald-50 text-emerald-700 border-emerald-200' : 'bg-[#eff3ff] text-[#1a3bb0] border-[#d3dcf2]'}`}>
              <CreditCard size={14} />
            </span>
            <span title="Agente WhatsApp" className={`w-7 h-7 rounded-lg border flex items-center justify-center ${data.agent_active ? 'bg-emerald-50 text-emerald-700 border-emerald-200' : 'bg-[#eff3ff] text-[#1a3bb0] border-[#d3dcf2]'}`}>
              <Bot size={14} />
            </span>
            <span title="Tienda Agentic Commerce" className={`w-7 h-7 rounded-lg border flex items-center justify-center ${data.store_active ? 'bg-emerald-50 text-emerald-700 border-emerald-200' : 'bg-[#eff3ff] text-[#1a3bb0] border-[#d3dcf2]'}`}>
              <Store size={14} />
            </span>
            <span title="BNPL diario 0% + Cashback 2.5%" className="w-7 h-7 rounded-lg bg-emerald-50 text-emerald-700 border border-emerald-200 flex items-center justify-center">
              <Sparkles size={14} />
            </span>
            <span title="Crédito por niveles + Red de proveedores" className="w-7 h-7 rounded-lg bg-emerald-50 text-emerald-700 border border-emerald-200 flex items-center justify-center">
              <Wallet size={14} />
            </span>
          </div>
        </div>
        <ChevronRight size={17} className="text-[#4a5f7e] shrink-0" />
      </button>
      )}

      {/* 5B. Accesos directos Fase 3 y Fase 4 (Tienda Agentic · Cashback 2.5% · BNPL 0% · Red) */}
      {showAdvancedCards && (onOpenStore || onOpenPhase4) && (
        <div className="grid grid-cols-2 gap-2">
          {onOpenStore && (
            <button
              type="button"
              onClick={onOpenStore}
              className="p-3 rounded-2xl bg-white border border-[#e1e8f8] hover:border-[#b6ccfd] shadow-xs text-left space-y-1 cursor-pointer transition"
            >
              <div className="flex items-center justify-between">
                <span className="w-8 h-8 rounded-xl bg-indigo-50 text-indigo-700 flex items-center justify-center">
                  <Store size={16} />
                </span>
                <span className={`px-2 py-0.5 rounded-full text-[9px] font-black ${data.store_active ? 'bg-emerald-100 text-emerald-800' : 'bg-[#eff3ff] text-[#00248b]'}`}>
                  {data.store_active ? 'En vivo' : data.is_formal ? 'Web PC' : 'Con RUC'}
                </span>
              </div>
              <p className="text-xs font-black text-[#0b2545]">Kuota Studio</p>
              <p className="text-[10px] text-[#4a5f7e] leading-snug">Tienda, catálogo, pedidos y MCP en PC</p>
            </button>
          )}
          {onOpenPhase4 && (
            <button
              type="button"
              onClick={() => onOpenPhase4((data.cashback_balance_cents || 0) > 0 ? 'cashback' : 'bnpl')}
              className="p-3 rounded-2xl bg-white border border-[#e1e8f8] hover:border-[#b6ccfd] shadow-xs text-left space-y-1 cursor-pointer transition"
            >
              <div className="flex items-center justify-between">
                <span className="w-8 h-8 rounded-xl bg-emerald-50 text-emerald-700 flex items-center justify-center">
                  <Sparkles size={16} />
                </span>
                <span className="px-2 py-0.5 rounded-full text-[9px] font-black bg-emerald-100 text-emerald-800">
                  {(data.cashback_balance_cents || 0) > 0 ? soles(data.cashback_balance_cents || 0) : '0% BNPL'}
                </span>
              </div>
              <p className="text-xs font-black text-[#0b2545]">BNPL · Cashback · Red</p>
              <p className="text-[10px] text-[#4a5f7e] leading-snug">2.5% cashback, crédito y proveedores</p>
            </button>
          )}
        </div>
      )}

      {/* 7. Banner Formalízate (solo informales) */}
      {!data.is_formal && (
        <button
          type="button"
          onClick={onOpenFormalize}
          className="w-full p-3.5 rounded-2xl bg-amber-50 border border-amber-200 flex items-center justify-between gap-3 text-left cursor-pointer active:scale-[0.99] transition"
        >
          <div className="min-w-0">
            <span className="inline-flex items-center gap-1 text-[10px] font-black uppercase text-amber-800">
              <Lock size={11} /> Formalízate con tu RUC
            </span>
            <p className="text-xs font-bold text-[#0b2545] mt-0.5 leading-snug">
              Acepta tarjetas al 1% y emite boletas automáticas: registra tu RUC.
            </p>
          </div>
          <ChevronRight size={18} className="text-amber-700 shrink-0" />
        </button>
      )}

      {/* 6. Últimas ventas (5 más recientes) */}
      <section className="space-y-2">
        <div className="flex items-center justify-between">
          <h2 className="text-xs font-black text-[#0b2545] uppercase tracking-wider">Últimas ventas</h2>
          <button
            type="button"
            onClick={() => onNavigateTab('ventas')}
            className="text-xs font-bold text-[#1a3bb0] cursor-pointer"
          >
            Ver todas
          </button>
        </div>

        {data.recent_sales.length === 0 ? (
          <div className="p-4 rounded-2xl bg-white border border-dashed border-[#c5cfe8] text-center text-xs text-[#4a5f7e]">
            Aún no hay pagos validados. Cada Yape, Plin o cobro Kuota aparecerá aquí automáticamente.
          </div>
        ) : (
          <div className="space-y-2">
            {data.recent_sales.map((s, idx) => {
              const isPending = s.status === 'PENDING';
              return (
                <m.button
                  key={s.id}
                  type="button"
                  {...cardEnter(0.12 + idx * 0.035)}
                  whileTap={reduced ? undefined : { scale: 0.985 }}
                  onClick={() => (onOpenSaleDetail ? onOpenSaleDetail(s.id) : onNavigateTab('ventas'))}
                  className="w-full p-3 rounded-2xl bg-white border border-[#e1e8f8] flex items-center justify-between gap-2 text-left cursor-pointer hover:border-[#b6ccfd] transition-colors"
                >
                  <div className="min-w-0">
                    <p className="text-xs font-bold text-[#0b2545] truncate">
                      {s.concept || s.payer_name || 'Venta validada'}
                    </p>
                    <p className="text-[10px] text-[#4a5f7e] truncate">
                      {channelLabel(s.source)} · {new Date(s.occurred_at).toLocaleTimeString('es-PE', { hour: '2-digit', minute: '2-digit' })}
                    </p>
                  </div>
                  <div className="text-right shrink-0">
                    <p className="text-xs font-black text-[#0b2545] tabular-nums">{soles(s.amount_cents)}</p>
                    <span
                      className={`inline-block text-[10px] font-bold px-1.5 py-0.5 rounded-full ${
                        isPending ? 'bg-amber-100 text-amber-800' : 'bg-emerald-50 text-emerald-700'
                      }`}
                    >
                      {isPending ? 'Pendiente' : 'Validada'}
                    </span>
                  </div>
                </m.button>
              );
            })}
          </div>
        )}
      </section>

      {/* 8. Banner del próximo taller de mentorías y formalización */}
      {data.workshop && (
        <div className="p-3.5 rounded-2xl bg-white border border-[#e1e8f8] shadow-xs flex items-start gap-3">
          <div className="w-9 h-9 rounded-xl bg-[#eff3ff] text-[#1a3bb0] flex items-center justify-center shrink-0">
            <Calendar size={18} />
          </div>
          <div className="min-w-0 flex-1">
            <span className="text-[10px] font-black uppercase text-[#1a3bb0]">Próximo taller gratuito</span>
            <p className="text-xs font-bold text-[#0b2545] leading-snug mt-0.5">{data.workshop.title}</p>
            <p className="text-[10px] text-[#4a5f7e] mt-0.5">
              {data.workshop.channel} · {data.workshop.seats_note}
            </p>
          </div>
        </div>
      )}

      <DailyCloseSheet open={dailyCloseOpen} onClose={() => setDailyCloseOpen(false)} />
      <CounterModeSheet open={counterOpen} onClose={() => setCounterOpen(false)} />

      {testerOpen && (
        <div className="fixed inset-0 z-50 bg-black/50 flex items-end justify-center p-3" onClick={() => setTesterOpen(false)}>
          <div
            role="dialog"
            aria-modal="true"
            aria-label="Probar detector Yape y Plin"
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-md max-h-[85dvh] overflow-y-auto bg-white rounded-3xl p-5 shadow-2xl"
          >
            <ValidatorTesterContent onClose={() => setTesterOpen(false)} />
          </div>
        </div>
      )}
    </PullToRefresh>
  );
};
