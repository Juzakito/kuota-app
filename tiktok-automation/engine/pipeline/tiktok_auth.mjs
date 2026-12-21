// tiktok_auth.mjs — Autenticación OAuth 2.0 y auto-refresh para:
//   1) TikTok Business API v1.3 (business-api.tiktok.com/portal — cuentas Business!)
//   2) TikTok Content Posting API v2 (developers.tiktok.com — alternativa Creator)
//
// Uso:
//   node engine/pipeline/tiktok_auth.mjs --provider business                      # OAuth Business API v1.3
//   node engine/pipeline/tiktok_auth.mjs --provider business --exchange-code XXX  # canjea auth_code copiado del portal
//   node engine/pipeline/tiktok_auth.mjs --provider creator                       # OAuth Creator API v2
//   node engine/pipeline/tiktok_auth.mjs --status                                 # muestra estado sin imprimir secretos
//   node engine/pipeline/tiktok_auth.mjs --refresh --provider business            # renueva access_token Business
import crypto from 'crypto';
import fs from 'fs';
import http from 'http';
import path from 'path';
import readline from 'readline';
import { spawn } from 'child_process';
import { fileURLToPath } from 'url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '../..');
export const ENV_TIKTOK = path.join(ROOT, '.claude/scripts/.env.tiktok');

const CREATOR_AUTH_URL = 'https://www.tiktok.com/v2/auth/authorize/';
const CREATOR_TOKEN_URL = 'https://open.tiktokapis.com/v2/oauth/token/';

const BIZ_TOKEN_URL = 'https://business-api.tiktok.com/open_api/v1.3/tt_user/oauth2/token/';
const BIZ_REFRESH_URL = 'https://business-api.tiktok.com/open_api/v1.3/tt_user/oauth2/refresh_token/';
const BIZ_SETTINGS_URL = 'https://business-api.tiktok.com/open_api/v1.3/business/video/settings/';

export function openInBrowser(url) {
  try {
    const parsed = new URL(String(url || ''));
    const isHttps = parsed.protocol === 'https:';
    const isLocalHttp = parsed.protocol === 'http:' && (parsed.hostname === '127.0.0.1' || parsed.hostname === 'localhost');
    if (!isHttps && !isLocalHttp) {
      throw new Error(`Protocolo de URL no permitido: ${parsed.protocol}`);
    }
    const safeUrl = parsed.toString();
    if (process.platform === 'win32') {
      spawn('rundll32.exe', ['url.dll,FileProtocolHandler', safeUrl], {
        detached: true,
        stdio: 'ignore',
        windowsHide: true,
      }).unref();
    } else if (process.platform === 'darwin') {
      spawn('open', [safeUrl], { detached: true, stdio: 'ignore' }).unref();
    } else {
      spawn('xdg-open', [safeUrl], { detached: true, stdio: 'ignore' }).unref();
    }
  } catch {}
}

export async function verifyBusinessConnection() {
  const { accessToken, businessId } = await getValidBusinessAuth();
  if (!businessId) throw new Error('Falta TIKTOK_BUSINESS_ID para verificar la conexión.');
  const q = new URLSearchParams({ business_id: businessId }).toString();
  const res = await fetch(`${BIZ_SETTINGS_URL}?${q}`, {
    method: 'GET',
    headers: { 'Access-Token': accessToken },
  });
  const json = await res.json();
  if (!res.ok || (json.code != null && json.code !== 0)) {
    throw new Error(`Business API verify error (${res.status}, code=${json.code}): ${json.message || JSON.stringify(json)}`);
  }
  return { businessId, settings: json.data || {} };
}

export function loadEnvFile(filePath = ENV_TIKTOK) {
  const out = {};
  if (!fs.existsSync(filePath)) return out;
  for (const raw of fs.readFileSync(filePath, 'utf8').split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || line.startsWith('#')) continue;
    const eq = line.indexOf('=');
    if (eq < 0) continue;
    const k = line.slice(0, eq).trim();
    const v = line.slice(eq + 1).trim();
    if (k) out[k] = v;
  }
  return out;
}

