// Red de Comercios Kuota Agentic Commerce · Marketplace interactivo para el modo Comprador (Kuota v5.16).
// Incluye buscador híbrido de tiendas y productos, sugerencias rápidas para el Agente IA,
// carrusel visual de productos con foto real, visor de catálogo completo in-app y mini-carrito conectado a 360 Pay.
import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import { m, AnimatePresence } from 'framer-motion';
import {
  v3Api,
  type BuyerNetworkDeliveryMethod,
  type BuyerNetworkStore,
  type BuyerNetworkStoreDetail,
  type StoreOrder
} from '../../api/v3';
import { useToast } from '../../components/toast-context';
import { HelpFab } from '../../components/HelpFab';
import { hapticLight, hapticMedium } from '../../lib/haptics';
import {
  ArrowLeft,
  BadgeCheck,
  Clock,
  CreditCard,
  ExternalLink,
  Loader2,
  MapPin,
  Minus,
  Package,
  Plus,
  RefreshCw,
  Search,
  ShieldCheck,
  ShoppingBag,
  Sparkles,
  Store,
  Truck,
  X
} from 'lucide-react';

interface BuyerNetworkViewProps {
  onShopWithAgent: (storeSlug: string, storeName: string, prompt?: string) => void;
  onDirectOrderCreated?: (order: StoreOrder) => void;
  onLimitsRequired?: () => void;
  onOpenTour?: () => void;
}

