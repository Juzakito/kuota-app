// Kuota v4.0 · Mini-ERP para comercios peruanos:
//   1. Metas de venta diaria/mensual con racha + alertas de stock bajo (<= 3).
//   2. Directorio CRM unificado de clientes (Ventas + Fiado + WhatsApp + Tienda).
//   3. Reporte Contable Mensual (Ingresos, Gastos, Utilidad Neta, IGV 18% estimado, CSV contador y WhatsApp).
//   4. Búsqueda por código de barras (EAN-13/UPC) y Cobro Rápido desde Mi Catálogo con descuento de stock + SSE.
import { db } from '../db/database.js';
import { randomId } from '../security/crypto.js';
import { formatSoles, limaDate, nowIso } from '../security/time.js';
import { emitMerchantPayment, emitMerchantSync } from './paymentEventsBus.js';

function limaDayStartIso(ymd: string): string {
  const [y, m, d] = ymd.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d, 5, 0, 0)).toISOString();
}

function addDaysYmd(ymd: string, delta: number): string {
  const [y, m, d] = ymd.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d + delta, 12, 0, 0)).toISOString().slice(0, 10);
}

function limaDateFromIso(iso: string): string {
  const ms = Date.parse(iso);
  if (!Number.isFinite(ms)) return '';
  return new Date(ms - 5 * 3600_000).toISOString().slice(0, 10);
}

function cleanPhone9(raw: unknown): string {
  return String(raw ?? '')
    .replace(/\D/g, '')
    .replace(/^51(?=\d{9}$)/, '');
}

function csvSafeCell(v: unknown): string {
  const s = String(v ?? '').replace(/\r?\n/g, ' ');
  const neutralized = /^[=+\-@\t\r]/.test(s) ? `'${s}` : s;
  return `"${neutralized.replace(/"/g, '""')}"`;
}

// ── 1. Metas de venta + Racha + Stock bajo ────────────────────────────────────────────────

export async function getLowStockProducts(merchantId: string, threshold = 3) {
  const rows = (await db
    .prepare(
      `SELECT p.id, p.name, p.price_cents, p.barcode,
              COALESCE(p.stock, sp.stock) AS effective_stock
       FROM products p
       LEFT JOIN store_products sp ON sp.product_id = p.id
       WHERE p.merchant_id = ?
         AND p.deleted_at IS NULL
         AND COALESCE(p.stock, sp.stock) IS NOT NULL
         AND COALESCE(p.stock, sp.stock) <= ?
       ORDER BY COALESCE(p.stock, sp.stock) ASC, p.name ASC
       LIMIT 20`
    )
    .all(merchantId, threshold)) as Array<{
    id: string;
    name: string;
    price_cents: number;
    barcode: string | null;
    effective_stock: number;
  }>;

  return rows.map((r) => ({
    id: r.id,
    name: r.name,
    price_cents: Number(r.price_cents || 0),
    barcode: r.barcode || null,
    stock: Math.max(0, Number(r.effective_stock || 0))
  }));
}

