// tiktok_publisher.mjs — Publicador automatizado de videos TikTok para Kuota
// Soporta 4 modos:
//   1) --mode business (DEFECTO para cuenta Business · https://business-api.tiktok.com/open_api/v1.3/business/video/publish/)
//      - Requiere URL HTTPS pública para `video_url` (soporta --video-url, TIKTOK_MEDIA_BASE_URL, --host supabase, --host github)
//      - Envía caption + hashtags, thumbnail_offset (sobre cover-tiktok.jpg embebida o frame del título),
//        custom_thumbnail_url (si hay URL de portada), is_brand_organic, is_branded_content, is_ai_generated y upload_draft (--draft)
//      - Hace polling a GET /open_api/v1.3/business/publish/status/?business_id=...&publish_id=<share_id>
//   2) --mode api    (TikTok Content Posting API v2 Direct Post · open.tiktokapis.com/v2/post/publish/video/init/)
//   3) --mode inbox  (TikTok Content Posting API v2 Borrador/Inbox · open.tiktokapis.com/v2/post/publish/inbox/video/init/)
//   4) --mode studio (TikTok Studio asistido en Chrome visible · sube MP4 + caption + hashtags + cover-tiktok.jpg)
//
// Uso:
//   node engine/pipeline/tiktok_publisher.mjs --episode la-paca-rechazada --mode business --dry-run
//   node engine/pipeline/tiktok_publisher.mjs --episode la-paca-rechazada --mode business --host github --draft --register
//   node engine/pipeline/tiktok_publisher.mjs --episode la-paca-rechazada --mode business --host supabase --register
//   node engine/pipeline/tiktok_publisher.mjs --batch --mode business --host github --register
import fs from 'fs';
import path from 'path';
import readline from 'readline';
import { execFileSync, spawnSync } from 'child_process';
import { fileURLToPath } from 'url';
import { chromium } from 'playwright-core';
import { getConfig, getValidAccessToken, getValidBusinessAuth, loadEnvFile } from './tiktok_auth.mjs';
import { generateCover } from './generate_cover.mjs';
import { syncCrm } from './sync_crm.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '../..');
const PY = fs.existsSync(path.join(ROOT, '.venv/Scripts/python.exe'))
  ? path.join(ROOT, '.venv/Scripts/python.exe')
  : 'python';

const CREATOR_API = 'https://open.tiktokapis.com/v2';
const BIZ_API = 'https://business-api.tiktok.com/open_api/v1.3';
const MAX_CAPTION_LEN = 2200;
const MAX_SINGLE_CHUNK = 64 * 1024 * 1024;
const MULTI_CHUNK_SIZE = 10 * 1024 * 1024;

