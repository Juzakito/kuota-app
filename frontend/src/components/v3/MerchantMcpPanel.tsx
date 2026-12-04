// Centro de Control MCP / OAuth 2.1 para comercios en la app móvil Kuota (v5.3):
//   - Copia la URL /mcp/store para iniciar sesión automáticamente desde Claude.ai, ChatGPT o Cursor.
//   - Lista cada sesión activa (OAuth 2.1 o token manual kmc_...) con revocación en 1 toque.
//   - Muestra la bitácora en vivo de productos, cargas masivas, fotos y pedidos ejecutados por tus agentes IA.
import React, { useCallback, useEffect, useState } from 'react';
import { v3Api, type MerchantMcpConnectorsResponse } from '../../api/v3';
import { useToast } from '../toast-context';
import { buildMcpConnectGuide, formatMcpAuthMethod, summarizeMcpConnectors } from '../../lib/mcpCatalogHelper';
import { Activity, Copy, KeyRound, RefreshCw, ShieldAlert, ShieldCheck, Trash2 } from 'lucide-react';

export const MerchantMcpPanel: React.FC = () => {
  const toast = useToast();
  const [data, setData] = useState<MerchantMcpConnectorsResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [guideTab, setGuideTab] = useState<'claude' | 'chatgpt' | 'cursor'>('claude');

  const [showManualForm, setShowManualForm] = useState(false);
  const [clientName, setClientName] = useState('Claude / ChatGPT Comercio');
  const [pin, setPin] = useState('');
  const [creating, setCreating] = useState(false);
  const [createdToken, setCreatedToken] = useState<string | null>(null);

  const [showRevokeAll, setShowRevokeAll] = useState(false);
  const [revokeAllPin, setRevokeAllPin] = useState('');
  const [revokingId, setRevokingId] = useState<string | null>(null);

  const load = useCallback((showSpinner = false) => {
    if (showSpinner) setLoading(true);
    v3Api
      .getMerchantMcpConnectors()
      .then((res) => setData(res))
      .catch(() => toast.error('No pudimos cargar tus conexiones MCP.'))
      .finally(() => setLoading(false));
  }, [toast]);

  useEffect(() => {
    let active = true;
    v3Api
      .getMerchantMcpConnectors()
      .then((res) => { if (active) setData(res); })
      .catch(() => { if (active) toast.error('No pudimos cargar tus conexiones MCP.'); })
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [toast]);

  const copyText = (text: string, label: string) => {
    navigator.clipboard?.writeText(text).then(
      () => toast.success(`${label} copiado`),
      () => toast.info(text)
    );
  };

  const handleCreateManual = async () => {
    if (!/^\d{6}$/.test(pin.trim())) {
      toast.error('Ingresa tu PIN de seguridad de 6 dígitos.');
      return;
    }
    setCreating(true);
    try {
      const res = await v3Api.createMerchantMcpConnector({
        client_name: clientName.trim() || 'Cliente MCP',
        pin: pin.trim()
      });
      setCreatedToken(res.token);
      setPin('');
      toast.success('Llave kmc_ creada. Cópiala ahora.');
      load();
    } catch (e: any) {
      toast.error(e?.message || 'No se pudo generar la llave.');
    } finally {
      setCreating(false);
    }
  };

  const handleRevoke = async (id: string, name: string) => {
    setRevokingId(id);
    try {
      await v3Api.revokeMerchantMcpConnector(id);
      toast.success(`Acceso revocado para ${name}`);
      load();
    } catch (e: any) {
      toast.error(e?.message || 'No se pudo revocar el acceso.');
    } finally {
      setRevokingId(null);
    }
  };

  const handleRevokeAll = async () => {
    if (!/^\d{6}$/.test(revokeAllPin.trim())) {
      toast.error('Ingresa tu PIN de 6 dígitos para confirmar.');
      return;
    }
    setCreating(true);
    try {
      const res = await v3Api.revokeAllMerchantMcpConnectors(revokeAllPin.trim());
      setRevokeAllPin('');
      setShowRevokeAll(false);
      setCreatedToken(null);
      toast.success(`Se revocaron ${res.revoked_count} accesos MCP y tokens OAuth.`);
      load();
    } catch (e: any) {
      toast.error(e?.message || 'No se pudieron revocar los accesos.');
    } finally {
      setCreating(false);
    }
  };

  const summary = summarizeMcpConnectors(data?.connectors || []);
  const oauthUrl = data?.mcp_store_oauth_url || `${window.location.origin}/mcp/store`;

  return (
    <section className="p-4 rounded-3xl bg-white border border-[#e1e8f8] space-y-3">
      <div className="flex items-start justify-between gap-2">
        <div>
          <h2 className="text-sm font-black text-[#0b2545] flex items-center gap-2">
            <ShieldCheck size={16} className="text-[#1a3bb0]" /> Gestiona tu tienda desde cualquier LLM (MCP)
          </h2>
          <p className="text-[11px] text-[#4a5f7e] leading-relaxed mt-0.5">
            Conecta Claude.ai, ChatGPT o Cursor con OAuth 2.1 (Celular + PIN) para agregar ítems, subir lotes de hasta 100 productos, alojar fotos y despachar pedidos.
          </p>
        </div>
        <button
          type="button"
          onClick={() => load(true)}
          aria-label="Actualizar conexiones MCP"
          className="p-2 rounded-xl bg-[#eff3ff] text-[#00248b] cursor-pointer shrink-0"
        >
          <RefreshCw size={14} className={loading ? 'animate-spin' : ''} />
        </button>
      </div>

      {/* URL OAuth 2.1 */}
      <div className="p-3 rounded-2xl bg-[#f7f9ff] border border-[#dbe3f6] space-y-2">
        <div className="flex items-center justify-between gap-2">
          <span className="text-[10px] font-black uppercase tracking-wider text-[#00248b]">URL Servidor MCP · OAuth 2.1</span>
          <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-[#e6edfd] text-[#00248b]">
            {data?.tools_count || 23} herramientas
          </span>
        </div>
        <div className="flex items-center gap-2">
          <input
            readOnly
            value={oauthUrl}
            className="flex-1 min-w-0 px-2.5 py-2 rounded-xl bg-white border border-[#d3dcf2] text-[11px] font-mono text-[#0b2545]"
          />
          <button
            type="button"
            onClick={() => copyText(oauthUrl, 'URL MCP OAuth')}
            className="px-3 py-2 rounded-xl bg-[#00248b] text-white text-[11px] font-black flex items-center gap-1 cursor-pointer shrink-0"
          >
            <Copy size={12} /> Copiar
          </button>
        </div>
        <div className="flex gap-1.5 pt-0.5">
          {(['claude', 'chatgpt', 'cursor'] as const).map((k) => (
            <button
              key={k}
              type="button"
              onClick={() => setGuideTab(k)}
              className={`px-2.5 py-1 rounded-lg text-[10px] font-bold cursor-pointer ${
                guideTab === k ? 'bg-[#1a3bb0] text-white' : 'bg-white text-[#4a5f7e] border border-[#dbe3f6]'
              }`}
            >
              {k === 'claude' ? 'Claude.ai' : k === 'chatgpt' ? 'ChatGPT' : 'Cursor / IDE'}
            </button>
          ))}
        </div>
        <p className="text-[11px] text-[#4a5f7e] leading-snug">{buildMcpConnectGuide(oauthUrl, guideTab)}</p>
      </div>

      {/* Sesiones y LLMs conectados */}
      <div className="space-y-2">
        <div className="flex items-center justify-between">
          <p className="text-[11px] font-black text-[#0b2545]">
            Sesiones conectadas ({summary.activeCount} activas)
          </p>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => setShowManualForm((v) => !v)}
              className="text-[10.5px] font-black text-[#1a3bb0] flex items-center gap-1 cursor-pointer"
            >
              <KeyRound size={11} /> {showManualForm ? 'Cerrar llave' : 'Llave manual'}
            </button>
            {summary.activeCount > 0 && (
              <button
                type="button"
                onClick={() => setShowRevokeAll((v) => !v)}
                className="text-[10.5px] font-black text-red-700 flex items-center gap-1 cursor-pointer"
              >
                <ShieldAlert size={11} /> Revocar todos
              </button>
            )}
          </div>
        </div>

        {showManualForm && (
          <div className="p-3 rounded-2xl bg-[#f7f9ff] border border-[#c7d7fe] space-y-2">
            <p className="text-[11px] font-bold text-[#0b2545]">Generar llave manual (Bearer kmc_...)</p>
            <input
              value={clientName}
              onChange={(e) => setClientName(e.target.value)}
              placeholder="Nombre del agente o script"
              maxLength={40}
              className="w-full px-3 py-2 rounded-xl bg-white border border-[#d3dcf2] text-xs"
            />
            <input
              type="password"
              inputMode="numeric"
              maxLength={6}
              value={pin}
              onChange={(e) => setPin(e.target.value.replace(/\D/g, '').slice(0, 6))}
              placeholder="PIN de 6 dígitos"
              className="w-full px-3 py-2 rounded-xl bg-white border border-[#d3dcf2] text-xs font-mono tracking-widest"
            />
            <button
              type="button"
              disabled={creating}
              onClick={() => void handleCreateManual()}
              className="w-full py-2.5 rounded-xl bg-[#1a3bb0] text-white text-xs font-black cursor-pointer"
            >
              {creating ? 'Generando…' : 'Generar llave con PIN'}
            </button>
          </div>
        )}

        {createdToken && (
          <div className="p-3 rounded-2xl bg-emerald-50 border border-emerald-200 space-y-1.5">
            <p className="text-[11px] font-black text-emerald-800">Guarda esta llave ahora (no volverá a mostrarse):</p>
            <div className="flex items-center gap-2">
              <input readOnly value={createdToken} className="flex-1 min-w-0 px-2.5 py-1.5 rounded-lg bg-white border border-emerald-300 text-[10.5px] font-mono" />
              <button
                type="button"
                onClick={() => copyText(createdToken, 'Llave kmc_')}
                className="px-2.5 py-1.5 rounded-lg bg-emerald-700 text-white text-[10.5px] font-black cursor-pointer shrink-0"
              >
                Copiar
              </button>
            </div>
          </div>
        )}

        {showRevokeAll && (
          <div className="p-3 rounded-2xl bg-red-50 border border-red-200 space-y-2">
            <p className="text-[11px] font-bold text-red-800">
              Confirma con tu PIN para desconectar los {summary.activeCount} LLMs y sus refresh tokens OAuth 2.1:
            </p>
            <input
              type="password"
              inputMode="numeric"
              maxLength={6}
              value={revokeAllPin}
              onChange={(e) => setRevokeAllPin(e.target.value.replace(/\D/g, '').slice(0, 6))}
              placeholder="PIN de 6 dígitos"
              className="w-full px-3 py-2 rounded-xl bg-white border border-red-300 text-xs font-mono tracking-widest"
            />
            <button
              type="button"
              disabled={creating}
              onClick={() => void handleRevokeAll()}
              className="w-full py-2 rounded-xl bg-red-700 text-white text-xs font-black cursor-pointer"
            >
              Confirmar revocación total
            </button>
          </div>
        )}

        {!data?.connectors?.length ? (
          <p className="text-[11px] text-[#4a5f7e] bg-[#f8fafc] p-3 rounded-2xl border border-[#e1e8f8]">
            Ningún LLM conectado aún. Pega la URL de arriba en Claude.ai o ChatGPT para vincular tu tienda.
          </p>
        ) : (
          <div className="space-y-1.5">
            {data.connectors.map((c) => (
              <div
                key={c.id}
                className="p-2.5 rounded-2xl bg-[#f7f9ff] border border-[#e1e8f8] flex items-center justify-between gap-2"
              >
                <div className="min-w-0">
                  <div className="flex items-center gap-1.5">
                    <p className="text-xs font-black text-[#0b2545] truncate">{c.client_name}</p>
                    <span className="text-[9.5px] font-bold px-1.5 py-0.5 rounded-full bg-[#e6edfd] text-[#00248b] shrink-0">
                      {formatMcpAuthMethod(c.auth_method)}
                    </span>
                  </div>
                  <p className="text-[10px] text-[#4a5f7e] font-mono">
                    {c.token_prefix} · {c.status === 'ACTIVE' ? 'Activo' : 'Revocado'}
                  </p>
                </div>
                {c.status === 'ACTIVE' ? (
                  <button
                    type="button"
                    disabled={revokingId === c.id}
                    onClick={() => void handleRevoke(c.id, c.client_name)}
                    className="px-2.5 py-1.5 rounded-xl bg-white border border-red-200 text-red-700 text-[10.5px] font-black flex items-center gap-1 cursor-pointer shrink-0"
                  >
                    <Trash2 size={11} /> Revocar
                  </button>
                ) : (
                  <span className="text-[10px] font-bold text-[#4a5f7e] shrink-0">Inactivo</span>
                )}
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Bitácora reciente */}
      {(data?.recent_activity?.length || 0) > 0 && (
        <div className="space-y-1.5 pt-1 border-t border-[#e1e8f8]">
          <p className="text-[11px] font-black text-[#0b2545] flex items-center gap-1.5">
            <Activity size={13} className="text-[#1a3bb0]" /> Últimas acciones de tus LLMs
          </p>
          {data!.recent_activity.slice(0, 6).map((a) => (
            <div key={a.id} className="p-2 rounded-xl bg-[#f8fafc] border border-[#e1e8f8] text-[10.5px]">
              <div className="flex items-center justify-between gap-2">
                <span className="font-bold text-[#0b2545] truncate">{a.summary}</span>
                <span className="font-mono text-[9.5px] text-[#1a3bb0] shrink-0">{a.tool_name}</span>
              </div>
              <p className="text-[9.5px] text-[#4a5f7e] mt-0.5">{a.client_name}</p>
            </div>
          ))}
        </div>
      )}
    </section>
  );
};
