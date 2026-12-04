// Adaptador productivo de OpenWA (Open Source WhatsApp API Gateway · rmyndharis/OpenWA v0.33+).
// Permite vincular WhatsApp normal o WhatsApp Business mediante QR real o código de 8 dígitos
// sin necesidad de Meta for Developers, tokens EAA ni ventanas de 24 h.
// Soporta instancia centralizada de plataforma (OPENWA_BASE_URL + OPENWA_API_KEY)
// o instancia propia del comercio (openwa_base_url + openwa_api_key_enc).
import crypto from 'node:crypto';
import { config } from '../security/config.js';
import { decryptSecret } from '../security/crypto.js';
import type { MessagingResult, WhatsAppReplyButton } from './messaging.js';

export type OpenWaSessionStatus =
  | 'created'
  | 'initializing'
  | 'qr_ready'
  | 'authenticating'
  | 'ready'
  | 'disconnected'
  | 'action_required'
  | 'failed';

export interface OpenWaGatewayConfig {
  baseUrl: string;
  apiKey: string;
  source: 'MERCHANT' | 'PLATFORM';
}

export interface OpenWaSessionInfo {
  id: string;
  name: string;
  status: OpenWaSessionStatus;
  phone: string | null;
  pushName: string | null;
  connectedAt: string | null;
  lastError: string | null;
}

export interface OpenWaQrResult {
  qrCode: string;
  status: OpenWaSessionStatus;
}

export interface OpenWaPairingCodeResult {
  pairingCode: string;
  formattedCode: string;
  status: OpenWaSessionStatus;
}

const normalizeDigits = (phone: string): string => {
  const digits = phone.replace(/\D/g, '');
  if (digits.length === 9 && digits.startsWith('9')) return `51${digits}`;
  if (digits.length === 11 && digits.startsWith('51')) return digits;
  return digits;
};

/** Valida que una URL custom ingresada por un comercio sea HTTPS pública (protección SSRF). */
export function validateCustomOpenWaUrl(raw: unknown): { ok: true; url: string } | { ok: false; error: string } {
  if (typeof raw !== 'string' || !raw.trim()) {
    return { ok: false, error: 'Ingresa la URL de tu servidor OpenWA (ej. https://openwa.tudominio.com).' };
  }
  const cleaned = raw.trim().replace(/\/+$/, '');
  let parsed: URL;
  try {
    parsed = new URL(cleaned);
  } catch {
    return { ok: false, error: 'La URL de OpenWA no es válida.' };
  }
  const host = parsed.hostname.toLowerCase();
  // En test permitimos http://openwa.test para pruebas automatizadas deterministas
  if (process.env.NODE_ENV === 'test' && host === 'openwa.test') {
    return { ok: true, url: cleaned };
  }
  if (parsed.protocol !== 'https:') {
    return { ok: false, error: 'Por seguridad, una instancia propia de OpenWA debe usar https://.' };
  }
  const blocked =
    host === 'localhost' ||
    host === '0.0.0.0' ||
    host === '::1' ||
    host === '[::1]' ||
    host.startsWith('[::ffff:') ||
    host.startsWith('[fc') ||
    host.startsWith('[fd') ||
    host.startsWith('[fe80:') ||
    host.endsWith('.local') ||
    host.endsWith('.internal') ||
    /^127\./.test(host) ||
    /^10\./.test(host) ||
    /^169\.254\./.test(host) ||
    /^192\.168\./.test(host) ||
    /^172\.(1[6-9]|2\d|3[01])\./.test(host);
  if (blocked) {
    return { ok: false, error: 'La URL de OpenWA debe apuntar a un dominio público HTTPS (no IPs privadas ni localhost).' };
  }
  return { ok: true, url: cleaned };
}

