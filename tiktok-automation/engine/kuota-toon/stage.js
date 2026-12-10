// stage.js — Motor de dirección y reproducción de episodios Kuota (Sci-Fi Sitcom Toon)
// Soporta nativamente TikTok 9:16 (1080x1920 con zonas seguras de TikTok) y Landscape 16:9 (1920x1080).
// Carga cualquier episodio vía ?episode=<ruta_a_episode.json> (por defecto /episodes/la-paca-rechazada/episode.json).
import { clamp, lerp, seg, ss, eo, ei, back, spring, hash, TAU } from '/core/lib.js';
import {
  W, H, INK, init, isPortrait, frame, g, push, pop, translate, rotate, scale,
  shape, fillOnly, stroke, ell, arc, rr, rect, text, screenRect, reset
} from './toon.js';
import { pepe, carla, rocki, cajera, proveedor, posTerminal, pacaRopa, absurdProp, phoneClose, KUOTA_PAL } from './cast.js';
import * as Wd from './worlds.js';

const params = new URLSearchParams(location.search);
const canvas = document.getElementById('c');
canvas.width = parseInt(params.get('w') || String(window.innerWidth || 1080), 10);
canvas.height = parseInt(params.get('h') || String(window.innerHeight || 1920), 10);
init(canvas);

const EP_URL = params.get('episode') || '/episodes/la-paca-rechazada/episode.json';
const EP_BASE = EP_URL.slice(0, EP_URL.lastIndexOf('/') + 1);

async function fetchJson(url) {
  try {
    const r = await fetch(url);
    if (r.ok) return await r.json();
  } catch {}
  return null;
}

const EP = await fetchJson(EP_URL);
if (!EP) throw new Error(`No se pudo cargar episodio: ${EP_URL}`);
const LINES = (await fetchJson(EP_BASE + 'lines.json')) || [];
const DURS = (await fetchJson(EP_BASE + 'voices/dur.json')) || {};
const LIPS = (await fetchJson(EP_BASE + 'voices/lips.json')) || {};
const LINE_MAP = Object.fromEntries(LINES.map(l => [l.id, l]));

const ANIM_FPS = 12;
const q = t => Math.floor(t * ANIM_FPS + 1e-6) / ANIM_FPS;
const vdur = id => DURS[id] ?? Math.max(0.8, ((LINE_MAP[id]?.text?.length || 12) * 0.068));

const DUR = EP.duration;
const SHOTS = EP.shots || [];
const VO = EP.vo || {};
const WIPES = EP.wipes || [];
const TAGS = EP.tags || [];
const CALLOUTS = EP.callouts || [];
const CUES = EP.cues || [];
const SFX_EV = EP.sfx || [];
const WORLD_CUTS = EP.worldCuts || [];

const WHO_COL = {
  PEPE: '#1f9a52',
  CARLA: '#ff6f91',
  ROCKI: '#f2541b',
  CAJERA: '#3b5998',
  PROVEEDOR: '#6b2d5c',
  EXTRA: '#4ea8de',
};

// —— Lip-sync real a 12 fps desde envolvente de audio 24 Hz ——
function talk(who, t) {
  const tq = q(t);
  for (const [id, t0] of Object.entries(VO)) {
    const L = LINE_MAP[id];
    if (!L || L.who !== who) continue;
    if (tq >= t0 && tq < t0 + vdur(id)) {
      const k = Math.floor((tq - t0) * 24);
      const lp = LIPS[id];
      const o = lp ? (lp.o[k] ?? 0) : 0.45 * (1 + Math.sin(tq * 22)) * 0.5;
      const b = lp ? (lp.b[k] ?? 0.5) : 0.5;
      return { o, w: 0.8 + 0.42 * b - 0.18 * o, talking: true, id };
    }
  }
  return { o: 0, w: 1, talking: false, id: null };
}

const autoBlink = (t, seed = 1) => {
  const k = Math.floor(t * 12);
  return hash(Math.floor(k / 34) * 7.3 + seed) > 0.45 && (k % 34 === 0 || k % 34 === 1);
};
const legsWalk = (tq, on, amp = 22) => on
  ? [[Math.sin(tq * 12) * amp, -Math.max(0, Math.cos(tq * 12)) * 14], [-Math.sin(tq * 12) * amp, -Math.max(0, -Math.cos(tq * 12)) * 14]]
  : [[0, 0], [0, 0]];
const landSq = (t, tl) => {
  const u = t - tl;
  if (u < 0 || u > 0.5) return 1;
  return 1 - 0.22 * Math.exp(-u * 9) * Math.cos(u * 30);
};
const popOpen = x => x <= 0 ? 0 : back(clamp(x / 0.32), 1.65);

// —— Cámara inteligente dual-aspect (9:16 TikTok vs 16:9 Landscape) ——
function cam(cx, cy, z, rot = 0, shake = 0, t = 0, portraitYOffset = -45) {
  reset();
  const port = isPortrait();
  // En 9:16 TikTok, centramos la acción ligeramente arriba del centro (y=46%) para dejar espacio libre a subtítulos y UI inferior
  const screenCX = W / 2;
  const screenCY = port ? H * 0.48 + portraitYOffset : H / 2;
  // Escala automática para que el encuadre pensado en escenario 1920x1080 llene bien el ancho vertical de 1080
  const zEff = port ? z * 0.92 : z;
  translate(screenCX, screenCY);
  if (shake) {
    const f = Math.floor(t * 24);
    translate((hash(f) - 0.5) * shake * 2, (hash(f + 77) - 0.5) * shake * 2);
  }
  scale(zEff);
  if (rot) rotate(rot);
  translate(-cx, -cy);
}

