// Kuota v5.2 · Servidor OAuth 2.1 + PKCE (S256) + Dynamic Client Registration (RFC 9728 / 8414 / 7591 / 7009)
// Permite que cualquier LLM (Claude.ai, ChatGPT, Grok, Cursor, VS Code) abra el login oficial de Kuota
// (Celular + PIN), autentique al comercio y reciba un token Bearer `kmc_...` para gestionar su tienda y catálogo por MCP.
import crypto from 'node:crypto';
import express, { Router, type Request, type Response } from 'express';
import { db } from '../db/database.js';
import { audit } from '../security/audit.js';
import { checkPin, isMerchantAccountClosed } from '../security/auth.js';
import { secrets } from '../security/config.js';
import { randomId, randomToken, sha256Hex } from '../security/crypto.js';
import { rateLimit } from '../security/guards.js';
import { clientIp, headerString } from '../security/http.js';
import { addMinutes, nowIso } from '../security/time.js';
import { requestOrigin } from './store.routes.js';

export const mcpOAuthWellKnownRouter = Router();
export const mcpOAuthRouter = Router();

const oauthLimiter = rateLimit({ name: 'mcp-oauth', windowMs: 60_000, max: 40 });
const ALL_MERCHANT_SCOPES = ['store_read', 'store_write', 'catalog_write', 'orders_manage'];
const DEFAULT_SCOPE_STR = ALL_MERCHANT_SCOPES.join(' ');