export async function getSalesGoalProgress(merchantId: string) {
  const today = limaDate();
  const monthPrefix = today.slice(0, 7);
  const monthStartIso = limaDayStartIso(`${monthPrefix}-01`);
  const lookbackStartIso = limaDayStartIso(addDaysYmd(today, -30));
  const tomorrowStartIso = limaDayStartIso(addDaysYmd(today, 1));

  const goalRow = (await db
    .prepare('SELECT daily_goal_cents, monthly_goal_cents, updated_at FROM merchant_sales_goals WHERE merchant_id = ?')
    .get(merchantId)) as { daily_goal_cents: number; monthly_goal_cents: number; updated_at: string } | undefined;

  const dailyGoalCents = Math.max(0, Number(goalRow?.daily_goal_cents || 0));
  const monthlyGoalCents = Math.max(0, Number(goalRow?.monthly_goal_cents || 0));

  const earliestIso = monthStartIso < lookbackStartIso ? monthStartIso : lookbackStartIso;
  const saleRows = (await db
    .prepare(
      `SELECT amount_cents, occurred_at
       FROM sales
       WHERE merchant_id = ? AND status = 'VALIDATED' AND occurred_at >= ? AND occurred_at < ?`
    )
    .all(merchantId, earliestIso, tomorrowStartIso)) as Array<{ amount_cents: number; occurred_at: string }>;

  let todayCents = 0;
  let monthCents = 0;
  const byDay = new Map<string, number>();

  for (const r of saleRows) {
    const c = Math.max(0, Number(r.amount_cents || 0));
    const ymd = limaDateFromIso(String(r.occurred_at || ''));
    if (!ymd) continue;
    byDay.set(ymd, (byDay.get(ymd) || 0) + c);
    if (ymd === today) todayCents += c;
    if (ymd.startsWith(monthPrefix)) monthCents += c;
  }

  // Racha: días consecutivos cumpliendo la meta diaria (incluyendo hoy si ya se cumplió, o contando desde ayer)
  let streakDays = 0;
  if (dailyGoalCents > 0) {
    const startOffset = todayCents >= dailyGoalCents ? 0 : -1;
    for (let i = startOffset; i >= -30; i--) {
      const dayTotal = byDay.get(addDaysYmd(today, i)) || 0;
      if (dayTotal >= dailyGoalCents) streakDays += 1;
      else break;
    }
  }

  const lowStock = await getLowStockProducts(merchantId, 3);

  return {
    date: today,
    month: monthPrefix,
    daily_goal_cents: dailyGoalCents,
    monthly_goal_cents: monthlyGoalCents,
    today_cents: todayCents,
    month_cents: monthCents,
    daily_pct: dailyGoalCents > 0 ? Math.min(100, Math.round((todayCents / dailyGoalCents) * 100)) : 0,
    monthly_pct: monthlyGoalCents > 0 ? Math.min(100, Math.round((monthCents / monthlyGoalCents) * 100)) : 0,
    daily_achieved: dailyGoalCents > 0 && todayCents >= dailyGoalCents,
    streak_days: streakDays,
    low_stock_products: lowStock
  };
}

export async function saveSalesGoal(
  merchantId: string,
  input: { daily_goal_cents?: number; monthly_goal_cents?: number }
) {
  const cur = (await db
    .prepare('SELECT daily_goal_cents, monthly_goal_cents FROM merchant_sales_goals WHERE merchant_id = ?')
    .get(merchantId)) as { daily_goal_cents: number; monthly_goal_cents: number } | undefined;

  const daily =
    input.daily_goal_cents !== undefined
      ? Math.max(0, Math.min(500_000_000, Math.round(Number(input.daily_goal_cents) || 0)))
      : Number(cur?.daily_goal_cents || 0);
  const monthly =
    input.monthly_goal_cents !== undefined
      ? Math.max(0, Math.min(5_000_000_000, Math.round(Number(input.monthly_goal_cents) || 0)))
      : Number(cur?.monthly_goal_cents || 0);
  const now = nowIso();

  await db
    .prepare(
      `INSERT INTO merchant_sales_goals (merchant_id, daily_goal_cents, monthly_goal_cents, updated_at)
       VALUES (?, ?, ?, ?)
       ON CONFLICT (merchant_id) DO UPDATE SET
         daily_goal_cents = excluded.daily_goal_cents,
         monthly_goal_cents = excluded.monthly_goal_cents,
         updated_at = excluded.updated_at`
    )
    .run(merchantId, daily, monthly, now);

  return getSalesGoalProgress(merchantId);
}

// ── 2. Directorio CRM unificado de clientes ───────────────────────────────────────────────

