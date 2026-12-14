// Acceso ligero a Tienda Online y Kuota Studio (escritorio web):
// Toda la edición pesada (identidad, diseño web, productos, colecciones, inventario, pedidos,
// conciliación bancaria y centro MCP) vive exclusivamente en Kuota Studio (/studio) para mantener
// el APK móvil ultraligero y enfocado en cobros, ventas y validador Yape/Plin.
import React, { useCallback, useEffect, useState } from 'react';
import { m, useReducedMotion } from 'framer-motion';
import { KUOTA_STUDIO_URL } from '../../api/client';
import { v3Api, type MyStoreResponse } from '../../api/v3';
import { useToast } from '../../components/toast-context';
import { LoadState } from '../../components/LoadState';
import { QrCode } from '../../components/QrCode';
import { AiProductScannerModal } from '../../components/AiProductScannerModal';
import { useMerchantSync, useMerchantSyncStatus } from '../../lib/merchantSync';
import {
  ArrowLeft,
  Camera,
  CheckCircle2,
  Copy,
  ExternalLink,
  Lock,
  Monitor,
  Share2,
  Sparkles
} from 'lucide-react';

interface AgenticStoreScreenProps {
  onBack: () => void;
  onOpenFormalize: () => void;
}

const STUDIO_FEATURES = [
  'Catálogo, inventario y diseño web en vivo',
  'Pedidos online, envíos y conciliación',
  'Canales IA y conector MCP (OAuth 2.1)'
];

