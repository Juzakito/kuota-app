// Sesiones del comercio, proveedor y comprador: login con PIN, refresh, step-up, cambio de PIN, congelamiento e integridad del dispositivo.
import { Router, type Request, type Response } from 'express';
import { paymentsDb as db, db as coreDb } from '../../db/client.js';
import { config } from '../../security/config.js';
import { hashPin, pinProblem, randomId, randomToken, safeEqual, sha256Hex, verifyPin } from '../../security/crypto.js';
import { audit } from '../../security/audit.js';
import {
  checkPin,
  credentialFor,
  getDevice,
  getMerchant,
  grantStepUp,
  isStudioDeviceId,
  isValidDeviceId,
  issueSession,
  linkDevice,
  requireMerchant,
  resolveClaimedMerchant,
  issueIdentityToken,
  issueRefreshToken,
  rotateRefreshToken,
  revokeAllRefreshTokens,
  revokeBiometricKeys,
  revokeDeviceIdentityToken,
  revokeDeviceRefreshTokens,
  isMerchantAccountClosed,
  merchantTokenRequired,
  revokeIdentityTokens,
  revokeSessions,
  verifyIdentityToken
} from '../../security/auth.js';
import { verifyPlayIntegrityToken } from '../../integrations/playIntegrity.js';
import { integrityGate, verifyRequestPlayIntegrity } from '../../security/playIntegrity.js';
import { alertMerchant, alertProvider } from '../../security/events.js';
import { clientIp, fail, headerString } from '../../security/http.js';
import { clearStudioAuthCookies, setStudioAuthCookies, studioCookieValue } from '../../security/studioCookies.js';
import { addHours, addMinutes, nowIso } from '../../security/time.js';
import { authLimiter, deviceHydrateLimiter } from './limiters.js';

export const sessionRouter = Router();

// Valida que el merchant_id del header (o cookie HttpOnly de Studio) siga existiendo en la DB (sin fallback a Carlos).
// La app y Kuota Studio lo llaman al arrancar para detectar sesiones activas u obsoletas.
sessionRouter.get('/me', async (req, res) => {
  const claimed = headerString(req, 'x-merchant-id') || studioCookieValue(req, 'merchantId');
  if (!claimed) return fail(res, 401, 'NOT_AUTHENTICATED', 'No hay sesión activa.');
  const merchant = await getMerchant(claimed);
  if (!merchant) return fail(res, 404, 'SESSION_EXPIRED', 'La sesión expiró. Vuelve a iniciar sesión.');
  if (merchantTokenRequired() && !(await verifyIdentityToken(req, merchant.id))) {
    return fail(res, 401, 'MERCHANT_AUTH_REQUIRED', 'Tu sesión no es válida. Vuelve a iniciar sesión.');
  }
  res.json({ merchant_id: merchant.id, business_name: merchant.business_name });
});


// Abrir sesión: PIN + dispositivo. Sesión corta (15 min) ligada al dispositivo.
// Login de proveedores: mismo teléfono + PIN. Devuelve el id y un token NUEVO (el anterior deja de valer:
// una sola sesión por cuenta). Responde por sí mismo y devuelve true si el teléfono es de un proveedor.
async function providerLogin(req: Request, res: Response): Promise<boolean> {
  const phone = typeof req.body?.phone === 'string' ? req.body.phone.replace(/[^0-9]/g, '').slice(-9) : '';
  if (phone.length !== 9) return false;
  const prov = await coreDb.get<{
    id: string; legal_name: string | null; kyc_status: string | null; pin_hash: string | null;
    pin_failed_attempts: number; pin_locked_until: string | null;
  }>(
    `SELECT id, legal_name, kyc_status, pin_hash, pin_failed_attempts, pin_locked_until FROM provider_profiles
     WHERE right(regexp_replace(coalesce(whatsapp, ''), '[^0-9]', '', 'g'), 9) = ? ORDER BY created_at DESC LIMIT 1`,
    phone
  );
  if (!prov) return false;
  const ip = clientIp(req);
  const now = new Date();
  if (prov.pin_locked_until && new Date(prov.pin_locked_until) > now) {
    const minutes = Math.ceil((new Date(prov.pin_locked_until).getTime() - now.getTime()) / 60_000);
    fail(res, 423, 'PIN_LOCKED', `Bloqueamos el PIN por varios intentos fallidos. Inténtalo en ${minutes} min.`, { locked_until: prov.pin_locked_until });
    return true;
  }
  if (!prov.pin_hash) {
    fail(res, 409, 'PIN_NOT_CONFIGURED', 'Tu registro no terminó: no llegaste a crear tu PIN. Regístrate de nuevo o escríbenos por WhatsApp.');
    return true;
  }
  const pin = req.body?.pin;
  if (typeof pin !== 'string' || !/^\d{6}$/.test(pin) || !(await verifyPin(pin, prov.pin_hash))) {
    const bumped = await coreDb.get<{ pin_failed_attempts: number }>(
      'UPDATE provider_profiles SET pin_failed_attempts = pin_failed_attempts + 1 WHERE id = ? RETURNING pin_failed_attempts',
      prov.id
    );
    const attempts = bumped?.pin_failed_attempts ?? prov.pin_failed_attempts + 1;
    if (attempts >= config.pinMaxAttempts) {
      const lockedUntil = addMinutes(now, config.pinLockMinutes).toISOString();
      await coreDb.run('UPDATE provider_profiles SET pin_failed_attempts = 0, pin_locked_until = ? WHERE id = ?', lockedUntil, prov.id);
      await audit({ actorType: 'MERCHANT', actorId: prov.id, action: 'PIN_LOCKED', result: 'DENIED', ip, details: { role: 'PROVIDER' } });
      alertProvider(prov.id, 'PIN_LOCKED', 'Tu PIN fue bloqueado', `Demasiados intentos fallidos. Bloqueado ${config.pinLockMinutes} min. Si no fuiste tú, contáctanos.`);
      fail(res, 423, 'PIN_LOCKED', `Bloqueamos el PIN por ${config.pinLockMinutes} min por varios intentos fallidos.`, { locked_until: lockedUntil });
      return true;
    }
    const left = config.pinMaxAttempts - attempts;
    fail(res, 401, 'PIN_INVALID', `PIN incorrecto. Te queda${left === 1 ? '' : 'n'} ${left} intento${left === 1 ? '' : 's'}.`, { attempts_left: left });
    return true;
  }
  const token = randomToken(32);
  await coreDb.run(
    'UPDATE provider_profiles SET access_token_hash = ?, provider_token_expires_at = ?, pin_failed_attempts = 0, pin_locked_until = NULL WHERE id = ?',
    sha256Hex(token),
    addHours(new Date(), 90 * 24).toISOString(),
    prov.id
  );
  await audit({ actorType: 'MERCHANT', actorId: prov.id, action: 'SESSION_OPEN', result: 'OK', ip, details: { role: 'PROVIDER' } });
  res.status(201).json({
    role: 'PROVIDER',
    profiles: ['PROVIDER'],
    provider_id: prov.id,
    provider_token: token,
    business_name: prov.legal_name,
    kyc_status: prov.kyc_status
  });
  return true;
}

