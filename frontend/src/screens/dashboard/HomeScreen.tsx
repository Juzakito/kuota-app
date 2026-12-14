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
  ArrowUpRight,
  BarChart3,
  Bell,
  Calendar,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Compass,
  FlaskConical,
  Lock,
  Receipt,
  RefreshCw,
  ShieldCheck,
  Sparkles,
  Store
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
    case 'PAYMENT_LINK': return 'KuotaPay';
    case 'AGENT_QR': return 'Agente · QR';
    case 'AGENT_POS': return 'Agente · KuotaPay';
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
    <PullToRefresh onRefresh={loadData} className="flex-1 px-5 py-4 space-y-4">
      {/* 1. Barra superior limpia DESIGN.md §6.2 (sin chip Informal/Formal ruidoso) */}
      <div className="flex items-center justify-between pt-0.5 gap-3">
        <button
          type="button"
          onClick={onOpenProfile}
          className="flex items-center gap-3 min-w-0 text-left cursor-pointer"
        >
          <Avatar url={data.avatar_url} name={data.business_name} size={40} />
          <div className="min-w-0">
            <div className="text-xs font-normal text-[#4A5F7E] truncate leading-tight">
              {data.greeting_prefix}, {data.greeting_name}
            </div>
            <div className="font-display text-[17px] font-semibold text-[#0B2545] truncate leading-snug tracking-[-0.01em]">
              {data.business_name}
            </div>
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
              className="w-11 h-11 rounded-full lg-pill text-[#0B2545] flex items-center justify-center shrink-0 cursor-pointer"
            >
              <Compass size={19} strokeWidth={1.9} />
            </m.button>
          )}
          <m.button
            type="button"
            whileTap={reduced ? undefined : { scale: 0.92 }}
            onClick={onOpenNotifications}
            aria-label={unread > 0 ? `Notificaciones (${unread} sin leer)` : 'Notificaciones'}
            className="w-11 h-11 rounded-full lg-pill flex items-center justify-center text-[#0B2545] relative shrink-0 cursor-pointer"
          >
            <m.span
              animate={
                unread > 0 && !reduced
                  ? { rotate: [0, -12, 12, -6, 6, 0] }
                  : { rotate: 0 }
              }
              transition={{ duration: 0.65, repeat: unread > 0 ? Infinity : 0, repeatDelay: 4.5 }}
            >
              <Bell size={19} strokeWidth={1.9} />
            </m.span>
            {unread > 0 && (
              <m.span
                initial={reduced ? false : { scale: 0 }}
                animate={{ scale: 1 }}
                transition={{ type: 'spring', stiffness: 520, damping: 22 }}
                className="absolute -top-0.5 -right-0.5 min-w-[20px] h-5 px-1 rounded-full bg-[#1A3BB0] text-[#FFFEFF] font-display text-[11px] font-semibold flex items-center justify-center ring-2 ring-[#E6EDFD]"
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

      {/* 2. Tarjeta Hero oficial DESIGN.md §6.3 (Persian Blue #1A3BB0 único protagonista) */}
      <m.button
        type="button"
        {...cardEnter(0.03)}
        whileTap={reduced ? undefined : { scale: 0.985 }}
        onClick={() => onNavigateTab('ventas')}
        className="w-full text-left p-5 lg-hero-sapphire rounded-[28px] text-[#FFFEFF] space-y-4 cursor-pointer"
      >
        <div className="relative z-10 flex items-center justify-between gap-2">
          <span className="inline-flex items-center gap-2 font-display text-sm font-semibold text-[#AFC5F6]">
            {valStatus === 'ACTIVE' && (
              <span className="relative flex h-2 w-2" aria-hidden="true">
                <span className="motion-safe:animate-ping absolute inline-flex h-full w-full rounded-full bg-[#FFFEFF] opacity-75" />
                <span className="relative inline-flex rounded-full h-2 w-2 bg-[#FFFEFF]" />
              </span>
            )}
            Ventas de hoy
          </span>
          <span className="w-9 h-9 rounded-full bg-[#FFFEFF] text-[#0B2545] flex items-center justify-center shrink-0">
            <ArrowUpRight size={17} strokeWidth={2.1} aria-hidden="true" />
          </span>
        </div>

        <div className="relative z-10 kuota-hero-amount tabular-nums">
          <AnimatedAmount cents={data.today_sales.total_cents} />
        </div>

        <div className="relative z-10 grid grid-cols-3 gap-2 pt-0.5">
          <div className="rounded-[16px] bg-[#FFFEFF]/12 px-2.5 py-2.5 min-w-0">
            <p className="text-[11.5px] text-[#AFC5F6] font-normal truncate">Yape / Plin</p>
            <p className="font-display font-semibold text-[13px] text-[#FFFEFF] mt-0.5 tabular-nums truncate">
              {soles(data.today_sales.by_channel.yape_plin_cents)}
            </p>
          </div>
          <div className="rounded-[16px] bg-[#FFFEFF]/12 px-2.5 py-2.5 min-w-0">
            <p className="text-[11.5px] text-[#AFC5F6] font-normal truncate">KuotaPay</p>
            <p className="font-display font-semibold text-[13px] text-[#FFFEFF] mt-0.5 tabular-nums truncate">
              {soles(data.today_sales.by_channel.pos_cents)}
            </p>
          </div>
          <div className="rounded-[16px] bg-[#FFFEFF]/12 px-2.5 py-2.5 min-w-0">
            <p className="text-[11.5px] text-[#AFC5F6] font-normal truncate">Agente</p>
            <p className="font-display font-semibold text-[13px] text-[#FFFEFF] mt-0.5 tabular-nums truncate">
              {soles(data.today_sales.by_channel.agent_cents)}
            </p>
          </div>
        </div>

        {data.is_formal && data.today_sales.pending_48h_cents > 0 && (
          <div className="relative z-10 pt-2.5 border-t border-[#FFFEFF]/15 flex items-center justify-between text-xs text-[#AFC5F6] font-medium">
            <span>Por abonar en 48 h: {soles(data.today_sales.pending_48h_cents)}</span>
            <ChevronRight size={15} />
          </div>
        )}
      </m.button>

      {/* 3. Accesos rápidos con Rocki (imágenes reemplazables en /brand/rocki-*.png) */}
      <m.div {...cardEnter(0.06)} className="grid grid-cols-4 gap-2">
        {[
          {
            label: 'KuotaPay',
            src: '/brand/rocki-kuotapay.png',
            fallback: '/brand/rocki-fly.png',
            locked: !data.is_formal,
            onClick: onOpenCharge
          },
          {
            label: 'Mi agente',
            src: '/brand/rocki-agente.png',
            fallback: '/brand/rocki-wave.png',
            locked: false,
            onClick: () => onNavigateTab('agente')
          },
          {
            label: 'Mis ventas',
            src: '/brand/rocki-ventas.png',
            fallback: '/brand/rocki-celebrate.png',
            locked: false,
            onClick: () => onNavigateTab('ventas')
          },
          {
            label: 'Productos',
            src: '/brand/rocki-productos.png',
            fallback: '/brand/rocki-point.png',
            locked: false,
            onClick: onOpenProducts
          }
        ].map((item) => (
          <button
            key={item.label}
            type="button"
            onClick={() => {
              hapticLight();
              item.onClick();
            }}
            className="px-1.5 py-2.5 rounded-[20px] kuota-card flex flex-col items-center gap-1.5 text-center cursor-pointer active:scale-95 transition relative"
          >
            {item.locked && (
              <span
                className="absolute top-2 right-2 w-4 h-4 rounded-full bg-[#E6EDFD] text-[#0B2545] flex items-center justify-center"
                title="Requiere RUC"
              >
                <Lock size={9} strokeWidth={2.4} />
              </span>
            )}
            <div className="w-12 h-12 rounded-[14px] overflow-hidden flex items-center justify-center bg-[#FFFEFF]">
              <img
                src={item.src}
                alt={item.label}
                loading="eager"
                onError={(e) => {
                  const img = e.currentTarget;
                  if (img.dataset.fallbackApplied) return;
                  img.dataset.fallbackApplied = '1';
                  img.src = item.fallback;
                }}
                className="w-12 h-12 object-contain"
              />
            </div>
            <span className="font-display text-[11.5px] font-semibold text-[#0B2545] leading-tight truncate w-full">
              {item.label}
            </span>
          </button>
        ))}
      </m.div>

      {/* 4. Meta diaria/mensual compacta */}
      <SalesGoalCard onOpenCatalog={() => window.open(KUOTA_STUDIO_URL, '_blank', 'noopener,noreferrer')} />

      {/* 4B. Modo Día 1 guiado o accesos Mostrador + Cierre (sin subtextos ruidosos) */}
      {isDayOneMerchant ? (
        <m.section {...cardEnter(0.1)} className="p-4 rounded-[24px] kuota-card space-y-2.5">
          <div className="flex items-center justify-between">
            <p className="font-display text-[15px] font-semibold text-[#0B2545]">Primeros pasos</p>
            <span className="px-2.5 py-0.5 rounded-full bg-[#E6EDFD] text-[#1A3BB0] font-display text-xs font-semibold">
              {valStatus === 'ACTIVE' ? '1 / 2' : '0 / 2'}
            </span>
          </div>
          <div className="space-y-2">
            <button
              type="button"
              onClick={() => void enableListener().then(() => setValStatus(listenerStatus()))}
              className="w-full px-3.5 py-3 rounded-[16px] bg-[#E6EDFD]/60 flex items-center justify-between gap-2 text-left cursor-pointer"
            >
              <span className="flex items-center gap-2.5 font-display text-[13px] font-semibold text-[#0B2545]">
                <CheckCircle2 size={17} className={valStatus === 'ACTIVE' ? 'text-[#1A3BB0]' : 'text-[#4A5F7E]'} />
                Activar Validador Yape y Plin
              </span>
              <span className="font-display text-xs font-semibold text-[#1A3BB0]">
                {valStatus === 'ACTIVE' ? 'Activo' : 'Activar'}
              </span>
            </button>
            <button
              type="button"
              onClick={() => setTesterOpen(true)}
              className="w-full px-3.5 py-3 rounded-[16px] bg-[#E6EDFD]/60 flex items-center justify-between gap-2 text-left cursor-pointer"
            >
              <span className="flex items-center gap-2.5 font-display text-[13px] font-semibold text-[#0B2545]">
                <FlaskConical size={16} className="text-[#1A3BB0]" />
                Probar detector de pagos
              </span>
              <span className="font-display text-xs font-semibold text-[#1A3BB0]">Probar</span>
            </button>
          </div>
          <button
            type="button"
            onClick={toggleAdvancedTools}
            className="w-full pt-1 flex items-center justify-center gap-1 font-display text-xs font-semibold text-[#4A5F7E] cursor-pointer"
          >
            <span>{showAdvancedCards ? 'Ver menos' : 'Más herramientas'}</span>
            <ChevronDown size={14} className={`transition-transform ${showAdvancedCards ? 'rotate-180' : ''}`} />
          </button>
        </m.section>
      ) : (
        <m.div {...cardEnter(0.1)} className="grid grid-cols-2 gap-3">
          <button
            type="button"
            onClick={() => {
              hapticLight();
              setCounterOpen(true);
            }}
            className="p-4 rounded-[24px] kuota-card flex items-center gap-3 text-left cursor-pointer active:scale-[0.98] transition"
          >
            <span className="w-10 h-10 rounded-full bg-[#E6EDFD] text-[#0B2545] flex items-center justify-center shrink-0">
              <ShieldCheck size={18} strokeWidth={1.9} />
            </span>
            <p className="font-display text-[14px] font-semibold text-[#0B2545] truncate">Mostrador</p>
          </button>

          <button
            type="button"
            onClick={() => {
              hapticLight();
              setDailyCloseOpen(true);
            }}
            className="p-4 rounded-[24px] kuota-card-soft flex items-center gap-3 text-left cursor-pointer active:scale-[0.98] transition"
          >
            <span className="w-10 h-10 rounded-full bg-[#FFFEFF] text-[#0B2545] flex items-center justify-center shrink-0">
              <BarChart3 size={18} strokeWidth={1.9} />
            </span>
            <p className="font-display text-[14px] font-semibold text-[#0B2545] truncate">Cierre de caja</p>
          </button>
        </m.div>
      )}

      {/* 5. Grilla 2 columnas alternada Suave + Estándar (DESIGN.md §6.3 · sin pills Con RUC ni 0%) */}
      {showAdvancedCards && (onOpenStore || onOpenPhase4) && (
        <div className="grid grid-cols-2 gap-3">
          {onOpenStore && (
            <button
              type="button"
              onClick={onOpenStore}
              className="p-4 rounded-[24px] kuota-card-soft text-left flex flex-col justify-between gap-4 cursor-pointer active:scale-[0.98] transition"
            >
              <div className="flex items-center justify-between">
                <span className="w-10 h-10 rounded-full bg-[#FFFEFF] text-[#0B2545] flex items-center justify-center">
                  <Store size={19} strokeWidth={1.9} />
                </span>
                <span className="w-9 h-9 rounded-full bg-[#0B2545] text-[#FFFEFF] flex items-center justify-center">
                  <ArrowUpRight size={16} />
                </span>
              </div>
              <p className="font-display text-[15px] font-semibold text-[#0B2545] leading-snug">Kuota Studio</p>
            </button>
          )}
          {onOpenPhase4 && (
            <button
              type="button"
              onClick={() => onOpenPhase4((data.cashback_balance_cents || 0) > 0 ? 'cashback' : 'bnpl')}
              className="p-4 rounded-[24px] kuota-card text-left flex flex-col justify-between gap-4 cursor-pointer active:scale-[0.98] transition"
            >
              <div className="flex items-center justify-between">
                <span className="w-10 h-10 rounded-full bg-[#E6EDFD] text-[#1A3BB0] flex items-center justify-center">
                  <Sparkles size={19} strokeWidth={1.9} />
                </span>
                <span className="w-9 h-9 rounded-full bg-[#E6EDFD] text-[#0B2545] flex items-center justify-center">
                  <ArrowUpRight size={16} />
                </span>
              </div>
              <p className="font-display text-[15px] font-semibold text-[#0B2545] leading-snug">Crédito y Red</p>
            </button>
          )}
        </div>
      )}

      {/* 6. Banner Formalízate (Periwinkle limpio DESIGN.md · sin caja amarilla) */}
      {!data.is_formal && (
        <button
          type="button"
          onClick={onOpenFormalize}
          className="w-full px-4 py-3.5 rounded-[24px] kuota-card-soft flex items-center justify-between gap-3 text-left cursor-pointer active:scale-[0.99] transition"
        >
          <div className="min-w-0">
            <p className="font-display text-[14px] font-semibold text-[#0B2545] leading-snug">
              Activa KuotaPay con tu RUC
            </p>
            <p className="text-xs text-[#4A5F7E] mt-0.5 truncate">
              Cobra con tarjeta al 1% y emite boletas
            </p>
          </div>
          <span className="w-9 h-9 rounded-full bg-[#0B2545] text-[#FFFEFF] flex items-center justify-center shrink-0">
            <ArrowUpRight size={16} />
          </span>
        </button>
      )}

      {/* 7. Últimas ventas (DESIGN.md §6.8 · lista limpia en tarjeta White) */}
      <section className="space-y-3 pt-1">
        <div className="flex items-center justify-between px-0.5">
          <h2 className="font-display text-[17px] font-semibold text-[#0B2545]">Últimas ventas</h2>
          <button
            type="button"
            onClick={() => onNavigateTab('ventas')}
            className="font-display text-[13px] font-semibold text-[#1A3BB0] cursor-pointer"
          >
            Ver todas
          </button>
        </div>

        {data.recent_sales.length === 0 ? (
          <div className="p-5 rounded-[24px] kuota-card flex items-center gap-3.5">
            <img
              src="/brand/rocki-wave.png"
              alt="Rocki"
              className="w-12 h-12 object-contain shrink-0"
            />
            <p className="text-[13px] text-[#4A5F7E] leading-snug">
              Tus pagos de Yape, Plin y KuotaPay aparecerán aquí.
            </p>
          </div>
        ) : (
          <div className="rounded-[24px] kuota-card overflow-hidden divide-y divide-[#E6EDFD]">
            {data.recent_sales.map((s, idx) => {
              const isPending = s.status === 'PENDING';
              return (
                <m.button
                  key={s.id}
                  type="button"
                  {...cardEnter(0.1 + idx * 0.03)}
                  whileTap={reduced ? undefined : { scale: 0.99 }}
                  onClick={() => (onOpenSaleDetail ? onOpenSaleDetail(s.id) : onNavigateTab('ventas'))}
                  className="w-full px-4 py-3.5 min-h-[64px] flex items-center justify-between gap-3 text-left cursor-pointer hover:bg-[#E6EDFD]/35 transition-colors"
                >
                  <div className="flex items-center gap-3 min-w-0">
                    <span className="w-10 h-10 rounded-full bg-[#E6EDFD] text-[#0B2545] flex items-center justify-center shrink-0">
                      <Receipt size={17} strokeWidth={1.9} />
                    </span>
                    <div className="min-w-0">
                      <p className="font-display text-[14px] font-semibold text-[#0B2545] truncate">
                        {s.concept || s.payer_name || 'Venta'}
                      </p>
                      <p className="text-xs text-[#4A5F7E] truncate">
                        {channelLabel(s.source)} · {new Date(s.occurred_at).toLocaleTimeString('es-PE', { hour: '2-digit', minute: '2-digit' })}
                      </p>
                    </div>
                  </div>
                  <div className="text-right shrink-0">
                    <p className="font-body text-[14px] font-medium text-[#0B2545] tabular-nums">{soles(s.amount_cents)}</p>
                    {isPending && (
                      <span className="inline-block font-display text-[11px] font-semibold text-[#1A3BB0]">
                        Pendiente
                      </span>
                    )}
                  </div>
                </m.button>
              );
            })}
          </div>
        )}
      </section>

      {/* 8. Próximo taller (compacto, sin mayúsculas ruidosas) */}
      {data.workshop && (
        <div className="p-4 rounded-[24px] kuota-card flex items-center gap-3">
          <div className="w-10 h-10 rounded-full bg-[#E6EDFD] text-[#1A3BB0] flex items-center justify-center shrink-0">
            <Calendar size={18} strokeWidth={1.9} />
          </div>
          <div className="min-w-0 flex-1">
            <p className="font-display text-[14px] font-semibold text-[#0B2545] leading-snug truncate">{data.workshop.title}</p>
            <p className="text-xs text-[#4A5F7E] truncate">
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
