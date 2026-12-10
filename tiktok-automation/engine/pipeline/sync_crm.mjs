// sync_crm.mjs — Sincroniza el estado local de Kuota (ideas, guiones, renders, horarios Lima y recibos publicados)
// hacia Videos_redes/crm-state.json (siempre) y hacia Supabase CRM (cuando existe .claude/scripts/.env).
//
// Uso:
//   node engine/pipeline/sync_crm.mjs
import fs from 'fs';
import path from 'path';
import { spawnSync } from 'child_process';
import { fileURLToPath } from 'url';
import { getConfig, ENV_TIKTOK } from './tiktok_auth.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '../..');
const PY = fs.existsSync(path.join(ROOT, '.venv/Scripts/python.exe'))
  ? path.join(ROOT, '.venv/Scripts/python.exe')
  : (fs.existsSync(path.join(ROOT, '.venv/bin/python')) ? path.join(ROOT, '.venv/bin/python') : 'python');

export function toLima(iso) {
  if (!iso) return null;
  try {
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) return null;
    const text = d.toLocaleString('es-PE', {
      timeZone: 'America/Lima',
      day: '2-digit',
      month: 'short',
      hour: '2-digit',
      minute: '2-digit',
      hour12: false,
    });
    const hour = Number(new Intl.DateTimeFormat('en-US', {
      timeZone: 'America/Lima',
      hour: '2-digit',
      hour12: false,
    }).format(d)) % 24;
    return { text, hour };
  } catch {
    return null;
  }
}

function readJsonSafe(p, fallback = null) {
  try {
    return fs.existsSync(p) ? JSON.parse(fs.readFileSync(p, 'utf8')) : fallback;
  } catch {
    return fallback;
  }
}

