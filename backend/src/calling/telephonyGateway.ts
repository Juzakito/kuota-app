// Pasarela unificada de telefonía Open-Source para Kuota CX:
//   1) Asterisk ARI + PJSIP WebRTC (asterisk/asterisk) — SIP Trunks Perú/Global, AMD nativo, MixMonitor, ChanSpy/Snoop.
//   2) LiveKit Server + LiveKit SIP (livekit/livekit + livekit/sip) — WebRTC SFU baja latencia, SIP Outbound, Agentes IA Pipecat.
//   3) Simulador Sandbox local — permite operar y probar el contact center completo sin contratar SIP Trunk todavía.
import crypto from 'node:crypto';
import { randomId } from '../security/crypto.js';
import {
  getAllTrunkHealthSnapshots,
  recordTrunkOutcome,
  selectOrderedTrunksForCall
} from './carrierRouter.js';

export type TelephonyProviderKind = 'SIMULATOR' | 'ASTERISK_ARI' | 'LIVEKIT_SIP';

export interface TelephonyStackConfig {
  activeProvider: TelephonyProviderKind;
  asterisk: {
    configured: boolean;
    ariUrl: string;
    ariUser: string;
    ariPassword: string;
    ariApp: string;
    wsUrl: string;
    wssUrl: string;
    sipDomain: string;
    defaultTrunk: string;
  };
  livekit: {
    configured: boolean;
    httpUrl: string;
    wsUrl: string;
    apiKey: string;
    apiSecret: string;
    sipTrunkId: string;
  };
  whisper: {
    configured: boolean;
    url: string;
    model: string;
  };
  tts: {
    configured: boolean;
    url: string;
    voice: string;
  };
  minio: {
    configured: boolean;
    endpoint: string;
    bucket: string;
  };
  grafanaUrl: string;
  prometheusUrl: string;
}

