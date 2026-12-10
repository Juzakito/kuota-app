// cast.js — Elenco original de Kuota (Pepe, Carla, Rocki el gallito de las rocas) + Extras peruanos + Props
// 100% original (cero copias de personajes existentes). Coordenadas locales: pies en (0, 0), eje Y hacia abajo.
import { clamp, lerp, hash, TAU } from '/core/lib.js';
import {
  INK, push, pop, translate, rotate, scale, shape, fillOnly, stroke,
  ell, arc, spline, rr, rect, noodle, quad, dot, text
} from './toon.js';

export const KUOTA_PAL = {
  // Marca Kuota (de docs/DESIGN.md + kuota-guion-video)
  persian: '#1A3BB0',
  prussian: '#0B2545',
  lavender: '#E6EDFD',
  // Pepe (verde #1f9a52 + cadena de oro)
  pSkin: '#d9a47c', pSkinS: '#ba835c', pHair: '#231c29', pHairH: '#3d3247',
  pGreen: '#1f9a52', pGreenS: '#146b38', pTee: '#f4efe2',
  pGold: '#f5c542', pGoldS: '#c9931c', pPants: '#2f3b52', pPantsS: '#1f2838',
  pShoe: '#f5f2eb', pShoeS: '#c8c1b4',
  // Carla (rosa #ff6f91 + libreta Kuota + celular)
  cSkin: '#d49a73', cSkinS: '#b37b56', cHair: '#241826', cBand: '#ffd166',
  cPink: '#ff6f91', cPinkS: '#d14569', cTop: '#fff9f2', cPants: '#2d3142', cPantsS: '#1d202e',
  // Rocki (gallito de las rocas, naranja #f2541b + alas negras + pico dorado)
  rOrange: '#f2541b', rOrangeS: '#c23608', rOrangeH: '#ff7d4d',
  rBlack: '#221c2a', rBlackH: '#3a3247', rWingGray: '#d8dce6',
  rBeak: '#ffbe2e', rBeakS: '#d69310',
  // Extras (fuera de verde/rosa/naranja)
  exTeal: '#3b5998', exTealS: '#294073',
  exBurg: '#6b2d5c', exBurgS: '#4a1d3f',
  exSky: '#4ea8de', exSkyS: '#347fae',
  // Compartidos
  white: '#ffffff', mouthIn: '#4a1a2a', tongue: '#e8637a',
};

// —— partes faciales compartidas ——
export function eye(cx, cy, rx, ry, { lid = 0, look = [0, 0], pupil = 4.5, skin = KUOTA_PAL.pSkin, closed = false, lw = 6, jitter = 0, lower = 0, pupilScale = 1 } = {}) {
  if (closed) {
    stroke(arc(cx, cy + ry * 0.15, rx * 0.82, ry * 0.45, Math.PI * 0.1, Math.PI * 0.9, 14), lw);
    return;
  }
  const E = ell(cx, cy, rx, ry, 34);
  shape(E, {
    fill: KUOTA_PAL.white,
    lw,
    shade: () => {
      const px = cx + look[0] * rx * 0.52 + jitter;
      const py = cy + look[1] * ry * 0.46;
      dot(px, py, Math.max(2.0, pupil * pupilScale));
      if (lid > 0) {
        const yl = cy - ry + lid * 2 * ry;
        fillOnly([[cx - rx * 1.35, cy - ry * 1.4], [cx + rx * 1.35, cy - ry * 1.4], [cx + rx * 1.35, yl], [cx - rx * 1.35, yl + ry * 0.08]], skin, { boil: 0.45 });
        stroke([[cx - rx * 1.25, yl + ry * 0.08], [cx + rx * 1.25, yl]], lw);
      }
      if (lower > 0) {
        const yb = cy + ry - lower * 2 * ry;
        fillOnly([[cx - rx * 1.35, yb], [cx + rx * 1.35, yb], [cx + rx * 1.35, cy + ry * 1.4], [cx - rx * 1.35, cy + ry * 1.4]], skin, { boil: 0.45 });
        stroke([[cx - rx * 1.25, yb], [cx + rx * 1.25, yb]], lw * 0.8);
      }
    }
  });
}

export function mouth(cx, cy, mw, { o = 0, w = 1, sm = 0, skew = 0, lw = 6, teeth = true, tongue = true } = {}) {
  const hw = (mw * w) / 2, k = mw * 0.22;
  const lc = [cx - hw, cy - sm * k + skew * k];
  const rc = [cx + hw, cy - sm * k - skew * k];
  if (o < 0.07) {
    stroke(quad(lc, [cx, cy + sm * k * 1.2], rc, 12), lw);
    stroke([[lc[0] - 4, lc[1] - 4 * Math.sign(sm || 1)], [lc[0] + 3, lc[1] + 3]], lw * 0.65);
    return;
  }
  const h = o * mw * 0.65;
  const up = quad(lc, [cx, cy - h * 0.22 + sm * k * 0.4], rc, 12);
  const dn = quad(rc, [cx, cy + h + sm * k * 0.6], lc, 14);
  shape([...up, ...dn], {
    fill: KUOTA_PAL.mouthIn,
    lw,
    shade: () => {
      if (teeth && o > 0.2) {
        fillOnly(rect(cx - hw * 1.2, cy - h, hw * 2.4, h * 0.34 + 6), KUOTA_PAL.white, { boil: 0.3 });
      }
      if (tongue) {
        fillOnly(ell(cx + hw * 0.12, cy + h * 0.92, hw * 0.58, h * 0.44, 18), KUOTA_PAL.tongue, { boil: 0.3 });
      }
    }
  });
}

export function hand(x, y, ang, r = 19, col = KUOTA_PAL.pSkin, { fist = false, lw = 6 } = {}) {
  push();
  translate(x, y);
  rotate(ang);
  const pts = fist
    ? spline([[-r * 0.6, -r * 0.8], [r * 0.7, -r * 0.9], [r * 1.1, -r * 0.1], [r * 0.8, r * 0.8], [-r * 0.5, r * 0.9], [-r * 0.9, 0]])
    : spline([[-r * 0.5, -r * 0.85], [r * 0.5, -r * 1.05], [r * 1.35, -r * 0.72], [r * 1.05, -r * 0.28], [r * 1.48, -r * 0.08], [1.08 * r, r * 0.3], [r * 1.32, r * 0.68], [r * 0.6, r * 0.92], [-r * 0.6, r * 0.8], [-r * 0.95, 0]]);
  shape(pts, { fill: col, lw });
  stroke([[r * 0.2, -r * 0.15], [r * 0.72, -r * 0.42]], lw * 0.6);
  pop();
}

export function sweatDrop(x, y, s = 1) {
  shape(spline([[x, y - 16 * s], [x + 9 * s, y + 4 * s], [x, y + 12 * s], [x - 9 * s, y + 4 * s]]), { fill: '#bfe9ff', lw: 5 });
}

