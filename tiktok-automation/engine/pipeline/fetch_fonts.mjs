// fetch_fonts.mjs — Descarga las fuentes OFL (Google Fonts) del estilo Sci-Fi Sitcom Toon para render 100% local/offline
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const FONTS_DIR = path.resolve(HERE, '../kuota-toon/fonts');
fs.mkdirSync(FONTS_DIR, { recursive: true });

// Mismas versiones OFL que Lemo-Opuscar Sci-Fi Toon (incluye latin-ext para tildes y ñ en español)
const FONTS = [
  ['baloo2.woff2', 'https://fonts.gstatic.com/s/baloo2/v23/wXKrE3kTposypRyd51jcAM4olXc.woff2'],
  ['baloo2-ext.woff2', 'https://fonts.gstatic.com/s/baloo2/v23/wXKrE3kTposypRyd51jcAAgolXc.woff2'],
  ['titanone.woff2', 'https://fonts.gstatic.com/s/titanone/v17/mFTzWbsGxbbS_J5cQcjClDgm-khykw.woff2'],
  ['titanone-ext.woff2', 'https://fonts.gstatic.com/s/titanone/v17/mFTzWbsGxbbS_J5cQcjClDgm-khykw.woff2'],
  ['vt323.woff2', 'https://fonts.gstatic.com/s/vt323/v18/pxiKyp0ihIEF2isfFJXUdVNF.woff2'],
  ['bungee.woff2', 'https://fonts.gstatic.com/s/bungee/v17/N0bU2SZBIuF2PU_0DXR1C9zfmQ.woff2'],
];

// Better: query Google Fonts CSS2 API with modern woff2 User-Agent so we get BOTH latin AND latin-ext (á, é, í, ó, ú, ñ, ¿, ¡, °)!
const CSS_FAMILIES = [
  { name: 'Baloo 2', weight: '800', slug: 'baloo2-800', url: 'https://fonts.googleapis.com/css2?family=Baloo+2:wght@700;800&display=swap' },
  { name: 'Titan One', weight: '400', slug: 'titanone', url: 'https://fonts.googleapis.com/css2?family=Titan+One&display=swap' },
  { name: 'VT323', weight: '400', slug: 'vt323', url: 'https://fonts.googleapis.com/css2?family=VT323&display=swap' },
  { name: 'Bungee', weight: '400', slug: 'bungee', url: 'https://fonts.googleapis.com/css2?family=Bungee&display=swap' },
];

const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

async function downloadAll() {
  const cssBlocks = [];
  for (const fam of CSS_FAMILIES) {
    const res = await fetch(fam.url, { headers: { 'User-Agent': UA } });
    if (!res.ok) throw new Error(`Google Fonts CSS ${fam.name}: HTTP ${res.status}`);
    let css = await res.text();
    // Parse @font-face blocks and keep latin + latin-ext (needed for Spanish áéíóúñ¿¡)
    const blocks = css.match(/\/\*[^*]*\*\/\s*@font-face\s*\{[^}]+\}/g) || css.match(/@font-face\s*\{[^}]+\}/g) || [];
    let idx = 0;
    for (const blk of blocks) {
      const comment = (blk.match(/\/\*\s*([^*]+?)\s*\*\//) || [, 'latin'])[1].toLowerCase();
      if (!['latin', 'latin-ext'].includes(comment)) continue;
      const mUrl = blk.match(/url\((https:\/\/[^)]+\.woff2)\)/);
      if (!mUrl) continue;
      const file = `${fam.slug}-${comment}-${idx++}.woff2`;
      const dest = path.join(FONTS_DIR, file);
      if (!fs.existsSync(dest) || fs.statSync(dest).size < 1000) {
        const fr = await fetch(mUrl[1], { headers: { 'User-Agent': UA } });
        if (!fr.ok) throw new Error(`Download ${mUrl[1]}: HTTP ${fr.status}`);
        fs.writeFileSync(dest, Buffer.from(await fr.arrayBuffer()));
        console.log('✓', file);
      } else {
        console.log('·', file, '(cached)');
      }
      cssBlocks.push(blk.replace(mUrl[1], file));
    }
  }
  fs.writeFileSync(path.join(FONTS_DIR, 'fonts.css'), cssBlocks.join('\n\n') + '\n', 'utf8');
  console.log('✓ fonts.css written with latin + latin-ext Spanish glyph support!');
}

downloadAll().catch(err => {
  console.error('fetch_fonts failed:', err);
  process.exit(1);
});
