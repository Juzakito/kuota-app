// office/engine.js — Motor de Oficina de Agentes Kuota: Tilemap 25x14, Pathfinding BFS, FSM, Subagentes y SFX 8-bit
import { getCharSprite, drawPokemonBackground, drawDesk, getDeskRect, drawStatusBubble, drawAlertCallout } from './sprites.js';

const COLS = 25, ROWS = 14, TILE = 16;
const LOGICAL_W = COLS * TILE; // 400
const LOGICAL_H = ROWS * TILE; // 224

// Offscreen buffer a resolución pixel-art nativa (400x224) escalado sin suavizado!
const buf = document.createElement('canvas');
buf.width = LOGICAL_W;
buf.height = LOGICAL_H;
const bctx = buf.getContext('2d');
bctx.imageSmoothingEnabled = false;

const cv = document.getElementById('officeCanvas');
const ctx = cv.getContext('2d');
ctx.imageSmoothingEnabled = false;

// ———————————————————— SFX 8-BIT POKÉMON GBA (WEB AUDIO SYNTH, CERO ARCHIVOS EXTERNOS) ————————————————————
let audioCtx = null;
let sfxEnabled = true;
function playTone(freqs, dur = 0.06, type = 'square', vol = 0.05) {
  if (!sfxEnabled) return;
  try {
    if (!audioCtx) audioCtx = new (window.AudioContext || window.webkitAudioContext)();
    const now = audioCtx.currentTime;
    freqs.forEach((f, i) => {
      const osc = audioCtx.createOscillator();
      const gain = audioCtx.createGain();
      osc.type = type;
      osc.frequency.setValueAtTime(f, now + i * dur);
      gain.gain.setValueAtTime(vol, now + i * dur);
      gain.gain.exponentialRampToValueAtTime(0.001, now + (i + 1) * dur);
      osc.connect(gain); gain.connect(audioCtx.destination);
      osc.start(now + i * dur); osc.stop(now + (i + 1) * dur + 0.01);
    });
  } catch {}
}
const sfxClick = () => playTone([660, 880], 0.045, 'square', 0.04);
const sfxDone = () => playTone([523, 659, 784, 1046], 0.07, 'square', 0.05);
const sfxSpawn = () => playTone([392, 523, 659], 0.06, 'triangle', 0.05);

// ———————————————————— DEFINICIÓN DE ESTACIONES Y AGENTES KUOTA (LAYOUT WASI BONSAI) ————————————————————
const DESKS = [
  { id: 'kuota-tiktok-orquestador', label: 'ORQUESTADOR', tx: 10.5,  ty: 3.125, seatCol: 12, seatRow: 3, isVip: true },
  { id: 'kuota-guionista',          label: 'GUIONISTA',   tx: 2.625, ty: 5.5,   seatCol: 4,  seatRow: 5 },
  { id: 'kuota-video-producer',     label: 'PRODUCER',    tx: 6.5,   ty: 6.125, seatCol: 8,  seatRow: 6 },
  { id: 'kuota-tiktok-publisher',   label: 'PUBLICADOR',  tx: 10.75, ty: 6.75,  seatCol: 12, seatRow: 6 },
  { id: 'kuota-crm',                label: 'CRM',         tx: 15.0,  ty: 6.5,   seatCol: 16, seatRow: 6 },
  { id: 'kuota-news',               label: 'NEWS',        tx: 18.875,ty: 7.125, seatCol: 20, seatRow: 7 },
  { id: 'consultor-financiero',     label: 'FINANZAS',    tx: 4.0,   ty: 9.875, seatCol: 5,  seatRow: 9 },
  { id: 'kuota-analista',           label: 'ANALISTA',    tx: 8.375, ty: 10.375,seatCol: 9,  seatRow: 10 },
  { id: 'kuota-scheduler',          label: 'SCHEDULER',   tx: 12.75, ty: 10.875,seatCol: 14, seatRow: 10 },
  { id: 'kuota-blog-writer',        label: 'BLOG',        tx: 17.125,ty: 11.125,seatCol: 18, seatRow: 11 },
];

function seatPos(desk) {
  const r = getDeskRect(desk);
  return { x: r.x + 19, y: r.y + 5 };
}

