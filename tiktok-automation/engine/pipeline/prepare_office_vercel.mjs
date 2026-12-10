// prepare_office_vercel.mjs — Empaqueta la Oficina Pokémon GBA completa en office-vercel/ lista para `vercel --prod`
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { buildCrmState } from './sync_crm.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '../..');
const OUT = path.join(ROOT, 'office-vercel');
const PUB = path.join(OUT, 'public');

fs.mkdirSync(path.join(PUB, 'fonts'), { recursive: true });
fs.mkdirSync(path.join(PUB, 'renders'), { recursive: true });
fs.mkdirSync(path.join(OUT, 'api'), { recursive: true });

for (const f of ['index.html', 'engine.js', 'sprites.js']) {
  fs.copyFileSync(path.join(ROOT, 'office', f), path.join(PUB, f));
}

const fontSrc = path.join(ROOT, 'engine/kuota-toon/fonts/vt323-latin-1.woff2');
if (fs.existsSync(fontSrc)) fs.copyFileSync(fontSrc, path.join(PUB, 'fonts/vt323-latin-1.woff2'));

const rendersRoot = path.join(ROOT, 'Videos_redes/Renders');
let coversCopied = 0;
if (fs.existsSync(rendersRoot)) {
  for (const d of fs.readdirSync(rendersRoot, { withFileTypes: true })) {
    if (!d.isDirectory()) continue;
    const cov = path.join(rendersRoot, d.name, 'cover-tiktok.jpg');
    if (fs.existsSync(cov)) {
      const dstDir = path.join(PUB, 'renders', d.name);
      fs.mkdirSync(dstDir, { recursive: true });
      fs.copyFileSync(cov, path.join(dstDir, 'cover-tiktok.jpg'));
      coversCopied++;
    }
  }
}

const { state } = buildCrmState();
// Limpiar rutas de disco locales antes de subir el snapshot a Vercel
const cleanState = {
  ...state,
  episodes: (state.episodes || []).map(e => ({ ...e, videoUrlLocal: null })),
};
fs.writeFileSync(path.join(OUT, 'api/crm-snapshot.json'), JSON.stringify(cleanState, null, 2), 'utf8');
console.log(`✅ office-vercel preparado: index/engine/sprites + ${coversCopied} portadas 3:4 + crm-snapshot.json`);