/** Resuelve las credenciales OpenWA activas para un comercio (propia o gateway de plataforma). */
export function resolveOpenWaGateway(cfg?: Record<string, any> | null): OpenWaGatewayConfig | null {
  const customUrl = typeof cfg?.openwa_base_url === 'string' ? cfg.openwa_base_url.trim().replace(/\/+$/, '') : '';
  const customKey = cfg?.openwa_api_key_enc ? decryptSecret(String(cfg.openwa_api_key_enc)) : null;
  if (customUrl && customKey) {
    return { baseUrl: customUrl, apiKey: customKey, source: 'MERCHANT' };
  }
  const platUrl = (process.env.OPENWA_BASE_URL || '').trim().replace(/\/+$/, '');
  const platKey = (process.env.OPENWA_API_KEY || '').trim();
  if (platUrl && platKey) {
    return { baseUrl: platUrl, apiKey: platKey, source: 'PLATFORM' };
  }
  return null;
}

export function platformOpenWaEnabled(): boolean {
  return Boolean((process.env.OPENWA_BASE_URL || '').trim() && (process.env.OPENWA_API_KEY || '').trim());
}

/** Secreto HMAC-SHA256 (>= 16 chars requerido por OpenWA CreateWebhookDto) para firmar webhooks OpenWA → Kuota. */
export function openWaWebhookSecret(): string {
  const configured = (process.env.OPENWA_WEBHOOK_SECRET || '').trim();
  if (configured.length >= 16) return configured;
  if (config.isProd && !config.sandboxEnabled) return '';
  return 'kuota_openwa_dev_webhook_secret_2026';
}

/** Verifica la cabecera `X-OpenWA-Signature: sha256=<hex>` sobre los bytes crudos del webhook. */
export function verifyOpenWaSignature(rawBody: string | Buffer, signatureHeader: string | undefined): boolean {
  const explicitSecret = (process.env.OPENWA_WEBHOOK_SECRET || '').trim();
  const secret = openWaWebhookSecret();
  if (!secret) return false;
  if (!signatureHeader) {
    if (!explicitSecret && (!config.isProd || config.sandboxEnabled)) return true;
    return false;
  }
  if (!signatureHeader.startsWith('sha256=')) return false;
  const expected = 'sha256=' + crypto.createHmac('sha256', secret).update(rawBody).digest('hex');
  if (expected.length !== signatureHeader.length) return false;
  return crypto.timingSafeEqual(Buffer.from(expected), Buffer.from(signatureHeader));
}

/** Formatea botones interactivos como menú numerado claro para WhatsApp vía OpenWA. */
export function formatButtonsAsOpenWaText(body: string, buttons: WhatsAppReplyButton[], footer?: string): string {
  const valid = buttons.filter((b) => b.id.trim() && b.title.trim()).slice(0, 3);
  if (!valid.length) return footer ? `${body}\n\n_${footer}_` : body;
  const digits = ['1️⃣', '2️⃣', '3️⃣'];
  const lines = valid.map((b, i) => `${digits[i] ?? `${i + 1}.`} ${b.title.trim()}`).join('\n');
  return `${body}\n\n*Responde con el número de tu opción:*\n${lines}${footer ? `\n\n_${footer}_` : ''}`;
}

/** Formatea un código de 8 caracteres (ej. ABCD1234 -> ABCD-1234) para copiarlo fácil en WhatsApp. */
export function formatPairingCode(code: string): string {
  const clean = code.replace(/[^A-Za-z0-9]/g, '').toUpperCase();
  if (clean.length === 8) return `${clean.slice(0, 4)}-${clean.slice(4)}`;
  return clean || code;
}

// ── Mock determinista SOLO en NODE_ENV=test con baseUrl=http://openwa.test ───
const isTestMock = (gw: OpenWaGatewayConfig) => process.env.NODE_ENV === 'test' && gw.baseUrl === 'http://openwa.test';
const MOCK_QR_DATA_URL =
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';