export function saveEnvFile(values, filePath = ENV_TIKTOK) {
  const existing = loadEnvFile(filePath);
  const merged = { ...existing, ...values };
  const keys = [
    'TIKTOK_BUSINESS_APP_ID',
    'TIKTOK_BUSINESS_SECRET',
    'TIKTOK_REDIRECT_URI',
    'TIKTOK_MEDIA_BASE_URL',
    'TIKTOK_BUSINESS_ACCESS_TOKEN',
    'TIKTOK_BUSINESS_REFRESH_TOKEN',
    'TIKTOK_BUSINESS_ID',
    'TIKTOK_BUSINESS_EXPIRES_AT',
    'TIKTOK_CLIENT_KEY',
    'TIKTOK_CLIENT_SECRET',
    'TIKTOK_ACCESS_TOKEN',
    'TIKTOK_REFRESH_TOKEN',
    'TIKTOK_OPEN_ID',
    'TIKTOK_EXPIRES_AT',
  ];
  const extras = Object.keys(merged).filter(k => !keys.includes(k));
  const lines = [
    '# Credenciales y tokens OAuth 2.0 de TikTok API (NUNCA subir a git)',
    ...keys.concat(extras).map(k => `${k}=${merged[k] ?? ''}`),
    '',
  ];
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  fs.writeFileSync(filePath, lines.join('\n'), { encoding: 'utf8', mode: 0o600 });
}

export function getConfig() {
  const f = loadEnvFile(ENV_TIKTOK);
  return {
    // Business API v1.3
    bizAppId: process.env.TIKTOK_BUSINESS_APP_ID || f.TIKTOK_BUSINESS_APP_ID || '',
    bizSecret: process.env.TIKTOK_BUSINESS_SECRET || f.TIKTOK_BUSINESS_SECRET || '',
    bizAccessToken: process.env.TIKTOK_BUSINESS_ACCESS_TOKEN || f.TIKTOK_BUSINESS_ACCESS_TOKEN || '',
    bizRefreshToken: process.env.TIKTOK_BUSINESS_REFRESH_TOKEN || f.TIKTOK_BUSINESS_REFRESH_TOKEN || '',
    bizId: process.env.TIKTOK_BUSINESS_ID || f.TIKTOK_BUSINESS_ID || '',
    bizExpiresAt: Number(process.env.TIKTOK_BUSINESS_EXPIRES_AT || f.TIKTOK_BUSINESS_EXPIRES_AT || 0),
    mediaBaseUrl: (process.env.TIKTOK_MEDIA_BASE_URL || f.TIKTOK_MEDIA_BASE_URL || '').replace(/\/+$/, ''),
    // Compartido
    redirectUri: process.env.TIKTOK_REDIRECT_URI || f.TIKTOK_REDIRECT_URI || 'https://kuota.pro/callback',
    // Creator API v2
    clientKey: process.env.TIKTOK_CLIENT_KEY || f.TIKTOK_CLIENT_KEY || '',
    clientSecret: process.env.TIKTOK_CLIENT_SECRET || f.TIKTOK_CLIENT_SECRET || '',
    accessToken: process.env.TIKTOK_ACCESS_TOKEN || f.TIKTOK_ACCESS_TOKEN || '',
    refreshToken: process.env.TIKTOK_REFRESH_TOKEN || f.TIKTOK_REFRESH_TOKEN || '',
    openId: process.env.TIKTOK_OPEN_ID || f.TIKTOK_OPEN_ID || '',
    expiresAt: Number(process.env.TIKTOK_EXPIRES_AT || f.TIKTOK_EXPIRES_AT || 0),
  };
}

// ———————————————————— BUSINESS API v1.3 (business-api.tiktok.com) ————————————————————
export async function exchangeBusinessAuthCode(authCode) {
  const cfg = getConfig();
  if (!cfg.bizAppId || !cfg.bizSecret) {
    throw new Error('Faltan TIKTOK_BUSINESS_APP_ID y TIKTOK_BUSINESS_SECRET en .claude/scripts/.env.tiktok');
  }
  const res = await fetch(BIZ_TOKEN_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      client_id: cfg.bizAppId,
      client_secret: cfg.bizSecret,
      grant_type: 'authorization_code',
      auth_code: authCode,
      redirect_uri: cfg.redirectUri,
    }),
  });
  const json = await res.json();
  if (!res.ok || (json.code != null && json.code !== 0)) {
    throw new Error(`TikTok Business OAuth error (${res.status}): ${json.message || JSON.stringify(json)}`);
  }
  const d = json.data || json;
  const expiresAt = Date.now() + Number(d.expires_in || 86400) * 1000;
  saveEnvFile({
    TIKTOK_BUSINESS_ACCESS_TOKEN: d.access_token || '',
    TIKTOK_BUSINESS_REFRESH_TOKEN: d.refresh_token || '',
    TIKTOK_BUSINESS_ID: d.open_id || d.business_id || cfg.bizId || '',
    TIKTOK_BUSINESS_EXPIRES_AT: String(expiresAt),
  });
  return { accessToken: d.access_token, businessId: d.open_id || d.business_id || cfg.bizId, expiresAt };
}