// Si el mismo teléfono también tiene perfil Provider y la clave coincide, se abre ese perfil con un token nuevo
// (así el cambio de perfil dentro de la app no vuelve a pedir la clave).
async function dualProviderLogin(phoneRaw: unknown, pin: unknown) {
  const phone = typeof phoneRaw === 'string' ? phoneRaw.replace(/[^0-9]/g, '').slice(-9) : '';
  if (phone.length !== 9 || typeof pin !== 'string') return null;
  const prov = await coreDb.get<{ id: string; legal_name: string | null; kyc_status: string | null; pin_hash: string | null; pin_locked_until: string | null }>(
    `SELECT id, legal_name, kyc_status, pin_hash, pin_locked_until FROM provider_profiles
     WHERE right(regexp_replace(coalesce(whatsapp, ''), '[^0-9]', '', 'g'), 9) = ? ORDER BY created_at DESC LIMIT 1`,
    phone
  );
  if (!prov?.pin_hash || (prov.pin_locked_until && new Date(prov.pin_locked_until) > new Date())) return null;
  if (!(await verifyPin(pin, prov.pin_hash))) return null;
  const token = randomToken(32);
  await coreDb.run('UPDATE provider_profiles SET access_token_hash = ?, provider_token_expires_at = ? WHERE id = ?', sha256Hex(token), addHours(new Date(), 90 * 24).toISOString(), prov.id);
  return { provider_id: prov.id, provider_token: token, business_name: prov.legal_name, kyc_status: prov.kyc_status };
}

