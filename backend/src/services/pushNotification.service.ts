// Servicio de notificaciones Push remotas (FCM HTTP v1 nativo sin dependencias externas)
// + registro multi-dispositivo de tokens push por comercio.
// Si FIREBASE_SERVICE_ACCOUNT_JSON está configurado en Railway, envía alertas de alta prioridad
// con sonido propio de Kuota aunque la app esté completamente cerrada.
import crypto from 'node:crypto';
import { v4 as uuidv4 } from 'uuid';
import { db } from '../db/database.js';
import { nowIso } from '../security/time.js';

interface ServiceAccount {
  project_id: string;
  client_email: string;
  private_key: string;
  token_uri?: string;
}

let cachedSa: ServiceAccount | null | undefined;
let cachedAccessToken: { token: string; expiresAt: number } | null = null;

function parseServiceAccount(): ServiceAccount | null {
  if (cachedSa !== undefined) return cachedSa;
  const raw = process.env.FIREBASE_SERVICE_ACCOUNT_JSON?.trim();
  if (!raw) {
    cachedSa = null;
    return null;
  }
  try {
    const parsed = JSON.parse(raw) as Partial<ServiceAccount>;
    if (parsed.project_id && parsed.client_email && parsed.private_key) {
      cachedSa = {
        project_id: parsed.project_id,
        client_email: parsed.client_email,
        private_key: parsed.private_key.replace(/\\n/g, '\n'),
        token_uri: parsed.token_uri || 'https://oauth2.googleapis.com/token'
      };
      return cachedSa;
    }
  } catch {
    /* JSON inválido */
  }
  cachedSa = null;
  return null;
}

export function isFcmConfigured(): boolean {
  return parseServiceAccount() !== null;
}

function base64Url(input: Buffer | string): string {
  return Buffer.from(input).toString('base64').replace(/=/g, '').replace(/\+/g, '-').replace(/\//g, '_');
}

async function getFcmAccessToken(sa: ServiceAccount): Promise<string | null> {
  const now = Math.floor(Date.now() / 1000);
  if (cachedAccessToken && cachedAccessToken.expiresAt > now + 60) {
    return cachedAccessToken.token;
  }
  const header = base64Url(JSON.stringify({ alg: 'RS256', typ: 'JWT' }));
  const claim = base64Url(
    JSON.stringify({
      iss: sa.client_email,
      scope: 'https://www.googleapis.com/auth/firebase.messaging',
      aud: sa.token_uri || 'https://oauth2.googleapis.com/token',
      iat: now,
      exp: now + 3600
    })
  );
  const signature = base64Url(crypto.createSign('RSA-SHA256').update(`${header}.${claim}`).sign(sa.private_key));
  const assertion = `${header}.${claim}.${signature}`;

  const res = await fetch(sa.token_uri || 'https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer',
      assertion
    }),
    signal: AbortSignal.timeout(8_000)
  });
  if (!res.ok) return null;
  const data = (await res.json()) as { access_token?: string; expires_in?: number };
  if (!data.access_token) return null;
  cachedAccessToken = {
    token: data.access_token,
    expiresAt: now + Math.max(300, Number(data.expires_in || 3600))
  };
  return data.access_token;
}

export async function registerDevicePushToken(
  merchantId: string,
  deviceId: string,
  token: string,
  platform: 'android' | 'ios' | 'web' = 'android'
) {
  const cleanDevice = deviceId.trim().slice(0, 80);
  const cleanToken = token.trim().slice(0, 512);
  const now = nowIso();
  const id = 'ptok_' + uuidv4().substring(0, 10);

  await db
    .prepare(
      `INSERT INTO device_push_tokens (id, merchant_id, device_id, platform, token, active, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, TRUE, ?, ?)
       ON CONFLICT (merchant_id, device_id) DO UPDATE SET
         platform = excluded.platform,
         token = excluded.token,
         active = TRUE,
         updated_at = excluded.updated_at`
    )
    .run(id, merchantId, cleanDevice, platform, cleanToken, now, now);

  return { registered: true, device_id: cleanDevice, platform, fcm_configured: isFcmConfigured() };
}

export async function unregisterDevicePushToken(merchantId: string, deviceId: string) {
  await db
    .prepare('UPDATE device_push_tokens SET active = FALSE, updated_at = ? WHERE merchant_id = ? AND device_id = ?')
    .run(nowIso(), merchantId, deviceId.trim().slice(0, 80));
  return { unregistered: true };
}