export async function buildCustomerDirectory(merchantId: string, query?: string) {
  const merchant = (await db
    .prepare('SELECT business_name FROM merchant_profiles WHERE id = ?')
    .get(merchantId)) as { business_name?: string } | undefined;
  const bizName = merchant?.business_name || 'nuestro negocio';

  const map = new Map<
    string,
    {
      key: string;
      name: string;
      phone: string | null;
      total_spent_cents: number;
      orders_count: number;
      pending_fiado_cents: number;
      last_activity_at: string;
      channels: Record<string, number>;
    }
  >();

  const normName = (s: string) =>
    s
      .trim()
      .replace(/\s+/g, ' ')
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .toLowerCase();

  const findOrCreate = (rawName: string | null | undefined, rawPhone?: string | null) => {
    const cleanName = String(rawName || '').trim().replace(/\s+/g, ' ');
    const p9 = cleanPhone9(rawPhone);
    const phoneKey = p9.length === 9 ? `p:${p9}` : '';
    const nameKey = cleanName.length >= 2 ? `n:${normName(cleanName)}` : '';
    if (!phoneKey && !nameKey) return null;

    let entry = (phoneKey && map.get(phoneKey)) || (nameKey && map.get(nameKey)) || null;
    if (!entry && phoneKey && nameKey) {
      for (const v of map.values()) {
        if ((v.phone && cleanPhone9(v.phone) === p9) || normName(v.name) === normName(cleanName)) {
          entry = v;
          break;
        }
      }
    }
    if (!entry) {
      const key = phoneKey || nameKey;
      entry = {
        key,
        name: cleanName || `+51 ${p9}`,
        phone: p9.length === 9 ? `+51${p9}` : null,
        total_spent_cents: 0,
        orders_count: 0,
        pending_fiado_cents: 0,
        last_activity_at: '',
        channels: {}
      };
      map.set(key, entry);
    } else {
      if (cleanName.length >= 2 && entry.name.startsWith('+51')) entry.name = cleanName;
      if (p9.length === 9 && !entry.phone) entry.phone = `+51${p9}`;
    }
    return entry;
  };

  // A) Ventas validadas (últimas 500)
  const salesRows = (await db
    .prepare(
      `SELECT payer_name, source, amount_cents, occurred_at
       FROM sales
       WHERE merchant_id = ? AND status = 'VALIDATED'
         AND payer_name IS NOT NULL AND trim(payer_name) <> ''
       ORDER BY occurred_at DESC
       LIMIT 500`
    )
    .all(merchantId)) as Array<{ payer_name: string; source: string; amount_cents: number; occurred_at: string }>;

  for (const r of salesRows) {
    const c = findOrCreate(r.payer_name);
    if (!c) continue;
    c.total_spent_cents += Math.max(0, Number(r.amount_cents || 0));
    c.orders_count += 1;
    if (String(r.occurred_at || '') > c.last_activity_at) c.last_activity_at = String(r.occurred_at || '');
    const ch = String(r.source || 'YAPE').toUpperCase();
    c.channels[ch] = (c.channels[ch] || 0) + 1;
  }

  // B) Cuaderno de Fiado (cuentas por cobrar)
  const recRows = (await db
    .prepare(
      `SELECT customer_name, customer_phone, total_cents, paid_cents, status, updated_at
       FROM merchant_receivables
       WHERE merchant_id = ? AND status <> 'CANCELLED'
       ORDER BY updated_at DESC
       LIMIT 200`
    )
    .all(merchantId)) as Array<{
    customer_name: string;
    customer_phone: string | null;
    total_cents: number;
    paid_cents: number;
    status: string;
    updated_at: string;
  }>;

  for (const r of recRows) {
    const c = findOrCreate(r.customer_name, r.customer_phone);
    if (!c) continue;
    if (r.status === 'OPEN' || r.status === 'PARTIAL') {
      c.pending_fiado_cents += Math.max(0, Number(r.total_cents || 0) - Number(r.paid_cents || 0));
    }
    if (String(r.updated_at || '') > c.last_activity_at) c.last_activity_at = String(r.updated_at || '');
  }

  // C) Conversaciones WhatsApp del Agente
  const convRows = (await db
    .prepare(
      `SELECT customer_name, customer_phone, last_message_at
       FROM agent_conversations
       WHERE merchant_id = ?
       ORDER BY last_message_at DESC
       LIMIT 150`
    )
    .all(merchantId)) as Array<{ customer_name: string | null; customer_phone: string | null; last_message_at: string | null }>;

  for (const r of convRows) {
    const c = findOrCreate(r.customer_name, r.customer_phone);
    if (!c) continue;
    if (String(r.last_message_at || '') > c.last_activity_at) c.last_activity_at = String(r.last_message_at || '');
  }

  const q = String(query || '').trim().toLowerCase();
  const customers = Array.from(map.values())
    .filter((c) => {
      if (!q) return true;
      return c.name.toLowerCase().includes(q) || String(c.phone || '').includes(q);
    })
    .sort((a, b) => {
      if (b.pending_fiado_cents !== a.pending_fiado_cents) return b.pending_fiado_cents - a.pending_fiado_cents;
      if (b.total_spent_cents !== a.total_spent_cents) return b.total_spent_cents - a.total_spent_cents;
      return b.orders_count - a.orders_count;
    })
    .slice(0, 60)
    .map((c) => {
      const fav = Object.entries(c.channels).sort((x, y) => y[1] - x[1])[0]?.[0] || 'YAPE';
      const tags: string[] = [];
      if (c.pending_fiado_cents > 0) tags.push('Con fiado');
      if (c.total_spent_cents >= 30_000 || c.orders_count >= 5) tags.push('VIP');
      else if (c.orders_count >= 2) tags.push('Frecuente');
      else tags.push('Nuevo');

      const p9 = cleanPhone9(c.phone);
      const waMsg =
        c.pending_fiado_cents > 0
          ? `Hola ${c.name}, te saluda ${bizName} 😊 Te recordamos tu saldo pendiente de ${formatSoles(c.pending_fiado_cents)}. ¡Gracias!`
          : `Hola ${c.name}, te saluda ${bizName} 😊 ¡Gracias por tu preferencia! Tenemos novedades y promociones hoy.`;
      const whatsappUrl =
        p9.length === 9
          ? `https://wa.me/51${p9}?text=${encodeURIComponent(waMsg)}`
          : `https://wa.me/?text=${encodeURIComponent(waMsg)}`;

      return {
        key: c.key,
        name: c.name,
        phone: c.phone,
        total_spent_cents: c.total_spent_cents,
        orders_count: c.orders_count,
        pending_fiado_cents: c.pending_fiado_cents,
        last_activity_at: c.last_activity_at || nowIso(),
        favorite_channel: fav,
        tags,
        whatsapp_url: whatsappUrl
      };
    });

  return {
    total_customers: customers.length,
    with_fiado_count: customers.filter((c) => c.pending_fiado_cents > 0).length,
    vip_count: customers.filter((c) => c.tags.includes('VIP')).length,
    customers
  };
}

