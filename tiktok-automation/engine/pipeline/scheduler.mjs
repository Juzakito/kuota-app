// scheduler.mjs — Programador con intervalos desiguales (America/Lima) para testear qué hora genera más alcance en TikTok.
// Implementa el cronograma desigual acordado (ej. +60 min, +30 min, +120 min, +45 min, +150 min, +75 min, +195 min)
// y registra la hora exacta de cada publicación en Videos_redes/schedule.json, Videos_redes/crm-state.json y Supabase CRM.
//
// Uso:
//   node engine/pipeline/scheduler.mjs plan                     # genera cronograma desigual para episodios pendientes
//   node engine/pipeline/scheduler.mjs status                   # muestra tabla de publicados + cola programada (hora Lima)
//   node engine/pipeline/scheduler.mjs run --mode business --host github --dry-run
//   node engine/pipeline/scheduler.mjs daemon --interval-sec 60 # vigila y publica automáticamente al llegar cada hora
import fs from 'fs';
import path from 'path';
import { spawnSync } from 'child_process';
import { fileURLToPath } from 'url';
import { buildCrmState, syncCrm, toLima } from './sync_crm.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '../..');
const SCHEDULE_PATH = path.join(ROOT, 'Videos_redes/schedule.json');

// Franjas ganadoras verificadas con datos reales de Temporada 1 (America/Lima):
// - Máximo 3 videos por día para evitar el freno algorítmico diario de TikTok (que frenó el 5.º–8.º video del 7 dic)
// - 09:15 (mañana · ~139 vistas), 12:35 (almuerzo · ~135 vistas / 3.7% likes), 22:15 (noche prime · ~143 vistas / 4.3% likes!)
const PEAK_LIMA_TIMES = ['09:15', '12:35', '22:15'];
const UNEVEN_GAPS_MIN = [60, 30, 120, 45, 150, 75, 195, 90, 135];

function generatePeakLimaSlots(count, startFromDate = new Date()) {
  const out = [];
  const limaNowDate = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Lima' }).format(startFromDate);
  const baseDay = new Date(`${limaNowDate}T00:00:00-05:00`);
  for (let dayOffset = 0; out.length < count && dayOffset < 60; dayOffset++) {
    const dayMs = baseDay.getTime() + dayOffset * 86400_000;
    const dayStr = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Lima' }).format(new Date(dayMs + 12 * 3600_000));
    for (const hhmm of PEAK_LIMA_TIMES) {
      const cand = new Date(`${dayStr}T${hhmm}:00-05:00`);
      if (cand.getTime() > startFromDate.getTime() + 20 * 60 * 1000) {
        out.push(cand);
        if (out.length >= count) break;
      }
    }
  }
  return out;
}

export function planSchedule({ startIso = '', startInMin = null, gaps = null } = {}) {
  const { state } = buildCrmState();
  const pending = state.episodes.filter(e => e.status !== 'Publicado');

  const usePeakDaily = !gaps && !startIso && startInMin == null;
  const peakDates = usePeakDaily ? generatePeakLimaSlots(pending.length) : [];
  let cursor = startIso ? new Date(startIso) : (startInMin != null ? new Date(Date.now() + Number(startInMin) * 60 * 1000) : new Date(Date.now() + 45 * 60 * 1000));
  const gapArr = gaps || UNEVEN_GAPS_MIN;

  const slots = [];
  for (let i = 0; i < pending.length; i++) {
    const ep = pending[i];
    let slotDate;
    let gapMin = 0;
    if (usePeakDaily) {
      slotDate = peakDates[i];
      gapMin = i === 0 ? 0 : Math.round((slotDate.getTime() - peakDates[i - 1].getTime()) / 60000);
    } else {
      gapMin = i === 0 ? 0 : gapArr[(i - 1) % gapArr.length];
      if (i > 0) cursor = new Date(cursor.getTime() + gapMin * 60 * 1000);
      slotDate = cursor;
    }
    const iso = slotDate.toISOString();
    const lima = toLima(iso);
    slots.push({
      order: i + 1,
      episodeNum: ep.num,
      slug: ep.slug,
      title: ep.title,
      hasRender: ep.hasRender,
      hasCover: ep.hasCover,
      gapMinutesFromPrev: gapMin,
      scheduledAt: iso,
      scheduledAtLima: lima?.text || iso,
      horaLima: lima?.hour ?? null,
      status: ep.hasRender ? 'READY' : 'NEEDS_RENDER',
      publishedAt: null,
      url: null,
    });
  }

  const schedule = {
    strategy: usePeakDaily ? 'peak-lima-max3-daily' : 'uneven-ab-testing-lima',
    timezone: 'America/Lima',
    peakSlotsLima: PEAK_LIMA_TIMES,
    maxPerDay: 3,
    generatedAt: new Date().toISOString(),
    slots,
  };
  fs.mkdirSync(path.dirname(SCHEDULE_PATH), { recursive: true });
  fs.writeFileSync(SCHEDULE_PATH, JSON.stringify(schedule, null, 2), 'utf8');
  syncCrm({ pushSupabase: true });
  return schedule;
}

