// Rutas Kuota v4.0 · Metas de venta, Stock bajo, Directorio CRM, Reporte Contable Mensual y Cobro Rápido Barcode.
import { Router } from 'express';
import { fail } from '../security/http.js';
import { getMerchantProfile } from '../security/merchantContext.js';
import {
  buildCustomerDirectory,
  buildMonthlyAccountingReport,
  executeQuickCatalogSale,
  findProductByBarcode,
  getSalesGoalProgress,
  saveSalesGoal
} from '../services/merchantErp.service.js';

export const merchantErpRouter = Router();

merchantErpRouter.get('/goals', async (req, res) => {
  const merchant = (await getMerchantProfile(req)) as Record<string, any>;
  res.json(await getSalesGoalProgress(merchant.id));
});

merchantErpRouter.put('/goals', async (req, res) => {
  const merchant = (await getMerchantProfile(req)) as Record<string, any>;
  res.json(
    await saveSalesGoal(merchant.id, {
      daily_goal_cents: req.body?.daily_goal_cents !== undefined ? Number(req.body.daily_goal_cents) : undefined,
      monthly_goal_cents: req.body?.monthly_goal_cents !== undefined ? Number(req.body.monthly_goal_cents) : undefined
    })
  );
});

merchantErpRouter.get('/customers', async (req, res) => {
  const merchant = (await getMerchantProfile(req)) as Record<string, any>;
  const q = typeof req.query?.q === 'string' ? req.query.q : undefined;
  res.json(await buildCustomerDirectory(merchant.id, q));
});

merchantErpRouter.get('/accounting/monthly', async (req, res) => {
  const merchant = (await getMerchantProfile(req)) as Record<string, any>;
  const month = typeof req.query?.month === 'string' ? req.query.month : undefined;
  res.json(await buildMonthlyAccountingReport(merchant.id, month));
});

merchantErpRouter.get('/products/by-barcode/:code', async (req, res) => {
  const merchant = (await getMerchantProfile(req)) as Record<string, any>;
  const prod = await findProductByBarcode(merchant.id, String(req.params.code || ''));
  if (!prod) return fail(res, 404, 'BARCODE_NOT_FOUND', 'Ningún producto del catálogo tiene ese código de barras.');
  res.json({ product: prod });
});

merchantErpRouter.post('/products/quick-sale', async (req, res) => {
  const merchant = (await getMerchantProfile(req)) as Record<string, any>;
  const out = await executeQuickCatalogSale(merchant.id, {
    items: req.body?.items,
    channel: req.body?.channel,
    payer_name: req.body?.payer_name
  });
  res.status(201).json(out);
});