export function getTelephonyConfig(env: NodeJS.ProcessEnv = process.env): TelephonyStackConfig {
  const ariUrl = (env.ASTERISK_ARI_URL || '').trim().replace(/\/+$/, '');
  const ariUser = (env.ASTERISK_ARI_USER || 'kuota_cx').trim();
  const ariPassword = (env.ASTERISK_ARI_PASSWORD || '').trim();
  const asteriskConfigured = Boolean(ariUrl && ariPassword);

  const lkUrl = (env.LIVEKIT_URL || '').trim().replace(/\/+$/, '');
  const lkHttp = lkUrl.replace(/^wss:\/\//i, 'https://').replace(/^ws:\/\//i, 'http://');
  const lkKey = (env.LIVEKIT_API_KEY || '').trim();
  const lkSecret = (env.LIVEKIT_API_SECRET || '').trim();
  const livekitConfigured = Boolean(lkHttp && lkKey && lkSecret);

  const requested = (env.KUOTA_CX_TELEPHONY_PROVIDER || '').trim().toUpperCase();
  let activeProvider: TelephonyProviderKind = 'SIMULATOR';
  if (requested === 'ASTERISK_ARI' && asteriskConfigured) activeProvider = 'ASTERISK_ARI';
  else if (requested === 'LIVEKIT_SIP' && livekitConfigured) activeProvider = 'LIVEKIT_SIP';
  else if (!requested && asteriskConfigured) activeProvider = 'ASTERISK_ARI';
  else if (!requested && livekitConfigured) activeProvider = 'LIVEKIT_SIP';

  return {
    activeProvider,
    asterisk: {
      configured: asteriskConfigured,
      ariUrl: ariUrl || 'http://127.0.0.1:8088',
      ariUser,
      ariPassword,
      ariApp: (env.ASTERISK_ARI_APP || 'kuota-cx').trim(),
      wsUrl: (env.ASTERISK_WS_URL || (ariUrl.startsWith('http://127.0.0.1') || ariUrl.startsWith('http://localhost') ? `${ariUrl.replace(/^http:/, 'ws:')}/ws` : '')).trim(),
      wssUrl: (env.ASTERISK_WSS_URL || '').trim(),
      sipDomain: (env.ASTERISK_SIP_DOMAIN || 'pbx.kuota.local').trim(),
      defaultTrunk: (env.ASTERISK_SIP_TRUNK || 'peru-sip-trunk').trim()
    },
    livekit: {
      configured: livekitConfigured,
      httpUrl: lkHttp || 'http://127.0.0.1:7880',
      wsUrl: lkUrl || 'ws://127.0.0.1:7880',
      apiKey: lkKey,
      apiSecret: lkSecret,
      sipTrunkId: (env.LIVEKIT_SIP_TRUNK_ID || '').trim()
    },
    whisper: {
      configured: Boolean((env.FASTER_WHISPER_URL || '').trim()),
      url: (env.FASTER_WHISPER_URL || 'http://127.0.0.1:8000').trim().replace(/\/+$/, ''),
      model: (env.FASTER_WHISPER_MODEL || 'Systran/faster-whisper-small').trim()
    },
    tts: {
      configured: Boolean((env.PIPER_TTS_URL || env.KOKORO_TTS_URL || '').trim()),
      url: (env.KOKORO_TTS_URL || env.PIPER_TTS_URL || 'http://127.0.0.1:8880').trim().replace(/\/+$/, ''),
      voice: (env.TTS_VOICE || 'es_PE-davefx-medium').trim()
    },
    minio: {
      configured: Boolean((env.MINIO_ENDPOINT || '').trim()),
      endpoint: (env.MINIO_ENDPOINT || 'http://127.0.0.1:9000').trim().replace(/\/+$/, ''),
      bucket: (env.MINIO_RECORDINGS_BUCKET || 'kuota-cx-recordings').trim()
    },
    grafanaUrl: (env.GRAFANA_URL || 'http://localhost:3005').trim(),
    prometheusUrl: (env.PROMETHEUS_URL || 'http://localhost:9090').trim()
  };
}

// ------------------------------------------------------------------ LiveKit HS256 JWT (sin dependencias externas)
function base64Url(input: Buffer | string): string {
  return Buffer.from(input).toString('base64').replace(/=/g, '').replace(/\+/g, '-').replace(/\//g, '_');
}

export function signLiveKitJwt(opts: {
  apiKey: string;
  apiSecret: string;
  identity: string;
  name?: string;
  roomName?: string;
  roomAdmin?: boolean;
  canPublish?: boolean;
  hidden?: boolean;
  sipAdmin?: boolean;
  sipCall?: boolean;
  roomRecord?: boolean;
  ttlSec?: number;
}): string {
  const now = Math.floor(Date.now() / 1000);
  const header = base64Url(JSON.stringify({ alg: 'HS256', typ: 'JWT' }));
  const canPub = opts.canPublish !== false;
  const payloadObj: Record<string, unknown> = {
    iss: opts.apiKey,
    sub: opts.identity,
    name: opts.name || opts.identity,
    nbf: now - 5,
    exp: now + (opts.ttlSec ?? 3600),
    jti: randomId('lk', 6),
    video: opts.roomName
      ? {
          roomJoin: true,
          room: opts.roomName,
          roomCreate: Boolean(opts.roomAdmin),
          roomAdmin: Boolean(opts.roomAdmin),
          roomRecord: Boolean(opts.roomRecord),
          canPublish: canPub,
          canSubscribe: true,
          canPublishData: canPub,
          hidden: Boolean(opts.hidden)
        }
      : { roomCreate: true, roomList: true, roomAdmin: Boolean(opts.roomAdmin), roomRecord: Boolean(opts.roomRecord) }
  };
  if (opts.sipAdmin || opts.sipCall) {
    payloadObj.sip = { admin: Boolean(opts.sipAdmin), call: Boolean(opts.sipCall) };
  }
  const payload = base64Url(JSON.stringify(payloadObj));
  const sig = crypto.createHmac('sha256', opts.apiSecret).update(`${header}.${payload}`).digest();
  return `${header}.${payload}.${base64Url(sig)}`;
}

/**
 * Verifica criptográficamente el JWT + digest SHA-256 enviado por LiveKit Cloud en webhooks reales
 * (Authorization: <jwt>, Content-Type: application/webhook+json).
 */
export function verifyLiveKitWebhookJwt(authHeader: string | undefined, rawBody: Buffer | undefined): boolean {
  const cfg = getTelephonyConfig();
  if (!cfg.livekit.configured || !authHeader) return false;
  const token = authHeader.replace(/^Bearer\s+/i, '').trim();
  const parts = token.split('.');
  if (parts.length !== 3) return false;
  try {
    const [hdrB64, payB64, sigB64] = parts;
    const expectedSig = base64Url(crypto.createHmac('sha256', cfg.livekit.apiSecret).update(`${hdrB64}.${payB64}`).digest());
    const a = Buffer.from(sigB64);
    const b = Buffer.from(expectedSig);
    if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return false;

    const payload = JSON.parse(Buffer.from(payB64, 'base64url').toString('utf8')) as {
      iss?: string;
      exp?: number;
      sha256?: string;
    };
    if (payload.iss !== cfg.livekit.apiKey) return false;
    const now = Math.floor(Date.now() / 1000);
    if (typeof payload.exp === 'number' && payload.exp < now - 60) return false;

    if (payload.sha256 && rawBody) {
      const actualHash = crypto.createHash('sha256').update(rawBody).digest('base64');
      const ha = Buffer.from(payload.sha256);
      const hb = Buffer.from(actualHash);
      if (ha.length !== hb.length || !crypto.timingSafeEqual(ha, hb)) return false;
    }
    return true;
  } catch {
    return false;
  }
}

// ------------------------------------------------------------------ Operaciones de telefonía
export interface OriginateCallRequest {
  callId: string;
  toNumber: string;
  fromNumber: string;
  agentExtension?: string | null;
  trunkName?: string;
  amdEnabled: boolean;
  recordingEnabled: boolean;
  roomName?: string;
}

export interface OriginateCallResult {
  provider: TelephonyProviderKind;
  externalCallId: string;
  roomName: string | null;
  agentWebRtcToken?: string | null;
  livekitUrl?: string | null;
  status: 'DIALING' | 'RINGING' | 'FAILED';
  detail?: string;
}

async function fetchWithTimeout(url: string, init: RequestInit, ms = 4000): Promise<Response> {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), ms);
  try {
    return await fetch(url, { ...init, signal: ctrl.signal });
  } finally {
    clearTimeout(timer);
  }
}

