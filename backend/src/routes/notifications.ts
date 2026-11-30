// Notificaciones del comercio: preferencias push (P10), conteo real de la bandeja (P11)
// y recordatorio del próximo taller de mentorías y formalización.
import { db } from '../db/database.js';

export const UNREAD_DEMO_COUNT = 0;

/** Próximo taller: mañana a las 19:00 hora de Lima (UTC-5, sin horario de verano). */
export function nextWorkshop(now = new Date()) {
  const LIMA_OFFSET_H = -5;
  const lima = new Date(now.getTime() + LIMA_OFFSET_H * 3600_000);
  const startsUtc = Date.UTC(lima.getUTCFullYear(), lima.getUTCMonth(), lima.getUTCDate() + 1, 19 - LIMA_OFFSET_H);
  return {
    id: 'wk_sunat_formalizacion',
    title: 'Mentorías y Formalización: Cómo sacar tu RUC y emitir boletas sin enredos',
    speaker: 'Especialista Contable Kuota',
    channel: 'Vía Zoom',
    seats_note: 'Cupos limitados',
    starts_at: new Date(startsUtc).toISOString(),
    free_for_clients: true
  };
}

type PrefRow = {
  push_enabled: number;
  last_seen_at: string | null;
  notify_validated_payments?: number;
  notify_pos?: number;
  notify_agent?: number;
  notify_settlements?: number;
  notify_product_news?: number;
};

async function prefs(merchantId: string): Promise<PrefRow> {
  return (
    ((await db
      .prepare(
        `SELECT push_enabled, last_seen_at, notify_validated_payments, notify_pos, notify_agent, notify_settlements, notify_product_news
         FROM notification_preferences WHERE merchant_id = ?`
      )
      .get(merchantId)) as PrefRow | undefined) ?? {
      push_enabled: 1,
      last_seen_at: null,
      notify_validated_payments: 1,
      notify_pos: 1,
      notify_agent: 1,
      notify_settlements: 1,
      notify_product_news: 1
    }
  );
}

export async function unreadCount(merchantId: string): Promise<number> {
  const row = (await db
    .prepare('SELECT count(*) AS n FROM merchant_notifications WHERE merchant_id = ? AND read_at IS NULL')
    .get(merchantId)) as { n: number } | undefined;
  return Number(row?.n || 0);
}

export async function getNotificationState(merchantId: string) {
  const p = await prefs(merchantId);
  const workshop = nextWorkshop();
  const reminder = await db
    .prepare('SELECT 1 FROM workshop_reminders WHERE merchant_id = ? AND workshop_id = ?')
    .get(merchantId, workshop.id);
  return {
    push_enabled: p.push_enabled === 1,
    channels: {
      validated_payments: (p.notify_validated_payments ?? 1) === 1,
      pos: (p.notify_pos ?? 1) === 1,
      agent: (p.notify_agent ?? 1) === 1,
      settlements: (p.notify_settlements ?? 1) === 1,
      product_news: (p.notify_product_news ?? 1) === 1
    },
    unread_count: await unreadCount(merchantId),
    workshop: { ...workshop, reminder_set: !!reminder }
  };
}

export async function markSeen(merchantId: string) {
  await db
    .prepare(
      `INSERT INTO notification_preferences (merchant_id, last_seen_at)
       VALUES (?, utc_now_text())
       ON CONFLICT(merchant_id) DO UPDATE SET last_seen_at = utc_now_text()`
    )
    .run(merchantId);
  await db
    .prepare('UPDATE merchant_notifications SET read_at = utc_now_text() WHERE merchant_id = ? AND read_at IS NULL')
    .run(merchantId);
}

export type PreferencesInput = {
  push_enabled: boolean;
  workshop_reminder: boolean;
  channels?: {
    validated_payments?: boolean;
    pos?: boolean;
    agent?: boolean;
    settlements?: boolean;
    product_news?: boolean;
  };
};

/** Valida el cuerpo del PUT; devuelve un mensaje de error o los valores. */
export function parsePreferences(body: any): PreferencesInput | string {
  if (!body || typeof body !== 'object') return 'Cuerpo JSON requerido.';
  const { push_enabled, workshop_reminder, channels } = body;
  if (typeof push_enabled !== 'boolean') return 'push_enabled debe ser booleano.';
  if (typeof workshop_reminder !== 'boolean') return 'workshop_reminder debe ser booleano.';
  return {
    push_enabled,
    workshop_reminder,
    channels: channels && typeof channels === 'object' ? channels : undefined
  };
}

export async function savePreferences(merchantId: string, input: PreferencesInput) {
  const workshopId = nextWorkshop().id;
  const cur = await prefs(merchantId);
  const ch = input.channels ?? {};
  const vPay = typeof ch.validated_payments === 'boolean' ? (ch.validated_payments ? 1 : 0) : (cur.notify_validated_payments ?? 1);
  const vPos = typeof ch.pos === 'boolean' ? (ch.pos ? 1 : 0) : (cur.notify_pos ?? 1);
  const vAg = typeof ch.agent === 'boolean' ? (ch.agent ? 1 : 0) : (cur.notify_agent ?? 1);
  const vSet = typeof ch.settlements === 'boolean' ? (ch.settlements ? 1 : 0) : (cur.notify_settlements ?? 1);
  const vNews = typeof ch.product_news === 'boolean' ? (ch.product_news ? 1 : 0) : (cur.notify_product_news ?? 1);

  await db.transaction(async () => {
    await db
      .prepare(
        `INSERT INTO notification_preferences
         (merchant_id, push_enabled, notify_validated_payments, notify_pos, notify_agent, notify_settlements, notify_product_news, last_seen_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, utc_now_text(), utc_now_text())
         ON CONFLICT(merchant_id) DO UPDATE SET
           push_enabled = excluded.push_enabled,
           notify_validated_payments = excluded.notify_validated_payments,
           notify_pos = excluded.notify_pos,
           notify_agent = excluded.notify_agent,
           notify_settlements = excluded.notify_settlements,
           notify_product_news = excluded.notify_product_news,
           last_seen_at = COALESCE(notification_preferences.last_seen_at, excluded.last_seen_at),
           updated_at = excluded.updated_at`
      )
      .run(merchantId, input.push_enabled ? 1 : 0, vPay, vPos, vAg, vSet, vNews);
    if (input.workshop_reminder) {
      await db.prepare('INSERT INTO workshop_reminders (merchant_id, workshop_id) VALUES (?, ?) ON CONFLICT DO NOTHING').run(merchantId, workshopId);
    } else {
      await db.prepare('DELETE FROM workshop_reminders WHERE merchant_id = ? AND workshop_id = ?').run(merchantId, workshopId);
    }
  })();
  return getNotificationState(merchantId);
}
