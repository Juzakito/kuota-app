// Red de Comercios Kuota Agentic Commerce · Marketplace interactivo para el modo Comprador (Kuota v5.16).
// Incluye buscador híbrido de tiendas y productos, sugerencias rápidas para el Agente IA,
// carrusel visual de productos con foto real, visor de catálogo completo in-app y mini-carrito conectado a 360 Pay.
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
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
import { recordShoppingMetric } from '../../hooks/useConsumerHardware';
import {
  availabilityBadge,
  computeCheckoutTotals,
  normalizeCheckoutDeliveryOptions,
  type CheckoutDeliveryType
} from '../../lib/checkoutMath';

function elapsedSince(startMs: number): number {
  return Math.max(0, Math.round(performance.now() - startMs));
}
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

const RECENT_SEARCHES_KEY = 'kuota.buyer.recentSearches';
const SAVED_ADDR_KEY = 'kuota.buyer.lastAddress';

function loadRecentSearches(): string[] {
  try {
    const raw = localStorage.getItem(RECENT_SEARCHES_KEY);
    const arr = raw ? JSON.parse(raw) : [];
    return Array.isArray(arr) ? arr.filter((x) => typeof x === 'string' && x.trim()).slice(0, 5) : [];
  } catch {
    return [];
  }
}

function saveRecentSearch(term: string): string[] {
  const clean = term.trim().slice(0, 48);
  if (clean.length < 2) return loadRecentSearches();
  const next = [clean, ...loadRecentSearches().filter((x) => x.toLowerCase() !== clean.toLowerCase())].slice(0, 5);
  try {
    localStorage.setItem(RECENT_SEARCHES_KEY, JSON.stringify(next));
  } catch { /* noop */ }
  return next;
}