/** Traduce mensajes técnicos en inglés de OpenWA/SQLite a avisos claros en español para el comercio. */
export function humanizeOpenWaError(raw: string | undefined | null, fallback = 'No pudimos completar la acción en WhatsApp. Inténtalo nuevamente.'): string {
  const text = String(raw || '').trim();
  if (!text) return fallback;
  if (/could not be claimed for the start/i.test(text)) {
    return 'Tu sesión de WhatsApp ya se está iniciando. Espera 3 segundos y vuelve a intentarlo.';
  }
  if (/database could not serve the request|database or disk is full|sqlite_full|sqliteerror/i.test(text)) {
    return 'El servicio de WhatsApp está liberando espacio o reiniciando su base de datos. Espera unos segundos y vuelve a intentar.';
  }
  if (/session is not (?:ready|connected)|not connected/i.test(text)) {
    return 'Tu WhatsApp aún se está reconectando. Espera unos segundos y vuelve a probar.';
  }
  return text;
}

async function openWaFetch(
  gw: OpenWaGatewayConfig,
  apiPath: string,
  init: { method?: string; body?: unknown; timeoutMs?: number } = {}
): Promise<{ ok: boolean; status: number; data: any; error?: string; rawError?: string }> {
  const url = `${gw.baseUrl}${apiPath.startsWith('/') ? apiPath : `/${apiPath}`}`;
  try {
    const res = await fetch(url, {
      method: init.method || 'GET',
      headers: {
        'X-API-Key': gw.apiKey,
        ...(init.body !== undefined ? { 'Content-Type': 'application/json' } : {})
      },
      redirect: gw.source === 'MERCHANT' ? 'error' : 'follow',
      signal: AbortSignal.timeout(init.timeoutMs ?? 12_000),
      body: init.body !== undefined ? JSON.stringify(init.body) : undefined
    });
    const text = await res.text();
    let json: any = {};
    try {
      json = text ? JSON.parse(text) : {};
    } catch {
      json = { raw: text };
    }
    if (!res.ok) {
      const msg =
        (Array.isArray(json?.message) ? json.message.join(', ') : json?.message) ||
        json?.error?.message ||
        json?.error ||
        `HTTP ${res.status}`;
      const rawError = String(msg);
      return { ok: false, status: res.status, data: json, rawError, error: humanizeOpenWaError(rawError) };
    }
    return { ok: true, status: res.status, data: json };
  } catch (e: any) {
    return {
      ok: false,
      status: 0,
      data: null,
      error: `No pudimos conectar con el servidor OpenWA (${e?.message || 'Error de red'}).`
    };
  }
}

function mapSession(raw: any): OpenWaSessionInfo {
  const status = (typeof raw?.status === 'string' ? raw.status.toLowerCase() : 'created') as OpenWaSessionStatus;
  return {
    id: String(raw?.id || ''),
    name: String(raw?.name || ''),
    status,
    phone: typeof raw?.phone === 'string' && raw.phone.trim() ? raw.phone.trim() : null,
    pushName: typeof raw?.pushName === 'string' && raw.pushName.trim() ? raw.pushName.trim() : null,
    connectedAt: typeof raw?.connectedAt === 'string' ? raw.connectedAt : null,
    lastError: typeof raw?.lastError === 'string' ? raw.lastError : null
  };
}

/** Genera un nombre de sesión válido para OpenWA (3-50 chars, alfanumérico + guiones). */
export function buildOpenWaSessionName(merchantId: string): string {
  const clean = merchantId.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
  return `kuota-${clean}`.slice(0, 48);
}

