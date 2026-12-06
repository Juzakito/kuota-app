// Estudio del Bot WhatsApp (IA Generativa, Horarios Lima, Escudo Personales vs. Clientes y Probador en vivo)
import React, { useState } from 'react';
import { m, useReducedMotion } from 'framer-motion';
import { v2Api, type AgentOverview } from '../../api/v2';
import { useToast } from '../../components/toast-context';
import {
  Brain,
  Clock,
  KeyRound,
  Lock,
  Moon,
  Play,
  Plus,
  Send,
  Shield,
  Sparkles,
  Sun,
  UserCheck,
  X
} from 'lucide-react';

export type BotStudioTab = 'ai' | 'schedule' | 'filter' | 'test';

interface AgentBotStudioProps {
  overview: AgentOverview;
  initialTab?: BotStudioTab;
  onSaved: () => void;
  onOpenCatalog: () => void;
  onOpenFormalize: () => void;
  onDisconnectWhatsApp: () => void;
}

const WEEK_DAYS = [
  { id: 1, short: 'L', label: 'Lun' },
  { id: 2, short: 'M', label: 'Mar' },
  { id: 3, short: 'M', label: 'Mié' },
  { id: 4, short: 'J', label: 'Jue' },
  { id: 5, short: 'V', label: 'Vie' },
  { id: 6, short: 'S', label: 'Sáb' },
  { id: 0, short: 'D', label: 'Dom' }
];

const COOLDOWN_OPTIONS = [
  { min: 15, label: '15 min' },
  { min: 30, label: '30 min' },
  { min: 60, label: '1 hora' },
  { min: 120, label: '2 horas' },
  { min: 0, label: 'Manual' }
];

const TEST_PRESETS = [
  { label: 'Chat personal', text: 'Hola hermano ya llegué a la casa, almorzamos?' },
  { label: 'Ver catálogo', text: 'Hola, qué productos tienen y precios?' },
  { label: 'Pedir 2 uds.', text: 'Quiero pedir 2 unidades por favor' },
  { label: 'Delivery', text: 'Hacen delivery a Miraflores y cuánto cuesta?' }
];

