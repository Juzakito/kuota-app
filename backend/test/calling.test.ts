// Kuota CX · Pruebas integrales del sistema de Calling & Contact Center Open-Source (estilo Genesys Cloud CX).
// Verifica seguridad, parser/generador Excel (.xlsx) y CSV, refresco con deduplicación + DNC,
// sincronización viva con Kuota DB, matemática del marcador predictivo, ciclo de llamada,
// omnicanalidad WhatsApp + link firmado 360pay, QA IA, Wallboard y métricas Prometheus.
import { after, before, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { AddressInfo } from 'node:net';

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'kuota-cx-'));
process.env.KUOTA_DEV_SECRETS_FILE = path.join(tmp, 'secrets.json');
process.env.KUOTA_ADMIN_TOKEN = 'test_kuota_cx_admin_token_32chars_min_ok';
process.env.KUOTA_PROMETHEUS_TOKEN = 'test_kuota_cx_prom_token_32chars_min_ok';
process.env.NODE_ENV = 'test';

const { useTestDatabase } = await import('./helpers.js');
const dropTestDatabase = await useTestDatabase();
const { createApp } = await import('../src/app.js');
const { closeDatabases, db } = await import('../src/db/database.js');
const { buildXlsxBuffer, parseXlsxBuffer, normalizePeruPhone, autoMapColumns } = await import('../src/calling/spreadsheetParser.js');
const { computePredictivePacing, isWithinCallingWindow } = await import('../src/calling/predictivePacer.js');
const { scoreLeadConversion, rankAndMatchLeads, buildOutcomeStats } = await import('../src/calling/predictiveRouting.js');
const { validateCallTransition, mapQ850CauseToAction } = await import('../src/calling/callStateMachine.js');
const { detectPeruVoicemailFromText } = await import('../src/calling/peruAmd.js');
const { verifyLiveKitWebhookJwt } = await import('../src/calling/telephonyGateway.js');
const {
  selectOrderedTrunksForCall,
  recordTrunkOutcome,
  getCircuitState,
  resetCarrierRouterForTests
} = await import('../src/calling/carrierRouter.js');

let origin = '';
let base = '';
let server: ReturnType<Awaited<ReturnType<typeof createApp>>['listen']>;

const ADMIN_HEADERS = {
  Authorization: `Bearer ${process.env.KUOTA_ADMIN_TOKEN!}`,
  'X-Admin-Actor': 'qa.supervisor'
};

before(async () => {
  const app = await createApp();
  await new Promise<void>((resolve) => {
    server = app.listen(0, () => resolve());
  });
  const port = (server.address() as AddressInfo).port;
  origin = `http://127.0.0.1:${port}`;
  base = `${origin}/api/v1`;
});

after(async () => {
  server?.close();
  await closeDatabases();
  await dropTestDatabase();
  fs.rmSync(tmp, { recursive: true, force: true });
});

async function api(method: string, route: string, body?: unknown, headers: Record<string, string> = ADMIN_HEADERS) {
  const res = await fetch(`${base}${route}`, {
    method,
    headers: { ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}), ...headers },
    body: body === undefined ? undefined : JSON.stringify(body)
  });
  const text = await res.text();
  let json: any = null;
  try {
    json = text ? JSON.parse(text) : null;
  } catch {
    json = null;
  }
  return { status: res.status, headers: res.headers, text, json };
}