function findExe(name) {
  const envKey = name.toUpperCase() + '_PATH';
  if (process.env[envKey] && fs.existsSync(process.env[envKey])) return process.env[envKey];
  try {
    const out = execFileSync(process.platform === 'win32' ? 'where' : 'which', [name], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim().split(/\r?\n/)[0];
    if (out && fs.existsSync(out)) return out;
  } catch {}
  if (process.platform === 'win32') {
    const local = process.env.LOCALAPPDATA || '';
    const link = path.join(local, 'Microsoft/WinGet/Links', `${name}.exe`);
    if (fs.existsSync(link)) return link;
    const pkgs = path.join(local, 'Microsoft/WinGet/Packages');
    if (fs.existsSync(pkgs)) {
      const stack = [pkgs];
      while (stack.length) {
        const cur = stack.pop();
        for (const ent of fs.readdirSync(cur, { withFileTypes: true })) {
          const p = path.join(cur, ent.name);
          if (ent.isFile() && ent.name.toLowerCase() === `${name}.exe`) return p;
          if (ent.isDirectory() && (cur !== pkgs || ent.name.toLowerCase().includes('ffmpeg'))) stack.push(p);
        }
      }
    }
  }
  throw new Error(`No se encontró ${name}. Instálalo con: winget install Gyan.FFmpeg`);
}

function findChrome() {
  if (process.env.PLAYWRIGHT_CHROME && fs.existsSync(process.env.PLAYWRIGHT_CHROME)) return process.env.PLAYWRIGHT_CHROME;
  const local = process.env.LOCALAPPDATA || '';
  for (const cand of [
    'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
    'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe',
    path.join(local, 'Google\\Chrome\\Application\\chrome.exe'),
  ]) {
    if (fs.existsSync(cand)) return cand;
  }
  return undefined;
}

function probeVideo(mp4Path) {
  const ffprobe = findExe('ffprobe');
  const raw = execFileSync(ffprobe, ['-v', 'error', '-print_format', 'json', '-show_format', '-show_streams', mp4Path], { encoding: 'utf8' });
  const info = JSON.parse(raw);
  const v = (info.streams || []).find(s => s.codec_type === 'video') || {};
  const a = (info.streams || []).find(s => s.codec_type === 'audio') || {};
  return {
    sizeBytes: fs.statSync(mp4Path).size,
    durationSec: parseFloat(info.format?.duration || '0'),
    width: v.width || 0,
    height: v.height || 0,
    videoCodec: v.codec_name || 'unknown',
    audioCodec: a.codec_name || 'none',
  };
}

export function buildCaptionAndHashtags(post, extraTags = []) {
  const rawTags = [...(post.hashtags || []), ...extraTags]
    .map(t => String(t).trim())
    .filter(Boolean)
    .map(t => (t.startsWith('#') ? t : `#${t.replace(/\s+/g, '')}`));
  const seen = new Set();
  const hashtags = [];
  for (const t of rawTags) {
    const k = t.toLowerCase();
    if (!seen.has(k)) { seen.add(k); hashtags.push(t); }
  }
  const baseCaption = String(post.caption || post.title || '').trim();
  const hashBlock = hashtags.join(' ');
  const combined = hashBlock ? `${baseCaption}\n\n${hashBlock}` : baseCaption;
  if (combined.length <= MAX_CAPTION_LEN) return { fullText: combined, caption: baseCaption, hashtags };
  const avail = Math.max(40, MAX_CAPTION_LEN - hashBlock.length - 4);
  return {
    fullText: `${baseCaption.slice(0, avail).trim()}…\n\n${hashBlock}`.slice(0, MAX_CAPTION_LEN),
    caption: baseCaption.slice(0, avail).trim() + '…',
    hashtags,
  };
}

export function computeChunkPlan(videoSize) {
  if (videoSize <= MAX_SINGLE_CHUNK) return { video_size: videoSize, chunk_size: videoSize, total_chunk_count: 1 };
  const chunkSize = MULTI_CHUNK_SIZE;
  return { video_size: videoSize, chunk_size: chunkSize, total_chunk_count: Math.floor(videoSize / chunkSize) };
}

function buildUploadVideoWithEmbeddedCover(srcMp4, coverJpg, outMp4, srcDurationSec) {
  const ffmpeg = findExe('ffmpeg');
  const tailDur = 0.25;
  fs.mkdirSync(path.dirname(outMp4), { recursive: true });
  const args = [
    '-y', '-loglevel', 'error',
    '-i', srcMp4,
    '-loop', '1', '-t', String(tailDur), '-framerate', '24', '-i', coverJpg,
    '-f', 'lavfi', '-t', String(tailDur), '-i', 'anullsrc=channel_layout=stereo:sample_rate=48000',
    '-filter_complex',
    '[0:v]fps=24,scale=1080:1920:force_original_aspect_ratio=decrease,pad=1080:1920:(ow-iw)/2:(oh-ih)/2,setsar=1,format=yuv420p[v0];' +
    '[1:v]fps=24,scale=1080:1920:force_original_aspect_ratio=decrease,pad=1080:1920:(ow-iw)/2:(oh-ih)/2,setsar=1,format=yuv420p[v1];' +
    '[0:a]aresample=48000,aformat=sample_fmts=fltp:channel_layouts=stereo[a0];' +
    '[2:a]aformat=sample_fmts=fltp:channel_layouts=stereo[a1];' +
    '[v0][a0][v1][a1]concat=n=2:v=1:a=1[v][a]',
    '-map', '[v]', '-map', '[a]',
    '-c:v', 'libx264', '-preset', 'fast', '-crf', '18', '-r', '24',
    '-c:a', 'aac', '-b:a', '256k', '-movflags', '+faststart',
    outMp4,
  ];
  const r = spawnSync(ffmpeg, args, { stdio: 'inherit' });
  if (r.status !== 0) throw new Error('ffmpeg falló al inyectar portada personalizada en el MP4 de subida');
  return { uploadMp4: outMp4, coverTimestampMs: Math.round((srcDurationSec + tailDur * 0.5) * 1000) };
}

// ———————————————————— HOSTING HTTPS PARA BUSINESS API v1.3 (video_url + custom_thumbnail_url) ————————————————————
async function uploadToSupabaseStorage(slug, mp4Path, coverPath) {
  const sbEnv = loadEnvFile(path.join(ROOT, '.claude/scripts/.env'));
  const sbUrl = (process.env.SUPABASE_URL || sbEnv.SUPABASE_URL || '').replace(/\/+$/, '');
  const sbKey = process.env.SUPABASE_SECRET_KEY || sbEnv.SUPABASE_SECRET_KEY || '';
  const bucket = process.env.SUPABASE_TIKTOK_BUCKET || 'tiktok-media';
  if (!sbUrl || !sbKey) {
    throw new Error('Faltan SUPABASE_URL y SUPABASE_SECRET_KEY en .claude/scripts/.env para usar --host supabase.');
  }

  // Asegurar bucket público (ignora error si ya existe)
  await fetch(`${sbUrl}/storage/v1/bucket`, {
    method: 'POST',
    headers: { apikey: sbKey, Authorization: `Bearer ${sbKey}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ id: bucket, name: bucket, public: true }),
  }).catch(() => {});

  const putObj = async (remoteName, localPath, contentType) => {
    const body = fs.readFileSync(localPath);
    const res = await fetch(`${sbUrl}/storage/v1/object/${bucket}/${remoteName}`, {
      method: 'POST',
      headers: { apikey: sbKey, Authorization: `Bearer ${sbKey}`, 'Content-Type': contentType, 'x-upsert': 'true' },
      body,
    });
    if (!res.ok) throw new Error(`Supabase Storage ${remoteName}: HTTP ${res.status} ${(await res.text()).slice(0, 200)}`);
    return `${sbUrl}/storage/v1/object/public/${bucket}/${remoteName}`;
  };

  const videoUrl = await putObj(`${slug}/${path.basename(mp4Path)}`, mp4Path, 'video/mp4');
  const coverUrl = coverPath && fs.existsSync(coverPath)
    ? await putObj(`${slug}/${path.basename(coverPath)}`, coverPath, 'image/jpeg')
    : '';
  return { videoUrl, coverUrl };
}

function uploadToGithubKuotaMedia(slug, mp4Path, coverPath) {
  const repo = process.env.KUOTA_MEDIA_REPO || 'Kuota-inc/kuota-media';
  const tag = `tiktok-${slug}`;
  // Obtener token de la cuenta Kuota-inc ya logueada en gh (en memoria, nunca se imprime)
  const tokRes = spawnSync('gh', ['auth', 'token', '--user', 'Kuota-inc'], { encoding: 'utf8' });
  const env = { ...process.env };
  if (tokRes.status === 0 && tokRes.stdout.trim()) env.GH_TOKEN = tokRes.stdout.trim();

  // Crear release si no existe
  const chk = spawnSync('gh', ['release', 'view', tag, '--repo', repo], { env, stdio: 'ignore' });
  if (chk.status !== 0) {
    const cr = spawnSync('gh', ['release', 'create', tag, '--repo', repo, '--title', `TikTok ${slug}`, '--notes', 'Assets públicos para publicación TikTok Business API'], { env, encoding: 'utf8' });
    if (cr.status !== 0) throw new Error(`No se pudo crear release ${tag} en ${repo}: ${cr.stderr}`);
  }
  const files = [mp4Path, ...(coverPath && fs.existsSync(coverPath) ? [coverPath] : [])];
  const up = spawnSync('gh', ['release', 'upload', tag, ...files, '--repo', repo, '--clobber'], { env, encoding: 'utf8' });
  if (up.status !== 0) throw new Error(`No se pudieron subir assets a ${repo}: ${up.stderr}`);

  const base = `https://github.com/${repo}/releases/download/${tag}`;
  return {
    videoUrl: `${base}/${encodeURIComponent(path.basename(mp4Path))}`,
    coverUrl: coverPath && fs.existsSync(coverPath) ? `${base}/${encodeURIComponent(path.basename(coverPath))}` : '',
  };
}

async function resolveHostedUrls(pkg, opts) {
  if (opts.videoUrl) return { videoUrl: opts.videoUrl, coverUrl: opts.coverUrl || '' };
  const cfg = getConfig();
  if (opts.host === 'supabase') {
    if (opts.dryRun) {
      return {
        videoUrl: `<supabase-public-url>/${pkg.slug}/${path.basename(pkg.uploadMp4)}`,
        coverUrl: `<supabase-public-url>/${pkg.slug}/${path.basename(pkg.coverPath)}`,
      };
    }
    return uploadToSupabaseStorage(pkg.slug, pkg.uploadMp4, pkg.coverPath);
  }
  if (opts.host === 'github') {
    const repo = process.env.KUOTA_MEDIA_REPO || 'Kuota-inc/kuota-media';
    const base = `https://github.com/${repo}/releases/download/tiktok-${pkg.slug}`;
    if (opts.dryRun) {
      return {
        videoUrl: `${base}/${encodeURIComponent(path.basename(pkg.uploadMp4))}`,
        coverUrl: `${base}/${encodeURIComponent(path.basename(pkg.coverPath))}`,
      };
    }
    return uploadToGithubKuotaMedia(pkg.slug, pkg.uploadMp4, pkg.coverPath);
  }
  if (cfg.mediaBaseUrl) {
    return {
      videoUrl: `${cfg.mediaBaseUrl}/${pkg.slug}/${encodeURIComponent(path.basename(pkg.uploadMp4))}`,
      coverUrl: `${cfg.mediaBaseUrl}/${pkg.slug}/${encodeURIComponent(path.basename(pkg.coverPath))}`,
    };
  }
  if (opts.dryRun) {
    return {
      videoUrl: `https://<tu-dominio-verificado-en-tiktok>/${pkg.slug}/${path.basename(pkg.uploadMp4)}`,
      coverUrl: `https://<tu-dominio-verificado-en-tiktok>/${pkg.slug}/${path.basename(pkg.coverPath)}`,
    };
  }
  throw new Error(
    'TikTok Business API v1.3 requiere una URL HTTPS pública en video_url.\n' +
    'Opciones:\n' +
    '  1. Pasa --video-url https://... (y --cover-url https://...)\n' +
    '  2. Configura TIKTOK_MEDIA_BASE_URL en .claude/scripts/.env.tiktok\n' +
    '  3. Pasa --host supabase (usa tu Supabase Storage) o --host github (usa Kuota-inc/kuota-media)'
  );
}

// ———————————————————— MODO 1: TIKTOK BUSINESS API v1.3 ————————————————————
async function businessApiPost(endpoint, token, body) {
  const res = await fetch(`${BIZ_API}${endpoint}`, {
    method: 'POST',
    headers: { 'Access-Token': token, 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  const json = await res.json();
  if (!res.ok || (json.code != null && json.code !== 0)) {
    throw new Error(`TikTok Business API ${endpoint} (${res.status}, code=${json.code}): ${json.message || JSON.stringify(json)}`);
  }
  return json.data || json;
}

async function pollBusinessStatus(token, businessId, shareId, maxAttempts = 24) {
  for (let i = 1; i <= maxAttempts; i++) {
    await new Promise(r => setTimeout(r, Math.min(10000, 2500 + i * 1000)));
    const q = new URLSearchParams({ business_id: businessId, publish_id: shareId }).toString();
    const res = await fetch(`${BIZ_API}/business/publish/status/?${q}`, {
      method: 'GET',
      headers: { 'Access-Token': token },
    });
    const json = await res.json();
    if (!res.ok || (json.code != null && json.code !== 0)) {
      throw new Error(`TikTok Business status (${res.status}): ${json.message || JSON.stringify(json)}`);
    }
    const d = json.data || {};
    console.log(`  [BUSINESS STATUS ${i}/${maxAttempts}] ${d.status || 'UNKNOWN'}${d.reason ? ` (${d.reason})` : ''}`);
    if (['PUBLISH_COMPLETE', 'SEND_TO_USER_INBOX'].includes(d.status)) return d;
    if (d.status === 'FAILED') throw new Error(`TikTok Business rechazó el video: ${d.reason || JSON.stringify(d)}`);
  }
  throw new Error(`Timeout esperando publicación business publish_id=${shareId}`);
}

function buildBusinessPayload(businessId, urls, pkg, opts) {
  const payload = {
    business_id: businessId,
    video_url: urls.videoUrl,
    post_info: {
      caption: pkg.captionData.fullText,
      thumbnail_offset: pkg.coverTimestampMs,
      is_brand_organic: opts.brandOrganic,
      is_branded_content: opts.brandContent,
      is_ai_generated: opts.aigc,
      disable_comment: opts.disableComment,
      disable_duet: opts.disableDuet,
      disable_stitch: opts.disableStitch,
      ...(opts.draft ? { upload_to_draft: true } : {}),
    },
  };
  if (urls.coverUrl && opts.customThumbnailUrl) {
    payload.custom_thumbnail_url = urls.coverUrl;
  }
  return payload;
}

async function uploadViaBusinessApi(pkg, opts) {
  const { accessToken, businessId: envBizId } = await getValidBusinessAuth();
  const businessId = opts.businessId || envBizId;
  if (!businessId) {
    throw new Error('Falta TIKTOK_BUSINESS_ID (open_id de la cuenta Business). Pásalo con --business-id o corre npm run tiktok:auth:business.');
  }

  console.log(`  [HOST] Preparando URLs HTTPS públicas (host=${opts.host || 'base/custom'})...`);
  const urls = await resolveHostedUrls(pkg, opts);
  const payload = buildBusinessPayload(businessId, urls, pkg, opts);

  console.log('  [BUSINESS API] Enviando a POST /open_api/v1.3/business/video/publish/...');
  const initData = await businessApiPost('/business/video/publish/', accessToken, payload);
  const shareId = initData.share_id || initData.publish_id;
  if (!shareId) throw new Error(`Respuesta sin share_id: ${JSON.stringify(initData)}`);

  const finalStatus = await pollBusinessStatus(accessToken, businessId, shareId);
  const postId = finalStatus.post_ids?.[0] || finalStatus.post_id || null;

  return {
    mode: 'business',
    businessId,
    shareId,
    status: finalStatus.status,
    postId,
    url: postId ? `https://www.tiktok.com/video/${postId}` : '',
    videoUrl: urls.videoUrl,
    coverUrl: urls.coverUrl,
    thumbnailOffsetMs: pkg.coverTimestampMs,
    coverMode: opts.coverMode,
    draft: Boolean(opts.draft),
    caption: pkg.captionData.fullText,
    publishedAt: new Date().toISOString(),
  };
}

// ———————————————————— MODO 2 & 3: CREATOR API v2 (open.tiktokapis.com) ————————————————————
async function creatorApiPost(endpoint, token, body) {
  const res = await fetch(`${CREATOR_API}${endpoint}`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json; charset=UTF-8' },
    body: JSON.stringify(body),
  });
  const data = await res.json();
  if (!res.ok || (data.error && data.error.code && data.error.code !== 'ok')) {
    throw new Error(`TikTok API ${endpoint} (${res.status}): ${data.error?.code || ''} ${data.error?.message || JSON.stringify(data)}`);
  }
  return data.data;
}

async function uploadChunks(uploadUrl, filePath, chunkPlan) {
  const fd = fs.openSync(filePath, 'r');
  try {
    const { video_size, chunk_size, total_chunk_count } = chunkPlan;
    for (let i = 0; i < total_chunk_count; i++) {
      const start = i * chunk_size;
      const isLast = i === total_chunk_count - 1;
      const end = isLast ? video_size - 1 : Math.min(video_size - 1, start + chunk_size - 1);
      const len = end - start + 1;
      const buf = Buffer.alloc(len);
      fs.readSync(fd, buf, 0, len, start);
      console.log(`  [UPLOAD] Chunk ${i + 1}/${total_chunk_count} (${(len / 1024 / 1024).toFixed(2)} MB)...`);
      const res = await fetch(uploadUrl, {
        method: 'PUT',
        headers: { 'Content-Type': 'video/mp4', 'Content-Length': String(len), 'Content-Range': `bytes ${start}-${end}/${video_size}` },
        body: buf,
      });
      if (![200, 201, 206].includes(res.status)) {
        throw new Error(`Error subiendo chunk ${i + 1}: HTTP ${res.status} ${(await res.text()).slice(0, 200)}`);
      }
    }
  } finally {
    fs.closeSync(fd);
  }
}

async function uploadViaCreatorApi(pkg, opts) {
  const token = await getValidAccessToken();
  const isInbox = opts.mode === 'inbox';
  let creatorInfo = null;
  if (!isInbox) {
    creatorInfo = await creatorApiPost('/post/publish/creator_info/query/', token, {});
    const allowed = creatorInfo.privacy_level_options || [];
    if (allowed.length && !allowed.includes(opts.privacy)) {
      throw new Error(`privacy_level="${opts.privacy}" no permitido. Opciones: ${allowed.join(', ')}`);
    }
  }
  const endpoint = isInbox ? '/post/publish/inbox/video/init/' : '/post/publish/video/init/';
  const payload = isInbox
    ? { source_info: { source: 'FILE_UPLOAD', ...pkg.chunkPlan } }
    : {
        post_info: {
          title: pkg.captionData.fullText,
          privacy_level: opts.privacy,
          disable_comment: opts.disableComment || Boolean(creatorInfo?.comment_disabled),
          disable_duet: opts.disableDuet || Boolean(creatorInfo?.duet_disabled),
          disable_stitch: opts.disableStitch || Boolean(creatorInfo?.stitch_disabled),
          video_cover_timestamp_ms: pkg.coverTimestampMs,
          brand_content_toggle: opts.brandContent,
          brand_organic_toggle: opts.brandOrganic,
          is_aigc: opts.aigc,
        },
        source_info: { source: 'FILE_UPLOAD', ...pkg.chunkPlan },
      };

  const initData = await creatorApiPost(endpoint, token, payload);
  await uploadChunks(initData.upload_url, pkg.uploadMp4, pkg.chunkPlan);

  let finalStatus = null;
  for (let i = 1; i <= 24; i++) {
    await new Promise(r => setTimeout(r, Math.min(10000, 2500 + i * 1000)));
    finalStatus = await creatorApiPost('/post/publish/status/fetch/', token, { publish_id: initData.publish_id });
    console.log(`  [STATUS ${i}/24] ${finalStatus.status}`);
    if (['PUBLISH_COMPLETE', 'SEND_TO_USER_INBOX'].includes(finalStatus.status)) break;
    if (finalStatus.status === 'FAILED') throw new Error(`TikTok rechazó: ${finalStatus.fail_reason}`);
  }
  const postId = finalStatus?.publicaly_available_post_id?.[0] || null;
  const handle = creatorInfo?.creator_username || '';
  return {
    mode: opts.mode,
    publishId: initData.publish_id,
    status: finalStatus?.status || 'UNKNOWN',
    postId,
    url: postId && handle ? `https://www.tiktok.com/@${handle}/video/${postId}` : '',
    coverTimestampMs: pkg.coverTimestampMs,
    caption: pkg.captionData.fullText,
    publishedAt: new Date().toISOString(),
  };
}

// ———————————————————— MODO 4: TIKTOK STUDIO ASISTIDO ————————————————————
function askEnter(promptText) {
  const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
  return new Promise(res => rl.question(promptText, ans => { rl.close(); res(ans); }));
}

async function uploadViaStudio(pkg, opts) {
  const sessionDir = path.join(ROOT, '.tiktok-session');
  fs.mkdirSync(sessionDir, { recursive: true });
  const context = await chromium.launchPersistentContext(sessionDir, {
    executablePath: findChrome(),
    headless: false,
    viewport: { width: 1360, height: 900 },
    args: ['--disable-blink-features=AutomationControlled'],
  });
  try {
    const page = context.pages()[0] || (await context.newPage());
    await page.goto('https://www.tiktok.com/tiktokstudio/upload?from=webapp', { waitUntil: 'domcontentloaded', timeout: 60000 });
    if (page.url().includes('/login')) {
      console.log('  [STUDIO] Inicia sesión en la cuenta TikTok Business (@kuota.pro) en Chrome (la sesión quedará guardada en .tiktok-session/).');
      await askEnter('  [STUDIO] Presiona ENTER cuando veas la pantalla de subida... ');
      await page.goto('https://www.tiktok.com/tiktokstudio/upload?from=webapp', { waitUntil: 'domcontentloaded', timeout: 60000 });
    }
    const fileInput = page.locator('input[type="file"][accept*="video"]').first();
    await fileInput.waitFor({ state: 'attached', timeout: 60000 });
    await fileInput.setInputFiles(pkg.sourceMp4);

    const captionBox = page.locator('[contenteditable="true"]').first();
    await captionBox.waitFor({ state: 'visible', timeout: 90000 });
    await captionBox.click();
    await page.keyboard.press('Control+A');
    await page.keyboard.press('Backspace');
    await page.keyboard.insertText(pkg.captionData.fullText);

    // 1. Subir portada personalizada 3:4
    let coverUploaded = false;
    try {
      const editCoverBtn = page.getByText(/Edit cover|Editar la portada|Editar portada/i).first();
      if (await editCoverBtn.isVisible({ timeout: 15000 })) {
        await editCoverBtn.click();
        const uploadTab = page.getByText(/Upload cover|Subir portada|Cargar portada/i).first();
        if (await uploadTab.isVisible({ timeout: 8000 })) {
          await uploadTab.click();
          const imgInput = page.locator('input[type="file"][accept*="image"]').first();
          await imgInput.waitFor({ state: 'attached', timeout: 8000 });
          await imgInput.setInputFiles(pkg.coverPath);
          const confirmBtn = page.getByRole('button', { name: /Confirm|Confirmar|Save|Guardar/i }).first();
          if (await confirmBtn.isVisible({ timeout: 10000 })) await confirmBtn.click();
          coverUploaded = true;
        }
      }
    } catch {}

    // 2. Activar etiqueta "Contenido generado por IA" (Mostrar más -> toggle IA)
    let aiLabeled = false;
    try {
      const showMore = page.getByText(/Mostrar más|Show more/i).first();
      if (await showMore.isVisible({ timeout: 4000 })) await showMore.click();
      const aiRow = page.getByText(/Contenido generado por IA|AI-generated content/i).first();
      if (await aiRow.isVisible({ timeout: 5000 })) {
        const toggle = aiRow.locator('xpath=ancestor::div[1]//input[@type="checkbox"] | ancestor::div[2]//input[@type="checkbox"] | ancestor::div[2]//*[@role="switch"]').first();
        if (await toggle.count()) {
          const checked = await toggle.isChecked().catch(() => false);
          if (!checked) await toggle.click({ force: true });
          aiLabeled = true;
        }
      }
    } catch {}

    // 3. Programación opcional (--schedule "HH:MM")
    let scheduledFor = null;
    if (opts.scheduleTime) {
      try {
        const schedRadio = page.getByText(/Programación|Schedule/i).first();
        if (await schedRadio.isVisible({ timeout: 5000 })) {
          await schedRadio.click();
          console.log(`  [STUDIO] Modo Programación activado. Hora objetivo: ${opts.scheduleTime} (America/Lima).`);
          scheduledFor = opts.scheduleTime;
        }
      } catch {}
    }

    // 4. Si --publish está activo, esperar 100% carga y hacer clic en Publicar/Programar (pausando si aparece CAPTCHA)
    let urlFound = '';
    if (opts.publish && !opts.scheduleTime) {
      try {
        await page.getByText(/Cargado|Uploaded/i).first().waitFor({ state: 'visible', timeout: 120000 }).catch(() => {});
        const captchaVisible = await page.locator('[id*="captcha"], [class*="captcha"], iframe[src*="captcha"]').first().isVisible({ timeout: 1000 }).catch(() => false);
        if (captchaVisible) {
          console.log('  [STUDIO] ⚠ TikTok mostró verificación humana (CAPTCHA). Complétala manualmente en Chrome.');
        } else {
          const postBtn = page.getByRole('button', { name: /^(Publicar|Post)$/i }).first();
          if (await postBtn.isEnabled({ timeout: 15000 })) {
            await postBtn.click();
            const confirmNow = page.getByRole('button', { name: /Publicar ahora|Post now/i }).first();
            if (await confirmNow.isVisible({ timeout: 4000 }).catch(() => false)) await confirmNow.click();
            await page.waitForURL(/tiktokstudio\/content/, { timeout: 45000 }).catch(() => {});
          }
        }
      } catch {}
    }

    const urlInput = opts.publish && !scheduledFor
      ? urlFound
      : (await askEnter('  [STUDIO] Confirma o pega la URL del TikTok (o ENTER si quedó programado/borrador): ')).trim();
    return {
      mode: 'studio',
      slug: pkg.slug,
      title: pkg.post.title || pkg.slug,
      account: '@kuota.pro',
      status: scheduledFor ? 'SCHEDULED_STUDIO' : (urlInput || opts.publish ? 'PUBLISH_COMPLETE' : 'DRAFT_SAVED'),
      url: urlInput,
      scheduledFor,
      coverUploaded,
      coverPath: pkg.coverPath,
      aiGeneratedLabeled: aiLabeled,
      caption: pkg.captionData.fullText,
      publishedAt: new Date().toISOString(),
    };
  } finally {
    await context.close();
  }
}

function updateRegistro(title, estado, url = '', publishedAt = '', fuente = '') {
  const script = path.join(ROOT, '.claude/scripts/blogcontent.py');
  const args = ['-X', 'utf8', script, 'estado', 'video', title, estado, url || '', publishedAt || new Date().toISOString(), fuente || ''];
  const r = spawnSync(PY, args, { cwd: ROOT, encoding: 'utf8' });
  if (r.status === 0) console.log(`  [REGISTRO] ${r.stdout.trim()}`);
  else console.log(`  [REGISTRO] Omitido en Supabase (sin .claude/scripts/.env activo): ${(r.stderr || r.stdout || '').trim().slice(0, 140)}`);
  try { syncCrm({ pushSupabase: false }); } catch {}
}

async function preparePackage(epSlug, opts) {
  const renderDir = path.join(ROOT, 'Videos_redes/Renders', epSlug);
  const postPath = path.join(renderDir, 'tiktok-post.json');
  const sourceMp4 = path.join(renderDir, `${epSlug}-tiktok-9x16.mp4`);
  if (!fs.existsSync(sourceMp4)) throw new Error(`Falta el video renderizado 9:16: ${sourceMp4}`);
  if (!fs.existsSync(postPath)) throw new Error(`Falta metadata de publicación: ${postPath}`);

  const post = JSON.parse(fs.readFileSync(postPath, 'utf8'));
  let coverPath = opts.cover ? path.resolve(ROOT, opts.cover) : path.join(renderDir, 'cover-tiktok.jpg');
  if (!fs.existsSync(coverPath)) {
    const epJson = path.join(ROOT, 'episodes', epSlug, 'episode.json');
    if (fs.existsSync(epJson)) coverPath = await generateCover(epSlug);
    else if (fs.existsSync(path.join(renderDir, 'poster.jpg'))) coverPath = path.join(renderDir, 'poster.jpg');
    else throw new Error(`No se encontró portada en ${renderDir}`);
  }

  const baseMeta = probeVideo(sourceMp4);
  const captionData = buildCaptionAndHashtags(post, opts.extraTags);
  let uploadMp4 = sourceMp4;
  let coverTimestampMs = Math.round(Math.min(baseMeta.durationSec - 0.5, post.coverSec ?? Math.max(0.5, baseMeta.durationSec - 2.0)) * 1000);

  if (opts.mode !== 'studio' && opts.coverMode === 'embed' && fs.existsSync(coverPath)) {
    const outEmbed = path.join(ROOT, 'episodes', epSlug, 'out', `${epSlug}-tiktok-upload-cover.mp4`);
    if (opts.dryRun) {
      coverTimestampMs = Math.round((baseMeta.durationSec + 0.125) * 1000);
    } else {
      const emb = buildUploadVideoWithEmbeddedCover(sourceMp4, coverPath, outEmbed, baseMeta.durationSec);
      uploadMp4 = emb.uploadMp4;
      coverTimestampMs = emb.coverTimestampMs;
    }
  }

  const finalMeta = uploadMp4 === sourceMp4 ? baseMeta : probeVideo(uploadMp4);
  return {
    slug: epSlug,
    renderDir,
    post,
    sourceMp4,
    uploadMp4,
    coverPath,
    coverTimestampMs,
    videoMeta: finalMeta,
    chunkPlan: computeChunkPlan(finalMeta.sizeBytes),
    captionData,
  };
}

async function runOne(epSlug, opts) {
  console.log(`\n════════════════════════════════════════════════════════`);
  console.log(`🚀 TIKTOK PUBLISHER: ${epSlug} (mode=${opts.mode}, dryRun=${opts.dryRun})`);
  console.log(`════════════════════════════════════════════════════════`);

  const pkg = await preparePackage(epSlug, opts);
  const cfg = getConfig();

  console.log(`  Video      : ${path.basename(pkg.sourceMp4)} (${pkg.videoMeta.width}x${pkg.videoMeta.height}, ${pkg.videoMeta.durationSec.toFixed(2)}s, ${(pkg.videoMeta.sizeBytes / 1024 / 1024).toFixed(2)} MB)`);
  console.log(`  Portada    : ${path.basename(pkg.coverPath)} (coverMode=${opts.coverMode}, offset=${pkg.coverTimestampMs} ms)`);
  console.log(`  Caption    : ${pkg.captionData.fullText.length}/${MAX_CAPTION_LEN} chars (${pkg.captionData.hashtags.length} hashtags)`);

  if (opts.dryRun) {
    let preview;
    if (opts.mode === 'business') {
      const urls = await resolveHostedUrls(pkg, opts);
      preview = {
        dryRun: true,
        mode: 'business',
        endpoint: `${BIZ_API}/business/video/publish/`,
        statusEndpoint: `${BIZ_API}/business/publish/status/`,
        sourceMp4: pkg.sourceMp4,
        coverPath: pkg.coverPath,
        coverMode: opts.coverMode,
        payload: buildBusinessPayload(opts.businessId || cfg.bizId || '<TIKTOK_BUSINESS_ID>', urls, pkg, opts),
      };
      console.log(`  Endpoint   : POST ${preview.endpoint}`);
      console.log(`  video_url  : ${urls.videoUrl}`);
    } else {
      preview = {
        dryRun: true,
        mode: opts.mode,
        endpoint: opts.mode === 'inbox' ? `${CREATOR_API}/post/publish/inbox/video/init/` : `${CREATOR_API}/post/publish/video/init/`,
        sourceMp4: pkg.sourceMp4,
        coverPath: pkg.coverPath,
        coverMode: opts.coverMode,
        post_info: {
          title: pkg.captionData.fullText,
          privacy_level: opts.privacy,
          disable_comment: opts.disableComment,
          disable_duet: opts.disableDuet,
          disable_stitch: opts.disableStitch,
          video_cover_timestamp_ms: pkg.coverTimestampMs,
          brand_content_toggle: opts.brandContent,
          brand_organic_toggle: opts.brandOrganic,
          is_aigc: opts.aigc,
        },
        source_info: { source: 'FILE_UPLOAD', ...pkg.chunkPlan },
      };
    }
    const dryPath = path.join(pkg.renderDir, 'publish-plan.json');
    fs.writeFileSync(dryPath, JSON.stringify(preview, null, 2), 'utf8');
    console.log(`\n✅ DRY-RUN VALIDADO (cero llamadas a TikTok). Plan guardado en: ${dryPath}`);
    return preview;
  }

  let receipt;
  if (opts.mode === 'business') receipt = await uploadViaBusinessApi(pkg, opts);
  else if (opts.mode === 'studio') receipt = await uploadViaStudio(pkg, opts);
  else receipt = await uploadViaCreatorApi(pkg, opts);

  const receiptPath = path.join(pkg.renderDir, 'publish-receipt.json');
  fs.writeFileSync(receiptPath, JSON.stringify(receipt, null, 2), 'utf8');
  console.log(`\n✅ RECIBO GUARDADO EN: ${receiptPath}`);

  if (opts.register) {
    const st = receipt.status === 'PUBLISH_COMPLETE' && !opts.draft ? 'Publicado' : 'Borrador';
    updateRegistro(pkg.post.title || epSlug, st, receipt.url || '', receipt.publishedAt || new Date().toISOString(), pkg.post.fuente || '');
  } else {
    try { syncCrm({ pushSupabase: false }); } catch {}
  }
  return receipt;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const argv = process.argv.slice(2);
  const flag = (k, d = null) => { const i = argv.indexOf(k); return i >= 0 ? argv[i + 1] : d; };
  const has = k => argv.includes(k);

  const opts = {
    mode: flag('--mode', 'business'), // business (defecto!) | api | inbox | studio
    businessId: flag('--business-id', ''),
    host: flag('--host', ''), // supabase | github | (o usa TIKTOK_MEDIA_BASE_URL / --video-url)
    videoUrl: flag('--video-url', ''),
    coverUrl: flag('--cover-url', ''),
    customThumbnailUrl: !has('--no-custom-thumbnail-url'),
    privacy: flag('--privacy', 'SELF_ONLY'),
    draft: has('--draft'),
    cover: flag('--cover', null),
    coverMode: flag('--cover-mode', 'embed'), // embed | frame
    aigc: !has('--no-aigc'),
    brandOrganic: !has('--no-brand-organic'),
    brandContent: has('--brand-content'),
    disableComment: has('--disable-comment'),
    disableDuet: has('--disable-duet'),
    disableStitch: has('--disable-stitch'),
    extraTags: (flag('--hashtags', '') || '').split(/[,\s]+/).filter(Boolean),
    dryRun: has('--dry-run'),
    publish: has('--publish'),
    scheduleTime: flag('--schedule', ''),
    register: has('--register'),
  };

  if (has('--batch')) {
    const rendersRoot = path.join(ROOT, 'Videos_redes/Renders');
    const dirs = fs.existsSync(rendersRoot)
      ? fs.readdirSync(rendersRoot, { withFileTypes: true }).filter(d => d.isDirectory()).map(d => d.name)
      : [];
    const pending = dirs.filter(slug =>
      fs.existsSync(path.join(rendersRoot, slug, `${slug}-tiktok-9x16.mp4`)) &&
      (opts.dryRun || !fs.existsSync(path.join(rendersRoot, slug, 'publish-receipt.json')))
    );
    if (!pending.length) {
      console.log('No hay videos renderizados pendientes de subida en Videos_redes/Renders/.');
      process.exit(0);
    }
    for (const slug of pending) await runOne(slug, opts);
  } else {
    const slug = flag('--episode', 'la-paca-rechazada');
    await runOne(slug, opts);
  }
}