/** Crea o recupera una sesión multi-comercio en OpenWA (`POST /api/sessions`). */
export async function openWaCreateOrGetSession(
  gw: OpenWaGatewayConfig,
  sessionName: string,
  existingSessionId?: string | null
): Promise<{ ok: true; session: OpenWaSessionInfo } | { ok: false; error: string }> {
  if (isTestMock(gw)) {
    return {
      ok: true,
      session: {
        id: existingSessionId || `owa_sess_${sessionName}`,
        name: sessionName,
        status: 'qr_ready',
        phone: null,
        pushName: null,
        connectedAt: null,
        lastError: null
      }
    };
  }

  if (existingSessionId) {
    const existing = await openWaFetch(gw, `/api/sessions/${encodeURIComponent(existingSessionId)}`);
    if (existing.ok && existing.data?.id) {
      return { ok: true, session: mapSession(existing.data) };
    }
  }

  const created = await openWaFetch(gw, '/api/sessions', {
    method: 'POST',
    body: {
      name: sessionName,
      config: {
        autoRejectCalls: false,
        maxReconnectAttempts: 10,
        reconnectBaseDelay: 5000,
        linkPreview: true
      }
    }
  });
  if (created.ok && created.data?.id) {
    return { ok: true, session: mapSession(created.data) };
  }

  // Si el nombre ya existía (409), buscamos la sesión existente por nombre
  if (created.status === 409) {
    const list = await openWaFetch(gw, '/api/sessions');
    const items = Array.isArray(list.data) ? list.data : Array.isArray(list.data?.data) ? list.data.data : [];
    const found = items.find((s: any) => s?.name === sessionName);
    if (found?.id) {
      return { ok: true, session: mapSession(found) };
    }
  }

  return { ok: false, error: created.error || 'No pudimos crear la sesión en OpenWA.' };
}

/** Registra o verifica el webhook firmado de Kuota dentro de la sesión de OpenWA. */
const OPENWA_WEBHOOK_EVENTS = [
  'message.received',
  'message.sent',
  'message.ack',
  'session.status',
  'session.authenticated',
  'session.disconnected'
];

// Caché corta en memoria (20 s) para distinguir ecos del bot de respuestas manuales del dueño en su celular
const botEchoCache = new Map<string, { textPrefix: string; ts: number }>();

export function recordBotOutboundEcho(sessionId: string, toPhone: string, text: string): void {
  const digits = normalizeDigits(toPhone);
  const key = `${sessionId}:${digits}`;
  botEchoCache.set(key, { textPrefix: text.trim().slice(0, 60), ts: Date.now() });
  if (botEchoCache.size > 400) {
    const cutoff = Date.now() - 25_000;
    for (const [k, v] of botEchoCache.entries()) {
      if (v.ts < cutoff) botEchoCache.delete(k);
    }
  }
}

export function isRecentBotOutboundEcho(sessionId: string, toPhone: string, text: string): boolean {
  const digits = normalizeDigits(toPhone);
  const key = `${sessionId}:${digits}`;
  const entry = botEchoCache.get(key);
  if (!entry) return false;
  if (Date.now() - entry.ts > 20_000) {
    botEchoCache.delete(key);
    return false;
  }
  const clean = text.trim().slice(0, 60);
  return !clean || entry.textPrefix === clean || clean.startsWith(entry.textPrefix.slice(0, 24));
}

export async function openWaEnsureWebhook(
  gw: OpenWaGatewayConfig,
  sessionId: string,
  webhookUrl: string,
  existingWebhookId?: string | null
): Promise<{ ok: true; webhookId: string } | { ok: false; error: string }> {
  if (isTestMock(gw)) {
    return { ok: true, webhookId: existingWebhookId || `owa_wh_${sessionId}` };
  }

  const list = await openWaFetch(gw, `/api/sessions/${encodeURIComponent(sessionId)}/webhooks`);
  if (list.ok) {
    const hooks = Array.isArray(list.data) ? list.data : Array.isArray(list.data?.data) ? list.data.data : [];
    const match = hooks.find((h: any) => h?.url === webhookUrl && h?.active !== false);
    if (match?.id) {
      const existingEvents: string[] = Array.isArray(match.events) ? match.events : [];
      const missingSent = !existingEvents.includes('message.sent') && !existingEvents.includes('*');
      if (missingSent) {
        await openWaFetch(gw, `/api/sessions/${encodeURIComponent(sessionId)}/webhooks/${encodeURIComponent(String(match.id))}`, {
          method: 'PUT',
          body: { url: webhookUrl, events: OPENWA_WEBHOOK_EVENTS, secret: openWaWebhookSecret(), retryCount: 3 }
        }).catch(() => {});
      }
      return { ok: true, webhookId: String(match.id) };
    }
  }

  const res = await openWaFetch(gw, `/api/sessions/${encodeURIComponent(sessionId)}/webhooks`, {
    method: 'POST',
    body: {
      url: webhookUrl,
      events: OPENWA_WEBHOOK_EVENTS,
      secret: openWaWebhookSecret(),
      retryCount: 3
    }
  });
  if (!res.ok || !res.data?.id) {
    return { ok: false, error: res.error || 'No pudimos registrar el webhook en OpenWA.' };
  }
  return { ok: true, webhookId: String(res.data.id) };
}