export async function originateOutboundCall(req: OriginateCallRequest): Promise<OriginateCallResult> {
  const cfg = getTelephonyConfig();

  if (cfg.activeProvider === 'ASTERISK_ARI' && cfg.asterisk.configured) {
    const cleanDest = req.toNumber.replace(/\D/g, '');
    const auth = Buffer.from(`${cfg.asterisk.ariUser}:${cfg.asterisk.ariPassword}`).toString('base64');
    const trunkCandidates = selectOrderedTrunksForCall(req.trunkName || cfg.asterisk.defaultTrunk);
    let lastFailDetail = 'Sin troncales SIP disponibles.';

    for (const trunk of trunkCandidates) {
      const started = Date.now();
      const endpoint = `PJSIP/${cleanDest}@${trunk}`;
      try {
        const params = new URLSearchParams({
          endpoint,
          context: 'kuota-outbound-bridge',
          extension: 's',
          priority: '1',
          callerId: req.fromNumber,
          channelId: req.callId,
          timeout: '30'
        });
        const r = await fetchWithTimeout(`${cfg.asterisk.ariUrl}/ari/channels?${params.toString()}`, {
          method: 'POST',
          headers: { Authorization: `Basic ${auth}`, 'Content-Type': 'application/json' },
          body: JSON.stringify({
            variables: {
              KUOTA_CALL_ID: req.callId,
              KUOTA_AGENT_EXT: req.agentExtension || '',
              KUOTA_TRUNK: trunk,
              KUOTA_RECORD: req.recordingEnabled ? '1' : '0',
              KUOTA_AMD: req.amdEnabled ? '1' : '0'
            }
          })
        });
        const latencyMs = Date.now() - started;
        if (!r.ok) {
          const errText = await r.text().catch(() => '');
          lastFailDetail = `Trunk ${trunk} HTTP ${r.status}: ${errText.slice(0, 140)}`;
          // Solo penalizar Circuit Breaker en errores de red/5xx/troncal, no en 404/422 de sintaxis
          if (r.status >= 500 || r.status === 408 || r.status === 503) {
            recordTrunkOutcome({ trunk, ok: false, latencyMs, error: lastFailDetail });
            continue;
          }
          recordTrunkOutcome({ trunk, ok: false, latencyMs, error: lastFailDetail });
          break;
        }
        recordTrunkOutcome({ trunk, ok: true, latencyMs });
        const data = (await r.json().catch(() => ({}))) as { id?: string };
        return {
          provider: 'ASTERISK_ARI',
          externalCallId: data.id || req.callId,
          roomName: null,
          status: 'RINGING',
          detail: `Originated via ${endpoint} (${latencyMs}ms)`
        };
      } catch (e) {
        const latencyMs = Date.now() - started;
        lastFailDetail = `Error conectando trunk ${trunk}: ${e instanceof Error ? e.message : String(e)}`;
        recordTrunkOutcome({ trunk, ok: false, latencyMs, error: lastFailDetail });
      }
    }
    return {
      provider: 'ASTERISK_ARI',
      externalCallId: req.callId,
      roomName: null,
      status: 'FAILED',
      detail: lastFailDetail
    };
  }

  if (cfg.activeProvider === 'LIVEKIT_SIP' && cfg.livekit.configured && cfg.livekit.sipTrunkId) {
    try {
      const roomName = req.roomName || `kuota-cx-${req.callId}`;
      const sipCallTo =
        process.env.LIVEKIT_SIP_STRIP_PLUS === '1'
          ? req.toNumber.replace(/^\+/, '')
          : req.toNumber;
      const adminJwt = signLiveKitJwt({
        apiKey: cfg.livekit.apiKey,
        apiSecret: cfg.livekit.apiSecret,
        identity: 'kuota-cx-orchestrator',
        roomAdmin: true,
        sipAdmin: true,
        sipCall: true,
        ttlSec: 300
      });
      const sipBody: Record<string, unknown> = {
        sip_trunk_id: cfg.livekit.sipTrunkId,
        sip_call_to: sipCallTo,
        room_name: roomName,
        participant_identity: `callee-${req.callId}`,
        participant_name: req.toNumber,
        play_dialtone: true,
        krisp_enabled: true
      };
      const explicitCallerId = (process.env.LIVEKIT_SIP_CALLER_ID || '').trim();
      if (explicitCallerId) sipBody.sip_number = explicitCallerId;
      const r = await fetchWithTimeout(
        `${cfg.livekit.httpUrl}/twirp/livekit.SIP/CreateSIPParticipant`,
        {
          method: 'POST',
          headers: { Authorization: `Bearer ${adminJwt}`, 'Content-Type': 'application/json' },
          body: JSON.stringify(sipBody)
        },
        12_000
      );
      if (!r.ok) {
        const errText = await r.text().catch(() => '');
        return {
          provider: 'LIVEKIT_SIP',
          externalCallId: req.callId,
          roomName,
          livekitUrl: cfg.livekit.wsUrl,
          status: 'FAILED',
          detail: `LiveKit SIP HTTP ${r.status}: ${errText.slice(0, 180)}`
        };
      }
      const data = (await r.json().catch(() => ({}))) as { sip_call_id?: string; participant_id?: string };
      const agentToken = signLiveKitJwt({
        apiKey: cfg.livekit.apiKey,
        apiSecret: cfg.livekit.apiSecret,
        identity: `agent-${req.agentExtension || 'web'}`,
        roomName,
        ttlSec: 3600
      });
      return {
        provider: 'LIVEKIT_SIP',
        externalCallId: data.sip_call_id || data.participant_id || req.callId,
        roomName,
        agentWebRtcToken: agentToken,
        livekitUrl: cfg.livekit.wsUrl,
        status: 'RINGING',
        detail: `LiveKit Cloud SIP -> ${sipCallTo} (sala ${roomName})`
      };
    } catch (e) {
      return {
        provider: 'LIVEKIT_SIP',
        externalCallId: req.callId,
        roomName: null,
        livekitUrl: cfg.livekit.wsUrl,
        status: 'FAILED',
        detail: `Error conectando a LiveKit SIP: ${e instanceof Error ? e.message : String(e)}`
      };
    }
  }

  // Modo Simulador Sandbox local (funciona de inmediato sin PBX externo)
  return {
    provider: 'SIMULATOR',
    externalCallId: `sim_${req.callId}`,
    roomName: `sim-room-${req.callId}`,
    status: 'RINGING',
    detail: 'Modo Simulador Kuota CX activo (configura ASTERISK_ARI_URL o LIVEKIT_URL para telefonía PSTN real).'
  };
}