export const AgenticStoreScreen: React.FC<AgenticStoreScreenProps> = ({
  onBack,
  onOpenFormalize
}) => {
  const toast = useToast();
  const reduced = useReducedMotion();
  const [data, setData] = useState<MyStoreResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState(false);
  const [scannerOpen, setScannerOpen] = useState(false);
  const syncStatus = useMerchantSyncStatus();

  const load = useCallback(() => {
    v3Api
      .getMyStore()
      .then((st) => {
        setData(st);
        setLoadError(false);
      })
      .catch(() => {
        setLoadError(true);
        toast.error('No pudimos cargar el estado de tu tienda.');
      })
      .finally(() => setLoading(false));
  }, [toast]);

  useEffect(() => {
    load();
  }, [load]);

  useMerchantSync(['store', 'catalog', 'orders'], () => {
    load();
  });

  const copyText = (text: string, label: string) => {
    navigator.clipboard?.writeText(text).then(
      () => toast.success(`${label} copiado`),
      () => toast.info(text)
    );
  };

  const studioUrl = data?.studio_url || KUOTA_STUDIO_URL;

  return (
    <div className="flex-1 flex flex-col bg-[#E6EDFD] pb-10">
      <div className="sticky top-0 z-20 bg-[#E6EDFD]/95 backdrop-blur-md px-4 py-3.5 flex items-center justify-between gap-2">
        <div className="flex items-center gap-3 min-w-0">
          <m.button
            type="button"
            whileTap={reduced ? undefined : { scale: 0.92 }}
            aria-label="Volver"
            onClick={onBack}
            className="w-10 h-10 rounded-full bg-[#FFFEFF] border border-[#AFC5F6]/70 flex items-center justify-center text-[#0B2545] cursor-pointer shrink-0"
          >
            <ArrowLeft size={18} />
          </m.button>
          <div className="min-w-0">
            <h1 className="font-display text-xl font-bold text-[#0B2545] tracking-[-0.02em] truncate">Kuota Studio</h1>
            <p className="text-xs text-[#4A5F7E] truncate flex items-center gap-1.5">
              <span className={`inline-flex rounded-full h-2 w-2 shrink-0 ${syncStatus === 'live' ? 'bg-[#1A3BB0]' : 'bg-[#AFC5F6]'}`} />
              {syncStatus === 'live' ? 'Sincronizado en vivo' : 'Web PC'}
            </p>
          </div>
        </div>
        {data?.store && (
          <span
            className={`px-3 py-1 rounded-full text-xs font-semibold shrink-0 ${
              data.store.active ? 'bg-[#1A3BB0] text-white' : 'bg-[#FFFEFF] text-[#4A5F7E] border border-[#AFC5F6]'
            }`}
          >
            {data.store.active ? 'En línea' : 'Pausada'}
          </span>
        )}
      </div>

      {loading && !data ? (
        <LoadState error={loadError} onRetry={() => { setLoading(true); load(); }} />
      ) : !data ? (
        <LoadState error={true} onRetry={() => { setLoading(true); load(); }} />
      ) : !data.is_formal ? (
        <div className="p-4 space-y-4">
          <div className="p-5 rounded-[28px] lg-hero-sapphire text-white space-y-3.5">
            <div className="relative z-10 flex items-center justify-between">
              <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#AFC5F6]">
                <Sparkles size={15} /> Escáner IA activo
              </span>
              <span className="text-xs font-semibold bg-white/15 px-3 py-1 rounded-full tabular-nums">
                {data.catalog_count} productos
              </span>
            </div>
            <div className="relative z-10 space-y-1">
              <h2 className="font-display text-lg font-bold">Arma tu catálogo con cámara IA</h2>
              <p className="text-xs text-[#E6EDFD]/90 leading-relaxed">
                Toma foto a cada producto para que la IA lo reconozca y lo guarde automáticamente.
              </p>
            </div>
            <button
              type="button"
              onClick={() => setScannerOpen(true)}
              className="relative z-10 w-full h-12 rounded-full bg-[#FFFEFF] text-[#1A3BB0] font-display text-xs font-bold flex items-center justify-center gap-2 cursor-pointer"
            >
              <Camera size={16} /> Escanear producto con IA
            </button>
          </div>

          <div className="p-5 rounded-[28px] kuota-card-soft space-y-4">
            <div className="w-12 h-12 rounded-full bg-[#0B2545] text-[#FFFEFF] flex items-center justify-center">
              <Lock size={20} />
            </div>
            <div className="space-y-1.5">
              <h2 className="font-display text-lg font-bold text-[#0B2545]">Publica tu tienda web con RUC</h2>
              <p className="text-sm text-[#4A5F7E] leading-relaxed">
                Registra tu RUC para publicar tu tienda en la Red Kuota Commerce, cobrar con 360 Pay y emitir boletas.
              </p>
            </div>
            <button
              type="button"
              onClick={onOpenFormalize}
              className="w-full h-14 rounded-full lg-btn-primary font-semibold text-sm cursor-pointer"
            >
              Activar con tu RUC
            </button>
          </div>
        </div>
      ) : (
        <div className="p-4 space-y-4">
          {/* Escáner rápido de productos con IA directo desde el celular */}
          <section className="p-4 rounded-[24px] kuota-card flex items-center justify-between gap-3">
            <div className="min-w-0">
              <p className="font-display text-sm font-bold text-[#0B2545] flex items-center gap-1.5">
                <Sparkles size={15} className="text-[#1A3BB0] shrink-0" /> Escáner IA de productos
              </p>
              <p className="text-xs text-[#4A5F7E] mt-0.5">
                Toma una foto y agrégalo a tu catálogo en segundos.
              </p>
            </div>
            <button
              type="button"
              onClick={() => setScannerOpen(true)}
              className="h-10 px-3.5 rounded-full lg-btn-primary text-white font-display text-xs font-semibold inline-flex items-center gap-1.5 shrink-0 cursor-pointer"
            >
              <Camera size={14} /> Escanear
            </button>
          </section>

          {/* Hero principal Kuota Studio (escritorio web) */}
          <section className="rounded-[28px] lg-hero-sapphire p-5 text-white space-y-4">
            <div className="relative z-10 flex items-center justify-between gap-2">
              <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#AFC5F6]">
                <Monitor size={15} /> Web PC
              </span>
              <span className="text-xs font-semibold bg-white/14 px-3 py-1 rounded-full tabular-nums">
                {data.catalog_count} productos
              </span>
            </div>

            <div className="relative z-10 space-y-1">
              <h2 className="font-display text-xl font-bold tracking-[-0.02em]">Gestiona tu tienda desde PC</h2>
              <p className="text-xs text-[#E6EDFD]/90 leading-relaxed">
                Entra con tu mismo celular y PIN desde cualquier computadora.
              </p>
            </div>

            <div className="relative z-10 grid grid-cols-2 gap-2">
              <a
                href={studioUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="h-12 rounded-full bg-[#FFFEFF] text-[#1A3BB0] text-xs font-semibold flex items-center justify-center gap-1.5 active:scale-[0.98] transition"
              >
                <ExternalLink size={14} /> Abrir Studio
              </a>
              <m.button
                type="button"
                whileTap={reduced ? undefined : { scale: 0.97 }}
                onClick={() => copyText(studioUrl, 'Enlace Kuota Studio')}
                className="h-12 rounded-full bg-white/14 border border-white/25 text-white text-xs font-semibold flex items-center justify-center gap-1.5 cursor-pointer"
              >
                <Copy size={14} /> Copiar enlace
              </m.button>
            </div>
          </section>

          <section className="p-4 rounded-[24px] kuota-card space-y-2.5">
            <ul className="space-y-2 text-sm text-[#0B2545]">
              {STUDIO_FEATURES.map((item) => (
                <li key={item} className="flex items-center gap-2.5">
                  <CheckCircle2 size={16} className="text-[#1A3BB0] shrink-0" />
                  <span>{item}</span>
                </li>
              ))}
            </ul>
            <p className="px-3 py-2 rounded-[14px] bg-[#E6EDFD]/70 text-xs font-mono text-[#1A3BB0] break-all">
              {studioUrl}
            </p>
          </section>

          {/* Enlace rápido y QR para compartir en mostrador si la tienda ya está publicada */}
          {data.store && data.storefront_url && (
            <section className="p-4 rounded-[24px] kuota-card space-y-3">
              <div className="flex items-center justify-between gap-3">
                <div className="min-w-0 space-y-0.5">
                  <p className="text-xs font-medium text-[#4A5F7E]">Tu tienda pública</p>
                  <h2 className="font-display text-base font-bold text-[#0B2545] truncate">
                    {data.store.hero_title || data.store.title}
                  </h2>
                  <p className="text-xs font-semibold text-[#1A3BB0] truncate">
                    {data.storefront_url.replace(/^https?:\/\//, '')}
                  </p>
                </div>
                <div className="p-2 rounded-[16px] bg-[#E6EDFD] shrink-0">
                  <QrCode value={data.storefront_url} size={62} label={`Código QR de ${data.store.title}`} />
                </div>
              </div>

              <div className="grid grid-cols-2 gap-2">
                <m.button
                  type="button"
                  whileTap={reduced ? undefined : { scale: 0.97 }}
                  onClick={() => copyText(data.storefront_url!, 'Enlace de tienda')}
                  className="h-11 rounded-full bg-[#E6EDFD] text-[#0B2545] text-xs font-semibold flex items-center justify-center gap-1.5 cursor-pointer"
                >
                  <Copy size={14} /> Copiar
                </m.button>
                <m.button
                  type="button"
                  whileTap={reduced ? undefined : { scale: 0.97 }}
                  onClick={() => {
                    const msg = `Compra en ${data.store!.title}. Catálogo actualizado con boleta electrónica: ${data.storefront_url}`;
                    window.open(`https://wa.me/?text=${encodeURIComponent(msg)}`, '_blank', 'noopener');
                  }}
                  className="h-11 rounded-full lg-btn-primary text-xs font-semibold flex items-center justify-center gap-1.5 cursor-pointer"
                >
                  <Share2 size={14} /> Compartir
                </m.button>
              </div>
            </section>
          )}
        </div>
      )}
      <AiProductScannerModal
        open={scannerOpen}
        onClose={() => setScannerOpen(false)}
        onProductAdded={() => load()}
      />
    </div>
  );
};
