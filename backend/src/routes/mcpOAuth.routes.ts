// Kuota v5.21 · Servidor OAuth 2.1 + PKCE (S256) + Dynamic Client Registration (RFC 9728 / 8414 / 7591 / 7009)
// Soporta autenticación Dual OAuth 2.1:
//   - Modo Comprador (/mcp/buyer · Quiero comprar): autentica buyer_profiles (o activa desde comercio con mismo celular+PIN),
//     permite confirmar topes de gasto obligatorios firmados con PIN y emite Bearer `kbm_...` + refresh `kbr_...`.
//   - Modo Comercio (/mcp/store · Soy comercio): autentica merchant_profiles y emite Bearer `kmc_...` + refresh `kmr_...`.
import crypto from 'node:crypto';
import { v4 as uuidv4 } from 'uuid';
import express, { Router, type Request, type Response } from 'express';
import { db } from '../db/database.js';
import { audit } from '../security/audit.js';
import { checkPin, credentialFor, isMerchantAccountClosed } from '../security/auth.js';
import { config, secrets } from '../security/config.js';
import { randomId, randomToken, sha256Hex, verifyPin } from '../security/crypto.js';
import { rateLimit } from '../security/guards.js';
import { clientIp, headerString } from '../security/http.js';
import { addMinutes, nowIso } from '../security/time.js';
import { requestOrigin } from './store.routes.js';

export const mcpOAuthWellKnownRouter = Router();
export const mcpOAuthRouter = Router();

const oauthLimiter = rateLimit({ name: 'mcp-oauth', windowMs: 60_000, max: 40 });
export const ALL_MERCHANT_SCOPES = ['store_read', 'store_write', 'catalog_write', 'orders_manage'];
export const ALL_BUYER_SCOPES = ['buyer_discover', 'buyer_checkout', 'buyer_orders'];
const ALL_SUPPORTED_SCOPES = [...ALL_BUYER_SCOPES, ...ALL_MERCHANT_SCOPES];
const DEFAULT_MERCHANT_SCOPE_STR = ALL_MERCHANT_SCOPES.join(' ');
const DEFAULT_BUYER_SCOPE_STR = ALL_BUYER_SCOPES.join(' ');

type OAuthActorRole = 'BUYER' | 'MERCHANT';

function inferOAuthRole(resource: string, scope: string, explicitRole?: string): OAuthActorRole {
  const roleUpper = String(explicitRole || '').trim().toUpperCase();
  if (roleUpper === 'BUYER') return 'BUYER';
  if (roleUpper === 'MERCHANT') return 'MERCHANT';
  const resLower = String(resource || '').toLowerCase();
  const scopeLower = String(scope || '').toLowerCase();
  // SEC-05: el path del recurso (/mcp/store o /mcp/merchant) prevalece sobre el scope enviado por el cliente.
  if (resLower.includes('/mcp/store') || resLower.includes('/mcp/merchant')) return 'MERCHANT';
  if (resLower.includes('/mcp/buyer') || scopeLower.includes('buyer_')) return 'BUYER';
  return 'MERCHANT';
}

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

const ALLOWED_NATIVE_REDIRECT_SCHEMES = new Set([
  'cursor:',
  'vscode:',
  'vscode-insiders:',
  'claude:',
  'chatgpt:',
  'windsurf:',
  'kuota:'
]);

function isAllowedRedirectUri(raw: string): boolean {
  try {
    const u = new URL(raw);
    if (u.protocol === 'https:') return Boolean(u.hostname);
    if (u.protocol === 'http:') {
      return u.hostname === 'localhost' || u.hostname === '127.0.0.1' || u.hostname === '[::1]';
    }
    // RFC 8252 · Allowlist explícita de esquemas nativos MCP soportados (SEC-15: bloquea intent:, ms-msdt:, etc.)
    if (ALLOWED_NATIVE_REDIRECT_SCHEMES.has(u.protocol)) {
      return Boolean(u.hostname || u.pathname);
    }
    return false;
  } catch {
    return false;
  }
}

interface CsrfFields {
  clientId: string;
  redirectUri: string;
  state: string;
  codeChallenge: string;
  scope: string;
  resource: string;
  defaultRole: OAuthActorRole;
  exp: number;
}

function signCsrfState(fields: CsrfFields): string {
  const payload = JSON.stringify(fields);
  const sig = crypto.createHmac('sha256', secrets.sessionSecret).update(`kuota:mcp-oauth-csrf:${payload}`).digest('base64url');
  return `${Buffer.from(payload, 'utf8').toString('base64url')}.${sig}`;
}

