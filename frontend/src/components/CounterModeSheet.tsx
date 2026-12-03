import React, { useCallback, useEffect, useRef, useState } from 'react';
import { AnimatePresence, m, useReducedMotion } from 'framer-motion';
import {
  CheckCircle2,
  Copy,
  Lock,
  LockOpen,
  QrCode as QrIcon,
  RefreshCw,
  Search,
  Share2,
  ShieldAlert,
  ShieldCheck,
  Sun,
  Trash2,
  Volume2,
  VolumeX,
  X
} from 'lucide-react';
import { v2Api, type CashierLinkPayload } from '../api/v2';
import { isCancelled, openSessionWithPin, promptPin } from '../api/payments';
import { KuotaNotifications } from '../plugins/kuotaNotifications';
import { useKeepScreenOn } from '../plugins/kuotaSecure';
import { onListenerChange } from '../services/paymentListener';
import { hapticLight, hapticMedium, hapticSuccess } from '../lib/haptics';
import { useDialog } from '../hooks/useDialog';
import { QrCode } from './QrCode';

interface CounterModeSheetProps {
  open: boolean;
  onClose: () => void;
}

const soles = (cents: number) =>
  `S/ ${(cents / 100).toLocaleString('es-PE', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

function extractSecurityDigits(opRef?: string | null): string {
  if (!opRef) return '';
  const m = /SEG-(\d{3,4})/i.exec(opRef);
  if (m?.[1]) return m[1];
  const digits = opRef.replace(/\D/g, '');
  return digits.length >= 3 && digits.length <= 4 ? digits : '';
}

function relativeTime(iso: string): string {
  const diffSec = Math.max(0, Math.floor((Date.now() - Date.parse(iso)) / 1000));
  if (diffSec < 60) return `Hace ${diffSec} s`;
  const mins = Math.floor(diffSec / 60);
  if (mins < 60) return `Hace ${mins} min`;
  const hrs = Math.floor(mins / 60);
  return hrs < 24 ? `Hace ${hrs} h` : new Date(iso).toLocaleDateString('es-PE', { day: '2-digit', month: 'short' });
}

/**
 * Modo Mostrador Antifraude (Kuota v3.7–v3.8):
 * - Privacidad para caja: muestra SOLO los últimos Yapes/Plin/abonos reales (sin totales diarios ni ajustes).
 * - Candado PIN para salida: si prestas tu celular al cajero, salir exige tu PIN/huella de propietario.
 * - Caja en Vivo multi-celular: genera enlace + QR revocable en 1 toque para que el cajero vea y escuche pagos
 *   en su propio celular sin entrar a tu cuenta.
 */
export const CounterModeSheet: React.FC<CounterModeSheetProps> = ({ open, onClose }) => {
  const reduced = useReducedMotion();
  const sheetRef = useRef<HTMLDivElement>(null);

  const [sales, setSales] = useState<any[]>([]);
  const [query, setQuery] = useState('');
  const [voiceOn, setVoiceOn] = useState(true);
  const [keepAwake, setKeepAwake] = useState(true);
  const [speaking, setSpeaking] = useState(false);

  useKeepScreenOn(open && keepAwake);

  // v3.8 · Candado PIN al salir (kiosk lock)
  const [pinLocked, setPinLocked] = useState(false);
  const [unlocking, setUnlocking] = useState(false);

  // v3.8 · Caja en Vivo para celular del cajero
  const [showCashierShare, setShowCashierShare] = useState(false);
  const [cashierLink, setCashierLink] = useState<CashierLinkPayload | null>(null);
  const [cashierBusy, setCashierBusy] = useState(false);
  const [copied, setCopied] = useState(false);

  const requestSafeClose = useCallback(() => {
    if (!pinLocked) {
      onClose();
      return;
    }
    if (unlocking) return;
    setUnlocking(true);
    hapticMedium();
    promptPin({
      title: 'Salir de Modo Mostrador',
      kind: 'action',
      summary: 'Ingresa tu PIN de dueño para desbloquear tu cuenta completa.',
      verify: openSessionWithPin
    })
      .then(() => {
        setPinLocked(false);
        hapticSuccess();
        onClose();
      })
      .catch((err) => {
        if (!isCancelled(err)) {
          /* PinPrompt ya muestra el error */
        }
      })
      .finally(() => setUnlocking(false));
  }, [pinLocked, unlocking, onClose]);

  useDialog(sheetRef, requestSafeClose, { enabled: open });

  const loadRecent = useCallback(() => {
    v2Api
      .getSalesListV2({ status: 'VALIDATED', period: 'today' })
      .then((list) => setSales(Array.isArray(list) ? list.slice(0, 25) : []))
      .catch(() => {});
  }, []);

  useEffect(() => {
    if (!open) return;
    loadRecent();
    KuotaNotifications.getVoiceAnnouncement()
      .then((r) => setVoiceOn(Boolean(r?.enabled)))
      .catch(() => {});
    v2Api
      .getCashierLink()
      .then((r) => setCashierLink(r?.link || null))
      .catch(() => {});
    const unsub = onListenerChange(loadRecent);
    const poll = window.setInterval(loadRecent, 15000);
    return () => {
      unsub();
      clearInterval(poll);
    };
  }, [open, loadRecent]);

  const toggleVoice = async () => {
    const next = !voiceOn;
    setVoiceOn(next);
    hapticLight();
    await KuotaNotifications.setVoiceAnnouncement({ enabled: next }).catch(() => {});
  };

  const testVoice = async () => {
    setSpeaking(true);
    hapticSuccess();
    await KuotaNotifications.speakTestPayment({
      channel: 'YAPE',
      amountCents: 2500,
      payerName: 'Juan Pérez',
      securityCode: '482'
    }).catch(() => {});
    window.setTimeout(() => setSpeaking(false), 1200);
  };

  const togglePinLock = () => {
    if (!pinLocked) {
      setPinLocked(true);
      setShowCashierShare(false);
      hapticSuccess();
      return;
    }
    if (unlocking) return;
    setUnlocking(true);
    promptPin({
      title: 'Quitar candado PIN',
      kind: 'action',
      summary: 'Confirma tu PIN para desbloquear la salida de Modo Mostrador.',
      verify: openSessionWithPin
    })
      .then(() => {
        setPinLocked(false);
        hapticSuccess();
      })
      .catch(() => {})
      .finally(() => setUnlocking(false));
  };

  const handleCreateOrRotateLink = async () => {
    setCashierBusy(true);
    try {
      const res = await v2Api.createCashierLink('Caja principal');
      setCashierLink(res.link);
      hapticSuccess();
    } catch {
      /* noop */
    } finally {
      setCashierBusy(false);
    }
  };

  const handleRevokeLink = async () => {
    setCashierBusy(true);
    try {
      await v2Api.revokeCashierLink();
      setCashierLink(null);
      hapticMedium();
    } catch {
      /* noop */
    } finally {
      setCashierBusy(false);
    }
  };

  const handleCopyLink = async () => {
    if (!cashierLink?.url) return;
    try {
      await navigator.clipboard.writeText(cashierLink.url);
      setCopied(true);
      hapticLight();
      window.setTimeout(() => setCopied(false), 1800);
    } catch {
      /* noop */
    }
  };

  const handleShareWhatsapp = () => {
    if (!cashierLink?.url) return;
    const msg = `Abre este enlace en tu celular para ver y escuchar en vivo los Yapes/Plin que lleguen a caja (sin contraseña):\n${cashierLink.url}`;
    window.open(`https://wa.me/?text=${encodeURIComponent(msg)}`, '_blank', 'noopener,noreferrer');
  };

  const trimmed = query.trim().toLowerCase();
  const numericQuery = trimmed.replace(/[^0-9.]/g, '');
  const filtered = sales.filter((s) => {
    if (!trimmed) return true;
    const sec = extractSecurityDigits(s.operation_ref).toLowerCase();
    const op = String(s.operation_ref || '').toLowerCase();
    const payer = String(s.payer_name || s.concept || '').toLowerCase();
    const amt = (Number(s.amount_cents || 0) / 100).toFixed(2);
    return (
      (sec && sec.includes(trimmed)) ||
      op.includes(trimmed) ||
      payer.includes(trimmed) ||
      (numericQuery && amt.includes(numericQuery))
    );
  });

  const exactCodeCheck = /^\d{3,4}$/.test(trimmed);
  const exactCodeMatch = exactCodeCheck
    ? filtered.find((s) => extractSecurityDigits(s.operation_ref) === trimmed || String(s.operation_ref || '').endsWith(trimmed))
    : null;

  return (
    <AnimatePresence>
      {open && (
        <m.div
          initial={reduced ? false : { opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={reduced ? undefined : { opacity: 0 }}
          transition={{ duration: 0.16 }}
          className="fixed inset-0 z-50 bg-black/55 flex items-end justify-center"
          onClick={requestSafeClose}
        >
          <m.div
            ref={sheetRef}
            role="dialog"
            aria-modal="true"
            aria-label="Modo Mostrador Antifraude"
            initial={reduced ? false : { y: '100%' }}
            animate={{ y: 0 }}
            exit={reduced ? undefined : { y: '100%' }}
            transition={{ type: 'spring', stiffness: 400, damping: 34 }}
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-md max-h-[92dvh] overflow-y-auto bg-[#f9f9ff] rounded-t-3xl p-5 pb-7 space-y-3.5"
          >
            {/* Header */}
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <span className="w-9 h-9 rounded-2xl bg-emerald-600 text-white flex items-center justify-center shrink-0">
                  <ShieldCheck size={19} />
                </span>
                <div>
                  <h3 className="text-base font-black text-[#0b2545] leading-tight">Modo Mostrador</h3>
                  <p className="text-[10.5px] text-[#4a5f7e]">
                    {pinLocked ? 'Bloqueado con PIN · Seguro para cajero' : 'Verifica Yapes reales sin mostrar tu saldo'}
                  </p>
                </div>
              </div>
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  aria-pressed={keepAwake}
                  onClick={() => {
                    hapticLight();
                    setKeepAwake((v) => !v);
                  }}
                  title={keepAwake ? 'Pantalla siempre encendida' : 'Permitir que la pantalla se apague'}
                  className={`inline-flex items-center gap-1 px-2 py-1.5 rounded-full text-[10px] font-black border cursor-pointer transition-colors ${
                    keepAwake
                      ? 'bg-amber-50 text-amber-900 border-amber-300'
                      : 'bg-white text-[#4a5f7e] border-[#d3dcf2]'
                  }`}
                >
                  <Sun size={11} />
                  {keepAwake ? 'Luz ON' : 'Auto'}
                </button>
                <button
                  type="button"
                  onClick={togglePinLock}
                  title={pinLocked ? 'Desbloquear con PIN' : 'Bloquear salida con PIN'}
                  className={`inline-flex items-center gap-1 px-2.5 py-1.5 rounded-full text-[10.5px] font-black border cursor-pointer transition-colors ${
                    pinLocked
                      ? 'bg-[#00248b] text-white border-[#00248b]'
                      : 'bg-white text-[#0b2545] border-[#d3dcf2]'
                  }`}
                >
                  {pinLocked ? <Lock size={12} /> : <LockOpen size={12} />}
                  {pinLocked ? 'PIN activo' : 'Bloquear'}
                </button>
                <button
                  type="button"
                  aria-label={pinLocked ? 'Desbloquear y cerrar mostrador' : 'Cerrar mostrador'}
                  onClick={requestSafeClose}
                  className="w-8 h-8 rounded-full bg-white border border-[#e1e8f8] flex items-center justify-center text-[#4a5f7e] cursor-pointer"
                >
                  {pinLocked ? <Lock size={14} /> : <X size={16} />}
                </button>
              </div>
            </div>

            {/* Barra de Yape Parlante (voz en español) */}
            <div className="p-3 rounded-2xl bg-white border border-[#e1e8f8] flex items-center justify-between gap-2">
              <div className="flex items-center gap-2 min-w-0">
                <span className={`w-8 h-8 rounded-xl flex items-center justify-center shrink-0 ${voiceOn ? 'bg-emerald-50 text-emerald-700' : 'bg-slate-100 text-slate-500'}`}>
                  {voiceOn ? <Volume2 size={16} /> : <VolumeX size={16} />}
                </span>
                <div className="min-w-0">
                  <p className="text-xs font-black text-[#0b2545]">Yape Parlante (voz)</p>
                  <p className="text-[10px] text-[#4a5f7e] truncate">Anuncia monto, nombre y código en voz alta</p>
                </div>
              </div>
              <div className="flex items-center gap-1.5 shrink-0">
                <button
                  type="button"
                  disabled={speaking}
                  onClick={() => void testVoice()}
                  className="px-2.5 py-1.5 rounded-xl bg-[#eff3ff] text-[#00248b] text-[10px] font-black cursor-pointer"
                >
                  {speaking ? 'Hablando…' : 'Probar'}
                </button>
                <button
                  type="button"
                  role="switch"
                  aria-checked={voiceOn}
                  aria-label="Activar voz parlante"
                  onClick={() => void toggleVoice()}
                  className={`relative inline-flex h-6 w-11 cursor-pointer rounded-full p-0.5 transition-colors ${
                    voiceOn ? 'bg-emerald-600' : 'bg-slate-300'
                  }`}
                >
                  <span
                    className={`inline-block h-5 w-5 rounded-full bg-white shadow transition-transform ${
                      voiceOn ? 'translate-x-5' : 'translate-x-0'
                    }`}
                  />
                </button>
              </div>
            </div>

            {/* v3.8 · Caja en Vivo para el celular del cajero (solo visible cuando no está bloqueado) */}
            {!pinLocked && (
              <div className="rounded-2xl bg-white border border-[#e1e8f8] overflow-hidden">
                <button
                  type="button"
                  onClick={() => {
                    hapticLight();
                    setShowCashierShare((v) => !v);
                  }}
                  className="w-full p-3 flex items-center justify-between gap-2 text-left cursor-pointer"
                >
                  <div className="flex items-center gap-2 min-w-0">
                    <span className="w-8 h-8 rounded-xl bg-[#eef3ff] text-[#00248b] flex items-center justify-center shrink-0">
                      <QrIcon size={16} />
                    </span>
                    <div className="min-w-0">
                      <p className="text-xs font-black text-[#0b2545]">Caja en Vivo para tu cajero</p>
                      <p className="text-[10px] text-[#4a5f7e] truncate">
                        {cashierLink ? 'Enlace activo · Revocable en 1 toque' : 'Tu cajero ve los Yapes en su propio celular'}
                      </p>
                    </div>
                  </div>
                  <span className="text-[10.5px] font-black text-[#1a3bb0] shrink-0">
                    {showCashierShare ? 'Ocultar' : cashierLink ? 'Ver QR' : 'Crear'}
                  </span>
                </button>

                {showCashierShare && (
                  <div className="px-3.5 pb-3.5 pt-1 border-t border-[#eef2fb] space-y-2.5">
                    {cashierLink ? (
                      <>
                        <div className="flex flex-col items-center gap-2 py-2 bg-[#f8faff] rounded-2xl border border-[#e1e8f8]">
                          <QrCode value={cashierLink.url} size={140} label="QR Caja en Vivo para cajero" />
                          <p className="text-[10px] text-[#4a5f7e] text-center px-3">
                            Escanea con el celular del cajero. Solo ve pagos reales de hoy y códigos de 3 dígitos (nunca tu saldo).
                          </p>
                        </div>
                        <div className="grid grid-cols-2 gap-2">
                          <button
                            type="button"
                            onClick={handleShareWhatsapp}
                            className="py-2 rounded-xl bg-emerald-600 text-white text-[11px] font-black flex items-center justify-center gap-1.5 cursor-pointer"
                          >
                            <Share2 size={13} /> Enviar por WhatsApp
                          </button>
                          <button
                            type="button"
                            onClick={() => void handleCopyLink()}
                            className="py-2 rounded-xl bg-[#eff3ff] text-[#00248b] text-[11px] font-black flex items-center justify-center gap-1.5 cursor-pointer"
                          >
                            <Copy size={13} /> {copied ? '¡Copiado!' : 'Copiar link'}
                          </button>
                        </div>
                        <div className="flex items-center justify-between gap-2 pt-1">
                          <button
                            type="button"
                            disabled={cashierBusy}
                            onClick={() => void handleCreateOrRotateLink()}
                            className="inline-flex items-center gap-1 text-[10.5px] font-bold text-[#1a3bb0] cursor-pointer"
                          >
                            <RefreshCw size={12} /> Rotar enlace
                          </button>
                          <button
                            type="button"
                            disabled={cashierBusy}
                            onClick={() => void handleRevokeLink()}
                            className="inline-flex items-center gap-1 text-[10.5px] font-bold text-rose-600 cursor-pointer"
                          >
                            <Trash2 size={12} /> Revocar acceso
                          </button>
                        </div>
                      </>
                    ) : (
                      <div className="space-y-2">
                        <p className="text-[11px] text-[#4a5f7e] leading-snug">
                          Genera un enlace privado para que tu empleado o cajero confirme Yapes y Plin desde su propio celular sin entrar a tu cuenta.
                        </p>
                        <button
                          type="button"
                          disabled={cashierBusy}
                          onClick={() => void handleCreateOrRotateLink()}
                          className="w-full py-2.5 rounded-xl bg-[#00248b] text-white text-xs font-black cursor-pointer disabled:opacity-60"
                        >
                          {cashierBusy ? 'Generando enlace…' : 'Activar enlace de Caja en Vivo'}
                        </button>
                      </div>
                    )}
                  </div>
                )}
              </div>
            )}

            {/* Verificador instantáneo por código de 3 dígitos o monto */}
            <div className="relative">
              <Search size={15} className="absolute left-3.5 top-1/2 -translate-y-1/2 text-[#4a5f7e]" />
              <input
                type="text"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="Buscar cód. seguridad (ej. 482), monto o nombre…"
                className="w-full pl-9 pr-8 py-2.5 rounded-2xl bg-white border border-[#d3dcf2] text-xs font-bold text-[#0b2545] focus:outline-none focus:border-[#1a3bb0]"
              />
              {query && (
                <button
                  type="button"
                  onClick={() => setQuery('')}
                  aria-label="Limpiar búsqueda"
                  className="absolute right-2.5 top-1/2 -translate-y-1/2 text-[#4a5f7e] cursor-pointer"
                >
                  <X size={14} />
                </button>
              )}
            </div>

            {/* Veredicto antifraude cuando ingresa un código de 3-4 dígitos */}
            {exactCodeCheck && (
              <div
                className={`p-3.5 rounded-2xl border flex items-center gap-3 ${
                  exactCodeMatch
                    ? 'bg-emerald-600 text-white border-emerald-500 shadow-md'
                    : 'bg-amber-50 text-amber-950 border-amber-300'
                }`}
              >
                {exactCodeMatch ? (
                  <>
                    <CheckCircle2 size={24} className="shrink-0" />
                    <div className="min-w-0">
                      <p className="text-xs font-black uppercase tracking-wide">Pago real confirmado · Cód. {trimmed}</p>
                      <p className="text-sm font-black mt-0.5">
                        {soles(exactCodeMatch.amount_cents)} · {exactCodeMatch.payer_name || exactCodeMatch.concept}
                      </p>
                    </div>
                  </>
                ) : (
                  <>
                    <ShieldAlert size={22} className="shrink-0 text-amber-700" />
                    <div className="min-w-0">
                      <p className="text-xs font-black">Código {trimmed} no encontrado hoy</p>
                      <p className="text-[10.5px] opacity-90">
                        Espera unos segundos o verifica que no sea un pantallazo falso.
                      </p>
                    </div>
                  </>
                )}
              </div>
            )}

            {/* Feed en vivo de últimos ingresos validados hoy */}
            <div className="space-y-2">
              <div className="flex items-center justify-between">
                <span className="inline-flex items-center gap-1.5 text-[10px] font-black uppercase tracking-wider text-[#4a5f7e]">
                  <span className="w-2 h-2 rounded-full bg-emerald-500 motion-safe:animate-pulse" />
                  Últimos ingresos reales hoy
                </span>
                <span className="text-[10px] font-bold text-[#4a5f7e]">{filtered.length} visible(s)</span>
              </div>

              {filtered.length === 0 ? (
                <div className="p-6 rounded-2xl bg-white border border-dashed border-[#c5cfe8] text-center text-xs text-[#4a5f7e]">
                  {trimmed
                    ? 'Ningún ingreso de hoy coincide con esa búsqueda.'
                    : 'Esperando pagos… Cada Yape o Plin real aparecerá aquí al instante.'}
                </div>
              ) : (
                <div className="space-y-2">
                  {filtered.map((s) => {
                    const secCode = extractSecurityDigits(s.operation_ref);
                    return (
                      <div
                        key={s.id}
                        className="p-3.5 rounded-2xl bg-white border border-[#e1e8f8] flex items-center justify-between gap-2.5 shadow-xs"
                      >
                        <div className="min-w-0">
                          <p className="text-lg font-black text-[#0b2545] tabular-nums leading-tight">
                            {soles(s.amount_cents)}
                          </p>
                          <p className="text-xs font-bold text-[#304670] truncate mt-0.5">
                            {s.payer_name || s.concept || 'Pago validado'}
                          </p>
                          <p className="text-[10px] text-[#4a5f7e] mt-0.5">
                            {s.source} · {relativeTime(s.occurred_at)}
                          </p>
                        </div>
                        <div className="text-right shrink-0 space-y-1">
                          {secCode ? (
                            <div className="px-2.5 py-1 rounded-xl bg-emerald-50 border border-emerald-200 text-emerald-900">
                              <p className="text-[8.5px] font-black uppercase tracking-wider text-emerald-700">Cód. Yape</p>
                              <p className="font-mono text-base font-black leading-none mt-0.5">{secCode}</p>
                            </div>
                          ) : (
                            <span className="inline-flex items-center gap-1 px-2 py-1 rounded-full bg-emerald-50 text-emerald-700 text-[10px] font-black">
                              <CheckCircle2 size={12} /> Real
                            </span>
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          </m.div>
        </m.div>
      )}
    </AnimatePresence>
  );
};
