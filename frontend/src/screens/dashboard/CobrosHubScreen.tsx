import React, { useEffect, useRef, useState } from 'react';
import { ArrowLeft, BadgeCheck, Banknote, History, Loader2, MessageCircle, ScanLine, Search, ShieldCheck, UserPlus, X } from 'lucide-react';
import { api, API_ORIGIN, apiRequest, type ContactLookup } from '../../api/client';
import type { PublicLink } from '../../api/payments';
import { Avatar } from '../../components/Avatar';
import { useDialog } from '../../hooks/useDialog';

/** Contacto al que se le va a cobrar: solo viaja el celular que escribió el usuario y lo que respondió el servidor. */
export interface ChargeContact {
  phone: string;
  name: string | null;
  registered: boolean;
  verified: boolean;
  kind: ContactLookup['kind'];
}

const RECENTS_KEY = 'kuota.recent_contacts';
type Recent = ChargeContact & { at: number };

const readRecents = (): Recent[] => {
  try {
    const v = JSON.parse(localStorage.getItem(RECENTS_KEY) ?? '[]');
    return Array.isArray(v) ? v.filter((r) => typeof r?.phone === 'string').slice(0, 6) : [];
  } catch {
    return [];
  }
};
const saveRecent = (c: ChargeContact) => {
  try {
    const next = [{ ...c, at: Date.now() }, ...readRecents().filter((r) => r.phone !== c.phone)].slice(0, 6);
    localStorage.setItem(RECENTS_KEY, JSON.stringify(next));
  } catch {
    /* sin almacenamiento: no se recuerdan los recientes */
  }
};

/** Celular peruano de 9 dígitos (acepta +51 y separadores) o null. */
const phone9 = (v: string): string | null => {
  const d = v.replace(/\D/g, '');
  const n = d.length === 11 && d.startsWith('51') ? d.slice(2) : d;
  return /^9\d{8}$/.test(n) ? n : null;
};

/** Código de un cobro Kuota si el QR es un link /pay/<código> de nuestro propio servidor; cualquier otro QR se rechaza. */
function payCodeOf(text: string): string | null {
  try {
    const u = new URL(text.trim());
    const m = u.pathname.match(/^\/pay\/([A-Za-z0-9_.-]{6,80})\/?$/);
    // FE-02: nunca aceptar localhost/http en producción.
    const local = Boolean(import.meta.env.DEV) && /^(localhost|127\.0\.0\.1)$/.test(u.hostname);
    if (!m || !(u.origin === API_ORIGIN || local) || (u.protocol !== 'https:' && !local)) return null;
    return m[1];
  } catch {
    return null;
  }
}