export async function sendTelephonyControl(opts: {
  provider: TelephonyProviderKind;
  externalCallId: string | null;
  roomName?: string | null;
  callId?: string | null;
  action: 'HOLD' | 'RESUME' | 'MUTE' | 'UNMUTE' | 'DTMF' | 'HANGUP' | 'TRANSFER' | 'MONITOR' | 'WHISPER' | 'BARGE';
  digit?: string;
  target?: string;
}): Promise<{ ok: boolean; detail: string }> {
  const cfg = getTelephonyConfig();
  if (opts.provider === 'SIMULATOR' || (!opts.externalCallId && !opts.roomName)) {
    return { ok: true, detail: `Simulador ejecutó ${opts.action}${opts.digit ? ` (${opts.digit})` : ''}${opts.target ? ` -> ${opts.target}` : ''}.` };
  }

  if (opts.provider === 'LIVEKIT_SIP' && cfg.livekit.configured) {
    const room = opts.roomName || (opts.callId ? `kuota-cx-${opts.callId}` : '');
    if (!room) return { ok: true, detail: `LiveKit ${opts.action} sin sala activa.` };
    const adminJwt = signLiveKitJwt({
      apiKey: cfg.livekit.apiKey,
      apiSecret: cfg.livekit.apiSecret,
      identity: 'kuota-cx-orchestrator',
      roomName: room,
      roomAdmin: true,
      sipAdmin: true,
      sipCall: true,
      ttlSec: 120
    });
    const headers = { Authorization: `Bearer ${adminJwt}`, 'Content-Type': 'application/json' };
    try {
      if (opts.action === 'HANGUP') {
        const r = await fetchWithTimeout(`${cfg.livekit.httpUrl}/twirp/livekit.RoomService/DeleteRoom`, {
          method: 'POST',
          headers,
          body: JSON.stringify({ room })
        });
        return { ok: r.ok || r.status === 404, detail: r.ok ? `LiveKit sala ${room} cerrada` : `LiveKit DeleteRoom HTTP ${r.status}` };
      }
      if (opts.action === 'TRANSFER' && opts.target && opts.callId) {
        const transferTo = opts.target.startsWith('tel:') || opts.target.startsWith('sip:') ? opts.target : `tel:${opts.target}`;
        const r = await fetchWithTimeout(`${cfg.livekit.httpUrl}/twirp/livekit.SIP/TransferSIPParticipant`, {
          method: 'POST',
          headers,
          body: JSON.stringify({
            room_name: room,
            participant_identity: `callee-${opts.callId}`,
            transfer_to: transferTo,
            play_dialtone: true
          })
        });
        return { ok: r.ok, detail: r.ok ? `LiveKit transfer -> ${transferTo}` : `LiveKit Transfer HTTP ${r.status}` };
      }
      return { ok: true, detail: `LiveKit ${opts.action} gestionado vía WebRTC SDK.` };
    } catch (e) {
      return { ok: false, detail: `LiveKit control error: ${e instanceof Error ? e.message : String(e)}` };
    }
  }

  if (opts.provider === 'ASTERISK_ARI' && cfg.asterisk.configured && opts.externalCallId) {
    const auth = Buffer.from(`${cfg.asterisk.ariUser}:${cfg.asterisk.ariPassword}`).toString('base64');
    const headers = { Authorization: `Basic ${auth}`, 'Content-Type': 'application/json' };
    const ch = encodeURIComponent(opts.externalCallId);
    try {
      let url = '';
      let method: 'POST' | 'DELETE' = 'POST';
      if (opts.action === 'HOLD') { url = `${cfg.asterisk.ariUrl}/ari/channels/${ch}/hold`; }
      else if (opts.action === 'RESUME') { url = `${cfg.asterisk.ariUrl}/ari/channels/${ch}/hold`; method = 'DELETE'; }
      else if (opts.action === 'MUTE') { url = `${cfg.asterisk.ariUrl}/ari/channels/${ch}/mute?direction=in`; }
      else if (opts.action === 'UNMUTE') { url = `${cfg.asterisk.ariUrl}/ari/channels/${ch}/mute?direction=in`; method = 'DELETE'; }
      else if (opts.action === 'DTMF') { url = `${cfg.asterisk.ariUrl}/ari/channels/${ch}/dtmf?dtmf=${encodeURIComponent(opts.digit || '1')}`; }
      else if (opts.action === 'HANGUP') { url = `${cfg.asterisk.ariUrl}/ari/channels/${ch}`; method = 'DELETE'; }
      else if (opts.action === 'TRANSFER' && opts.target) {
        url = `${cfg.asterisk.ariUrl}/ari/channels/${ch}/redirect?endpoint=${encodeURIComponent(opts.target)}`;
      } else if (opts.action === 'MONITOR' || opts.action === 'WHISPER' || opts.action === 'BARGE') {
        const whisper = opts.action === 'MONITOR' ? 'none' : opts.action === 'WHISPER' ? 'out' : 'both';
        url = `${cfg.asterisk.ariUrl}/ari/channels/${ch}/snoop?app=${encodeURIComponent(cfg.asterisk.ariApp)}&spy=both&whisper=${whisper}`;
      }
      if (!url) return { ok: true, detail: 'Sin acción remota requerida.' };
      const r = await fetchWithTimeout(url, { method, headers });
      return { ok: r.ok, detail: r.ok ? `Asterisk ARI ${opts.action} OK` : `Asterisk ARI HTTP ${r.status}` };
    } catch (e) {
      return { ok: false, detail: `Asterisk ARI error: ${e instanceof Error ? e.message : String(e)}` };
    }
  }

  return { ok: true, detail: `Control ${opts.action} registrado en ${opts.provider}.` };
}