// ── 3. Reporte Contable Mensual (Contador / SUNAT) ────────────────────────────────────────

export async function buildMonthlyAccountingReport(merchantId: string, monthInput?: string) {
  const today = limaDate();
  const month = monthInput && /^\d{4}-\d{2}$/.test(monthInput) ? monthInput : today.slice(0, 7);
  const [yr, mo] = month.split('-').map(Number);
  const nextMonthYr = mo === 12 ? yr + 1 : yr;
  const nextMonthNum = mo === 12 ? 1 : mo + 1;
  const startIso = limaDayStartIso(`${month}-01`);
  const endIso = limaDayStartIso(`${nextMonthYr}-${String(nextMonthNum).padStart(2, '0')}-01`);

  const merchant = (await db
    .prepare('SELECT business_name, ruc, ruc_verified FROM merchant_profiles WHERE id = ?')
    .get(merchantId)) as { business_name?: string; ruc?: string | null; ruc_verified?: boolean } | undefined;

  const sales = (await db
    .prepare(
      `SELECT id, source, amount_cents, concept, payer_name, operation_ref, boleta_number, occurred_at
       FROM sales
       WHERE merchant_id = ? AND status = 'VALIDATED' AND occurred_at >= ? AND occurred_at < ?
       ORDER BY occurred_at ASC`
    )
    .all(merchantId, startIso, endIso)) as Array<Record<string, any>>;

  const expenses = (await db
    .prepare(
      `SELECT id, category, description, amount_cents, channel, occurred_at
       FROM merchant_expenses
       WHERE merchant_id = ? AND occurred_at >= ? AND occurred_at < ?
       ORDER BY occurred_at ASC`
    )
    .all(merchantId, startIso, endIso)) as Array<Record<string, any>>;

  const fiadoAgg = (await db
    .prepare(
      `SELECT coalesce(sum(GREATEST(total_cents - paid_cents, 0)), 0) AS pending
       FROM merchant_receivables
       WHERE merchant_id = ? AND status IN ('OPEN', 'PARTIAL')`
    )
    .get(merchantId)) as { pending: number } | undefined;

  let grossSalesCents = 0;
  const byChannel: Record<string, number> = {};
  for (const s of sales) {
    const c = Math.max(0, Number(s.amount_cents || 0));
    grossSalesCents += c;
    const ch = String(s.source || 'YAPE').toUpperCase();
    byChannel[ch] = (byChannel[ch] || 0) + c;
  }

  let totalExpensesCents = 0;
  const expensesByCategory: Record<string, number> = {};
  for (const e of expenses) {
    const c = Math.max(0, Number(e.amount_cents || 0));
    totalExpensesCents += c;
    const cat = String(e.category || 'OTROS').toUpperCase();
    expensesByCategory[cat] = (expensesByCategory[cat] || 0) + c;
  }

  const netProfitCents = grossSalesCents - totalExpensesCents;
  const isFormal = merchant?.ruc_verified === true;
  const taxBaseCents = Math.round(grossSalesCents / 1.18);
  const estimatedIgvCents = grossSalesCents - taxBaseCents;
  const pendingFiadoCents = Math.max(0, Number(fiadoAgg?.pending || 0));
  const biz = merchant?.business_name || 'Comercio Kuota';

  // CSV contable unificado (Ingresos + Egresos) listo para Excel / Contador
  const csvLines = [
    ['Fecha (Lima)', 'Tipo', 'Canal / Categoría', 'Descripción / Cliente', 'Referencia / Boleta', 'Ingreso (S/)', 'Egreso (S/)'].map(csvSafeCell).join(',')
  ];
  for (const s of sales) {
    csvLines.push(
      [
        limaDateFromIso(String(s.occurred_at || '')),
        'INGRESO',
        String(s.source || 'YAPE'),
        s.payer_name ? `${s.concept || 'Venta'} (${s.payer_name})` : s.concept || 'Venta validada',
        s.boleta_number || s.operation_ref || s.id,
        (Number(s.amount_cents || 0) / 100).toFixed(2),
        '0.00'
      ]
        .map(csvSafeCell)
        .join(',')
    );
  }
  for (const e of expenses) {
    csvLines.push(
      [
        limaDateFromIso(String(e.occurred_at || '')),
        'EGRESO',
        `${e.category} (${e.channel})`,
        e.description,
        e.id,
        '0.00',
        (Number(e.amount_cents || 0) / 100).toFixed(2)
      ]
        .map(csvSafeCell)
        .join(',')
    );
  }

  const waLines = [
    `📑 *Resumen Contable · ${biz}* (${month})`,
    merchant?.ruc ? `RUC: ${merchant.ruc}` : null,
    `• Ingresos validados: *${formatSoles(grossSalesCents)}* (${sales.length} ventas)`,
    `• Gastos registrados: *-${formatSoles(totalExpensesCents)}* (${expenses.length} egresos)`,
    `• *Utilidad neta: ${formatSoles(netProfitCents)}*`,
    isFormal
      ? `• Base imponible ref.: ${formatSoles(taxBaseCents)} | IGV est. (18%): ${formatSoles(estimatedIgvCents)}`
      : null,
    pendingFiadoCents > 0 ? `• Cuentas por cobrar (fiado): ${formatSoles(pendingFiadoCents)}` : null,
    '',
    'Generado con Kuota App'
  ].filter(Boolean) as string[];
  const whatsappSummary = waLines.join('\n');

  return {
    month,
    business_name: biz,
    ruc: merchant?.ruc || null,
    is_formal: isFormal,
    gross_sales_cents: grossSalesCents,
    sales_count: sales.length,
    total_expenses_cents: totalExpensesCents,
    expenses_count: expenses.length,
    net_profit_cents: netProfitCents,
    tax_base_cents: taxBaseCents,
    estimated_igv_cents: estimatedIgvCents,
    pending_fiado_cents: pendingFiadoCents,
    by_channel: byChannel,
    expenses_by_category: expensesByCategory,
    filename: `kuota-contable-${month}.csv`,
    csv: csvLines.join('\r\n'),
    whatsapp_summary: whatsappSummary,
    whatsapp_url: `https://wa.me/?text=${encodeURIComponent(whatsappSummary)}`
  };
}