export const BuyerNetworkView: React.FC<BuyerNetworkViewProps> = ({
  onShopWithAgent,
  onDirectOrderCreated,
  onLimitsRequired,
  onOpenTour
}) => {
  const toast = useToast();
  const searchInputRef = useRef<HTMLInputElement>(null);
  const catalogOpenedAtRef = useRef<number>(0);
  const [query, setQuery] = useState('');
  const [recentSearches, setRecentSearches] = useState<string[]>(() => loadRecentSearches());
  const [selectedCategory, setSelectedCategory] = useState('ALL');
  const [selectedDistrict, setSelectedDistrict] = useState('ALL');
  const [stores, setStores] = useState<BuyerNetworkStore[]>([]);
  const [categories, setCategories] = useState<string[]>([]);
  const [districts, setDistricts] = useState<string[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  // Visor de catálogo familiar + Checkout 2 pasos (1. Productos -> 2. Entrega y total -> 3. Pagar 360 Pay)
  const [openStoreSlug, setOpenStoreSlug] = useState<string | null>(null);
  const [storeDetail, setStoreDetail] = useState<BuyerNetworkStoreDetail | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const [detailCat, setDetailCat] = useState<string>('ALL');
  const [detailSearch, setDetailSearch] = useState<string>('');
  const [cart, setCart] = useState<Record<string, { name: string; price_cents: number; qty: number }>>({});
  const [checkoutStep, setCheckoutStep] = useState<'CATALOG' | 'REVIEW'>('CATALOG');
  const [deliveryType, setDeliveryType] = useState<CheckoutDeliveryType>('PICKUP');
  const [deliveryAddress, setDeliveryAddress] = useState<string>(() => {
    try { return localStorage.getItem(SAVED_ADDR_KEY) || ''; } catch { return ''; }
  });
  const [deliveryDistrict, setDeliveryDistrict] = useState<string>('');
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
      if (query.trim().length >= 2) {
        setRecentSearches(saveRecentSearch(query));
        recordShoppingMetric('search_used', { query_len: query.trim().length });
      }
    }, query ? 260 : 0);
    return () => window.clearTimeout(t);
  }, [query, selectedCategory, selectedDistrict, fetchStores]);

  // Atajos de teclado cómodos en PC / tablet ('/' busca, 'Esc' regresa o cierra el catálogo)
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      const typing = target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.isContentEditable);
      if (e.key === 'Escape' && openStoreSlug) {
        e.preventDefault();
        if (checkoutStep === 'REVIEW') setCheckoutStep('CATALOG');
        else setOpenStoreSlug(null);
        return;
      }
      if (e.key === '/' && !openStoreSlug && !typing) {
        e.preventDefault();
        searchInputRef.current?.focus();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [openStoreSlug, checkoutStep]);

  const deliveryOptions = useMemo(
    () => normalizeCheckoutDeliveryOptions(storeDetail?.store.delivery_types),
    [storeDetail]
  );

  const selectedDelivery = useMemo(
    () => deliveryOptions.find((d) => d.type === deliveryType) || deliveryOptions[0],
    [deliveryOptions, deliveryType]
  );

  const openStoreCatalog = async (
    st: BuyerNetworkStore,
    quickAdd?: { product_id: string; name: string; price_cents: number }
  ) => {
    hapticLight();
    catalogOpenedAtRef.current = performance.now();
    setOpenStoreSlug(st.slug);
    setCheckoutStep('CATALOG');
    setDetailLoading(true);
    setStoreDetail(null);
    setDetailCat('ALL');
    setDetailSearch('');
    const opts = normalizeCheckoutDeliveryOptions(st.delivery_types);
    setDeliveryType(opts[0].type);
    setDeliveryDistrict(st.district || st.zone || '');
    setCart(
      quickAdd
        ? { [quickAdd.product_id]: { name: quickAdd.name, price_cents: quickAdd.price_cents, qty: 1 } }
        : {}
    );
    if (quickAdd) {
      recordShoppingMetric('product_quick_added', { price_cents: quickAdd.price_cents, source: 'carousel' });
    }
    try {
      const detail = await v3Api.getBuyerNetworkStoreDetail(st.slug);
      setStoreDetail(detail);
      const liveOpts = normalizeCheckoutDeliveryOptions(detail.store.delivery_types);
      setDeliveryType(liveOpts[0].type);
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
    if (delta > 0 && !cart[prod.product_id]) {
      recordShoppingMetric('product_quick_added', { price_cents: prod.price_cents, source: 'catalog' });
    }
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

  const checkoutTotals = useMemo(
    () => computeCheckoutTotals(cartSummary.subtotalCents, selectedDelivery?.feeCents ?? 0),
    [cartSummary.subtotalCents, selectedDelivery]
  );

  const handleDirectPay360Order = async () => {
    if (!storeDetail || directOrdering) return;
    const items = Object.entries(cart).map(([product_id, v]) => ({ product_id, qty: v.qty }));
    if (items.length === 0) {
      handleCheckoutWithAgent();
      return;
    }
    if (selectedDelivery.type !== 'PICKUP' && deliveryAddress.trim().length < 5) {
      toast.info('Escribe tu dirección de entrega para continuar.');
      return;
    }
    hapticMedium();
    setDirectOrdering(true);
    try {
      if (selectedDelivery.type !== 'PICKUP' && deliveryAddress.trim()) {
        try { localStorage.setItem(SAVED_ADDR_KEY, deliveryAddress.trim()); } catch { /* noop */ }
      }
      const res = await v3Api.createDirectBuyerOrder({
        store_slug: storeDetail.store.slug,
        items,
        delivery_type: selectedDelivery.type,
        delivery_address: selectedDelivery.type !== 'PICKUP' ? deliveryAddress.trim() : undefined,
        delivery_district: selectedDelivery.type !== 'PICKUP' ? (deliveryDistrict.trim() || undefined) : undefined
      });
      recordShoppingMetric('checkout_completed', {
        duration_ms: catalogOpenedAtRef.current ? elapsedSince(catalogOpenedAtRef.current) : 0,
        items_count: cartSummary.totalUnits,
        delivery_type: selectedDelivery.type,
        total_cents: checkoutTotals.totalCents
      });
      setOpenStoreSlug(null);
      setCheckoutStep('CATALOG');
      setCart({});
      toast.success('Listo · tu orden de pago 360 Pay está creada.');
      onDirectOrderCreated?.(res.order);
    } catch (err: any) {
      if (err?.code === 'BUYER_LIMITS_REQUIRED') {
        setOpenStoreSlug(null);
        toast.info('Primero fija tus topes de compra con PIN para proteger tu dinero.');
        onLimitsRequired?.();
      } else {
        toast.error(err?.message || 'No pudimos crear la orden. Intenta nuevamente.');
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
            ref={searchInputRef}
            id="buyer-network-search"
            aria-label="Buscar tienda o producto"
            type="search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && query.trim().length >= 2) {
                setRecentSearches(saveRecentSearch(query));
                onShopWithAgent('', 'Red Kuota', query.trim());
              }
            }}
            placeholder="¿Qué quieres comprar hoy? (ej. zapatillas)…"
            className="flex-1 min-w-0 h-11 bg-transparent outline-none text-xs font-medium text-[#0B2545] placeholder:text-[#4A5F7E]/75"
          />
          {query.trim().length >= 2 && (
            <button
              type="button"
              onClick={() => onShopWithAgent('', 'Red Kuota', query.trim())}
              className="h-9 px-3 rounded-full bg-[#1A3BB0] text-white font-display text-[11px] font-semibold inline-flex items-center gap-1 shrink-0 cursor-pointer"
            >
              <Sparkles size={12} /> Rocki IA
            </button>
          )}
        </label>

        <div className="relative z-10 flex items-center gap-1.5 overflow-x-auto pb-0.5">
          {recentSearches.length > 0 && (
            <>
              {recentSearches.map((term) => (
                <button
                  key={`rec-${term}`}
                  type="button"
                  onClick={() => setQuery(term)}
                  className="px-3 py-1 rounded-full bg-white/22 hover:bg-white/30 text-[11px] font-semibold text-white whitespace-nowrap cursor-pointer transition inline-flex items-center gap-1"
                >
                  <Clock size={10} /> {term}
                </button>
              ))}
              <button
                type="button"
                aria-label="Borrar búsquedas recientes"
                onClick={() => {
                  setRecentSearches([]);
                  try { localStorage.removeItem(RECENT_SEARCHES_KEY); } catch { /* noop */ }
                }}
                className="px-2 py-1 rounded-full bg-white/10 hover:bg-white/20 text-[10.5px] text-white/90 whitespace-nowrap cursor-pointer"
              >
                Limpiar
              </button>
            </>
          )}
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
        <div className="grid grid-cols-1 md:grid-cols-2 gap-3.5">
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

                {/* Carrusel visual de productos con foto real · 1 toque agrega y abre la tienda (como apps de compras conocidas) */}
                {featured.length > 0 && (
                  <div className="flex gap-2 overflow-x-auto pb-0.5">
                    {featured.slice(0, 5).map((prod, idx) => {
                      const pid = prod.product_id || prod.id || `${st.slug}-${idx}`;
                      return (
                        <button
                          key={pid}
                          type="button"
                          onClick={() =>
                            void openStoreCatalog(st, {
                              product_id: pid,
                              name: prod.name,
                              price_cents: prod.price_cents
                            })
                          }
                          aria-label={`Ver y agregar ${prod.name} a tu pedido por ${soles(prod.price_cents)}`}
                          className="w-[152px] p-2 rounded-[16px] bg-[#E6EDFD]/65 hover:bg-[#D6E3FC] border border-[#AFC5F6]/50 text-left shrink-0 cursor-pointer transition flex items-center gap-2"
                        >
                          {prod.photo_url ? (
                            <img
                              src={prod.photo_url}
                              alt={prod.name}
                              loading="lazy"
                              decoding="async"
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

                {/* Doble acción: Explorar tienda familiar o Pedir directo con Rocki */}
                <div className="grid grid-cols-2 gap-2">
                  <button
                    type="button"
                    onClick={() => void openStoreCatalog(st)}
                    className="h-11 rounded-full bg-[#E6EDFD] text-[#0B2545] font-display text-xs font-semibold flex items-center justify-center gap-1.5 cursor-pointer active:scale-[0.98] transition"
                  >
                    <ShoppingBag size={14} className="text-[#1A3BB0]" />
                    <span>Ver tienda</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => onShopWithAgent(st.slug, st.title)}
                    className="h-11 rounded-full lg-btn-primary text-white font-display text-xs font-semibold flex items-center justify-center gap-1.5 cursor-pointer active:scale-[0.98] transition"
                  >
                    <Sparkles size={13} />
                    <span>Pedir con Rocki</span>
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
              aria-label={checkoutStep === 'REVIEW' ? 'Revisar pedido y entrega' : 'Catálogo del comercio'}
              initial={{ y: '100%' }}
              animate={{ y: 0 }}
              exit={{ y: '100%' }}
              transition={{ type: 'spring', damping: 30, stiffness: 320 }}
              className="relative z-10 w-full max-w-lg h-[88dvh] bg-[#E6EDFD] rounded-t-[28px] border-t border-[#AFC5F6]/60 shadow-[0_-10px_32px_rgba(11,37,69,0.2)] flex flex-col overflow-hidden text-[#0B2545]"
            >
              {/* Indicador visual de arrastre + cabecera fija */}
              <div className="px-4 pt-2.5 pb-3 bg-[#FFFEFF] border-b border-[#AFC5F6]/40 shrink-0 space-y-2.5">
                <div aria-hidden="true" className="w-10 h-1 rounded-full bg-[#AFC5F6]/80 mx-auto" />
                <div className="flex items-center justify-between gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      if (checkoutStep === 'REVIEW') setCheckoutStep('CATALOG');
                      else setOpenStoreSlug(null);
                    }}
                    className="w-10 h-10 rounded-full bg-[#E6EDFD] text-[#0B2545] flex items-center justify-center cursor-pointer"
                    aria-label={checkoutStep === 'REVIEW' ? 'Volver a productos' : 'Volver a tiendas'}
                  >
                    <ArrowLeft size={17} />
                  </button>
                  <div className="min-w-0 flex-1 text-center">
                    <h3 className="font-display text-sm font-bold text-[#0B2545] truncate">
                      {checkoutStep === 'REVIEW'
                        ? 'Revisa tu pedido'
                        : storeDetail?.store.title || 'Cargando tienda…'}
                    </h3>
                    <p className="text-[10.5px] text-[#4A5F7E] inline-flex items-center gap-1 truncate">
                      {checkoutStep === 'REVIEW'
                        ? storeDetail?.store.title
                        : storeDetail?.store.schedule_text && (
                            <>
                              <Clock size={10} /> {storeDetail.store.schedule_text}
                            </>
                          )}
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => setOpenStoreSlug(null)}
                    className="w-10 h-10 rounded-full bg-[#E6EDFD] text-[#0B2545] flex items-center justify-center cursor-pointer"
                    aria-label="Cerrar tienda"
                  >
                    <X size={16} />
                  </button>
                </div>

                {/* Progreso familiar de compra: 1. Eliges → 2. Entrega y total → 3. Pagas */}
                <div className="grid grid-cols-3 gap-1.5 text-[10px] font-semibold" aria-label="Pasos de compra">
                  {[
                    { idx: 1, label: '1. Productos', active: checkoutStep === 'CATALOG', done: checkoutStep === 'REVIEW' },
                    { idx: 2, label: '2. Entrega', active: checkoutStep === 'REVIEW', done: false },
                    { idx: 3, label: '3. Pagar', active: false, done: false }
                  ].map((s) => (
                    <div key={s.idx} className="space-y-1">
                      <div
                        className={`h-1 rounded-full ${
                          s.active || s.done ? 'bg-[#1A3BB0]' : 'bg-[#AFC5F6]/50'
                        }`}
                      />
                      <span
                        className={`block truncate text-center ${
                          s.active || s.done ? 'text-[#1A3BB0]' : 'text-[#4A5F7E]'
                        }`}
                      >
                        {s.label}
                      </span>
                    </div>
                  ))}
                </div>

                {storeDetail && checkoutStep === 'CATALOG' && (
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

              {/* Cuerpo: Paso 1 Productos o Paso 2 Revisión de entrega y total */}
              <div className="flex-1 overflow-y-auto p-4 space-y-3">
                {checkoutStep === 'REVIEW' ? (
                  <>
                    {/* Resumen de productos */}
                    <section className="p-4 rounded-[22px] kuota-card space-y-2.5">
                      <div className="flex items-center justify-between">
                        <h4 className="font-display text-xs font-bold text-[#0B2545]">
                          Tu carrito ({cartSummary.totalUnits} {cartSummary.totalUnits === 1 ? 'unidad' : 'unidades'})
                        </h4>
                        <button
                          type="button"
                          onClick={() => setCheckoutStep('CATALOG')}
                          className="text-xs font-semibold text-[#1A3BB0] cursor-pointer"
                        >
                          Editar
                        </button>
                      </div>
                      <div className="divide-y divide-[#AFC5F6]/35">
                        {Object.entries(cart).map(([pid, item]) => (
                          <div key={pid} className="py-2 flex items-center justify-between gap-3 text-xs">
                            <div className="min-w-0">
                              <p className="font-semibold text-[#0B2545] truncate">
                                {item.qty}× {item.name}
                              </p>
                              <p className="text-[11px] text-[#4A5F7E] tabular-nums">
                                {soles(item.price_cents)} c/u
                              </p>
                            </div>
                            <span className="font-display font-bold text-[#0B2545] tabular-nums shrink-0">
                              {soles(item.price_cents * item.qty)}
                            </span>
                          </div>
                        ))}
                      </div>
                    </section>

                    {/* Selector de entrega (como Rappi / Falabella / Mercado Libre) */}
                    <section className="p-4 rounded-[22px] kuota-card space-y-2.5">
                      <h4 className="font-display text-xs font-bold text-[#0B2545]">¿Cómo quieres recibirlo?</h4>
                      <div className="space-y-2" role="radiogroup" aria-label="Método de entrega">
                        {deliveryOptions.map((opt) => {
                          const active = selectedDelivery.type === opt.type;
                          return (
                            <button
                              key={opt.type}
                              type="button"
                              role="radio"
                              aria-checked={active}
                              onClick={() => {
                                hapticLight();
                                setDeliveryType(opt.type);
                              }}
                              className={`w-full p-3 rounded-[16px] border text-left flex items-center justify-between gap-3 cursor-pointer transition ${
                                active
                                  ? 'bg-[#E6EDFD] border-[#1A3BB0] text-[#0B2545]'
                                  : 'bg-[#FFFEFF] border-[#AFC5F6]/60 text-[#0B2545]'
                              }`}
                            >
                              <div className="min-w-0">
                                <p className="font-display text-xs font-bold">{opt.label}</p>
                                <p className="text-[11px] text-[#4A5F7E] mt-0.5">{opt.etaText}</p>
                              </div>
                              <span className="font-display text-xs font-bold text-[#1A3BB0] shrink-0 tabular-nums">
                                {opt.feeCents === 0 ? 'Gratis' : soles(opt.feeCents)}
                              </span>
                            </button>
                          );
                        })}
                      </div>

                      {selectedDelivery.type !== 'PICKUP' && (
                        <div className="space-y-2 pt-2 border-t border-[#AFC5F6]/35">
                          <label htmlFor="buyer-checkout-address" className="block space-y-1">
                            <span className="text-[11px] font-semibold text-[#4A5F7E]">Dirección de entrega *</span>
                            <input
                              id="buyer-checkout-address"
                              type="text"
                              value={deliveryAddress}
                              onChange={(e) => setDeliveryAddress(e.target.value)}
                              placeholder="Ej. Av. Larco 450, dpto. 302"
                              maxLength={180}
                              autoComplete="street-address"
                              className="w-full h-11 px-3.5 rounded-[14px] bg-[#FFFEFF] border border-[#AFC5F6] text-xs font-medium text-[#0B2545] outline-none"
                            />
                          </label>
                          <label htmlFor="buyer-checkout-district" className="block space-y-1">
                            <span className="text-[11px] font-semibold text-[#4A5F7E]">Distrito / referencia</span>
                            <input
                              id="buyer-checkout-district"
                              type="text"
                              value={deliveryDistrict}
                              onChange={(e) => setDeliveryDistrict(e.target.value)}
                              placeholder="Ej. Miraflores, frente al parque"
                              maxLength={80}
                              className="w-full h-11 px-3.5 rounded-[14px] bg-[#FFFEFF] border border-[#AFC5F6] text-xs font-medium text-[#0B2545] outline-none"
                            />
                          </label>
                        </div>
                      )}
                    </section>

                    {/* Desglose claro antes de pagar */}
                    <section className="p-4 rounded-[22px] kuota-card space-y-2 text-xs">
                      <div className="flex justify-between text-[#4A5F7E]">
                        <span>Productos</span>
                        <span className="tabular-nums font-medium">{soles(checkoutTotals.subtotalCents)}</span>
                      </div>
                      <div className="flex justify-between text-[#4A5F7E]">
                        <span>Entrega ({selectedDelivery.label})</span>
                        <span className="tabular-nums font-medium text-[#1A3BB0]">
                          {checkoutTotals.isFreeDelivery ? 'Gratis' : soles(checkoutTotals.deliveryFeeCents)}
                        </span>
                      </div>
                      <div className="flex justify-between items-baseline pt-2 border-t border-[#AFC5F6]/45 text-sm font-bold text-[#0B2545]">
                        <span>Total a pagar</span>
                        <span className="font-display text-lg tabular-nums">{soles(checkoutTotals.totalCents)}</span>
                      </div>
                      <p className="text-[11px] text-[#4A5F7E] flex items-center gap-1.5 pt-1">
                        <ShieldCheck size={14} className="text-[#1A3BB0] shrink-0" />
                        <span>
                          Protegido por tus topes mensuales · Garantía de devolución{' '}
                          {storeDetail?.store.return_window_days ?? 7} días.
                        </span>
                      </p>
                    </section>
                  </>
                ) : detailLoading ? (
                  <div className="py-12 flex justify-center">
                    <Loader2 size={24} className="animate-spin text-[#1A3BB0]" />
                  </div>
                ) : filteredDetailProducts.length === 0 ? (
                  <div className="p-6 rounded-[22px] kuota-card text-center space-y-2">
                    <Package size={24} className="mx-auto text-[#4A5F7E]" />
                    <p className="font-display text-xs font-bold text-[#0B2545]">Sin productos en esta vista</p>
                    <p className="text-[11px] text-[#4A5F7E]">
                      Puedes preguntarle a Rocki si tienen stock o algo parecido en esta tienda.
                    </p>
                  </div>
                ) : (
                  filteredDetailProducts.map((prod) => {
                    const qty = cart[prod.product_id]?.qty || 0;
                    const badge = availabilityBadge(prod.available_stock);
                    const outOfStock = badge.tone === 'out';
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
                            decoding="async"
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
                          <div className="flex items-center gap-2 flex-wrap pt-0.5">
                            <span className="font-display text-sm font-bold text-[#1A3BB0] tabular-nums">
                              {soles(prod.price_cents)}
                            </span>
                            <span
                              className={`text-[10px] font-semibold px-2 py-0.5 rounded-full ${
                                badge.tone === 'low'
                                  ? 'bg-amber-100 text-amber-900'
                                  : badge.tone === 'out'
                                    ? 'bg-red-50 text-red-700'
                                    : 'bg-[#E6EDFD] text-[#4A5F7E]'
                              }`}
                            >
                              {badge.label}
                            </span>
                          </div>
                        </div>

                        {/* Selector de cantidad cómodo para pulgar (botones de 36px en cápsula de 44px) */}
                        {qty === 0 ? (
                          <button
                            type="button"
                            disabled={outOfStock}
                            onClick={() => updateCartQty(prod, 1)}
                            className="min-h-[40px] px-3.5 rounded-full bg-[#E6EDFD] hover:bg-[#D6E3FC] text-[#1A3BB0] font-display text-xs font-bold inline-flex items-center gap-1 shrink-0 cursor-pointer disabled:opacity-45"
                          >
                            <Plus size={14} /> Agregar
                          </button>
                        ) : (
                          <div className="flex items-center gap-1 bg-[#1A3BB0] text-white rounded-full p-1 shrink-0">
                            <button
                              type="button"
                              aria-label="Restar unidad"
                              onClick={() => updateCartQty(prod, -1)}
                              className="w-8 h-8 rounded-full bg-white/15 flex items-center justify-center cursor-pointer"
                            >
                              <Minus size={14} />
                            </button>
                            <span className="font-display text-xs font-bold w-5 text-center tabular-nums">
                              {qty}
                            </span>
                            <button
                              type="button"
                              aria-label="Sumar unidad"
                              onClick={() => updateCartQty(prod, 1)}
                              className="w-8 h-8 rounded-full bg-white/15 flex items-center justify-center cursor-pointer"
                            >
                              <Plus size={14} />
                            </button>
                          </div>
                        )}
                      </div>
                    );
                  })
                )}
              </div>

              {/* Barra inferior fija: Paso 1 revisa carrito -> Paso 2 confirma y genera pago 360 Pay */}
              <div className="p-3.5 pb-[max(16px,env(safe-area-inset-bottom))] bg-[#FFFEFF] border-t border-[#AFC5F6]/45 shrink-0 space-y-2">
                {checkoutStep === 'REVIEW' ? (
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
                          <span>Creando orden segura…</span>
                        </>
                      ) : (
                        <>
                          <CreditCard size={15} />
                          <span>Confirmar y pagar · {soles(checkoutTotals.totalCents)}</span>
                        </>
                      )}
                    </button>
                    <button
                      type="button"
                      disabled={directOrdering}
                      onClick={() => setCheckoutStep('CATALOG')}
                      className="w-full h-9 rounded-full bg-[#E6EDFD] text-[#0B2545] font-display text-[11.5px] font-semibold cursor-pointer"
                    >
                      ← Seguir viendo productos
                    </button>
                  </>
                ) : cartSummary.totalUnits > 0 ? (
                  <>
                    <button
                      type="button"
                      onClick={() => {
                        hapticLight();
                        setCheckoutStep('REVIEW');
                        recordShoppingMetric('cart_review_opened', {
                          items_count: cartSummary.totalUnits,
                          subtotal_cents: cartSummary.subtotalCents
                        });
                      }}
                      className="w-full h-12 rounded-full lg-btn-primary text-white font-display text-xs font-bold flex items-center justify-center gap-2 cursor-pointer"
                    >
                      <ShoppingBag size={15} />
                      <span>
                        Revisar pedido ({cartSummary.totalUnits}) · {soles(cartSummary.subtotalCents)} →
                      </span>
                    </button>
                    <button
                      type="button"
                      onClick={handleCheckoutWithAgent}
                      className="w-full h-9 rounded-full bg-[#E6EDFD] text-[#0B2545] font-display text-[11.5px] font-semibold flex items-center justify-center gap-1.5 cursor-pointer"
                    >
                      <Sparkles size={13} className="text-[#1A3BB0]" />
                      <span>O pregúntale a Rocki sobre este pedido</span>
                    </button>
                  </>
                ) : (
                  <button
                    type="button"
                    onClick={handleCheckoutWithAgent}
                    className="w-full h-12 rounded-full lg-btn-primary text-white font-display text-xs font-bold flex items-center justify-center gap-2 cursor-pointer"
                  >
                    <Sparkles size={15} />
                    <span>Pedir ayuda a Rocki en {storeDetail?.store.title || 'esta tienda'}</span>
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
