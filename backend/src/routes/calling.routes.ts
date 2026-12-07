// API REST completa de Kuota CX (/api/v1/calling):
// Bases refrescables Excel (.xlsx)/CSV + Sync vivo desde Kuota DB, Campañas & Marcador Predictivo,
// Softphone WebRTC (SIP.js / LiveKit SIP / Asterisk ARI / Simulador), Supervisión Listen/Whisper/Barge,
// Omnicanalidad WhatsApp + Links de Pago Kuota, Transcripción Faster-Whisper + QA IA, SSE y Prometheus.
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Router, type Request } from 'express';
import { db } from '../db/database.js';
import { audit } from '../security/audit.js';
import { config, secrets } from '../security/config.js';
import { randomId, safeEqual } from '../security/crypto.js';
import { requireAdmin } from '../security/guards.js';
import { clientIp, fail, headerString } from '../security/http.js';
import { nowIso } from '../security/time.js';
import { requestOrigin } from '../services/agentMessaging.service.js';
import {
  answerInboundCall,
  completeCallDisposition,
  createSupervisorRoomToken,
  dialContact,
  DISPOSITION_CODES,
  ensureCallingBootstrap,
  evaluateCampaignPacing,
  getPredictiveRoutingBoard,
  getWallboardMetrics,
  handleLiveKitWebhookEvent,
  issueCallPaymentOrActivationLink,
  loadHistoricalOutcomeStats,
  performCallAction,
  pullNextContactForAgent,
  renderDynamicScript,
  renderPrometheusMetrics,
  runCallIntelligence,
  runCampaignDialerTick,
  sendCallWhatsApp
} from '../calling/calling.service.js';
import { attachCallingSseStream, broadcastCallingEvent } from '../calling/callingEventsBus.js';
import {
  mapRowsToContacts,
  refreshListCounters,
  syncListFromKuotaDb,
  upsertContactsBatch,
  type KuotaSyncSource,
  type RefreshStrategy
} from '../calling/kuotaSync.service.js';
import {
  autoMapColumns,
  buildCsvBuffer,
  buildXlsxBuffer,
  normalizePeruPhone,
  parseSpreadsheetInput,
  type ColumnMapping
} from '../calling/spreadsheetParser.js';
import {
  createLiveKitDispatchRule,
  createLiveKitInboundTrunk,
  createLiveKitOutboundTrunk,
  getTelephonyConfig,
  listLiveKitDispatchRules,
  listLiveKitInboundTrunks,
  listLiveKitOutboundTrunks,
  probeOpenSourceStackStatus,
  signLiveKitJwt,
  verifyLiveKitWebhookJwt
} from '../calling/telephonyGateway.js';
import { scoreLeadConversion } from '../calling/predictiveRouting.js';

export const callingRouter = Router();

const actor = (req: Request) => headerString(req, 'x-admin-actor')?.trim().slice(0, 60) || req.admin?.actorId || 'cx-ops';
const cleanStr = (v: unknown, max = 140) => String(v ?? '').replace(/[\u0000-\u001f<>]/g, '').trim().slice(0, max);

// ------------------------------------------------------------------ Webhooks telefonía (Asterisk ARI / LiveKit SIP)
function verifyCxWebhook(req: Request): boolean {
  const expected = (process.env.KUOTA_CX_WEBHOOK_SECRET || secrets.adminToken || '').trim();
  if (!expected) return false;
  const provided =
    headerString(req, 'x-cx-webhook-secret') ||
    headerString(req, 'x-admin-token') ||
    (headerString(req, 'authorization') || '').replace(/^Bearer\s+/i, '');
  return Boolean(provided && safeEqual(provided.trim(), expected));
}

callingRouter.post('/webhooks/asterisk', async (req, res) => {
  if (!verifyCxWebhook(req)) return fail(res, 401, 'WEBHOOK_UNAUTHORIZED', 'Secreto de webhook Asterisk inválido.');
  const b = (req.body ?? {}) as Record<string, any>;
  const callId = cleanStr(b.call_id || b.channel_id, 60);
  const ev = cleanStr(b.event || b.type, 40).toUpperCase();
  if (!callId) return fail(res, 422, 'CALL_ID_REQUIRED', 'Falta call_id.');

  try {
    if (ev === 'ANSWERED' || ev === 'AMD_HUMAN') {
      await performCallAction({ callId, action: 'AMD_HUMAN', actor: 'asterisk-ari' });
    } else if (ev === 'AMD_MACHINE' || ev === 'VOICEMAIL') {
      await performCallAction({ callId, action: 'AMD_MACHINE', actor: 'asterisk-ari' });
    } else if (ev === 'NO_ANSWER') {
      await performCallAction({ callId, action: 'NO_ANSWER', actor: 'asterisk-ari' });
    } else if (ev === 'BUSY') {
      await performCallAction({ callId, action: 'BUSY', actor: 'asterisk-ari' });
    } else if (ev === 'HANGUP' || ev === 'CHANNEL_DESTROYED') {
      await performCallAction({ callId, action: 'HANGUP', actor: 'asterisk-ari' });
    }
    res.json({ ok: true, call_id: callId, event: ev });
  } catch (e: any) {
    return fail(res, e?.status || 400, e?.code || 'WEBHOOK_ERROR', e?.message || 'Error procesando webhook Asterisk.');
  }
});

callingRouter.post('/webhooks/livekit', async (req, res) => {
  const okLiveKit = verifyLiveKitWebhookJwt(headerString(req, 'authorization'), req.rawBody);
  const okSecret = verifyCxWebhook(req);
  if (!okLiveKit && !okSecret) {
    return fail(res, 401, 'WEBHOOK_UNAUTHORIZED', 'Firma JWT / secreto de webhook LiveKit inválido.');
  }
  try {
    const out = await handleLiveKitWebhookEvent((req.body ?? {}) as Record<string, any>);
    res.json({ ok: true, ...out });
  } catch (e: any) {
    return fail(res, e?.status || 400, e?.code || 'LIVEKIT_WEBHOOK_ERROR', e?.message || 'Error procesando webhook LiveKit.');
  }
});

// ------------------------------------------------------------------ Prometheus Metrics (token dedicado o adminToken)
callingRouter.get('/metrics', async (req, res) => {
  const promTok = (process.env.KUOTA_PROMETHEUS_TOKEN || '').trim();
  const provided =
    headerString(req, 'x-admin-token') || (headerString(req, 'authorization') || '').replace(/^Bearer\s+/i, '').trim();
  const okProm = Boolean(promTok && provided && safeEqual(provided, promTok));
  const okAdmin = Boolean(secrets.adminToken && provided && safeEqual(provided, secrets.adminToken));
  if (!okProm && !okAdmin) {
    return fail(res, 401, 'METRICS_UNAUTHORIZED', 'Token requerido para consultar métricas Prometheus de Kuota CX.');
  }
  await ensureCallingBootstrap();
  const body = await renderPrometheusMetrics();
  res.setHeader('Content-Type', 'text/plain; version=0.0.4; charset=utf-8');
  res.send(body);
});

// Todo el resto de rutas requiere autenticación administrativa Kuota (KUOTA_ADMIN_TOKEN)
callingRouter.use(requireAdmin(secrets.adminToken));

// ------------------------------------------------------------------ Bootstrap, Estado Stack & SSE
callingRouter.get('/bootstrap', async (_req, res) => {
  await ensureCallingBootstrap();
  const [wallboard, lists, queues, scripts, dnc, stack] = await Promise.all([
    getWallboardMetrics(),
    db.all<any>('SELECT * FROM cx_contact_lists ORDER BY updated_at DESC'),
    db.all<any>('SELECT * FROM cx_queues ORDER BY name ASC'),
    db.all<any>('SELECT * FROM cx_scripts ORDER BY updated_at DESC'),
    db.all<any>('SELECT * FROM cx_dnc_numbers ORDER BY created_at DESC LIMIT 200'),
    probeOpenSourceStackStatus()
  ]);
  res.json({
    wallboard,
    lists,
    queues,
    scripts,
    dnc,
    dispositions: DISPOSITION_CODES,
    stack
  });
});

callingRouter.get('/stack-status', async (_req, res) => {
  res.json(await probeOpenSourceStackStatus());
});

callingRouter.get('/stream', async (_req, res) => {
  await ensureCallingBootstrap();
  attachCallingSseStream(res);
});

// ------------------------------------------------------------------ Plantillas Excel / CSV descargables
const TEMPLATE_HEADERS = [
  'nombre_completo',
  'negocio',
  'celular',
  'ruc',
  'dni',
  'ciudad',
  'distrito',
  'segmento',
  'estado_kyc',
  'deuda_soles',
  'prioridad',
  'correo'
];

