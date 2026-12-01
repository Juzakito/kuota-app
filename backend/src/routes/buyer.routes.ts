// Usuario final · "Quiero comprar" (U1–U8 · Fase 3 activa: Saldo Prepagado + Agente de Compras).
// Modelo legal del saldo: crédito prepagado de circuito cerrado (sin retiro a efectivo, solo compras en comercios Kuota).
import { Router, type Request, type Response } from 'express';
import { v4 as uuidv4 } from 'uuid';
import crypto from 'node:crypto';
import { db } from '../db/database.js';
import { config } from '../security/config.js';
import { hashPin, pinProblem, randomId, randomToken, sha256Hex, verifyPin } from '../security/crypto.js';
import { audit } from '../security/audit.js';
import { rateLimit } from '../security/guards.js';
import { clientIp, fail, headerString } from '../security/http.js';
import { addHours, addMinutes, formatSoles, nowIso } from '../security/time.js';
import { createStoreOrderAndReconcile } from './store.routes.js';

export const buyerRouter = Router();

const buyerLimiter = rateLimit({ name: 'buyer-auth', windowMs: 60_000, max: 20 });
const walletLimiter = rateLimit({ name: 'buyer-wallet', windowMs: 60_000, max: 30 });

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

async function ensureBuyerWalletAndSettings(buyerId: string) {
  const ts = nowIso();
  await db
    .prepare(
      `INSERT INTO buyer_wallets (buyer_id, balance_cents, total_recharged_cents, total_spent_cents, updated_at)
       VALUES (?, 0, 0, 0, ?) ON CONFLICT (buyer_id) DO NOTHING`
    )
    .run(buyerId, ts);
  await db
    .prepare(
      `INSERT INTO buyer_agent_settings (buyer_id, active, max_per_order_cents, require_confirmation_over_cents, allowed_categories_json, updated_at)
       VALUES (?, TRUE, 20000, 5000, '[]', ?) ON CONFLICT (buyer_id) DO NOTHING`
    )
    .run(buyerId, ts);

  const wallet = (await db.prepare('SELECT * FROM buyer_wallets WHERE buyer_id = ?').get(buyerId)) as {
    balance_cents: number;
    total_recharged_cents: number;
    total_spent_cents: number;
  };
  const settings = (await db.prepare('SELECT * FROM buyer_agent_settings WHERE buyer_id = ?').get(buyerId)) as {
    active: boolean;
    max_per_order_cents: number;
    require_confirmation_over_cents: number;
    allowed_categories_json: string;
  };
  let allowedCategories: string[] = [];
  try {
    allowedCategories = JSON.parse(settings?.allowed_categories_json || '[]');
  } catch {
    allowedCategories = [];
  }
  return {
    wallet: {
      balance_cents: Number(wallet?.balance_cents || 0),
      total_recharged_cents: Number(wallet?.total_recharged_cents || 0),
      total_spent_cents: Number(wallet?.total_spent_cents || 0),
      model: 'PREPAID_STORE_CREDIT_NO_WITHDRAWAL',
      withdrawable: false
    },
    agent_settings: {
      active: settings ? Boolean(settings.active) : true,
      max_per_order_cents: Number(settings?.max_per_order_cents || 20000),
      require_confirmation_over_cents: Number(settings?.require_confirmation_over_cents ?? 5000),
      allowed_categories: allowedCategories
    }
  };
}

async function buyerView(b: BuyerRow) {
  let preferences: Record<string, any> = {};
  try {
    preferences = JSON.parse(b.preferences_json || '{}');
  } catch {
    preferences = {};
  }
  const { wallet, agent_settings } = await ensureBuyerWalletAndSettings(b.id);
  const effectiveStatus = b.status === 'WAITLIST' ? 'ACTIVE' : b.status;

  return {
    id: b.id,
    phone: b.phone,
    full_name: b.full_name,
    email: b.email,
    whatsapp_authorized: Boolean(b.whatsapp_authorized),
    status: effectiveStatus,
    preferences,
    wallet,
    agent_settings,
    cards: {
      balance: {
        locked: false,
        active: true,
        balance_cents: wallet.balance_cents,
        label: 'Saldo prepagado Kuota · solo para compras en tiendas Kuota (sin retiro)',
        model: 'PREPAID_STORE_CREDIT_NO_WITHDRAWAL'
      },
      shopping_agent: {
        locked: false,
        active: agent_settings.active,
        label: agent_settings.active
          ? `Agente activo · tope ${formatSoles(agent_settings.max_per_order_cents)} por pedido`
          : 'Agente en pausa · actívalo para comprar por ti'
      },
      preferences: {
        locked: false,
        active: true
      }
    },
    created_at: b.created_at
  };
}