export async function getValidBusinessAuth() {
  const cfg = getConfig();
  if (!cfg.bizAccessToken && !cfg.bizRefreshToken) {
    throw new Error(
      'Faltan credenciales de TikTok Business API en .claude/scripts/.env.tiktok.\n' +
      '1. Copia .claude/scripts/.env.tiktok.example → .claude/scripts/.env.tiktok\n' +
      '2. Coloca TIKTOK_BUSINESS_APP_ID y TIKTOK_BUSINESS_SECRET (de https://business-api.tiktok.com/portal)\n' +
      '3. Corre: npm run tiktok:auth:business'
    );
  }
  if (cfg.bizAccessToken && (!cfg.bizExpiresAt || Date.now() < cfg.bizExpiresAt - 5 * 60 * 1000)) {
    return { accessToken: cfg.bizAccessToken, businessId: cfg.bizId };
  }
  if (!cfg.bizRefreshToken || !cfg.bizAppId || !cfg.bizSecret) {
    throw new Error('El TIKTOK_BUSINESS_ACCESS_TOKEN expiró. Vuelve a correr: npm run tiktok:auth:business');
  }
  console.log('  [AUTH] Renovando access_token de TikTok Business API v1.3...');
  const res = await fetch(BIZ_REFRESH_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      client_id: cfg.bizAppId,
      client_secret: cfg.bizSecret,
      grant_type: 'refresh_token',
      refresh_token: cfg.bizRefreshToken,
    }),
  });
  const json = await res.json();
  if (!res.ok || (json.code != null && json.code !== 0)) {
    throw new Error(`TikTok Business refresh error (${res.status}): ${json.message || JSON.stringify(json)}`);
  }
  const d = json.data || json;
  const expiresAt = Date.now() + Number(d.expires_in || 86400) * 1000;
  saveEnvFile({
    TIKTOK_BUSINESS_ACCESS_TOKEN: d.access_token || '',
    TIKTOK_BUSINESS_REFRESH_TOKEN: d.refresh_token || cfg.bizRefreshToken,
    TIKTOK_BUSINESS_ID: d.open_id || cfg.bizId || '',
    TIKTOK_BUSINESS_EXPIRES_AT: String(expiresAt),
  });
  return { accessToken: d.access_token, businessId: d.open_id || cfg.bizId };
}

// ———————————————————— CREATOR API v2 (open.tiktokapis.com) ————————————————————
async function exchangeCreatorToken(params) {
  const res = await fetch(CREATOR_TOKEN_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded', 'Cache-Control': 'no-cache' },
    body: new URLSearchParams(params).toString(),
  });
  const data = await res.json();
  if (!res.ok || data.error) {
    throw new Error(`TikTok OAuth error (${res.status}): ${data.error_description || data.error || JSON.stringify(data)}`);
  }
  const expiresAt = Date.now() + Number(data.expires_in || 86400) * 1000;
  saveEnvFile({
    TIKTOK_ACCESS_TOKEN: data.access_token,
    TIKTOK_REFRESH_TOKEN: data.refresh_token || params.refresh_token || '',
    TIKTOK_OPEN_ID: data.open_id || '',
    TIKTOK_EXPIRES_AT: String(expiresAt),
  });
  return { ...data, expiresAt };
}

export async function getValidAccessToken() {
  const cfg = getConfig();
  if (!cfg.accessToken && !cfg.refreshToken) {
    throw new Error(
      'Faltan credenciales OAuth de TikTok Creator API v2 en .claude/scripts/.env.tiktok.\n' +
      'Para cuenta Business usa --mode business (npm run tiktok:auth:business).'
    );
  }
  if (cfg.accessToken && (!cfg.expiresAt || Date.now() < cfg.expiresAt - 5 * 60 * 1000)) {
    return cfg.accessToken;
  }
  if (!cfg.refreshToken || !cfg.clientKey || !cfg.clientSecret) {
    throw new Error('El TIKTOK_ACCESS_TOKEN expiró. Vuelve a correr: npm run tiktok:auth:creator');
  }
  console.log('  [AUTH] Renovando access_token de TikTok Creator API v2...');
  const data = await exchangeCreatorToken({
    client_key: cfg.clientKey,
    client_secret: cfg.clientSecret,
    grant_type: 'refresh_token',
    refresh_token: cfg.refreshToken,
  });
  return data.access_token;
}