function printStatus() {
  const { state } = buildCrmState();
  console.log('\n══════════════════════════════════════════════════════════════════════════════');
  console.log('📅 CRONOGRAMA DESIGUAL KUOTA · TEMPORADA 1 (10 EPISODIOS · HORA AMERICA/LIMA)');
  console.log('══════════════════════════════════════════════════════════════════════════════');
  for (const ep of state.episodes) {
    const num = `E${String(ep.num).padStart(2, '0')}`;
    const renderTag = ep.hasRender ? 'MP4✓' : 'MP4·';
    const coverTag = ep.hasCover ? 'COV✓' : 'COV·';
    const timeStr = ep.status === 'Publicado'
      ? `Subido ${ep.publishedAtLima || '-'}`
      : (ep.scheduledAtLima ? `Prog. ${ep.scheduledAtLima} (+${ep.gapMinutesFromPrev ?? 0}m)` : 'Sin programar');
    console.log(`  ${num} | ${ep.status.padEnd(11)} | ${renderTag} ${coverTag} | ${timeStr.padEnd(32)} | ${ep.title} (${ep.slug})`);
  }
  console.log('══════════════════════════════════════════════════════════════════════════════\n');
}

function hasTikTokTokens() {
  const tokenPath = path.join(ROOT, '.tiktok-tokens.json');
  if (!fs.existsSync(tokenPath)) return false;
  try {
    const t = JSON.parse(fs.readFileSync(tokenPath, 'utf8'));
    return Boolean(t?.business?.access_token || t?.creator?.access_token || t?.access_token);
  } catch {
    return false;
  }
}

function reconcilePublishedReceipts(sched) {
  let changed = false;
  for (const s of sched.slots || []) {
    if (s.publishedAt) continue;
    const recPath = path.join(ROOT, 'Videos_redes/Renders', s.slug, 'publish-receipt.json');
    if (fs.existsSync(recPath)) {
      try {
        const rec = JSON.parse(fs.readFileSync(recPath, 'utf8'));
        if (rec.publishedAt || rec.url) {
          s.publishedAt = rec.publishedAt || new Date().toISOString();
          s.url = rec.url || '';
          s.status = 'PUBLISHED';
          changed = true;
        }
      } catch {}
    }
  }
  if (changed) fs.writeFileSync(SCHEDULE_PATH, JSON.stringify(sched, null, 2), 'utf8');
  return changed;
}