// —— Poses base con respiración (12 fps) y asentimiento al hablar ——
const FLOOR = 940;
function P_pepe(t, o = {}) {
  const m = talk('PEPE', t), tq = q(t);
  return {
    x: 780, y: FLOOR, s: 1.0, face: 1, t: tq, lid: 0.48, look: [0.3, 0],
    blink: autoBlink(t, 11),
    mouth: { o: m.o, w: m.w, sm: -0.25 },
    sq: 1 + 0.008 * Math.sin(tq * 2.4),
    headTilt: 0.05 + (m.talking ? (m.o - 0.3) * 0.06 : 0),
    ...o
  };
}
function P_carla(t, o = {}) {
  const m = talk('CARLA', t), tq = q(t);
  return {
    x: 1180, y: FLOOR, s: 0.98, face: -1, t: tq, lid: 0.22, lookingPhone: true,
    blink: autoBlink(t, 29),
    mouth: { o: m.o, w: m.w, sm: 0.35 },
    sq: 1 + 0.008 * Math.sin(tq * 2.8),
    ...o
  };
}
function P_rocki(t, o = {}) {
  const m = talk('ROCKI', t), tq = q(t);
  return {
    x: 1150, y: FLOOR, s: 1.02, face: -1, t: tq, hips: true,
    blink: autoBlink(t, 47),
    mouth: { o: m.o, w: m.w },
    sq: 1 + 0.015 * Math.sin(tq * 4.5),
    headTilt: m.talking ? (m.o - 0.3) * 0.14 : Math.sin(tq * 3) * 0.04,
    ...o
  };
}

function drawWorld(name, t, opt = {}) {
  if (name === 'importadora') Wd.importadora(t, opt);
  else if (name === 'importadora_warm') Wd.importadora(t, { ...opt, warm: true });
  else if (name === 'flashback') Wd.flashbackSepia(t, opt);
  else if (name === 'calculadora') Wd.mundoCalculadora(t, opt);
  else if (name === 'calle') Wd.calleGamarra(t, opt);
  else if (name === 'bodega') Wd.bodega(t, opt);
  else if (name === 'bodega_warm') Wd.bodega(t, { ...opt, warm: true });
  else if (name === 'normal') Wd.mundoNormal(t);
  else if (name?.startsWith('rafaga_')) Wd.rafagaWorld(parseInt(name.split('_')[1], 10) || 0, t);
  else Wd.importadora(t, opt);
}