// Login v2 de Comprador cuando el número solo tiene cuenta de comprador (o también tiene comercio → A3).
async function buyerLoginDirect(req: Request, res: Response): Promise<boolean> {
  const phone = typeof req.body?.phone === 'string' ? req.body.phone.replace(/[^0-9]/g, '').slice(-9) : '';
  if (phone.length !== 9) return false;
  const buyer = await coreDb.get<{
    id: string; full_name: string; status: string; pin_hash: string;
    pin_failed_attempts: number; pin_locked_until: string | null;
  }>(
    `SELECT id, full_name, status, pin_hash, pin_failed_attempts, pin_locked_until FROM buyer_profiles
     WHERE right(regexp_replace(coalesce(phone, ''), '[^0-9]', '', 'g'), 9) = ? AND status <> 'CLOSED' LIMIT 1`,
    phone
  );
  if (!buyer) return false;
  const now = new Date();
  if (buyer.pin_locked_until && new Date(buyer.pin_locked_until) > now) {
    const minutes = Math.ceil((new Date(buyer.pin_locked_until).getTime() - now.getTime()) / 60_000);
    fail(res, 423, 'PIN_LOCKED', `Bloqueamos el PIN por varios intentos fallidos. Inténtalo en ${minutes} min.`, { locked_until: buyer.pin_locked_until });
    return true;
  }
  const pin = req.body?.pin;
  if (typeof pin !== 'string' || !/^\d{6}$/.test(pin) || !(await verifyPin(pin, buyer.pin_hash))) {
    const bumped = await coreDb.get<{ pin_failed_attempts: number }>(
      'UPDATE buyer_profiles SET pin_failed_attempts = pin_failed_attempts + 1 WHERE id = ? RETURNING pin_failed_attempts',
      buyer.id
    );
    const attempts = bumped?.pin_failed_attempts ?? (buyer.pin_failed_attempts || 0) + 1;
    if (attempts >= config.pinMaxAttempts) {
      const lockedUntil = addMinutes(now, config.pinLockMinutes).toISOString();
      await coreDb.run('UPDATE buyer_profiles SET pin_failed_attempts = 0, pin_locked_until = ? WHERE id = ?', lockedUntil, buyer.id);
      fail(res, 423, 'PIN_LOCKED', `Bloqueamos el PIN por ${config.pinLockMinutes} min por varios intentos fallidos.`, { locked_until: lockedUntil });
      return true;
    }
    const left = config.pinMaxAttempts - attempts;
    fail(res, 401, 'PIN_INVALID', `PIN incorrecto. Te queda${left === 1 ? '' : 'n'} ${left} intento${left === 1 ? '' : 's'}.`, { attempts_left: left });
    return true;
  }
  const reqDevId = typeof req.body?.device_id === 'string' && req.body.device_id.trim() ? req.body.device_id.trim().slice(0, 64) : null;
  if (reqDevId) {
    const existingDev = await coreDb.get<{ revoked_at: string | null }>(
      'SELECT revoked_at FROM buyer_devices WHERE buyer_id = ? AND device_id = ?',
      buyer.id,
      reqDevId
    );
    if (existingDev?.revoked_at) {
      fail(res, 403, 'DEVICE_REVOKED', 'Este dispositivo fue desvinculado de tu cuenta de comprador.');
      return true;
    }
    const label = typeof req.body?.device_label === 'string' && req.body.device_label.trim() ? req.body.device_label.trim().slice(0, 60) : 'Este dispositivo';
    await coreDb.run(
      `INSERT INTO buyer_devices (id, buyer_id, device_id, device_label, last_ip, last_seen_at)
       VALUES (?, ?, ?, ?, ?, ?)
       ON CONFLICT (buyer_id, device_id) DO UPDATE SET last_ip = excluded.last_ip, last_seen_at = excluded.last_seen_at`,
      randomId('bdev', 8),
      buyer.id,
      reqDevId,
      label,
      clientIp(req),
      nowIso()
    );
  }
  const token = randomToken(32);
  await coreDb.run(
    'UPDATE buyer_profiles SET access_token_hash = ?, token_expires_at = ?, pin_failed_attempts = 0, pin_locked_until = NULL WHERE id = ?',
    sha256Hex(token),
    addHours(now, 90 * 24).toISOString(),
    buyer.id
  );
  res.status(201).json({
    role: 'BUYER',
    accounts: ['BUYER'],
    buyer_id: buyer.id,
    buyer_token: token,
    buyer: { id: buyer.id, full_name: buyer.full_name, status: buyer.status }
  });
  return true;
}

async function dualBuyerLogin(phoneRaw: unknown, pin: unknown) {
  const phone = typeof phoneRaw === 'string' ? phoneRaw.replace(/[^0-9]/g, '').slice(-9) : '';
  if (phone.length !== 9 || typeof pin !== 'string') return null;
  const buyer = await coreDb.get<{ id: string; full_name: string; status: string; pin_hash: string; pin_locked_until: string | null }>(
    `SELECT id, full_name, status, pin_hash, pin_locked_until FROM buyer_profiles
     WHERE right(regexp_replace(coalesce(phone, ''), '[^0-9]', '', 'g'), 9) = ? AND status <> 'CLOSED' LIMIT 1`,
    phone
  );
  if (!buyer?.pin_hash || (buyer.pin_locked_until && new Date(buyer.pin_locked_until) > new Date())) return null;
  if (!(await verifyPin(pin, buyer.pin_hash))) return null;
  const token = randomToken(32);
  await coreDb.run(
    'UPDATE buyer_profiles SET access_token_hash = ?, token_expires_at = ? WHERE id = ?',
    sha256Hex(token),
    addHours(new Date(), 90 * 24).toISOString(),
    buyer.id
  );
  return { buyer_id: buyer.id, buyer_token: token, full_name: buyer.full_name, status: buyer.status };
}

// Emite la sesión completa de un comercio ya autenticado con PIN: access token corto, token de identidad
// del dispositivo, refresh token y cookies HttpOnly para Kuota Studio. La comparten el login normal y la
// re-vinculación de un equipo, para que las dos abran exactamente la misma sesión.
async function openMerchantSession(
  req: Request,
  res: Response,
  merchant: { id: string; phone?: string | null },
  deviceId: string,
  entry: { action: string; details?: Record<string, unknown>; isNew?: boolean; cooldownUntil?: string | null }
) {
  const ip = clientIp(req);
  const session = await issueSession(merchant.id, deviceId);
  const identityToken = await issueIdentityToken(merchant.id, deviceId);
  // Política de sesión acotada por canal: 1 POS móvil + 1 Kuota Studio de escritorio simultáneos
  // para que la sincronización en vivo Studio ↔ App móvil funcione sin expulsarse entre sí.
  // Un segundo móvil sigue cerrando al móvil anterior; un segundo Studio cierra al Studio anterior.
  // CORE-14: derivar revokeScope solo desde el deviceId del servidor (nunca del header X-Kuota-Client falsificable).
  const isStudioClient = isStudioDeviceId(deviceId);
  const revokeScope = isStudioClient ? 'studio' : 'mobile';
  const closedElsewhere = await revokeSessions(merchant.id, { exceptDeviceId: deviceId, scope: revokeScope });
  await revokeIdentityTokens(merchant.id, deviceId, revokeScope);
  await revokeDeviceRefreshTokens(merchant.id, deviceId);
  await revokeAllRefreshTokens(merchant.id, deviceId, revokeScope);
  const refreshToken = await issueRefreshToken(merchant.id, deviceId);
  await audit({
    actorType: 'MERCHANT',
    actorId: merchant.id,
    action: entry.action,
    target: session.sessionId,
    result: 'OK',
    ip,
    deviceId,
    details: { ...(entry.details ?? {}), sessions_closed_elsewhere: closedElsewhere }
  });
  // H7: Derivar teléfono solo de la cuenta verificada del comercio (nunca req.body.phone).
  const merchantUser = await coreDb.get<{ phone: string | null }>(
    'SELECT u.phone FROM merchant_profiles m LEFT JOIN users u ON u.id = m.user_id WHERE m.id = ?',
    merchant.id
  );
  const verifiedPhone = merchant.phone ?? merchantUser?.phone ?? null;
  const dual = verifiedPhone ? await dualProviderLogin(verifiedPhone, req.body?.pin) : null;
  const dualBuyer = verifiedPhone ? await dualBuyerLogin(verifiedPhone, req.body?.pin) : null;
  if (isStudioClient) {
    setStudioAuthCookies(res, {
      merchantId: merchant.id,
      deviceId,
      identityToken,
      accessToken: session.accessToken,
      refreshToken
    });
  }
  res.status(201).json({
    access_token: session.accessToken,
    token_type: 'Bearer',
    expires_at: session.expiresAt,
    merchant_id: merchant.id,
    identity_token: identityToken,
    refresh_token: refreshToken,
    profiles: dual ? ['EMPRENDEDOR', 'PROVIDER'] : ['EMPRENDEDOR'],
    accounts: dualBuyer ? ['COMMERCE', 'BUYER'] : ['COMMERCE'],
    provider: dual,
    buyer: dualBuyer,
    device: { new_device: entry.isNew === true, cooldown_until: entry.cooldownUntil ?? null }
  });
}

