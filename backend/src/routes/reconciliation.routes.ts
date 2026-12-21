// Kuota v5.4 · API de Conciliación Bancaria en Tiempo Real (/api/v1/merchants/me/reconciliation)
// Importación CSV/JSON de estados de cuenta (BCP, BBVA, Interbank, Scotiabank, Yape, Plin),
// registro y detección anti-fraude de vouchers WhatsApp/OCR, y aprobación/rechazo en 1 clic.
import { Router } from 'express';
import { db } from '../db/database.js';
import { getMerchantProfile } from '../security/merchantContext.js';
import { fail } from '../security/http.js';
import { requestOrigin } from './store.routes.js';
import { analyzeVoucherScreenshot } from '../services/voucherVision.service.js';
import {
  approveVoucherManually,
  getMerchantReconciliationOverview,
  importBankStatementEntries,
  ingestPaymentVoucher,
  parseBankStatementCsv,
  reconcileMerchantPayments,
  rejectVoucherManually,
  type ParsedStatementRow,
  type PaymentChannel
} from '../services/reconciliation.service.js';

export const reconciliationRouter = Router();

reconciliationRouter.get('/overview', async (req, res) => {
  const merchant = (await getMerchantProfile(req)) as Record<string, any>;
  const data = await getMerchantReconciliationOverview(String(merchant.id));
  res.json(data);
});

reconciliationRouter.post('/statements/import', async (req, res) => {
  const merchant = (await getMerchantProfile(req)) as Record<string, any>;
  const b = (req.body ?? {}) as Record<string, any>;
  const defaultBank = typeof b.default_bank === 'string' && b.default_bank.trim() ? b.default_bank.trim().toUpperCase().slice(0, 24) : 'BCP';

  let entries: ParsedStatementRow[] = [];
  let skipped = 0;

  if (typeof b.csv === 'string' && b.csv.trim()) {
    const parsed = parseBankStatementCsv(b.csv, defaultBank);
    entries = parsed.entries;
    skipped = parsed.skipped;
  } else if (Array.isArray(b.entries)) {
    for (const raw of b.entries.slice(0, 500)) {
      if (!raw || typeof raw !== 'object') { skipped++; continue; }
      const amountCents = Number.isFinite(Number(raw.amount_cents)) && Number(raw.amount_cents) >= 50
        ? Math.round(Number(raw.amount_cents))
        : Number.isFinite(Number(raw.amount_soles)) && Number(raw.amount_soles) >= 0.5
          ? Math.round(Number(raw.amount_soles) * 100)
          : 0;
      if (amountCents < 50) { skipped++; continue; }
      const ch = ['YAPE', 'PLIN', 'BANK'].includes(String(raw.channel || '').toUpperCase())
        ? (String(raw.channel).toUpperCase() as PaymentChannel)
        : 'BANK';
      entries.push({
        bank_name: String(raw.bank_name || defaultBank).toUpperCase().slice(0, 24),
        channel: ch,
        amount_cents: amountCents,
        operation_ref: typeof raw.operation_ref === 'string' && raw.operation_ref.trim() ? raw.operation_ref.trim().toUpperCase().slice(0, 40) : null,
        security_code: typeof raw.security_code === 'string' && /^\d{3}$/.test(raw.security_code.trim()) ? raw.security_code.trim() : null,
        payer_name: typeof raw.payer_name === 'string' && raw.payer_name.trim() ? raw.payer_name.trim().slice(0, 80) : null,
        description: typeof raw.description === 'string' ? raw.description.trim().slice(0, 200) : '',
        occurred_at: typeof raw.occurred_at === 'string' && !Number.isNaN(Date.parse(raw.occurred_at)) ? new Date(raw.occurred_at).toISOString() : new Date().toISOString()
      });
    }
  } else {
    return fail(res, 422, 'STATEMENT_INPUT_REQUIRED', 'Envía csv (texto del extracto bancario) o entries (arreglo de movimientos).');
  }

  if (entries.length === 0) {
    return fail(res, 422, 'NO_VALID_CREDITS', 'No se encontraron abonos válidos en el extracto enviado (los cargos negativos se omiten).');
  }

  const result = await importBankStatementEntries({
    merchantId: String(merchant.id),
    source: typeof b.csv === 'string' && b.csv.trim() ? 'CSV_IMPORT' : 'JSON_IMPORT',
    entries
  });
  res.status(201).json({ ...result, skipped_rows: skipped });
});

