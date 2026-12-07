// office/sprites.js — Motor de Pixel Art 16-bit estilo Pokémon GBA (Wasi Bonsai) + Pixel Agents Cozy
// Dibuja todo en coordenadas nativas de píxeles (tile = 16x16 px) con contornos negros 1px y tipografía bitmap real.

// ———————————————————— FUENTE BITMAP 4x5 (CERO BLUR / CERO ANTIALIAS) ————————————————————
const FONT_4X5 = {
  A: ['0110','1001','1111','1001','1001'], B: ['1110','1001','1110','1001','1110'],
  C: ['0111','1000','1000','1000','0111'], D: ['1110','1001','1001','1001','1110'],
  E: ['1111','1000','1110','1000','1111'], F: ['1111','1000','1110','1000','1000'],
  G: ['0111','1000','1011','1001','0111'], H: ['1001','1001','1111','1001','1001'],
  I: ['111','010','010','010','111'],      J: ['0011','0001','0001','1001','0110'],
  K: ['1001','1010','1100','1010','1001'], L: ['1000','1000','1000','1000','1111'],
  M: ['10001','11011','10101','10001','10001'], N: ['1001','1101','1011','1001','1001'],
  O: ['0110','1001','1001','1001','0110'], P: ['1110','1001','1110','1000','1000'],
  Q: ['0110','1001','1001','1011','0111'], R: ['1110','1001','1110','1010','1001'],
  S: ['0111','1000','0110','0001','1110'], T: ['111','010','010','010','010'],
  U: ['1001','1001','1001','1001','0110'], V: ['1001','1001','1001','0110','0110'],
  W: ['10001','10001','10101','11011','10001'], X: ['1001','0110','0110','0110','1001'],
  Y: ['10001','01010','00100','00100','00100'], Z: ['1111','0001','0110','1000','1111'],
  0: ['0110','1011','1101','1001','0110'], 1: ['010','110','010','010','111'],
  2: ['1110','0001','0110','1000','1111'], 3: ['1110','0001','0110','0001','1110'],
  4: ['1001','1001','1111','0001','0001'], 5: ['1111','1000','1110','0001','1110'],
  6: ['0111','1000','1110','1001','0110'], 7: ['1111','0001','0010','0100','0100'],
  8: ['0110','1001','0110','1001','0110'], 9: ['0110','1001','0111','0001','1110'],
  ':': ['0','1','0','1','0'], '.': ['0','0','0','0','1'], '-': ['000','000','111','000','000'],
  '!': ['1','1','1','0','1'], '?': ['110','001','010','000','010'], '¿': ['010','000','010','100','011'],
  '>': ['100','010','001','010','100'], '/': ['001','001','010','100','100'],
  '·': ['0','0','1','0','0'], '@': ['0110','1011','1011','1000','0111'], ' ': ['00','00','00','00','00'],
};

function normGlyphChar(ch) {
  const m = { 'Á':'A','É':'E','Í':'I','Ó':'O','Ú':'U','Ñ':'N','¡':'!' };
  const u = ch.toUpperCase();
  return m[u] || u;
}

export function measurePixelText(str, scale = 1) {
  let w = 0;
  for (let i = 0; i < str.length; i++) {
    const g = FONT_4X5[normGlyphChar(str[i])] || FONT_4X5[' '];
    w += (g[0].length + 1) * scale;
  }
  return Math.max(0, w - scale);
}

export function drawPixelText(ctx, str, x, y, color = '#fff', { align = 'left', scale = 1, shadow = null } = {}) {
  const totalW = measurePixelText(str, scale);
  let cx = Math.round(align === 'center' ? x - totalW / 2 : align === 'right' ? x - totalW : x);
  const cy = Math.round(y);
  for (let i = 0; i < str.length; i++) {
    const g = FONT_4X5[normGlyphChar(str[i])] || FONT_4X5[' '];
    for (let r = 0; r < g.length; r++) {
      for (let c = 0; c < g[r].length; c++) {
        if (g[r][c] === '1') {
          if (shadow) {
            ctx.fillStyle = shadow;
            ctx.fillRect(cx + c * scale, cy + r * scale + scale, scale, scale);
          }
          ctx.fillStyle = color;
          ctx.fillRect(cx + c * scale, cy + r * scale, scale, scale);
        }
      }
    }
    cx += (g[0].length + 1) * scale;
  }
}