const AGENT_PROFILES = [
  { id: 'kuota-tiktok-orquestador', name: 'ORQUESTADOR', isRocki: true, hair: '#f2541b', shirt: '#f2541b', accent: '#1A3BB0',
    role: 'Coordina consejo -> guion -> render 9:16 -> cronograma desigual -> TikTok -> CRM.',
    proactive: '¿Sincronizo todo el pipeline y actualizo horarios Lima?',
    actions: [{ label: '↻ Sincronizar CRM', type: 'sync_crm' }, { label: '⏰ Plan Desigual', type: 'plan_schedule' }] },
  { id: 'kuota-guionista', name: 'GUIONISTA', hair: '#2a1b14', hairHi: '#4a3226', shirt: '#e03e45', shirtShade: '#b3282f', accent: '#ffe066',
    role: 'Redacta guiones Sci-Fi Sitcom Toon de 7 fases con Pepe, Carla y Rocki (Temporada 1 completa: 10/10).',
    proactive: 'Los 10 guiones de la Temporada 1 ya están listos y verificados.',
    actions: [{ label: '↻ Sync Guiones', type: 'sync_crm' }, { label: '🎬 Ver Temporada 1', type: 'open_drawer_season' }] },
  { id: 'kuota-video-producer', name: 'PRODUCER', hair: '#1d2436', hairHi: '#3d4c6e', shirt: '#f5b82e', shirtShade: '#c98e14', accent: '#1b1422',
    role: 'Renderiza 1080x1920 @ 24fps (voces es-PE, score original, -14 LUFS) y portadas 3:4 seguras.',
    proactive: 'Ep 4 y Ep 5 ya están en MP4 (-14 LUFS). ¿Renderizo el Ep 6 (La moto varada)?',
    actions: [{ label: '🎬 Render Ep 6', type: 'render_episode', slug: 'fondo-emergencia-moto' }, { label: '🎬 Render Ep 7', type: 'render_episode', slug: 'tope-rus-yape-sunat' }] },
  { id: 'kuota-tiktok-publisher', name: 'PUBLICADOR', hair: '#4a2b18', hairHi: '#784829', shirt: '#1A3BB0', shirtShade: '#11287d', accent: '#2de2e6',
    role: 'Sube a @kuota.pro (Business API v1.3 / Studio) con portada, hashtags y etiqueta IA.',
    proactive: '3 videos ya viven en @kuota.pro. App Business "Kuota TikTok Publisher" en revisión.',
    actions: [{ label: '🧪 Dry-Run Ep 4', type: 'dry_run_publish', slug: 'cuota-chiquita-tcea' }, { label: '↻ Sync Recibos', type: 'sync_crm' }] },
  { id: 'kuota-crm', name: 'CRM', hair: '#52341c', hairHi: '#7d5230', shirt: '#2b9c74', shirtShade: '#1c7053', accent: '#d8f3dc',
    role: 'Mantiene actualizado el CRM de Kuota (Supabase + kuota-contenido.vercel.app) con URLs y horas Lima.',
    alertShort: '! ¿Sincronizar CRM?',
    proactive: '¿Actualizo el CRM con los 3 videos publicados, sus horas Lima (22:40, 22:48, 00:06) y el cronograma desigual?',
    actions: [{ label: '↻ Sincronizar CRM ahora', type: 'sync_crm' }, { label: '📋 Ver estado CRM', type: 'open_drawer_crm' }] },
  { id: 'kuota-news', name: 'NEWS', hair: '#f0b841', hairHi: '#ffe082', shirt: '#7c3aed', shirtShade: '#5b21b6', accent: '#ddd6fe',
    role: 'Vigila SUNAT (topes RUS), SBS, BCRP y coyuntura peruana para convertirlas en videos virales.',
    proactive: 'Monitoreando normas peruanas MYPE para la Temporada 2.',
    actions: [{ label: '↻ Sync Ideas', type: 'sync_crm' }] },
  { id: 'consultor-financiero', name: 'FINANZAS', hair: '#2c3e50', hairHi: '#4a6580', shirt: '#1f9a52', shirtShade: '#156e3a', accent: '#ffe066',
    role: 'Crea consejos financieros reales en soles (S/) para bodegas, talleres y mypes de Perú.',
    proactive: '10 consejos financieros publicados y enlazados a la Temporada 1.',
    actions: [{ label: '🎬 Ver 10 Episodios', type: 'open_drawer_season' }] },
  { id: 'kuota-analista', name: 'ANALISTA', hair: '#1e293b', hairHi: '#475569', shirt: '#0ea5e9', shirtShade: '#0369a1', accent: '#e0f2fe',
    role: 'Mide retención a los 3 s, vistas promedio por hora Lima y recomienda mejoras para el próximo guion.',
    proactive: '¿Tomo snapshot de métricas y comparo vistas entre subidas de 22:00 y 00:00 Lima?',
    actions: [{ label: '📊 Snapshot Métricas', type: 'fetch_metrics' }, { label: '📋 Ver Métricas', type: 'open_drawer_crm' }] },
  { id: 'kuota-scheduler', name: 'SCHEDULER', hair: '#d62839', hairHi: '#ff5c6c', shirt: '#ec4899', shirtShade: '#be185d', accent: '#fbcfe8',
    role: 'Programa subidas con intervalos desiguales (+60m, +30m, +120m, +45m...) para testear horarios Lima.',
    alertShort: '! Ep 4 -> 09:30 Lima',
    proactive: 'Cola desigual lista: Ep 4 (09:30), Ep 5 (10:30), Ep 6 (11:00), Ep 7 (13:00)... ¿Recalculo desde ahora?',
    actions: [{ label: '⏰ Recalcular Horarios', type: 'plan_schedule' }, { label: '📅 Ver Cronograma', type: 'open_drawer_crm' }] },
  { id: 'kuota-blog-writer', name: 'BLOG', hair: '#78350f', hairHi: '#a15325', shirt: '#14b8a6', shirtShade: '#0f766e', accent: '#ccfbf1',
    role: 'Equipo de 5 agentes SEO/GEO (ideas, research, redacción, Flow imágenes y landing Kuota).',
    proactive: 'Línea editorial SEO conectada al mismo registro global para cero temas repetidos.',
    actions: [{ label: '↻ Sync Registro', type: 'sync_crm' }] },
];

