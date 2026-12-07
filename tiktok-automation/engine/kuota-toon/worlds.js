// worlds.js — Mundos peruanos y Sci-Fi Sitcom Toon para Kuota (1 paleta única por mundo!)
// Coordenadas del escenario base: centro horizontal x=960, suelo en y=920 (se dibuja ancho extra para paneos y zoom tanto en 16:9 como en 9:16 vertical)
import { clamp, lerp, hash, vnoise, TAU, ss, eo } from '/core/lib.js';
import {
  INK, push, pop, translate, rotate, scale, shape, fillOnly, stroke,
  ell, arc, spline, rr, rect, noodle, dot, text, bands
} from './toon.js';
import { posTerminal, pacaRopa, KUOTA_PAL } from './cast.js';

const X0 = -1600, X1 = 3600;

// ———————————————————— PORTAL KUOTA (El único objeto que brilla, paleta propia cyan/azul Kuota, cero copia de portales verdes) ————————————————————
export function portal(cx, cy, r, t, { open = 1, sx = 0.78, spin = 1 } = {}) {
  if (open <= 0.001) return;
  const R = r * open;
  push();
  translate(cx, cy);
  scale(sx, 1);
  // 2 anillos planos translúcidos (nunca gradientes)
  fillOnly(ell(0, 0, R * 1.52, R * 1.44, 44), 'rgba(45,226,230,.15)', { boil: 0.6 });
  fillOnly(ell(0, 0, R * 1.26, R * 1.20, 44), 'rgba(79,124,255,.20)', { boil: 0.6 });
  // Borde irregular estilo cartoon con contorno grueso
  const rim = [], N = 22;
  for (let i = 0; i < N; i++) {
    const a = (i / N) * TAU;
    const k = 1 + 0.08 * (vnoise(i * 1.7 + t * 3.2) - 0.5) * 2 + 0.05 * Math.sin(a * 5 + t * 6);
    rim.push([Math.cos(a) * R * k, Math.sin(a) * R * k]);
  }
  shape(spline(rim), {
    fill: '#1A3BB0',
    lw: 8,
    shade: () => {
      fillOnly(ell(0, 0, R * 0.90, R * 0.90, 38), '#2de2e6', { boil: 0.3 });
      // 5 brazos espirales girando a 24 fps ("on ones")
      const arms = 5;
      for (let k = 0; k < arms; k++) {
        const pts = [], pts2 = [];
        for (let j = 0; j <= 20; j++) {
          const u = j / 20, rr_ = R * (1 - u) * 0.94;
          const a = (k / arms) * TAU + u * 3.6 + t * 2.8 * spin;
          pts.push([Math.cos(a) * rr_, Math.sin(a) * rr_]);
          const a2 = a + 0.56 * (1 - u * 0.7);
          pts2.push([Math.cos(a2) * rr_, Math.sin(a2) * rr_]);
        }
        fillOnly([...pts, ...pts2.reverse()], k % 2 ? '#aefeff' : '#2353e8', { boil: 0.4 });
      }
      fillOnly(ell(0, 0, R * 0.30, R * 0.30, 22), '#e6f9ff', { boil: 0.45 });
      fillOnly(ell(0, 0, R * 0.14, R * 0.14, 16), '#ffffff', { boil: 0.45 });
    }
  });
  // Chispas orbitando
  for (let i = 0; i < 12; i++) {
    const a = hash(i) * TAU + t * (1.6 + hash(i + 4) * 2.2);
    const d = R * (1.06 + 0.24 * ((t * 0.8 + hash(i + 9)) % 1));
    dot(Math.cos(a) * d, Math.sin(a) * d, 5 + hash(i + 2) * 4, i % 3 ? '#ffd166' : '#ffffff');
  }
  // Gotas de energía cayendo del portal
  if (open > 0.6) {
    for (let i = 0; i < 3; i++) {
      const u = (t * 0.95 + i / 3) % 1;
      const x = (-0.4 + i * 0.4) * R, y0 = R * 0.92;
      shape(spline([[x - 9, y0], [x + 9, y0], [x + 6, y0 + 18 + u * 36], [x, y0 + 28 + u * 44], [x - 6, y0 + 18 + u * 36]]), { fill: '#2de2e6', lw: 5 });
    }
  }
  pop();
}