// ———————————————————— SPRITES PIXEL ART 16x22 (CONTORNO NEGRO 1px ESTILO POKÉMON GBA) ————————————————————
// Códigos: .=transparente, O=outline #1b1422, H/h=cabello/brillo, S/s=piel/sombra, E=ojo, W=blanco ojo,
//          C/c=camisa/sombra, T=cuello/corbata, P/p=pantalón, B=zapato, K=cresta/bandana Rocki
const CHAR_DOWN_IDLE = [
  '....OOOOOOOO....',
  '...OHHHHHHHHO...',
  '..OHHhHHHHHHHO..',
  '..OHHHHHHHHHHO..',
  '..OHHSSSSSSHHO..',
  '..OHSSSSSSSSHO..',
  '..OOSESSSSESOO..',
  '..OOSESSSSESOO..',
  '...OSSSSSSSSO...',
  '....OOsSSsOO....',
  '...OOCCCCCCOO...',
  '..OOCcCTTCCcOO..',
  '..OSCCCTTCCCSO..',
  '..OSCCCCCCCCSO..',
  '...OCCCCCCCCO...',
  '...OOPPPPPPOO...',
  '...OOPpOOppOO...',
  '...OOPPOOPPOO...',
  '...OOBBOOBBOO...',
  '....OO....OO....',
];

const CHAR_DOWN_WALK1 = [
  '....OOOOOOOO....',
  '...OHHHHHHHHO...',
  '..OHHhHHHHHHHO..',
  '..OHHHHHHHHHHO..',
  '..OHHSSSSSSHHO..',
  '..OHSSSSSSSSHO..',
  '..OOSESSSSESOO..',
  '..OOSESSSSESOO..',
  '...OSSSSSSSSO...',
  '....OOsSSsOO....',
  '...OOCCCCCCOO...',
  '..OOCcCTTCCcOO..',
  '..OSCCCTTCCCSO..',
  '...OCCCCCCCCO...',
  '...OOPPPPPPOO...',
  '..OOPPO..OPPOO..',
  '..OOBBO...OOBO..',
  '...OO......OO...',
  '................',
  '................',
];

const CHAR_DOWN_WALK2 = [
  '....OOOOOOOO....',
  '...OHHHHHHHHO...',
  '..OHHhHHHHHHHO..',
  '..OHHHHHHHHHHO..',
  '..OHHSSSSSSHHO..',
  '..OHSSSSSSSSHO..',
  '..OOSESSSSESOO..',
  '..OOSESSSSESOO..',
  '...OSSSSSSSSO...',
  '....OOsSSsOO....',
  '...OOCCCCCCOO...',
  '..OOCcCTTCCcOO..',
  '..OSCCCTTCCCSO..',
  '...OCCCCCCCCO...',
  '...OOPPPPPPOO...',
  '..OOPO..OOPPOO..',
  '..OBOO...OOBBO..',
  '...OO......OO...',
  '................',
  '................',
];

const CHAR_UP_IDLE = [
  '....OOOOOOOO....',
  '...OHHHHHHHHO...',
  '..OHHhHHHHHHHO..',
  '..OHHHHHHHHHHO..',
  '..OHHHHHHHHHHO..',
  '..OHHHHHHHHHHO..',
  '..OHhHHHHHHhHO..',
  '...OHHHHHHHHO...',
  '....OOHHHHOO....',
  '...OOCCCCCCOO...',
  '..OOCcCCCCcCOO..',
  '..OSCCCCCCCCSO..',
  '..OSCCCCCCCCSO..',
  '...OCCCCCCCCO...',
  '...OOPPPPPPOO...',
  '...OOPpOOppOO...',
  '...OOPPOOPPOO...',
  '...OOBBOOBBOO...',
  '....OO....OO....',
  '................',
];

const CHAR_SIDE_IDLE = [
  '....OOOOOOOO....',
  '...OHHHHHHHHO...',
  '..OHHhHHHHHHHO..',
  '..OHHHHHHHHHHO..',
  '..OHHHHSSSSSO...',
  '..OHHHSSSSSSO...',
  '..OHHHSSSESOO...',
  '..OHHHSSSESOO...',
  '...OOHSSSSSSO...',
  '....OOssssOO....',
  '....OCCCCCCOO...',
  '...OOCcCCCCcO...',
  '...OOCSSCCCCO...',
  '...OOCCSCCCCO...',
  '....OCCCCCCOO...',
  '....OOPPPPPO....',
  '....OOPpPPPO....',
  '....OOBBOOBO....',
  '.....OO..OO.....',
  '................',
];

const CHAR_SIDE_WALK = [
  '....OOOOOOOO....',
  '...OHHHHHHHHO...',
  '..OHHhHHHHHHHO..',
  '..OHHHHHHHHHHO..',
  '..OHHHHSSSSSO...',
  '..OHHHSSSSSSO...',
  '..OHHHSSSESOO...',
  '..OHHHSSSESOO...',
  '...OOHSSSSSSO...',
  '....OOssssOO....',
  '....OCCCCCCOO...',
  '...OOCcCCCCcO...',
  '...OOCSSCCCCO...',
  '....OCCCCCCOO...',
  '....OOPPPPPO....',
  '...OOPO..OPPO...',
  '...OOBO...OBO...',
  '....OO.....OO...',
  '................',
  '................',
];

