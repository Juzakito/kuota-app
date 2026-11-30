// Usuario final · "Quiero comprar" (lista de espera · U1–U8).
// Permite registrarse completo (celular + OTP + datos + preferencias + WhatsApp + PIN),
// consultar la pantalla de inicio en espera (saldo y agente con candado) y editar preferencias.
import { Router, type Request, type Response } from 'express';
import { v4 as uuidv4 } from 'uuid';
import crypto from 'node:crypto';
import { db } from '../db/database.js';
import { config } from '../security/config.js';
import { hashPin, pinProblem, randomToken, sha256Hex, verifyPin } from '../security/crypto.js';
import { audit } from '../security/audit.js';
import { rateLimit } from '../security/guards.js';
import { clientIp, fail, headerString } from '../security/http.js';
import { addHours, addMinutes, nowIso } from '../security/time.js';

export const buyerRouter = Router();

const buyerLimiter = rateLimit({ name: 'buyer-auth', windowMs: 60_000, max: 15 });

const normalizePhone9 = (v: unknown) => {
  const d = String(v ?? '').replace(/\D/g, '');
  const n = d.length === 11 && d.startsWith('51') ? d.slice(2) : d;
  return /^9\d{8}$/.test(n) ? n : null;
};

interface BuyerRow {
  id: string;
  user_id: string | null;
  phone: string;
  full_name: string;
  email: string | null;
  whatsapp_authorized: boolean;
  preferences_json: string;
  status: string;
  pin_hash: string;
  pin_failed_attempts: number;
  pin_locked_until: string | null;
  access_token_hash: string | null;
  token_expires_at: string | null;
  created_at: string;
}

async function requireBuyer(req: Request, res: Response): Promise<BuyerRow | null> {
  const id = headerString(req, 'x-buyer-id');
  const token = headerString(req, 'x-buyer-token');
  if (!id || !token) {
    fail(res, 401, 'BUYER_AUTH_REQUIRED', 'Inicia sesión como comprador para continuar.');
    return null;
  }
  const row = (await db.prepare('SELECT * FROM buyer_profiles WHERE id = ?').get(id)) as BuyerRow | undefined;
  const hash = sha256Hex(token);
  const ok =
    !!row?.access_token_hash &&
    row.access_token_hash.length === hash.length &&
    crypto.timingSafeEqual(Buffer.from(row.access_token_hash), Buffer.from(hash));
  const fresh = !row?.token_expires_at || new Date(row.token_expires_at) > new Date();
  if (!ok || !fresh || row.status === 'CLOSED') {
    fail(res, 401, 'BUYER_AUTH_REQUIRED', 'Tu sesión de comprador venció. Vuelve a ingresar con tu PIN.');
    return null;
  }
  // H8 / #25: Verificar que el dispositivo actual del comprador no haya sido revocado.
  const devId = headerString(req, 'x-device-id');
  if (devId) {
    const dev = (await db
      .prepare('SELECT revoked_at FROM buyer_devices WHERE buyer_id = ? AND device_id = ? LIMIT 1')
      .get(row.id, devId)) as { revoked_at: string | null } | undefined;
    if (dev?.revoked_at) {
      fail(res, 401, 'BUYER_AUTH_REQUIRED', 'Este dispositivo fue desvinculado de tu cuenta de comprador.');
      return null;
    }
  }
  return row;
}

function buyerView(b: BuyerRow) {
  let preferences: Record<string, unknown> = {};
  try {
    preferences = JSON.parse(b.preferences_json || '{}');
  } catch {
    preferences = {};
  }
  return {
    id: b.id,
    phone: b.phone,
    full_name: b.full_name,
    email: b.email,
    whatsapp_authorized: Boolean(b.whatsapp_authorized),
    status: b.status,
    preferences,
    cards: {
      balance: {
        locked: true,
        label: 'Próximamente: compra saldo con tu tarjeta o billetera',
        model: 'PREPAID_STORE_CREDIT_NO_WITHDRAWAL'
      },
      shopping_agent: {
        locked: true,
        label: 'Próximamente: tu agente comprará por ti según tus preferencias'
      },
      preferences: {
        locked: false,
        active: true
      }
    },
    created_at: b.created_at
  };
}