sessionRouter.post('/sessions', authLimiter, async (req, res) => {
  const pi = await verifyRequestPlayIntegrity(req, 'AUTH_SESSION');
  if (!pi.allowed) {
    return fail(res, 403, 'PLAY_INTEGRITY_FAILED', 'Solo puedes iniciar sesión desde la app oficial de Kuota instalada desde Google Play.');
  }
  const merchant = await resolveClaimedMerchant(req);
  if (!merchant) {
    if (await providerLogin(req, res)) return;
    if (await buyerLoginDirect(req, res)) return;
    return fail(res, 404, 'MERCHANT_NOT_FOUND', 'No encontramos una cuenta con ese número.');
  }
  if (await isMerchantAccountClosed(merchant.id)) {
    return fail(res, 403, 'ACCOUNT_CLOSED', 'Esta cuenta fue cerrada o está en proceso de eliminación.');
  }
  const { device_id: deviceId } = req.body ?? {};
  if (!isValidDeviceId(deviceId)) return fail(res, 422, 'DEVICE_ID_INVALID', 'Identificador de dispositivo inválido.');
  const label = typeof req.body?.device_label === 'string' ? req.body.device_label.replace(/[\u0000-\u001f<>]/g, '').slice(0, 60) : null;
  const ip = clientIp(req);

  const existing = await getDevice(merchant.id, deviceId);
  const deviceRevoked = Boolean(existing?.revoked_at);
  // El PIN se valida siempre primero: un equipo revocado no es una puerta abierta, pero tampoco delata
  // si el PIN es correcto. Un PIN errado devuelve el mismo error de siempre.
  const check = await checkPin(merchant.id, req.body?.pin, { ip, deviceId, purpose: 'SESSION_OPEN' });
  if (!check.ok) return fail(res, check.status, check.code, check.message, check.extra);
  if (deviceRevoked) {
    // PIN correcto en un equipo que el titular desvinculó: no se abre sesión, pero ya no hay callejón sin
    // salida. La única vía es POST /auth/sessions/relink, con confirmación explícita.
    await audit({ actorType: 'MERCHANT', actorId: merchant.id, action: 'SESSION_OPEN', result: 'DENIED', ip, deviceId, details: { reason: 'DEVICE_REVOKED', relink_required: true } });
    return fail(res, 409, 'DEVICE_RELINK_REQUIRED', 'Este dispositivo fue desvinculado de tu cuenta. Si eres tú, vuelve a vincularlo con tu PIN.', { relink_required: true });
  }

  const device = await linkDevice(merchant.id, deviceId, label, ip);
  if (device.revoked) return fail(res, 403, 'DEVICE_REVOKED', 'Este dispositivo fue desvinculado de tu cuenta.');
  await openMerchantSession(req, res, merchant, deviceId, {
    action: 'SESSION_OPEN',
    details: { new_device: device.isNew },
    isNew: device.isNew,
    cooldownUntil: device.cooldownUntil
  });
});