// Sprite especial 16x20 de ROCKI (Gallito de las Rocas · cresta naranja + bandana azul Kuota!)
const ROCKI_DOWN_IDLE = [
  '....OOOOOOOO....',
  '...OKKKKKKKKO...',
  '..OKkKKKKKKkKO..',
  '..OKKKKKKKKKKO..',
  '..OKKKWWWWKKKO..',
  '..OKKWWEWWWEKO..',
  '..OKKKWWWWKKKO..',
  '...OKKKYYKKKO...',
  '...OOBBBBBBOO...',
  '..OOOBBYYBBBOO..',
  '..OOPKKKKKKPOO..',
  '..OOPKKKKKKPOO..',
  '...OOKKKKKKOO...',
  '...OOKkKKkKOO...',
  '....OOKKKKOO....',
  '.....OYOOYO.....',
  '.....OYOOYO.....',
  '....OYYOOYYO....',
  '.....OO..OO.....',
  '................',
];

const ROCKI_DOWN_HOP = [
  '....OOOOOOOO....',
  '...OKKKKKKKKO...',
  '..OKkKKKKKKkKO..',
  '..OKKKKKKKKKKO..',
  '..OKKKWWWWKKKO..',
  '..OKKWWEWWWEKO..',
  '..OKKKWWWWKKKO..',
  '...OKKKYYKKKO...',
  '..OOOBBBBBBOOO..',
  '.OPOOBBYYBBOOPO.',
  '..OOOKKKKKKOOO..',
  '...OOKKKKKKOO...',
  '...OOKkKKkKOO...',
  '....OOKKKKOO....',
  '....OYO..OYO....',
  '....OYY..YYO....',
  '.....OO..OO.....',
  '................',
  '................',
  '................',
];

const spriteCache = new Map();

function renderMatrixToCanvas(rows, palette, { flipX = false, outlineWhite = false } = {}) {
  const h = rows.length, w = rows[0].length;
  const pad = outlineWhite ? 1 : 0;
  const c = document.createElement('canvas');
  c.width = w + pad * 2;
  c.height = h + pad * 2;
  const g = c.getContext('2d');
  const grid = Array.from({ length: h }, (_, r) =>
    Array.from({ length: w }, (_, col) => {
      const ch = rows[r][flipX ? (w - 1 - col) : col];
      return ch && ch !== '.' ? (palette[ch] || null) : null;
    })
  );
  if (outlineWhite) {
    g.fillStyle = '#ffffff';
    for (let r = 0; r < h; r++) {
      for (let col = 0; col < w; col++) {
        if (grid[r][col]) continue;
        const adj = (r > 0 && grid[r - 1][col]) || (r < h - 1 && grid[r + 1][col]) ||
                    (col > 0 && grid[r][col - 1]) || (col < w - 1 && grid[r][col + 1]);
        if (adj) g.fillRect(col + pad, r + pad, 1, 1);
      }
    }
  }
  for (let r = 0; r < h; r++) {
    for (let col = 0; col < w; col++) {
      if (grid[r][col]) {
        g.fillStyle = grid[r][col];
        g.fillRect(col + pad, r + pad, 1, 1);
      }
    }
  }
  return c;
}

export function getCharSprite(agent, dir, pose, frameIdx, highlight = false) {
  const key = `${agent.id}|${dir}|${pose}|${frameIdx}|${highlight ? 1 : 0}`;
  if (spriteCache.has(key)) return spriteCache.get(key);

  let mat, flipX = false;
  if (agent.isRocki) {
    mat = (pose === 'walk' && frameIdx % 2 === 1) ? ROCKI_DOWN_HOP : ROCKI_DOWN_IDLE;
    flipX = dir === 'left';
  } else if (dir === 'up') {
    mat = CHAR_UP_IDLE;
  } else if (dir === 'left' || dir === 'right') {
    mat = (pose === 'walk' && frameIdx % 2 === 1) ? CHAR_SIDE_WALK : CHAR_SIDE_IDLE;
    flipX = dir === 'left';
  } else {
    if (pose === 'walk') mat = frameIdx % 2 === 0 ? CHAR_DOWN_WALK1 : CHAR_DOWN_WALK2;
    else mat = CHAR_DOWN_IDLE;
  }

  const pal = agent.isRocki ? {
    O: '#1b1422', K: '#f2541b', k: '#ff7d47', W: '#ffffff', E: '#1b1422',
    Y: '#ffd166', B: '#1A3BB0', P: '#24202b',
  } : {
    O: '#1b1422',
    H: agent.hair, h: agent.hairHi || agent.hair,
    S: agent.skin || '#f4c599', s: agent.skinShade || '#d69c6d',
    E: '#1b1422', W: '#ffffff',
    C: agent.shirt, c: agent.shirtShade || agent.shirt,
    T: agent.accent || '#ffffff',
    P: agent.pants || '#2e3852', p: '#1f263b',
    B: '#2b1e1b',
  };

  // Animación de manos tecleando o parpadeo
  let rows = mat;
  if (!agent.isRocki && pose === 'work' && frameIdx % 2 === 1 && dir === 'down') {
    rows = [...mat];
    rows[12] = '..OOSCCCTTCCSOO.';
    rows[13] = '..OOSCCCCCCCSOO.';
  }
  const spr = renderMatrixToCanvas(rows, pal, { flipX, outlineWhite: highlight });
  spriteCache.set(key, spr);
  return spr;
}

