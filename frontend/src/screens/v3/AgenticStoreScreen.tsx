// Fase 3 · Estudio completo de Tienda Agentic Commerce (T1–T6 + acceso O1–O3 · ACTPRD 30-nov-2026):
//   T1 Crear / Identidad (nombre, URL /t/slug, logo, colores, horario)
//   T2 Productos de la tienda (foto, descripción + sugerencia IA, stock/siempre disponible, variantes, categoría, visible)
//   T3 Entrega y políticas (PICKUP, LOCAL por zonas, PROVINCE, tiempos, devoluciones)
//   T4 Agentes de IA (ALL UCP+MCP / KUOTA_ONLY / NONE, monto máximo por pedido, productos excluidos)
//   T5 Vista previa móvil y Publicar / Pausar
//   T6 Mi tienda (link, QR imprimible, ventas por canal, plan Agente + Tienda S/ 337, UCP/MCP y pedidos O1–O3)
import React, { useCallback, useEffect, useState } from 'react';
import { m, useReducedMotion } from 'framer-motion';
import { v3Api, type DeliveryMethodItem, type MyStoreResponse, type StoreProductItem } from '../../api/v3';
import { useToast } from '../../components/toast-context';
import { LoadState } from '../../components/LoadState';
import { QrCode } from '../../components/QrCode';
import { PhotoSourceSheet } from '../../components/PhotoSourceSheet';
import { StoreOrdersPanel } from './StoreOrdersPanel';
import { MerchantMcpPanel } from '../../components/v3/MerchantMcpPanel';
import { useMerchantSync, useMerchantSyncStatus } from '../../lib/merchantSync';
import {
  ArrowLeft,
  Bot,
  Camera,
  CheckCircle2,
  Clock,
  Copy,
  ExternalLink,
  Eye,
  Lock,
  Monitor,
  Package,
  PauseCircle,
  PlayCircle,
  Share2,
  ShoppingBag,
  Store,
  Truck
} from 'lucide-react';

interface AgenticStoreScreenProps {
  onBack: () => void;
  onOpenFormalize: () => void;
  onOpenCatalog: () => void;
}

