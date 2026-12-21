// Vercel Routing Middleware — Protección server-side con cookie HttpOnly firmada HMAC-SHA256 para Kuota Growth Office.
// Bloquea acceso público al CRM interno y a POST /api/action; mantiene abiertos /api/health y favicons.
import { next } from '@vercel/functions';

export const config = {
  matcher: [
    '/((?!api/health$|favicon\\.png$|favicon\\.ico$).*)',
  ],
};

const COOKIE_NAME = 'kuota_office';
const SESSION_DAYS = 30;
const SESSION_MAX_AGE = SESSION_DAYS * 86400;

function timingSafeEqualStr(a, b) {
  const enc = new TextEncoder();
  const x = enc.encode(String(a));
  const y = enc.encode(String(b));
  const len = Math.max(x.length, y.length);
  let diff = x.length ^ y.length;
  for (let i = 0; i < len; i++) {
    diff |= (x[i] ?? 0) ^ (y[i] ?? 0);
  }
  return diff === 0;
}

async function signExp(expStr, secret) {
  const enc = new TextEncoder();
  const keyMat = await crypto.subtle.digest('SHA-256', enc.encode('kuota-office-session-v1:' + secret));
  const key = await crypto.subtle.importKey(
    'raw',
    keyMat,
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign'],
  );
  const sig = await crypto.subtle.sign('HMAC', key, enc.encode('kuota-office:' + expStr));
  let bin = '';
  const bytes = new Uint8Array(sig);
  for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

async function hasValidSession(request, secret) {
  const rawCookies = request.headers.get('cookie') || '';
  const entry = rawCookies.split(/;\s*/).find((c) => c.startsWith(`${COOKIE_NAME}=`));
  if (!entry) return false;
  const token = entry.slice(COOKIE_NAME.length + 1);
  const dot = token.indexOf('.');
  if (dot <= 0) return false;
  const expStr = token.slice(0, dot);
  const sig = token.slice(dot + 1);
  const exp = Number(expStr);
  if (!Number.isFinite(exp) || exp <= Date.now() || !sig) return false;
  const expected = await signExp(expStr, secret);
  return timingSafeEqualStr(sig, expected);
}

function buildCookie(value, maxAge) {
  return `${COOKIE_NAME}=${value}; Max-Age=${maxAge}; Path=/; HttpOnly; Secure; SameSite=Lax`;
}

function safeNextPath(raw) {
  const s = String(raw || '/').trim();
  if (!/^\/(?:[^/\\]|$)/.test(s) || s.includes('\\') || s.startsWith('/__office_auth')) return '/';
  try {
    const u = new URL(s, 'https://kuota.local');
    if (u.origin !== 'https://kuota.local') return '/';
    return u.pathname + u.search;
  } catch {
    return '/';
  }
}

const GATE_SEC_HEADERS = {
  'Content-Type': 'text/html; charset=utf-8',
  'Cache-Control': 'no-store',
  'X-Frame-Options': 'DENY',
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'no-referrer',
  'Strict-Transport-Security': 'max-age=63072000; includeSubDomains; preload',
};

function escAttr(s) {
  return String(s ?? '').replace(/[&<>"']/g, (c) => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
  }[c]));
}

