// Vercel Routing Middleware — Protección server-side con PIN de 6 dígitos para auditoria-archify.
// Intercepta todas las rutas protegidas antes del CDN cache. Solo los favicons y el logotipo público
// quedan abiertos para el ícono del proyecto en Vercel y la pantalla de acceso.
import { next } from '@vercel/functions';

export const config = {
  matcher: [
    '/((?!favicon\\.png$|favicon\\.ico$|assets/LogoKuota_\\.png$|assets/KuotaLogotipo\\.png$).*)',
  ],
};

const COOKIE_NAME = 'kuota_archify';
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
  const keyMat = await crypto.subtle.digest('SHA-256', enc.encode('kuota-archify-session-v1:' + secret));
  const key = await crypto.subtle.importKey(
    'raw',
    keyMat,
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign'],
  );
  const sig = await crypto.subtle.sign('HMAC', key, enc.encode('kuota-archify:' + expStr));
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
  if (!/^\/(?:[^/\\]|$)/.test(s) || s.includes('\\') || s.startsWith('/__archify_auth')) return '/';
  try {
    const u = new URL(s, 'https://kuota.local');
    if (u.origin !== 'https://kuota.local') return '/';
    return u.pathname + u.search;
  } catch {
    return '/';
  }
}

const PIN_GATE_HEADERS = {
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

function renderPinGate(nextPath, errorMessage = '') {
  return `<!DOCTYPE html>
<html lang="es">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>Acceso restringido · Portal Técnico Kuota</title>
  <meta name="robots" content="noindex, nofollow">
  <link rel="icon" type="image/png" href="/favicon.png">
  <link rel="apple-touch-icon" href="/favicon.png">
  <link rel="preconnect" href="https://fonts.googleapis.com">
  <link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
  <link href="https://fonts.googleapis.com/css2?family=Inter:wght@400;500;600;700&family=Plus+Jakarta+Sans:wght@600;700;800&family=JetBrains+Mono:wght@500;600&display=swap" rel="stylesheet">
  <style>
    :root {
      --navy: #0B2545;
      --blue: #1A3BB0;
      --blue-deep: #00248B;
      --lav: #EEF3FD;
      --ink: #0B2545;
      --muted: #4A5F7E;
      --border: #CBDDF8;
      --danger: #DC2626;
    }
    * { box-sizing: border-box; margin: 0; padding: 0; }
    body {
      min-height: 100vh;
      display: flex;
      flex-direction: column;
      align-items: center;
      justify-content: center;
      padding: 24px;
      background: radial-gradient(circle at top right, rgba(26, 59, 176, 0.14), transparent 46%),
                  linear-gradient(160deg, #F8FAFF 0%, #EEF3FD 100%);
      color: var(--ink);
      font-family: "Inter", system-ui, -apple-system, sans-serif;
      -webkit-font-smoothing: antialiased;
    }
    .card {
      width: 100%;
      max-width: 420px;
      background: #FFFFFF;
      border: 1px solid var(--border);
      border-radius: 24px;
      padding: 36px 32px 32px;
      box-shadow: 0 20px 50px rgba(11, 37, 69, 0.10);
    }
    .brand {
      display: flex;
      align-items: center;
      gap: 12px;
      margin-bottom: 24px;
    }
    .brand img {
      width: 40px;
      height: 40px;
      border-radius: 10px;
      object-fit: contain;
    }
    .badge {
      display: inline-flex;
      align-items: center;
      gap: 6px;
      font-size: 11px;
      font-weight: 700;
      letter-spacing: 0.06em;
      text-transform: uppercase;
      color: var(--blue);
      background: rgba(26, 59, 176, 0.08);
      padding: 4px 10px;
      border-radius: 999px;
      margin-bottom: 10px;
    }
    h1 {
      font-family: "Plus Jakarta Sans", system-ui, sans-serif;
      font-size: 24px;
      font-weight: 800;
      line-height: 1.2;
      color: var(--navy);
      margin-bottom: 8px;
    }
    p.lead {
      font-size: 14px;
      line-height: 1.55;
      color: var(--muted);
      margin-bottom: 24px;
    }
    label {
      display: block;
      font-size: 13px;
      font-weight: 600;
      color: var(--navy);
      margin-bottom: 8px;
    }
    input[type="password"] {
      width: 100%;
      height: 52px;
      padding: 0 16px;
      border-radius: 14px;
      border: 1.5px solid var(--border);
      background: #F9FBFF;
      color: var(--navy);
      font-family: "JetBrains Mono", monospace;
      font-size: 22px;
      font-weight: 600;
      letter-spacing: 0.35em;
      text-align: center;
      outline: none;
      transition: border-color 0.15s ease, box-shadow 0.15s ease;
    }
    input[type="password"]:focus {
      border-color: var(--blue);
      box-shadow: 0 0 0 4px rgba(26, 59, 176, 0.12);
      background: #FFFFFF;
    }
    button {
      margin-top: 18px;
      width: 100%;
      height: 48px;
      border: 0;
      border-radius: 14px;
      background: linear-gradient(135deg, var(--blue-deep) 0%, var(--blue) 100%);
      color: #FFFFFF;
      font-family: "Plus Jakarta Sans", system-ui, sans-serif;
      font-size: 15px;
      font-weight: 700;
      cursor: pointer;
      transition: transform 0.15s ease, box-shadow 0.15s ease;
      box-shadow: 0 10px 24px rgba(26, 59, 176, 0.24);
    }
    button:hover { transform: translateY(-1px); box-shadow: 0 14px 28px rgba(26, 59, 176, 0.30); }
    button:active { transform: translateY(0); }
    .err {
      margin-top: 12px;
      padding: 10px 12px;
      border-radius: 10px;
      background: #FEF2F2;
      border: 1px solid #FECACA;
      color: var(--danger);
      font-size: 13px;
      font-weight: 500;
    }
    .foot {
      margin-top: 22px;
      padding-top: 16px;
      border-top: 1px solid #EEF3FD;
      font-size: 12px;
      color: var(--muted);
      text-align: center;
    }
  </style>
</head>
<body>
  <main class="card">
    <div class="brand">
      <img src="/assets/LogoKuota_.png" alt="Kuota">
      <div>
        <div style="font-family:'Plus Jakarta Sans',sans-serif;font-weight:800;font-size:17px;color:#0B2545;">Kuota</div>
        <div style="font-size:12px;color:#4A5F7E;">Portal Técnico &amp; Auditoría Archify</div>
      </div>
    </div>
    <span class="badge">Acceso Protegido · PIN 6 dígitos</span>
    <h1>Arquitectura y Seguridad</h1>
    <p class="lead">Este portal contiene documentación técnica interna, auditorías de seguridad y diagramas confidenciales de Kuota.</p>
    <form method="post" action="/__archify_auth">
      <input type="hidden" name="next" value="${escAttr(nextPath)}">
      <label for="pin">PIN de acceso (6 dígitos)</label>
      <input id="pin" name="pin" type="password" inputmode="numeric" pattern="[0-9]{6}" minlength="6" maxlength="6" placeholder="••••••" autocomplete="one-time-code" required autofocus>
      ${errorMessage ? `<p class="err" role="alert">${escAttr(errorMessage)}</p>` : ''}
      <button type="submit">Desbloquear portal técnico</button>
    </form>
    <p class="foot">Sesión firmada con HMAC-SHA256 &middot; Cookie HttpOnly (30 días)</p>
  </main>
</body>
</html>`;
}

export default async function middleware(request) {
  const PIN = process.env.ARCHIFY_PIN || '';
  const SECRET = process.env.ARCHIFY_SECRET || PIN;
  if (!PIN) {
    return new Response('Falta configurar ARCHIFY_PIN en Vercel.', {
      status: 503,
      headers: { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store' },
    });
  }

  const url = new URL(request.url);

  // Endpoint virtual de autenticación / logout
  if (url.pathname === '/__archify_auth') {
    if (request.method !== 'POST') {
      return new Response(null, { status: 303, headers: { Location: '/' } });
    }
    const rawBody = await request.text();
    const params = new URLSearchParams(rawBody);
    const action = params.get('action') || '';
    if (action === 'logout') {
      return new Response(null, {
        status: 303,
        headers: {
          'Set-Cookie': buildCookie('', 0),
          Location: '/',
          'Cache-Control': 'no-store',
        },
      });
    }
    const submittedPin = (params.get('pin') || '').trim();
    const target = safeNextPath(params.get('next'));
    if (!timingSafeEqualStr(submittedPin, PIN)) {
      return new Response(
        renderPinGate(target, 'PIN incorrecto. Verifica los 6 dígitos con el equipo de Kuota.'),
        {
          status: 401,
          headers: PIN_GATE_HEADERS,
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
      JSON.stringify({ error: 'Acceso restringido. Ingresa el PIN técnico de Kuota.' }),
      {
        status: 401,
        headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' },
      },
    );
  }

  const nextPath = safeNextPath(url.pathname + url.search);
  return new Response(renderPinGate(nextPath), {
    status: 401,
    headers: PIN_GATE_HEADERS,
  });
}