// U1–U5 · Registro completo del comprador (ahora entra con Fase 3 activa)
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
    return fail(res, 409, 'BUYER_ALREADY_REGISTERED', 'Este celular ya está registrado como comprador. Inicia sesión con tu PIN.');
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
       VALUES (?, ?, ?, ?, ?, ?, ?, 'ACTIVE', ?, ?, ?, ?, ?)`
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
    buyer: await buyerView(created)
  });
});

// Login directo de comprador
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
    buyer: await buyerView(buyer)
  });
});

// U6 · Inicio del comprador (Saldo + Agente activos)
buyerRouter.get('/me', async (req, res) => {
  const buyer = await requireBuyer(req, res);
  if (!buyer) return;
  res.json(await buyerView(buyer));
});

// ── FASE 3 · Saldo Prepagado Kuota (Circuito cerrado, sin retiro) ─────────────

buyerRouter.post('/wallet/topup', walletLimiter, async (req, res) => {
  const buyer = await requireBuyer(req, res);
  if (!buyer) return;
  if (!config.sandboxEnabled) {
    return fail(res, 503, 'TOPUP_GATEWAY_NOT_CONFIGURED', 'La recarga con pasarela real aún no está habilitada en este entorno.');
  }

  const amountCents = Math.round(Number(req.body?.amount_cents));
  if (!Number.isFinite(amountCents) || amountCents < 1000 || amountCents > 200_000) {
    return fail(res, 422, 'AMOUNT_INVALID', 'Recarga un monto entre S/ 10.00 y S/ 2,000.00.');
  }
  const method = ['CARD', 'YAPE', 'PLIN'].includes(req.body?.method) ? String(req.body.method) : 'CARD';
  const ts = nowIso();
  const txnId = randomId('bwt', 8);

  const wallet = await db.tx(async () => {
    await ensureBuyerWalletAndSettings(buyer.id);
    const updated = (await db
      .prepare(
        `UPDATE buyer_wallets
         SET balance_cents = balance_cents + ?, total_recharged_cents = total_recharged_cents + ?, updated_at = ?
         WHERE buyer_id = ?
         RETURNING balance_cents, total_recharged_cents, total_spent_cents`
      )
      .get(amountCents, amountCents, ts, buyer.id)) as { balance_cents: number; total_recharged_cents: number; total_spent_cents: number };

    await db
      .prepare(
        `INSERT INTO buyer_wallet_txns (id, buyer_id, kind, amount_cents, balance_after_cents, reference_id, description, mode, created_at)
         VALUES (?, ?, 'TOPUP', ?, ?, ?, ?, 'SIMULATED_SANDBOX', ?)`
      )
      .run(
        txnId,
        buyer.id,
        amountCents,
        Number(updated.balance_cents),
        `TOPUP-${method}`,
        `Recarga de saldo Kuota con ${method === 'CARD' ? 'tarjeta' : method}`,
        ts
      );

    return updated;
  });

  res.status(201).json({
    txn_id: txnId,
    amount_cents: amountCents,
    method,
    balance_cents: Number(wallet.balance_cents),
    total_recharged_cents: Number(wallet.total_recharged_cents),
    model: 'PREPAID_STORE_CREDIT_NO_WITHDRAWAL',
    sandbox: true
  });
});

buyerRouter.get('/wallet/txns', async (req, res) => {
  const buyer = await requireBuyer(req, res);
  if (!buyer) return;
  const { wallet } = await ensureBuyerWalletAndSettings(buyer.id);
  const txns = await db
    .prepare('SELECT * FROM buyer_wallet_txns WHERE buyer_id = ? ORDER BY created_at DESC LIMIT 50')
    .all(buyer.id);
  res.json({ wallet, items: txns });
});

// ── FASE 3 · Agente de Compras del Usuario Final ──────────────────────────────

buyerRouter.put('/agent/settings', async (req, res) => {
  const buyer = await requireBuyer(req, res);
  if (!buyer) return;
  const current = (await ensureBuyerWalletAndSettings(buyer.id)).agent_settings;
  const b = (req.body ?? {}) as Record<string, any>;

  const active = typeof b.active === 'boolean' ? b.active : current.active;
  const maxPerOrder = Number.isFinite(Number(b.max_per_order_cents))
    ? Math.max(1000, Math.min(500_000, Math.round(Number(b.max_per_order_cents))))
    : current.max_per_order_cents;
  const confirmOver = Number.isFinite(Number(b.require_confirmation_over_cents))
    ? Math.max(0, Math.min(maxPerOrder, Math.round(Number(b.require_confirmation_over_cents))))
    : Math.min(current.require_confirmation_over_cents, maxPerOrder);
  const allowedCategories = Array.isArray(b.allowed_categories)
    ? b.allowed_categories.map((c: unknown) => String(c).trim().slice(0, 40)).filter(Boolean).slice(0, 12)
    : current.allowed_categories;

  await db
    .prepare(
      `UPDATE buyer_agent_settings
       SET active = ?, max_per_order_cents = ?, require_confirmation_over_cents = ?, allowed_categories_json = ?, updated_at = ?
       WHERE buyer_id = ?`
    )
    .run(active, maxPerOrder, confirmOver, JSON.stringify(allowedCategories), nowIso(), buyer.id);

  res.json({
    active,
    max_per_order_cents: maxPerOrder,
    require_confirmation_over_cents: confirmOver,
    allowed_categories: allowedCategories
  });
});

buyerRouter.get('/agent/orders', async (req, res) => {
  const buyer = await requireBuyer(req, res);
  if (!buyer) return;
  const items = await db
    .prepare('SELECT * FROM buyer_agent_orders WHERE buyer_id = ? ORDER BY created_at DESC LIMIT 50')
    .all(buyer.id);
  res.json({ items });
});

buyerRouter.post('/agent/request', walletLimiter, async (req, res) => {
  const buyer = await requireBuyer(req, res);
  if (!buyer) return;

  const prompt = typeof req.body?.prompt === 'string' ? req.body.prompt.trim().slice(0, 280) : '';
  if (prompt.length < 3) {
    return fail(res, 422, 'PROMPT_REQUIRED', 'Cuéntale a tu agente qué producto o categoría buscas (mín. 3 caracteres).');
  }
  const autoBuy = req.body?.auto_buy === true;

  const { wallet, agent_settings: settings } = await ensureBuyerWalletAndSettings(buyer.id);
  if (!settings.active) {
    return fail(res, 409, 'AGENT_PAUSED', 'Tu agente de compras está pausado. Actívalo en su configuración para continuar.');
  }

  let prefs: Record<string, any> = {};
  try { prefs = JSON.parse(buyer.preferences_json || '{}'); } catch { prefs = {}; }

  // Buscar productos en tiendas Agentic Commerce activas que aceptan agentes IA
  interface AgentCandidate {
    product_id: string;
    product_name: string;
    price_cents: number;
    is_frequent: number;
    merchant_id: string;
    store_slug: string;
    store_title: string;
    tagline: string | null;
    business_name: string | null;
    category: string | null;
  }
  const candidates = (await db
    .prepare(
      `SELECT p.id AS product_id, p.name AS product_name, p.price_cents, p.is_frequent,
              ms.merchant_id, ms.slug AS store_slug, ms.title AS store_title, ms.tagline,
              mp.business_name, mp.category
       FROM products p
       JOIN merchant_stores ms ON ms.merchant_id = p.merchant_id
       JOIN merchant_profiles mp ON mp.id = p.merchant_id
       WHERE ms.active = TRUE AND ms.accept_ai_agents = TRUE AND p.deleted_at IS NULL
       ORDER BY p.is_frequent DESC, p.price_cents ASC
       LIMIT 150`
    )
    .all()) as AgentCandidate[];

  if (!candidates.length) {
    return fail(res, 404, 'NO_AGENTIC_STORES', 'Aún no hay tiendas Agentic Commerce con catálogo disponible para tu búsqueda.');
  }

  const tokens = prompt
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .split(/[^a-z0-9]+/)
    .filter((t: string) => t.length >= 2);
  const prefTokens = `${(prefs.categories || []).join(' ')} ${prefs.brands_or_tastes || ''}`
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .split(/[^a-z0-9]+/)
    .filter((t: string) => t.length >= 3);

  const scored = candidates.map((c) => {
    const hay = `${c.product_name} ${c.store_title} ${c.tagline || ''} ${c.category || ''}`
      .toLowerCase()
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '');
    let score = 0;
    for (const tok of tokens) {
      if (hay.includes(tok)) score += 10;
    }
    for (const pt of prefTokens) {
      if (hay.includes(pt)) score += 2;
    }
    if (c.is_frequent) score += 1;
    const withinBudget = Number(c.price_cents) <= settings.max_per_order_cents;
    return { ...c, price_cents: Number(c.price_cents), score, withinBudget };
  });

  const withinBudgetMatches = scored.filter((s) => s.withinBudget).sort((a, b) => b.score - a.score || a.price_cents - b.price_cents);
  const best = withinBudgetMatches[0];

  if (!best) {
    return fail(
      res,
      422,
      'OVER_BUDGET',
      `Todos los productos disponibles superan tu límite por pedido de ${formatSoles(settings.max_per_order_cents)}. Ajusta tu tope en la configuración del agente.`
    );
  }

  const orderId = 'bao_' + uuidv4().substring(0, 10);
  const ts = nowIso();
  const hasBalance = wallet.balance_cents >= best.price_cents;
  const canAutoExecute =
    autoBuy && hasBalance && best.price_cents <= settings.require_confirmation_over_cents;

  const reasoning = [
    `Encontré "${best.product_name}" en ${best.store_title} por ${formatSoles(best.price_cents)}.`,
    `Respeta tu tope de ${formatSoles(settings.max_per_order_cents)} por pedido`,
    prefs.restrictions ? `y tus restricciones (${String(prefs.restrictions).slice(0, 60)}).` : 'y tus preferencias guardadas.',
    hasBalance
      ? canAutoExecute
        ? 'Como el monto está dentro de tu umbral de compra automática, completé el pago con tu saldo Kuota.'
        : 'Tienes saldo suficiente; confirma en 1 toque para completar la compra.'
      : `Tu saldo actual es ${formatSoles(wallet.balance_cents)}; recarga al menos ${formatSoles(best.price_cents - wallet.balance_cents)} para confirmar.`
  ].join(' ');

  if (canAutoExecute) {
    const result = await db.tx(async () => {
      const deb = (await db
        .prepare(
          `UPDATE buyer_wallets
           SET balance_cents = balance_cents - ?, total_spent_cents = total_spent_cents + ?, updated_at = ?
           WHERE buyer_id = ? AND balance_cents >= ?
           RETURNING balance_cents`
        )
        .get(best.price_cents, best.price_cents, ts, buyer.id, best.price_cents)) as { balance_cents: number } | undefined;

      if (!deb) return null;

      const storeOrder = await createStoreOrderAndReconcile({
        storeSlug: best.store_slug,
        merchantId: best.merchant_id,
        buyerId: buyer.id,
        buyerName: buyer.full_name,
        buyerPhone: buyer.phone,
        channel: 'BUYER_AGENT',
        paymentMethod: 'KUOTA_BALANCE',
        items: [{ product_id: best.product_id, name: best.product_name, price_cents: best.price_cents, qty: 1 }],
        autoMarkPaid: true
      });

      await db
        .prepare(
          `INSERT INTO buyer_wallet_txns (id, buyer_id, kind, amount_cents, balance_after_cents, reference_id, description, mode, created_at)
           VALUES (?, ?, 'PURCHASE', ?, ?, ?, ?, 'KUOTA_BALANCE', ?)`
        )
        .run(
          randomId('bwt', 8),
          buyer.id,
          best.price_cents,
          Number(deb.balance_cents),
          storeOrder.id,
          `Compra automática Agente · ${best.product_name} (${best.store_title})`,
          ts
        );

      await db
        .prepare(
          `INSERT INTO buyer_agent_orders
           (id, buyer_id, prompt, matched_merchant_id, matched_merchant_name, matched_store_slug, matched_product_id, matched_product_name, matched_price_cents, status, store_order_id, agent_reasoning, created_at, resolved_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'PAID', ?, ?, ?, ?)`
        )
        .run(
          orderId,
          buyer.id,
          prompt,
          best.merchant_id,
          best.store_title,
          best.store_slug,
          best.product_id,
          best.product_name,
          best.price_cents,
          storeOrder.id,
          reasoning,
          ts,
          ts
        );

      return { storeOrder, balanceAfter: Number(deb.balance_cents) };
    });

    if (result) {
      const saved = await db.prepare('SELECT * FROM buyer_agent_orders WHERE id = ?').get(orderId);
      return res.status(201).json({
        order: saved,
        auto_executed: true,
        store_order: result.storeOrder,
        wallet_balance_cents: result.balanceAfter
      });
    }
  }

  await db
    .prepare(
      `INSERT INTO buyer_agent_orders
       (id, buyer_id, prompt, matched_merchant_id, matched_merchant_name, matched_store_slug, matched_product_id, matched_product_name, matched_price_cents, status, agent_reasoning, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'AWAITING_CONFIRMATION', ?, ?)`
    )
    .run(
      orderId,
      buyer.id,
      prompt,
      best.merchant_id,
      best.store_title,
      best.store_slug,
      best.product_id,
      best.product_name,
      best.price_cents,
      reasoning,
      ts
    );

  const saved = await db.prepare('SELECT * FROM buyer_agent_orders WHERE id = ?').get(orderId);
  res.status(201).json({
    order: saved,
    auto_executed: false,
    has_enough_balance: hasBalance,
    wallet_balance_cents: wallet.balance_cents
  });
});

buyerRouter.post('/agent/orders/:id/confirm', walletLimiter, async (req, res) => {
  const buyer = await requireBuyer(req, res);
  if (!buyer) return;

  const order = (await db
    .prepare('SELECT * FROM buyer_agent_orders WHERE id = ? AND buyer_id = ?')
    .get(req.params.id, buyer.id)) as Record<string, any> | undefined;
  if (!order) return fail(res, 404, 'AGENT_ORDER_NOT_FOUND', 'Cotización no encontrada.');
  if (order.status !== 'AWAITING_CONFIRMATION') {
    return fail(res, 409, 'ORDER_NOT_PENDING', 'Este pedido ya fue procesado o cancelado.');
  }

  const priceCents = Number(order.matched_price_cents || 0);
  const ts = nowIso();

  const out = await db.tx(async () => {
    await ensureBuyerWalletAndSettings(buyer.id);
    const deb = (await db
      .prepare(
        `UPDATE buyer_wallets
         SET balance_cents = balance_cents - ?, total_spent_cents = total_spent_cents + ?, updated_at = ?
         WHERE buyer_id = ? AND balance_cents >= ?
         RETURNING balance_cents`
      )
      .get(priceCents, priceCents, ts, buyer.id, priceCents)) as { balance_cents: number } | undefined;

    if (!deb) return { insufficient: true as const };

    const storeOrder = await createStoreOrderAndReconcile({
      storeSlug: String(order.matched_store_slug),
      merchantId: String(order.matched_merchant_id),
      buyerId: buyer.id,
      buyerName: buyer.full_name,
      buyerPhone: buyer.phone,
      channel: 'BUYER_AGENT',
      paymentMethod: 'KUOTA_BALANCE',
      items: [
        {
          product_id: String(order.matched_product_id),
          name: String(order.matched_product_name),
          price_cents: priceCents,
          qty: 1
        }
      ],
      autoMarkPaid: true
    });

    await db
      .prepare(
        `INSERT INTO buyer_wallet_txns (id, buyer_id, kind, amount_cents, balance_after_cents, reference_id, description, mode, created_at)
         VALUES (?, ?, 'PURCHASE', ?, ?, ?, ?, 'KUOTA_BALANCE', ?)`
      )
      .run(
        randomId('bwt', 8),
        buyer.id,
        priceCents,
        Number(deb.balance_cents),
        storeOrder.id,
        `Compra confirmada · ${order.matched_product_name} (${order.matched_merchant_name})`,
        ts
      );

    await db
      .prepare("UPDATE buyer_agent_orders SET status = 'PAID', store_order_id = ?, resolved_at = ? WHERE id = ?")
      .run(storeOrder.id, ts, order.id);

    return { insufficient: false as const, storeOrder, balanceAfter: Number(deb.balance_cents) };
  });

  if (out.insufficient) {
    return fail(res, 409, 'INSUFFICIENT_BALANCE', `Saldo insuficiente para pagar ${formatSoles(priceCents)}. Recarga tu saldo Kuota primero.`);
  }

  const updated = await db.prepare('SELECT * FROM buyer_agent_orders WHERE id = ?').get(order.id);
  res.json({
    order: updated,
    store_order: out.storeOrder,
    boleta_number: out.storeOrder.boleta_number,
    wallet_balance_cents: out.balanceAfter
  });
});

buyerRouter.post('/agent/orders/:id/cancel', async (req, res) => {
  const buyer = await requireBuyer(req, res);
  if (!buyer) return;
  const upd = await db
    .prepare("UPDATE buyer_agent_orders SET status = 'CANCELLED', resolved_at = ? WHERE id = ? AND buyer_id = ? AND status = 'AWAITING_CONFIRMATION'")
    .run(nowIso(), req.params.id, buyer.id);
  if (upd.changes === 0) return fail(res, 404, 'AGENT_ORDER_NOT_FOUND', 'Pedido no encontrado o ya resuelto.');
  res.json({ id: req.params.id, status: 'CANCELLED' });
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
  res.json(await buyerView(updated));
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
  res.json(await buyerView(updated));
});

// U8 · Cambiar PIN del comprador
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
