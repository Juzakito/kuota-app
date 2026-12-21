// Re-vinculación de dispositivos revocados.
// Desvincular un equipo dejó de ser irreversible: el login con un equipo desvinculado y PIN correcto
// responde 409 DEVICE_RELINK_REQUIRED (sin abrir sesión) y POST /auth/sessions/relink devuelve el equipo
// a la vida con PIN válido, confirmación explícita y un evento DEVICE_RELINKED en la auditoría.
// El PIN se valida siempre primero, la fila nunca se borra y nunca se toca la de otro comercio.
import { after, before, beforeEach, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { AddressInfo } from 'node:net';

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'kuota-relink-'));
process.env.KUOTA_DEV_SECRETS_FILE = path.join(tmp, 'secrets.json');
process.env.NODE_ENV = 'test';

const { useTestDatabase } = await import('./helpers.js');
const dropTestDatabase = await useTestDatabase();
const { createApp } = await import('../src/app.js');
const { closeDatabases } = await import('../src/db/database.js');
const { paymentsDb } = await import('../src/db/client.js');
const { resetRateLimits } = await import('../src/security/guards.js');

let base = '';
let server: ReturnType<Awaited<ReturnType<typeof createApp>>['listen']>;

before(async () => {
  const app = await createApp();
  await new Promise<void>((resolve) => {
    server = app.listen(0, () => resolve());
  });
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api/v1`;
});

after(async () => {
  server?.close();
  await closeDatabases();
  await dropTestDatabase();
  fs.rmSync(tmp, { recursive: true, force: true });
});

type Json = Record<string, any>;
async function call(method: string, url: string, body?: unknown, extra: Record<string, string> = {}) {
  const res = await fetch(`${base}${url}`, {
    method,
    headers: { 'Content-Type': 'application/json', ...extra },
    body: body === undefined ? undefined : JSON.stringify(body)
  });
  const text = await res.text();
  return { status: res.status, body: (text ? JSON.parse(text) : {}) as Json };
}

const DEVICE = 'relink_test_device_01';
const OTHER_DEVICE = 'relink_test_device_02';
const PIN = '739164';

async function register(phone: string, dni: string) {
  const s = await call('POST', '/onboarding/sessions', {
    role: 'MERCHANT',
    device_id: DEVICE,
    accepted_terms_version: '2026.1',
    accepted_privacy_version: '2026.1'
  });
  const id = s.body.session_id as string;
  await call('POST', `/onboarding/sessions/${id}/merchant-identity`, { account_type: 'PERSONAL', dni, full_name: 'QA RELINK', phone, whatsapp_opt_in: true });
  await call('PUT', `/onboarding/sessions/${id}/merchant-activity`, { category: 'FOOD', seniority_range: 'CONSOLIDATED', business_name: 'Bodega Relink' });
  await call('PUT', `/onboarding/sessions/${id}/products`, { products: [{ name: 'Pan', price_cents: 50, is_frequent: true }] });
  const done = await call('POST', `/onboarding/sessions/${id}/complete`, { business_name: 'Bodega Relink', phone });
  assert.equal(done.status, 201);
  assert.equal((await call('POST', `/onboarding/sessions/${id}/security-pin`, { pin: PIN })).status, 200);
  return { sessionId: id, merchantId: done.body.merchant_id as string };
}

const login = (phone: string, pin: string, deviceId: string) =>
  call('POST', '/auth/sessions', { phone: `+51${phone}`, pin, device_id: deviceId });

const relink = (body: Record<string, unknown>) => call('POST', '/auth/sessions/relink', body);

async function revokeDevice(deviceId: string) {
  await paymentsDb.prepare('UPDATE merchant_devices SET revoked_at = utc_now_text() WHERE device_id = ?').run(deviceId);
}

async function deviceRow(merchantId: string, deviceId: string) {
  return (await paymentsDb
    .prepare('SELECT revoked_at, first_seen_at FROM merchant_devices WHERE merchant_id = ? AND device_id = ?')
    .get(merchantId, deviceId)) as { revoked_at: string | null; first_seen_at: string } | undefined;
}

async function auditRows(action: string) {
  return (await paymentsDb
    .prepare('SELECT action, result, actor_id, device_id FROM audit_log WHERE action = ? ORDER BY seq DESC')
    .all(action)) as { action: string; result: string; actor_id: string | null; device_id: string | null }[];
}

/** Registra un comercio, vincula un segundo equipo y lo desvincula: el escenario que antes era un callejón sin salida. */
async function merchantWithRevokedDevice(phone: string, dni: string) {
  const m = await register(phone, dni);
  assert.equal((await login(phone, PIN, DEVICE)).status, 201);
  assert.equal((await login(phone, PIN, OTHER_DEVICE)).status, 201);
  await revokeDevice(OTHER_DEVICE);
  await resetRateLimits();
  return m;
}

beforeEach(async () => {
  await resetRateLimits();
});

describe('Re-vinculación de un dispositivo revocado', () => {
  test('login con PIN correcto en un equipo revocado pide re-vinculación (409) y no abre sesión', async () => {
    await merchantWithRevokedDevice('930000201', '73000201');
    const r = await login('930000201', PIN, OTHER_DEVICE);
    assert.equal(r.status, 409);
    assert.equal(r.body.error.code, 'DEVICE_RELINK_REQUIRED');
    assert.equal(r.body.access_token, undefined, 'sin access token');
    assert.equal(r.body.identity_token, undefined, 'sin token de identidad');
    assert.equal(r.body.refresh_token, undefined, 'sin refresh token');
    const denied = (await auditRows('SESSION_OPEN')).find((a) => a.result === 'DENIED');
    assert.ok(denied, 'el intento queda auditado');
    assert.equal(denied!.device_id, OTHER_DEVICE);
  });

  test('login con PIN incorrecto en un equipo revocado sigue devolviendo el error de PIN', async () => {
    await merchantWithRevokedDevice('930000202', '73000202');
    const r = await login('930000202', '000111', OTHER_DEVICE);
    assert.equal(r.status, 401);
    assert.equal(r.body.error.code, 'PIN_INVALID');
    assert.equal(r.body.error.attempts_left, 4);
  });

  test('relink con PIN correcto revierte revoked_at, abre sesión y deja el evento de auditoría', async () => {
    const m = await merchantWithRevokedDevice('930000203', '73000203');
    const r = await relink({ phone: '+51930000203', pin: PIN, device_id: OTHER_DEVICE, device_label: 'Kuota Studio Desktop', confirm_relink: true });
    assert.equal(r.status, 201);
    assert.equal(r.body.merchant_id, m.merchantId);
    assert.ok(r.body.access_token && r.body.identity_token && r.body.refresh_token, 'misma sesión que el login normal');

    const row = await deviceRow(m.merchantId, OTHER_DEVICE);
    assert.equal(row?.revoked_at, null, 'el equipo vuelve a estar vinculado');
    assert.ok(row?.first_seen_at, 'la fila se conserva, no se recrea');

    const events = await auditRows('DEVICE_RELINKED');
    const ok = events.find((e) => e.result === 'OK' && e.actor_id === m.merchantId);
    assert.ok(ok, 'evento DEVICE_RELINKED registrado');
    assert.equal(ok!.actor_id, m.merchantId);
    assert.equal(ok!.device_id, OTHER_DEVICE);

    // El titular tiene que enterarse: el relink dispara la misma alerta que un vínculo normal.
    const alerts = (await paymentsDb
      .prepare('SELECT kind, ref_id FROM merchant_alerts WHERE merchant_id = ? ORDER BY created_at DESC')
      .all(m.merchantId)) as { kind: string; ref_id: string | null }[];
    const newDevice = alerts.find((a) => a.kind === 'NEW_DEVICE' && a.ref_id === OTHER_DEVICE);
    assert.ok(newDevice, 'alerta NEW_DEVICE con el device_id re-vinculado');

    // El equipo re-vinculado ya puede iniciar sesión por el flujo normal.
    assert.equal((await login('930000203', PIN, OTHER_DEVICE)).status, 201);
  });

  test('relink con PIN incorrecto falla y no toca la fila', async () => {
    const m = await merchantWithRevokedDevice('930000204', '73000204');
    const r = await relink({ phone: '+51930000204', pin: '000111', device_id: OTHER_DEVICE, confirm_relink: true });
    assert.equal(r.status, 401);
    assert.equal(r.body.error.code, 'PIN_INVALID');
    const row = await deviceRow(m.merchantId, OTHER_DEVICE);
    assert.ok(row?.revoked_at, 'sigue revocado');
    const success = (await auditRows('DEVICE_RELINKED')).filter((e) => e.result === 'OK' && e.actor_id === m.merchantId);
    assert.equal(success.length, 0, 'sin evento de éxito');
  });

  test('relink con un device_id de otro comercio falla y no toca esa fila', async () => {
    const a = await merchantWithRevokedDevice('930000205', '73000205');
    const b = await register('930000206', '73000206');
    const r = await relink({ phone: '+51930000206', pin: PIN, device_id: OTHER_DEVICE, confirm_relink: true });
    assert.equal(r.status, 404);
    assert.equal(r.body.error.code, 'DEVICE_NOT_LINKED');
    assert.equal(r.body.access_token, undefined);
    const other = await deviceRow(a.merchantId, OTHER_DEVICE);
    assert.ok(other?.revoked_at, 'el equipo del otro comercio sigue revocado');
    assert.equal(await deviceRow(b.merchantId, OTHER_DEVICE), undefined, 'no se creó fila para el otro comercio');
  });

  test('relink sin confirmación explícita no revive el equipo', async () => {
    const m = await merchantWithRevokedDevice('930000207', '73000207');
    const r = await relink({ phone: '+51930000207', pin: PIN, device_id: OTHER_DEVICE });
    assert.equal(r.status, 422);
    assert.equal(r.body.error.code, 'RELINK_CONFIRMATION_REQUIRED');
    const row = await deviceRow(m.merchantId, OTHER_DEVICE);
    assert.ok(row?.revoked_at, 'sigue revocado');
  });

  test('relink nunca crea un dispositivo nuevo ni revive uno que ya estaba vinculado', async () => {
    const m = await register('930000208', '73000208');
    const fresh = 'relink_test_device_03';
    const r = await relink({ phone: '+51930000208', pin: PIN, device_id: fresh, confirm_relink: true });
    assert.equal(r.status, 404);
    assert.equal(r.body.error.code, 'DEVICE_NOT_LINKED');
    assert.equal(await deviceRow(m.merchantId, fresh), undefined, 'no se creó la fila');

    assert.equal((await login('930000208', PIN, DEVICE)).status, 201);
    const active = await relink({ phone: '+51930000208', pin: PIN, device_id: DEVICE, confirm_relink: true });
    assert.equal(active.status, 409);
    assert.equal(active.body.error.code, 'DEVICE_ALREADY_LINKED');
  });
});