// ———————————————————— FLUJO OAUTH INTERACTIVO LOCAL O HTTPS ————————————————————
function askLine(promptText) {
  const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
  return new Promise(res => rl.question(promptText, ans => { rl.close(); res(ans.trim()); }));
}

function extractAuthCode(raw) {
  const s = (raw || '').trim();
  if (!s) return '';
  if (s.startsWith('http://') || s.startsWith('https://')) {
    try {
      const u = new URL(s);
      return u.searchParams.get('auth_code') || u.searchParams.get('code') || '';
    } catch {}
  }
  return s;
}

async function waitForCallback(redirectUri, expectedState) {
  const u = new URL(redirectUri);
  const isLocal = ['localhost', '127.0.0.1'].includes(u.hostname);
  if (!isLocal) {
    console.log(`Tu Redirect URL es externo (${redirectUri}).`);
    console.log('Después de autorizar en TikTok, el navegador te redirigirá a esa URL con ?auth_code=... (o ?code=...).');
    const pasted = await askLine('\nPega aquí la URL completa de redirección (o solo el auth_code): ');
    const code = extractAuthCode(pasted);
    if (!code) throw new Error('No se encontró auth_code/code en el valor pegado.');
    return code;
  }
  const port = Number(u.port || 3456);
  const cbPath = u.pathname || '/callback';

  return new Promise((resolve, reject) => {
    const srv = http.createServer((req, res) => {
      const reqUrl = new URL(req.url || '/', `http://127.0.0.1:${port}`);
      if (reqUrl.pathname !== cbPath) { res.writeHead(404); return res.end('Not found'); }
      const err = reqUrl.searchParams.get('error');
      const gotState = reqUrl.searchParams.get('state');
      const gotCode = reqUrl.searchParams.get('auth_code') || reqUrl.searchParams.get('code');
      if (err) {
        res.writeHead(400, { 'Content-Type': 'text/plain; charset=utf-8', 'X-Content-Type-Options': 'nosniff' });
        res.end(`Autorización rechazada: ${err}`);
        srv.close();
        return reject(new Error(`OAuth rechazado: ${err}`));
      }
      if (!gotCode || (expectedState && (!gotState || gotState !== expectedState))) {
        res.writeHead(400, { 'Content-Type': 'text/plain; charset=utf-8', 'X-Content-Type-Options': 'nosniff' });
        res.end('Estado inválido o falta code/auth_code');
        srv.close();
        return reject(new Error('OAuth state inválido o falta code'));
      }
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      res.end('<h2>✅ Cuenta TikTok Business de Kuota conectada. Ya puedes cerrar esta pestaña.</h2>');
      srv.close();
      resolve(gotCode);
    });
    srv.listen(port, '127.0.0.1');
  });
}

async function interactiveBusinessLogin(customAuthUrl = '') {
  const cfg = getConfig();
  if (!cfg.bizAppId || !cfg.bizSecret) {
    throw new Error(
      'Configura TIKTOK_BUSINESS_APP_ID y TIKTOK_BUSINESS_SECRET en .claude/scripts/.env.tiktok.\n' +
      'Los obtienes en https://business-api.tiktok.com/portal → My Apps → App Detail → Basic Information.'
    );
  }
  const state = crypto.randomBytes(16).toString('hex');
  const authUrl = customAuthUrl || (`${CREATOR_AUTH_URL}?` + new URLSearchParams({
    client_key: cfg.bizAppId,
    scope: 'user.info.basic,video.publish,video.upload',
    response_type: 'code',
    redirect_uri: cfg.redirectUri,
    state,
  }).toString());

  console.log('\nAbriendo URL de autorización en tu navegador (inicia sesión con la cuenta TikTok Business de Kuota):\n');
  console.log(authUrl);
  console.log(`\n(Si en business-api.tiktok.com/portal tienes una "TikTok Account Authorization URL" propia con redirect ${cfg.redirectUri}, puedes abrir esa misma URL.)`);
  console.log(`\nEsperando callback en ${cfg.redirectUri} ...\n`);
  openInBrowser(authUrl);

  const code = await waitForCallback(cfg.redirectUri, customAuthUrl ? '' : state);
  const res = await exchangeBusinessAuthCode(code);
  console.log(`✅ TikTok Business API conectada! business_id=${res.businessId || '(revisar)'}`);
  console.log('✅ Tokens guardados en .claude/scripts/.env.tiktok');
  try {
    const check = await verifyBusinessConnection();
    console.log('✅ Verificación en vivo /business/video/settings/ OK:', JSON.stringify(check.settings));
  } catch (e) {
    console.log(`⚠️ Token guardado, pero /business/video/settings/ respondió: ${e.message}`);
  }
}