export const AgentBotStudio: React.FC<AgentBotStudioProps> = ({
  overview,
  initialTab = 'ai',
  onSaved,
  onOpenCatalog,
  onOpenFormalize,
  onDisconnectWhatsApp
}) => {
  const toast = useToast();
  const reduced = useReducedMotion();
  const [tab, setTab] = useState<BotStudioTab>(initialTab);
  const [saving, setSaving] = useState(false);

  // 1. IA & Negocio
  const [agentName, setAgentName] = useState(overview.config.agent_name || 'Asistente Kuota');
  const [tone, setTone] = useState<'CERCANO' | 'PROFESIONAL' | 'DIRECTO'>(overview.config.tone || 'CERCANO');
  const [aiEnabled, setAiEnabled] = useState(overview.ai_brain?.enabled !== false);
  const [aiProvider, setAiProvider] = useState<'AUTO' | 'GEMINI' | 'OPENAI' | 'LOCAL'>(overview.ai_brain?.provider || 'AUTO');
  const [aiApiKey, setAiApiKey] = useState('');
  const [showKeyBox, setShowKeyBox] = useState(false);
  const [instructions, setInstructions] = useState(overview.config.business_instructions || '');
  const [autoSendPhotos, setAutoSendPhotos] = useState(overview.config.auto_send_photos !== false);
  const [acceptYape, setAcceptYape] = useState(overview.config.accept_yape_plin);
  const [acceptPos, setAcceptPos] = useState(overview.config.accept_kuota_payments);

  // 2. Horarios (Lima)
  const [hoursEnabled, setHoursEnabled] = useState(Boolean(overview.schedule?.enabled));
  const [days, setDays] = useState<number[]>(overview.schedule?.hours?.days ?? [1, 2, 3, 4, 5, 6]);
  const [startTime, setStartTime] = useState(overview.schedule?.hours?.start || '09:00');
  const [endTime, setEndTime] = useState(overview.schedule?.hours?.end || '20:00');
  const [afterHoursMode, setAfterHoursMode] = useState<'AUTO_REPLY' | 'AWAY_MESSAGE' | 'SILENT'>(
    overview.schedule?.after_hours_mode || 'AWAY_MESSAGE'
  );
  const [awayMessage, setAwayMessage] = useState(
    overview.schedule?.after_hours_message ||
      '¡Hola! En este momento estamos fuera de horario. Déjanos tu consulta o compra directo en nuestra tienda online.'
  );

  // 3. Personales vs. Clientes
  const [filterMode, setFilterMode] = useState<'COMMERCIAL_ONLY' | 'ALL_EXCEPT_EXCLUDED' | 'ALLOWLIST_ONLY'>(
    overview.contact_filter?.mode || 'COMMERCIAL_ONLY'
  );
  const [excludedPhones, setExcludedPhones] = useState<string[]>(overview.contact_filter?.excluded_phones || []);
  const [allowedPhones, setAllowedPhones] = useState<string[]>(overview.contact_filter?.allowed_phones || []);
  const [keywords, setKeywords] = useState<string[]>(overview.contact_filter?.commercial_keywords || []);
  const [newPhoneInput, setNewPhoneInput] = useState('');
  const [newKeywordInput, setNewKeywordInput] = useState('');
  const [cooldownMin, setCooldownMin] = useState<number>(overview.config.human_takeover_cooldown_min ?? 30);

  // 4. Probador en vivo
  const [testText, setTestText] = useState('');
  const [testPhone, setTestPhone] = useState('912345678');
  const [simAfterHours, setSimAfterHours] = useState(false);
  const [testing, setTesting] = useState(false);
  const [testResult, setTestResult] = useState<Awaited<ReturnType<typeof v2Api.testAgentBrain>> | null>(null);

  const engineLabel =
    overview.ai_brain?.active_engine === 'GEMINI'
      ? 'IA Gemini activa'
      : overview.ai_brain?.active_engine === 'OPENAI'
        ? 'IA OpenAI activa'
        : 'Motor Inteligente Kuota';

  const buildScheduleSummary = () => {
    const ordered = WEEK_DAYS.filter((d) => days.includes(d.id)).map((d) => d.label);
    const dayStr = ordered.length === 7 ? 'Todos los días' : ordered.length === 0 ? 'Según disponibilidad' : ordered.join(', ');
    return `${dayStr} · ${startTime} a ${endTime}`;
  };

  const handleSaveAll = async (clearKey = false) => {
    setSaving(true);
    try {
      await v2Api.updateAgentConfig({
        agent_name: agentName.trim() || 'Asistente Kuota',
        tone,
        schedule_text: buildScheduleSummary(),
        accept_yape_plin: acceptYape,
        accept_kuota_payments: acceptPos,
        ai_enabled: aiEnabled,
        ai_provider: aiProvider,
        ...(aiApiKey.trim() ? { ai_api_key: aiApiKey.trim() } : {}),
        ...(clearKey ? { clear_ai_api_key: true } : {}),
        business_instructions: instructions.trim(),
        auto_send_photos: autoSendPhotos,
        business_hours_enabled: hoursEnabled,
        business_hours: {
          timezone: 'America/Lima',
          days: days.length ? days : [1, 2, 3, 4, 5, 6],
          start: startTime,
          end: endTime
        },
        after_hours_mode: afterHoursMode,
        after_hours_message: awayMessage.trim(),
        contact_filter_mode: filterMode,
        excluded_phones: excludedPhones,
        allowed_phones: allowedPhones,
        commercial_keywords: keywords,
        human_takeover_cooldown_min: cooldownMin
      });
      setAiApiKey('');
      toast.success(clearKey ? 'Clave IA eliminada.' : 'Comportamiento del bot guardado.');
      onSaved();
    } catch (e: any) {
      toast.error(e?.message || 'No pudimos guardar los ajustes del bot.');
    } finally {
      setSaving(false);
    }
  };

  const toggleDay = (d: number) => {
    setDays((prev) => (prev.includes(d) ? prev.filter((x) => x !== d) : [...prev, d]));
  };

  const addPhoneToList = (target: 'excluded' | 'allowed') => {
    const p = newPhoneInput.replace(/\D/g, '').replace(/^51(?=\d{9}$)/, '');
    if (p.length !== 9 || !p.startsWith('9')) {
      toast.error('Ingresa un celular peruano de 9 dígitos.');
      return;
    }
    if (target === 'excluded') {
      setExcludedPhones((prev) => (prev.includes(p) ? prev : [...prev, p]));
    } else {
      setAllowedPhones((prev) => (prev.includes(p) ? prev : [...prev, p]));
    }
    setNewPhoneInput('');
  };

  const addKeyword = () => {
    const kw = newKeywordInput.trim().toLowerCase();
    if (kw.length < 2) return;
    setKeywords((prev) => (prev.includes(kw) ? prev : [...prev, kw]));
    setNewKeywordInput('');
  };

  const runBrainTest = async (overrideText?: string) => {
    const q = (overrideText ?? testText).trim();
    if (!q) return;
    if (overrideText) setTestText(overrideText);
    setTesting(true);
    try {
      const r = await v2Api.testAgentBrain({
        text: q,
        customer_phone: testPhone,
        simulate_after_hours: simAfterHours
      });
      setTestResult(r);
    } catch (e: any) {
      toast.error(e?.message || 'No pudimos simular la respuesta.');
    } finally {
      setTesting(false);
    }
  };

  const nowEval = overview.schedule?.now_eval;

  return (
    <div className="space-y-3.5">
      {/* Navegación limpia de 4 pestañas */}
      <div className="grid grid-cols-4 gap-1 p-1 rounded-2xl bg-[#eff3ff]">
        {(
          [
            { id: 'ai', label: 'IA', icon: Brain },
            { id: 'schedule', label: 'Horarios', icon: Clock },
            { id: 'filter', label: 'Escudo', icon: Shield },
            { id: 'test', label: 'Probar', icon: Play }
          ] as const
        ).map((t) => (
          <button
            key={t.id}
            type="button"
            onClick={() => setTab(t.id)}
            className={`relative py-2 rounded-xl text-[11px] font-black flex items-center justify-center gap-1 cursor-pointer transition-colors ${
              tab === t.id ? 'text-white' : 'text-[#4a5f7e]'
            }`}
          >
            {tab === t.id && (
              <m.span
                layoutId="bot-studio-tab-pill"
                transition={reduced ? { duration: 0 } : { type: 'spring', stiffness: 500, damping: 34 }}
                className="absolute inset-0 rounded-xl bg-[#1a3bb0] shadow-xs"
              />
            )}
            <span className="relative z-10 inline-flex items-center gap-1">
              <t.icon size={13} /> {t.label}
            </span>
          </button>
        ))}
      </div>

      {/* ── TAB 1: IA GENERATIVA & NEGOCIO ─────────────────────────────── */}
      {tab === 'ai' && (
        <div className="space-y-3 bg-white p-4 rounded-3xl border border-[#e1e8f8]">
          {/* Motor activo */}
          <div className="p-3 rounded-2xl bg-gradient-to-r from-[#00248b] to-[#1a3bb0] text-white flex items-center justify-between gap-2">
            <div className="min-w-0">
              <p className="text-[10px] font-bold text-blue-200 uppercase">Cerebro activo</p>
              <p className="text-xs font-black flex items-center gap-1.5 mt-0.5">
                <Sparkles size={13} className="text-amber-300" /> {engineLabel}
              </p>
            </div>
            <label className="flex items-center gap-1.5 text-[11px] font-black cursor-pointer shrink-0">
              <input
                type="checkbox"
                checked={aiEnabled}
                onChange={(e) => setAiEnabled(e.target.checked)}
                className="w-4 h-4 accent-emerald-400"
              />
              IA activa
            </label>
          </div>

          <div className="grid grid-cols-2 gap-2">
            <div>
              <label className="text-[11px] font-bold text-[#4a5f7e]">Nombre del bot</label>
              <input
                type="text"
                value={agentName}
                onChange={(e) => setAgentName(e.target.value)}
                className="mt-1 w-full px-3 py-2 rounded-xl border border-[#d3dcf2] text-xs font-bold text-[#0b2545]"
              />
            </div>
            <div>
              <label className="text-[11px] font-bold text-[#4a5f7e]">Catálogo (Kuota Studio)</label>
              <button
                type="button"
                onClick={onOpenCatalog}
                className="mt-1 w-full px-3 py-2 rounded-xl bg-[#eff3ff] text-[#00248b] text-xs font-black text-left truncate cursor-pointer"
              >
                {overview.metrics.catalog_items} productos · Studio ↗
              </button>
            </div>
          </div>

          <div>
            <label className="text-[11px] font-bold text-[#4a5f7e]">Personalidad</label>
            <div className="grid grid-cols-3 gap-1.5 mt-1">
              {(
                [
                  { id: 'CERCANO', label: 'Cercano', hint: 'Amable' },
                  { id: 'PROFESIONAL', label: 'Profesional', hint: 'Formal' },
                  { id: 'DIRECTO', label: 'Directo', hint: 'Rápido' }
                ] as const
              ).map((t) => (
                <button
                  key={t.id}
                  type="button"
                  onClick={() => setTone(t.id)}
                  className={`p-2 rounded-xl border text-center cursor-pointer ${
                    tone === t.id ? 'bg-[#eff3ff] border-[#1a3bb0] text-[#00248b]' : 'border-[#e1e8f8] text-[#4a5f7e]'
                  }`}
                >
                  <p className="text-[11px] font-black">{t.label}</p>
                  <p className="text-[9px] opacity-80">{t.hint}</p>
                </button>
              ))}
            </div>
          </div>

          <div>
            <label className="text-[11px] font-bold text-[#4a5f7e]">Instrucciones y promos para la IA</label>
            <textarea
              rows={3}
              value={instructions}
              onChange={(e) => setInstructions(e.target.value)}
              placeholder="Ej. Delivery gratis desde S/ 120 en Lima. Cambios hasta 7 días. Pregunta talla antes de cerrar."
              className="mt-1 w-full p-3 rounded-xl border border-[#d3dcf2] text-xs text-[#0b2545]"
            />
          </div>

          <div className="space-y-1.5 text-xs">
            <label className="flex items-center justify-between p-2.5 rounded-xl bg-[#f7f9ff] cursor-pointer">
              <span className="font-bold text-[#0b2545]">Enviar foto del producto en WhatsApp</span>
              <input type="checkbox" checked={autoSendPhotos} onChange={(e) => setAutoSendPhotos(e.target.checked)} className="accent-[#1a3bb0]" />
            </label>
            <label className="flex items-center justify-between p-2.5 rounded-xl bg-[#f7f9ff] cursor-pointer">
              <span className="font-bold text-[#0b2545]">Cobrar con QR Yape / Plin</span>
              <input type="checkbox" checked={acceptYape} onChange={(e) => setAcceptYape(e.target.checked)} className="accent-[#1a3bb0]" />
            </label>
            {overview.is_formal ? (
              <label className="flex items-center justify-between p-2.5 rounded-xl bg-[#f7f9ff] cursor-pointer">
                <span className="font-bold text-[#0b2545]">Cobrar con 360 Pay + boleta automática</span>
                <input type="checkbox" checked={acceptPos} onChange={(e) => setAcceptPos(e.target.checked)} className="accent-[#1a3bb0]" />
              </label>
            ) : (
              <button
                type="button"
                onClick={onOpenFormalize}
                className="w-full p-2.5 rounded-xl bg-amber-50 border border-amber-200 flex items-center justify-between text-left cursor-pointer"
              >
                <span className="text-amber-900 font-bold text-xs">360 Pay + boletas · Requiere RUC</span>
                <Lock size={13} className="text-amber-700" />
              </button>
            )}
          </div>

          {/* Clave IA propia opcional (colapsable) */}
          <div className="pt-1 border-t border-[#eef2fb]">
            <button
              type="button"
              onClick={() => setShowKeyBox((v) => !v)}
              className="w-full flex items-center justify-between text-[11px] font-bold text-[#1a3bb0] cursor-pointer"
            >
              <span className="flex items-center gap-1.5">
                <KeyRound size={13} /> Motor IA propio (Gemini / OpenAI) {overview.ai_brain?.has_merchant_key ? '· Conectado' : '· Opcional'}
              </span>
              <span>{showKeyBox ? 'Ocultar' : 'Configurar'}</span>
            </button>
            {showKeyBox && (
              <div className="mt-2 p-3 rounded-2xl bg-[#f7f9ff] border border-[#d3dcf2] space-y-2">
                <div className="grid grid-cols-4 gap-1">
                  {(['AUTO', 'GEMINI', 'OPENAI', 'LOCAL'] as const).map((p) => (
                    <button
                      key={p}
                      type="button"
                      onClick={() => setAiProvider(p)}
                      className={`py-1.5 rounded-lg text-[10px] font-black cursor-pointer ${
                        aiProvider === p ? 'bg-[#1a3bb0] text-white' : 'bg-white border border-[#d3dcf2] text-[#4a5f7e]'
                      }`}
                    >
                      {p === 'LOCAL' ? 'Kuota' : p}
                    </button>
                  ))}
                </div>
                {aiProvider !== 'LOCAL' && (
                  <input
                    type="password"
                    value={aiApiKey}
                    onChange={(e) => setAiApiKey(e.target.value)}
                    placeholder={
                      overview.ai_brain?.has_merchant_key
                        ? 'Clave guardada (pega otra para reemplazar)'
                        : aiProvider === 'OPENAI'
                          ? 'Pega tu API key de OpenAI (sk-…)'
                          : 'Pega tu API key de Google Gemini (AIza…)'
                    }
                    className="w-full px-3 py-2 rounded-xl bg-white border border-[#c5cfe8] font-mono text-[11px]"
                  />
                )}
                {overview.ai_brain?.has_merchant_key && (
                  <button
                    type="button"
                    disabled={saving}
                    onClick={() => void handleSaveAll(true)}
                    className="text-[11px] font-bold text-rose-600 cursor-pointer"
                  >
                    Quitar clave guardada
                  </button>
                )}
              </div>
            )}
          </div>
        </div>
      )}

      {/* ── TAB 2: HORARIOS (HORA LIMA) ────────────────────────────────── */}
      {tab === 'schedule' && (
        <div className="space-y-3 bg-white p-4 rounded-3xl border border-[#e1e8f8]">
          <div className="flex items-center justify-between gap-2">
            <div>
              <h2 className="text-xs font-black text-[#0b2545]">Horario comercial (Lima)</h2>
              {nowEval && (
                <p className={`text-[10px] font-bold mt-0.5 flex items-center gap-1 ${nowEval.isOpen ? 'text-emerald-700' : 'text-amber-700'}`}>
                  {nowEval.isOpen ? <Sun size={11} /> : <Moon size={11} />}
                  {nowEval.isOpen ? `Abierto ahora (${nowEval.hhmm})` : `Fuera de horario ahora (${nowEval.hhmm})`}
                </p>
              )}
            </div>
            <button
              type="button"
              role="switch"
              aria-checked={hoursEnabled}
              onClick={() => setHoursEnabled((v) => !v)}
              className={`px-3 py-1.5 rounded-full text-[11px] font-black cursor-pointer ${
                hoursEnabled ? 'bg-[#1a3bb0] text-white' : 'bg-[#eff3ff] text-[#4a5f7e]'
              }`}
            >
              {hoursEnabled ? 'Activado' : '24/7 libre'}
            </button>
          </div>

          {hoursEnabled && (
            <>
              <div className="space-y-1.5">
                <p className="text-[11px] font-bold text-[#4a5f7e]">Días de atención</p>
                <div className="grid grid-cols-7 gap-1">
                  {WEEK_DAYS.map((d) => {
                    const active = days.includes(d.id);
                    return (
                      <button
                        key={d.id}
                        type="button"
                        onClick={() => toggleDay(d.id)}
                        className={`h-9 rounded-xl text-xs font-black cursor-pointer transition ${
                          active ? 'bg-[#1a3bb0] text-white' : 'bg-[#eff3ff] text-[#4a5f7e]'
                        }`}
                      >
                        {d.short}
                      </button>
                    );
                  })}
                </div>
              </div>

              <div className="grid grid-cols-2 gap-2">
                <div>
                  <label className="text-[11px] font-bold text-[#4a5f7e]">Abre</label>
                  <input
                    type="time"
                    value={startTime}
                    onChange={(e) => setStartTime(e.target.value)}
                    className="mt-1 w-full px-3 py-2 rounded-xl border border-[#d3dcf2] text-xs font-black text-[#0b2545]"
                  />
                </div>
                <div>
                  <label className="text-[11px] font-bold text-[#4a5f7e]">Cierra</label>
                  <input
                    type="time"
                    value={endTime}
                    onChange={(e) => setEndTime(e.target.value)}
                    className="mt-1 w-full px-3 py-2 rounded-xl border border-[#d3dcf2] text-xs font-black text-[#0b2545]"
                  />
                </div>
              </div>

              <div className="space-y-1.5">
                <p className="text-[11px] font-bold text-[#4a5f7e]">Fuera de horario</p>
                {(
                  [
                    { id: 'AWAY_MESSAGE', title: 'Mensaje de ausencia + tienda', desc: 'Avisa tu horario y comparte link 24/7' },
                    { id: 'AUTO_REPLY', title: 'Vender 24/7 con IA', desc: 'Atiende y cierra pedidos incluso de noche' },
                    { id: 'SILENT', title: 'Silencio total', desc: 'No envía respuestas hasta que abras' }
                  ] as const
                ).map((opt) => (
                  <button
                    key={opt.id}
                    type="button"
                    onClick={() => setAfterHoursMode(opt.id)}
                    className={`w-full p-2.5 rounded-2xl border text-left cursor-pointer ${
                      afterHoursMode === opt.id ? 'bg-[#eff3ff] border-[#1a3bb0]' : 'bg-white border-[#e1e8f8]'
                    }`}
                  >
                    <p className="text-xs font-black text-[#0b2545]">{opt.title}</p>
                    <p className="text-[10px] text-[#4a5f7e]">{opt.desc}</p>
                  </button>
                ))}
              </div>

              {afterHoursMode === 'AWAY_MESSAGE' && (
                <div>
                  <label className="text-[11px] font-bold text-[#4a5f7e]">Mensaje de ausencia</label>
                  <textarea
                    rows={2}
                    value={awayMessage}
                    onChange={(e) => setAwayMessage(e.target.value)}
                    className="mt-1 w-full p-2.5 rounded-xl border border-[#d3dcf2] text-xs text-[#0b2545]"
                  />
                </div>
              )}
            </>
          )}
        </div>
      )}

      {/* ── TAB 3: ESCUDO PERSONALES VS. CLIENTES ──────────────────────── */}
      {tab === 'filter' && (
        <div className="space-y-3 bg-white p-4 rounded-3xl border border-[#e1e8f8]">
          <div>
            <h2 className="text-xs font-black text-[#0b2545] flex items-center gap-1.5">
              <Shield size={14} className="text-[#1a3bb0]" /> Escudo personales vs. clientes
            </h2>
            <p className="text-[10.5px] text-[#4a5f7e] mt-0.5">
              Protege tus chats con familia y amigos si usas tu WhatsApp personal y de negocio.
            </p>
          </div>

          <div className="space-y-1.5">
            {(
              [
                {
                  id: 'COMMERCIAL_ONLY',
                  title: 'Solo clientes e intención de compra',
                  badge: 'Recomendado',
                  desc: 'Responde consultas de catálogo, precios, stock o pedidos. Ignora chats personales.'
                },
                {
                  id: 'ALL_EXCEPT_EXCLUDED',
                  title: 'Todos menos contactos bloqueados',
                  badge: null,
                  desc: 'Ideal para un número 100% dedicado al negocio.'
                },
                {
                  id: 'ALLOWLIST_ONLY',
                  title: 'Solo números autorizados (pruebas)',
                  badge: null,
                  desc: 'El bot solo responderá a la lista que agregues abajo.'
                }
              ] as const
            ).map((opt) => (
              <button
                key={opt.id}
                type="button"
                onClick={() => setFilterMode(opt.id)}
                className={`w-full p-2.5 rounded-2xl border text-left cursor-pointer ${
                  filterMode === opt.id ? 'bg-[#eff3ff] border-[#1a3bb0]' : 'bg-white border-[#e1e8f8]'
                }`}
              >
                <div className="flex items-center justify-between gap-2">
                  <p className="text-xs font-black text-[#0b2545]">{opt.title}</p>
                  {opt.badge && (
                    <span className="px-2 py-0.5 rounded-full bg-emerald-100 text-emerald-800 text-[9px] font-black">{opt.badge}</span>
                  )}
                </div>
                <p className="text-[10px] text-[#4a5f7e] mt-0.5">{opt.desc}</p>
              </button>
            ))}
          </div>

          {/* Lista de contactos excluidos o autorizados */}
          <div className="space-y-1.5 pt-1 border-t border-[#eef2fb]">
            <label className="text-[11px] font-bold text-[#0b2545]">
              {filterMode === 'ALLOWLIST_ONLY' ? 'Números autorizados (9 dígitos)' : 'Contactos personales (el bot nunca responde)'}
            </label>
            <div className="flex gap-1.5">
              <input
                type="tel"
                maxLength={9}
                value={newPhoneInput}
                onChange={(e) => setNewPhoneInput(e.target.value.replace(/\D/g, '').slice(0, 9))}
                placeholder="Ej. 987654321"
                className="flex-1 px-3 py-2 rounded-xl border border-[#d3dcf2] font-mono text-xs font-bold"
              />
              <button
                type="button"
                onClick={() => addPhoneToList(filterMode === 'ALLOWLIST_ONLY' ? 'allowed' : 'excluded')}
                className="px-3 py-2 rounded-xl bg-[#1a3bb0] text-white text-xs font-black flex items-center gap-1 cursor-pointer"
              >
                <Plus size={13} /> Agregar
              </button>
            </div>
            <div className="flex flex-wrap gap-1.5">
              {(filterMode === 'ALLOWLIST_ONLY' ? allowedPhones : excludedPhones).map((ph) => (
                <span key={ph} className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-[#eff3ff] text-[#00248b] font-mono text-[11px] font-bold">
                  {ph}
                  <button
                    type="button"
                    aria-label={`Quitar ${ph}`}
                    onClick={() =>
                      filterMode === 'ALLOWLIST_ONLY'
                        ? setAllowedPhones((prev) => prev.filter((x) => x !== ph))
                        : setExcludedPhones((prev) => prev.filter((x) => x !== ph))
                    }
                    className="text-rose-600 cursor-pointer"
                  >
                    <X size={12} />
                  </button>
                </span>
              ))}
            </div>
          </div>

          {/* Pausa automática cuando el dueño responde desde su propio WhatsApp */}
          <div className="space-y-1.5 pt-1 border-t border-[#eef2fb]">
            <p className="text-[11px] font-bold text-[#0b2545] flex items-center gap-1.5">
              <UserCheck size={13} className="text-[#1a3bb0]" /> Si respondes tú en WhatsApp, pausar bot por:
            </p>
            <div className="flex flex-wrap gap-1.5">
              {COOLDOWN_OPTIONS.map((opt) => (
                <button
                  key={opt.min}
                  type="button"
                  onClick={() => setCooldownMin(opt.min)}
                  className={`px-2.5 py-1.5 rounded-xl text-[11px] font-black cursor-pointer ${
                    cooldownMin === opt.min ? 'bg-[#1a3bb0] text-white' : 'bg-[#eff3ff] text-[#4a5f7e]'
                  }`}
                >
                  {opt.label}
                </button>
              ))}
            </div>
          </div>

          {/* Palabras clave comerciales extra */}
          {filterMode === 'COMMERCIAL_ONLY' && (
            <div className="space-y-1.5 pt-1 border-t border-[#eef2fb]">
              <label className="text-[11px] font-bold text-[#4a5f7e]">Palabras extra que activan al bot</label>
              <div className="flex gap-1.5">
                <input
                  value={newKeywordInput}
                  onChange={(e) => setNewKeywordInput(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') {
                      e.preventDefault();
                      addKeyword();
                    }
                  }}
                  placeholder="Ej. mayorista, talla, menú…"
                  className="flex-1 px-3 py-1.5 rounded-xl border border-[#d3dcf2] text-xs"
                />
                <button
                  type="button"
                  onClick={addKeyword}
                  className="px-3 py-1.5 rounded-xl bg-[#eff3ff] text-[#00248b] text-xs font-black cursor-pointer"
                >
                  + Añadir
                </button>
              </div>
              {keywords.length > 0 && (
                <div className="flex flex-wrap gap-1.5">
                  {keywords.map((kw) => (
                    <span key={kw} className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full bg-slate-100 text-slate-700 text-[10px] font-bold">
                      {kw}
                      <button type="button" onClick={() => setKeywords((prev) => prev.filter((x) => x !== kw))} className="cursor-pointer">
                        <X size={10} />
                      </button>
                    </span>
                  ))}
                </div>
              )}
            </div>
          )}
        </div>
      )}

      {/* ── TAB 4: PROBADOR EN VIVO DEL CEREBRO IA ─────────────────────── */}
      {tab === 'test' && (
        <div className="space-y-3 bg-white p-4 rounded-3xl border border-[#e1e8f8]">
          <div className="flex items-center justify-between gap-2">
            <div>
              <h2 className="text-xs font-black text-[#0b2545]">Probador seguro en vivo</h2>
              <p className="text-[10px] text-[#4a5f7e]">Prueba respuestas, filtro y horario sin enviar WhatsApp real.</p>
            </div>
            <label className="flex items-center gap-1.5 text-[10px] font-black text-[#1a3bb0] cursor-pointer shrink-0">
              <input
                type="checkbox"
                checked={simAfterHours}
                onChange={(e) => setSimAfterHours(e.target.checked)}
                className="accent-[#1a3bb0]"
              />
              Fuera de hora
            </label>
          </div>

          <div className="flex flex-wrap gap-1.5">
            {TEST_PRESETS.map((p) => (
              <button
                key={p.label}
                type="button"
                disabled={testing}
                onClick={() => void runBrainTest(p.text)}
                className="px-2.5 py-1 rounded-full bg-[#eff3ff] text-[#00248b] text-[10px] font-black cursor-pointer"
              >
                {p.label}
              </button>
            ))}
          </div>

          <div className="grid grid-cols-3 gap-1.5">
            <input
              type="tel"
              maxLength={9}
              value={testPhone}
              onChange={(e) => setTestPhone(e.target.value.replace(/\D/g, '').slice(0, 9))}
              placeholder="Cel. prueba"
              className="px-2.5 py-2 rounded-xl border border-[#d3dcf2] font-mono text-[11px] font-bold"
            />
            <input
              value={testText}
              onChange={(e) => setTestText(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  e.preventDefault();
                  void runBrainTest();
                }
              }}
              placeholder="Escribe como un cliente…"
              className="col-span-2 px-3 py-2 rounded-xl border border-[#d3dcf2] text-xs"
            />
          </div>

          <button
            type="button"
            disabled={testing || !testText.trim()}
            onClick={() => void runBrainTest()}
            className="w-full py-2.5 rounded-2xl bg-emerald-600 text-white text-xs font-black flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-50"
          >
            <Send size={13} /> {testing ? 'Analizando…' : 'Probar respuesta del bot'}
          </button>

          {testResult && (
            <div className={`p-3 rounded-2xl border space-y-2 ${testResult.would_reply ? 'bg-emerald-50/60 border-emerald-200' : 'bg-amber-50 border-amber-200'}`}>
              <div className="flex items-center justify-between gap-2 text-[10px] font-black">
                <span className={testResult.would_reply ? 'text-emerald-800' : 'text-amber-900'}>
                  {testResult.would_reply ? '✓ El bot respondería' : '🛡️ Silenciado (no molestaría)'}
                </span>
                <span className="px-2 py-0.5 rounded-full bg-white text-[#00248b] border border-[#d3dcf2]">
                  {testResult.engine} · {testResult.intent}
                </span>
              </div>
              {testResult.reply ? (
                <div className="p-3 rounded-2xl bg-[#1a3bb0] text-white text-xs whitespace-pre-line">
                  {testResult.reply}
                </div>
              ) : (
                <p className="text-[11px] text-amber-900 font-semibold">{testResult.note || testResult.reason}</p>
              )}
              {testResult.matched_product && (
                <p className="text-[10px] font-bold text-[#0b2545]">
                  Producto detectado: <strong>{testResult.matched_product}</strong> (x{testResult.qty || 1})
                  {testResult.would_create_order ? ' · Crearía pedido automático' : ''}
                </p>
              )}
            </div>
          )}
        </div>
      )}

      {/* Acciones guardar / desconectar */}
      {tab !== 'test' && (
        <div className="space-y-2">
          <button
            type="button"
            disabled={saving}
            onClick={() => void handleSaveAll(false)}
            className="w-full py-3.5 rounded-2xl bg-gradient-to-r from-[#00248b] to-[#1a3bb0] text-white font-black text-xs shadow-md cursor-pointer disabled:opacity-60"
          >
            {saving ? 'Guardando…' : 'Guardar configuración del bot'}
          </button>
          <button
            type="button"
            disabled={saving}
            onClick={onDisconnectWhatsApp}
            className="w-full py-2.5 rounded-xl bg-red-50 text-red-700 font-bold text-xs cursor-pointer"
          >
            Desconectar WhatsApp
          </button>
        </div>
      )}
    </div>
  );
};