function verifyCsrfState(token: string): CsrfFields | null {
  const parts = String(token || '').split('.');
  if (parts.length !== 2) return null;
  try {
    const payload = Buffer.from(parts[0], 'base64url').toString('utf8');
    const expected = crypto.createHmac('sha256', secrets.sessionSecret).update(`kuota:mcp-oauth-csrf:${payload}`).digest('base64url');
    if (!safeEqualStr(expected, parts[1])) return null;
    const parsed = JSON.parse(payload);
    if (!parsed || typeof parsed.exp !== 'number' || Date.now() > parsed.exp) return null;
    return {
      ...parsed,
      defaultRole: parsed.defaultRole === 'BUYER' ? 'BUYER' : 'MERCHANT'
    };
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
  role: OAuthActorRole;
  lockRole: boolean;
  errorMsg?: string;
  phoneValue?: string;
  perOrderSoles?: string;
  monthlySoles?: string;
}): string {
  const isBuyer = params.role === 'BUYER';
  const scopeLabels: Record<string, string> = {
    buyer_discover: 'Buscar productos reales con stock y precios verificados en comercios de Perú',
    buyer_checkout: 'Reservar tu pedido dentro de tu límite de gasto y generar el Botón de Pago 360 Pay (cero custodia)',
    buyer_orders: 'Consultar en vivo el estado de tu pago, boleta SUNAT y entrega',
    store_read: 'Ver la configuración y estadísticas de tu Tienda Agéntica',
    store_write: 'Crear o actualizar datos, colores y publicación de tu tienda',
    catalog_write: 'Agregar, editar y gestionar productos y stock (sincronizado con tu app y Studio)',
    orders_manage: 'Consultar y actualizar el estado de tus pedidos'
  };
  const requestedScopes = params.scope.split(/\s+/).filter(Boolean);
  const displayScopes =
    isBuyer
      ? ALL_BUYER_SCOPES
      : requestedScopes.some((s) => !s.startsWith('buyer_'))
        ? requestedScopes.filter((s) => !s.startsWith('buyer_'))
        : ALL_MERCHANT_SCOPES;
  const permsHtml = displayScopes
    .map((s) => `<li><span class="chk">&#10003;</span><span>${escHtml(scopeLabels[s] || s)}</span></li>`)
    .join('');

  const perOrderVal = escHtml(params.perOrderSoles || '150');
  const monthlyVal = escHtml(params.monthlySoles || '600');

  return `<!doctype html>
<html lang="es">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width,initial-scale=1" />
  <meta name="robots" content="noindex, nofollow" />
  <meta name="theme-color" content="#E6EDFD" />
  <title>${isBuyer ? 'Conectar Kuota para comprar' : 'Conectar tu tienda Kuota'} · Autorización MCP</title>
  <link rel="icon" type="image/png" href="/brand/LogoKuota_.png" />
  <link rel="icon" type="image/svg+xml" href="/kuota-icon.svg" />
  <link rel="stylesheet" href="/fonts/kuota-fonts.css" />
  <style>
    :root { --bg:#E6EDFD; --card:#FFFEFF; --ink:#0B2545; --muted:#4A5F7E; --royal:#1A3BB0; --line:#AFC5F6; --soft:#F3F7FE; --err:#b91c1c; }
    * { box-sizing:border-box; }
    html, body { margin:0; min-height:100%; font-family:'Plus Jakarta Sans','Inter',system-ui,sans-serif; background:var(--bg); color:var(--ink); -webkit-font-smoothing:antialiased; }
    .shell { min-height:100vh; display:flex; align-items:center; justify-content:center; padding:24px 16px; }
    .card { width:100%; max-width:448px; background:var(--card); border:1px solid rgba(175,197,246,.8); border-radius:28px; padding:28px 26px; box-shadow:0 16px 40px rgba(11,37,69,.08); }
    .brand { display:flex; align-items:center; justify-content:space-between; gap:10px; margin-bottom:18px; }
    .brand img { height:28px; width:auto; display:block; }
    .pill { font-size:11px; font-weight:700; color:var(--royal); background:var(--bg); border:1px solid var(--line); padding:4px 11px; border-radius:999px; letter-spacing:.02em; }
    h1 { margin:0 0 6px; font-size:21px; font-weight:700; letter-spacing:-.02em; color:var(--ink); }
    .sub { margin:0 0 16px; font-family:'Inter',sans-serif; font-size:13px; color:var(--muted); line-height:1.5; }
    .role-tabs { display:grid; grid-template-columns:1fr 1fr; gap:6px; background:var(--bg); padding:5px; border-radius:999px; margin-bottom:16px; }
    .role-tabs input { position:absolute; opacity:0; pointer-events:none; }
    .role-lbl { display:block; text-align:center; padding:9px 10px; border-radius:999px; font-size:12.5px; font-weight:700; color:var(--muted); cursor:pointer; transition:background .15s, color .15s; }
    .role-tabs input:checked + .role-lbl { background:var(--card); color:var(--royal); box-shadow:0 2px 8px rgba(11,37,69,.08); }
    .client-box { background:var(--soft); border:1px solid rgba(175,197,246,.75); border-radius:20px; padding:13px 14px; margin-bottom:16px; }
    .client-name { font-size:12.5px; font-weight:700; color:var(--royal); margin:0 0 8px; }
    .perms { list-style:none; margin:0; padding:0; display:flex; flex-direction:column; gap:6px; font-family:'Inter',sans-serif; font-size:12px; color:var(--ink); }
    .perms li { display:flex; align-items:flex-start; gap:8px; line-height:1.4; }
    .chk { width:17px; height:17px; border-radius:50%; background:var(--bg); color:var(--royal); font-size:10px; font-weight:800; display:inline-flex; align-items:center; justify-content:center; flex-shrink:0; margin-top:1px; }
    .field { margin-bottom:12px; }
    label.fld-lbl { display:block; font-size:12px; font-weight:700; color:var(--ink); margin-bottom:5px; }
    input[type="tel"], input[type="password"], input[type="number"] { width:100%; padding:12px 14px; border:1.5px solid var(--line); border-radius:16px; font-family:'Inter',sans-serif; font-size:14px; font-weight:600; color:var(--ink); background:var(--card); outline:none; transition:border-color .15s, box-shadow .15s; }
    input:focus { border-color:var(--royal); box-shadow:0 0 0 3px rgba(26,59,176,.13); }
    .pin { text-align:center; font-family:ui-monospace,Consolas,monospace; font-size:18px; letter-spacing:.35em; background:var(--soft); }
    .guard-box { background:var(--soft); border:1px solid rgba(175,197,246,.8); border-radius:18px; padding:12px 13px; margin-bottom:14px; }
    .guard-title { font-size:12px; font-weight:700; color:var(--ink); margin:0 0 3px; }
    .guard-note { font-family:'Inter',sans-serif; font-size:11.5px; color:var(--muted); margin:0 0 10px; line-height:1.4; }
    .guard-grid { display:grid; grid-template-columns:1fr 1fr; gap:8px; }
    form:has(input[name="actor_role"][value="MERCHANT"]:checked) .guard-box { display:none; }
    .err { background:#fef2f2; border:1px solid #fecaca; color:var(--err); border-radius:14px; padding:10px 12px; font-family:'Inter',sans-serif; font-size:12.5px; font-weight:600; margin-bottom:14px; }
    .actions { display:flex; flex-direction:column; gap:9px; margin-top:16px; }
    .btn { width:100%; border:0; border-radius:999px; padding:14px 16px; font-family:'Plus Jakarta Sans',sans-serif; font-size:14px; font-weight:700; cursor:pointer; transition:transform .12s, background .15s; }
    .btn:active { transform:scale(.985); }
    .btn-primary { background:var(--royal); color:#FFFEFF; box-shadow:0 8px 20px rgba(26,59,176,.2); }
    .btn-primary:hover { background:var(--ink); }
    .btn-ghost { background:var(--card); color:var(--muted); border:1px solid var(--line); font-size:13px; }
    .foot { margin-top:15px; text-align:center; font-family:'Inter',sans-serif; font-size:11px; color:var(--muted); line-height:1.45; }
  </style>
</head>
<body>
  <div class="shell">
    <main class="card">
      <div class="brand">
        <img src="/brand/KuotaLogotipo.png" alt="Kuota" />
        <span class="pill">OAuth 2.1 · 360 Pay</span>
      </div>
      <h1>${isBuyer ? 'Comprar con tu IA en Kuota' : 'Conectar tu cuenta Kuota'}</h1>
      <p class="sub">${
        isBuyer
          ? `Autoriza a <strong>${escHtml(params.clientName)}</strong> a buscar productos verificados y mostrarte el Botón de Pago 360 Pay dentro de tus límites.`
          : `Inicia sesión con tu cuenta Kuota para que <strong>${escHtml(params.clientName)}</strong> opere de forma segura con tu PIN.`
      }</p>

      <div class="client-box">
        <p class="client-name">Permisos para ${escHtml(params.clientName)}:</p>
        <ul class="perms">${permsHtml}</ul>
      </div>

      ${params.errorMsg ? `<div class="err" role="alert">${escHtml(params.errorMsg)}</div>` : ''}

      <form method="POST" action="/oauth/authorize" autocomplete="off">
        <input type="hidden" name="csrf_token" value="${escHtml(params.csrfToken)}" />
        ${
          params.lockRole
            ? `<input type="hidden" name="actor_role" value="${params.role}" />`
            : `<div class="role-tabs" role="radiogroup" aria-label="Modo de conexión">
                <label>
                  <input type="radio" name="actor_role" value="BUYER" ${isBuyer ? 'checked' : ''} />
                  <span class="role-lbl">Quiero comprar</span>
                </label>
                <label>
                  <input type="radio" name="actor_role" value="MERCHANT" ${!isBuyer ? 'checked' : ''} />
                  <span class="role-lbl">Soy comercio</span>
                </label>
              </div>`
        }
        <div class="field">
          <label class="fld-lbl" for="phone">Celular registrado en Kuota (9 dígitos)</label>
          <input id="phone" name="phone" type="tel" inputmode="numeric" maxlength="15" required placeholder="987654321" value="${escHtml(params.phoneValue || '')}" />
        </div>
        <div class="field">
          <label class="fld-lbl" for="pin">PIN de seguridad de 6 dígitos</label>
          <input id="pin" name="pin" class="pin" type="password" inputmode="numeric" maxlength="6" pattern="[0-9]{6}" required placeholder="••••••" />
        </div>
        ${
          !params.lockRole || isBuyer
            ? `<div class="guard-box">
                <p class="guard-title">Límite de gasto autorizado (cero custodia)</p>
                <p class="guard-note">Si aún no configuraste límites en la app, se guardarán estos topes para protegerte ante errores de la IA. Cada pago lo apruebas tú en Yape, Plin o tu banco.</p>
                <div class="guard-grid">
                  <div>
                    <label class="fld-lbl" for="per_order_soles">Máx. por compra (S/)</label>
                    <input id="per_order_soles" name="per_order_soles" type="number" min="10" max="50000" step="1" value="${perOrderVal}" />
                  </div>
                  <div>
                    <label class="fld-lbl" for="monthly_soles">Tope mensual (S/)</label>
                    <input id="monthly_soles" name="monthly_soles" type="number" min="10" max="50000" step="1" value="${monthlyVal}" />
                  </div>
                </div>
              </div>`
            : ''
        }
        <div class="actions">
          <button type="submit" name="decision" value="allow" class="btn btn-primary">Iniciar sesión y autorizar</button>
          <button type="submit" name="decision" value="deny" formnovalidate class="btn btn-ghost">Cancelar</button>
        </div>
      </form>

      <p class="foot">Tu PIN se verifica directamente en Kuota y nunca se comparte con ${escHtml(params.clientName)}. Puedes revocar este acceso cuando quieras desde tu app o Kuota Studio.</p>
    </main>
  </div>
</body>
</html>`;
}