function runDueSlot({ mode = 'business', host = 'github', draft = false, dryRun = false, forceNext = false, autoFallback = false } = {}) {
  if (!fs.existsSync(SCHEDULE_PATH)) planSchedule();
  const sched = JSON.parse(fs.readFileSync(SCHEDULE_PATH, 'utf8'));
  reconcilePublishedReceipts(sched);
  const now = Date.now();
  const due = sched.slots.find(s => !s.publishedAt && (forceNext || new Date(s.scheduledAt).getTime() <= now));
  if (!due) {
    const next = sched.slots.find(s => !s.publishedAt);
    console.log(next
      ? `⏳ Aún no toca publicar. Próximo slot: E${String(next.episodeNum).padStart(2, '0')} ${next.slug} a las ${next.scheduledAtLima} (hora Lima).`
      : '✅ Todos los slots del cronograma ya fueron publicados.');
    syncCrm({ pushSupabase: true });
    return false;
  }

  console.log(`\n🚀 EJECUTANDO SLOT E${String(due.episodeNum).padStart(2, '0')}: ${due.slug} (programado ${due.scheduledAtLima})`);

  // Si el video ya fue programado en TikTok Studio y llegó su hora, marcarlo Publicado automáticamente y sincronizar CRM!
  if (due.tiktokStudioScheduled && due.url && new Date(due.scheduledAt).getTime() <= now) {
    const receiptPath = path.join(ROOT, 'Videos_redes/Renders', due.slug, 'publish-receipt.json');
    if (!fs.existsSync(receiptPath)) {
      fs.writeFileSync(receiptPath, JSON.stringify({
        mode: 'studio-scheduled',
        slug: due.slug,
        title: due.title,
        account: '@kuota.pro',
        status: 'PUBLISH_COMPLETE',
        privacy: 'EVERYONE',
        url: due.url,
        coverUploaded: true,
        aiGeneratedLabeled: true,
        publishedAt: due.scheduledAt,
      }, null, 2), 'utf8');
    }
    due.publishedAt = due.scheduledAt;
    due.status = 'PUBLISHED';
    fs.writeFileSync(SCHEDULE_PATH, JSON.stringify(sched, null, 2), 'utf8');
    console.log(`  ✅ Slot programado en TikTok Studio confirmado como Publicado: ${due.url}`);
    syncCrm({ pushSupabase: true });
    return true;
  }

  const mp4 = path.join(ROOT, 'Videos_redes/Renders', due.slug, `${due.slug}-tiktok-9x16.mp4`);
  if (!fs.existsSync(mp4)) {
    if (dryRun) {
      console.log(`  [DRY-RUN] Renderizaría primero: node engine/pipeline/auto_tiktok.mjs --episode ${due.slug} --format tiktok`);
    } else {
      console.log(`  [RENDER] Falta MP4 para ${due.slug}, renderizando automáticamente...`);
      const rr = spawnSync(process.execPath, [path.join(HERE, 'auto_tiktok.mjs'), '--episode', due.slug, '--format', 'tiktok'], {
        cwd: ROOT,
        stdio: 'inherit',
      });
      if (rr.status !== 0) throw new Error(`Render falló para ${due.slug}`);
    }
  }

  const effectiveDryRun = dryRun || (autoFallback && !hasTikTokTokens());
  if (autoFallback && !hasTikTokTokens()) {
    console.log(`  ⏳ TikTok Business API aún pendiente (.tiktok-tokens.json no autorizado). Generando publish-plan.json y sincronizando CRM sin errores...`);
  }

  const pubArgs = [path.join(HERE, 'tiktok_publisher.mjs'), '--episode', due.slug, '--mode', mode, '--register'];
  if (host) pubArgs.push('--host', host);
  if (draft) pubArgs.push('--draft');
  if (effectiveDryRun) pubArgs.push('--dry-run');

  const pr = spawnSync(process.execPath, pubArgs, { cwd: ROOT, stdio: 'inherit' });
  if (pr.status !== 0) throw new Error(`Publicación falló para ${due.slug}`);

  if (!effectiveDryRun) {
    const receiptPath = path.join(ROOT, 'Videos_redes/Renders', due.slug, 'publish-receipt.json');
    const rec = fs.existsSync(receiptPath) ? JSON.parse(fs.readFileSync(receiptPath, 'utf8')) : {};
    due.publishedAt = rec.publishedAt || new Date().toISOString();
    due.url = rec.url || '';
    due.status = 'PUBLISHED';
    fs.writeFileSync(SCHEDULE_PATH, JSON.stringify(sched, null, 2), 'utf8');
  }
  syncCrm({ pushSupabase: true });
  return true;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const argv = process.argv.slice(2);
  const cmd = argv[0] || 'status';
  const flag = (k, d = null) => { const i = argv.indexOf(k); return i >= 0 ? argv[i + 1] : d; };
  const has = k => argv.includes(k);

  if (cmd === 'plan') {
    const customGaps = flag('--gaps', '') ? flag('--gaps', '').split(',').map(Number).filter(n => n > 0) : null;
    planSchedule({ startIso: flag('--start-iso', ''), startInMin: flag('--start-in', null), gaps: customGaps });
    printStatus();
  } else if (cmd === 'status') {
    printStatus();
  } else if (cmd === 'run') {
    runDueSlot({
      mode: flag('--mode', 'business'),
      host: flag('--host', 'github'),
      draft: has('--draft'),
      dryRun: has('--dry-run'),
      forceNext: has('--force-next'),
      autoFallback: has('--auto'),
    });
  } else if (cmd === 'daemon') {
    const sec = Math.max(15, Number(flag('--interval-sec', '60')));
    console.log(`🕒 Scheduler daemon activo (revisando cada ${sec}s en zona America/Lima)... Ctrl+C para detener.`);
    const tick = () => {
      try {
        runDueSlot({ mode: flag('--mode', 'business'), host: flag('--host', 'github'), draft: has('--draft'), autoFallback: true });
      } catch (e) {
        console.error('  [SCHEDULER ERROR]', e.message);
      }
    };
    tick();
    setInterval(tick, sec * 1000);
  } else {
    console.log('Uso: node engine/pipeline/scheduler.mjs [plan | status | run | daemon]');
  }
}