// —— PROPS DE NEGOCIO PERUANO & COMEDIA ——
export function posTerminal(x, y, s = 1, { state = 'idle', label = '', glow = 0, card = 0, t = 0 } = {}) {
  push();
  translate(x, y);
  scale(s);
  // Brillo plano (solo el dispositivo brilla en todo el estilo!)
  if (glow > 0 || state === 'red' || state === 'green' || state === 'portal') {
    const gcol = state === 'red' ? 'rgba(255,59,78,.26)' : state === 'green' ? 'rgba(47,224,110,.26)' : 'rgba(45,226,230,.32)';
    const gcol2 = state === 'red' ? 'rgba(255,59,78,.14)' : state === 'green' ? 'rgba(47,224,110,.14)' : 'rgba(45,226,230,.16)';
    const pul = 1 + Math.sin(t * 9) * 0.05;
    fillOnly(ell(0, -105, 130 * pul, 120 * pul, 36), gcol2, { boil: 0.4 });
    fillOnly(ell(0, -105, 96 * pul, 90 * pul, 32), gcol, { boil: 0.4 });
  }
  // Papel de voucher saliendo arriba
  shape(rr(-44, -222, 88, 56, 4), { fill: '#fffaf0', lw: 6 });
  for (let i = 0; i < 3; i++) stroke([[-28, -206 + i * 12], [28, -206 + i * 12]], 3, { line: '#b5ada0' });
  // Cuerpo del POS
  shape(rr(-78, -186, 156, 218, 22), {
    fill: '#3c4354',
    lw: 8,
    shade: () => fillOnly(rect(34, -195, 60, 240), '#282d3b', { boil: 0.3 })
  });
  // Pantalla emisiva
  const scrFill = state === 'red' ? '#ff334b' : state === 'green' ? '#24d968' : state === 'portal' ? '#2de2e6' : '#1b2c38';
  shape(rr(-58, -162, 116, 86, 10), {
    fill: scrFill,
    lw: 6,
    shade: () => {
      fillOnly(rr(-54, -158, 108, 18, 4), 'rgba(255,255,255,.22)', { boil: 0 });
    }
  });
  const scrTxt = label || (state === 'red' ? 'RECHAZADA' : state === 'green' ? 'APROBADA' : state === 'portal' ? 'PORTAL!' : 'S/ ---');
  text(scrTxt, 0, -118, { font: '400 28px VT323', fill: state === 'portal' ? INK : '#ffffff', outlineW: state === 'portal' ? 0 : 4 });
  // Teclado 3x4
  const cols = ['#cfd6e3', '#cfd6e3', '#cfd6e3'];
  for (let r = 0; r < 3; r++) {
    for (let c = 0; c < 3; c++) {
      shape(rr(-50 + c * 36, -60 + r * 26, 28, 19, 4), { fill: cols[c], lw: 4 });
    }
  }
  // Botones rojo / amarillo / verde
  shape(rr(-50, 16, 28, 18, 4), { fill: '#e63946', lw: 4 });
  shape(rr(-14, 16, 28, 18, 4), { fill: '#ffb703', lw: 4 });
  shape(rr(22, 16, 28, 18, 4), { fill: '#2a9d5c', lw: 4 });
  // Tarjeta pasando (si card > 0)
  if (card > 0) {
    const cx = lerp(110, 42, clamp(card));
    const cy = lerp(-170, -110, clamp(card));
    push();
    translate(cx, cy);
    rotate(-0.22);
    shape(rr(-52, -32, 104, 64, 8), { fill: '#1A3BB0', lw: 6, shade: () => fillOnly(rect(-56, -14, 112, 14), '#0B2545', { boil: 0.2 }) });
    shape(rr(-38, 6, 22, 16, 3), { fill: '#f5c542', lw: 4 });
    text('S/1.00', 18, 14, { font: '800 16px "Baloo 2"', fill: '#ffffff' });
    pop();
  }
  pop();
}

export function pacaRopa(x, y, s = 1, { rot = 0, explode = 0, t = 0 } = {}) {
  push();
  translate(x, y);
  rotate(rot);
  scale(s);
  if (explode > 0.05) {
    // Explosión cómica de ropa (jeans, polos, etiquetas volando!)
    const u = clamp(explode);
    for (let i = 0; i < 8; i++) {
      const a = (i / 8) * TAU + 0.3;
      const dist = 40 + u * (190 + hash(i + 5) * 140);
      const px = Math.cos(a) * dist;
      const py = Math.sin(a) * dist - u * 80 + u * u * 110;
      push();
      translate(px, py);
      rotate(a + u * 5 * (i % 2 ? 1 : -1));
      const c = ['#3e5a8a', '#e9dcc0', '#d9534f', '#f4d35e', '#457b9d'][i % 5];
      if (i % 2 === 0) {
        // Jean volando
        shape(spline([[-28, -32], [28, -32], [32, 34], [6, 34], [0, -4], [-6, 34], [-32, 34]]), { fill: c, lw: 6 });
      } else {
        // Polo volando
        shape(spline([[-22, -26], [22, -26], [42, -6], [28, 10], [20, 4], [20, 30], [-20, 30], [-20, 4], [-28, 10], [-42, -6]]), { fill: c, lw: 6 });
      }
      pop();
    }
    if (u < 0.45) {
      fillOnly(ell(0, 0, 140 * u * 2.2, 120 * u * 2.2, 24), 'rgba(255,244,200,.7)', { boil: 0.8 });
    }
    pop();
    return;
  }
  // Paca amarrada con soga (crudo + azul jean)
  shape(rr(-105, -72, 210, 144, 28), {
    fill: '#e9dcc0',
    lw: 7,
    shade: () => {
      fillOnly(rect(-110, -24, 220, 48), '#3e5a8a', { boil: 0.4 });
      fillOnly(rect(42, -80, 75, 165), 'rgba(30,20,10,.18)', { boil: 0.3 });
    }
  });
  // Sogas de amarre
  stroke([[-48, -74], [-48, 74]], 8, { line: '#b58443' });
  stroke([[48, -74], [48, 74]], 8, { line: '#b58443' });
  stroke([[-106, 0], [106, 0]], 7, { line: '#b58443' });
  // Etiqueta colgante
  shape(rr(-26, -18, 52, 36, 5), { fill: '#fff8e1', lw: 5 });
  text('PACA', 0, 2, { font: '800 17px "Baloo 2"', fill: INK });
  pop();
}