// ———————————————————— MUNDO CASA: IMPORTADORA GAMARRA ————————————————————
// Paleta: pared mostaza #e0a82e, pacas crudo #e9dcc0 y azul jean #3e5a8a, mostrador madera #8a5a3a
export function importadora(t, { warm = false, drip = -1, posState = 'idle', posLabel = '', posCard = 0, showCounter = true, showSign = true } = {}) {
  // Paredes y techo extendidos (para 9:16 vertical)
  const wallCol = warm ? '#ebb83d' : '#e0a82e';
  const wallStripe = warm ? '#d8a129' : '#cc9420';
  const ceilingCol = warm ? '#c79222' : '#b8831a';
  fillOnly(rect(X0, -1600, X1 - X0, 2600), wallCol, { boil: 0 });
  for (let x = -1400; x < 3400; x += 240) stroke([[x, -1400], [x, 860]], 4, { line: wallStripe });
  fillOnly(rect(X0, -1600, X1 - X0, 1540), ceilingCol, { boil: 0 });

  // Rayos de sol cálidos para "3 MESES DESPUÉS"
  if (warm) {
    fillOnly([[1320, -400], [1860, -400], [1160, 1200], [640, 1200]], 'rgba(255,244,185,.24)', { boil: 0 });
    fillOnly([[420, -400], [720, -400], [220, 1200], [-60, 1200]], 'rgba(255,244,185,.16)', { boil: 0 });
  }

  // Tubo fluorescente colgante arriba (zumbido + gota en el silencio!)
  stroke([[780, -400], [780, 48]], 5);
  stroke([[1140, -400], [1140, 48]], 5);
  shape(rr(700, 44, 520, 42, 10), { fill: warm ? '#fff9d6' : '#eef6f0', lw: 6 });

  // Gota cayendo del techo (plano 18: silencio incómodo!)
  if (drip >= 0) {
    const du = drip % 1;
    const dy = lerp(92, 860, du * du);
    shape(spline([[960, dy - 18], [970, dy], [960, dy + 12], [950, dy]]), { fill: '#a9e6ff', lw: 5 });
  }

  // Letrero "IMPORT. GAMARRA"
  if (showSign) {
    shape(rr(620, 146, 680, 128, 14), {
      fill: '#23314f',
      lw: 8,
      shade: () => fillOnly(rr(632, 158, 656, 104, 8), '#2e4166', { boil: 0.3 })
    });
    text('IMPORT. GAMARRA', 960, 212, { font: '400 62px Bungee', fill: '#ffe066', outlineW: 9 });
  }

  // Estantes con pilas de pacas crudo (#e9dcc0) y azul jean (#3e5a8a) al fondo
  for (const sx of [160, 1520]) {
    shape(rr(sx - 180, 320, 360, 540, 8), { fill: '#754b30', lw: 7 });
    for (const sy of [490, 670]) shape(rect(sx - 184, sy, 368, 22), { fill: '#996441', lw: 6 });
    pacaRopa(sx - 70, 424, 0.56);
    pacaRopa(sx + 76, 424, 0.56);
    pacaRopa(sx - 64, 604, 0.58);
    pacaRopa(sx + 76, 604, 0.56);
  }

  // Piso de galería comercial (extendido hacia abajo para 9:16!)
  shape(rect(X0, 860, X1 - X0, 1600), {
    fill: warm ? '#9e8d76' : '#857766',
    lw: 7,
    shade: () => {
      for (let k = 0; k < 7; k++) {
        const y = 920 + k * 90 + k * k * 14;
        stroke([[X0, y], [X1, y]], 4, { line: warm ? '#8a7a64' : '#706354' });
      }
    }
  });
  // Zócalo
  shape(rect(X0, 828, X1 - X0, 34), { fill: '#5e3c26', lw: 6 });

  // Mostrador de madera (#8a5a3a) + POS brillante
  if (showCounter) {
    shape(rr(260, 628, 1400, 268, 12), {
      fill: '#8a5a3a',
      lw: 8,
      shade: () => {
        fillOnly(rect(260, 628, 1400, 34), '#a8714c', { boil: 0.3 });
        for (let x = 360; x < 1600; x += 180) stroke([[x, 668], [x, 896]], 4, { line: '#6b4329' });
      }
    });
    // POS sobre el mostrador (centro-derecha)
    if (posState !== 'none') {
      posTerminal(1060, 616, 0.72, { state: posState, label: posLabel, card: posCard, glow: posState !== 'idle' ? 1 : 0, t });
    }
  }
}