async function interactiveCreatorLogin(scopeMode = 'publish') {
  const cfg = getConfig();
  if (!cfg.clientKey || !cfg.clientSecret) {
    throw new Error('Configura TIKTOK_CLIENT_KEY y TIKTOK_CLIENT_SECRET en .claude/scripts/.env.tiktok.');
  }
  const verifier = crypto.randomBytes(32).toString('base64url');
  const challenge = crypto.createHash('sha256').update(verifier).digest('base64url');
  const state = crypto.randomBytes(16).toString('hex');
  const scopes = scopeMode === 'inbox' ? 'user.info.basic,video.upload' : 'user.info.basic,video.publish,video.upload';

  const authUrl = `${CREATOR_AUTH_URL}?` + new URLSearchParams({
    client_key: cfg.clientKey,
    scope: scopes,
    response_type: 'code',
    redirect_uri: cfg.redirectUri,
    state,
    code_challenge: challenge,
    code_challenge_method: 'S256',
  }).toString();

  console.log('\nAbre esta URL en tu navegador para autorizar TikTok Creator API v2:\n');
  console.log(authUrl);
  console.log(`\nEsperando callback en ${cfg.redirectUri} ...\n`);

  const code = await waitForCallback(cfg.redirectUri, state);
  await exchangeCreatorToken({
    client_key: cfg.clientKey,
    client_secret: cfg.clientSecret,
    code,
    grant_type: 'authorization_code',
    redirect_uri: cfg.redirectUri,
    code_verifier: verifier,
  });
  console.log('✅ Tokens Creator API v2 guardados en .claude/scripts/.env.tiktok');
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const argv = process.argv.slice(2);
  const flag = (k, d = null) => { const i = argv.indexOf(k); return i >= 0 ? argv[i + 1] : d; };
  const provider = flag('--provider', 'business');

  if (argv.includes('--status')) {
    const c = getConfig();
    console.log(JSON.stringify({
      envFileExists: fs.existsSync(ENV_TIKTOK),
      businessApi: {
        hasAppId: Boolean(c.bizAppId),
        hasSecret: Boolean(c.bizSecret),
        hasAccessToken: Boolean(c.bizAccessToken),
        hasRefreshToken: Boolean(c.bizRefreshToken),
        businessId: c.bizId || null,
        mediaBaseUrl: c.mediaBaseUrl || null,
        tokenActive: Boolean(c.bizAccessToken && (!c.bizExpiresAt || Date.now() < c.bizExpiresAt)),
        expiresAt: c.bizExpiresAt ? new Date(c.bizExpiresAt).toISOString() : null,
      },
      creatorApi: {
        hasClientKey: Boolean(c.clientKey),
        hasAccessToken: Boolean(c.accessToken),
        openId: c.openId || null,
        tokenActive: Boolean(c.accessToken && (!c.expiresAt || Date.now() < c.expiresAt)),
      },
    }, null, 2));
  } else if (flag('--exchange-code')) {
    const res = await exchangeBusinessAuthCode(flag('--exchange-code'));
    console.log(`✅ auth_code canjeado! business_id=${res.businessId} (guardado en .claude/scripts/.env.tiktok)`);
  } else if (argv.includes('--verify')) {
    const check = await verifyBusinessConnection();
    console.log(JSON.stringify({ ok: true, ...check }, null, 2));
  } else if (argv.includes('--refresh')) {
    if (provider === 'creator') await getValidAccessToken();
    else await getValidBusinessAuth();
    console.log(`✅ Token TikTok (${provider}) verificado/renovado.`);
  } else if (provider === 'creator') {
    await interactiveCreatorLogin(flag('--scope', 'publish'));
  } else {
    await interactiveBusinessLogin(flag('--auth-url', ''));
  }
}