/** Inicia la sesión de WhatsApp en OpenWA (`POST /api/sessions/{id}/start`). */
export async function openWaStartSession(
  gw: OpenWaGatewayConfig,
  sessionId: string
): Promise<{ ok: true; session: OpenWaSessionInfo } | { ok: false; error: string }> {
  if (isTestMock(gw)) {
    return {
      ok: true,
      session: {
        id: sessionId,
        name: sessionId,
        status: 'qr_ready',
        phone: null,
        pushName: null,
        connectedAt: null,
        lastError: null
      }
    };
  }
  const res = await openWaFetch(gw, `/api/sessions/${encodeURIComponent(sessionId)}/start`, {
    method: 'POST',
    timeoutMs: 20_000
  });
  if (res.ok && res.data?.id) {
    return { ok: true, session: mapSession(res.data) };
  }
  // 409 o "could not be claimed for the start" = ya está corriendo o iniciando -> consultamos el estado actual
  if (res.status === 409 || /could not be claimed for the start|already (?:running|starting|initializing)/i.test(res.rawError || '')) {
    const current = await openWaGetSession(gw, sessionId);
    if (current.ok && ['ready', 'qr_ready', 'authenticating', 'initializing'].includes(current.session.status)) {
      return current;
    }
  }
  return { ok: false, error: res.error || 'No pudimos iniciar la sesión en OpenWA.' };
}

/** Consulta el estado en vivo de una sesión en OpenWA (`GET /api/sessions/{id}`). */
export async function openWaGetSession(
  gw: OpenWaGatewayConfig,
  sessionId: string
): Promise<{ ok: true; session: OpenWaSessionInfo } | { ok: false; error: string; status?: number }> {
  if (isTestMock(gw)) {
    return {
      ok: true,
      session: {
        id: sessionId,
        name: sessionId,
        status: 'qr_ready',
        phone: null,
        pushName: null,
        connectedAt: null,
        lastError: null
      }
    };
  }
  const res = await openWaFetch(gw, `/api/sessions/${encodeURIComponent(sessionId)}`);
  if (!res.ok || !res.data?.id) {
    return { ok: false, error: res.error || 'Sesión no encontrada en OpenWA.', status: res.status };
  }
  return { ok: true, session: mapSession(res.data) };
}

/** Obtiene el QR real de WhatsApp como Data URL PNG (`GET /api/sessions/{id}/qr`). */
export async function openWaGetQr(gw: OpenWaGatewayConfig, sessionId: string): Promise<OpenWaQrResult | null> {
  if (isTestMock(gw)) {
    return { qrCode: MOCK_QR_DATA_URL, status: 'qr_ready' };
  }
  const res = await openWaFetch(gw, `/api/sessions/${encodeURIComponent(sessionId)}/qr`);
  if (!res.ok || typeof res.data?.qrCode !== 'string' || !res.data.qrCode) return null;
  return {
    qrCode: res.data.qrCode,
    status: (typeof res.data.status === 'string' ? res.data.status.toLowerCase() : 'qr_ready') as OpenWaSessionStatus
  };
}

