// Red de Comercios Kuota Commerce · Directorio vivo para el usuario que compra (Fase 1 · 360 Pay Modo A).
import React, { useCallback, useEffect, useState } from 'react';
import { v3Api, type BuyerNetworkStore } from '../../api/v3';
import {
  BadgeCheck,
  ExternalLink,
  MapPin,
  RefreshCw,
  Search,
  Store,
  Truck
} from 'lucide-react';

interface BuyerNetworkViewProps {
  onShopWithAgent: (storeSlug: string, storeName: string, prompt?: string) => void;
}

const soles = (cents: number) =>
  `S/ ${(Number(cents || 0) / 100).toLocaleString('es-PE', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

const DELIVERY_LABEL: Record<string, string> = {
  PICKUP: 'Recojo',
  LOCAL: 'Delivery local',
  PROVINCE: 'Provincias'
};

export const BuyerNetworkView: React.FC<BuyerNetworkViewProps> = ({ onShopWithAgent }) => {
  const [query, setQuery] = useState('');
  const [selectedCategory, setSelectedCategory] = useState('ALL');
  const [selectedDistrict, setSelectedDistrict] = useState('ALL');
  const [stores, setStores] = useState<BuyerNetworkStore[]>([]);
  const [categories, setCategories] = useState<string[]>([]);
  const [districts, setDistricts] = useState<string[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const fetchStores = useCallback(async (q: string, category: string, district: string) => {
    setLoading(true);
    setError(null);
    try {
      const res = await v3Api.getBuyerNetworkStores({
        q: q || undefined,
        category: category !== 'ALL' ? category : undefined,
        district: district !== 'ALL' ? district : undefined
      });
      setStores(res.stores || []);
      if (Array.isArray(res.categories) && res.categories.length > 0) setCategories(res.categories);
      if (Array.isArray(res.districts) && res.districts.length > 0) setDistricts(res.districts);
    } catch (e: any) {
      setError(e?.message || 'No pudimos cargar la red de comercios.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    const t = window.setTimeout(() => {
      void fetchStores(query, selectedCategory, selectedDistrict);
    }, query ? 260 : 0);
    return () => window.clearTimeout(t);
  }, [query, selectedCategory, selectedDistrict, fetchStores]);

  return (
    <div className="flex-1 p-4 space-y-4 bg-[#E6EDFD] overflow-y-auto pb-8">
      {/* Cabecera Red Kuota Commerce */}
      <div className="flex items-center justify-between gap-2">
        <div>
          <h1 className="font-display text-xl font-bold text-[#0B2545] tracking-[-0.02em]">Red Kuota</h1>
          <p className="text-xs text-[#4A5F7E]">
            {loading ? 'Buscando comercios…' : `${stores.length} ${stores.length === 1 ? 'comercio verificado' : 'comercios verificados'}`}
          </p>
        </div>
        <button
          type="button"
          onClick={() => void fetchStores(query, selectedCategory, selectedDistrict)}
          aria-label="Actualizar red de comercios"
          className="w-10 h-10 rounded-full bg-[#FFFEFF] border border-[#AFC5F6]/70 text-[#0B2545] flex items-center justify-center cursor-pointer active:scale-95 transition shrink-0"
        >
          <RefreshCw size={16} className={loading ? 'animate-spin' : ''} />
        </button>
      </div>

      {/* Buscador */}
      <div className="flex items-center gap-2.5 h-12 px-4 rounded-full bg-[#FFFEFF] border border-[#AFC5F6]/75 focus-within:ring-2 focus-within:ring-[#1A3BB0]/30">
        <Search size={17} className="text-[#4A5F7E] shrink-0" />
        <input
          type="search"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="Buscar tienda o producto…"
          className="flex-1 bg-transparent outline-none text-sm font-medium text-[#0B2545] placeholder:text-[#4A5F7E]/75"
        />
      </div>

      {/* Filtros de categoría y distrito */}
      {(categories.length > 0 || districts.length > 0) && (
        <div className="space-y-2">
          {categories.length > 0 && (
            <div className="flex gap-1.5 overflow-x-auto pb-0.5">
              <button
                type="button"
                onClick={() => setSelectedCategory('ALL')}
                className={`px-3.5 py-1.5 rounded-full text-xs font-semibold whitespace-nowrap border cursor-pointer transition ${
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
                  onClick={() => setSelectedCategory(cat)}
                  className={`px-3.5 py-1.5 rounded-full text-xs font-semibold whitespace-nowrap border cursor-pointer transition ${
                    selectedCategory === cat
                      ? 'bg-[#1A3BB0] text-white border-[#1A3BB0]'
                      : 'bg-[#FFFEFF] text-[#4A5F7E] border-[#AFC5F6]/70'
                  }`}
                >
                  {cat}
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

      {/* Estados de error / carga / vacío / lista */}
      {error ? (
        <div className="p-5 rounded-[24px] kuota-card text-center space-y-3">
          <p className="text-sm font-medium text-[#0B2545]">{error}</p>
          <button
            type="button"
            onClick={() => void fetchStores(query, selectedCategory, selectedDistrict)}
            className="px-5 h-11 rounded-full lg-btn-primary text-xs font-semibold cursor-pointer"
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
              <div className="h-11 rounded-full bg-[#E6EDFD]" />
            </div>
          ))}
        </div>
      ) : stores.length === 0 ? (
        <div className="p-6 rounded-[24px] kuota-card text-center space-y-2.5">
          <Store size={26} className="mx-auto text-[#4A5F7E]" />
          <p className="font-display text-sm font-semibold text-[#0B2545]">Sin resultados</p>
          <p className="text-xs text-[#4A5F7E]">Prueba otra búsqueda o limpia los filtros.</p>
          {(query || selectedCategory !== 'ALL' || selectedDistrict !== 'ALL') && (
            <button
              type="button"
              onClick={() => {
                setQuery('');
                setSelectedCategory('ALL');
                setSelectedDistrict('ALL');
              }}
              className="px-4 h-10 rounded-full bg-[#E6EDFD] text-[#1A3BB0] text-xs font-semibold cursor-pointer"
            >
              Ver todos
            </button>
          )}
        </div>
      ) : (
        <div className="space-y-3">
          {stores.map((st) => (
            <article key={st.slug} className="p-4 rounded-[24px] kuota-card space-y-3">
              <div className="flex items-start gap-3">
                {st.logo_url ? (
                  <img
                    src={st.logo_url}
                    alt={st.title}
                    className="w-12 h-12 rounded-[16px] object-cover border border-[#AFC5F6]/60 shrink-0"
                  />
                ) : (
                  <div
                    className="w-12 h-12 rounded-[16px] text-white font-display font-bold text-base flex items-center justify-center shrink-0 bg-[#1A3BB0]"
                  >
                    {(st.title || 'K').slice(0, 2).toUpperCase()}
                  </div>
                )}

                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-1.5 flex-wrap">
                    <h2 className="font-display text-sm font-semibold text-[#0B2545] truncate">{st.title}</h2>
                    {st.ruc_verified && (
                      <BadgeCheck size={14} className="text-[#1A3BB0] shrink-0" aria-label="RUC verificado" />
                    )}
                  </div>
                  {st.tagline && <p className="text-xs text-[#4A5F7E] line-clamp-2 mt-0.5">{st.tagline}</p>}
                  <div className="flex items-center gap-1.5 flex-wrap mt-1 text-xs text-[#4A5F7E]">
                    <span>{st.category}</span>
                    {(st.district || st.zone) && (
                      <span className="inline-flex items-center gap-0.5">
                        · {st.district || st.zone}
                      </span>
                    )}
                    <span className="tabular-nums">
                      · {st.product_count} prod.
                      {st.min_price_cents ? ` desde ${soles(st.min_price_cents)}` : ''}
                    </span>
                  </div>
                </div>
              </div>

              {/* Productos destacados tocables para pedir en 1 toque */}
              {st.featured_products.length > 0 && (
                <div className="flex gap-2 overflow-x-auto pb-0.5">
                  {st.featured_products.slice(0, 4).map((prod) => (
                    <button
                      key={prod.id}
                      type="button"
                      onClick={() => onShopWithAgent(st.slug, st.title, `Quiero ${prod.name}`)}
                      className="min-w-[132px] max-w-[164px] p-2.5 rounded-[16px] bg-[#E6EDFD]/65 hover:bg-[#D6E3FC] border border-[#AFC5F6]/50 text-left shrink-0 cursor-pointer transition"
                    >
                      <p className="text-xs font-medium text-[#0B2545] truncate">{prod.name}</p>
                      <p className="font-display text-xs font-bold text-[#1A3BB0] mt-0.5 tabular-nums">{soles(prod.price_cents)}</p>
                    </button>
                  ))}
                </div>
              )}

              {/* Métodos de entrega + Acciones */}
              <div className="flex items-center justify-between gap-2 pt-1.5 border-t border-[#AFC5F6]/35">
                <div className="flex items-center gap-1.5 flex-wrap">
                  <Truck size={12} className="text-[#4A5F7E]" />
                  {(st.delivery_types.length > 0 ? st.delivery_types : ['PICKUP']).map((d) => (
                    <span key={d} className="text-[11px] font-medium text-[#4A5F7E]">
                      {DELIVERY_LABEL[d] || d}
                    </span>
                  ))}
                </div>
                <a
                  href={st.storefront_url}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="text-xs font-semibold text-[#1A3BB0] inline-flex items-center gap-1 shrink-0"
                >
                  Ver tienda <ExternalLink size={12} />
                </a>
              </div>

              <button
                type="button"
                onClick={() => onShopWithAgent(st.slug, st.title)}
                className="w-full h-11 rounded-full lg-btn-primary text-xs font-semibold flex items-center justify-center gap-2 cursor-pointer active:scale-[0.99] transition"
              >
                <span>Pedir con mi agente</span>
              </button>
            </article>
          ))}
        </div>
      )}
    </div>
  );
};