// ———————————————————— BIBLIOTECA DE PLANOS (ejecutados desde episode.json) ————————————————————
function renderShot(sh, t, tq) {
  const u = seg(t, sh.t0, sh.t1);
  const uq = seg(tq, sh.t0, sh.t1);
  const p = sh.params || {};
  const kind = sh.kind;

  // 1. Inserto POS (Hook rojo, prueba verde con tarjeta de S/1, o portal abriéndose desde el POS!)
  if (kind === 'pos_insert') {
    const z0 = p.zoom0 ?? 1.85, z1 = p.zoom1 ?? 2.15;
    const rush = p.portalRush ? ei(seg(t, sh.t1 - 0.35, sh.t1)) : 0;
    const shk = p.shake ? p.shake * (1 - u) : 0;
    cam(1060, 520, lerp(z0, z1, ss(u)) + rush * 5.2, 0, shk, t);
    drawWorld(sh.world || 'importadora', t, {
      posState: p.posState || 'red',
      posLabel: p.posLabel || '',
      posCard: p.cardSwipe ? eo(seg(tq, sh.t0 + 0.2, sh.t0 + 0.9)) : 0,
      warm: !!p.warm,
      showSign: false,
    });
    if (p.rockiHit) {
      // Rocki golpea el POS y sale el portal brillante!
      const hitU = seg(tq, sh.t0 + 0.15, sh.t0 + 0.55);
      const portalU = popOpen(t - (sh.t0 + 0.45));
      if (hitU < 0.95) {
        rocki(P_rocki(t, {
          x: 820, y: 890, s: 0.9, face: 1, hips: false,
          armR: { h: [lerp(40, 170, eo(hitU)), lerp(-140, -10, eo(hitU))], bend: 20 }
        }));
      }
      Wd.portal(1060, 520, 260, t, { open: portalU, sx: 0.85 });
    }
    return;
  }

  // 1b. Inserto de celular/chat/QR (Hook celular "MAÑANA TE YAPEO", o portal saliendo del QR Kuota!)
  if (kind === 'phone_insert') {
    const z0 = p.zoom0 ?? 1.25, z1 = p.zoom1 ?? 1.50;
    const rush = p.portalRush ? ei(seg(t, sh.t1 - 0.35, sh.t1)) : 0;
    const shk = p.shake ? p.shake * (1 - u) : 0;
    cam(960, 540, lerp(z0, z1, ss(u)) + rush * 4.5, 0, shk, t);
    drawWorld(sh.world || 'bodega', t, { warm: !!p.warm, showSign: false, showCounter: false });
    if (p.prop) absurdProp(p.prop, 710, 560, 1.08, t);
    phoneClose(p.prop ? 1150 : 960, 540, p.prop ? 1.25 : 1.52, { mode: p.phoneMode || 'fiado_chat', t });
    if (p.rockiHit) {
      const portalU = popOpen(t - (sh.t0 + 0.4));
      Wd.portal(960, 540, 290, t, { open: portalU, sx: 0.85 });
    }
    return;
  }

  // 2. Plano a dos en mostrador (Pepe + Cajera, callback en "3 meses después" con lentes!)
  if (kind === 'counter_two') {
    const port = isPortrait();
    cam(lerp(960, 945, u), 560, port ? 1.12 : 1.18, 0, 0, t);
    drawWorld(sh.world || 'importadora', t, {
      posState: p.posState || 'red',
      posLabel: p.posLabel || '',
      warm: !!p.warm,
      showQr: !!p.showQr,
    });
    if (p.counterActor === 'proveedor') {
      proveedor({ x: port ? 1200 : 1280, y: 920, s: 0.96, face: -1, mouth: talk('PROVEEDOR', t) });
    } else {
      cajera({ x: port ? 1200 : 1280, y: 850, s: 0.95, face: -1 });
    }
    pepe(P_pepe(t, {
      x: port ? 720 : 680, y: 980, s: 1.02, face: 1,
      shoulderPaca: p.shoulderPaca !== false,
      chainSwing: p.chainSwing ?? 6,
      shades: !!p.shades,
      lid: p.shades ? 0.35 : 0.50,
      mouth: { ...talk('PEPE', t), sm: p.shades ? 0.45 : -0.25 },
      armR: p.shoulderPaca !== false ? { h: [-32, -8], bend: 40 } : { h: [50, 72], bend: 26 }
    }));
    if (p.prop) absurdProp(p.prop, port ? 880 : 870, 650, 0.72, t);
    return;
  }

  // 3. Primer plano de reacción (Pepe pupilas achicadas / silencio / abrazando paca)
  if (kind === 'pepe_cu') {
    const port = isPortrait();
    const zoomBase = p.zoom ?? (port ? 2.05 : 2.25);
    cam(780, 490, lerp(zoomBase, zoomBase + 0.14, ss(u)), 0, 0, t);
    drawWorld(sh.world || 'importadora', t, { showCounter: false, warm: !!p.warm });
    const shrink = p.shrinkPupils ? lerp(1.0, 0.45, eo(clamp(u * 2.2))) : 1;
    pepe(P_pepe(t, {
      x: 780, y: 960, s: 1.05, face: 1,
      lid: p.lid ?? 0.52,
      pupilScale: shrink,
      look: p.look || [0, 0],
      brow: p.brow ?? -0.2,
      armR: p.hugPaca ? { h: [42, 42], bend: 46 } : { h: [24, 150], bend: 18 },
      armL: p.hugPaca ? { h: [64, 48], bend: -40 } : { h: [-18, 152], bend: -18 },
    }));
    if (p.hugPaca) pacaRopa(870, 720, 0.85, { rot: 0.1 });
    return;
  }

  // 4. Suceso gracioso: Carla entra mirando teléfono, tropieza con la paca y la paca rueda!
  if (kind === 'carla_trip') {
    const port = isPortrait();
    cam(960, 590, port ? 0.96 : 1.05, 0, 0, t);
    drawWorld(sh.world || 'importadora', t, { showCounter: false });
    const walkU = ss(clamp(u * 1.15));
    const cx = lerp(1460, 980, walkU);
    const walking = walkU < 0.96;
    const [ll, lr] = legsWalk(tq, walking, 24);
    // Paca tirada que rueda al ser pateada en u=0.38! (rotación = distancia / radio)
    const kickU = seg(t, sh.t0 + (sh.t1 - sh.t0) * 0.34, sh.t1);
    const pacaX = lerp(1100, 520, eo(kickU));
    const pacaRot = (pacaX - 1100) / 85;
    pacaRopa(pacaX, 875 - Math.sin(eo(kickU) * Math.PI) * 32, 0.82, { rot: pacaRot });
    pepe(P_pepe(t, { x: 640, y: 950, s: 0.98, face: 1, look: [0.65, 0.25] }));
    carla(P_carla(t, { x: cx, y: 950, s: 0.98, face: -1, legL: ll, legR: lr, lookingPhone: true }));
    return;
  }

  // 5. Plano a dos Pepe–Carla
  if (kind === 'pepe_carla') {
    const port = isPortrait();
    cam(960, 560, port ? 1.12 : 1.24, 0, 0, t);
    drawWorld(sh.world || 'importadora', t, { showCounter: false });
    pacaRopa(540, 885, 0.72, { rot: -0.25 });
    pepe(P_pepe(t, { x: port ? 740 : 710, y: 950, s: 1.0, face: 1, look: [0.6, 0.1] }));
    carla(P_carla(t, { x: port ? 1170 : 1210, y: 950, s: 0.98, face: -1, lookingPhone: true }));
    return;
  }

  // 6. ¡EXPLOSIÓN DE LA PACA! Sale Rocki con un jean en la cresta y puños en la cintura!
  if (kind === 'rocki_explode') {
    const port = isPortrait();
    const boomAt = sh.t0 + 0.45;
    const boomU = seg(t, boomAt, boomAt + 0.7);
    const shk = t >= boomAt && t < boomAt + 0.45 ? 18 * (1 - seg(t, boomAt, boomAt + 0.45)) : 0;
    const z = t < boomAt ? lerp(1.0, 1.5, ss(seg(t, sh.t0, boomAt))) : lerp(1.35, port ? 1.08 : 1.15, eo(seg(t, boomAt, boomAt + 0.5)));
    cam(960, 620, z, 0, shk, t);
    drawWorld(sh.world || 'importadora', t, { showCounter: false });
    pepe(P_pepe(t, { x: port ? 680 : 620, y: 955, s: 0.96, face: 1, look: [0.7, 0.2], lid: 0.5 }));
    if (t < boomAt) {
      pacaRopa(1080, 875, 0.9, { rot: Math.sin(t * 40) * 0.08 });
    } else {
      pacaRopa(1080, 840, 0.95, { explode: boomU, t });
      const rise = eo(clamp((t - boomAt) / 0.35));
      rocki(P_rocki(t, {
        x: 1110, y: lerp(960, 945, rise) - Math.sin(rise * Math.PI) * 140,
        s: 1.08 * lerp(0.5, 1.0, rise), sq: landSq(t, boomAt + 0.35),
        face: -1, hips: true, jeanOnCrest: true, scream: true, brow: 1.0
      }));
    }
    return;
  }

  // 7. Primer plano de Rocki (señalando al flashback / abanicándose con jean + sacudida / voz calmada / puñetazos con números!)
  if (kind === 'rocki_cu') {
    const port = isPortrait();
    const shk = p.shake ? p.shake : 0;
    const zBase = p.zoom ?? (port ? 1.75 : 1.95);
    cam(960, 610, lerp(zBase, zBase + 0.12, u), 0, shk, t);
    drawWorld(sh.world || 'importadora', t, {
      showCounter: false,
      fallingNums: p.fallingNums ? p.fallingNums.map(fn => ({ ...fn, u: seg(t, sh.t0 + fn.delay, sh.t0 + fn.delay + 0.35) })) : []
    });
    const punchPhase = p.punchCount ? Math.sin(u * Math.PI * p.punchCount * 2) : 0;
    rocki(P_rocki(t, {
      x: 960, y: 970, s: 1.15, face: p.face ?? -1,
      hips: !(p.point || p.fanJean || p.punchCount),
      jeanOnCrest: !!p.jeanOnCrest,
      fanJean: !!p.fanJean,
      sweat: p.sweat ? t * 1.4 : 0,
      scream: !!p.scream,
      nerv: p.nerv ?? 0,
      brow: p.calm ? -0.2 : (p.brow ?? 0.9),
      lid: p.calm ? 0.38 : 0.06,
      armR: p.point ? { h: [120, -70], bend: 18 }
        : p.fanJean ? { h: [84, -82], bend: 32 }
        : p.punchCount ? { h: [90 + punchPhase * 40, -110 - Math.abs(punchPhase) * 35], bend: 20 }
        : undefined
    }));
    return;
  }

  // 8. Flashback Sepia: Pepe + Proveedor guiñando el ojo con torre de jeans o casacas
  if (kind === 'flashback_two') {
    const port = isPortrait();
    cam(960, 560, port ? 1.02 : 1.12, 0, 0, t);
    drawWorld('flashback', t);
    pepe(P_pepe(t, { x: port ? 720 : 660, y: 950, s: 0.98, face: 1, lid: 0.52, look: [0.5, 0] }));
    // Torre de mercadería en los brazos de Pepe
    absurdProp(p.prop || 'jeans_tower', port ? 855 : 805, 750, 0.92, t);
    proveedor({
      x: port ? 1200 : 1270, y: 950, s: 1.0, face: -1,
      wink: u > 0.35,
      mouth: talk('PROVEEDOR', t)
    });
    return;
  }

  // 9. Ráfaga de compras (5 mundos de 0.7s, Pepe misma pose deadpan + objeto absurdo gigante!)
  if (kind === 'rafaga') {
    const port = isPortrait();
    cam(960, 570, lerp(port ? 1.05 : 1.10, port ? 1.15 : 1.20, u), 0, 0, t);
    drawWorld(sh.world || 'rafaga_0', t);
    pepe(P_pepe(t, { x: port ? 760 : 720, y: 960, s: 1.02, face: 1, lid: 0.54, look: [0.2, 0] }));
    absurdProp(p.prop || 'lentes3d', port ? 1140 : 1210, 680, 1.35, t);
    return;
  }

  // 10. Inserto de contador cayendo ("Vendidos: 5 / 100")
  if (kind === 'counter_drop') {
    const port = isPortrait();
    cam(960, 540, lerp(1.0, 1.12, ss(u)), 0, 0, t);
    drawWorld('flashback', t);
    const val = Math.round(lerp(p.from ?? 100, p.to ?? 5, eo(clamp(u * 1.4))));
    push();
    translate(960, 520);
    shape(rr(-380, -170, 760, 340, 28), { fill: '#221c2a', lw: 10 });
    text(p.heading || 'VENDIDOS', 0, -90, { font: '400 58px VT323', fill: '#ffd166' });
    text(`${val} / ${p.total ?? 100}`, 0, 34, { font: '400 112px Bungee', fill: '#ff3855', outlineW: 12 });
    pop();
    return;
  }

  // 11. Plano a dos Pepe–Rocki (Giro de trama + Silencio incómodo con empuje lento y gota!)
  if (kind === 'pepe_rocki') {
    const port = isPortrait();
    const slowPush = p.silence ? lerp(port ? 1.12 : 1.20, port ? 1.34 : 1.44, ss(u)) : (port ? 1.12 : 1.22);
    cam(960, 575, slowPush, 0, 0, t);
    drawWorld(sh.world || 'importadora', t, {
      showCounter: false,
      drip: p.silence ? (t - sh.t0) * 0.75 : -1
    });
    const chainHand = p.silence ? lerp(1, 0, ss(clamp(u * 1.4))) : (p.touchChain ? 1 : 0);
    pepe(P_pepe(t, {
      x: port ? 740 : 700, y: 955, s: 1.0, face: 1,
      look: p.lookAway ? [-0.6, 0.2] : [0.5, 0.15],
      lid: p.silence ? 0.42 : 0.52,
      armR: { h: [lerp(24, -10, chainHand), lerp(150, 26, chainHand)], bend: 30 }
    }));
    rocki(P_rocki(t, {
      x: port ? 1170 : 1220, y: 955, s: 1.04, face: -1,
      hips: true,
      brow: p.calm ? -0.15 : 0.5,
      lid: p.calm ? 0.34 : 0.1
    }));
    return;
  }

  // 12. Mundo Calculadora (Pepe parado en la calculadora gigante, O barra S/7,000 tachando S/5,600!)
  if (kind === 'calc_world') {
    const port = isPortrait();
    cam(960, p.showBar ? 520 : 590, port ? (p.showBar ? 0.94 : 1.06) : 1.08, 0, 0, t);
    drawWorld('calculadora', t, {
      showBar: !!p.showBar,
      barCut: p.showBar ? seg(t, sh.t0 + 0.5, sh.t0 + 1.45) : 0,
      barConfig: p.barConfig || null,
    });
    if (!p.showBar) {
      pepe(P_pepe(t, { x: port ? 780 : 740, y: 815, s: 0.94, face: 1, look: [0.5, 0] }));
      rocki(P_rocki(t, { x: port ? 1150 : 1200, y: 815, s: 0.96, face: -1, hips: false, armR: { h: [80, -60], bend: 20 } }));
    } else {
      rocki(P_rocki(t, { x: port ? 1320 : 1470, y: 975, s: 0.78, face: -1, hips: false, armR: { h: [-70, -100], bend: -20 } }));
    }
    return;
  }

  // 13. Tentación (Pepe mirando iPhone en su celular + Rocki asomándose por encima del hombro!)
  if (kind === 'temptation') {
    const port = isPortrait();
    cam(960, 560, port ? 1.25 : 1.38, 0, 0, t);
    drawWorld(sh.world || 'importadora', t, { showCounter: false });
    const rockiIn = eo(seg(tq, sh.t0 + 0.85, sh.t0 + 1.25));
    if (rockiIn > 0.02) {
      rocki(P_rocki(t, {
        x: lerp(540, 740, rockiIn), y: lerp(960, 820, rockiIn), s: 0.92, face: 1,
        hips: false, brow: 1.0, lid: 0.04, look: [0.8, 0.1]
      }));
    }
    pepe(P_pepe(t, {
      x: 880, y: 980, s: 1.06, face: 1,
      look: [0.6, 0.35], lid: 0.35,
      holdR: 'phone', phoneMode: p.phoneMode || 'iphone',
      armR: { h: [86, 44], bend: 30 }
    }));
    // Inserto ampliado de la pantalla del teléfono a la derecha
    phoneClose(port ? 1190 : 1280, 560, 0.85, { mode: p.phoneMode || 'iphone', t });
    return;
  }

  // 14. Salto de tiempo ("3 MESES DESPUÉS" corte a negro)
  if (kind === 'time_skip') {
    reset();
    screenRect('#120d18');
    const popS = back(clamp(u * 3.5), 1.8);
    push();
    translate(W / 2, H / 2);
    scale(popS);
    text(p.text || '3 MESES DESPUÉS', 0, 0, {
      font: `400 ${isPortrait() ? 78 : 108}px Bungee`,
      fill: '#ffe066',
      outlineW: 16,
      outlineCol: INK
    });
    pop();
    return;
  }

  // 15. Remate en la calle Gamarra: Pepe en camioneta + Rocki encima de pacas "¡KRAAA!" + Carla asiente
  if (kind === 'street_finale') {
    const port = isPortrait();
    cam(960, 560, port ? 0.94 : 1.02, 0, 0, t);
    const truckX = lerp(960, 1520, ss(u));
    drawWorld('calle', t, { truckX });
    // Carla en la vereda asintiendo sin mirar el teléfono
    const nod = Math.sin(u * Math.PI * 3) * 0.10;
    carla(P_carla(t, { x: port ? 610 : 420, y: 890, s: 0.88, face: 1, lookingPhone: false, look: [0.6, -0.1], headTilt: nod, mouth: { o: 0, sm: 0.6 } }));
    // Pepe manejando en la cabina (cabeza asomando)
    pepe(P_pepe(t, { x: truckX + 115, y: 1120, s: 0.62, face: 1, shades: true, mouth: { o: 0, sm: 0.6 } }));
    // Rocki encima de las pacas gritando ¡KRAAA!
    rocki(P_rocki(t, {
      x: truckX - 205, y: 635, s: 0.86, face: 1,
      hips: false, scream: true, brow: 1.0,
      armR: { h: [90, -110], bend: 20 }, armL: { h: [-85, -110], bend: -20 }
    }));
    return;
  }

  // 16. Cartel de título final (mantener >= 4 s con mostaza, crema, elenco abajo y CTA Kuota!)
  if (kind === 'title_card') {
    const port = isPortrait();
    cam(960, 540, port ? 0.92 : 1.0, 0, 0, t);
    drawWorld(sh.world || 'importadora_warm', t, { showCounter: false, showSign: false, warm: true });
    // Velo oscuro suave para máxima legibilidad del título
    reset();
    screenRect('rgba(20, 14, 34, 0.56)');

    // Título principal en letras gruesas mostaza y crema (sin verde ácido ni gotas!)
    const popS = back(seg(q(t), sh.t0, sh.t0 + 0.35), 2.1);
    const titleY = port ? H * 0.28 : H * 0.28;
    const titleLines = (EP.titleLines || [EP.title || 'KUOTA']).map(s => s.toUpperCase());
    const fsize = port ? 92 : 122;

    push();
    translate(W / 2, titleY);
    scale(popS);
    rotate(-0.03);
    // Anillo orbital azul/dorado estilo retro-sci-fi
    const rx = port ? 430 : 620, ry = port ? 110 : 120;
    const P1 = arc(0, 12, rx, ry, Math.PI, TAU, 36);
    stroke(P1, 18, { boil: 0.5 });
    stroke(P1, 9, { line: '#2de2e6', boil: 0.5 });

    titleLines.forEach((ln, idx) => {
      const ly = (idx - (titleLines.length - 1) / 2) * (fsize * 1.08);
      text(ln, 10, ly + 10, { font: `400 ${fsize}px Bungee`, fill: '#f2541b', outlineW: 20, outlineCol: INK });
      text(ln, 0, ly, { font: `400 ${fsize}px Bungee`, fill: '#ffe89e', outlineW: 20, outlineCol: INK });
    });

    const P2 = arc(0, 12, rx, ry, 0, Math.PI, 36);
    stroke(P2, 18, { boil: 0.5 });
    stroke(P2, 9, { line: '#2de2e6', boil: 0.5 });
    // Estrellas de 4 puntas titilando
    for (let i = 0; i < 4; i++) {
      const sx = (i % 2 ? 1 : -1) * (port ? 410 : 590);
      const sy = (i < 2 ? -1 : 1) * (port ? 125 : 115);
      const sr = 18 + 8 * Math.sin(t * 5.5 + i * 1.6);
      shape([[sx, sy - sr], [sx + sr * 0.28, sy - sr * 0.28], [sx + sr, sy], [sx + sr * 0.28, sy + sr * 0.28], [sx, sy + sr], [sx - sr * 0.28, sy + sr * 0.28], [sx - sr, sy], [sx - sr * 0.28, sy - sr * 0.28]], { fill: '#ffe066', lw: 5 });
    }
    pop();

    // Elenco abajo (Pepe, Rocki al centro, Carla)
    reset();
    const castY = port ? H * 0.69 : H * 0.81;
    const castS = port ? 0.74 : 0.64;
    const spread = port ? 280 : 340;
    pepe(P_pepe(t, { x: W / 2 - spread, y: castY, s: castS, face: 1, shades: true, mouth: { o: 0, sm: 0.55 } }));
    carla(P_carla(t, { x: W / 2 + spread, y: castY, s: castS, face: -1, lookingPhone: false, look: [0, 0], mouth: { o: 0, sm: 0.65 } }));
    rocki(P_rocki(t, { x: W / 2, y: castY + 12, s: castS * 1.12, face: 1, hips: true, mouth: { o: talk('ROCKI', t).o, sm: 0.7 } }));

    // Píldora CTA de Kuota (en zona segura arriba del borde inferior TikTok!)
    const ctaY = port ? H * 0.80 : H * 0.915;
    const ctaText = EP.cta || 'DESCARGA KUOTA · ORDENA TU PLATA';
    const bAlpha = ss(seg(t, sh.t0 + 0.55, sh.t0 + 1.0));
    reset();
    g.globalAlpha = bAlpha;
    const bw = port ? 840 : 880;
    shape(rr(W / 2 - bw / 2, ctaY - 40, bw, 80, 24), { fill: KUOTA_PAL.persian, lw: 7 });
    text(ctaText, W / 2, ctaY + 3, { font: `800 ${port ? 34 : 38}px "Baloo 2"`, fill: '#ffffff', outlineW: 6 });
    g.globalAlpha = 1;
    return;
  }

  // Fallback genérico para cualquier episodio autogenerado desde parse_script.py!
  cam(960, 560, isPortrait() ? 1.05 : 1.15, 0, 0, t);
  drawWorld(sh.world || 'importadora', t);
  const actors = sh.actors || ['PEPE', 'ROCKI'];
  actors.forEach((a, i) => {
    const ax = actors.length === 1 ? 960 : (i === 0 ? 740 : 1180);
    const face = i === 0 ? 1 : -1;
    if (a === 'PEPE') pepe(P_pepe(t, { x: ax, y: 950, face }));
    else if (a === 'CARLA') carla(P_carla(t, { x: ax, y: 950, face }));
    else if (a === 'ROCKI') rocki(P_rocki(t, { x: ax, y: 950, face }));
    else if (a === 'PROVEEDOR') proveedor({ x: ax, y: 950, face });
    else if (a === 'CAJERA') cajera({ x: ax, y: 850, face });
  });
}