export function absurdProp(kind, x, y, s = 1, t = 0) {
  push();
  translate(x, y);
  scale(s);
  if (kind === 'lentes3d') {
    shape(rr(-90, -34, 180, 68, 10), { fill: '#f7f5f0', lw: 7 });
    shape(rr(-76, -22, 66, 44, 6), { fill: '#ff3855', lw: 5 });
    shape(rr(10, -22, 66, 44, 6), { fill: '#22d3ee', lw: 5 });
    text('3D', 0, -48, { font: '400 32px Bungee', fill: '#ffe066', outlineW: 6 });
  } else if (kind === 'paraguas') {
    stroke([[0, -10], [0, 130]], 8);
    stroke(arc(18, 130, 18, 18, 0, Math.PI, 10), 8);
    const dome = [[-130, 0], ...arc(0, 0, 130, 95, Math.PI, TAU, 22), [130, 0]];
    shape(dome, {
      fill: '#ffbe0b',
      lw: 7,
      shade: () => fillOnly([[0, -96], [-48, 4], [48, 4]], '#fb5607', { boil: 0.3 })
    });
  } else if (kind === 'gorros') {
    for (let i = 0; i < 3; i++) {
      push();
      translate(0, -i * 58);
      const col = ['#8338ec', '#ff006e', '#3a86ff'][i];
      shape([...arc(0, 0, 68, 56, Math.PI, TAU, 20), [68, 22], [-68, 22]], { fill: col, lw: 6 });
      shape(rr(-74, 0, 148, 26, 8), { fill: '#ffd166', lw: 6 });
      shape(ell(0, -64, 20, 20, 16), { fill: '#ffffff', lw: 5 });
      pop();
    }
  } else if (kind === 'maniqui') {
    stroke([[0, 60], [0, 160]], 8);
    stroke([[-50, 160], [50, 160]], 8);
    shape(spline([[-54, -80], [54, -80], [42, 60], [-42, 60]]), { fill: '#f2e9e4', lw: 7 });
    shape(ell(0, -135, 38, 46, 24), { fill: '#f2e9e4', lw: 7 });
    // Cara pintada graciosa
    dot(-12, -142, 4); dot(12, -142, 4);
    stroke(arc(0, -124, 14, 8, 0.1 * Math.PI, 0.9 * Math.PI, 8), 4);
  } else if (kind === 'pato') {
    const bob = Math.sin(t * 10) * 6;
    translate(0, bob);
    shape(ell(0, 20, 95, 58, 30), { fill: '#ffd60a', lw: 7, shade: () => fillOnly(ell(32, 34, 60, 38, 20), '#f4b400', { boil: 0.3 }) });
    shape(ell(-55, -45, 48, 44, 24), { fill: '#ffd60a', lw: 7 });
    shape(spline([[-95, -45], [-138, -36], [-95, -24]]), { fill: '#fb5607', lw: 6 });
    eye(-68, -56, 14, 14, { pupil: 4, skin: '#ffd60a', lw: 5 });
  } else if (kind === 'jeans_tower') {
    for (let i = 0; i < 6; i++) {
      shape(rr(-92 + (i % 2) * 8, -i * 34 - 30, 184, 34, 8), {
        fill: i % 2 ? '#3e5a8a' : '#2d4570',
        lw: 6,
        shade: () => fillOnly(rect(30, -i * 34 - 30, 70, 34), 'rgba(0,0,0,.18)', { boil: 0.2 })
      });
    }
  } else if (kind === 'casacas_tower') {
    for (let i = 0; i < 4; i++) {
      shape(rr(-104 + (i % 2) * 6, -i * 46 - 44, 208, 46, 14), {
        fill: i % 2 ? '#8c3b3b' : '#5e4338',
        lw: 6,
        shade: () => fillOnly(rect(-110, -i * 46 - 24, 220, 10), '#d9c4a9', { boil: 0.2 })
      });
    }
  } else if (kind === 'cuaderno_fiado') {
    const wob = Math.sin(t * 7) * 0.04;
    rotate(wob);
    // Hojas rotas y papelitos pegados saliendo por los bordes
    shape(rr(-86, -126, 74, 48, 6), { fill: '#ffe066', lw: 5 });
    shape(rr(56, -90, 68, 52, 6), { fill: '#ff8fab', lw: 5 });
    shape(rr(48, 42, 74, 48, 6), { fill: '#a9def9', lw: 5 });
    // Portada cuaderno viejo rojo ladrillo
    shape(rr(-96, -112, 192, 234, 14), {
      fill: '#b5343c',
      lw: 8,
      shade: () => fillOnly(rect(52, -112, 46, 234), '#8a2229', { boil: 0.3 })
    });
    // Espiral metálica a la izquierda
    for (let i = 0; i < 6; i++) {
      shape(ell(-96, -86 + i * 36, 14, 9, 12), { fill: '#cbd5e1', lw: 5 });
    }
    // Etiqueta blanca arrugada
    shape(rr(-66, -78, 138, 124, 10), { fill: '#fff8e1', lw: 6 });
    text('FIADOS', 3, -44, { font: '400 32px Bungee', fill: '#d62839' });
    text('S/ 3,500', 3, 8, { font: '800 30px "Baloo 2"', fill: INK });
    text('12 DEUDORES', 3, 36, { font: '800 16px "Baloo 2"', fill: '#5a3a2a' });
  } else if (kind === 'excuse_clock') {
    const wob = Math.sin(t * 14) * 0.1;
    rotate(wob);
    shape(ell(0, 0, 96, 96, 30), { fill: '#ffe066', lw: 8, shade: () => fillOnly(ell(0, 0, 76, 76, 28), '#fff8e1', { boil: 0.2 }) });
    stroke([[0, 0], [0, -52]], 9);
    stroke([[0, 0], [42, 16]], 9, { line: '#d62839' });
    text('MAÑANA', 0, 126, { font: '400 32px Bungee', fill: '#ffe066', outlineW: 7 });
  } else if (kind === 'wifi_down') {
    for (let i = 0; i < 3; i++) {
      const r = 42 + i * 32;
      stroke(arc(0, 48, r, r, Math.PI * 1.18, Math.PI * 1.82, 18), 12, { line: '#e2e8f0' });
    }
    dot(0, 52, 14, '#e2e8f0');
    stroke([[-86, -66], [86, 76]], 14, { line: '#ff2a44' });
    text('SIN SEÑAL', 0, 118, { font: '400 30px Bungee', fill: '#ffffff', outlineW: 7 });
  } else if (kind === 'calendar_15') {
    shape(rr(-88, -88, 176, 176, 18), { fill: '#fff8e1', lw: 8 });
    shape(rr(-88, -88, 176, 54, 14), { fill: '#d62839', lw: 7 });
    text('QUINCENA', 0, -58, { font: '400 26px Bungee', fill: '#ffffff' });
    text('15?', 0, 24, { font: '400 72px Bungee', fill: INK });
  } else if (kind === 'qr_kuota') {
    const pul = 1 + Math.sin(t * 7) * 0.04;
    scale(pul);
    shape(rr(-92, -112, 184, 224, 20), { fill: KUOTA_PAL.persian, lw: 8 });
    text('KUOTA QR', 0, -76, { font: '400 26px Bungee', fill: '#ffe066' });
    shape(rr(-66, -48, 132, 126, 12), { fill: '#ffffff', lw: 6 });
    for (let r = 0; r < 5; r++) {
      for (let c = 0; c < 5; c++) {
        if ((r * 7 + c * 3) % 2 === 0 || (r < 2 && c < 2) || (r < 2 && c > 2) || (r > 2 && c < 2)) {
          fillOnly(rect(-52 + c * 21, -36 + r * 21, 16, 16), INK, { boil: 0 });
        }
      }
    }
    text('PAGADO ✓', 0, 96, { font: '800 22px "Baloo 2"', fill: '#2de2e6' });
  } else if (kind === 'tcea_contract') {
    rotate(Math.sin(t * 6) * 0.03);
    shape(rr(-96, -120, 192, 240, 16), { fill: '#fff8e1', lw: 8 });
    shape(rr(-84, -106, 168, 52, 10), { fill: '#1f9a52', lw: 5 });
    text('CUOTA S/ 210', 0, -78, { font: '800 24px "Baloo 2"', fill: '#ffffff' });
    text('× 24 MESES =', 0, -28, { font: '800 22px "Baloo 2"', fill: INK });
    shape(rr(-84, -4, 168, 66, 10), { fill: '#ff2a44', lw: 6 });
    text('S/ 5,040', 0, 26, { font: '400 34px Bungee', fill: '#ffe066' });
    text('¡TCEA TRAMPA!', 0, 90, { font: '800 22px "Baloo 2"', fill: '#d62839' });
  } else if (kind === 'price_tag_trap') {
    rotate(-0.08 + Math.sin(t * 7) * 0.04);
    shape(spline([[-88, -110], [50, -110], [104, 0], [50, 110], [-88, 110]]), { fill: '#ffe066', lw: 8 });
    shape(ell(62, 0, 14, 14, 16), { fill: '#1b1422', lw: 4 });
    text('VENDO S/ 25', -10, -44, { font: '800 24px "Baloo 2"', fill: INK });
    shape(rr(-76, -12, 140, 56, 10), { fill: '#d62839', lw: 5 });
    text('-S/ 1.50', -6, 18, { font: '400 32px Bungee', fill: '#ffffff' });
    text('POR VENTA', -10, 74, { font: '800 20px "Baloo 2"', fill: '#8a2229' });
  } else if (kind === 'moto_broken') {
    const shk = Math.sin(t * 28) * 3;
    translate(shk, 0);
    shape(ell(-54, 48, 44, 44, 24), { fill: '#22242e', lw: 8 });
    shape(ell(-54, 48, 18, 18, 16), { fill: '#d8dce6', lw: 5 });
    shape(ell(64, 48, 44, 44, 24), { fill: '#22242e', lw: 8 });
    shape(ell(64, 48, 18, 18, 16), { fill: '#d8dce6', lw: 5 });
    shape(spline([[-68, 22], [-18, -28], [58, -16], [72, 24], [-40, 34]]), { fill: '#d62839', lw: 7 });
    shape(ell(-8, -74, 34, 24, 18), { fill: '#cbd5e1', lw: 5 });
    shape(ell(28, -96, 26, 20, 18), { fill: '#e2e8f0', lw: 5 });
    shape(rr(-84, -142, 168, 44, 10), { fill: '#ff2a44', lw: 6 });
    text('S/ 900 HOY', 0, -118, { font: '400 26px Bungee', fill: '#ffe066' });
  } else if (kind === 'sunat_alert') {
    const pul = 1 + Math.sin(t * 10) * 0.05;
    scale(pul);
    shape(rr(-104, -76, 208, 152, 16), { fill: '#fff8e1', lw: 8 });
    stroke([[-100, -70], [0, 8], [100, -70]], 7, { line: '#1A3BB0' });
    shape(ell(82, -62, 30, 30, 20), { fill: '#ff2a44', lw: 6 });
    text('!', 82, -59, { font: '400 36px Bungee', fill: '#ffffff' });
    text('BUZÓN SOL', 0, 36, { font: '400 28px Bungee', fill: '#1A3BB0' });
    text('TOPE S/ 8,000', 0, 102, { font: '800 24px "Baloo 2"', fill: '#ff2a44', outlineW: 6 });
  } else if (kind === 'min_card') {
    rotate(Math.sin(t * 5) * 0.04);
    shape(rr(-108, -68, 216, 136, 18), { fill: '#2b2d42', lw: 8 });
    shape(rr(-108, -36, 216, 30, 0), { fill: '#111625', lw: 4 });
    shape(rr(-84, 8, 44, 30, 6), { fill: '#f5c542', lw: 5 });
    text('PAGO MÍNIMO', 18, 16, { font: '800 20px "Baloo 2"', fill: '#ff6b6b' });
    text('S/ 120', 18, 46, { font: '400 28px Bungee', fill: '#ffffff' });
    text('14 MESES → S/ 1,780', 0, -92, { font: '800 22px "Baloo 2"', fill: '#ffe066', outlineW: 6 });
  } else if (kind === 'timer_48h') {
    const wob = Math.sin(t * 11) * 0.07;
    rotate(wob);
    shape(rr(-26, -124, 52, 24, 8), { fill: '#2de2e6', lw: 6 });
    shape(ell(0, 0, 96, 96, 30), { fill: '#1A3BB0', lw: 8, shade: () => fillOnly(ell(0, 0, 78, 78, 28), '#0f172a', { boil: 0.2 }) });
    text('48H', 0, -8, { font: '400 54px Bungee', fill: '#ffe066' });
    text('ESPERA', 0, 38, { font: '800 22px "Baloo 2"', fill: '#2de2e6' });
  }
  pop();
}