// ———————————————————— FLASHBACK "DESCUENTAZO.exe" (Sepia #c9a26b y marrón #5a3a2a) ————————————————————
export function flashbackSepia(t, { banner = 'DESCUENTAZO' } = {}) {
  bands(['#b58b54', '#c9a26b', '#d9b580', '#e3c494'], -1200, 860);
  // Rayos radiales retro de oferta en sepia
  push();
  translate(960, 420);
  rotate(t * 0.18);
  for (let i = 0; i < 12; i++) {
    const a0 = (i / 12) * TAU, a1 = a0 + 0.14;
    fillOnly([[0, 0], [Math.cos(a0) * 1800, Math.sin(a0) * 1800], [Math.cos(a1) * 1800, Math.sin(a1) * 1800]], 'rgba(90,58,42,.14)', { boil: 0 });
  }
  pop();
  // Carteles de oferta retro colgando
  for (const [bx, by, txt] of [[420, 210, '2x1 HOY'], [1480, 240, 'LIQUIDACIÓN']]) {
    push();
    translate(bx, by);
    rotate(Math.sin(t * 3 + bx) * 0.05);
    shape(rr(-150, -52, 300, 104, 14), { fill: '#5a3a2a', lw: 7 });
    text(txt, 0, 4, { font: '400 44px Bungee', fill: '#f7e5c3' });
    pop();
  }
  // Piso sepia
  shape(rect(X0, 860, X1 - X0, 1600), {
    fill: '#5a3a2a',
    lw: 7,
    shade: () => {
      for (let k = 0; k < 6; k++) stroke([[X0, 930 + k * 110], [X1, 930 + k * 110]], 4, { line: '#472c1f' });
    }
  });
}

// ———————————————————— RÁFAGA DE COMPRAS (5 mundos, 1 paleta vibrante distinta por plano!) ————————————————————
const RAFAGA_PALS = [
  { sky: ['#ff4f9a', '#ff70b0', '#ff94c4'], floor: '#b8f03c', accent: '#52e0e0', name: 'LENTES 3D' },
  { sky: ['#ff7a2f', '#ff944d', '#ffb06b'], floor: '#2b9c98', accent: '#fff2b2', name: 'PARAGUAS' },
  { sky: ['#5f2ca8', '#7a42c4', '#945ce0'], floor: '#ffd166', accent: '#ff70a6', name: 'GORROS' },
  { sky: ['#d62839', '#e63e4f', '#f25c6b'], floor: '#6fffe9', accent: '#ffe066', name: 'MANIQUÍ' },
  { sky: ['#0096c7', '#00b4d8', '#48cae4'], floor: '#ff6b6b', accent: '#ffd60a', name: 'PATO' },
];

export function rafagaWorld(idx, t) {
  const p = RAFAGA_PALS[idx % RAFAGA_PALS.length];
  bands(p.sky, -1200, 860);
  // Formas geométricas pop flotando para distinguir cada micro-mundo al instante
  for (let i = 0; i < 8; i++) {
    const x = -100 + i * 310 + Math.sin(t * 4 + i) * 18;
    const y = 140 + hash(i + idx * 17) * 520;
    const r = 34 + hash(i * 3 + idx) * 34;
    if (i % 2 === 0) shape(ell(x, y, r, r, 18), { fill: p.accent, lw: 6 });
    else shape(rr(x - r, y - r, r * 2, r * 2, 10), { fill: p.accent, lw: 6 });
  }
  shape(rect(X0, 860, X1 - X0, 1600), { fill: p.floor, lw: 8 });
}

