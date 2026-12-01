// Analítica ligera de ventas (Kuota App v3.7):
//   - Tendencia diaria de los últimos N días (7 o 14 días en hora de Lima) para gráfica visual en Ventas.
//   - Clientes frecuentes automáticos agrupados por nombre real de pagador (Yape / Plin / POS / Agente).
import { db } from '../db/database.js';
import { limaDate } from '../security/time.js';

export interface DailySeriesPoint {
  date: string;
  label: string;
  total_cents: number;
  count: number;
  is_today: boolean;
}

export interface FrequentCustomer {
  name: string;
  visits: number;
  total_cents: number;
  last_paid_at: string;
  favorite_channel: string;
}

export interface SalesInsightsResponse {
  days: DailySeriesPoint[];
  week_total_cents: number;
  week_count: number;
  best_day: DailySeriesPoint | null;
  top_customers: FrequentCustomer[];
}

const DAY_LABELS = ['Dom', 'Lun', 'Mar', 'Mié', 'Jue', 'Vie', 'Sáb'];

function addDaysToLimaDate(ymd: string, deltaDays: number): string {
  const [y, m, d] = ymd.split('-').map(Number);
  const utcMs = Date.UTC(y, m - 1, d + deltaDays, 12, 0, 0);
  return new Date(utcMs).toISOString().slice(0, 10);
}

function limaStartIso(ymd: string): string {
  const [y, m, d] = ymd.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d, 5, 0, 0)).toISOString();
}

function limaDateFromIso(iso: string): string {
  const ms = Date.parse(iso);
  if (!Number.isFinite(ms)) return '';
  return new Date(ms - 5 * 3600_000).toISOString().slice(0, 10);
}

export async function buildSalesInsights(merchantId: string, numDays = 7): Promise<SalesInsightsResponse> {
  const safeDays = Math.min(14, Math.max(5, Math.floor(numDays || 7)));
  const today = limaDate();
  const startDay = addDaysToLimaDate(today, -(safeDays - 1));
  const tomorrow = addDaysToLimaDate(today, 1);

  const rangeStartIso = limaStartIso(startDay);
  const rangeEndIso = limaStartIso(tomorrow);
  const customerLookbackIso = limaStartIso(addDaysToLimaDate(today, -60));

  const recentRows = (await db
    .prepare(
      `SELECT amount_cents, occurred_at
       FROM sales
       WHERE merchant_id = ? AND status = 'VALIDATED' AND occurred_at >= ? AND occurred_at < ?`
    )
    .all(merchantId, rangeStartIso, rangeEndIso)) as Array<{ amount_cents: number; occurred_at: string }>;

  const bucketMap = new Map<string, { total_cents: number; count: number }>();
  for (let i = 0; i < safeDays; i++) {
    bucketMap.set(addDaysToLimaDate(startDay, i), { total_cents: 0, count: 0 });
  }

  for (const r of recentRows) {
    const key = limaDateFromIso(String(r.occurred_at || ''));
    const entry = bucketMap.get(key);
    if (entry) {
      entry.total_cents += Math.max(0, Number(r.amount_cents || 0));
      entry.count += 1;
    }
  }

  const days: DailySeriesPoint[] = [];
  let weekTotalCents = 0;
  let weekCount = 0;
  let bestDay: DailySeriesPoint | null = null;

  for (let i = 0; i < safeDays; i++) {
    const dStr = addDaysToLimaDate(startDay, i);
    const [yy, mm, dd] = dStr.split('-').map(Number);
    const dow = new Date(Date.UTC(yy, mm - 1, dd, 12, 0, 0)).getUTCDay();
    const agg = bucketMap.get(dStr) ?? { total_cents: 0, count: 0 };
    const pt: DailySeriesPoint = {
      date: dStr,
      label: dStr === today ? 'Hoy' : DAY_LABELS[dow] || dStr.slice(8),
      total_cents: agg.total_cents,
      count: agg.count,
      is_today: dStr === today
    };
    days.push(pt);
    weekTotalCents += pt.total_cents;
    weekCount += pt.count;
    if (pt.total_cents > 0 && (!bestDay || pt.total_cents > bestDay.total_cents)) {
      bestDay = pt;
    }
  }

  // Clientes frecuentes automáticos de los últimos 60 días
  const payerRows = (await db
    .prepare(
      `SELECT payer_name, source, amount_cents, occurred_at
       FROM sales
       WHERE merchant_id = ? AND status = 'VALIDATED'
         AND payer_name IS NOT NULL AND trim(payer_name) <> ''
         AND occurred_at >= ?
       ORDER BY occurred_at DESC
       LIMIT 400`
    )
    .all(merchantId, customerLookbackIso)) as Array<{
    payer_name: string;
    source: string;
    amount_cents: number;
    occurred_at: string;
  }>;

  const custMap = new Map<
    string,
    {
      name: string;
      visits: number;
      total_cents: number;
      last_paid_at: string;
      channels: Record<string, number>;
    }
  >();

  for (const r of payerRows) {
    const clean = String(r.payer_name || '').trim().replace(/\s+/g, ' ');
    if (clean.length < 2) continue;
    const key = clean
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .toLowerCase();
    const cur = custMap.get(key) ?? {
      name: clean,
      visits: 0,
      total_cents: 0,
      last_paid_at: String(r.occurred_at || ''),
      channels: {}
    };
    cur.visits += 1;
    cur.total_cents += Math.max(0, Number(r.amount_cents || 0));
    if (String(r.occurred_at || '') > cur.last_paid_at) {
      cur.last_paid_at = String(r.occurred_at || '');
    }
    const ch = String(r.source || 'YAPE').toUpperCase();
    cur.channels[ch] = (cur.channels[ch] || 0) + 1;
    custMap.set(key, cur);
  }

  const topCustomers: FrequentCustomer[] = Array.from(custMap.values())
    .sort((a, b) => (b.visits !== a.visits ? b.visits - a.visits : b.total_cents - a.total_cents))
    .slice(0, 8)
    .map((c) => {
      const fav = Object.entries(c.channels).sort((x, y) => y[1] - x[1])[0]?.[0] || 'YAPE';
      return {
        name: c.name,
        visits: c.visits,
        total_cents: c.total_cents,
        last_paid_at: c.last_paid_at,
        favorite_channel: fav
      };
    });

  return {
    days,
    week_total_cents: weekTotalCents,
    week_count: weekCount,
    best_day: bestDay,
    top_customers: topCustomers
  };
}