export function phoneClose(x, y, s = 1, { mode = 'iphone', t = 0 } = {}) {
  push();
  translate(x, y);
  scale(s);
  shape(rr(-96, -172, 192, 344, 28), { fill: '#222634', lw: 8, shade: () => fillOnly(rect(52, -180, 52, 360), '#151822', { boil: 0.2 }) });
  if (mode === 'iphone') {
    shape(rr(-82, -150, 164, 292, 16), { fill: '#111625', lw: 5 });
    // Silueta brillante de teléfono nuevo de lujo
    const pul = 1 + Math.sin(t * 7) * 0.04;
    fillOnly(ell(0, -28, 72 * pul, 72 * pul, 24), 'rgba(255,214,10,.2)', { boil: 0.4 });
    shape(rr(-40, -96, 80, 134, 14), { fill: '#94a3b8', lw: 6, shade: () => fillOnly(rect(10, -100, 34, 144), '#64748b', { boil: 0.2 }) });
    for (const [cx, cy] of [[-18, -74], [4, -74], [-7, -54]]) shape(ell(cx, cy, 9, 9, 12), { fill: '#1e293b', lw: 4 });
    text('iPhone PRO', 0, 68, { font: '800 24px "Baloo 2"', fill: '#ffffff' });
    shape(rr(-66, 88, 132, 38, 10), { fill: '#f5c542', lw: 4 });
    text('S/ 5,499', 0, 108, { font: '800 24px "Baloo 2"', fill: INK });
  } else if (mode === 'fiado_chat') {
    shape(rr(-82, -150, 164, 292, 16), { fill: '#121b22', lw: 5 });
    shape(rr(-76, -144, 152, 40, 8), { fill: '#075e54', lw: 4 });
    text('CLIENTE FIADO', 0, -123, { font: '800 18px "Baloo 2"', fill: '#ffffff' });
    shape(rr(-70, -90, 140, 68, 12), { fill: '#1f2c34', lw: 4 });
    text('MAÑANA TE', 0, -68, { font: '800 20px "Baloo 2"', fill: '#ffffff' });
    text('YAPEO 😅', 0, -40, { font: '800 22px "Baloo 2"', fill: '#ffe066' });
    shape(rr(-68, -6, 136, 46, 10), { fill: '#253944', lw: 4 });
    text('VISTO ✓✓', 0, 18, { font: '800 18px "Baloo 2"', fill: '#53bdeb' });
    const pul = 0.85 + 0.15 * Math.sin(t * 14);
    shape(rr(-72, 58, 144, 68, 12), { fill: pul > 0.9 ? '#ff2a44' : '#d62839', lw: 5 });
    text('FIADO TOTAL', 0, 78, { font: '800 16px "Baloo 2"', fill: '#ffe066' });
    text('S/ 3,500', 0, 106, { font: '400 28px Bungee', fill: '#ffffff' });
  } else if (mode === 'kuota_qr') {
    shape(rr(-82, -150, 164, 292, 16), { fill: KUOTA_PAL.lavender, lw: 5 });
    shape(rr(-72, -140, 144, 42, 10), { fill: KUOTA_PAL.persian, lw: 4 });
    text('KUOTA LINK', 0, -118, { font: '400 22px Bungee', fill: '#ffffff' });
    shape(rr(-58, -88, 116, 112, 12), { fill: '#ffffff', lw: 5 });
    for (let r = 0; r < 5; r++) {
      for (let c = 0; c < 5; c++) {
        if ((r * 5 + c * 3) % 2 === 0 || (r < 2 && c < 2) || (r < 2 && c > 2) || (r > 2 && c < 2)) {
          fillOnly(rect(-44 + c * 18, -74 + r * 18, 14, 14), INK, { boil: 0 });
        }
      }
    }
    shape(rr(-70, 38, 140, 44, 10), { fill: '#1f9a52', lw: 4 });
    text('COBRADO ✓', 0, 62, { font: '800 22px "Baloo 2"', fill: '#ffffff' });
    shape(rr(-70, 90, 140, 42, 10), { fill: '#f5c542', lw: 4 });
    text('+ S/ 350.00', 0, 113, { font: '800 24px "Baloo 2"', fill: INK });
  } else if (mode === 'tcea_calc') {
    shape(rr(-82, -150, 164, 292, 16), { fill: '#111827', lw: 5 });
    shape(rr(-72, -140, 144, 42, 10), { fill: '#d62839', lw: 4 });
    text('CRÉDITO FÁCIL', 0, -118, { font: '800 18px "Baloo 2"', fill: '#ffffff' });
    text('PIDES: S/ 3,000', 0, -68, { font: '800 18px "Baloo 2"', fill: '#cbd5e1' });
    text('24 × S/ 210', 0, -24, { font: '400 24px Bungee', fill: '#ffe066' });
    shape(rr(-70, 16, 140, 56, 10), { fill: '#ff2a44', lw: 5 });
    text('PAGAS S/ 5,040', 0, 46, { font: '800 19px "Baloo 2"', fill: '#ffffff' });
    text('¡MIRA LA TCEA!', 0, 106, { font: '800 18px "Baloo 2"', fill: '#2de2e6' });
  } else if (mode === 'sunat_yape') {
    shape(rr(-82, -150, 164, 292, 16), { fill: '#121826', lw: 5 });
    shape(rr(-72, -140, 144, 42, 10), { fill: '#7c3aed', lw: 4 });
    text('YAPE + PLIN MES', 0, -118, { font: '800 17px "Baloo 2"', fill: '#ffffff' });
    text('S/ 9,200', 0, -52, { font: '400 34px Bungee', fill: '#ffe066' });
    shape(rr(-72, -6, 144, 60, 10), { fill: '#ff2a44', lw: 5 });
    text('TOPE RUS: S/ 8,000', 0, 16, { font: '800 15px "Baloo 2"', fill: '#ffffff' });
    text('ALERTA BUZÓN SOL', 0, 40, { font: '800 14px "Baloo 2"', fill: '#ffe066' });
    text('ORDENA EN KUOTA', 0, 102, { font: '800 17px "Baloo 2"', fill: '#2de2e6' });
  } else {
    shape(rr(-82, -150, 164, 292, 16), { fill: KUOTA_PAL.lavender, lw: 5 });
    shape(rr(-70, -138, 140, 44, 10), { fill: KUOTA_PAL.persian, lw: 4 });
    text('KUOTA', 0, -115, { font: '400 26px Bungee', fill: '#ffffff' });
    shape(rr(-68, -80, 136, 76, 12), { fill: '#ffffff', lw: 4 });
    text('TU CAJA HOY', 0, -60, { font: '800 16px "Baloo 2"', fill: '#4A5F7E' });
    text('S/ 1,400', 0, -28, { font: '800 30px "Baloo 2"', fill: '#1f9a52' });
    shape(rr(-68, 12, 136, 48, 10), { fill: '#1f9a52', lw: 4 });
    text('TODO EN ORDEN', 0, 38, { font: '800 16px "Baloo 2"', fill: '#ffffff' });
  }
  pop();
}

