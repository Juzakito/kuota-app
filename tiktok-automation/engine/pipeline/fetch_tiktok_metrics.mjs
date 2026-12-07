// fetch_tiktok_metrics.mjs — Recolector de métricas orgánicas de TikTok Business API v1.3 para kuota-analista y el CRM.
// Lee /open_api/v1.3/business/video/list/ + /open_api/v1.3/business/get/, genera Videos_redes/metricas-latest.json
// con el esquema exacto de blogcontent.py metricas, calcula el rendimiento por hora Lima y empuja al CRM.
//
// Uso:
//   node engine/pipeline/fetch_tiktok_metrics.mjs                # consulta TikTok Business API v1.3 y guarda en CRM
//   node engine/pipeline/fetch_tiktok_metrics.mjs --from-receipts # genera snapshot local desde recibos publicados
import fs from 'fs';
import path from 'path';
import { spawnSync } from 'child_process';
import { fileURLToPath } from 'url';
import { getValidBusinessAuth } from './tiktok_auth.mjs';
import { buildCrmState, toLima } from './sync_crm.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '../..');
const BIZ_API = 'https://business-api.tiktok.com/open_api/v1.3';
const OUT_FILE = path.join(ROOT, 'Videos_redes/metricas-latest.json');
const PY = fs.existsSync(path.join(ROOT, '.venv/Scripts/python.exe'))
  ? path.join(ROOT, '.venv/Scripts/python.exe')
  : (fs.existsSync(path.join(ROOT, '.venv/bin/python')) ? path.join(ROOT, '.venv/bin/python') : 'python');

const RETENTION_SECS = ['1', '3', '5', '10', '15', '30', '60'];

function summarizeRetention(raw) {
  if (!Array.isArray(raw)) return undefined;
  const out = {};
  for (const pt of raw) {
    const s = String(Math.round(Number(pt.second ?? pt.time ?? -1)));
    if (RETENTION_SECS.includes(s) && pt.percentage != null) out[s] = Number(pt.percentage);
  }
  return Object.keys(out).length ? out : undefined;
}

function summarizeSources(raw) {
  if (!Array.isArray(raw)) return undefined;
  const out = {};
  for (const s of raw) {
    const val = Number(s.percentage ?? s.value ?? 0);
    if (s.impression_source && val > 0) out[s.impression_source] = val;
  }
  return Object.keys(out).length ? out : undefined;
}

async function bizGet(endpoint, token, params) {
  const q = new URLSearchParams(params).toString();
  const res = await fetch(`${BIZ_API}${endpoint}?${q}`, {
    method: 'GET',
    headers: { 'Access-Token': token },
  });
  const json = await res.json();
  if (!res.ok || (json.code != null && json.code !== 0)) {
    throw new Error(`TikTok Business API ${endpoint} (${res.status}): ${json.message || JSON.stringify(json)}`);
  }
  return json.data || {};
}

