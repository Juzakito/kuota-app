// Sincronización viva entre Kuota (PostgreSQL) y Kuota CX (listas refrescables de llamadas)
// + acciones omnicanal en llamada (WhatsApp vía OpenWA/Meta Cloud y emisión de links firmados de cobro Kuota 360pay).
import { db, paymentsDb } from '../db/database.js';
import { sendWhatsAppText } from '../integrations/messaging.js';
import { config } from '../security/config.js';
import { randomId, randomToken } from '../security/crypto.js';
import { paymentEvent } from '../security/events.js';
import { payUrl, signLink } from '../security/links.js';
import { computeFees } from '../security/pricing.js';
import { addHours, formatSoles, nowIso } from '../security/time.js';
import { sendMerchantWhatsAppText } from '../services/agentMessaging.service.js';
import {
  cleanDni,
  cleanRuc,
  normalizePeruPhone,
  parseMoneyToCents,
  type ColumnMapping
} from './spreadsheetParser.js';

export type RefreshStrategy = 'UPSERT_PHONE' | 'UPSERT_DOC' | 'APPEND' | 'REPLACE_PENDING';
export type KuotaSyncSource =
  | 'KUOTA_KYC_PENDING'
  | 'KUOTA_MERCHANTS'
  | 'KUOTA_PROVIDERS'
  | 'KUOTA_AGENTIC_LEADS'
  | 'KUOTA_SUNAT_RUC'
  | 'KUOTA_COLLECTIONS';

export interface NormalizedContactInput {
  external_key?: string | null;
  kuota_merchant_id?: string | null;
  kuota_provider_id?: string | null;
  kuota_lead_id?: string | null;
  full_name: string;
  business_name?: string | null;
  ruc?: string | null;
  dni?: string | null;
  phone_raw: string;
  alt_phone_raw?: string | null;
  email?: string | null;
  city?: string | null;
  district?: string | null;
  segment?: string | null;
  kyc_status?: string | null;
  debt_cents?: number;
  priority?: number;
  custom_fields?: Record<string, unknown>;
}

export interface BatchUpsertResult {
  import_id: string;
  list_id: string;
  rows_total: number;
  rows_inserted: number;
  rows_updated: number;
  rows_skipped_dnc: number;
  rows_invalid: number;
  errors_sample: { row: number; reason: string; phone?: string }[];
}

function sanitizeText(v: unknown, max = 140): string {
  return String(v ?? '').replace(/[\u0000-\u001f<>]/g, '').trim().slice(0, max);
}

export function mapRowsToContacts(
  rows: Record<string, string>[],
  mapping: ColumnMapping
): NormalizedContactInput[] {
  const mappedCols = new Set(Object.values(mapping).filter(Boolean));
  return rows.map((r) => {
    const get = (k: keyof ColumnMapping) => {
      const col = mapping[k];
      return col ? (r[col] ?? '').trim() : '';
    };
    const custom: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(r)) {
      if (!mappedCols.has(k) && v.trim() !== '') custom[k] = v.trim().slice(0, 200);
    }
    const rawName = get('full_name') || get('business_name') || 'Cliente Kuota';
    const prioStr = get('priority');
    const rawPrio = prioStr !== '' ? Number(prioStr) : NaN;
    // Si viene pre_score SDR en escala 0-15 (ej. Google Maps SDR sheet), escalarlo a prioridad 45-98
    const scaledPrio = Number.isFinite(rawPrio)
      ? rawPrio <= 15 && rawPrio >= 0
        ? Math.min(98, Math.max(40, Math.round(45 + rawPrio * 4.5)))
        : Math.min(100, Math.max(1, Math.round(rawPrio)))
      : 50;
    // Si el negocio vino en full_name y business_name está vacío, espejarlo para guiones dinámicos
    const biz = sanitizeText(get('business_name'), 120) || sanitizeText(rawName, 120) || null;
    // Fallback de teléfono alterno si la columna mapeada (ej. whatsapp) viene vacía en esta fila pero existe tel_extra
    const altPhoneRaw =
      get('alt_phone') ||
      (typeof custom.whatsapp === 'string' ? custom.whatsapp : '') ||
      (typeof custom.tel_extra === 'string' ? custom.tel_extra : '') ||
      null;
    return {
      external_key: get('external_key') || null,
      full_name: sanitizeText(rawName, 120) || 'Cliente Kuota',
      business_name: biz,
      phone_raw: get('phone_raw'),
      alt_phone_raw: altPhoneRaw,
      ruc: cleanRuc(get('ruc')),
      dni: cleanDni(get('dni')),
      email: sanitizeText(get('email'), 120) || null,
      city: sanitizeText(get('city'), 60) || 'Lima',
      district: sanitizeText(get('district'), 60) || null,
      segment: sanitizeText(get('segment'), 60).toUpperCase() || 'GENERAL',
      kyc_status: sanitizeText(get('kyc_status'), 40).toUpperCase() || null,
      debt_cents: parseMoneyToCents(get('debt_soles')),
      priority: scaledPrio,
      custom_fields: custom
    };
  });
}