// ── RFC 9728 · OAuth Protected Resource Metadata ──────────────────────────────
mcpOAuthWellKnownRouter.use(oauthCors);

function protectedResourceDoc(req: Request, resourcePath = '/mcp/store') {
  const origin = requestOrigin(req);
  const isBuyer = resourcePath.includes('/mcp/buyer');
  return {
    resource: `${origin}${resourcePath}`,
    authorization_servers: [origin],
    bearer_methods_supported: ['header'],
    scopes_supported: isBuyer ? ALL_BUYER_SCOPES : resourcePath === '/mcp' ? ALL_SUPPORTED_SCOPES : ALL_MERCHANT_SCOPES,
    resource_name: isBuyer ? 'Kuota Agentic Commerce Buyer MCP' : 'Kuota Agentic Commerce Store MCP',
    resource_documentation: `${origin}/agentic`
  };
}

mcpOAuthWellKnownRouter.get('/oauth-protected-resource', (req, res) => {
  const hintedResource = String(req.query.resource || '');
  const pathHint = hintedResource.includes('/mcp/buyer')
    ? '/mcp/buyer'
    : hintedResource.endsWith('/mcp')
      ? '/mcp'
      : '/mcp/store';
  res.json(protectedResourceDoc(req, pathHint));
});
mcpOAuthWellKnownRouter.get('/oauth-protected-resource/mcp/buyer', (req, res) => {
  res.json(protectedResourceDoc(req, '/mcp/buyer'));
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
    scopes_supported: ALL_SUPPORTED_SCOPES,
    service_documentation: `${origin}/agentic`
  };
}

