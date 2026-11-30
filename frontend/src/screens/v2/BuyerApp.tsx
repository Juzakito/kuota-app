// U6 Inicio en espera · U7 Mis preferencias · U8 Mi cuenta (Comprador · "Quiero comprar").
import React, { useEffect, useState } from 'react';
import { API_ORIGIN } from '../../api/client';
import { v2Api, type BuyerProfile } from '../../api/v2';
import { supportDisplay, whatsappLink } from '../../config/support';
import { useToast } from '../../components/toast-context';
import { LoadState } from '../../components/LoadState';
import {
  Bot,
  CheckCircle2,
  Clock,
  ExternalLink,
  KeyRound,
  Lock,
  LogOut,
  MessageCircle,
  Send,
  Shield,
  Sliders,
  Smartphone,
  Sparkles,
  Trash2,
  User,
  Wallet
} from 'lucide-react';

interface BuyerAppProps {
  activeTab: 'buyer_home' | 'buyer_prefs' | 'buyer_account';
  onTabChange: (tab: 'buyer_home' | 'buyer_prefs' | 'buyer_account') => void;
  onLogout: () => void;
  hasCommerceAccount?: boolean;
  onSwitchToCommerce?: () => void;
}

const CATEGORIES = [
  'Ropa y moda',
  'Calzado',
  'Bodega y alimentos',
  'Restaurantes y cafés',
  'Tecnología',
  'Hogar y decoración',
  'Belleza y cuidado',
  'Deportes y mascotas'
];

const FREQUENCIES = [
  { id: 'WEEKLY', label: 'Cada semana' },
  { id: 'BIWEEKLY', label: 'Cada quincena' },
  { id: 'MONTHLY', label: 'Una vez al mes' },
  { id: 'OCCASIONAL', label: 'Ocasional' }
];