export async function refreshListCounters(listId: string) {
  const counts = await db.get<{ total: number; valid: number }>(
    `SELECT COUNT(*) AS total,
            SUM(CASE WHEN status NOT IN ('INVALID', 'DNC') THEN 1 ELSE 0 END) AS valid
     FROM cx_contacts WHERE list_id = ?`,
    listId
  );
  const ts = nowIso();
  await db.run(
    `UPDATE cx_contact_lists
     SET total_contacts = ?, valid_contacts = ?, last_refreshed_at = ?, updated_at = ?
     WHERE id = ?`,
    Number(counts?.total ?? 0),
    Number(counts?.valid ?? 0),
    ts,
    ts,
    listId
  );
}

/**
 * Importa o refresca contactos en una lista con soporte de deduplicación, DNC Indecopi y auditoría por lote.
 */
export async function upsertContactsBatch(opts: {
  listId: string;
  contacts: NormalizedContactInput[];
  fileName: string;
  format: 'XLSX' | 'CSV' | 'KUOTA_DB' | 'JSON';
  strategy: RefreshStrategy;
  columnMapping?: ColumnMapping;
  importedBy: string;
  maxAttempts?: number;
}): Promise<BatchUpsertResult> {
  const importId = randomId('imp', 8);
  const ts = nowIso();
  const maxAttempts = Math.min(20, Math.max(1, opts.maxAttempts ?? 5));

  // Cargar DNC activo (no expirado)
  const dncRows = await db.all<{ phone_e164: string; expires_at: string | null }>(
    'SELECT phone_e164, expires_at FROM cx_dnc_numbers'
  );
  const dncSet = new Set(
    dncRows
      .filter((d) => !d.expires_at || d.expires_at > ts)
      .map((d) => d.phone_e164)
  );

  let inserted = 0;
  let updated = 0;
  let skippedDnc = 0;
  let invalid = 0;
  const errors: { row: number; reason: string; phone?: string }[] = [];

  await db.tx(async () => {
    if (opts.strategy === 'REPLACE_PENDING') {
      await db.run(
        `DELETE FROM cx_contacts WHERE list_id = ? AND status IN ('NEW', 'QUEUED', 'INVALID') AND attempts = 0`,
        opts.listId
      );
    }

    const seenInBatch = new Set<string>();
    for (let idx = 0; idx < opts.contacts.length; idx++) {
      const c = opts.contacts[idx];
      const norm = normalizePeruPhone(c.phone_raw);
      if (!norm.valid || !norm.e164) {
        invalid++;
        if (errors.length < 25) {
          errors.push({ row: idx + 1, reason: 'Teléfono inválido (usa 9 dígitos Perú o formato +51)', phone: c.phone_raw });
        }
        continue;
      }

      const altNorm = c.alt_phone_raw ? normalizePeruPhone(c.alt_phone_raw) : { e164: '', valid: false };
      const isDnc = dncSet.has(norm.e164);
      if (isDnc) skippedDnc++;

      // Evitar procesar dos veces el mismo teléfono dentro del mismo Excel/CSV
      if (seenInBatch.has(norm.e164)) {
        updated++;
        continue;
      }
      seenInBatch.add(norm.e164);

      const fullName = sanitizeText(c.full_name, 120) || 'Cliente Kuota';
      const businessName = c.business_name ? sanitizeText(c.business_name, 120) : null;
      const ruc = cleanRuc(c.ruc);
      const dni = cleanDni(c.dni);
      const email = c.email ? sanitizeText(c.email, 120) : null;
      const city = sanitizeText(c.city || 'Lima', 60) || 'Lima';
      const district = c.district ? sanitizeText(c.district, 60) : null;
      const segment = sanitizeText(c.segment || 'GENERAL', 60).toUpperCase() || 'GENERAL';
      const kycStatus = c.kyc_status ? sanitizeText(c.kyc_status, 40).toUpperCase() : null;
      const debtCents = Math.max(0, Math.round(Number(c.debt_cents ?? 0)));
      const priority = Math.min(100, Math.max(1, Math.round(Number(c.priority ?? 50))));
      const customJson = JSON.stringify(c.custom_fields ?? {});

      // Buscar existente por teléfono (o por RUC/DNI si estrategia = UPSERT_DOC)
      let existing = await db.get<{ id: string; status: string }>(
        'SELECT id, status FROM cx_contacts WHERE list_id = ? AND phone_e164 = ?',
        opts.listId,
        norm.e164
      );
      if (!existing && opts.strategy === 'UPSERT_DOC' && (ruc || dni)) {
        existing = await db.get<{ id: string; status: string }>(
          `SELECT id, status FROM cx_contacts
           WHERE list_id = ? AND ((? IS NOT NULL AND ruc = ?) OR (? IS NOT NULL AND dni = ?))
           LIMIT 1`,
          opts.listId,
          ruc,
          ruc,
          dni,
          dni
        );
      }

      if (existing) {
        if (opts.strategy === 'APPEND') {
          updated++;
          continue;
        }
        const nextStatus = isDnc ? 'DNC' : existing.status;
        await db.run(
          `UPDATE cx_contacts
           SET full_name = ?, business_name = COALESCE(?, business_name),
               ruc = COALESCE(?, ruc), dni = COALESCE(?, dni),
               kuota_merchant_id = COALESCE(?, kuota_merchant_id),
               kuota_provider_id = COALESCE(?, kuota_provider_id),
               kuota_lead_id = COALESCE(?, kuota_lead_id),
               alt_phone_e164 = COALESCE(?, alt_phone_e164),
               email = COALESCE(?, email),
               city = COALESCE(?, city),
               district = COALESCE(?, district),
               segment = ?, kyc_status = COALESCE(?, kyc_status),
               debt_cents = ?, priority = ?, custom_fields_json = ?,
               status = ?, source_batch_id = ?, updated_at = ?
           WHERE id = ?`,
          fullName,
          businessName,
          ruc,
          dni,
          c.kuota_merchant_id ?? null,
          c.kuota_provider_id ?? null,
          c.kuota_lead_id ?? null,
          altNorm.valid ? altNorm.e164 : null,
          email,
          city,
          district,
          segment,
          kycStatus,
          debtCents,
          priority,
          customJson,
          nextStatus,
          importId,
          ts,
          existing.id
        );
        updated++;
      } else {
        const contactId = randomId('ctc', 8);
        await db.run(
          `INSERT INTO cx_contacts (
             id, list_id, external_key, kuota_merchant_id, kuota_provider_id, kuota_lead_id,
             full_name, business_name, ruc, dni, phone_raw, phone_e164, alt_phone_e164,
             email, city, district, segment, kyc_status, debt_cents, priority,
             custom_fields_json, status, attempts, max_attempts, source_batch_id, created_at, updated_at
           ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?, ?, ?)`,
          contactId,
          opts.listId,
          c.external_key ?? null,
          c.kuota_merchant_id ?? null,
          c.kuota_provider_id ?? null,
          c.kuota_lead_id ?? null,
          fullName,
          businessName,
          ruc,
          dni,
          sanitizeText(c.phone_raw, 40),
          norm.e164,
          altNorm.valid ? altNorm.e164 : null,
          email,
          city,
          district,
          segment,
          kycStatus,
          debtCents,
          priority,
          customJson,
          isDnc ? 'DNC' : 'NEW',
          maxAttempts,
          importId,
          ts,
          ts
        );
        inserted++;
      }
    }

    await db.run(
      `INSERT INTO cx_list_imports (
         id, list_id, file_name, format, strategy, rows_total, rows_inserted, rows_updated,
         rows_skipped_dnc, rows_invalid, column_mapping_json, errors_sample_json, imported_by, created_at
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      importId,
      opts.listId,
      sanitizeText(opts.fileName, 140) || 'import',
      opts.format,
      opts.strategy,
      opts.contacts.length,
      inserted,
      updated,
      skippedDnc,
      invalid,
      JSON.stringify(opts.columnMapping ?? {}),
      JSON.stringify(errors),
      opts.importedBy,
      ts
    );
  });

  await refreshListCounters(opts.listId);
  return {
    import_id: importId,
    list_id: opts.listId,
    rows_total: opts.contacts.length,
    rows_inserted: inserted,
    rows_updated: updated,
    rows_skipped_dnc: skippedDnc,
    rows_invalid: invalid,
    errors_sample: errors
  };
}

/**
 * Extrae contactos vivos desde la base de datos de Kuota según el segmento solicitado y los refresca en la lista CX.
 */
export async function syncListFromKuotaDb(opts: {
  listId: string;
  source: KuotaSyncSource;
  strategy?: RefreshStrategy;
  importedBy: string;
  limit?: number;
}): Promise<BatchUpsertResult> {
  const limit = Math.min(2000, Math.max(1, opts.limit ?? 500));
  const contacts: NormalizedContactInput[] = [];

  if (opts.source === 'KUOTA_KYC_PENDING') {
    const rows = await db.all<any>(
      `SELECT mp.id AS merchant_id, mp.full_name, mp.business_name, mp.ruc, mp.dni,
              COALESCE(mp.phone, u.phone) AS phone, mp.city, mp.district, mp.category, mp.kyc_status
       FROM merchant_profiles mp
       LEFT JOIN users u ON u.id = mp.user_id
       WHERE COALESCE(mp.kyc_status, 'PENDING') <> 'APPROVED'
         AND COALESCE(mp.phone, u.phone) IS NOT NULL
       ORDER BY mp.updated_at DESC
       LIMIT ?`,
      limit
    );
    for (const r of rows) {
      contacts.push({
        external_key: r.merchant_id,
        kuota_merchant_id: r.merchant_id,
        full_name: r.full_name || r.business_name || 'Emprendedor Kuota',
        business_name: r.business_name || null,
        ruc: r.ruc,
        dni: r.dni,
        phone_raw: r.phone || '',
        city: r.city || 'Lima',
        district: r.district || null,
        segment: r.category || 'KYC_PENDIENTE',
        kyc_status: r.kyc_status || 'PENDING',
        priority: 85,
        custom_fields: { source: 'KUOTA_KYC_PENDING' }
      });
    }
  } else if (opts.source === 'KUOTA_MERCHANTS') {
    const rows = await db.all<any>(
      `SELECT mp.id AS merchant_id, mp.full_name, mp.business_name, mp.ruc, mp.dni,
              COALESCE(mp.phone, u.phone) AS phone, mp.city, mp.district, mp.category, mp.kyc_status,
              cl.level AS credit_level, cl.total_limit_cents, cl.used_cents, cs.score
       FROM merchant_profiles mp
       LEFT JOIN users u ON u.id = mp.user_id
       LEFT JOIN credit_lines cl ON cl.merchant_id = mp.id
       LEFT JOIN credit_scores cs ON cs.merchant_id = mp.id
       WHERE COALESCE(mp.phone, u.phone) IS NOT NULL
       ORDER BY mp.updated_at DESC
       LIMIT ?`,
      limit
    );
    for (const r of rows) {
      contacts.push({
        external_key: r.merchant_id,
        kuota_merchant_id: r.merchant_id,
        full_name: r.full_name || r.business_name || 'Comercio Kuota',
        business_name: r.business_name || null,
        ruc: r.ruc,
        dni: r.dni,
        phone_raw: r.phone || '',
        city: r.city || 'Lima',
        district: r.district || null,
        segment: r.category || 'COMERCIO_ACTIVO',
        kyc_status: r.kyc_status || 'PENDING',
        debt_cents: Number(r.used_cents ?? 0),
        priority: 70,
        custom_fields: {
          credit_level: r.credit_level ?? 1,
          credit_score: r.score ?? 720,
          total_limit_soles: Number(r.total_limit_cents ?? 0) / 100
        }
      });
    }
  } else if (opts.source === 'KUOTA_PROVIDERS') {
    const rows = await db.all<any>(
      `SELECT pp.id AS provider_id, pp.legal_name, pp.ruc, pp.legal_rep_dni,
              COALESCE(pp.whatsapp, u.phone) AS phone, pp.category, pp.kyc_status, pp.approved_limit_cents
       FROM provider_profiles pp
       LEFT JOIN users u ON u.id = pp.user_id
       WHERE COALESCE(pp.whatsapp, u.phone) IS NOT NULL
       ORDER BY pp.updated_at DESC
       LIMIT ?`,
      limit
    );
    for (const r of rows) {
      contacts.push({
        external_key: r.provider_id,
        kuota_provider_id: r.provider_id,
        full_name: r.legal_name || 'Proveedor Kuota',
        business_name: r.legal_name || null,
        ruc: r.ruc,
        dni: r.legal_rep_dni,
        phone_raw: r.phone || '',
        city: 'Lima',
        segment: r.category || 'PROVEEDOR_B2B',
        kyc_status: r.kyc_status || 'PENDING',
        priority: 80,
        custom_fields: { approved_limit_soles: Number(r.approved_limit_cents ?? 0) / 100 }
      });
    }
  } else if (opts.source === 'KUOTA_AGENTIC_LEADS') {
    const rows = await db.all<any>(
      `SELECT id, business_name, vertical, whatsapp_phone, city, catalog_channel, notes, status
       FROM agentic_merchant_leads
       ORDER BY created_at DESC
       LIMIT ?`,
      limit
    );
    for (const r of rows) {
      contacts.push({
        external_key: r.id,
        kuota_lead_id: r.id,
        full_name: r.business_name,
        business_name: r.business_name,
        phone_raw: r.whatsapp_phone || '',
        city: r.city || 'Lima',
        segment: r.vertical || 'AGENTIC_LEAD',
        kyc_status: r.status || 'NEW',
        priority: 90,
        custom_fields: { catalog_channel: r.catalog_channel, notes: r.notes }
      });
    }
  } else if (opts.source === 'KUOTA_SUNAT_RUC') {
    const rows = await db.all<any>(
      `SELECT b.id, b.ruc, b.razon_social, b.nombre_comercial, b.actividad_principal,
              b.departamento, b.distrito, b.estado_contribuyente,
              COALESCE(mp.phone, pp.whatsapp, u.phone) AS phone, mp.id AS merchant_id
       FROM businesses b
       LEFT JOIN merchant_profiles mp ON mp.ruc = b.ruc
       LEFT JOIN provider_profiles pp ON pp.ruc = b.ruc
       LEFT JOIN users u ON u.id = COALESCE(mp.user_id, pp.user_id)
       WHERE COALESCE(mp.phone, pp.whatsapp, u.phone) IS NOT NULL
       ORDER BY b.created_at DESC
       LIMIT ?`,
      limit
    );
    for (const r of rows) {
      contacts.push({
        external_key: r.id,
        kuota_merchant_id: r.merchant_id || null,
        full_name: r.nombre_comercial || r.razon_social,
        business_name: r.razon_social,
        ruc: r.ruc,
        phone_raw: r.phone || '',
        city: r.departamento || 'Lima',
        district: r.distrito || null,
        segment: r.actividad_principal || 'SUNAT_RUC',
        kyc_status: r.estado_contribuyente || 'ACTIVO',
        priority: 75,
        custom_fields: { sunat_estado: r.estado_contribuyente }
      });
    }
  } else if (opts.source === 'KUOTA_COLLECTIONS') {
    // Cuotas pendientes o vencidas + fiados abiertos con celular
    const instRows = await db.all<any>(
      `SELECT mp.id AS merchant_id, mp.full_name, mp.business_name, mp.ruc, mp.dni,
              COALESCE(mp.phone, u.phone) AS phone, mp.city, mp.district,
              SUM(i.amount_cents) AS pending_cents, MAX(i.late_days) AS max_late_days,
              MIN(i.due_date) AS earliest_due
       FROM installments i
       JOIN credit_purchases cp ON cp.id = i.purchase_id
       JOIN merchant_profiles mp ON mp.id = cp.merchant_id
       LEFT JOIN users u ON u.id = mp.user_id
       WHERE i.status IN ('PENDING', 'LATE', 'OVERDUE')
         AND COALESCE(mp.phone, u.phone) IS NOT NULL
       GROUP BY mp.id, mp.full_name, mp.business_name, mp.ruc, mp.dni, mp.phone, u.phone, mp.city, mp.district
       ORDER BY MAX(i.late_days) DESC, SUM(i.amount_cents) DESC
       LIMIT ?`,
      limit
    );
    for (const r of instRows) {
      const late = Number(r.max_late_days ?? 0);
      contacts.push({
        external_key: `col_${r.merchant_id}`,
        kuota_merchant_id: r.merchant_id,
        full_name: r.full_name || r.business_name || 'Cliente Kuota',
        business_name: r.business_name || null,
        ruc: r.ruc,
        dni: r.dni,
        phone_raw: r.phone || '',
        city: r.city || 'Lima',
        district: r.district || null,
        segment: late > 0 ? 'COBRANZA_MORA' : 'COBRANZA_PREVENTIVA',
        kyc_status: 'APPROVED',
        debt_cents: Number(r.pending_cents ?? 0),
        priority: late > 0 ? 98 : 82,
        custom_fields: { max_late_days: late, earliest_due: r.earliest_due }
      });
    }
    const fiadoRows = await db.all<any>(
      `SELECT id, merchant_id, customer_name, customer_phone, concept, (total_cents - paid_cents) AS pending_cents, due_date
       FROM merchant_receivables
       WHERE status = 'OPEN' AND (total_cents - paid_cents) > 0 AND customer_phone IS NOT NULL
       ORDER BY due_date ASC
       LIMIT ?`,
      limit
    );
    for (const f of fiadoRows) {
      contacts.push({
        external_key: `fiado_${f.id}`,
        kuota_merchant_id: f.merchant_id,
        full_name: f.customer_name,
        business_name: f.concept,
        phone_raw: f.customer_phone || '',
        city: 'Lima',
        segment: 'FIADO_COBRANZA',
        debt_cents: Number(f.pending_cents ?? 0),
        priority: 88,
        custom_fields: { receivable_id: f.id, due_date: f.due_date }
      });
    }
  }

  return upsertContactsBatch({
    listId: opts.listId,
    contacts,
    fileName: `sync:${opts.source}`,
    format: 'KUOTA_DB',
    strategy: opts.strategy ?? 'UPSERT_PHONE',
    importedBy: opts.importedBy
  });
}

/**
 * Acción omnicanal en llamada: envía WhatsApp al contacto usando OpenWA (si el comercio está conectado) o Meta Cloud / Sandbox.
 */
export async function sendCallWhatsApp(opts: {
  callId: string;
  toPhone: string;
  message: string;
  merchantId?: string | null;
  actor: string;
}): Promise<{ ok: boolean; provider: string; external_id?: string | null; error?: string }> {
  let cfg: Record<string, any> | undefined;
  if (opts.merchantId) {
    cfg = (await db.get('SELECT * FROM agent_configs WHERE merchant_id = ?', opts.merchantId)) as Record<string, any> | undefined;
  }
  const result = cfg
    ? await sendMerchantWhatsAppText(cfg, opts.toPhone, opts.message)
    : await sendWhatsAppText(opts.toPhone, opts.message);

  const ts = nowIso();
  await db.run(
    'UPDATE cx_calls SET whatsapp_sent_count = whatsapp_sent_count + 1, updated_at = ? WHERE id = ?',
    ts,
    opts.callId
  );
  await db.run(
    'INSERT INTO cx_call_events (id, call_id, event_type, actor, payload_json, created_at) VALUES (?, ?, ?, ?, ?, ?)',
    randomId('cev', 8),
    opts.callId,
    'WHATSAPP_SENT',
    opts.actor,
    JSON.stringify({ to: opts.toPhone, provider: result.provider, ok: result.delivered, preview: opts.message.slice(0, 140) }),
    ts
  );
  return { ok: result.delivered, provider: result.provider, external_id: result.message_id ?? null, error: result.error };
}

/**
 * Acción omnicanal en llamada: emite un link de pago firmado Kuota 360pay (si hay comercio y monto >= S/ 10)
 * o un link oficial de activación/onboarding Kuota, y opcionalmente lo envía al instante por WhatsApp.
 */
export async function issueCallPaymentOrActivationLink(opts: {
  callId: string;
  contactName: string;
  toPhone: string;
  merchantId?: string | null;
  amountCents?: number;
  concept?: string;
  origin: string;
  sendViaWhatsapp?: boolean;
  actor: string;
}): Promise<{
  link_type: 'PAYMENT_LINK' | 'ACTIVATION_LINK';
  link_id: string | null;
  url: string;
  amount_cents: number;
  whatsapp?: { ok: boolean; provider: string; external_id?: string | null; error?: string };
}> {
  const ts = nowIso();
  const amountCents = Math.round(Number(opts.amountCents ?? 0));
  let resolvedMerchantId = opts.merchantId || null;

  // Si hay monto >= S/ 10 y no vino merchantId, intentar usar el comercio demo/operativo si existe para poder emitir link firmado
  if (!resolvedMerchantId && amountCents >= 1000) {
    const firstMerchant = await db.get<{ id: string }>('SELECT id FROM merchant_profiles ORDER BY updated_at DESC LIMIT 1');
    if (firstMerchant) resolvedMerchantId = firstMerchant.id;
  }

  let linkType: 'PAYMENT_LINK' | 'ACTIVATION_LINK' = 'ACTIVATION_LINK';
  let linkId: string | null = null;
  let url = `${opts.origin.replace(/\/$/, '')}/agentic?utm_source=kuota_cx&phone=${encodeURIComponent(opts.toPhone)}`;

  if (resolvedMerchantId && amountCents >= 1000 && amountCents <= 10_000_000) {
    const id = randomId('lnk', 8);
    const token = randomToken(16);
    const f = computeFees(amountCents, config.feeBps);
    const expiresAt = addHours(new Date(), 48).toISOString();
    const sig = signLink({
      id,
      merchant_id: resolvedMerchantId,
      token,
      amount_cents: amountCents,
      fee_cents: f.fee,
      net_cents: f.net,
      currency: 'PEN',
      expires_at: expiresAt
    });
    const concept = sanitizeText(opts.concept || `Cobro Kuota CX · ${opts.contactName}`, 120);
    await paymentsDb.run(
      `INSERT INTO payment_links (
         id, merchant_id, token, amount_cents, fee_cents, net_cents, fee_bps,
         currency, concept, customer_name, customer_phone, status, expires_at,
         sig, issued_at, created_at
       ) VALUES (?, ?, ?, ?, ?, ?, ?, 'PEN', ?, ?, ?, 'ACTIVE', ?, ?, ?, ?)`,
      id,
      resolvedMerchantId,
      token,
      amountCents,
      f.fee,
      f.net,
      config.feeBps,
      concept,
      sanitizeText(opts.contactName, 80),
      opts.toPhone,
      expiresAt,
      sig,
      ts,
      ts
    );
    await paymentEvent(id, 'ISSUED', { via: 'kuota_cx_call', call_id: opts.callId, actor: opts.actor });
    linkType = 'PAYMENT_LINK';
    linkId = id;
    url = payUrl(token);
  }

  await db.run(
    'UPDATE cx_calls SET payment_link_id = ?, payment_link_url = ?, updated_at = ? WHERE id = ?',
    linkId,
    url,
    ts,
    opts.callId
  );
  await db.run(
    'INSERT INTO cx_call_events (id, call_id, event_type, actor, payload_json, created_at) VALUES (?, ?, ?, ?, ?, ?)',
    randomId('cev', 8),
    opts.callId,
    linkType === 'PAYMENT_LINK' ? 'PAYMENT_LINK_ISSUED' : 'ACTIVATION_LINK_ISSUED',
    opts.actor,
    JSON.stringify({ link_id: linkId, url, amount_cents: amountCents }),
    ts
  );

  let waRes: { ok: boolean; provider: string; external_id?: string | null; error?: string } | undefined;
  if (opts.sendViaWhatsapp) {
    const text =
      linkType === 'PAYMENT_LINK'
        ? `Hola ${opts.contactName}, desde Kuota te enviamos tu link seguro de pago por ${formatSoles(amountCents)}: ${url}`
        : `Hola ${opts.contactName}, gracias por conversar con Kuota. Completa tu registro/activación aquí: ${url}`;
    waRes = await sendCallWhatsApp({
      callId: opts.callId,
      toPhone: opts.toPhone,
      message: text,
      merchantId: resolvedMerchantId,
      actor: opts.actor
    });
  }

  return { link_type: linkType, link_id: linkId, url, amount_cents: amountCents, whatsapp: waRes };
}