// ———————————————————— PROPS & MUEBLES 16-BIT PIXEL ART (NATIVE 16px TILE SCALE) ————————————————————
export function drawPokemonBackground(ctx, W, H, theme, limaTimeStr, tick) {
  const T = 16;
  if (theme === 'pokemon') {
    // 1. Piso de baldosas celeste Pokémon Center / Wasi Bonsai (rows 2..13)
    for (let r = 2; r < 14; r++) {
      for (let c = 0; c < 25; c++) {
        const x = c * T, y = r * T;
        ctx.fillStyle = ((r + c) % 2 === 0) ? '#9fe4ef' : '#95dce8';
        ctx.fillRect(x, y, T, T);
        // Sutil brillo esquina superior izquierda + junta celeste más oscura
        ctx.fillStyle = '#b4edf5';
        ctx.fillRect(x + 1, y + 1, T - 2, 1);
        ctx.fillStyle = '#6ec2d3';
        ctx.fillRect(x, y + T - 1, T, 1);
        ctx.fillRect(x + T - 1, y, 1, T);
      }
    }
    // Sombra proyectada por la pared superior sobre la fila 2
    ctx.fillStyle = 'rgba(20, 48, 72, 0.16)';
    ctx.fillRect(0, 2 * T, W, 4);

    // 2. Pared superior amarilla Pokémon Lab (rows 0..1) + zócalo morado
    ctx.fillStyle = '#f2da74';
    ctx.fillRect(0, 0, W, 27);
    ctx.fillStyle = '#e5c858';
    for (let x = 0; x < W; x += 16) ctx.fillRect(x, 0, 1, 27);
    ctx.fillStyle = '#f8e694';
    ctx.fillRect(0, 1, W, 2);
    // Zócalo morado intenso (#4b265c) igual que Wasi Bonsai!
    ctx.fillStyle = '#1b1422'; ctx.fillRect(0, 26, W, 1);
    ctx.fillStyle = '#693780'; ctx.fillRect(0, 27, W, 2);
    ctx.fillStyle = '#482359'; ctx.fillRect(0, 29, W, 3);
    ctx.fillStyle = '#1b1422'; ctx.fillRect(0, 31, W, 1);

    // 3. Letrero superior central "KUOTA GROWTH HQ" (verde oscuro con marco madera)
    const sx = 148, sy = 2, sw = 104, sh = 21;
    ctx.fillStyle = '#1b1422'; ctx.fillRect(sx, sy, sw, sh);
    ctx.fillStyle = '#5c3822'; ctx.fillRect(sx + 1, sy + 1, sw - 2, sh - 2);
    ctx.fillStyle = '#14261c'; ctx.fillRect(sx + 3, sy + 3, sw - 6, sh - 6);
    ctx.fillStyle = '#203b2c'; ctx.fillRect(sx + 4, sy + 4, sw - 8, 2);
    drawPixelText(ctx, 'KUOTA GROWTH HQ', sx + sw / 2, sy + 9, '#9ef0a8', { align: 'center' });

    // 4. Reloj redondo pixel en la pared derecha (hora Lima en vivo, contorno circular paso 2px!)
    const clkX = 279, clkY = 14;
    ctx.fillStyle = '#1b1422';
    ctx.fillRect(clkX - 14, clkY - 6, 28, 12);
    ctx.fillRect(clkX - 13, clkY - 9, 26, 18);
    ctx.fillRect(clkX - 11, clkY - 11, 22, 22);
    ctx.fillRect(clkX - 8, clkY - 12, 16, 24);
    ctx.fillStyle = '#d4dae3';
    ctx.fillRect(clkX - 13, clkY - 6, 26, 12);
    ctx.fillRect(clkX - 12, clkY - 8, 24, 16);
    ctx.fillRect(clkX - 10, clkY - 10, 20, 20);
    ctx.fillRect(clkX - 7, clkY - 11, 14, 22);
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(clkX - 11, clkY - 6, 22, 12);
    ctx.fillRect(clkX - 10, clkY - 8, 20, 16);
    ctx.fillRect(clkX - 8, clkY - 9, 16, 18);
    drawPixelText(ctx, limaTimeStr, clkX, clkY - 2, '#1b1422', { align: 'center' });

    // 5. Libreros coloridos estilo Pokémon en la pared superior izquierda y derecha!
    drawBookshelf(ctx, 28, 3);
    drawBookshelf(ctx, 310, 3);

    // 6. Alfombra roja de Coordinador debajo del escritorio superior central
    const rx = 164, ry = 80, rw = 72, rh = 19;
    ctx.fillStyle = 'rgba(20,40,60,.22)'; ctx.fillRect(rx + 2, ry + 2, rw, rh);
    ctx.fillStyle = '#8c1d24'; ctx.fillRect(rx, ry, rw, rh);
    ctx.fillStyle = '#e03e45'; ctx.fillRect(rx + 1, ry + 1, rw - 2, rh - 4);
    ctx.fillStyle = '#f25c63'; ctx.fillRect(rx + 2, ry + 2, rw - 4, 2);
    ctx.fillStyle = '#b52830'; ctx.fillRect(rx + 1, ry + rh - 3, rw - 2, 2);

    // 7. Puerta corrediza azul de entrada (esquina inferior derecha — entran subagentes!)
    const dx = 354, dy = 180, dw = 34, dh = 40;
    ctx.fillStyle = '#1b1422'; ctx.fillRect(dx, dy, dw, dh);
    ctx.fillStyle = '#2458c4'; ctx.fillRect(dx + 1, dy + 1, dw - 2, dh - 2);
    ctx.fillStyle = '#3c7df0'; ctx.fillRect(dx + 3, dy + 3, dw - 6, dh - 6);
    ctx.fillStyle = '#73b0ff'; ctx.fillRect(dx + 4, dy + 4, 6, dh - 8);
    ctx.fillStyle = '#1b1422'; ctx.fillRect(dx + dw - 6, dy + 16, 2, 8);
    drawPixelText(ctx, 'IN', dx + dw / 2, dy + 31, '#dbeafe', { align: 'center' });

    // 8. Props perimetrales icónicos de Wasi Bonsai / Kuota Lab
    drawPottedPlant(ctx, 8, 22);
    drawPottedPlant(ctx, 374, 48);
    drawServerPrinter(ctx, 10, 82, tick);
    drawWaterCooler(ctx, 10, 146);
    drawBonsaiStand(ctx, 362, 118);
  } else {
    // THEME 2: PIXEL AGENTS COZY (madera + cocina clara arriba derecha + alfombra lounge azul limpia!)
    // Piso madera cálido completo de base
    for (let r = 2; r < 14; r++) {
      for (let c = 0; c < 25; c++) {
        const x = c * T, y = r * T;
        ctx.fillStyle = (c % 2 === 0) ? '#9e6b40' : '#946238';
        ctx.fillRect(x, y, T, T);
        ctx.fillStyle = '#84542e';
        ctx.fillRect(x, y + T - 1, T, 1);
        ctx.fillRect(x + ((r % 2) * 8), y, 1, T);
      }
    }
    // Zona superior derecha: breakroom baldosa clara (cols 15..24, rows 2..5 — cero solape con escritorios!)
    for (let r = 2; r < 6; r++) {
      for (let c = 15; c < 25; c++) {
        const x = c * T, y = r * T;
        ctx.fillStyle = ((r + c) % 2 === 0) ? '#ded8d0' : '#d5cfc7';
        ctx.fillRect(x, y, T, T);
        ctx.fillStyle = '#c4bdb4';
        ctx.fillRect(x, y + T - 1, T, 1);
        ctx.fillRect(x + T - 1, y, 1, T);
      }
    }
    // Zona derecha: alfombra lounge azul petróleo (cols 15..24 rows 6..9, cols 17..24 rows 10..13 — sin cruzar SCHEDULER!)
    for (let r = 6; r < 14; r++) {
      const startCol = r >= 10 ? 17 : 15;
      for (let c = startCol; c < 25; c++) {
        const x = c * T, y = r * T;
        ctx.fillStyle = '#4f85a6';
        ctx.fillRect(x, y, T, T);
        if ((r + c) % 2 === 0) { ctx.fillStyle = '#578eb0'; ctx.fillRect(x + 2, y + 2, 12, 12); }
      }
    }
    // Paredes oscuras estilo Pixel Agents
    ctx.fillStyle = '#1b2230'; ctx.fillRect(0, 0, W, 32);
    ctx.fillStyle = '#2d3748'; ctx.fillRect(0, 6, W, 22);
    ctx.fillStyle = '#111622'; ctx.fillRect(0, 30, W, 2);
    // Borde limpio del breakroom + mostrador de café arriba derecha!
    ctx.fillStyle = '#243044'; ctx.fillRect(15 * T - 2, 32, 2, 64);
    ctx.fillStyle = '#243044'; ctx.fillRect(15 * T - 2, 95, 162, 2);
    // Cafetera + mesita breakroom en esquina superior derecha
    ctx.fillStyle = '#1b1422'; ctx.fillRect(306, 36, 44, 16);
    ctx.fillStyle = '#cfd7e3'; ctx.fillRect(307, 37, 42, 14);
    ctx.fillStyle = '#475569'; ctx.fillRect(310, 39, 10, 9);
    ctx.fillStyle = '#ef4444'; ctx.fillRect(313, 41, 4, 3);
    ctx.fillStyle = '#7c3f1d'; ctx.fillRect(326, 42, 6, 5);
    ctx.fillStyle = '#ffffff'; ctx.fillRect(336, 41, 6, 6);
    // Letrero Kuota + Reloj
    ctx.fillStyle = '#111827'; ctx.fillRect(148, 6, 104, 18);
    ctx.strokeStyle = '#2de2e6'; ctx.lineWidth = 1; ctx.strokeRect(148.5, 6.5, 103, 17);
    drawPixelText(ctx, 'KUOTA PIXEL HQ', 200, 12, '#ffe066', { align: 'center' });
    drawPixelText(ctx, limaTimeStr, 286, 12, '#93c5fd', { align: 'center' });

    drawBookshelf(ctx, 26, 4);
    drawBookshelf(ctx, 316, 4);
    drawPottedPlant(ctx, 8, 34);
    drawPottedPlant(ctx, 372, 34);
    drawWaterCooler(ctx, 254, 34);
    drawBonsaiStand(ctx, 362, 118);
    // Puerta azul
    ctx.fillStyle = '#1b1422'; ctx.fillRect(354, 180, 34, 40);
    ctx.fillStyle = '#2458c4'; ctx.fillRect(355, 181, 32, 38);
    ctx.fillStyle = '#3c7df0'; ctx.fillRect(357, 183, 28, 34);
    drawPixelText(ctx, 'IN', 371, 211, '#dbeafe', { align: 'center' });
  }
}