const TEMPLATE_SAMPLE_ROWS: (string | number)[][] = [
  ['(Ejemplo) Juan Perez Quispe', 'Bodega San Martin', '987654321', '10456789012', '45678901', 'Lima', 'San Juan de Lurigancho', 'BODEGA', 'PENDING', 0, 85, 'juan@ejemplo.pe'],
  ['(Ejemplo) Maria Lopez Ramos', 'Distribuidora Sur SAC', '+51 999 888 777', '20601234567', '41234567', 'Arequipa', 'Cayma', 'PROVEEDOR', 'APPROVED', 450.5, 90, 'maria@ejemplo.pe']
];

callingRouter.get('/lists/template.xlsx', (_req, res) => {
  const buf = buildXlsxBuffer('Clientes_Kuota', TEMPLATE_HEADERS, TEMPLATE_SAMPLE_ROWS);
  res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
  res.setHeader('Content-Disposition', 'attachment; filename="plantilla_clientes_kuota_cx.xlsx"');
  res.send(buf);
});

callingRouter.get('/lists/template.csv', (_req, res) => {
  const buf = buildCsvBuffer(TEMPLATE_HEADERS, TEMPLATE_SAMPLE_ROWS);
  res.setHeader('Content-Type', 'text/csv; charset=utf-8');
  res.setHeader('Content-Disposition', 'attachment; filename="plantilla_clientes_kuota_cx.csv"');
  res.send(buf);
});

// ------------------------------------------------------------------ Listas refrescables (Excel / CSV / Kuota DB)
callingRouter.get('/lists', async (_req, res) => {
  await ensureCallingBootstrap();
  const lists = await db.all<any>(
    `SELECT l.*,
            (SELECT COUNT(*) FROM cx_list_imports i WHERE i.list_id = l.id) AS import_count,
            (SELECT COUNT(*) FROM cx_contacts c WHERE c.list_id = l.id AND c.status = 'CONVERTED') AS converted_count,
            (SELECT COUNT(*) FROM cx_contacts c WHERE c.list_id = l.id AND c.status IN ('NEW','QUEUED','CALLBACK')) AS pending_count
     FROM cx_contact_lists l
     ORDER BY l.updated_at DESC`
  );
  res.json({ data: lists });
});

callingRouter.post('/lists', async (req, res) => {
  await ensureCallingBootstrap();
  const b = (req.body ?? {}) as Record<string, any>;
  const name = cleanStr(b.name, 100);
  if (name.length < 2) return fail(res, 422, 'LIST_NAME_REQUIRED', 'Ingresa un nombre para la base de contactos.');

  const allowedSources = [
    'EXCEL_CSV',
    'KUOTA_KYC_PENDING',
    'KUOTA_MERCHANTS',
    'KUOTA_PROVIDERS',
    'KUOTA_AGENTIC_LEADS',
    'KUOTA_SUNAT_RUC',
    'KUOTA_COLLECTIONS',
    'API_SYNC'
  ];
  const sourceType = allowedSources.includes(String(b.source_type || '').toUpperCase())
    ? String(b.source_type).toUpperCase()
    : 'EXCEL_CSV';
  const allowedStrat: RefreshStrategy[] = ['UPSERT_PHONE', 'UPSERT_DOC', 'APPEND', 'REPLACE_PENDING'];
  const refreshStrategy = allowedStrat.includes(String(b.refresh_strategy || '').toUpperCase() as RefreshStrategy)
    ? (String(b.refresh_strategy).toUpperCase() as RefreshStrategy)
    : 'UPSERT_PHONE';

  const id = randomId('lst', 8);
  const ts = nowIso();
  await db.run(
    `INSERT INTO cx_contact_lists (id, name, description, source_type, refresh_strategy, created_by, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
    id,
    name,
    cleanStr(b.description, 300) || null,
    sourceType,
    refreshStrategy,
    actor(req),
    ts,
    ts
  );
  await audit({ actorType: 'ADMIN', actorId: actor(req), action: 'CX_LIST_CREATED', target: id, result: 'OK', ip: clientIp(req) });
  const created = await db.get<any>('SELECT * FROM cx_contact_lists WHERE id = ?', id);
  broadcastCallingEvent('list_refreshed', { list: created });
  res.status(201).json(created);
});

callingRouter.delete('/lists/:id', async (req, res) => {
  const used = await db.get<{ cnt: number }>('SELECT COUNT(*) AS cnt FROM cx_campaigns WHERE list_id = ?', req.params.id);
  if (Number(used?.cnt ?? 0) > 0) {
    return fail(res, 409, 'LIST_IN_USE', 'No puedes eliminar una base asociada a campañas activas o guardadas.');
  }
  const r = await db.run('DELETE FROM cx_contact_lists WHERE id = ?', req.params.id);
  if (!r.changes) return fail(res, 404, 'LIST_NOT_FOUND', 'Base de contactos no encontrada.');
  await audit({ actorType: 'ADMIN', actorId: actor(req), action: 'CX_LIST_DELETED', target: req.params.id, result: 'OK', ip: clientIp(req) });
  res.json({ ok: true });
});

callingRouter.get('/lists/:id/imports', async (req, res) => {
  const rows = await db.all<any>(
    'SELECT * FROM cx_list_imports WHERE list_id = ? ORDER BY created_at DESC LIMIT 30',
    req.params.id
  );
  res.json({ data: rows });
});

/**
 * Importación y refresco de archivos Excel (.xlsx) o CSV.
 * Con `preview_only: true` devuelve encabezados, mapeo automático y vista previa sin guardar aún.
 */
callingRouter.post('/lists/:id/import', async (req, res) => {
  const list = await db.get<any>('SELECT * FROM cx_contact_lists WHERE id = ?', req.params.id);
  if (!list) return fail(res, 404, 'LIST_NOT_FOUND', 'Base de contactos no encontrada.');

  const b = (req.body ?? {}) as Record<string, any>;
  try {
    const parsed = parseSpreadsheetInput({
      fileName: cleanStr(b.file_name, 140) || 'clientes.csv',
      contentBase64: typeof b.file_base64 === 'string' ? b.file_base64 : undefined,
      csvText: typeof b.csv_text === 'string' ? b.csv_text : undefined
    });
    if (parsed.headers.length === 0 || parsed.rows.length === 0) {
      return fail(res, 422, 'EMPTY_SPREADSHEET', 'El archivo no contiene filas de contactos.');
    }
    const autoMap = autoMapColumns(parsed.headers);
    const mapping: ColumnMapping = b.column_mapping && typeof b.column_mapping === 'object' ? { ...autoMap, ...b.column_mapping } : autoMap;

    if (b.preview_only === true) {
      const sample = parsed.rows.slice(0, 15);
      const mappedPreview = mapRowsToContacts(sample, mapping).map((c) => {
        const p = normalizePeruPhone(c.phone_raw);
        return { ...c, phone_e164: p.e164, phone_valid: p.valid };
      });
      return res.json({
        preview: true,
        format: parsed.format,
        sheet_name: parsed.sheetName,
        total_rows: parsed.rows.length,
        headers: parsed.headers,
        column_mapping: mapping,
        sample_rows: mappedPreview
      });
    }

    if (!mapping.phone_raw) {
      return fail(res, 422, 'PHONE_COLUMN_REQUIRED', 'Mapea cuál columna contiene el teléfono/celular del cliente.');
    }

    const allowedStrat: RefreshStrategy[] = ['UPSERT_PHONE', 'UPSERT_DOC', 'APPEND', 'REPLACE_PENDING'];
    const strategy = allowedStrat.includes(String(b.strategy || '').toUpperCase() as RefreshStrategy)
      ? (String(b.strategy).toUpperCase() as RefreshStrategy)
      : (list.refresh_strategy as RefreshStrategy);

    const contacts = mapRowsToContacts(parsed.rows, mapping);
    const result = await upsertContactsBatch({
      listId: list.id,
      contacts,
      fileName: cleanStr(b.file_name, 140) || `import.${parsed.format.toLowerCase()}`,
      format: parsed.format,
      strategy,
      columnMapping: mapping,
      importedBy: actor(req),
      maxAttempts: Number(b.max_attempts) || 5
    });

    await audit({
      actorType: 'ADMIN',
      actorId: actor(req),
      action: 'CX_LIST_IMPORTED',
      target: list.id,
      result: 'OK',
      ip: clientIp(req),
      details: { rows_total: result.rows_total, inserted: result.rows_inserted, updated: result.rows_updated }
    });
    broadcastCallingEvent('list_refreshed', { list_id: list.id, result });
    res.json(result);
  } catch (e: any) {
    return fail(res, 422, 'IMPORT_PARSE_FAILED', e instanceof Error ? e.message : 'No se pudo leer el archivo Excel/CSV.');
  }
});

/** Sincroniza / refresca contactos directamente desde las tablas reales de Kuota PostgreSQL. */
callingRouter.post('/lists/:id/sync-kuota', async (req, res) => {
  const list = await db.get<any>('SELECT * FROM cx_contact_lists WHERE id = ?', req.params.id);
  if (!list) return fail(res, 404, 'LIST_NOT_FOUND', 'Base de contactos no encontrada.');

  const b = (req.body ?? {}) as Record<string, any>;
  const validSources: KuotaSyncSource[] = [
    'KUOTA_KYC_PENDING',
    'KUOTA_MERCHANTS',
    'KUOTA_PROVIDERS',
    'KUOTA_AGENTIC_LEADS',
    'KUOTA_SUNAT_RUC',
    'KUOTA_COLLECTIONS'
  ];
  const rawSource = String(b.source || list.source_type || '').toUpperCase() as KuotaSyncSource;
  if (!validSources.includes(rawSource)) {
    return fail(res, 422, 'INVALID_SYNC_SOURCE', `Fuente Kuota inválida. Usa: ${validSources.join(', ')}.`);
  }
  const strategy = (['UPSERT_PHONE', 'UPSERT_DOC', 'APPEND', 'REPLACE_PENDING'].includes(String(b.strategy || '').toUpperCase())
    ? String(b.strategy).toUpperCase()
    : list.refresh_strategy) as RefreshStrategy;

  const result = await syncListFromKuotaDb({
    listId: list.id,
    source: rawSource,
    strategy,
    importedBy: actor(req),
    limit: Number(b.limit) || 500
  });
  await audit({
    actorType: 'ADMIN',
    actorId: actor(req),
    action: 'CX_LIST_SYNCED_KUOTA',
    target: list.id,
    result: 'OK',
    ip: clientIp(req),
    details: { source: rawSource, inserted: result.rows_inserted, updated: result.rows_updated }
  });
  broadcastCallingEvent('list_refreshed', { list_id: list.id, source: rawSource, result });
  res.json(result);
});

callingRouter.get('/lists/:id/export', async (req, res) => {
  const list = await db.get<any>('SELECT * FROM cx_contact_lists WHERE id = ?', req.params.id);
  if (!list) return fail(res, 404, 'LIST_NOT_FOUND', 'Base de contactos no encontrada.');
  const rows = await db.all<any>(
    'SELECT * FROM cx_contacts WHERE list_id = ? ORDER BY priority DESC, created_at DESC LIMIT 10000',
    list.id
  );
  const headers = [
    'id',
    'nombre_completo',
    'negocio',
    'celular_e164',
    'ruc',
    'dni',
    'ciudad',
    'distrito',
    'segmento',
    'estado_kyc',
    'deuda_soles',
    'prioridad',
    'estado_calling',
    'intentos',
    'ultima_tipificacion',
    'ultimo_intento'
  ];
  const data = rows.map((r) => [
    r.id,
    r.full_name,
    r.business_name || '',
    r.phone_e164,
    r.ruc || '',
    r.dni || '',
    r.city || '',
    r.district || '',
    r.segment || '',
    r.kyc_status || '',
    Number(r.debt_cents ?? 0) / 100,
    r.priority,
    r.status,
    r.attempts,
    r.last_disposition || '',
    r.last_attempt_at || ''
  ]);
  const fmt = String(req.query.format || 'xlsx').toLowerCase();
  const slug = String(list.name).toLowerCase().replace(/[^a-z0-9]+/g, '_').slice(0, 40) || 'kuota_cx';
  if (fmt === 'csv') {
    const buf = buildCsvBuffer(headers, data);
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="${slug}.csv"`);
    return res.send(buf);
  }
  const buf = buildXlsxBuffer(list.name, headers, data);
  res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
  res.setHeader('Content-Disposition', `attachment; filename="${slug}.xlsx"`);
  res.send(buf);
});