/**
 * Sondea el estado real del stack open-source configurado (Asterisk ARI, LiveKit, Faster-Whisper, Piper/Kokoro, MinIO).
 */
export async function probeOpenSourceStackStatus() {
  const cfg = getTelephonyConfig();
  const probe = async (configured: boolean, url: string, headers?: Record<string, string>) => {
    if (!configured) return { status: 'not_configured' as const, url };
    try {
      const r = await fetchWithTimeout(url, { headers }, 4000);
      return { status: r.status < 500 ? ('ok' as const) : ('degraded' as const), url, http: r.status };
    } catch {
      return { status: 'unreachable' as const, url };
    }
  };

  const ariHeaders = cfg.asterisk.configured
    ? { Authorization: `Basic ${Buffer.from(`${cfg.asterisk.ariUser}:${cfg.asterisk.ariPassword}`).toString('base64')}` }
    : undefined;

  const [asterisk, livekit, whisper, tts, minio] = await Promise.all([
    probe(cfg.asterisk.configured, `${cfg.asterisk.ariUrl}/ari/asterisk/info`, ariHeaders),
    probe(cfg.livekit.configured, `${cfg.livekit.httpUrl}/`),
    probe(cfg.whisper.configured, `${cfg.whisper.url}/health`),
    probe(cfg.tts.configured, `${cfg.tts.url}/health`),
    probe(cfg.minio.configured, `${cfg.minio.endpoint}/minio/health/live`)
  ]);

  return {
    active_provider: cfg.activeProvider,
    trunks: getAllTrunkHealthSnapshots(),
    webrtc_softphone: {
      library: cfg.activeProvider === 'LIVEKIT_SIP' ? 'LiveKit Cloud WebRTC + SIP' : 'Kuota Native WebRTC SIP-WS (RFC 3261/7118)',
      ws_url: cfg.asterisk.wsUrl || null,
      wss_url: cfg.asterisk.wssUrl || null,
      sip_domain: cfg.asterisk.sipDomain,
      livekit_ws_url: cfg.livekit.configured ? cfg.livekit.wsUrl : null,
      livekit_sip_ready: Boolean(cfg.livekit.configured && cfg.livekit.sipTrunkId)
    },
    services: {
      asterisk_ari: { repo: 'github.com/asterisk/asterisk', ...asterisk },
      livekit_sip: { repo: 'github.com/livekit/sip', trunk_configured: Boolean(cfg.livekit.sipTrunkId), ...livekit },
      faster_whisper: { repo: 'github.com/SYSTRAN/faster-whisper', model: cfg.whisper.model, ...whisper },
      neural_tts: { repo: 'github.com/rhasspy/piper + github.com/hexgrad/kokoro', voice: cfg.tts.voice, ...tts },
      minio_recordings: { repo: 'github.com/minio/minio', bucket: cfg.minio.bucket, ...minio },
      observability: {
        repo: 'github.com/prometheus/prometheus + github.com/grafana/grafana',
        grafana_url: cfg.grafanaUrl,
        prometheus_url: cfg.prometheusUrl,
        metrics_endpoint: '/api/v1/calling/metrics'
      }
    }
  };
}