// ———————————————————— MUNDO DE LA CALCULADORA (Verde billete #2f8f5a + Crema #f1dfb5) ————————————————————
export function mundoCalculadora(t, { showBar = false, barCut = 0, fallingNums = [], barConfig = null } = {}) {
  bands(['#1c5e3a', '#247548', '#2f8f5a', '#3da66b'], -1400, 860);

  // Símbolos de S/ flotando en el cielo billete
  for (let i = 0; i < 9; i++) {
    const x = 140 + i * 220;
    const y = 140 + ((i * 137 + t * 40) % 520);
    text('S/', x, y, { font: '400 72px Bungee', fill: 'rgba(241,223,181,.22)' });
  }

  // Plataforma de CALCULADORA GIGANTE en el suelo (donde se para Pepe!)
  shape(rect(X0, 860, X1 - X0, 1600), { fill: '#17472c', lw: 8 });
  shape(rr(340, 740, 1240, 340, 26), {
    fill: '#f1dfb5',
    lw: 9,
    shade: () => fillOnly(rect(340, 990, 1240, 120), '#d6c18f', { boil: 0.3 })
  });
  // Teclas gigantes sobre la calculadora
  const keys = ['7', '8', '9', '×', '4', '5', '6', '−', '1', '2', '3', '='];
  for (let r = 0; r < 3; r++) {
    for (let c = 0; c < 4; c++) {
      const kx = 410 + c * 280, ky = 780 + r * 86;
      const isOp = c === 3;
      shape(rr(kx, ky, 236, 68, 14), { fill: isOp ? '#f2541b' : '#263849', lw: 6 });
      text(keys[r * 4 + c], kx + 118, ky + 36, { font: '400 44px Bungee', fill: '#fff8e8' });
    }
  }

  // Gráfico animado de barra (por defecto S/7,000 → S/5,600 tachado → S/1,400, personalizable vía barConfig!)
  if (showBar) {
    const bc = {
      title: 'VENTA SEMANAL: S/ 7,000',
      leftLabel: 'REPOSICIÓN: S/ 5,600',
      leftFrac: 0.80,
      rightShort: 'S/1,400',
      rightLabel: 'GANANCIA REAL: S/ 1,400',
      ...(barConfig || {}),
    };
    push();
    translate(960, 355);
    // Tarjeta contenedora
    shape(rr(-440, -175, 880, 350, 24), { fill: '#f1dfb5', lw: 9, shade: () => fillOnly(rect(340, -180, 110, 360), '#deca9b', { boil: 0.3 }) });
    text(bc.title, 0, -124, { font: '400 42px Bungee', fill: INK });
    // Barra dividida (parte izquierda tachable + parte derecha dorada)
    const bx = -380, by = -58, bw = 760, bh = 128;
    const costW = bw * bc.leftFrac, profW = bw * (1 - bc.leftFrac);
    shape(rr(bx, by, costW, bh, 14), { fill: barCut > 0.2 ? '#7a8a80' : '#e63946', lw: 7 });
    text(bc.leftLabel, bx + costW / 2, by + bh / 2 + 2, { font: '800 34px "Baloo 2"', fill: '#ffffff', outlineW: 6 });
    if (barCut > 0) {
      const u = clamp(barCut);
      stroke([[bx + 20, by + 16], [lerp(bx + 20, bx + costW - 20, u), lerp(by + 16, by + bh - 16, u)]], 14, { line: '#ff2a44' });
      stroke([[bx + costW - 20, by + 16], [lerp(bx + costW - 20, bx + 20, u), lerp(by + 16, by + bh - 16, u)]], 14, { line: '#ff2a44' });
    }
    const glowU = clamp((barCut - 0.3) / 0.7);
    if (glowU > 0) {
      fillOnly(ell(bx + costW + profW / 2, by + bh / 2, 120 * glowU, 110 * glowU, 24), 'rgba(255,214,10,.42)', { boil: 0.5 });
    }
    shape(rr(bx + costW + 6, by, profW - 6, bh, 14), { fill: '#f5c542', lw: 7 });
    text(bc.rightShort, bx + costW + profW / 2 + 2, by + bh / 2 + 2, { font: '800 30px "Baloo 2"', fill: INK });
    text(bc.rightLabel, 0, 118, { font: '400 40px Bungee', fill: '#1f9a52', outlineW: 7, outlineCol: INK });
    pop();
  }

  // Números gigantes cayendo del cielo con puñetazos de Rocki (Plano 21!)
  for (const fn of fallingNums) {
    if (fn.u <= 0) continue;
    const y = lerp(-120, fn.y, eo(clamp(fn.u)));
    push();
    translate(fn.x, y);
    rotate(fn.rot || 0);
    shape(rr(-220, -56, 440, 112, 18), { fill: fn.bg || '#f2541b', lw: 8 });
    text(fn.text, 0, 4, { font: '400 50px Bungee', fill: '#ffffff', outlineW: 8 });
    pop();
  }
}

