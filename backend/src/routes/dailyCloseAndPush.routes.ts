// Rutas modulares Kuota v3.6:
//   - Registro de tokens push por dispositivo (FCM HTTP v1 / Web Push)
//   - Cierre de caja diario (reporte, configuración de horario Lima y envío inmediato)
import { Router } from 'express';
import { fail } from '../security/http.js';
import { getMerchantProfile } from '../security/merchantContext.js';
import {
  getDevicePushStatus,
  registerDevicePushToken,
  unregisterDevicePushToken
} from '../services/pushNotification.service.js';
import {
  buildDailyCloseReport,
  saveDailyCloseSettings,
  sendDailyCloseSummary
} from '../services/dailyClose.service.js';
import { buildSalesInsights } from '../services/salesInsights.service.js';
import {
  createOrRotateCashierLink,
  getActiveCashierLink,
  revokeCashierLinks
} from '../services/cashierLink.service.js';
import { requestOrigin } from './store.routes.js';

export const dailyCloseAndPushRouter = Router();

dailyCloseAndPushRouter.post('/devices/push-token', async (req, res) => {
  const merchant = (await getMerchantProfile(req)) as Record<string, any>;
  const token = typeof req.body?.token === 'string' ? req.body.token.trim() : '';
  const deviceId =
    (typeof req.body?.device_id === 'string' && req.body.device_id.trim()) ||
    (typeof req.headers['x-device-id'] === 'string' && req.headers['x-device-id'].trim()) ||
    '';
  const platform = ['android', 'ios', 'web'].includes(req.body?.platform) ? req.body.platform : 'android';

  if (token.length < 16) return fail(res, 422, 'TOKEN_INVALID', 'Token push inválido.');
  if (deviceId.length < 4) return fail(res, 422, 'DEVICE_INVALID', 'Identificador de dispositivo requerido.');

  const out = await registerDevicePushToken(merchant.id, deviceId, token, platform);
  res.status(201).json(out);
});

dailyCloseAndPushRouter.delete('/devices/push-token', async (req, res) => {
  const merchant = (await getMerchantProfile(req)) as Record<string, any>;
  const deviceId =
    (typeof req.body?.device_id === 'string' && req.body.device_id.trim()) ||
    (typeof req.query?.device_id === 'string' && req.query.device_id.trim()) ||
    (typeof req.headers['x-device-id'] === 'string' && req.headers['x-device-id'].trim()) ||
    '';
  if (!deviceId) return fail(res, 422, 'DEVICE_INVALID', 'Identificador de dispositivo requerido.');
  const out = await unregisterDevicePushToken(merchant.id, deviceId);
  res.json(out);
});

dailyCloseAndPushRouter.get('/devices/push-status', async (req, res) => {
  const merchant = (await getMerchantProfile(req)) as Record<string, any>;
  res.json(await getDevicePushStatus(merchant.id));
});

dailyCloseAndPushRouter.get('/daily-close', async (req, res) => {
  const merchant = (await getMerchantProfile(req)) as Record<string, any>;
  const date = typeof req.query?.date === 'string' ? req.query.date : undefined;
  const report = await buildDailyCloseReport(merchant.id, date);
  res.json(report);
});

dailyCloseAndPushRouter.put('/daily-close/settings', async (req, res) => {
  const merchant = (await getMerchantProfile(req)) as Record<string, any>;
  const settings = await saveDailyCloseSettings(merchant.id, {
    enabled: typeof req.body?.enabled === 'boolean' ? req.body.enabled : undefined,
    close_hour: req.body?.close_hour !== undefined ? Number(req.body.close_hour) : undefined,
    send_whatsapp: typeof req.body?.send_whatsapp === 'boolean' ? req.body.send_whatsapp : undefined
  });
  res.json({ settings });
});

dailyCloseAndPushRouter.post('/daily-close/send', async (req, res) => {
  const merchant = (await getMerchantProfile(req)) as Record<string, any>;
  const date = typeof req.body?.date === 'string' ? req.body.date : undefined;
  const result = await sendDailyCloseSummary(merchant.id, { date, force: true });
  res.status(201).json(result);
});

dailyCloseAndPushRouter.get('/sales/insights', async (req, res) => {
  const merchant = (await getMerchantProfile(req)) as Record<string, any>;
  const days = req.query?.days ? Number(req.query.days) : 7;
  const insights = await buildSalesInsights(merchant.id, days);
  res.json(insights);
});

// v3.8 · Caja en Vivo multi-celular para cajeros (token revocable, sin saldos ni ajustes del dueño)
dailyCloseAndPushRouter.get('/cashier-link', async (req, res) => {
  const merchant = (await getMerchantProfile(req)) as Record<string, any>;
  const link = await getActiveCashierLink(merchant.id);
  const origin = requestOrigin(req);
  res.json({
    link: link ? { ...link, url: `${origin}${link.path}` } : null
  });
});

dailyCloseAndPushRouter.post('/cashier-link', async (req, res) => {
  const merchant = (await getMerchantProfile(req)) as Record<string, any>;
  const label = typeof req.body?.label === 'string' ? req.body.label : undefined;
  const link = await createOrRotateCashierLink(merchant.id, label);
  const origin = requestOrigin(req);
  res.status(201).json({
    link: { ...link, url: `${origin}${link.path}` }
  });
});

dailyCloseAndPushRouter.delete('/cashier-link', async (req, res) => {
  const merchant = (await getMerchantProfile(req)) as Record<string, any>;
  res.json(await revokeCashierLinks(merchant.id));
});