async function fetchFromBusinessApi() {
  const { accessToken, businessId } = await getValidBusinessAuth();
  if (!businessId) throw new Error('Falta TIKTOK_BUSINESS_ID. Corre npm run tiktok:connect primero.');

  const videoFields = [
    'item_id', 'create_time', 'caption', 'share_url', 'video_duration',
    'video_views', 'likes', 'comments', 'shares', 'favorites',
    'new_followers', 'average_time_watched', 'full_video_watched_rate',
    'video_view_retention', 'impression_sources',
  ];

  const videos = [];
  let cursor = null;
  for (let page = 0; page < 5; page++) {
    const params = { business_id: businessId, fields: JSON.stringify(videoFields), max_count: '20' };
    if (cursor) params.cursor = String(cursor);
    const data = await bizGet('/business/video/list/', accessToken, params);
    for (const v of data.videos || []) {
      const retencion = summarizeRetention(v.video_view_retention);
      const fuentes = summarizeSources(v.impression_sources);
      videos.push({
        item_id: String(v.item_id),
        create_time: String(v.create_time),
        caption: v.caption || '',
        share_url: v.share_url || `https://www.tiktok.com/@kuota.pro/video/${v.item_id}`,
        video_duration: v.video_duration,
        video_views: v.video_views,
        likes: v.likes,
        comments: v.comments,
        shares: v.shares,
        favorites: v.favorites,
        new_followers: v.new_followers,
        average_time_watched: v.average_time_watched,
        full_video_watched_rate: v.full_video_watched_rate,
        ...(retencion ? { retencion } : {}),
        ...(fuentes ? { fuentes } : {}),
      });
    }
    if (!data.has_more || !data.cursor) break;
    cursor = data.cursor;
  }

  // Últimos 14 días hasta ayer
  const end = new Date(Date.now() - 86400e3);
  const start = new Date(end.getTime() - 13 * 86400e3);
  const fmt = d => d.toISOString().slice(0, 10);
  const acctFields = ['video_views', 'unique_video_views', 'likes', 'comments', 'shares', 'profile_views', 'followers_count'];
  const acct = await bizGet('/business/get/', accessToken, {
    business_id: businessId,
    start_date: fmt(start),
    end_date: fmt(end),
    fields: JSON.stringify(acctFields),
  });
  return { videos, cuenta: acct.metrics || [] };
}

function buildFromLocalReceipts() {
  const { state } = buildCrmState();
  const videos = state.episodes
    .filter(e => e.status === 'Publicado' && e.itemId)
    .map(e => ({
      item_id: e.itemId,
      create_time: String(Math.floor(new Date(e.publishedAt).getTime() / 1000)),
      caption: e.caption,
      share_url: e.url,
      video_duration: e.durationSec || 60,
      video_views: e.views ?? 0,
      likes: e.likes ?? 0,
      comments: 0,
      shares: 0,
      favorites: 0,
    }));
  return { videos, cuenta: [] };
}

async function main() {
  const fromReceipts = process.argv.includes('--from-receipts');
  const payload = fromReceipts ? buildFromLocalReceipts() : await fetchFromBusinessApi();
  fs.mkdirSync(path.dirname(OUT_FILE), { recursive: true });
  fs.writeFileSync(OUT_FILE, JSON.stringify(payload, null, 2), 'utf8');
  console.log(`✅ Métricas guardadas en ${OUT_FILE} (${payload.videos.length} videos, ${payload.cuenta.length} días de cuenta)`);

  // Análisis rápido por hora Lima
  const byHour = {};
  for (const v of payload.videos) {
    const iso = new Date(Number(v.create_time) * 1000).toISOString();
    const h = toLima(iso)?.hour;
    if (h == null) continue;
    const key = `${String(h).padStart(2, '0')}:00`;
    (byHour[key] = byHour[key] || []).push(Number(v.video_views || 0));
  }
  if (Object.keys(byHour).length) {
    console.log('\n📊 Vistas promedio por hora de subida (America/Lima):');
    for (const [h, arr] of Object.entries(byHour).sort()) {
      const avg = Math.round(arr.reduce((a, b) => a + b, 0) / arr.length);
      console.log(`   ${h} Lima -> ${avg} vistas prom. (${arr.length} video(s))`);
    }
  }

  // Empujar a Supabase CRM si existe .claude/scripts/.env
  if (fs.existsSync(path.join(ROOT, '.claude/scripts/.env')) && payload.videos.length) {
    const r = spawnSync(PY, ['-X', 'utf8', path.join(ROOT, '.claude/scripts/blogcontent.py'), 'metricas', OUT_FILE], {
      cwd: ROOT,
      stdio: 'inherit',
    });
    if (r.status !== 0) process.exit(r.status || 1);
  }
  buildCrmState();
}

main().catch(err => {
  console.error('✗ Error en fetch_tiktok_metrics:', err.message);
  process.exit(1);
});