// ———————————————————— MATRIZ DE COLISIÓN Y BFS PATHFINDING (COMO PIXEL-AGENTS) ————————————————————
const walkable = Array.from({ length: ROWS }, () => Array(COLS).fill(true));
// Paredes superiores (filas 0..1) y bordes laterales con muebles
for (let c = 0; c < COLS; c++) { walkable[0][c] = false; walkable[1][c] = false; }
// Muebles perimetrales
for (const [r, c] of [[2,0],[2,1],[3,0],[3,1],[5,0],[5,1],[6,0],[9,0],[9,1],[10,0],[10,1],[3,23],[3,24],[4,23],[4,24],[7,23],[7,24],[8,23],[8,24],[9,23],[9,24]]) {
  if (walkable[r]) walkable[r][c] = false;
}
// Escritorios (bloquean la fila del escritorio, dejan libre la fila de la silla detrás!)
for (const d of DESKS) {
  const c0 = Math.floor(d.tx), r0 = Math.floor(d.ty);
  for (let dc = 0; dc < 3; dc++) {
    if (r0 + 1 < ROWS && c0 + dc < COLS) walkable[r0 + 1][c0 + dc] = false;
  }
  walkable[d.seatRow][d.seatCol] = true;
}

const POI_SPOTS = [
  { col: 2, row: 10, label: 'Dispensador de agua' },
  { col: 11, row: 5, label: 'Alfombra central' },
  { col: 13, row: 5, label: 'Alfombra central' },
  { col: 22, row: 9, label: 'Bonsái Kuota' },
  { col: 3, row: 3, label: 'Librero' },
  { col: 19, row: 3, label: 'Reloj de Lima' },
  { col: 21, row: 12, label: 'Entrada HQ' },
  { col: 7, row: 9, label: 'Pasillo central' },
];

function bfsPath(sc, sr, gc, gr) {
  if (sc === gc && sr === gr) return [];
  const q = [[sc, sr]];
  const prev = new Map([[`${sc},${sr}`, null]]);
  const dirs = [[1, 0], [-1, 0], [0, 1], [0, -1]];
  while (q.length) {
    const [c, r] = q.shift();
    if (c === gc && r === gr) break;
    for (const [dc, dr] of dirs) {
      const nc = c + dc, nr = r + dr;
      if (nc < 1 || nc >= COLS - 1 || nr < 2 || nr >= ROWS - 1) continue;
      if (!walkable[nr][nc] && !(nc === gc && nr === gr)) continue;
      const k = `${nc},${nr}`;
      if (!prev.has(k)) { prev.set(k, [c, r]); q.push([nc, nr]); }
    }
  }
  const keyG = `${gc},${gr}`;
  if (!prev.has(keyG)) return [];
  const path = [];
  let cur = [gc, gr];
  while (cur && !(cur[0] === sc && cur[1] === sr)) {
    path.unshift({ col: cur[0], row: cur[1] });
    cur = prev.get(`${cur[0]},${cur[1]}`);
  }
  return path;
}

// ———————————————————— ESTADO EN VIVO DE ENTIDADES Y SIMULACIÓN FSM ————————————————————
let theme = 'pokemon'; // 'pokemon' (Wasi Bonsai) | 'cozy' (Pixel Agents)
let zoomLevel = 0;     // 0 = Auto fit, 2/3/4 = zoom manual
let serverState = null;
let selectedId = 'kuota-crm';
let hoveredId = null;
let tick = 0;
let subAgentCounter = 0;

const entities = AGENT_PROFILES.map((p, idx) => {
  const desk = DESKS.find(d => d.id === p.id) || DESKS[0];
  const sp = seatPos(desk);
  // 2 agentes libres empiezan de pie charlando / paseando para que la oficina luzca viva desde el primer segundo (como Wasi Bonsai!)
  const roamStart = p.id === 'kuota-news'
    ? { x: 266, y: 66, fsm: 'visiting', waitTimer: 95 }
    : p.id === 'kuota-guionista'
      ? { x: 34, y: 120, fsm: 'visiting', waitTimer: 120 }
      : null;
  return {
    ...p,
    desk,
    x: roamStart ? roamStart.x : sp.x,
    y: roamStart ? roamStart.y : sp.y,
    dir: 'down',
    fsm: roamStart ? roamStart.fsm : 'seated_idle',
    path: [],
    waitTimer: roamStart ? roamStart.waitTimer : (160 + idx * 75),
    doneTimer: 0,
    lastActiveTs: Date.now() - (idx + 1) * 900_000,
    liveTask: '',
    isSubagent: false,
  };
});

