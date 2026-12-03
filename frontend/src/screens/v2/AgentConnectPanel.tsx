// G1 · Conectar WhatsApp del Agente (OpenWA por código de 8 dígitos / QR + Meta WhatsApp Cloud API avanzado).
// Kuota v4.5 · Extraído de AgentScreen.tsx para modularizar el monolito del Agente.
import React, { useEffect, useState } from 'react';
import { v2Api, type AgentOverview } from '../../api/v2';
import { useToast } from '../../components/toast-context';
import { CheckCircle2, Copy } from 'lucide-react';

interface AgentConnectPanelProps {
  overview: AgentOverview;
  onRefreshOverview: () => void;
  onOpenAiStudio: () => void;
}

export const AgentConnectPanel: React.FC<AgentConnectPanelProps> = ({ overview, onRefreshOverview, onOpenAiStudio }) => {
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  const [waPhone, setWaPhone] = useState(() => (overview.config.whatsapp_phone || '').replace(/^\+51/, ''));
  const [openWaMode, setOpenWaMode] = useState<'code' | 'qr'>('code');
  const [openWaQr, setOpenWaQr] = useState<string | null>(null);
  const [openWaPairingCode, setOpenWaPairingCode] = useState<string | null>(null);
  const [openWaStatus, setOpenWaStatus] = useState<string>(() => overview.openwa?.status || 'disconnected');
  const [openWaPolling, setOpenWaPolling] = useState(false);
  const [showCustomOpenWa, setShowCustomOpenWa] = useState(false);
  const [customOpenWaUrl, setCustomOpenWaUrl] = useState(() => overview.openwa?.custom_base_url || '');
  const [customOpenWaKey, setCustomOpenWaKey] = useState('');
  const [showMetaAdvanced, setShowMetaAdvanced] = useState(() =>
    Boolean(overview.meta_cloud?.has_custom_token && !overview.openwa?.live)
  );
  const [metaPhoneId, setMetaPhoneId] = useState(() => overview.meta_cloud?.phone_number_id || '');
  const [metaWabaId, setMetaWabaId] = useState(() => overview.meta_cloud?.waba_id || '');
  const [metaToken, setMetaToken] = useState('');
  const [embeddedCfg, setEmbeddedCfg] = useState<{
    configured: boolean;
    oauth_url: string | null;
    webhook_url: string;
    verify_token_hint: string;
  } | null>(null);
  const [embeddedCode, setEmbeddedCode] = useState('');

  useEffect(() => {
    v2Api.getMetaEmbeddedSignupConfig().then(setEmbeddedCfg).catch(() => {});
  }, []);

  // Polling suave cada 3 s mientras el comercio vincula su WhatsApp por QR o código OpenWA
  useEffect(() => {
    if (!openWaPolling || overview.openwa?.live) return;
    const timer = window.setInterval(() => {
      v2Api
        .getOpenWaStatus()
        .then((st) => {
          setOpenWaStatus(st.status);
          if (st.qr_code) setOpenWaQr(st.qr_code);
          if (st.connected) {
            setOpenWaPolling(false);
            setOpenWaQr(null);
            setOpenWaPairingCode(null);
            toast.success(`¡WhatsApp conectado en vivo vía OpenWA${st.phone ? ` (+${st.phone})` : ''}!`);
            onRefreshOverview();
          }
        })
        .catch(() => {});
    }, 3000);
    return () => window.clearInterval(timer);
  }, [openWaPolling, overview.openwa?.live, onRefreshOverview, toast]);

  const handleOpenWaQr = async () => {
    setBusy(true);
    try {
      const r = await v2Api.connectOpenWa({
        phone_number: waPhone || undefined,
        custom_base_url: customOpenWaUrl.trim() || undefined,
        custom_api_key: customOpenWaKey.trim() || undefined
      });
      setOpenWaStatus(r.status);
      if (r.connected) {
        setOpenWaPolling(false);
        setOpenWaQr(null);
        toast.success('¡Tu WhatsApp ya está conectado en vivo vía OpenWA!');
        onRefreshOverview();
      } else {
        setOpenWaQr(r.qr_code);
        setOpenWaPairingCode(null);
        setOpenWaPolling(true);
        toast.info(
          r.qr_code
            ? 'Escanea este QR desde WhatsApp → Dispositivos vinculados.'
            : 'Iniciando sesión OpenWA… el QR aparecerá en unos segundos.'
        );
      }
    } catch (e: any) {
      toast.error(e?.message || 'No pudimos conectar con OpenWA.');
    } finally {
      setBusy(false);
    }
  };

  const handleOpenWaPairingCode = async () => {
    if (waPhone.length !== 9) {
      toast.error('Ingresa tu celular WhatsApp de 9 dígitos (ej. 933643445).');
      return;
    }
    setBusy(true);
    try {
      const r = await v2Api.requestOpenWaPairingCode({
        phone_number: waPhone,
        custom_base_url: customOpenWaUrl.trim() || undefined,
        custom_api_key: customOpenWaKey.trim() || undefined
      });
      setOpenWaStatus(r.status);
      if (r.already_connected) {
        setOpenWaPolling(false);
        toast.success('¡Tu WhatsApp ya está conectado en vivo vía OpenWA!');
        onRefreshOverview();
      } else {
        setOpenWaPairingCode(r.formatted_code || r.pairing_code);
        setOpenWaQr(null);
        setOpenWaPolling(true);
        toast.success('Código listo. Pégalo en WhatsApp → Dispositivos vinculados → Vincular con número.');
      }
    } catch (e: any) {
      toast.error(e?.message || 'No pudimos generar el código de vinculación en OpenWA.');
    } finally {
      setBusy(false);
    }
  };

  const handleDisconnectOpenWa = async () => {
    setBusy(true);
    try {
      await v2Api.disconnectOpenWa(false);
      setOpenWaPolling(false);
      setOpenWaQr(null);
      setOpenWaPairingCode(null);
      setOpenWaStatus('disconnected');
      toast.info('Sesión OpenWA desconectada.');
      onRefreshOverview();
    } catch (e: any) {
      toast.error(e?.message || 'No pudimos desconectar OpenWA.');
    } finally {
      setBusy(false);
    }
  };

  const handleExchangeEmbeddedCode = async () => {
    if (!embeddedCode.trim()) return;
    setBusy(true);
    try {
      const r = await v2Api.exchangeMetaEmbeddedSignup({
        code: embeddedCode.trim(),
        waba_id: metaWabaId.trim() || undefined,
        phone_number_id: metaPhoneId.trim() || undefined,
        display_phone: waPhone || undefined
      });
      setEmbeddedCode('');
      toast.success(
        `¡WhatsApp Business conectado automáticamente (${r.phone_number_id})${r.webhook_subscribed ? ' y webhook suscrito' : ''}!`
      );
      onRefreshOverview();
    } catch (e: any) {
      toast.error(e?.message || 'No pudimos completar Meta Embedded Signup.');
    } finally {
      setBusy(false);
    }
  };

  const handleSaveMetaCloud = async () => {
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
      toast.success(
        saved.verified_name
          ? `¡Meta Cloud API verificado (${saved.verified_name})! Ya puedes tocar «Probar WhatsApp».`
          : '¡Meta WhatsApp Cloud API conectado! El chat opera directo en WhatsApp.'
      );
      onRefreshOverview();
    } catch (e: any) {
      toast.error(e?.message || 'Revisa tu Phone Number ID y Access Token (empieza con EAA…) de Meta.');
    } finally {
      setBusy(false);
    }
  };

  const handleDisconnectMetaCloud = async () => {
    setBusy(true);
    try {
      await v2Api.saveAgentMetaCloud({ disconnect: true });
      setMetaToken('');
      toast.info('Credenciales de Meta desconectadas. El agente volvió a modo Sandbox.');
      onRefreshOverview();
    } catch (e: any) {
      toast.error(e?.message || 'No pudimos desconectar las credenciales de Meta.');
    } finally {
      setBusy(false);
    }
  };

  const handleTestMetaWhatsApp = async () => {
    setBusy(true);
    try {
      const r = await v2Api.testAgentWhatsApp(waPhone || undefined);
      if ((r.provider === 'OPENWA' || r.provider === 'META_WHATSAPP') && r.delivered) {
        toast.success(r.note || `Mensaje real enviado a tu WhatsApp (${r.to}).`);
      } else if (r.error) {
        toast.error(r.error);
      } else {
        toast.info('Modo Sandbox activo: vincula WhatsApp arriba con OpenWA (QR o código) para envío automático.');
        if (r.whatsapp_url) window.open(r.whatsapp_url, '_blank', 'noopener');
      }
    } catch (e: any) {
      toast.error(e?.message || 'No pudimos probar el envío.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-4">
      {/* 1. OpenWA · Conexión directa sin Meta for Developers */}
      <div className="space-y-3.5 bg-white p-4 rounded-3xl border border-[#e1e8f8]">
        <div className="flex items-center justify-between gap-2">
          <span className="text-xs font-black text-[#0b2545]">1. Conectar WhatsApp · OpenWA</span>
          <span
            className={`px-2 py-0.5 rounded-full text-[10px] font-black ${
              overview.openwa?.live
                ? 'bg-emerald-100 text-emerald-800'
                : overview.meta_cloud?.live
                  ? 'bg-sky-100 text-sky-800'
                  : 'bg-amber-100 text-amber-900'
            }`}
          >
            {overview.openwa?.live
              ? 'OpenWA · En vivo'
              : overview.meta_cloud?.live
                ? 'Meta Cloud · En vivo'
                : 'Sin vincular'}
          </span>
        </div>

        <p className="text-[11px] text-[#4a5f7e] leading-snug">
          Vincula tu <strong>WhatsApp o WhatsApp Business</strong> en 10 segundos igual que WhatsApp Web. Sincronizado con tu catálogo, stock y pedidos.
        </p>

        {overview.openwa?.live ? (
          <div className="p-3.5 rounded-2xl bg-emerald-50 border border-emerald-200 space-y-2.5">
            <div className="flex items-center justify-between gap-2">
              <div>
                <p className="text-xs font-black text-emerald-900">WhatsApp conectado en vivo</p>
                <p className="text-[11px] text-emerald-800 font-mono">
                  {overview.openwa.phone ? `+${overview.openwa.phone.replace(/^\+/, '')}` : overview.config.whatsapp_phone || 'Sesión activa'}
                  {overview.openwa.push_name ? ` · ${overview.openwa.push_name}` : ''}
                </p>
              </div>
              <CheckCircle2 size={20} className="text-emerald-600 shrink-0" />
            </div>
            <p className="text-[10.5px] text-emerald-900/90 leading-snug">
              Tu bot responde automáticamente en tu WhatsApp, muestra fotos y stock real, y registra tus pedidos.
            </p>
            <div className="flex gap-2">
              <button
                type="button"
                disabled={busy}
                onClick={() => void handleTestMetaWhatsApp()}
                className="flex-1 py-2.5 rounded-xl bg-emerald-600 text-white font-black text-xs cursor-pointer disabled:opacity-60"
              >
                {busy ? 'Enviando…' : 'Probar WhatsApp'}
              </button>
              <button
                type="button"
                disabled={busy}
                onClick={() => void handleDisconnectOpenWa()}
                className="px-3 py-2.5 rounded-xl bg-white border border-rose-200 text-rose-700 font-bold text-xs cursor-pointer disabled:opacity-60"
              >
                Desconectar
              </button>
            </div>
          </div>
        ) : (
          <>
            {!overview.openwa?.gateway_configured && (
              <div className="p-2.5 rounded-xl bg-amber-50 border border-amber-200 text-[10.5px] text-amber-950 leading-snug">
                El servidor de WhatsApp está iniciando. Intenta en unos segundos o configura un servidor propio abajo.
              </div>
            )}

            <div>
              <label className="text-xs font-bold text-[#0b2545]">Tu celular WhatsApp (9 dígitos)</label>
              <input
                type="tel"
                maxLength={9}
                value={waPhone}
                onChange={(e) => setWaPhone(e.target.value.replace(/\D/g, '').slice(0, 9))}
                placeholder="933643445"
                className="w-full mt-1 px-3.5 py-2.5 rounded-xl border border-[#c5cfe8] font-mono font-bold text-sm"
              />
            </div>

            {/* Selector de método de vinculación OpenWA */}
            <div className="grid grid-cols-2 gap-1.5 p-1 rounded-2xl bg-[#f1f5ff]">
              <button
                type="button"
                onClick={() => setOpenWaMode('code')}
                className={`py-2 rounded-xl text-[11px] font-black cursor-pointer transition ${
                  openWaMode === 'code' ? 'bg-white text-[#00248b] shadow-sm' : 'text-[#4a5f7e]'
                }`}
              >
                Código (mismo celular)
              </button>
              <button
                type="button"
                onClick={() => setOpenWaMode('qr')}
                className={`py-2 rounded-xl text-[11px] font-black cursor-pointer transition ${
                  openWaMode === 'qr' ? 'bg-white text-[#00248b] shadow-sm' : 'text-[#4a5f7e]'
                }`}
              >
                Escanear QR
              </button>
            </div>

            {openWaMode === 'code' ? (
              <div className="space-y-2.5">
                <button
                  type="button"
                  disabled={busy || waPhone.length !== 9}
                  onClick={() => void handleOpenWaPairingCode()}
                  className="w-full py-3 rounded-2xl bg-gradient-to-r from-[#00248b] to-[#1a3bb0] text-white font-black text-xs cursor-pointer disabled:opacity-50"
                >
                  {busy ? 'Generando código en OpenWA…' : 'Obtener código de 8 dígitos'}
                </button>

                {openWaPairingCode && (
                  <div className="p-3.5 rounded-2xl bg-[#f7f9ff] border border-[#c7d7fe] space-y-2 text-center">
                    <span className="inline-block px-2.5 py-0.5 rounded-full bg-emerald-100 text-emerald-800 text-[10px] font-black">
                      Código oficial de WhatsApp ({openWaStatus})
                    </span>
                    <div className="flex items-center justify-center gap-2">
                      <span className="font-mono text-2xl font-black tracking-widest text-[#00248b]">
                        {openWaPairingCode}
                      </span>
                      <button
                        type="button"
                        onClick={() => {
                          void navigator.clipboard?.writeText(openWaPairingCode.replace(/-/g, ''));
                          toast.success('Código copiado');
                        }}
                        className="p-2 rounded-xl bg-white border border-[#c5cfe8] text-[#1a3bb0] cursor-pointer"
                        title="Copiar código"
                      >
                        <Copy size={14} />
                      </button>
                    </div>
                    <div className="text-left text-[10.5px] text-[#4a5f7e] space-y-1 pt-1">
                      <p><strong>1.</strong> Abre <strong>WhatsApp</strong> → menú <strong>⋮</strong> → <strong>Dispositivos vinculados</strong>.</p>
                      <p><strong>2.</strong> Toca <strong>Vincular un dispositivo</strong> → <strong>Vincular con el número de teléfono</strong>.</p>
                      <p><strong>3.</strong> Ingresa este código. Esta pantalla se conectará automáticamente.</p>
                    </div>
                  </div>
                )}
              </div>
            ) : (
              <div className="space-y-2.5">
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => void handleOpenWaQr()}
                  className="w-full py-3 rounded-2xl bg-gradient-to-r from-[#00248b] to-[#1a3bb0] text-white font-black text-xs cursor-pointer disabled:opacity-50"
                >
                  {busy ? 'Iniciando sesión OpenWA…' : openWaQr ? 'Actualizar QR de WhatsApp' : 'Generar QR de WhatsApp'}
                </button>

                {openWaQr && (
                  <div className="p-3.5 rounded-2xl bg-[#f7f9ff] border border-[#c7d7fe] space-y-2 text-center">
                    <span className="inline-block px-2.5 py-0.5 rounded-full bg-emerald-100 text-emerald-800 text-[10px] font-black">
                      Escanea desde WhatsApp → Dispositivos vinculados
                    </span>
                    <div className="flex justify-center">
                      <div className="p-2.5 bg-white rounded-2xl border border-[#e1e8f8] inline-block">
                        <img src={openWaQr} alt="QR oficial WhatsApp OpenWA" className="w-48 h-48 object-contain" />
                      </div>
                    </div>
                    <p className="text-[10px] text-[#4a5f7e]">
                      El QR se renueva automáticamente. Al escanearlo, tu agente quedará activo en vivo.
                    </p>
                  </div>
                )}
              </div>
            )}

            {openWaPolling && (
              <p className="text-center text-[10.5px] font-bold text-[#1a3bb0] animate-pulse">
                Esperando confirmación de WhatsApp ({openWaStatus})…
              </p>
            )}

            {/* Servidor OpenWA propio opcional */}
            <div className="pt-1 border-t border-[#eef2fb]">
              <button
                type="button"
                onClick={() => setShowCustomOpenWa((v) => !v)}
                className="text-[11px] font-bold text-[#1a3bb0] cursor-pointer"
              >
                {showCustomOpenWa ? '▾ Ocultar servidor OpenWA propio' : '▸ Usar servidor OpenWA propio (opcional)'}
              </button>
              {showCustomOpenWa && (
                <div className="mt-2 space-y-2 p-2.5 rounded-xl bg-[#f7f9ff] border border-[#d3dcf2]">
                  <div>
                    <label className="text-[10.5px] font-bold text-[#4a5f7e]">URL de OpenWA (HTTPS)</label>
                    <input
                      value={customOpenWaUrl}
                      onChange={(e) => setCustomOpenWaUrl(e.target.value)}
                      placeholder="https://openwa-gateway.up.railway.app"
                      className="mt-0.5 w-full px-2.5 py-2 rounded-xl bg-white border border-[#c5cfe8] font-mono text-[11px]"
                    />
                  </div>
                  <div>
                    <label className="text-[10.5px] font-bold text-[#4a5f7e]">X-API-Key (OpenWA)</label>
                    <input
                      type="password"
                      value={customOpenWaKey}
                      onChange={(e) => setCustomOpenWaKey(e.target.value)}
                      placeholder="owa_…"
                      className="mt-0.5 w-full px-2.5 py-2 rounded-xl bg-white border border-[#c5cfe8] font-mono text-[11px]"
                    />
                  </div>
                </div>
              )}
            </div>
          </>
        )}
      </div>

      {/* 2. Opción avanzada (colapsable) · Meta WhatsApp Business Cloud API oficial */}
      <div className="space-y-3 bg-white p-4 rounded-3xl border border-[#e1e8f8]">
        <button
          type="button"
          onClick={() => setShowMetaAdvanced((v) => !v)}
          className="w-full flex items-center justify-between gap-2 text-left cursor-pointer"
        >
          <div>
            <h2 className="text-xs font-black text-[#0b2545]">2. Opción avanzada · Meta Cloud API oficial</h2>
            <p className="text-[10px] text-[#4a5f7e]">Solo si prefieres conectar directamente con Meta for Developers.</p>
          </div>
          <span className="text-[11px] font-black text-[#1a3bb0] shrink-0">
            {showMetaAdvanced ? 'Ocultar' : 'Abrir'}
          </span>
        </button>

        {showMetaAdvanced && (
          <>
            <div className="p-3 rounded-2xl bg-emerald-50 border border-emerald-200 space-y-2">
              <p className="text-[11px] font-black text-emerald-900">Meta Embedded Signup (1 clic)</p>
              {embeddedCfg?.configured && embeddedCfg.oauth_url ? (
                <>
                  <p className="text-[10px] text-emerald-900/90 leading-snug">
                    Inicia sesión con tu cuenta de Facebook/WhatsApp Business y Kuota configurará tu número y webhook automáticamente.
                  </p>
                  <button
                    type="button"
                    onClick={() => window.open(embeddedCfg.oauth_url!, '_blank', 'noopener')}
                    className="w-full py-2.5 rounded-xl bg-emerald-600 text-white text-xs font-black cursor-pointer"
                  >
                    Abrir conexión Meta WhatsApp Business
                  </button>
                  <div className="flex gap-2">
                    <input
                      value={embeddedCode}
                      onChange={(e) => setEmbeddedCode(e.target.value)}
                      placeholder="Pega aquí el código devuelto por Meta"
                      className="flex-1 px-2.5 py-2 rounded-xl bg-white border border-emerald-200 font-mono text-[11px]"
                    />
                    <button
                      type="button"
                      disabled={busy || !embeddedCode.trim()}
                      onClick={() => void handleExchangeEmbeddedCode()}
                      className="px-3 py-2 rounded-xl bg-[#00248b] text-white text-[11px] font-black cursor-pointer disabled:opacity-50"
                    >
                      Activar
                    </button>
                  </div>
                </>
              ) : (
                <p className="text-[10px] text-emerald-900/90 leading-snug">
                  Conexión directa recomendada: vincula tu WhatsApp arriba con código de 8 dígitos o QR (no requiere cuenta Meta Developer).
                </p>
              )}
            </div>

            {overview.meta_cloud?.webhook_url && (
              <div className="p-2.5 rounded-xl bg-[#f7f9ff] border border-[#d3dcf2] space-y-1.5 text-[11px]">
                <div className="flex items-center justify-between gap-2">
                  <span className="font-bold text-[#4a5f7e]">Webhook URL (Meta)</span>
                  <button
                    type="button"
                    onClick={() => {
                      void navigator.clipboard?.writeText(overview.meta_cloud!.webhook_url);
                      toast.success('Webhook URL copiado');
                    }}
                    className="inline-flex items-center gap-1 text-[#1a3bb0] font-black cursor-pointer"
                  >
                    <Copy size={12} /> Copiar
                  </button>
                </div>
                <p className="font-mono text-[10px] text-[#0b2545] break-all">{overview.meta_cloud.webhook_url}</p>
                <div className="flex items-center justify-between pt-1 border-t border-[#e1e8f8]">
                  <span className="text-[#4a5f7e]">Verify Token:</span>
                  <strong className="font-mono text-[#00248b]">{overview.meta_cloud.verify_token_hint}</strong>
                </div>
              </div>
            )}

            <div className="space-y-2">
              <div>
                <label className="text-[11px] font-bold text-[#4a5f7e]">Phone Number ID (Meta)</label>
                <input
                  value={metaPhoneId}
                  onChange={(e) => setMetaPhoneId(e.target.value.replace(/\D/g, ''))}
                  placeholder="Ej. 458912345678901"
                  className="mt-0.5 w-full px-3 py-2 rounded-xl border border-[#c5cfe8] font-mono text-xs font-bold"
                />
              </div>
              <div>
                <label className="text-[11px] font-bold text-[#4a5f7e]">WABA ID (opcional)</label>
                <input
                  value={metaWabaId}
                  onChange={(e) => setMetaWabaId(e.target.value.replace(/\D/g, ''))}
                  placeholder="Ej. 102938475610293"
                  className="mt-0.5 w-full px-3 py-2 rounded-xl border border-[#c5cfe8] font-mono text-xs"
                />
              </div>
              <div>
                <label className="text-[11px] font-bold text-[#4a5f7e]">
                  Access Token de Meta (empieza con EAA…) {overview.meta_cloud?.has_custom_token ? '· ya guardado' : ''}
                </label>
                <input
                  type="password"
                  value={metaToken}
                  onChange={(e) => setMetaToken(e.target.value)}
                  placeholder="EAA…"
                  className="mt-0.5 w-full px-3 py-2 rounded-xl border border-[#c5cfe8] font-mono text-xs"
                />
              </div>
              <div className="flex gap-2">
                <button
                  type="button"
                  disabled={busy || !metaPhoneId || !metaToken}
                  onClick={() => void handleSaveMetaCloud()}
                  className="flex-1 py-2.5 rounded-2xl bg-gradient-to-r from-[#00248b] to-[#1a3bb0] text-white font-black text-xs cursor-pointer disabled:opacity-50"
                >
                  {busy ? 'Validando…' : 'Validar y conectar Meta'}
                </button>
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => void handleTestMetaWhatsApp()}
                  className="px-3 py-2.5 rounded-2xl bg-emerald-600 text-white font-black text-xs cursor-pointer disabled:opacity-60"
                >
                  Probar
                </button>
              </div>
              {overview.meta_cloud?.has_custom_token && (
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => void handleDisconnectMetaCloud()}
                  className="w-full py-2 rounded-xl bg-rose-50 border border-rose-200 text-rose-700 font-bold text-[11px] cursor-pointer disabled:opacity-50"
                >
                  Desconectar credenciales Meta
                </button>
              )}
            </div>
          </>
        )}
      </div>

      <button
        type="button"
        onClick={onOpenAiStudio}
        className="w-full py-3 rounded-2xl bg-white border border-[#c5cfe8] text-[#00248b] font-black text-xs cursor-pointer"
      >
        Configurar IA, horarios y escudo personal →
      </button>
    </div>
  );
};
