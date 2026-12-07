// cover.js — Generador de portadas virales de alto CTR para TikTok (1080x1920 con zona segura central 3:4 de grilla!)
// Reutiliza el motor Sci-Fi Sitcom Toon (line boil, contornos #1b1422, colores planos, Pepe + Rocki + POS/Portal Kuota).
import { TAU } from '/core/lib.js';
import {
  W, H, INK, init, frame, g, push, pop, translate, rotate, scale,
  shape, fillOnly, stroke, ell, arc, rr, rect, text, screenRect, reset, bands
} from './toon.js';
import { pepe, carla, rocki, posTerminal, absurdProp, KUOTA_PAL } from './cast.js';
import * as Wd from './worlds.js';

const params = new URLSearchParams(location.search);
const canvas = document.getElementById('c');
canvas.width = 1080;
canvas.height = 1920;
init(canvas);

const EP_URL = params.get('episode') || '/episodes/la-paca-rechazada/episode.json';
const EP_BASE = EP_URL.slice(0, EP_URL.lastIndexOf('/') + 1);

async function fetchJson(u) {
  try { const r = await fetch(u); if (r.ok) return await r.json(); } catch {}
  return null;
}

const EP = (await fetchJson(EP_URL)) || {};
const POST = (await fetchJson(EP_BASE + 'tiktok-post.json')) || {};
const cfg = EP.cover || POST.cover || {};

// Extrae la cifra o frase más potente del episodio para el sticker de portada
function pickBadge() {
  if (cfg.badge) return cfg.badge;
  const callouts = EP.callouts || [];
  const money = callouts.find(c => /S\/|INTOCABLE|GANANCIA|RECHAZADA/i.test(c.text));
  if (money) return money.text.replace(/^X\s+/, '');
  return 'FINANZAS MYPE · PERÚ';
}

function splitHeadline(str) {
  if (cfg.headlineLines && cfg.headlineLines.length) return cfg.headlineLines.map(s => s.toUpperCase());
  if (EP.titleLines && EP.titleLines.length) return EP.titleLines.map(s => s.toUpperCase());
  const words = (EP.title || 'KUOTA TIPS').toUpperCase().split(/\s+/);
  if (words.length <= 2) return [words.join(' ')];
  const mid = Math.ceil(words.length / 2);
  return [words.slice(0, mid).join(' '), words.slice(mid).join(' ')];
}

