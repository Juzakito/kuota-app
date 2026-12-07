// Dashboard del registro de contenidos Kuota (blog y redes).
// Lee Supabase en el servidor con la clave secreta (nunca llega al navegador) y protege la página con un login propio:
// POST con la contraseña -> cookie HttpOnly firmada con HMAC (30 días). Cambiar DASHBOARD_PASSWORD cierra todas las sesiones.
const crypto = require("crypto");

const DAYS = 30;
const same = (a, b) => {
  const x = Buffer.from(String(a)), y = Buffer.from(String(b));
  return x.length === y.length && crypto.timingSafeEqual(x, y);
};
const sign = (exp, key) => crypto.createHmac("sha256", key).update("kt:" + exp).digest("base64url");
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
  if (!SUPABASE_URL || !SUPABASE_SECRET_KEY || !KEY) {
    res.statusCode = 500;
    return res.end("Faltan variables de entorno en Vercel.");
  }
  if (req.method === "POST") {
    const f = await form(req);
    if (f.action === "logout") {
      res.statusCode = 303; res.setHeader("Set-Cookie", cookie("", 0)); res.setHeader("Location", "/");
      return res.end();
    }
    if (!same(f.password || "", KEY)) return html(res, 401, LOGIN.replace("__ERROR__", '<p class="err" role="alert">Contraseña incorrecta.</p>'));
    const exp = Date.now() + DAYS * 864e5;
    res.statusCode = 303; res.setHeader("Set-Cookie", cookie(`${exp}.${sign(exp, KEY)}`, DAYS * 86400)); res.setHeader("Location", "/");
    return res.end();
  }
  if (!session(req, KEY)) return html(res, 401, LOGIN.replace("__ERROR__", ""));

  const r = await fetch(`${SUPABASE_URL}/rest/v1/registro?tipo=in.(blog,video)` +
    "&select=tipo,pilar,titulo,estado,con_imagen,responsable,url,fuente,updated_at&order=updated_at.desc", {
    headers: { apikey: SUPABASE_SECRET_KEY, Authorization: `Bearer ${SUPABASE_SECRET_KEY}` },
  });
  if (!r.ok) {
    res.statusCode = 502;
    return res.end(`Supabase ${r.status}`);
  }
  const data = JSON.stringify(await r.json()).replace(/</g, "\\u003c"); // safe inside <script>
  html(res, 200, PAGE.replace("__DATA__", data));
};