export async function getDevicePushStatus(merchantId: string) {
  const rows = (await db
    .prepare(
      `SELECT device_id, platform, updated_at
       FROM device_push_tokens
       WHERE merchant_id = ? AND active = TRUE
       ORDER BY updated_at DESC`
    )
    .all(merchantId)) as Array<{ device_id: string; platform: string; updated_at: string }>;
  return {
    fcm_configured: isFcmConfigured(),
    active_devices: rows.length,
    devices: rows
  };
}

function resolveAndroidChannel(kind: string): { channelId: string; sound: string } {
  const k = kind.toUpperCase();
  if (k.includes('PAYMENT') || k.includes('POS') || k.includes('SALE') || k.includes('DAILY_CLOSE')) {
    return { channelId: 'kuota_payments_popup_v2', sound: 'kuota_payment_chime' };
  }
  if (k.includes('AGENT') || k.includes('ORDER') || k.includes('WHATSAPP')) {
    return { channelId: 'kuota_agent_popup_v2', sound: 'kuota_alert_chime' };
  }
  return { channelId: 'kuota_general_popup_v2', sound: 'kuota_alert_chime' };
}

export interface PushPayload {
  kind: string;
  title: string;
  body: string;
  refId?: string | null;
  openTab?: string;
}

export async function dispatchMerchantPush(merchantId: string, payload: PushPayload) {
  const tokens = (await db
    .prepare('SELECT id, token, platform FROM device_push_tokens WHERE merchant_id = ? AND active = TRUE')
    .all(merchantId)) as Array<{ id: string; token: string; platform: string }>;

  const sa = parseServiceAccount();
  if (!sa || !tokens.length || process.env.NODE_ENV === 'test') {
    return { fcm_configured: Boolean(sa), attempted: tokens.length, delivered: 0 };
  }

  let accessToken: string | null = null;
  try {
    accessToken = await getFcmAccessToken(sa);
  } catch {
    return { fcm_configured: true, attempted: tokens.length, delivered: 0 };
  }
  if (!accessToken) return { fcm_configured: true, attempted: tokens.length, delivered: 0 };

  const { channelId, sound } = resolveAndroidChannel(payload.kind);
  const endpoint = `https://fcm.googleapis.com/v1/projects/${sa.project_id}/messages:send`;
  let delivered = 0;

  for (const row of tokens) {
    try {
      const resp = await fetch(endpoint, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${accessToken}`,
          'Content-Type': 'application/json'
        },
        body: JSON.stringify({
          message: {
            token: row.token,
            notification: {
              title: payload.title,
              body: payload.body
            },
            data: {
              kind: payload.kind,
              open_tab: payload.openTab || 'ventas',
              ref_id: payload.refId || ''
            },
            android: {
              priority: 'HIGH',
              notification: {
                channel_id: channelId,
                sound,
                default_vibrate_timings: true,
                visibility: 'PUBLIC'
              }
            }
          }
        }),
        signal: AbortSignal.timeout(8_000)
      });
      if (resp.ok) {
        delivered += 1;
      } else if (resp.status === 404 || resp.status === 400) {
        const errTxt = await resp.text().catch(() => '');
        if (/UNREGISTERED|INVALID_ARGUMENT/i.test(errTxt)) {
          await db.prepare('UPDATE device_push_tokens SET active = FALSE, updated_at = ? WHERE id = ?').run(nowIso(), row.id);
        }
      }
    } catch {
      /* best-effort push delivery */
    }
  }

  return { fcm_configured: true, attempted: tokens.length, delivered };
}

/** Inserta la notificación en bandeja (P11) y despacha push remoto FCM si está activo. */
export async function createMerchantNotification(merchantId: string, payload: PushPayload) {
  const id = 'ntf_' + uuidv4().substring(0, 10);
  const createdAt = nowIso();
  await db
    .prepare(
      `INSERT INTO merchant_notifications (id, merchant_id, kind, title, body, ref_id, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?)`
    )
    .run(id, merchantId, payload.kind, payload.title, payload.body, payload.refId ?? null, createdAt);

  const push = await dispatchMerchantPush(merchantId, payload);
  return { id, created_at: createdAt, push };
}