// ── 4. Búsqueda por código de barras y Cobro Rápido desde Catálogo ────────────────────────

export async function findProductByBarcode(merchantId: string, rawCode: string) {
  const code = String(rawCode || '').trim().slice(0, 48);
  if (code.length < 3) return null;
  const row = (await db
    .prepare(
      `SELECT p.id, p.name, p.price_cents, p.barcode, COALESCE(p.stock, sp.stock) AS stock
       FROM products p
       LEFT JOIN store_products sp ON sp.product_id = p.id
       WHERE p.merchant_id = ? AND p.deleted_at IS NULL AND p.barcode = ?
       LIMIT 1`
    )
    .get(merchantId, code)) as Record<string, any> | undefined;
  if (!row) return null;
  return {
    id: row.id,
    name: row.name,
    price_cents: Number(row.price_cents || 0),
    barcode: row.barcode,
    stock: row.stock !== null && row.stock !== undefined ? Number(row.stock) : null
  };
}

export async function executeQuickCatalogSale(
  merchantId: string,
  input: {
    items: Array<{ product_id: string; qty: number }>;
    channel?: string;
    payer_name?: string;
  }
) {
  const rawItems = Array.isArray(input.items) ? input.items.slice(0, 30) : [];
  if (rawItems.length === 0) {
    throw Object.assign(new Error('Agrega al menos un producto del catálogo.'), { status: 422, code: 'ITEMS_REQUIRED' });
  }

  const resolved: Array<{ id: string; name: string; price_cents: number; qty: number; stock: number | null }> = [];
  for (const it of rawItems) {
    const qty = Math.max(1, Math.min(999, Math.floor(Number(it.qty || 1))));
    const prod = (await db
      .prepare('SELECT id, name, price_cents, stock FROM products WHERE id = ? AND merchant_id = ? AND deleted_at IS NULL')
      .get(it.product_id, merchantId)) as { id: string; name: string; price_cents: number; stock: number | null } | undefined;
    if (!prod) {
      throw Object.assign(new Error('Producto no encontrado en tu catálogo.'), { status: 404, code: 'PRODUCT_NOT_FOUND' });
    }
    resolved.push({
      id: prod.id,
      name: prod.name,
      price_cents: Number(prod.price_cents || 0),
      qty,
      stock: prod.stock !== null && prod.stock !== undefined ? Number(prod.stock) : null
    });
  }

  const totalCents = resolved.reduce((acc, r) => acc + r.price_cents * r.qty, 0);
  const concept = resolved.map((r) => (r.qty > 1 ? `${r.qty}x ${r.name}` : r.name)).join(', ').slice(0, 120);
  const rawCh = String(input.channel || 'CASH').toUpperCase();
  const source = ['YAPE', 'PLIN', 'BANK'].includes(rawCh) ? rawCh : 'MANUAL';
  const payerName = typeof input.payer_name === 'string' && input.payer_name.trim() ? input.payer_name.trim().slice(0, 80) : null;
  const saleId = randomId('sale');
  const now = nowIso();

  await db.tx(async () => {
    await db
      .prepare(
        `INSERT INTO sales (id, merchant_id, source, amount_cents, concept, payer_name, channel_type, status, verified, occurred_at)
         VALUES (?, ?, ?, ?, ?, ?, 'PHYSICAL', 'VALIDATED', 1, ?)`
      )
      .run(saleId, merchantId, source, totalCents, concept, payerName, now);

    for (const r of resolved) {
      if (r.stock !== null) {
        const nextStock = Math.max(0, r.stock - r.qty);
        await db.prepare('UPDATE products SET stock = ?, updated_at = utc_now_text() WHERE id = ? AND merchant_id = ?').run(nextStock, r.id, merchantId);
        await db
          .prepare('UPDATE store_products SET stock = GREATEST(COALESCE(stock, 0) - ?, 0), updated_at = utc_now_text() WHERE product_id = ? AND merchant_id = ?')
          .run(r.qty, r.id, merchantId)
          .catch(() => {});
      }
    }
  });

  emitMerchantPayment(merchantId, {
    id: saleId,
    amount_cents: totalCents,
    source,
    payer_name: payerName,
    concept,
    operation_ref: null,
    security_code: null,
    occurred_at: now
  });

  emitMerchantSync(merchantId, 'catalog', 'stock.updated', saleId, 'app');

  return {
    sale_id: saleId,
    total_cents: totalCents,
    concept,
    source,
    items_count: resolved.reduce((a, r) => a + r.qty, 0),
    occurred_at: now
  };
}

