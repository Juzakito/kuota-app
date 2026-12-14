// G1 · Conectar WhatsApp del Agente (v5.15 · 1 toque 100% en backend, sin OpenWA).
import React, { useEffect, useState } from 'react';
import { v2Api, type AgentOverview } from '../../api/v2';
import { useToast } from '../../components/toast-context';
import { CheckCircle2, ChevronDown, ChevronUp, Copy, ExternalLink, MessageCircle, ShieldCheck } from 'lucide-react';

interface AgentConnectPanelProps {
  overview: AgentOverview;
  onRefreshOverview: () => void;
  onOpenAiStudio: () => void;
}

export const AgentConnectPanel: React.FC<AgentConnectPanelProps> = ({
  overview,
  onRefreshOverview,
  onOpenAiStudio
}) => {
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  const [waPhone, setWaPhone] = useState(() => (overview.config.whatsapp_phone || '').replace(/\D/g, '').replace(/^51(?=\d{9}$)/, ''));
  const [verifyUrl, setVerifyUrl] = useState<string | null>(null);
  const [verifyCode, setVerifyCode] = useState<string | null>(null);
  const [embeddedUrl, setEmbeddedUrl] = useState<string | null>(null);
  const [embeddedReady, setEmbeddedReady] = useState(false);
  const [waitingReturn, setWaitingReturn] = useState(false);

  const [showAdvanced, setShowAdvanced] = useState(false);
  const [metaPhoneId, setMetaPhoneId] = useState(() => overview.meta_cloud?.phone_number_id || '');
  const [metaWabaId, setMetaWabaId] = useState(() => overview.meta_cloud?.waba_id || '');
  const [metaToken, setMetaToken] = useState('');

  const isConnected = Boolean(overview.config.whatsapp_connected || overview.meta_cloud?.has_custom_token);
  const isMetaLive = Boolean(overview.meta_cloud?.live);

  useEffect(() => {
    v2Api
      .getWhatsAppStatus()
      .then((st) => {
        setEmbeddedReady(Boolean(st.embedded_signup_ready));
        setEmbeddedUrl(st.embedded_signup_url || null);
      })
      .catch(() => {});
  }, []);

  // Sincronización automática al volver de WhatsApp o de Meta OAuth (sin copiar códigos)
  useEffect(() => {
    if (!waitingReturn) return;
    const check = () => {
      v2Api
        .getWhatsAppStatus()
        .then((st) => {
          if (st.connected) {
            setWaitingReturn(false);
            setVerifyUrl(null);
            setVerifyCode(null);
            toast.success('WhatsApp conectado en vivo.');
            onRefreshOverview();
          }
        })
        .catch(() => {});
    };
    const onFocus = () => check();
    window.addEventListener('focus', onFocus);
    const timer = window.setInterval(check, 3500);
    return () => {
      window.removeEventListener('focus', onFocus);
      window.clearInterval(timer);
    };
  }, [waitingReturn, onRefreshOverview, toast]);

  const handleQuickConnect = async () => {
    if (waPhone.length !== 9 || !waPhone.startsWith('9')) {
      toast.error('Ingresa tu celular WhatsApp de 9 dígitos.');
      return;
    }
    setBusy(true);
    try {
      const r = await v2Api.quickConnectWhatsApp(waPhone);
      setVerifyUrl(r.whatsapp_verify_url);
      setVerifyCode(r.verification_code);
      if (r.embedded_signup_ready && r.embedded_signup_url) {
        setEmbeddedReady(true);
        setEmbeddedUrl(r.embedded_signup_url);
      }
      toast.success(
        r.confirmation_sent
          ? `WhatsApp vinculado (${r.whatsapp_phone}). Revisa tu chat.`
          : `Número vinculado (${r.whatsapp_phone}).`
      );
      onRefreshOverview();
    } catch (e: any) {
      toast.error(e?.message || 'No pudimos conectar tu WhatsApp.');
    } finally {
      setBusy(false);
    }
  };

  const handleOpenMetaOneClick = () => {
    if (!embeddedUrl) return;
    setWaitingReturn(true);
    window.open(embeddedUrl, '_blank', 'noopener');
    toast.info('Autoriza tu WhatsApp Business y volverás automáticamente a Kuota.');
  };

  const handleDisconnect = async () => {
    setBusy(true);
    try {
      await v2Api.disconnectWhatsApp();
      setVerifyUrl(null);
      setVerifyCode(null);
      setWaitingReturn(false);
      toast.info('WhatsApp desconectado.');
      onRefreshOverview();
    } catch (e: any) {
      toast.error(e?.message || 'No pudimos desconectar.');
    } finally {
      setBusy(false);
    }
  };

  const handleSaveManualMeta = async () => {
    setBusy(true);
    try {
      const cleanedToken = metaToken.trim().replace(/^bearer\s+/i, '').replace(/\s+/g, '');
      const saved = await v2Api.saveAgentMetaCloud({
        phone_number_id: metaPhoneId.trim(),
        waba_id: metaWabaId.trim() || undefined,
        access_token: cleanedToken,
        display_phone: waPhone || undefined
      });
      setMetaToken('');
      setShowAdvanced(false);
      toast.success(saved.verified_name ? `Conectado a ${saved.verified_name}.` : 'WhatsApp Business API conectado.');
      onRefreshOverview();
    } catch (e: any) {
      toast.error(e?.message || 'Revisa tu Phone Number ID y Access Token (EAA…).');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-4">
      {/* Tarjeta principal · Conexión fácil en 1 toque */}
      <section className="kuota-card rounded-[24px] p-5 space-y-4">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-3 min-w-0">
            <div className="w-11 h-11 rounded-full bg-[#E6EDFD] text-[#1A3BB0] flex items-center justify-center shrink-0">
              <MessageCircle size={20} />
            </div>
            <div className="min-w-0">
              <h2 className="font-display text-base font-bold text-[#0B2545] truncate">Conectar WhatsApp</h2>
              <p className="text-xs text-[#4A5F7E]">Conexión directa gestionada por Kuota</p>
            </div>
          </div>
          <span
            className={`px-3 py-1 rounded-full text-xs font-semibold shrink-0 ${
              isConnected ? 'bg-[#1A3BB0] text-white' : 'bg-[#E6EDFD] text-[#4A5F7E]'
            }`}
          >
            {isConnected ? (isMetaLive ? 'En vivo' : 'Vinculado') : 'Pendiente'}
          </span>
        </div>

        {isConnected ? (
          <div className="space-y-3">
            <div className="p-4 rounded-[20px] kuota-card-soft flex items-center justify-between gap-3">
              <div className="min-w-0">
                <p className="font-display text-sm font-semibold text-[#0B2545]">Número activo</p>
                <p className="text-sm font-semibold text-[#1A3BB0] tabular-nums mt-0.5">
                  {overview.meta_cloud?.display_phone || overview.config.whatsapp_phone || 'Conectado'}
                </p>
              </div>
              <CheckCircle2 size={22} className="text-[#1A3BB0] shrink-0" />
            </div>

            {verifyUrl && verifyCode && !isMetaLive && (
              <div className="p-4 rounded-[20px] bg-[#E6EDFD]/70 border border-[#AFC5F6]/70 space-y-2.5">
                <p className="text-xs text-[#0B2545] leading-snug">
                  Confirma tu línea enviando el código <strong className="font-mono">{verifyCode}</strong> en 1 toque:
                </p>
                <a
                  href={verifyUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  onClick={() => setWaitingReturn(true)}
                  className="w-full h-12 rounded-full lg-btn-primary text-white text-sm font-semibold flex items-center justify-center gap-2"
                >
                  <ExternalLink size={16} /> Confirmar en WhatsApp
                </a>
              </div>
            )}

            {embeddedReady && embeddedUrl && !overview.meta_cloud?.has_custom_token && (
              <button
                type="button"
                disabled={busy}
                onClick={handleOpenMetaOneClick}
                className="w-full h-12 rounded-full bg-[#E6EDFD] text-[#1A3BB0] text-sm font-semibold flex items-center justify-center gap-2 cursor-pointer"
              >
                <ShieldCheck size={16} /> Vincular WhatsApp Business oficial (1 clic)
              </button>
            )}

            <button
              type="button"
              disabled={busy}
              onClick={() => void handleDisconnect()}
              className="w-full h-11 rounded-full bg-[#FFFEFF] border border-[#AFC5F6] text-[#4A5F7E] text-xs font-semibold cursor-pointer disabled:opacity-60"
            >
              Cambiar o desconectar número
            </button>
          </div>
        ) : (
          <div className="space-y-3.5">
            {embeddedReady && embeddedUrl && (
              <button
                type="button"
                disabled={busy}
                onClick={handleOpenMetaOneClick}
                className="w-full h-14 rounded-full lg-btn-primary text-white text-sm font-semibold flex items-center justify-center gap-2 cursor-pointer disabled:opacity-60"
              >
                <ShieldCheck size={18} /> Conectar WhatsApp Business (1 clic)
              </button>
            )}

            <div className="space-y-1.5">
              <label htmlFor="wa-connect-phone" className="font-display text-xs font-semibold text-[#0B2545]">
                Tu número de WhatsApp
              </label>
              <div className="flex items-center gap-2 h-13 px-4 rounded-[16px] bg-[#E6EDFD]/60 border border-[#AFC5F6]">
                <span className="text-sm font-semibold text-[#4A5F7E] tabular-nums">+51</span>
                <input
                  id="wa-connect-phone"
                  type="tel"
                  inputMode="numeric"
                  maxLength={9}
                  value={waPhone}
                  onChange={(e) => setWaPhone(e.target.value.replace(/\D/g, '').slice(0, 9))}
                  placeholder="933 643 445"
                  className="flex-1 bg-transparent outline-none text-base font-semibold text-[#0B2545] tabular-nums"
                />
              </div>
            </div>

            <button
              type="button"
              disabled={busy || waPhone.length !== 9}
              onClick={() => void handleQuickConnect()}
              className="w-full h-14 rounded-full lg-btn-primary text-white text-sm font-semibold cursor-pointer disabled:opacity-50"
            >
              {busy ? 'Conectando…' : 'Conectar WhatsApp'}
            </button>
          </div>
        )}
      </section>

      {/* Opción avanzada colapsable para credenciales Meta propias */}
      <section className="kuota-card rounded-[24px] p-4 space-y-3">
        <button
          type="button"
          onClick={() => setShowAdvanced((v) => !v)}
          className="w-full flex items-center justify-between text-left cursor-pointer"
        >
          <span className="font-display text-sm font-semibold text-[#0B2545]">Configuración avanzada (Meta API)</span>
          {showAdvanced ? <ChevronUp size={18} className="text-[#4A5F7E]" /> : <ChevronDown size={18} className="text-[#4A5F7E]" />}
        </button>

        {showAdvanced && (
          <div className="space-y-3 pt-1">
            {overview.meta_cloud?.webhook_url && (
              <div className="p-3 rounded-[16px] bg-[#E6EDFD]/65 border border-[#AFC5F6]/60 space-y-1 text-xs">
                <div className="flex items-center justify-between">
                  <span className="font-semibold text-[#4A5F7E]">Webhook URL</span>
                  <button
                    type="button"
                    onClick={() => {
                      void navigator.clipboard?.writeText(overview.meta_cloud!.webhook_url);
                      toast.success('Webhook copiado');
                    }}
                    className="inline-flex items-center gap-1 text-[#1A3BB0] font-semibold cursor-pointer"
                  >
                    <Copy size={12} /> Copiar
                  </button>
                </div>
                <p className="font-mono text-[11px] text-[#0B2545] break-all">{overview.meta_cloud.webhook_url}</p>
              </div>
            )}

            <input
              value={metaPhoneId}
              onChange={(e) => setMetaPhoneId(e.target.value.replace(/\D/g, ''))}
              placeholder="Phone Number ID"
              className="w-full h-12 px-4 rounded-[16px] border border-[#AFC5F6] bg-[#FFFEFF] text-sm font-mono text-[#0B2545]"
            />
            <input
              value={metaWabaId}
              onChange={(e) => setMetaWabaId(e.target.value.replace(/\D/g, ''))}
              placeholder="WABA ID (opcional)"
              className="w-full h-12 px-4 rounded-[16px] border border-[#AFC5F6] bg-[#FFFEFF] text-sm font-mono text-[#0B2545]"
            />
            <input
              type="password"
              value={metaToken}
              onChange={(e) => setMetaToken(e.target.value)}
              placeholder="Access Token (EAA…)"
              className="w-full h-12 px-4 rounded-[16px] border border-[#AFC5F6] bg-[#FFFEFF] text-sm font-mono text-[#0B2545]"
            />
            <button
              type="button"
              disabled={busy || !metaPhoneId || !metaToken}
              onClick={() => void handleSaveManualMeta()}
              className="w-full h-12 rounded-full lg-btn-primary text-white text-sm font-semibold cursor-pointer disabled:opacity-50"
            >
              {busy ? 'Validando…' : 'Guardar credenciales'}
            </button>
          </div>
        )}
      </section>

      <button
        type="button"
        onClick={onOpenAiStudio}
        className="w-full h-12 rounded-full bg-[#FFFEFF] border border-[#AFC5F6] text-[#0B2545] font-semibold text-sm cursor-pointer"
      >
        Configurar IA, horarios y filtros →
      </button>
    </div>
  );
};