function renderCover() {
  const t = 1.4;
  frame(t, { amp: 1.5 });

  // Fondo vibrante de alto contraste en zona segura 3:4 (y = 240..1680 en 1080x1920)
  bands(['#1c2541', '#25335c', '#1A3BB0', '#12266b'], 0, H, 0, W);

  // Rayos radiales estilo cómic centrados en el personaje (y = 960)
  push();
  translate(W / 2, H * 0.52);
  for (let i = 0; i < 16; i++) {
    const a0 = (i / 16) * TAU, a1 = a0 + 0.14;
    fillOnly([[0, 0], [Math.cos(a0) * 1600, Math.sin(a0) * 1600], [Math.cos(a1) * 1600, Math.sin(a1) * 1600]], 'rgba(255,224,102,.10)', { boil: 0 });
  }
  pop();

  // Portal Kuota detrás del elenco (brillo focal de la portada!)
  reset();
  Wd.portal(W / 2, H * 0.54, 410, t, { open: 1, sx: 0.96 });

  // Piso cartoon en la parte baja de la zona 3:4
  reset();
  shape(rect(-40, 1290, W + 80, 700), { fill: '#231934', lw: 8 });
  stroke([[-40, 1290], [W + 40, 1290]], 10, { line: '#2de2e6' });

  // —— ZONA SEGURA CENTRAL 3:4 DE GRILLA TIKTOK (y = 240 .. 1680) ——
  // 1. Píldora superior de marca Kuota (dentro de la zona 3:4, y = 310)
  reset();
  const brandLabel = (cfg.eyebrow || 'KUOTA · SERIE MYPE PERÚ').toUpperCase();
  shape(rr(W / 2 - 285, 274, 570, 68, 22), { fill: '#f2541b', lw: 7 });
  text(brandLabel, W / 2, 310, { font: '800 32px "Baloo 2"', fill: '#ffffff', outlineW: 6 });

  // 2. Titular gigante de portada (legible en miniatura de perfil 3 columnas!)
  const lines = splitHeadline(EP.title);
  const fSize = lines.some(l => l.length > 11) ? 94 : 112;
  push();
  translate(W / 2, 488);
  rotate(-0.025);
  lines.forEach((ln, idx) => {
    const ly = (idx - (lines.length - 1) / 2) * (fSize * 1.06);
    text(ln, 11, ly + 11, { font: `400 ${fSize}px Bungee`, fill: '#f2541b', outlineW: 22, outlineCol: INK });
    text(ln, 0, ly, { font: `400 ${fSize}px Bungee`, fill: '#ffe89e', outlineW: 22, outlineCol: INK });
  });
  pop();

  // Estrellas de 4 puntas alrededor del titular
  for (const [sx, sy, sr] of [[112, 395, 26], [968, 415, 24], [128, 608, 20], [954, 598, 22]]) {
    reset();
    shape([[sx, sy - sr], [sx + sr * 0.28, sy - sr * 0.28], [sx + sr, sy], [sx + sr * 0.28, sy + sr * 0.28], [sx, sy + sr], [sx - sr * 0.28, sy + sr * 0.28], [sx - sr, sy], [sx - sr * 0.28, sy - sr * 0.28]], { fill: '#ffe066', lw: 5 });
  }

  // 3. Elenco heroico + POS brillante (protagonistas grandes al centro!)
  reset();
  // Pepe a la izquierda (deadpan con cadena de oro y paca/lentes)
  pepe({
    x: 245, y: 1325, s: 1.04, face: 1, t,
    lid: cfg.pepeShades ? 0.32 : 0.48,
    shades: !!cfg.pepeShades,
    look: [0.4, 0.1],
    mouth: { o: 0, sm: -0.25 },
    armR: { h: [48, 86], bend: 30 }
  });
  // Carla a la derecha (segura con celular Kuota y libreta)
  carla({
    x: 845, y: 1320, s: 1.00, face: -1, t,
    lookingPhone: false,
    look: [-0.3, 0],
    mouth: { o: 0, sm: 0.45 }
  });
  // Rocki al frente-centro (Gallito de las Rocas gritando / puños en la cintura!)
  rocki({
    x: 545, y: 1345, s: 1.24, face: 1, t,
    hips: false,
    scream: true,
    brow: 0.9,
    mouth: { o: 0.72 },
    armR: { h: [96, -86], bend: 24 },
    armL: { h: [-82, -62], bend: -24 },
  });
  // Prop principal en primer plano lateral izquierdo-bajo (cuaderno/QR/POS)
  if (cfg.prop) {
    absurdProp(cfg.prop, 175, 1255, 0.78, t);
  } else if (cfg.showPos !== false) {
    posTerminal(170, 1275, 0.74, {
      state: cfg.posState || 'red',
      label: cfg.posLabel || 'RECHAZADA',
      glow: 1,
      t
    });
  }

  // 4. Sticker inferior de impacto (dentro de zona 3:4, y = 1485)
  reset();
  const badge = pickBadge().toUpperCase();
  push();
  translate(W / 2, 1485);
  rotate(0.015);
  g.font = '800 50px "Baloo 2"';
  const bw = Math.min(W - 90, Math.max(560, g.measureText(badge).width + 96));
  shape(rr(-bw / 2, -52, bw, 104, 26), { fill: cfg.badgeBg || '#ff334b', lw: 9 });
  text(badge, 0, 4, { font: '800 50px "Baloo 2"', fill: '#ffffff', outlineW: 10 });
  pop();

  // 5. Sub-etiqueta de episodio/tema (y = 1605 — aún dentro de la zona segura 3:4!)
  reset();
  const sub = cfg.subtitle || 'PEPE · CARLA · ROCKI';
  shape(rr(W / 2 - 250, 1575, 500, 56, 18), { fill: KUOTA_PAL.prussian, lw: 6 });
  text(sub.toUpperCase(), W / 2, 1605, { font: '400 34px VT323', fill: '#ffe066' });
}

window.renderCover = renderCover;
for (const f of ['800 50px "Baloo 2"', '800 32px "Baloo 2"', '400 94px Bungee', '400 34px VT323']) {
  await document.fonts.load(f);
}
renderCover();
window.READY = true;