const soles = (cents: number) =>
  `S/ ${(Number(cents || 0) / 100).toLocaleString('es-PE', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

const DELIVERY_FALLBACK_LABEL: Record<string, string> = {
  PICKUP: 'Recojo gratis',
  LOCAL: 'Delivery local',
  PROVINCE: 'Envío nacional'
};

const CATEGORY_FRIENDLY: Record<string, string> = {
  FOOD: 'Bodega y alimentos',
  TEXTILES: 'Ropa y moda',
  FASHION: 'Ropa y moda',
  GASTRONOMY: 'Restaurantes y cafés',
  FOOTWEAR: 'Calzado',
  TECH: 'Tecnología',
  RETAIL: 'Tienda y comercio',
  SERVICES: 'Servicios',
  BEAUTY: 'Belleza y cuidado',
  HEALTH: 'Salud y bienestar',
  HOME: 'Hogar y decoración',
  GROCERY: 'Bodega y alimentos',
  OTHER: 'General'
};

const QUICK_AI_IDEAS = [
  'Ropa de algodón peruano',
  'Zapatillas urbanas',
  'Café o snacks para hoy',
  'Accesorios de celular'
];

function formatCategoryLabel(raw: string): string {
  const upper = String(raw || '').trim().toUpperCase();
  return CATEGORY_FRIENDLY[upper] || raw || 'General';
}

function normalizeDeliveryChips(
  rawList: BuyerNetworkStore['delivery_types'] | undefined
): Array<{ key: string; text: string }> {
  if (!Array.isArray(rawList) || rawList.length === 0) {
    return [{ key: 'PICKUP', text: 'Recojo en tienda' }];
  }
  return rawList.slice(0, 3).map((item, idx) => {
    if (typeof item === 'string') {
      return { key: `${item}-${idx}`, text: DELIVERY_FALLBACK_LABEL[item] || item };
    }
    const obj = item as BuyerNetworkDeliveryMethod;
    const typeKey = String(obj?.type || `DEL-${idx}`);
    const base =
      typeof obj?.label === 'string' && obj.label.trim()
        ? obj.label.trim()
        : DELIVERY_FALLBACK_LABEL[typeKey] || 'Entrega';
    const fee = Number(obj?.fee_cents || 0);
    const text = fee > 0 ? `${base} (${soles(fee)})` : typeKey === 'PICKUP' ? `${base} · Gratis` : base;
    return { key: `${typeKey}-${idx}`, text };
  });
}

export const BuyerNetworkView: React.FC<BuyerNetworkViewProps> = ({
  onShopWithAgent,
  onDirectOrderCreated,
  onLimitsRequired,
  onOpenTour
}) => {
  const toast = useToast();
  const [query, setQuery] = useState('');
  const [selectedCategory, setSelectedCategory] = useState('ALL');
  const [selectedDistrict, setSelectedDistrict] = useState('ALL');
  const [stores, setStores] = useState<BuyerNetworkStore[]>([]);
  const [categories, setCategories] = useState<string[]>([]);
  const [districts, setDistricts] = useState<string[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  // Visor de catálogo completo in-app + mini-carrito Agentic
  const [openStoreSlug, setOpenStoreSlug] = useState<string | null>(null);
  const [storeDetail, setStoreDetail] = useState<BuyerNetworkStoreDetail | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const [detailCat, setDetailCat] = useState<string>('ALL');
  const [detailSearch, setDetailSearch] = useState<string>('');
  const [cart, setCart] = useState<Record<string, { name: string; price_cents: number; qty: number }>>({});
  const [directOrdering, setDirectOrdering] = useState(false);
  const [brokenLogos, setBrokenLogos] = useState<Record<string, boolean>>({});

  const fetchStores = useCallback(async (q: string, category: string, district: string) => {
    setLoading(true);
    setError(null);
    try {
      const res = await v3Api.getBuyerNetworkStores({
        q: q || undefined,
        category: category !== 'ALL' ? category : undefined,
        district: district !== 'ALL' ? district : undefined
      });
      setStores(Array.isArray(res?.stores) ? res.stores : []);
      if (Array.isArray(res?.categories) && res.categories.length > 0) setCategories(res.categories);
      if (Array.isArray(res?.districts) && res.districts.length > 0) setDistricts(res.districts);
    } catch (e: any) {
      setError(e?.message || 'No pudimos cargar los comercios.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    const t = window.setTimeout(() => {
      void fetchStores(query, selectedCategory, selectedDistrict);
    }, query ? 240 : 0);
    return () => window.clearTimeout(t);
  }, [query, selectedCategory, selectedDistrict, fetchStores]);

  const openStoreCatalog = async (st: BuyerNetworkStore) => {
    hapticLight();
    setOpenStoreSlug(st.slug);
    setDetailLoading(true);
    setStoreDetail(null);
    setDetailCat('ALL');
    setDetailSearch('');
    setCart({});
    try {
      const detail = await v3Api.getBuyerNetworkStoreDetail(st.slug);
      setStoreDetail(detail);
    } catch {
      // Respaldo inmediato con los productos destacados ya cargados
      setStoreDetail({
        store: st,
        categories: Array.from(new Set((st.featured_products || []).map((p) => p.category).filter(Boolean))),
        products: (st.featured_products || []).map((p) => ({
          product_id: p.product_id || p.id || p.name,
          name: p.name,
          price_cents: p.price_cents,
          description: p.description || '',
          category: p.category || st.category || 'General',
          photo_url: p.photo_url || null,
          photos: p.photo_url ? [p.photo_url] : [],
          available_stock: p.available_stock ?? null,
          tags: []
        }))
      });
    } finally {
      setDetailLoading(false);
    }
  };

  const updateCartQty = (prod: { product_id: string; name: string; price_cents: number }, delta: number) => {
    hapticLight();
    setCart((prev) => {
      const cur = prev[prod.product_id]?.qty || 0;
      const nextQty = Math.max(0, Math.min(20, cur + delta));
      if (nextQty === 0) {
        const clone = { ...prev };
        delete clone[prod.product_id];
        return clone;
      }
      return {
        ...prev,
        [prod.product_id]: { name: prod.name, price_cents: prod.price_cents, qty: nextQty }
      };
    });
  };

  const cartSummary = useMemo(() => {
    const entries = Object.values(cart);
    const totalUnits = entries.reduce((acc, it) => acc + it.qty, 0);
    const subtotalCents = entries.reduce((acc, it) => acc + it.price_cents * it.qty, 0);
    return { entries, totalUnits, subtotalCents };
  }, [cart]);

  const handleDirectPay360Order = async () => {
    if (!storeDetail || directOrdering) return;
    const items = Object.entries(cart).map(([product_id, v]) => ({ product_id, qty: v.qty }));
    if (items.length === 0) {
      handleCheckoutWithAgent();
      return;
    }
    hapticMedium();
    setDirectOrdering(true);
    try {
      const res = await v3Api.createDirectBuyerOrder({
        store_slug: storeDetail.store.slug,
        items,
        delivery_type: 'PICKUP'
      });
      setOpenStoreSlug(null);
      setCart({});
      toast.success('Orden 360 Pay generada dentro de tus límites.');
      onDirectOrderCreated?.(res.order);
    } catch (err: any) {
      if (err?.code === 'BUYER_LIMITS_REQUIRED') {
        setOpenStoreSlug(null);
        toast.info('Fija tus límites de gasto con PIN antes de emitir órdenes 360 Pay.');
        onLimitsRequired?.();
      } else {
        toast.error(err?.message || 'No pudimos generar la orden 360 Pay.');
      }
    } finally {
      setDirectOrdering(false);
    }
  };
  const handleCheckoutWithAgent = () => {
    if (!storeDetail) return;
    hapticMedium();
    const st = storeDetail.store;
    if (cartSummary.entries.length === 0) {
      setOpenStoreSlug(null);
      onShopWithAgent(st.slug, st.title, `Muéstrame lo mejor disponible en ${st.title}`);
      return;
    }
    const itemsPrompt = cartSummary.entries.map((it) => `${it.qty}x ${it.name}`).join(', ');
    setOpenStoreSlug(null);
    onShopWithAgent(st.slug, st.title, `Quiero pedir en ${st.title}: ${itemsPrompt}`);
  };

  const filteredDetailProducts = useMemo(() => {
    if (!storeDetail) return [];
    return storeDetail.products.filter((p) => {
      if (detailCat !== 'ALL' && p.category !== detailCat) return false;
      if (detailSearch.trim()) {
        const q = detailSearch.trim().toLowerCase();
        if (!`${p.name} ${p.description} ${p.category}`.toLowerCase().includes(q)) return false;
      }
      return true;
    });
  }, [storeDetail, detailCat, detailSearch]);

  return (
    <div className="flex-1 p-4 pb-24 space-y-4 bg-[#E6EDFD] overflow-y-auto">
      {/* Cabecera Comercios Agentic */}
      <div className="flex items-center justify-between gap-2">
        <div>
          <h1 className="font-display text-xl font-bold text-[#0B2545] tracking-[-0.02em]">Comercios</h1>
          <p className="text-xs text-[#4A5F7E]">
            {loading
              ? 'Explorando red Kuota Commerce…'
              : `${stores.length} ${stores.length === 1 ? 'tienda conectada a tu Agente IA' : 'tiendas conectadas a tu Agente IA'}`}
          </p>
        </div>
        <div className="flex items-center gap-2 shrink-0">
          <HelpFab screenName="Red de Comercios" onStartTour={onOpenTour} inline />
          <button
            type="button"
            onClick={() => void fetchStores(query, selectedCategory, selectedDistrict)}
            aria-label="Actualizar comercios"
            className="w-10 h-10 rounded-full bg-[#FFFEFF] border border-[#AFC5F6]/70 text-[#0B2545] flex items-center justify-center cursor-pointer active:scale-95 transition shrink-0"
          >
            <RefreshCw size={16} className={loading ? 'animate-spin' : ''} />
          </button>
        </div>
      </div>

      {/* Hero Agentic Search: busca tiendas/productos o pídeselo directo al Agente IA */}
      <section className="p-4 rounded-[26px] lg-hero-sapphire text-white space-y-3">
        <div className="relative z-10 flex items-center justify-between gap-2">
          <span className="inline-flex items-center gap-1.5 text-[11px] font-semibold text-[#AFC5F6]">
            <Sparkles size={13} /> Compra inteligente · 360 Pay sin custodia
          </span>
          <span className="inline-flex items-center gap-1 text-[10.5px] font-semibold bg-white/15 px-2.5 py-0.5 rounded-full">
            <ShieldCheck size={11} /> Protegido por tus topes
          </span>
        </div>

        <label
          htmlFor="buyer-network-search"
          className="relative z-10 flex items-center gap-2 min-h-[48px] pl-3.5 pr-1.5 rounded-full bg-[#FFFEFF] text-[#0B2545] cursor-text"
        >
          <Search size={16} className="text-[#4A5F7E] shrink-0" />
          <input
            id="buyer-network-search"
            aria-label="Buscar tienda o producto"
            type="search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && query.trim().length >= 2) {
                onShopWithAgent('', 'Red Kuota', query.trim());
              }
            }}
            placeholder="Busca tienda o producto (ej. zapatillas)…"
            className="flex-1 min-w-0 h-11 bg-transparent outline-none text-xs font-medium text-[#0B2545] placeholder:text-[#4A5F7E]/75"
          />
          {query.trim().length >= 2 && (
            <button
              type="button"
              onClick={() => onShopWithAgent('', 'Red Kuota', query.trim())}
              className="h-9 px-3 rounded-full bg-[#1A3BB0] text-white font-display text-[11px] font-semibold inline-flex items-center gap-1 shrink-0 cursor-pointer"
            >
              <Sparkles size={12} /> Pedir IA
            </button>
          )}
        </label>

        <div className="relative z-10 flex items-center gap-1.5 overflow-x-auto pb-0.5">
          {QUICK_AI_IDEAS.map((idea) => (
            <button
              key={idea}
              type="button"
              onClick={() => onShopWithAgent('', 'Red Kuota', `Busco ${idea.toLowerCase()}`)}
              className="px-3 py-1 rounded-full bg-white/14 hover:bg-white/22 text-[11px] font-medium text-white whitespace-nowrap cursor-pointer transition"
            >
              ✦ {idea}
            </button>
          ))}
        </div>
      </section>

      {/* Filtros de rubro y distrito */}
      {(categories.length > 0 || districts.length > 0) && (
        <div className="space-y-2">
          {categories.length > 0 && (
            <div className="flex gap-1.5 overflow-x-auto pb-0.5">
              <button
                type="button"
                aria-pressed={selectedCategory === 'ALL'}
                onClick={() => setSelectedCategory('ALL')}
                className={`min-h-[34px] px-3.5 py-1.5 rounded-full text-xs font-semibold whitespace-nowrap border cursor-pointer transition ${
                  selectedCategory === 'ALL'
                    ? 'bg-[#1A3BB0] text-white border-[#1A3BB0]'
                    : 'bg-[#FFFEFF] text-[#4A5F7E] border-[#AFC5F6]/70'
                }`}
              >
                Todos
              </button>
              {categories.map((cat) => (
                <button
                  key={cat}
                  type="button"
                  aria-pressed={selectedCategory === cat}
                  onClick={() => setSelectedCategory(cat)}
                  className={`min-h-[34px] px-3.5 py-1.5 rounded-full text-xs font-semibold whitespace-nowrap border cursor-pointer transition ${
                    selectedCategory === cat
                      ? 'bg-[#1A3BB0] text-white border-[#1A3BB0]'
                      : 'bg-[#FFFEFF] text-[#4A5F7E] border-[#AFC5F6]/70'
                  }`}
                >
                  {formatCategoryLabel(cat)}
                </button>
              ))}
            </div>
          )}

          {districts.length > 1 && (
            <div className="flex items-center gap-1.5 overflow-x-auto pb-0.5">
              <MapPin size={13} className="text-[#4A5F7E] shrink-0" />
              <button
                type="button"
                onClick={() => setSelectedDistrict('ALL')}
                className={`px-3 py-1 rounded-full text-xs font-medium whitespace-nowrap border cursor-pointer ${
                  selectedDistrict === 'ALL'
                    ? 'bg-[#D6E3FC] text-[#0B2545] border-[#AFC5F6]'
                    : 'bg-[#FFFEFF] text-[#4A5F7E] border-[#AFC5F6]/60'
                }`}
              >
                Todo Perú
              </button>
              {districts.map((dist) => (
                <button
                  key={dist}
                  type="button"
                  onClick={() => setSelectedDistrict(dist)}
                  className={`px-3 py-1 rounded-full text-xs font-medium whitespace-nowrap border cursor-pointer ${
                    selectedDistrict === dist
                      ? 'bg-[#D6E3FC] text-[#0B2545] border-[#AFC5F6]'
                      : 'bg-[#FFFEFF] text-[#4A5F7E] border-[#AFC5F6]/60'
                  }`}
                >
                  {dist}
                </button>
              ))}
            </div>
          )}
        </div>
      )}

      {/* Estados de error / carga / vacío / directorio */}
      {error ? (
        <div className="p-5 rounded-[24px] kuota-card text-center space-y-3">
          <p className="text-sm font-medium text-[#0B2545]">{error}</p>
          <button
            type="button"
            onClick={() => void fetchStores(query, selectedCategory, selectedDistrict)}
            className="px-5 h-11 rounded-full lg-btn-primary text-white text-xs font-semibold cursor-pointer"
          >
            Reintentar
          </button>
        </div>
      ) : loading && stores.length === 0 ? (
        <div className="space-y-3">
          {[0, 1, 2].map((n) => (
            <div key={n} className="p-4 rounded-[24px] kuota-card animate-pulse space-y-3">
              <div className="flex items-center gap-3">
                <div className="w-12 h-12 rounded-[16px] bg-[#D6E3FC]" />
                <div className="flex-1 space-y-1.5">
                  <div className="h-3.5 w-36 rounded bg-[#D6E3FC]" />
                  <div className="h-2.5 w-48 rounded bg-[#E6EDFD]" />
                </div>
              </div>
              <div className="h-10 rounded-full bg-[#E6EDFD]" />
            </div>
          ))}
        </div>
      ) : stores.length === 0 ? (
        <div className="p-6 rounded-[24px] kuota-card text-center space-y-3">
          <div className="w-12 h-12 mx-auto rounded-full bg-[#E6EDFD] text-[#1A3BB0] flex items-center justify-center">
            <Store size={22} />
          </div>
          <div className="space-y-1">
            <p className="font-display text-sm font-bold text-[#0B2545]">
              {query || selectedCategory !== 'ALL' || selectedDistrict !== 'ALL'
                ? 'No encontramos comercios con ese filtro'
                : 'Explora con tu Agente de Compras IA'}
            </p>
            <p className="text-xs text-[#4A5F7E] max-w-[260px] mx-auto leading-relaxed">
              {query
                ? 'Pídeselo directo a tu Agente IA para que busque alternativas dentro de tu presupuesto.'
                : 'Dile a tu Agente qué necesitas comprar y generará tu orden 360 Pay al instante.'}
            </p>
          </div>
          <div className="flex items-center justify-center gap-2 flex-wrap pt-1">
            {(query || selectedCategory !== 'ALL' || selectedDistrict !== 'ALL') && (
              <button
                type="button"
                onClick={() => {
                  setQuery('');
                  setSelectedCategory('ALL');
                  setSelectedDistrict('ALL');
                }}
                className="px-4 h-10 rounded-full bg-[#E6EDFD] text-[#0B2545] text-xs font-semibold cursor-pointer"
              >
                Limpiar filtros
              </button>
            )}
            <button
              type="button"
              onClick={() => onShopWithAgent('', 'Red Kuota', query.trim() || '¿Qué tiendas y ofertas hay disponibles hoy?')}
              className="px-4 h-10 rounded-full lg-btn-primary text-white text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
            >
              <Sparkles size={13} /> Consultar a mi Agente
            </button>
          </div>
        </div>
      ) : (
        <div className="space-y-3">
          {stores.map((st) => {
            const deliveryChips = normalizeDeliveryChips(st.delivery_types);
            const featured = Array.isArray(st.featured_products) ? st.featured_products : [];
            return (
              <article key={st.slug} className="kuota-list-item p-4 rounded-[24px] kuota-card space-y-3">
                {/* Identidad del comercio */}
                <div className="flex items-start gap-3">
                  {st.logo_url && !brokenLogos[st.slug] ? (
                    <img
                      src={st.logo_url}
                      alt={st.title}
                      onError={() => setBrokenLogos((prev) => ({ ...prev, [st.slug]: true }))}
                      className="w-12 h-12 rounded-[16px] object-cover border border-[#AFC5F6]/60 bg-[#E6EDFD] shrink-0"
                    />
                  ) : (
                    <div className="w-12 h-12 rounded-[16px] text-white font-display font-bold text-sm flex items-center justify-center shrink-0 bg-[#1A3BB0]">
                      {(st.title || 'K')
                        .split(/\s+/)
                        .filter(Boolean)
                        .slice(0, 2)
                        .map((w) => w[0])
                        .join('')
                        .toUpperCase() || 'K'}
                    </div>
                  )}

                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-1.5 flex-wrap">
                      <h2 className="font-display text-[15px] font-bold text-[#0B2545] truncate">{st.title}</h2>
                      {(st.is_demo || st.slug.startsWith('demo-')) && (
                        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-amber-100 border border-amber-400/70 text-amber-900 text-[10px] font-bold shrink-0">
                          Demo · Prueba
                        </span>
                      )}
                      {st.ruc_verified && !st.is_demo && !st.slug.startsWith('demo-') && (
                        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-[#E6EDFD] text-[#1A3BB0] text-[10px] font-semibold shrink-0">
                          <BadgeCheck size={11} /> 360 Pay
                        </span>
                      )}
                    </div>
                    {st.tagline && <p className="text-xs text-[#4A5F7E] line-clamp-1 mt-0.5">{st.tagline}</p>}
                    <div className="flex items-center gap-x-2 gap-y-0.5 flex-wrap mt-1 text-[11px] text-[#4A5F7E]">
                      <span className="font-medium text-[#0B2545]">{formatCategoryLabel(st.category)}</span>
                      {(st.district || st.zone) && <span>{st.district || st.zone}</span>}
                      <span className="tabular-nums">
                        {st.product_count} {st.product_count === 1 ? 'producto' : 'productos'}
                        {st.min_price_cents ? ` desde ${soles(st.min_price_cents)}` : ''}
                      </span>
                    </div>
                  </div>
                </div>

                {/* Carrusel visual de productos con foto real y pedido en 1 toque */}
                {featured.length > 0 && (
                  <div className="flex gap-2 overflow-x-auto pb-0.5">
                    {featured.slice(0, 5).map((prod, idx) => {
                      const pid = prod.product_id || prod.id || `${st.slug}-${idx}`;
                      return (
                        <button
                          key={pid}
                          type="button"
                          onClick={() =>
                            onShopWithAgent(st.slug, st.title, `Quiero pedir 1x ${prod.name} en ${st.title}`)
                          }
                          className="w-[144px] p-2 rounded-[16px] bg-[#E6EDFD]/65 hover:bg-[#D6E3FC] border border-[#AFC5F6]/50 text-left shrink-0 cursor-pointer transition flex items-center gap-2"
                        >
                          {prod.photo_url ? (
                            <img
                              src={prod.photo_url}
                              alt={prod.name}
                              loading="lazy"
                              className="w-11 h-11 rounded-[12px] object-cover bg-white shrink-0"
                            />
                          ) : (
                            <div className="w-11 h-11 rounded-[12px] bg-[#FFFEFF] text-[#1A3BB0] flex items-center justify-center shrink-0">
                              <Package size={16} />
                            </div>
                          )}
                          <div className="min-w-0 flex-1">
                            <p className="text-[11px] font-semibold text-[#0B2545] line-clamp-2 leading-tight">
                              {prod.name}
                            </p>
                            <p className="font-display text-xs font-bold text-[#1A3BB0] mt-0.5 tabular-nums">
                              {soles(prod.price_cents)}
                            </p>
                          </div>
                        </button>
                      );
                    })}
                  </div>
                )}

                {/* Métodos de entrega seguros (sin renderizar objetos crudos) */}
                <div className="flex items-center justify-between gap-2 pt-1.5 border-t border-[#AFC5F6]/35">
                  <div className="flex items-center gap-1.5 flex-wrap min-w-0">
                    <Truck size={12} className="text-[#4A5F7E] shrink-0" />
                    {deliveryChips.map((chip) => (
                      <span
                        key={chip.key}
                        className="px-2 py-0.5 rounded-full bg-[#E6EDFD]/75 text-[10.5px] font-medium text-[#0B2545] truncate"
                      >
                        {chip.text}
                      </span>
                    ))}
                  </div>
                  {st.storefront_url && (
                    <a
                      href={st.storefront_url}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="min-h-[32px] px-2.5 rounded-full bg-[#E6EDFD]/70 text-[11px] font-semibold text-[#1A3BB0] inline-flex items-center gap-1 shrink-0"
                    >
                      Web <ExternalLink size={11} />
                    </a>
                  )}
                </div>

                {/* Doble acción: Explorar catálogo in-app o Pedir directo con Agente IA */}
                <div className="grid grid-cols-2 gap-2">
                  <button
                    type="button"
                    onClick={() => void openStoreCatalog(st)}
                    className="h-10 rounded-full bg-[#E6EDFD] text-[#0B2545] font-display text-xs font-semibold flex items-center justify-center gap-1.5 cursor-pointer active:scale-[0.98] transition"
                  >
                    <ShoppingBag size={14} className="text-[#1A3BB0]" />
                    <span>Ver catálogo</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => onShopWithAgent(st.slug, st.title)}
                    className="h-10 rounded-full lg-btn-primary text-white font-display text-xs font-semibold flex items-center justify-center gap-1.5 cursor-pointer active:scale-[0.98] transition"
                  >
                    <Sparkles size={13} />
                    <span>Pedir con IA</span>
                  </button>
                </div>
              </article>
            );
          })}
        </div>
      )}

      {/* Visor de Catálogo In-App + Mini-Carrito Agentic (sin salir de Kuota, montado en body sobre el dock) */}
      {typeof document !== 'undefined' &&
        createPortal(
          <AnimatePresence>
            {openStoreSlug && (
              <div className="fixed inset-0 z-[85] flex flex-col justify-end items-center">
            <m.div
              aria-hidden="true"
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              onClick={() => setOpenStoreSlug(null)}
              className="fixed inset-0 bg-[#0B2545]/55 cursor-pointer"
            />

            <m.section
              role="dialog"
              aria-modal="true"
              aria-label="Catálogo del comercio"
              initial={{ y: '100%' }}
              animate={{ y: 0 }}
              exit={{ y: '100%' }}
              transition={{ type: 'spring', damping: 30, stiffness: 320 }}
              className="relative z-10 w-full max-w-md h-[86dvh] bg-[#E6EDFD] rounded-t-[28px] border-t border-[#AFC5F6]/60 shadow-[0_-10px_32px_rgba(11,37,69,0.2)] flex flex-col overflow-hidden text-[#0B2545]"
            >
              {/* Cabecera fija del comercio */}
              <div className="px-4 pt-3 pb-3 bg-[#FFFEFF] border-b border-[#AFC5F6]/40 shrink-0 space-y-2.5">
                <div className="flex items-center justify-between gap-2">
                  <button
                    type="button"
                    onClick={() => setOpenStoreSlug(null)}
                    className="w-9 h-9 rounded-full bg-[#E6EDFD] text-[#0B2545] flex items-center justify-center cursor-pointer"
                    aria-label="Volver a comercios"
                  >
                    <ArrowLeft size={17} />
                  </button>
                  <div className="min-w-0 flex-1 text-center">
                    <h3 className="font-display text-sm font-bold text-[#0B2545] truncate">
                      {storeDetail?.store.title || 'Cargando comercio…'}
                    </h3>
                    {storeDetail?.store.schedule_text && (
                      <p className="text-[10.5px] text-[#4A5F7E] inline-flex items-center gap-1 truncate">
                        <Clock size={10} /> {storeDetail.store.schedule_text}
                      </p>
                    )}
                  </div>
                  <button
                    type="button"
                    onClick={() => setOpenStoreSlug(null)}
                    className="w-9 h-9 rounded-full bg-[#E6EDFD] text-[#0B2545] flex items-center justify-center cursor-pointer"
                    aria-label="Cerrar catálogo"
                  >
                    <X size={16} />
                  </button>
                </div>

                {storeDetail && (
                  <>
                    <div className="flex items-center gap-2 h-9 px-3 rounded-full bg-[#E6EDFD]/70 border border-[#AFC5F6]/50">
                      <Search size={14} className="text-[#4A5F7E] shrink-0" />
                      <input
                        type="search"
                        value={detailSearch}
                        onChange={(e) => setDetailSearch(e.target.value)}
                        placeholder={`Buscar en ${storeDetail.store.title}…`}
                        className="flex-1 bg-transparent outline-none text-xs text-[#0B2545]"
                      />
                    </div>

                    {storeDetail.categories.length > 1 && (
                      <div className="flex gap-1.5 overflow-x-auto pb-0.5">
                        <button
                          type="button"
                          onClick={() => setDetailCat('ALL')}
                          className={`px-3 py-1 rounded-full text-[11px] font-semibold whitespace-nowrap cursor-pointer ${
                            detailCat === 'ALL' ? 'bg-[#1A3BB0] text-white' : 'bg-[#E6EDFD] text-[#4A5F7E]'
                          }`}
                        >
                          Todo ({storeDetail.products.length})
                        </button>
                        {storeDetail.categories.map((c) => (
                          <button
                            key={c}
                            type="button"
                            onClick={() => setDetailCat(c)}
                            className={`px-3 py-1 rounded-full text-[11px] font-semibold whitespace-nowrap cursor-pointer ${
                              detailCat === c ? 'bg-[#1A3BB0] text-white' : 'bg-[#E6EDFD] text-[#4A5F7E]'
                            }`}
                          >
                            {formatCategoryLabel(c)}
                          </button>
                        ))}
                      </div>
                    )}
                  </>
                )}
              </div>

              {/* Lista de productos del comercio */}
              <div className="flex-1 overflow-y-auto p-4 space-y-2.5">
                {detailLoading ? (
                  <div className="py-12 flex justify-center">
                    <Loader2 size={24} className="animate-spin text-[#1A3BB0]" />
                  </div>
                ) : filteredDetailProducts.length === 0 ? (
                  <div className="p-6 rounded-[22px] kuota-card text-center space-y-2">
                    <Package size={24} className="mx-auto text-[#4A5F7E]" />
                    <p className="font-display text-xs font-bold text-[#0B2545]">Sin productos en esta vista</p>
                    <p className="text-[11px] text-[#4A5F7E]">
                      Puedes escribirle directo a tu Agente IA qué producto deseas cotizar en esta tienda.
                    </p>
                  </div>
                ) : (
                  filteredDetailProducts.map((prod) => {
                    const qty = cart[prod.product_id]?.qty || 0;
                    return (
                      <div
                        key={prod.product_id}
                        className="p-3 rounded-[20px] kuota-card flex items-center gap-3"
                      >
                        {prod.photo_url ? (
                          <img
                            src={prod.photo_url}
                            alt={prod.name}
                            loading="lazy"
                            className="w-16 h-16 rounded-[14px] object-cover bg-white border border-[#AFC5F6]/40 shrink-0"
                          />
                        ) : (
                          <div className="w-16 h-16 rounded-[14px] bg-[#E6EDFD] text-[#1A3BB0] flex items-center justify-center shrink-0">
                            <Package size={22} />
                          </div>
                        )}

                        <div className="min-w-0 flex-1 space-y-0.5">
                          <p className="font-display text-xs font-bold text-[#0B2545] line-clamp-2 leading-snug">
                            {prod.name}
                          </p>
                          {prod.description && (
                            <p className="text-[11px] text-[#4A5F7E] line-clamp-2 leading-tight">
                              {prod.description}
                            </p>
                          )}
                          <div className="flex items-center gap-2 pt-0.5">
                            <span className="font-display text-sm font-bold text-[#1A3BB0] tabular-nums">
                              {soles(prod.price_cents)}
                            </span>
                            {prod.available_stock !== null && (
                              <span className="text-[10px] text-[#4A5F7E]">
                                Stock: {prod.available_stock}
                              </span>
                            )}
                          </div>
                        </div>

                        {/* Selector de cantidad mini-carrito */}
                        {qty === 0 ? (
                          <button
                            type="button"
                            onClick={() => updateCartQty(prod, 1)}
                            className="h-9 px-3 rounded-full bg-[#E6EDFD] hover:bg-[#D6E3FC] text-[#1A3BB0] font-display text-xs font-bold inline-flex items-center gap-1 shrink-0 cursor-pointer"
                          >
                            <Plus size={13} /> Elegir
                          </button>
                        ) : (
                          <div className="flex items-center gap-1.5 bg-[#1A3BB0] text-white rounded-full px-1.5 py-1 shrink-0">
                            <button
                              type="button"
                              aria-label="Restar unidad"
                              onClick={() => updateCartQty(prod, -1)}
                              className="w-6 h-6 rounded-full bg-white/15 flex items-center justify-center cursor-pointer"
                            >
                              <Minus size={12} />
                            </button>
                            <span className="font-display text-xs font-bold w-4 text-center tabular-nums">
                              {qty}
                            </span>
                            <button
                              type="button"
                              aria-label="Sumar unidad"
                              onClick={() => updateCartQty(prod, 1)}
                              className="w-6 h-6 rounded-full bg-white/15 flex items-center justify-center cursor-pointer"
                            >
                              <Plus size={12} />
                            </button>
                          </div>
                        )}
                      </div>
                    );
                  })
                )}
              </div>

              {/* Barra inferior fija para pagar directo con 360 Pay o consultar a Rocki IA */}
              <div className="p-3.5 pb-[max(16px,env(safe-area-inset-bottom))] bg-[#FFFEFF] border-t border-[#AFC5F6]/45 shrink-0 space-y-2">
                {cartSummary.totalUnits > 0 ? (
                  <>
                    <button
                      type="button"
                      disabled={directOrdering}
                      onClick={() => void handleDirectPay360Order()}
                      className="w-full h-12 rounded-full lg-btn-primary text-white font-display text-xs font-bold flex items-center justify-center gap-2 cursor-pointer disabled:opacity-60"
                    >
                      {directOrdering ? (
                        <>
                          <Loader2 size={15} className="animate-spin" />
                          <span>Generando orden 360 Pay…</span>
                        </>
                      ) : (
                        <>
                          <CreditCard size={15} />
                          <span>
                            Pagar {cartSummary.totalUnits} {cartSummary.totalUnits === 1 ? 'producto' : 'productos'} con 360 Pay ·{' '}
                            {soles(cartSummary.subtotalCents)}
                          </span>
                        </>
                      )}
                    </button>
                    <button
                      type="button"
                      disabled={directOrdering}
                      onClick={handleCheckoutWithAgent}
                      className="w-full h-9 rounded-full bg-[#E6EDFD] text-[#0B2545] font-display text-[11.5px] font-semibold flex items-center justify-center gap-1.5 cursor-pointer"
                    >
                      <Sparkles size={13} className="text-[#1A3BB0]" />
                      <span>O cotizar envío con Rocki IA</span>
                    </button>
                  </>
                ) : (
                  <button
                    type="button"
                    onClick={handleCheckoutWithAgent}
                    className="w-full h-12 rounded-full lg-btn-primary text-white font-display text-xs font-bold flex items-center justify-center gap-2 cursor-pointer"
                  >
                    <Sparkles size={15} />
                    <span>Consultar a Rocki IA en {storeDetail?.store.title || 'esta tienda'}</span>
                  </button>
                )}
              </div>
            </m.section>
          </div>
        )}
      </AnimatePresence>,
          document.body
        )}
    </div>
  );
};