// Re-vinculación explícita de un equipo que el titular desvinculó (antes era irreversible).
// Reglas: PIN válido + confirmación explícita + una fila (merchant_id, device_id) ya existente y revocada.
// Nunca crea dispositivos, nunca toca filas de otro comercio y nunca borra la fila: se limpia revoked_at y
// se conserva el historial (first_seen_at, enfriamiento) para la auditoría y el anti-robo.
sessionRouter.post('/sessions/relink', authLimiter, async (req, res) => {
  const pi = await verifyRequestPlayIntegrity(req, 'AUTH_SESSION');
  if (!pi.allowed) {
    return fail(res, 403, 'PLAY_INTEGRITY_FAILED', 'Solo puedes iniciar sesión desde la app oficial de Kuota instalada desde Google Play.');
  }
  const merchant = await resolveClaimedMerchant(req);
  if (!merchant) return fail(res, 404, 'MERCHANT_NOT_FOUND', 'No encontramos una cuenta con ese número.');
  if (await isMerchantAccountClosed(merchant.id)) {
    return fail(res, 403, 'ACCOUNT_CLOSED', 'Esta cuenta fue cerrada o está en proceso de eliminación.');
  }
  const { device_id: deviceId } = req.body ?? {};
  if (!isValidDeviceId(deviceId)) return fail(res, 422, 'DEVICE_ID_INVALID', 'Identificador de dispositivo inválido.');
  if (req.body?.confirm_relink !== true) {
    return fail(res, 422, 'RELINK_CONFIRMATION_REQUIRED', 'Confirma que quieres volver a vincular este dispositivo.');
  }
  const ip = clientIp(req);
  // El PIN se valida antes de mirar el estado del equipo: sin PIN válido no se revela nada del dispositivo.
  const check = await checkPin(merchant.id, req.body?.pin, { ip, deviceId, purpose: 'DEVICE_RELINK' });
  if (!check.ok) return fail(res, check.status, check.code, check.message, check.extra);

  const existing = await getDevice(merchant.id, deviceId);
  if (!existing) {
    await audit({ actorType: 'MERCHANT', actorId: merchant.id, action: 'DEVICE_RELINKED', result: 'DENIED', ip, deviceId, details: { reason: 'DEVICE_NOT_LINKED' } });
    return fail(res, 404, 'DEVICE_NOT_LINKED', 'Este equipo nunca estuvo vinculado a tu cuenta. Inicia sesión normalmente para vincularlo.');
  }
  if (!existing.revoked_at) {
    return fail(res, 409, 'DEVICE_ALREADY_LINKED', 'Este equipo sigue vinculado a tu cuenta. Inicia sesión normalmente.');
  }
  const label = typeof req.body?.device_label === 'string' ? req.body.device_label.replace(/[\u0000-\u001f<>]/g, '').slice(0, 60) : null;
  const revived = await db.prepare(
    `UPDATE merchant_devices SET revoked_at = NULL, last_seen_at = ?, label = COALESCE(?, label)
     WHERE merchant_id = ? AND device_id = ? AND revoked_at IS NOT NULL`
  ).run(nowIso(), label, merchant.id, deviceId);
  if (revived.changes !== 1) {
    // Carrera con otra revocación o re-vinculación: no se abre sesión sobre un estado inesperado.
    return fail(res, 409, 'DEVICE_RELINK_FAILED', 'No pudimos volver a vincular este equipo. Inténtalo otra vez.');
  }
  // Misma alerta que el vínculo normal: un equipo que vuelve a entrar con el PIN es un evento que el
  // titular tiene que ver, sobre todo si la desvinculación fue por robo o extravío.
  await alertMerchant(
    merchant.id,
    'NEW_DEVICE',
    'Se volvió a vincular un dispositivo a tu cuenta',
    `${label || 'Un dispositivo'} volvió a ingresar con tu PIN después de haber sido desvinculado. Si no fuiste tú, cámbialo de inmediato desde Perfil › Dispositivos.`,
    deviceId
  );
  await openMerchantSession(req, res, merchant, deviceId, {
    action: 'DEVICE_RELINKED',
    details: { previous_revoked_at: existing.revoked_at },
    cooldownUntil: existing.cooldown_until
  });
});

// Cierra la sesión en todos los demás dispositivos (la de este sigue activa).
sessionRouter.post('/sessions/others/close', requireMerchant, async (req, res) => {
  const auth = req.auth!;
  const closed = await revokeSessions(auth.merchantId, { exceptDeviceId: auth.deviceId });
  await revokeIdentityTokens(auth.merchantId, auth.deviceId);
  await revokeAllRefreshTokens(auth.merchantId, auth.deviceId);
  await audit({ actorType: 'MERCHANT', actorId: auth.merchantId, action: 'SESSIONS_CLOSED_ELSEWHERE', result: 'OK', ip: clientIp(req), deviceId: auth.deviceId, details: { sessions_closed: closed } });
  res.json({ success: true, sessions_closed: closed });
});

sessionRouter.delete('/sessions/current', requireMerchant, async (req, res) => {
  const auth = req.auth!;
  await db.prepare('UPDATE merchant_sessions SET revoked_at = ? WHERE id = ? AND revoked_at IS NULL').run(nowIso(), auth.sessionId);
  await revokeDeviceIdentityToken(auth.merchantId, auth.deviceId);
  await revokeDeviceRefreshTokens(auth.merchantId, auth.deviceId);
  await audit({ actorType: 'MERCHANT', actorId: auth.merchantId, action: 'SESSION_CLOSE', target: auth.sessionId, result: 'OK', ip: clientIp(req), deviceId: auth.deviceId });
  if (String(req.headers['x-kuota-client'] || '').toLowerCase() === 'studio' || isStudioDeviceId(auth.deviceId)) {
    clearStudioAuthCookies(res);
  }
  res.status(204).end();
});

