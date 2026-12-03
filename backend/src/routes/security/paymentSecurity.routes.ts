// Seguridad de cobros (/merchants/me/payments): límites diarios, dispositivos vinculados y alertas.
import { Router } from 'express';
import { paymentsDb as db } from '../../db/client.js';
import { config } from '../../security/config.js';
import { audit } from '../../security/audit.js';
import {
  consumeStepUp,
  getDevice,
  getMerchant,
  isValidDeviceId,
  requireMerchant,
  revokeDeviceRefreshTokens,
  revokeSessions,
  stepUpRequired
} from '../../security/auth.js';
import { alertMerchant, recentAlerts } from '../../security/events.js';
import { optionalIdempotent } from '../../security/guards.js';
import { clientIp, fail } from '../../security/http.js';
import { effectiveLimits, usageToday, validLimitValues, type LimitValues } from '../../security/limits.js';
import { addHours, formatLimaDateTime, formatSoles, nowIso } from '../../security/time.js';

export const paymentSecurityRouter = Router();

// ------------------------------------------------ /merchants/me/payments/...
paymentSecurityRouter.use(requireMerchant);

paymentSecurityRouter.get('/limits', async (req, res) => {
  const merchant = (await getMerchant(req.auth!.merchantId))!;
  res.json({ ...await effectiveLimits(merchant, req.auth!.deviceId), usage_today: await usageToday(merchant.id) });
});

// Bajar un límite rige de inmediato; subirlo exige PIN y entra en vigor tras la espera.
paymentSecurityRouter.put('/limits', optionalIdempotent, async (req, res) => {
  const auth = req.auth!;
  const merchant = (await getMerchant(auth.merchantId))!;
  const requested = validLimitValues(req.body);
  if (!requested) return fail(res, 422, 'LIMITS_INVALID', 'Ingresa montos y cantidades válidos.');
  const current = await effectiveLimits(merchant, auth.deviceId);
  const max = current.tier_max;
  if (requested.per_tx_cents > max.per_tx_cents || requested.daily_cents > max.daily_cents || requested.daily_count > max.daily_count) {
    return fail(res, 422, 'ABOVE_TIER', `Tu nivel ${current.tier_label} permite hasta ${formatSoles(max.per_tx_cents)} por cobro y ${formatSoles(max.daily_cents)} por día. Completa la verificación ampliada para subirlos.`, { tier_max: max });
  }
  if (requested.per_tx_cents > requested.daily_cents) {
    return fail(res, 422, 'LIMITS_INCONSISTENT', 'El límite por cobro no puede ser mayor que el diario.');
  }
  const own = current.own;
  const keys: (keyof LimitValues)[] = ['per_tx_cents', 'daily_cents', 'daily_count'];
  const raises = keys.filter((k) => requested[k] > own[k]);
  const now = new Date();

  let consentId: string | null = null;
  if (raises.length) {
    consentId = await consumeStepUp(req, 'RAISE_LIMITS', { ...requested });
    if (!consentId) return stepUpRequired(res, 'RAISE_LIMITS', { ...requested });
  }
  // Las bajas se aplican ya; las subidas quedan pendientes con fecha de vigencia.
  const immediate: LimitValues = {
    per_tx_cents: Math.min(requested.per_tx_cents, own.per_tx_cents),
    daily_cents: Math.min(requested.daily_cents, own.daily_cents),
    daily_count: Math.min(requested.daily_count, own.daily_count)
  };
  const effectiveAt = raises.length ? addHours(now, config.limitRaiseDelayHours).toISOString() : null;
  await db.prepare(`
    INSERT INTO merchant_limit_settings (merchant_id, per_tx_cents, daily_cents, daily_count, pending_json, pending_effective_at, updated_at)
    VALUES (@m, @per_tx_cents, @daily_cents, @daily_count, @pending, @effective_at, @now)
    ON CONFLICT(merchant_id) DO UPDATE SET
      per_tx_cents = excluded.per_tx_cents, daily_cents = excluded.daily_cents, daily_count = excluded.daily_count,
      pending_json = excluded.pending_json, pending_effective_at = excluded.pending_effective_at, updated_at = excluded.updated_at
  `).run({ m: merchant.id, ...immediate, pending: raises.length ? JSON.stringify(requested) : null, effective_at: effectiveAt, now: now.toISOString() });

  await audit({ actorType: 'MERCHANT', actorId: merchant.id, action: 'LIMITS_CHANGED', result: 'OK', ip: clientIp(req), deviceId: auth.deviceId, details: { requested, applied_now: immediate, raise_effective_at: effectiveAt, consent_id: consentId } });
  await alertMerchant(
    merchant.id,
    'LIMITS_CHANGED',
    raises.length ? 'Pediste subir tus límites de cobro' : 'Bajaste tus límites de cobro',
    raises.length
      ? `Si no fuiste tú, cancélalas desde Perfil › Límites de cobro. Rigen desde el ${formatLimaDateTime(effectiveAt!)}`
      : 'El cambio ya está activo.'
  );
  res.json({ ...await effectiveLimits(merchant, auth.deviceId), usage_today: await usageToday(merchant.id) });
});

