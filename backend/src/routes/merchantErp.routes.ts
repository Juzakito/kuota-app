// Rutas Kuota v4.0–v4.2 · Metas, Stock bajo, CRM, Contable Mensual, Cobro Barcode, Import CSV y Portabilidad ARCO.
import { Router } from 'express';
import { audit } from '../security/audit.js';
import { rateLimit } from '../security/guards.js';
import { clientIp, fail } from '../security/http.js';
import { getMerchantProfile } from '../security/merchantContext.js';
import {
  buildCustomerDirectory,
  buildMerchantArcoExport,
  buildMonthlyAccountingReport,
  bulkImportCatalogProducts,
  executeQuickCatalogSale,
  findProductByBarcode,
  getSalesGoalProgress,
  saveSalesGoal,
  voidMerchantSale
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

merchantErpRouter.post(
  '/products/bulk-import',
  rateLimit({ name: 'erp-bulk-import', windowMs: 10 * 60_000, max: 20 }),
  async (req, res) => {
    const merchant = (await getMerchantProfile(req)) as Record<string, any>;
    const out = await bulkImportCatalogProducts(merchant.id, req.body?.items);
    res.status(201).json(out);
  }
);

merchantErpRouter.get(
  '/arco-export',
  rateLimit({ name: 'erp-arco-export', windowMs: 10 * 60_000, max: 10 }),
  async (req, res) => {
    const merchant = (await getMerchantProfile(req)) as Record<string, any>;
    const payload = await buildMerchantArcoExport(merchant.id);
    await audit({
      actorType: 'MERCHANT',
      actorId: merchant.id,
      action: 'ARCO_DATA_EXPORT',
      target: merchant.id,
      result: 'OK',
      ip: clientIp(req),
      details: payload.summary
    });
    res.json(payload);
  }
);

merchantErpRouter.post(
  '/sales/:id/void',
  rateLimit({ name: 'erp-sale-void', windowMs: 10 * 60_000, max: 30 }),
  async (req, res) => {
    const merchant = (await getMerchantProfile(req)) as Record<string, any>;
    const out = await voidMerchantSale(merchant.id, String(req.params.id || ''), req.body?.reason);
    await audit({
      actorType: 'MERCHANT',
      actorId: merchant.id,
      action: 'SALE_VOIDED',
      target: out.id,
      result: 'OK',
      ip: clientIp(req),
      details: { amount_cents: out.amount_cents, reason: out.reason }
    });
    res.json(out);
  }
);