// Control teclado para mover a Rocki (ORQUESTADOR) si el usuario presiona WASD/Flechas!
const keys = {};
window.addEventListener('keydown', e => {
  if (['INPUT', 'TEXTAREA'].includes(document.activeElement?.tagName)) return;
  if (['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'w', 'a', 's', 'd', 'W', 'A', 'S', 'D'].includes(e.key)) {
    keys[e.key.toLowerCase()] = true;
  }
});
window.addEventListener('keyup', e => { keys[e.key.toLowerCase()] = false; });

function fmtAgo(ts) {
  const mins = Math.max(0, Math.round((Date.now() - ts) / 60000));
  if (mins < 1) return 'ahora';
  if (mins < 60) return `hace ${mins} min`;
  return `hace ${Math.round(mins / 60)} h`;
}

// ———————————————————— CONEXIÓN SSE + API CON EL SERVIDOR LOCAL ————————————————————
async function fetchState() {
  try {
    const r = await fetch('/api/state');
    serverState = await r.json();
    applyServerActivity();
    renderDrawerContent();
    renderDialogue();
  } catch {}
}

function applyServerActivity() {
  if (!serverState) return;
  const jobs = serverState.activeJobs || {};
  const extSessions = serverState.externalSessions || [];

  for (const e of entities) {
    if (e.isSubagent) continue;
    const job = jobs[e.id];
    const wasWorking = e.fsm === 'working';
    if (job) {
      e.liveTask = job.task;
      e.lastActiveTs = Date.now();
      const sp = seatPos(e.desk);
      const atDesk = Math.hypot(e.x - sp.x, e.y - sp.y) < 4;
      if (atDesk) {
        e.x = sp.x; e.y = sp.y;
        e.fsm = 'working'; e.dir = 'down'; e.path = [];
      } else if (e.fsm !== 'walking_to_work') {
        e.path = bfsPath(Math.floor(e.x / TILE), Math.floor(e.y / TILE), e.desk.seatCol, e.desk.seatRow);
        e.fsm = 'walking_to_work';
      }
    } else if (wasWorking) {
      e.fsm = 'done';
      e.doneTimer = 260;
      e.liveTask = '';
      sfxDone();
    }
  }

  // Mostrar badge de sesiones externas Claude/AGY si están activas
  const extEl = document.getElementById('extBadge');
  if (extEl) {
    extEl.textContent = extSessions.length
      ? `● ${extSessions.length} sesión(es) activa(s)`
      : `● ${Object.keys(jobs).length} tarea(s) en vivo`;
  }
}

function connectSse() {
  try {
    const es = new EventSource('/api/events');
    es.onmessage = () => fetchState();
    es.onerror = () => { es.close(); setTimeout(connectSse, 4000); };
  } catch {}
}
if (['localhost', '127.0.0.1'].includes(location.hostname)) {
  connectSse();
  setInterval(fetchState, 4000);
} else {
  setInterval(fetchState, 20000);
}
fetchState();

// ———————————————————— SPAWN DE SUB-AGENTE QUE ENTRA POR LA PUERTA AZUL ————————————————————
window.spawnSubAgent = () => {
  sfxSpawn();
  subAgentCounter++;
  const colors = ['#f97316', '#38bdf8', '#a855f7', '#22c55e', '#f43f5e'];
  const hairs = ['#1e293b', '#7c2d12', '#f59e0b', '#312e81'];
  const poi = POI_SPOTS[subAgentCounter % POI_SPOTS.length];
  const sub = {
    id: `sub-worker-${subAgentCounter}`,
    name: `WORKER #${subAgentCounter}`,
    isSubagent: true,
    hair: hairs[subAgentCounter % hairs.length],
    shirt: colors[subAgentCounter % colors.length],
    accent: '#ffe066',
    role: 'Sub-agente worker paralelo (ej. worker de render 24 fps o auditor de guiones).',
    proactive: `Worker #${subAgentCounter} activo patrullando la oficina y apoyando el render farm.`,
    actions: [{ label: '🎬 Render Ep 6', type: 'render_episode', slug: 'fondo-emergencia-moto' }],
    desk: DESKS[2],
    x: 22 * TILE + 8,
    y: 12 * TILE + 8,
    dir: 'left',
    fsm: 'visiting',
    path: bfsPath(22, 12, poi.col, poi.row),
    waitTimer: 200,
    doneTimer: 0,
    lastActiveTs: Date.now(),
    liveTask: 'Apoyo paralelo Kuota',
  };
  entities.push(sub);
  selectedId = sub.id;
  renderDialogue();
};

// ———————————————————— INTERFAZ RPG INFERIOR (ESTILO WASI BONSAI) Y ACCIONES ————————————————————
function renderDialogue() {
  const e = entities.find(x => x.id === selectedId) || entities[0];
  if (!e) return;
  const statusTag = e.fsm === 'working'
    ? `TRABAJANDO · ${e.liveTask}`
    : e.fsm === 'done'
      ? 'COMPLETADO ✓ · ahora'
      : `LIBRE · ${fmtAgo(e.lastActiveTs)}`;

  document.getElementById('dlgHeader').textContent = `${e.name} [${statusTag}]`;

  // Texto contextual en vivo con números reales de Kuota
  let msg = e.proactive;
  if (serverState?.summary) {
    const s = serverState.summary;
    if (e.id === 'kuota-crm') {
      msg = serverState.supabaseEnvExists
        ? `CRM Supabase conectado. Tenemos ${s.published}/${s.total} publicados, ${s.rendered}/${s.total} renderizados y ${s.scheduled} programados en franjas pico Lima (09:15 · 12:35 · 22:15).`
        : `¿Sincronizo el registro? Tengo ${s.published} publicados, ${s.rendered}/${s.total} renderizados y ${s.covers} portadas listas.`;
    } else if (e.id === 'kuota-video-producer') {
      const nextUnrendered = serverState.episodes?.find(ep => !ep.hasRender);
      msg = nextUnrendered
        ? `Llevamos ${s.rendered}/${s.total} episodios renderizados (-14 LUFS) y ${s.covers}/${s.total} portadas 3:4. ¿Arranco el render de E${String(nextUnrendered.num).padStart(2, '0')} (${nextUnrendered.title})?`
        : `¡Todos los episodios (${s.rendered}/${s.total}) están renderizados en 1080x1920 con QC -14 LUFS!`;
      if (nextUnrendered) {
        e.actions = [{ label: `🎬 Render E${String(nextUnrendered.num).padStart(2, '0')}`, type: 'render_episode', slug: nextUnrendered.slug }, { label: '🎞 Ver Episodios', type: 'open_drawer_season' }];
      }
    } else if (e.id === 'kuota-tiktok-publisher') {
      msg = `${s.published} episodios públicos en @kuota.pro con portadas 3:4 y etiqueta IA. T1 completa (10/10) + Temporada 2 en marcha con tope sano de 3/día.`;
    } else if (e.id === 'kuota-scheduler') {
      const nextSlot = serverState.episodes?.find(ep => ep.status !== 'Publicado' && ep.scheduledAtLima);
      msg = nextSlot
        ? `Plan anti-saturación activo (máx. 3/día en 09:15 · 12:35 · 22:15 Lima): próximo turno E${String(nextSlot.num).padStart(2, '0')} (${nextSlot.title}) el ${nextSlot.scheduledAtLima} Lima.`
        : 'Todos los episodios publicados. ¿Genero un nuevo plan?';
    }
  }
  if (e.fsm === 'working') msg = `Ejecutando ahora: ${e.liveTask}. Puedes seguir navegando la oficina mientras termino.`;

  document.getElementById('dlgBody').textContent = msg;
  const actWrap = document.getElementById('dlgActions');
  actWrap.innerHTML = '';
  for (const a of (e.actions || [])) {
    const btn = document.createElement('button');
    btn.className = 'rpg-btn';
    btn.textContent = a.label;
    btn.onclick = () => runAction(a.type, a.slug || '');
    actWrap.appendChild(btn);
  }
}

window.runAction = async (type, slug = '') => {
  sfxClick();
  if (type === 'open_drawer_season') return openDrawer('season');
  if (type === 'open_drawer_crm') return openDrawer('crm');
  try {
    const r = await fetch('/api/action', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: type, slug }),
    });
    const j = await r.json();
    if (!j.ok && j.error) document.getElementById('dlgBody').textContent = `⚠ ${j.error}`;
    else if (j.message) {
      document.getElementById('dlgBody').textContent = `✓ ${j.message}`;
      sfxDone();
    }
    await fetchState();
  } catch (err) {
    document.getElementById('dlgBody').textContent = `✗ Error: ${err.message}`;
  }
};