// ———————————————————— CAPA DE PANTALLA: WIPES, TAGS, CALLOUTS, SUBTÍTULOS ————————————————————
function drawWipes(t) {
  for (const [tc, hw] of WIPES) {
    const d = Math.abs(t - tc);
    if (d > hw) continue;
    const u = 1 - d / hw;
    const R = Math.max(W, H) * 0.85 * Math.pow(u, 0.58);
    reset();
    Wd.portal(W / 2, H / 2, R, t, { open: 1, sx: 1, spin: 2.3 });
    if (d < 0.03) screenRect('#d4fbff', 0.65);
  }
}

// Etiqueta de mundo (VT323 arriba a la izquierda en zona segura, o centrada grande en la ráfaga!)
function drawTags(t) {
  const port = isPortrait();
  for (const tg of TAGS) {
    if (t < tg.t0 || t >= tg.t1) continue;
    const u = t - tg.t0;
    const pop_ = back(seg(t, tg.t0, tg.t0 + 0.16), 2.1);
    reset();
    if (tg.center) {
      // Ráfaga: nombre del mundo en letras grandes arriba al centro
      push();
      translate(W / 2, port ? 260 : 140);
      scale(pop_);
      const boxW = Math.min(W - 100, Math.max(420, tg.title.length * 46 + 90));
      shape(rr(-boxW / 2, -52, boxW, 104, 18), { fill: tg.bg || '#1b1422', lw: 8 });
      text(tg.title, 0, 4, { font: `400 ${port ? 58 : 70}px Bungee`, fill: tg.fg || '#ffe066', outlineW: 9 });
      pop();
    } else {
      const rate = (tg.t1 - tg.t0) < 1.5 ? 90 : 38;
      const n = Math.floor(u * rate);
      const s1 = tg.title.slice(0, n);
      const s2 = (tg.sub || '').slice(0, Math.max(0, n - tg.title.length));
      push();
      translate(port ? 48 : 64, port ? 156 : 56);
      scale(pop_);
      g.font = '400 50px VT323';
      const w1 = Math.max(g.measureText('▶ ' + tg.title).width, g.measureText(tg.sub || '').width * 0.85) + 54;
      shape(rr(0, 0, Math.min(W - 120, Math.max(330, w1)), tg.sub ? 108 : 68, 12), { fill: tg.bg || '#23314f', lw: 7 });
      text('▶ ' + s1 + (n < tg.title.length && Math.floor(t * 6) % 2 ? '█' : ''), 22, 34, { font: '400 48px VT323', fill: tg.fg || '#ffffff', align: 'left' });
      if (tg.sub) text(s2, 24, 78, { font: '400 36px VT323', fill: tg.fg || '#ffe066', align: 'left' });
      pop();
    }
  }
}