// ———————————————————— PEPE (El Héroe · Verde #1f9a52 + Cadena de Oro) ————————————————————
export function pepe(P) {
  const f = P.face ?? 1;
  push();
  translate(P.x, P.y + (P.bob || 0));
  scale((P.s ?? 1) * f, (P.s ?? 1) * (P.sq ?? 1));
  const lean = P.lean ?? 0.04;
  const legL = P.legL || [0, 0], legR = P.legR || [0, 0];

  // Piernas + zapatillas urbanas
  for (const [sx, lg] of [[-1, legL], [1, legR]]) {
    const hip = [sx * 28, -148], ank = [sx * 32 + lg[0], -22 + lg[1]];
    shape(noodle(hip, ank, sx * -4, 42, 34), {
      fill: KUOTA_PAL.pPants,
      lw: 7,
      shade: () => fillOnly(rect(sx > 0 ? 12 : -52, -160, 26, 150), KUOTA_PAL.pPantsS, { boil: 0.3 })
    });
    // Zapatilla blanca con acento verde
    shape(spline([[ank[0] - 28, ank[1] + 24], [ank[0] - 24, ank[1] - 2], [ank[0] + 12, ank[1] - 4], [ank[0] + 48, ank[1] + 10], [ank[0] + 44, ank[1] + 24]]), {
      fill: KUOTA_PAL.pShoe,
      lw: 7,
      shade: () => {
        fillOnly(rect(ank[0] - 35, ank[1] + 15, 95, 14), KUOTA_PAL.pShoeS, { boil: 0.25 });
        fillOnly(rect(ank[0] - 8, ank[1] + 2, 24, 9), KUOTA_PAL.pGreen, { boil: 0.2 });
      }
    });
  }

  push();
  rotate(lean);
  const shB = [-58, -326], shF = [56, -324];
  const armB = P.armL || { h: [-18, 152], bend: -18 };
  const armF = P.armR || { h: [24, 150], bend: 18 };

  const drawArm = (sh, arm, holding) => {
    const hp = [sh[0] + arm.h[0], sh[1] + arm.h[1]];
    shape(noodle(sh, hp, arm.bend ?? 0, 46, 36), { fill: KUOTA_PAL.pGreen, lw: 7 });
    const ang = Math.atan2(hp[1] - sh[1], hp[0] - sh[0]);
    shape(ell(hp[0] - Math.cos(ang) * 4, hp[1] - Math.sin(ang) * 4, 20, 20, 16), { fill: KUOTA_PAL.pGreenS, lw: 6 });
    if (holding === 'phone') {
      hand(hp[0], hp[1], ang, 18, KUOTA_PAL.pSkin, { fist: true });
      phoneClose(hp[0] + 22, hp[1] - 34, 0.32, { mode: P.phoneMode || 'iphone', t: P.t || 0 });
      return;
    }
    hand(hp[0], hp[1], ang, 19, KUOTA_PAL.pSkin, { fist: !!holding });
  };

  drawArm(shB, armB, P.holdL);

  // Torso: casaca bomber verde Kuota (#1f9a52) + polo crema + CADENA DE ORO
  const body = spline([[-34, -366], [-80, -342], [-88, -238], [-82, -134], [0, -126], [82, -134], [88, -238], [78, -342], [34, -366]]);
  shape(body, {
    fill: KUOTA_PAL.pGreen,
    lw: 7,
    shade: () => {
      fillOnly(spline([[-102, -370], [-36, -352], [-44, -240], [-38, -120], [-102, -120]]), KUOTA_PAL.pGreenS, { boil: 0.4 });
      fillOnly([[-22, -366], [28, -366], [10, -290], [-10, -290]], KUOTA_PAL.pTee, { boil: 0.3 });
    }
  });
  // Cierre + bolsillos
  stroke([[2, -290], [4, -132]], 5, { line: KUOTA_PAL.pGreenS });
  stroke([[-64, -196], [-26, -186]], 5);
  stroke([[64, -196], [26, -186]], 5);
  // Pretina inferior
  shape(rr(-84, -148, 168, 22, 6), { fill: KUOTA_PAL.pGreenS, lw: 6 });

  // CADENA DE ORO característica de Pepe (suena "clinc" al moverse!)
  const chSwing = Math.sin((P.t || 0) * 8) * (P.chainSwing || 0);
  const chainPts = quad([-30, -350], [4 + chSwing, -264], [36, -346], 16);
  stroke(chainPts, 14, { line: INK });
  stroke(chainPts, 8, { line: KUOTA_PAL.pGold });
  // Dije/eslabón brillante en el centro
  shape(ell(4 + chSwing, -298, 14, 18, 16), { fill: KUOTA_PAL.pGold, lw: 5, shade: () => fillOnly(ell(0 + chSwing, -303, 5, 6, 10), '#fff6c2', { boil: 0 }) });

  // Cuello
  shape(noodle([6, -360], [12, -396], 2, 34, 32), { fill: KUOTA_PAL.pSkin, lw: 6 });

  // Cabeza
  push();
  translate(18, -472);
  rotate(P.headTilt ?? 0.05);
  headPepe(P);
  pop();

  // Paca al hombro (si lleva paca!)
  if (P.shoulderPaca) {
    pacaRopa(-62, -376, 0.72, { rot: -0.14 });
  }

  drawArm(shF, armF, P.holdR);
  pop();

  if (P.sweat) sweatDrop(116, -518 + (P.sweat % 1) * 24, 1.15);
  pop();
}