// ── 5. Importación masiva CSV de catálogo (v4.2) ──────────────────────────────────────────

export interface BulkCatalogItemInput {
  name: string;
  price_cents: number;
  barcode?: string | null;
  stock?: number | null;
}

export async function bulkImportCatalogProducts(merchantId: string, rawItems: unknown) {
  const list = Array.isArray(rawItems) ? rawItems.slice(0, 50) : [];
  if (list.length === 0) {
    throw Object.assign(new Error('Envía al menos un producto válido para importar.'), {
      status: 422,
      code: 'ITEMS_REQUIRED'
    });
  }

  let created = 0;
  let updated = 0;
  let skipped = 0;

  await db.tx(async () => {
    const existing = (await db
      .prepare('SELECT id, name, barcode FROM products WHERE merchant_id = ? AND deleted_at IS NULL')
      .all(merchantId)) as Array<{ id: string; name: string; barcode: string | null }>;

    const byBarcode = new Map<string, string>();
    const byName = new Map<string, string>();
    for (const e of existing) {
      if (e.barcode) byBarcode.set(e.barcode.trim().toLowerCase(), e.id);
      byName.set(e.name.trim().toLowerCase(), e.id);
    }
    let activeCount = existing.length;

    for (const raw of list) {
      const it = (raw ?? {}) as Record<string, unknown>;
      const name = String(it.name ?? '').replace(/[\r\n\t]+/g, ' ').trim().slice(0, 80);
      const priceCents = Math.round(Number(it.price_cents ?? 0));
      const rawBar = typeof it.barcode === 'string' ? it.barcode.replace(/[^A-Za-z0-9_-]/g, '').slice(0, 32) : '';
      const barcode = rawBar.length >= 3 ? rawBar : null;
      const stock =
        it.stock !== null && it.stock !== undefined && String(it.stock).trim() !== '' && Number.isFinite(Number(it.stock))
          ? Math.max(0, Math.min(999999, Math.floor(Number(it.stock))))
          : null;

      if (name.length < 2 || !Number.isFinite(priceCents) || priceCents < 50 || priceCents > 50_000_000) {
        skipped += 1;
        continue;
      }

      const matchId =
        (barcode ? byBarcode.get(barcode.toLowerCase()) : undefined) ?? byName.get(name.toLowerCase());

      if (matchId) {
        await db
          .prepare(
            `UPDATE products
             SET name = ?, price_cents = ?, barcode = COALESCE(?, barcode), stock = COALESCE(?, stock), updated_at = utc_now_text()
             WHERE id = ? AND merchant_id = ?`
          )
          .run(name, priceCents, barcode, stock, matchId, merchantId);
        if (stock !== null) {
          await db
            .prepare('UPDATE store_products SET stock = ?, updated_at = utc_now_text() WHERE product_id = ? AND merchant_id = ?')
            .run(stock, matchId, merchantId);
        }
        byName.set(name.toLowerCase(), matchId);
        if (barcode) byBarcode.set(barcode.toLowerCase(), matchId);
        updated += 1;
      } else if (activeCount < 50) {
        const id = randomId('prod');
        await db
          .prepare(
            `INSERT INTO products (id, merchant_id, name, price_cents, currency, barcode, stock)
             VALUES (?, ?, ?, ?, 'PEN', ?, ?)`
          )
          .run(id, merchantId, name, priceCents, barcode, stock);
        byName.set(name.toLowerCase(), id);
        if (barcode) byBarcode.set(barcode.toLowerCase(), id);
        activeCount += 1;
        created += 1;
      } else {
        skipped += 1;
      }
    }
  });

  const products = (await db
    .prepare(
      `SELECT id, name, price_cents, currency, barcode, stock, is_frequent, sort_order
       FROM products
       WHERE merchant_id = ? AND deleted_at IS NULL
       ORDER BY sort_order ASC, created_at DESC`
    )
    .all(merchantId)) as Array<Record<string, any>>;

  if (created > 0 || updated > 0) {
    emitMerchantSync(merchantId, 'catalog', 'catalog.bulk_imported', null, 'app');
  }

  return {
    created,
    updated,
    skipped,
    total_catalog: products.length,
    products
  };
}