describe('Kuota CX · Seguridad, Excel/CSV, Predictivo y Ciclo de Llamada', () => {
  test('1. Bloquea acceso sin token y entrega /cx con CSP segura sin unsafe-eval', async () => {
    const unauth = await api('GET', '/calling/bootstrap', undefined, {});
    assert.ok(unauth.status === 401 || unauth.status === 403, `esperado 401/403, recibido ${unauth.status}`);

    const unauthMetrics = await api('GET', '/calling/metrics', undefined, {});
    assert.equal(unauthMetrics.status, 401);

    const page = await fetch(`${origin}/cx`);
    assert.equal(page.status, 200);
    const csp = page.headers.get('content-security-policy') || '';
    assert.ok(csp.includes("frame-ancestors 'none'"));
    assert.ok(!csp.includes("'unsafe-eval'"));
    assert.equal(page.headers.get('x-frame-options'), 'DENY');
    const html = await page.text();
    assert.ok(html.includes('Kuota') && html.includes('/cx/assets/app.js'));
    for (const asset of ['/cx/assets/cx.css', '/cx/assets/webrtc.js', '/cx/assets/app.js', '/cx/assets/fonts/plus-jakarta-sans-latin-700-normal.woff2']) {
      const aRes = await fetch(`${origin}${asset}`);
      assert.equal(aRes.status, 200, `${asset} debe responder 200`);
      if (asset.endsWith('.js')) {
        const jsSrc = await aRes.text();
        assert.doesNotThrow(() => new Function(jsSrc), `${asset} debe compilar sin SyntaxError`);
      }
    }
  });

  test('2. Parser/Generador Excel (.xlsx) puro, normalización Perú (+51) y auto-mapeo', () => {
    assert.deepEqual(normalizePeruPhone('987654321'), { e164: '+51987654321', valid: true });
    assert.deepEqual(normalizePeruPhone('+51 999-888-777'), { e164: '+51999888777', valid: true });
    assert.equal(normalizePeruPhone('123').valid, false);

    const buf = buildXlsxBuffer(
      'Leads_Peru',
      ['Nombre Completo', 'Negocio', 'Celular', 'RUC', 'Deuda'],
      [
        ['Rosa Mendoza', 'Bodega El Sol', '987111222', '10445566778', 120.5],
        ['Carlos Quispe', 'Ferreteria Norte', '+51 987 333 444', '20601122334', 0]
      ]
    );
    const parsed = parseXlsxBuffer(buf);
    assert.equal(parsed.format, 'XLSX');
    assert.equal(parsed.sheetName, 'Leads_Peru');
    assert.equal(parsed.rows.length, 2);
    assert.equal(parsed.rows[0]['Nombre Completo'], 'Rosa Mendoza');
    assert.equal(parsed.rows[0]['Deuda'], '120.5');

    const map = autoMapColumns(parsed.headers);
    assert.equal(map.full_name, 'Nombre Completo');
    assert.equal(map.business_name, 'Negocio');
    assert.equal(map.phone_raw, 'Celular');
    assert.equal(map.ruc, 'RUC');
    assert.equal(map.debt_soles, 'Deuda');
  });

  test('3. Matemática del Marcador Predictivo (Preview, Progresivo, Power, Predictivo + Guardia Abandono + Horario Lima)', () => {
    const prev = computePredictivePacing({
      mode: 'PREVIEW',
      availableAgents: 4,
      onCallAgents: 0,
      inFlightDialing: 0,
      configuredRatio: 2,
      targetAbandonPct: 3,
      recentAttempts: 50,
      recentHumanAnswers: 20,
      recentMachineAnswers: 5,
      recentAbandoned: 0,
      avgTalkSec: 120,
      avgRingSec: 15,
      amdEnabled: true
    });
    assert.equal(prev.callsToLaunch, 0);

    const prog = computePredictivePacing({
      mode: 'PROGRESSIVE',
      availableAgents: 3,
      onCallAgents: 1,
      inFlightDialing: 1,
      configuredRatio: 2,
      targetAbandonPct: 3,
      recentAttempts: 50,
      recentHumanAnswers: 20,
      recentMachineAnswers: 5,
      recentAbandoned: 0,
      avgTalkSec: 120,
      avgRingSec: 15,
      amdEnabled: true
    });
    assert.equal(prog.callsToLaunch, 2);

    const predHealthy = computePredictivePacing({
      mode: 'PREDICTIVE',
      availableAgents: 3,
      onCallAgents: 2,
      inFlightDialing: 1,
      configuredRatio: 2.5,
      targetAbandonPct: 3,
      recentAttempts: 100,
      recentHumanAnswers: 25,
      recentMachineAnswers: 10,
      recentAbandoned: 0,
      avgTalkSec: 90,
      avgRingSec: 18,
      amdEnabled: true
    });
    assert.ok(predHealthy.callsToLaunch >= 4, `esperado >=4 llamadas predictivas, obtenido ${predHealthy.callsToLaunch}`);
    assert.equal(predHealthy.throttledByAbandonGuard, false);

    // Si abandono >= 3%, el freno regulatorio reduce a ratio 1.0x
    const predGuarded = computePredictivePacing({
      mode: 'PREDICTIVE',
      availableAgents: 3,
      onCallAgents: 2,
      inFlightDialing: 1,
      configuredRatio: 2.5,
      targetAbandonPct: 3,
      recentAttempts: 100,
      recentHumanAnswers: 20,
      recentMachineAnswers: 5,
      recentAbandoned: 2, // 10% abandono
      avgTalkSec: 90,
      avgRingSec: 18,
      amdEnabled: true
    });
    assert.equal(predGuarded.throttledByAbandonGuard, true);
    assert.equal(predGuarded.effectiveRatio, 1);

    // Horario Perú (America/Lima = UTC-5): 2026-05-06T16:00:00Z = Miércoles 11:00 Lima -> permitido; 03:30Z = 22:30 Lima -> bloqueado
    const inWin = isWithinCallingWindow({ now: new Date('2026-05-06T16:00:00Z'), timezone: 'America/Lima' });
    assert.equal(inWin.allowed, true);
    const outWin = isWithinCallingWindow({ now: new Date('2026-05-06T03:30:00Z'), timezone: 'America/Lima' });
    assert.equal(outWin.allowed, false);
  });

  test('4. Flujo End-to-End: Base Excel refrescable + Sync Kuota DB + Campaña Predictiva + Omnicanal WA/360pay + DNC + QA + Prometheus', async () => {
    const boot = await api('GET', '/calling/bootstrap');
    assert.equal(boot.status, 200);
    assert.ok(boot.json.queues.length >= 3);
    assert.ok(boot.json.scripts.length >= 3);
    assert.ok(boot.json.wallboard.agents.length >= 2);
    const agentId = boot.json.wallboard.agents[0].id;

    // Registrar 1 número previo en DNC para probar filtro automático al importar Excel
    const dncAdd = await api('POST', '/calling/dnc', { phone: '987999000', reason: 'Registro Indecopi' });
    assert.equal(dncAdd.status, 201);
    assert.equal(dncAdd.json.phone_e164, '+51987999000');

    // Crear lista refrescable
    const lst = await api('POST', '/calling/lists', {
      name: 'Leads Captación Lima Test',
      source_type: 'EXCEL_CSV',
      refresh_strategy: 'UPSERT_PHONE'
    });
    assert.equal(lst.status, 201);
    const listId = lst.json.id;

    // Subir archivo Excel (.xlsx) real en base64 (preview + commit)
    const xlsxBuf = buildXlsxBuffer(
      'Clientes',
      ['nombre_completo', 'negocio', 'celular', 'ruc', 'segmento', 'deuda_soles'],
      [
        ['Ana Torres', 'Minimarket Torres', '987654111', '10412345678', 'BODEGA', 50],
        ['Luis Blocked', 'Tienda DNC', '987999000', '10499988877', 'BODEGA', 0],
        ['Contacto Malo', 'Sin Telefono', '12', '', 'OTRO', 0]
      ]
    );
    const preview = await api('POST', `/calling/lists/${listId}/import`, {
      file_name: 'leads_mayo.xlsx',
      file_base64: xlsxBuf.toString('base64'),
      preview_only: true
    });
    assert.equal(preview.status, 200);
    assert.equal(preview.json.format, 'XLSX');
    assert.equal(preview.json.total_rows, 3);

    const commit1 = await api('POST', `/calling/lists/${listId}/import`, {
      file_name: 'leads_mayo.xlsx',
      file_base64: xlsxBuf.toString('base64'),
      strategy: 'UPSERT_PHONE',
      preview_only: false
    });
    assert.equal(commit1.status, 200);
    assert.equal(commit1.json.rows_inserted, 2);
    assert.equal(commit1.json.rows_skipped_dnc, 1);
    assert.equal(commit1.json.rows_invalid, 1);

    // Refrescar la MISMA base con CSV usando punto y coma (Excel español): actualiza Ana Torres y agrega 1 nuevo cliente
    const csvRefresh = [
      'nombre_completo;negocio;celular;segmento;deuda_soles',
      'Ana Torres Actualizada;Minimarket Torres SAC;+51 987 654 111;PRO_UPGRADE;75.00',
      'Pedro Ramos;Distribuidora Ramos;987654222;PROVEEDOR;0'
    ].join('\r\n');
    const commit2 = await api('POST', `/calling/lists/${listId}/import`, {
      file_name: 'refresco_tarde.csv',
      csv_text: csvRefresh,
      strategy: 'UPSERT_PHONE'
    });
    assert.equal(commit2.status, 200);
    assert.equal(commit2.json.rows_inserted, 1);
    assert.equal(commit2.json.rows_updated, 1);

    // Insertar un lead real en agentic_merchant_leads y sincronizar en vivo desde Kuota DB
    await db.run(
      `INSERT INTO agentic_merchant_leads (id, business_name, vertical, whatsapp_phone, city, catalog_channel, notes, status, created_at)
       VALUES ('lead_cx_test', 'Cafeteria Andina', 'RESTAURANTES', '+51987654333', 'Cusco', 'WHATSAPP', 'Quiere Kuota', 'NEW', ?)`,
      new Date().toISOString()
    );
    const syncRes = await api('POST', `/calling/lists/${listId}/sync-kuota`, {
      source: 'KUOTA_AGENTIC_LEADS',
      strategy: 'UPSERT_PHONE'
    });
    assert.equal(syncRes.status, 200);
    assert.equal(syncRes.json.rows_inserted, 1);

    // Crear campaña predictiva y disparar arranque + ciclo pacer
    const cmp = await api('POST', '/calling/campaigns', {
      name: 'Campaña Activación KYC Test',
      use_case: 'KYC_ACTIVATION',
      dialing_mode: 'PROGRESSIVE',
      list_id: listId,
      queue_id: 'que_kuota_kyc',
      script_id: 'scr_ventas_kyc',
      pacing_ratio: 1.5,
      respect_calling_hours: false
    });
    assert.equal(cmp.status, 201);
    const campaignId = cmp.json.id;

    const started = await api('POST', `/calling/campaigns/${campaignId}/start`, { bypass_calling_hours: true });
    assert.equal(started.status, 200);
    assert.equal(started.json.campaign.status, 'RUNNING');
    assert.ok(started.json.initial_tick.launched >= 1);

    const callId = started.json.initial_tick.calls[0].id;

    // Simular contestación humana (AMD_HUMAN), Hold/Resume, DTMF y supervisión Whisper
    const ans = await api('POST', `/calling/calls/${callId}/action`, { action: 'AMD_HUMAN', agent_id: agentId });
    assert.equal(ans.status, 200);
    assert.equal(ans.json.status, 'IN_PROGRESS');
    assert.equal(ans.json.amd_result, 'HUMAN');

    const hold = await api('POST', `/calling/calls/${callId}/action`, { action: 'HOLD' });
    assert.equal(hold.json.status, 'ON_HOLD');
    const resume = await api('POST', `/calling/calls/${callId}/action`, { action: 'RESUME' });
    assert.equal(resume.json.status, 'IN_PROGRESS');
    const sup = await api('POST', `/calling/calls/${callId}/action`, { action: 'WHISPER' });
    assert.equal(sup.status, 200);

    // Acciones omnicanal Kuota: WhatsApp + Link firmado 360pay (S/ 50.00 = 5000 céntimos)
    const wa = await api('POST', `/calling/calls/${callId}/whatsapp`, {
      message: 'Hola desde Kuota CX, te enviamos los detalles de tu activación.'
    });
    assert.equal(wa.status, 200);
    assert.equal(wa.json.ok, true);

    const payLink = await api('POST', `/calling/calls/${callId}/payment-link`, {
      amount_cents: 5000,
      concept: 'Activación Plan Kuota',
      send_whatsapp: true
    });
    assert.equal(payLink.status, 201);
    assert.ok(payLink.json.url.startsWith('http'));

    // Colgar -> WRAP_UP -> Tipificar SALE_WON -> Transcribir + QA IA
    const hang = await api('POST', `/calling/calls/${callId}/action`, { action: 'HANGUP' });
    assert.equal(hang.json.status, 'WRAP_UP');

    const disp = await api('POST', `/calling/calls/${callId}/disposition`, {
      disposition_code: 'SALE_WON',
      notes: 'Cliente activó KYC y recibió link 360pay por WhatsApp.'
    });
    assert.equal(disp.status, 200);
    assert.equal(disp.json.status, 'COMPLETED');
    assert.equal(disp.json.disposition_code, 'SALE_WON');

    const qa = await api('POST', `/calling/calls/${callId}/transcribe`, {});
    assert.equal(qa.status, 200);
    assert.ok(qa.json.intelligence.qa_score >= 60);
    assert.ok(qa.json.intelligence.segments.length >= 2);

    // Intentar marcar al número en DNC -> bloqueado automáticamente
    const blockedDial = await api('POST', '/calling/calls/dial', { to_number: '987999000', agent_id: agentId });
    assert.equal(blockedDial.status, 200);
    assert.equal(blockedDial.json.blocked, true);
    assert.equal(blockedDial.json.call.status, 'BLOCKED_DNC');

    // Verificar Wallboard, Export .xlsx y Prometheus /metrics con KUOTA_PROMETHEUS_TOKEN
    const wb = await api('GET', '/calling/analytics/wallboard');
    assert.equal(wb.status, 200);
    assert.ok(wb.json.kpis.total_calls >= 2);
    assert.ok(wb.json.kpis.blocked_dnc >= 1);
    assert.ok(wb.json.kpis.whatsapp_sent >= 2);
    assert.ok(wb.json.kpis.payment_links_issued >= 1);

    const prom = await api('GET', '/calling/metrics', undefined, {
      Authorization: `Bearer ${process.env.KUOTA_PROMETHEUS_TOKEN}`
    });
    assert.equal(prom.status, 200);
    assert.ok(prom.text.includes('kuota_cx_calls_total{outcome="converted"}'));

    const expRes = await fetch(`${base}/calling/lists/${listId}/export?format=xlsx`, { headers: ADMIN_HEADERS });
    assert.equal(expRes.status, 200);
    const expBuf = Buffer.from(await expRes.arrayBuffer());
    const parsedExp = parseXlsxBuffer(expBuf);
    assert.ok(parsedExp.rows.length >= 4);

    // 5. Enrutamiento Predictivo IA (scoring conversión + match óptimo lead × asesor + endpoint live)
    const stats = buildOutcomeStats([
      { agent_id: 'agt_1', segment: 'BODEGA', disposition_code: 'SALE_WON', qa_score: 95 },
      { agent_id: 'agt_1', segment: 'BODEGA', disposition_code: 'KYC_ACTIVATED', qa_score: 92 },
      { agent_id: 'agt_2', segment: 'BODEGA', disposition_code: 'NOT_INTERESTED', qa_score: 70 }
    ]);
    const hotLead = scoreLeadConversion(
      { id: 'c_hot', full_name: 'Lead Caliente', phone_e164: '+51987000111', ruc: '20601112223', segment: 'BODEGA', kyc_status: 'IN_PROGRESS', status: 'CALLBACK', attempts: 0, priority: 90 },
      stats
    );
    const coldLead = scoreLeadConversion(
      { id: 'c_cold', full_name: 'Lead Frío', phone_e164: '+51987000222', segment: 'OTRO', status: 'NEW', attempts: 4, priority: 20 },
      stats
    );
    assert.ok(hotLead.conversion_prob_pct > coldLead.conversion_prob_pct + 25);
    assert.equal(hotLead.tier, 'HOT');

    const ranked = rankAndMatchLeads({
      contacts: [
        { id: 'c_cold', full_name: 'Lead Frío', phone_e164: '+51987000222', segment: 'OTRO', status: 'NEW', attempts: 4, priority: 20 },
        { id: 'c_hot', full_name: 'Lead Caliente', phone_e164: '+51987000111', ruc: '20601112223', segment: 'BODEGA', kyc_status: 'IN_PROGRESS', status: 'CALLBACK', attempts: 0, priority: 90 }
      ],
      agents: [
        { id: 'agt_1', agent_code: 'A1', display_name: 'Asesor KYC Top', role: 'AGENT', sip_extension: '1001', status: 'AVAILABLE', skills: ['KYC_ACTIVATION', 'VENTAS_KUOTA'] },
        { id: 'agt_2', agent_code: 'A2', display_name: 'Asesor General', role: 'AGENT', sip_extension: '1002', status: 'AVAILABLE', skills: ['VENTAS_KUOTA'] }
      ],
      stats
    });
    assert.equal(ranked[0].contact_id, 'c_hot');
    assert.equal(ranked[0].recommended_agent_id, 'agt_1');

    const routeApi = await api('GET', '/calling/routing/recommendations');
    assert.equal(routeApi.status, 200);
    assert.ok(Array.isArray(routeApi.json.data));
  });

  test('5. FSM estricta de llamadas, Circuit Breaker SIP Failover, WEM Funnel y Grabación de Audio', async () => {
    // Call FSM: bloquea transiciones ilegales, permite idempotencia y mapea Q.850
    assert.equal(validateCallTransition('RINGING', 'IN_PROGRESS').allowed, true);
    assert.equal(validateCallTransition('IN_PROGRESS', 'IN_PROGRESS').idempotent, true);
    assert.equal(validateCallTransition('COMPLETED', 'ON_HOLD').allowed, false);
    assert.equal(validateCallTransition('BLOCKED_DNC', 'IN_PROGRESS').allowed, false);
    assert.equal(mapQ850CauseToAction(17, false), 'BUSY');
    assert.equal(mapQ850CauseToAction(19, false), 'NO_ANSWER');
    assert.equal(mapQ850CauseToAction(16, true), 'HANGUP');

    // Carrier Failover & Circuit Breaker
    resetCarrierRouterForTests();
    const prevFb = process.env.ASTERISK_SIP_FALLBACK_TRUNKS;
    process.env.ASTERISK_SIP_FALLBACK_TRUNKS = 'backup-telnyx';
    try {
      const t0 = 1_700_000_000_000;
      assert.deepEqual(selectOrderedTrunksForCall('peru-sip-trunk', t0), ['peru-sip-trunk', 'backup-telnyx']);
      recordTrunkOutcome({ trunk: 'peru-sip-trunk', ok: false, latencyMs: 120, error: '503', nowMs: t0 });
      recordTrunkOutcome({ trunk: 'peru-sip-trunk', ok: false, latencyMs: 130, error: '503', nowMs: t0 + 100 });
      const opened = recordTrunkOutcome({ trunk: 'peru-sip-trunk', ok: false, latencyMs: 140, error: '503', nowMs: t0 + 200 });
      assert.equal(opened, 'OPEN');
      assert.deepEqual(selectOrderedTrunksForCall('peru-sip-trunk', t0 + 500), ['backup-telnyx']);
      // Después de cooldown (45s), pasa a HALF_OPEN
      assert.equal(getCircuitState('peru-sip-trunk', t0 + 60_000), 'HALF_OPEN');
      recordTrunkOutcome({ trunk: 'peru-sip-trunk', ok: true, latencyMs: 85, nowMs: t0 + 60_100 });
      assert.equal(getCircuitState('peru-sip-trunk', t0 + 60_200), 'CLOSED');
    } finally {
      if (prevFb === undefined) delete process.env.ASTERISK_SIP_FALLBACK_TRUNKS;
      else process.env.ASTERISK_SIP_FALLBACK_TRUNKS = prevFb;
      resetCarrierRouterForTests();
    }

    // WEM Analytics (SLA 20s, ocupación, embudo, ranking asesores, consumo SIP) + Audio Recording upload/playback
    const wb = await api('GET', '/calling/analytics/wallboard');
    assert.equal(wb.status, 200);
    assert.ok(typeof wb.json.kpis.service_level_20s_pct === 'number');
    assert.ok(typeof wb.json.kpis.occupancy_pct === 'number');
    assert.ok(typeof wb.json.kpis.estimated_sip_usd === 'number');
    assert.ok(wb.json.funnel && typeof wb.json.funnel.total_leads === 'number');
    assert.ok(Array.isArray(wb.json.agent_leaderboard));
    assert.ok(Array.isArray(wb.json.segment_breakdown));

    const dialed = await api('POST', '/calling/calls/dial', { to_number: '991234567', bypass_calling_hours: true });
    assert.equal(dialed.status, 201);
    const callId = dialed.json.call.id;
    const fakeAudio = Buffer.from('WEBM_FAKE_OPUS_STREAM_' + 'A'.repeat(256));
    const up = await api('POST', `/calling/calls/${callId}/recording`, {
      audio_base64: fakeAudio.toString('base64'),
      mime_type: 'audio/webm'
    });
    assert.equal(up.status, 201);
    const dl = await fetch(`${base}/calling/calls/${callId}/recording`, { headers: ADMIN_HEADERS });
    assert.equal(dl.status, 200);
    const dlBuf = Buffer.from(await dl.arrayBuffer());
    assert.equal(dlBuf.toString('utf8'), fakeAudio.toString('utf8'));
  });

  test('6. Webhooks LiveKit firmados, Inbound SIP + Screen-Pop, Supervisión por Rol, PIN y AMD Perú', async () => {
    // 1. AMD Perú (Claro, Movistar, Entel, Bitel vs humano)
    assert.equal(detectPeruVoicemailFromText('El número al que usted llama no se encuentra disponible, deje su mensaje después del tono.').result, 'MACHINE');
    assert.equal(detectPeruVoicemailFromText('Bienvenido a la casilla de voz de Claro.').carrier, 'CLARO');
    assert.equal(detectPeruVoicemailFromText('Aló, buenos días, ferretería El Sol, dígame.').result, 'HUMAN');

    // 2. Verificación criptográfica de Webhook LiveKit JWT + SHA-256 + Inbound Call
    const prevLk = { u: process.env.LIVEKIT_URL, k: process.env.LIVEKIT_API_KEY, s: process.env.LIVEKIT_API_SECRET };
    process.env.LIVEKIT_URL = 'wss://test-kuota.livekit.cloud';
    process.env.LIVEKIT_API_KEY = 'API_TEST_KEY';
    process.env.LIVEKIT_API_SECRET = 'test_livekit_secret_for_webhook_jwt_32chars';
    try {
      const inboundPayload = JSON.stringify({
        event: 'participant_joined',
        room: { name: 'inbound-ferreteria-001' },
        participant: {
          identity: 'sip_+51987111222',
          attributes: { 'sip.trunkID': 'ST_IN_1', 'sip.phoneNumber': '+51987111222', 'sip.callID': 'SCL_IN_1' }
        }
      });
      const rawBuf = Buffer.from(inboundPayload, 'utf8');
      const b64u = (v: Buffer | string) => Buffer.from(v).toString('base64').replace(/=/g, '').replace(/\+/g, '-').replace(/\//g, '_');
      const h = b64u(JSON.stringify({ alg: 'HS256', typ: 'JWT' }));
      const p = b64u(JSON.stringify({
        iss: 'API_TEST_KEY',
        exp: Math.floor(Date.now() / 1000) + 120,
        sha256: crypto.createHash('sha256').update(rawBuf).digest('base64')
      }));
      const sig = b64u(crypto.createHmac('sha256', process.env.LIVEKIT_API_SECRET).update(`${h}.${p}`).digest());
      const validJwt = `${h}.${p}.${sig}`;

      assert.equal(verifyLiveKitWebhookJwt(`Bearer ${validJwt}`, rawBuf), true);
      assert.equal(verifyLiveKitWebhookJwt(`Bearer ${validJwt}`, Buffer.from('tampered')), false);

      // Rechaza sin firma
      const badHook = await fetch(`${base}/calling/webhooks/livekit`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/webhook+json' },
        body: inboundPayload
      });
      assert.equal(badHook.status, 401);

      // Acepta con firma real LiveKit y crea llamada ENTRANTE en RINGING
      const okHook = await fetch(`${base}/calling/webhooks/livekit`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/webhook+json', Authorization: validJwt },
        body: inboundPayload
      });
      assert.equal(okHook.status, 200);
      const okJson = await okHook.json() as any;
      assert.equal(okJson.inbound, true);
      assert.ok(okJson.call_id);

      // Wallboard expone inbound_ringing y permite contestar con token LiveKit
      const wb = await api('GET', '/calling/analytics/wallboard');
      assert.ok(wb.json.inbound_ringing.some((c: any) => c.id === okJson.call_id));
      const supAgent = wb.json.agents.find((a: any) => a.role === 'SUPERVISOR' || a.role === 'ADMIN');
      const regAgent = wb.json.agents.find((a: any) => a.role === 'AGENT');
      assert.ok(supAgent && regAgent);

      const ansIn = await api('POST', `/calling/calls/${okJson.call_id}/answer-inbound`, { agent_id: regAgent.id });
      assert.equal(ansIn.status, 200);
      assert.equal(ansIn.json.call.status, 'IN_PROGRESS');
      assert.ok(ansIn.json.webrtc_token);

      // 3. Supervisión LiveKit: Supervisor autorizado, Agente rechazado (403)
      const supDenied = await api('POST', `/calling/calls/${okJson.call_id}/supervise`, { supervisor_agent_id: regAgent.id, mode: 'MONITOR' });
      assert.equal(supDenied.status, 403);
      const supOk = await api('POST', `/calling/calls/${okJson.call_id}/supervise`, { supervisor_agent_id: supAgent.id, mode: 'MONITOR' });
      assert.equal(supOk.status, 200);
      assert.ok(supOk.json.webrtc_token);

      // 4. QA IA con objeciones y AMD Perú sobre transcripción con buzón
      const vmQa = await api('POST', `/calling/calls/${okJson.call_id}/transcribe`, {
        transcript_text: 'Cliente: Ya uso Izipay y la comisión me parece alta. Deje su mensaje después del tono en buzón de voz.'
      });
      assert.equal(vmQa.status, 200);
      assert.equal(vmQa.json.intelligence.amd_evaluation.result, 'MACHINE');
      assert.ok(vmQa.json.intelligence.detected_objections.length >= 1);

      // 5. PIN y Permisos por Asesor
      const setPin = await api('PATCH', `/calling/agents/${regAgent.id}/access`, { pin: '2468', can_export: false });
      assert.equal(setPin.status, 200);
      assert.equal(setPin.json.has_pin, true);
      const badLogin = await api('POST', '/calling/auth/agent-login', { agent_id: regAgent.id, pin: '0000' });
      assert.equal(badLogin.status, 401);
      const okLogin = await api('POST', '/calling/auth/agent-login', { agent_id: regAgent.id, pin: '2468' });
      assert.equal(okLogin.status, 200);
      assert.ok(okLogin.json.session_token);
    } finally {
      if (prevLk.u === undefined) delete process.env.LIVEKIT_URL; else process.env.LIVEKIT_URL = prevLk.u;
      if (prevLk.k === undefined) delete process.env.LIVEKIT_API_KEY; else process.env.LIVEKIT_API_KEY = prevLk.k;
      if (prevLk.s === undefined) delete process.env.LIVEKIT_API_SECRET; else process.env.LIVEKIT_API_SECRET = prevLk.s;
    }
  });
});