export async function listLiveKitOutboundTrunks() {
  const cfg = getTelephonyConfig();
  if (!cfg.livekit.configured) {
    throw Object.assign(new Error('LiveKit Cloud no está configurado (LIVEKIT_URL / LIVEKIT_API_KEY / LIVEKIT_API_SECRET).'), {
      status: 400,
      code: 'LIVEKIT_NOT_CONFIGURED'
    });
  }
  const adminJwt = signLiveKitJwt({
    apiKey: cfg.livekit.apiKey,
    apiSecret: cfg.livekit.apiSecret,
    identity: 'kuota-cx-orchestrator',
    sipAdmin: true,
    ttlSec: 120
  });
  const r = await fetchWithTimeout(`${cfg.livekit.httpUrl}/twirp/livekit.SIP/ListSIPOutboundTrunk`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${adminJwt}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({})
  }, 8000);
  const text = await r.text();
  if (!r.ok) throw Object.assign(new Error(`LiveKit ListSIPOutboundTrunk HTTP ${r.status}: ${text.slice(0, 180)}`), { status: 502 });
  return JSON.parse(text || '{}');
}

export async function createLiveKitOutboundTrunk(opts: {
  name: string;
  address: string;
  numbers: string[];
  authUsername: string;
  authPassword: string;
  transport?: 'SIP_TRANSPORT_AUTO' | 'SIP_TRANSPORT_UDP' | 'SIP_TRANSPORT_TCP' | 'SIP_TRANSPORT_TLS';
}) {
  const cfg = getTelephonyConfig();
  if (!cfg.livekit.configured) {
    throw Object.assign(new Error('LiveKit Cloud no está configurado.'), { status: 400, code: 'LIVEKIT_NOT_CONFIGURED' });
  }
  const adminJwt = signLiveKitJwt({
    apiKey: cfg.livekit.apiKey,
    apiSecret: cfg.livekit.apiSecret,
    identity: 'kuota-cx-orchestrator',
    sipAdmin: true,
    ttlSec: 120
  });
  const r = await fetchWithTimeout(`${cfg.livekit.httpUrl}/twirp/livekit.SIP/CreateSIPOutboundTrunk`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${adminJwt}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      trunk: {
        name: opts.name,
        address: opts.address,
        transport: opts.transport || 'SIP_TRANSPORT_UDP',
        numbers: opts.numbers,
        auth_username: opts.authUsername,
        auth_password: opts.authPassword
      }
    })
  }, 8000);
  const text = await r.text();
  if (!r.ok) throw Object.assign(new Error(`LiveKit CreateSIPOutboundTrunk HTTP ${r.status}: ${text.slice(0, 220)}`), { status: 502 });
  return JSON.parse(text || '{}');
}