function drawBookshelf(ctx, x, y) {
  const w = 44, h = 24;
  ctx.fillStyle = '#1b1422'; ctx.fillRect(x, y, w, h);
  ctx.fillStyle = '#8b5a34'; ctx.fillRect(x + 1, y + 1, w - 2, h - 2);
  ctx.fillStyle = '#2b1b12'; ctx.fillRect(x + 3, y + 3, w - 6, 8);
  ctx.fillRect(x + 3, y + 13, w - 6, 8);
  const cols = ['#e63946', '#3a86ff', '#ffbe0b', '#2ec4b6', '#8338ec', '#fb5607', '#38b000', '#ff006e'];
  for (let row = 0; row < 2; row++) {
    const by = y + 4 + row * 10;
    for (let i = 0; i < 9; i++) {
      const bx = x + 4 + i * 4;
      ctx.fillStyle = cols[(i + row * 3) % cols.length];
      ctx.fillRect(bx, by, 3, 7);
      ctx.fillStyle = 'rgba(255,255,255,.35)';
      ctx.fillRect(bx, by, 1, 7);
    }
  }
}

function drawPottedPlant(ctx, x, y) {
  ctx.fillStyle = 'rgba(15,35,55,.22)'; ctx.fillRect(x + 2, y + 25, 14, 4);
  // Maceta cerámica blanca
  ctx.fillStyle = '#1b1422'; ctx.fillRect(x + 3, y + 16, 12, 11);
  ctx.fillStyle = '#d4dce6'; ctx.fillRect(x + 4, y + 17, 10, 9);
  ctx.fillStyle = '#ffffff'; ctx.fillRect(x + 4, y + 17, 4, 8);
  ctx.fillStyle = '#6c4224'; ctx.fillRect(x + 4, y + 17, 10, 2);
  // Hojas pixel lush verde
  const leaves = [
    [5, 0, 8, 5], [2, 4, 14, 7], [1, 9, 16, 7], [4, 14, 10, 3],
  ];
  ctx.fillStyle = '#1b1422';
  for (const [lx, ly, lw, lh] of leaves) ctx.fillRect(x + lx - 1, y + ly - 1, lw + 2, lh + 2);
  ctx.fillStyle = '#209c3b';
  for (const [lx, ly, lw, lh] of leaves) ctx.fillRect(x + lx, y + ly, lw, lh);
  ctx.fillStyle = '#53d669';
  ctx.fillRect(x + 5, y + 1, 5, 3); ctx.fillRect(x + 3, y + 5, 6, 3); ctx.fillRect(x + 3, y + 10, 7, 3);
}