// U1–U5 · Registro completo del comprador en lista de espera
buyerRouter.post('/register', buyerLimiter, async (req, res) => {
  const b = (req.body ?? {}) as Record<string, any>;
  const p9 = normalizePhone9(b.phone);
  if (!p9) return fail(res, 422, 'PHONE_INVALID', 'Ingresa un celular peruano de 9 dígitos.');
  const phone = `+51${p9}`;

  const fullName = typeof b.full_name === 'string' ? b.full_name.trim().slice(0, 100) : '';
  if (fullName.length < 2) return fail(res, 422, 'NAME_REQUIRED', 'Ingresa tu nombre para continuar.');

  const email = typeof b.email === 'string' && b.email.trim() ? b.email.trim().toLowerCase().slice(0, 120) : null;
  if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email)) {
    return fail(res, 422, 'EMAIL_INVALID', 'Ingresa un correo electrónico válido.');
  }

  const pin = typeof b.pin === 'string' ? b.pin : '';
  const pinErr = pinProblem(pin, { phone: p9 });
  if (pinErr) return fail(res, 422, 'PIN_WEAK', pinErr);

  const existing = (await db.prepare('SELECT id FROM buyer_profiles WHERE phone = ?').get(phone)) as { id: string } | undefined;
  if (existing) {
    return fail(res, 409, 'BUYER_ALREADY_REGISTERED', 'Este celular ya está registrado en la lista de espera. Inicia sesión con tu PIN.');
  }

  const prefs = {
    categories: Array.isArray(b.preferences?.categories) ? b.preferences.categories.map((x: unknown) => String(x).slice(0, 40)).slice(0, 12) : [],
    brands_or_tastes: typeof b.preferences?.brands_or_tastes === 'string' ? b.preferences.brands_or_tastes.trim().slice(0, 300) : '',
    restrictions: typeof b.preferences?.restrictions === 'string' ? b.preferences.restrictions.trim().slice(0, 300) : '',
    frequency: typeof b.preferences?.frequency === 'string' ? b.preferences.frequency.trim().slice(0, 60) : 'SEMANAL'
  };

  const buyerId = 'buy_' + uuidv4().substring(0, 10);
  const token = randomToken(32);
  const expiresAt = addHours(new Date(), 90 * 24).toISOString();
  const ts = nowIso();

  // Si el número ya existe como Comercio, no duplicamos users; vinculamos a buyer_profiles sin conflicto.
  const existingUser = (await db.prepare('SELECT id FROM users WHERE phone = ?').get(phone)) as { id: string } | undefined;
  let userId: string | null = null;
  if (!existingUser) {
    userId = 'usr_' + uuidv4().substring(0, 10);
    await db
      .prepare(
        `INSERT INTO users (id, phone, role, status, first_name, last_name, terms_accepted_at, privacy_accepted_at)
         VALUES (?, ?, 'BUYER', 'ACTIVE', ?, '', ?, ?)`
      )
      .run(userId, phone, fullName.split(' ')[0], ts, ts);
  }

  await db
    .prepare(
      `INSERT INTO buyer_profiles (id, user_id, phone, full_name, email, whatsapp_authorized, preferences_json, status, pin_hash, access_token_hash, token_expires_at, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, 'WAITLIST', ?, ?, ?, ?, ?)`
    )
    .run(
      buyerId,
      userId,
      phone,
      fullName,
      email,
      b.whatsapp_authorized !== false,
      JSON.stringify(prefs),
      hashPin(pin),
      sha256Hex(token),
      expiresAt,
      ts,
      ts
    );

  await audit({ actorType: 'MERCHANT', actorId: buyerId, action: 'BUYER_REGISTERED', result: 'OK', ip: clientIp(req) });
  const deviceId = typeof b.device_id === 'string' && b.device_id.trim() ? b.device_id.trim().slice(0, 64) : 'dev_buyer_default';
  const deviceLabel = typeof b.device_label === 'string' && b.device_label.trim() ? b.device_label.trim().slice(0, 60) : 'Este dispositivo';
  await db
    .prepare(
      `INSERT INTO buyer_devices (id, buyer_id, device_id, device_label, last_ip, last_seen_at)
       VALUES (?, ?, ?, ?, ?, ?)
       ON CONFLICT (buyer_id, device_id) DO UPDATE SET last_ip = excluded.last_ip, last_seen_at = excluded.last_seen_at, revoked_at = NULL`
    )
    .run('bdev_' + uuidv4().substring(0, 10), buyerId, deviceId, deviceLabel, clientIp(req), ts);

  const created = (await db.prepare('SELECT * FROM buyer_profiles WHERE id = ?').get(buyerId)) as BuyerRow;

  res.status(201).json({
    buyer_id: buyerId,
    buyer_token: token,
    buyer: buyerView(created)
  });
});