// ------------------------------------------------------------------ Contactos & DNC Indecopi
callingRouter.get('/contacts', async (req, res) => {
  const listId = typeof req.query.list_id === 'string' ? req.query.list_id.trim() : '';
  const status = typeof req.query.status === 'string' ? req.query.status.trim().toUpperCase() : '';
  const q = typeof req.query.q === 'string' ? req.query.q.trim() : '';
  const limit = Math.min(200, Math.max(1, Number(req.query.limit) || 80));

  const conds: string[] = [];
  const params: unknown[] = [];
  if (listId) { conds.push('list_id = ?'); params.push(listId); }
  if (status) { conds.push('status = ?'); params.push(status); }
  if (q) {
    const like = `%${q}%`;
    conds.push('(full_name ILIKE ? OR COALESCE(business_name, \'\') ILIKE ? OR phone_e164 ILIKE ? OR COALESCE(ruc, \'\') ILIKE ?)');
    params.push(like, like, like, like);
  }
  const where = conds.length ? `WHERE ${conds.join(' AND ')}` : '';
  params.push(limit);

  const rows = await db.all<any>(
    `SELECT * FROM cx_contacts ${where} ORDER BY priority DESC, updated_at DESC LIMIT ?`,
    ...params
  );
  const stats = await loadHistoricalOutcomeStats();
  const enriched = rows
    .map((r) => {
      const s = scoreLeadConversion(r, stats);
      return {
        ...r,
        conversion_prob_pct: s.conversion_prob_pct,
        conversion_tier: s.tier,
        routing_reasons: s.reasons,
        recommended_channel: s.recommended_channel
      };
    })
    .sort((a, b) => b.conversion_prob_pct - a.conversion_prob_pct);
  res.json({ data: enriched });
});

callingRouter.post('/contacts', async (req, res) => {
  const b = (req.body ?? {}) as Record<string, any>;
  const listId = cleanStr(b.list_id, 60);
  const list = await db.get<any>('SELECT id FROM cx_contact_lists WHERE id = ?', listId);
  if (!list) return fail(res, 404, 'LIST_NOT_FOUND', 'Base de contactos no encontrada.');

  const result = await upsertContactsBatch({
    listId,
    contacts: [
      {
        full_name: cleanStr(b.full_name, 120) || 'Cliente Kuota',
        business_name: cleanStr(b.business_name, 120) || null,
        phone_raw: cleanStr(b.phone_raw || b.phone, 40),
        ruc: cleanStr(b.ruc, 20) || null,
        dni: cleanStr(b.dni, 20) || null,
        email: cleanStr(b.email, 120) || null,
        city: cleanStr(b.city, 60) || 'Lima',
        district: cleanStr(b.district, 60) || null,
        segment: cleanStr(b.segment, 60) || 'GENERAL',
        kyc_status: cleanStr(b.kyc_status, 40) || null,
        debt_cents: Math.max(0, Math.round(Number(b.debt_cents ?? 0))),
        priority: Number(b.priority) || 60
      }
    ],
    fileName: 'manual-entry',
    format: 'JSON',
    strategy: 'UPSERT_PHONE',
    importedBy: actor(req)
  });
  if (result.rows_invalid > 0) return fail(res, 422, 'PHONE_INVALID', 'Teléfono inválido. Usa formato peruano (9 dígitos o +51).');
  res.status(201).json(result);
});

callingRouter.delete('/contacts/:id', async (req, res) => {
  const row = await db.get<{ list_id: string }>('SELECT list_id FROM cx_contacts WHERE id = ?', req.params.id);
  if (!row) return fail(res, 404, 'CONTACT_NOT_FOUND', 'Contacto no encontrado.');
  await db.run('DELETE FROM cx_contacts WHERE id = ?', req.params.id);
  await refreshListCounters(row.list_id);
  res.json({ ok: true });
});

callingRouter.get('/dnc', async (_req, res) => {
  const rows = await db.all<any>('SELECT * FROM cx_dnc_numbers ORDER BY created_at DESC LIMIT 500');
  res.json({ data: rows });
});

callingRouter.post('/dnc', async (req, res) => {
  const b = (req.body ?? {}) as Record<string, any>;
  const norm = normalizePeruPhone(String(b.phone || b.phone_e164 || ''));
  if (!norm.valid) return fail(res, 422, 'PHONE_INVALID', 'Teléfono inválido para registrar en DNC.');
  const ts = nowIso();
  const reason = cleanStr(b.reason, 200) || 'Solicitud del cliente (Indecopi)';
  await db.run(
    `INSERT INTO cx_dnc_numbers (phone_e164, reason, source, added_by, expires_at, created_at)
     VALUES (?, ?, ?, ?, ?, ?)
     ON CONFLICT (phone_e164) DO UPDATE SET reason = excluded.reason, added_by = excluded.added_by`,
    norm.e164,
    reason,
    cleanStr(b.source, 40) || 'MANUAL',
    actor(req),
    b.expires_at ? cleanStr(b.expires_at, 40) : null,
    ts
  );
  await db.run("UPDATE cx_contacts SET status = 'DNC', updated_at = ? WHERE phone_e164 = ?", ts, norm.e164);
  await audit({ actorType: 'ADMIN', actorId: actor(req), action: 'CX_DNC_ADDED', target: norm.e164, result: 'OK', ip: clientIp(req) });
  broadcastCallingEvent('dnc_updated', { phone_e164: norm.e164, action: 'ADD' });
  res.status(201).json({ phone_e164: norm.e164, reason, created_at: ts });
});