// Cierre tolerante para Kuota Studio (limpia siempre las cookies HttpOnly aunque el access_token corto ya haya vencido).
sessionRouter.post('/sessions/studio-logout', async (req, res) => {
  const mid = headerString(req, 'x-merchant-id') || studioCookieValue(req, 'merchantId');
  const did = headerString(req, 'x-device-id') || studioCookieValue(req, 'deviceId');
  if (mid && did && isStudioDeviceId(did) && (await verifyIdentityToken(req, mid))) {
    await revokeSessions(mid, { deviceId: did });
    await revokeDeviceIdentityToken(mid, did);
    await revokeDeviceRefreshTokens(mid, did);
    await audit({ actorType: 'MERCHANT', actorId: mid, action: 'SESSION_CLOSE', target: did, result: 'OK', ip: clientIp(req), deviceId: did });
  }
  clearStudioAuthCookies(res);
  res.status(204).end();
});

// Kuota v5.16 · Apertura silenciosa de sesión de cobros desde el dispositivo autenticado (sin volver a pedir PIN al tocar Cobrar).
sessionRouter.post('/sessions/from-device', deviceHydrateLimiter, async (req, res) => {
  const mid = headerString(req, 'x-merchant-id') || studioCookieValue(req, 'merchantId');
  const did = headerString(req, 'x-device-id') || studioCookieValue(req, 'deviceId');
  if (!mid || !did || !isValidDeviceId(did) || !(await verifyIdentityToken(req, mid))) {
    return fail(res, 401, 'DEVICE_AUTH_REQUIRED', 'Inicia sesión nuevamente en este dispositivo.');
  }
  if (await isMerchantAccountClosed(mid)) {
    return fail(res, 403, 'ACCOUNT_CLOSED', 'Esta cuenta fue cerrada o está en proceso de eliminación.');
  }
  const cred = await credentialFor(mid);
  if (cred?.locked_until && new Date(cred.locked_until) > new Date()) {
    return fail(res, 423, 'PIN_LOCKED', 'Tu cuenta está congelada o bloqueada temporalmente.');
  }
  const existing = await getDevice(mid, did);
  if (!existing || existing.revoked_at) {
    return fail(res, 403, 'DEVICE_REVOKED', 'Este dispositivo fue desvinculado de tu cuenta.');
  }
  const session = await issueSession(mid, did);
  await audit({ actorType: 'MERCHANT', actorId: mid, action: 'SESSION_FROM_DEVICE', target: session.sessionId, result: 'OK', ip: clientIp(req), deviceId: did });
  res.json({
    access_token: session.accessToken,
    token_type: 'Bearer',
    expires_at: session.expiresAt
  });
});

// Refresh del identity token y access token sin PIN: valida el refresh token (body o cookie HttpOnly de Studio), rota y emite nuevos.
// Si el refresh token fue reutilizado (ya estaba usado), se revoca toda la familia → forzar PIN.
sessionRouter.post('/token/refresh', authLimiter, async (req, res) => {
  const fromCookie = !req.body?.refresh_token ? studioCookieValue(req, 'refreshToken') : undefined;
  const rawToken = typeof req.body?.refresh_token === 'string' && req.body.refresh_token.trim()
    ? req.body.refresh_token
    : fromCookie || null;
  if (!rawToken) return fail(res, 400, 'REFRESH_TOKEN_REQUIRED', 'Falta el refresh token.');
  const result = await rotateRefreshToken(rawToken);
  if (!result) {
    if (fromCookie || String(req.headers['x-kuota-client'] || '').toLowerCase() === 'studio') {
      clearStudioAuthCookies(res);
    }
    return fail(res, 401, 'REFRESH_TOKEN_INVALID', 'El refresh token es inválido, expiró o fue revocado. Ingresa tu PIN para continuar.');
  }
  if (await isMerchantAccountClosed(result.merchantId)) {
    clearStudioAuthCookies(res);
    return fail(res, 403, 'ACCOUNT_CLOSED', 'Esta cuenta fue cerrada o está en proceso de eliminación.');
  }
  const refreshCred = await credentialFor(result.merchantId);
  if (refreshCred?.locked_until && new Date(refreshCred.locked_until) > new Date()) {
    clearStudioAuthCookies(res);
    return fail(res, 423, 'PIN_LOCKED', 'Tu cuenta está congelada o bloqueada temporalmente.');
  }
  const identityToken = await issueIdentityToken(result.merchantId, result.deviceId);
  const session = await issueSession(result.merchantId, result.deviceId);
  await audit({ actorType: 'MERCHANT', actorId: result.merchantId, action: 'TOKEN_REFRESHED', result: 'OK', ip: clientIp(req), deviceId: result.deviceId });
  if (fromCookie || String(req.headers['x-kuota-client'] || '').toLowerCase() === 'studio' || isStudioDeviceId(result.deviceId)) {
    setStudioAuthCookies(res, {
      merchantId: result.merchantId,
      deviceId: result.deviceId,
      identityToken,
      accessToken: session.accessToken,
      refreshToken: result.newRefreshToken
    });
  }
  res.json({
    merchant_id: result.merchantId,
    identity_token: identityToken,
    refresh_token: result.newRefreshToken,
    access_token: session.accessToken,
    token_type: 'Bearer',
    expires_at: session.expiresAt
  });
});

// Confirmación reforzada: PIN + resumen de la acción → permiso de un solo uso.
sessionRouter.post('/step-up', authLimiter, requireMerchant, async (req, res) => {
  const result = await grantStepUp(req, req.auth!, req.body?.pin, req.body?.action, req.body?.params);
  if (!result.ok) return fail(res, result.status, result.code, result.message, 'extra' in result ? result.extra : {});
  res.status(201).json({ step_up_token: result.token, expires_at: result.expiresAt, summary: result.summary, consent_id: result.consentId });
});

