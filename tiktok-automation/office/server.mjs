// office/server.mjs — Servidor local de la Oficina de Agentes Kuota (Pokémon GBA + Pixel Agents + SSE en vivo)
// Uso: npm run office  (abre en http://localhost:4321)
import fs from 'fs';
import http from 'http';
import os from 'os';
import path from 'path';
import { spawn } from 'child_process';
import { fileURLToPath } from 'url';
import { buildCrmState, syncCrm } from '../engine/pipeline/sync_crm.mjs';
import { planSchedule } from '../engine/pipeline/scheduler.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '..');
const FONTS_DIR = path.join(ROOT, 'engine/kuota-toon/fonts');
const PORT = Number(process.env.OFFICE_PORT || process.env.PORT || 4321);

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.svg': 'image/svg+xml',
  '.mp4': 'video/mp4',
  '.woff2': 'font/woff2',
  '.woff': 'font/woff',
  '.ttf': 'font/ttf',
};

const activeJobs = {}; // agentId -> { task, startedAt, slug }
const sseClients = new Set();
const activityLog = [
  { ts: new Date().toISOString(), agent: 'kuota-tiktok-orquestador', level: 'ok', msg: 'Oficina Pokémon GBA Kuota inicializada · Temporada 1 (10 episodios) + SSE activo.' },
];

function broadcastEvent(eventType = 'state_changed', payload = {}) {
  const data = JSON.stringify({ type: eventType, ts: Date.now(), ...payload });
  for (const res of sseClients) {
    try { res.write(`data: ${data}\n\n`); } catch { sseClients.delete(res); }
  }
}

function pushLog(agent, msg, level = 'info') {
  activityLog.unshift({ ts: new Date().toISOString(), agent, level, msg });
  if (activityLog.length > 60) activityLog.length = 60;
  broadcastEvent('log', { agent, level });
}

// Detector pasivo estilo Pixel Agents: solo inspecciona mtime de .jsonl recientes (NUNCA lee contenido/secretos!)
function detectExternalSessions() {
  const sessions = [];
  const cutoff = Date.now() - 120_000;
  try {
    const claudeProjects = path.join(os.homedir(), '.claude', 'projects');
    if (fs.existsSync(claudeProjects)) {
      for (const proj of fs.readdirSync(claudeProjects, { withFileTypes: true })) {
        if (!proj.isDirectory()) continue;
        const pdir = path.join(claudeProjects, proj.name);
        let newest = 0;
        for (const f of fs.readdirSync(pdir)) {
          if (!f.endsWith('.jsonl')) continue;
          try {
            const st = fs.statSync(path.join(pdir, f));
            if (st.mtimeMs > newest) newest = st.mtimeMs;
          } catch {}
        }
        if (newest >= cutoff) {
          sessions.push({ source: 'claude-code', project: proj.name.slice(-28), lastSeenMs: newest });
        }
      }
    }
  } catch {}
  return sessions;
}

// File watcher de Videos_redes/ y episodes/ para refrescar la oficina al instante vía SSE
let watchDebounce = null;
for (const dir of [path.join(ROOT, 'Videos_redes'), path.join(ROOT, 'episodes')]) {
  try {
    if (fs.existsSync(dir)) {
      fs.watch(dir, { recursive: true }, () => {
        clearTimeout(watchDebounce);
        watchDebounce = setTimeout(() => broadcastEvent('fs_change'), 450);
      });
    }
  } catch {}
}

function runBgJob(agentId, taskLabel, cmdArgs, slug = '') {
  if (activeJobs[agentId]) return { ok: false, error: `${agentId} ya está ejecutando: ${activeJobs[agentId].task}` };
  activeJobs[agentId] = { task: taskLabel, startedAt: new Date().toISOString(), slug };
  pushLog(agentId, `Iniciando: ${taskLabel}`, 'work');
  const child = spawn(process.execPath, cmdArgs, { cwd: ROOT, stdio: ['ignore', 'pipe', 'pipe'] });
  let tail = '';
  child.stdout.on('data', d => { tail = (tail + d.toString()).slice(-800); });
  child.stderr.on('data', d => { tail = (tail + d.toString()).slice(-800); });
  child.on('close', code => {
    delete activeJobs[agentId];
    try { buildCrmState(); } catch {}
    if (code === 0) pushLog(agentId, `Completado: ${taskLabel}`, 'ok');
    else pushLog(agentId, `Error (code ${code}) en ${taskLabel}: ${tail.trim().split('\n').slice(-2).join(' | ')}`, 'err');
  });
  return { ok: true, started: taskLabel };
}