export const BuyerApp: React.FC<BuyerAppProps> = ({
  activeTab,
  onTabChange,
  onLogout,
  hasCommerceAccount = false,
  onSwitchToCommerce
}) => {
  const toast = useToast();
  const [profile, setProfile] = useState<BuyerProfile | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState(false);
  const [retryTick, setRetryTick] = useState(0);
  const [saving, setSaving] = useState(false);

  // U7 editable state
  const [categories, setCategories] = useState<string[]>([]);
  const [brands, setBrands] = useState('');
  const [restrictions, setRestrictions] = useState('');
  const [frequency, setFrequency] = useState('WEEKLY');

  // U8 editable state + seguridad (PIN y dispositivos)
  const [fullName, setFullName] = useState('');
  const [email, setEmail] = useState('');
  const [waAuthorized, setWaAuthorized] = useState(true);
  const [showPinForm, setShowPinForm] = useState(false);
  const [curPin, setCurPin] = useState('');
  const [newPin, setNewPin] = useState('');
  const [confirmNewPin, setConfirmNewPin] = useState('');
  const [showDevices, setShowDevices] = useState(false);
  const [devices, setDevices] = useState<Array<{ id: string; device_label: string; last_seen_at: string; revoked_at?: string | null }>>([]);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [deleteReason, setDeleteReason] = useState('');
  const [revokingId, setRevokingId] = useState<string | null>(null);
  const formatPePhone = (p?: string | null) => (!p ? '' : p.startsWith('+') ? p : `+51 ${p}`);

  useEffect(() => {
    let alive = true;
    v2Api
      .getBuyerMe()
      .then((me) => {
        if (!alive) return;
        setProfile(me);
        setLoadError(false);
        setCategories(Array.isArray(me.preferences?.categories) ? me.preferences.categories : []);
        setBrands(me.preferences?.brands_or_tastes || '');
        setRestrictions(me.preferences?.restrictions || '');
        setFrequency(me.preferences?.frequency || 'WEEKLY');
        setFullName(me.full_name || '');
        setEmail(me.email || '');
        setWaAuthorized(Boolean(me.whatsapp_authorized));
      })
      .catch(() => {
        if (alive) {
          setLoadError(true);
          toast.error('No pudimos cargar tu perfil de comprador.');
        }
      })
      .finally(() => {
        if (alive) setLoading(false);
      });
    return () => {
      alive = false;
    };
  }, [toast, retryTick]);

  const savePrefs = async () => {
    setSaving(true);
    try {
      const updated = await v2Api.updateBuyerPreferences({
        categories,
        brands_or_tastes: brands.trim(),
        restrictions: restrictions.trim(),
        frequency
      });
      setProfile(updated);
      toast.success('Preferencias actualizadas');
    } catch (e: any) {
      toast.error(e?.message || 'No pudimos guardar tus preferencias.');
    } finally {
      setSaving(false);
    }
  };

  const saveAccount = async () => {
    if (fullName.trim().length < 2) {
      toast.error('Ingresa tu nombre completo.');
      return;
    }
    setSaving(true);
    try {
      const updated = await v2Api.updateBuyerProfile({
        full_name: fullName.trim(),
        email: email.trim(),
        whatsapp_authorized: waAuthorized
      });
      setProfile(updated);
      toast.success('Datos de tu cuenta guardados');
    } catch (e: any) {
      toast.error(e?.message || 'No pudimos actualizar tu cuenta.');
    } finally {
      setSaving(false);
    }
  };

  const handleDeleteAccount = async () => {
    setSaving(true);
    try {
      await v2Api.deleteBuyerAccount(deleteReason.trim() || 'USER_REQUESTED');
      toast.info('Solicitud de eliminación registrada (Ley 29733).');
      onLogout();
    } catch (e: any) {
      toast.error(e?.message || 'No pudimos eliminar tu cuenta.');
    } finally {
      setSaving(false);
    }
  };

  if ((loading || loadError) && !profile) {
    return (
      <div className="flex-1 flex flex-col justify-center bg-[#f9f9ff] p-4 space-y-3">
        <LoadState
          error={loadError}
          onRetry={() => {
            setLoading(true);
            setLoadError(false);
            setRetryTick((n) => n + 1);
          }}
        />
        {loadError && (
          <button
            type="button"
            onClick={onLogout}
            className="mx-auto px-5 py-2.5 rounded-full bg-white border border-[#c5cfe8] text-xs font-bold text-[#00248b] cursor-pointer"
          >
            Cerrar sesión e ingresar de nuevo
          </button>
        )}
      </div>
    );
  }

  // ── U6 · Inicio del Comprador en lista de espera ─────────────────────────────
  if (activeTab === 'buyer_home') {
    const firstName = (profile?.full_name || 'Comprador').split(' ')[0];
    return (
      <div className="flex-1 p-4 space-y-4 bg-[#f9f9ff] overflow-y-auto pb-8">
        <header className="flex items-center justify-between">
          <div>
            <p className="text-xs font-semibold text-[#4a5f7e]">Hola, {firstName}</p>
            <h1 className="text-xl font-black text-[#0b2545] tracking-tight">Tu acceso Kuota</h1>
          </div>
          <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-amber-100 text-amber-900 text-[10px] font-black">
            <Clock size={12} /> En lista de espera
          </span>
        </header>

        {hasCommerceAccount && onSwitchToCommerce && (
          <button
            type="button"
            onClick={onSwitchToCommerce}
            className="w-full p-3 rounded-2xl bg-[#eff3ff] border border-[#d3dcf2] flex items-center justify-between text-xs font-bold text-[#00248b] cursor-pointer"
          >
            <span>También tienes una cuenta de Comercio</span>
            <span className="underline">Cambiar a Comercio</span>
          </button>
        )}

        {/* Banner estado */}
        <section className="p-4 rounded-3xl bg-gradient-to-br from-[#00248b] to-[#1a3bb0] text-white space-y-2 shadow-md">
          <div className="inline-flex items-center gap-1.5 text-[10px] font-black uppercase tracking-wider bg-white/15 px-2.5 py-1 rounded-full">
            <Sparkles size={12} /> Turno reservado
          </div>
          <h2 className="text-base font-black leading-snug">
            Te avisaremos por WhatsApp apenas abramos tu acceso
          </h2>
          <p className="text-xs text-blue-100 leading-relaxed">
            Mientras tanto, puedes ajustar tus preferencias de compra para que tu agente te conozca desde el primer día.
          </p>
        </section>

        {/* Tarjeta 1: Mi saldo (con candado y explicación tipo recarga de videojuego) */}
        <section className="p-4 rounded-3xl bg-white border border-[#e1e8f8] space-y-2.5 relative">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2.5">
              <div className="w-10 h-10 rounded-2xl bg-slate-100 text-slate-600 flex items-center justify-center">
                <Wallet size={20} />
              </div>
              <div>
                <h3 className="text-sm font-black text-[#0b2545]">Mi saldo Kuota</h3>
                <p className="text-[11px] text-[#4a5f7e]">Próximamente</p>
              </div>
            </div>
            <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-slate-100 text-slate-600 text-[10px] font-black">
              <Lock size={11} /> Bloqueado
            </span>
          </div>
          <p className="text-xs text-[#4a5f7e] leading-relaxed">
            Funciona como monedas o saldo prepagado en un videojuego: compras saldo con tu tarjeta o billetera para pagar más rápido en comercios Kuota (no es una cuenta bancaria ni tiene retiros en efectivo).
          </p>
        </section>

        {/* Tarjeta 2: Mi agente de compras (con candado) */}
        <section className="p-4 rounded-3xl bg-white border border-[#e1e8f8] space-y-2.5">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2.5">
              <div className="w-10 h-10 rounded-2xl bg-slate-100 text-slate-600 flex items-center justify-center">
                <Bot size={20} />
              </div>
              <div>
                <h3 className="text-sm font-black text-[#0b2545]">Mi agente de compras</h3>
                <p className="text-[11px] text-[#4a5f7e]">Próximamente</p>
              </div>
            </div>
            <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-slate-100 text-slate-600 text-[10px] font-black">
              <Lock size={11} /> Bloqueado
            </span>
          </div>
          <p className="text-xs text-[#4a5f7e] leading-relaxed">
            Pídele por WhatsApp lo que necesitas y cotizará directamente con comercios verificados según tus gustos, tallas y presupuesto.
          </p>
        </section>

        {/* Tarjeta 3: Mis preferencias (ACTIVA) */}
        <button
          type="button"
          onClick={() => onTabChange('buyer_prefs')}
          className="w-full p-4 rounded-3xl bg-white border-2 border-[#1a3bb0]/25 hover:border-[#1a3bb0] transition text-left space-y-2 shadow-xs cursor-pointer"
        >
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2.5">
              <div className="w-10 h-10 rounded-2xl bg-[#eff3ff] text-[#1a3bb0] flex items-center justify-center">
                <Sliders size={20} />
              </div>
              <div>
                <h3 className="text-sm font-black text-[#0b2545]">Mis preferencias</h3>
                <p className="text-[11px] text-emerald-700 font-bold">Activo · Editar ahora</p>
              </div>
            </div>
            <CheckCircle2 size={18} className="text-emerald-600" />
          </div>
          <p className="text-xs text-[#4a5f7e]">
            {categories.length > 0
              ? `Categorías elegidas: ${categories.slice(0, 3).join(', ')}${categories.length > 3 ? ` +${categories.length - 3}` : ''}.`
              : 'Agrega tus categorías y gustos favoritos.'}
          </p>
        </button>
      </div>
    );
  }

  // ── U7 · Mis preferencias (editable) ─────────────────────────────────────────
  if (activeTab === 'buyer_prefs') {
    return (
      <div className="flex-1 p-4 space-y-4 bg-[#f9f9ff] overflow-y-auto pb-8">
        <div>
          <h1 className="text-lg font-black text-[#0b2545]">Mis preferencias</h1>
          <p className="text-xs text-[#4a5f7e]">Tu futuro agente usará esta información para recomendarte mejor.</p>
        </div>

        <section className="p-4 rounded-3xl bg-white border border-[#e1e8f8] space-y-3">
          <h2 className="text-xs font-black uppercase tracking-wider text-[#4a5f7e]">Categorías de interés</h2>
          <div className="flex flex-wrap gap-2">
            {CATEGORIES.map((cat) => {
              const active = categories.includes(cat);
              return (
                <button
                  key={cat}
                  type="button"
                  onClick={() =>
                    setCategories((prev) => (prev.includes(cat) ? prev.filter((c) => c !== cat) : [...prev, cat]))
                  }
                  className={`px-3 py-1.5 rounded-2xl text-xs font-bold border transition cursor-pointer ${
                    active
                      ? 'bg-[#1a3bb0] text-white border-[#1a3bb0]'
                      : 'bg-[#f9f9ff] text-[#151c27] border-[#d3dcf2]'
                  }`}
                >
                  {cat}
                </button>
              );
            })}
          </div>
        </section>

        <section className="p-4 rounded-3xl bg-white border border-[#e1e8f8] space-y-3">
          <label className="block space-y-1">
            <span className="text-xs font-bold text-[#0b2545]">Marcas, gustos o tallas</span>
            <textarea
              rows={3}
              value={brands}
              onChange={(e) => setBrands(e.target.value)}
              placeholder="Ej. Ropa algodón pima, café orgánico, entregas en Miraflores…"
              className="w-full p-3 rounded-2xl bg-[#f9f9ff] border border-[#d3dcf2] text-xs outline-none focus:ring-2 focus:ring-[#1a3bb0]/40"
            />
          </label>
          <label className="block space-y-1">
            <span className="text-xs font-bold text-[#0b2545]">Restricciones o notas</span>
            <input
              type="text"
              value={restrictions}
              onChange={(e) => setRestrictions(e.target.value)}
              placeholder="Ej. Sin azúcar, alergias, horario preferido"
              className="w-full h-11 px-3.5 rounded-2xl bg-[#f9f9ff] border border-[#d3dcf2] text-xs outline-none focus:ring-2 focus:ring-[#1a3bb0]/40"
            />
          </label>
          <div className="space-y-1.5">
            <span className="text-xs font-bold text-[#0b2545] block">Frecuencia de compra</span>
            <div className="grid grid-cols-2 gap-2">
              {FREQUENCIES.map((f) => (
                <button
                  key={f.id}
                  type="button"
                  onClick={() => setFrequency(f.id)}
                  className={`p-2.5 rounded-xl border text-xs font-bold cursor-pointer ${
                    frequency === f.id
                      ? 'bg-[#eff3ff] border-[#1a3bb0] text-[#00248b]'
                      : 'bg-white border-[#e1e8f8] text-[#4a5f7e]'
                  }`}
                >
                  {f.label}
                </button>
              ))}
            </div>
          </div>
        </section>

        <button
          type="button"
          disabled={saving}
          onClick={() => void savePrefs()}
          className="w-full h-12 rounded-full bg-gradient-to-r from-[#00248b] to-[#1a3bb0] text-white font-bold text-sm shadow-md cursor-pointer disabled:opacity-60"
        >
          {saving ? 'Guardando…' : 'Guardar cambios'}
        </button>
      </div>
    );
  }

  // ── U8 · Mi cuenta del Comprador ─────────────────────────────────────────────
  return (
    <div className="flex-1 p-4 space-y-4 bg-[#f9f9ff] overflow-y-auto pb-8">
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-lg font-black text-[#0b2545]">Mi cuenta</h1>
          <p className="text-xs text-[#4a5f7e]">{formatPePhone(profile?.phone)}</p>
        </div>
        <div className="w-10 h-10 rounded-full bg-[#1a3bb0] text-white flex items-center justify-center">
          <User size={18} />
        </div>
      </div>

      <section className="p-4 rounded-3xl bg-white border border-[#e1e8f8] space-y-3">
        <h2 className="text-xs font-black uppercase tracking-wider text-[#4a5f7e]">Tus datos</h2>
        <label className="block space-y-1">
          <span className="text-[11px] font-bold text-[#4a5f7e]">Nombre completo</span>
          <input
            type="text"
            value={fullName}
            onChange={(e) => setFullName(e.target.value)}
            className="w-full h-11 px-3.5 rounded-xl bg-[#f9f9ff] border border-[#d3dcf2] text-xs font-semibold"
          />
        </label>
        <label className="block space-y-1">
          <span className="text-[11px] font-bold text-[#4a5f7e]">Correo electrónico</span>
          <input
            type="email"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            placeholder="Opcional"
            className="w-full h-11 px-3.5 rounded-xl bg-[#f9f9ff] border border-[#d3dcf2] text-xs font-semibold"
          />
        </label>
        <label className="flex items-center justify-between p-3 rounded-2xl bg-[#eff3ff] cursor-pointer">
          <span className="flex items-center gap-2 text-xs font-bold text-[#0b2545]">
            <MessageCircle size={16} className="text-emerald-700" />
            WhatsApp conectado
          </span>
          <input
            type="checkbox"
            checked={waAuthorized}
            onChange={(e) => setWaAuthorized(e.target.checked)}
            className="w-4 h-4 accent-[#1a3bb0]"
          />
        </label>
        <button
          type="button"
          disabled={saving}
          onClick={() => void saveAccount()}
          className="w-full h-11 rounded-full bg-[#1a3bb0] text-white text-xs font-bold cursor-pointer disabled:opacity-60"
        >
          {saving ? 'Guardando…' : 'Actualizar datos'}
        </button>
      </section>

      {/* U8 · Seguridad del comprador: Cambiar PIN + Dispositivos vinculados */}
      <section className="p-4 rounded-3xl bg-white border border-[#e1e8f8] space-y-2.5">
        <h2 className="text-xs font-black uppercase tracking-wider text-[#4a5f7e]">Seguridad</h2>

        <button
          type="button"
          onClick={() => setShowPinForm((v) => !v)}
          className="w-full flex items-center justify-between p-3 rounded-2xl bg-[#eff3ff] text-xs font-bold text-[#0b2545] cursor-pointer"
        >
          <span className="flex items-center gap-2">
            <KeyRound size={15} className="text-[#1a3bb0]" /> Cambiar PIN de 6 dígitos
          </span>
          <span className="text-[#1a3bb0]">{showPinForm ? 'Ocultar' : 'Cambiar'}</span>
        </button>

        {showPinForm && (
          <div className="p-3 rounded-2xl bg-[#f9f9ff] border border-[#d3dcf2] space-y-2">
            <input
              type="password"
              inputMode="numeric"
              maxLength={6}
              value={curPin}
              onChange={(e) => setCurPin(e.target.value.replace(/\D/g, '').slice(0, 6))}
              placeholder="PIN actual (6 dígitos)"
              className="w-full h-10 px-3 rounded-xl bg-white border border-[#c5cfe8] text-xs font-mono tracking-widest"
            />
            <input
              type="password"
              inputMode="numeric"
              maxLength={6}
              value={newPin}
              onChange={(e) => setNewPin(e.target.value.replace(/\D/g, '').slice(0, 6))}
              placeholder="Nuevo PIN (6 dígitos)"
              className="w-full h-10 px-3 rounded-xl bg-white border border-[#c5cfe8] text-xs font-mono tracking-widest"
            />
            <input
              type="password"
              inputMode="numeric"
              maxLength={6}
              value={confirmNewPin}
              onChange={(e) => setConfirmNewPin(e.target.value.replace(/\D/g, '').slice(0, 6))}
              placeholder="Confirma tu nuevo PIN"
              className="w-full h-10 px-3 rounded-xl bg-white border border-[#c5cfe8] text-xs font-mono tracking-widest"
            />
            {confirmNewPin.length === 6 && confirmNewPin !== newPin && (
              <p className="text-[11px] font-bold text-red-600">Los PIN no coinciden.</p>
            )}
            <button
              type="button"
              disabled={saving || curPin.length !== 6 || newPin.length !== 6 || confirmNewPin !== newPin}
              onClick={async () => {
                if (newPin !== confirmNewPin) {
                  toast.error('El nuevo PIN y su confirmación no coinciden.');
                  return;
                }
                setSaving(true);
                try {
                  await v2Api.changeBuyerPin(curPin, newPin);
                  setCurPin('');
                  setNewPin('');
                  setConfirmNewPin('');
                  setShowPinForm(false);
                  toast.success('PIN de comprador actualizado.');
                } catch (e: any) {
                  toast.error(e?.message || 'No pudimos cambiar tu PIN.');
                } finally {
                  setSaving(false);
                }
              }}
              className="w-full h-10 rounded-full bg-[#1a3bb0] text-white text-xs font-bold cursor-pointer disabled:opacity-50"
            >
              Guardar nuevo PIN
            </button>
          </div>
        )}

        <button
          type="button"
          onClick={async () => {
            const next = !showDevices;
            setShowDevices(next);
            if (next) {
              const r = await v2Api.getBuyerDevices().catch(() => ({ data: [] }));
              setDevices(r.data ?? []);
            }
          }}
          className="w-full flex items-center justify-between p-3 rounded-2xl bg-[#eff3ff] text-xs font-bold text-[#0b2545] cursor-pointer"
        >
          <span className="flex items-center gap-2">
            <Smartphone size={15} className="text-[#1a3bb0]" /> Dispositivos vinculados
          </span>
          <span className="text-[#1a3bb0]">{showDevices ? 'Ocultar' : 'Ver'}</span>
        </button>

        {showDevices && (
          <div className="space-y-1.5">
            {devices.length === 0 ? (
              <p className="text-[11px] text-[#4a5f7e] px-2">Solo este dispositivo tiene sesión activa.</p>
            ) : (
              devices.map((d) => (
                <div key={d.id} className="p-2.5 rounded-xl bg-[#f9f9ff] border border-[#e1e8f8] flex items-center justify-between text-xs">
                  <div>
                    <p className="font-bold text-[#0b2545]">{d.device_label}</p>
                    <p className="text-[10px] text-[#4a5f7e]">Último acceso: {d.last_seen_at?.slice(0, 16).replace('T', ' ')}</p>
                  </div>
                  {d.revoked_at ? (
                    <span className="text-[10px] font-bold text-slate-500">Cerrado</span>
                  ) : (
                    <button
                      type="button"
                      disabled={revokingId === d.id}
                      onClick={async () => {
                        setRevokingId(d.id);
                        try {
                          await v2Api.revokeBuyerDevice(d.id);
                          setDevices((prev) => prev.map((x) => (x.id === d.id ? { ...x, revoked_at: new Date().toISOString() } : x)));
                          toast.info('Dispositivo desvinculado.');
                        } catch (e: any) {
                          toast.error(e?.message || 'No pudimos desvincular el dispositivo.');
                        } finally {
                          setRevokingId(null);
                        }
                      }}
                      className="text-[10px] font-bold text-red-600 cursor-pointer disabled:opacity-50"
                    >
                      {revokingId === d.id ? 'Cerrando…' : 'Desvincular'}
                    </button>
                  )}
                </div>
              ))
            )}
          </div>
        )}
      </section>

      <section className="p-4 rounded-3xl bg-white border border-[#e1e8f8] space-y-2">
        <h2 className="text-xs font-black uppercase tracking-wider text-[#4a5f7e]">Soporte y legal</h2>
        <a
          href={whatsappLink('Hola Kuota, tengo una consulta sobre mi cuenta de comprador (lista de espera).')}
          target="_blank"
          rel="noopener noreferrer"
          className="w-full flex items-center justify-between p-3 rounded-2xl bg-[#00248b] text-white text-xs font-bold"
        >
          <span className="flex items-center gap-2">
            <Send size={15} /> Soporte WhatsApp ({supportDisplay()})
          </span>
          <ExternalLink size={14} />
        </a>
        <a
          href={`${API_ORIGIN}/legal/privacidad`}
          target="_blank"
          rel="noopener noreferrer"
          className="w-full flex items-center justify-between p-2.5 rounded-xl hover:bg-[#eff3ff] text-xs font-medium text-[#151c27]"
        >
          <span className="flex items-center gap-2">
            <Shield size={15} className="text-[#4a5f7e]" /> Privacidad y Ley 29733
          </span>
          <ExternalLink size={14} className="text-[#4a5f7e]" />
        </a>
        <a
          href={`${API_ORIGIN}/legal/terminos`}
          target="_blank"
          rel="noopener noreferrer"
          className="w-full flex items-center justify-between p-2.5 rounded-xl hover:bg-[#eff3ff] text-xs font-medium text-[#151c27]"
        >
          <span className="flex items-center gap-2">
            <Shield size={15} className="text-[#4a5f7e]" /> Términos y condiciones
          </span>
          <ExternalLink size={14} className="text-[#4a5f7e]" />
        </a>
      </section>

      <section className="p-4 rounded-3xl bg-white border border-[#e1e8f8] space-y-2.5">
        <button
          type="button"
          onClick={onLogout}
          className="w-full h-11 rounded-2xl bg-[#eff3ff] text-[#00248b] text-xs font-bold flex items-center justify-center gap-2 cursor-pointer"
        >
          <LogOut size={15} /> Cerrar sesión
        </button>

        {!confirmDelete ? (
          <button
            type="button"
            onClick={() => setConfirmDelete(true)}
            className="w-full h-10 rounded-2xl bg-red-50 text-red-700 text-xs font-bold flex items-center justify-center gap-2 cursor-pointer"
          >
            <Trash2 size={15} /> Eliminar mi cuenta (Ley 29733)
          </button>
        ) : (
          <div className="p-3 rounded-2xl bg-red-50 border border-red-200 space-y-2">
            <p className="text-xs font-bold text-red-800">¿Seguro que deseas eliminar tu cuenta de comprador?</p>
            <input
              type="text"
              value={deleteReason}
              onChange={(e) => setDeleteReason(e.target.value)}
              placeholder="Motivo (opcional)"
              className="w-full h-9 px-3 rounded-xl bg-white border border-red-200 text-xs"
            />
            <div className="flex gap-2">
              <button
                type="button"
                onClick={() => setConfirmDelete(false)}
                className="flex-1 h-9 rounded-xl bg-white text-xs font-bold text-[#4a5f7e] cursor-pointer"
              >
                Cancelar
              </button>
              <button
                type="button"
                disabled={saving}
                onClick={() => void handleDeleteAccount()}
                className="flex-1 h-9 rounded-xl bg-red-600 text-white text-xs font-bold cursor-pointer"
              >
                Confirmar eliminación
              </button>
            </div>
          </div>
        )}
      </section>
    </div>
  );
};