const LOGIN = `<!DOCTYPE html>
<html lang="es"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Entrar · Tracking Kuota</title><meta name="robots" content="noindex">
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
.filters input{width:220px}.filters input::placeholder{color:#6b6f72}
.filters input:focus,.filters select:focus{border-color:rgba(146,129,247,.6)}
.seg{display:inline-flex;gap:3px;padding:3px;border:1px solid var(--edge-subtle);border-radius:12px;background:rgba(15,16,20,.85)}
.seg button{all:unset;cursor:pointer;padding:6px 11px;border-radius:9px;font:500 12px/16px var(--sans);color:var(--muted);transition:all .16s var(--ease)}
.seg button:hover{color:var(--ink)}
.seg button[aria-pressed=true]{background:rgba(255,255,255,.12);color:#fff;box-shadow:inset 0 0 0 1px var(--edge)}
.metrics{display:grid;grid-template-columns:repeat(auto-fit,minmax(170px,1fr));margin-bottom:28px;border-top:1px solid var(--hair);border-bottom:1px solid var(--hair)}
.metric{padding:28px 32px 32px;border-right:1px solid var(--hair)}.metric:last-child{border-right:0}
.metric span{display:block;font:400 14px/20px var(--sans);color:var(--muted);margin-bottom:12px}
.metric b{display:block;font:400 48px/1 var(--sans);letter-spacing:-.04em;color:var(--silver);font-variant-numeric:tabular-nums}
.odo{display:inline-flex;align-items:baseline;line-height:1.08}
.odo-slot{display:inline-block;height:1.08em;overflow:hidden;vertical-align:bottom}
.odo-strip{display:flex;flex-direction:column;transition:transform .62s cubic-bezier(.22,1,.36,1);will-change:transform}
.odo-strip i{font-style:normal;height:1.08em;line-height:1.08em;text-align:center}
.pipeline{margin-bottom:32px;padding:16px 20px;border:1px solid var(--edge-subtle);border-radius:18px;background:linear-gradient(180deg,rgba(24,25,30,.72),rgba(10,10,12,.92))}
.pipe-head{display:flex;flex-wrap:wrap;justify-content:space-between;align-items:center;gap:10px;margin-bottom:12px}
.pipe-title{font:500 13px/18px var(--sans);color:var(--silver);display:inline-flex;align-items:center;gap:8px}
.pipe-orb{width:9px;height:9px;border-radius:50%;background:var(--violet);box-shadow:0 0 10px var(--violet)}
.pipe-pct{font:500 12px/16px var(--sans);color:#3fb27f;font-variant-numeric:tabular-nums}
.pipe-bar{display:flex;gap:4px;height:9px;width:100%;margin-bottom:12px}
.pipe-seg{height:100%;border-radius:999px;min-width:6px;transition:flex-grow .45s cubic-bezier(.22,1,.36,1),opacity .2s}
.pipe-legend{display:flex;flex-wrap:wrap;gap:8px}
.pipe-chip{all:unset;cursor:pointer;display:inline-flex;align-items:center;gap:6px;padding:4px 10px;border-radius:999px;border:1px solid var(--hair);background:rgba(255,255,255,.03);font:400 12px/16px var(--sans);color:var(--muted);transition:all .16s var(--ease)}
.pipe-chip:hover,.pipe-chip[aria-pressed=true]{border-color:var(--edge);color:#fff;background:rgba(146,129,247,.16)}
.pipe-chip i{width:7px;height:7px;border-radius:50%}
.frame{position:relative;border:1px solid var(--edge);border-bottom-width:0;border-radius:24px 24px 0 0;
 background:linear-gradient(#0b0b0c 0%,#000 220px);overflow:hidden}
.frame::before,.frame::after{content:"";position:absolute;top:0;left:50%;transform:translateX(-50%);width:600px;max-width:80%;height:1px;
 background:linear-gradient(90deg,transparent,rgba(255,255,255,.7),transparent)}
.frame::after{filter:blur(6px);opacity:.6}
.scroll{overflow-x:auto}
table{width:100%;border-collapse:collapse;min-width:760px}
th{font:400 12px/16px var(--sans);color:var(--muted);text-align:left;padding:20px 20px 12px;border-bottom:1px solid var(--hair)}
td{padding:14px 20px;border-bottom:1px solid var(--hair);vertical-align:top;color:var(--ink);transition:padding .16s var(--ease)}
table.is-compact td{padding:8px 16px;font-size:13px}
table.is-compact th{padding:12px 16px 8px}
tbody tr{transition:background .15s var(--ease),opacity .18s var(--ease)}
tbody:hover tr:not(:hover){opacity:.62}
tbody tr:hover{background:rgba(255,255,255,.035)}
.cards-grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(280px,1fr));gap:14px;padding:20px}
.cards-grid.is-compact{grid-template-columns:repeat(auto-fill,minmax(220px,1fr));gap:10px;padding:14px}
.c-card{border:1px solid var(--hair);border-radius:16px;padding:16px;background:rgba(255,255,255,.025);display:flex;flex-direction:column;justify-content:space-between;gap:12px;transition:transform .2s var(--ease),border-color .2s,background .2s}
.c-card:hover{transform:translateY(-2px);border-color:var(--edge);background:rgba(255,255,255,.045)}
.cards-grid.is-compact .c-card{padding:12px;gap:8px}
.c-title{font:500 15px/1.35 var(--sans);color:var(--silver);margin:0}
.cards-grid.is-compact .c-title{font-size:13.5px}
.c-meta{display:flex;flex-wrap:wrap;justify-content:space-between;align-items:center;gap:8px;font-size:12px;color:var(--muted)}
.c-actions{display:flex;align-items:center;gap:8px}
.copy-btn{all:unset;cursor:pointer;font:500 11.5px/16px var(--sans);color:var(--muted);padding:3px 8px;border-radius:999px;border:1px solid var(--hair);transition:all .16s var(--ease)}
.copy-btn:hover{color:#fff;border-color:var(--edge)}
.copy-btn.ok{color:#3fb27f;border-color:rgba(63,178,127,.5);background:rgba(63,178,127,.12)}
.cmd-dock{position:fixed;left:50%;bottom:20px;transform:translateX(-50%);z-index:50;display:flex;align-items:center;gap:10px;width:min(520px,calc(100vw - 32px));padding:8px 12px 8px 16px;border-radius:999px;border:1px solid var(--edge);background:rgba(14,15,18,.86);backdrop-filter:blur(22px);box-shadow:0 18px 42px rgba(0,0,0,.65)}
.cmd-dock input{flex:1;min-width:0;border:0;background:transparent;color:#fff;font:400 14px/20px var(--sans);outline:none}
.cmd-dock input::placeholder{color:#8c9197}
.cmd-badge{font:500 11px/16px var(--sans);color:var(--muted);padding:3px 8px;border-radius:999px;border:1px solid var(--hair);white-space:nowrap;font-variant-numeric:tabular-nums}
.cmd-kbd{font:500 11px/16px ui-monospace,monospace;color:var(--silver);padding:3px 7px;border-radius:7px;background:rgba(255,255,255,.08);border:1px solid var(--hair);white-space:nowrap}
main{padding-bottom:76px}
td.t{max-width:520px;color:var(--silver)}
.dim{color:var(--muted)}
.pill{display:inline-flex;align-items:center;gap:7px;padding:3px 10px;border-radius:9999px;border:1px solid var(--edge-subtle);font:400 12px/16px var(--sans);color:var(--silver);white-space:nowrap}
.pill i{width:6px;height:6px;border-radius:50%;background:#6b6f72}
.s-investigado i,.s-guion i{background:#e0a84f}.s-redactado i{background:var(--violet)}.s-renderizado i{background:#2de2e6}.s-borrador i{background:#ff9f43}.s-subido i,.s-publicado i{background:#3fb27f}
a{color:var(--link);text-decoration:none;padding:2px 4px;border-radius:6px;transition:color .15s var(--ease)}a:hover,a:focus-visible{color:#fcfdffef}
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
 <p class="lead">El estado de cada artículo del blog y cada video de redes, tal como lo marcan los agentes de todo el equipo.</p>
</header>
<div class="bar">
 <div class="tabs" role="tablist" aria-label="Canal">
  <button role="tab" data-t="blog" aria-selected="true">Blog</button>
  <button role="tab" data-t="video" aria-selected="false">Redes</button>
 </div>
 <div class="filters">
  <input id="q" type="search" placeholder="Buscar tema" aria-label="Buscar tema">
  <select id="pilar" aria-label="Pilar"></select><select id="estado" aria-label="Estado"></select>
  <div class="seg" role="group" aria-label="Vista">
   <button type="button" data-view="table" aria-pressed="true">Tabla</button>
   <button type="button" data-view="cards" aria-pressed="false">Tarjetas</button>
  </div>
  <div class="seg" role="group" aria-label="Densidad">
   <button type="button" data-dens="cozy" aria-pressed="true">Cómodo</button>
   <button type="button" data-dens="compact" aria-pressed="false">Compacto</button>
  </div>
 </div>
</div>
<section class="metrics" id="kpis" aria-label="Resumen"></section>
<section class="pipeline" id="pipeline" aria-label="Pipeline agéntico"></section>
<div class="frame">
 <div class="scroll" id="tableWrap"><table id="tbl"><thead id="head"></thead><tbody id="rows"></tbody></table></div>
 <div class="cards-grid" id="cards" hidden></div>
</div>
<div class="cmd-dock" role="search" aria-label="Búsqueda rápida">
 <input id="dockQ" type="search" placeholder="Buscar tema, pilar o responsable…" autocomplete="off">
 <span class="cmd-badge" id="dockCount">0 ítems</span>
 <span class="cmd-kbd">Ctrl K</span>
</div>
<div class="fade" aria-hidden="true"></div>
<div class="horizon" aria-hidden="true"><svg viewBox="0 0 1232 265" preserveAspectRatio="xMidYMax meet">
 <text x="616" y="250" text-anchor="middle" font-family="Inter,system-ui,sans-serif" font-weight="700" font-size="330" letter-spacing="-18" fill="rgba(255,255,255,.05)">Kuota</text></svg></div>
<footer>Datos leídos en el servidor en cada visita · Kuota</footer>
</main>
<script>
const DATA = __DATA__;
const ORDER = {blog:["Pendiente","Investigado","Redactado","Subido"], video:["Pendiente","Guion","Renderizado","Borrador","Publicado"]};
const STAGE_COLOR = {Pendiente:"#52555c",Investigado:"#e0a84f",Guion:"#e0a84f",Redactado:"#9281f7",Renderizado:"#2de2e6",Borrador:"#ff9f43",Subido:"#3fb27f",Publicado:"#3fb27f"};
let tipo = "blog", viewMode = "table", density = "cozy";
const $ = id => document.getElementById(id);
const esc = s => String(s ?? "").replace(/[&<>"']/g, c => ({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
const cls = s => "s-" + String(s).toLowerCase().normalize("NFD").replace(/[^a-z]/g, "");
const fecha = d => new Date(d).toLocaleDateString("es-PE", {day:"2-digit", month:"short", year:"numeric"});
const opts = (el, label, vals) => { el.innerHTML = '<option value="">' + label + '</option>' + vals.map(v => '<option>' + esc(v) + '</option>').join(""); };

function mountOdo(el, num) {
  const txt = String(num);
  if (matchMedia("(prefers-reduced-motion:reduce)").matches) { el.textContent = txt; return; }
  el.innerHTML = '<span class="odo" aria-label="' + esc(txt) + '">' + [...txt].map(ch =>
    ch >= "0" && ch <= "9"
      ? '<span class="odo-slot" aria-hidden="true"><span class="odo-strip" data-d="' + ch + '"><i>0</i><i>1</i><i>2</i><i>3</i><i>4</i><i>5</i><i>6</i><i>7</i><i>8</i><i>9</i></span></span>'
      : '<span aria-hidden="true">' + esc(ch) + '</span>'
  ).join("") + '</span>';
  requestAnimationFrame(() => requestAnimationFrame(() => {
    el.querySelectorAll(".odo-strip").forEach((s, i) => {
      setTimeout(() => { s.style.transform = "translateY(-" + (Number(s.dataset.d) * 1.08) + "em)"; }, i * 35);
    });
  }));
}

function renderPipeline(xs, estados) {
  const total = Math.max(1, xs.length);
  const doneSet = new Set(["Subido", "Publicado"]);
  const doneCount = xs.filter(x => doneSet.has(x.estado)).length;
  const pct = xs.length ? Math.round((doneCount / total) * 100) : 0;
  const activeEstado = $("estado").value;
  const segs = estados.map(st => {
    const n = xs.filter(x => x.estado === st).length;
    const col = STAGE_COLOR[st] || "#6b6f72";
    return '<div class="pipe-seg" title="' + esc(st) + ': ' + n + '" style="flex-grow:' + n + ';background:' + col + ';opacity:' + (!activeEstado || activeEstado === st ? 1 : .28) + '"></div>';
  }).join("");
  const chips = estados.map(st => {
    const n = xs.filter(x => x.estado === st).length;
    const col = STAGE_COLOR[st] || "#6b6f72";
    return '<button type="button" class="pipe-chip" data-stage="' + esc(st) + '" aria-pressed="' + (activeEstado === st) + '"><i style="background:' + col + '"></i>' + esc(st) + ' <strong>' + n + '</strong></button>';
  }).join("");
  $("pipeline").innerHTML =
    '<div class="pipe-head"><span class="pipe-title"><i class="pipe-orb"></i>Pipeline agéntico · ' + (tipo === "blog" ? "Blog SEO" : "Video & Redes") + '</span>' +
    '<span class="pipe-pct">' + doneCount + '/' + xs.length + ' publicados (' + pct + '%)</span></div>' +
    '<div class="pipe-bar">' + (segs || '<div class="pipe-seg" style="flex-grow:1;background:#26282e"></div>') + '</div>' +
    '<div class="pipe-legend">' + chips + '</div>';
  $("pipeline").querySelectorAll("[data-stage]").forEach(btn => {
    btn.onclick = () => {
      const st = btn.dataset.stage;
      $("estado").value = $("estado").value === st ? "" : st;
      render();
    };
  });
}

function setup() {
  const xs = DATA.filter(x => x.tipo === tipo);
  const estados = [...new Set([...ORDER[tipo], ...xs.map(x => x.estado)])].filter(e => xs.some(x => x.estado === e));
  opts($("pilar"), "Todos los pilares", [...new Set(xs.map(x => x.pilar).filter(Boolean))].sort());
  opts($("estado"), "Todos los estados", estados);
  $("pilar").hidden = tipo !== "blog";
  const k = [["Total", xs.length], ...estados.map(e => [e, xs.filter(x => x.estado === e).length])];
  if (tipo === "blog") k.push(["Con imagen", xs.filter(x => x.con_imagen).length]);
  $("kpis").innerHTML = k.map(([l, n]) => '<div class="metric"><span>' + esc(l) + '</span><b data-n="' + n + '">' + n + '</b></div>').join("");
  $("kpis").querySelectorAll("b[data-n]").forEach(b => mountOdo(b, b.dataset.n));
  $("head").innerHTML = "<tr><th>Tema</th>" + (tipo === "blog" ? "<th>Pilar</th>" : "") + "<th>Estado</th>" +
    (tipo === "blog" ? "<th>Imagen</th>" : "") + "<th>Responsable</th><th>Actualizado</th><th>Enlace</th></tr>";
  render();
}

function render() {
  const q = $("q").value.toLowerCase(), p = $("pilar").value, e = $("estado").value;
  if ($("dockQ").value !== $("q").value) $("dockQ").value = $("q").value;
  const allTipo = DATA.filter(x => x.tipo === tipo);
  const estados = [...new Set([...ORDER[tipo], ...allTipo.map(x => x.estado)])].filter(st => allTipo.some(x => x.estado === st));
  renderPipeline(allTipo, estados);
  const xs = allTipo.filter(x => (!p || x.pilar === p) && (!e || x.estado === e) &&
    (!q || (x.titulo + " " + (x.pilar || "") + " " + (x.responsable || "") + " " + (x.fuente || "")).toLowerCase().includes(q)));
  $("dockCount").textContent = xs.length + (xs.length === 1 ? " ítem" : " ítems");
  $("tbl").classList.toggle("is-compact", density === "compact");
  $("cards").classList.toggle("is-compact", density === "compact");
  $("tableWrap").hidden = viewMode !== "table";
  $("cards").hidden = viewMode !== "cards";

  $("rows").innerHTML = xs.map(x => {
    const hasUrl = /^https?:\\/\\//.test(x.url || "");
    return '<tr><td class="t">' + esc(x.titulo) + "</td>" +
      (tipo === "blog" ? '<td class="dim">' + esc(x.pilar) + "</td>" : "") +
      '<td><span class="pill ' + cls(x.estado) + '"><i></i>' + esc(x.estado) + "</span></td>" +
      (tipo === "blog" ? "<td>" + (x.con_imagen ? "Sí" : '<span class="dim">—</span>') + "</td>" : "") +
      '<td class="dim">' + esc(x.responsable || "—") + '</td><td class="dim">' + fecha(x.updated_at) + "</td><td>" +
      (hasUrl ? '<span class="c-actions"><a href="' + esc(x.url) + '" target="_blank" rel="noopener">Ver ↗</a><button type="button" class="copy-btn" data-cp="' + esc(x.url) + '">Copiar</button></span>' : '<span class="dim">—</span>') +
      "</td></tr>";
  }).join("") || '<tr><td colspan="7" class="empty">Sin resultados</td></tr>';

  $("cards").innerHTML = xs.map(x => {
    const hasUrl = /^https?:\\/\\//.test(x.url || "");
    return '<article class="c-card"><div><div class="c-meta" style="margin-bottom:8px"><span class="pill ' + cls(x.estado) + '"><i></i>' + esc(x.estado) + '</span>' +
      (tipo === "blog" && x.pilar ? '<span>' + esc(x.pilar) + '</span>' : '<span>' + fecha(x.updated_at) + '</span>') +
      '</div><h3 class="c-title">' + esc(x.titulo) + '</h3></div>' +
      '<div class="c-meta"><span>' + esc(x.responsable || "Agente Kuota") + ' · ' + fecha(x.updated_at) + '</span>' +
      '<span class="c-actions">' + (hasUrl ? '<a href="' + esc(x.url) + '" target="_blank" rel="noopener">Ver ↗</a><button type="button" class="copy-btn" data-cp="' + esc(x.url) + '">Copiar</button>' : '') + '</span></div></article>';
  }).join("") || '<div class="empty">Sin resultados</div>';

  document.querySelectorAll("[data-cp]").forEach(b => {
    b.onclick = () => {
      if (navigator.clipboard) navigator.clipboard.writeText(b.dataset.cp);
      b.textContent = "✓ Copiado";
      b.classList.add("ok");
      setTimeout(() => { b.textContent = "Copiar"; b.classList.remove("ok"); }, 1500);
    };
  });
}

document.querySelectorAll("[role=tab]").forEach(b => b.onclick = () => {
  document.querySelectorAll("[role=tab]").forEach(o => o.setAttribute("aria-selected", o === b));
  tipo = b.dataset.t; $("q").value = ""; $("dockQ").value = ""; setup();
});
document.querySelectorAll("[data-view]").forEach(b => b.onclick = () => {
  viewMode = b.dataset.view;
  document.querySelectorAll("[data-view]").forEach(o => o.setAttribute("aria-pressed", o === b));
  render();
});
document.querySelectorAll("[data-dens]").forEach(b => b.onclick = () => {
  density = b.dataset.dens;
  document.querySelectorAll("[data-dens]").forEach(o => o.setAttribute("aria-pressed", o === b));
  render();
});
["q", "pilar", "estado"].forEach(id => $(id).oninput = render);
$("dockQ").oninput = () => { $("q").value = $("dockQ").value; render(); };
document.addEventListener("keydown", e => {
  if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "k") { e.preventDefault(); $("dockQ").focus(); $("dockQ").select(); }
  else if (e.key === "Escape" && document.activeElement === $("dockQ")) { $("dockQ").blur(); }
});
setup();
</script></body></html>`;
