// Fase 3 · Tienda Agentic Commerce (generada en 1 clic desde Mi catálogo V5, lista para clientes y agentes IA).
import React, { useCallback, useEffect, useState } from 'react';
import { v3Api, type MyStoreResponse, type StoreOrder } from '../../api/v3';
import { useToast } from '../../components/toast-context';
import { LoadState } from '../../components/LoadState';
import {
  ArrowLeft,
  Bot,
  CheckCircle2,
  Copy,
  ExternalLink,
  Lock,
  Package,
  Share2,
  ShoppingBag,
  Sparkles,
  Store
} from 'lucide-react';

interface AgenticStoreScreenProps {
  onBack: () => void;
  onOpenFormalize: () => void;
  onOpenCatalog: () => void;
}

const SWATCHES = ['#1a3bb0', '#0b2545', '#047857', '#7c3aed', '#b45309', '#be123c'];

const soles = (cents: number) =>
  `S/ ${(cents / 100).toLocaleString('es-PE', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

export const AgenticStoreScreen: React.FC<AgenticStoreScreenProps> = ({
  onBack,
  onOpenFormalize,
  onOpenCatalog
}) => {
  const toast = useToast();
  const [data, setData] = useState<MyStoreResponse | null>(null);
  const [orders, setOrders] = useState<StoreOrder[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState(false);
  const [saving, setSaving] = useState(false);
  const [fulfillingId, setFulfillingId] = useState<string | null>(null);

  const [slug, setSlug] = useState('');
  const [title, setTitle] = useState('');
  const [tagline, setTagline] = useState('');
  const [whatsapp, setWhatsapp] = useState('');
  const [active, setActive] = useState(true);
  const [acceptAgents, setAcceptAgents] = useState(true);
  const [themeColor, setThemeColor] = useState('#1a3bb0');

  const load = useCallback(() => {
    Promise.all([v3Api.getMyStore(), v3Api.getMyStoreOrders().catch(() => ({ items: [] }))])
      .then(([st, ord]) => {
        setData(st);
        setOrders(ord.items || []);
        setSlug(st.store?.slug || st.suggested_slug || '');
        setTitle(st.store?.title || '');
        setTagline(st.store?.tagline || '');
        setWhatsapp(st.store?.whatsapp_phone || '');
        setActive(st.store ? Boolean(st.store.active) : true);
        setAcceptAgents(st.store ? Boolean(st.store.accept_ai_agents) : true);
        setThemeColor(st.store?.theme_color || '#1a3bb0');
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

  const handleSave = async (nextActive = active) => {
    setSaving(true);
    try {
      const res = await v3Api.saveMyStore({
        slug: slug.trim() || undefined,
        title: title.trim() || undefined,
        tagline: tagline.trim(),
        whatsapp_phone: whatsapp.trim() || undefined,
        active: nextActive,
        accept_ai_agents: acceptAgents,
        theme_color: themeColor
      });
      setActive(Boolean(res.store.active));
      setSlug(res.store.slug);
      setTitle(res.store.title);
      toast.success(res.store.active ? '¡Tienda Agentic publicada y sincronizada!' : 'Tienda pausada temporalmente');
      load();
    } catch (e: any) {
      toast.error(e?.message || 'No pudimos guardar tu tienda.');
    } finally {
      setSaving(false);
    }
  };

  const handleFulfill = async (id: string) => {
    setFulfillingId(id);
    try {
      await v3Api.fulfillStoreOrder(id);
      toast.success('Pedido marcado como entregado');
      load();
    } catch (e: any) {
      toast.error(e?.message || 'No pudimos actualizar el pedido.');
    } finally {
      setFulfillingId(null);
    }
  };

  const copyText = (text: string, label: string) => {
    navigator.clipboard?.writeText(text).then(
      () => toast.success(`${label} copiado`),
      () => toast.info(text)
    );
  };

  return (
    <div className="flex-1 flex flex-col bg-[#f9f9ff] pb-10">
      <div className="sticky top-0 z-20 bg-[#f9f9ff]/95 backdrop-blur border-b border-[#e1e8f8] px-4 py-3 flex items-center justify-between gap-2">
        <div className="flex items-center gap-3 min-w-0">
          <button
            type="button"
            aria-label="Volver"
            onClick={onBack}
            className="w-9 h-9 rounded-full bg-white border border-[#e1e8f8] flex items-center justify-center text-[#1a3bb0] cursor-pointer shrink-0"
          >
            <ArrowLeft size={18} />
          </button>
          <div className="min-w-0">
            <h1 className="text-base font-black text-[#0b2545] truncate">Tienda Agentic Commerce</h1>
            <p className="text-[11px] text-[#4a5f7e] truncate">Fase 3 · Clientes web, WhatsApp y Agentes IA</p>
          </div>
        </div>
        {data?.store && (
          <span
            className={`px-2.5 py-1 rounded-full text-[10px] font-black shrink-0 ${
              data.store.active ? 'bg-emerald-100 text-emerald-800' : 'bg-slate-200 text-slate-600'
            }`}
          >
            {data.store.active ? 'Activa' : 'Pausada'}
          </span>
        )}
      </div>

      {loading && !data ? (
        <LoadState error={loadError} onRetry={() => { setLoading(true); load(); }} />
      ) : !data ? (
        <LoadState error={true} onRetry={() => { setLoading(true); load(); }} />
      ) : !data.is_formal ? (
        <div className="p-4 space-y-4">
          <div className="p-5 rounded-3xl bg-amber-50 border border-amber-200 space-y-3">
            <div className="w-12 h-12 rounded-2xl bg-amber-100 text-amber-800 flex items-center justify-center">
              <Lock size={22} />
            </div>
            <h2 className="text-base font-black text-[#0b2545]">Requiere RUC verificado</h2>
            <p className="text-xs text-[#4a5f7e] leading-relaxed">
              La Tienda Agentic Commerce cobra con Kuota Payments (1% + IGV), genera boletas electrónicas automáticas y permite compras de agentes de IA. Registra tu RUC en 2 minutos para activarla en 1 clic.
            </p>
            <button
              type="button"
              onClick={onOpenFormalize}
              className="w-full py-3.5 rounded-2xl bg-amber-500 text-white font-black text-sm cursor-pointer"
            >
              Formalizar mi negocio ahora
            </button>
          </div>
        </div>
      ) : (
        <div className="p-4 space-y-4">
          {/* Hero KPI / Activación 1-clic */}
          <section className="p-4 rounded-3xl bg-gradient-to-br from-[#00248b] to-[#1a3bb0] text-white space-y-3 shadow-lg">
            <div className="flex items-center justify-between gap-2">
              <div className="inline-flex items-center gap-1.5 text-[10px] font-black uppercase tracking-wider bg-white/15 px-2.5 py-1 rounded-full">
                <Sparkles size={12} /> Protocolo kuota-acp/1.0
              </div>
              <span className="text-[11px] font-bold text-blue-100">{data.catalog_count} productos en V5</span>
            </div>

            {data.store?.active && data.storefront_url ? (
              <>
                <div>
                  <p className="text-xs text-blue-100">Tu tienda pública está en vivo</p>
                  <p className="text-sm font-black truncate mt-0.5">{data.storefront_url.replace(/^https?:\/\//, '')}</p>
                </div>
                <div className="grid grid-cols-3 gap-2 pt-2 border-t border-white/15 text-center">
                  <div>
                    <p className="text-[10px] text-blue-200">Pedidos</p>
                    <p className="text-sm font-black">{data.stats.total_orders}</p>
                  </div>
                  <div>
                    <p className="text-[10px] text-blue-200">Pagados</p>
                    <p className="text-sm font-black">{data.stats.paid_orders}</p>
                  </div>
                  <div>
                    <p className="text-[10px] text-blue-200">Ingresos</p>
                    <p className="text-sm font-black">{soles(data.stats.revenue_cents)}</p>
                  </div>
                </div>
                <div className="grid grid-cols-2 gap-2 pt-1">
                  <button
                    type="button"
                    onClick={() => copyText(data.storefront_url!, 'Enlace de tienda')}
                    className="py-2.5 px-3 rounded-xl bg-white text-[#00248b] text-xs font-black flex items-center justify-center gap-1.5 cursor-pointer"
                  >
                    <Copy size={14} /> Copiar enlace
                  </button>
                  <a
                    href={data.storefront_url}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="py-2.5 px-3 rounded-xl bg-white/15 text-white text-xs font-black flex items-center justify-center gap-1.5"
                  >
                    <ExternalLink size={14} /> Abrir tienda
                  </a>
                </div>
                <div className="grid grid-cols-2 gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      const msg = `¡Visita mi tienda online! Catálogo actualizado con pago seguro Kuota: ${data.storefront_url}`;
                      window.open(`https://wa.me/?text=${encodeURIComponent(msg)}`, '_blank', 'noopener');
                    }}
                    className="py-2 px-3 rounded-xl bg-emerald-500 text-white text-[11px] font-black flex items-center justify-center gap-1.5 cursor-pointer"
                  >
                    <Share2 size={13} /> Compartir WhatsApp
                  </button>
                  <button
                    type="button"
                    onClick={() => copyText(data.agent_manifest_url!, 'JSON para Agentes IA')}
                    className="py-2 px-3 rounded-xl bg-white/15 text-white text-[11px] font-bold flex items-center justify-center gap-1.5 cursor-pointer"
                  >
                    <Bot size={13} /> Manifest IA (.json)
                  </button>
                </div>
              </>
            ) : (
              <div className="space-y-2.5">
                <h2 className="text-base font-black leading-snug">Genera tu tienda online en 1 clic</h2>
                <p className="text-xs text-blue-100 leading-relaxed">
                  Sincroniza automáticamente tus productos de Mi catálogo (V5), cobra con Kuota Payments (boleta automática + 2.5% cashback) y recibe compras directas de agentes de IA.
                </p>
                <button
                  type="button"
                  disabled={saving}
                  onClick={() => void handleSave(true)}
                  className="w-full py-3 rounded-2xl bg-white text-[#00248b] font-black text-sm flex items-center justify-center gap-2 cursor-pointer"
                >
                  <Store size={17} /> {saving ? 'Activando…' : 'Activar mi Tienda Agentic ahora'}
                </button>
              </div>
            )}
          </section>

          {/* Catálogo sincronizado */}
          <button
            type="button"
            onClick={onOpenCatalog}
            className="w-full p-3.5 rounded-2xl bg-white border border-[#e1e8f8] flex items-center justify-between text-left cursor-pointer"
          >
            <div className="flex items-center gap-3 min-w-0">
              <div className="w-10 h-10 rounded-xl bg-[#eff3ff] text-[#1a3bb0] flex items-center justify-center shrink-0">
                <Package size={18} />
              </div>
              <div className="min-w-0">
                <p className="text-xs font-black text-[#0b2545]">Mi catálogo sincronizado ({data.catalog_count})</p>
                <p className="text-[11px] text-[#4a5f7e] truncate">
                  {data.catalog_count === 0
                    ? 'Agrega al menos 1 producto en V5 para vender en tu tienda.'
                    : data.catalog.slice(0, 3).map((c) => c.name).join(' · ')}
                </p>
              </div>
            </div>
            <span className="text-xs font-black text-[#1a3bb0] shrink-0">Editar V5</span>
          </button>

          {/* Configuración de la tienda */}
          <section className="p-4 rounded-3xl bg-white border border-[#e1e8f8] space-y-3">
            <div className="flex items-center justify-between">
              <h2 className="text-xs font-black uppercase tracking-wider text-[#4a5f7e]">Configuración</h2>
              <button
                type="button"
                role="switch"
                aria-checked={active}
                onClick={() => void handleSave(!active)}
                disabled={saving}
                className={`px-3 py-1 rounded-full text-[11px] font-black cursor-pointer ${
                  active ? 'bg-emerald-100 text-emerald-800' : 'bg-slate-200 text-slate-600'
                }`}
              >
                {active ? 'Tienda activa' : 'Tienda pausada'}
              </button>
            </div>

            <div className="space-y-2.5">
              <div>
                <label className="text-[11px] font-bold text-[#4a5f7e]">Enlace público (/tienda/slug)</label>
                <input
                  value={slug}
                  onChange={(e) => setSlug(e.target.value.toLowerCase().replace(/[^a-z0-9-]/g, ''))}
                  placeholder={data.suggested_slug}
                  className="mt-1 w-full px-3 py-2.5 rounded-xl border border-[#d3dcf2] text-xs font-bold text-[#0b2545]"
                />
              </div>
              <div>
                <label className="text-[11px] font-bold text-[#4a5f7e]">Nombre visible de tu tienda</label>
                <input
                  value={title}
                  onChange={(e) => setTitle(e.target.value)}
                  placeholder="Ej. Modas María Oficial"
                  className="mt-1 w-full px-3 py-2.5 rounded-xl border border-[#d3dcf2] text-xs font-bold text-[#0b2545]"
                />
              </div>
              <div>
                <label className="text-[11px] font-bold text-[#4a5f7e]">Descripción breve</label>
                <input
                  value={tagline}
                  onChange={(e) => setTagline(e.target.value)}
                  placeholder="Envíos a todo Lima · Pago con Kuota Payments"
                  className="mt-1 w-full px-3 py-2.5 rounded-xl border border-[#d3dcf2] text-xs text-[#0b2545]"
                />
              </div>
              <div>
                <label className="text-[11px] font-bold text-[#4a5f7e]">WhatsApp de pedidos (opcional)</label>
                <input
                  value={whatsapp}
                  onChange={(e) => setWhatsapp(e.target.value)}
                  placeholder="988112233"
                  inputMode="tel"
                  className="mt-1 w-full px-3 py-2.5 rounded-xl border border-[#d3dcf2] text-xs text-[#0b2545]"
                />
              </div>

              <div className="flex items-center justify-between pt-1">
                <div>
                  <p className="text-xs font-bold text-[#0b2545]">Aceptar compras de Agentes IA</p>
                  <p className="text-[10px] text-[#4a5f7e]">Expone precios en agent-manifest.json para compradores Kuota.</p>
                </div>
                <button
                  type="button"
                  role="switch"
                  aria-checked={acceptAgents}
                  onClick={() => setAcceptAgents((v) => !v)}
                  className={`w-11 h-6 rounded-full p-0.5 transition cursor-pointer ${acceptAgents ? 'bg-[#1a3bb0]' : 'bg-slate-300'}`}
                >
                  <span className={`block w-5 h-5 rounded-full bg-white transition ${acceptAgents ? 'translate-x-5' : ''}`} />
                </button>
              </div>

              <div>
                <p className="text-[11px] font-bold text-[#4a5f7e] mb-1.5">Color de marca</p>
                <div className="flex items-center gap-2">
                  {SWATCHES.map((c) => (
                    <button
                      key={c}
                      type="button"
                      aria-label={`Color ${c}`}
                      onClick={() => setThemeColor(c)}
                      style={{ backgroundColor: c }}
                      className={`w-7 h-7 rounded-full cursor-pointer ${themeColor === c ? 'ring-2 ring-offset-2 ring-[#0b2545]' : ''}`}
                    />
                  ))}
                </div>
              </div>

              <button
                type="button"
                disabled={saving}
                onClick={() => void handleSave(active)}
                className="w-full py-3 rounded-2xl bg-[#1a3bb0] text-white font-black text-xs cursor-pointer"
              >
                {saving ? 'Guardando…' : 'Guardar cambios de mi tienda'}
              </button>
            </div>
          </section>

          {/* Pedidos recibidos */}
          <section className="space-y-2">
            <h2 className="text-xs font-black uppercase tracking-wider text-[#4a5f7e] flex items-center gap-1.5">
              <ShoppingBag size={14} /> Pedidos de tu tienda ({orders.length})
            </h2>
            {orders.length === 0 ? (
              <div className="p-4 rounded-2xl bg-white border border-dashed border-[#c5cfe8] text-center text-xs text-[#4a5f7e]">
                Comparte el enlace de tu tienda por WhatsApp o espera pedidos de Agentes de IA. Aparecerán aquí y en Mis ventas.
              </div>
            ) : (
              <div className="space-y-2">
                {orders.map((ord) => (
                  <div key={ord.id} className="p-3.5 rounded-2xl bg-white border border-[#e1e8f8] space-y-2">
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <div className="flex items-center gap-1.5 flex-wrap">
                          <span className="text-xs font-black text-[#0b2545]">{ord.buyer_name || 'Cliente'}</span>
                          <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-[#eff3ff] text-[#1a3bb0]">
                            {ord.channel === 'BUYER_AGENT' ? 'Agente IA' : ord.channel === 'WHATSAPP_CATALOG' ? 'WhatsApp' : 'Tienda web'}
                          </span>
                        </div>
                        <p className="text-[11px] text-[#4a5f7e] mt-0.5">
                          {ord.items.map((i) => `${i.qty}x ${i.name}`).join(', ')}
                        </p>
                        {ord.boleta_number && (
                          <p className="text-[10px] font-bold text-emerald-700 mt-0.5">Boleta automática: {ord.boleta_number}</p>
                        )}
                      </div>
                      <div className="text-right shrink-0">
                        <p className="text-sm font-black text-[#0b2545]">{soles(ord.total_cents)}</p>
                        <span
                          className={`inline-block px-2 py-0.5 rounded-full text-[10px] font-black ${
                            ord.status === 'FULFILLED'
                              ? 'bg-emerald-100 text-emerald-800'
                              : ord.status === 'PAID'
                                ? 'bg-blue-100 text-[#00248b]'
                                : 'bg-amber-100 text-amber-800'
                          }`}
                        >
                          {ord.status === 'FULFILLED' ? 'Entregado' : ord.status === 'PAID' ? 'Pagado' : 'Pendiente'}
                        </span>
                      </div>
                    </div>
                    {ord.status !== 'FULFILLED' && ord.status !== 'CANCELLED' && (
                      <button
                        type="button"
                        disabled={fulfillingId === ord.id}
                        onClick={() => void handleFulfill(ord.id)}
                        className="w-full py-2 rounded-xl bg-emerald-600 text-white text-xs font-black flex items-center justify-center gap-1.5 cursor-pointer"
                      >
                        <CheckCircle2 size={14} /> {fulfillingId === ord.id ? 'Actualizando…' : 'Marcar como entregado'}
                      </button>
                    )}
                  </div>
                ))}
              </div>
            )}
          </section>
        </div>
      )}
    </div>
  );
};
