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
import { useMerchantSync, useMerchantSyncStatus } from '../../lib/merchantSync';
import {
  ArrowLeft,
  CheckCircle2,
  Copy,
  ExternalLink,
  Lock,
  Monitor,
  Share2
} from 'lucide-react';

interface AgenticStoreScreenProps {
  onBack: () => void;
  onOpenFormalize: () => void;
}

const STUDIO_FEATURES = [
  'Diseño web en vivo, colores, banner y portada',
  'Catálogo de productos, fotos múltiples, colecciones e inventario',
  'Gestión de pedidos online, envíos y clientes',
  'Conciliación bancaria en tiempo real y capturas de vouchers',
  'Centro de Control MCP (OAuth 2.1) y SEO para agentes IA'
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
    <div className="flex-1 flex flex-col bg-[#f9f9ff] pb-10">
      <div className="sticky top-0 z-20 bg-[#f9f9ff]/95 backdrop-blur border-b border-[#e1e8f8] px-4 py-3 flex items-center justify-between gap-2">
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
            <h1 className="text-base font-black text-[#0b2545] truncate">Kuota Studio</h1>
            <p className="text-[11px] text-[#4a5f7e] truncate flex items-center gap-1.5">
              <span className="relative flex h-2 w-2 shrink-0">
                {syncStatus === 'live' && (
                  <span className="motion-safe:animate-ping absolute inline-flex h-full w-full rounded-full bg-emerald-400 opacity-75" />
                )}
                <span className={`relative inline-flex rounded-full h-2 w-2 ${syncStatus === 'live' ? 'bg-emerald-500' : 'bg-slate-400'}`} />
              </span>
              {syncStatus === 'live' ? 'Sincronizado en vivo con tu PC' : 'Administración web de tu tienda'}
            </p>
          </div>
        </div>
        {data?.store && (
          <span
            className={`px-2.5 py-1 rounded-full text-[10px] font-black shrink-0 ${
              data.store.active ? 'bg-emerald-100 text-emerald-800' : 'bg-slate-200 text-slate-700'
            }`}
          >
            {data.store.active ? 'EN LÍNEA' : 'PAUSADA'}
          </span>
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
            <h2 className="text-base font-black text-[#0b2545]">Requiere RUC verificado</h2>
            <p className="text-xs text-[#4a5f7e] leading-relaxed">
              Formaliza tu comercio desde esta app para publicar tu tienda en Kuota Studio, cobrar con 360 Pay y emitir boletas automáticas.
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
          {/* Tarjeta principal Kuota Studio (escritorio web) */}
          <section className="rounded-3xl bg-white border border-[#e1e8f8] shadow-sm overflow-hidden">
            <div className="px-4 py-2.5 bg-gradient-to-r from-[#00248b] to-[#1a3bb0] text-white flex items-center justify-between gap-2">
              <span className="text-[11px] font-black flex items-center gap-1.5">
                <Monitor size={14} /> Gestiona tu e-commerce desde PC
              </span>
              <span className="text-[10px] font-bold bg-white/15 px-2 py-0.5 rounded-full">
                {data.catalog_count} productos
              </span>
            </div>

            <div className="p-4 space-y-4">
              <p className="text-xs text-[#4a5f7e] leading-relaxed">
                Para que tu app móvil sea más rápida y enfocada en ventas y cobros, toda la configuración de tu tienda vive en{' '}
                <strong className="text-[#0b2545]">Kuota Studio</strong>. Inicia sesión en tu computadora con tu mismo celular y PIN.
              </p>

              <ul className="space-y-2 text-xs text-[#0b2545]">
                {STUDIO_FEATURES.map((item) => (
                  <li key={item} className="flex items-start gap-2">
                    <CheckCircle2 size={15} className="text-emerald-600 shrink-0 mt-0.5" />
                    <span>{item}</span>
                  </li>
                ))}
              </ul>

              <div className="p-2.5 rounded-xl bg-[#f7f9ff] border border-[#e1e8f8] text-[11px] font-mono text-[#00248b] break-all">
                {studioUrl}
              </div>

              <div className="grid grid-cols-2 gap-2">
                <a
                  href={studioUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="py-3 rounded-xl bg-[#00248b] hover:bg-[#1a3bb0] text-white text-xs font-black flex items-center justify-center gap-1.5 transition-colors"
                >
                  <ExternalLink size={14} /> Abrir Studio
                </a>
                <m.button
                  type="button"
                  whileTap={reduced ? undefined : { scale: 0.97 }}
                  onClick={() => copyText(studioUrl, 'Enlace Kuota Studio')}
                  className="py-3 rounded-xl bg-[#eff3ff] border border-[#d4e0ff] text-[#00248b] text-xs font-black flex items-center justify-center gap-1.5 cursor-pointer"
                >
                  <Copy size={14} /> Copiar enlace
                </m.button>
              </div>
            </div>
          </section>

          {/* Enlace rápido y QR para compartir en mostrador si la tienda ya está publicada */}
          {data.store && data.storefront_url && (
            <section className="p-4 rounded-3xl bg-white border border-[#e1e8f8] shadow-xs space-y-3">
              <div className="flex items-start justify-between gap-3">
                <div className="min-w-0 space-y-1">
                  <p className="text-[10px] font-black uppercase tracking-wider text-[#4a5f7e]">
                    Enlace público de tu tienda
                  </p>
                  <h2 className="text-sm font-black text-[#0b2545] truncate">
                    {data.store.hero_title || data.store.title}
                  </h2>
                  <p className="text-xs font-semibold text-[#1a3bb0] truncate">
                    {data.storefront_url.replace(/^https?:\/\//, '')}
                  </p>
                </div>
                <div className="p-1.5 rounded-xl bg-[#f7f9ff] border border-[#e1e8f8] shrink-0">
                  <QrCode value={data.storefront_url} size={58} label={`Código QR de ${data.store.title}`} />
                </div>
              </div>

              <div className="grid grid-cols-2 gap-2">
                <m.button
                  type="button"
                  whileTap={reduced ? undefined : { scale: 0.97 }}
                  onClick={() => copyText(data.storefront_url!, 'Enlace de tienda')}
                  className="py-2.5 rounded-xl bg-[#eff3ff] text-[#00248b] text-[11px] font-black flex items-center justify-center gap-1.5 cursor-pointer"
                >
                  <Copy size={13} /> Copiar tienda
                </m.button>
                <m.button
                  type="button"
                  whileTap={reduced ? undefined : { scale: 0.97 }}
                  onClick={() => {
                    const msg = `Compra en ${data.store!.title}. Catálogo actualizado con boleta electrónica: ${data.storefront_url}`;
                    window.open(`https://wa.me/?text=${encodeURIComponent(msg)}`, '_blank', 'noopener');
                  }}
                  className="py-2.5 rounded-xl bg-emerald-50 border border-emerald-200 text-emerald-800 text-[11px] font-black flex items-center justify-center gap-1.5 cursor-pointer"
                >
                  <Share2 size={13} /> WhatsApp
                </m.button>
              </div>
            </section>
          )}
        </div>
      )}
    </div>
  );
};