/** Solicita un código real de 8 caracteres para vincular WhatsApp por teléfono (sin escanear QR). */
export async function openWaRequestPairingCode(
  gw: OpenWaGatewayConfig,
  sessionId: string,
  phone: string
): Promise<{ ok: true; result: OpenWaPairingCodeResult } | { ok: false; error: string }> {
  const digits = normalizeDigits(phone);
  if (!/^\d{6,15}$/.test(digits)) {
    return { ok: false, error: 'Número de celular inválido para código de vinculación WhatsApp.' };
  }
  if (isTestMock(gw)) {
    return {
      ok: true,
      result: { pairingCode: 'KUOT8291', formattedCode: 'KUOT-8291', status: 'qr_ready' }
    };
  }
  const res = await openWaFetch(gw, `/api/sessions/${encodeURIComponent(sessionId)}/pairing-code`, {
    method: 'POST',
    body: { phoneNumber: digits },
    timeoutMs: 20_000
  });
  if (!res.ok || typeof res.data?.pairingCode !== 'string') {
    return {
      ok: false,
      error: res.error || 'OpenWA aún está inicializando la sesión. Espera 3 segundos y vuelve a intentar.'
    };
  }
  return {
    ok: true,
    result: {
      pairingCode: res.data.pairingCode,
      formattedCode: formatPairingCode(res.data.pairingCode),
      status: (typeof res.data.status === 'string' ? res.data.status.toLowerCase() : 'qr_ready') as OpenWaSessionStatus
    }
  };
}

/** Cierra sesión y desvincula el dispositivo en OpenWA (`POST /api/sessions/{id}/logout`). */
export async function openWaLogoutSession(gw: OpenWaGatewayConfig, sessionId: string): Promise<boolean> {
  if (isTestMock(gw)) return true;
  const res = await openWaFetch(gw, `/api/sessions/${encodeURIComponent(sessionId)}/logout`, { method: 'POST' });
  return res.ok || res.status === 404;
}

/** Envía un mensaje de texto real vía OpenWA (`POST /api/sessions/{id}/messages/send-text`). */
export async function openWaSendText(
  gw: OpenWaGatewayConfig,
  sessionId: string,
  toPhone: string,
  text: string
): Promise<MessagingResult> {
  const digits = normalizeDigits(toPhone);
  recordBotOutboundEcho(sessionId, digits, text);
  if (isTestMock(gw)) {
    return {
      delivered: true,
      provider: 'OPENWA',
      message_id: `true_${digits}@c.us_OWA${Date.now()}`
    };
  }
  const res = await openWaFetch(gw, `/api/sessions/${encodeURIComponent(sessionId)}/messages/send-text`, {
    method: 'POST',
    body: {
      chatId: `${digits}@c.us`,
      text: text.slice(0, 4096),
      linkPreview: true
    }
  });
  if (!res.ok) {
    return {
      delivered: false,
      provider: 'OPENWA',
      error: res.error || `OpenWA error HTTP ${res.status}`
    };
  }
  return {
    delivered: true,
    provider: 'OPENWA',
    message_id: typeof res.data?.messageId === 'string' ? res.data.messageId : undefined
  };
}

/** Envía una imagen de producto con pie de foto vía OpenWA (`POST /api/sessions/{id}/messages/send-image`). */
export async function openWaSendImage(
  gw: OpenWaGatewayConfig,
  sessionId: string,
  toPhone: string,
  imageUrl: string,
  caption: string
): Promise<MessagingResult> {
  if (!/^https:\/\//i.test(imageUrl)) {
    return openWaSendText(gw, sessionId, toPhone, caption);
  }
  const digits = normalizeDigits(toPhone);
  if (isTestMock(gw)) {
    return {
      delivered: true,
      provider: 'OPENWA',
      message_id: `true_${digits}@c.us_OWAIMG${Date.now()}`
    };
  }
  const res = await openWaFetch(gw, `/api/sessions/${encodeURIComponent(sessionId)}/messages/send-image`, {
    method: 'POST',
    body: {
      chatId: `${digits}@c.us`,
      url: imageUrl,
      caption: caption.slice(0, 1024)
    }
  });
  if (!res.ok) {
    return {
      delivered: false,
      provider: 'OPENWA',
      error: res.error || `OpenWA image error HTTP ${res.status}`
    };
  }
  return {
    delivered: true,
    provider: 'OPENWA',
    message_id: typeof res.data?.messageId === 'string' ? res.data.messageId : undefined
  };
}