function escHtml(v: unknown): string {
  return String(v ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function sha256Base64Url(input: string): string {
  return crypto.createHash('sha256').update(input, 'utf8').digest('base64url');
}

function safeEqualStr(a: string, b: string): boolean {
  const ba = Buffer.from(a, 'utf8');
  const bb = Buffer.from(b, 'utf8');
  if (ba.length !== bb.length) return false;
  return crypto.timingSafeEqual(ba, bb);
}

const DISALLOWED_REDIRECT_SCHEMES = new Set(['javascript:', 'data:', 'vbscript:', 'file:', 'blob:', 'about:']);

function isAllowedRedirectUri(raw: string): boolean {
  try {
    const u = new URL(raw);
    if (u.protocol === 'https:') return Boolean(u.hostname);
    if (u.protocol === 'http:') {
      return u.hostname === 'localhost' || u.hostname === '127.0.0.1' || u.hostname === '[::1]';
    }
    // RFC 8252 · Esquemas nativos para apps MCP de escritorio (cursor://, vscode://, claude://, chatgpt://)
    if (/^[a-z][a-z0-9+.-]{2,31}:$/.test(u.protocol) && !DISALLOWED_REDIRECT_SCHEMES.has(u.protocol)) {
      return Boolean(u.hostname || u.pathname);
    }
    return false;
  } catch {
    return false;
  }
}

function signCsrfState(fields: {
  clientId: string;
  redirectUri: string;
  state: string;
  codeChallenge: string;
  scope: string;
  resource: string;
  exp: number;
}): string {
  const payload = JSON.stringify(fields);
  const sig = crypto.createHmac('sha256', secrets.sessionSecret).update(`kuota:mcp-oauth-csrf:${payload}`).digest('base64url');
  return `${Buffer.from(payload, 'utf8').toString('base64url')}.${sig}`;
}

function verifyCsrfState(token: string): {
  clientId: string;
  redirectUri: string;
  state: string;
  codeChallenge: string;
  scope: string;
  resource: string;
  exp: number;
} | null {
  const parts = String(token || '').split('.');
  if (parts.length !== 2) return null;
  try {
    const payload = Buffer.from(parts[0], 'base64url').toString('utf8');
    const expected = crypto.createHmac('sha256', secrets.sessionSecret).update(`kuota:mcp-oauth-csrf:${payload}`).digest('base64url');
    if (!safeEqualStr(expected, parts[1])) return null;
    const parsed = JSON.parse(payload);
    if (!parsed || typeof parsed.exp !== 'number' || Date.now() > parsed.exp) return null;
    return parsed;
  } catch {
    return null;
  }
}

function oauthCors(req: Request, res: Response, next: () => void) {
  const reqOrigin = headerString(req, 'origin');
  res.setHeader('Access-Control-Allow-Origin', reqOrigin || '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization, Accept');
  res.setHeader('Vary', 'Origin');
  if (req.method === 'OPTIONS') return res.status(204).end();
  next();
}

function renderAuthorizeHtml(params: {
  clientName: string;
  csrfToken: string;
  scope: string;
  errorMsg?: string;
  phoneValue?: string;
}): string {
  const scopes = params.scope.split(/\s+/).filter(Boolean);
  const scopeLabels: Record<string, string> = {
    store_read: 'Ver la configuración y estadísticas de tu Tienda Agéntica',
    store_write: 'Crear o actualizar datos, colores y publicación de tu tienda',
    catalog_write: 'Agregar, editar y gestionar productos y stock (sincronizado con tu app y Studio)',
    orders_manage: 'Consultar y actualizar el estado de tus pedidos'
  };
  const permsHtml = (scopes.length > 0 ? scopes : ALL_MERCHANT_SCOPES)
    .map((s) => `<li><span class="chk">&#10003;</span><span>${escHtml(scopeLabels[s] || s)}</span></li>`)
    .join('');

  return `<!doctype html>
<html lang="es">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width,initial-scale=1" />
  <meta name="robots" content="noindex, nofollow" />
  <title>Conectar tu tienda Kuota · Autorización MCP</title>
  <link rel="icon" type="image/png" href="/brand/LogoKuota_.png" />
  <link rel="icon" type="image/svg+xml" href="/kuota-icon.svg" />
  <link rel="stylesheet" href="/fonts/kuota-fonts.css" />
  <style>
    :root { --bg:#f9f9ff; --card:#ffffff; --ink:#0b2545; --muted:#4a5f7e; --navy:#00248b; --royal:#1a3bb0; --line:#dbe3f6; --soft:#eff3ff; --ok:#047857; --err:#b91c1c; }
    * { box-sizing:border-box; }
    html, body { margin:0; min-height:100%; font-family:'Plus Jakarta Sans','Inter',system-ui,sans-serif; background:radial-gradient(circle at 18% 12%, #e6edfd 0%, #f9f9ff 55%, #eff3ff 100%); color:var(--ink); -webkit-font-smoothing:antialiased; }
    .shell { min-height:100vh; display:flex; align-items:center; justify-content:center; padding:24px 16px; }
    .card { width:100%; max-width:440px; background:var(--card); border:1px solid var(--line); border-radius:26px; padding:30px 28px; box-shadow:0 22px 54px rgba(0,36,139,.11); }
    .brand { display:flex; align-items:center; justify-content:space-between; gap:10px; margin-bottom:20px; }
    .brand img { height:28px; width:auto; display:block; }
    .pill { font-size:10.5px; font-weight:800; color:var(--navy); background:var(--soft); border:1px solid #c7d7fe; padding:4px 10px; border-radius:999px; letter-spacing:.03em; text-transform:uppercase; }
    h1 { margin:0 0 6px; font-size:21px; font-weight:800; letter-spacing:-.02em; color:var(--ink); }
    .sub { margin:0 0 18px; font-family:'Inter',sans-serif; font-size:13px; color:var(--muted); line-height:1.5; }
    .client-box { background:var(--soft); border:1px solid #c7d7fe; border-radius:16px; padding:13px 14px; margin-bottom:18px; }
    .client-name { font-size:13px; font-weight:800; color:var(--navy); margin:0 0 8px; }
    .perms { list-style:none; margin:0; padding:0; display:flex; flex-direction:column; gap:6px; font-family:'Inter',sans-serif; font-size:12px; color:var(--ink); }
    .perms li { display:flex; align-items:flex-start; gap:8px; line-height:1.4; }
    .chk { width:17px; height:17px; border-radius:50%; background:#d1fae5; color:var(--ok); font-size:10px; font-weight:800; display:inline-flex; align-items:center; justify-content:center; flex-shrink:0; margin-top:1px; }
    .field { margin-bottom:13px; }
    label { display:block; font-size:12px; font-weight:700; color:var(--ink); margin-bottom:5px; }
    input { width:100%; padding:12px 14px; border:1.5px solid #cbd7f2; border-radius:14px; font-family:'Inter',sans-serif; font-size:14px; font-weight:600; color:var(--ink); background:#fff; outline:none; transition:border-color .15s, box-shadow .15s; }
    input:focus { border-color:var(--royal); box-shadow:0 0 0 3px rgba(26,59,176,.13); }
    .pin { text-align:center; font-family:ui-monospace,Consolas,monospace; font-size:18px; letter-spacing:.35em; background:#f7f9ff; }
    .err { background:#fef2f2; border:1px solid #fecaca; color:var(--err); border-radius:12px; padding:10px 12px; font-family:'Inter',sans-serif; font-size:12.5px; font-weight:600; margin-bottom:14px; }
    .actions { display:flex; flex-direction:column; gap:9px; margin-top:18px; }
    .btn { width:100%; border:0; border-radius:999px; padding:13px 16px; font-family:'Plus Jakarta Sans',sans-serif; font-size:14px; font-weight:800; cursor:pointer; transition:transform .12s, background .15s; }
    .btn:active { transform:scale(.985); }
    .btn-primary { background:linear-gradient(135deg, var(--navy), var(--royal)); color:#fff; box-shadow:0 10px 22px rgba(0,36,139,.24); }
    .btn-ghost { background:#fff; color:var(--muted); border:1px solid var(--line); font-size:13px; }
    .foot { margin-top:16px; text-align:center; font-family:'Inter',sans-serif; font-size:11px; color:var(--muted); line-height:1.45; }
  </style>
</head>
<body>
  <div class="shell">
    <main class="card">
      <div class="brand">
        <img src="/brand/KuotaLogotipo.png" alt="Kuota" />
        <span class="pill">OAuth 2.1 · MCP</span>
      </div>
      <h1>Conectar tu tienda Kuota</h1>
      <p class="sub">Inicia sesión con tu cuenta de comercio Kuota para que <strong>${escHtml(params.clientName)}</strong> gestione tu tienda y agregue productos de forma segura.</p>

      <div class="client-box">
        <p class="client-name">Permisos solicitados por ${escHtml(params.clientName)}:</p>
        <ul class="perms">${permsHtml}</ul>
      </div>

      ${params.errorMsg ? `<div class="err" role="alert">${escHtml(params.errorMsg)}</div>` : ''}

      <form method="POST" action="/oauth/authorize" autocomplete="off">
        <input type="hidden" name="csrf_token" value="${escHtml(params.csrfToken)}" />
        <div class="field">
          <label for="phone">Celular registrado en Kuota (9 dígitos)</label>
          <input id="phone" name="phone" type="tel" inputmode="numeric" maxlength="12" required placeholder="987654321" value="${escHtml(params.phoneValue || '')}" />
        </div>
        <div class="field">
          <label for="pin">PIN de seguridad de 6 dígitos</label>
          <input id="pin" name="pin" class="pin" type="password" inputmode="numeric" maxlength="6" pattern="[0-9]{6}" required placeholder="••••••" />
        </div>
        <div class="actions">
          <button type="submit" name="decision" value="allow" class="btn btn-primary">Iniciar sesión y autorizar</button>
          <button type="submit" name="decision" value="deny" formnovalidate class="btn btn-ghost">Cancelar</button>
        </div>
      </form>

      <p class="foot">Tu PIN se verifica directamente en Kuota y nunca se comparte con ${escHtml(params.clientName)}. Puedes revocar este acceso en cualquier momento desde tu app o Kuota Studio.</p>
    </main>
  </div>
</body>
</html>`;
}

// ── RFC 9728 · OAuth Protected Resource Metadata ──────────────────────────────
mcpOAuthWellKnownRouter.use(oauthCors);

function protectedResourceDoc(req: Request, resourcePath = '/mcp/store') {
  const origin = requestOrigin(req);
  return {
    resource: `${origin}${resourcePath}`,
    authorization_servers: [origin],
    bearer_methods_supported: ['header'],
    scopes_supported: ALL_MERCHANT_SCOPES,
    resource_name: 'Kuota Agentic Commerce Store MCP',
    resource_documentation: `${origin}/agentic`
  };
}

mcpOAuthWellKnownRouter.get('/oauth-protected-resource', (req, res) => {
  res.json(protectedResourceDoc(req, '/mcp/store'));
});
mcpOAuthWellKnownRouter.get('/oauth-protected-resource/mcp/store', (req, res) => {
  res.json(protectedResourceDoc(req, '/mcp/store'));
});
mcpOAuthWellKnownRouter.get('/oauth-protected-resource/mcp/merchant', (req, res) => {
  res.json(protectedResourceDoc(req, '/mcp/merchant'));
});
mcpOAuthWellKnownRouter.get('/oauth-protected-resource/mcp', (req, res) => {
  res.json(protectedResourceDoc(req, '/mcp'));
});
mcpOAuthWellKnownRouter.get('/oauth-protected-resource/api/v1/mcp', (req, res) => {
  res.json(protectedResourceDoc(req, '/api/v1/mcp'));
});

// ── RFC 8414 · OAuth Authorization Server Metadata ────────────────────────────
function authServerDoc(req: Request) {
  const origin = requestOrigin(req);
  return {
    issuer: origin,
    authorization_endpoint: `${origin}/oauth/authorize`,
    token_endpoint: `${origin}/oauth/token`,
    registration_endpoint: `${origin}/oauth/register`,
    revocation_endpoint: `${origin}/oauth/revoke`,
    response_types_supported: ['code'],
    response_modes_supported: ['query'],
    grant_types_supported: ['authorization_code', 'refresh_token'],
    token_endpoint_auth_methods_supported: ['none', 'client_secret_post', 'client_secret_basic'],
    code_challenge_methods_supported: ['S256'],
    scopes_supported: ALL_MERCHANT_SCOPES,
    service_documentation: `${origin}/agentic`
  };
}

mcpOAuthWellKnownRouter.get('/oauth-authorization-server', (req, res) => {
  res.json(authServerDoc(req));
});
mcpOAuthWellKnownRouter.get('/oauth-authorization-server/mcp/store', (req, res) => {
  res.json(authServerDoc(req));
});
mcpOAuthWellKnownRouter.get('/oauth-authorization-server/mcp/merchant', (req, res) => {
  res.json(authServerDoc(req));
});
mcpOAuthWellKnownRouter.get('/openid-configuration', (req, res) => {
  res.json(authServerDoc(req));
});

// ── /oauth/* Endpoints ────────────────────────────────────────────────────────
mcpOAuthRouter.use(oauthCors);
mcpOAuthRouter.use(express.urlencoded({ extended: false, limit: '32kb' }));

// RFC 7591 · Dynamic Client Registration (Claude.ai, ChatGPT, Cursor, MCP Inspector)
mcpOAuthRouter.post('/register', oauthLimiter, async (req, res) => {
  const b = (req.body ?? {}) as Record<string, any>;
  const rawUris = Array.isArray(b.redirect_uris) ? b.redirect_uris.map((u: unknown) => String(u || '').trim()) : [];
  const validUris = rawUris.filter(isAllowedRedirectUri).slice(0, 10);
  if (validUris.length === 0) {
    return res.status(400).json({ error: 'invalid_redirect_uri', error_description: 'Proporciona al menos un redirect_uri https:// o localhost válido.' });
  }

  const clientName =
    typeof b.client_name === 'string' && b.client_name.trim().length >= 2
      ? b.client_name.replace(/[\u0000-\u001f<>]/g, '').trim().slice(0, 60)
      : 'Agente IA MCP';
  const authMethod = ['none', 'client_secret_post', 'client_secret_basic'].includes(String(b.token_endpoint_auth_method || ''))
    ? String(b.token_endpoint_auth_method)
    : 'none';
  const grantTypes = ['authorization_code', 'refresh_token'];

  const clientId = randomId('mcpcli', 10);
  const rawSecret = authMethod === 'none' ? null : `kcs_${randomToken(24)}`;
  const secretHash = rawSecret ? sha256Hex(rawSecret) : null;
  const ts = nowIso();

  await db
    .prepare(
      `INSERT INTO mcp_oauth_clients (client_id, client_secret_hash, client_name, redirect_uris_json, grant_types_json, token_endpoint_auth_method, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?)`
    )
    .run(clientId, secretHash, clientName, JSON.stringify(validUris), JSON.stringify(grantTypes), authMethod, ts);

  res.status(201).json({
    client_id: clientId,
    ...(rawSecret ? { client_secret: rawSecret, client_secret_expires_at: 0 } : {}),
    client_id_issued_at: Math.floor(Date.now() / 1000),
    client_name: clientName,
    redirect_uris: validUris,
    grant_types: grantTypes,
    response_types: ['code'],
    token_endpoint_auth_method: authMethod
  });
});

function setAuthPageHeaders(res: Response) {
  res.setHeader('Content-Type', 'text/html; charset=utf-8');
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('Referrer-Policy', 'no-referrer');
  res.setHeader(
    'Content-Security-Policy',
    "default-src 'self'; font-src 'self'; img-src 'self' data:; style-src 'self' 'unsafe-inline'; frame-ancestors 'none'"
  );
}

// GET /oauth/authorize · Pantalla oficial de login Kuota (Celular + PIN) y consentimiento
mcpOAuthRouter.get('/authorize', oauthLimiter, async (req, res) => {
  const responseType = String(req.query.response_type || '');
  const clientId = String(req.query.client_id || '').trim();
  const redirectUri = String(req.query.redirect_uri || '').trim();
  const state = String(req.query.state || '').slice(0, 256);
  const codeChallenge = String(req.query.code_challenge || '').trim();
  const codeChallengeMethod = String(req.query.code_challenge_method || 'S256').toUpperCase();
  const scope = String(req.query.scope || DEFAULT_SCOPE_STR).trim().slice(0, 200) || DEFAULT_SCOPE_STR;
  const resource = String(req.query.resource || '').trim().slice(0, 200);

  if (responseType !== 'code') {
    return res.status(400).json({ error: 'unsupported_response_type', error_description: 'Solo se soporta response_type=code.' });
  }
  const client = (await db.prepare('SELECT * FROM mcp_oauth_clients WHERE client_id = ?').get(clientId)) as Record<string, any> | undefined;
  if (!client) {
    return res.status(400).json({ error: 'invalid_client', error_description: 'client_id no registrado. Registra el cliente vía POST /oauth/register.' });
  }
  const allowedUris: string[] = JSON.parse(String(client.redirect_uris_json || '[]'));
  if (!redirectUri || !allowedUris.includes(redirectUri)) {
    return res.status(400).json({ error: 'invalid_redirect_uri', error_description: 'redirect_uri no coincide con los registrados para este cliente.' });
  }
  if (!codeChallenge || codeChallenge.length < 32 || codeChallengeMethod !== 'S256') {
    const u = new URL(redirectUri);
    u.searchParams.set('error', 'invalid_request');
    u.searchParams.set('error_description', 'Se requiere PKCE con code_challenge_method=S256.');
    if (state) u.searchParams.set('state', state);
    return res.redirect(302, u.toString());
  }

  const csrfToken = signCsrfState({
    clientId,
    redirectUri,
    state,
    codeChallenge,
    scope,
    resource,
    exp: Date.now() + 10 * 60_000
  });

  setAuthPageHeaders(res);
  res.send(renderAuthorizeHtml({ clientName: String(client.client_name || 'Agente IA'), csrfToken, scope }));
});

// POST /oauth/authorize · Valida Celular + PIN del comercio Kuota y emite código PKCE de un solo uso
mcpOAuthRouter.post('/authorize', oauthLimiter, async (req, res) => {
  const b = (req.body ?? {}) as Record<string, any>;
  const csrfToken = String(b.csrf_token || '');
  const ctx = verifyCsrfState(csrfToken);
  if (!ctx) {
    return res.status(400).json({ error: 'invalid_request', error_description: 'Sesión de autorización expirada. Vuelve a conectar desde tu cliente MCP.' });
  }
  const client = (await db.prepare('SELECT * FROM mcp_oauth_clients WHERE client_id = ?').get(ctx.clientId)) as Record<string, any> | undefined;
  if (!client) {
    return res.status(400).json({ error: 'invalid_client', error_description: 'Cliente OAuth no encontrado.' });
  }

  const decision = String(b.decision || 'allow').toLowerCase();
  if (decision === 'deny') {
    const u = new URL(ctx.redirectUri);
    u.searchParams.set('error', 'access_denied');
    u.searchParams.set('error_description', 'El comercio canceló la autorización.');
    if (ctx.state) u.searchParams.set('state', ctx.state);
    return res.redirect(302, u.toString());
  }

  const phone9 = String(b.phone || '').replace(/\D/g, '').replace(/^51(?=\d{9}$)/, '').slice(-9);
  const pin = String(b.pin || '').trim();
  const clientName = String(client.client_name || 'Agente IA');

  const rerenderError = (errorMsg: string) => {
    setAuthPageHeaders(res);
    return res.status(401).send(renderAuthorizeHtml({ clientName, csrfToken, scope: ctx.scope, errorMsg, phoneValue: phone9 }));
  };

  if (!/^9\d{8}$/.test(phone9) || !/^\d{6}$/.test(pin)) {
    return rerenderError('Ingresa un celular peruano de 9 dígitos y tu PIN de 6 dígitos.');
  }

  let merchant = (await db
    .prepare(
      `SELECT m.id, m.business_name, m.phone
       FROM merchant_profiles m
       JOIN users u ON u.id = m.user_id
       WHERE right(regexp_replace(coalesce(u.phone, ''), '[^0-9]', '', 'g'), 9) = ?
       LIMIT 1`
    )
    .get(phone9)) as { id: string; business_name?: string; phone?: string } | undefined;

  if (!merchant) {
    merchant = (await db
      .prepare(
        `SELECT id, business_name, phone
         FROM merchant_profiles
         WHERE right(regexp_replace(coalesce(phone, ''), '[^0-9]', '', 'g'), 9) = ?
         ORDER BY (user_id IS NOT NULL) DESC
         LIMIT 1`
      )
      .get(phone9)) as { id: string; business_name?: string; phone?: string } | undefined;
  }

  if (!merchant) {
    return rerenderError('Celular o PIN incorrecto. Verifica tus credenciales de comercio Kuota.');
  }
  if (await isMerchantAccountClosed(merchant.id)) {
    return rerenderError('Esta cuenta de comercio fue cerrada y no puede autorizarse.');
  }

  const pinCheck = await checkPin(merchant.id, pin, {
    ip: clientIp(req),
    purpose: 'MCP_OAUTH_AUTHORIZE'
  });
  if (!pinCheck.ok) {
    return rerenderError(pinCheck.message || 'PIN incorrecto. Inténtalo nuevamente.');
  }

  const rawCode = `kmac_${randomToken(24)}`;
  const codeHash = sha256Hex(rawCode);
  const ts = nowIso();
  const expiresAt = addMinutes(new Date(ts), 5).toISOString();

  await db
    .prepare(
      `INSERT INTO mcp_oauth_codes (code_hash, client_id, merchant_id, redirect_uri, scope, code_challenge, code_challenge_method, resource, expires_at, created_at)
       VALUES (?, ?, ?, ?, ?, ?, 'S256', ?, ?, ?)`
    )
    .run(codeHash, ctx.clientId, merchant.id, ctx.redirectUri, ctx.scope, ctx.codeChallenge, ctx.resource || null, expiresAt, ts);

  await audit({
    actorType: 'MERCHANT',
    actorId: merchant.id,
    action: 'MCP_OAUTH_AUTHORIZED',
    target: ctx.clientId,
    result: 'OK',
    ip: clientIp(req),
    details: { client_name: clientName, scope: ctx.scope }
  });

  const redirect = new URL(ctx.redirectUri);
  redirect.searchParams.set('code', rawCode);
  if (ctx.state) redirect.searchParams.set('state', ctx.state);
  res.redirect(302, redirect.toString());
});

function extractClientAuth(req: Request): { clientId: string; clientSecret: string | null } {
  const auth = headerString(req, 'authorization') || '';
  if (auth.startsWith('Basic ')) {
    try {
      const dec = Buffer.from(auth.slice(6).trim(), 'base64').toString('utf8');
      const idx = dec.indexOf(':');
      if (idx > 0) {
        return {
          clientId: decodeURIComponent(dec.slice(0, idx)),
          clientSecret: decodeURIComponent(dec.slice(idx + 1))
        };
      }
    } catch {
      /* ignorar Basic malformado */
    }
  }
  const b = (req.body ?? {}) as Record<string, any>;
  return {
    clientId: String(b.client_id || '').trim(),
    clientSecret: typeof b.client_secret === 'string' && b.client_secret ? b.client_secret : null
  };
}

// POST /oauth/token · Intercambio authorization_code (+PKCE S256) y rotación de refresh_token
mcpOAuthRouter.post('/token', oauthLimiter, async (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('Pragma', 'no-cache');

  const b = (req.body ?? {}) as Record<string, any>;
  const grantType = String(b.grant_type || '');
  const { clientId, clientSecret } = extractClientAuth(req);

  const client = clientId
    ? ((await db.prepare('SELECT * FROM mcp_oauth_clients WHERE client_id = ?').get(clientId)) as Record<string, any> | undefined)
    : undefined;
  if (!client) {
    return res.status(401).json({ error: 'invalid_client', error_description: 'client_id inválido o no registrado.' });
  }
  if (client.client_secret_hash) {
    if (!clientSecret || !safeEqualStr(sha256Hex(clientSecret), String(client.client_secret_hash))) {
      return res.status(401).json({ error: 'invalid_client', error_description: 'client_secret inválido.' });
    }
  }

  if (grantType === 'authorization_code') {
    const rawCode = String(b.code || '').trim();
    const redirectUri = String(b.redirect_uri || '').trim();
    const codeVerifier = String(b.code_verifier || '').trim();
    if (!rawCode || !redirectUri || !codeVerifier) {
      return res.status(400).json({ error: 'invalid_request', error_description: 'Faltan code, redirect_uri o code_verifier.' });
    }

    const ts = nowIso();
    const codeHash = sha256Hex(rawCode);
    const codeRow = (await db
      .prepare('UPDATE mcp_oauth_codes SET used_at = ? WHERE code_hash = ? AND used_at IS NULL RETURNING *')
      .get(ts, codeHash)) as Record<string, any> | undefined;

    if (!codeRow) {
      return res.status(400).json({ error: 'invalid_grant', error_description: 'Código de autorización inválido o ya utilizado.' });
    }
    if (new Date(String(codeRow.expires_at)) < new Date(ts)) {
      return res.status(400).json({ error: 'invalid_grant', error_description: 'Código de autorización vencido.' });
    }
    if (String(codeRow.client_id) !== clientId || String(codeRow.redirect_uri) !== redirectUri) {
      return res.status(400).json({ error: 'invalid_grant', error_description: 'client_id o redirect_uri no coincide.' });
    }
    const computedChallenge = sha256Base64Url(codeVerifier);
    if (!safeEqualStr(computedChallenge, String(codeRow.code_challenge))) {
      return res.status(400).json({ error: 'invalid_grant', error_description: 'Verificación PKCE (S256) inválida.' });
    }

    const connId = randomId('mmcp', 8);
    const accessToken = `kmc_${randomToken(24)}`;
    const refreshToken = `kmr_${randomToken(28)}`;
    const scopes = String(codeRow.scope || DEFAULT_SCOPE_STR).split(/\s+/).filter(Boolean);
    const refreshExp = addMinutes(new Date(ts), 30 * 24 * 60).toISOString();

    await db.tx(async () => {
      await db
        .prepare(
          `INSERT INTO merchant_mcp_connectors (id, merchant_id, client_name, token_hash, token_prefix, scopes_json, status, created_at)
           VALUES (?, ?, ?, ?, ?, ?, 'ACTIVE', ?)`
        )
        .run(connId, codeRow.merchant_id, `${client.client_name} (OAuth)`.slice(0, 40), sha256Hex(accessToken), `${accessToken.slice(0, 10)}...`, JSON.stringify(scopes), ts);
      await db
        .prepare(
          `INSERT INTO mcp_oauth_refresh_tokens (token_hash, client_id, merchant_id, connector_id, scope, expires_at, created_at)
           VALUES (?, ?, ?, ?, ?, ?, ?)`
        )
        .run(sha256Hex(refreshToken), clientId, codeRow.merchant_id, connId, scopes.join(' '), refreshExp, ts);
    });

    return res.status(200).json({
      access_token: accessToken,
      token_type: 'Bearer',
      expires_in: 86400,
      refresh_token: refreshToken,
      scope: scopes.join(' ')
    });
  }

  if (grantType === 'refresh_token') {
    const rawRefresh = String(b.refresh_token || '').trim();
    if (!rawRefresh) {
      return res.status(400).json({ error: 'invalid_request', error_description: 'Falta refresh_token.' });
    }
    const ts = nowIso();
    const oldRow = (await db
      .prepare('UPDATE mcp_oauth_refresh_tokens SET revoked_at = ? WHERE token_hash = ? AND revoked_at IS NULL RETURNING *')
      .get(ts, sha256Hex(rawRefresh))) as Record<string, any> | undefined;

    if (!oldRow || String(oldRow.client_id) !== clientId || new Date(String(oldRow.expires_at)) < new Date(ts)) {
      return res.status(400).json({ error: 'invalid_grant', error_description: 'refresh_token inválido, revocado o vencido.' });
    }

    const newConnId = randomId('mmcp', 8);
    const newAccess = `kmc_${randomToken(24)}`;
    const newRefresh = `kmr_${randomToken(28)}`;
    const scopes = String(oldRow.scope || DEFAULT_SCOPE_STR).split(/\s+/).filter(Boolean);
    const refreshExp = addMinutes(new Date(ts), 30 * 24 * 60).toISOString();

    await db.tx(async () => {
      if (oldRow.connector_id) {
        await db.prepare("UPDATE merchant_mcp_connectors SET status = 'REVOKED', revoked_at = ? WHERE id = ?").run(ts, oldRow.connector_id);
      }
      await db
        .prepare(
          `INSERT INTO merchant_mcp_connectors (id, merchant_id, client_name, token_hash, token_prefix, scopes_json, status, created_at)
           VALUES (?, ?, ?, ?, ?, ?, 'ACTIVE', ?)`
        )
        .run(newConnId, oldRow.merchant_id, `${client.client_name} (OAuth)`.slice(0, 40), sha256Hex(newAccess), `${newAccess.slice(0, 10)}...`, JSON.stringify(scopes), ts);
      await db
        .prepare(
          `INSERT INTO mcp_oauth_refresh_tokens (token_hash, client_id, merchant_id, connector_id, scope, expires_at, created_at)
           VALUES (?, ?, ?, ?, ?, ?, ?)`
        )
        .run(sha256Hex(newRefresh), clientId, oldRow.merchant_id, newConnId, scopes.join(' '), refreshExp, ts);
    });

    return res.status(200).json({
      access_token: newAccess,
      token_type: 'Bearer',
      expires_in: 86400,
      refresh_token: newRefresh,
      scope: scopes.join(' ')
    });
  }

  return res.status(400).json({ error: 'unsupported_grant_type', error_description: 'Usa authorization_code o refresh_token.' });
});

// RFC 7009 · Token Revocation
mcpOAuthRouter.post('/revoke', oauthLimiter, async (req, res) => {
  const token = String(req.body?.token || '').trim();
  if (token) {
    const ts = nowIso();
    const hash = sha256Hex(token);
    if (token.startsWith('kmc_')) {
      await db.prepare("UPDATE merchant_mcp_connectors SET status = 'REVOKED', revoked_at = ? WHERE token_hash = ? AND status = 'ACTIVE'").run(ts, hash);
    } else if (token.startsWith('kmr_')) {
      await db.prepare('UPDATE mcp_oauth_refresh_tokens SET revoked_at = ? WHERE token_hash = ? AND revoked_at IS NULL').run(ts, hash);
    }
  }
  res.status(200).json({ revoked: true });
});