// Carteles kinéticos en pantalla (máx. 5 palabras + cifras en soles, golpe visual!)
function drawCallouts(t) {
  const port = isPortrait();
  for (const c of CALLOUTS) {
    if (t < c.t0 || t >= c.t1) continue;
    const pop_ = back(seg(q(t), c.t0, c.t0 + 0.16), 2.3);
    const out = 1 - seg(t, c.t1 - 0.12, c.t1);
    reset();
    const cy = c.y != null ? c.y : (port ? 320 : 235);
    push();
    translate(W / 2, cy);
    scale(pop_ * (0.2 + 0.8 * out), pop_);
    rotate(c.rot ?? -0.02);
    const fsz = port ? (c.big ? 56 : 44) : (c.big ? 68 : 54);
    g.font = `800 ${fsz}px "Baloo 2"`;
    const tw = g.measureText(c.text).width;
    const bw = Math.min(W - 96, tw + 74);
    shape(rr(-bw / 2, -46, bw, 92, 20), { fill: c.bg || '#ff334b', lw: 8 });
    text(c.text, 0, 3, { font: `800 ${fsz}px "Baloo 2"`, fill: c.fg || '#ffffff', outlineW: 9 });
    pop();
  }
}

// Subtítulos estilo Kuota: Baloo 2 ExtraBold blanco + borde negro + píldora del hablante en su color!
const VO_SORTED = Object.entries(VO).sort((a, b) => a[1] - b[1]);
const SUBS = VO_SORTED.map(([id, t0], idx) => {
  const L = LINE_MAP[id];
  if (!L) return null;
  const txt = L.sub || L.text;
  const d = vdur(id);
  let t1 = t0 + Math.max(d + 0.25, 0.90 + txt.length / 18);
  const nextT0 = idx + 1 < VO_SORTED.length ? VO_SORTED[idx + 1][1] : null;
  if (nextT0 != null && t1 > nextT0 - 0.04) t1 = Math.max(t0 + d + 0.05, nextT0 - 0.04);
  const cut = WORLD_CUTS.find(c => c > t0 + 0.1);
  if (cut && t1 > cut) t1 = Math.max(cut - 0.02, t0 + d + 0.08);
  return { id, t0, t1, who: L.who, text: txt };
}).filter(Boolean);