// Cambio de PIN: exige el PIN actual; cierra las demás sesiones y aplica enfriamiento.
sessionRouter.post('/pin/change', authLimiter, requireMerchant, async (req, res) => {
  const auth = req.auth!;
  const ip = clientIp(req);
  const check = await checkPin(auth.merchantId, req.body?.current_pin, { ip, deviceId: auth.deviceId, purpose: 'PIN_CHANGE' });
  if (!check.ok) return fail(res, check.status, check.code, check.message, check.extra);
  const newPin = req.body?.new_pin;
  const ownerRow = await coreDb.get<{ dni: string | null; phone: string | null }>(
    'SELECT dni, phone FROM merchant_profiles WHERE id = ?',
    auth.merchantId
  );
  const problem = pinProblem(newPin, { dni: ownerRow?.dni, phone: ownerRow?.phone });
  if (problem) return fail(res, 422, 'PIN_WEAK', problem);
  const cred = (await credentialFor(auth.merchantId))!;
  if (await verifyPin(newPin, cred.pin_hash)) return fail(res, 422, 'PIN_UNCHANGED', 'El nuevo PIN debe ser distinto del actual.');

  const cooldownUntil = addHours(new Date(), config.cooldownHours).toISOString();
  await db.prepare('UPDATE merchant_credentials SET pin_hash = ?, pin_updated_at = ?, cooldown_until = ?, failed_attempts = 0, locked_until = NULL WHERE merchant_id = ?').run(
    await hashPin(newPin),
    nowIso(),
    cooldownUntil,
    auth.merchantId
  );
  const closed = await revokeSessions(auth.merchantId, { exceptSessionId: auth.sessionId });
  await revokeIdentityTokens(auth.merchantId, auth.deviceId);
  await revokeAllRefreshTokens(auth.merchantId, auth.deviceId);
  await db.prepare('UPDATE biometric_keys SET revoked_at = ? WHERE merchant_id = ? AND revoked_at IS NULL').run(nowIso(), auth.merchantId);
  await audit({ actorType: 'MERCHANT', actorId: auth.merchantId, action: 'PIN_CHANGED', result: 'OK', ip, deviceId: auth.deviceId, details: { sessions_closed: closed, cooldown_until: cooldownUntil } });
  await alertMerchant(
    auth.merchantId,
    'PIN_CHANGED',
    'Cambiaste tu PIN de seguridad',
    `Cerramos tus otras sesiones y tus límites estarán reducidos por ${config.cooldownHours} horas. Si no fuiste tú, escríbenos de inmediato.`
  );
  res.json({ success: true, sessions_closed: closed, cooldown_until: cooldownUntil });
});