const soles = (c: number) => `S/ ${(c / 100).toLocaleString('es-PE', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const initials = (n: string | null) => (n ?? '?').replace(/[^A-Za-zÁÉÍÓÚÑáéíóúñ ]/g, '').trim().slice(0, 2).toUpperCase() || '?';

const QrScannerModal = React.lazy(() => import('../../components/QrScannerModal').then((m) => ({ default: m.QrScannerModal })));

export const CobrosHubScreen: React.FC<{ onBack: () => void; onCharge: (contact: ChargeContact | null) => void }> = ({ onBack, onCharge }) => {
  const [query, setQuery] = useState('');
  const [state, setState] = useState<'idle' | 'loading' | 'done' | 'error'>('idle');
  const [result, setResult] = useState<ContactLookup | null>(null);
  const [errorMsg, setErrorMsg] = useState('');
  const [recents, setRecents] = useState<Recent[]>(readRecents);
  const [scanning, setScanning] = useState(false);
  const [scanned, setScanned] = useState<{ url: string; info: PublicLink } | null>(null);
  const [scanError, setScanError] = useState('');
  const scannedRef = useRef<HTMLDivElement>(null);
  useDialog(scannedRef, () => setScanned(null), { enabled: !!scanned });
  const seq = useRef(0);

  const phone = phone9(query);
  const hasLetters = /[A-Za-zÁÉÍÓÚÑáéíóúñ]/.test(query);

  // Validación automática: al completar los 9 dígitos se consulta si ya tiene Kuota.
  useEffect(() => {
    const mine = ++seq.current;
    if (!phone) return;
    const t = window.setTimeout(() => {
      setState('loading');
      api
        .lookupContact(phone)
        .then((r) => {
          if (mine !== seq.current) return;
          setResult(r);
          setState('done');
        })
        .catch((e: any) => {
          if (mine !== seq.current) return;
          setErrorMsg(e?.status === 429 ? 'Hiciste muchas consultas seguidas. Espera un minuto.' : e?.message || 'No pudimos validar el número.');
          setState('error');
        });
    }, 350);
    return () => window.clearTimeout(t);
  }, [phone]);

  const suggestions = hasLetters ? recents.filter((r) => (r.name ?? '').toLowerCase().includes(query.trim().toLowerCase())) : [];

  const charge = (c: ChargeContact) => {
    saveRecent(c);
    setRecents(readRecents());
    onCharge(c);
  };

  const handleScan = (text: string) => {
    setScanning(false);
    setScanError('');
    const code = payCodeOf(text);
    if (!code) {
      setScanError('Ese QR no es un cobro de Kuota. Por tu seguridad no lo abrimos.');
      return;
    }
    apiRequest<PublicLink>(`/payment-links/public/${encodeURIComponent(code)}`)
      .then((info) => setScanned({ url: `${API_ORIGIN}/pay/${encodeURIComponent(code)}`, info }))
      .catch((e: any) => setScanError(e?.message || 'Este cobro ya no está disponible.'));
  };

  const resultCard = () => {
    if (!phone) return null;
    if (state === 'loading') {
      return (
        <div className="p-4 rounded-[24px] kuota-card flex items-center gap-3 text-sm text-[#4A5F7E]" aria-live="polite">
          <Loader2 size={18} className="animate-spin text-[#1A3BB0]" aria-hidden="true" /> Buscando en Kuota…
        </div>
      );
    }
    if (state === 'error') return <p role="alert" className="p-4 rounded-[24px] bg-red-50 border border-red-200 text-xs text-red-700">{errorMsg}</p>;
    if (state !== 'done' || !result || !phone) return null;

    const contact: ChargeContact = { phone, name: result.display_name, registered: result.registered, verified: result.verified, kind: result.kind };
    if (result.is_self) {
      return <p className="p-4 rounded-[24px] kuota-card-soft text-sm text-[#0B2545]">Este número es el tuyo. Ingresa el de tu cliente.</p>;
    }
    return (
      <div className="p-4 rounded-[24px] kuota-card space-y-3" aria-live="polite">
        <div className="flex items-center gap-3">
          {result.registered ? (
            <Avatar url={result.avatar_url} name={result.display_name} size={48} rounded="rounded-full" />
          ) : (
            <span className="w-12 h-12 rounded-full flex items-center justify-center text-[#0B2545] shrink-0 bg-[#E6EDFD]"><UserPlus size={20} aria-hidden="true" /></span>
          )}
          <div className="min-w-0 flex-1">
            <p className="font-display font-semibold text-[#0B2545] truncate">{result.registered ? result.display_name || 'Usuario Kuota' : 'Sin cuenta Kuota'}</p>
            <p className="text-xs text-[#4A5F7E] tabular-nums">{result.phone_masked}</p>
            {result.registered && (
              <span className="inline-flex items-center gap-1 mt-1 px-2.5 py-0.5 rounded-full bg-[#D6E3FC] text-[#0B2545] text-[11px] font-semibold">
                <BadgeCheck size={12} className="text-[#1A3BB0]" aria-hidden="true" /> {result.verified ? 'Verificado' : 'En Kuota'}
              </span>
            )}
          </div>
        </div>
        <div className="flex gap-2">
          <button type="button" onClick={() => charge(contact)}
            className="flex-1 h-12 rounded-full lg-btn-primary font-semibold text-sm flex items-center justify-center gap-2 active:scale-[0.98] transition cursor-pointer">
            <Banknote size={17} aria-hidden="true" /> Cobrar
          </button>
          {!result.registered && (
            <a href={`https://wa.me/51${phone}?text=${encodeURIComponent('Hola, te invito a usar Kuota para validar tus pagos Yape y Plin gratis y cobrar con código o QR.')}`}
              target="_blank" rel="noopener noreferrer"
              className="h-12 px-4 rounded-full bg-[#D6E3FC] text-[#0B2545] font-semibold text-sm flex items-center justify-center gap-2">
              <MessageCircle size={17} aria-hidden="true" /> Invitar
            </a>
          )}
        </div>
      </div>
    );
  };

  return (
    <div className="flex-1 p-4 space-y-4 bg-[#E6EDFD] flex flex-col">
      <div className="flex items-center gap-3">
        <button type="button" onClick={onBack} aria-label="Volver al inicio"
          className="w-10 h-10 rounded-full bg-[#FFFEFF] border border-[#AFC5F6]/70 flex items-center justify-center text-[#0B2545] active:scale-95 transition cursor-pointer">
          <ArrowLeft size={18} aria-hidden="true" />
        </button>
        <h1 className="font-display text-lg font-bold text-[#0B2545] tracking-[-0.02em]">Elegir cliente</h1>
      </div>

      {/* K2 · Agenda de frecuentes / búsqueda por celular + Cobro rápido sin cliente */}
      <div className="space-y-3">
        <label className="flex items-center gap-2.5 h-13 px-4 rounded-full bg-[#FFFEFF] border border-[#AFC5F6]/75 text-[#4A5F7E] focus-within:ring-2 focus-within:ring-[#1A3BB0]/30">
          <Search size={18} aria-hidden="true" />
          <input
            value={query}
            onChange={(e) => setQuery(e.target.value.slice(0, 40))}
            type="search"
            inputMode="search"
            autoComplete="off"
            aria-label="Buscar por nombre o celular"
            placeholder="Nombre o celular (9 dígitos)"
            className="flex-1 min-w-0 bg-transparent outline-none text-sm font-medium text-[#0B2545] placeholder:text-[#4A5F7E]/70"
          />
          {query && (
            <button type="button" onClick={() => setQuery('')} aria-label="Borrar búsqueda" className="w-7 h-7 rounded-full bg-[#E6EDFD] text-[#0B2545] flex items-center justify-center cursor-pointer">
              <X size={14} aria-hidden="true" />
            </button>
          )}
        </label>

        {resultCard()}
        {query && !phone && state === 'idle' && (
          <>
            {suggestions.map((r) => (
              <button key={r.phone} type="button" onClick={() => setQuery(r.phone)}
                className="w-full p-3.5 rounded-[20px] kuota-card flex items-center gap-3 text-left cursor-pointer">
                <span className="w-10 h-10 rounded-full bg-[#E6EDFD] text-[#1A3BB0] font-display font-bold flex items-center justify-center">{initials(r.name)}</span>
                <span className="min-w-0 flex-1"><b className="block font-display text-sm font-semibold text-[#0B2545] truncate">{r.name || 'Usuario Kuota'}</b><span className="text-xs text-[#4A5F7E]">Toca para cobrar</span></span>
              </button>
            ))}
            <p className="text-xs text-[#4A5F7E] px-1">
              {hasLetters && suggestions.length === 0 ? 'Sin coincidencias. ' : ''}Ingresa 9 dígitos para buscar en Kuota.
            </p>
          </>
        )}

        <button type="button" onClick={() => onCharge(null)}
          className="w-full h-14 rounded-full lg-btn-primary font-semibold text-sm flex items-center justify-center gap-2 active:scale-[0.98] transition cursor-pointer">
          <Banknote size={18} aria-hidden="true" /> Cobro rápido sin cliente
        </button>

        <button type="button" onClick={() => { setScanError(''); setScanning(true); }}
          className="w-full h-11 rounded-full bg-[#FFFEFF] border border-[#AFC5F6]/70 text-[#0B2545] font-semibold text-xs flex items-center justify-center gap-1.5 cursor-pointer active:scale-[0.98] transition">
          <ScanLine size={15} className="text-[#1A3BB0]" aria-hidden="true" /> Escanear QR Kuota
        </button>
        {scanError && <p role="alert" className="text-xs bg-red-50 text-red-700 border border-red-200 rounded-2xl p-3">{scanError}</p>}
      </div>

      {recents.length > 0 && (
        <section className="kuota-card rounded-[24px] p-4 divide-y divide-[#AFC5F6]/35">
          <h2 className="font-display text-[13px] font-semibold text-[#4A5F7E] pb-2.5 flex items-center gap-1.5">
            <History size={14} aria-hidden="true" /> Recientes
          </h2>
          {recents.map((r) => (
            <button key={r.phone} type="button" onClick={() => setQuery(r.phone)}
              className="w-full py-3 flex items-center gap-3 text-left cursor-pointer active:opacity-80 transition">
              <span className="w-10 h-10 rounded-full bg-[#E6EDFD] text-[#1A3BB0] font-display font-bold flex items-center justify-center shrink-0">{initials(r.name)}</span>
              <span className="min-w-0 flex-1">
                <b className="block font-display text-sm font-semibold text-[#0B2545] truncate">{r.name || 'Contacto'}</b>
                <span className="text-xs text-[#4A5F7E] tabular-nums">+51 ••• ••• {r.phone.slice(-3)}</span>
              </span>
              {r.registered && <ShieldCheck size={16} className="text-[#1A3BB0] shrink-0" aria-label="Tiene Kuota" />}
            </button>
          ))}
        </section>
      )}

      {scanning && (
        <React.Suspense fallback={null}>
          <QrScannerModal onResult={handleScan} onClose={() => setScanning(false)} />
        </React.Suspense>
      )}

      {scanned && (
        <div className="fixed inset-0 z-[67] flex items-end justify-center bg-[#0B2545]/45 backdrop-blur-xs" onClick={() => setScanned(null)}>
          <div ref={scannedRef} role="dialog" aria-modal="true" aria-label="Confirmar pago" onClick={(e) => e.stopPropagation()} className="w-full max-w-md bg-[#FFFEFF] rounded-t-[28px] p-5 pb-7 space-y-3.5">
            <div className="w-10 h-1 rounded-full bg-[#AFC5F6] mx-auto" />
            <p className="font-display text-xs font-semibold text-[#1A3BB0]">Confirma antes de pagar</p>
            <div className="flex items-center gap-3">
              <Avatar url={scanned.info.merchant.avatar_url} name={scanned.info.merchant.name} size={48} rounded="rounded-full" />
              <div className="min-w-0">
                <p className="font-display font-semibold text-[#0B2545] truncate">{scanned.info.merchant.name}</p>
                <p className="text-xs text-[#4A5F7E]">{scanned.info.merchant.verification === 'VERIFIED' ? 'Comercio verificado' : 'Comercio'}{scanned.info.merchant.ruc_masked ? ` · RUC ${scanned.info.merchant.ruc_masked}` : ''}</p>
              </div>
            </div>
            <div className="rounded-[20px] bg-[#E6EDFD] p-4 text-sm space-y-1.5">
              {scanned.info.concept && <div className="flex justify-between gap-3"><span className="text-[#4A5F7E]">Concepto</span><b className="text-right text-[#0B2545]">{scanned.info.concept}</b></div>}
              <div className="flex justify-between gap-3 items-baseline"><span className="font-medium text-[#0B2545]">Total a pagar</span><b className="font-display text-2xl font-bold text-[#1A3BB0] tabular-nums">{soles(scanned.info.amount_cents)}</b></div>
            </div>
            <a href={scanned.url} target="_blank" rel="noopener noreferrer"
              className="w-full h-14 rounded-full lg-btn-primary font-semibold text-sm flex items-center justify-center gap-2">
              Pagar {soles(scanned.info.amount_cents)}
            </a>
            <button type="button" onClick={() => setScanned(null)} className="w-full h-10 text-sm font-semibold text-[#4A5F7E] cursor-pointer">Cancelar</button>
          </div>
        </div>
      )}
    </div>
  );
};