function headPepe(P) {
  // Oreja trasera
  shape(ell(-74, 6, 16, 22, 16), { fill: KUOTA_PAL.pSkin, lw: 6, shade: () => fillOnly(ell(-70, 8, 6, 11, 10), KUOTA_PAL.pSkinS, { boil: 0.3 }) });
  // Cabeza ligeramente cuadrada/relajada
  const HD = spline([[-14, -98], [52, -92], [80, -48], [84, 18], [76, 72], [44, 98], [-8, 98], [-54, 80], [-76, 28], [-74, -44], [-52, -88]]);
  shape(HD, {
    fill: KUOTA_PAL.pSkin,
    lw: 7,
    shade: () => {
      fillOnly(spline([[-88, -20], [-52, -102], [-96, -108]]), KUOTA_PAL.pSkinS, { boil: 0.3 });
      fillOnly(spline([[-34, 46], [84, 44], [84, 110], [-50, 110]]), 'rgba(120,70,40,.14)', { boil: 0.3 });
    }
  });
  // Cabello peruano urbano (fade lateral + copete desordenado)
  const hair = spline([[-74, -30], [-78, -74], [-44, -112], [6, -126], [42, -116], [76, -102], [88, -76], [64, -68], [26, -78], [-22, -74], [-54, -52]]);
  shape(hair, {
    fill: KUOTA_PAL.pHair,
    lw: 7,
    shade: () => fillOnly(spline([[-20, -108], [32, -116], [54, -96], [0, -92]]), KUOTA_PAL.pHairH, { boil: 0.3 })
  });
  // Ojos grandes blancos con párpado pesado deadpan
  const lid = P.blink ? 1 : clamp(P.lid ?? 0.48, 0, 1);
  const look = P.look || [0, 0];
  const ps = P.pupilScale ?? 1;
  eye(8, -8, 30, 32, { lid: P.closed ? 0 : lid, look, closed: P.closed, pupil: 4.6, pupilScale: ps, skin: KUOTA_PAL.pSkin });
  eye(56, -10, 24, 28, { lid: P.closed ? 0 : lid, look, closed: P.closed, pupil: 4.2, pupilScale: ps, skin: KUOTA_PAL.pSkin });
  // Lentes de sol (para el callback "3 MESES DESPUÉS"!)
  if (P.shades) {
    shape(rr(-26, -34, 58, 38, 8), { fill: '#151822', lw: 6, shade: () => stroke([[-14, -26], [8, -4]], 6, { line: 'rgba(255,255,255,.45)' }) });
    shape(rr(36, -34, 48, 38, 8), { fill: '#151822', lw: 6, shade: () => stroke([[46, -26], [64, -4]], 6, { line: 'rgba(255,255,255,.45)' }) });
    stroke([[30, -20], [38, -20]], 6);
    stroke([[-72, -12], [-26, -20]], 6);
  }
  // Cejas relajadas
  const br = P.brow ?? 0;
  stroke([[-22, -46 - br * 6], [28, -42 + br * 4]], 8);
  stroke([[40, -44 + br * 4], [78, -48 - br * 6]], 7);
  // Nariz
  shape(spline([[32, -2], [46, 20], [56, 36], [36, 42], [26, 30]]), { fill: KUOTA_PAL.pSkin, lw: 5 });
  // Boca
  const m = P.mouth || {};
  mouth(34, 68, 56, { o: m.o || 0, w: m.w ?? 1, sm: m.sm ?? -0.25, skew: m.skew || 0, lw: 6 });
}

// ———————————————————— CARLA (El Espejo · Rosa #ff6f91 + Celular + Libreta) ————————————————————
export function carla(P) {
  const f = P.face ?? 1;
  push();
  translate(P.x, P.y + (P.bob || 0));
  scale((P.s ?? 1) * f, (P.s ?? 1) * (P.sq ?? 1));
  const lean = P.lean ?? 0;
  const legL = P.legL || [0, 0], legR = P.legR || [0, 0];

  // Piernas + calzado
  for (const [sx, lg] of [[-1, legL], [1, legR]]) {
    const hip = [sx * 24, -142], ank = [sx * 26 + lg[0], -20 + lg[1]];
    shape(noodle(hip, ank, 0, 34, 26), { fill: KUOTA_PAL.cPants, lw: 7 });
    shape(spline([[ank[0] - 24, ank[1] + 20], [ank[0] - 20, ank[1] - 2], [ank[0] + 10, ank[1] - 2], [ank[0] + 42, ank[1] + 10], [ank[0] + 38, ank[1] + 20]]), { fill: '#f7f4ee', lw: 6 });
  }

  push();
  rotate(lean);
  // Brazo trasero con libreta Kuota bajo el brazo
  const shB = [-50, -306], shF = [48, -306];
  const armB = P.armL || { h: [-18, 124], bend: -16 };
  const armF = P.armR || { h: [72, 68], bend: 36 };

  const hpB = [shB[0] + armB.h[0], shB[1] + armB.h[1]];
  shape(noodle(shB, hpB, armB.bend ?? -14, 34, 28), { fill: KUOTA_PAL.cPink, lw: 7 });
  hand(hpB[0], hpB[1], Math.atan2(hpB[1] - shB[1], hpB[0] - shB[0]), 16, KUOTA_PAL.cSkin);

  // Blazer rosa coral estructurado (#ff6f91)
  const torso = spline([[-28, -342], [-66, -320], [-72, -220], [-66, -132], [0, -124], [66, -132], [72, -220], [66, -320], [28, -342]]);
  shape(torso, {
    fill: KUOTA_PAL.cPink,
    lw: 7,
    shade: () => {
      fillOnly(spline([[-80, -346], [-28, -330], [-36, -220], [-30, -120], [-82, -120]]), KUOTA_PAL.cPinkS, { boil: 0.4 });
      fillOnly([[-22, -344], [24, -344], [12, -160], [-14, -160]], KUOTA_PAL.cTop, { boil: 0.3 });
    }
  });
  stroke([[-22, -342], [-14, -136]], 5);
  stroke([[24, -342], [14, -136]], 5);

  // Libreta azul Kuota bajo el brazo izquierdo
  if (P.notebook !== false) {
    push();
    translate(-54, -226);
    rotate(0.18);
    shape(rr(-16, -48, 34, 96, 5), { fill: KUOTA_PAL.persian, lw: 6, shade: () => fillOnly(rect(8, -44, 8, 88), '#fff7e6', { boil: 0.2 }) });
    pop();
  }

  // Cuello
  shape(noodle([2, -338], [6, -374], 0, 26, 24), { fill: KUOTA_PAL.cSkin, lw: 6 });

  // Cabeza + moño alto icónico
  push();
  translate(10, -446);
  rotate(P.headTilt ?? (P.lookingPhone !== false ? 0.14 : 0));
  // Moño alto atrás/arriba
  shape(ell(-48, -96, 42, 38, 22), { fill: KUOTA_PAL.cHair, lw: 7 });
  shape(rr(-62, -74, 34, 16, 7), { fill: KUOTA_PAL.cBand, lw: 5 });
  // Lápiz atravesado en el moño
  stroke([[-88, -120], [-10, -76]], 6, { line: '#f5c542' });
  // Cabeza
  shape(ell(4, 0, 74, 82, 36), {
    fill: KUOTA_PAL.cSkin,
    lw: 7,
    shade: () => fillOnly(ell(-44, 16, 44, 68, 22), KUOTA_PAL.cSkinS, { boil: 0.3 })
  });
  // Flequillo liso lateral
  shape(spline([[-68, -22], [-54, -84], [8, -94], [64, -72], [78, -24], [38, -56], [-18, -52], [-56, -12]]), { fill: KUOTA_PAL.cHair, lw: 7 });
  // Aro dorado
  stroke(arc(-68, 26, 14, 14, 0, TAU, 16), 5, { line: KUOTA_PAL.pGold });
  // Ojos mirando hacia el celular (o de frente si indica look)
  const look = P.look || (P.lookingPhone !== false ? [0.45, 0.55] : [0, 0]);
  const lid = P.blink ? 1 : (P.lid ?? 0.25);
  eye(6, -4, 26, 28, { lid, look, pupil: 4.3, skin: KUOTA_PAL.cSkin });
  eye(50, -6, 22, 25, { lid, look, pupil: 4.0, skin: KUOTA_PAL.cSkin });
  // Pestañas sutiles
  stroke([[-18, -14], [-28, -22]], 5);
  stroke([[68, -16], [78, -24]], 5);
  // Cejas confiadas
  const br = P.brow ?? 0.2;
  stroke([[-18, -38 - br * 5], [22, -34]], 6);
  stroke([[36, -34], [68, -40 - br * 5]], 6);
  // Boca sarcástica
  const m = P.mouth || {};
  mouth(30, 52, 46, { o: m.o || 0, w: m.w ?? 1, sm: m.sm ?? 0.35, lw: 5 });
  pop();

  // Brazo delantero sosteniendo el celular Kuota
  const hpF = [shF[0] + armF.h[0], shF[1] + armF.h[1]];
  shape(noodle(shF, hpF, armF.bend ?? 30, 34, 28), { fill: KUOTA_PAL.cPink, lw: 7 });
  hand(hpF[0], hpF[1], -0.4, 16, KUOTA_PAL.cSkin, { fist: true });
  if (P.phone !== false) {
    push();
    translate(hpF[0] + 18, hpF[1] - 26);
    rotate(-0.22);
    shape(rr(-16, -28, 32, 56, 6), { fill: '#222634', lw: 5 });
    shape(rr(-12, -22, 24, 42, 3), { fill: KUOTA_PAL.lavender, lw: 3 });
    pop();
  }
  pop();
  pop();
}