// P1-3: Congelamiento inmediato de la propia cuenta por el usuario (comercio o proveedor).
// En caso de robo o extravío del celular, o sospecha de compromiso, el titular puede congelar
// su cuenta desde cualquier sesión abierta: revoca todas las sesiones, tokens de identidad y
// refresh tokens, y bloquea el PIN hasta que restablezca el acceso con prueba de vida (Didit).
sessionRouter.post('/freeze', authLimiter, async (req, res) => {
  const ip = clientIp(req);
  const reason = typeof req.body?.reason === 'string' ? req.body.reason.trim().slice(0, 200) : 'USER_REQUESTED';
  const freezeUntil = addHours(new Date(), 24 * 365).toISOString();

  // ¿Es un proveedor autenticado con X-Provider-Id + X-Provider-Token?
  const providerId = headerString(req, 'x-provider-id');
  const providerToken = headerString(req, 'x-provider-token');
  if (providerId && providerToken) {
    const prov = await coreDb.get<{ id: string; user_id: string | null; access_token_hash: string | null; provider_token_expires_at: string | null }>(
      'SELECT id, user_id, access_token_hash, provider_token_expires_at FROM provider_profiles WHERE id = ?',
      providerId
    );
    const tokenOk = !!prov?.access_token_hash && safeEqual(prov.access_token_hash, sha256Hex(providerToken));
    const fresh = !prov?.provider_token_expires_at || new Date(prov.provider_token_expires_at) > new Date();
    if (!tokenOk || !fresh) {
      return fail(res, 401, 'PROVIDER_AUTH_REQUIRED', 'No pudimos validar tu sesión de proveedor.');
    }
    await coreDb.run(
      'UPDATE provider_profiles SET access_token_hash = NULL, provider_token_expires_at = NULL, pin_locked_until = ? WHERE id = ?',
      freezeUntil,
      prov.id
    );
    let closed = 0;
    if (prov.user_id) {
      const linkedMerchant = await coreDb.get<{ id: string }>('SELECT id FROM merchant_profiles WHERE user_id = ?', prov.user_id);
      if (linkedMerchant) {
        closed = await revokeSessions(linkedMerchant.id);
        await revokeIdentityTokens(linkedMerchant.id);
        await revokeAllRefreshTokens(linkedMerchant.id);
        await db.prepare('UPDATE merchant_credentials SET locked_until = ? WHERE merchant_id = ?').run(freezeUntil, linkedMerchant.id);
      }
    }
    await audit({ actorType: 'MERCHANT', actorId: prov.id, action: 'ACCOUNT_FROZEN', result: 'OK', ip, details: { role: 'PROVIDER', reason, sessions_closed: closed } });
    alertProvider(prov.id, 'ACCOUNT_FROZEN', 'Congelaste tu cuenta Kuota', 'Cerramos todas tus sesiones y bloqueamos el acceso. Para reactivarla usa "¿Olvidé mi PIN?" con verificación de identidad.');
    return res.json({ frozen: true, role: 'PROVIDER', provider_id: prov.id, sessions_closed: closed, frozen_until: freezeUntil });
  }

  // Comercio: acepta sesión corta (Bearer) o token de identidad del dispositivo (X-Merchant-Id + X-Merchant-Token + X-Device-Id).
  let merchantId: string | null = null;
  let deviceId: string | undefined = headerString(req, 'x-device-id') || undefined;
  const authHeader = headerString(req, 'authorization');
  if (authHeader?.startsWith('Bearer ')) {
    let passed = false;
    await requireMerchant(req, res, () => { passed = true; });
    if (!passed) return;
    merchantId = req.auth!.merchantId;
    deviceId = req.auth!.deviceId;
  } else {
    const claimed = headerString(req, 'x-merchant-id');
    if (!claimed || !(await verifyIdentityToken(req, claimed))) {
      return fail(res, 401, 'SESSION_REQUIRED', 'Inicia sesión o envía tu credencial de dispositivo para congelar la cuenta.');
    }
    merchantId = claimed;
  }

  const closed = await revokeSessions(merchantId);
  await revokeIdentityTokens(merchantId);
  await revokeAllRefreshTokens(merchantId);
  await revokeBiometricKeys(merchantId);
  await db.prepare('UPDATE merchant_credentials SET locked_until = ? WHERE merchant_id = ?').run(freezeUntil, merchantId);
  await coreDb.run("UPDATE credit_lines SET status = 'FROZEN' WHERE merchant_id = ?", merchantId);
  // Si el mismo usuario tiene perfil Proveedor enlazado, congelarlo también.
  const merchantRow = await coreDb.get<{ user_id: string | null }>('SELECT user_id FROM merchant_profiles WHERE id = ?', merchantId);
  if (merchantRow?.user_id) {
    await coreDb.run(
      'UPDATE provider_profiles SET access_token_hash = NULL, provider_token_expires_at = NULL, pin_locked_until = ? WHERE user_id = ?',
      freezeUntil,
      merchantRow.user_id
    );
  }
  await audit({ actorType: 'MERCHANT', actorId: merchantId, action: 'ACCOUNT_FROZEN', result: 'OK', ip, deviceId, details: { reason, sessions_closed: closed } });
  await alertMerchant(
    merchantId,
    'ACCOUNT_FROZEN',
    'Congelaste tu cuenta Kuota',
    'Cerramos todas tus sesiones, bloqueamos el PIN y pausamos tu línea de crédito. Para reactivar tu cuenta usa "¿Olvidé mi PIN?" con verificación biométrica.'
  );
  res.json({ frozen: true, role: 'MERCHANT', merchant_id: merchantId, sessions_closed: closed, frozen_until: freezeUntil });
});


// ── APK-067 · Verificación de Play Integrity / riesgo de dispositivo ────────────────────────────
sessionRouter.post('/integrity/verify', requireMerchant, async (req, res) => {
  const auth = req.auth!;
  const rooted = Boolean(req.body?.rooted);
  const emulator = Boolean(req.body?.emulator);
  const token = typeof req.body?.integrity_token === 'string' ? req.body.integrity_token : '';
  const verification = await verifyPlayIntegrityToken({ token: token || undefined, rooted, emulator });
  const verdict = verification.verdict;
  // El modo de despliegue manda igual que en login y links: solo 'enforce' bloquea los cobros POS.
  // En 'warn' el cobro sigue permitido y el veredicto queda en la bitácora.
  const gate = integrityGate(verdict);
  const id = randomId('int', 8);

  await db
    .prepare(
      `INSERT INTO public.device_integrity_checks (id, merchant_id, device_id, verdict, rooted, emulator, token_hash, checked_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
    )
    .run(id, auth.merchantId, auth.deviceId, verdict, rooted, emulator, token ? sha256Hex(token) : null, nowIso());

  if (verdict !== 'PASS') {
    await audit({
      actorType: 'MERCHANT',
      actorId: auth.merchantId,
      action: gate.block ? 'DEVICE_INTEGRITY_BLOCKED' : 'DEVICE_INTEGRITY_DEGRADED',
      result: gate.block ? 'DENIED' : 'OK',
      ip: clientIp(req),
      deviceId: auth.deviceId,
      details: {
        rooted,
        emulator,
        mode: verification.mode,
        rollout_mode: gate.mode,
        app_verdict: verification.app_verdict ?? null,
        device_verdicts: verification.device_verdicts ?? [],
        internal_build: verification.internal_build ?? false,
        reason: verification.reason ?? gate.reason ?? null
      }
    });
  }

  res.json({
    check_id: id,
    verdict,
    mode: verification.mode,
    rollout_mode: gate.mode,
    app_verdict: verification.app_verdict ?? null,
    device_verdicts: verification.device_verdicts ?? [],
    internal_build: verification.internal_build ?? false,
    allow_pos_charges: !gate.block,
    message: gate.block
      ? 'Detectamos un entorno no seguro (root/emulador o firma no reconocida). Por tu seguridad los cobros POS están bloqueados en este equipo.'
      : verdict === 'PASS'
        ? 'Integridad del dispositivo verificada.'
        : 'No pudimos verificar la integridad de este equipo. El cobro sigue permitido mientras el control está en modo aviso.'
  });
});