function readBody(req) {
  return new Promise(resolve => {
    let raw = '';
    req.on('data', c => { raw += c; if (raw.length > 1e6) req.destroy(); });
    req.on('end', () => {
      try { resolve(raw ? JSON.parse(raw) : {}); } catch { resolve({}); }
    });
  });
}

const ALLOWED_HOSTS = new Set([`127.0.0.1:${PORT}`, `localhost:${PORT}`, '127.0.0.1', 'localhost']);
const ALLOWED_ORIGINS = new Set([`http://127.0.0.1:${PORT}`, `http://localhost:${PORT}`]);
const SEC_HEADERS = {
  'X-Content-Type-Options': 'nosniff',
  'X-Frame-Options': 'DENY',
  'Referrer-Policy': 'no-referrer',
};

function jsonRes(res, status, obj) {
  res.writeHead(status, { ...SEC_HEADERS, 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
  res.end(JSON.stringify(obj));
}

function serveFile(res, filePath) {
  if (!fs.existsSync(filePath) || fs.statSync(filePath).isDirectory()) {
    res.writeHead(404, SEC_HEADERS); return res.end('Not found');
  }
  const ext = path.extname(filePath).toLowerCase();
  res.writeHead(200, { ...SEC_HEADERS, 'Content-Type': MIME[ext] || 'application/octet-stream', 'Cache-Control': 'no-store' });
  fs.createReadStream(filePath).pipe(res);
}

function serveUnder(res, rootDir, relPath) {
  if (!relPath || relPath.includes('\0') || relPath.includes('\\')) {
    res.writeHead(400, SEC_HEADERS); return res.end('Bad path');
  }
  const base = path.resolve(rootDir);
  const candidate = path.resolve(base, relPath);
  const rel = path.relative(base, candidate);
  if (!rel || rel.startsWith('..') || path.isAbsolute(rel)) {
    res.writeHead(403, SEC_HEADERS); return res.end('Forbidden');
  }
  if (!fs.existsSync(candidate) || fs.statSync(candidate).isDirectory()) {
    res.writeHead(404, SEC_HEADERS); return res.end('Not found');
  }
  try {
    const realBase = fs.realpathSync(base);
    const realTarget = fs.realpathSync(candidate);
    const realRel = path.relative(realBase, realTarget);
    if (!realRel || realRel.startsWith('..') || path.isAbsolute(realRel)) {
      res.writeHead(403, SEC_HEADERS); return res.end('Forbidden');
    }
    return serveFile(res, realTarget);
  } catch {
    res.writeHead(404, SEC_HEADERS); return res.end('Not found');
  }
}

const server = http.createServer(async (req, res) => {
  const host = String(req.headers.host || '').toLowerCase();
  if (!ALLOWED_HOSTS.has(host)) {
    res.writeHead(403, SEC_HEADERS);
    return res.end('Forbidden host');
  }
  const u = new URL(req.url || '/', `http://127.0.0.1:${PORT}`);
  let p;
  try {
    p = decodeURIComponent(u.pathname);
  } catch {
    res.writeHead(400, SEC_HEADERS);
    return res.end('Bad URL encoding');
  }
  if (p.includes('\0') || p.includes('\\')) {
    res.writeHead(400, SEC_HEADERS);
    return res.end('Bad path');
  }

  if (p === '/api/events' && req.method === 'GET') {
    res.writeHead(200, {
      'Content-Type': 'text/event-stream; charset=utf-8',
      'Cache-Control': 'no-cache, no-transform',
      Connection: 'keep-alive',
    });
    res.write(`data: ${JSON.stringify({ type: 'connected', ts: Date.now() })}\n\n`);
    sseClients.add(res);
    const keepalive = setInterval(() => {
      try { res.write(': ping\n\n'); } catch { clearInterval(keepalive); sseClients.delete(res); }
    }, 20_000);
    req.on('close', () => { clearInterval(keepalive); sseClients.delete(res); });
    return;
  }

  if (p === '/api/state' && req.method === 'GET') {
    const { state } = buildCrmState();
    return jsonRes(res, 200, {
      ...state,
      activeJobs,
      activityLog,
      externalSessions: detectExternalSessions(),
    });
  }

  if (p === '/api/action' && req.method === 'POST') {
    const ct = String(req.headers['content-type'] || '').toLowerCase();
    const origin = String(req.headers.origin || '');
    const sfs = String(req.headers['sec-fetch-site'] || '').toLowerCase();
    if (!ct.startsWith('application/json')) {
      return jsonRes(res, 415, { ok: false, error: 'Content-Type application/json requerido' });
    }
    if ((origin && !ALLOWED_ORIGINS.has(origin)) || (sfs && sfs !== 'same-origin' && sfs !== 'none')) {
      return jsonRes(res, 403, { ok: false, error: 'Origen no permitido' });
    }
    const body = await readBody(req);
    const { action, slug } = body;
    if (action === 'sync_crm') {
      const r = syncCrm({ pushSupabase: true });
      pushLog('kuota-crm', r.supabaseSynced ? 'CRM sincronizado con Supabase + hora Lima.' : 'CRM local actualizado (esperando .claude/scripts/.env para Supabase).', r.supabaseSynced ? 'ok' : 'info');
      return jsonRes(res, 200, { ok: true, supabaseSynced: r.supabaseSynced, message: r.supabaseMessage });
    }
    if (action === 'plan_schedule') {
      const sched = planSchedule();
      pushLog('kuota-scheduler', `Cronograma desigual recalculado: ${sched.slots.length} slots en America/Lima.`, 'ok');
      return jsonRes(res, 200, { ok: true, slots: sched.slots.length, message: `Cronograma desigual recalculado (${sched.slots.length} episodios en hora Lima).` });
    }
    if (action === 'render_episode' && slug && /^[a-z0-9-]+$/.test(slug)) {
      const r = runBgJob('kuota-video-producer', `Render 9:16 ${slug}`, [path.join(ROOT, 'engine/pipeline/auto_tiktok.mjs'), '--episode', slug, '--format', 'tiktok'], slug);
      return jsonRes(res, r.ok ? 200 : 409, r);
    }
    if (action === 'generate_cover' && slug && /^[a-z0-9-]+$/.test(slug)) {
      const r = runBgJob('kuota-video-producer', `Portada 3:4 ${slug}`, [path.join(ROOT, 'engine/pipeline/generate_cover.mjs'), '--episode', slug], slug);
      return jsonRes(res, r.ok ? 200 : 409, r);
    }
    if (action === 'dry_run_publish' && slug && /^[a-z0-9-]+$/.test(slug)) {
      const r = runBgJob('kuota-tiktok-publisher', `Dry-run Business API ${slug}`, [path.join(ROOT, 'engine/pipeline/tiktok_publisher.mjs'), '--episode', slug, '--mode', 'business', '--host', 'github', '--draft', '--dry-run'], slug);
      return jsonRes(res, r.ok ? 200 : 409, r);
    }
    if (action === 'fetch_metrics') {
      const r = runBgJob('kuota-analista', 'Snapshot métricas TikTok', [path.join(ROOT, 'engine/pipeline/fetch_tiktok_metrics.mjs'), '--from-receipts']);
      return jsonRes(res, r.ok ? 200 : 409, r);
    }
    return jsonRes(res, 400, { ok: false, error: 'Acción no reconocida' });
  }

  if (p.startsWith('/renders/')) {
    return serveUnder(res, path.join(ROOT, 'Videos_redes/Renders'), p.slice('/renders/'.length));
  }
  if (p.startsWith('/fonts/')) {
    return serveUnder(res, FONTS_DIR, p.slice('/fonts/'.length));
  }
  if (p === '/favicon.ico') { res.writeHead(204); return res.end(); }
  if (p === '/' || p === '/index.html') return serveFile(res, path.join(HERE, 'index.html'));
  if (p === '/engine.js') return serveFile(res, path.join(HERE, 'engine.js'));
  if (p === '/sprites.js') return serveFile(res, path.join(HERE, 'sprites.js'));
  res.writeHead(404);
  res.end('Not found');
});

server.listen(PORT, '127.0.0.1', () => {
  console.log(`\n🎮 KUOTA GROWTH HQ (POKÉMON GBA + PIXEL AGENTS) ACTIVO EN: http://localhost:${PORT}\n`);
});