// ———————————————————— ROCKI (Mascota de Kuota · Gallito de las Rocas #f2541b) ————————————————————
export function rocki(P) {
  const f = P.face ?? 1;
  const jit = P.nerv ? (hash(Math.floor((P.t || 0) * 12) * 4.7) - 0.5) * 7 * P.nerv : 0;
  push();
  translate(P.x + jit, P.y + (P.bob || 0));
  scale((P.s ?? 1) * f, (P.s ?? 1) * (P.sq ?? 1));
  const lean = P.lean ?? 0;

  // Patas y garras doradas de ave
  const legL = P.legL || [0, 0], legR = P.legR || [0, 0];
  for (const [sx, lg] of [[-1, legL], [1, legR]]) {
    const hip = [sx * 24, -104], ank = [sx * 26 + lg[0], -16 + lg[1]];
    shape(noodle(hip, ank, 0, 18, 15), { fill: KUOTA_PAL.rBeak, lw: 6 });
    // 3 dedos expresivos
    shape(spline([[ank[0] - 20, ank[1] + 16], [ank[0] - 10, ank[1]], [ank[0] + 10, ank[1]], [ank[0] + 34, ank[1] + 12], [ank[0] + 22, ank[1] + 18], [ank[0], ank[1] + 16]]), { fill: KUOTA_PAL.rBeak, lw: 6 });
  }

  push();
  rotate(lean);

  // Cola negra emplumada atrás
  shape(spline([[-58, -138], [-136, -158], [-126, -124], [-146, -104], [-116, -92], [-56, -100]]), {
    fill: KUOTA_PAL.rBlack,
    lw: 7,
    shade: () => fillOnly(spline([[-120, -142], [-96, -114], [-112, -100]]), KUOTA_PAL.rBlackH, { boil: 0.3 })
  });

  // Ala trasera
  const hips = P.hips ?? true;
  const wingB = P.armL || (hips ? { h: [-34, 72], bend: -58 } : { h: [-76, -24], bend: -20 });
  const shB = [-58, -230];
  const hpB = [shB[0] + wingB.h[0], shB[1] + wingB.h[1]];
  shape(noodle(shB, hpB, wingB.bend ?? -30, 38, 28), {
    fill: KUOTA_PAL.rBlack,
    lw: 7,
    shade: () => fillOnly(ell((shB[0] + hpB[0]) / 2, (shB[1] + hpB[1]) / 2, 16, 24, 14), KUOTA_PAL.rWingGray, { boil: 0.3 })
  });

  // Cuerpo compacto emplumado naranja gallito de las rocas (#f2541b)
  const torso = spline([[0, -278], [66, -252], [86, -178], [68, -102], [0, -88], [-68, -102], [-86, -178], [-66, -252]]);
  shape(torso, {
    fill: KUOTA_PAL.rOrange,
    lw: 7,
    shade: () => {
      fillOnly(spline([[-92, -264], [-34, -244], [-42, -166], [-32, -88], [-92, -88]]), KUOTA_PAL.rOrangeS, { boil: 0.4 });
      fillOnly(ell(18, -184, 38, 52, 20), KUOTA_PAL.rOrangeH, { boil: 0.3 });
    }
  });

  // Pañoleta azul Kuota (#1A3BB0) con emblema K
  shape(spline([[-60, -262], [0, -238], [62, -262], [54, -226], [0, -206], [-54, -226]]), { fill: KUOTA_PAL.persian, lw: 6 });
  shape(ell(10, -224, 15, 15, 16), { fill: KUOTA_PAL.lavender, lw: 4 });
  text('K', 10, -223, { font: '400 20px Bungee', fill: KUOTA_PAL.persian });

  // Cabeza + CRESTA SEMICIRCULAR GIGANTE (icónica del Gallito de las Rocas!)
  push();
  translate(6, -340);
  rotate(P.headTilt ?? 0);
  const head = ell(0, 6, 74, 68, 34);
  shape(head, {
    fill: KUOTA_PAL.rOrange,
    lw: 7,
    shade: () => fillOnly(ell(-40, 22, 42, 54, 20), KUOTA_PAL.rOrangeS, { boil: 0.3 })
  });
  // Cresta gigante semicircular (abarcando frente y corona!)
  const crest = spline([
    [-72, -16], [-86, -72], [-44, -124], [18, -138], [82, -112], [108, -56], [88, -14], [48, -28], [-12, -32], [-54, -22]
  ]);
  shape(crest, {
    fill: KUOTA_PAL.rOrange,
    lw: 8,
    shade: () => {
      fillOnly(spline([[-42, -118], [16, -132], [68, -104], [44, -68], [-22, -74]]), KUOTA_PAL.rOrangeH, { boil: 0.4 });
    }
  });
  // Plumas radiales sutiles dentro de la cresta
  stroke([[-24, -104], [-10, -56]], 4, { line: KUOTA_PAL.rOrangeS });
  stroke([[22, -114], [20, -58]], 4, { line: KUOTA_PAL.rOrangeS });
  stroke([[60, -90], [44, -48]], 4, { line: KUOTA_PAL.rOrangeS });

  // Si Rocki sale de la paca con un jean colgado en la cresta! (Plano 9 de La paca rechazada)
  if (P.jeanOnCrest) {
    push();
    translate(-18, -126);
    rotate(-0.24);
    shape(spline([[-46, -24], [46, -24], [52, 46], [10, 46], [0, 4], [-10, 46], [-52, 46]]), { fill: '#3e5a8a', lw: 6, shade: () => fillOnly(rect(12, -26, 40, 74), '#2a4269', { boil: 0.3 }) });
    pop();
  }

  // Ojos grandes e intensos bajo la cresta
  const look = P.look || [0.3, 0];
  const lid = P.blink ? 1 : (P.lid ?? 0.08);
  const ps = P.pupilScale ?? 1;
  eye(2, -4, 28, 30, { lid, look, pupil: 5.0, pupilScale: ps, skin: KUOTA_PAL.rOrange });
  eye(48, -6, 23, 26, { lid, look, pupil: 4.5, pupilScale: ps, skin: KUOTA_PAL.rOrange });
  // Cejas teatrales expresivas
  const br = P.brow ?? 0.6;
  stroke([[-24, -36 - br * 10], [24, -28 + br * 8]], 8);
  stroke([[34, -28 + br * 8], [72, -38 - br * 10]], 8);

  // Pico dorado articulado (sincronizado con lip-sync!)
  const m = P.mouth || {};
  const openAmt = clamp((m.o || 0) * (P.scream ? 1.55 : 1.15), 0, 1.35);
  // Pico superior
  shape(spline([[46, 12], [106, 22 - openAmt * 18], [94, 38 - openAmt * 12], [44, 34]]), { fill: KUOTA_PAL.rBeak, lw: 6 });
  // Interior de boca al abrir el pico
  if (openAmt > 0.08) {
    shape([[46, 26], [94, 34 - openAmt * 10], [88, 44 + openAmt * 32], [44, 48 + openAmt * 14]], {
      fill: KUOTA_PAL.mouthIn,
      lw: 5,
      shade: () => fillOnly(ell(66, 44 + openAmt * 14, 18, 10 + openAmt * 8, 14), KUOTA_PAL.tongue, { boil: 0.3 })
    });
  }
  // Pico inferior
  shape(spline([[44, 34], [90, 38 + openAmt * 30], [74, 52 + openAmt * 28], [42, 46 + openAmt * 10]]), { fill: KUOTA_PAL.rBeakS, lw: 6 });
  pop();

  // Ala delantera (puños en la cintura / señalando / abanicándose con jean / puñetazo)
  const shF = [56, -228];
  const wingF = P.armR || (hips ? { h: [14, 84], bend: 64 } : { h: [90, -40], bend: 20 });
  const hpF = [shF[0] + wingF.h[0], shF[1] + wingF.h[1]];
  shape(noodle(shF, hpF, wingF.bend ?? 30, 38, 28), {
    fill: KUOTA_PAL.rBlack,
    lw: 7,
    shade: () => fillOnly(ell((shF[0] + hpF[0]) / 2, (shF[1] + hpF[1]) / 2, 16, 24, 14), KUOTA_PAL.rWingGray, { boil: 0.3 })
  });
  // Si se abanica con el jean (plano 15: "¡Hace 34 grados!")
  if (P.fanJean) {
    const sw = Math.sin((P.t || 0) * 24) * 0.45;
    push();
    translate(hpF[0] + 12, hpF[1] - 10);
    rotate(sw);
    shape(spline([[-34, -26], [34, -26], [38, 34], [6, 34], [0, 0], [-6, 34], [-38, 34]]), { fill: '#3e5a8a', lw: 6 });
    pop();
  }
  pop();

  if (P.sweat) {
    const u = P.sweat % 1;
    sweatDrop(-74, -400 + u * 38, 1.1);
    sweatDrop(94, -380 + ((u + 0.5) % 1) * 38, 0.9);
  }
  pop();
}