export async function listLiveKitInboundTrunks() {
  const cfg = getTelephonyConfig();
  if (!cfg.livekit.configured) throw Object.assign(new Error('LiveKit Cloud no configurado.'), { status: 400 });
  const adminJwt = signLiveKitJwt({ apiKey: cfg.livekit.apiKey, apiSecret: cfg.livekit.apiSecret, identity: 'kuota-cx-orchestrator', sipAdmin: true, ttlSec: 120 });
  const r = await fetchWithTimeout(`${cfg.livekit.httpUrl}/twirp/livekit.SIP/ListSIPInboundTrunk`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${adminJwt}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({})
  }, 8000);
  const text = await r.text();
  if (!r.ok) throw Object.assign(new Error(`LiveKit ListSIPInboundTrunk HTTP ${r.status}: ${text.slice(0, 180)}`), { status: 502 });
  return JSON.parse(text || '{}');
}

export async function createLiveKitInboundTrunk(opts: { name: string; numbers: string[]; allowedAddresses?: string[] }) {
  const cfg = getTelephonyConfig();
  if (!cfg.livekit.configured) throw Object.assign(new Error('LiveKit Cloud no configurado.'), { status: 400 });
  const adminJwt = signLiveKitJwt({ apiKey: cfg.livekit.apiKey, apiSecret: cfg.livekit.apiSecret, identity: 'kuota-cx-orchestrator', sipAdmin: true, ttlSec: 120 });
  const trunk: Record<string, unknown> = { name: opts.name, numbers: opts.numbers };
  if (opts.allowedAddresses?.length) trunk.allowed_addresses = opts.allowedAddresses;
  const r = await fetchWithTimeout(`${cfg.livekit.httpUrl}/twirp/livekit.SIP/CreateSIPInboundTrunk`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${adminJwt}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ trunk })
  }, 8000);
  const text = await r.text();
  if (!r.ok) throw Object.assign(new Error(`LiveKit CreateSIPInboundTrunk HTTP ${r.status}: ${text.slice(0, 220)}`), { status: 502 });
  return JSON.parse(text || '{}');
}