window.toggleTheme = () => {
  sfxClick();
  theme = theme === 'pokemon' ? 'cozy' : 'pokemon';
  document.getElementById('themeBtn').textContent = theme === 'pokemon' ? 'Tema: Pokémon' : 'Tema: Cozy';
};

window.toggleSfx = () => {
  sfxEnabled = !sfxEnabled;
  document.getElementById('sfxBtn').textContent = sfxEnabled ? 'SFX: ON' : 'SFX: OFF';
  if (sfxEnabled) sfxClick();
};

window.adjustZoom = delta => {
  sfxClick();
  if (zoomLevel === 0) zoomLevel = 3;
  zoomLevel = Math.max(2, Math.min(5, zoomLevel + delta));
  resizeCanvas();
};

window.openDrawer = tab => {
  const dr = document.getElementById('drawer');
  dr.classList.add('open');
  document.querySelectorAll('.dr-tab').forEach(b => b.classList.toggle('active', b.dataset.tab === tab));
  document.getElementById('drSeason').hidden = tab !== 'season';
  document.getElementById('drCrm').hidden = tab !== 'crm';
  renderDrawerContent();
};
window.closeDrawer = () => document.getElementById('drawer').classList.remove('open');

function escHtml(s) {
  return String(s ?? '').replace(/[&<>"']/g, c => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
  }[c]));
}

function safeHref(raw, allowRelative = false) {
  const s = String(raw || '').trim();
  if (!s) return '';
  if (allowRelative && /^\/[A-Za-z0-9._~/%-]+$/.test(s) && !s.startsWith('//')) return s;
  try {
    const u = new URL(s);
    if (u.protocol === 'https:') return u.toString();
  } catch {}
  return '';
}