mcpOAuthWellKnownRouter.get('/oauth-authorization-server', (req, res) => {
  res.json(authServerDoc(req));
});
mcpOAuthWellKnownRouter.get('/oauth-authorization-server/mcp', (req, res) => {
  res.json(authServerDoc(req));
});
mcpOAuthWellKnownRouter.get('/oauth-authorization-server/mcp/buyer', (req, res) => {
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

async function findMerchantByPhone9(phone9: string) {
  let merchant = (await db
    .prepare(
      `SELECT m.id, m.user_id, m.business_name, m.phone, m.billing_email
       FROM merchant_profiles m
       JOIN users u ON u.id = m.user_id
       WHERE right(regexp_replace(coalesce(u.phone, ''), '[^0-9]', '', 'g'), 9) = ?
       LIMIT 1`
    )
    .get(phone9)) as { id: string; user_id?: string | null; business_name?: string; phone?: string; billing_email?: string | null } | undefined;

  if (!merchant) {
    merchant = (await db
      .prepare(
        `SELECT id, user_id, business_name, phone, billing_email
         FROM merchant_profiles
         WHERE right(regexp_replace(coalesce(phone, ''), '[^0-9]', '', 'g'), 9) = ?
         ORDER BY (user_id IS NOT NULL) DESC
         LIMIT 1`
      )
      .get(phone9)) as { id: string; user_id?: string | null; business_name?: string; phone?: string; billing_email?: string | null } | undefined;
  }
  return merchant;
}

async function verifyOrActivateBuyerForOAuth(params: {
  phone9: string;
  pin: string;
  ip: string;
  perOrderSolesRaw?: unknown;
  monthlySolesRaw?: unknown;
}): Promise<{ ok: true; buyerId: string; fullName: string } | { ok: false; message: string }> {
  const phoneE164 = `+51${params.phone9}`;
  let buyer = (await db
    .prepare(
      `SELECT * FROM buyer_profiles
       WHERE (phone = ? OR right(regexp_replace(coalesce(phone, ''), '[^0-9]', '', 'g'), 9) = ?)
         AND status <> 'CLOSED'
       LIMIT 1`
    )
    .get(phoneE164, params.phone9)) as Record<string, any> | undefined;

  const now = new Date();
  if (buyer) {
    if (buyer.pin_locked_until && new Date(String(buyer.pin_locked_until)) > now) {
      const minutes = Math.ceil((new Date(String(buyer.pin_locked_until)).getTime() - now.getTime()) / 60_000);
      return { ok: false, message: `PIN bloqueado temporalmente por intentos fallidos. Intenta en ${minutes} min.` };
    }
    if (!(await verifyPin(params.pin, String(buyer.pin_hash || '')))) {
      const bumped = (await db
        .prepare('UPDATE buyer_profiles SET pin_failed_attempts = pin_failed_attempts + 1 WHERE id = ? RETURNING pin_failed_attempts')
        .get(buyer.id)) as { pin_failed_attempts: number } | undefined;
      const attempts = bumped?.pin_failed_attempts ?? Number(buyer.pin_failed_attempts || 0) + 1;
      if (attempts >= config.pinMaxAttempts) {
        const lockedUntil = addMinutes(now, config.pinLockMinutes).toISOString();
        await db.prepare('UPDATE buyer_profiles SET pin_failed_attempts = 0, pin_locked_until = ? WHERE id = ?').run(lockedUntil, buyer.id);
        return { ok: false, message: `PIN bloqueado por ${config.pinLockMinutes} min tras varios intentos fallidos.` };
      }
      const left = config.pinMaxAttempts - attempts;
      return { ok: false, message: `PIN incorrecto. Te queda${left === 1 ? '' : 'n'} ${left} intento${left === 1 ? '' : 's'}.` };
    }
    await db.prepare('UPDATE buyer_profiles SET pin_failed_attempts = 0, pin_locked_until = NULL, updated_at = ? WHERE id = ?').run(nowIso(), buyer.id);
  } else {
    // Si la persona ya tiene cuenta de Comercio con ese mismo celular + PIN, activar perfil Comprador al vuelo
    const merchant = await findMerchantByPhone9(params.phone9);
    if (!merchant || (await isMerchantAccountClosed(merchant.id))) {
      return { ok: false, message: 'No encontramos una cuenta Kuota con ese celular. Regístrate gratis en kuota.pro/app.' };
    }
    const pinCheck = await checkPin(merchant.id, params.pin, {
      ip: params.ip,
      purpose: 'MCP_OAUTH_BUYER_ACTIVATE'
    });
    if (!pinCheck.ok) {
      return { ok: false, message: pinCheck.message || 'PIN incorrecto. Inténtalo nuevamente.' };
    }
    const cred = await credentialFor(merchant.id);
    if (!cred?.pin_hash) {
      return { ok: false, message: 'Configura primero tu PIN de 6 dígitos en Kuota.' };
    }
    const userRow = merchant.user_id
      ? ((await db.prepare('SELECT first_name, last_name FROM users WHERE id = ?').get(merchant.user_id)) as Record<string, any> | undefined)
      : undefined;
    const fullName =
      [userRow?.first_name, userRow?.last_name].filter(Boolean).join(' ').trim() ||
      String(merchant.business_name || 'Comprador Kuota').trim().slice(0, 100);
    const buyerId = 'buy_' + uuidv4().substring(0, 10);
    const ts = nowIso();
    await db
      .prepare(
        `INSERT INTO buyer_profiles (id, user_id, phone, full_name, email, whatsapp_authorized, preferences_json, status, pin_hash, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, TRUE, '{"categories":[],"brands_or_tastes":"","restrictions":"","frequency":"WEEKLY"}', 'ACTIVE', ?, ?, ?)`
      )
      .run(buyerId, merchant.user_id ?? null, phoneE164, fullName, merchant.billing_email ?? null, cred.pin_hash, ts, ts);
    buyer = (await db.prepare('SELECT * FROM buyer_profiles WHERE id = ?').get(buyerId)) as Record<string, any>;
  }

  // Asegurar guardrails obligatorios firmados con el PIN recién verificado si aún no estaban configurados
  const existingBudget = (await db
    .prepare('SELECT limits_configured_at, per_order_max_cents, monthly_cents FROM buyer_budgets WHERE buyer_id = ?')
    .get(buyer.id)) as { limits_configured_at?: string | null; per_order_max_cents?: number; monthly_cents?: number } | undefined;

  if (!existingBudget?.limits_configured_at) {
    const parsedPerOrder = Math.round(Number(params.perOrderSolesRaw || 150) * 100);
    const parsedMonthly = Math.round(Number(params.monthlySolesRaw || 600) * 100);
    const perOrderCents = Number.isFinite(parsedPerOrder) ? Math.max(1000, Math.min(5_000_000, parsedPerOrder)) : 15_000;
    const monthlyCents = Number.isFinite(parsedMonthly) ? Math.max(perOrderCents, Math.min(5_000_000, parsedMonthly)) : Math.max(perOrderCents, 60_000);
    const ts = nowIso();
    await db
      .prepare(
        `INSERT INTO buyer_budgets (buyer_id, monthly_cents, per_order_max_cents, daily_cents, limits_configured_at, category_caps_json, auto_approve, learned_preferences_json, updated_at)
         VALUES (?, ?, ?, NULL, ?, '{}', FALSE, '[]', ?)
         ON CONFLICT (buyer_id) DO UPDATE
         SET monthly_cents = excluded.monthly_cents,
             per_order_max_cents = excluded.per_order_max_cents,
             limits_configured_at = excluded.limits_configured_at,
             updated_at = excluded.updated_at`
      )
      .run(buyer.id, monthlyCents, perOrderCents, ts, ts);
    await db
      .prepare(
        `INSERT INTO buyer_agent_settings (buyer_id, active, max_per_order_cents, require_confirmation_over_cents, allowed_categories_json, updated_at)
         VALUES (?, TRUE, ?, ?, '[]', ?)
         ON CONFLICT (buyer_id) DO UPDATE SET max_per_order_cents = excluded.max_per_order_cents, updated_at = excluded.updated_at`
      )
      .run(buyer.id, perOrderCents, perOrderCents, ts);
  }

  return { ok: true, buyerId: String(buyer.id), fullName: String(buyer.full_name || 'Comprador Kuota') };
}

// GET /oauth/authorize · Pantalla oficial de login Kuota (Celular + PIN) y consentimiento
mcpOAuthRouter.get('/authorize', oauthLimiter, async (req, res) => {
  const responseType = String(req.query.response_type || '');
  const clientId = String(req.query.client_id || '').trim();
  const redirectUri = String(req.query.redirect_uri || '').trim();
  const state = String(req.query.state || '').slice(0, 256);
  const codeChallenge = String(req.query.code_challenge || '').trim();
  const codeChallengeMethod = String(req.query.code_challenge_method || 'S256').toUpperCase();
  const resource = String(req.query.resource || '').trim().slice(0, 200);
  const defaultRole = inferOAuthRole(resource, String(req.query.scope || ''), String(req.query.mode || req.query.role || ''));
  const fallbackScope = defaultRole === 'BUYER' ? DEFAULT_BUYER_SCOPE_STR : DEFAULT_MERCHANT_SCOPE_STR;
  const scope = String(req.query.scope || fallbackScope).trim().slice(0, 200) || fallbackScope;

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

  const lockRole = resource.includes('/mcp/buyer') || resource.includes('/mcp/store') || resource.includes('/mcp/merchant');
  const csrfToken = signCsrfState({
    clientId,
    redirectUri,
    state,
    codeChallenge,
    scope,
    resource,
    defaultRole,
    exp: Date.now() + 10 * 60_000
  });

  setAuthPageHeaders(res);
  res.send(
    renderAuthorizeHtml({
      clientName: String(client.client_name || 'Agente IA'),
      csrfToken,
      scope,
      role: defaultRole,
      lockRole
    })
  );
});

// POST /oauth/authorize · Valida Celular + PIN (Comprador o Comercio) y emite código PKCE de un solo uso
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
    u.searchParams.set('error_description', 'El usuario canceló la autorización.');
    if (ctx.state) u.searchParams.set('state', ctx.state);
    return res.redirect(302, u.toString());
  }

  const lockRole = ctx.resource.includes('/mcp/buyer') || ctx.resource.includes('/mcp/store') || ctx.resource.includes('/mcp/merchant');
  const chosenRole: OAuthActorRole = lockRole
    ? ctx.defaultRole
    : inferOAuthRole(ctx.resource, ctx.scope, typeof b.actor_role === 'string' ? b.actor_role : ctx.defaultRole);

  const phone9 = String(b.phone || '').replace(/\D/g, '').replace(/^51(?=\d{9}$)/, '').slice(-9);
  const pin = String(b.pin || '').trim();
  const clientName = String(client.client_name || 'Agente IA');

  const rerenderError = (errorMsg: string) => {
    setAuthPageHeaders(res);
    return res.status(401).send(
      renderAuthorizeHtml({
        clientName,
        csrfToken,
        scope: ctx.scope,
        role: chosenRole,
        lockRole,
        errorMsg,
        phoneValue: phone9,
        perOrderSoles: typeof b.per_order_soles === 'string' ? b.per_order_soles : '150',
        monthlySoles: typeof b.monthly_soles === 'string' ? b.monthly_soles : '600'
      })
    );
  };

  if (!/^9\d{8}$/.test(phone9) || !/^\d{6}$/.test(pin)) {
    return rerenderError('Ingresa un celular peruano de 9 dígitos y tu PIN de 6 dígitos.');
  }

  if (chosenRole === 'BUYER') {
    const buyerCheck = await verifyOrActivateBuyerForOAuth({
      phone9,
      pin,
      ip: clientIp(req),
      perOrderSolesRaw: b.per_order_soles,
      monthlySolesRaw: b.monthly_soles
    });
    if (!buyerCheck.ok) {
      return rerenderError(buyerCheck.message);
    }

    const rawCode = `kmac_${randomToken(24)}`;
    const codeHash = sha256Hex(rawCode);
    const ts = nowIso();
    const expiresAt = addMinutes(new Date(ts), 5).toISOString();
    const effectiveScope = ctx.scope.includes('buyer_') ? ctx.scope : DEFAULT_BUYER_SCOPE_STR;

    await db
      .prepare(
        `INSERT INTO mcp_oauth_codes (code_hash, client_id, merchant_id, buyer_id, actor_role, redirect_uri, scope, code_challenge, code_challenge_method, resource, expires_at, created_at)
         VALUES (?, ?, NULL, ?, 'BUYER', ?, ?, ?, 'S256', ?, ?, ?)`
      )
      .run(codeHash, ctx.clientId, buyerCheck.buyerId, ctx.redirectUri, effectiveScope, ctx.codeChallenge, ctx.resource || null, expiresAt, ts);

    await audit({
      actorType: 'PAYER',
      actorId: buyerCheck.buyerId,
      action: 'MCP_OAUTH_BUYER_AUTHORIZED',
      target: ctx.clientId,
      result: 'OK',
      ip: clientIp(req),
      details: { client_name: clientName, scope: effectiveScope }
    });

    const redirect = new URL(ctx.redirectUri);
    redirect.searchParams.set('code', rawCode);
    if (ctx.state) redirect.searchParams.set('state', ctx.state);
    return res.redirect(302, redirect.toString());
  }

  const merchant = await findMerchantByPhone9(phone9);
  if (!merchant) {
    // Si conectó desde /mcp general (sin /mcp/store) y solo tiene cuenta Comprador, autenticar como Comprador automáticamente
    if (!ctx.resource.includes('/mcp/store') && !ctx.resource.includes('/mcp/merchant') && !b.actor_role) {
      const onlyBuyer = (await db
        .prepare("SELECT id FROM buyer_profiles WHERE phone = ? AND status <> 'CLOSED' LIMIT 1")
        .get(`+51${phone9}`)) as { id: string } | undefined;
      if (onlyBuyer) {
        const buyerCheck = await verifyOrActivateBuyerForOAuth({
          phone9,
          pin,
          ip: clientIp(req),
          perOrderSolesRaw: b.per_order_soles,
          monthlySolesRaw: b.monthly_soles
        });
        if (!buyerCheck.ok) return rerenderError(buyerCheck.message);
        const rawCode = `kmac_${randomToken(24)}`;
        const ts = nowIso();
        await db
          .prepare(
            `INSERT INTO mcp_oauth_codes (code_hash, client_id, merchant_id, buyer_id, actor_role, redirect_uri, scope, code_challenge, code_challenge_method, resource, expires_at, created_at)
             VALUES (?, ?, NULL, ?, 'BUYER', ?, ?, ?, 'S256', ?, ?, ?)`
          )
          .run(sha256Hex(rawCode), ctx.clientId, buyerCheck.buyerId, ctx.redirectUri, DEFAULT_BUYER_SCOPE_STR, ctx.codeChallenge, ctx.resource || null, addMinutes(new Date(ts), 5).toISOString(), ts);
        const redirect = new URL(ctx.redirectUri);
        redirect.searchParams.set('code', rawCode);
        if (ctx.state) redirect.searchParams.set('state', ctx.state);
        return res.redirect(302, redirect.toString());
      }
    }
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
      `INSERT INTO mcp_oauth_codes (code_hash, client_id, merchant_id, buyer_id, actor_role, redirect_uri, scope, code_challenge, code_challenge_method, resource, expires_at, created_at)
       VALUES (?, ?, ?, NULL, 'MERCHANT', ?, ?, ?, 'S256', ?, ?, ?)`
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

// POST /oauth/token · Intercambio authorization_code (+PKCE S256) y rotación de refresh_token (Comprador y Comercio)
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

    const isBuyerCode = String(codeRow.actor_role || '') === 'BUYER' && Boolean(codeRow.buyer_id);
    const refreshExp = addMinutes(new Date(ts), 30 * 24 * 60).toISOString();

    if (isBuyerCode) {
      const connId = randomId('bmcp', 8);
      const accessToken = `kbm_${randomToken(24)}`;
      const refreshToken = `kbr_${randomToken(28)}`;
      const scopes = String(codeRow.scope || DEFAULT_BUYER_SCOPE_STR).split(/\s+/).filter(Boolean);

      await db.tx(async () => {
        await db
          .prepare(
            `INSERT INTO buyer_mcp_connectors (id, buyer_id, client_name, token_hash, token_prefix, scopes_json, status, created_at)
             VALUES (?, ?, ?, ?, ?, ?, 'ACTIVE', ?)`
          )
          .run(connId, codeRow.buyer_id, `${client.client_name} (OAuth)`.slice(0, 40), sha256Hex(accessToken), `${accessToken.slice(0, 10)}...`, JSON.stringify(scopes), ts);
        await db
          .prepare(
            `INSERT INTO mcp_oauth_refresh_tokens (token_hash, client_id, merchant_id, buyer_id, connector_id, buyer_connector_id, actor_role, scope, expires_at, created_at)
             VALUES (?, ?, NULL, ?, NULL, ?, 'BUYER', ?, ?, ?)`
          )
          .run(sha256Hex(refreshToken), clientId, codeRow.buyer_id, connId, scopes.join(' '), refreshExp, ts);
      });

      return res.status(200).json({
        access_token: accessToken,
        token_type: 'Bearer',
        expires_in: 86400,
        refresh_token: refreshToken,
        scope: scopes.join(' ')
      });
    }

    const connId = randomId('mmcp', 8);
    const accessToken = `kmc_${randomToken(24)}`;
    const refreshToken = `kmr_${randomToken(28)}`;
    const scopes = String(codeRow.scope || DEFAULT_MERCHANT_SCOPE_STR).split(/\s+/).filter(Boolean);

    await db.tx(async () => {
      await db
        .prepare(
          `INSERT INTO merchant_mcp_connectors (id, merchant_id, client_name, token_hash, token_prefix, scopes_json, status, created_at)
           VALUES (?, ?, ?, ?, ?, ?, 'ACTIVE', ?)`
        )
        .run(connId, codeRow.merchant_id, `${client.client_name} (OAuth)`.slice(0, 40), sha256Hex(accessToken), `${accessToken.slice(0, 10)}...`, JSON.stringify(scopes), ts);
      await db
        .prepare(
          `INSERT INTO mcp_oauth_refresh_tokens (token_hash, client_id, merchant_id, buyer_id, connector_id, buyer_connector_id, actor_role, scope, expires_at, created_at)
           VALUES (?, ?, ?, NULL, ?, NULL, 'MERCHANT', ?, ?, ?)`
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

    const isBuyerRefresh = String(oldRow.actor_role || '') === 'BUYER' && Boolean(oldRow.buyer_id);
    const refreshExp = addMinutes(new Date(ts), 30 * 24 * 60).toISOString();

    if (isBuyerRefresh) {
      const newConnId = randomId('bmcp', 8);
      const newAccess = `kbm_${randomToken(24)}`;
      const newRefresh = `kbr_${randomToken(28)}`;
      const scopes = String(oldRow.scope || DEFAULT_BUYER_SCOPE_STR).split(/\s+/).filter(Boolean);

      await db.tx(async () => {
        if (oldRow.buyer_connector_id) {
          await db.prepare("UPDATE buyer_mcp_connectors SET status = 'REVOKED', revoked_at = ? WHERE id = ?").run(ts, oldRow.buyer_connector_id);
        }
        await db
          .prepare(
            `INSERT INTO buyer_mcp_connectors (id, buyer_id, client_name, token_hash, token_prefix, scopes_json, status, created_at)
             VALUES (?, ?, ?, ?, ?, ?, 'ACTIVE', ?)`
          )
          .run(newConnId, oldRow.buyer_id, `${client.client_name} (OAuth)`.slice(0, 40), sha256Hex(newAccess), `${newAccess.slice(0, 10)}...`, JSON.stringify(scopes), ts);
        await db
          .prepare(
            `INSERT INTO mcp_oauth_refresh_tokens (token_hash, client_id, merchant_id, buyer_id, connector_id, buyer_connector_id, actor_role, scope, expires_at, created_at)
             VALUES (?, ?, NULL, ?, NULL, ?, 'BUYER', ?, ?, ?)`
          )
          .run(sha256Hex(newRefresh), clientId, oldRow.buyer_id, newConnId, scopes.join(' '), refreshExp, ts);
      });

      return res.status(200).json({
        access_token: newAccess,
        token_type: 'Bearer',
        expires_in: 86400,
        refresh_token: newRefresh,
        scope: scopes.join(' ')
      });
    }

    const newConnId = randomId('mmcp', 8);
    const newAccess = `kmc_${randomToken(24)}`;
    const newRefresh = `kmr_${randomToken(28)}`;
    const scopes = String(oldRow.scope || DEFAULT_MERCHANT_SCOPE_STR).split(/\s+/).filter(Boolean);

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
          `INSERT INTO mcp_oauth_refresh_tokens (token_hash, client_id, merchant_id, buyer_id, connector_id, buyer_connector_id, actor_role, scope, expires_at, created_at)
           VALUES (?, ?, ?, NULL, ?, NULL, 'MERCHANT', ?, ?, ?)`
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

// RFC 7009 · Token Revocation (kmc_, kmr_, kbm_, kbr_)
mcpOAuthRouter.post('/revoke', oauthLimiter, async (req, res) => {
  const token = String(req.body?.token || '').trim();
  if (token) {
    const ts = nowIso();
    const hash = sha256Hex(token);
    if (token.startsWith('kmc_')) {
      const revoked = (await db
        .prepare("UPDATE merchant_mcp_connectors SET status = 'REVOKED', revoked_at = ? WHERE token_hash = ? AND status = 'ACTIVE' RETURNING id")
        .get(ts, hash)) as { id: string } | undefined;
      if (revoked?.id) {
        await db.prepare('UPDATE mcp_oauth_refresh_tokens SET revoked_at = ? WHERE connector_id = ? AND revoked_at IS NULL').run(ts, revoked.id);
      }
    } else if (token.startsWith('kbm_')) {
      const revoked = (await db
        .prepare("UPDATE buyer_mcp_connectors SET status = 'REVOKED', revoked_at = ? WHERE token_hash = ? AND status = 'ACTIVE' RETURNING id")
        .get(ts, hash)) as { id: string } | undefined;
      if (revoked?.id) {
        await db.prepare('UPDATE mcp_oauth_refresh_tokens SET revoked_at = ? WHERE buyer_connector_id = ? AND revoked_at IS NULL').run(ts, revoked.id);
      }
    } else if (token.startsWith('kmr_') || token.startsWith('kbr_')) {
      await db.prepare('UPDATE mcp_oauth_refresh_tokens SET revoked_at = ? WHERE token_hash = ? AND revoked_at IS NULL').run(ts, hash);
    }
  }
  res.status(200).json({ revoked: true });
});