export async function listLiveKitDispatchRules() {
  const cfg = getTelephonyConfig();
  if (!cfg.livekit.configured) throw Object.assign(new Error('LiveKit Cloud no configurado.'), { status: 400 });
  const adminJwt = signLiveKitJwt({ apiKey: cfg.livekit.apiKey, apiSecret: cfg.livekit.apiSecret, identity: 'kuota-cx-orchestrator', sipAdmin: true, ttlSec: 120 });
  const r = await fetchWithTimeout(`${cfg.livekit.httpUrl}/twirp/livekit.SIP/ListSIPDispatchRule`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${adminJwt}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({})
  }, 8000);
  const text = await r.text();
  if (!r.ok) throw Object.assign(new Error(`LiveKit ListSIPDispatchRule HTTP ${r.status}: ${text.slice(0, 180)}`), { status: 502 });
  return JSON.parse(text || '{}');
}

export async function createLiveKitDispatchRule(opts: { name: string; trunkIds: string[]; roomPrefix: string }) {
  const cfg = getTelephonyConfig();
  if (!cfg.livekit.configured) throw Object.assign(new Error('LiveKit Cloud no configurado.'), { status: 400 });
  const adminJwt = signLiveKitJwt({ apiKey: cfg.livekit.apiKey, apiSecret: cfg.livekit.apiSecret, identity: 'kuota-cx-orchestrator', sipAdmin: true, ttlSec: 120 });
  const r = await fetchWithTimeout(`${cfg.livekit.httpUrl}/twirp/livekit.SIP/CreateSIPDispatchRule`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${adminJwt}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      name: opts.name,
      trunk_ids: opts.trunkIds,
      rule: {
        dispatch_rule_individual: {
          room_prefix: opts.roomPrefix
        }
      }
    })
  }, 8000);
  const text = await r.text();
  if (!r.ok) throw Object.assign(new Error(`LiveKit CreateSIPDispatchRule HTTP ${r.status}: ${text.slice(0, 220)}`), { status: 502 });
  return JSON.parse(text || '{}');
}

/**
 * Opcional: inicia grabación server-side en LiveKit Egress hacia S3/R2 si LIVEKIT_EGRESS_S3_* está configurado.
 */
export async function maybeStartLiveKitAudioEgress(roomName: string, callId: string): Promise<{ started: boolean; egressId?: string }> {
  const cfg = getTelephonyConfig();
  const bucket = (process.env.LIVEKIT_EGRESS_S3_BUCKET || '').trim();
  const accessKey = (process.env.LIVEKIT_EGRESS_S3_ACCESS_KEY || '').trim();
  const secret = (process.env.LIVEKIT_EGRESS_S3_SECRET || '').trim();
  if (!cfg.livekit.configured || !bucket || !accessKey || !secret) return { started: false };
  try {
    const jwt = signLiveKitJwt({
      apiKey: cfg.livekit.apiKey,
      apiSecret: cfg.livekit.apiSecret,
      identity: 'kuota-cx-egress',
      roomName,
      roomRecord: true,
      ttlSec: 120
    });
    const r = await fetchWithTimeout(`${cfg.livekit.httpUrl}/twirp/livekit.Egress/StartRoomCompositeEgress`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${jwt}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        room_name: roomName,
        audio_only: true,
        file_outputs: [
          {
            file_type: 'OGG',
            filepath: `recordings/${callId}.ogg`,
            s3: {
              access_key: accessKey,
              secret,
              region: (process.env.LIVEKIT_EGRESS_S3_REGION || 'us-east-1').trim(),
              endpoint: (process.env.LIVEKIT_EGRESS_S3_ENDPOINT || '').trim() || undefined,
              bucket,
              force_path_style: Boolean(process.env.LIVEKIT_EGRESS_S3_ENDPOINT)
            }
          }
        ]
      })
    }, 6000);
    if (!r.ok) return { started: false };
    const data = (await r.json().catch(() => ({}))) as { egress_id?: string };
    return { started: true, egressId: data.egress_id };
  } catch {
    return { started: false };
  }
}