// ———————————————————— EXTRAS PERUANOS (colores fuera de verde/rosa/naranja) ————————————————————
export function cajera(P) {
  const f = P.face ?? -1;
  push();
  translate(P.x, P.y + (P.bob || 0));
  scale((P.s ?? 1) * f, P.s ?? 1);
  // Espalda / 3/4 con mandil azul índigo (#3b5998)
  shape(spline([[-74, -310], [74, -310], [88, -120], [-88, -120]]), {
    fill: KUOTA_PAL.exTeal,
    lw: 7,
    shade: () => fillOnly(rect(24, -315, 68, 200), KUOTA_PAL.exTealS, { boil: 0.3 })
  });
  // Cuello y cabeza de espaldas/perfil con gancho de pelo
  shape(ell(0, -395, 64, 68, 28), { fill: '#2a1d24', lw: 7 });
  shape(rr(-26, -408, 52, 22, 8), { fill: '#8ecae6', lw: 5 });
  // Brazo hacia el POS
  const arm = P.armR || { h: [110, 40], bend: 24 };
  shape(noodle([58, -270], [58 + arm.h[0], -270 + arm.h[1]], arm.bend, 32, 26), { fill: '#c88e6b', lw: 6 });
  hand(58 + arm.h[0], -270 + arm.h[1], 0.1, 17, '#c88e6b', { fist: true });
  pop();
}

export function proveedor(P) {
  const f = P.face ?? -1;
  push();
  translate(P.x, P.y + (P.bob || 0));
  scale((P.s ?? 1) * f, (P.s ?? 1) * (P.sq ?? 1));
  // Piernas
  for (const sx of [-1, 1]) {
    shape(noodle([sx * 30, -140], [sx * 32, -20], 0, 44, 36), { fill: '#2b2d42', lw: 7 });
  }
  // Torso ancho de mayorista con polo guinda a rayas
  shape(spline([[-44, -372], [-96, -342], [-102, -220], [-92, -126], [92, -126], [102, -220], [96, -342], [44, -372]]), {
    fill: KUOTA_PAL.exBurg,
    lw: 7,
    shade: () => {
      for (let y = -320; y < -140; y += 36) fillOnly(rect(-110, y, 220, 12), '#e8d5c4', { boil: 0.25 });
      fillOnly(rect(34, -380, 74, 260), 'rgba(0,0,0,.18)', { boil: 0.3 });
    }
  });
  // Cabeza con bigote y lentes en la frente
  push();
  translate(8, -460);
  shape(ell(0, 0, 82, 80, 32), { fill: '#d2956c', lw: 7, shade: () => fillOnly(ell(-48, 22, 48, 60, 20), '#b0744e', { boil: 0.3 }) });
  shape(spline([[-80, -26], [-64, -84], [64, -84], [80, -26], [42, -56], [-42, -56]]), { fill: '#2c2229', lw: 7 });
  // Lentes de sol subidos en la frente
  shape(rr(-56, -76, 46, 26, 7), { fill: '#1b1d26', lw: 5 });
  shape(rr(6, -76, 46, 26, 7), { fill: '#1b1d26', lw: 5 });
  // Ojos (guiño cómico!)
  eye(8, -8, 26, 26, { lid: P.wink ? 1 : 0.2, look: [0.4, 0], skin: '#d2956c', closed: !!P.wink });
  eye(52, -10, 22, 24, { lid: 0.15, look: [0.4, 0], skin: '#d2956c' });
  // Bigote carismático
  shape(spline([[4, 34], [30, 24], [62, 34], [74, 48], [32, 42], [-4, 48]]), { fill: '#2c2229', lw: 5 });
  const m = P.mouth || {};
  mouth(34, 58, 52, { o: m.o || 0, sm: 0.65, lw: 5 });
  pop();
  // Brazo ofreciendo mercadería
  const arm = P.armR || { h: [94, 46], bend: 28 };
  shape(noodle([68, -326], [68 + arm.h[0], -326 + arm.h[1]], arm.bend, 44, 34), { fill: KUOTA_PAL.exBurg, lw: 7 });
  hand(68 + arm.h[0], -326 + arm.h[1], -0.2, 20, '#d2956c');
  pop();
}
