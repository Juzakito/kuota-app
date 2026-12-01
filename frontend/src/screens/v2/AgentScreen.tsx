// G1–G6, G8–G9 · Agente de venta por WhatsApp (Kuota App v2).
// Regla corregida: el agente NO emite boletas; cobra con QR Yape/Plin (todos) o Kuota Payments (formal)
// y concilia automáticamente al llegar el pago (en G6 solo se puede anular a mano).
import React, { useCallback, useEffect, useRef, useState } from 'react';
import { api } from '../../api/client';
import { isCancelled, newIdempotencyKey, paymentsApi } from '../../api/payments';
import { v2Api, type AgentOverview } from '../../api/v2';
import { useToast } from '../../components/toast-context';
import { LoadState } from '../../components/LoadState';
import { AgentBotStudio, type BotStudioTab } from './AgentBotStudio';
import {
  ArrowLeft,
  Bot,
  Brain,
  CheckCheck,
  CheckCircle2,
  Clock,
  Copy,
  ExternalLink,
  Lock,
  MessageCircle,
  QrCode,
  Send,
  Settings,
  Shield,
  Sparkles,
  UserCheck,
  XCircle
} from 'lucide-react';

interface AgentScreenProps {
  onOpenProductsActivate: () => void;
  onOpenFormalize: () => void;
  onOpenCatalog: () => void;
}

const soles = (cents: number) => `S/ ${(cents / 100).toFixed(2)}`;