// ── 6. Exportación de datos ARCO · Ley 29733 (Acceso y Portabilidad · v4.2) ───────────────

export async function buildMerchantArcoExport(merchantId: string) {
  const profile = (await db
    .prepare(
      `SELECT id, business_name, ruc, ruc_verified, category, seniority_range,
              zone, address, district, city, dni, full_name, phone, kyc_status,
              billing_series, billing_email, billing_enabled,
              settlement_bank, settlement_account_type, settlement_account_masked,
              validator_enabled, updated_at
       FROM merchant_profiles WHERE id = ?`
    )
    .get(merchantId)) as Record<string, any> | undefined;

  const products = await db
    .prepare(
      `SELECT id, name, price_cents, currency, barcode, stock, created_at, updated_at
       FROM products WHERE merchant_id = ? AND deleted_at IS NULL ORDER BY created_at DESC`
    )
    .all(merchantId);

  const sales = await db
    .prepare(
      `SELECT id, source, amount_cents, concept, payer_name, operation_ref,
              channel_type, status, boleta_number, occurred_at
       FROM sales WHERE merchant_id = ? ORDER BY occurred_at DESC LIMIT 1000`
    )
    .all(merchantId);

  const receivables = await db
    .prepare(
      `SELECT id, customer_name, customer_phone, concept, total_cents, paid_cents, status, due_date, created_at
       FROM merchant_receivables WHERE merchant_id = ? ORDER BY created_at DESC LIMIT 500`
    )
    .all(merchantId);

  const expenses = await db
    .prepare(
      `SELECT id, category, description, amount_cents, channel, occurred_at
       FROM merchant_expenses WHERE merchant_id = ? ORDER BY occurred_at DESC LIMIT 500`
    )
    .all(merchantId);

  const receipts = await db
    .prepare(
      `SELECT id, receipt_type, series, correlative, number, customer_name, concept, amount_cents, provider_status, issued_at
       FROM electronic_receipts WHERE merchant_id = ? ORDER BY issued_at DESC LIMIT 500`
    )
    .all(merchantId)
    .catch(() => []);

  const goals = await db
    .prepare('SELECT daily_goal_cents, monthly_goal_cents, updated_at FROM merchant_sales_goals WHERE merchant_id = ?')
    .get(merchantId)
    .catch(() => null);

  const today = limaDate();
  return {
    legal_basis: 'Ley N° 29733 — Ley de Protección de Datos Personales del Perú (Derechos ARCO: Acceso y Portabilidad)',
    exported_at: nowIso(),
    filename: `kuota-datos-ley29733-${today}.json`,
    summary: {
      products_count: products.length,
      sales_count: sales.length,
      receivables_count: receivables.length,
      expenses_count: expenses.length,
      receipts_count: receipts.length
    },
    merchant_profile: profile ?? null,
    sales_goals: goals ?? null,
    catalog_products: products,
    sales,
    receivables,
    expenses,
    electronic_receipts: receipts
  };
}

