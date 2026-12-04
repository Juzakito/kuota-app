// O1 Pedidos · O2 Detalle de pedido (Aceptar/Rechazar/En camino/Código de entrega) · O3 Devoluciones y disputas.
// Montado dentro de Ventas → chip «Pedidos» (ACTPRD §8) y accesible desde Mi tienda (T6).
import React, { useCallback, useEffect, useState } from 'react';
import { v3Api, type OrderRefund, type StoreOrder } from '../../api/v3';
import { useToast } from '../../components/toast-context';
import { useMerchantSync } from '../../lib/merchantSync';
import {
  AlertTriangle,
  Bot,
  CheckCircle2,
  FileText,
  Globe,
  KeyRound,
  MessageCircle,
  Package,
  RefreshCw,
  RotateCcw,
  Truck,
  X,
  XCircle
} from 'lucide-react';

const soles = (cents: number) =>
  `S/ ${(Number(cents || 0) / 100).toLocaleString('es-PE', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

const STATUS_META: Record<string, { label: string; cls: string }> = {
  PENDING: { label: 'Por pagar', cls: 'bg-amber-100 text-amber-900' },
  PENDING_PAYMENT: { label: 'Por pagar', cls: 'bg-amber-100 text-amber-900' },
  PAID: { label: 'Pagado · aceptar', cls: 'bg-emerald-100 text-emerald-800' },
  ACCEPTED: { label: 'Aceptado', cls: 'bg-blue-100 text-blue-800' },
  SHIPPED: { label: 'En camino / Listo', cls: 'bg-indigo-100 text-indigo-800' },
  DELIVERED: { label: 'Entregado', cls: 'bg-emerald-50 text-emerald-700' },
  FULFILLED: { label: 'Entregado', cls: 'bg-emerald-50 text-emerald-700' },
  REJECTED: { label: 'Rechazado', cls: 'bg-red-100 text-red-700' },
  CANCELLED: { label: 'Cancelado', cls: 'bg-slate-200 text-slate-600' },
  REFUNDED: { label: 'Devuelto', cls: 'bg-purple-100 text-purple-800' }
};

function channelBadge(order: StoreOrder) {
  switch (order.channel) {
    case 'EXTERNAL_AGENT':
      return { label: `Agente externo${order.agent_name ? ` · ${order.agent_name}` : ''}`, Icon: Bot, cls: 'bg-violet-100 text-violet-800' };
    case 'KUOTA_AGENT':
    case 'BUYER_AGENT':
      return { label: 'Agente Kuota', Icon: Bot, cls: 'bg-blue-100 text-blue-800' };
    case 'WHATSAPP':
    case 'WHATSAPP_CATALOG':
      return { label: 'WhatsApp', Icon: MessageCircle, cls: 'bg-emerald-100 text-emerald-800' };
    default:
      return { label: 'Tienda web', Icon: Globe, cls: 'bg-slate-100 text-slate-700' };
  }
}

export const StoreOrdersPanel: React.FC = () => {
  const toast = useToast();
  const [orders, setOrders] = useState<StoreOrder[]>([]);
  const [refunds, setRefunds] = useState<OrderRefund[]>([]);
  const [loading, setLoading] = useState(true);
  const [filter, setFilter] = useState<string>('ALL');
  const [selected, setSelected] = useState<StoreOrder | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);

  // O2 inputs
  const [deliveryCodeInput, setDeliveryCodeInput] = useState('');
  const [rejectReason, setRejectReason] = useState('');
  const [showRejectBox, setShowRejectBox] = useState(false);

  // O3 inputs (constancia de devolución por Yape/transferencia -> Nota de Crédito)
  const [proofRef, setProofRef] = useState('');
  const [proofChannel, setProofChannel] = useState<'YAPE' | 'TRANSFER'>('YAPE');
  const [refundReply, setRefundReply] = useState('');

  const fetchOrders = useCallback(() => {
    return v3Api
      .getMyStoreOrders()
      .then((res) => {
        setOrders(res.items || []);
        setRefunds(res.refunds || []);
        setSelected((prev) => (prev ? (res.items || []).find((o) => o.id === prev.id) || null : null));
      })
      .catch(() => toast.error('No pudimos cargar tus pedidos.'))
      .finally(() => setLoading(false));
  }, [toast]);

  const load = useCallback(() => {
    setLoading(true);
    void fetchOrders();
  }, [fetchOrders]);

  useEffect(() => {
    void fetchOrders();
  }, [fetchOrders]);

  useMerchantSync(['orders', 'refunds'], () => {
    void fetchOrders();
  });

  const act = async (id: string, fn: () => Promise<any>, okMsg: string) => {
    setBusyId(id);
    try {
      await fn();
      toast.success(okMsg);
      setDeliveryCodeInput('');
      setRejectReason('');
      setShowRejectBox(false);
      setProofRef('');
      setRefundReply('');
      load();
    } catch (e: any) {
      toast.error(e?.message || 'No pudimos actualizar el pedido.');
    } finally {
      setBusyId(null);
    }
  };

  const pendingRefundsCount = refunds.filter((r) => ['REQUESTED', 'APPROVED_AWAITING_PROOF', 'DISPUTED'].includes(r.status)).length;
  const filteredOrders = orders.filter((o) => {
    if (filter === 'ALL') return true;
    if (filter === 'PENDING_PAYMENT') return o.status === 'PENDING_PAYMENT' || o.status === 'PENDING';
    if (filter === 'DELIVERED') return o.status === 'DELIVERED' || o.status === 'FULFILLED';
    return o.status === filter;
  });

  return (
    <div className="space-y-3">
      {/* O1 · Filtros por estado + chip O3 Devoluciones */}
      <div className="flex items-center justify-between gap-2">
        <div className="flex gap-1.5 overflow-x-auto pb-1">
          {[
            { id: 'ALL', label: `Todos (${orders.length})` },
            { id: 'PAID', label: `Pagados (${orders.filter((o) => o.status === 'PAID').length})` },
            { id: 'ACCEPTED', label: 'Aceptados' },
            { id: 'SHIPPED', label: 'En camino' },
            { id: 'DELIVERED', label: 'Entregados' },
            { id: 'PENDING_PAYMENT', label: 'Por pagar' },
            { id: 'REFUNDS', label: `Devoluciones${pendingRefundsCount ? ` (${pendingRefundsCount})` : ''}` }
          ].map((c) => (
            <button
              key={c.id}
              type="button"
              onClick={() => setFilter(c.id)}
              className={`px-3 py-1.5 rounded-full text-[11px] font-black whitespace-nowrap cursor-pointer border ${
                filter === c.id ? 'bg-[#00248b] text-white border-[#00248b]' : 'bg-white text-[#4a5f7e] border-[#dbe3f6]'
              }`}
            >
              {c.label}
            </button>
          ))}
        </div>
        <button
          type="button"
          onClick={load}
          aria-label="Actualizar pedidos"
          className="p-2 rounded-xl bg-white border border-[#dbe3f6] text-[#1a3bb0] shrink-0 cursor-pointer"
        >
          <RefreshCw size={14} className={loading ? 'animate-spin' : ''} />
        </button>
      </div>

      {/* O3 · Vista Devoluciones y disputas */}
      {filter === 'REFUNDS' ? (
        <div className="space-y-2.5">
          {refunds.length === 0 ? (
            <div className="p-6 bg-white rounded-3xl border border-[#e1e8f8] text-center text-xs text-[#4a5f7e]">
              No tienes devoluciones ni disputas abiertas.
            </div>
          ) : (
            refunds.map((rf) => (
              <div key={rf.id} className="p-4 bg-white rounded-3xl border border-[#e1e8f8] space-y-2.5">
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <p className="text-xs font-black text-[#0b2545]">
                      Pedido {rf.order_id} · {soles(rf.amount_cents)}
                    </p>
                    <p className="text-[11px] text-[#4a5f7e] mt-0.5">{rf.reason}</p>
                    {rf.evidence_photo_url && (
                      <a href={rf.evidence_photo_url} target="_blank" rel="noopener noreferrer" className="text-[11px] font-bold text-[#1a3bb0] underline">
                        Ver foto de evidencia
                      </a>
                    )}
                  </div>
                  <span
                    className={`px-2.5 py-0.5 rounded-full text-[10px] font-black ${
                      rf.status === 'COMPLETED'
                        ? 'bg-emerald-100 text-emerald-800'
                        : rf.status === 'REJECTED'
                          ? 'bg-slate-200 text-slate-700'
                          : 'bg-amber-100 text-amber-900'
                    }`}
                  >
                    {rf.status === 'COMPLETED' ? 'Devuelto' : rf.status === 'REJECTED' ? 'Rechazado' : rf.status === 'DISPUTED' ? 'Disputa 360 Pay' : 'Pendiente'}
                  </span>
                </div>

                {rf.credit_note_number && (
                  <p className="text-[11px] font-bold text-emerald-700">
                    Nota de crédito emitida: {rf.credit_note_number} · Constancia {rf.proof_channel}: {rf.proof_ref}
                  </p>
                )}

                {['REQUESTED', 'APPROVED_AWAITING_PROOF', 'DISPUTED'].includes(rf.status) && (
                  <div className="p-3 rounded-2xl bg-[#f4f7ff] border border-[#dbe3f6] space-y-2">
                    <p className="text-[11px] text-[#4a5f7e] leading-snug">
                      360 Pay no tiene reembolsos por API: devuelve el monto al comprador por <strong>Yape o transferencia</strong> e ingresa la constancia para emitir la Nota de Crédito.
                    </p>
                    <div className="grid grid-cols-2 gap-2">
                      {(['YAPE', 'TRANSFER'] as const).map((ch) => (
                        <button
                          key={ch}
                          type="button"
                          onClick={() => setProofChannel(ch)}
                          className={`py-1.5 rounded-xl text-[11px] font-black border cursor-pointer ${
                            proofChannel === ch ? 'bg-[#00248b] text-white border-[#00248b]' : 'bg-white text-[#4a5f7e] border-[#d3dcf2]'
                          }`}
                        >
                          {ch === 'YAPE' ? 'Constancia Yape' : 'Transferencia'}
                        </button>
                      ))}
                    </div>
                    <input
                      value={proofRef}
                      onChange={(e) => setProofRef(e.target.value)}
                      placeholder="N° de operación Yape / transferencia (ej. OP-991823)"
                      className="w-full px-3 py-2 rounded-xl bg-white border border-[#d3dcf2] text-xs font-semibold"
                    />
                    <input
                      value={refundReply}
                      onChange={(e) => setRefundReply(e.target.value)}
                      placeholder="Comentario o motivo (opcional)"
                      className="w-full px-3 py-2 rounded-xl bg-white border border-[#d3dcf2] text-xs"
                    />
                    <div className="grid grid-cols-2 gap-2">
                      <button
                        type="button"
                        disabled={busyId === rf.id}
                        onClick={() =>
                          void act(
                            rf.id,
                            () =>
                              v3Api.resolveStoreRefund(rf.order_id, rf.id, {
                                decision: 'APPROVE',
                                proof_ref: proofRef.trim(),
                                proof_channel: proofChannel,
                                response: refundReply.trim() || undefined
                              }),
                            'Devolución registrada y Nota de Crédito emitida'
                          )
                        }
                        className="py-2 rounded-xl bg-emerald-600 text-white text-xs font-black cursor-pointer disabled:opacity-50"
                      >
                        Registrar devolución
                      </button>
                      <button
                        type="button"
                        disabled={busyId === rf.id}
                        onClick={() =>
                          void act(
                            rf.id,
                            () => v3Api.resolveStoreRefund(rf.order_id, rf.id, { decision: 'REJECT', response: refundReply.trim() || 'Fuera de política' }),
                            'Devolución rechazada'
                          )
                        }
                        className="py-2 rounded-xl bg-white border border-red-200 text-red-700 text-xs font-black cursor-pointer disabled:opacity-50"
                      >
                        Rechazar
                      </button>
                    </div>
                  </div>
                )}
              </div>
            ))
          )}
        </div>
      ) : filteredOrders.length === 0 ? (
        <div className="p-6 bg-white rounded-3xl border border-[#e1e8f8] text-center space-y-1">
          <Package size={24} className="mx-auto text-[#94a3b8]" />
          <p className="text-xs font-bold text-[#0b2545]">Sin pedidos en esta vista</p>
          <p className="text-[11px] text-[#4a5f7e]">Los pedidos de tu tienda web, WhatsApp, Agente Kuota y agentes externos (UCP/MCP) aparecerán aquí.</p>
        </div>
      ) : (
        <div className="space-y-2.5">
          {filteredOrders.map((ord) => {
            const st = STATUS_META[ord.status] || { label: ord.status, cls: 'bg-slate-100 text-slate-700' };
            const ch = channelBadge(ord);
            const ChIcon = ch.Icon;
            return (
              <div
                key={ord.id}
                className={`w-full text-left p-3.5 rounded-3xl bg-white border transition space-y-2 ${
                  ord.status === 'PAID' ? 'border-emerald-300 ring-2 ring-emerald-100' : 'border-[#e1e8f8]'
                }`}
              >
                <button
                  type="button"
                  onClick={() => {
                    setSelected(ord);
                    setShowRejectBox(false);
                  }}
                  className="w-full text-left flex items-start justify-between gap-2 cursor-pointer"
                >
                  <div className="min-w-0">
                    <div className="flex items-center gap-1.5 flex-wrap">
                      <span className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-black ${ch.cls}`}>
                        <ChIcon size={11} /> {ch.label}
                      </span>
                      <span className={`px-2 py-0.5 rounded-full text-[10px] font-black ${st.cls}`}>{st.label}</span>
                    </div>
                    <p className="text-xs font-black text-[#0b2545] mt-1 truncate">
                      {ord.buyer_name || 'Cliente'} · {ord.items.map((i) => `${i.qty}x ${i.name}`).join(', ')}
                    </p>
                    <p className="text-[10px] text-[#4a5f7e] mt-0.5">
                      {ord.id} · {new Date(ord.created_at).toLocaleString('es-PE', { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' })}
                      {ord.boleta_number ? ` · ${ord.boleta_number}` : ''}
                    </p>
                  </div>
                  <p className="text-sm font-black text-[#00248b] shrink-0">{soles(ord.total_cents)}</p>
                </button>
                {ord.status === 'PAID' && (
                  <div className="flex gap-2 pt-1">
                    <button
                      type="button"
                      disabled={busyId === ord.id}
                      onClick={() => void act(ord.id, () => v3Api.acceptStoreOrder(ord.id), 'Pedido aceptado')}
                      className="flex-1 py-2 rounded-xl bg-emerald-600 text-white text-[11px] font-black flex items-center justify-center gap-1 cursor-pointer disabled:opacity-50"
                    >
                      <CheckCircle2 size={13} /> Aceptar pedido
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setSelected(ord);
                        setShowRejectBox(false);
                      }}
                      className="px-3 py-2 rounded-xl bg-[#eff3ff] text-[#00248b] text-[11px] font-black cursor-pointer"
                    >
                      Detalle
                    </button>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}

      {/* O2 · Modal Detalle de pedido */}
      {selected && (
        <div className="fixed inset-0 z-50 bg-[#0b2545]/50 flex items-end justify-center" onClick={() => setSelected(null)}>
          <div
            className="w-full max-w-md bg-white rounded-t-[28px] p-5 max-h-[90vh] overflow-y-auto space-y-4"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between">
              <div>
                <p className="text-[10px] font-black uppercase tracking-wider text-[#1a3bb0]">Pedido {selected.id}</p>
                <h3 className="text-base font-black text-[#0b2545]">{selected.buyer_name || 'Cliente'}</h3>
              </div>
              <button type="button" onClick={() => setSelected(null)} className="w-9 h-9 rounded-full bg-[#eff3ff] flex items-center justify-center cursor-pointer">
                <X size={17} />
              </button>
            </div>

            {/* Productos y totales */}
            <div className="p-3.5 rounded-2xl bg-[#f7f9ff] border border-[#e1e8f8] space-y-1.5 text-xs">
              {selected.items.map((it, i) => (
                <div key={i} className="flex justify-between">
                  <span className="font-semibold text-[#0b2545]">
                    {it.qty}x {it.name} {it.variant ? `(${it.variant})` : ''}
                  </span>
                  <span className="font-bold">{soles(it.price_cents * it.qty)}</span>
                </div>
              ))}
              {selected.shipping_cents ? (
                <div className="flex justify-between text-[#4a5f7e] pt-1 border-t border-[#e1e8f8]">
                  <span>
                    Envío ({selected.delivery_type === 'PICKUP' ? 'Recojo en tienda' : selected.delivery_type === 'LOCAL' ? 'Delivery local' : 'Provincia'})
                  </span>
                  <span>{soles(selected.shipping_cents)}</span>
                </div>
              ) : null}
              <div className="flex justify-between font-black text-sm text-[#00248b] pt-1 border-t border-[#e1e8f8]">
                <span>Total</span>
                <span>{soles(selected.total_cents)}</span>
              </div>
            </div>

            {/* Entrega, cupón 360 Pay y boleta */}
            <div className="grid grid-cols-2 gap-2 text-[11px]">
              <div className="p-3 rounded-2xl bg-white border border-[#e1e8f8]">
                <p className="text-[10px] font-bold text-[#4a5f7e] uppercase">Entrega</p>
                <p className="font-black text-[#0b2545] mt-0.5">{selected.delivery_type || 'PICKUP'}</p>
                {selected.delivery_address && <p className="text-[#4a5f7e] mt-0.5">{selected.delivery_address}</p>}
                {selected.buyer_phone && <p className="text-[#4a5f7e]">Tel: {selected.buyer_phone}</p>}
              </div>
              <div className="p-3 rounded-2xl bg-white border border-[#e1e8f8]">
                <p className="text-[10px] font-bold text-[#4a5f7e] uppercase">Cobro 360 Pay</p>
                <p className="font-black text-[#0b2545] mt-0.5">{selected.payment?.payment_code || selected.payment_method}</p>
                {selected.boleta_number && (
                  <p className="text-emerald-700 font-bold mt-0.5 flex items-center gap-1">
                    <FileText size={11} /> {selected.boleta_number}
                  </p>
                )}
              </div>
            </div>

            {/* Acciones según estado */}
            {selected.status === 'PAID' && (
              <div className="space-y-2">
                <div className="grid grid-cols-2 gap-2">
                  <button
                    type="button"
                    disabled={busyId === selected.id}
                    onClick={() => void act(selected.id, () => v3Api.acceptStoreOrder(selected.id), 'Pedido aceptado · avisamos al comprador')}
                    className="py-3 rounded-2xl bg-emerald-600 text-white text-xs font-black flex items-center justify-center gap-1.5 cursor-pointer"
                  >
                    <CheckCircle2 size={15} /> Aceptar pedido
                  </button>
                  <button
                    type="button"
                    onClick={() => setShowRejectBox((v) => !v)}
                    className="py-3 rounded-2xl bg-red-50 text-red-700 border border-red-200 text-xs font-black flex items-center justify-center gap-1.5 cursor-pointer"
                  >
                    <XCircle size={15} /> Rechazar
                  </button>
                </div>
                {showRejectBox && (
                  <div className="p-3 rounded-2xl bg-red-50 border border-red-200 space-y-2">
                    <input
                      value={rejectReason}
                      onChange={(e) => setRejectReason(e.target.value)}
                      placeholder="Motivo del rechazo (se abrirá devolución automática)"
                      className="w-full px-3 py-2 rounded-xl bg-white border border-red-200 text-xs"
                    />
                    <button
                      type="button"
                      disabled={busyId === selected.id}
                      onClick={() =>
                        void act(selected.id, () => v3Api.rejectStoreOrder(selected.id, rejectReason.trim() || 'Sin stock disponible'), 'Pedido rechazado')
                      }
                      className="w-full py-2 rounded-xl bg-red-600 text-white text-xs font-black cursor-pointer"
                    >
                      Confirmar rechazo
                    </button>
                  </div>
                )}
              </div>
            )}

            {selected.status === 'ACCEPTED' && (
              <button
                type="button"
                disabled={busyId === selected.id}
                onClick={() => void act(selected.id, () => v3Api.shipStoreOrder(selected.id), 'Pedido marcado en camino / listo')}
                className="w-full py-3 rounded-2xl bg-[#1a3bb0] text-white text-xs font-black flex items-center justify-center gap-1.5 cursor-pointer"
              >
                <Truck size={15} /> {selected.delivery_type === 'PICKUP' ? 'Marcar listo para recoger' : 'Marcar en camino'}
              </button>
            )}

            {(selected.status === 'ACCEPTED' || selected.status === 'SHIPPED') && (
              <div className="p-3.5 rounded-2xl bg-[#eff3ff] border border-[#c7d7fe] space-y-2">
                <p className="text-xs font-black text-[#00248b] flex items-center gap-1.5">
                  <KeyRound size={14} /> Confirmar entrega con código del comprador
                </p>
                <p className="text-[11px] text-[#4a5f7e]">
                  Pídele al comprador su código de entrega de 6 caracteres para cerrar el pedido al instante.
                </p>
                <div className="flex gap-2">
                  <input
                    value={deliveryCodeInput}
                    onChange={(e) => setDeliveryCodeInput(e.target.value.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 6))}
                    placeholder="Ej. K7M4P2"
                    maxLength={6}
                    className="flex-1 px-3 py-2.5 rounded-xl bg-white border border-[#b6ccfd] font-mono text-sm font-black tracking-widest uppercase text-center"
                  />
                  <button
                    type="button"
                    disabled={deliveryCodeInput.length !== 6 || busyId === selected.id}
                    onClick={() => void act(selected.id, () => v3Api.deliverStoreOrder(selected.id, deliveryCodeInput), '¡Entrega confirmada con código!')}
                    className="px-4 py-2.5 rounded-xl bg-emerald-600 text-white text-xs font-black cursor-pointer disabled:opacity-50"
                  >
                    Entregar
                  </button>
                </div>
              </div>
            )}

            {selected.refunds && selected.refunds.length > 0 && (
              <div className="p-3 rounded-2xl bg-amber-50 border border-amber-200 text-xs text-amber-900 flex items-center justify-between gap-2">
                <span className="flex items-center gap-1.5 font-bold">
                  <AlertTriangle size={14} /> Este pedido tiene una devolución ({selected.refunds[0].status}).
                </span>
                <button
                  type="button"
                  onClick={() => {
                    setSelected(null);
                    setFilter('REFUNDS');
                  }}
                  className="text-[11px] font-black underline cursor-pointer flex items-center gap-1"
                >
                  <RotateCcw size={12} /> Ver O3
                </button>
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
};
