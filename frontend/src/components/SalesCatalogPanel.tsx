import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Camera, Download, FileSpreadsheet, Minus, Package, Pencil, Plus, Search, Trash2, Upload, X } from 'lucide-react';
import { api } from '../api/client';
import { v2Api } from '../api/v2';
import { CATALOG_CSV_TEMPLATE, parseCatalogCsv, serializeCatalogCsv } from '../lib/catalogCsv';
import { hapticLight, hapticSuccess } from '../lib/haptics';
import { exportOrShareTextFile } from '../plugins/kuotaFiles';
import { useToast } from './toast-context';

export interface CatalogItem {
  id: string;
  name: string;
  price_cents: number;
  barcode?: string | null;
  stock?: number | null;
}

interface SalesCatalogPanelProps {
  catalog: CatalogItem[];
  onCatalogChange: React.Dispatch<React.SetStateAction<CatalogItem[]>>;
}

const soles = (cents: number) =>
  `S/ ${(cents / 100).toLocaleString('es-PE', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

/**
 * V5 + v4.2 · Mi catálogo modular:
 *  - CRUD de productos con código de barras EAN-13 y alertas de stock bajo (<= 3).
 *  - Escáner de código de barras con cámara directo en alta y edición.
 *  - Importación masiva desde archivo CSV / Excel (hasta 50 productos en 1 toque).
 */
export const SalesCatalogPanel: React.FC<SalesCatalogPanelProps> = ({ catalog, onCatalogChange }) => {
  const toast = useToast();
  const [newProdName, setNewProdName] = useState('');
  const [newProdPrice, setNewProdPrice] = useState('');
  const [newProdBarcode, setNewProdBarcode] = useState('');
  const [newProdStock, setNewProdStock] = useState('');
  const [savingProd, setSavingProd] = useState(false);

  const [editingProdId, setEditingProdId] = useState<string | null>(null);
  const [editProdName, setEditProdName] = useState('');
  const [editProdPrice, setEditProdPrice] = useState('');
  const [editProdBarcode, setEditProdBarcode] = useState('');
  const [editProdStock, setEditProdStock] = useState('');

  // v4.2 · Escáner de cámara para llenar código de barras en alta o edición
  const [scanTarget, setScanTarget] = useState<'new' | 'edit' | null>(null);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);

  // v4.2 · Importación masiva CSV / Excel
  const [csvOpen, setCsvOpen] = useState(false);
  const [csvText, setCsvText] = useState('');
  const [importingCsv, setImportingCsv] = useState(false);

  // v4.3 · Búsqueda instantánea, filtro de stock bajo (<= 3) y exportación CSV
  const [searchQuery, setSearchQuery] = useState('');
  const [onlyLowStock, setOnlyLowStock] = useState(false);
  const [adjustingStockId, setAdjustingStockId] = useState<string | null>(null);

  const stopScanner = useCallback(() => {
    setScanTarget(null);
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((t) => t.stop());
      streamRef.current = null;
    }
  }, []);

  useEffect(() => () => stopScanner(), [stopScanner]);

  const startScanner = async (target: 'new' | 'edit') => {
    const DetectorCtor = (window as any).BarcodeDetector;
    if (!DetectorCtor || !navigator.mediaDevices?.getUserMedia) {
      toast.info('Escáner de cámara disponible en Android Chrome/WebView. Puedes escribir el código manualmente.');
      return;
    }
    stopScanner();
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment' } });
      streamRef.current = stream;
      setScanTarget(target);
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
              const code = String(codes[0].rawValue).replace(/[^A-Za-z0-9_-]/g, '').slice(0, 32);
              hapticSuccess();
              if (target === 'new') setNewProdBarcode(code);
              else setEditProdBarcode(code);
              toast.success(`Código escaneado: ${code}`);
              stopScanner();
              return;
            }
          } catch {
            /* continuar lectura */
          }
          if (streamRef.current) window.setTimeout(() => void tick(), 320);
        };
        void tick();
      }, 120);
    } catch {
      toast.error('No pudimos abrir la cámara. Verifica el permiso de cámara.');
      stopScanner();
    }
  };

  const handleAdd = async (e: React.FormEvent) => {
    e.preventDefault();
    const price = parseFloat(newProdPrice);
    if (newProdName.trim().length < 2 || !Number.isFinite(price) || price <= 0) {
      toast.error('Escribe nombre y precio válido.');
      return;
    }
    setSavingProd(true);
    try {
      await api.addProduct({
        name: newProdName.trim(),
        price_cents: Math.round(price * 100),
        barcode: newProdBarcode.trim() || null,
        stock: newProdStock.trim() !== '' ? Math.max(0, Math.floor(Number(newProdStock) || 0)) : null
      });
      setNewProdName('');
      setNewProdPrice('');
      setNewProdBarcode('');
      setNewProdStock('');
      const refreshed: any = await api.getProducts();
      onCatalogChange(Array.isArray(refreshed) ? refreshed : refreshed?.products ?? []);
      toast.success('Producto agregado a Mi catálogo.');
    } catch (err: any) {
      toast.error(err?.message || 'No pudimos guardar el producto.');
    } finally {
      setSavingProd(false);
    }
  };

  const handleDelete = async (id: string) => {
    try {
      await v2Api.deleteProduct(id);
      onCatalogChange((prev) => prev.filter((p) => p.id !== id));
      if (editingProdId === id) setEditingProdId(null);
      toast.info('Producto quitado del catálogo.');
    } catch {
      toast.error('No pudimos eliminar el producto.');
    }
  };

  const startEdit = (p: CatalogItem) => {
    setEditingProdId(p.id);
    setEditProdName(p.name);
    setEditProdPrice((Number(p.price_cents || 0) / 100).toFixed(2));
    setEditProdBarcode(p.barcode || '');
    setEditProdStock(p.stock !== null && p.stock !== undefined ? String(p.stock) : '');
  };

  const handleSaveEdit = async (id: string) => {
    const price = parseFloat(editProdPrice);
    if (editProdName.trim().length < 2 || !Number.isFinite(price) || price <= 0) {
      toast.error('Escribe nombre y precio válido.');
      return;
    }
    setSavingProd(true);
    try {
      const updated: any = await v2Api.updateProduct(id, {
        name: editProdName.trim(),
        price_cents: Math.round(price * 100),
        barcode: editProdBarcode.trim() || null,
        stock: editProdStock.trim() !== '' ? Math.max(0, Math.floor(Number(editProdStock) || 0)) : null
      });
      onCatalogChange((prev) =>
        prev.map((p) =>
          p.id === id
            ? {
                ...p,
                name: updated.name ?? editProdName.trim(),
                price_cents: updated.price_cents ?? Math.round(price * 100),
                barcode: updated.barcode ?? (editProdBarcode.trim() || null),
                stock: updated.stock !== undefined ? updated.stock : p.stock
              }
            : p
        )
      );
      setEditingProdId(null);
      toast.success('Producto actualizado.');
    } catch (err: any) {
      toast.error(err?.message || 'No pudimos actualizar el producto.');
    } finally {
      setSavingProd(false);
    }
  };

  const handleQuickStockDelta = async (p: CatalogItem, delta: number) => {
    if (adjustingStockId === p.id || p.stock === null || p.stock === undefined) return;
    const prevStock = Number(p.stock);
    const nextStock = Math.max(0, prevStock + delta);
    if (nextStock === prevStock) return;
    hapticLight();
    setAdjustingStockId(p.id);
    onCatalogChange((prev) => prev.map((x) => (x.id === p.id ? { ...x, stock: nextStock } : x)));
    try {
      await v2Api.updateProduct(p.id, {
        name: p.name,
        price_cents: p.price_cents,
        barcode: p.barcode ?? null,
        stock: nextStock
      });
    } catch {
      onCatalogChange((prev) => prev.map((x) => (x.id === p.id ? { ...x, stock: prevStock } : x)));
      toast.error('No pudimos actualizar el stock.');
    } finally {
      setAdjustingStockId(null);
    }
  };

  const parsedCsv = csvText.trim() ? parseCatalogCsv(csvText) : { items: [], errors: [] };

  const handleDownloadCsvTemplate = async () => {
    try {
      await exportOrShareTextFile({
        filename: 'plantilla-catalogo-kuota.csv',
        content: CATALOG_CSV_TEMPLATE,
        mimeType: 'text/csv',
        title: 'Plantilla CSV de catálogo Kuota'
      });
      toast.success('Plantilla CSV descargada.');
    } catch {
      toast.error('No pudimos exportar la plantilla CSV.');
    }
  };

  const handleCsvFileSelected = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      setCsvText(String(reader.result || ''));
      hapticLight();
    };
    reader.readAsText(file, 'UTF-8');
    e.target.value = '';
  };

  const handleRunCsvImport = async () => {
    if (parsedCsv.items.length === 0) {
      toast.error('No hay filas válidas para importar.');
      return;
    }
    setImportingCsv(true);
    try {
      const res = await v2Api.bulkImportProducts(parsedCsv.items);
      onCatalogChange(Array.isArray(res.products) ? res.products : catalog);
      hapticSuccess();
      toast.success(
        `Importación lista: ${res.created} creados, ${res.updated} actualizados${res.skipped ? `, ${res.skipped} omitidos` : ''}.`
      );
      setCsvText('');
      setCsvOpen(false);
    } catch (err: any) {
      toast.error(err?.message || 'No pudimos importar el CSV.');
    } finally {
      setImportingCsv(false);
    }
  };

  const lowStockCount = catalog.filter((p) => p.stock !== null && p.stock !== undefined && Number(p.stock) <= 3).length;
  const qNorm = searchQuery.trim().toLowerCase();
  const filteredCatalog = catalog.filter((p) => {
    if (onlyLowStock && !(p.stock !== null && p.stock !== undefined && Number(p.stock) <= 3)) return false;
    if (!qNorm) return true;
    return p.name.toLowerCase().includes(qNorm) || String(p.barcode || '').toLowerCase().includes(qNorm);
  });

  const handleExportCatalogCsv = async () => {
    if (catalog.length === 0) {
      toast.info('Agrega productos antes de exportar.');
      return;
    }
    try {
      await exportOrShareTextFile({
        filename: 'mi-catalogo-kuota.csv',
        content: serializeCatalogCsv(catalog),
        mimeType: 'text/csv',
        title: 'Exportar Mi catálogo CSV'
      });
      toast.success(`Catálogo exportado (${catalog.length} productos).`);
    } catch {
      toast.error('No pudimos exportar el catálogo.');
    }
  };

  return (
    <div className="space-y-3">
      <div className="p-3 rounded-2xl bg-[#eff3ff] text-xs text-[#0b2545] flex items-center justify-between gap-2">
        <div className="flex items-center gap-2 min-w-0">
          <Package size={16} className="text-[#1a3bb0] shrink-0" />
          <span className="truncate">Alimenta Agente, Tienda y POS ({catalog.length}/50 ítems).</span>
        </div>
        <button
          type="button"
          onClick={() => setCsvOpen((v) => !v)}
          className="px-2.5 py-1 rounded-xl bg-white border border-[#c5cfe8] text-[#00248b] text-[10.5px] font-black inline-flex items-center gap-1 shrink-0 cursor-pointer"
        >
          <FileSpreadsheet size={12} /> {csvOpen ? 'Ocultar CSV' : 'Importar CSV'}
        </button>
      </div>

      {/* v4.2 · Visor de cámara para escaneo rápido de código de barras */}
      {scanTarget && (
        <div className="p-3 rounded-2xl bg-[#091124] text-white space-y-2 border border-[#1a3bb0]">
          <div className="flex items-center justify-between text-xs font-bold">
            <span>Apunta al código de barras ({scanTarget === 'new' ? 'nuevo producto' : 'editando'})</span>
            <button
              type="button"
              onClick={stopScanner}
              aria-label="Cerrar cámara"
              className="w-7 h-7 rounded-full bg-white/15 flex items-center justify-center cursor-pointer"
            >
              <X size={14} />
            </button>
          </div>
          <video ref={videoRef} playsInline muted className="w-full h-40 object-cover rounded-xl bg-black" />
        </div>
      )}

      {/* v4.2 · Importación masiva desde CSV / Excel */}
      {csvOpen && (
        <div className="p-3.5 bg-white rounded-2xl border border-[#c5cfe8] space-y-2.5">
          <div className="flex items-center justify-between gap-2">
            <div>
              <p className="text-xs font-black text-[#0b2545]">Importación masiva CSV / Excel</p>
              <p className="text-[10px] text-[#4a5f7e]">Columnas: nombre, precio, stock (opc.), código_barras (opc.)</p>
            </div>
            <button
              type="button"
              onClick={() => void handleDownloadCsvTemplate()}
              className="px-2.5 py-1 rounded-xl bg-[#eff3ff] text-[#00248b] text-[10px] font-black inline-flex items-center gap-1 shrink-0 cursor-pointer"
            >
              <Download size={11} /> Plantilla
            </button>
          </div>

          <label className="w-full py-2 px-3 rounded-xl border border-dashed border-[#1a3bb0] bg-[#f7f9ff] text-[#1a3bb0] text-[11px] font-black flex items-center justify-center gap-1.5 cursor-pointer">
            <Upload size={13} /> Elegir archivo .CSV del celular
            <input type="file" accept=".csv,.txt,text/csv" onChange={handleCsvFileSelected} className="hidden" />
          </label>

          <textarea
            rows={4}
            value={csvText}
            onChange={(e) => setCsvText(e.target.value)}
            placeholder={'Pega filas aquí, ej:\nInca Kola 1.5L, 6.50, 20, 7750182001234\nGalleta Soda, 1.50, 50'}
            className="w-full p-2.5 rounded-xl border border-[#c5cfe8] text-[11px] font-mono outline-none focus:border-[#1a3bb0]"
          />

          {csvText.trim() && (
            <div className="text-[11px] flex items-center justify-between gap-2">
              <span className="font-bold text-emerald-700">{parsedCsv.items.length} productos listos</span>
              {parsedCsv.errors.length > 0 && (
                <span className="font-bold text-amber-700">{parsedCsv.errors.length} fila(s) con error</span>
              )}
            </div>
          )}

          <button
            type="button"
            disabled={importingCsv || parsedCsv.items.length === 0}
            onClick={() => void handleRunCsvImport()}
            className="w-full py-2.5 rounded-xl bg-emerald-600 text-white text-xs font-black cursor-pointer disabled:opacity-50"
          >
            {importingCsv ? 'Importando…' : `Importar ${parsedCsv.items.length} producto(s)`}
          </button>
        </div>
      )}

      <form onSubmit={handleAdd} className="p-3.5 bg-white rounded-2xl border border-[#e1e8f8] space-y-2.5">
        <div className="grid grid-cols-3 gap-2">
          <input
            type="text"
            value={newProdName}
            onChange={(e) => setNewProdName(e.target.value)}
            placeholder="Producto (ej. Polo Pima)"
            className="col-span-2 px-3 py-2 rounded-xl border border-[#c5cfe8] text-xs font-semibold outline-none focus:border-[#1a3bb0]"
          />
          <input
            type="number"
            step="0.01"
            min="0.50"
            value={newProdPrice}
            onChange={(e) => setNewProdPrice(e.target.value)}
            placeholder="S/ 0.00"
            className="px-3 py-2 rounded-xl border border-[#c5cfe8] text-xs font-bold outline-none focus:border-[#1a3bb0]"
          />
        </div>
        <div className="grid grid-cols-3 gap-2">
          <div className="col-span-2 flex gap-1.5">
            <input
              type="text"
              value={newProdBarcode}
              onChange={(e) => setNewProdBarcode(e.target.value)}
              placeholder="Código barras (opc.)"
              className="flex-1 min-w-0 px-3 py-2 rounded-xl border border-[#c5cfe8] text-xs font-mono outline-none focus:border-[#1a3bb0]"
            />
            <button
              type="button"
              onClick={() => void startScanner('new')}
              aria-label="Escanear código de barras"
              title="Escanear con cámara"
              className="px-2.5 rounded-xl bg-[#eff3ff] text-[#00248b] border border-[#c5cfe8] flex items-center justify-center shrink-0 cursor-pointer"
            >
              <Camera size={15} />
            </button>
          </div>
          <input
            type="number"
            min="0"
            value={newProdStock}
            onChange={(e) => setNewProdStock(e.target.value)}
            placeholder="Stock"
            className="px-3 py-2 rounded-xl border border-[#c5cfe8] text-xs font-bold outline-none focus:border-[#1a3bb0]"
          />
        </div>
        <button
          type="submit"
          disabled={savingProd}
          className="w-full py-2.5 rounded-xl bg-[#1a3bb0] text-white text-xs font-black flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-60"
        >
          <Plus size={14} /> Agregar a Mi catálogo
        </button>
      </form>

      <div className="bg-white rounded-2xl border border-[#e1e8f8] overflow-hidden">
        <div className="p-2.5 bg-[#f7f9ff] border-b border-[#e1e8f8] flex flex-wrap items-center gap-1.5">
          <div className="relative flex-1 min-w-[140px]">
            <Search size={13} className="absolute left-2.5 top-1/2 -translate-y-1/2 text-[#4a5f7e]" />
            <input
              type="search"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Buscar producto o código…"
              className="w-full pl-7 pr-2.5 py-1.5 rounded-xl bg-white border border-[#c5cfe8] text-[11px] font-semibold outline-none focus:border-[#1a3bb0]"
            />
          </div>
          <button
            type="button"
            onClick={() => setOnlyLowStock((v) => !v)}
            className={`px-2.5 py-1.5 rounded-xl text-[10.5px] font-black border cursor-pointer transition ${
              onlyLowStock ? 'bg-amber-100 border-amber-300 text-amber-900' : 'bg-white border-[#c5cfe8] text-[#4a5f7e]'
            }`}
          >
            Stock bajo ({lowStockCount})
          </button>
          <button
            type="button"
            onClick={() => void handleExportCatalogCsv()}
            className="px-2.5 py-1.5 rounded-xl bg-white border border-[#c5cfe8] text-[#00248b] text-[10.5px] font-black inline-flex items-center gap-1 cursor-pointer"
          >
            <Download size={11} /> CSV
          </button>
        </div>

        <div className="grid grid-cols-12 px-3.5 py-2 bg-[#f7f9ff] border-b border-[#e1e8f8] text-[10px] font-black uppercase text-[#4a5f7e]">
          <span className="col-span-6">Producto</span>
          <span className="col-span-4 text-right">Precio</span>
          <span className="col-span-2 text-right">Editar</span>
        </div>
        {filteredCatalog.length === 0 ? (
          <p className="p-5 text-center text-xs text-[#4a5f7e]">
            {catalog.length === 0
              ? 'Aún no tienes productos en tu catálogo.'
              : 'Ningún producto coincide con ese filtro.'}
          </p>
        ) : (
          filteredCatalog.map((p) =>
            editingProdId === p.id ? (
              <div key={p.id} className="p-2.5 border-b last:border-b-0 border-[#f0f4ff] bg-[#f7f9ff] space-y-2">
                <div className="grid grid-cols-3 gap-2">
                  <input
                    type="text"
                    value={editProdName}
                    onChange={(e) => setEditProdName(e.target.value)}
                    aria-label="Nombre del producto"
                    className="col-span-2 px-2.5 py-1.5 rounded-xl bg-white border border-[#1a3bb0] text-xs font-bold outline-none"
                  />
                  <input
                    type="number"
                    step="0.01"
                    min="0.50"
                    value={editProdPrice}
                    onChange={(e) => setEditProdPrice(e.target.value)}
                    aria-label="Precio en soles"
                    className="px-2.5 py-1.5 rounded-xl bg-white border border-[#1a3bb0] text-xs font-black outline-none"
                  />
                </div>
                <div className="grid grid-cols-3 gap-2">
                  <div className="col-span-2 flex gap-1.5">
                    <input
                      type="text"
                      value={editProdBarcode}
                      onChange={(e) => setEditProdBarcode(e.target.value)}
                      placeholder="Código barras"
                      className="flex-1 min-w-0 px-2.5 py-1.5 rounded-xl bg-white border border-[#c5cfe8] text-xs font-mono outline-none"
                    />
                    <button
                      type="button"
                      onClick={() => void startScanner('edit')}
                      aria-label="Escanear código de barras para editar"
                      className="px-2 rounded-xl bg-white border border-[#c5cfe8] text-[#00248b] flex items-center justify-center shrink-0 cursor-pointer"
                    >
                      <Camera size={14} />
                    </button>
                  </div>
                  <input
                    type="number"
                    min="0"
                    value={editProdStock}
                    onChange={(e) => setEditProdStock(e.target.value)}
                    placeholder="Stock"
                    className="px-2.5 py-1.5 rounded-xl bg-white border border-[#c5cfe8] text-xs font-bold outline-none"
                  />
                </div>
                <div className="flex justify-end gap-1.5">
                  <button
                    type="button"
                    onClick={() => setEditingProdId(null)}
                    className="px-3 py-1 rounded-lg bg-white border border-[#d3dcf2] text-[11px] font-bold text-[#4a5f7e] cursor-pointer"
                  >
                    Cancelar
                  </button>
                  <button
                    type="button"
                    disabled={savingProd}
                    onClick={() => void handleSaveEdit(p.id)}
                    className="px-3 py-1 rounded-lg bg-[#1a3bb0] text-white text-[11px] font-black cursor-pointer disabled:opacity-60"
                  >
                    Guardar
                  </button>
                </div>
              </div>
            ) : (
              <div key={p.id} className="grid grid-cols-12 items-center px-3.5 py-2.5 border-b last:border-b-0 border-[#f0f4ff] text-xs">
                <div className="col-span-6 min-w-0 pr-1">
                  <p className="font-bold text-[#0b2545] truncate">{p.name}</p>
                  {(p.stock !== null && p.stock !== undefined) || p.barcode ? (
                    <div className="flex items-center gap-1.5 mt-0.5 flex-wrap">
                      {p.stock !== null && p.stock !== undefined && (
                        <div className="inline-flex items-center gap-1">
                          <button
                            type="button"
                            disabled={adjustingStockId === p.id || Number(p.stock) <= 0}
                            onClick={() => void handleQuickStockDelta(p, -1)}
                            aria-label={`Restar 1 al stock de ${p.name}`}
                            className="w-5 h-5 rounded-full bg-slate-100 border border-[#d3dcf2] text-[#0b2545] flex items-center justify-center cursor-pointer disabled:opacity-40"
                          >
                            <Minus size={10} />
                          </button>
                          <span
                            className={`text-[9.5px] font-black px-1.5 py-0.5 rounded-full tabular-nums ${
                              Number(p.stock) <= 3 ? 'bg-amber-100 text-amber-800' : 'bg-slate-100 text-slate-600'
                            }`}
                          >
                            Stock: {p.stock}
                          </span>
                          <button
                            type="button"
                            disabled={adjustingStockId === p.id}
                            onClick={() => void handleQuickStockDelta(p, 1)}
                            aria-label={`Sumar 1 al stock de ${p.name}`}
                            className="w-5 h-5 rounded-full bg-[#eff3ff] border border-[#c5cfe8] text-[#00248b] flex items-center justify-center cursor-pointer disabled:opacity-40"
                          >
                            <Plus size={10} />
                          </button>
                        </div>
                      )}
                      {p.barcode && <span className="text-[9.5px] font-mono text-[#4a5f7e]">{p.barcode}</span>}
                    </div>
                  ) : null}
                </div>
                <span className="col-span-4 text-right font-black text-[#1a3bb0] tabular-nums">{soles(p.price_cents)}</span>
                <div className="col-span-2 flex justify-end items-center gap-2">
                  <button
                    type="button"
                    onClick={() => startEdit(p)}
                    aria-label={`Editar ${p.name}`}
                    className="text-[#1a3bb0] hover:text-[#00248b] cursor-pointer"
                  >
                    <Pencil size={13} />
                  </button>
                  <button
                    type="button"
                    onClick={() => void handleDelete(p.id)}
                    aria-label={`Eliminar ${p.name}`}
                    className="text-red-500 hover:text-red-700 cursor-pointer"
                  >
                    <Trash2 size={13} />
                  </button>
                </div>
              </div>
            )
          )
        )}
      </div>
    </div>
  );
};