// ── 7. Anulación auditada de venta (VOIDED inmutable · v4.3) ──────────────────────────────

export async function voidMerchantSale(merchantId: string, saleId: string, rawReason: unknown) {
  const reason = String(rawReason ?? '')
    .replace(/[\r\n\t]+/g, ' ')
    .trim()
    .slice(0, 120);
  if (reason.length < 3) {
    throw Object.assign(new Error('Escribe un motivo de anulación (mínimo 3 caracteres).'), {
      status: 422,
      code: 'VOID_REASON_REQUIRED'
    });
  }

  const sale = (await db
    .prepare('SELECT id, source, amount_cents, concept, status, boleta_number FROM sales WHERE id = ? AND merchant_id = ?')
    .get(saleId, merchantId)) as Record<string, any> | undefined;

  if (!sale) {
    throw Object.assign(new Error('Venta no encontrada.'), { status: 404, code: 'SALE_NOT_FOUND' });
  }
  if (sale.status === 'VOIDED' || sale.status === 'CANCELLED') {
    throw Object.assign(new Error('Esta venta ya fue anulada previamente.'), { status: 409, code: 'SALE_ALREADY_VOIDED' });
  }
  if (sale.source === 'PAYMENT_LINK' || sale.source === 'AGENT_POS') {
    throw Object.assign(
      new Error('Los cobros con tarjeta / Kuota POS deben gestionarse por devolución o disputa, no por anulación manual.'),
      { status: 409, code: 'POS_VOID_NOT_ALLOWED' }
    );
  }

  const baseConcept = String(sale.concept || 'Venta').replace(/^\[ANULADA:[^\]]*\]\s*/i, '');
  const nextConcept = `[ANULADA: ${reason}] ${baseConcept}`.slice(0, 160);
  const voidedAt = nowIso();

  await db
    .prepare("UPDATE sales SET status = 'VOIDED', verified = 0, concept = ? WHERE id = ? AND merchant_id = ?")
    .run(nextConcept, saleId, merchantId);

  emitMerchantSync(merchantId, 'sales', 'sale.voided', saleId, 'app');

  return {
    id: sale.id,
    status: 'VOIDED',
    amount_cents: Number(sale.amount_cents || 0),
    concept: nextConcept,
    reason,
    voided_at: voidedAt
  };
}