// Login directo de comprador (también invocado desde A2/A3)
buyerRouter.post('/login', buyerLimiter, async (req, res) => {
  const p9 = normalizePhone9(req.body?.phone);
  const pin = typeof req.body?.pin === 'string' ? req.body.pin : '';
  if (!p9) return fail(res, 422, 'PHONE_INVALID', 'Ingresa un celular de 9 dígitos.');

  const buyer = (await db.prepare('SELECT * FROM buyer_profiles WHERE phone = ?').get(`+51${p9}`)) as BuyerRow | undefined;
  if (!buyer || buyer.status === 'CLOSED') {
    return fail(res, 404, 'BUYER_NOT_FOUND', 'No encontramos una cuenta de comprador con ese número.');
  }

  const now = new Date();
  if (buyer.pin_locked_until && new Date(buyer.pin_locked_until) > now) {
    const minutes = Math.ceil((new Date(buyer.pin_locked_until).getTime() - now.getTime()) / 60_000);
    return fail(res, 423, 'PIN_LOCKED', `Bloqueamos el PIN por varios intentos fallidos. Inténtalo en ${minutes} min.`, { locked_until: buyer.pin_locked_until });
  }

  if (!/^\d{6}$/.test(pin) || !verifyPin(pin, buyer.pin_hash)) {
    const bumped = (await db
      .prepare('UPDATE buyer_profiles SET pin_failed_attempts = pin_failed_attempts + 1 WHERE id = ? RETURNING pin_failed_attempts')
      .get(buyer.id)) as { pin_failed_attempts: number } | undefined;
    const attempts = bumped?.pin_failed_attempts ?? (buyer.pin_failed_attempts || 0) + 1;
    if (attempts >= config.pinMaxAttempts) {
      const lockedUntil = addMinutes(now, config.pinLockMinutes).toISOString();
      await db.prepare('UPDATE buyer_profiles SET pin_failed_attempts = 0, pin_locked_until = ? WHERE id = ?').run(lockedUntil, buyer.id);
      return fail(res, 423, 'PIN_LOCKED', `Bloqueamos el PIN por ${config.pinLockMinutes} min por varios intentos fallidos.`, { locked_until: lockedUntil });
    }
    const left = config.pinMaxAttempts - attempts;
    return fail(res, 401, 'PIN_INVALID', `PIN incorrecto. Te queda${left === 1 ? '' : 'n'} ${left} intento${left === 1 ? '' : 's'}.`, { attempts_left: left });
  }

  const token = randomToken(32);
  const expiresAt = addHours(now, 90 * 24).toISOString();
  const deviceId = typeof req.body?.device_id === 'string' && req.body.device_id.trim() ? req.body.device_id.trim().slice(0, 64) : 'dev_buyer_default';
  const deviceLabel = typeof req.body?.device_label === 'string' && req.body.device_label.trim() ? req.body.device_label.trim().slice(0, 60) : 'Este dispositivo';
  const existingDev = (await db
    .prepare('SELECT revoked_at FROM buyer_devices WHERE buyer_id = ? AND device_id = ?')
    .get(buyer.id, deviceId)) as { revoked_at: string | null } | undefined;
  if (existingDev?.revoked_at) {
    return fail(res, 403, 'DEVICE_REVOKED', 'Este dispositivo fue desvinculado de tu cuenta de comprador.');
  }
  await db
    .prepare('UPDATE buyer_profiles SET access_token_hash = ?, token_expires_at = ?, pin_failed_attempts = 0, pin_locked_until = NULL, updated_at = ? WHERE id = ?')
    .run(sha256Hex(token), expiresAt, nowIso(), buyer.id);
  await db
    .prepare(
      `INSERT INTO buyer_devices (id, buyer_id, device_id, device_label, last_ip, last_seen_at)
       VALUES (?, ?, ?, ?, ?, ?)
       ON CONFLICT (buyer_id, device_id) DO UPDATE SET last_ip = excluded.last_ip, last_seen_at = excluded.last_seen_at`
    )
    .run('bdev_' + uuidv4().substring(0, 10), buyer.id, deviceId, deviceLabel, clientIp(req), nowIso());

  res.status(201).json({
    role: 'BUYER',
    buyer_id: buyer.id,
    buyer_token: token,
    buyer: buyerView(buyer)
  });
});