function wrapSub(str, maxW, font) {
  g.setTransform(1, 0, 0, 1, 0, 0);
  g.font = font;
  if (g.measureText(str).width <= maxW) return [str];
  const words = str.split(' ');
  const lines = [];
  let cur = '';
  for (const w of words) {
    const cand = cur ? `${cur} ${w}` : w;
    if (g.measureText(cand).width <= maxW || !cur) cur = cand;
    else { lines.push(cur); cur = w; }
  }
  if (cur) lines.push(cur);
  return lines;
}

function drawSubs(t) {
  const port = isPortrait();
  const act = SUBS.filter(s => t >= s.t0 && t < s.t1).slice(-2);
  if (!act.length) return;
  const subFont = port ? '800 44px "Baloo 2"' : '800 50px "Baloo 2"';
  const pillFont = port ? '800 24px "Baloo 2"' : '800 26px "Baloo 2"';
  const lineH = port ? 54 : 64;
  // Zona segura TikTok: bottom UI ocupa últimos ~320 px en 1920 → subtítulos terminan arriba de y=1510!
  let y = port ? H - 415 : H - 95;
  const maxTextW = port ? W - 210 : 1260;

  for (let i = act.length - 1; i >= 0; i--) {
    const s = act[i];
    const alpha = i === act.length - 1 ? 1 : 0.68;
    const lines = wrapSub(s.text, maxTextW, subFont);
    const pop_ = back(seg(t, s.t0, s.t0 + 0.12), 1.9);

    g.setTransform(1, 0, 0, 1, 0, 0);
    g.font = pillFont;
    const nw = g.measureText(s.who).width + 32;
    const y0 = y - (lines.length - 1) * lineH;

    reset();
    g.globalAlpha = alpha;
    if (port) {
      // En 9:16 TikTok: píldora del hablante centrada arriba del texto para máxima legibilidad sin tapar el lado derecho!
      push();
      translate(W / 2, y0 - 46);
      scale(pop_);
      shape(rr(-nw / 2, -20, nw, 40, 14), { fill: WHO_COL[s.who] || '#1A3BB0', lw: 5 });
      text(s.who, 0, 2, { font: pillFont, fill: '#ffffff' });
      pop();
      lines.forEach((ln, k) => {
        text(ln, W / 2, y0 + k * lineH, { font: subFont, fill: '#ffffff', align: 'center', outlineW: 11 });
      });
      y = y0 - 108;
    } else {
      g.font = subFont;
      const tw = Math.max(...lines.map(l => g.measureText(l).width));
      const total = nw + 22 + tw, x0 = (W - total) / 2;
      push();
      translate(x0 + nw / 2, y0 - 4);
      scale(pop_);
      translate(-nw / 2, 0);
      shape(rr(0, -22, nw, 44, 14), { fill: WHO_COL[s.who] || '#1A3BB0', lw: 5 });
      text(s.who, nw / 2, 2, { font: pillFont, fill: '#ffffff' });
      pop();
      lines.forEach((ln, k) => {
        text(ln, x0 + nw + 22, y0 + k * lineH, { font: subFont, fill: '#ffffff', align: 'left', outlineW: 11 });
      });
      y = y0 - 84;
    }
    g.globalAlpha = 1;
  }
}