function drawBonsaiStand(ctx, x, y) {
  ctx.fillStyle = 'rgba(15,35,55,.22)'; ctx.fillRect(x + 2, y + 36, 26, 5);
  // Mueble madera
  ctx.fillStyle = '#1b1422'; ctx.fillRect(x, y + 20, 28, 18);
  ctx.fillStyle = '#b8763e'; ctx.fillRect(x + 1, y + 21, 26, 6);
  ctx.fillStyle = '#8b4e23'; ctx.fillRect(x + 1, y + 27, 26, 10);
  ctx.fillStyle = '#693716'; ctx.fillRect(x + 3, y + 29, 22, 6);
  // Maceta terracota + tronco + copa bonsái pixel
  ctx.fillStyle = '#1b1422'; ctx.fillRect(x + 7, y + 15, 14, 7);
  ctx.fillStyle = '#c85a32'; ctx.fillRect(x + 8, y + 16, 12, 5);
  ctx.fillStyle = '#59331c'; ctx.fillRect(x + 13, y + 9, 3, 7); ctx.fillRect(x + 10, y + 10, 4, 2);
  ctx.fillStyle = '#1b1422'; ctx.fillRect(x + 4, y + 3, 19, 9); ctx.fillRect(x + 7, y, 13, 5);
  ctx.fillStyle = '#209c3b'; ctx.fillRect(x + 5, y + 4, 17, 7); ctx.fillRect(x + 8, y + 1, 11, 4);
  ctx.fillStyle = '#6ee777'; ctx.fillRect(x + 9, y + 2, 7, 2); ctx.fillRect(x + 6, y + 5, 6, 2);
}