function renderGate(nextPath, errorMessage = '') {
  return `<!DOCTYPE html>
<html lang="es">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>Acceso restringido · Kuota Growth Office</title>
  <meta name="robots" content="noindex, nofollow">
  <link rel="icon" type="image/png" href="/favicon.png">
  <style>
    :root { --navy:#0B2545; --blue:#1A3BB0; --deep:#00248B; --muted:#4A5F7E; --border:#CBDDF8; --danger:#DC2626; }
    * { box-sizing:border-box; margin:0; padding:0; }
    body {
      min-height:100vh; display:flex; align-items:center; justify-content:center; padding:24px;
      background:radial-gradient(circle at top right, rgba(26,59,176,.14), transparent 46%), linear-gradient(160deg,#F8FAFF 0%,#EEF3FD 100%);
      color:var(--navy); font-family:Inter,system-ui,-apple-system,sans-serif;
    }
    .card {
      width:100%; max-width:410px; background:#fff; border:1px solid var(--border);
      border-radius:22px; padding:34px 30px 28px; box-shadow:0 20px 50px rgba(11,37,69,.10);
    }
    .brand { display:flex; align-items:center; gap:12px; margin-bottom:22px; }
    .brand img { width:38px; height:38px; border-radius:10px; object-fit:contain; }
    .badge {
      display:inline-flex; font-size:11px; font-weight:700; letter-spacing:.06em; text-transform:uppercase;
      color:var(--blue); background:rgba(26,59,176,.08); padding:4px 10px; border-radius:999px; margin-bottom:10px;
    }
    h1 { font-size:23px; font-weight:800; line-height:1.2; margin-bottom:8px; }
    p.lead { font-size:14px; line-height:1.55; color:var(--muted); margin-bottom:22px; }
    label { display:block; font-size:13px; font-weight:600; margin-bottom:8px; }
    input[type="password"] {
      width:100%; height:48px; padding:0 14px; border-radius:13px; border:1.5px solid var(--border);
      background:#F9FBFF; color:var(--navy); font-size:15px; outline:none;
    }
    input[type="password"]:focus { border-color:var(--blue); box-shadow:0 0 0 4px rgba(26,59,176,.12); background:#fff; }
    button {
      margin-top:16px; width:100%; height:46px; border:0; border-radius:13px; cursor:pointer;
      background:linear-gradient(135deg,var(--deep) 0%,var(--blue) 100%); color:#fff;
      font-size:15px; font-weight:700; box-shadow:0 10px 24px rgba(26,59,176,.22);
    }
    .err {
      margin-top:12px; padding:10px 12px; border-radius:10px; background:#FEF2F2;
      border:1px solid #FECACA; color:var(--danger); font-size:13px; font-weight:500;
    }
    .foot {
      margin-top:20px; padding-top:14px; border-top:1px solid #EEF3FD;
      font-size:12px; color:var(--muted); text-align:center;
    }
  </style>
</head>
<body>
  <main class="card">
    <div class="brand">
      <img src="/favicon.png" alt="Kuota">
      <div>
        <div style="font-weight:800;font-size:17px;">Kuota</div>
        <div style="font-size:12px;color:#4A5F7E;">Growth Office · CRM &amp; Agentes</div>
      </div>
    </div>
    <span class="badge">Acceso interno</span>
    <h1>Oficina de Growth</h1>
    <p class="lead">Ingresa la contraseña del equipo de Kuota (la misma del panel de contenidos) para abrir la oficina y gestionar el CRM.</p>
    <form method="post" action="/__office_auth">
      <input type="hidden" name="next" value="${escAttr(nextPath)}">
      <label for="password">Contraseña del equipo</label>
      <input id="password" name="password" type="password" autocomplete="current-password" required autofocus>
      ${errorMessage ? `<p class="err" role="alert">${escAttr(errorMessage)}</p>` : ''}
      <button type="submit">Entrar a Kuota Office</button>
    </form>
    <p class="foot">Sesión firmada con HMAC-SHA256 &middot; Cookie HttpOnly (30 días)</p>
  </main>
</body>
</html>`;
}

export default async function middleware(request) {
  const PASS = (process.env.OFFICE_PASSWORD || process.env.DASHBOARD_PASSWORD || '').trim();
  const SECRET = (process.env.OFFICE_SECRET || PASS).trim();
  if (!PASS) {
    return new Response('Falta configurar DASHBOARD_PASSWORD u OFFICE_PASSWORD en Vercel.', {
      status: 503,
      headers: { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store' },
    });
  }

  const url = new URL(request.url);

  if (url.pathname === '/__office_auth') {
    if (request.method !== 'POST') {
      return new Response(null, { status: 303, headers: { Location: '/' } });
    }
    const params = new URLSearchParams(await request.text());
    if ((params.get('action') || '') === 'logout') {
      return new Response(null, {
        status: 303,
        headers: {
          'Set-Cookie': buildCookie('', 0),
          Location: '/',
          'Cache-Control': 'no-store',
        },
      });
    }
    const submitted = (params.get('password') || '').trim();
    const target = safeNextPath(params.get('next'));
    if (!timingSafeEqualStr(submitted, PASS)) {
      return new Response(
        renderGate(target, 'Contraseña incorrecta. Usa la clave del equipo de Kuota Growth.'),
        {
          status: 401,
          headers: GATE_SEC_HEADERS,
        },
      );
    }
    const expStr = String(Date.now() + SESSION_MAX_AGE * 1000);
    const sig = await signExp(expStr, SECRET);
    return new Response(null, {
      status: 303,
      headers: {
        'Set-Cookie': buildCookie(`${expStr}.${sig}`, SESSION_MAX_AGE),
        Location: target,
        'Cache-Control': 'no-store',
      },
    });
  }

  if (await hasValidSession(request, SECRET)) {
    return next({
      headers: {
        'Cache-Control': 'private, no-store',
      },
    });
  }

  const accept = request.headers.get('accept') || '';
  if (url.pathname.startsWith('/api/') || (accept.includes('application/json') && !accept.includes('text/html'))) {
    return new Response(
      JSON.stringify({ error: 'Acceso restringido. Inicia sesión en Kuota Growth Office.' }),
      {
        status: 401,
        headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' },
      },
    );
  }

  const nextPath = safeNextPath(url.pathname + url.search);
  return new Response(renderGate(nextPath), {
    status: 401,
    headers: GATE_SEC_HEADERS,
  });
}