// U6 · Inicio del comprador (en lista de espera)
buyerRouter.get('/me', async (req, res) => {
  const buyer = await requireBuyer(req, res);
  if (!buyer) return;
  res.json(buyerView(buyer));
});

// U7 · Mis preferencias (editables)
buyerRouter.put('/preferences', async (req, res) => {
  const buyer = await requireBuyer(req, res);
  if (!buyer) return;
  const b = (req.body ?? {}) as Record<string, any>;
  const prefs = {
    categories: Array.isArray(b.categories) ? b.categories.map((x: unknown) => String(x).slice(0, 40)).slice(0, 12) : [],
    brands_or_tastes: typeof b.brands_or_tastes === 'string' ? b.brands_or_tastes.trim().slice(0, 300) : '',
    restrictions: typeof b.restrictions === 'string' ? b.restrictions.trim().slice(0, 300) : '',
    frequency: typeof b.frequency === 'string' ? b.frequency.trim().slice(0, 60) : 'SEMANAL'
  };
  await db
    .prepare('UPDATE buyer_profiles SET preferences_json = ?, updated_at = ? WHERE id = ?')
    .run(JSON.stringify(prefs), nowIso(), buyer.id);
  const updated = (await db.prepare('SELECT * FROM buyer_profiles WHERE id = ?').get(buyer.id)) as BuyerRow;
  res.json(buyerView(updated));
});

// U8 · Actualizar datos básicos y WhatsApp
buyerRouter.put('/profile', async (req, res) => {
  const buyer = await requireBuyer(req, res);
  if (!buyer) return;
  const b = (req.body ?? {}) as Record<string, any>;
  const fullName = typeof b.full_name === 'string' && b.full_name.trim().length >= 2 ? b.full_name.trim().slice(0, 100) : buyer.full_name;
  const email = typeof b.email === 'string' ? (b.email.trim().toLowerCase().slice(0, 120) || null) : buyer.email;
  const whatsappAuth = typeof b.whatsapp_authorized === 'boolean' ? b.whatsapp_authorized : buyer.whatsapp_authorized;
  await db
    .prepare('UPDATE buyer_profiles SET full_name = ?, email = ?, whatsapp_authorized = ?, updated_at = ? WHERE id = ?')
    .run(fullName, email, whatsappAuth, nowIso(), buyer.id);
  const updated = (await db.prepare('SELECT * FROM buyer_profiles WHERE id = ?').get(buyer.id)) as BuyerRow;
  res.json(buyerView(updated));
});