function drawWaterCooler(ctx, x, y) {
  ctx.fillStyle = 'rgba(15,35,55,.22)'; ctx.fillRect(x + 2, y + 28, 16, 4);
  // Botellón azul transparente arriba
  ctx.fillStyle = '#1b1422'; ctx.fillRect(x + 4, y, 12, 11);
  ctx.fillStyle = '#68c8f5'; ctx.fillRect(x + 5, y + 1, 10, 9);
  ctx.fillStyle = '#bceaff'; ctx.fillRect(x + 6, y + 2, 3, 7);
  // Cuerpo blanco + llaves azul y roja
  ctx.fillStyle = '#1b1422'; ctx.fillRect(x + 2, y + 10, 16, 19);
  ctx.fillStyle = '#e7edf5'; ctx.fillRect(x + 3, y + 11, 14, 17);
  ctx.fillStyle = '#ffffff'; ctx.fillRect(x + 4, y + 11, 5, 16);
  ctx.fillStyle = '#2b8af0'; ctx.fillRect(x + 5, y + 16, 3, 3);
  ctx.fillStyle = '#f03e5e'; ctx.fillRect(x + 11, y + 16, 3, 3);
  ctx.fillStyle = '#9aa7b8'; ctx.fillRect(x + 4, y + 22, 12, 2);
}

function drawServerPrinter(ctx, x, y, tick) {
  ctx.fillStyle = 'rgba(15,35,55,.22)'; ctx.fillRect(x + 2, y + 22, 22, 4);
  ctx.fillStyle = '#1b1422'; ctx.fillRect(x, y, 24, 23);
  ctx.fillStyle = '#cfd7e3'; ctx.fillRect(x + 1, y + 1, 22, 21);
  ctx.fillStyle = '#303b4d'; ctx.fillRect(x + 3, y + 3, 18, 9);
  ctx.fillStyle = '#98a6ba'; ctx.fillRect(x + 4, y + 14, 16, 6);
  ctx.fillStyle = (tick % 30 < 15) ? '#2de2e6' : '#3fb27f';
  ctx.fillRect(x + 5, y + 16, 3, 2);
  ctx.fillStyle = '#f2541b';
  ctx.fillRect(x + 10, y + 16, 2, 2);
}

export function getDeskRect(desk) {
  const w = Math.max(desk.isVip ? 64 : 52, measurePixelText(desk.label) + 12);
  return { x: Math.round(desk.tx * 16), y: Math.round(desk.ty * 16), w, h: 22 };
}