// ———————————————————— CALLE GAMARRA + CAMIONETA (Remate final!) ————————————————————
export function calleGamarra(t, { truckX = 1100 } = {}) {
  bands(['#38a3f1', '#64bdf7', '#9ed9fc', '#d1eeff'], -1400, 740);
  // Sol alegre de Lima
  shape(ell(1560, 120, 96, 96, 30), { fill: '#ffe066', lw: 7 });
  // Galerías de Gamarra al fondo
  const blds = [
    [-300, 380, 520, '#f4a261', 'GALERÍA SOL'],
    [120, 420, 620, '#e9c46a', 'IMPORT. GAMARRA'],
    [580, 380, 540, '#8ecae6', 'TEXTIL PERÚ'],
    [1000, 440, 600, '#f4d35e', 'MAYORISTA'],
    [1480, 420, 560, '#a8dadc', 'MODA SUR'],
  ];
  for (const [bx, bw, bh, col, nm] of blds) {
    shape(rect(bx, 740 - bh, bw, bh), {
      fill: col,
      lw: 7,
      shade: () => {
        for (let r = 0; r < 3; r++) {
          for (let c = 0; c < 3; c++) fillOnly(rr(bx + 36 + c * 110, 740 - bh + 90 + r * 110, 76, 66, 6), '#2a3a54', { boil: 0.25 });
        }
      }
    });
    shape(rr(bx + 26, 740 - bh + 18, bw - 52, 54, 8), { fill: '#23314f', lw: 5 });
    text(nm, bx + bw / 2, 740 - bh + 46, { font: '400 28px Bungee', fill: '#ffe066' });
  }
  // Vereda + pista
  shape(rect(X0, 740, X1 - X0, 170), { fill: '#d6cfc2', lw: 7 });
  shape(rect(X0, 910, X1 - X0, 1600), { fill: '#454a57', lw: 7 });
  for (let x = -1200; x < 3400; x += 280) {
    fillOnly(rr(x, 1020, 150, 26, 4), '#ffd166', { boil: 0.2 });
  }

  // Camioneta cargada de pacas (dibujada en truckX)
  if (truckX !== null) {
    const bounce = Math.abs(Math.sin(t * 22)) * 6;
    push();
    translate(truckX, 940 - bounce);
    // Tolva con pacas apiladas
    pacaRopa(-140, -172, 0.72);
    pacaRopa(-280, -172, 0.72);
    pacaRopa(-205, -264, 0.72);
    // Chasis camioneta azul Kuota (#1A3BB0)
    shape(spline([[-370, -140], [18, -140], [32, -252], [190, -252], [250, -146], [330, -134], [338, -50], [-370, -50]]), {
      fill: KUOTA_PAL.persian,
      lw: 8,
      shade: () => {
        fillOnly(rect(-380, -90, 730, 48), KUOTA_PAL.prussian, { boil: 0.3 });
      }
    });
    // Ventana cabina
    shape(spline([[56, -230], [176, -230], [220, -154], [56, -154]]), { fill: '#d4f1ff', lw: 6 });
    // Logo KUOTA en la puerta
    text('KUOTA', -160, -96, { font: '400 34px Bungee', fill: '#ffe066', outlineW: 6 });
    // Ruedas girando
    for (const wx of [-220, 190]) {
      shape(ell(wx, -40, 62, 62, 26), { fill: '#22242e', lw: 8 });
      shape(ell(wx, -40, 26, 26, 16), { fill: '#d8dce6', lw: 5 });
    }
    pop();
  }
}

