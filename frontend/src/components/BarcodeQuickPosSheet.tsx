import React, { useCallback, useEffect, useRef, useState } from 'react';
import { AnimatePresence, motion, useReducedMotion } from 'framer-motion';
import { Barcode, Camera, CheckCircle2, Minus, Plus, Search, ShoppingCart, X } from 'lucide-react';
import { api } from '../api/client';
import { v2Api } from '../api/v2';
import { calculateCashChange, cashBillSuggestions } from '../lib/cashChange';
import { useToast } from './toast-context';
import { useDialog } from '../hooks/useDialog';
import { hapticLight, hapticSuccess } from '../lib/haptics';

interface CatalogProduct {
  id: string;
  name: string;
  price_cents: number;
  barcode?: string | null;
  stock?: number | null;
}

interface BarcodeQuickPosSheetProps {
  open: boolean;
  onClose: () => void;
  onSaleCompleted?: () => void;
}

const soles = (cents: number) =>
  `S/ ${(cents / 100).toLocaleString('es-PE', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

/**
 * Kuota v4.0–v4.4 · Escáner de código de barras (EAN-13/UPC vía BarcodeDetector) + Cobro Rápido con Vuelto.
 */
export const BarcodeQuickPosSheet: React.FC<BarcodeQuickPosSheetProps> = ({ open, onClose, onSaleCompleted }) => {
  const toast = useToast();
  const reduced = useReducedMotion();
  const sheetRef = useRef<HTMLDivElement>(null);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);

  const [products, setProducts] = useState<CatalogProduct[]>([]);
  const [cart, setCart] = useState<Record<string, number>>({});
  const [barcodeInput, setBarcodeInput] = useState('');
  const [searchQuery, setSearchQuery] = useState('');
  const [cashReceived, setCashReceived] = useState('');
  const [channel, setChannel] = useState<'CASH' | 'YAPE' | 'PLIN' | 'BANK'>('CASH');
  const [scanning, setScanning] = useState(false);
  const [busy, setBusy] = useState(false);

  const stopCamera = useCallback(() => {
    setScanning(false);
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((t) => t.stop());
      streamRef.current = null;
    }
  }, []);

  const handleClose = useCallback(() => {
    stopCamera();
    setSearchQuery('');
    setCashReceived('');
    onClose();
  }, [stopCamera, onClose]);

  useDialog(sheetRef, handleClose, { enabled: open });

  useEffect(() => {
    if (!open) return;
    api
      .getProducts()
      .then((list) => setProducts(Array.isArray(list) ? list : []))
      .catch(() => {});
    return () => stopCamera();
  }, [open, stopCamera]);

  const addProduct = useCallback((prod: CatalogProduct) => {
    hapticLight();
    setCart((prev) => ({ ...prev, [prod.id]: (prev[prod.id] || 0) + 1 }));
  }, []);

  const updateQty = (id: string, delta: number) => {
    setCart((prev) => {
      const nextQty = (prev[id] || 0) + delta;
      const copy = { ...prev };
      if (nextQty <= 0) delete copy[id];
      else copy[id] = nextQty;
      return copy;
    });
  };

  const lookupBarcode = useCallback(
    async (rawCode: string) => {
      const code = rawCode.trim();
      if (code.length < 3) return;
      const localMatch = products.find((p) => p.barcode === code);
      if (localMatch) {
        addProduct(localMatch);
        toast.success(`Agregado: ${localMatch.name}`);
        setBarcodeInput('');
        return;
      }
      try {
        const res = await v2Api.findProductByBarcode(code);
        if (res.product) {
          addProduct(res.product);
          toast.success(`Agregado: ${res.product.name}`);
          setBarcodeInput('');
        }
      } catch {
        toast.info(`Código ${code} no encontrado en tu catálogo.`);
      }
    },
    [products, addProduct, toast]
  );

  const startBarcodeScanner = async () => {
    const DetectorCtor = (window as any).BarcodeDetector;
    if (!DetectorCtor || !navigator.mediaDevices?.getUserMedia) {
      toast.info('Escribe o pega el código de barras abajo (escáner de cámara disponible en Android Chrome/WebView).');
      return;
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment' } });
      streamRef.current = stream;
      setScanning(true);
      window.setTimeout(async () => {
        if (videoRef.current) {
          videoRef.current.srcObject = stream;
          await videoRef.current.play().catch(() => {});
        }
        const detector = new DetectorCtor({ formats: ['ean_13', 'ean_8', 'upc_a', 'upc_e', 'code_128', 'qr_code'] });
        const tick = async () => {
          if (!streamRef.current || !videoRef.current) return;
          try {
            const codes = await detector.detect(videoRef.current);
            if (codes?.length > 0 && codes[0]?.rawValue) {
              const found = String(codes[0].rawValue);
              stopCamera();
              void lookupBarcode(found);
              return;
            }
          } catch {
            /* continuar escaneo */
          }
          if (streamRef.current) window.setTimeout(() => void tick(), 320);
        };
        void tick();
      }, 120);
    } catch {
      toast.error('No pudimos abrir la cámara para leer códigos de barras.');
      stopCamera();
    }
  };

  const cartEntries = Object.entries(cart)
    .map(([id, qty]) => {
      const p = products.find((x) => x.id === id);
      return p ? { ...p, qty } : null;
    })
    .filter(Boolean) as Array<CatalogProduct & { qty: number }>;

  const totalCents = cartEntries.reduce((acc, it) => acc + it.price_cents * it.qty, 0);
  const qNorm = searchQuery.trim().toLowerCase();
  const filteredProducts = qNorm
    ? products.filter(
        (p) => p.name.toLowerCase().includes(qNorm) || String(p.barcode || '').toLowerCase().includes(qNorm)
      )
    : products;
  const parsedCash = Number.parseFloat(cashReceived.replace(',', '.'));
  const receivedCents = cashReceived.trim() && Number.isFinite(parsedCash) && parsedCash > 0 ? Math.round(parsedCash * 100) : 0;
  const cashChange = calculateCashChange(totalCents, receivedCents);

  const handleCheckout = async () => {
    if (cartEntries.length === 0) return;
    setBusy(true);
    try {
      await v2Api.quickCatalogSale({
        items: cartEntries.map((c) => ({ product_id: c.id, qty: c.qty })),
        channel
      });
      setCart({});
      hapticSuccess();
      if (channel === 'CASH' && cashChange.status === 'CHANGE') {
        toast.success(`Venta registrada (${soles(totalCents)}) · Vuelto: ${soles(cashChange.changeCents)}.`);
      } else {
        toast.success(`Venta registrada (${soles(totalCents)}) y stock actualizado.`);
      }
      setCashReceived('');
      setSearchQuery('');
      onSaleCompleted?.();
      handleClose();
    } catch (err: any) {
      toast.error(err?.message || 'No pudimos registrar la venta rápida.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <AnimatePresence>
      {open && (
        <motion.div
          initial={reduced ? false : { opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={reduced ? undefined : { opacity: 0 }}
          transition={{ duration: 0.16 }}
          className="fixed inset-0 z-50 bg-black/55 flex items-end justify-center"
          onClick={handleClose}
        >
          <motion.div
            ref={sheetRef}
            role="dialog"
            aria-modal="true"
            aria-label="Venta rápida desde catálogo"
            initial={reduced ? false : { y: '100%' }}
            animate={{ y: 0 }}
            exit={reduced ? undefined : { y: '100%' }}
            transition={{ type: 'spring', stiffness: 400, damping: 34 }}
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-md max-h-[90dvh] overflow-y-auto bg-[#f9f9ff] rounded-t-3xl p-5 pb-7 space-y-3.5"
          >
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <span className="w-9 h-9 rounded-2xl bg-emerald-600 text-white flex items-center justify-center shrink-0">
                  <ShoppingCart size={18} />
                </span>
                <div>
                  <h3 className="text-base font-black text-[#0b2545] leading-tight">Venta rápida</h3>
                  <p className="text-[10.5px] text-[#4a5f7e]">Escanea código de barras o toca productos</p>
                </div>
              </div>
              <button
                type="button"
                aria-label="Cerrar venta rápida"
                onClick={handleClose}
                className="w-8 h-8 rounded-full bg-white border border-[#e1e8f8] flex items-center justify-center text-[#4a5f7e] cursor-pointer"
              >
                <X size={16} />
              </button>
            </div>

            {/* Lector código de barras */}
            <div className="flex gap-1.5">
              <div className="relative flex-1">
                <Barcode size={14} className="absolute left-3 top-1/2 -translate-y-1/2 text-[#4a5f7e]" />
                <input
                  value={barcodeInput}
                  onChange={(e) => setBarcodeInput(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') {
                      e.preventDefault();
                      void lookupBarcode(barcodeInput);
                    }
                  }}
                  placeholder="Código EAN-13 / barras…"
                  className="w-full h-10 pl-8 pr-3 rounded-xl bg-white border border-[#d3dcf2] text-xs font-mono font-bold"
                />
              </div>
              <button
                type="button"
                onClick={() => (scanning ? stopCamera() : void startBarcodeScanner())}
                className={`px-3 rounded-xl text-xs font-black inline-flex items-center gap-1 cursor-pointer ${
                  scanning ? 'bg-rose-600 text-white' : 'bg-[#00248b] text-white'
                }`}
              >
                <Camera size={14} /> {scanning ? 'Parar' : 'Escanear'}
              </button>
            </div>

            {scanning && (
              <div className="rounded-2xl overflow-hidden bg-black relative">
                <video ref={videoRef} playsInline muted className="w-full h-44 object-cover" />
                <div className="absolute inset-x-8 top-1/2 h-0.5 bg-emerald-400/90" />
              </div>
            )}

            {/* Buscador rápido + Productos del catálogo */}
            {products.length > 0 && (
              <div className="relative">
                <Search size={13} className="absolute left-3 top-1/2 -translate-y-1/2 text-[#4a5f7e]" />
                <input
                  type="search"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="Buscar producto por nombre o código…"
                  aria-label="Buscar producto en venta rápida"
                  className="w-full h-9 pl-8 pr-3 rounded-xl bg-white border border-[#d3dcf2] text-xs font-semibold outline-none focus:border-[#1a3bb0]"
                />
              </div>
            )}

            <div className="space-y-1.5 max-h-44 overflow-y-auto">
              {products.length === 0 ? (
                <div className="p-4 rounded-2xl bg-white border border-dashed border-[#c5cfe8] text-center text-xs text-[#4a5f7e]">
                  Agrega productos en Ventas → Catálogo para usar Venta rápida.
                </div>
              ) : filteredProducts.length === 0 ? (
                <div className="p-4 rounded-2xl bg-white border border-dashed border-[#c5cfe8] text-center text-xs text-[#4a5f7e]">
                  Ningún producto coincide con tu búsqueda.
                </div>
              ) : (
                filteredProducts.map((p) => {
                  const qty = cart[p.id] || 0;
                  return (
                    <div
                      key={p.id}
                      className="p-2.5 rounded-2xl bg-white border border-[#e1e8f8] flex items-center justify-between gap-2"
                    >
                      <div className="min-w-0">
                        <p className="text-xs font-black text-[#0b2545] truncate">{p.name}</p>
                        <p className="text-[10px] text-[#4a5f7e]">
                          {soles(p.price_cents)}
                          {p.stock !== null && p.stock !== undefined ? ` · Stock: ${p.stock}` : ''}
                        </p>
                      </div>
                      <div className="flex items-center gap-1 shrink-0">
                        {qty > 0 && (
                          <>
                            <button
                              type="button"
                              onClick={() => updateQty(p.id, -1)}
                              className="w-7 h-7 rounded-lg bg-[#eff3ff] text-[#00248b] flex items-center justify-center cursor-pointer"
                            >
                              <Minus size={12} />
                            </button>
                            <span className="w-5 text-center text-xs font-black">{qty}</span>
                          </>
                        )}
                        <button
                          type="button"
                          onClick={() => addProduct(p)}
                          className="w-7 h-7 rounded-lg bg-emerald-600 text-white flex items-center justify-center cursor-pointer"
                        >
                          <Plus size={12} />
                        </button>
                      </div>
                    </div>
                  );
                })
              )}
            </div>

            {/* Total y confirmación */}
            {cartEntries.length > 0 && (
              <div className="p-3.5 rounded-2xl bg-white border border-[#d3dcf2] space-y-2.5">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-bold text-[#4a5f7e]">Total a cobrar</span>
                  <span className="text-xl font-black text-[#00248b] tabular-nums">{soles(totalCents)}</span>
                </div>
                <div className="grid grid-cols-4 gap-1">
                  {([
                    ['CASH', 'Efectivo'],
                    ['YAPE', 'Yape'],
                    ['PLIN', 'Plin'],
                    ['BANK', 'Banco']
                  ] as const).map(([id, label]) => (
                    <button
                      key={id}
                      type="button"
                      onClick={() => setChannel(id)}
                      className={`py-1.5 rounded-xl text-[10.5px] font-black cursor-pointer ${
                        channel === id ? 'bg-[#00248b] text-white' : 'bg-[#eff3ff] text-[#4a5f7e]'
                      }`}
                    >
                      {label}
                    </button>
                  ))}
                </div>
                {channel === 'CASH' && (
                  <div className="p-2.5 rounded-xl bg-[#f7f9ff] border border-[#dce4f7] space-y-2">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-[10.5px] font-black text-[#4a5f7e]">Vuelto de efectivo</span>
                      {cashReceived.trim() !== '' && (
                        <button
                          type="button"
                          onClick={() => setCashReceived('')}
                          className="text-[10px] font-bold text-[#1a3bb0] cursor-pointer"
                        >
                          Limpiar
                        </button>
                      )}
                    </div>
                    <div className="flex flex-wrap gap-1">
                      <button
                        type="button"
                        onClick={() => setCashReceived((totalCents / 100).toFixed(2))}
                        className="px-2 py-1 rounded-lg bg-white border border-[#c5cfe8] text-[10.5px] font-black text-[#0b2545] cursor-pointer"
                      >
                        Exacto
                      </button>
                      {cashBillSuggestions(totalCents).map((billCents) => (
                        <button
                          key={billCents}
                          type="button"
                          onClick={() => setCashReceived((billCents / 100).toFixed(2))}
                          className="px-2 py-1 rounded-lg bg-white border border-[#c5cfe8] text-[10.5px] font-black text-[#00248b] cursor-pointer"
                        >
                          S/ {billCents / 100}
                        </button>
                      ))}
                    </div>
                    <input
                      type="number"
                      step="0.10"
                      min="0"
                      value={cashReceived}
                      onChange={(e) => setCashReceived(e.target.value)}
                      placeholder="Monto recibido (S/)"
                      aria-label="Monto recibido en efectivo"
                      className="w-full h-9 px-3 rounded-xl bg-white border border-[#c5cfe8] text-xs font-black tabular-nums outline-none focus:border-[#1a3bb0]"
                    />
                    {cashChange.status === 'CHANGE' && (
                      <div className="px-2.5 py-1.5 rounded-lg bg-emerald-100 text-emerald-900 text-xs font-black flex items-center justify-between">
                        <span>Vuelto a entregar:</span>
                        <span className="tabular-nums">{soles(cashChange.changeCents)}</span>
                      </div>
                    )}
                    {cashChange.status === 'EXACT' && (
                      <div className="px-2.5 py-1.5 rounded-lg bg-emerald-100 text-emerald-900 text-xs font-black">
                        Pago exacto · Sin vuelto
                      </div>
                    )}
                    {cashChange.status === 'SHORT' && (
                      <div className="px-2.5 py-1.5 rounded-lg bg-amber-100 text-amber-900 text-xs font-black flex items-center justify-between">
                        <span>Falta:</span>
                        <span className="tabular-nums">{soles(cashChange.missingCents)}</span>
                      </div>
                    )}
                  </div>
                )}
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => void handleCheckout()}
                  className="w-full h-11 rounded-2xl bg-emerald-600 text-white text-xs font-black inline-flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-60"
                >
                  <CheckCircle2 size={15} /> {busy ? 'Registrando…' : `Cobrar ${soles(totalCents)}`}
                </button>
              </div>
            )}
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  );
};