function shotAt(t) {
  return SHOTS.find(s => t >= s.t0 && t < s.t1) || SHOTS[SHOTS.length - 1];
}

function render(t) {
  frame(t);
  screenRect('#120d18');
  const sh = shotAt(t);
  renderShot(sh, t, q(t));
  drawWipes(t);
  drawTags(t);
  drawCallouts(t);
  if (sh.kind !== 'title_card') drawSubs(t);
}

// —— Eventos de audio sincronizados al milisegundo ——
function buildEvents() {
  const ev = [];
  const add = (type, t, o = {}) => ev.push({ type, t: +t.toFixed(3), ...o });
  for (const [id, t0] of Object.entries(VO)) add('vo', t0, { id });
  for (const c of CUES) add('cue', c.t0, c);
  // Ambientes por mundo
  let cur = null;
  for (const sh of SHOTS) {
    const w = sh.amb || sh.world || 'importadora';
    if (cur && cur.w === w && Math.abs(cur.b - sh.t0) < 0.02) cur.b = sh.t1;
    else {
      if (cur) add('amb', cur.a, { w: cur.w, d: +(cur.b - cur.a).toFixed(3) });
      cur = { a: sh.t0, b: sh.t1, w };
    }
  }
  if (cur) add('amb', cur.a, { w: cur.w, d: +(cur.b - cur.a).toFixed(3) });
  for (const [tc] of WIPES) add('portalWhoosh', Math.max(0, tc - 0.16));
  for (const s of SFX_EV) add(s.type, s.t, s);
  return ev.sort((a, b) => a.t - b.t);
}

// —— Texto visible en pantalla para core/render/readcheck.mjs ——
function textsAt(t) {
  const out = [];
  for (const c of CALLOUTS) {
    if (t >= c.t0 && t < c.t1) out.push({ id: `callout_${c.t0}`, text: c.text, x0: 80, y0: 200, x1: W - 80, y1: 380 });
  }
  for (const tg of TAGS) {
    if (t >= tg.t0 && t < tg.t1) out.push({ id: `tag_${tg.t0}`, text: tg.title, x0: 40, y0: 140, x1: W - 40, y1: 300, pass: (tg.t1 - tg.t0) < 1.2 });
  }
  return out;
}

window.render = render;
window.DUR = DUR;
window.EV = buildEvents();
window.SUBS = SUBS;
window.TEXTS = textsAt;

for (const f of ['800 44px "Baloo 2"', '700 32px "Baloo 2"', '400 60px "Titan One"', '400 60px Bungee', '400 44px VT323']) {
  await document.fonts.load(f);
}
render(parseFloat(params.get('t') ?? '0.5'));
window.READY = true;