// ———————————————————— BODEGA PERUANA (Mundo completo para episodios de bodega / cobros QR!) ————————————————————
export function bodega(t, { warm = false, drip = -1, posState = 'none', posLabel = '', posCard = 0, showCounter = true, showSign = true, showQr = false } = {}) {
  const wallCol = warm ? '#f7dfa8' : '#e8cda0';
  const stripeCol = warm ? '#e8ca89' : '#d6b785';
  fillOnly(rect(X0, -1600, X1 - X0, 2600), wallCol, { boil: 0 });
  for (let x = -1400; x < 3400; x += 220) stroke([[x, -1400], [x, 860]], 4, { line: stripeCol });
  fillOnly(rect(X0, -1600, X1 - X0, 1540), warm ? '#d8b46d' : '#c9a66b', { boil: 0 });

  if (warm) {
    fillOnly([[1320, -400], [1860, -400], [1160, 1200], [640, 1200]], 'rgba(255,248,200,.26)', { boil: 0 });
    fillOnly([[420, -400], [720, -400], [220, 1200], [-60, 1200]], 'rgba(255,248,200,.16)', { boil: 0 });
  }

  // Tubo fluorescente + gota en silencio
  stroke([[780, -400], [780, 48]], 5);
  stroke([[1140, -400], [1140, 48]], 5);
  shape(rr(700, 44, 520, 42, 10), { fill: warm ? '#fffbe0' : '#eef6f0', lw: 6 });
  if (drip >= 0) {
    const du = drip % 1;
    const dy = lerp(92, 860, du * du);
    shape(spline([[960, dy - 18], [970, dy], [960, dy + 12], [950, dy]]), { fill: '#a9e6ff', lw: 5 });
  }

  if (showSign) {
    shape(rr(560, 130, 800, 122, 14), { fill: '#d62839', lw: 8, shade: () => fillOnly(rr(572, 142, 776, 98, 8), '#e63946', { boil: 0.25 }) });
    text('BODEGA DON PEPE', 960, 194, { font: '400 56px Bungee', fill: '#fff8e1', outlineW: 8 });
  }

  // Estantes con productos coloridos peruanos
  for (const sy of [340, 500]) {
    shape(rr(140, sy, 1640, 24, 5), { fill: '#7f4f24', lw: 6 });
    for (let x = 220; x < 1700; x += 130) {
      const cols = ['#e63946', '#457b9d', '#ffb703', '#2a9d8f', '#8338ec'];
      shape(rr(x, sy - 76, 68, 76, 8), { fill: cols[Math.floor(x / 130) % cols.length], lw: 5 });
    }
  }
  shape(rect(X0, 860, X1 - X0, 1600), { fill: warm ? '#b89f82' : '#a38970', lw: 7 });
  shape(rect(X0, 828, X1 - X0, 34), { fill: '#6b4226', lw: 6 });

  if (showCounter) {
    shape(rr(260, 628, 1400, 268, 12), {
      fill: '#b07d4f',
      lw: 8,
      shade: () => fillOnly(rect(260, 628, 1400, 34), '#c99362', { boil: 0.3 })
    });
    if (showQr) {
      // Parante de QR Kuota sobre el mostrador!
      shape(rr(990, 494, 148, 136, 12), { fill: KUOTA_PAL.persian, lw: 6 });
      text('KUOTA QR', 1064, 520, { font: '400 20px Bungee', fill: '#ffe066' });
      shape(rr(1018, 536, 92, 78, 8), { fill: '#ffffff', lw: 4 });
      for (let r = 0; r < 4; r++) {
        for (let c = 0; c < 4; c++) {
          if ((r + c) % 2 === 0 || (r === 0 && c === 0)) fillOnly(rect(1030 + c * 18, 546 + r * 15, 13, 12), INK, { boil: 0 });
        }
      }
    } else if (posState !== 'none') {
      posTerminal(1060, 616, 0.72, { state: posState, label: posLabel, card: posCard, glow: posState !== 'idle' ? 1 : 0, t });
    }
  }
}

// ———————————————————— MUNDO SOSPECHOSAMENTE NORMAL (Beige #f1e3c6 — chiste de estilo) ————————————————————
export function mundoNormal(t) {
  fillOnly(rect(X0, -1400, X1 - X0, 2400), '#f1e3c6', { boil: 0 });
  for (let x = -1200; x < 3400; x += 140) stroke([[x, -1200], [x, 860]], 3, { line: '#e3d1ac' });
  shape(rr(680, 220, 560, 200, 10), { fill: '#4a4a4a', lw: 7 });
  text('ORDEN TOTAL', 960, 286, { font: '400 50px Bungee', fill: '#f1e3c6' });
  text('PRESUPUESTO AL DÍA', 960, 356, { font: '400 40px VT323', fill: '#f1e3c6' });
  shape(rect(X0, 860, X1 - X0, 1600), { fill: '#b08a62', lw: 7 });
}
