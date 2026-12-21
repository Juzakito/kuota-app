// Dashboard del registro de contenidos Kuota (blog y redes).
// Lee Supabase en el servidor con la clave secreta (nunca llega al navegador) y protege la página con un login propio:
// POST con la contraseña -> cookie HttpOnly firmada con HMAC (30 días). Cambiar DASHBOARD_PASSWORD cierra todas las sesiones.
const crypto = require("crypto");
const FEATURES_TRACKER = require("./features-tracker.json");

const DAYS = 30;
const same = (a, b) => {
  const k = crypto.randomBytes(32);
  const da = crypto.createHmac("sha256", k).update(String(a)).digest();
  const db = crypto.createHmac("sha256", k).update(String(b)).digest();
  return crypto.timingSafeEqual(da, db);
};
const sign = (exp, key) => {
  const derived = crypto.createHash("sha256").update("kt-session-v1:" + key).digest();
  return crypto.createHmac("sha256", derived).update("kt:" + exp).digest("base64url");
};
const session = (req, key) => {
  const c = (req.headers.cookie || "").split(/;\s*/).find(s => s.startsWith("kt_session="));
  const [exp, sig] = (c ? c.slice(11) : "").split(".");
  return Number(exp) > Date.now() && same(sig || "", sign(exp, key));
};
const cookie = (value, maxAge) => `kt_session=${value}; Max-Age=${maxAge}; Path=/; HttpOnly; Secure; SameSite=Lax`;

async function form(req) {
  if (req.body && typeof req.body === "object") return req.body; // Vercel already parsed urlencoded bodies
  let raw = typeof req.body === "string" ? req.body : "";
  if (!raw) for await (const chunk of req) raw += chunk;
  return Object.fromEntries(new URLSearchParams(raw));
}

function html(res, status, body) {
  res.statusCode = status;
  res.setHeader("Content-Type", "text/html; charset=utf-8");
  res.setHeader("Cache-Control", "no-store");
  res.end(body);
}

module.exports = async (req, res) => {
  const { SUPABASE_URL, SUPABASE_SECRET_KEY, DASHBOARD_PASSWORD: KEY } = process.env;
  // Healthcheck público ligero (sin exponer datos del CRM)
  const reqUrl = new URL(req.url, "http://x");
  if (req.method === "GET" && reqUrl.pathname === "/api/health") {
    res.statusCode = 200;
    res.setHeader("Content-Type", "application/json; charset=utf-8");
    res.setHeader("Cache-Control", "no-store");
    return res.end(JSON.stringify({
      status: "ok",
      app: "kuota-contenido",
      version: FEATURES_TRACKER.version,
      features: Array.isArray(FEATURES_TRACKER.features) ? FEATURES_TRACKER.features.length : 0,
      supabaseConfigured: Boolean(SUPABASE_URL && SUPABASE_SECRET_KEY),
    }));
  }
  if (!SUPABASE_URL || !SUPABASE_SECRET_KEY || !KEY) {
    res.statusCode = 500;
    return res.end("Faltan variables de entorno en Vercel.");
  }
  const db = (query, { headers, ...init } = {}, table = "registro") => fetch(`${SUPABASE_URL}/rest/v1/${table}?${query}`, {
    ...init, headers: { apikey: SUPABASE_SECRET_KEY, Authorization: `Bearer ${SUPABASE_SECRET_KEY}`, ...headers },
  });
  if (req.method === "POST") {
    const f = await form(req);
    if (f.action === "logout") {
      res.statusCode = 303; res.setHeader("Set-Cookie", cookie("", 0)); res.setHeader("Location", "/");
      return res.end();
    }
    if (f.action === "publicar") { // the SameSite=Lax cookie is not sent on cross-site POSTs
      if (!session(req, KEY)) return html(res, 401, LOGIN.replace("__ERROR__", ""));
      const url = String(f.url || "").trim();
      if (!/^\d+$/.test(f.id || "") || !/^https:\/\/\S+$/.test(url)) {
        res.statusCode = 400; res.setHeader("Content-Type", "text/plain; charset=utf-8");
        return res.end("El enlace debe empezar con https://");
      }
      const nowIso = new Date().toISOString();
      const limaH = Number(new Intl.DateTimeFormat("en-US", { timeZone: "America/Lima", hour: "2-digit", hour12: false }).format(new Date())) % 24;
      let u = await db(`id=eq.${f.id}&tipo=eq.video`, {
        method: "PATCH", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ estado: "Publicado", url, publicado_at: nowIso, hora_lima: limaH }),
      });
      if (!u.ok && u.status === 400) {
        u = await db(`id=eq.${f.id}&tipo=eq.video`, {
          method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ estado: "Publicado", url }),
        });
      }
      if (!u.ok) { res.statusCode = 502; return res.end(`Supabase ${u.status}`); }
      res.statusCode = 303; res.setHeader("Location", "/#video");
      return res.end();
    }
    if (!same(f.password || "", KEY)) return html(res, 401, LOGIN.replace("__ERROR__", '<p class="err" role="alert">Contraseña incorrecta.</p>'));
    const exp = Date.now() + DAYS * 864e5;
    res.statusCode = 303; res.setHeader("Set-Cookie", cookie(`${exp}.${sign(exp, KEY)}`, DAYS * 86400)); res.setHeader("Location", "/");
    return res.end();
  }
  if (!session(req, KEY)) return html(res, 401, LOGIN.replace("__ERROR__", ""));

  // Feature Tracker JSON endpoint for Sales CRM / agents (authenticated via session cookie)
  if (reqUrl.searchParams.get("features") !== null) {
    res.statusCode = 200;
    res.setHeader("Content-Type", "application/json; charset=utf-8");
    res.setHeader("Cache-Control", "no-store");
    return res.end(JSON.stringify(FEATURES_TRACKER, null, 2));
  }

  // The research is fetched one idea at a time: sending all of it on every visit would burn the free plan's egress.
  const id = reqUrl.searchParams.get("detalle");
  if (id !== null) {
    const d = /^\d+$/.test(id) && await db(`id=eq.${id}&select=detalle`);
    const [row] = d && d.ok ? await d.json() : [];
    res.statusCode = row ? 200 : 404;
    res.setHeader("Content-Type", "text/plain; charset=utf-8");
    res.setHeader("Cache-Control", "no-store");
    return res.end(row?.detalle || "Esta idea no tiene investigación guardada.");
  }

  // shortcut: PostgREST returns at most 1000 rows; paginate when the registro gets near that.
  let r = await db("select=id,idea_id,tipo,pilar,titulo,estado,con_imagen,responsable,url,fuente,updated_at,publicado_at,hora_lima,programado_para&order=updated_at.desc");
  if (!r.ok && r.status === 400) {
    r = await db("select=id,idea_id,tipo,pilar,titulo,estado,con_imagen,responsable,url,fuente,updated_at&order=updated_at.desc");
  }
  if (!r.ok) {
    res.statusCode = 502;
    return res.end(`Supabase ${r.status}`);
  }
  // Metrics are extra: if those queries fail, the registro still shows.
  // shortcut: newest 1000 snapshots only (PostgREST cap); aggregate in SQL when the history gets near that.
  const rows = async (query, table) => { const q = await db(query, {}, table); return q.ok ? q.json() : []; };
  const [fotos, cuenta] = await Promise.all([
    rows("select=*&order=fecha.desc", "metricas"), rows("select=*&order=fecha.desc&limit=60", "metricas_cuenta")]);
  const json = v => JSON.stringify(v).replace(/</g, "\\u003c"); // safe inside <script>
  const data = json(await r.json());
  html(res, 200, PAGE.replace("__DATA__", () => data).replace("__FOTOS__", () => json(fotos)).replace("__CUENTA__", () => json(cuenta)).replace("__FEATURES__", () => json(FEATURES_TRACKER)));
};