export function buildCrmState() {
  const guionesDir = path.join(ROOT, 'Videos_redes/Guiones');
  const rendersDir = path.join(ROOT, 'Videos_redes/Renders');
  const episodesDir = path.join(ROOT, 'episodes');
  const schedule = readJsonSafe(path.join(ROOT, 'Videos_redes/schedule.json'), { slots: [] });
  const slotMap = Object.fromEntries((schedule.slots || []).map(s => [s.slug, s]));
  const metricsData = readJsonSafe(path.join(ROOT, 'Videos_redes/metricas-latest.json'), { videos: [] });
  const metricsById = Object.fromEntries((metricsData.videos || []).map(v => [String(v.item_id), v]));

  // Contar ideas en consejos-financieros/ y news/
  let ideasCount = 0;
  for (const folder of ['consejos-financieros', 'news']) {
    const dir = path.join(ROOT, folder);
    if (!fs.existsSync(dir)) continue;
    for (const f of fs.readdirSync(dir).filter(x => x.endsWith('.md'))) {
      const txt = fs.readFileSync(path.join(dir, f), 'utf8');
      ideasCount += (txt.match(/^## \d+\./gm) || []).length;
    }
  }

  const guionFiles = fs.existsSync(guionesDir)
    ? fs.readdirSync(guionesDir).filter(x => x.endsWith('.md')).sort()
    : [];

  const episodes = [];
  for (const gf of guionFiles) {
    const slug = gf.replace(/\.md$/, '');
    const mdText = fs.readFileSync(path.join(guionesDir, gf), 'utf8');
    const mTitle = mdText.match(/^#\s+(?:Ejemplo:\s*)?(.+)$/m);
    const mFuente = mdText.match(/^\*\*Fuente:\*\*\s*(.+)$/m);
    const epJson = readJsonSafe(path.join(episodesDir, slug, 'episode.json'), {});
    const postJson = readJsonSafe(path.join(rendersDir, slug, 'tiktok-post.json'), null)
      || readJsonSafe(path.join(episodesDir, slug, 'tiktok-post.json'), {});
    const receipt = readJsonSafe(path.join(rendersDir, slug, 'publish-receipt.json'), null);
    const mp4Path = path.join(rendersDir, slug, `${slug}-tiktok-9x16.mp4`);
    const coverPath = path.join(rendersDir, slug, 'cover-tiktok.jpg');
    const hasRender = fs.existsSync(mp4Path);
    const hasCover = fs.existsSync(coverPath);
    const sizeMb = hasRender ? +(fs.statSync(mp4Path).size / 1024 / 1024).toFixed(2) : null;
    const slot = slotMap[slug] || null;

    const cleanTitle = (epJson.title || postJson.title || (mTitle ? mTitle[1].replace(/\s*\([^)]*\)\s*$/, '').trim() : slug));
    let epNum = epJson.episodeNum || postJson.episodeNum || null;
    if (!epNum && mFuente) {
      const mn = mFuente[1].match(/#(\d+)/);
      if (mn) epNum = Number(mn[1]);
    }
    if (!epNum) {
      if (slug === 'la-paca-rechazada') epNum = 1;
      else if (slug === 'sueldo-fijo-bodega') epNum = 2;
      else if (slug === 'el-cuaderno-fiado') epNum = 3;
    }

    let status = 'Guion';
    if (receipt) {
      status = ['PUBLISH_COMPLETE', 'PUBLISHED_UNDER_REVIEW'].includes(receipt.status) ? 'Publicado' : 'Borrador';
    } else if (slot?.scheduledAt) {
      status = hasRender ? 'Programado' : 'Guion';
    } else if (hasRender) {
      status = 'Renderizado';
    }

    const pubLima = toLima(receipt?.publishedAt);
    const schedLima = toLima(slot?.scheduledAt);
    const itemIdMatch = (receipt?.url || '').match(/\/video\/(\d+)/);
    const itemId = itemIdMatch ? itemIdMatch[1] : null;
    const vidMetrics = itemId ? metricsById[itemId] : null;

    episodes.push({
      num: epNum || 99,
      slug,
      title: cleanTitle,
      fuente: mFuente ? mFuente[1].trim() : (epJson.fuente || `Videos_redes/Guiones/${gf}`),
      status,
      hasScript: true,
      hasRender,
      hasCover,
      durationSec: postJson.durationSec || epJson.duration || null,
      sizeMb,
      publishedAt: receipt?.publishedAt || null,
      publishedAtLima: pubLima?.text || null,
      horaLima: pubLima?.hour ?? schedLima?.hour ?? null,
      scheduledAt: slot?.scheduledAt || null,
      scheduledAtLima: schedLima?.text || null,
      gapMinutesFromPrev: slot?.gapMinutesFromPrev ?? null,
      url: receipt?.url || null,
      itemId,
      views: vidMetrics?.video_views ?? null,
      likes: vidMetrics?.likes ?? null,
      caption: receipt?.caption || postJson.caption || '',
      hashtags: postJson.hashtags || [],
      coverUrlLocal: hasCover ? `/renders/${slug}/cover-tiktok.jpg` : null,
      videoUrlLocal: hasRender ? `/renders/${slug}/${slug}-tiktok-9x16.mp4` : null,
      contactSheetUrlLocal: fs.existsSync(path.join(rendersDir, slug, 'contact-sheet-1080x1920.jpg'))
        ? `/renders/${slug}/contact-sheet-1080x1920.jpg` : null,
    });
  }

  episodes.sort((a, b) => a.num - b.num || a.slug.localeCompare(b.slug));

  // Agrupación de publicaciones y slots por hora de Lima
  const hourlyMap = {};
  for (const ep of episodes) {
    if (ep.horaLima == null) continue;
    const key = `${String(ep.horaLima).padStart(2, '0')}:00`;
    if (!hourlyMap[key]) hourlyMap[key] = { hora: key, publicados: 0, programados: 0, vistas: 0 };
    if (ep.status === 'Publicado') {
      hourlyMap[key].publicados++;
      hourlyMap[key].vistas += Number(ep.views || 0);
    } else if (ep.scheduledAt) {
      hourlyMap[key].programados++;
    }
  }

  const supabaseEnvExists = fs.existsSync(path.join(ROOT, '.claude/scripts/.env'));
  const cfg = getConfig();

  const state = {
    updatedAt: new Date().toISOString(),
    updatedAtLima: toLima(new Date().toISOString())?.text,
    supabaseEnvExists,
    tiktokBusinessApi: {
      envExists: fs.existsSync(ENV_TIKTOK),
      hasAppId: Boolean(cfg.bizAppId),
      hasToken: Boolean(cfg.bizAccessToken),
      appName: 'Kuota TikTok Publisher',
      redirectUri: cfg.redirectUri,
    },
    summary: {
      total: episodes.length,
      ideas: ideasCount,
      scripts: episodes.length,
      rendered: episodes.filter(e => e.hasRender).length,
      covers: episodes.filter(e => e.hasCover).length,
      scheduled: episodes.filter(e => e.scheduledAt && e.status !== 'Publicado').length,
      published: episodes.filter(e => e.status === 'Publicado').length,
    },
    hourlyStats: Object.values(hourlyMap).sort((a, b) => a.hora.localeCompare(b.hora)),
    episodes,
  };

  const outPath = path.join(ROOT, 'Videos_redes/crm-state.json');
  fs.mkdirSync(path.dirname(outPath), { recursive: true });
  fs.writeFileSync(outPath, JSON.stringify(state, null, 2), 'utf8');
  return { state, outPath };
}

export function syncCrm({ pushSupabase = true } = {}) {
  const { state, outPath } = buildCrmState();
  let supabaseSynced = false;
  let supabaseMessage = 'Falta .claude/scripts/.env (SUPABASE_URL + SUPABASE_SECRET_KEY) para push remoto; estado local guardado.';

  if (pushSupabase && state.supabaseEnvExists) {
    const r = spawnSync(PY, ['-X', 'utf8', path.join(ROOT, '.claude/scripts/blogcontent.py'), 'sync-crm'], {
      cwd: ROOT,
      encoding: 'utf8',
    });
    if (r.status === 0) {
      supabaseSynced = true;
      supabaseMessage = (r.stdout || '').trim();
    } else {
      supabaseMessage = (r.stderr || r.stdout || 'Error en blogcontent.py sync-crm').trim();
    }
  }
  return { state, outPath, supabaseSynced, supabaseMessage };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const res = syncCrm({ pushSupabase: !process.argv.includes('--local-only') });
  console.log(`\n✅ CRM local actualizado: ${res.outPath}`);
  console.log(`   Resumen: ${res.state.summary.published} publicados | ${res.state.summary.rendered} renderizados | ${res.state.summary.covers} portadas | ${res.state.summary.scheduled} programados | ${res.state.summary.scripts} guiones | ${res.state.summary.ideas} ideas`);
  console.log(`   Supabase CRM: ${res.supabaseSynced ? '✅ SINCRONIZADO' : '⏳ PENDIENTE DE .env'} — ${res.supabaseMessage}\n`);
}