reconciliationRouter.post('/vouchers', async (req, res) => {
  const merchant = (await getMerchantProfile(req)) as Record<string, any>;
  const b = (req.body ?? {}) as Record<string, any>;
  const amountCents = Number.isFinite(Number(b.amount_cents)) && Number(b.amount_cents) >= 100
    ? Math.round(Number(b.amount_cents))
    : Number.isFinite(Number(b.amount_soles)) && Number(b.amount_soles) >= 1
      ? Math.round(Number(b.amount_soles) * 100)
      : null;

  const channel = ['YAPE', 'PLIN', 'BANK'].includes(String(b.channel || '').toUpperCase())
    ? (String(b.channel).toUpperCase() as PaymentChannel)
    : undefined;

  const source = ['WHATSAPP', 'STUDIO', 'APP_OCR', 'MCP'].includes(String(b.source || '').toUpperCase())
    ? (String(b.source).toUpperCase() as 'WHATSAPP' | 'STUDIO' | 'APP_OCR' | 'MCP')
    : 'STUDIO';

  const rawImgUrl = typeof b.image_url === 'string' ? b.image_url.trim().slice(0, 600) : '';
  const safeImgUrl = rawImgUrl && (/^https:\/\//i.test(rawImgUrl) || rawImgUrl.startsWith('/api/v1/public/product-media/')) ? rawImgUrl : null;
  try {
    const out = await ingestPaymentVoucher({
      merchantId: String(merchant.id),
      source,
      rawText: typeof b.raw_text === 'string' ? b.raw_text : undefined,
      channel,
      amountCents,
      operationRef: typeof b.operation_ref === 'string' ? b.operation_ref : null,
      securityCode: typeof b.security_code === 'string' ? b.security_code : null,
      payerName: typeof b.payer_name === 'string' ? b.payer_name : null,
      customerPhone: typeof b.customer_phone === 'string' ? b.customer_phone : null,
      orderId: typeof b.order_id === 'string' ? b.order_id : null,
      imageUrl: safeImgUrl
    });
    res.status(201).json(out);
  } catch (e: any) {
    return fail(res, e?.status || 422, e?.code || 'VOUCHER_INVALID', e?.message || 'No se pudo procesar el voucher.');
  }
});

// Kuota v5.5 · Escaneo multimodal (Visión IA + SHA-256 anti-fraude) de captura de pantalla de voucher desde App o Studio
reconciliationRouter.post('/vouchers/scan', async (req, res) => {
  const merchant = (await getMerchantProfile(req)) as Record<string, any>;
  const b = (req.body ?? {}) as Record<string, any>;
  const imageBase64 = typeof b.image_base64 === 'string' ? b.image_base64 : typeof b.image === 'string' ? b.image : '';
  if (!imageBase64.trim()) {
    return fail(res, 422, 'IMAGE_REQUIRED', 'Adjunta la captura de pantalla del voucher (image_base64).');
  }
  const cfg = (await db.prepare('SELECT * FROM agent_configs WHERE merchant_id = ?').get(merchant.id)) as Record<string, any> | undefined;
  const caption = typeof b.caption === 'string' ? b.caption : typeof b.raw_text === 'string' ? b.raw_text : '';

  const vision = await analyzeVoucherScreenshot({
    merchantId: String(merchant.id),
    origin: requestOrigin(req),
    media: { kind: 'image', base64: imageBase64, caption },
    caption,
    agentConfig: cfg
  });

  if (!vision.ok || !vision.imageSha256) {
    return fail(res, 422, 'IMAGE_INVALID', 'La imagen enviada no es un JPEG, PNG o WebP válido (máx. 4 MB).');
  }

  const fallbackAmountCents = Number.isFinite(Number(b.amount_soles)) && Number(b.amount_soles) >= 1
    ? Math.round(Number(b.amount_soles) * 100)
    : Number.isFinite(Number(b.amount_cents)) && Number(b.amount_cents) >= 100
      ? Math.round(Number(b.amount_cents))
      : null;
  const finalAmount = vision.amountCents ?? fallbackAmountCents;

  if (!finalAmount || finalAmount < 100) {
    return fail(
      res,
      422,
      'VOUCHER_AMOUNT_UNREADABLE',
      'No pudimos leer el monto en la captura automáticamente. Agrega el monto en soles o texto del comprobante para conciliarlo.',
      { ocr_provider: vision.provider, image_url: vision.imageUrl, image_sha256: vision.imageSha256 }
    );
  }

  try {
    const out = await ingestPaymentVoucher({
      merchantId: String(merchant.id),
      source: 'APP_OCR',
      rawText: vision.summaryText,
      channel: vision.channel,
      amountCents: finalAmount,
      operationRef: typeof b.operation_ref === 'string' && b.operation_ref.trim() ? b.operation_ref : vision.operationRef,
      securityCode: typeof b.security_code === 'string' && b.security_code.trim() ? b.security_code : vision.securityCode,
      payerName: typeof b.payer_name === 'string' && b.payer_name.trim() ? b.payer_name : vision.payerName,
      orderId: typeof b.order_id === 'string' && b.order_id.trim() ? b.order_id : vision.orderIdHint,
      imageUrl: vision.imageUrl,
      imageSha256: vision.imageSha256,
      ocrProvider: vision.provider,
      ocrRawJson: vision.rawExtractedJson
    });
    res.status(201).json({ ...out, ocr_provider: vision.provider, image_url: vision.imageUrl, image_sha256: vision.imageSha256 });
  } catch (e: any) {
    return fail(res, e?.status || 422, e?.code || 'VOUCHER_SCAN_FAILED', e?.message || 'No se pudo registrar el voucher.');
  }
});

reconciliationRouter.post('/run', async (req, res) => {
  const merchant = (await getMerchantProfile(req)) as Record<string, any>;
  const result = await reconcileMerchantPayments(String(merchant.id));
  res.json(result);
});

reconciliationRouter.post('/vouchers/:id/approve', async (req, res) => {
  const merchant = (await getMerchantProfile(req)) as Record<string, any>;
  const entryId = typeof req.body?.entry_id === 'string' ? req.body.entry_id.trim() : null;
  const r = await approveVoucherManually(String(merchant.id), String(req.params.id), entryId);
  if (!r.ok) return fail(res, r.status, r.code, r.message);
  res.json(r);
});

reconciliationRouter.post('/vouchers/:id/reject', async (req, res) => {
  const merchant = (await getMerchantProfile(req)) as Record<string, any>;
  const reason = typeof req.body?.reason === 'string' && req.body.reason.trim() ? req.body.reason.trim() : undefined;
  const r = await rejectVoucherManually(String(merchant.id), String(req.params.id), reason);
  if (!r.ok) return fail(res, r.status, r.code, r.message);
  res.json(r);
});