export const AgentScreen: React.FC<AgentScreenProps> = ({
  onOpenProductsActivate,
  onOpenFormalize,
  onOpenCatalog
}) => {
  const toast = useToast();
  const [overview, setOverview] = useState<AgentOverview | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState(false);
  const [view, setView] = useState<'G3' | 'G1' | 'G2' | 'G4' | 'G5' | 'G6' | 'G8' | 'G9'>('G3');
  const [studioTab, setStudioTab] = useState<BotStudioTab>('ai');

  // G1 · OpenWA (principal) + Meta WhatsApp Business Cloud API (avanzado)
  const [waPhone, setWaPhone] = useState('');
  const [openWaMode, setOpenWaMode] = useState<'code' | 'qr'>('code');
  const [openWaQr, setOpenWaQr] = useState<string | null>(null);
  const [openWaPairingCode, setOpenWaPairingCode] = useState<string | null>(null);
  const [openWaStatus, setOpenWaStatus] = useState<string>('disconnected');
  const [openWaPolling, setOpenWaPolling] = useState(false);
  const [showCustomOpenWa, setShowCustomOpenWa] = useState(false);
  const [customOpenWaUrl, setCustomOpenWaUrl] = useState('');
  const [customOpenWaKey, setCustomOpenWaKey] = useState('');
  const [showMetaAdvanced, setShowMetaAdvanced] = useState(false);
  const [metaPhoneId, setMetaPhoneId] = useState('');
  const [metaWabaId, setMetaWabaId] = useState('');
  const [metaToken, setMetaToken] = useState('');
  const [simText, setSimText] = useState('');

  // G2 (paso a paso 1..4) / G9
  const [g2Step, setG2Step] = useState<1 | 2 | 3 | 4>(1);
  const [agentName, setAgentName] = useState('Asistente Kuota');
  const [tone, setTone] = useState<'CERCANO' | 'PROFESIONAL' | 'DIRECTO'>('CERCANO');
  const [schedule, setSchedule] = useState('Lun a Sáb · 8:00 a 20:00');
  const [acceptYape, setAcceptYape] = useState(true);
  const [acceptPos, setAcceptPos] = useState(false);

  // G4 / G5
  const [conversations, setConversations] = useState<any[]>([]);
  const [activeConv, setActiveConv] = useState<{
    conversation: any;
    messages: any[];
    payment_request: any | null;
    whatsapp_chat_url?: string | null;
    meta_cloud_live?: boolean;
    active_provider?: 'OPENWA' | 'META_WHATSAPP' | 'SANDBOX';
  } | null>(null);
  const [replyText, setReplyText] = useState('');

  // G6
  const [payments, setPayments] = useState<any[]>([]);

  // G8
  const [chargeName, setChargeName] = useState('');
  const [chargePhone, setChargePhone] = useState('');
  const [chargeAmount, setChargeAmount] = useState('');
  const [chargeConcept, setChargeConcept] = useState('');
  const [chargeMethod, setChargeMethod] = useState<'YAPE_PLIN_QR' | 'KUOTA_PAYMENTS'>('YAPE_PLIN_QR');
  const [g8Catalog, setG8Catalog] = useState<Array<{ id: string; name: string; price_cents: number }>>([]);
  const [g8Recents] = useState<Array<{ phone: string; name: string | null }>>(() => {
    try {
      const raw = JSON.parse(localStorage.getItem('kuota.recent_contacts') ?? '[]');
      return Array.isArray(raw) ? raw.slice(0, 5) : [];
    } catch {
      return [];
    }
  });

  useEffect(() => {
    if (view === 'G8' && g8Catalog.length === 0) {
      api
        .getProducts()
        .then((r: any) => setG8Catalog((Array.isArray(r) ? r : r?.products ?? []).slice(0, 12)))
        .catch(() => {});
    }
  }, [view, g8Catalog.length]);

  const [busy, setBusy] = useState(false);
  const [embeddedCfg, setEmbeddedCfg] = useState<{
    configured: boolean;
    oauth_url: string | null;
    webhook_url: string;
    verify_token_hint: string;
  } | null>(null);
  const [embeddedCode, setEmbeddedCode] = useState('');
  const didInitRouteRef = useRef(false);

  const loadOverview = useCallback(() => {
    v2Api
      .getAgentOverview()
      .then((ov) => {
        setOverview(ov);
        setLoadError(false);
        setAgentName(ov.config.agent_name);
        setTone(ov.config.tone);
        setSchedule(ov.config.schedule_text);
        setAcceptYape(ov.config.accept_yape_plin);
        setAcceptPos(ov.config.accept_kuota_payments);
        if (ov.config.whatsapp_phone) setWaPhone(ov.config.whatsapp_phone.replace(/^\+51/, ''));
        if (ov.openwa?.status) setOpenWaStatus(ov.openwa.status);
        if (ov.openwa?.custom_base_url) setCustomOpenWaUrl(ov.openwa.custom_base_url);
        if (ov.meta_cloud?.phone_number_id) setMetaPhoneId(ov.meta_cloud.phone_number_id);
        if (ov.meta_cloud?.waba_id) setMetaWabaId(ov.meta_cloud.waba_id);
        if (ov.meta_cloud?.has_custom_token && !ov.openwa?.live) setShowMetaAdvanced(true);
        if (!didInitRouteRef.current) {
          didInitRouteRef.current = true;
          if (ov.active && !ov.config.whatsapp_connected) setView('G1');
        }
      })
      .catch(() => setLoadError(true))
      .finally(() => setLoading(false));
  }, []);

  useEffect(() => {
    loadOverview();
    v2Api.getMetaEmbeddedSignupConfig().then(setEmbeddedCfg).catch(() => {});
  }, [loadOverview]);

  // Polling suave cada 3 s mientras el comercio vincula su WhatsApp por QR o código OpenWA
  useEffect(() => {
    if (view !== 'G1' || !openWaPolling || overview?.openwa?.live) return;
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
            loadOverview();
          }
        })
        .catch(() => {});
    }, 3000);
    return () => window.clearInterval(timer);
  }, [view, openWaPolling, overview?.openwa?.live, loadOverview, toast]);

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
        loadOverview();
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
        loadOverview();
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
      loadOverview();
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
      loadOverview();
    } catch (e: any) {
      toast.error(e?.message || 'No pudimos completar Meta Embedded Signup.');
    } finally {
      setBusy(false);
    }
  };

  const openConversations = async () => {
    setView('G4');
    try {
      const r = await v2Api.getAgentConversations();
      setConversations(r.data ?? []);
    } catch {
      toast.error('No pudimos cargar las conversaciones.');
    }
  };

  const openConversationDetail = async (id: string) => {
    try {
      const r = await v2Api.getAgentConversation(id);
      setActiveConv(r);
      setView('G5');
    } catch {
      toast.error('No pudimos abrir el chat.');
    }
  };

  const openPendingPayments = async () => {
    setView('G6');
    try {
      const r = await v2Api.getAgentPayments();
      setPayments(r.data ?? []);
    } catch {
      toast.error('No pudimos cargar los cobros pendientes.');
    }
  };

  const handleSaveConfig = async (disconnect = false) => {
    setBusy(true);
    try {
      await v2Api.updateAgentConfig({
        agent_name: agentName,
        tone,
        schedule_text: schedule,
        accept_yape_plin: acceptYape,
        accept_kuota_payments: acceptPos,
        disconnect_whatsapp: disconnect
      });
      toast.success(disconnect ? 'WhatsApp desconectado.' : 'Configuración del agente guardada.');
      loadOverview();
      setView('G3');
    } catch (e: any) {
      toast.error(e?.message || 'No pudimos guardar.');
    } finally {
      setBusy(false);
    }
  };

  const togglePaused = async () => {
    if (!overview) return;
    try {
      await v2Api.updateAgentConfig({ paused: !overview.paused });
      loadOverview();
      toast.info(overview.paused ? 'Agente en línea.' : 'Agente pausado.');
    } catch {
      toast.error('No pudimos cambiar el estado.');
    }
  };

  const handleSendCharge = async (e: React.FormEvent) => {
    e.preventDefault();
    const cents = Math.round((parseFloat(chargeAmount) || 0) * 100);
    const minCents = chargeMethod === 'KUOTA_PAYMENTS' ? 1000 : 100;
    if (cents < minCents) {
      toast.error(
        chargeMethod === 'KUOTA_PAYMENTS'
          ? 'Con Kuota Payments el monto mínimo es S/ 10.00.'
          : 'Ingresa un monto válido (mín. S/ 1.00).'
      );
      return;
    }
    setBusy(true);
    try {
      const finalConcept = chargeConcept.trim() || 'Pedido por WhatsApp';
      let payment_link_id: string | undefined;
      let payment_url: string | undefined;
      let payment_code: string | undefined;

      if (chargeMethod === 'KUOTA_PAYMENTS') {
        const draft = await paymentsApi.createLink(
          { amount_cents: cents, concept: finalConcept },
          newIdempotencyKey()
        );
        if (draft.status === 'DRAFT' && (chargeName.trim() || chargePhone.trim())) {
          await paymentsApi
            .setCustomer(draft.id, {
              customer_name: chargeName.trim() || undefined,
              customer_phone: chargePhone.replace(/\D/g, '') || undefined
            })
            .catch(() => {});
        }
        const issued = draft.status === 'DRAFT' ? await paymentsApi.issueLink(draft.id) : draft;
        payment_link_id = issued.id;
        payment_url = issued.url ?? undefined;
        payment_code = issued.payment_code ?? issued.code ?? undefined;
      }

      const r = await v2Api.sendAgentCharge({
        customer_name: chargeName.trim() || 'Cliente WhatsApp',
        customer_phone: chargePhone,
        amount_cents: cents,
        concept: finalConcept,
        method: chargeMethod,
        payment_link_id,
        payment_url,
        payment_code
      });
      if ((r.delivery_provider === 'OPENWA' || r.delivery_provider === 'META_WHATSAPP') && r.delivered) {
        toast.success(
          r.delivery_provider === 'OPENWA'
            ? '¡Cobro enviado directo al WhatsApp del cliente vía OpenWA!'
            : '¡Cobro enviado directo al WhatsApp del cliente vía Meta Cloud API!'
        );
      } else {
        toast.success('Cobro registrado (Sandbox). Abre WhatsApp para enviarlo directo al cliente.');
        if (r.whatsapp_url) window.open(r.whatsapp_url, '_blank', 'noopener');
      }
      setChargeName('');
      setChargePhone('');
      setChargeAmount('');
      setChargeConcept('');
      loadOverview();
      setView('G3');
    } catch (err: any) {
      if (!isCancelled(err)) {
        toast.error(err?.message || 'No pudimos enviar el cobro.');
      }
    } finally {
      setBusy(false);
    }
  };

  const handleTakeover = async () => {
    if (!activeConv) return;
    const next = !activeConv.conversation.taken_by_owner;
    try {
      await v2Api.toggleAgentTakeover(activeConv.conversation.id, next);
      const refreshed = await v2Api.getAgentConversation(activeConv.conversation.id);
      setActiveConv(refreshed);
      toast.info(next ? 'Tomaste la conversación. El agente quedó en pausa en este chat.' : 'Devolviste el chat al agente.');
    } catch {
      toast.error('No pudimos actualizar la conversación.');
    }
  };

  const handleReply = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeConv || !replyText.trim()) return;
    try {
      const sent = await v2Api.sendAgentMessage(activeConv.conversation.id, replyText.trim());
      setReplyText('');
      const refreshed = await v2Api.getAgentConversation(activeConv.conversation.id);
      setActiveConv(refreshed);
      if ((sent.delivery_provider === 'OPENWA' || sent.delivery_provider === 'META_WHATSAPP') && sent.delivered) {
        toast.success(
          sent.delivery_provider === 'OPENWA'
            ? 'Enviado al WhatsApp del cliente vía OpenWA.'
            : 'Enviado al WhatsApp del cliente vía Meta Cloud API.'
        );
      } else if (sent.whatsapp_url) {
        toast.info('Registrado (Sandbox). Puedes abrir WhatsApp para enviarlo directo.');
      }
    } catch {
      toast.error('No pudimos enviar tu mensaje.');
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
      loadOverview();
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
      loadOverview();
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

  const handleSimulateInbound = async () => {
    if (!activeConv || !simText.trim()) return;
    setBusy(true);
    try {
      await v2Api.simulateAgentInbound({
        customer_name: activeConv.conversation.customer_name || 'Cliente',
        customer_phone: String(activeConv.conversation.customer_phone || '911223344'),
        text: simText.trim()
      });
      setSimText('');
      const refreshed = await v2Api.getAgentConversation(activeConv.conversation.id);
      setActiveConv(refreshed);
      toast.success('Webhook Meta procesado y respuesta enviada al WhatsApp del cliente.');
    } catch (e: any) {
      toast.error(e?.message || 'No pudimos simular el webhook.');
    } finally {
      setBusy(false);
    }
  };

  const handleCancelPending = async (id: string) => {
    try {
      await v2Api.cancelAgentPayment(id);
      toast.info('Cobro pendiente anulado.');
      const r = await v2Api.getAgentPayments();
      setPayments(r.data ?? []);
      loadOverview();
    } catch (e: any) {
      toast.error(e?.message || 'No pudimos anular.');
    }
  };

  if (loading || (loadError && !overview)) {
    return (
      <LoadState
        error={loadError}
        onRetry={() => {
          setLoading(true);
          setLoadError(false);
          loadOverview();
        }}
      />
    );
  }

  // Si el agente no está activo → ficha M2 con CTA Activar
  if (!overview?.active) {
    return (
      <div className="flex-1 p-5 bg-[#f9f9ff] flex flex-col justify-between">
        <div className="space-y-4 pt-2">
          <div className="w-14 h-14 rounded-2xl bg-gradient-to-br from-[#00248b] to-[#1a3bb0] text-white flex items-center justify-center shadow-md">
            <Bot size={28} />
          </div>
          <div>
            <span className="inline-block px-2.5 py-0.5 rounded-full bg-emerald-100 text-emerald-800 text-[10px] font-black mb-1">
              IA Generativa · Desde S/ 17/mes
            </span>
            <h1 className="text-2xl font-black text-[#0b2545]">Agente de venta WhatsApp</h1>
            <p className="text-xs text-[#4a5f7e] mt-1 leading-relaxed">
              Atiende clientes 24/7 con IA en tu WhatsApp, filtra chats personales, cobra y registra tus ventas automáticamente.
            </p>
          </div>
          <div className="p-4 rounded-2xl bg-white border border-[#e1e8f8] space-y-2.5 text-xs text-[#0b2545]">
            <div className="flex items-start gap-2"><CheckCircle2 size={15} className="text-emerald-600 shrink-0 mt-0.5" /> <span><strong>Informal:</strong> cobra y confirma depósitos con tu QR de Yape o Plin.</span></div>
            <div className="flex items-start gap-2"><CheckCircle2 size={15} className="text-emerald-600 shrink-0 mt-0.5" /> <span><strong>Formal (RUC):</strong> cobra con 360 Pay y emite boleta electrónica automática.</span></div>
            <div className="flex items-start gap-2"><Sparkles size={15} className="text-[#1a3bb0] shrink-0 mt-0.5" /> <span><strong>Escudo personal:</strong> distingue clientes de familia/amigos y respeta tu horario.</span></div>
          </div>
        </div>
        <button
          type="button"
          onClick={onOpenProductsActivate}
          className="w-full py-3.5 rounded-2xl bg-gradient-to-r from-[#00248b] to-[#1a3bb0] text-white font-black text-sm cursor-pointer shadow-lg"
        >
          Ver planes y activar mi agente
        </button>
      </div>
    );
  }

  return (
    <div className="flex-1 p-4 space-y-4 bg-[#f9f9ff] pb-8">
      {/* Header interno cuando no estamos en G3 */}
      {view !== 'G3' && (
        <div className="flex items-center gap-2.5">
          <button type="button" onClick={() => setView(view === 'G5' ? 'G4' : 'G3')} className="w-9 h-9 rounded-full bg-white border border-[#e1e8f8] flex items-center justify-center text-[#1a3bb0] cursor-pointer">
            <ArrowLeft size={17} />
          </button>
          <h1 className="text-base font-black text-[#0b2545]">
            {view === 'G1' && 'Conecta tu WhatsApp'}
            {view === 'G2' && 'Configura tu agente'}
            {view === 'G4' && 'Conversaciones'}
            {view === 'G5' && (activeConv?.conversation?.customer_name || 'Chat')}
            {view === 'G6' && 'Pagos por confirmar'}
            {view === 'G8' && 'Enviar cobro por WhatsApp'}
            {view === 'G9' && 'Ajustes del agente'}
          </h1>
        </div>
      )}

      {/* ── G1 · Conecta tu WhatsApp con OpenWA (QR / Código 8 dígitos) + Meta Cloud opcional */}
      {view === 'G1' && (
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
            onClick={() => {
              setStudioTab('ai');
              setView('G9');
            }}
            className="w-full py-3 rounded-2xl bg-white border border-[#c5cfe8] text-[#00248b] font-black text-xs cursor-pointer"
          >
            Configurar IA, horarios y escudo personal →
          </button>
        </div>
      )}

      {/* ── G2 · Configura tu agente (paso a paso 1–4; abre V5 si catálogo vacío; sin boletas) */}
      {view === 'G2' && (
        <div className="space-y-4 bg-white p-4 rounded-3xl border border-[#e1e8f8]">
          <div className="flex items-center justify-between">
            <span className="text-[11px] font-black text-[#1a3bb0] bg-[#eff3ff] px-2.5 py-1 rounded-full">
              Paso {g2Step} de 4
            </span>
            <div className="flex gap-1">
              {[1, 2, 3, 4].map((n) => (
                <span key={n} className={`w-6 h-1.5 rounded-full ${n <= g2Step ? 'bg-[#1a3bb0]' : 'bg-[#e1e8f8]'}`} />
              ))}
            </div>
          </div>

          {g2Step === 1 && (
            <div className="space-y-3">
              <div>
                <h2 className="text-sm font-black text-[#0b2545]">Nombre y tono de tu agente</h2>
                <p className="text-[11px] text-[#4a5f7e]">Define cómo se presenta y responde a tus clientes.</p>
              </div>
              <div>
                <label className="text-xs font-bold text-[#0b2545]">Nombre del agente</label>
                <input type="text" value={agentName} onChange={(e) => setAgentName(e.target.value)} className="w-full mt-1 px-3 py-2.5 rounded-xl border border-[#c5cfe8] text-xs font-semibold" />
              </div>
              <div>
                <label className="text-xs font-bold text-[#0b2545]">Tono de respuesta</label>
                <div className="grid grid-cols-3 gap-1.5 mt-1">
                  {(['CERCANO', 'PROFESIONAL', 'DIRECTO'] as const).map((t) => (
                    <button key={t} type="button" onClick={() => setTone(t)} className={`py-2.5 rounded-xl text-[11px] font-bold border cursor-pointer ${tone === t ? 'bg-[#eff3ff] border-[#1a3bb0] text-[#00248b]' : 'border-[#e1e8f8] text-[#4a5f7e]'}`}>
                      {t}
                    </button>
                  ))}
                </div>
              </div>
            </div>
          )}

          {g2Step === 2 && (
            <div className="space-y-3">
              <div>
                <h2 className="text-sm font-black text-[#0b2545]">Horario de atención</h2>
                <p className="text-[11px] text-[#4a5f7e]">Tu agente informará este horario y coordinará entregas dentro de él.</p>
              </div>
              <input type="text" value={schedule} onChange={(e) => setSchedule(e.target.value)} placeholder="Lun a Sáb · 8:00 a 20:00" className="w-full px-3 py-3 rounded-xl border border-[#c5cfe8] text-xs font-semibold" />
            </div>
          )}

          {g2Step === 3 && (
            <div className="space-y-3">
              <div>
                <h2 className="text-sm font-black text-[#0b2545]">Tu catálogo de productos</h2>
                <p className="text-[11px] text-[#4a5f7e]">Tu agente consulta precios y disponibilidad desde tu catálogo.</p>
              </div>
              <div className={`p-3.5 rounded-2xl border text-xs space-y-2 ${overview.metrics.catalog_items === 0 ? 'bg-amber-50 border-amber-200' : 'bg-emerald-50 border-emerald-200'}`}>
                <p className="font-black text-[#0b2545]">
                  {overview.metrics.catalog_items === 0
                    ? 'Tu catálogo todavía está vacío'
                    : `Catálogo conectado: ${overview.metrics.catalog_items} producto${overview.metrics.catalog_items === 1 ? '' : 's'}`}
                </p>
                <p className="text-[11px] text-[#4a5f7e]">
                  {overview.metrics.catalog_items === 0
                    ? 'Agrega tus productos principales para que el bot cotice y cobre automáticamente.'
                    : 'Puedes editar precios o agregar más productos cuando quieras.'}
                </p>
                <button
                  type="button"
                  onClick={onOpenCatalog}
                  className="w-full py-2.5 rounded-xl bg-[#1a3bb0] text-white text-xs font-black cursor-pointer"
                >
                  {overview.metrics.catalog_items === 0 ? 'Abrir mi catálogo ahora' : 'Ver o editar mi catálogo'}
                </button>
              </div>
            </div>
          )}

          {g2Step === 4 && (
            <div className="space-y-3 text-xs">
              <div>
                <h2 className="text-sm font-black text-[#0b2545]">Medios de cobro del agente</h2>
                <p className="text-[11px] text-[#4a5f7e]">Las boletas electrónicas se generan automáticamente al confirmar el pago.</p>
              </div>
              <label className="flex items-center justify-between p-3 rounded-xl bg-[#f7f9ff] cursor-pointer">
                <span>QR de Yape o Plin del comercio</span>
                <input type="checkbox" checked={acceptYape} onChange={(e) => setAcceptYape(e.target.checked)} />
              </label>
              {overview.is_formal ? (
                <label className="flex items-center justify-between p-3 rounded-xl bg-[#f7f9ff] cursor-pointer">
                  <span>360 Pay / Kuota Payments (boleta automática)</span>
                  <input type="checkbox" checked={acceptPos} onChange={(e) => setAcceptPos(e.target.checked)} />
                </label>
              ) : (
                <button type="button" onClick={onOpenFormalize} className="w-full p-3 rounded-xl bg-amber-50 border border-amber-200 flex items-center justify-between text-left cursor-pointer">
                  <span className="text-amber-900 font-bold">Kuota Payments · Requiere RUC</span>
                  <Lock size={14} className="text-amber-700" />
                </button>
              )}
            </div>
          )}

          <div className="flex gap-2 pt-1">
            {g2Step > 1 && (
              <button
                type="button"
                onClick={() => setG2Step((g2Step - 1) as 1 | 2 | 3 | 4)}
                className="px-4 py-3 rounded-2xl bg-[#eff3ff] text-[#00248b] font-bold text-xs cursor-pointer"
              >
                Atrás
              </button>
            )}
            {g2Step < 4 ? (
              <button
                type="button"
                onClick={() => {
                  const next = (g2Step + 1) as 2 | 3 | 4;
                  setG2Step(next);
                  if (next === 3 && overview.metrics.catalog_items === 0) {
                    toast.info('Tu catálogo está vacío: agrega tus productos primero.');
                    onOpenCatalog();
                  }
                }}
                className="flex-1 py-3 rounded-2xl bg-[#1a3bb0] text-white font-black text-xs cursor-pointer"
              >
                Siguiente
              </button>
            ) : (
              <button type="button" disabled={busy} onClick={() => void handleSaveConfig(false)} className="flex-1 py-3 rounded-2xl bg-gradient-to-r from-[#00248b] to-[#1a3bb0] text-white font-black text-xs cursor-pointer disabled:opacity-60">
                {busy ? 'Guardando…' : 'Guardar y activar agente'}
              </button>
            )}
          </div>
        </div>
      )}

      {/* ── G9 · Estudio completo del Bot (IA Generativa, Horarios, Escudo Personales y Probador) */}
      {view === 'G9' && (
        <AgentBotStudio
          overview={overview}
          initialTab={studioTab}
          onSaved={() => loadOverview()}
          onOpenCatalog={onOpenCatalog}
          onOpenFormalize={onOpenFormalize}
          onDisconnectWhatsApp={() => {
            if (overview.openwa?.live) {
              void handleDisconnectOpenWa();
            } else {
              void handleSaveConfig(true);
            }
          }}
        />
      )}

      {/* ── G3 · Mi agente (pestaña principal) ─────────────────────────────────────────── */}
      {view === 'G3' && (
        <>
          <div className="flex items-center justify-between">
            <div>
              <h1 className="text-xl font-black text-[#0b2545]">{overview.config.agent_name}</h1>
              <p className="text-[11px] text-[#4a5f7e]">Plan {overview.plan.name} · {overview.config.whatsapp_phone || 'Sin vincular'}</p>
            </div>
            <button
              type="button"
              onClick={() => void togglePaused()}
              className={`px-3 py-1.5 rounded-full text-xs font-black cursor-pointer ${
                overview.paused ? 'bg-slate-200 text-slate-700' : 'bg-emerald-100 text-emerald-800'
              }`}
            >
              {overview.paused ? 'Pausado' : '● En línea'}
            </button>
          </div>

          {/* Estado de conexión WhatsApp */}
          <button
            type="button"
            onClick={() => setView('G1')}
            className={`w-full p-3 rounded-2xl border flex items-center justify-between gap-2 text-left cursor-pointer ${
              overview.openwa?.live || overview.meta_cloud?.live
                ? 'bg-emerald-50 border-emerald-200 text-emerald-900'
                : 'bg-[#eff3ff] border-[#c7d7fe] text-[#00248b]'
            }`}
          >
            <div className="min-w-0">
              <p className="text-xs font-black">
                {overview.openwa?.live
                  ? 'WhatsApp conectado en vivo'
                  : overview.meta_cloud?.live
                    ? 'WhatsApp Business · Conectado'
                    : 'Conectar tu WhatsApp (QR o código)'}
              </p>
              <p className="text-[10px] opacity-85 truncate">
                {overview.openwa?.live || overview.meta_cloud?.live
                  ? 'Responde clientes, verifica stock y cierra ventas en WhatsApp.'
                  : 'Vincula tu WhatsApp en 10 segundos con código de 8 dígitos o QR.'}
              </p>
            </div>
            <span className="text-[11px] font-black shrink-0 underline">
              {overview.openwa?.live || overview.meta_cloud?.live ? 'Gestionar' : 'Conectar'}
            </span>
          </button>

          {/* Control rápido del Cerebro IA · Horarios · Escudo personal */}
          <div className="grid grid-cols-3 gap-2">
            <button
              type="button"
              onClick={() => {
                setStudioTab('ai');
                setView('G9');
              }}
              className="p-2.5 rounded-2xl bg-white border border-[#e1e8f8] text-left space-y-1 cursor-pointer hover:border-[#1a3bb0]/40"
            >
              <Brain size={15} className="text-[#1a3bb0]" />
              <p className="text-[10px] font-black text-[#0b2545]">Cerebro IA</p>
              <p className="text-[9.5px] font-bold text-emerald-700 truncate">
                {overview.ai_brain?.active_engine === 'GEMINI'
                  ? 'Gemini activo'
                  : overview.ai_brain?.active_engine === 'OPENAI'
                    ? 'OpenAI activo'
                    : 'IA Kuota'}
              </p>
            </button>
            <button
              type="button"
              onClick={() => {
                setStudioTab('schedule');
                setView('G9');
              }}
              className="p-2.5 rounded-2xl bg-white border border-[#e1e8f8] text-left space-y-1 cursor-pointer hover:border-[#1a3bb0]/40"
            >
              <Clock size={15} className="text-[#1a3bb0]" />
              <p className="text-[10px] font-black text-[#0b2545]">Horario</p>
              <p className="text-[9.5px] font-bold text-[#4a5f7e] truncate">
                {overview.schedule?.enabled
                  ? overview.schedule.now_eval?.isOpen
                    ? 'Abierto ahora'
                    : 'Fuera de hora'
                  : 'Activo 24/7'}
              </p>
            </button>
            <button
              type="button"
              onClick={() => {
                setStudioTab('filter');
                setView('G9');
              }}
              className="p-2.5 rounded-2xl bg-white border border-[#e1e8f8] text-left space-y-1 cursor-pointer hover:border-[#1a3bb0]/40"
            >
              <Shield size={15} className="text-[#1a3bb0]" />
              <p className="text-[10px] font-black text-[#0b2545]">Escudo</p>
              <p className="text-[9.5px] font-bold text-[#4a5f7e] truncate">
                {overview.contact_filter?.mode === 'ALLOWLIST_ONLY'
                  ? 'Solo pruebas'
                  : overview.contact_filter?.mode === 'ALL_EXCEPT_EXCLUDED'
                    ? `${overview.contact_filter.excluded_phones.length} excluidos`
                    : 'Solo clientes'}
              </p>
            </button>
          </div>

          {/* Uso de conversaciones mensuales (V2-015) */}
          <div className="p-3.5 rounded-2xl bg-white border border-[#e1e8f8] space-y-1.5">
            <div className="flex justify-between text-xs font-bold">
              <span className="text-[#0b2545]">Conversaciones del mes</span>
              <span className="text-[#1a3bb0]">{overview.plan.used_this_month} / {overview.plan.monthly_limit}</span>
            </div>
            <div className="h-2 bg-[#eff3ff] rounded-full overflow-hidden">
              <div
                className="h-full bg-[#1a3bb0] rounded-full"
                style={{ width: `${Math.min(100, Math.round((overview.plan.used_this_month / overview.plan.monthly_limit) * 100))}%` }}
              />
            </div>
          </div>

          <div className="grid grid-cols-2 gap-2.5">
            <div className="p-3.5 rounded-2xl bg-white border border-[#e1e8f8]">
              <p className="text-[10px] font-bold text-[#4a5f7e] uppercase">Pagos confirmados</p>
              <p className="text-lg font-black text-emerald-700 mt-0.5">{soles(overview.metrics.payments_confirmed_cents)}</p>
              <p className="text-[10px] text-[#4a5f7e]">{overview.metrics.payments_confirmed_count} ventas cerradas</p>
            </div>
            <div className="p-3.5 rounded-2xl bg-white border border-[#e1e8f8]">
              <p className="text-[10px] font-bold text-[#4a5f7e] uppercase">Por confirmar</p>
              <p className="text-lg font-black text-amber-700 mt-0.5">{soles(overview.metrics.payments_pending_cents)}</p>
              <p className="text-[10px] text-[#4a5f7e]">{overview.metrics.payments_pending_count} cobros esperando</p>
            </div>
          </div>

          {/* CTA principal G8 */}
          <button
            type="button"
            onClick={() => setView('G8')}
            className="w-full py-3.5 rounded-2xl bg-gradient-to-r from-[#00248b] to-[#1a3bb0] text-white font-black text-sm flex items-center justify-center gap-2 shadow-md cursor-pointer"
          >
            <Send size={16} /> Enviar cobro por WhatsApp
          </button>

          {/* Accesos G4, G6, G9 */}
          <div className="space-y-2">
            <button type="button" onClick={() => void openConversations()} className="w-full p-3.5 rounded-2xl bg-white border border-[#e1e8f8] flex items-center justify-between cursor-pointer">
              <div className="flex items-center gap-3">
                <MessageCircle size={18} className="text-[#1a3bb0]" />
                <div className="text-left">
                  <p className="text-xs font-black text-[#0b2545]">Conversaciones</p>
                  <p className="text-[10px] text-[#4a5f7e]">{overview.metrics.conversations_today} chats activos</p>
                </div>
              </div>
              <span className="text-xs font-bold text-[#1a3bb0]">Ver</span>
            </button>

            <button type="button" onClick={() => void openPendingPayments()} className="w-full p-3.5 rounded-2xl bg-white border border-[#e1e8f8] flex items-center justify-between cursor-pointer">
              <div className="flex items-center gap-3">
                <Clock size={18} className="text-amber-600" />
                <div className="text-left">
                  <p className="text-xs font-black text-[#0b2545]">Pagos por confirmar</p>
                  <p className="text-[10px] text-[#4a5f7e]">Se validan solos al llegar el pago</p>
                </div>
              </div>
              <span className="text-xs font-bold text-[#1a3bb0]">{overview.metrics.payments_pending_count}</span>
            </button>

            <button
              type="button"
              onClick={() => {
                setStudioTab('ai');
                setView('G9');
              }}
              className="w-full p-3.5 rounded-2xl bg-white border border-[#e1e8f8] flex items-center justify-between cursor-pointer"
            >
              <div className="flex items-center gap-3">
                <Settings size={18} className="text-[#4a5f7e]" />
                <div className="text-left">
                  <p className="text-xs font-black text-[#0b2545]">Estudio del bot (IA, Horarios y Escudo)</p>
                  <p className="text-[10px] text-[#4a5f7e]">IA generativa, filtro personal y probador en vivo</p>
                </div>
              </div>
              <span className="text-xs font-bold text-[#1a3bb0]">Configurar</span>
            </button>
          </div>
        </>
      )}

      {/* ── G4 · Conversaciones ────────────────────────────────────────────────────────── */}
      {view === 'G4' && (
        <div className="space-y-2">
          {conversations.length === 0 ? (
            <div className="p-6 bg-white rounded-2xl border border-dashed border-[#c5cfe8] text-center text-xs text-[#4a5f7e]">
              Aún no hay chats. Envía tu primer cobro por WhatsApp para iniciar una conversación.
            </div>
          ) : (
            conversations.map((c) => (
              <button
                key={c.id}
                type="button"
                onClick={() => void openConversationDetail(c.id)}
                className="w-full p-3.5 bg-white rounded-2xl border border-[#e1e8f8] text-left flex items-center justify-between gap-2 cursor-pointer"
              >
                <div className="min-w-0">
                  <p className="text-xs font-black text-[#0b2545] truncate">{c.customer_name}</p>
                  <p className="text-[11px] text-[#4a5f7e] truncate">{c.last_message || c.order_summary}</p>
                </div>
                <span className={`px-2 py-0.5 rounded-full text-[10px] font-bold shrink-0 ${
                  c.status === 'PAID' ? 'bg-emerald-100 text-emerald-800' : c.status === 'WAITING_PAYMENT' ? 'bg-amber-100 text-amber-800' : 'bg-blue-100 text-[#1a3bb0]'
                }`}>
                  {c.status === 'PAID' ? 'Pagado' : c.status === 'WAITING_PAYMENT' ? 'Esperando pago' : c.status === 'NEEDS_HELP' ? 'Necesita ayuda' : 'Pidiendo'}
                </span>
              </button>
            ))
          )}
        </div>
      )}

      {/* ── G5 · Monitor en vivo del chat en WhatsApp ─────────────────── */}
      {view === 'G5' && activeConv && (
        <div className="space-y-3">
          {/* Banner claro: la conversación ocurre en WhatsApp real */}
          <div className="p-3 rounded-2xl bg-emerald-50 border border-emerald-200 flex items-center justify-between gap-2">
            <div className="min-w-0">
              <p className="text-[11px] font-black text-emerald-900 flex items-center gap-1">
                <MessageCircle size={13} />{' '}
                {activeConv.active_provider === 'OPENWA'
                  ? 'WhatsApp en vivo (OpenWA)'
                  : activeConv.active_provider === 'META_WHATSAPP'
                    ? 'WhatsApp Business (Meta API)'
                    : 'Chat WhatsApp (Sandbox)'}
              </p>
              <p className="text-[10px] text-emerald-800 truncate">
                {activeConv.conversation.customer_phone} ·{' '}
                {activeConv.active_provider === 'OPENWA'
                  ? 'Envío directo conectado'
                  : activeConv.meta_cloud_live
                    ? 'Envío automático activo'
                    : 'Modo prueba'}
              </p>
            </div>
            {activeConv.whatsapp_chat_url && (
              <a
                href={activeConv.whatsapp_chat_url}
                target="_blank"
                rel="noopener noreferrer"
                className="px-3 py-1.5 rounded-xl bg-emerald-600 text-white text-[11px] font-black flex items-center gap-1 shrink-0"
              >
                <ExternalLink size={12} /> Abrir en WhatsApp
              </a>
            )}
          </div>

          <div className="p-3 rounded-2xl bg-white border border-[#e1e8f8] flex items-center justify-between gap-2 text-xs">
            <div>
              <p className="font-black text-[#0b2545]">{activeConv.conversation.order_summary || 'Pedido'}</p>
              {activeConv.conversation.order_amount_cents && (
                <p className="text-[#1a3bb0] font-bold">{soles(activeConv.conversation.order_amount_cents)}</p>
              )}
            </div>
            <button
              type="button"
              onClick={() => void handleTakeover()}
              className={`px-3 py-1.5 rounded-xl text-[11px] font-black flex items-center gap-1 cursor-pointer ${
                activeConv.conversation.taken_by_owner ? 'bg-amber-100 text-amber-900' : 'bg-[#eff3ff] text-[#1a3bb0]'
              }`}
            >
              <UserCheck size={13} />
              {activeConv.conversation.taken_by_owner ? 'Devolver al agente' : 'Pausar bot aquí'}
            </button>
          </div>

          <div className="space-y-2 max-h-64 overflow-y-auto p-1">
            {activeConv.messages.map((m) => (
              <div
                key={m.id}
                className={`p-3 rounded-2xl text-xs max-w-[85%] ${
                  m.sender === 'CUSTOMER'
                    ? 'bg-white border border-[#e1e8f8] text-[#0b2545]'
                    : m.sender === 'OWNER'
                      ? 'ml-auto bg-[#0b2545] text-white'
                      : 'ml-auto bg-[#1a3bb0] text-white'
                }`}
              >
                <div className="flex items-center justify-between gap-2 mb-0.5">
                  <p className="text-[9px] opacity-75 font-bold uppercase">
                    {m.sender === 'CUSTOMER' ? 'Cliente (WhatsApp)' : m.sender === 'OWNER' ? 'Tú → WhatsApp' : 'Agente → WhatsApp'}
                  </p>
                  {m.sender !== 'CUSTOMER' && m.delivery_status && (
                    <span className="inline-flex items-center gap-0.5 text-[9px] opacity-85 font-bold">
                      <CheckCheck size={11} className={m.delivery_status === 'READ' ? 'text-sky-300' : ''} />
                      {m.delivery_status === 'READ'
                        ? 'Leído'
                        : m.delivery_status === 'DELIVERED'
                          ? 'Entregado'
                          : m.delivery_status === 'SENT'
                            ? 'Enviado'
                            : m.delivery_status === 'FAILED'
                              ? 'Error'
                              : 'Prueba'}
                    </span>
                  )}
                </div>
                <p className="whitespace-pre-line">{m.body}</p>
              </div>
            ))}
          </div>

          <form onSubmit={handleReply} className="flex gap-2">
            <input
              type="text"
              value={replyText}
              onChange={(e) => setReplyText(e.target.value)}
              placeholder="Enviar directo al WhatsApp del cliente…"
              className="flex-1 px-3.5 py-2.5 rounded-xl bg-white border border-[#c5cfe8] text-xs outline-none focus:border-[#1a3bb0]"
            />
            <button type="submit" className="px-4 py-2.5 rounded-xl bg-emerald-600 text-white text-xs font-black cursor-pointer">
              WhatsApp
            </button>
          </form>

          {overview.sandbox && (
            <div className="p-2.5 rounded-2xl bg-[#f7f9ff] border border-dashed border-[#c5cfe8] space-y-1.5">
              <p className="text-[10px] font-bold text-[#4a5f7e]">Prueba rápida de webhook Meta (Sandbox): simula lo que escribe el cliente en WhatsApp</p>
              <div className="flex gap-1.5">
                <input
                  value={simText}
                  onChange={(e) => setSimText(e.target.value)}
                  placeholder='Ej. "Quiero 2 polos"'
                  className="flex-1 px-2.5 py-1.5 rounded-lg bg-white border border-[#d3dcf2] text-[11px]"
                />
                <button
                  type="button"
                  disabled={busy || !simText.trim()}
                  onClick={() => void handleSimulateInbound()}
                  className="px-3 py-1.5 rounded-lg bg-[#1a3bb0] text-white text-[11px] font-bold cursor-pointer disabled:opacity-50"
                >
                  Simular
                </button>
              </div>
            </div>
          )}
        </div>
      )}

      {/* ── G6 · Pagos por confirmar (conciliación automática; solo anular a mano) ────── */}
      {view === 'G6' && (
        <div className="space-y-2.5">
          <div className="p-3 rounded-2xl bg-[#eff3ff] text-[11px] text-[#0b2545]">
            Los cobros pasan a <strong>Validada</strong> solos cuando el validador o Kuota Payments confirma el depósito. Aquí solo puedes anular cobros cancelados.
          </div>
          {payments.length === 0 ? (
            <div className="p-6 bg-white rounded-2xl border border-dashed border-[#c5cfe8] text-center text-xs text-[#4a5f7e]">
              No tienes cobros emitidos desde el agente todavía.
            </div>
          ) : (
            payments.map((p) => (
              <div key={p.id} className="p-3.5 bg-white rounded-2xl border border-[#e1e8f8] flex items-center justify-between gap-2">
                <div className="min-w-0">
                  <p className="text-xs font-black text-[#0b2545] truncate">{p.customer_name} · {soles(p.amount_cents)}</p>
                  <p className="text-[10px] text-[#4a5f7e] truncate">{p.concept} · {p.method === 'KUOTA_PAYMENTS' ? 'Kuota Payments' : 'QR Yape/Plin'}</p>
                </div>
                {p.status === 'PENDING' ? (
                  <button
                    type="button"
                    onClick={() => void handleCancelPending(p.id)}
                    className="px-2.5 py-1.5 rounded-xl bg-red-50 text-red-700 text-[10px] font-bold flex items-center gap-1 shrink-0 cursor-pointer"
                  >
                    <XCircle size={12} /> Anular
                  </button>
                ) : (
                  <span className={`px-2 py-0.5 rounded-full text-[10px] font-bold shrink-0 ${p.status === 'VALIDATED' ? 'bg-emerald-100 text-emerald-800' : 'bg-slate-100 text-slate-600'}`}>
                    {p.status === 'VALIDATED' ? 'Validado' : 'Anulado'}
                  </span>
                )}
              </div>
            ))
          )}
        </div>
      )}

      {/* ── G8 · Enviar cobro por WhatsApp (con selector de agenda y Mi catálogo V5) ───── */}
      {view === 'G8' && (
        <form onSubmit={handleSendCharge} className="space-y-3 bg-white p-4 rounded-3xl border border-[#e1e8f8]">
          {g8Recents.length > 0 && (
            <div className="space-y-1">
              <p className="text-[10px] font-black uppercase tracking-wider text-[#4a5f7e]">Clientes frecuentes</p>
              <div className="flex gap-1.5 overflow-x-auto pb-1">
                {g8Recents.map((rc) => (
                  <button
                    key={rc.phone}
                    type="button"
                    onClick={() => {
                      setChargeName(rc.name || 'Cliente');
                      setChargePhone(rc.phone.replace(/\D/g, '').slice(-9));
                    }}
                    className="shrink-0 px-2.5 py-1 rounded-full bg-[#eff3ff] text-[#00248b] text-[11px] font-bold cursor-pointer"
                  >
                    {rc.name || rc.phone}
                  </button>
                ))}
              </div>
            </div>
          )}

          {g8Catalog.length > 0 && (
            <div className="space-y-1">
              <p className="text-[10px] font-black uppercase tracking-wider text-[#4a5f7e]">Elegir de mi catálogo</p>
              <div className="flex gap-1.5 overflow-x-auto pb-1">
                {g8Catalog.map((item) => (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => {
                      setChargeConcept(item.name);
                      setChargeAmount((item.price_cents / 100).toFixed(2));
                    }}
                    className="shrink-0 px-2.5 py-1.5 rounded-xl bg-[#f9f9ff] border border-[#d3dcf2] hover:border-[#1a3bb0] text-left cursor-pointer"
                  >
                    <p className="text-[11px] font-bold text-[#0b2545] truncate max-w-[115px]">{item.name}</p>
                    <p className="text-[10px] font-black text-[#1a3bb0]">{soles(item.price_cents)}</p>
                  </button>
                ))}
              </div>
            </div>
          )}

          <div>
            <label className="text-xs font-bold text-[#0b2545]">Nombre del cliente</label>
            <input type="text" required value={chargeName} onChange={(e) => setChargeName(e.target.value)} placeholder="Ej. Rosa Pérez" className="w-full mt-1 px-3 py-2.5 rounded-xl border border-[#c5cfe8] text-xs font-semibold" />
          </div>
          <div>
            <label className="text-xs font-bold text-[#0b2545]">WhatsApp del cliente</label>
            <input type="tel" required maxLength={9} value={chargePhone} onChange={(e) => setChargePhone(e.target.value.replace(/\D/g, '').slice(0, 9))} placeholder="987654321" className="w-full mt-1 px-3 py-2.5 rounded-xl border border-[#c5cfe8] font-mono text-xs font-bold" />
          </div>
          <div className="grid grid-cols-2 gap-2">
            <div>
              <label className="text-xs font-bold text-[#0b2545]">Monto (S/)</label>
              <input type="number" step="0.01" min="1" required value={chargeAmount} onChange={(e) => setChargeAmount(e.target.value)} placeholder="45.00" className="w-full mt-1 px-3 py-2.5 rounded-xl border border-[#c5cfe8] text-xs font-black" />
            </div>
            <div>
              <label className="text-xs font-bold text-[#0b2545]">Concepto</label>
              <input type="text" value={chargeConcept} onChange={(e) => setChargeConcept(e.target.value)} placeholder="2 polos Pima" className="w-full mt-1 px-3 py-2.5 rounded-xl border border-[#c5cfe8] text-xs" />
            </div>
          </div>

          <div className="space-y-1.5">
            <label className="text-xs font-bold text-[#0b2545]">Forma de cobro</label>
            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                onClick={() => setChargeMethod('YAPE_PLIN_QR')}
                className={`p-2.5 rounded-xl border text-left text-[11px] font-bold cursor-pointer ${
                  chargeMethod === 'YAPE_PLIN_QR' ? 'bg-[#eff3ff] border-[#1a3bb0] text-[#00248b]' : 'border-[#e1e8f8] text-[#4a5f7e]'
                }`}
              >
                <QrCode size={14} className="mb-1" /> QR Yape / Plin
              </button>
              <button
                type="button"
                onClick={() => {
                  if (!overview.is_formal) { onOpenFormalize(); return; }
                  setChargeMethod('KUOTA_PAYMENTS');
                }}
                className={`p-2.5 rounded-xl border text-left text-[11px] font-bold cursor-pointer ${
                  chargeMethod === 'KUOTA_PAYMENTS' ? 'bg-[#eff3ff] border-[#1a3bb0] text-[#00248b]' : 'border-[#e1e8f8] text-[#4a5f7e]'
                }`}
              >
                <div className="flex items-center justify-between mb-1">
                  <Send size={14} />
                  {!overview.is_formal && <Lock size={12} className="text-amber-600" />}
                </div>
                Kuota Payments {!overview.is_formal && '(RUC)'}
              </button>
            </div>
          </div>

          <button type="submit" disabled={busy} className="w-full py-3.5 rounded-2xl bg-gradient-to-r from-[#00248b] to-[#1a3bb0] text-white font-black text-xs cursor-pointer">
            {busy ? 'Enviando…' : 'Enviar cobro por WhatsApp'}
          </button>
        </form>
      )}
    </div>
  );
};
