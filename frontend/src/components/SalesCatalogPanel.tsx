import React, { useState } from 'react';
import { Package, Pencil, Plus, Trash2 } from 'lucide-react';
import { api } from '../api/client';
import { v2Api } from '../api/v2';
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
 * V5 + v4.0 · Mi catálogo modular (extraído de SalesScreen.tsx en v4.1):
 * CRUD de productos con código de barras EAN-13 y alertas visuales de stock bajo (<= 3).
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

  return (
    <div className="space-y-3">
      <div className="p-3 rounded-2xl bg-[#eff3ff] text-xs text-[#0b2545] flex items-center gap-2">
        <Package size={16} className="text-[#1a3bb0] shrink-0" />
        <span>Alimenta a tu Agente WhatsApp, Tienda y Venta rápida ({catalog.length}/50 ítems).</span>
      </div>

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
          <input
            type="text"
            value={newProdBarcode}
            onChange={(e) => setNewProdBarcode(e.target.value)}
            placeholder="Código barras (opc.)"
            className="col-span-2 px-3 py-2 rounded-xl border border-[#c5cfe8] text-xs font-mono outline-none focus:border-[#1a3bb0]"
          />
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
        <div className="grid grid-cols-12 px-3.5 py-2 bg-[#f7f9ff] border-b border-[#e1e8f8] text-[10px] font-black uppercase text-[#4a5f7e]">
          <span className="col-span-6">Producto</span>
          <span className="col-span-4 text-right">Precio</span>
          <span className="col-span-2 text-right">Editar</span>
        </div>
        {catalog.length === 0 ? (
          <p className="p-5 text-center text-xs text-[#4a5f7e]">Aún no tienes productos en tu catálogo.</p>
        ) : (
          catalog.map((p) =>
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
                  <input
                    type="text"
                    value={editProdBarcode}
                    onChange={(e) => setEditProdBarcode(e.target.value)}
                    placeholder="Código barras"
                    className="col-span-2 px-2.5 py-1.5 rounded-xl bg-white border border-[#c5cfe8] text-xs font-mono outline-none"
                  />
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
                        <span
                          className={`text-[9.5px] font-black px-1.5 py-0.5 rounded-full ${
                            Number(p.stock) <= 3 ? 'bg-amber-100 text-amber-800' : 'bg-slate-100 text-slate-600'
                          }`}
                        >
                          Stock: {p.stock}
                        </span>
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