// Escritorio de madera pixel art con monitor CRT + teclado + placa con texto bitmap!
export function drawDesk(ctx, desk, isWorking, isSelected, tick) {
  const { x, y, w, h } = getDeskRect(desk);

  // Sombra suave en el suelo
  ctx.fillStyle = 'rgba(15, 35, 55, 0.24)';
  ctx.fillRect(x + 2, y + h, w, 3);

  // Marco exterior negro 1px (igual que Wasi Bonsai)
  ctx.fillStyle = isSelected ? '#ffe066' : '#1b1422';
  ctx.fillRect(x - (isSelected ? 1 : 0), y - (isSelected ? 1 : 0), w + (isSelected ? 2 : 0), h + (isSelected ? 2 : 0));
  ctx.fillStyle = '#1b1422';
  ctx.fillRect(x, y, w, h);

  // Tapa superior crema-madera cálida (#e8c07a)
  ctx.fillStyle = '#e8c07a';
  ctx.fillRect(x + 1, y + 1, w - 2, 9);
  ctx.fillStyle = '#f4d599';
  ctx.fillRect(x + 1, y + 1, w - 2, 2);

  // Panel frontal madera oscura (#965428) con borde interior + placa de texto!
  ctx.fillStyle = '#1b1422';
  ctx.fillRect(x + 1, y + 10, w - 2, 1);
  ctx.fillStyle = '#a05a2c';
  ctx.fillRect(x + 1, y + 11, w - 2, 10);
  ctx.fillStyle = '#753d1a';
  ctx.fillRect(x + 3, y + 12, w - 6, 8);

  // Placa con el nombre del rol en tipografía pixel bitmap nítida
  drawPixelText(ctx, desk.label, x + w / 2, y + 14, '#ffe9b8', { align: 'center', shadow: '#3a1c0a' });

  // Mini teclado + papel + botoncitos sobre el escritorio (izquierda)
  ctx.fillStyle = '#fff8e1'; ctx.fillRect(x + 5, y + 4, 10, 4);
  ctx.fillStyle = '#9aa7b8'; ctx.fillRect(x + 6, y + 5, 8, 2);
  ctx.fillStyle = isWorking ? '#3fb27f' : '#d62839';
  ctx.fillRect(x + 18, y + 4, 3, 3);
  ctx.fillStyle = '#38bdf8';
  ctx.fillRect(x + 22, y + 4, 3, 3);

  // Monitor CRT pixel retro (derecha del escritorio, sobresaliendo arriba como en Wasi Bonsai!)
  const mx = x + w - 18, my = y - 8;
  ctx.fillStyle = '#1b1422'; ctx.fillRect(mx, my, 16, 14);
  ctx.fillStyle = '#d4dce6'; ctx.fillRect(mx + 1, my + 1, 14, 11);
  ctx.fillStyle = '#98a6ba'; ctx.fillRect(mx + 1, my + 11, 14, 2);
  // Base del monitor
  ctx.fillStyle = '#1b1422'; ctx.fillRect(mx + 4, my + 13, 8, 3);
  ctx.fillStyle = '#b4c0d0'; ctx.fillRect(mx + 5, my + 13, 6, 2);
  // Pantalla CRT (encendida animada cuando trabaja, gris oscura cuando libre)
  ctx.fillStyle = isWorking ? ((tick % 20 < 10) ? '#2de2e6' : '#38bdf8') : '#384152';
  ctx.fillRect(mx + 3, my + 3, 10, 7);
  if (isWorking) {
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(mx + 4, my + 4, 6, 1);
    ctx.fillStyle = '#1A3BB0';
    ctx.fillRect(mx + 4, my + 6, 8, 1);
    ctx.fillRect(mx + 4, my + 8, (tick % 14 < 7) ? 7 : 4, 1);
  } else {
    ctx.fillStyle = '#536075';
    ctx.fillRect(mx + 4, my + 4, 3, 2);
  }
}

// ———————————————————— BURBUJAS FLOTANTES (Zzz, ✓, WORK, ! ALERTA DORADA) ————————————————————
export function drawStatusBubble(ctx, x, y, kind, tick) {
  const bx = Math.round(x - 6), by = Math.round(y - 12 + Math.sin(tick * 0.1) * 1);
  ctx.fillStyle = '#1b1422'; ctx.fillRect(bx, by, 13, 10);
  ctx.fillStyle = '#ffffff'; ctx.fillRect(bx + 1, by + 1, 11, 8);
  if (kind === 'idle') {
    drawPixelText(ctx, 'Z', bx + 4, by + 2, '#475569');
  } else if (kind === 'done') {
    // Palomita verde pixel estilo Pixel Agents
    ctx.fillStyle = '#16a34a';
    ctx.fillRect(bx + 3, by + 5, 2, 2);
    ctx.fillRect(bx + 5, by + 6, 2, 2);
    ctx.fillRect(bx + 7, by + 4, 2, 2);
    ctx.fillRect(bx + 9, by + 2, 2, 2);
  } else if (kind === 'work') {
    const dot = Math.floor(tick / 8) % 3;
    for (let i = 0; i < 3; i++) {
      ctx.fillStyle = i === dot ? '#1A3BB0' : '#94a3b8';
      ctx.fillRect(bx + 3 + i * 3, by + 4, 2, 2);
    }
  }
}

export function drawAlertCallout(ctx, x, y, text, tick) {
  const w = Math.min(156, measurePixelText(text) + 12);
  const bx = Math.max(4, Math.min(400 - w - 4, Math.round(x - w / 2)));
  const by = Math.max(4, Math.round(y - 19 + Math.sin(tick * 0.12) * 1));
  // Marco dorado estilo RPG de Wasi Bonsai ("! ¿Tabla única de chats?")
  ctx.fillStyle = 'rgba(0,0,0,.22)'; ctx.fillRect(bx + 1, by + 1, w, 13);
  ctx.fillStyle = '#d99b1e'; ctx.fillRect(bx, by, w, 13);
  ctx.fillStyle = '#fffdf5'; ctx.fillRect(bx + 1, by + 1, w - 2, 11);
  // Puntita inferior apuntando al agente
  const px = Math.max(bx + 4, Math.min(bx + w - 6, Math.round(x - 2)));
  ctx.fillStyle = '#d99b1e'; ctx.fillRect(px, by + 13, 5, 2); ctx.fillRect(px + 1, by + 15, 3, 1);
  ctx.fillStyle = '#fffdf5'; ctx.fillRect(px + 1, by + 12, 3, 2);
  drawPixelText(ctx, text, bx + 5, by + 4, '#1b1422');
}