function renderDrawerContent() {
  if (!serverState) return;
  const eps = serverState.episodes || [];
  const sb = document.getElementById('seasonBtn');
  if (sb) sb.textContent = `🎬 Episodios (${eps.length})`;
  const st = document.getElementById('drSeasonTab');
  if (st) st.textContent = `🎬 T1 + T2 (${eps.length})`;
  const drSeason = document.getElementById('drSeason');
  drSeason.innerHTML = `<div class="ep-grid">${eps.map(e => {
    const coverSrc = safeHref(e.coverUrlLocal, true);
    const tiktokHref = safeHref(e.url, false);
    const localVidHref = safeHref(e.videoUrlLocal, true);
    const statusCls = String(e.status || '').replace(/[^A-Za-z0-9_-]/g, '');
    const slugAttr = escHtml(String(e.slug || '').replace(/[^a-z0-9-]/g, ''));
    return `
    <div class="ep-card">
      <div class="ep-img">
        ${coverSrc ? `<img src="${escHtml(coverSrc)}" alt="${escHtml(e.title)}" loading="lazy">` : ''}
        <span class="ep-num">${Number(e.num) > 10 ? 'T2 · ' : 'T1 · '}E${String(Number(e.num) || 0).padStart(2, '0')}</span>
        <span class="ep-st st-${statusCls}">${escHtml(e.status)}</span>
      </div>
      <div class="ep-info">
        <b>${escHtml(e.title)}</b>
        <small>${e.status === 'Publicado' ? `Subido ${escHtml(e.publishedAtLima)} Lima` : `Prog. ${escHtml(e.scheduledAtLima || '-')} Lima`}</small>
        <small>${e.views != null ? `👁 ${escHtml(e.views)} vistas · ♥ ${escHtml(e.likes ?? 0)}` : (e.hasRender ? `MP4 ✓ (${escHtml(e.sizeMb)} MB)` : 'Guion + Portada ✓')}</small>
        <div class="ep-acts">
          ${tiktokHref ? `<a href="${escHtml(tiktokHref)}" target="_blank" rel="noopener noreferrer">TikTok ↗</a>` : ''}
          ${localVidHref ? `<a href="${escHtml(localVidHref)}" target="_blank" rel="noopener noreferrer">▶ MP4</a>` : (!serverState.cloudMode && !e.hasRender && slugAttr ? `<button type="button" data-action="render_episode" data-slug="${slugAttr}">🎬 Render</button>` : '')}
          ${!serverState.cloudMode && e.hasRender && slugAttr ? `<button type="button" data-action="dry_run_publish" data-slug="${slugAttr}">API Plan</button>` : ''}
        </div>
      </div>
    </div>`;
  }).join('')}</div>`;
  if (!drSeason.dataset.boundActions) {
    drSeason.dataset.boundActions = '1';
    drSeason.addEventListener('click', ev => {
      const btn = ev.target.closest('button[data-action][data-slug]');
      if (!btn || typeof window.runAction !== 'function') return;
      window.runAction(btn.dataset.action, btn.dataset.slug);
    });
  }

  const api = serverState.tiktokBusinessApi || {};
  document.getElementById('drCrm').innerHTML = `
    <div class="crm-box">
      <h4>🔗 TikTok Business API v1.3 & Supabase CRM</h4>
      <div class="crm-row"><span>App Business</span><b>${escHtml(api.appName || 'Kuota TikTok Publisher')} (Pending)</b></div>
      <div class="crm-row"><span>Redirect URL</span><code>${escHtml(api.redirectUri || 'https://kuota.pro/callback')}</code></div>
      <div class="crm-row"><span>Supabase (.env)</span><b>${serverState.supabaseEnvExists ? 'Conectado ✓' : 'Espejo local activo'}</b></div>
      <div class="crm-row"><span>Publicados / Render / Portadas</span><b>${escHtml(serverState.summary?.published)} / ${escHtml(serverState.summary?.rendered)} / ${escHtml(serverState.summary?.covers)}</b></div>
    </div>
    <div class="crm-box">
      <h4>⏰ Cronograma Desigual (America/Lima)</h4>
      ${eps.map(e => `<div class="crm-row"><span>E${String(Number(e.num) || 0).padStart(2, '0')} · ${escHtml(e.title)}</span><b>${e.status === 'Publicado' ? `${escHtml(e.publishedAtLima)} LIVE ✓` : `${escHtml(e.scheduledAtLima || '-')} (+${escHtml(e.gapMinutesFromPrev ?? 0)}m)`}</b></div>`).join('')}
    </div>
    <div class="crm-box">
      <h4>⚡ Bitácora en Vivo</h4>
      ${(serverState.activityLog || []).slice(0, 12).map(l => `<div class="log-ln"><b>[${escHtml(l.agent)}]</b> ${escHtml(l.msg)}</div>`).join('')}
    </div>
  `;
}