type StoreTab = 'T6' | 'T1' | 'T2' | 'T3' | 'T4' | 'T5' | 'O1';
const SWATCHES = ['#00248b', '#1a3bb0', '#0b2545', '#047857', '#254bdb', '#b45309'];
const CATEGORIES = ['General', 'Ropa y moda', 'Calzado', 'Bodega y alimentos', 'Restaurantes', 'Tecnología', 'Hogar', 'Belleza'];
const soles = (cents: number) => `S/ ${(Number(cents || 0) / 100).toLocaleString('es-PE', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

export const AgenticStoreScreen: React.FC<AgenticStoreScreenProps> = ({
  onBack,
  onOpenFormalize,
  onOpenCatalog
}) => {
  const toast = useToast();
  const reduced = useReducedMotion();
  const cardEnter = (delay = 0) =>
    reduced
      ? {}
      : {
          initial: { opacity: 0, y: 12 },
          animate: { opacity: 1, y: 0 },
          transition: { duration: 0.28, delay, ease: [0.22, 1, 0.36, 1] as const }
        };
  const [data, setData] = useState<MyStoreResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState(false);
  const [saving, setSaving] = useState(false);
  const [tab, setTab] = useState<StoreTab>('T6');

  // T1 Identidad
  const [slug, setSlug] = useState('');
  const [title, setTitle] = useState('');
  const [tagline, setTagline] = useState('');
  const [logoUrl, setLogoUrl] = useState('');
  const [whatsapp, setWhatsapp] = useState('');
  const [themeColor, setThemeColor] = useState('#00248b');
  const [scheduleText, setScheduleText] = useState('Lunes a sábado 9:00 a.m. – 8:00 p.m.');
  const syncStatus = useMerchantSyncStatus();

  // T2 Productos
  const [editingProd, setEditingProd] = useState<StoreProductItem | null>(null);
  const [pDesc, setPDesc] = useState('');
  const [pPhoto, setPPhoto] = useState('');
  const [pCat, setPCat] = useState('General');
  const [pStock, setPStock] = useState('');
  const [pVariants, setPVariants] = useState('');
  const [pVisible, setPVisible] = useState(true);
  const [pExcluded, setPExcluded] = useState(false);

  // Entrega y políticas (guardamos texto crudo para editar comas y decimales sin cortes)
  const [deliveryMethods, setDeliveryMethods] = useState<Array<DeliveryMethodItem & { zonesText: string; feeText: string }>>([]);
  const [returnPolicy, setReturnPolicy] = useState('');
  const [returnDays, setReturnDays] = useState('7');

  // Selector de foto con recortador estilo Telegram (logo circular o producto cuadrado)
  const [photoPickerTarget, setPhotoPickerTarget] = useState<'logo' | 'product' | null>(null);

  // T4 Agentes IA
  const [agentsMode, setAgentsMode] = useState<'ALL' | 'KUOTA_ONLY' | 'NONE'>('ALL');
  const [agentMaxPen, setAgentMaxPen] = useState('2000');
  const [excludedIds, setExcludedIds] = useState<string[]>([]);

  const load = useCallback(() => {
    v3Api
      .getMyStore()
      .then((st) => {
        setData(st);
        setSlug(st.store?.slug || st.suggested_slug || '');
        setTitle(st.store?.title || st.merchant_name || '');
        setTagline(st.store?.tagline || '');
        setLogoUrl(st.store?.logo_url || '');
        setWhatsapp(st.store?.whatsapp_phone || '');
        setThemeColor(st.store?.theme_color || '#00248b');
        setScheduleText(st.store?.schedule_text || 'Lunes a sábado 9:00 a.m. – 8:00 p.m.');
        setReturnPolicy(st.store?.return_policy_text || 'Cambios y devoluciones dentro de los 7 días calendario presentando tu boleta y el producto sin uso.');
        setReturnDays(String(st.store?.return_window_days || 7));
        setAgentsMode(st.store?.agents_mode || (st.store?.accept_ai_agents === false ? 'NONE' : 'ALL'));
        setAgentMaxPen(String(Math.round((st.store?.agent_max_order_cents || 200000) / 100)));
        setExcludedIds((st.catalog || []).filter((p) => p.agent_excluded).map((p) => p.product_id));
        const dm = st.delivery_methods || [];
        const byType = new Map(dm.map((m) => [m.type, m]));
        const defaults: DeliveryMethodItem[] = [
          byType.get('PICKUP') || { type: 'PICKUP', label: 'Recojo en tienda', zones: [st.merchant_address || 'Tienda física'], fee_cents: 0, eta_text: 'Listo en 1 a 2 h', active: true },
          byType.get('LOCAL') || { type: 'LOCAL', label: 'Delivery local', zones: [st.merchant_district || 'Lima Metropolitana'], fee_cents: 1000, eta_text: 'Mismo día (2 a 4 h)', active: true },
          byType.get('PROVINCE') || { type: 'PROVINCE', label: 'Envío a provincia', zones: ['Todo el Perú (agencia)'], fee_cents: 2000, eta_text: '2 a 4 días hábiles', active: false }
        ];
        setDeliveryMethods(
          defaults.map((m) => ({
            ...m,
            zonesText: (m.zones || []).join(', '),
            feeText: m.fee_cents % 100 === 0 ? String(m.fee_cents / 100) : (m.fee_cents / 100).toFixed(2)
          }))
        );
        if (!st.store) setTab('T1');
        setLoadError(false);
      })
      .catch(() => {
        setLoadError(true);
        toast.error('No pudimos cargar tu Tienda Agentic.');
      })
      .finally(() => setLoading(false));
  }, [toast]);

  useEffect(() => {
    load();
  }, [load]);

  // Sincronización en tiempo real: cualquier edición hecha en Kuota Studio (/studio) se refleja al instante aquí.
  useMerchantSync(['store', 'catalog', 'collections', 'orders', 'delivery', 'refunds'], () => {
    if (!editingProd) load();
  });

  const copyText = (text: string, label: string) => {
    navigator.clipboard?.writeText(text).then(
      () => toast.success(`${label} copiado`),
      () => toast.info(text)
    );
  };

  const saveIdentity = async (nextStatus?: 'DRAFT' | 'LIVE' | 'PAUSED') => {
    setSaving(true);
    try {
      const res = await v3Api.saveMyStore({
        slug: slug.trim() || undefined,
        title: title.trim() || undefined,
        tagline: tagline.trim(),
        logo_url: logoUrl.trim() || null,
        whatsapp_phone: whatsapp.trim() || undefined,
        theme_color: themeColor,
        schedule_text: scheduleText.trim(),
        return_policy_text: returnPolicy.trim(),
        return_window_days: Math.max(1, Math.min(30, Number(returnDays) || 7)),
        agents_mode: agentsMode,
        agent_max_order_cents: Math.max(1000, Math.round((Number(agentMaxPen) || 2000) * 100)),
        ...(nextStatus ? { status: nextStatus, active: nextStatus === 'LIVE' } : {})
      });
      toast.success(res.store.active ? '¡Tienda guardada y publicada!' : 'Cambios guardados');
      load();
    } catch (e: any) {
      toast.error(e?.message || 'No pudimos guardar tu tienda.');
    } finally {
      setSaving(false);
    }
  };

  const openEditProd = (p: StoreProductItem) => {
    setEditingProd(p);
    setPDesc(p.description || '');
    setPPhoto(p.photos?.[0] || '');
    setPCat(p.category || 'General');
    setPStock(p.stock === null || p.stock === undefined ? '' : String(p.stock));
    setPVariants(p.variants?.map((v) => `${v.name}: ${v.options.join(', ')}`).join(' | ') || '');
    setPVisible(p.visible);
    setPExcluded(p.agent_excluded);
  };

  const saveProd = async () => {
    if (!editingProd) return;
    setSaving(true);
    try {
      const parsedVariants = pVariants
        .split('|')
        .map((seg) => seg.trim())
        .filter(Boolean)
        .map((seg) => {
          const [name, opts] = seg.split(':');
          return { name: (name || 'Opción').trim(), options: (opts || '').split(',').map((o) => o.trim()).filter(Boolean) };
        })
        .filter((v) => v.options.length > 0);

      // Preserva las fotos adicionales cargadas desde Kuota Studio en PC (índices 1..7)
      const extraPhotos = (editingProd.photos || []).slice(1);
      const nextPhotos = pPhoto.trim() ? [pPhoto.trim(), ...extraPhotos] : extraPhotos;

      await v3Api.updateStoreProduct(editingProd.product_id, {
        description: pDesc.trim(),
        photos: nextPhotos,
        category: pCat,
        variants: parsedVariants,
        stock: pStock.trim() === '' ? null : Math.max(0, Math.floor(Number(pStock) || 0)),
        visible: pVisible,
        agent_excluded: pExcluded
      });
      toast.success('Producto actualizado en tienda');
      setEditingProd(null);
      load();
    } catch (e: any) {
      toast.error(e?.message || 'No pudimos guardar el producto.');
    } finally {
      setSaving(false);
    }
  };

  const suggestDescription = async () => {
    if (!editingProd) return;
    try {
      const r = await v3Api.suggestStoreProductDesc(editingProd.product_id, pCat);
      setPDesc(r.suggestion);
      toast.success('Descripción sugerida lista');
    } catch {
      toast.error('No pudimos generar la sugerencia.');
    }
  };

  const saveDeliveryAndPolicies = async () => {
    setSaving(true);
    try {
      const normalized: DeliveryMethodItem[] = deliveryMethods.map((m) => ({
        id: m.id,
        type: m.type,
        label: m.label,
        zones: m.zonesText.split(',').map((z) => z.trim()).filter(Boolean),
        fee_cents: m.type === 'PICKUP' ? 0 : Math.max(0, Math.round((Number(m.feeText.replace(',', '.')) || 0) * 100)),
        eta_text: m.eta_text.trim() || 'Mismo día',
        active: m.active
      }));
      const activeMethods = normalized.filter((m) => m.active);
      if (!activeMethods.length) {
        toast.error('Activa al menos un método de entrega.');
        setSaving(false);
        return;
      }
      await v3Api.saveStoreDelivery(normalized);
      await v3Api.saveMyStore({
        schedule_text: scheduleText.trim(),
        return_policy_text: returnPolicy.trim(),
        return_window_days: Math.max(1, Math.min(30, Number(returnDays) || 7))
      });
      toast.success('Entrega y políticas actualizadas');
      load();
    } catch (e: any) {
      toast.error(e?.message || 'No pudimos guardar los métodos de entrega.');
    } finally {
      setSaving(false);
    }
  };

  const saveAgentsControls = async () => {
    setSaving(true);
    try {
      await v3Api.saveStoreAgents({
        agents_mode: agentsMode,
        agent_max_order_cents: Math.max(1000, Math.round((Number(agentMaxPen) || 2000) * 100)),
        excluded_product_ids: excludedIds
      });
      toast.success('Controles de agentes de IA guardados');
      load();
    } catch (e: any) {
      toast.error(e?.message || 'No pudimos guardar los controles de agentes.');
    } finally {
      setSaving(false);
    }
  };

  const togglePublishPause = async () => {
    setSaving(true);
    try {
      if (data?.store?.active) {
        await v3Api.pauseMyStore();
        toast.info('Tienda pausada (modo vacaciones). Tu catálogo sigue intacto.');
      } else if (data?.store) {
        await v3Api.publishMyStore();
        toast.success('¡Tu tienda está en línea en /t/' + data.store.slug + '!');
      } else {
        await saveIdentity('LIVE');
      }
      load();
    } catch (e: any) {
      toast.error(e?.message || 'No pudimos cambiar el estado de la tienda.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="flex-1 flex flex-col bg-[#f9f9ff] pb-10">
      {photoPickerTarget && (
        <PhotoSourceSheet
          hasPhoto={photoPickerTarget === 'logo' ? Boolean(logoUrl) : Boolean(pPhoto)}
          title={photoPickerTarget === 'logo' ? 'Logo de tu tienda' : 'Foto del producto'}
          shape={photoPickerTarget === 'logo' ? 'circle' : 'square'}
          onCropped={(dataUrl) => {
            if (photoPickerTarget === 'logo') setLogoUrl(dataUrl);
            else setPPhoto(dataUrl);
            toast.success(photoPickerTarget === 'logo' ? 'Logo listo. Guarda para publicar.' : 'Foto lista. Guarda el producto.');
          }}
          onRemove={() => {
            if (photoPickerTarget === 'logo') setLogoUrl('');
            else setPPhoto('');
          }}
          onClose={() => setPhotoPickerTarget(null)}
        />
      )}

      <div className="sticky top-0 z-20 bg-[#f9f9ff]/95 backdrop-blur border-b border-[#e1e8f8] px-4 py-3 space-y-2.5">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-3 min-w-0">
            <m.button
              type="button"
              whileTap={reduced ? undefined : { scale: 0.92 }}
              aria-label="Volver"
              onClick={onBack}
              className="w-9 h-9 rounded-full bg-white border border-[#e1e8f8] flex items-center justify-center text-[#1a3bb0] cursor-pointer shrink-0 shadow-xs"
            >
              <ArrowLeft size={18} />
            </m.button>
            <div className="min-w-0">
              <h1 className="text-base font-black text-[#0b2545] truncate">Mi tienda online</h1>
              <p className="text-[11px] text-[#4a5f7e] truncate flex items-center gap-1.5">
                <span className="relative flex h-2 w-2 shrink-0">
                  {syncStatus === 'live' && <span className="motion-safe:animate-ping absolute inline-flex h-full w-full rounded-full bg-emerald-400 opacity-75" />}
                  <span className={`relative inline-flex rounded-full h-2 w-2 ${syncStatus === 'live' ? 'bg-emerald-500' : 'bg-slate-400'}`} />
                </span>
                {syncStatus === 'live' ? 'Sincronizada en tiempo real · 360 Pay' : 'Web, WhatsApp y 360 Pay'}
              </p>
            </div>
          </div>
          {data?.store && (
            <span className={`px-2.5 py-1 rounded-full text-[10px] font-black shrink-0 ${data.store.active ? 'bg-emerald-100 text-emerald-800' : 'bg-slate-200 text-slate-700'}`}>
              {data.store.active ? 'EN LÍNEA' : 'PAUSADA'}
            </span>
          )}
        </div>

        {/* Navegación fiel al estilo Kuota */}
        {data?.is_formal && (
          <div className="flex gap-1.5 overflow-x-auto pb-0.5">
            {(
              [
                { id: 'T6', label: 'Resumen' },
                { id: 'T1', label: 'Identidad' },
                { id: 'T2', label: `Productos (${data.catalog_count})` },
                { id: 'T3', label: 'Entrega' },
                { id: 'T4', label: 'Canales IA' },
                { id: 'T5', label: 'Vista previa' },
                { id: 'O1', label: `Pedidos${data.stats.awaiting_accept_count ? ` (${data.stats.awaiting_accept_count})` : ''}` }
              ] as const
            ).map((item) => (
              <m.button
                key={item.id}
                type="button"
                whileTap={reduced ? undefined : { scale: 0.95 }}
                onClick={() => setTab(item.id)}
                className={`px-3 py-1.5 rounded-full text-[11px] font-black whitespace-nowrap cursor-pointer border transition-colors ${
                  tab === item.id
                    ? 'bg-[#00248b] text-white border-[#00248b]'
                    : 'bg-white text-[#4a5f7e] border-[#dbe3f6] hover:border-[#1a3bb0]'
                }`}
              >
                {item.label}
              </m.button>
            ))}
          </div>
        )}
      </div>

      {loading && !data ? (
        <LoadState error={loadError} onRetry={() => { setLoading(true); load(); }} />
      ) : !data ? (
        <LoadState error={true} onRetry={() => { setLoading(true); load(); }} />
      ) : !data.is_formal ? (
        <div className="p-4">
          <div className="p-5 rounded-3xl bg-amber-50 border border-amber-200 space-y-3">
            <div className="w-12 h-12 rounded-2xl bg-amber-100 text-amber-800 flex items-center justify-center">
              <Lock size={22} />
            </div>
            <h2 className="text-base font-black text-[#0b2545]">Solo comercios formales (RUC verificado)</h2>
            <p className="text-xs text-[#4a5f7e] leading-relaxed">
              La Tienda Agentic Commerce cobra directo con 360 Pay (liquidación en 48 h hábiles sin custodia de Kuota), emite boletas electrónicas automáticas y se conecta por UCP y MCP a ChatGPT, Gemini y el Agente Kuota.
            </p>
            <button type="button" onClick={onOpenFormalize} className="w-full py-3.5 rounded-2xl bg-amber-500 text-white font-black text-sm cursor-pointer">
              Formalizar mi negocio ahora
            </button>
          </div>
        </div>
      ) : (
        <div className="p-4 space-y-4">
          {/* ── T6 · Mi tienda (Dashboard principal · identidad oficial Kuota + animaciones) ─── */}
          {tab === 'T6' && (
            <>
              <m.section {...cardEnter(0.02)} className="rounded-3xl bg-white border border-[#e1e8f8] shadow-sm overflow-hidden">
                <div className="px-4 py-2.5 bg-[#eff3ff] border-b border-[#e1e8f8] flex items-center justify-between gap-2 text-[#0b2545]">
                  <span className="text-[11px] font-black">UCP · MCP · Liquidación directa 360 Pay</span>
                  <span className="text-[11px] font-black text-[#00248b]">S/ 337 / mes</span>
                </div>

                <div className="p-4 space-y-4">
                  {data.store && data.storefront_url ? (
                    <>
                      <div className="flex items-start justify-between gap-3">
                        <div className="min-w-0 space-y-1">
                          <p className="text-[11px] font-semibold text-[#4a5f7e]">
                            {data.store.active ? 'Tienda publicada en línea' : 'Tienda pausada temporalmente'}
                          </p>
                          <h2 className="text-lg font-black text-[#00248b] leading-tight truncate">
                            {data.store.hero_title || data.store.title}
                          </h2>
                          <p className="text-xs font-semibold text-[#0b2545] truncate">
                            {data.storefront_url.replace(/^https?:\/\//, '')}
                          </p>
                          {data.collections && data.collections.length > 0 && (
                            <p className="text-[11px] text-[#4a5f7e]">
                              {data.collections.length} {data.collections.length === 1 ? 'colección activa' : 'colecciones activas'} · {data.catalog_count} productos
                            </p>
                          )}
                        </div>
                        <div className="p-1.5 rounded-xl bg-[#f7f9ff] border border-[#e1e8f8] shrink-0">
                          <QrCode value={data.storefront_url} size={60} label={`Código QR de ${data.store.title}`} />
                        </div>
                      </div>

                      <div className="grid grid-cols-4 gap-2 pt-3 border-t border-[#e1e8f8] text-center">
                        {[
                          { label: 'Web', val: data.stats.by_channel?.web_cents ?? 0 },
                          { label: 'WhatsApp', val: data.stats.by_channel?.whatsapp_cents ?? 0 },
                          { label: 'Ag. Kuota', val: data.stats.by_channel?.kuota_agent_cents ?? 0 },
                          { label: 'Externos', val: data.stats.by_channel?.external_agent_cents ?? 0 }
                        ].map((ch) => (
                          <div key={ch.label} className="bg-[#f7f9ff] rounded-xl py-2 px-1 border border-[#eff3ff]">
                            <p className="text-[10px] text-[#4a5f7e] font-semibold">{ch.label}</p>
                            <p className="text-[11px] font-black text-[#0b2545] truncate mt-0.5 tabular-nums">{soles(ch.val)}</p>
                          </div>
                        ))}
                      </div>

                      <div className="grid grid-cols-2 gap-2">
                        <a
                          href={data.storefront_url}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="py-2.5 rounded-xl bg-[#00248b] hover:bg-[#1a3bb0] text-white text-xs font-black flex items-center justify-center gap-1.5 transition-colors"
                        >
                          <ExternalLink size={13} /> Abrir tienda
                        </a>
                        <m.button
                          type="button"
                          whileTap={reduced ? undefined : { scale: 0.97 }}
                          onClick={() => copyText(data.storefront_url!, 'Enlace /t/')}
                          className="py-2.5 rounded-xl bg-[#eff3ff] border border-[#d4e0ff] text-[#00248b] text-xs font-black flex items-center justify-center gap-1.5 cursor-pointer"
                        >
                          <Copy size={13} /> Copiar enlace
                        </m.button>
                      </div>
                      <div className="grid grid-cols-2 gap-2">
                        <m.button
                          type="button"
                          whileTap={reduced ? undefined : { scale: 0.97 }}
                          onClick={() => {
                            const msg = `Compra en ${data.store!.title}. Catálogo actualizado con boleta electrónica: ${data.storefront_url}`;
                            window.open(`https://wa.me/?text=${encodeURIComponent(msg)}`, '_blank', 'noopener');
                          }}
                          className="py-2 rounded-xl bg-emerald-50 border border-emerald-200 text-emerald-800 text-[11px] font-black flex items-center justify-center gap-1.5 cursor-pointer"
                        >
                          <Share2 size={13} /> Compartir WhatsApp
                        </m.button>
                        <m.button
                          type="button"
                          whileTap={reduced ? undefined : { scale: 0.97 }}
                          disabled={saving}
                          onClick={() => void togglePublishPause()}
                          className="py-2 rounded-xl bg-white border border-[#dbe3f6] text-[#0b2545] text-[11px] font-black flex items-center justify-center gap-1.5 cursor-pointer"
                        >
                          {data.store.active ? <><PauseCircle size={13} /> Pausar tienda</> : <><PlayCircle size={13} /> Publicar tienda</>}
                        </m.button>
                      </div>
                    </>
                  ) : (
                    <div className="space-y-3">
                      <h2 className="text-base font-black text-[#00248b]">Activa tu tienda online</h2>
                      <p className="text-xs text-[#4a5f7e] leading-relaxed">Se genera a partir de tu catálogo, cobra directo a tu cuenta con 360 Pay y emite boletas automáticas.</p>
                      <m.button type="button" whileTap={reduced ? undefined : { scale: 0.98 }} onClick={() => setTab('T1')} className="w-full py-3 rounded-xl bg-[#00248b] text-white font-black text-sm cursor-pointer">
                        Configurar mi tienda
                      </m.button>
                    </div>
                  )}
                </div>
              </m.section>

              {/* Accesos rápidos */}
              <div className="grid grid-cols-2 gap-2.5">
                {[
                  { id: 'T2' as StoreTab, icon: Package, title: 'Productos', sub: `${data.catalog_count} ítems · stock y fotos` },
                  { id: 'T3' as StoreTab, icon: Truck, title: 'Entrega', sub: `${deliveryMethods.filter((d) => d.active).length} métodos activos` },
                  { id: 'T4' as StoreTab, icon: Bot, title: 'Canales IA', sub: agentsMode === 'ALL' ? 'Todos activos' : agentsMode === 'KUOTA_ONLY' ? 'Solo Kuota' : 'Solo personas' },
                  { id: 'O1' as StoreTab, icon: ShoppingBag, title: 'Pedidos', sub: `${data.stats.total_orders} totales · ${data.pending_refunds_count || 0} dev.` }
                ].map((c, idx) => (
                  <m.button
                    key={c.id}
                    type="button"
                    {...cardEnter(0.05 + idx * 0.03)}
                    whileTap={reduced ? undefined : { scale: 0.97 }}
                    onClick={() => setTab(c.id)}
                    className="p-3.5 rounded-2xl bg-white border border-[#e1e8f8] text-left cursor-pointer hover:border-[#1a3bb0] transition-colors space-y-1.5"
                  >
                    <c.icon size={18} className="text-[#1a3bb0]" />
                    <p className="text-xs font-black text-[#0b2545]">{c.title}</p>
                    <p className="text-[11px] text-[#4a5f7e]">{c.sub}</p>
                  </m.button>
                ))}
              </div>

              {/* Acceso a Kuota Store Studio de escritorio */}
              <m.section {...cardEnter(0.16)} className="p-4 rounded-2xl bg-white border border-[#e1e8f8] space-y-3">
                <div className="flex items-start gap-3">
                  <div className="w-10 h-10 rounded-xl bg-[#eff3ff] text-[#00248b] flex items-center justify-center shrink-0">
                    <Monitor size={18} />
                  </div>
                  <div className="min-w-0 flex-1">
                    <p className="text-xs font-black text-[#0b2545]">Kuota Store Studio (Computadora)</p>
                    <p className="text-[11px] text-[#4a5f7e] leading-relaxed mt-0.5">
                      Edita portada, colores, tipografía, colecciones, descripciones enriquecidas y stock desde tu PC. Todo cambio se refleja al instante en esta app.
                    </p>
                  </div>
                </div>
                {(() => {
                  const studioUrl = data.studio_url || 'https://kuota-app-production.up.railway.app/studio';
                  return (
                    <div className="flex gap-2">
                      <a
                        href={studioUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="flex-1 py-2.5 rounded-xl bg-[#00248b] hover:bg-[#1a3bb0] text-white text-[11px] font-black flex items-center justify-center gap-1.5"
                      >
                        <ExternalLink size={12} /> Abrir en PC
                      </a>
                      <m.button
                        type="button"
                        whileTap={reduced ? undefined : { scale: 0.97 }}
                        onClick={() => copyText(studioUrl, 'Enlace Kuota Studio')}
                        className="flex-1 py-2.5 rounded-xl bg-[#eff3ff] border border-[#d4e0ff] text-[#00248b] text-[11px] font-black flex items-center justify-center gap-1.5 cursor-pointer"
                      >
                        <Copy size={12} /> Copiar enlace
                      </m.button>
                    </div>
                  );
                })()}
              </m.section>

              {data.ucp_url && (
                <m.section {...cardEnter(0.2)} className="p-3.5 rounded-2xl bg-white border border-[#e1e8f8] space-y-2">
                  <p className="text-[11px] font-black text-[#4a5f7e]">Integraciones UCP y MCP</p>
                  <div className="flex gap-2">
                    <button type="button" onClick={() => copyText(data.ucp_url!, 'Endpoint UCP')} className="flex-1 py-2 rounded-xl bg-[#eff3ff] border border-[#e1e8f8] text-[#00248b] text-[11px] font-black cursor-pointer">
                      Copiar UCP
                    </button>
                    <button type="button" onClick={() => copyText(data.mcp_url!, 'Servidor MCP')} className="flex-1 py-2 rounded-xl bg-[#eff3ff] border border-[#e1e8f8] text-[#00248b] text-[11px] font-black cursor-pointer">
                      Copiar MCP Server
                    </button>
                  </div>
                </m.section>
              )}
            </>
          )}

          {/* ── Identidad (URL /t/, logo con recortador y colores) ──── */}
          {tab === 'T1' && (
            <section className="p-4 rounded-3xl bg-white border border-[#e1e8f8] space-y-3">
              <h2 className="text-sm font-black text-[#0b2545] flex items-center gap-2"><Store size={16} className="text-[#1a3bb0]" /> Identidad de tu tienda</h2>

              {/* Logo con recortador circular estilo Telegram */}
              <div className="p-3 rounded-2xl bg-[#f7f9ff] border border-[#e1e8f8] flex items-center gap-3">
                <button
                  type="button"
                  onClick={() => setPhotoPickerTarget('logo')}
                  className="w-14 h-14 rounded-full bg-white border-2 border-[#d3dcf2] overflow-hidden flex items-center justify-center shrink-0 relative cursor-pointer"
                >
                  {logoUrl ? (
                    <img src={logoUrl} alt="Logo" className="w-full h-full object-cover" />
                  ) : (
                    <Camera size={20} className="text-[#1a3bb0]" />
                  )}
                </button>
                <div className="min-w-0 flex-1">
                  <p className="text-xs font-black text-[#0b2545]">Logo de la tienda</p>
                  <p className="text-[10px] text-[#4a5f7e]">Recorte circular HD · JPG, PNG o WebP</p>
                  <button
                    type="button"
                    onClick={() => setPhotoPickerTarget('logo')}
                    className="mt-1 text-[11px] font-black text-[#1a3bb0] cursor-pointer"
                  >
                    {logoUrl ? 'Cambiar o recortar logo' : '+ Subir logo desde tu celular'}
                  </button>
                </div>
              </div>

              <div>
                <label className="text-[11px] font-bold text-[#4a5f7e]">Enlace público (/t/tu-negocio)</label>
                <input value={slug} onChange={(e) => setSlug(e.target.value.toLowerCase().replace(/[^a-z0-9-]/g, ''))} className="mt-1 w-full px-3 py-2.5 rounded-xl border border-[#d3dcf2] text-xs font-bold" />
              </div>
              <div>
                <label className="text-[11px] font-bold text-[#4a5f7e]">Nombre visible</label>
                <input value={title} onChange={(e) => setTitle(e.target.value)} className="mt-1 w-full px-3 py-2.5 rounded-xl border border-[#d3dcf2] text-xs font-bold" />
              </div>
              <div>
                <label className="text-[11px] font-bold text-[#4a5f7e]">Descripción breve</label>
                <input value={tagline} onChange={(e) => setTagline(e.target.value)} placeholder="Ej. Ropa peruana con delivery rápido y boleta" className="mt-1 w-full px-3 py-2.5 rounded-xl border border-[#d3dcf2] text-xs" />
              </div>
              <div className="grid grid-cols-2 gap-2">
                <div>
                  <label className="text-[11px] font-bold text-[#4a5f7e]">WhatsApp de pedidos</label>
                  <input value={whatsapp} onChange={(e) => setWhatsapp(e.target.value)} placeholder="9XXXXXXXX" className="mt-1 w-full px-3 py-2.5 rounded-xl border border-[#d3dcf2] text-xs" />
                </div>
                <div>
                  <label className="text-[11px] font-bold text-[#4a5f7e]">Horario visible</label>
                  <input value={scheduleText} onChange={(e) => setScheduleText(e.target.value)} className="mt-1 w-full px-3 py-2.5 rounded-xl border border-[#d3dcf2] text-xs" />
                </div>
              </div>
              <div>
                <label className="text-[11px] font-bold text-[#4a5f7e]">Color principal</label>
                <div className="flex gap-2 mt-1.5">
                  {SWATCHES.map((c) => (
                    <button key={c} type="button" onClick={() => setThemeColor(c)} className={`w-7 h-7 rounded-full cursor-pointer ${themeColor === c ? 'ring-2 ring-offset-2 ring-[#0b2545]' : ''}`} style={{ backgroundColor: c }} />
                  ))}
                </div>
              </div>
              <div className="grid grid-cols-2 gap-2 pt-1">
                <button type="button" disabled={saving} onClick={() => void saveIdentity()} className="py-3 rounded-2xl bg-[#1a3bb0] text-white text-xs font-black cursor-pointer">
                  {saving ? 'Guardando…' : 'Guardar identidad'}
                </button>
                <button type="button" onClick={() => setTab('T2')} className="py-3 rounded-2xl bg-[#eff3ff] text-[#00248b] text-xs font-black cursor-pointer">
                  Siguiente: Productos →
                </button>
              </div>
            </section>
          )}

          {/* ── Productos de la tienda ── */}
          {tab === 'T2' && (
            <section className="space-y-3">
              <div className="flex items-center justify-between">
                <h2 className="text-sm font-black text-[#0b2545]">Productos ({data.catalog.length})</h2>
                <button type="button" onClick={onOpenCatalog} className="text-xs font-black text-[#1a3bb0] cursor-pointer">
                  + Agregar al catálogo
                </button>
              </div>

              {editingProd && (
                <div className="p-4 rounded-3xl bg-white border-2 border-[#1a3bb0] space-y-2.5">
                  <div className="flex items-center justify-between">
                    <p className="text-xs font-black text-[#0b2545]">Editar: {editingProd.name} ({soles(editingProd.price_cents)})</p>
                    <button type="button" onClick={() => setEditingProd(null)} className="text-xs font-bold text-[#4a5f7e] cursor-pointer">Cerrar</button>
                  </div>

                  {/* Foto del producto con recortador cuadrado */}
                  <div className="p-2.5 rounded-2xl bg-[#f7f9ff] border border-[#e1e8f8] flex items-center gap-3">
                    <button
                      type="button"
                      onClick={() => setPhotoPickerTarget('product')}
                      className="w-14 h-14 rounded-2xl bg-white border border-[#d3dcf2] overflow-hidden flex items-center justify-center shrink-0 cursor-pointer"
                    >
                      {pPhoto ? (
                        <img src={pPhoto} alt={editingProd.name} className="w-full h-full object-cover" />
                      ) : (
                        <Camera size={18} className="text-[#1a3bb0]" />
                      )}
                    </button>
                    <div className="min-w-0 flex-1">
                      <p className="text-[11px] font-black text-[#0b2545]">Foto del producto</p>
                      <button
                        type="button"
                        onClick={() => setPhotoPickerTarget('product')}
                        className="text-[11px] font-black text-[#1a3bb0] cursor-pointer"
                      >
                        {pPhoto ? 'Cambiar / recortar foto' : '+ Tomar o elegir foto'}
                      </button>
                    </div>
                  </div>

                  <div>
                    <div className="flex justify-between items-center">
                      <label className="text-[11px] font-bold text-[#4a5f7e]">Descripción corta</label>
                      <button type="button" onClick={() => void suggestDescription()} className="text-[11px] font-black text-[#1a3bb0] cursor-pointer">
                        Sugerir texto
                      </button>
                    </div>
                    <textarea rows={2} value={pDesc} onChange={(e) => setPDesc(e.target.value)} className="mt-1 w-full px-3 py-2 rounded-xl border border-[#d3dcf2] text-xs" />
                  </div>
                  <div className="grid grid-cols-2 gap-2">
                    <div>
                      <label className="text-[11px] font-bold text-[#4a5f7e]">Categoría</label>
                      <select value={pCat} onChange={(e) => setPCat(e.target.value)} className="mt-1 w-full px-3 py-2 rounded-xl border border-[#d3dcf2] text-xs bg-white">
                        {CATEGORIES.map((c) => <option key={c} value={c}>{c}</option>)}
                      </select>
                    </div>
                    <div>
                      <label className="text-[11px] font-bold text-[#4a5f7e]">Stock (vacío = siempre)</label>
                      <input type="number" min={0} value={pStock} onChange={(e) => setPStock(e.target.value)} placeholder="Siempre disponible" className="mt-1 w-full px-3 py-2 rounded-xl border border-[#d3dcf2] text-xs" />
                    </div>
                  </div>
                  <div>
                    <label className="text-[11px] font-bold text-[#4a5f7e]">Variantes (ej. Talla: S, M, L | Color: Azul, Negro)</label>
                    <input value={pVariants} onChange={(e) => setPVariants(e.target.value)} className="mt-1 w-full px-3 py-2 rounded-xl border border-[#d3dcf2] text-xs" />
                  </div>
                  <div className="flex gap-4 text-xs font-bold text-[#0b2545]">
                    <label className="flex items-center gap-1.5 cursor-pointer">
                      <input type="checkbox" checked={pVisible} onChange={(e) => setPVisible(e.target.checked)} /> Visible en tienda
                    </label>
                    <label className="flex items-center gap-1.5 cursor-pointer">
                      <input type="checkbox" checked={pExcluded} onChange={(e) => setPExcluded(e.target.checked)} /> Excluir de agentes IA
                    </label>
                  </div>
                  <button type="button" disabled={saving} onClick={() => void saveProd()} className="w-full py-2.5 rounded-xl bg-[#1a3bb0] text-white text-xs font-black cursor-pointer">
                    {saving ? 'Guardando…' : 'Guardar producto'}
                  </button>
                </div>
              )}

              {data.catalog.length === 0 ? (
                <div className="p-5 rounded-3xl bg-white border border-[#e1e8f8] text-center space-y-2">
                  <p className="text-xs font-bold text-[#0b2545]">Aún no tienes productos en tu catálogo</p>
                  <button type="button" onClick={onOpenCatalog} className="px-4 py-2 rounded-xl bg-[#1a3bb0] text-white text-xs font-black cursor-pointer">
                    Ir a mi catálogo
                  </button>
                </div>
              ) : (
                data.catalog.map((p, idx) => (
                  <m.div key={p.product_id} {...cardEnter(Math.min(idx * 0.03, 0.25))} className="p-3 rounded-2xl bg-white border border-[#e1e8f8] flex items-center justify-between gap-2.5">
                    <div className="flex items-center gap-2.5 min-w-0">
                      <div className="w-11 h-11 rounded-xl bg-[#eff3ff] overflow-hidden flex items-center justify-center shrink-0">
                        {p.photos?.[0] ? (
                          <img src={p.photos[0]} alt={p.name} className="w-full h-full object-cover" />
                        ) : (
                          <Package size={16} className="text-[#1a3bb0]" />
                        )}
                      </div>
                      <div className="min-w-0">
                        <div className="flex items-center gap-1.5 min-w-0">
                          <p className="text-xs font-black text-[#0b2545] truncate">{p.name}</p>
                          <span className="text-xs font-black text-[#00248b] shrink-0">{soles(p.price_cents)}</span>
                          {p.compare_at_price_cents && p.compare_at_price_cents > p.price_cents && (
                            <span className="text-[10px] text-[#4a5f7e] line-through shrink-0">{soles(p.compare_at_price_cents)}</span>
                          )}
                        </div>
                        <p className="text-[10px] text-[#4a5f7e] truncate">
                          {p.category} · {p.available_stock === null ? 'Siempre disp.' : `Stock: ${p.available_stock}`}
                          {p.sku ? ` · SKU ${p.sku}` : ''}
                          {p.status === 'DRAFT' ? ' · Borrador' : p.status === 'ARCHIVED' ? ' · Archivado' : ''}
                          {p.hidden_from_storefront ? ' · Enlace directo' : !p.visible ? ' · Oculto' : ''}
                        </p>
                      </div>
                    </div>
                    <m.button type="button" whileTap={reduced ? undefined : { scale: 0.95 }} onClick={() => openEditProd(p)} className="px-3 py-1.5 rounded-xl bg-[#eff3ff] text-[#00248b] text-[11px] font-black shrink-0 cursor-pointer">
                      Editar
                    </m.button>
                  </m.div>
                ))
              )}
            </section>
          )}

          {/* ── Entrega y políticas ────────────────────────────────────── */}
          {tab === 'T3' && (
            <section className="p-4 rounded-3xl bg-white border border-[#e1e8f8] space-y-3">
              <h2 className="text-sm font-black text-[#0b2545] flex items-center gap-2"><Truck size={16} className="text-[#1a3bb0]" /> Entrega y devoluciones</h2>
              {deliveryMethods.map((m, idx) => (
                <div key={m.type} className="p-3 rounded-2xl bg-[#f7f9ff] border border-[#dbe3f6] space-y-2">
                  <div className="flex items-center justify-between">
                    <label className="flex items-center gap-2 text-xs font-black text-[#0b2545] cursor-pointer">
                      <input
                        type="checkbox"
                        checked={m.active}
                        onChange={(e) => setDeliveryMethods((prev) => prev.map((x, i) => (i === idx ? { ...x, active: e.target.checked } : x)))}
                      />
                      {m.label}
                    </label>
                    <span className="text-[10px] font-bold text-[#1a3bb0]">
                      {m.type === 'PICKUP' ? 'Gratis' : soles(Math.max(0, Math.round((Number(m.feeText.replace(',', '.')) || 0) * 100)))}
                    </span>
                  </div>
                  {m.active && (
                    <div className="grid grid-cols-2 gap-2">
                      {m.type !== 'PICKUP' && (
                        <div>
                          <label className="text-[10px] font-bold text-[#4a5f7e]">Costo envío (S/)</label>
                          <input
                            type="number"
                            min={0}
                            step="0.5"
                            value={m.feeText}
                            onChange={(e) =>
                              setDeliveryMethods((prev) =>
                                prev.map((x, i) => (i === idx ? { ...x, feeText: e.target.value } : x))
                              )
                            }
                            className="mt-0.5 w-full px-2.5 py-1.5 rounded-xl bg-white border border-[#d3dcf2] text-xs font-bold"
                          />
                        </div>
                      )}
                      <div className={m.type === 'PICKUP' ? 'col-span-2' : ''}>
                        <label className="text-[10px] font-bold text-[#4a5f7e]">Tiempo estimado</label>
                        <input
                          value={m.eta_text}
                          onChange={(e) => setDeliveryMethods((prev) => prev.map((x, i) => (i === idx ? { ...x, eta_text: e.target.value } : x)))}
                          className="mt-0.5 w-full px-2.5 py-1.5 rounded-xl bg-white border border-[#d3dcf2] text-xs"
                        />
                      </div>
                      <div className="col-span-2">
                        <label className="text-[10px] font-bold text-[#4a5f7e]">Zonas / distritos (separados por coma)</label>
                        <input
                          value={m.zonesText}
                          onChange={(e) =>
                            setDeliveryMethods((prev) =>
                              prev.map((x, i) => (i === idx ? { ...x, zonesText: e.target.value } : x))
                            )
                          }
                          placeholder="Ej. Miraflores, San Isidro, Surco"
                          className="mt-0.5 w-full px-2.5 py-1.5 rounded-xl bg-white border border-[#d3dcf2] text-xs"
                        />
                      </div>
                    </div>
                  )}
                </div>
              ))}
              <div>
                <label className="text-[11px] font-bold text-[#4a5f7e]">Plazo de cambios y devoluciones (días)</label>
                <input type="number" min={1} max={30} value={returnDays} onChange={(e) => setReturnDays(e.target.value)} className="mt-1 w-full px-3 py-2 rounded-xl border border-[#d3dcf2] text-xs" />
              </div>
              <div>
                <label className="text-[11px] font-bold text-[#4a5f7e]">Política visible en tienda</label>
                <textarea rows={2} value={returnPolicy} onChange={(e) => setReturnPolicy(e.target.value)} className="mt-1 w-full px-3 py-2 rounded-xl border border-[#d3dcf2] text-xs" />
              </div>
              <button type="button" disabled={saving} onClick={() => void saveDeliveryAndPolicies()} className="w-full py-3 rounded-2xl bg-[#1a3bb0] text-white text-xs font-black cursor-pointer">
                {saving ? 'Guardando…' : 'Guardar entrega y políticas'}
              </button>
            </section>
          )}

          {/* ── Agentes de IA ──────────────────────────────── */}
          {tab === 'T4' && (
            <div className="space-y-3">
              <MerchantMcpPanel />
              <section className="p-4 rounded-3xl bg-white border border-[#e1e8f8] space-y-3">
                <h2 className="text-sm font-black text-[#0b2545] flex items-center gap-2"><Bot size={16} className="text-[#1a3bb0]" /> Compradores con IA</h2>
              <p className="text-[11px] text-[#4a5f7e] leading-relaxed">
                Permite que asistentes como ChatGPT, Gemini o el Agente Kuota compren tus productos a precio fijo con 360 Pay.
              </p>
              <div className="space-y-2">
                {(
                  [
                    { id: 'ALL', title: 'Todos los agentes (Recomendado)', desc: 'Agente Kuota + agentes externos (ChatGPT, Gemini, MCP/UCP)' },
                    { id: 'KUOTA_ONLY', title: 'Solo Agente de compras Kuota', desc: 'Solo compradores verificados dentro de Kuota' },
                    { id: 'NONE', title: 'Ninguno (solo personas)', desc: 'Solo venta web humana y WhatsApp' }
                  ] as const
                ).map((opt) => (
                  <button
                    key={opt.id}
                    type="button"
                    onClick={() => setAgentsMode(opt.id)}
                    className={`w-full p-3 rounded-2xl border text-left cursor-pointer ${agentsMode === opt.id ? 'bg-[#eff3ff] border-[#1a3bb0]' : 'bg-white border-[#e1e8f8]'}`}
                  >
                    <p className="text-xs font-black text-[#0b2545]">{opt.title}</p>
                    <p className="text-[10px] text-[#4a5f7e]">{opt.desc}</p>
                  </button>
                ))}
              </div>
              <div>
                <label className="text-[11px] font-bold text-[#4a5f7e]">Monto máximo por pedido de agente (S/)</label>
                <input type="number" min={10} value={agentMaxPen} onChange={(e) => setAgentMaxPen(e.target.value)} className="mt-1 w-full px-3 py-2.5 rounded-xl border border-[#d3dcf2] text-xs font-bold" />
                <p className="text-[10px] text-[#4a5f7e] mt-0.5">Por encima de este monto se marca para aprobación manual.</p>
              </div>
              {data.catalog.length > 0 && (
                <div className="space-y-1.5">
                  <p className="text-[11px] font-bold text-[#4a5f7e]">Productos excluidos de agentes (requieren asesoría)</p>
                  {data.catalog.map((p) => {
                    const ex = excludedIds.includes(p.product_id);
                    return (
                      <label key={p.product_id} className="flex items-center justify-between p-2 rounded-xl bg-[#f7f9ff] text-xs cursor-pointer">
                        <span className="font-semibold text-[#0b2545] truncate">{p.name}</span>
                        <input
                          type="checkbox"
                          checked={ex}
                          onChange={(e) =>
                            setExcludedIds((prev) => (e.target.checked ? [...prev, p.product_id] : prev.filter((id) => id !== p.product_id)))
                          }
                        />
                      </label>
                    );
                  })}
                </div>
              )}
                <button type="button" disabled={saving} onClick={() => void saveAgentsControls()} className="w-full py-3 rounded-2xl bg-[#1a3bb0] text-white text-xs font-black cursor-pointer">
                  {saving ? 'Guardando…' : 'Guardar configuración de agentes'}
                </button>
              </section>
            </div>
          )}

          {/* ── T5 · Vista previa móvil y Publicar ─────────────────────────── */}
          {tab === 'T5' && (
            <section className="space-y-3">
              <div className="p-4 rounded-[28px] bg-white border-2 border-[#0b2545] shadow-md overflow-hidden space-y-3">
                <div className="p-4 -mx-4 -mt-4 text-white space-y-1" style={{ backgroundColor: themeColor }}>
                  <p className="text-[10px] font-bold uppercase opacity-80 flex items-center gap-1"><Eye size={12} /> Vista previa móvil · /t/{slug || data.suggested_slug}</p>
                  <h3 className="text-lg font-black">{title || data.merchant_name || 'Mi Tienda'}</h3>
                  <p className="text-[11px] opacity-90">{tagline || 'Compra seguro con 360 Pay y boleta automática'}</p>
                  <p className="text-[10px] opacity-85 flex items-center gap-1"><Clock size={11} /> {scheduleText}</p>
                </div>
                <div className="grid grid-cols-2 gap-2">
                  {data.catalog.filter((p) => p.visible).slice(0, 4).map((p) => (
                    <div key={p.product_id} className="p-2.5 rounded-2xl bg-[#f7f9ff] border border-[#e1e8f8]">
                      <p className="text-[11px] font-black text-[#0b2545] truncate">{p.name}</p>
                      <p className="text-xs font-black mt-1" style={{ color: themeColor }}>{soles(p.price_cents)}</p>
                    </div>
                  ))}
                </div>
                <div className="text-[10px] text-[#4a5f7e] bg-[#f8fafc] p-2.5 rounded-xl">
                  <strong>Entregas:</strong> {deliveryMethods.filter((d) => d.active).map((d) => d.label).join(' · ')}<br />
                  <strong>Agentes IA:</strong> {agentsMode} (UCP + MCP)
                </div>
              </div>
              <button
                type="button"
                disabled={saving}
                onClick={() => void saveIdentity('LIVE').then(() => setTab('T6'))}
                className="w-full py-3.5 rounded-2xl bg-emerald-600 text-white text-sm font-black flex items-center justify-center gap-2 cursor-pointer"
              >
                <CheckCircle2 size={17} /> {data.store?.active ? 'Actualizar tienda en línea' : 'Publicar tienda ahora'}
              </button>
            </section>
          )}

          {/* ── O1–O3 · Pedidos y Devoluciones ──────────────────────────────── */}
          {tab === 'O1' && <StoreOrdersPanel />}
        </div>
      )}
    </div>
  );
};