// U8 · Cambiar PIN del comprador (H8: con bloqueo de intentos, validación teléfono y rotación de token)
buyerRouter.post('/pin/change', buyerLimiter, async (req, res) => {
  const buyer = await requireBuyer(req, res);
  if (!buyer) return;
  const now = new Date();
  if (buyer.pin_locked_until && new Date(buyer.pin_locked_until) > now) {
    const minutes = Math.ceil((new Date(buyer.pin_locked_until).getTime() - now.getTime()) / 60_000);
    return fail(res, 423, 'PIN_LOCKED', `Bloqueamos el PIN por varios intentos fallidos. Inténtalo en ${minutes} min.`, { locked_until: buyer.pin_locked_until });
  }
  const currentPin = typeof req.body?.current_pin === 'string' ? req.body.current_pin : '';
  const newPin = typeof req.body?.new_pin === 'string' ? req.body.new_pin : '';
  if (!/^\d{6}$/.test(currentPin) || !verifyPin(currentPin, buyer.pin_hash)) {
    const bumped = (await db
      .prepare('UPDATE buyer_profiles SET pin_failed_attempts = pin_failed_attempts + 1 WHERE id = ? RETURNING pin_failed_attempts')
      .get(buyer.id)) as { pin_failed_attempts: number } | undefined;
    const attempts = bumped?.pin_failed_attempts ?? (buyer.pin_failed_attempts || 0) + 1;
    if (attempts >= config.pinMaxAttempts) {
      const lockedUntil = addMinutes(now, config.pinLockMinutes).toISOString();
      await db.prepare('UPDATE buyer_profiles SET pin_failed_attempts = 0, pin_locked_until = ? WHERE id = ?').run(lockedUntil, buyer.id);
      return fail(res, 423, 'PIN_LOCKED', `Bloqueamos el PIN por ${config.pinLockMinutes} min por varios intentos fallidos.`, { locked_until: lockedUntil });
    }
    return fail(res, 401, 'PIN_INVALID', 'Tu PIN actual no es correcto.');
  }
  const prob = pinProblem(newPin, { phone: buyer.phone.slice(-9) });
  if (prob) return fail(res, 422, 'PIN_WEAK', prob);
  if (currentPin === newPin) return fail(res, 422, 'PIN_SAME', 'El nuevo PIN debe ser distinto al actual.');

  const nextToken = randomToken(32);
  await db
    .prepare('UPDATE buyer_profiles SET pin_hash = ?, access_token_hash = ?, token_expires_at = ?, pin_failed_attempts = 0, pin_locked_until = NULL, updated_at = ? WHERE id = ?')
    .run(hashPin(newPin), sha256Hex(nextToken), addHours(now, 90 * 24).toISOString(), nowIso(), buyer.id);
  await audit({ actorType: 'MERCHANT', actorId: buyer.id, action: 'BUYER_PIN_CHANGED', result: 'OK', ip: clientIp(req) });
  res.json({ changed: true, buyer_token: nextToken });
});

// U8 · Listar y desvincular dispositivos del comprador
buyerRouter.get('/devices', async (req, res) => {
  const buyer = await requireBuyer(req, res);
  if (!buyer) return;
  const rows = await db
    .prepare('SELECT id, device_id, device_label, last_ip, last_seen_at, revoked_at FROM buyer_devices WHERE buyer_id = ? ORDER BY last_seen_at DESC')
    .all(buyer.id);
  res.json({ data: rows });
});

buyerRouter.post('/devices/:id/revoke', async (req, res) => {
  const buyer = await requireBuyer(req, res);
  if (!buyer) return;
  await db
    .prepare('UPDATE buyer_devices SET revoked_at = ? WHERE id = ? AND buyer_id = ?')
    .run(nowIso(), req.params.id, buyer.id);
  res.json({ revoked: true });
});

// U8 · Cerrar sesión comprador
buyerRouter.post('/logout', async (req, res) => {
  const buyer = await requireBuyer(req, res);
  if (!buyer) return;
  await db.prepare('UPDATE buyer_profiles SET access_token_hash = NULL, token_expires_at = NULL WHERE id = ?').run(buyer.id);
  res.status(204).end();
});

// U8 / APK-062 · Solicitud de eliminación de cuenta comprador (Ley 29733)
buyerRouter.post('/account/delete', async (req, res) => {
  const buyer = await requireBuyer(req, res);
  if (!buyer) return;
  const id = 'del_' + uuidv4().substring(0, 10);
  const reason = typeof req.body?.reason === 'string' ? req.body.reason.trim().slice(0, 300) : 'USER_REQUESTED';
  await db.tx(async () => {
    await db
      .prepare('INSERT INTO account_deletion_requests (id, actor_type, actor_id, reason, status, requested_at) VALUES (?, \'BUYER\', ?, ?, \'REQUESTED\', ?)')
      .run(id, buyer.id, reason, nowIso());
    await db
      .prepare("UPDATE buyer_profiles SET status = 'CLOSED', access_token_hash = NULL, token_expires_at = NULL, updated_at = ? WHERE id = ?")
      .run(nowIso(), buyer.id);
  });
  res.status(201).json({ request_id: id, status: 'REQUESTED', message: 'Tu cuenta de comprador fue cerrada y tu solicitud ARCO quedó registrada.' });
});