// ———————————————————— INTERACCIÓN DE PUNTERO (HOVER + CLICK SOBRE SPRITES Y ESCRITORIOS) ————————————————————
function canvasToLogical(ev) {
  const r = cv.getBoundingClientRect();
  return {
    lx: (ev.clientX - r.left) * (LOGICAL_W / r.width),
    ly: (ev.clientY - r.top) * (LOGICAL_H / r.height),
  };
}

function hitTest(lx, ly) {
  for (let i = entities.length - 1; i >= 0; i--) {
    const e = entities[i];
    if (Math.abs(lx - e.x) < 11 && ly >= e.y - 20 && ly <= e.y + 6) return e.id;
  }
  for (const d of DESKS) {
    const r = getDeskRect(d);
    if (lx >= r.x && lx <= r.x + r.w && ly >= r.y - 8 && ly <= r.y + r.h) return d.id;
  }
  return null;
}

cv.addEventListener('mousemove', ev => {
  const { lx, ly } = canvasToLogical(ev);
  hoveredId = hitTest(lx, ly);
  cv.style.cursor = hoveredId ? 'pointer' : 'default';
});

cv.addEventListener('click', ev => {
  const { lx, ly } = canvasToLogical(ev);
  const hit = hitTest(lx, ly);
  if (hit) {
    selectedId = hit;
    sfxClick();
    renderDialogue();
  }
});

// ———————————————————— BUCLE DE SIMULACIÓN FSM + RENDERIZADO Y-SORTED A 60 FPS ————————————————————
function updateEntities() {
  const rocki = entities[0];
  let kdx = 0, kdy = 0;
  if (keys['arrowleft'] || keys['a']) kdx -= 1.2;
  if (keys['arrowright'] || keys['d']) kdx += 1.2;
  if (keys['arrowup'] || keys['w']) kdy -= 1.2;
  if (keys['arrowdown'] || keys['s']) kdy += 1.2;
  if (kdx || kdy) {
    rocki.path = [];
    rocki.fsm = 'walking';
    rocki.x = Math.max(16, Math.min(LOGICAL_W - 16, rocki.x + kdx));
    rocki.y = Math.max(36, Math.min(LOGICAL_H - 12, rocki.y + kdy));
    rocki.dir = Math.abs(kdx) >= Math.abs(kdy) ? (kdx > 0 ? 'right' : 'left') : (kdy > 0 ? 'down' : 'up');
    rocki.waitTimer = 180;
  }

  for (const e of entities) {
    if (e === rocki && (kdx || kdy)) continue;

    if (e.doneTimer > 0) {
      e.doneTimer--;
      if (e.doneTimer === 0 && e.fsm === 'done') e.fsm = 'seated_idle';
    }

    if (e.path.length > 0) {
      const target = e.path[0];
      const tx = target.col * TILE + 8, ty = target.row * TILE + 8;
      const dx = tx - e.x, dy = ty - e.y;
      const dist = Math.hypot(dx, dy);
      const spd = e.fsm === 'walking_to_work' ? 1.15 : 0.65;
      if (dist <= spd) {
        e.x = tx; e.y = ty;
        e.path.shift();
        if (e.path.length === 0) {
          if (e.fsm === 'walking_to_work') {
            const sp = seatPos(e.desk); e.x = sp.x; e.y = sp.y;
            e.fsm = 'working'; e.dir = 'down';
          } else if (e.fsm === 'returning') {
            const sp = seatPos(e.desk); e.x = sp.x; e.y = sp.y;
            e.fsm = 'seated_idle'; e.dir = 'down'; e.waitTimer = 260 + Math.floor(Math.random() * 340);
          } else {
            e.fsm = 'visiting'; e.dir = 'down'; e.waitTimer = 140 + Math.floor(Math.random() * 180);
          }
        }
      } else {
        e.x += (dx / dist) * spd;
        e.y += (dy / dist) * spd;
        e.dir = Math.abs(dx) >= Math.abs(dy) ? (dx > 0 ? 'right' : 'left') : (dy > 0 ? 'down' : 'up');
      }
      continue;
    }

    if (e.fsm === 'working') continue;

    // Autonomía natural: los agentes libres deambulan periódicamente al agua, bonsái o pasillo y regresan a su escritorio
    if (e.waitTimer > 0) {
      e.waitTimer--;
    } else if (e.fsm === 'seated_idle') {
      if (Math.random() < 0.45) {
        const poi = POI_SPOTS[Math.floor(Math.random() * POI_SPOTS.length)];
        const p = bfsPath(Math.floor(e.x / TILE), Math.floor(e.y / TILE), poi.col, poi.row);
        if (p.length) { e.path = p; e.fsm = 'walking'; }
        else e.waitTimer = 200;
      } else {
        e.waitTimer = 240 + Math.floor(Math.random() * 240);
      }
    } else if (e.fsm === 'visiting' || e.fsm === 'walking') {
      if (e.isSubagent) {
        const poi = POI_SPOTS[Math.floor(Math.random() * POI_SPOTS.length)];
        e.path = bfsPath(Math.floor(e.x / TILE), Math.floor(e.y / TILE), poi.col, poi.row);
        e.waitTimer = 180;
      } else {
        const p = bfsPath(Math.floor(e.x / TILE), Math.floor(e.y / TILE), e.desk.seatCol, e.desk.seatRow);
        if (p.length) { e.path = p; e.fsm = 'returning'; }
        else { e.fsm = 'seated_idle'; e.waitTimer = 200; }
      }
    }
  }
}