const LOGIN = `<!DOCTYPE html>
<html lang="es"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Entrar · Tracking Kuota</title><meta name="robots" content="noindex">
<link rel="icon" type="image/png" href="/favicon.png"><link rel="apple-touch-icon" href="/favicon.png">
<link rel="preconnect" href="https://fonts.googleapis.com"><link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
<link href="https://fonts.googleapis.com/css2?family=Instrument+Serif&family=Inter:wght@400;500;600&display=swap" rel="stylesheet">
<style>
:root{--ink:#f0f0f0;--muted:#a1a4a5;--edge:rgba(214,235,253,.19);--violet:#9281f7;--ease:cubic-bezier(.4,0,.2,1)}
*{box-sizing:border-box}
body{margin:0;min-height:100vh;display:flex;flex-direction:column;background:#000;color:var(--ink);font:400 14px/1.6 "Inter",ui-sans-serif,system-ui,sans-serif;-webkit-font-smoothing:antialiased;overflow-x:hidden}
nav{height:58px;display:flex;align-items:center;padding:0 24px;font:500 14px/20px "Inter",sans-serif}
main{flex:1;display:flex;align-items:center;justify-content:center;padding:48px 24px;position:relative}
main::before{content:"";position:absolute;top:10%;left:50%;width:520px;height:520px;transform:translateX(-50%);background:radial-gradient(closest-side,rgba(101,101,236,.125),transparent);pointer-events:none}
.card{position:relative;width:100%;max-width:420px;padding:40px 32px 32px;border:1px solid var(--edge);border-radius:24px;background:linear-gradient(#0b0b0c,#000 70%);animation:rise 1s ease-in-out}
.card::before,.card::after{content:"";position:absolute;top:0;left:50%;transform:translateX(-50%);width:70%;height:1px;background:linear-gradient(90deg,transparent,rgba(255,255,255,.7),transparent)}
.card::after{filter:blur(6px);opacity:.6}
@keyframes rise{from{opacity:0;transform:translateY(12px)}to{opacity:1;transform:none}}
h1{font:400 56px/1 "Instrument Serif",Georgia,serif;letter-spacing:-.01em;margin:0 0 12px;background-image:linear-gradient(to right bottom,#fff 30%,rgba(255,255,255,.5));-webkit-background-clip:text;background-clip:text;-webkit-text-fill-color:transparent}
p.lead{color:var(--muted);font-size:16px;margin:0 0 32px}
label{display:block;font-size:14px;color:var(--muted);margin-bottom:8px}
input{width:100%;height:48px;padding:0 14px;font:400 16px "Inter",sans-serif;color:var(--ink);background:rgba(24,25,28,.88);border:1px solid rgba(176,199,217,.145);border-radius:12px;outline:none;transition:border-color .15s var(--ease)}
input:focus{border-color:rgba(146,129,247,.6)}
button{margin-top:24px;width:100%;height:48px;padding:0 20px;border-radius:16px;border:2px solid rgba(255,255,255,.05);cursor:pointer;
 background-color:transparent;background-image:linear-gradient(104deg,rgba(253,253,253,.05) 5%,rgba(240,240,228,.1) 100%);backdrop-filter:blur(25px);color:#fff;font:600 16px/1.5 "Inter",sans-serif;
 box-shadow:0 1px 3px 0 rgba(0,0,0,.1),0 1px 2px -1px rgba(0,0,0,.1);transition:all .2s var(--ease)}
button:hover,button:focus-visible{background:color-mix(in oklab,#fff 90%,transparent);color:#000;outline:none}
.err{margin:12px 0 0;color:#f08a7a;font-size:14px}
.horizon{height:150px;overflow:hidden;position:relative;border-top:1px solid rgba(255,255,255,.1)}
.horizon svg{position:absolute;left:0;right:0;bottom:-60px;width:100%;height:auto}
@media (prefers-reduced-motion:reduce){*{animation:none!important;transition:none!important}}
</style></head><body>
<nav>Kuota · Growth</nav>
<main><form class="card" method="post" action="/">
 <h1>Tracking de contenidos</h1>
 <p class="lead">Entra con la contraseña del equipo.</p>
 <label for="password">Contraseña</label>
 <input id="password" name="password" type="password" autocomplete="current-password" required autofocus>
 __ERROR__
 <button type="submit">Entrar</button>
</form></main>
<div class="horizon" aria-hidden="true"><svg viewBox="0 0 1232 265" preserveAspectRatio="xMidYMax meet">
 <text x="616" y="250" text-anchor="middle" font-family="Inter,system-ui,sans-serif" font-weight="700" font-size="330" letter-spacing="-18" fill="rgba(255,255,255,.05)">Kuota</text></svg></div>
</body></html>`;