callingRouter.delete('/dnc/:phone', async (req, res) => {
  const norm = normalizePeruPhone(decodeURIComponent(req.params.phone));
  const target = norm.valid ? norm.e164 : decodeURIComponent(req.params.phone);
  await db.run('DELETE FROM cx_dnc_numbers WHERE phone_e164 = ?', target);
  await audit({ actorType: 'ADMIN', actorId: actor(req), action: 'CX_DNC_REMOVED', target, result: 'OK', ip: clientIp(req) });
  broadcastCallingEvent('dnc_updated', { phone_e164: target, action: 'REMOVE' });
  res.json({ ok: true });
});

// ------------------------------------------------------------------ Colas ACD, Guiones y Agentes
callingRouter.get('/queues', async (_req, res) => {
  await ensureCallingBootstrap();
  res.json({ data: await db.all<any>('SELECT * FROM cx_queues ORDER BY name ASC') });
});

callingRouter.post('/queues', async (req, res) => {
  const b = (req.body ?? {}) as Record<string, any>;
  const name = cleanStr(b.name, 100);
  if (name.length < 2) return fail(res, 422, 'QUEUE_NAME_REQUIRED', 'Ingresa un nombre para la cola ACD.');
  const id = randomId('que', 8);
  const ts = nowIso();
  await db.run(
    `INSERT INTO cx_queues (id, name, skill_tag, sla_target_sec, timezone, allowed_days_json, window_start, window_end, wrap_up_sec, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    id,
    name,
    cleanStr(b.skill_tag, 40).toUpperCase() || 'VENTAS_KUOTA',
    Math.min(300, Math.max(5, Number(b.sla_target_sec) || 20)),
    cleanStr(b.timezone, 40) || 'America/Lima',
    JSON.stringify(Array.isArray(b.allowed_days) ? b.allowed_days : [1, 2, 3, 4, 5, 6]),
    cleanStr(b.window_start, 10) || '08:00',
    cleanStr(b.window_end, 10) || '20:00',
    Math.min(300, Math.max(5, Number(b.wrap_up_sec) || 30)),
    ts,
    ts
  );
  res.status(201).json(await db.get<any>('SELECT * FROM cx_queues WHERE id = ?', id));
});

callingRouter.get('/scripts', async (_req, res) => {
  await ensureCallingBootstrap();
  res.json({ data: await db.all<any>('SELECT * FROM cx_scripts ORDER BY updated_at DESC') });
});

callingRouter.post('/scripts', async (req, res) => {
  const b = (req.body ?? {}) as Record<string, any>;
  const name = cleanStr(b.name, 120);
  const greeting = cleanStr(b.greeting, 500);
  const bodyMd = String(b.body_markdown || '').replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, '').trim().slice(0, 6000);
  if (name.length < 2 || !greeting || !bodyMd) {
    return fail(res, 422, 'SCRIPT_INVALID', 'Completa nombre, saludo inicial y cuerpo del guion.');
  }
  const id = randomId('scr', 8);
  const ts = nowIso();
  await db.run(
    `INSERT INTO cx_scripts (id, name, category, greeting, body_markdown, objections_json, checklist_json, whatsapp_template, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    id,
    name,
    cleanStr(b.category, 40).toUpperCase() || 'SALES',
    greeting,
    bodyMd,
    JSON.stringify(Array.isArray(b.objections) ? b.objections : []),
    JSON.stringify(Array.isArray(b.checklist) ? b.checklist : []),
    cleanStr(b.whatsapp_template, 1000) || null,
    ts,
    ts
  );
  res.status(201).json(await db.get<any>('SELECT * FROM cx_scripts WHERE id = ?', id));
});

callingRouter.get('/agents', async (_req, res) => {
  await ensureCallingBootstrap();
  const rows = await db.all<any>('SELECT * FROM cx_agents ORDER BY role DESC, display_name ASC');
  res.json({ data: rows.map(({ pin_hash, ...rest }: any) => ({ ...rest, has_pin: Boolean(pin_hash) })) });
});

function hashAgentPin(agentId: string, pin: string): string {
  return crypto.scryptSync(pin, `${secrets.pinPepper}:cx:${agentId}`, 32).toString('hex');
}

function signAgentSession(agent: { id: string; agent_code: string; role: string; can_export?: number }): string {
  const payload = Buffer.from(
    JSON.stringify({
      sub: agent.id,
      code: agent.agent_code,
      role: agent.role,
      can_export: Boolean(agent.can_export || agent.role !== 'AGENT'),
      exp: Math.floor(Date.now() / 1000) + 12 * 3600
    })
  ).toString('base64url');
  const sig = crypto.createHmac('sha256', secrets.sessionSecret).update(payload).digest('base64url');
  return `${payload}.${sig}`;
}

callingRouter.post('/auth/agent-login', async (req, res) => {
  await ensureCallingBootstrap();
  const b = (req.body ?? {}) as Record<string, any>;
  const code = cleanStr(b.agent_code, 30).toUpperCase();
  const pin = String(b.pin || '').trim();
  const agent = await db.get<any>('SELECT * FROM cx_agents WHERE UPPER(agent_code) = ? OR id = ?', code, cleanStr(b.agent_id, 60));
  if (!agent) return fail(res, 404, 'AGENT_NOT_FOUND', 'Asesor no encontrado.');
  if (agent.pin_hash) {
    if (!/^\d{4,6}$/.test(pin) || !safeEqual(hashAgentPin(agent.id, pin), agent.pin_hash)) {
      return fail(res, 401, 'INVALID_PIN', 'PIN incorrecto para este asesor.');
    }
  }
  const token = signAgentSession(agent);
  res.json({
    agent: {
      id: agent.id,
      agent_code: agent.agent_code,
      display_name: agent.display_name,
      role: agent.role,
      sip_extension: agent.sip_extension,
      can_export: Boolean(agent.can_export || agent.role !== 'AGENT'),
      has_pin: Boolean(agent.pin_hash)
    },
    session_token: token
  });
});

callingRouter.patch('/agents/:id/access', async (req, res) => {
  const agent = await db.get<any>('SELECT * FROM cx_agents WHERE id = ?', req.params.id);
  if (!agent) return fail(res, 404, 'AGENT_NOT_FOUND', 'Agente no encontrado.');
  const b = (req.body ?? {}) as Record<string, any>;
  let nextPinHash: string | null = agent.pin_hash ?? null;
  if (b.pin === '' || b.clear_pin === true) {
    nextPinHash = null;
  } else if (typeof b.pin === 'string' && b.pin.trim()) {
    const cleanPin = b.pin.trim();
    if (!/^\d{4,6}$/.test(cleanPin)) return fail(res, 422, 'INVALID_PIN_FORMAT', 'El PIN debe tener entre 4 y 6 dígitos.');
    nextPinHash = hashAgentPin(agent.id, cleanPin);
  }
  const nextRole = ['AGENT', 'SUPERVISOR', 'ADMIN'].includes(String(b.role || '').toUpperCase())
    ? String(b.role).toUpperCase()
    : agent.role;
  const nextCanExport = typeof b.can_export === 'boolean' ? (b.can_export ? 1 : 0) : (nextRole !== 'AGENT' ? 1 : Number(agent.can_export ?? 0));
  await db.run(
    'UPDATE cx_agents SET role = ?, pin_hash = ?, can_export = ?, updated_at = ? WHERE id = ?',
    nextRole,
    nextPinHash,
    nextCanExport,
    nowIso(),
    agent.id
  );
  const updated = await db.get<any>('SELECT * FROM cx_agents WHERE id = ?', agent.id);
  const { pin_hash, ...safe } = updated;
  res.json({ ...safe, has_pin: Boolean(pin_hash) });
});

callingRouter.post('/agents', async (req, res) => {
  const b = (req.body ?? {}) as Record<string, any>;
  const displayName = cleanStr(b.display_name, 80);
  const agentCode = cleanStr(b.agent_code, 30).toUpperCase() || `AGT-${Math.floor(100 + Math.random() * 899)}`;
  const sipExt = cleanStr(b.sip_extension, 16) || String(1000 + Math.floor(Math.random() * 8999));
  const role = ['AGENT', 'SUPERVISOR', 'ADMIN'].includes(String(b.role || '').toUpperCase())
    ? String(b.role).toUpperCase()
    : 'AGENT';
  if (displayName.length < 2) return fail(res, 422, 'AGENT_NAME_REQUIRED', 'Ingresa el nombre del agente.');

  const id = randomId('agt', 8);
  const ts = nowIso();
  await db.run(
    `INSERT INTO cx_agents (id, agent_code, display_name, role, sip_extension, skills_json, queue_ids_json, status, last_state_change_at, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, 'AVAILABLE', ?, ?, ?)`,
    id,
    agentCode,
    displayName,
    role,
    sipExt,
    JSON.stringify(Array.isArray(b.skills) ? b.skills : ['VENTAS_KUOTA', 'KYC_ACTIVATION']),
    JSON.stringify(Array.isArray(b.queue_ids) ? b.queue_ids : ['que_kuota_ventas']),
    ts,
    ts,
    ts
  );
  const agent = await db.get<any>('SELECT * FROM cx_agents WHERE id = ?', id);
  broadcastCallingEvent('agent_status', { agent_id: id, status: agent.status });
  res.status(201).json(agent);
});

callingRouter.patch('/agents/:id/status', async (req, res) => {
  const status = String(req.body?.status || '').toUpperCase();
  if (!['OFFLINE', 'AVAILABLE', 'ON_CALL', 'WRAP_UP', 'BREAK', 'AWAY'].includes(status)) {
    return fail(res, 422, 'AGENT_STATUS_INVALID', 'Estado de agente inválido.');
  }
  const ts = nowIso();
  const r = await db.run(
    `UPDATE cx_agents
     SET status = ?, current_call_id = CASE WHEN ? IN ('AVAILABLE','OFFLINE','BREAK','AWAY') THEN NULL ELSE current_call_id END,
         last_state_change_at = ?, last_heartbeat_at = ?, updated_at = ?
     WHERE id = ?`,
    status,
    status,
    ts,
    ts,
    ts,
    req.params.id
  );
  if (!r.changes) return fail(res, 404, 'AGENT_NOT_FOUND', 'Agente no encontrado.');
  const updated = await db.get<any>('SELECT * FROM cx_agents WHERE id = ?', req.params.id);
  broadcastCallingEvent('agent_status', { agent_id: updated.id, status: updated.status, current_call_id: updated.current_call_id });
  res.json(updated);
});

callingRouter.get('/agents/:id/webrtc-credentials', async (req, res) => {
  const agent = await db.get<any>('SELECT * FROM cx_agents WHERE id = ?', req.params.id);
  if (!agent) return fail(res, 404, 'AGENT_NOT_FOUND', 'Agente no encontrado.');
  const cfg = getTelephonyConfig();
  const extClean = String(agent.sip_extension || '1001').replace(/\W/g, '');
  const envPass = process.env[`ASTERISK_EXT_${extClean}_PASSWORD`] || process.env.ASTERISK_WEBRTC_EXT_PASSWORD || '';
  const sipPassword = envPass || (!config.isProd ? `kuota_ext_${extClean}_cambia` : null);
  const livekitToken = cfg.livekit.configured
    ? signLiveKitJwt({
        apiKey: cfg.livekit.apiKey,
        apiSecret: cfg.livekit.apiSecret,
        identity: `agent-${agent.sip_extension}`,
        name: agent.display_name,
        roomName: `agent-desk-${agent.sip_extension}`,
        ttlSec: 3600
      })
    : null;
  res.json({
    agent_id: agent.id,
    display_name: agent.display_name,
    sip_extension: agent.sip_extension,
    sip_domain: cfg.asterisk.sipDomain,
    sip_uri: `sip:${agent.sip_extension}@${cfg.asterisk.sipDomain}`,
    sip_password: sipPassword,
    ws_url: cfg.asterisk.wsUrl || null,
    wss_url: cfg.asterisk.wssUrl || null,
    livekit_ws_url: cfg.livekit.configured ? cfg.livekit.wsUrl : null,
    livekit_token: livekitToken,
    livekit_sip_ready: Boolean(cfg.livekit.configured && cfg.livekit.sipTrunkId),
    provider: cfg.activeProvider
  });
});

callingRouter.get('/telephony/livekit/trunks', async (_req, res) => {
  try {
    res.json(await listLiveKitOutboundTrunks());
  } catch (e: any) {
    return fail(res, e?.status || 502, e?.code || 'LIVEKIT_TRUNK_ERROR', e?.message || 'Error listando troncales LiveKit.');
  }
});

callingRouter.post('/telephony/livekit/trunks', async (req, res) => {
  const b = (req.body ?? {}) as Record<string, any>;
  const name = cleanStr(b.name, 80) || 'Kuota Zadarma SIP Trunk';
  const address = cleanStr(b.address, 120);
  const authUsername = cleanStr(b.auth_username, 80);
  const authPassword = String(b.auth_password || '').trim();
  const numbers = Array.isArray(b.numbers) ? b.numbers.map((n: unknown) => cleanStr(n, 30)).filter(Boolean) : [];
  if (!address || !authUsername || !authPassword || numbers.length === 0) {
    return fail(res, 422, 'INVALID_TRUNK_PARAMS', 'Requiere address, auth_username, auth_password y numbers[].');
  }
  try {
    const out = await createLiveKitOutboundTrunk({
      name,
      address,
      numbers,
      authUsername,
      authPassword,
      transport: b.transport
    });
    res.status(201).json(out);
  } catch (e: any) {
    return fail(res, e?.status || 502, e?.code || 'LIVEKIT_TRUNK_CREATE_ERROR', e?.message || 'No se pudo crear troncal SIP en LiveKit.');
  }
});

callingRouter.get('/telephony/livekit/inbound', async (_req, res) => {
  try {
    const [trunks, rules] = await Promise.all([listLiveKitInboundTrunks(), listLiveKitDispatchRules()]);
    res.json({ inbound_trunks: trunks.items || [], dispatch_rules: rules.items || [] });
  } catch (e: any) {
    return fail(res, e?.status || 502, e?.code || 'LIVEKIT_INBOUND_ERROR', e?.message || 'Error consultando inbound LiveKit.');
  }
});

callingRouter.post('/telephony/livekit/inbound', async (req, res) => {
  const b = (req.body ?? {}) as Record<string, any>;
  const numbers = Array.isArray(b.numbers) && b.numbers.length
    ? b.numbers.map((n: unknown) => cleanStr(n, 30)).filter(Boolean)
    : [process.env.KUOTA_CX_CALLER_ID || '+51993643445'];
  try {
    const trunk = await createLiveKitInboundTrunk({
      name: cleanStr(b.name, 80) || 'Kuota Zadarma Inbound',
      numbers,
      allowedAddresses: Array.isArray(b.allowed_addresses) ? b.allowed_addresses : undefined
    });
    const rule = await createLiveKitDispatchRule({
      name: cleanStr(b.rule_name, 80) || 'Kuota Inbound Individual Rooms',
      trunkIds: trunk.sip_trunk_id ? [trunk.sip_trunk_id] : [],
      roomPrefix: cleanStr(b.room_prefix, 30) || 'inbound-'
    });
    res.status(201).json({ inbound_trunk: trunk, dispatch_rule: rule });
  } catch (e: any) {
    return fail(res, e?.status || 502, e?.code || 'LIVEKIT_INBOUND_CREATE_ERROR', e?.message || 'No se pudo crear inbound LiveKit.');
  }
});

// ------------------------------------------------------------------ Campañas & Marcador Predictivo
callingRouter.get('/campaigns', async (_req, res) => {
  await ensureCallingBootstrap();
  const wb = await getWallboardMetrics();
  res.json({ data: wb.campaigns });
});

callingRouter.post('/campaigns', async (req, res) => {
  await ensureCallingBootstrap();
  const b = (req.body ?? {}) as Record<string, any>;
  const name = cleanStr(b.name, 120);
  const listId = cleanStr(b.list_id, 60);
  const queueId = cleanStr(b.queue_id, 60) || 'que_kuota_ventas';
  if (name.length < 2) return fail(res, 422, 'CAMPAIGN_NAME_REQUIRED', 'Ingresa un nombre para la campaña.');
  const list = await db.get<{ id: string }>('SELECT id FROM cx_contact_lists WHERE id = ?', listId);
  if (!list) return fail(res, 404, 'LIST_NOT_FOUND', 'Selecciona una base de contactos válida.');

  const useCase = ['SALES_ACQUISITION', 'KYC_ACTIVATION', 'PROVIDER_OUTREACH', 'COLLECTIONS', 'RETENTION'].includes(
    String(b.use_case || '').toUpperCase()
  )
    ? String(b.use_case).toUpperCase()
    : 'SALES_ACQUISITION';
  const dialingMode = ['PREVIEW', 'PROGRESSIVE', 'POWER', 'PREDICTIVE'].includes(String(b.dialing_mode || '').toUpperCase())
    ? String(b.dialing_mode).toUpperCase()
    : 'PREDICTIVE';

  const id = randomId('cmp', 8);
  const ts = nowIso();
  await db.run(
    `INSERT INTO cx_campaigns (
       id, name, description, use_case, dialing_mode, status, list_id, queue_id, script_id,
       caller_id, trunk_name, max_attempts, retry_delay_min, pacing_ratio, target_abandon_pct,
       amd_enabled, recording_enabled, respect_calling_hours, auto_whatsapp_on_no_answer, created_at, updated_at
     ) VALUES (?, ?, ?, ?, ?, 'DRAFT', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    id,
    name,
    cleanStr(b.description, 300) || null,
    useCase,
    dialingMode,
    listId,
    queueId,
    b.script_id ? cleanStr(b.script_id, 60) : 'scr_ventas_kyc',
    cleanStr(b.caller_id, 30) || process.env.KUOTA_CX_CALLER_ID || '+5117000000',
    cleanStr(b.trunk_name, 60) || getTelephonyConfig().asterisk.defaultTrunk,
    Math.min(15, Math.max(1, Number(b.max_attempts) || 5)),
    Math.min(1440, Math.max(5, Number(b.retry_delay_min) || 60)),
    Math.min(5, Math.max(1, Number(b.pacing_ratio) || 1.8)),
    Math.min(10, Math.max(0.5, Number(b.target_abandon_pct) || 3.0)),
    b.amd_enabled === false ? 0 : 1,
    b.recording_enabled === false ? 0 : 1,
    b.respect_calling_hours === false ? 0 : 1,
    b.auto_whatsapp_on_no_answer === true ? 1 : 0,
    ts,
    ts
  );
  await audit({ actorType: 'ADMIN', actorId: actor(req), action: 'CX_CAMPAIGN_CREATED', target: id, result: 'OK', ip: clientIp(req) });
  const created = await db.get<any>('SELECT * FROM cx_campaigns WHERE id = ?', id);
  broadcastCallingEvent('campaign_updated', { campaign: created });
  res.status(201).json(created);
});

callingRouter.post('/campaigns/:id/start', async (req, res) => {
  const ts = nowIso();
  const r = await db.run(
    "UPDATE cx_campaigns SET status = 'RUNNING', started_at = COALESCE(started_at, ?), updated_at = ? WHERE id = ?",
    ts,
    ts,
    req.params.id
  );
  if (!r.changes) return fail(res, 404, 'CAMPAIGN_NOT_FOUND', 'Campaña no encontrada.');
  const updated = await db.get<any>('SELECT * FROM cx_campaigns WHERE id = ?', req.params.id);
  await audit({ actorType: 'ADMIN', actorId: actor(req), action: 'CX_CAMPAIGN_STARTED', target: req.params.id, result: 'OK', ip: clientIp(req) });
  broadcastCallingEvent('campaign_updated', { campaign: updated });
  const tick = updated.dialing_mode !== 'PREVIEW'
    ? await runCampaignDialerTick(updated.id, { actor: actor(req), bypassCallingHours: req.body?.bypass_calling_hours === true })
    : null;
  res.json({ campaign: updated, initial_tick: tick });
});

callingRouter.post('/campaigns/:id/pause', async (req, res) => {
  const ts = nowIso();
  const r = await db.run("UPDATE cx_campaigns SET status = 'PAUSED', paused_at = ?, updated_at = ? WHERE id = ?", ts, ts, req.params.id);
  if (!r.changes) return fail(res, 404, 'CAMPAIGN_NOT_FOUND', 'Campaña no encontrada.');
  const updated = await db.get<any>('SELECT * FROM cx_campaigns WHERE id = ?', req.params.id);
  await audit({ actorType: 'ADMIN', actorId: actor(req), action: 'CX_CAMPAIGN_PAUSED', target: req.params.id, result: 'OK', ip: clientIp(req) });
  broadcastCallingEvent('campaign_updated', { campaign: updated });
  res.json(updated);
});

callingRouter.get('/campaigns/:id/pacing', async (req, res) => {
  try {
    res.json(await evaluateCampaignPacing(req.params.id));
  } catch (e: any) {
    return fail(res, e?.status || 404, e?.code || 'CAMPAIGN_NOT_FOUND', e?.message || 'Campaña no encontrada.');
  }
});

callingRouter.post('/campaigns/:id/tick', async (req, res) => {
  try {
    const out = await runCampaignDialerTick(req.params.id, {
      actor: actor(req),
      bypassCallingHours: req.body?.bypass_calling_hours === true
    });
    res.json(out);
  } catch (e: any) {
    return fail(res, e?.status || 400, e?.code || 'TICK_ERROR', e?.message || 'Error ejecutando ciclo del marcador.');
  }
});

// ------------------------------------------------------------------ Llamadas, Softphone, Supervisión & Omnicanalidad
callingRouter.post('/calls/next', async (req, res) => {
  const b = (req.body ?? {}) as Record<string, any>;
  try {
    const out = await pullNextContactForAgent({
      campaignId: cleanStr(b.campaign_id, 60),
      agentId: cleanStr(b.agent_id, 60),
      autoDial: b.auto_dial === true,
      mediaMode: b.media_mode === 'BROWSER_WEBRTC' ? 'BROWSER_WEBRTC' : 'SERVER_GATEWAY',
      bypassCallingHours: b.bypass_calling_hours === true,
      actor: actor(req)
    });
    res.json(out);
  } catch (e: any) {
    return fail(res, e?.status || 400, e?.code || 'PULL_NEXT_ERROR', e?.message || 'No se pudo obtener el siguiente contacto.');
  }
});

callingRouter.post('/calls/dial', async (req, res) => {
  const b = (req.body ?? {}) as Record<string, any>;
  let toNumber = '';
  if (b.to_number) {
    const rawNum = String(b.to_number).trim();
    if (/^(4444|00000|\*43|10\d\d)$/.test(rawNum)) {
      toNumber = rawNum;
    } else {
      const norm = normalizePeruPhone(rawNum);
      if (!norm.valid) return fail(res, 422, 'PHONE_INVALID', 'Número telefónico inválido.');
      toNumber = norm.e164;
    }
  }
  try {
    const out = await dialContact({
      contactId: b.contact_id ? cleanStr(b.contact_id, 60) : null,
      toNumber,
      campaignId: b.campaign_id ? cleanStr(b.campaign_id, 60) : null,
      agentId: b.agent_id ? cleanStr(b.agent_id, 60) : null,
      queueId: b.queue_id ? cleanStr(b.queue_id, 60) : null,
      dialingMode: b.dialing_mode,
      mediaMode: b.media_mode === 'BROWSER_WEBRTC' ? 'BROWSER_WEBRTC' : 'SERVER_GATEWAY',
      bypassCallingHours: b.bypass_calling_hours === true,
      actor: actor(req)
    });
    // Si tiene guion, renderizarlo listo para el escritorio del agente
    let renderedScript: any = null;
    if (out.call?.campaign_id) {
      const camp = await db.get<any>('SELECT script_id FROM cx_campaigns WHERE id = ?', out.call.campaign_id);
      if (camp?.script_id) {
        const scr = await db.get<any>('SELECT * FROM cx_scripts WHERE id = ?', camp.script_id);
        const agt = out.call.agent_id ? await db.get<any>('SELECT display_name FROM cx_agents WHERE id = ?', out.call.agent_id) : null;
        if (scr) {
          renderedScript = {
            ...scr,
            greeting_rendered: renderDynamicScript(scr.greeting, { contact: out.contact, agentName: agt?.display_name }),
            body_rendered: renderDynamicScript(scr.body_markdown, { contact: out.contact, agentName: agt?.display_name }),
            whatsapp_rendered: renderDynamicScript(scr.whatsapp_template || '', { contact: out.contact, agentName: agt?.display_name }),
            objections: JSON.parse(scr.objections_json || '[]'),
            checklist: JSON.parse(scr.checklist_json || '[]')
          };
        }
      }
    }
    res.status(out.blocked ? 200 : 201).json({ ...out, script: renderedScript });
  } catch (e: any) {
    return fail(res, e?.status || 400, e?.code || 'DIAL_ERROR', e?.message || 'Error al originar llamada.');
  }
});

callingRouter.post('/calls/:id/action', async (req, res) => {
  const b = (req.body ?? {}) as Record<string, any>;
  const action = String(b.action || '').toUpperCase();
  const valid = [
    'ANSWER', 'AMD_HUMAN', 'AMD_MACHINE', 'HOLD', 'RESUME', 'MUTE', 'UNMUTE',
    'DTMF', 'TRANSFER', 'HANGUP', 'NO_ANSWER', 'BUSY', 'ABANDON', 'MONITOR', 'WHISPER', 'BARGE'
  ];
  if (!valid.includes(action)) return fail(res, 422, 'INVALID_CALL_ACTION', `Acción inválida. Usa: ${valid.join(', ')}.`);
  try {
    const updated = await performCallAction({
      callId: req.params.id,
      action: action as any,
      digit: b.digit ? cleanStr(b.digit, 4) : undefined,
      target: b.target ? cleanStr(b.target, 80) : undefined,
      agentId: b.agent_id ? cleanStr(b.agent_id, 60) : undefined,
      actor: actor(req)
    });
    res.json(updated);
  } catch (e: any) {
    return fail(res, e?.status || 400, e?.code || 'CALL_ACTION_ERROR', e?.message || 'Error ejecutando acción en llamada.');
  }
});

callingRouter.post('/calls/:id/disposition', async (req, res) => {
  const b = (req.body ?? {}) as Record<string, any>;
  const code = cleanStr(b.disposition_code, 40);
  if (!code) return fail(res, 422, 'DISPOSITION_REQUIRED', 'Selecciona un código de tipificación.');
  try {
    const updated = await completeCallDisposition({
      callId: req.params.id,
      dispositionCode: code,
      notes: typeof b.notes === 'string' ? b.notes : undefined,
      callbackAt: typeof b.callback_at === 'string' && b.callback_at.trim() ? b.callback_at.trim() : null,
      addToDnc: b.add_to_dnc === true,
      actor: actor(req)
    });
    res.json(updated);
  } catch (e: any) {
    return fail(res, e?.status || 400, e?.code || 'DISPOSITION_ERROR', e?.message || 'Error guardando tipificación.');
  }
});

callingRouter.post('/calls/:id/answer-inbound', async (req, res) => {
  const agentId = cleanStr(req.body?.agent_id, 60);
  if (!agentId) return fail(res, 422, 'AGENT_ID_REQUIRED', 'Selecciona un asesor para contestar.');
  try {
    const out = await answerInboundCall({ callId: req.params.id, agentId, actor: actor(req) });
    res.json(out);
  } catch (e: any) {
    return fail(res, e?.status || 400, e?.code || 'ANSWER_INBOUND_ERROR', e?.message || 'No se pudo contestar la llamada entrante.');
  }
});

callingRouter.post('/calls/:id/supervise', async (req, res) => {
  const b = (req.body ?? {}) as Record<string, any>;
  const mode = ['MONITOR', 'WHISPER', 'BARGE'].includes(String(b.mode || '').toUpperCase())
    ? (String(b.mode).toUpperCase() as 'MONITOR' | 'WHISPER' | 'BARGE')
    : 'MONITOR';
  const supId = cleanStr(b.supervisor_agent_id || b.agent_id, 60);
  if (!supId) return fail(res, 422, 'SUPERVISOR_ID_REQUIRED', 'Falta supervisor_agent_id.');
  try {
    const out = await createSupervisorRoomToken({ callId: req.params.id, supervisorAgentId: supId, mode, actor: actor(req) });
    res.json(out);
  } catch (e: any) {
    return fail(res, e?.status || 403, e?.code || 'SUPERVISE_ERROR', e?.message || 'No se pudo iniciar supervisión en vivo.');
  }
});

callingRouter.post('/calls/:id/transcribe', async (req, res) => {
  const b = (req.body ?? {}) as Record<string, any>;
  let audioBase64 = typeof b.audio_base64 === 'string' ? b.audio_base64 : undefined;
  let mimeType = typeof b.mime_type === 'string' ? b.mime_type : undefined;
  if (!audioBase64 && !b.transcript_text) {
    const stored = await readStoredRecording(req.params.id);
    if (stored) {
      audioBase64 = stored.data.toString('base64');
      mimeType = stored.mime;
    }
  }
  try {
    const out = await runCallIntelligence({
      callId: req.params.id,
      audioBase64,
      mimeType,
      transcriptText: typeof b.transcript_text === 'string' ? b.transcript_text : undefined,
      segments: Array.isArray(b.segments) ? b.segments : undefined,
      actor: actor(req)
    });
    res.json(out);
  } catch (e: any) {
    return fail(res, e?.status || 400, e?.code || 'TRANSCRIBE_ERROR', e?.message || 'Error analizando transcripción.');
  }
});

callingRouter.post('/calls/:id/whatsapp', async (req, res) => {
  const call = await db.get<any>('SELECT * FROM cx_calls WHERE id = ?', req.params.id);
  if (!call) return fail(res, 404, 'CALL_NOT_FOUND', 'Llamada no encontrada.');
  const message = cleanStr(req.body?.message, 1500);
  if (message.length < 3) return fail(res, 422, 'MESSAGE_REQUIRED', 'Escribe el mensaje de WhatsApp.');
  const contact = call.contact_id ? await db.get<any>('SELECT kuota_merchant_id FROM cx_contacts WHERE id = ?', call.contact_id) : null;
  const result = await sendCallWhatsApp({
    callId: call.id,
    toPhone: call.to_number,
    message,
    merchantId: contact?.kuota_merchant_id ?? null,
    actor: actor(req)
  });
  await audit({ actorType: 'ADMIN', actorId: actor(req), action: 'CX_CALL_WHATSAPP_SENT', target: call.id, result: result.ok ? 'OK' : 'FAILED', ip: clientIp(req) });
  res.json(result);
});

callingRouter.post('/calls/:id/payment-link', async (req, res) => {
  const call = await db.get<any>('SELECT * FROM cx_calls WHERE id = ?', req.params.id);
  if (!call) return fail(res, 404, 'CALL_NOT_FOUND', 'Llamada no encontrada.');
  const contact = call.contact_id ? await db.get<any>('SELECT * FROM cx_contacts WHERE id = ?', call.contact_id) : null;
  const b = (req.body ?? {}) as Record<string, any>;
  const amountCents = Math.round(Number(b.amount_cents ?? contact?.debt_cents ?? 0));
  const out = await issueCallPaymentOrActivationLink({
    callId: call.id,
    contactName: contact?.full_name || 'Cliente Kuota',
    toPhone: call.to_number,
    merchantId: b.merchant_id || contact?.kuota_merchant_id || null,
    amountCents,
    concept: cleanStr(b.concept, 120) || undefined,
    origin: requestOrigin(req),
    sendViaWhatsapp: b.send_whatsapp !== false,
    actor: actor(req)
  });
  await audit({ actorType: 'ADMIN', actorId: actor(req), action: 'CX_CALL_LINK_ISSUED', target: call.id, result: 'OK', ip: clientIp(req) });
  res.status(201).json(out);
});

callingRouter.get('/calls', async (req, res) => {
  const campaignId = typeof req.query.campaign_id === 'string' ? req.query.campaign_id.trim() : '';
  const status = typeof req.query.status === 'string' ? req.query.status.trim().toUpperCase() : '';
  const agentId = typeof req.query.agent_id === 'string' ? req.query.agent_id.trim() : '';
  const q = typeof req.query.q === 'string' ? req.query.q.trim().toLowerCase() : '';
  const hasRecording = req.query.has_recording === '1' || req.query.has_recording === 'true';
  const days = Number(req.query.days || 0);
  const limit = Math.min(250, Math.max(1, Number(req.query.limit) || 100));

  const conds: string[] = [];
  const params: unknown[] = [];
  if (campaignId) { conds.push('c.campaign_id = ?'); params.push(campaignId); }
  if (status) { conds.push('(c.status = ? OR c.disposition_code = ?)'); params.push(status, status); }
  if (agentId) { conds.push('c.agent_id = ?'); params.push(agentId); }
  if (hasRecording) { conds.push("c.recording_url IS NOT NULL AND c.recording_url <> ''"); }
  if (Number.isFinite(days) && days > 0) {
    conds.push('c.created_at >= ?');
    params.push(new Date(Date.now() - days * 86_400_000).toISOString());
  }
  if (q) {
    const like = `%${q}%`;
    conds.push('(LOWER(COALESCE(ct.full_name, \'\')) LIKE ? OR LOWER(COALESCE(c.to_number, \'\')) LIKE ? OR LOWER(COALESCE(ct.ruc, \'\')) LIKE ? OR LOWER(COALESCE(c.disposition_notes, \'\')) LIKE ?)');
    params.push(like, like, like, like);
  }
  const where = conds.length ? `WHERE ${conds.join(' AND ')}` : '';
  params.push(limit);

  const rows = await db.all<any>(
    `SELECT c.*, ct.full_name AS contact_name, ct.business_name, ct.ruc, ct.segment,
            a.display_name AS agent_name, cp.name AS campaign_name
     FROM cx_calls c
     LEFT JOIN cx_contacts ct ON ct.id = c.contact_id
     LEFT JOIN cx_agents a ON a.id = c.agent_id
     LEFT JOIN cx_campaigns cp ON cp.id = c.campaign_id
     ${where}
     ORDER BY c.created_at DESC
     LIMIT ?`,
    ...params
  );
  res.json({ data: rows });
});

callingRouter.get('/calls/:id', async (req, res) => {
  const call = await db.get<any>('SELECT * FROM cx_calls WHERE id = ?', req.params.id);
  if (!call) return fail(res, 404, 'CALL_NOT_FOUND', 'Llamada no encontrada.');
  const [contact, events] = await Promise.all([
    call.contact_id ? db.get<any>('SELECT * FROM cx_contacts WHERE id = ?', call.contact_id) : Promise.resolve(null),
    db.all<any>('SELECT * FROM cx_call_events WHERE call_id = ? ORDER BY created_at ASC', call.id)
  ]);
  res.json({ call, contact, events });
});

const __routesDir = path.dirname(fileURLToPath(import.meta.url));
const LOCAL_RECORDINGS_DIR = process.env.KUOTA_CX_RECORDINGS_DIR
  ? path.resolve(process.env.KUOTA_CX_RECORDINGS_DIR)
  : path.resolve(__routesDir, '../../../calling/.local-recordings');

const hasVercelBlob = () => Boolean((process.env.BLOB_READ_WRITE_TOKEN || '').trim());

async function saveStoredRecording(callId: string, ext: string, mime: string, buf: Buffer): Promise<void> {
  if (hasVercelBlob()) {
    const modName = '@vercel/blob';
    const blobMod = await import(modName);
    await blobMod.put(`recordings/${callId}.${ext}`, buf, {
      access: 'private',
      allowOverwrite: true,
      contentType: mime
    });
    return;
  }
  fs.mkdirSync(LOCAL_RECORDINGS_DIR, { recursive: true });
  const filePath = path.join(LOCAL_RECORDINGS_DIR, `${callId}.${ext}`);
  fs.writeFileSync(filePath, buf);
}

async function readStoredRecording(callId: string): Promise<{ data: Buffer; mime: string } | null> {
  if (!/^[a-zA-Z0-9_-]{4,60}$/.test(callId)) return null;
  if (hasVercelBlob()) {
    const modName = '@vercel/blob';
    const blobMod = await import(modName);
    for (const [ext, mime] of [['webm', 'audio/webm'], ['ogg', 'audio/ogg'], ['wav', 'audio/wav']] as const) {
      try {
        const res = await blobMod.get(`recordings/${callId}.${ext}`, { access: 'private' });
        if (res && res.statusCode === 200 && res.stream) {
          const ab = await new Response(res.stream).arrayBuffer();
          return { data: Buffer.from(ab), mime };
        }
      } catch {}
    }
    return null;
  }
  for (const [ext, mime] of [['webm', 'audio/webm'], ['ogg', 'audio/ogg'], ['wav', 'audio/wav']] as const) {
    const fp = path.join(LOCAL_RECORDINGS_DIR, `${callId}.${ext}`);
    if (fs.existsSync(fp)) return { data: fs.readFileSync(fp), mime };
  }
  return null;
}

callingRouter.post('/calls/:id/recording', async (req, res) => {
  const callId = String(req.params.id || '').trim();
  if (!/^[a-zA-Z0-9_-]{4,60}$/.test(callId)) return fail(res, 422, 'INVALID_CALL_ID', 'ID de llamada inválido.');
  const call = await db.get<any>('SELECT id FROM cx_calls WHERE id = ?', callId);
  if (!call) return fail(res, 404, 'CALL_NOT_FOUND', 'Llamada no encontrada.');
  const b = (req.body ?? {}) as Record<string, any>;
  const rawB64 = String(b.audio_base64 || '').replace(/^data:[^;]+;base64,/, '').trim();
  if (!rawB64) return fail(res, 422, 'AUDIO_REQUIRED', 'Falta audio_base64.');
  const buf = Buffer.from(rawB64, 'base64');
  if (buf.length < 100 || buf.length > 4 * 1024 * 1024) {
    return fail(res, 413, 'AUDIO_TOO_LARGE', 'El audio debe pesar entre 100 bytes y 4 MB.');
  }
  const mime = String(b.mime_type || 'audio/webm').toLowerCase();
  const ext = mime.includes('wav') ? 'wav' : mime.includes('ogg') ? 'ogg' : 'webm';
  await saveStoredRecording(callId, ext, mime, buf);
  const recUrl = `/api/v1/calling/calls/${encodeURIComponent(callId)}/recording`;
  await db.run('UPDATE cx_calls SET recording_url = ?, updated_at = ? WHERE id = ?', recUrl, nowIso(), callId);
  // Transcripción IA + QA + AMD automático en segundo plano (sin bloquear la respuesta)
  if (b.auto_analyze !== false) {
    void runCallIntelligence({ callId, audioBase64: rawB64, mimeType: mime, actor: actor(req) }).catch(() => {});
  }
  res.status(201).json({
    ok: true,
    call_id: callId,
    recording_url: recUrl,
    bytes: buf.length,
    mime_type: mime,
    storage: hasVercelBlob() ? 'VERCEL_BLOB_PRIVATE' : 'LOCAL_VOLUME',
    auto_qa_queued: b.auto_analyze !== false
  });
});

callingRouter.get('/calls/:id/recording', async (req, res) => {
  const callId = String(req.params.id || '').trim();
  if (!/^[a-zA-Z0-9_-]{4,60}$/.test(callId)) return fail(res, 422, 'INVALID_CALL_ID', 'ID inválido.');
  const stored = await readStoredRecording(callId);
  if (stored) {
    res.setHeader('Content-Type', stored.mime);
    res.setHeader('Content-Length', String(stored.data.length));
    res.setHeader('Accept-Ranges', 'bytes');
    res.setHeader('Cache-Control', 'private, max-age=3600');
    return res.send(stored.data);
  }
  return fail(res, 404, 'RECORDING_NOT_FOUND', 'Aún no hay audio grabado para esta llamada.');
});

callingRouter.get('/calls/:id/recording-meta', async (req, res) => {
  const call = await db.get<any>('SELECT id, talk_sec, status, telephony_provider, recording_url, created_at FROM cx_calls WHERE id = ?', req.params.id);
  if (!call) return fail(res, 404, 'CALL_NOT_FOUND', 'Llamada no encontrada.');
  res.json({
    call_id: call.id,
    duration_sec: call.talk_sec,
    provider: call.telephony_provider,
    storage: getTelephonyConfig().minio.configured ? 'MINIO_S3' : 'SIMULATOR_METADATA',
    note: getTelephonyConfig().minio.configured
      ? 'Grabación WAV/Opus almacenada en MinIO S3.'
      : 'Grabación registrada en modo Simulador. Conecta Asterisk MixMonitor + MinIO (calling/docker-compose.yml) para audio WAV/Opus real.'
  });
});

// ------------------------------------------------------------------ Enrutamiento Predictivo IA & Wallboard
callingRouter.get('/routing/recommendations', async (req, res) => {
  await ensureCallingBootstrap();
  const listId = typeof req.query.list_id === 'string' && req.query.list_id.trim() ? req.query.list_id.trim() : undefined;
  const limit = Math.min(50, Math.max(1, Number(req.query.limit) || 15));
  const recommendations = await getPredictiveRoutingBoard({ listId, limit });
  res.json({ data: recommendations, generated_at: nowIso() });
});

callingRouter.post('/routing/assign-and-dial', async (req, res) => {
  const b = (req.body ?? {}) as Record<string, any>;
  const contactId = cleanStr(b.contact_id, 60);
  if (!contactId) return fail(res, 422, 'CONTACT_ID_REQUIRED', 'Falta contact_id.');
  const board = await getPredictiveRoutingBoard({ limit: 50 });
  const match = board.find((m) => m.contact_id === contactId);
  const agentId = b.agent_id ? cleanStr(b.agent_id, 60) : (match?.recommended_agent_id ?? null);
  try {
    const out = await dialContact({
      contactId,
      campaignId: b.campaign_id ? cleanStr(b.campaign_id, 60) : null,
      agentId,
      dialingMode: 'PREDICTIVE',
      mediaMode: b.media_mode === 'BROWSER_WEBRTC' ? 'BROWSER_WEBRTC' : 'SERVER_GATEWAY',
      bypassCallingHours: b.bypass_calling_hours === true,
      actor: actor(req)
    });
    res.status(out.blocked ? 200 : 201).json({ ...out, routing: match ?? null });
  } catch (e: any) {
    return fail(res, e?.status || 400, e?.code || 'ROUTING_DIAL_ERROR', e?.message || 'No se pudo asignar y marcar el lead.');
  }
});

// ------------------------------------------------------------------ Wallboard en vivo
callingRouter.get('/analytics/wallboard', async (_req, res) => {
  await ensureCallingBootstrap();
  res.json(await getWallboardMetrics());
});
