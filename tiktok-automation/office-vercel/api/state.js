import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { requireOfficeSession } from './_auth.js';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const SNAPSHOT_PATH = path.join(HERE, 'crm-snapshot.json');

function normTitle(s) {
  return String(s || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/\([^)]*\)/g, '').replace(/\s+/g, ' ').trim();
}

function toLima(iso) {
  if (!iso) return null;
  try {
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) return null;
    return d.toLocaleString('es-PE', {
      timeZone: 'America/Lima',
      day: '2-digit',
      month: 'short',
      hour: '2-digit',
      minute: '2-digit',
      hour12: false,
    });
  } catch {
    return null;
  }
}

async function fetchSupabaseLive() {
  const url = (process.env.SUPABASE_URL || '').replace(/\/rest\/v1\/?$/, '').replace(/\/$/, '');
  const key = process.env.SUPABASE_SECRET_KEY || '';
  if (!url || !key) return null;
  const headers = { apikey: key, Authorization: `Bearer ${key}` };
  const [regRes, metRes] = await Promise.all([
    fetch(`${url}/rest/v1/registro?select=tipo,titulo,estado,url,responsable,updated_at&order=updated_at.desc`, { headers }),
    fetch(`${url}/rest/v1/metricas?select=item_id,fecha,vistas,likes,comentarios,compartidos,guardados&order=fecha.desc&limit=50`, { headers }),
  ]);
  const registro = regRes.ok ? await regRes.json() : [];
  const metricas = metRes.ok ? await metRes.json() : [];
  return { registro, metricas };
}

export default async function handler(req, res) {
  if (!requireOfficeSession(req, res)) return;
  const snap = fs.existsSync(SNAPSHOT_PATH)
    ? JSON.parse(fs.readFileSync(SNAPSHOT_PATH, 'utf8'))
    : { episodes: [], summary: { total: 0, published: 0, rendered: 0, covers: 0, scheduled: 0, scripts: 0, ideas: 0 } };

  let supabaseConnected = false;
  let liveNote = 'Snapshot sincronizado de Kuota Growth HQ.';
  const episodes = (snap.episodes || []).map(ep => ({
    ...ep,
    videoUrlLocal: null, // En Vercel se muestran las portadas 3:4 y los enlaces directos de TikTok
  }));

  try {
    const live = await fetchSupabaseLive();
    if (live) {
      supabaseConnected = true;
      const vidRows = (live.registro || []).filter(r => r.tipo === 'video');
      const ideasCount = (live.registro || []).filter(r => r.tipo === 'consejo' || r.tipo === 'noticia').length;
      const metById = {};
      for (const m of live.metricas || []) {
        if (!metById[m.item_id]) metById[m.item_id] = m;
      }

      for (const ep of episodes) {
        const key = normTitle(ep.title);
        const match = vidRows.find(r => {
          const rt = normTitle(r.titulo);
          return rt === key || rt.startsWith(key) || key.startsWith(rt);
        });
        if (match) {
          if (match.url) ep.url = match.url;
          if (match.estado) ep.status = match.estado;
          if (match.estado === 'Publicado' && !ep.publishedAtLima && match.updated_at) {
            ep.publishedAtLima = toLima(match.updated_at);
          }
        }
        const idMatch = (ep.url || '').match(/\/video\/(\d+)/);
        if (idMatch && metById[idMatch[1]]) {
          ep.views = metById[idMatch[1]].vistas ?? ep.views;
          ep.likes = metById[idMatch[1]].likes ?? ep.likes;
        }
      }

      snap.summary = {
        ...(snap.summary || {}),
        total: episodes.length,
        published: episodes.filter(e => e.status === 'Publicado').length,
        scheduled: episodes.filter(e => e.status === 'Programado').length,
        ideas: Math.max(ideasCount, snap.summary?.ideas || 0),
      };
      liveNote = `Supabase CRM en vivo (${vidRows.length} videos · ${live.metricas?.length || 0} fotos de métricas).`;
      snap.updatedAt = new Date().toISOString();
      snap.updatedAtLima = toLima(snap.updatedAt);
    }
  } catch {
    liveNote = 'Modo snapshot (sincronización remota no disponible).';
  }

  res.status(200).json({
    ...snap,
    episodes,
    supabaseEnvExists: supabaseConnected,
    cloudMode: true,
    activeJobs: {},
    externalSessions: [{ source: 'vercel-cloud', project: 'kuota-growth-hq', lastSeenMs: Date.now() }],
    activityLog: [
      { ts: new Date().toISOString(), agent: 'kuota-crm', level: 'ok', msg: liveNote },
      { ts: new Date().toISOString(), agent: 'kuota-tiktok-publisher', level: 'ok', msg: `Cuenta @kuota.pro: ${snap.summary?.published || 0} publicados · Temporada 1 (${snap.summary?.rendered || 10}/10 renderizados).` },
      { ts: new Date().toISOString(), agent: 'kuota-scheduler', level: 'info', msg: 'Cronograma desigual America/Lima activo en KuotaGrowthScheduler (Windows) + TikTok Studio.' },
    ],
  });
}