const PAGE = `<!DOCTYPE html>
<html lang="es"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Tracking de contenidos · Kuota</title>
<link rel="icon" type="image/png" href="/favicon.png"><link rel="apple-touch-icon" href="/favicon.png">
<link rel="preconnect" href="https://fonts.googleapis.com"><link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
<link href="https://fonts.googleapis.com/css2?family=Instrument+Serif&family=Inter:wght@400;500;600&display=swap" rel="stylesheet">
<style>
:root{--canvas:#000;--ink:#f0f0f0;--silver:#ecedef;--muted:#a1a4a5;--link:rgba(241,247,254,.71);
--edge:rgba(214,235,253,.19);--edge-subtle:rgba(217,237,254,.145);--hair:rgba(217,237,254,.08);--glass:rgba(24,25,28,.88);
--violet:#9281f7;--serif:"Instrument Serif",Georgia,serif;--sans:"Inter",ui-sans-serif,system-ui,sans-serif;--ease:cubic-bezier(.4,0,.2,1)}
*{box-sizing:border-box}
body{margin:0;background:var(--canvas);color:var(--ink);font:400 14px/1.6 var(--sans);-webkit-font-smoothing:antialiased;overflow-x:hidden}
.container{max-width:1280px;margin:0 auto;padding:0 24px}
nav{position:sticky;top:0;z-index:40;height:58px;display:flex;align-items:center;background:rgba(0,0,0,.72);backdrop-filter:blur(25px)}
nav .container{width:100%;display:flex;justify-content:space-between;align-items:center}
.brand{font:500 14px/20px var(--sans);color:var(--ink);letter-spacing:-.01em}
.status{display:inline-flex;align-items:center;gap:8px;font:400 12px/16px var(--sans);color:var(--muted);border:1px solid var(--edge-subtle);border-radius:9999px;padding:4px 10px}
.navr{display:flex;align-items:center;gap:12px}.navr form{margin:0}
.out{all:unset;cursor:pointer;font:500 14px/20px var(--sans);color:var(--muted);padding:2px 6px;border-radius:6px;transition:color .15s var(--ease)}.out:hover,.out:focus-visible{color:var(--ink)}
.status i{width:6px;height:6px;border-radius:50%;background:#3fb27f;box-shadow:0 0 8px #3fb27f}
header{padding:64px 0 48px;animation:rise 1s ease-in-out}
@keyframes rise{from{opacity:0;transform:translateY(12px)}to{opacity:1;transform:none}}
.eyebrow{font:400 16px/1.5 var(--sans);color:var(--muted);margin:0 0 16px}
h1{font:400 76.8px/1 var(--serif);letter-spacing:-.01em;margin:0 0 16px;max-width:900px;
 background-image:linear-gradient(to right bottom,#fff 30%,rgba(255,255,255,.5));-webkit-background-clip:text;background-clip:text;-webkit-text-fill-color:transparent}
h1 em{font-style:normal;background-image:linear-gradient(90deg,var(--violet),#9a54dc);-webkit-background-clip:text;background-clip:text}
.lead{font:400 18px/1.5 var(--sans);color:var(--muted);max-width:480px;margin:0}
.bar{display:flex;flex-wrap:wrap;justify-content:space-between;align-items:center;gap:16px;margin-bottom:32px}
.tabs{display:inline-flex;gap:4px;padding:4px;border:1px solid var(--edge-subtle);border-radius:16px}
.tabs button{all:unset;cursor:pointer;padding:8px 18px;border-radius:12px;font:400 16px/1.5 var(--sans);letter-spacing:-.03em;color:var(--muted);transition:all .2s var(--ease)}
.tabs button:hover{color:var(--ink)}
.tabs button[aria-selected=true]{background:var(--glass);color:#fff;box-shadow:inset 0 0 0 1px var(--edge)}
.tabs button:focus-visible{outline:2px solid var(--violet);outline-offset:2px}
.filters{display:flex;flex-wrap:wrap;gap:8px}
.filters input,.filters select{height:40px;padding:0 12px;font:400 14px/20px var(--sans);color:var(--ink);background:var(--glass);border:1px solid rgba(176,199,217,.145);border-radius:12px;outline:none;transition:border-color .15s var(--ease)}
.filters input{width:240px}.filters input::placeholder{color:#6b6f72}
.filters input:focus,.filters select:focus{border-color:rgba(146,129,247,.6)}
.metrics{display:grid;grid-template-columns:repeat(auto-fit,minmax(170px,1fr));margin-bottom:48px;border-top:1px solid var(--hair);border-bottom:1px solid var(--hair)}
.metric{padding:28px 32px 32px;border-right:1px solid var(--hair)}.metric:last-child{border-right:0}
.metric span{display:block;font:400 14px/20px var(--sans);color:var(--muted);margin-bottom:12px}
.metric b{display:block;font:400 48px/1 var(--sans);letter-spacing:-.04em;color:var(--silver);font-variant-numeric:tabular-nums}
.frame{position:relative;border:1px solid var(--edge);border-bottom-width:0;border-radius:24px 24px 0 0;
 background:linear-gradient(#0b0b0c 0%,#000 220px);overflow:hidden}
.frame::before,.frame::after{content:"";position:absolute;top:0;left:50%;transform:translateX(-50%);width:600px;max-width:80%;height:1px;
 background:linear-gradient(90deg,transparent,rgba(255,255,255,.7),transparent)}
.frame::after{filter:blur(6px);opacity:.6}
.scroll{overflow-x:auto}
table{width:100%;border-collapse:collapse;min-width:760px}
th{font:400 12px/16px var(--sans);color:var(--muted);text-align:left;padding:20px 20px 12px;border-bottom:1px solid var(--hair)}
td{padding:14px 20px;border-bottom:1px solid var(--hair);vertical-align:top;color:var(--ink)}
tbody tr{transition:background .15s var(--ease)}tbody tr:hover{background:rgba(255,255,255,.025)}
td.t{max-width:520px;color:var(--silver)}
.dim{color:var(--muted)}
.pill{display:inline-flex;align-items:center;gap:7px;padding:3px 10px;border-radius:9999px;border:1px solid var(--edge-subtle);font:400 12px/16px var(--sans);color:var(--silver);white-space:nowrap}
.pill i{width:6px;height:6px;border-radius:50%;background:#6b6f72}
.s-investigado i,.s-guion i{background:#e0a84f}.s-renderizado i{background:#38bdf8}.s-programado i,.s-enprogreso i{background:#f59e0b}.s-borrador i{background:#94a3b8}.s-redactado i,.s-planificado i{background:var(--violet)}.s-subido i,.s-publicado i,.s-produccion i{background:#3fb27f}
.ft-head{display:flex;flex-wrap:wrap;justify-content:space-between;align-items:center;gap:12px;margin-bottom:20px}
.ft-meta{display:flex;flex-wrap:wrap;align-items:center;gap:10px}
.ft-actions{display:flex;flex-wrap:wrap;gap:8px}
.ft-btn{height:38px;padding:0 14px;cursor:pointer;font:500 13px var(--sans);color:var(--silver);background:var(--glass);border:1px solid var(--edge);border-radius:12px;transition:all .15s var(--ease)}
.ft-btn:hover,.ft-btn:focus-visible{border-color:var(--violet);color:#fff;outline:none}
.ft-sub{display:block;margin-top:4px;font-size:12px;line-height:1.45;color:var(--muted)}
.ft-code{font:500 12px/16px ui-monospace,SFMono-Regular,Menlo,monospace;color:#c9c2ff}
.office-wrap{border:3px solid #1b1422;border-radius:16px;background:#131826;padding:14px;overflow:hidden;box-shadow:0 16px 40px rgba(0,0,0,.55)}
.office-head{display:flex;flex-wrap:wrap;justify-content:space-between;align-items:center;gap:12px;margin-bottom:12px}
.office-head h3{margin:0;font:600 15px/20px var(--sans);color:#fff}
.office-head p{margin:0;font-size:12px;color:var(--muted)}
#pokeCanvas{display:block;width:100%;max-width:1120px;height:auto;margin:0 auto;border-radius:6px;border:3px solid #1b1422;image-rendering:pixelated;image-rendering:crisp-edges;background:#9fe4ef;cursor:pointer}
.poke-bar{margin-top:12px;padding:14px 18px;border-radius:8px;border:4px solid #1b1422;box-shadow:inset 0 0 0 3px #526787,inset 0 0 0 5px #dce3ee;background:linear-gradient(180deg,#fffdf8 0%,#f5f1e8 100%);font-family:ui-monospace,SFMono-Regular,Menlo,monospace;font-size:13.5px;line-height:1.5;color:#252b38;display:flex;flex-direction:column;gap:6px}
.poke-bar-top{display:flex;justify-content:space-between;align-items:baseline;gap:12px;flex-wrap:wrap}
.poke-bar b{color:#c84032;font-size:15px}
.poke-bar-foot{display:flex;justify-content:space-between;align-items:center;gap:12px;font-size:12px;color:#6c778c}
.poke-prompt{color:#b56d1f;font-weight:700}
a{color:var(--link);text-decoration:none;padding:2px 4px;border-radius:6px;transition:color .15s var(--ease)}a:hover,a:focus-visible{color:#fcfdffef}
.idea{all:unset;cursor:pointer;color:var(--silver)}.idea:hover,.idea:focus-visible{color:#fff;text-decoration:underline}
.pub{display:flex;gap:6px;margin:0}
.pub input{width:190px;height:32px;padding:0 10px;font:400 12px var(--sans);color:var(--ink);background:var(--glass);border:1px solid rgba(176,199,217,.145);border-radius:8px}
.pub button,.close{height:32px;padding:0 12px;cursor:pointer;font:500 12px var(--sans);color:var(--ink);background:var(--glass);border:1px solid var(--edge);border-radius:8px}
dialog{width:min(720px,calc(100% - 32px));max-height:85vh;padding:28px;color:var(--ink);background:#0b0b0c;border:1px solid var(--edge);border-radius:24px}
dialog::backdrop{background:rgba(0,0,0,.75)}
dialog h2{font:400 32px/1.15 var(--serif);margin:0 0 16px}
dialog pre{white-space:pre-wrap;overflow-wrap:anywhere;font:400 14px/1.7 var(--sans);color:var(--silver);margin:0 0 24px}
[hidden]{display:none!important}
.team{overflow-x:auto;padding-bottom:8px}
.map{position:relative;width:1380px;height:520px;margin:0 auto}
.map svg{position:absolute;inset:0}
.map path{fill:none;stroke:rgba(214,235,253,.35);stroke-width:1.5}
.map .zone{stroke:rgba(146,129,247,.45);stroke-dasharray:6 6}
.map marker path{fill:rgba(214,235,253,.55);stroke:none}
.zl{position:absolute;left:16px;top:318px;padding:0 8px;background:#000;font:400 12px/16px var(--sans);color:var(--muted)}
.node{position:absolute;width:196px;height:112px;display:flex;flex-direction:column;align-items:flex-start;justify-content:space-between;gap:6px;padding:12px;cursor:pointer;text-align:left;color:var(--ink);background:#0b0b0c;border:1px solid var(--edge);border-radius:16px;transition:border-color .15s var(--ease)}
.node:hover,.node:focus-visible{border-color:var(--violet);outline:none}
.node b{font:500 13px/18px var(--sans);overflow-wrap:anywhere}.node small{font:400 11px/14px var(--sans);color:var(--muted)}
.node.you{border-style:dashed}
.chips{display:flex;flex-wrap:wrap;gap:4px}
.chip{padding:2px 8px;border-radius:9999px;font:400 11px/14px var(--sans);color:#d9d3ff;background:rgba(146,129,247,.16);border:1px solid rgba(146,129,247,.4)}
.chip.none{color:var(--muted);background:transparent;border-color:var(--edge-subtle)}
#docchips{margin:0 0 16px}
.dash{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(420px,100%),1fr));gap:16px}
.dash .metrics{grid-column:1/-1;margin-bottom:16px}.dash .wide{grid-column:1/-1}
.card{min-width:0;padding:20px;border:1px solid var(--edge);border-radius:20px;background:#0b0b0c}
.card h3,.docm h3{margin:0 0 4px;font:500 14px/20px var(--sans)}
.card p,.docm p{margin:0 0 14px;color:var(--muted);font-size:12px}
.hbar{display:grid;grid-template-columns:130px 1fr 64px;align-items:center;gap:10px;margin:6px 0;font-size:12px;color:var(--muted)}
.hbar i{display:block;height:10px;border-radius:0 4px 4px 0;background:var(--violet)}
.hbar b{font-weight:500;color:var(--silver);text-align:right;font-variant-numeric:tabular-nums}
.videos{display:flex;flex-wrap:wrap;gap:8px}
.vid{cursor:pointer;padding:10px 16px;font:400 13px/20px var(--sans);color:var(--silver);background:var(--glass);border:1px solid var(--edge);border-radius:12px}
.vid:hover,.vid:focus-visible{border-color:var(--violet);outline:none}
.docm .metrics{grid-template-columns:repeat(auto-fit,minmax(130px,1fr));margin:0}.docm .metric{padding:12px 16px}.docm .metric span{margin-bottom:4px}.docm .metric b{font-size:26px}
.docm h3{margin-top:20px}.docm a{display:inline-block;margin:16px 0}
.empty{padding:48px;text-align:center;color:var(--muted)}
.fade{height:96px;background:linear-gradient(rgba(0,0,0,0),#000);margin-top:-1px}
.horizon{position:relative;margin-top:48px;height:200px;overflow:hidden}
.horizon svg{position:absolute;left:0;right:0;bottom:-70px;width:100%;height:auto}
.horizon::before{content:"";position:absolute;left:0;right:0;bottom:0;height:1px;background:rgba(255,255,255,.1)}
.horizon::after{content:"";position:absolute;inset:auto 10% -120px;height:240px;background:radial-gradient(closest-side,rgba(255,255,255,.03),transparent)}
footer{padding:32px 0 48px;color:var(--muted);font:400 12px/16px var(--sans)}
@media (max-width:760px){h1{font-size:48px}header{padding:40px 0 32px}.filters,.filters input{width:100%}.filters select{flex:1}
 .metrics{grid-template-columns:1fr 1fr}.metric{padding:20px;border-bottom:1px solid var(--hair)}.metric:nth-child(2n){border-right:0}.metric b{font-size:36px}.horizon{height:110px}.horizon svg{bottom:-36px}}
@media (prefers-reduced-motion:reduce){*{animation:none!important;transition:none!important}}
</style></head><body>
<nav><div class="container"><span class="brand">Kuota · Growth</span><span class="navr"><span class="status"><i></i>En vivo desde Supabase</span><form method="post" action="/"><button class="out" name="action" value="logout">Salir</button></form></span></div></nav>
<main class="container">
<header>
 <p class="eyebrow">Registro global del equipo</p>
 <h1>Cada tema, <em>una sola vez</em></h1>
 <p class="lead">Las ideas con su investigación y el estado de cada artículo y video, tal como lo marcan los agentes de todo el equipo.</p>
</header>
<div class="bar">
 <div class="tabs" role="tablist" aria-label="Canal">
  <button role="tab" data-t="metricas" aria-selected="true">Métricas</button>
  <button role="tab" data-t="idea" aria-selected="false">Ideas</button>
  <button role="tab" data-t="blog" aria-selected="false">Blog</button>
  <button role="tab" data-t="video" aria-selected="false">Redes</button>
  <button role="tab" data-t="equipo" aria-selected="false">Equipo</button>
  <button role="tab" data-t="oficina" aria-selected="false">Oficina 🎮</button>
  <button role="tab" data-t="features" aria-selected="false">Features</button>
 </div>
 <div class="filters">
  <input id="q" type="search" placeholder="Buscar tema" aria-label="Buscar tema">
  <select id="pilar" aria-label="Pilar"></select><select id="estado" aria-label="Estado"></select>
 </div>
</div>
<section class="metrics" id="kpis" aria-label="Resumen"></section>
<div class="frame"><div class="scroll"><table><thead id="head"></thead><tbody id="rows"></tbody></table></div></div>
<section class="team" id="team" aria-label="Equipo de agentes" hidden><div class="map" id="map"></div></section>
<section class="dash" id="dash" aria-label="Métricas de TikTok" hidden></section>
<section id="office" aria-label="Oficina de agentes estilo Pokémon" hidden>
 <div class="office-wrap">
  <div class="office-head"><div><h3>KUOTA GROWTH HQ · Oficina Pokémon GBA</h3><p>Haz clic en cualquier agente o escritorio para inspeccionar su misión y salidas del CRM en tiempo real.</p></div><span class="status"><i></i>Sincronizado con CRM</span></div>
  <canvas id="pokeCanvas" width="800" height="448"></canvas>
  <div class="poke-bar">
   <div class="poke-bar-top"><b id="pokeName">CRM [EN VIVO · SUPABASE]</b><span id="pokeStats" style="font-size:12px;color:#6c778c"></span></div>
   <div id="pokeMsg">Haz clic en cualquier estación de la oficina Pokémon GBA para inspeccionar el estado del agente y su último entregable.</div>
   <div class="poke-bar-foot"><span>Tip: Ejecuta npm run office localmente para el motor completo con BFS, + Agente, SFX 8-bit y portadas.</span><span class="poke-prompt">¿Qué espero de ti? ▸</span></div>
  </div>
 </div>
</section>
<section id="features" aria-label="Feature Tracker oficial de Kuota" hidden>
 <div class="ft-head">
  <div class="ft-meta">
   <span class="status"><i></i><span id="ftVer">Kuota v${FEATURES_TRACKER.version}</span></span>
   <span class="dim" id="ftUpdated">Fuente única en Git · features-tracker.json</span>
  </div>
  <div class="ft-actions">
   <div class="filters">
    <input id="ftQ" type="search" placeholder="Buscar feature o módulo" aria-label="Buscar feature">
    <select id="ftMod" aria-label="Módulo"></select>
    <select id="ftEst" aria-label="Estado"></select>
   </div>
   <button type="button" class="ft-btn" id="ftCopy">Copiar JSON (Sales CRM)</button>
   <button type="button" class="ft-btn" id="ftDl">Descargar JSON</button>
  </div>
 </div>
 <div class="metrics" id="ftKpis" aria-label="Resumen de features"></div>
 <div class="frame"><div class="scroll"><table><thead><tr><th>ID</th><th>Funcionalidad</th><th>Módulo</th><th>Release</th><th>Estado</th><th>Linear</th><th>Enlace</th></tr></thead><tbody id="ftRows"></tbody></table></div></div>
</section>
<div class="fade" aria-hidden="true"></div>
<div class="horizon" aria-hidden="true"><svg viewBox="0 0 1232 265" preserveAspectRatio="xMidYMax meet">
 <text x="616" y="250" text-anchor="middle" font-family="Inter,system-ui,sans-serif" font-weight="700" font-size="330" letter-spacing="-18" fill="rgba(255,255,255,.05)">Kuota</text></svg></div>
<dialog id="doc" aria-labelledby="doct"><h2 id="doct" tabindex="-1" autofocus></h2><div class="chips" id="docchips"></div><pre id="docb"></pre><div class="docm" id="docm"></div><form method="dialog"><button class="close">Cerrar</button></form></dialog>
<footer>Datos leídos en el servidor en cada visita · Kuota</footer>
</main>
<script>
const DATA = __DATA__;
const FOTOS = __FOTOS__, CUENTA = __CUENTA__; // TikTok history, newest first
const FEATURES_TRACKER = __FEATURES__;
const ORDER = {idea:["Idea","Reservada","Guion","Renderizado","Programado","Publicado"], blog:["Pendiente","Investigado","Redactado","Subido"], video:["Pendiente","Guion","Renderizado","Programado","Borrador","Publicado"]};
const FUENTES = {noticia:"Noticia", consejo:"Consejo"};
// An idea's state is the furthest state of the videos made from it, so nobody has to mark it twice.
const IDEAS = DATA.filter(x => FUENTES[x.tipo]).map(x => {
  const vs = DATA.filter(v => v.tipo === "video" && v.idea_id === x.id);
  const v = vs.find(v => v.estado === "Publicado") || vs.find(v => v.estado === "Guion") || vs[0];
  return {...x, estado: !v ? "Idea" : v.estado === "Pendiente" ? "Reservada" : v.estado, url: v && v.url, grupo: FUENTES[x.tipo]};
});
const list = () => tipo === "idea" ? IDEAS : DATA.filter(x => x.tipo === tipo && x.fuente !== "tiktok");
const link = u => /^https?:\\/\\//.test(u || "") ? '<a href="' + esc(u) + '" target="_blank" rel="noopener">Ver ↗</a>' : '<span class="dim">—</span>';
const group = x => tipo === "idea" ? x.grupo : x.pilar;
let tipo = "metricas";
const $ = id => document.getElementById(id);
const esc = s => String(s ?? "").replace(/[&<>"']/g, c => ({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
const cls = s => "s-" + String(s).toLowerCase().normalize("NFD").replace(/[^a-z]/g, "");
const fecha = d => new Date(d).toLocaleDateString("es-PE", {day:"2-digit", month:"short", year:"numeric"});
const fechaHoraLima = d => d ? new Date(d).toLocaleString("es-PE", {timeZone:"America/Lima", day:"2-digit", month:"short", hour:"2-digit", minute:"2-digit"}) : "—";
const horaSlot = v => { const d = new Date(v.publicado); const h = Number(new Intl.DateTimeFormat("en-US", {timeZone:"America/Lima", hour:"2-digit", hour12:false}).format(d)) % 24; return String(h).padStart(2,"0") + ":00"; };
const opts = (el, label, vals) => { el.innerHTML = '<option value="">' + label + '</option>' + vals.map(v => '<option>' + esc(v) + '</option>').join(""); };

// shortcut: the team is written here by hand (Vercel only deploys this folder); test_blogcontent.py fails if one is missing.
// [x, y, kind, skills, what it does, what it leaves]
const TEAM = {
  "consultor-financiero": [0, 20, "Agente", [], "Redacta 10 consejos financieros para dueños de mype y personas, y los sube al CRM como ideas.", "consejos-financieros/<fecha>.md"],
  "kuota-guionista": [230, 20, "Agente", ["kuota-guion-video"], "Escribe guiones Sci-Fi Sitcom Toon (Pepe, Carla, Rocki) desde consejos, noticias o blog.", "Videos_redes/Guiones/<tema>.md"],
  "kuota-video-producer": [460, 20, "Agente", ["lemo-opuscar"], "Renderiza video 9:16 TikTok + voces es-PE + música + mezcla -14 LUFS + portada 3:4 segura.", "Videos_redes/Renders/<tema>/*.mp4 + cover-tiktok.jpg"],
  "kuota-scheduler": [690, 20, "Agente", [], "Programa colas con intervalos desiguales (America/Lima) para testear horarios de mayor alcance.", "Videos_redes/schedule.json + hora_lima en CRM"],
  "kuota-tiktok-publisher": [920, 20, "Agente", [], "Sube el video con caption, hashtags, portada y etiqueta IA, y marca Publicado + hora exacta en el CRM.", "publish-receipt.json + estado Publicado en CRM"],
  "kuota-analista": [1150, 20, "Agente", [], "Lee métricas de TikTok, cruza vistas por hora Lima y retención 3 s, y recomienda qué probar.", "Pestaña Métricas del CRM y reporte en chat"],
  "kuota-news": [0, 170, "Skill", ["kuota-news"], "Busca noticias y normas del Perú (SUNAT, SBS, BCRP) que afectan a mypes y las sube como ideas.", "news/<fecha>.md"],
  "kuota-tiktok-orquestador": [460, 170, "Agente", ["kuota-guion-video", "lemo-opuscar"], "Orquesta de punta a punta el flujo consejo → guion → render → portada → scheduler → publicación → CRM.", "Temporada completa lista y sincronizada"],
  "kuota-blog-orquestador": [920, 170, "Skill", ["kuota-blog-orquestador"], "Revisa cómo va el blog, encuentra lo que falta y lanza los agentes de esa línea cuando se lo pides.", "Reporte de estado y envío a la landing"],
  "kuota-blog": [0, 350, "Agente", [], "Propone temas de blog como preguntas directas de un dueño de mype.", "Blogcontent/Contenidos<fecha>.xlsx (Pendiente)"],
  "kuota-blog-research": [230, 350, "Agente", [], "Investiga cada pregunta con fuentes verificadas, sin redactar el artículo.", "Blogcontent/research/<tema>.md (Investigado)"],
  "kuota-blog-writer": [460, 350, "Agente", ["kuota-blog-redaccion"], "Redacta el artículo usando solo lo que trae la investigación.", "Blogcontent/articulos/<tema>.md (Redactado)"],
  "kuota-blog-images": [690, 350, "Agente", [], "Genera la imagen de cada artículo en Google Flow.", "Blogcontent/imágenes blog/<tema> (Con imagen)"],
  "kuota-blog-publisher": [920, 350, "Agente", [], "Sube los artículos listos a la web de Kuota, solo cuando se lo pides.", "Artículo publicado en el blog (Subido)"],
};
const LINKS = [["consultor-financiero", "kuota-guionista"], ["kuota-news", "kuota-guionista"], ["kuota-news", "kuota-blog"],
  ["kuota-guionista", "kuota-video-producer"], ["kuota-video-producer", "kuota-scheduler"], ["kuota-scheduler", "kuota-tiktok-publisher"],
  ["kuota-tiktok-publisher", "kuota-analista"], ["kuota-tiktok-orquestador", "kuota-video-producer"], ["kuota-blog-writer", "kuota-guionista"],
  ["kuota-blog", "kuota-blog-research"], ["kuota-blog-research", "kuota-blog-writer"], ["kuota-blog-writer", "kuota-blog-images"], ["kuota-blog-images", "kuota-blog-publisher"]];
const chips = k => k[3].map(c => '<span class="chip">' + c + "</span>").join("") || '<span class="chip none">sin skill</span>';

function drawTeam() {
  const path = ([a, b]) => {
    const [x1, y1] = TEAM[a], [x2, y2] = TEAM[b];
    if (y1 === y2) return "M" + (x1 + 196) + " " + (y1 + 56) + "H" + (x2 - 4);
    if (x1 === x2) return "M" + (x1 + 98) + " " + (y1 < y2 ? y1 + 112 : y1) + "V" + (y1 < y2 ? y2 - 4 : y2 + 116);
    return "M" + (x1 + 196) + " " + (y1 + 56) + "C" + (x1 + 300) + " " + (y1 + 56) + " " + (x2 - 120) + " " + (y2 + 80) + " " + (x2 - 4) + " " + (y2 + 80);
  };
  $("map").innerHTML = '<svg width="1380" height="520" aria-hidden="true"><defs><marker id="tip" viewBox="0 0 8 8" refX="6" refY="4" markerWidth="8" markerHeight="8" orient="auto"><path d="M0 0L8 4L0 8z"/></marker></defs>' +
    '<rect class="zone" x="1" y="326" width="1140" height="160" rx="22" fill="none" stroke="rgba(146,129,247,.45)" stroke-dasharray="6 6"/>' +
    '<path class="zone" d="M1018 282V322" marker-end="url(#tip)"/>' +
    LINKS.map(l => '<path d="' + path(l) + '" marker-end="url(#tip)"/>').join("") + "</svg>" +
    '<span class="zl">Línea del blog · la coordina el orquestador</span>' +
    Object.entries(TEAM).map(([n, k]) => '<button class="node' + (k[2] === "Tú" ? " you" : "") + '" data-n="' + n + '" style="left:' + k[0] + "px;top:" + k[1] + 'px">' +
      "<small>" + k[2] + "</small><b>" + n + '</b><span class="chips">' + (k[2] === "Tú" ? "" : chips(k)) + "</span></button>").join("");
}
drawTeam();

$("map").onclick = ev => {
  const b = ev.target.closest(".node");
  if (!b) return;
  const n = b.dataset.n, k = TEAM[n];
  const from = LINKS.filter(l => l[1] === n).map(l => l[0]), to = LINKS.filter(l => l[0] === n).map(l => l[1]);
  $("doct").textContent = n; $("docm").innerHTML = "";
  $("docchips").innerHTML = k[2] === "Tú" ? "" : chips(k);
  $("docb").textContent = k[4] + "\\n\\nRecibe de: " + (from.join(", ") || "tu pedido") + "\\nEntrega a: " + (to.join(", ") || "—") + "\\nDeja: " + k[5];
  $("doc").showModal();
};

// ---- Métricas: every figure comes from the newest snapshot of each video.
const seen = new Set();
const VIDEOS = FOTOS.filter(f => !seen.has(f.item_id) && seen.add(f.item_id)).sort((a, b) => String(b.publicado).localeCompare(String(a.publicado)));
const num = v => Number(v) || 0;
const sum = (xs, f) => xs.reduce((s, x) => s + num(f(x)), 0);
const pct = v => v == null ? "—" : (v * 100).toFixed(v < .1 ? 1 : 0) + "%";
const secs = v => v == null ? "—" : Math.round(v) + " s";
const acciones = v => num(v.likes) + num(v.comentarios) + num(v.compartidos) + num(v.guardados);
const tasa = v => num(v.vistas) ? acciones(v) / num(v.vistas) : null;
// Average weighted by views, over the videos that have the figure.
const media = (xs, f) => { const has = xs.filter(x => f(x) != null && num(x.vistas)); const t = sum(has, x => x.vistas); return t ? sum(has, x => f(x) * x.vistas) / t : null; };
const subida = v => new Date(v.publicado).toLocaleString("es-PE", {timeZone:"America/Lima", day:"2-digit", month:"short", hour:"2-digit", minute:"2-digit"});
const dia = d => new Date(d + "T12:00").toLocaleDateString("es-PE", {day:"2-digit", month:"short"});
const SEGUNDOS = ["1", "3", "5", "10", "15", "30", "60"];
const bars = (items, fmt, max) => {
  const top = max || Math.max(...items.map(i => num(i[1])), 0) || 1;
  return items.map(([l, v]) => '<div class="hbar" title="' + esc(l) + ": " + esc(fmt(v)) + '"><span>' + esc(l) + '</span><span><i style="width:' +
    Math.min(100, num(v) / top * 100) + '%"></i></span><b>' + esc(fmt(v)) + "</b></div>").join("") || "<p>Sin datos todavía.</p>";
};
const card = (title, note, body, wide) => '<div class="card' + (wide ? " wide" : "") + '"><h3>' + title + "</h3><p>" + note + "</p>" + body + "</div>";
const tiles = k => '<div class="metrics">' + k.map(([l, v]) => '<div class="metric"><span>' + l + "</span><b>" + esc(v) + "</b></div>").join("") + "</div>";
const fuentes = vs => [...new Set(vs.flatMap(v => Object.keys(v.fuentes || {})))]
  .map(k => [k, media(vs, v => v.fuentes ? num(v.fuentes[k]) : null)]).sort((a, b) => b[1] - a[1]);

function drawDash() {
  if (!VIDEOS.length) { $("dash").innerHTML = card("Sin métricas", "Pide al agente kuota-analista que actualice las métricas.", "", true); return; }
  const vistas = sum(VIDEOS, v => v.vistas), alcance = sum(CUENTA, d => d.alcance);
  const dias = CUENTA.slice(0, 14).reverse();
  $("dash").innerHTML = tiles([["Vistas", vistas], ["Interacción", pct(vistas ? sum(VIDEOS, acciones) / vistas : null)],
      ["Siguen a los 3 s", pct(media(VIDEOS, v => v.retencion?.["3"]))], ["Tiempo promedio", secs(media(VIDEOS, v => v.tiempo_promedio))],
      ["Personas alcanzadas", alcance || "Sin dato"]]) +
    card("Vistas por día", "Toda la cuenta, últimos " + dias.length + " días. TikTok tarda 24 a 48 h: los más recientes pueden salir en 0.", bars(dias.map(d => [dia(d.fecha), d.vistas]), num)) +
    card("Retención promedio", "Porcentaje que sigue viendo en cada segundo, ponderado por vistas.",
      bars(SEGUNDOS.map(s => [s + " s", media(VIDEOS, v => v.retencion?.[s])]).filter(x => x[1] != null), pct, 1)) +
    card("Vistas por video", "Según la fecha de subida.", bars(VIDEOS.map(v => [subida(v), v.vistas]), num)) +
    card("Interacción por video", "Likes, comentarios, compartidos y guardados entre vistas.", bars(VIDEOS.map(v => [subida(v), tasa(v)]), pct)) +
    card("Rendimiento por hora de subida (Lima)", "Vistas promedio según la hora de publicación (America/Lima) para detectar mejores horarios.",
      bars(Object.entries(VIDEOS.reduce((m, v) => { const h = horaSlot(v); (m[h] = m[h] || []).push(num(v.vistas)); return m; }, {}))
        .map(([h, vs]) => [h + " (" + vs.length + ")", Math.round(vs.reduce((a, b) => a + b, 0) / vs.length)]).sort((a, b) => b[1] - a[1]), num)) +
    card("De dónde llegan las vistas", "Reparto por fuente de tráfico.", bars(fuentes(VIDEOS), pct, 1)) +
    card("Detalle por video", "Dato del " + dia(FOTOS[0].fecha) + " · elige una fecha de subida.",
      '<div class="videos">' + VIDEOS.map(v => '<button class="vid" data-id="' + esc(v.item_id) + '">' + esc(subida(v)) + " · Ver métricas</button>").join("") + "</div>", true);
}

$("dash").onclick = ev => {
  const b = ev.target.closest(".vid");
  if (!b) return;
  const v = VIDEOS.find(v => v.item_id === b.dataset.id), hist = FOTOS.filter(f => f.item_id === v.item_id).reverse();
  $("doct").textContent = "Subido el " + subida(v);
  $("docchips").innerHTML = ""; $("docb").textContent = v.titulo || "Sin descripción";
  $("docm").innerHTML = tiles([["Vistas", num(v.vistas)], ["Likes", num(v.likes)], ["Comentarios", num(v.comentarios)], ["Compartidos", num(v.compartidos)],
      ["Guardados", num(v.guardados)], ["Interacción", pct(tasa(v))], ["Tiempo promedio", secs(v.tiempo_promedio)], ["Lo ven completo", pct(v.ve_completo)]]) +
    "<h3>Retención</h3><p>Duración: " + secs(v.duracion) + "</p>" + bars(SEGUNDOS.filter(s => v.retencion?.[s] != null).map(s => [s + " s", v.retencion[s]]), pct, 1) +
    "<h3>Fuentes de tráfico</h3>" + bars(fuentes([v]), pct, 1) +
    "<h3>Histórico de vistas</h3><p>Una barra por cada día en que se guardó una foto.</p>" + bars(hist.map(f => [dia(f.fecha), f.vistas]), num) +
    '<a href="https://www.tiktok.com/@kuota.pro/video/' + esc(v.item_id) + '" target="_blank" rel="noopener">Ver en TikTok ↗</a>';
  $("doc").showModal();
};
drawDash();

// ---- Oficina Pixel estilo Pokémon GBA (Wasi Bonsai) conectada al estado real del CRM
const POKE_AGENTS = [
  { id: "kuota-tiktok-orquestador", label: "ORQUESTADOR", dx: 168, dy: 50, w: 64, col: "#f2541b", hair: "#f2541b", isRocki: true },
  { id: "kuota-guionista", label: "GUIONISTA", dx: 42, dy: 88, w: 52, col: "#e03e45", hair: "#2a1b14" },
  { id: "kuota-video-producer", label: "PRODUCER", dx: 104, dy: 98, w: 52, col: "#f5b82e", hair: "#1d2436" },
  { id: "kuota-tiktok-publisher", label: "PUBLICADOR", dx: 172, dy: 108, w: 56, col: "#1A3BB0", hair: "#4a2b18" },
  { id: "kuota-crm", label: "CRM", dx: 240, dy: 104, w: 52, col: "#2b9c74", hair: "#52341c", alert: "! CRM en vivo" },
  { id: "kuota-news", label: "NEWS", dx: 302, dy: 114, w: 52, col: "#7c3aed", hair: "#f0b841" },
  { id: "consultor-financiero", label: "FINANZAS", dx: 64, dy: 158, w: 52, col: "#1f9a52", hair: "#2c3e50" },
  { id: "kuota-analista", label: "ANALISTA", dx: 134, dy: 166, w: 52, col: "#0ea5e9", hair: "#1e293b" },
  { id: "kuota-scheduler", label: "SCHEDULER", dx: 204, dy: 174, w: 52, col: "#ec4899", hair: "#d62839" },
  { id: "kuota-blog-writer", label: "BLOG", dx: 274, dy: 178, w: 52, col: "#14b8a6", hair: "#78350f" },
];
let pokeTick = 0, pokeRaf = null, pokeSel = "kuota-crm";
const pokeBuf = document.createElement("canvas"); pokeBuf.width = 400; pokeBuf.height = 224;
const pctx = pokeBuf.getContext("2d"); pctx.imageSmoothingEnabled = false;

function drawPokeOffice() {
  const cv = $("pokeCanvas"); if (!cv || $("office").hidden) return;
  const ctx = cv.getContext("2d"); pokeTick++;
  const W = 400, H = 224, T = 16;
  const pubCnt = DATA.filter(x => x.tipo === "video" && x.estado === "Publicado").length;
  const vidCnt = DATA.filter(x => x.tipo === "video").length;
  $("pokeStats").textContent = pubCnt + "/" + vidCnt + " videos publicados · " + IDEAS.length + " ideas";
  // 1. Ice-cyan Pokémon GBA tiled floor
  for (let r = 2; r < 14; r++) for (let c = 0; c < 25; c++) {
    const x = c * T, y = r * T;
    pctx.fillStyle = ((r + c) % 2 === 0) ? "#9fe4ef" : "#95dce8"; pctx.fillRect(x, y, T, T);
    pctx.fillStyle = "#b4edf5"; pctx.fillRect(x + 1, y + 1, T - 2, 1);
    pctx.fillStyle = "#6ec2d3"; pctx.fillRect(x, y + T - 1, T, 1); pctx.fillRect(x + T - 1, y, 1, T);
  }
  pctx.fillStyle = "rgba(20,48,72,.16)"; pctx.fillRect(0, 32, W, 4);
  // 2. Butter-yellow upper wall + plum baseboard
  pctx.fillStyle = "#f2da74"; pctx.fillRect(0, 0, W, 27);
  pctx.fillStyle = "#e5c858"; for (let x = 0; x < W; x += 16) pctx.fillRect(x, 0, 1, 27);
  pctx.fillStyle = "#1b1422"; pctx.fillRect(0, 26, W, 1);
  pctx.fillStyle = "#693780"; pctx.fillRect(0, 27, W, 2);
  pctx.fillStyle = "#482359"; pctx.fillRect(0, 29, W, 3);
  pctx.fillStyle = "#1b1422"; pctx.fillRect(0, 31, W, 1);
  // 3. Signboard KUOTA GROWTH HQ + Lima Wall Clock + Bookshelves
  pctx.fillStyle = "#1b1422"; pctx.fillRect(148, 2, 104, 21);
  pctx.fillStyle = "#5c3822"; pctx.fillRect(149, 3, 102, 19);
  pctx.fillStyle = "#14261c"; pctx.fillRect(151, 5, 98, 15);
  pctx.fillStyle = "#9ef0a8"; pctx.font = "bold 8px monospace"; pctx.textAlign = "center";
  pctx.fillText("KUOTA GROWTH HQ", 200, 15);
  // Round Lima wall clock
  pctx.fillStyle = "#1b1422"; pctx.fillRect(266, 5, 26, 18); pctx.fillRect(267, 3, 24, 22);
  pctx.fillStyle = "#ffffff"; pctx.fillRect(268, 7, 22, 14); pctx.fillRect(269, 6, 20, 16);
  const limaNow = new Date().toLocaleTimeString("es-PE", { timeZone: "America/Lima", hour: "2-digit", minute: "2-digit", hour12: false });
  pctx.fillStyle = "#1b1422"; pctx.font = "bold 7px monospace"; pctx.fillText(limaNow, 279, 16);
  // Colorful bookshelves
  [28, 310].forEach(bx => {
    pctx.fillStyle = "#1b1422"; pctx.fillRect(bx, 3, 44, 24);
    pctx.fillStyle = "#8b5a34"; pctx.fillRect(bx + 1, 4, 42, 22);
    const cols = ["#e63946", "#3a86ff", "#ffbe0b", "#2ec4b6", "#8338ec", "#fb5607", "#38b000"];
    for (let row = 0; row < 2; row++) for (let i = 0; i < 9; i++) {
      pctx.fillStyle = cols[(i + row * 3) % cols.length]; pctx.fillRect(bx + 4 + i * 4, 7 + row * 10, 3, 7);
    }
  });
  // Red Coordinator rug + blue sliding entrance door + corner props
  pctx.fillStyle = "#8c1d24"; pctx.fillRect(164, 80, 72, 19);
  pctx.fillStyle = "#e03e45"; pctx.fillRect(165, 81, 70, 15);
  pctx.fillStyle = "#1b1422"; pctx.fillRect(354, 180, 34, 40);
  pctx.fillStyle = "#2458c4"; pctx.fillRect(355, 181, 32, 38);
  pctx.fillStyle = "#3c7df0"; pctx.fillRect(357, 183, 28, 34);
  // Plants, water cooler, bonsai
  [[8, 22], [374, 48]].forEach(([px, py]) => {
    pctx.fillStyle = "#1b1422"; pctx.fillRect(px + 3, py + 16, 12, 11);
    pctx.fillStyle = "#e7edf5"; pctx.fillRect(px + 4, py + 17, 10, 9);
    pctx.fillStyle = "#1b1422"; pctx.fillRect(px + 1, py + 4, 16, 13);
    pctx.fillStyle = "#209c3b"; pctx.fillRect(px + 2, py + 5, 14, 11);
    pctx.fillStyle = "#53d669"; pctx.fillRect(px + 4, py + 6, 6, 4);
  });
  pctx.fillStyle = "#1b1422"; pctx.fillRect(12, 146, 16, 28);
  pctx.fillStyle = "#68c8f5"; pctx.fillRect(14, 147, 12, 9);
  pctx.fillStyle = "#e7edf5"; pctx.fillRect(13, 156, 14, 17);
  pctx.fillStyle = "#2b8af0"; pctx.fillRect(15, 161, 3, 3);
  pctx.fillStyle = "#f03e5e"; pctx.fillRect(21, 161, 3, 3);
  pctx.fillStyle = "#1b1422"; pctx.fillRect(362, 138, 28, 18);
  pctx.fillStyle = "#8b4e23"; pctx.fillRect(363, 139, 26, 16);
  pctx.fillStyle = "#209c3b"; pctx.fillRect(366, 122, 18, 9);
  // 4. Pixel agents seated cleanly behind oak desks + CRT monitors + bubbles
  POKE_AGENTS.forEach((a, i) => {
    const bob = Math.sin(pokeTick * 0.08 + i) > 0.6 ? -1 : 0;
    const ax = a.dx + 19, ay = a.dy + 5;
    // Sprite peeking behind top of desk (1px black outline)
    pctx.fillStyle = "#1b1422"; pctx.fillRect(ax - 6, ay - 16 + bob, 12, 14);
    pctx.fillStyle = a.hair; pctx.fillRect(ax - 5, ay - 15 + bob, 10, 5);
    pctx.fillStyle = a.isRocki ? "#ffffff" : "#f4c599"; pctx.fillRect(ax - 5, ay - 10 + bob, 10, 5);
    pctx.fillStyle = "#1b1422"; pctx.fillRect(ax - 3, ay - 9 + bob, 2, 2); pctx.fillRect(ax + 1, ay - 9 + bob, 2, 2);
    pctx.fillStyle = a.col; pctx.fillRect(ax - 5, ay - 5 + bob, 10, 6);
    // Wooden desk with recessed nameplate & CRT monitor
    pctx.fillStyle = pokeSel === a.id ? "#ffe066" : "#1b1422"; pctx.fillRect(a.dx - (pokeSel === a.id ? 1 : 0), a.dy - (pokeSel === a.id ? 1 : 0), a.w + (pokeSel === a.id ? 2 : 0), 22 + (pokeSel === a.id ? 2 : 0));
    pctx.fillStyle = "#1b1422"; pctx.fillRect(a.dx, a.dy, a.w, 22);
    pctx.fillStyle = "#e8c07a"; pctx.fillRect(a.dx + 1, a.dy + 1, a.w - 2, 9);
    pctx.fillStyle = "#a05a2c"; pctx.fillRect(a.dx + 1, a.dy + 11, a.w - 2, 10);
    pctx.fillStyle = "#753d1a"; pctx.fillRect(a.dx + 3, a.dy + 12, a.w - 6, 8);
    pctx.fillStyle = "#ffe9b8"; pctx.font = "bold 6px monospace"; pctx.textAlign = "center";
    pctx.fillText(a.label, a.dx + a.w / 2, a.dy + 18);
    // Retro CRT monitor on right side of desk
    const mx = a.dx + a.w - 18, my = a.dy - 8;
    pctx.fillStyle = "#1b1422"; pctx.fillRect(mx, my, 16, 14);
    pctx.fillStyle = "#d4dce6"; pctx.fillRect(mx + 1, my + 1, 14, 11);
    pctx.fillStyle = (pokeTick + i * 9) % 50 < 25 ? "#2de2e6" : "#384152"; pctx.fillRect(mx + 3, my + 3, 10, 7);
    // Floating [ Z ] or golden alert bubble
    if (a.alert) {
      const bw = 54, bx = ax - bw / 2, by = ay - 30 + bob;
      pctx.fillStyle = "#d99b1e"; pctx.fillRect(bx, by, bw, 12);
      pctx.fillStyle = "#fffdf5"; pctx.fillRect(bx + 1, by + 1, bw - 2, 10);
      pctx.fillStyle = "#1b1422"; pctx.font = "bold 6px monospace"; pctx.fillText(a.alert, ax, by + 8);
    } else {
      const bx = ax - 6, by = ay - 27 + bob;
      pctx.fillStyle = "#1b1422"; pctx.fillRect(bx, by, 12, 9);
      pctx.fillStyle = "#ffffff"; pctx.fillRect(bx + 1, by + 1, 10, 7);
      pctx.fillStyle = "#475569"; pctx.font = "bold 6px monospace"; pctx.fillText("Z", ax, by + 7);
    }
  });
  pctx.textAlign = "left";
  ctx.imageSmoothingEnabled = false;
  ctx.clearRect(0, 0, cv.width, cv.height);
  ctx.drawImage(pokeBuf, 0, 0, cv.width, cv.height);
  pokeRaf = requestAnimationFrame(drawPokeOffice);
}
$("pokeCanvas").onclick = ev => {
  const cv = $("pokeCanvas"), r = cv.getBoundingClientRect();
  const mx = (ev.clientX - r.left) * (400 / r.width), my = (ev.clientY - r.top) * (224 / r.height);
  const hit = POKE_AGENTS.find(a => mx >= a.dx - 4 && mx <= a.dx + a.w + 4 && my >= a.dy - 20 && my <= a.dy + 24);
  if (!hit) return;
  pokeSel = hit.id;
  const k = TEAM[hit.id];
  $("pokeName").textContent = hit.label + " [CRM EN VIVO · " + hit.id + "]";
  $("pokeMsg").textContent = (k ? k[4] + " · Entrega: " + k[5] : "Agente CRM de Kuota sincronizado con Supabase y TikTok.");
};

function drawFeatures() {
  const ft = FEATURES_TRACKER || { version: "5.8.0", app_version_code: 35, features: [] };
  const all = Array.isArray(ft.features) ? ft.features : [];
  $("ftVer").textContent = "Kuota v" + (ft.version || "5.8.0") + " · build " + (ft.app_version_code || 35);
  $("ftUpdated").textContent = "Sincronizado en Git (features-tracker.json) · " + (ft.updated_at ? fecha(ft.updated_at) : "hoy");
  const mods = [...new Set(all.map(x => x.module).filter(Boolean))].sort();
  const ests = ["Producción", "En progreso", "Planificado"].filter(s => all.some(x => x.status === s));
  if (!$("ftMod").options.length) opts($("ftMod"), "Todos los módulos", mods);
  if (!$("ftEst").options.length) opts($("ftEst"), "Todos los estados", ests);
  const k = [
    ["Total features", all.length],
    ["Producción", all.filter(x => x.status === "Producción").length],
    ["En progreso", all.filter(x => x.status === "En progreso").length],
    ["Planificado", all.filter(x => x.status === "Planificado").length],
  ];
  $("ftKpis").innerHTML = k.map(([l, n]) => '<div class="metric"><span>' + esc(l) + '</span><b>' + n + '</b></div>').join("");
  const q = $("ftQ").value.toLowerCase(), m = $("ftMod").value, s = $("ftEst").value;
  const xs = all.filter(x => (!m || x.module === m) && (!s || x.status === s) &&
    (!q || (x.id + " " + x.title + " " + x.summary + " " + x.module + " " + (x.linear_id || "")).toLowerCase().includes(q)));
  $("ftRows").innerHTML = xs.map(x => '<tr><td class="ft-code">' + esc(x.id) + '</td><td class="t">' + esc(x.title) +
    '<span class="ft-sub">' + esc(x.summary || "") + '</span></td><td class="dim">' + esc(x.module) +
    '</td><td class="ft-code">' + esc(x.release || "—") + '</td><td><span class="pill ' + cls(x.status) + '"><i></i>' + esc(x.status) +
    '</span></td><td>' + (x.linear_id ? '<a class="ft-code" href="https://linear.app/juzaki/issue/' + esc(x.linear_id) + '" target="_blank" rel="noopener">' + esc(x.linear_id) + '</a>' : '<span class="dim">—</span>') +
    '</td><td>' + link(x.url) + '</td></tr>').join("") || '<tr><td colspan="7" class="empty">Sin features con ese filtro</td></tr>';
}
["ftQ", "ftMod", "ftEst"].forEach(id => $(id).oninput = drawFeatures);
$("ftCopy").onclick = async () => {
  try {
    await navigator.clipboard.writeText(JSON.stringify(FEATURES_TRACKER, null, 2));
    $("ftCopy").textContent = "JSON copiado ✓";
    setTimeout(() => { $("ftCopy").textContent = "Copiar JSON (Sales CRM)"; }, 2200);
  } catch { window.open("/?features=1", "_blank", "noopener"); }
};
$("ftDl").onclick = () => {
  const blob = new Blob([JSON.stringify(FEATURES_TRACKER, null, 2)], { type: "application/json" });
  const a = document.createElement("a"); a.href = URL.createObjectURL(blob); a.download = "features-tracker.json"; a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1500);
};

function setup() {
  const team = tipo === "equipo", dash = tipo === "metricas", off = tipo === "oficina", feat = tipo === "features";
  $("team").hidden = !team;
  $("dash").hidden = !dash;
  $("office").hidden = !off;
  $("features").hidden = !feat;
  if (pokeRaf) { cancelAnimationFrame(pokeRaf); pokeRaf = null; }
  if (off) drawPokeOffice();
  if (feat) drawFeatures();
  [document.querySelector(".filters"), $("kpis"), document.querySelector(".frame"), document.querySelector(".fade")].forEach(el => el.hidden = team || dash || off || feat);
  if (team || dash || off || feat) return;
  const xs = list();
  const estados = [...new Set([...ORDER[tipo], ...xs.map(x => x.estado)])].filter(e => xs.some(x => x.estado === e));
  opts($("pilar"), tipo === "idea" ? "Todas las fuentes" : "Todos los pilares", [...new Set(xs.map(group).filter(Boolean))].sort());
  opts($("estado"), "Todos los estados", estados);
  $("pilar").hidden = tipo === "video";
  const k = [["Total", xs.length], ...estados.map(e => [e, xs.filter(x => x.estado === e).length])];
  if (tipo === "blog") k.push(["Con imagen", xs.filter(x => x.con_imagen).length]);
  $("kpis").innerHTML = k.map(([l, n]) => '<div class="metric"><span>' + esc(l) + '</span><b>' + n + '</b></div>').join("");
  $("head").innerHTML = tipo === "idea" ? "<tr><th>Idea</th><th>Fuente</th><th>Categoría</th><th>Estado</th><th>Actualizado</th><th>Video</th></tr>" : "<tr><th>Tema</th>" + (tipo === "blog" ? "<th>Pilar</th>" : "") + "<th>Estado</th>" +
    (tipo === "blog" ? "<th>Imagen</th>" : "") + "<th>Responsable</th><th>" + (tipo === "video" ? "Hora Lima" : "Actualizado") + "</th><th>Enlace</th></tr>";
  render();
}

function render() {
  const q = $("q").value.toLowerCase(), p = $("pilar").value, e = $("estado").value;
  const xs = list().filter(x => (!p || group(x) === p) && (!e || x.estado === e) &&
    (!q || (x.titulo + " " + (x.fuente || "")).toLowerCase().includes(q)));
  const pill = x => '<td><span class="pill ' + cls(x.estado) + '"><i></i>' + esc(x.estado) + "</span></td>";
  const date = x => '<td class="dim">' + (tipo === "video" ? fechaHoraLima(x.publicado_at || x.programado_para || x.updated_at) : fecha(x.updated_at)) + "</td>";
  const publish = x => '<form class="pub" method="post" action="/"><input type="hidden" name="action" value="publicar">' +
    '<input type="hidden" name="id" value="' + x.id + '"><input type="url" name="url" required pattern="https://.+" placeholder="Pega el enlace" aria-label="Enlace del video publicado">' +
    "<button>Publicado</button></form>";
  $("rows").innerHTML = xs.map(x => tipo === "idea"
    ? '<tr><td class="t"><button class="idea" data-id="' + x.id + '">' + esc(x.titulo) + '</button></td><td class="dim">' + x.grupo +
      '</td><td class="dim">' + esc(x.pilar || "—") + "</td>" + pill(x) + date(x) + "<td>" + link(x.url) + "</td></tr>"
    : '<tr><td class="t">' + esc(x.titulo) + "</td>" +
      (tipo === "blog" ? '<td class="dim">' + esc(x.pilar) + "</td>" : "") + pill(x) +
      (tipo === "blog" ? "<td>" + (x.con_imagen ? "Sí" : '<span class="dim">—</span>') + "</td>" : "") +
      '<td class="dim">' + esc(x.responsable || "—") + "</td>" + date(x) + "<td>" +
      (tipo === "video" && x.estado !== "Publicado" ? publish(x) : link(x.url)) + "</td></tr>"
  ).join("") || '<tr><td colspan="7" class="empty">Sin resultados</td></tr>';
}

$("rows").onclick = async ev => {
  const b = ev.target.closest(".idea");
  if (!b) return;
  $("doct").textContent = b.textContent; $("docchips").innerHTML = ""; $("docm").innerHTML = ""; $("docb").textContent = "Cargando…"; $("doc").showModal();
  const r = await fetch("/?detalle=" + b.dataset.id).catch(() => null);
  if ($("doct").textContent === b.textContent) $("docb").textContent = r && r.ok ? await r.text() : "No se pudo cargar. Recarga la página.";
};

document.querySelectorAll("[role=tab]").forEach(b => b.onclick = () => {
  document.querySelectorAll("[role=tab]").forEach(o => o.setAttribute("aria-selected", o === b));
  tipo = b.dataset.t; history.replaceState(null, "", "#" + tipo); $("q").value = ""; setup();
});
["q", "pilar", "estado"].forEach(id => $(id).oninput = render);
const ALLOWED_TABS = new Set(["metricas", "idea", "blog", "video", "equipo", "oficina", "features"]);
const hashTab = location.hash.slice(1);
const tab = ALLOWED_TABS.has(hashTab) ? document.querySelector('[data-t="' + hashTab + '"]') : null; // back to the same tab after publishing
if (tab) tab.click(); else setup();
</script></body></html>`;