// Cancelar una subida pendiente (protege: no requiere PIN).
paymentSecurityRouter.delete('/limits/pending', async (req, res) => {
  const auth = req.auth!;
  await db.prepare('UPDATE merchant_limit_settings SET pending_json = NULL, pending_effective_at = NULL, updated_at = ? WHERE merchant_id = ?').run(nowIso(), auth.merchantId);
  await audit({ actorType: 'MERCHANT', actorId: auth.merchantId, action: 'LIMITS_RAISE_CANCELLED', result: 'OK', ip: clientIp(req), deviceId: auth.deviceId });
  const merchant = (await getMerchant(auth.merchantId))!;
  res.json({ ...await effectiveLimits(merchant, auth.deviceId), usage_today: await usageToday(merchant.id) });
});

paymentSecurityRouter.get('/devices', async (req, res) => {
  const auth = req.auth!;
  const rows = await db
    .prepare('SELECT device_id, label, first_seen_at, last_seen_at, cooldown_until FROM merchant_devices WHERE merchant_id = ? AND revoked_at IS NULL ORDER BY last_seen_at DESC')
    .all(auth.merchantId) as { device_id: string; label: string | null; first_seen_at: string; last_seen_at: string; cooldown_until: string | null }[];
  res.json({
    data: rows.map((d) => ({
      // Para mostrar basta el sufijo; `ref` sirve para desvincular (el actual no se desvincula).
      id_suffix: d.device_id.slice(-6),
      ref: d.device_id === auth.deviceId ? 'current' : d.device_id,
      label: d.label ?? 'Dispositivo',
      current: d.device_id === auth.deviceId,
      first_seen_at: d.first_seen_at,
      last_seen_at: d.last_seen_at,
      cooldown_until: d.cooldown_until && new Date(d.cooldown_until) > new Date() ? d.cooldown_until : null
    }))
  });
});

// Desvincular otro dispositivo: cierra sus sesiones (cierre remoto). Exige PIN.
paymentSecurityRouter.delete('/devices/:deviceId', async (req, res) => {
  const auth = req.auth!;
  const deviceId = req.params.deviceId;
  if (deviceId === 'current' || deviceId === auth.deviceId) {
    return fail(res, 409, 'CANNOT_REVOKE_CURRENT', 'No puedes desvincular el dispositivo que estás usando.');
  }
  const device = isValidDeviceId(deviceId) ? await getDevice(auth.merchantId, deviceId) : null;
  if (!device || device.revoked_at) return fail(res, 404, 'DEVICE_NOT_FOUND', 'Dispositivo no encontrado.');
  const consentId = await consumeStepUp(req, 'REVOKE_DEVICE', { device_id: deviceId });
  if (!consentId) return stepUpRequired(res, 'REVOKE_DEVICE', { device_id: deviceId });
  await db.prepare('UPDATE merchant_devices SET revoked_at = ? WHERE merchant_id = ? AND device_id = ?').run(nowIso(), auth.merchantId, deviceId);
  const closed = await revokeSessions(auth.merchantId, { deviceId });
  await revokeDeviceRefreshTokens(auth.merchantId, deviceId);
  await audit({ actorType: 'MERCHANT', actorId: auth.merchantId, action: 'DEVICE_REVOKED', target: deviceId, result: 'OK', ip: clientIp(req), deviceId: auth.deviceId, details: { sessions_closed: closed, consent_id: consentId } });
  await alertMerchant(auth.merchantId, 'DEVICE_REVOKED', 'Desvinculaste un dispositivo', `${device.label ?? 'El dispositivo'} ya no puede operar tu cuenta.`);
  res.json({ success: true, sessions_closed: closed });
});

paymentSecurityRouter.get('/alerts', async (req, res) => {
  res.json({ data: await recentAlerts(req.auth!.merchantId) });
});
