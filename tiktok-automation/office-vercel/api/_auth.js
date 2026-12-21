import crypto from 'crypto';

const COOKIE_NAME = 'kuota_office';

function signExp(expStr, secret) {
  const keyMat = crypto.createHash('sha256').update('kuota-office-session-v1:' + secret).digest();
  return crypto.createHmac('sha256', keyMat).update('kuota-office:' + expStr).digest('base64url');
}

function safeEq(a, b) {
  const k = crypto.randomBytes(32);
  const da = crypto.createHmac('sha256', k).update(String(a)).digest();
  const db = crypto.createHmac('sha256', k).update(String(b)).digest();
  return crypto.timingSafeEqual(da, db);
}

export function requireOfficeSession(req, res) {
  const pass = (process.env.OFFICE_PASSWORD || process.env.DASHBOARD_PASSWORD || '').trim();
  const secret = (process.env.OFFICE_SECRET || pass).trim();
  if (!pass) {
    res.status(503).json({ error: 'Acceso no configurado.' });
    return false;
  }
  const rawCookies = String(req.headers.cookie || '');
  const entry = rawCookies.split(/;\s*/).find((c) => c.startsWith(`${COOKIE_NAME}=`));
  if (!entry) {
    res.status(401).json({ error: 'Acceso restringido. Inicia sesión en Kuota Growth Office.' });
    return false;
  }
  const token = entry.slice(COOKIE_NAME.length + 1);
  const dot = token.indexOf('.');
  if (dot <= 0) {
    res.status(401).json({ error: 'Sesión inválida.' });
    return false;
  }
  const expStr = token.slice(0, dot);
  const sig = token.slice(dot + 1);
  const exp = Number(expStr);
  if (!Number.isFinite(exp) || exp <= Date.now() || !sig || !safeEq(sig, signExp(expStr, secret))) {
    res.status(401).json({ error: 'Sesión expirada o inválida.' });
    return false;
  }
  return true;
}