function getLimaClockHHMM() {
  return new Date().toLocaleTimeString('es-PE', { timeZone: 'America/Lima', hour: '2-digit', minute: '2-digit', hour12: false });
}

function renderFrame() {
  tick++;
  updateEntities();

  // 1. Fondo tilemap Pokémon / Cozy en buffer nativo 400x224
  drawPokemonBackground(bctx, LOGICAL_W, LOGICAL_H, theme, getLimaClockHHMM(), tick);

  // 2. Y-Sorting real entre escritorios y agentes (para que caminen detrás y delante con profundidad real!)
  const drawables = [];
  for (const d of DESKS) {
    const owner = entities.find(e => e.id === d.id);
    const isWorking = owner?.fsm === 'working';
    drawables.push({
      sortY: d.ty * TILE + 15,
      draw: () => drawDesk(bctx, d, isWorking, selectedId === d.id, tick),
    });
  }
  for (const e of entities) {
    const isMoving = e.path.length > 0 || (e === entities[0] && (keys['w'] || keys['a'] || keys['s'] || keys['d'] || keys['arrowup'] || keys['arrowdown'] || keys['arrowleft'] || keys['arrowright']));
    const pose = isMoving ? 'walk' : (e.fsm === 'working' ? 'work' : 'idle');
    const frameIdx = Math.floor(tick / (pose === 'walk' ? 9 : 14)) % 2;
    const highlight = hoveredId === e.id || selectedId === e.id;
    drawables.push({
      sortY: e.y + 4,
      draw: () => {
        const spr = getCharSprite(e, e.dir, pose, frameIdx, highlight);
        // Sombra suave bajo los pies
        bctx.fillStyle = 'rgba(15, 35, 55, 0.28)';
        bctx.fillRect(Math.round(e.x - 5), Math.round(e.y + 1), 10, 3);
        const ox = Math.round(e.x - spr.width / 2);
        const oy = Math.round(e.y - spr.height + 4 + (pose === 'idle' && Math.sin(tick * 0.06 + e.x) > 0.7 ? -1 : 0));
        bctx.drawImage(spr, ox, oy);
      },
    });
  }
  drawables.sort((a, b) => a.sortY - b.sortY);
  for (const item of drawables) item.draw();

  // 3. Burbujas flotantes encima de todo (Zzz, ✓, WORK y alertas doradas tipo "! ¿Sincronizar CRM?")
  for (const e of entities) {
    const topY = e.y - 18;
    if (e.fsm === 'working') drawStatusBubble(bctx, e.x, topY, 'work', tick);
    else if (e.fsm === 'done') drawStatusBubble(bctx, e.x, topY, 'done', tick);
    else if (e.alertShort && e.id === selectedId) drawAlertCallout(bctx, e.x, topY - 2, e.alertShort, tick);
    else if (e.alertShort && e.id === 'kuota-crm' && selectedId !== 'kuota-crm') drawAlertCallout(bctx, e.x, topY - 2, e.alertShort, tick);
    else if (e.fsm === 'seated_idle') drawStatusBubble(bctx, e.x, topY, 'idle', tick);
  }

  // 4. Escalar buffer nativo 400x224 al canvas principal con 0 suavizado (pixel art 100% crujiente!)
  ctx.imageSmoothingEnabled = false;
  ctx.clearRect(0, 0, cv.width, cv.height);
  ctx.drawImage(buf, 0, 0, cv.width, cv.height);

  requestAnimationFrame(renderFrame);
}

function resizeCanvas() {
  const stage = document.getElementById('stageWrap');
  const maxW = stage.clientWidth;
  const maxH = stage.clientHeight;
  let scale = zoomLevel || Math.max(2, Math.floor(Math.min(maxW / LOGICAL_W, maxH / LOGICAL_H)));
  if (!zoomLevel) {
    // Escala exacta o fraccional limpia manteniendo aspecto 400:224 sin distorsión
    const ratio = Math.min(maxW / LOGICAL_W, maxH / LOGICAL_H);
    cv.width = LOGICAL_W * Math.max(2, Math.ceil(ratio));
    cv.height = LOGICAL_H * Math.max(2, Math.ceil(ratio));
    cv.style.width = `${Math.floor(LOGICAL_W * ratio)}px`;
    cv.style.height = `${Math.floor(LOGICAL_H * ratio)}px`;
  } else {
    cv.width = LOGICAL_W * scale;
    cv.height = LOGICAL_H * scale;
    cv.style.width = `${LOGICAL_W * scale}px`;
    cv.style.height = `${LOGICAL_H * scale}px`;
  }
  ctx.imageSmoothingEnabled = false;
}

window.addEventListener('resize', resizeCanvas);
resizeCanvas();
renderDialogue();
renderFrame();
