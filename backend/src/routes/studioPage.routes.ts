// Kuota Desktop Store Studio (/studio) · Editor web de escritorio estilo Shopify / Uvodo para personalizar
// la Tienda Agentic Commerce (/t/:slug) con todas las variables de diseño, productos, colecciones, inventario y pedidos.
import { Router } from 'express';

export const studioPageRouter = Router();

studioPageRouter.get('/', (_req, res) => {
  res.setHeader('Content-Type', 'text/html; charset=utf-8');
  res.setHeader('X-Robots-Tag', 'noindex, nofollow');
  res.setHeader('Referrer-Policy', 'no-referrer');
  res.setHeader(
    'Content-Security-Policy',
    "default-src 'self'; font-src 'self'; img-src 'self' https: data: blob:; style-src 'self' 'unsafe-inline'; script-src 'self' 'unsafe-inline'; connect-src 'self'; frame-src 'self'; frame-ancestors 'none'"
  );

  res.send(`<!doctype html>
<html lang="es">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width,initial-scale=1" />
  <title>Kuota Studio · Editor Web de Escritorio</title>
  <link rel="icon" type="image/png" href="/brand/LogoKuota_.png" />
  <link rel="icon" type="image/svg+xml" href="/kuota-icon.svg" />
  <link rel="apple-touch-icon" href="/brand/LogoKuota_.png" />
  <link rel="stylesheet" href="/fonts/kuota-fonts.css" />
  <style>
    :root {
      --bg: #f9f9ff;
      --surface: #ffffff;
      --surface-tint: #f7f9ff;
      --border: #e1e8f8;
      --border-strong: #c5d3f2;
      --text: #0b2545;
      --muted: #4a5f7e;
      --primary: #00248b;
      --primary-mid: #1a3bb0;
      --primary-bright: #254bdb;
      --primary-hover: #001a66;
      --primary-soft: #eff3ff;
      --green: #047857;
      --green-check: #10b981;
      --green-soft: #ecfdf5;
      --amber: #b45309;
      --amber-soft: #fffbeb;
      --red: #dc2626;
      --red-soft: #fef2f2;
      --blue-soft: #eff3ff;
      --blue-border: #c7d7fe;
      --ease-out-expo: cubic-bezier(.16, 1, .3, 1);
      --ease-kuota: cubic-bezier(.22, 1, .36, 1);
    }
    * { box-sizing: border-box; }
    html, body {
      height: 100%;
      margin: 0;
      font-family: 'Plus Jakarta Sans', 'Inter', system-ui, -apple-system, sans-serif;
      background: var(--bg);
      color: var(--text);
      font-size: 14px;
      text-rendering: optimizeLegibility;
      -webkit-font-smoothing: antialiased;
      -moz-osx-font-smoothing: grayscale;
    }
    p, td, input, select, textarea, .help-text, .check-desc { font-family: 'Inter', 'Plus Jakarta Sans', system-ui, sans-serif; }
    button { font-family: 'Plus Jakarta Sans', 'Inter', system-ui, sans-serif; }

    /* Keyframes — GPU-accelerated Kuota & Alter-grade choreography */
    @keyframes fadeSlideUp {
      from { opacity: 0; transform: translateY(14px); }
      to { opacity: 1; transform: translateY(0); }
    }
    @keyframes fadeScaleIn {
      from { opacity: 0; transform: scale(.965) translateY(10px); }
      to { opacity: 1; transform: scale(1) translateY(0); }
    }
    @keyframes popSpring {
      0% { transform: scale(.7); opacity: 0; }
      70% { transform: scale(1.08); opacity: 1; }
      100% { transform: scale(1); opacity: 1; }
    }
    @keyframes pingRing {
      0% { transform: scale(1); opacity: .75; }
      75%, 100% { transform: scale(2.4); opacity: 0; }
    }
    @keyframes barShimmer {
      0% { transform: translateX(-100%); }
      100% { transform: translateX(220%); }
    }
    @keyframes flowDash {
      to { stroke-dashoffset: -48; }
    }
    @keyframes drawStroke {
      from { stroke-dashoffset: 280; }
      to { stroke-dashoffset: 0; }
    }
    @keyframes typingBounce {
      0%, 60%, 100% { transform: translateY(0); opacity: .45; }
      30% { transform: translateY(-4px); opacity: 1; }
    }
    @keyframes arriveMsg {
      from { opacity: 0; transform: translateY(10px) scale(.98); }
      to { opacity: 1; transform: translateY(0) scale(1); }
    }
    @keyframes gentleFloat {
      0%, 100% { transform: translateY(0); }
      50% { transform: translateY(-3px); }
    }

    /* Auth Gate */
    .auth-shell { min-height: 100vh; display: flex; align-items: center; justify-content: center; padding: 24px; background: radial-gradient(circle at 18% 15%, #e4ecff 0%, #f9f9ff 52%, #eff3ff 100%); }
    .auth-card { width: 100%; max-width: 430px; background: #ffffff; border: 1px solid var(--border); border-radius: 22px; padding: 34px; box-shadow: 0 22px 54px rgba(0, 36, 139, .10); animation: fadeScaleIn .46s var(--ease-out-expo) both; }
    .brand-row { display: flex; align-items: center; gap: 10px; margin-bottom: 20px; }
    .brand-logo-lg { height: 32px; width: auto; display: block; object-fit: contain; }
    .brand-logo-sm { height: 24px; width: auto; display: block; object-fit: contain; }
    .brand-sub { font-size: 11px; font-weight: 700; color: var(--primary-mid); background: var(--primary-soft); padding: 2px 9px; border-radius: 999px; border: 1px solid #d4e0ff; }

    /* Desktop Shell */
    .app { display: flex; min-height: 100vh; }
    .sidebar { width: 256px; flex-shrink: 0; background: var(--surface); border-right: 1px solid var(--border); display: flex; flex-direction: column; position: fixed; top: 0; bottom: 0; left: 0; z-index: 30; }
    .sb-head { height: 62px; padding: 0 18px; display: flex; align-items: center; gap: 9px; border-bottom: 1px solid var(--border); }
    .sb-store-wrap { padding: 14px 14px 8px; }
    .sb-store { width: 100%; display: flex; align-items: center; justify-content: space-between; gap: 8px; padding: 10px 12px; border: 1px solid var(--border); border-radius: 12px; background: var(--surface-tint); cursor: pointer; font-size: 13px; font-weight: 700; color: var(--text); transition: border-color .18s var(--ease-kuota), background .18s, transform .18s; }
    .sb-store:hover { border-color: var(--primary-mid); background: #ffffff; transform: translateY(-1px); box-shadow: 0 4px 12px rgba(0, 36, 139, .08); }
    .sb-store:active { transform: scale(.985); }
    .sb-store-left { display: flex; align-items: center; gap: 8px; min-width: 0; }
    .sb-store-slug { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    .status-dot { width: 8px; height: 8px; border-radius: 999px; flex-shrink: 0; background: var(--green-check); position: relative; }
    .status-dot::after { content: ''; position: absolute; inset: 0; border-radius: 999px; background: var(--green-check); animation: pingRing 2.2s cubic-bezier(0,0,.2,1) infinite; }
    .status-dot.draft { background: var(--amber); }
    .status-dot.draft::after { display: none; }

    .sb-nav { flex: 1; overflow-y: auto; padding: 6px 10px 16px; }
    .nav-item { width: 100%; display: flex; align-items: center; justify-content: space-between; gap: 10px; padding: 9px 12px; border: 0; background: transparent; border-radius: 11px; color: var(--muted); font-size: 13.5px; font-weight: 600; cursor: pointer; text-align: left; transition: background .16s, color .16s, transform .16s var(--ease-kuota); }
    .nav-item:hover { background: var(--surface-tint); color: var(--primary); transform: translateX(2px); }
    .nav-item:active { transform: scale(.985); }
    .nav-item.active { background: var(--primary-soft); color: var(--primary); font-weight: 700; }
    .nav-left { display: flex; align-items: center; gap: 10px; min-width: 0; }
    .nav-ico { width: 16px; height: 16px; flex-shrink: 0; stroke: currentColor; fill: none; stroke-width: 1.9; stroke-linecap: round; stroke-linejoin: round; transition: transform .2s var(--ease-kuota); }
    .nav-item:hover .nav-ico { transform: scale(1.08); }
    .nav-sub { padding-left: 26px; margin: 2px 0 6px; display: flex; flex-direction: column; gap: 2px; animation: fadeSlideUp .22s var(--ease-out-expo) both; }
    .nav-sub .nav-item { padding: 7px 10px; font-size: 13px; position: relative; }
    .nav-sub .nav-item.active::before { content: ''; width: 5px; height: 5px; border-radius: 99px; background: var(--primary-mid); position: absolute; left: -6px; animation: popSpring .25s var(--ease-out-expo) both; }
    .sb-sec { font-size: 10.5px; font-weight: 800; color: #7a8fb0; padding: 16px 12px 6px; letter-spacing: .06em; text-transform: uppercase; }
    .eye-btn { border: 0; background: transparent; color: var(--muted); cursor: pointer; padding: 4px 5px; border-radius: 7px; display: inline-flex; align-items: center; transition: background .15s, color .15s, transform .15s; }
    .eye-btn:hover { color: var(--primary); background: #dce6ff; transform: scale(1.08); }
    .sb-foot { padding: 10px; border-top: 1px solid var(--border); }

    .main { margin-left: 256px; flex: 1; display: flex; flex-direction: column; min-width: 0; }
    .topbar { height: 62px; background: rgba(255,255,255,.92); backdrop-filter: blur(10px); border-bottom: 1px solid var(--border); padding: 0 28px; display: flex; align-items: center; justify-content: space-between; gap: 16px; position: sticky; top: 0; z-index: 20; }
    .topbar-left { display: flex; align-items: center; gap: 10px; flex-wrap: wrap; }
    .topbar-right { display: flex; align-items: center; gap: 10px; }
    .sync-badge { display: inline-flex; align-items: center; gap: 7px; font-size: 12px; font-weight: 700; color: var(--muted); background: var(--surface-tint); border: 1px solid var(--border); padding: 5px 11px; border-radius: 999px; }
    .sync-dot { width: 7px; height: 7px; border-radius: 99px; background: var(--green-check); position: relative; }
    .sync-dot::after { content: ''; position: absolute; inset: 0; border-radius: 99px; background: var(--green-check); animation: pingRing 2s cubic-bezier(0,0,.2,1) infinite; }
    .sync-dot.wait { background: #94a3b8; }
    .sync-dot.wait::after { display: none; }
    .avatar-pill { display: inline-flex; align-items: center; gap: 8px; padding: 4px 12px 4px 5px; border-radius: 999px; border: 1px solid var(--border); background: #ffffff; font-size: 13px; font-weight: 700; color: var(--text); }
    .avatar-sq { width: 28px; height: 28px; border-radius: 999px; background: linear-gradient(135deg, var(--primary), var(--primary-mid)); color: #ffffff; font-size: 11px; font-weight: 800; display: grid; place-items: center; }
    .content { padding: 28px 36px 68px; max-width: 1240px; width: 100%; margin: 0 auto; animation: fadeSlideUp .34s var(--ease-out-expo) both; }

    /* Typography & Buttons — 100% Kuota App Identity */
    .page-head { display: flex; align-items: center; justify-content: space-between; gap: 16px; margin-bottom: 24px; flex-wrap: wrap; }
    .page-title { font-family: 'Plus Jakarta Sans', 'Inter', system-ui, sans-serif; font-size: 26px; font-weight: 800; letter-spacing: -.025em; margin: 0; color: var(--text); }
    .title-accent { color: var(--primary-mid); position: relative; display: inline-block; }
    .title-underline { position: absolute; left: 0; bottom: -5px; width: 100%; height: 8px; overflow: visible; }
    .title-underline path { stroke: var(--green-check); stroke-width: 3.2; stroke-linecap: round; fill: none; stroke-dasharray: 280; stroke-dashoffset: 0; animation: drawStroke 1.1s var(--ease-out-expo) .15s both; }
    .page-sub { font-size: 13.5px; color: var(--muted); margin: 5px 0 0; line-height: 1.5; }
    .btn { display: inline-flex; align-items: center; justify-content: center; gap: 7px; padding: 10px 18px; border-radius: 12px; font-size: 13px; font-weight: 700; border: 1px solid transparent; cursor: pointer; transition: transform .18s var(--ease-kuota), box-shadow .18s var(--ease-kuota), background .15s, border-color .15s; text-decoration: none; }
    .btn:hover { transform: translateY(-2px); }
    .btn:active { transform: translateY(0) scale(.97); }
    .btn-primary { background: linear-gradient(135deg, var(--primary), var(--primary-mid)); color: #ffffff; box-shadow: 0 6px 16px rgba(0, 36, 139, .18); }
    .btn-primary:hover { background: linear-gradient(135deg, var(--primary-hover), var(--primary)); box-shadow: 0 10px 22px rgba(0, 36, 139, .26); }
    .btn-primary:disabled { opacity: .48; cursor: not-allowed; transform: none; box-shadow: none; }
    .btn-outline { background: #ffffff; color: var(--primary); border-color: var(--border-strong); }
    .btn-outline:hover { background: var(--primary-soft); border-color: var(--primary-mid); box-shadow: 0 4px 12px rgba(0, 36, 139, .08); }
    .btn-danger { background: var(--red-soft); color: var(--red); border-color: #fecaca; }
    .btn-sm { padding: 7px 12px; font-size: 12px; border-radius: 10px; }

    /* Cards, Stagger & Checklist */
    .card { background: var(--surface); border: 1px solid var(--border); border-radius: 20px; box-shadow: 0 2px 10px rgba(11, 37, 69, .035); transition: transform .22s var(--ease-kuota), box-shadow .22s var(--ease-kuota), border-color .2s; animation: fadeSlideUp .38s var(--ease-out-expo) both; }
    .card-lift:hover { transform: translateY(-3px); box-shadow: 0 14px 30px rgba(0, 36, 139, .09); border-color: #b6ccfd; }
    .stagger-1 { animation-delay: .04s; }
    .stagger-2 { animation-delay: .09s; }
    .stagger-3 { animation-delay: .14s; }
    .stagger-4 { animation-delay: .19s; }
    .card-pad { padding: 22px; }
    .card-label { font-size: 11px; font-weight: 800; color: var(--muted); text-transform: uppercase; letter-spacing: .06em; margin-bottom: 14px; }
    .progress-bar { height: 5px; background: var(--primary-soft); width: 100%; overflow: hidden; position: relative; }
    .progress-fill { height: 100%; background: linear-gradient(90deg, var(--primary-mid), var(--green-check)); transition: width .55s var(--ease-out-expo); position: relative; overflow: hidden; }
    .progress-fill::after { content: ''; position: absolute; inset: 0; width: 45%; background: linear-gradient(90deg, transparent, rgba(255,255,255,.45), transparent); animation: barShimmer 2.4s ease-in-out infinite; }
    .check-row { display: flex; align-items: center; gap: 14px; padding: 16px 20px; border-top: 1px solid var(--border); cursor: pointer; transition: background .16s, padding-left .2s var(--ease-kuota); }
    .check-row:hover { background: var(--surface-tint); padding-left: 25px; }
    .check-row.done { background: #f8fefb; }
    .check-icon { width: 38px; height: 38px; border-radius: 12px; background: var(--primary-soft); display: grid; place-items: center; flex-shrink: 0; color: var(--primary-mid); font-size: 13px; font-weight: 800; transition: transform .2s var(--ease-kuota); }
    .check-row:hover .check-icon { transform: scale(1.06); }
    .check-row.done .check-icon { background: var(--green-soft); color: var(--green); animation: popSpring .35s var(--ease-out-expo) both; }
    .check-title { font-weight: 700; font-size: 14px; color: var(--text); }
    .check-row.done .check-title { color: var(--muted); }
    .check-desc { font-size: 12.5px; color: var(--muted); margin-top: 2px; }
    .info-banner { margin-top: 18px; background: var(--primary-soft); border: 1px solid var(--blue-border); border-radius: 16px; padding: 15px 18px; display: flex; align-items: flex-start; gap: 12px; font-size: 13px; color: var(--text); animation: fadeSlideUp .42s var(--ease-out-expo) .12s both; }

    /* Live Protocol Flow Diagram (Alter-inspired animated SVG wires in Kuota palette) */
    .flow-card { margin-top: 18px; background: linear-gradient(135deg, #00248b 0%, #1a3bb0 60%, #254bdb 100%); color: #ffffff; border-radius: 20px; padding: 20px 22px; box-shadow: 0 14px 32px rgba(0, 36, 139, .18); animation: fadeSlideUp .44s var(--ease-out-expo) .14s both; }
    .flow-nodes { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); gap: 10px; align-items: center; margin-top: 14px; }
    .flow-node { background: rgba(255,255,255,.12); border: 1px solid rgba(255,255,255,.2); border-radius: 14px; padding: 12px; transition: transform .2s var(--ease-kuota), background .2s; }
    .flow-node:hover { transform: translateY(-2px); background: rgba(255,255,255,.18); }
    .flow-wire { width: 100%; height: 18px; display: block; margin: 10px 0 4px; }
    .flow-wire line { stroke: rgba(255,255,255,.45); stroke-width: 2; stroke-dasharray: 6 6; animation: flowDash 1.8s linear infinite; }

    /* Interactive Agentic Simulator (Alter-inspired live conversation card) */
    .sim-box { background: var(--surface-tint); border: 1px solid var(--border); border-radius: 16px; padding: 16px; display: flex; flex-direction: column; gap: 10px; min-height: 250px; }
    .sim-msg { max-width: 86%; padding: 10px 13px; border-radius: 14px; font-size: 12.5px; line-height: 1.45; animation: arriveMsg .36s var(--ease-out-expo) both; }
    .sim-msg.user { align-self: flex-end; background: var(--primary); color: #ffffff; border-bottom-right-radius: 4px; }
    .sim-msg.agent { align-self: flex-start; background: #ffffff; color: var(--text); border: 1px solid var(--border); border-bottom-left-radius: 4px; box-shadow: 0 2px 8px rgba(11,37,69,.05); }
    .sim-msg.sys { align-self: center; background: var(--green-soft); color: var(--green); border: 1px solid #a7f3d0; font-weight: 700; font-size: 11.5px; padding: 6px 12px; border-radius: 999px; }
    .typing-dots { display: inline-flex; gap: 4px; align-items: center; padding: 6px 10px; background: #ffffff; border: 1px solid var(--border); border-radius: 12px; align-self: flex-start; }
    .typing-dots span { width: 6px; height: 6px; border-radius: 99px; background: var(--primary-mid); animation: typingBounce 1s infinite; }
    .typing-dots span:nth-child(2) { animation-delay: .15s; }
    .typing-dots span:nth-child(3) { animation-delay: .3s; }
    .code-box { background: #0b2545; color: #dbeafe; border-radius: 12px; padding: 12px 14px; font-family: ui-monospace, SFMono-Regular, Menlo, monospace; font-size: 12px; overflow-x: auto; line-height: 1.5; }

    /* 2-Column Product Editor */
    .editor-grid { display: grid; grid-template-columns: minmax(0, 1.65fr) minmax(280px, .95fr); gap: 24px; align-items: start; }
    .field { margin-bottom: 16px; }
    .field label { display: block; font-size: 12.5px; font-weight: 700; color: var(--text); margin-bottom: 6px; }
    .input, .select, .textarea { width: 100%; padding: 10px 12px; border: 1px solid var(--border-strong); border-radius: 11px; font-size: 13.5px; background: #ffffff; color: var(--text); outline: none; transition: border-color .16s, box-shadow .16s; }
    .input:focus, .select:focus, .textarea:focus { border-color: var(--primary-mid); box-shadow: 0 0 0 3px rgba(26, 59, 176, .12); }
    .help-text { font-size: 12px; color: var(--muted); line-height: 1.45; margin-top: 6px; }

    /* Rich Text Toolbar */
    .rt-wrap { border: 1px solid var(--border-strong); border-radius: 11px; overflow: hidden; background: #ffffff; }
    .rt-toolbar { display: flex; flex-wrap: wrap; align-items: center; gap: 2px; padding: 6px 8px; border-bottom: 1px solid var(--border); background: var(--surface-tint); }
    .rt-btn { border: 0; background: transparent; min-width: 30px; height: 28px; padding: 0 7px; border-radius: 7px; font-size: 13px; font-weight: 700; color: var(--text); cursor: pointer; display: inline-flex; align-items: center; justify-content: center; transition: background .12s, color .12s; }
    .rt-btn:hover { background: #dce6ff; color: var(--primary); }
    .rt-editor { min-height: 118px; padding: 12px; font-size: 13.5px; line-height: 1.55; outline: none; }
    .rt-editor:empty::before { content: attr(data-placeholder); color: #8395b2; }

    /* Media Gallery Dropzone */
    .media-box { border: 1.5px dashed var(--border-strong); border-radius: 14px; padding: 14px; display: flex; flex-wrap: wrap; gap: 12px; align-items: center; background: var(--surface-tint); }
    .media-thumb { width: 112px; height: 112px; border-radius: 12px; overflow: hidden; border: 1px solid var(--border); position: relative; background: #ffffff; animation: fadeScaleIn .24s var(--ease-out-expo) both; }
    .media-thumb img { width: 100%; height: 100%; object-fit: cover; transition: transform .3s var(--ease-kuota); }
    .media-thumb:hover img { transform: scale(1.06); }
    .media-rm { position: absolute; top: 5px; right: 5px; width: 22px; height: 22px; border-radius: 99px; border: 0; background: rgba(11, 37, 69, .82); color: #ffffff; font-size: 12px; cursor: pointer; transition: transform .15s; }
    .media-rm:hover { transform: scale(1.12); background: var(--red); }
    .media-add { width: 112px; height: 112px; border-radius: 12px; border: 1px solid var(--border-strong); background: #ffffff; display: grid; place-items: center; cursor: pointer; color: var(--primary-mid); font-size: 26px; font-weight: 300; transition: border-color .16s, background .16s, transform .18s var(--ease-kuota); }
    .media-add:hover { border-color: var(--primary-mid); background: var(--primary-soft); transform: scale(1.03); }

    /* Tags chips & Weight row */
    .tag-input-row { display: flex; gap: 6px; }
    .chips-wrap { display: flex; flex-wrap: wrap; gap: 6px; margin-top: 8px; }
    .tag-chip { display: inline-flex; align-items: center; gap: 5px; background: var(--primary-soft); color: var(--primary); padding: 4px 10px; border-radius: 999px; font-size: 12px; font-weight: 700; animation: popSpring .22s var(--ease-out-expo) both; }
    .tag-chip button { border: 0; background: transparent; color: var(--primary); cursor: pointer; font-weight: 800; padding: 0; }
    .weight-row { display: grid; grid-template-columns: 1fr 78px; gap: 8px; }

    /* Tables & Badges */
    .table-wrap { overflow-x: auto; }
    table { width: 100%; border-collapse: collapse; font-size: 13px; }
    th { text-align: left; font-size: 11px; font-weight: 800; color: var(--muted); text-transform: uppercase; letter-spacing: .05em; padding: 12px 14px; border-bottom: 1px solid var(--border); background: var(--surface-tint); }
    td { padding: 13px 14px; border-bottom: 1px solid var(--border); vertical-align: middle; transition: background .14s; }
    tbody tr { transition: background .14s; }
    tbody tr:hover td { background: #f5f8ff; }
    tbody tr:hover img { transform: scale(1.07); }
    tbody tr img { transition: transform .24s var(--ease-kuota); }
    tr:last-child td { border-bottom: 0; }
    .pill { display: inline-flex; align-items: center; gap: 5px; padding: 3px 10px; border-radius: 999px; font-size: 11.5px; font-weight: 700; }
    .pill-green { background: var(--green-soft); color: var(--green); }
    .pill-amber { background: var(--amber-soft); color: var(--amber); }
    .pill-gray { background: var(--surface-tint); color: var(--muted); border: 1px solid var(--border); }
    .pill-purple { background: var(--primary-soft); color: var(--primary); }

    /* Theme Customizer Split View */
    .customizer { display: grid; grid-template-columns: 380px minmax(0, 1fr); gap: 20px; align-items: start; }
    .preview-shell { background: #e8eefc; border: 1px solid var(--border-strong); border-radius: 20px; overflow: hidden; display: flex; flex-direction: column; position: sticky; top: 78px; }
    .preview-bar { background: #ffffff; border-bottom: 1px solid var(--border); padding: 10px 14px; display: flex; align-items: center; justify-content: space-between; gap: 8px; }
    .preview-frame-wrap { padding: 16px; display: flex; justify-content: center; background: var(--bg); min-height: 620px; }
    .preview-frame { width: 100%; height: 640px; border: 1px solid var(--border-strong); border-radius: 14px; background: #ffffff; transition: width .35s var(--ease-out-expo), border-radius .35s var(--ease-out-expo), border-width .25s; box-shadow: 0 12px 30px rgba(0, 36, 139, .08); }
    .preview-frame.mobile { width: 390px; border-radius: 30px; border: 8px solid #0b2545; }
    .color-row { display: flex; align-items: center; gap: 8px; }
    .color-row input[type="color"] { width: 38px; height: 34px; border: 1px solid var(--border-strong); border-radius: 9px; padding: 2px; background: #ffffff; cursor: pointer; }
    .kpi-grid { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); gap: 14px; margin-bottom: 20px; }
    .kpi-val { font-size: 23px; font-weight: 800; color: var(--primary); margin-top: 6px; font-variant-numeric: tabular-nums; letter-spacing: -.02em; }
    .toast { position: fixed; right: 24px; bottom: 24px; background: var(--text); color: #ffffff; padding: 12px 18px; border-radius: 12px; font-size: 13px; font-weight: 700; box-shadow: 0 14px 32px rgba(11, 37, 69, .26); z-index: 99; opacity: 0; pointer-events: none; transform: translateY(14px) scale(.96); transition: opacity .22s var(--ease-out-expo), transform .26s var(--ease-out-expo); }
    .toast.show { opacity: 1; transform: translateY(0) scale(1); }
    .divider { height: 1px; background: var(--border); margin: 16px 0; }
    .row-between { display: flex; align-items: center; justify-content: space-between; gap: 10px; }
    .check-inline { display: flex; align-items: center; gap: 8px; font-size: 13px; font-weight: 600; cursor: pointer; }
    @media (max-width: 1024px) {
      .sidebar { position: static; width: 100%; border-right: 0; border-bottom: 1px solid var(--border); }
      .app { flex-direction: column; }
      .main { margin-left: 0; }
      .content { padding: 18px; }
      .editor-grid, .customizer { grid-template-columns: 1fr; }
      .kpi-grid, .flow-nodes { grid-template-columns: repeat(2, minmax(0, 1fr)); }
    }
    @media (prefers-reduced-motion: reduce) {
      *, *::before, *::after { animation-duration: .01ms !important; animation-iteration-count: 1 !important; transition-duration: .01ms !important; }
    }
  </style>
</head>
<body>
  <div id="root"></div>
  <div id="toast" class="toast"></div>

  <script>
    const SESSION_KEY = 'kuota.studio.session.v1';
    const DEVICE_KEY = 'kuota.studio.device_id';
    const fmt = (c) => 'S/ ' + (Number(c || 0) / 100).toLocaleString('es-PE', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
    const esc = (s) => String(s ?? '').replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;').replace(/'/g,'&#39;');

    function getDeviceId() {
      let id = localStorage.getItem(DEVICE_KEY);
      if (!id) {
        id = 'studio-' + Math.random().toString(36).slice(2, 10) + Date.now().toString(36);
        localStorage.setItem(DEVICE_KEY, id);
      }
      return id;
    }

    function getSession() {
      try { return JSON.parse(sessionStorage.getItem(SESSION_KEY) || 'null'); } catch { return null; }
    }
    function saveSession(s) {
      if (s) sessionStorage.setItem(SESSION_KEY, JSON.stringify(s));
      else sessionStorage.removeItem(SESSION_KEY);
    }

    let toastTimer = null;
    function showToast(msg) {
      const el = document.getElementById('toast');
      el.textContent = msg;
      el.classList.add('show');
      clearTimeout(toastTimer);
      toastTimer = setTimeout(() => el.classList.remove('show'), 3200);
    }

    async function api(path, opts = {}) {
      const s = getSession();
      const headers = {
        'X-Device-Id': getDeviceId(),
        'X-App-Version-Code': '28',
        'X-Kuota-Client': 'studio',
        ...(opts.body ? { 'Content-Type': 'application/json' } : {}),
        ...(s?.merchant_id ? { 'X-Merchant-Id': s.merchant_id } : {}),
        ...(s?.identity_token ? { 'X-Merchant-Token': s.identity_token } : {}),
        ...(s?.access_token ? { Authorization: 'Bearer ' + s.access_token } : {}),
        ...(opts.headers || {})
      };
      const res = await fetch('/api/v1' + path, { ...opts, headers });
      const data = res.status === 204 ? null : await res.json().catch(() => ({}));
      if (!res.ok) {
        if (res.status === 401 && path !== '/auth/sessions' && data?.error?.code !== 'PIN_INVALID') {
          saveSession(null);
          render();
        }
        throw new Error((data && data.error && data.error.message) || ('Error HTTP ' + res.status));
      }
      return data;
    }

    // Global State
    const state = {
      view: 'home', // home | products | product_editor | collections | inventory | orders | finances | customers | marketing | online_store | mcp_agents | sell_link | settings
      catalogOpen: true,
      loading: false,
      storeData: null,
      orders: [],
      mcpData: null,
      recData: null,
      lastCreatedMcpToken: null,
      editingProduct: null, // null = new product
      draftPhotos: [],
      draftTags: [],
      draftCollections: [],
      previewMode: 'desktop',
      previewBump: Date.now(),
      syncLive: false
    };

    let syncAbort = null;
    let syncTimer = null;
    let syncBackoff = 1500;
    let syncLastVer = 0;

    function stopSyncStream() {
      clearTimeout(syncTimer);
      syncTimer = null;
      if (syncAbort) { syncAbort.abort(); syncAbort = null; }
      state.syncLive = false;
    }

    function updateSyncDot() {
      const el = document.getElementById('syncStatusPill');
      if (!el) return;
      el.innerHTML = '<span class="sync-dot ' + (state.syncLive ? '' : 'wait') + '"></span>' + (state.syncLive ? 'Sincronizado en tiempo real' : 'Conectando sincronización…');
    }

    async function refreshSilent(reasonMsg) {
      if (!getSession()) return;
      try {
        const [storeRes, ordRes, mcpRes, recRes] = await Promise.all([
          api('/store/me'),
          api('/store/me/orders').catch(() => ({ items: [] })),
          api('/store/me/mcp-connectors').catch(() => null),
          api('/merchants/me/reconciliation/overview').catch(() => null)
        ]);
        state.storeData = storeRes;
        state.orders = Array.isArray(ordRes?.items) ? ordRes.items : [];
        if (mcpRes) state.mcpData = mcpRes;
        if (recRes) state.recData = recRes;
        state.previewBump = Date.now();
        // No sobreescribir el formulario si el usuario está escribiendo dentro de product_editor u online_store
        if (state.view !== 'product_editor' && state.view !== 'online_store') {
          render();
        } else {
          const ifr = document.getElementById('previewIframe');
          if (ifr && state.storeData?.storefront_url) {
            ifr.src = state.storeData.storefront_url + '?_t=' + state.previewBump;
          }
          updateSyncDot();
        }
        if (reasonMsg) showToast(reasonMsg);
      } catch {}
    }

    async function startSyncStream() {
      const s = getSession();
      if (!s?.merchant_id || !s?.identity_token) { stopSyncStream(); return; }
      if (document.hidden) return;
      stopSyncStream();
      const ac = new AbortController();
      syncAbort = ac;
      try {
        const res = await fetch('/api/v1/merchants/me/sync/stream', {
          method: 'GET',
          headers: {
            Accept: 'text/event-stream',
            'X-Device-Id': getDeviceId(),
            'X-App-Version-Code': '28',
            'X-Kuota-Client': 'studio',
            'X-Merchant-Id': s.merchant_id,
            'X-Merchant-Token': s.identity_token,
            ...(s.access_token ? { Authorization: 'Bearer ' + s.access_token } : {})
          },
          signal: ac.signal
        });
        if (!res.ok || !res.body) throw new Error('SSE ' + res.status);
        syncBackoff = 1500;
        state.syncLive = true;
        updateSyncDot();

        const reader = res.body.getReader();
        const dec = new TextDecoder();
        let buf = '';
        let evName = 'message';
        while (!ac.signal.aborted) {
          const chunk = await reader.read();
          if (chunk.done) break;
          buf += dec.decode(chunk.value, { stream: true });
          const lines = buf.split(/\\r?\\n/);
          buf = lines.pop() || '';
          for (const line of lines) {
            if (!line) { evName = 'message'; continue; }
            if (line.startsWith(':')) continue;
            if (line.startsWith('event:')) { evName = line.slice(6).trim(); continue; }
            if (line.startsWith('data:')) {
              try {
                const p = JSON.parse(line.slice(5).trim());
                if (evName === 'connected') {
                  const sv = Number(p?.version || 0);
                  if (syncLastVer > 0 && sv > syncLastVer) refreshSilent('Sincronizado con tu app Kuota');
                  syncLastVer = Math.max(syncLastVer, sv);
                } else if (evName === 'sync') {
                  syncLastVer = Math.max(syncLastVer, Number(p?.version || 0));
                  if (p?.source !== 'studio') {
                    const msg = p?.topic === 'orders' ? 'Nuevo movimiento de pedido en vivo'
                      : p?.topic === 'sales' ? 'Nueva venta registrada en tu app'
                      : 'Cambio sincronizado desde tu app móvil';
                    refreshSilent(msg);
                  }
                }
              } catch {}
            }
          }
        }
      } catch {
        if (ac.signal.aborted) return;
      } finally {
        if (syncAbort === ac) {
          syncAbort = null;
          state.syncLive = false;
          updateSyncDot();
          if (!document.hidden && getSession()) {
            const w = syncBackoff;
            syncBackoff = Math.min(20000, Math.round(syncBackoff * 1.6));
            syncTimer = setTimeout(startSyncStream, w);
          }
        }
      }
    }

    document.addEventListener('visibilitychange', () => {
      if (document.hidden) stopSyncStream();
      else if (getSession()) { syncBackoff = 1500; startSyncStream(); }
    });

    async function loadStudioData() {
      state.loading = true;
      render();
      try {
        const [storeRes, ordRes, mcpRes, recRes] = await Promise.all([
          api('/store/me'),
          api('/store/me/orders').catch(() => ({ items: [] })),
          api('/store/me/mcp-connectors').catch(() => null),
          api('/merchants/me/reconciliation/overview').catch(() => null)
        ]);
        state.storeData = storeRes;
        state.orders = Array.isArray(ordRes?.items) ? ordRes.items : [];
        state.mcpData = mcpRes;
        state.recData = recRes;
        if (!syncAbort && !syncTimer) startSyncStream();
      } catch (e) {
        showToast(e.message);
      } finally {
        state.loading = false;
        render();
      }
    }

    function openProductEditor(prod) {
      state.editingProduct = prod || null;
      state.draftPhotos = prod && Array.isArray(prod.photos) ? [...prod.photos] : [];
      state.draftTags = prod && Array.isArray(prod.tags) ? [...prod.tags] : [];
      state.draftCollections = prod && Array.isArray(prod.collections) ? [...prod.collections] : [];
      state.view = 'product_editor';
      render();
    }

    function renderAuth() {
      document.getElementById('root').innerHTML = \`
        <div class="auth-shell">
          <form id="loginForm" class="auth-card">
            <div class="brand-row">
              <img class="brand-logo-lg" src="/brand/KuotaLogotipo.png" alt="Kuota" />
              <span class="brand-sub">Studio Desktop</span>
            </div>
            <h1 style="margin:0 0 6px;font-size:21px;font-weight:800">Personaliza tu Tienda Agéntica</h1>
            <p style="margin:0 0 22px;font-size:13px;color:var(--muted);line-height:1.5">
              Inicia sesión con tu cuenta de comercio Kuota para editar tu web, productos, colecciones, inventario y diseño visual desde computadora.
            </p>
            <div class="field">
              <label>Celular registrado (9 dígitos)</label>
              <input class="input" id="authPhone" placeholder="9XXXXXXXX" maxlength="11" inputmode="tel" required />
            </div>
            <div class="field">
              <label>PIN de acceso (6 dígitos)</label>
              <input class="input" id="authPin" type="password" placeholder="••••••" maxlength="6" inputmode="numeric" required />
            </div>
            <div id="authErr" style="color:var(--red);font-size:12.5px;font-weight:600;margin-bottom:12px"></div>
            <button class="btn btn-primary" type="submit" id="authBtn" style="width:100%;padding:11px">Entrar a Kuota Studio →</button>
          </form>
        </div>
      \`;
      document.getElementById('loginForm').addEventListener('submit', async (e) => {
        e.preventDefault();
        const phone = document.getElementById('authPhone').value.replace(/\\D/g, '').slice(-9);
        const pin = document.getElementById('authPin').value.trim();
        const btn = document.getElementById('authBtn');
        const err = document.getElementById('authErr');
        err.textContent = '';
        btn.disabled = true;
        btn.textContent = 'Verificando…';
        try {
          const data = await api('/auth/sessions', {
            method: 'POST',
            body: JSON.stringify({ phone, pin, device_id: getDeviceId(), device_label: 'Kuota Studio Desktop' })
          });
          saveSession({
            merchant_id: data.merchant_id,
            identity_token: data.identity_token,
            access_token: data.access_token,
            refresh_token: data.refresh_token,
            phone
          });
          await loadStudioData();
        } catch (ex) {
          err.textContent = ex.message || 'No se pudo iniciar sesión.';
          btn.disabled = false;
          btn.textContent = 'Entrar a Kuota Studio →';
        }
      });
    }

    function renderHome(sd) {
      const st = sd?.store;
      const hasStore = Boolean(st && st.status === 'LIVE');
      const hasProducts = (sd?.catalog || []).length > 0;
      const hasCustom = Boolean(st && (st.hero_title || st.banner_url || st.announcement_enabled || (st.font_family && st.font_family !== 'PLUS_JAKARTA')));
      const steps = [
        { done: hasStore, title: 'Activa y publica tu tienda online', desc: hasStore ? 'Activa en ' + sd.storefront_url : 'Define el nombre, enlace /t/tu-tienda y métodos de entrega.', go: 'settings' },
        { done: hasProducts, title: 'Crea y enriquece tus productos', desc: 'Agrega fotos múltiples, descripción rica, precios de oferta, colecciones, etiquetas y peso.', go: 'products' },
        { done: hasCustom, title: 'Personaliza el diseño web de tu tienda', desc: 'Configura colores, tipografía, banner Hero, barra de anuncios y estilo de catálogo en vivo.', go: 'online_store' },
        { done: Boolean(sd?.stats?.paid_orders > 0), title: 'Crea links de cobro 360 Pay', desc: 'Genera enlaces instantáneos para cobrar por Yape, Plin o tarjeta con boleta automática.', go: 'sell_link' }
      ];
      const pct = Math.round((steps.filter((x) => x.done).length / steps.length) * 100);
      return \`
        <div class="page-head">
          <div>
            <h1 class="page-title">Bienvenido a <span class="title-accent">Kuota Studio<svg class="title-underline" viewBox="0 0 220 10" preserveAspectRatio="none"><path d="M2 7 C 65 2, 155 2, 218 6"/></svg></span></h1>
            <p class="page-sub">Configura tu tienda online desde computadora. Todo cambio se refleja al instante en tu app móvil Kuota.</p>
          </div>
          \${sd?.storefront_url ? \`<a class="btn btn-outline" href="\${esc(sd.storefront_url)}" target="_blank" rel="noopener">Ver tienda en vivo ↗</a>\` : ''}
        </div>
        \${!sd?.is_formal ? \`
          <div class="info-banner" style="background:var(--amber-soft);border-color:#F5D08A;color:var(--amber);margin-top:0;margin-bottom:18px">
            <strong>Requiere RUC verificado:</strong> Verifica tu RUC desde la app móvil Kuota para publicar tu tienda web y cobrar con 360 Pay y boleta automática.
          </div>
        \` : ''}
        <div class="card">
          <div style="padding:16px 20px;display:flex;justify-content:space-between;align-items:center">
            <strong style="font-size:14.5px;color:var(--text)">Configuración inicial</strong>
            <span style="font-size:12px;color:var(--muted);font-weight:700">\${pct}% completado</span>
          </div>
          <div class="progress-bar"><div class="progress-fill" style="width:\${pct}%"></div></div>
          \${steps.map((s, idx) => \`
            <div class="check-row \${s.done ? 'done' : ''}" data-nav="\${s.go}">
              <div class="check-icon">\${s.done ? 'OK' : (idx + 1)}</div>
              <div style="flex:1">
                <div class="check-title">\${esc(s.title)}</div>
                <div class="check-desc">\${esc(s.desc)}</div>
              </div>
              <span style="color:var(--primary-mid);font-size:15px;font-weight:800">→</span>
            </div>
          \`).join('')}
        </div>
        <div class="flow-card">
          <div class="row-between">
            <div>
              <div style="font-size:11px;font-weight:800;text-transform:uppercase;letter-spacing:.06em;opacity:.8">Ecosistema conectado en tiempo real</div>
              <div style="font-size:16px;font-weight:800;margin-top:3px">Un solo catálogo, ventas por Web, WhatsApp y Agentes IA</div>
            </div>
            <button type="button" class="btn btn-sm" style="background:#ffffff;color:var(--primary)" data-nav="marketing">Simular compra agéntica →</button>
          </div>
          <svg class="flow-wire" viewBox="0 0 800 18" preserveAspectRatio="none"><line x1="20" y1="9" x2="780" y2="9"/></svg>
          <div class="flow-nodes">
            <div class="flow-node"><div style="font-size:10.5px;opacity:.78;font-weight:700">ORIGEN</div><div style="font-weight:800;margin-top:2px">App Kuota Android</div><div style="font-size:11.5px;opacity:.85;margin-top:2px">POS, Yape/Plin y Stock</div></div>
            <div class="flow-node"><div style="font-size:10.5px;opacity:.78;font-weight:700">EDICIÓN PC</div><div style="font-weight:800;margin-top:2px">Kuota Studio</div><div style="font-size:11.5px;opacity:.85;margin-top:2px">Diseño, colecciones y SKU</div></div>
            <div class="flow-node"><div style="font-size:10.5px;opacity:.78;font-weight:700">TIENDA WEB</div><div style="font-weight:800;margin-top:2px">/t/\${esc(sd?.store?.slug || 'tu-tienda')}</div><div style="font-size:11.5px;opacity:.85;margin-top:2px">Checkout 360 Pay + Boleta</div></div>
            <div class="flow-node"><div style="font-size:10.5px;opacity:.78;font-weight:700">AGENTIC COMMERCE</div><div style="font-weight:800;margin-top:2px">UCP · MCP · WhatsApp</div><div style="font-size:11.5px;opacity:.85;margin-top:2px">Claude, ChatGPT y Gemini</div></div>
          </div>
        </div>
      \`;
    }

    function renderProducts(sd) {
      const items = sd?.catalog || [];
      return \`
        <div class="page-head">
          <div>
            <h1 class="page-title">Productos</h1>
            <p class="page-sub">\${items.length} productos sincronizados entre tu app móvil, tu tienda web y agentes IA.</p>
          </div>
          <button class="btn btn-primary" id="btnNewProd">+ Crear producto</button>
        </div>
        <div class="card">
          <div style="padding:14px 16px;border-bottom:1px solid var(--border);display:flex;gap:10px;align-items:center">
            <input class="input" id="prodSearch" placeholder="Buscar por nombre, SKU, categoría o etiqueta…" style="max-width:340px" />
          </div>
          <div class="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>Producto</th>
                  <th>Estado</th>
                  <th>Precio</th>
                  <th>Stock</th>
                  <th>Colecciones / Tags</th>
                  <th style="text-align:right">Acción</th>
                </tr>
              </thead>
              <tbody id="prodTbody">
                \${!items.length ? \`<tr><td colspan="6" style="text-align:center;color:var(--muted);padding:36px">Aún no tienes productos. Haz clic en <strong>+ Crear producto</strong>.</td></tr>\` : items.map((p) => \`
                  <tr data-search="\${esc((p.name + ' ' + (p.sku||'') + ' ' + p.category + ' ' + (p.tags||[]).join(' ')).toLowerCase())}">
                    <td>
                      <div style="display:flex;align-items:center;gap:11px">
                        <div style="width:42px;height:42px;border-radius:8px;overflow:hidden;background:#f3f4f6;display:grid;place-items:center;font-weight:800;color:var(--primary);flex-shrink:0">
                          \${p.photos && p.photos[0] ? \`<img src="\${esc(p.photos[0])}" style="width:100%;height:100%;object-fit:cover" />\` : esc(p.name.slice(0,2).toUpperCase())}
                        </div>
                        <div>
                          <div style="font-weight:700">\${esc(p.name)}</div>
                          <div style="font-size:12px;color:var(--muted)">\${esc(p.category)}\${p.sku ? ' · SKU ' + esc(p.sku) : ''}</div>
                        </div>
                      </div>
                    </td>
                    <td>
                      <span class="pill \${p.status === 'PUBLISHED' ? 'pill-green' : p.status === 'DRAFT' ? 'pill-amber' : 'pill-gray'}">\${p.status === 'PUBLISHED' ? 'Publicado' : p.status === 'DRAFT' ? 'Borrador' : 'Archivado'}</span>
                      \${p.hidden_from_storefront ? '<span class="pill pill-purple" style="margin-left:4px">Solo enlace</span>' : ''}
                    </td>
                    <td>
                      <strong>\${fmt(p.price_cents)}</strong>
                      \${p.compare_at_price_cents && p.compare_at_price_cents > p.price_cents ? \`<div style="font-size:11px;color:#9ca3af;text-decoration:line-through">\${fmt(p.compare_at_price_cents)}</div>\` : ''}
                    </td>
                    <td>\${p.available_stock === null ? '<span style="color:var(--muted)">Ilimitado</span>' : '<strong>' + p.available_stock + '</strong>'}</td>
                    <td>
                      \${(p.collections || []).slice(0,2).map((c) => '<span class="pill pill-gray" style="margin:2px">' + esc(c) + '</span>').join('')}
                      \${(p.tags || []).slice(0,3).map((t) => '<span class="pill pill-purple" style="margin:2px">#' + esc(t) + '</span>').join('')}
                    </td>
                    <td style="text-align:right;white-space:nowrap">
                      <button class="btn btn-outline btn-sm" data-edit-prod="\${esc(p.product_id)}">Editar</button>
                      <button class="btn btn-danger btn-sm" style="margin-left:6px" data-del-prod="\${esc(p.product_id)}" data-del-name="\${esc(p.name)}">Eliminar</button>
                    </td>
                  </tr>
                \`).join('')}
              </tbody>
            </table>
          </div>
        </div>
      \`;
    }

    function renderProductEditor(sd) {
      const p = state.editingProduct;
      const cols = sd?.collections || [];
      const variantsText = (p?.variants || []).map((v) => v.name + ': ' + (v.options || []).join(', ')).join('\\n');
      const directUrl = p && sd?.storefront_url ? (sd.storefront_url + '?p=' + encodeURIComponent(p.product_id)) : '';
      return \`
        <div class="page-head">
          <div style="display:flex;align-items:center;gap:12px">
            <button class="btn btn-outline btn-sm" data-nav="products">← Volver</button>
            <h1 class="page-title">\${p ? 'Editar producto' : 'Crear producto'}</h1>
          </div>
          <div style="display:flex;gap:10px">
            <button class="btn btn-outline" data-nav="products">Descartar</button>
            <button class="btn btn-primary" id="btnSaveProduct">\${p ? 'Guardar cambios' : 'Agregar'}</button>
          </div>
        </div>

        <div class="editor-grid">
          <!-- LEFT COLUMN: PRODUCT, MEDIA, PRICING (exact Uvodo layout) -->
          <div style="display:flex;flex-direction:column;gap:20px">
            <div class="card card-pad">
              <div class="card-label">Producto</div>
              <div class="field">
                <label>Título</label>
                <input class="input" id="peTitle" placeholder="Ej. Casaca Denim Oversize Azul" value="\${esc(p?.name || '')}" />
              </div>
              <div class="field" style="margin-bottom:0">
                <label>Descripción</label>
                <div class="rt-wrap">
                  <div class="rt-toolbar">
                    <button type="button" class="rt-btn" data-cmd="bold" title="Negrita"><b>B</b></button>
                    <button type="button" class="rt-btn" data-cmd="italic" title="Cursiva"><i>I</i></button>
                    <button type="button" class="rt-btn" data-cmd="strikeThrough" title="Tachado"><s>S</s></button>
                    <button type="button" class="rt-btn" data-cmd="justifyLeft" title="Alinear izquierda">≡</button>
                    <button type="button" class="rt-btn" data-cmd="justifyCenter" title="Centrar">≣</button>
                    <button type="button" class="rt-btn" data-cmd="justifyRight" title="Derecha">≢</button>
                    <button type="button" class="rt-btn" data-cmd="formatBlock" data-val="H2" title="Título H1">H1</button>
                    <button type="button" class="rt-btn" data-cmd="formatBlock" data-val="H3" title="Subtítulo H2">H2</button>
                    <button type="button" class="rt-btn" id="rtLinkBtn" title="Enlace">Link</button>
                    <button type="button" class="rt-btn" data-cmd="insertUnorderedList" title="Lista">•≡</button>
                    <button type="button" class="rt-btn" data-cmd="removeFormat" title="Limpiar formato">Tₓ</button>
                  </div>
                  <div id="peRichEditor" class="rt-editor" contenteditable="true" data-placeholder="Describe materiales, medidas, beneficios o detalles de entrega…">\${p?.rich_description_html || esc(p?.description || '')}</div>
                </div>
              </div>
            </div>

            <div class="card card-pad">
              <div class="row-between" style="margin-bottom:14px">
                <div class="card-label" style="margin:0">Multimedia</div>
                <button type="button" class="btn btn-outline btn-sm" id="btnAddMediaUrl" style="color:var(--primary);border-color:transparent;background:transparent">+ Agregar media desde URL</button>
              </div>
              <div class="media-box" id="mediaGallery">
                \${state.draftPhotos.map((u, idx) => \`
                  <div class="media-thumb">
                    <img src="\${esc(u)}" alt="Foto \${idx + 1}" />
                    <button type="button" class="media-rm" data-rm-photo="\${idx}">×</button>
                  </div>
                \`).join('')}
                <label class="media-add" title="Subir imagen desde tu computadora">
                  +
                  <input type="file" id="pePhotoFile" accept="image/*" style="display:none" />
                </label>
              </div>
              <div class="help-text">Hasta 8 imágenes por producto. La primera es la portada principal en tu tienda web.</div>
            </div>

            <div class="card card-pad">
              <div class="card-label">Precios y Variantes</div>
              <div style="display:grid;grid-template-columns:1fr 1fr 1fr;gap:14px">
                <div class="field">
                  <label>Precio (S/)</label>
                  <input class="input" id="pePrice" type="number" step="0.01" min="0.10" placeholder="0.00" value="\${p ? (p.price_cents / 100).toFixed(2) : ''}" />
                </div>
                <div class="field">
                  <label>Precio anterior / oferta (S/)</label>
                  <input class="input" id="peComparePrice" type="number" step="0.01" min="0" placeholder="Opcional" value="\${p?.compare_at_price_cents ? (p.compare_at_price_cents / 100).toFixed(2) : ''}" />
                </div>
                <div class="field">
                  <label>SKU / Código</label>
                  <input class="input" id="peSku" placeholder="Ej. CAS-AZ-01" value="\${esc(p?.sku || '')}" />
                </div>
              </div>
              <div class="field" style="margin-bottom:0">
                <label>Variantes (una línea por grupo: Nombre: Opción 1, Opción 2)</label>
                <textarea class="textarea" id="peVariants" rows="3" placeholder="Talla: S, M, L, XL&#10;Color: Azul, Negro">\${esc(variantsText)}</textarea>
              </div>
            </div>
          </div>

          <!-- RIGHT COLUMN: PRODUCT STATUS, ORGANIZATION, SHIPPING (exact Uvodo layout) -->
          <div style="display:flex;flex-direction:column;gap:20px">
            <div class="card card-pad">
              <div class="card-label">Estado del producto</div>
              <div class="field">
                <label>Visibilidad</label>
                <select class="select" id="peStatus">
                  <option value="PUBLISHED" \${(!p || p.status === 'PUBLISHED') ? 'selected' : ''}>Publicado</option>
                  <option value="DRAFT" \${p?.status === 'DRAFT' ? 'selected' : ''}>Borrador</option>
                  <option value="ARCHIVED" \${p?.status === 'ARCHIVED' ? 'selected' : ''}>Archivado</option>
                </select>
              </div>
              <label class="check-inline">
                <input type="checkbox" id="peHidden" \${p?.hidden_from_storefront ? 'checked' : ''} />
                <span>Ocultar este producto</span>
              </label>
              <p class="help-text">Los productos ocultos no aparecen en la tienda ni en búsquedas. Solo son accesibles mediante enlace directo.</p>
              \${directUrl ? \`<button type="button" class="btn btn-outline btn-sm" id="btnCopyDirect" data-copy="\${esc(directUrl)}" style="margin-top:8px;width:100%">Copiar enlace directo</button>\` : ''}
            </div>

            <div class="card card-pad">
              <div class="card-label">Organización</div>
              <div class="field">
                <label>Categoría</label>
                <input class="input" id="peCategory" placeholder="Ej. Ropa y moda" value="\${esc(p?.category || 'General')}" />
              </div>
              <div class="field">
                <label>Colecciones</label>
                \${cols.length ? \`
                  <div style="display:flex;flex-direction:column;gap:6px;max-height:140px;overflow-y:auto;padding:8px;border:1px solid var(--border);border-radius:8px">
                    \${cols.map((c) => \`
                      <label class="check-inline">
                        <input type="checkbox" class="pe-col-cb" value="\${esc(c.slug)}" \${state.draftCollections.includes(c.slug) || state.draftCollections.includes(c.name) ? 'checked' : ''} />
                        <span>\${esc(c.name)}</span>
                      </label>
                    \`).join('')}
                  </div>
                \` : \`<div class="help-text">Aún no tienes colecciones. <a href="#" data-nav="collections" style="color:var(--primary);font-weight:600">Crear una →</a></div>\`}
              </div>
              <div class="field" style="margin-bottom:0">
                <label>Etiquetas (Tags)</label>
                <div class="tag-input-row">
                  <input class="input" id="peTagInput" placeholder="polo, oversize, negro" />
                  <button type="button" class="btn btn-outline" id="btnAddTag">+</button>
                </div>
                <div class="chips-wrap" id="peTagsWrap">
                  \${state.draftTags.map((t, i) => \`<span class="tag-chip">\${esc(t)} <button type="button" data-rm-tag="\${i}">×</button></span>\`).join('')}
                </div>
              </div>
            </div>

            <div class="card card-pad">
              <div class="card-label">Envío e Inventario</div>
              <div class="field">
                <label>Peso</label>
                <div class="weight-row">
                  <input class="input" id="peWeight" type="number" min="0" step="1" value="\${p ? (p.weight_unit === 'kg' ? (Number(p.weight_grams || 0) / 1000) : Number(p.weight_grams || 0)) : 0}" />
                  <select class="select" id="peWeightUnit">
                    <option value="g" \${(!p || p.weight_unit !== 'kg') ? 'selected' : ''}>g</option>
                    <option value="kg" \${p?.weight_unit === 'kg' ? 'selected' : ''}>kg</option>
                  </select>
                </div>
              </div>
              <div class="field">
                <label>Stock disponible (vacío = siempre disponible)</label>
                <input class="input" id="peStock" type="number" min="0" placeholder="Siempre disponible" value="\${p && p.stock !== null && p.stock !== undefined ? p.stock : ''}" />
              </div>
              <label class="check-inline">
                <input type="checkbox" id="peAgentExcluded" \${p?.agent_excluded ? 'checked' : ''} />
                <span>Excluir este producto de agentes IA</span>
              </label>
            </div>
          </div>
        </div>
      \`;
    }

    function renderCollections(sd) {
      const cols = sd?.collections || [];
      return \`
        <div class="page-head">
          <div>
            <h1 class="page-title">Colecciones</h1>
            <p class="page-sub">Agrupa productos (ej. Novedades, Ofertas, Invierno 2026) para mostrar filtros en tu tienda web.</p>
          </div>
        </div>
        <div class="editor-grid">
          <div class="card">
            <div class="table-wrap">
              <table>
                <thead><tr><th>Colección</th><th>Slug</th><th>Descripción</th><th style="text-align:right">Acción</th></tr></thead>
                <tbody>
                  \${!cols.length ? '<tr><td colspan="4" style="text-align:center;color:var(--muted);padding:32px">Sin colecciones creadas todavía.</td></tr>' : cols.map((c) => \`
                    <tr>
                      <td><strong>\${esc(c.name)}</strong></td>
                      <td><code>\${esc(c.slug)}</code></td>
                      <td style="color:var(--muted)">\${esc(c.description || '—')}</td>
                      <td style="text-align:right"><button class="btn btn-danger btn-sm" data-del-col="\${esc(c.id)}">Eliminar</button></td>
                    </tr>
                  \`).join('')}
                </tbody>
              </table>
            </div>
          </div>
          <form class="card card-pad" id="colForm">
            <div class="card-label">Nueva colección</div>
            <div class="field"><label>Nombre</label><input class="input" id="colName" placeholder="Ej. Más vendidos" required /></div>
            <div class="field"><label>Descripción</label><textarea class="textarea" id="colDesc" rows="2" placeholder="Opcional"></textarea></div>
            <div class="field"><label>Imagen URL (opcional)</label><input class="input" id="colImg" placeholder="https://..." /></div>
            <button class="btn btn-primary" type="submit" style="width:100%">Crear colección</button>
          </form>
        </div>
      \`;
    }

    function renderInventory(sd) {
      const items = sd?.catalog || [];
      return \`
        <div class="page-head">
          <div>
            <h1 class="page-title">Inventario</h1>
            <p class="page-sub">Edita existencias en tiempo real; las reservas de pedidos pendientes se liberan automáticamente.</p>
          </div>
        </div>
        <div class="card">
          <div class="table-wrap">
            <table>
              <thead><tr><th>Producto</th><th>SKU</th><th>Reservado</th><th>Disponible</th><th>Nuevo stock</th><th style="text-align:right">Guardar</th></tr></thead>
              <tbody>
                \${!items.length ? '<tr><td colspan="6" style="text-align:center;color:var(--muted);padding:32px">No hay productos en el catálogo.</td></tr>' : items.map((p) => \`
                  <tr>
                    <td><strong>\${esc(p.name)}</strong></td>
                    <td>\${esc(p.sku || '—')}</td>
                    <td>\${Number(p.reserved_stock || 0)}</td>
                    <td><strong>\${p.available_stock === null ? '∞' : p.available_stock}</strong></td>
                    <td><input class="input" type="number" min="0" id="inv-\${esc(p.product_id)}" value="\${p.stock === null ? '' : p.stock}" placeholder="Ilimitado" style="width:120px" /></td>
                    <td style="text-align:right"><button class="btn btn-outline btn-sm" data-save-inv="\${esc(p.product_id)}">Actualizar</button></td>
                  </tr>
                \`).join('')}
              </tbody>
            </table>
          </div>
        </div>
      \`;
    }

    function renderOrders() {
      const list = state.orders || [];
      return \`
        <div class="page-head">
          <div>
            <h1 class="page-title">Pedidos</h1>
            <p class="page-sub">Pedidos de Tienda Web, WhatsApp, Agente Kuota y Agentes Externos (UCP/MCP).</p>
          </div>
          <button class="btn btn-outline" id="btnRefreshOrders">Actualizar</button>
        </div>
        <div class="card">
          <div class="table-wrap">
            <table>
              <thead><tr><th>Pedido</th><th>Comprador</th><th>Canal</th><th>Total</th><th>Estado</th><th>Acciones</th></tr></thead>
              <tbody>
                \${!list.length ? '<tr><td colspan="6" style="text-align:center;color:var(--muted);padding:32px">Todavía no hay pedidos registrados.</td></tr>' : list.map((o) => \`
                  <tr>
                    <td><strong>\${esc(o.id)}</strong><div style="font-size:11px;color:var(--muted)">\${o.boleta_number ? 'Boleta ' + esc(o.boleta_number) : ''}</div></td>
                    <td>\${esc(o.buyer_name || 'Cliente')}<div style="font-size:11px;color:var(--muted)">\${esc(o.buyer_phone || '')}</div></td>
                    <td><span class="pill pill-gray">\${esc(o.channel)}</span></td>
                    <td><strong>\${fmt(o.total_cents)}</strong></td>
                    <td><span class="pill \${['PAID','ACCEPTED','SHIPPED','DELIVERED','FULFILLED'].includes(o.status) ? 'pill-green' : 'pill-amber'}">\${esc(o.status)}</span></td>
                    <td>
                      \${o.status === 'PAID' ? \`<button class="btn btn-primary btn-sm" data-ord-act="accept" data-ord-id="\${esc(o.id)}">Aceptar</button>\` : ''}
                      \${o.status === 'ACCEPTED' ? \`<button class="btn btn-outline btn-sm" data-ord-act="ship" data-ord-id="\${esc(o.id)}">Marcar enviado</button>\` : ''}
                      \${o.status === 'SHIPPED' ? \`<button class="btn btn-outline btn-sm" data-ord-act="deliver" data-ord-id="\${esc(o.id)}">Validar entrega</button>\` : ''}
                    </td>
                  </tr>
                \`).join('')}
              </tbody>
            </table>
          </div>
        </div>
      \`;
    }

    function renderOnlineStore(sd) {
      const st = sd?.store || {};
      const liveUrl = sd?.storefront_url ? (sd.storefront_url + '?preview=' + state.previewBump) : '';
      return \`
        <div class="page-head">
          <div>
            <h1 class="page-title">Personalizador de Tienda Online</h1>
            <p class="page-sub">Edita todas las variables visuales, textos, banners, colores, tipografía y enlaces de tu web desplegada.</p>
          </div>
          <div style="display:flex;gap:10px">
            \${sd?.storefront_url ? \`<a class="btn btn-outline" href="\${esc(sd.storefront_url)}" target="_blank" rel="noopener">Abrir web en vivo ↗</a>\` : ''}
            <button class="btn btn-primary" id="btnSaveTheme">Guardar y publicar cambios</button>
          </div>
        </div>

        <div class="customizer">
          <div style="display:flex;flex-direction:column;gap:16px">
            <div class="card card-pad">
              <div class="card-label">1. Barra de anuncios y Hero</div>
              <label class="check-inline" style="margin-bottom:10px">
                <input type="checkbox" id="thAnnOn" \${st.announcement_enabled ? 'checked' : ''} />
                <span>Mostrar barra de anuncio superior</span>
              </label>
              <div class="field"><label>Texto de anuncio</label><input class="input" id="thAnnText" placeholder="Ej. Envío sin costo en Lima en pedidos desde S/ 99" value="\${esc(st.announcement_bar || '')}" /></div>
              <div class="field"><label>Título principal (Hero)</label><input class="input" id="thHeroTitle" placeholder="\${esc(st.title || 'Tu tienda')}" value="\${esc(st.hero_title || '')}" /></div>
              <div class="field"><label>Subtítulo (Hero)</label><textarea class="textarea" id="thHeroSub" rows="2" placeholder="Ej. Prendas hechas en Perú · Envíos el mismo día">\${esc(st.hero_subtitle || '')}</textarea></div>
              <div class="field" style="margin-bottom:0"><label>Banner de portada (URL imagen)</label><input class="input" id="thBanner" placeholder="https://..." value="\${esc(st.banner_url || '')}" /></div>
            </div>

            <div class="card card-pad">
              <div class="row-between" style="margin-bottom:14px">
                <div class="card-label" style="margin:0">2. Colores, Tipografía y Layout</div>
                <button type="button" class="btn btn-outline btn-sm" id="btnPresetKuota">Paleta oficial Kuota</button>
              </div>
              <div style="display:grid;grid-template-columns:1fr 1fr;gap:10px">
                <div class="field"><label>Color principal</label><div class="color-row"><input type="color" id="thColor" value="\${esc(st.theme_color || '#00248b')}" /><span style="font-size:12px;font-family:monospace" id="thColorVal">\${esc(st.theme_color || '#00248b')}</span></div></div>
                <div class="field"><label>Color acento CTA</label><div class="color-row"><input type="color" id="thAccent" value="\${esc(st.accent_color || '#10b981')}" /><span style="font-size:12px;font-family:monospace" id="thAccentVal">\${esc(st.accent_color || '#10b981')}</span></div></div>
              </div>
              <div class="field"><label>Color de fondo página</label><div class="color-row"><input type="color" id="thBg" value="\${esc(st.bg_color || '#f9f9ff')}" /><span style="font-size:12px;font-family:monospace" id="thBgVal">\${esc(st.bg_color || '#f9f9ff')}</span></div></div>
              <div class="field">
                <label>Tipografía</label>
                <select class="select" id="thFont">
                  <option value="PLUS_JAKARTA" \${(st.font_family || 'PLUS_JAKARTA') === 'PLUS_JAKARTA' ? 'selected' : ''}>Plus Jakarta Sans (Moderna)</option>
                  <option value="INTER" \${st.font_family === 'INTER' ? 'selected' : ''}>Inter (Limpia / SaaS)</option>
                  <option value="PLAYFAIR" \${st.font_family === 'PLAYFAIR' ? 'selected' : ''}>Playfair Display (Editorial / Moda)</option>
                  <option value="SPACE_GROTESK" \${st.font_family === 'SPACE_GROTESK' ? 'selected' : ''}>Space Grotesk (Tech)</option>
                  <option value="SYSTEM" \${st.font_family === 'SYSTEM' ? 'selected' : ''}>Sistema (Ultra rápida)</option>
                </select>
              </div>
              <div style="display:grid;grid-template-columns:1fr 1fr;gap:10px">
                <div class="field" style="margin-bottom:0">
                  <label>Estilo de catálogo</label>
                  <select class="select" id="thLayout">
                    <option value="GRID" \${(st.layout_style || 'GRID') === 'GRID' ? 'selected' : ''}>Grilla estándar</option>
                    <option value="EDITORIAL" \${st.layout_style === 'EDITORIAL' ? 'selected' : ''}>Editorial (fotos grandes)</option>
                    <option value="MINIMAL" \${st.layout_style === 'MINIMAL' ? 'selected' : ''}>Minimalista</option>
                    <option value="CATALOG" \${st.layout_style === 'CATALOG' ? 'selected' : ''}>Lista catálogo</option>
                  </select>
                </div>
                <div class="field" style="margin-bottom:0">
                  <label>Botones</label>
                  <select class="select" id="thRadius">
                    <option value="SM" \${st.button_radius === 'SM' ? 'selected' : ''}>Recto (6px)</option>
                    <option value="MD" \${(st.button_radius || 'MD') === 'MD' ? 'selected' : ''}>Redondeado (12px)</option>
                    <option value="FULL" \${st.button_radius === 'FULL' ? 'selected' : ''}>Píldora</option>
                  </select>
                </div>
              </div>
            </div>

            <div class="card card-pad">
              <div class="card-label">3. Redes sociales, pie de página y módulos</div>
              <div class="field"><label>Instagram URL</label><input class="input" id="thIg" placeholder="https://instagram.com/tutienda" value="\${esc(st.instagram_url || '')}" /></div>
              <div class="field"><label>TikTok URL</label><input class="input" id="thTt" placeholder="https://tiktok.com/@tutienda" value="\${esc(st.tiktok_url || '')}" /></div>
              <div class="field"><label>Facebook URL</label><input class="input" id="thFb" placeholder="https://facebook.com/tutienda" value="\${esc(st.facebook_url || '')}" /></div>
              <div class="field"><label>Texto de pie de página</label><input class="input" id="thFooter" placeholder="Ej. Envíos a todo el Perú · Atendemos por WhatsApp" value="\${esc(st.footer_text || '')}" /></div>
              <label class="check-inline" style="margin-bottom:8px"><input type="checkbox" id="thShowWa" \${st.show_whatsapp_fab !== false ? 'checked' : ''} /><span>Mostrar botón de consulta WhatsApp</span></label>
              <label class="check-inline"><input type="checkbox" id="thShowAgent" \${st.show_agent_badge !== false ? 'checked' : ''} /><span>Mostrar barra Agentic Commerce (UCP/MCP)</span></label>
            </div>
          </div>

          <div class="preview-shell">
            <div class="preview-bar">
              <div style="font-size:12.5px;font-weight:700;color:var(--muted)">Vista previa en vivo · \${esc(sd?.storefront_url || 'Activa tu tienda para previsualizar')}</div>
              <div style="display:flex;gap:6px">
                <button type="button" class="btn btn-sm \${state.previewMode === 'desktop' ? 'btn-primary' : 'btn-outline'}" id="btnPrevDesk">Escritorio</button>
                <button type="button" class="btn btn-sm \${state.previewMode === 'mobile' ? 'btn-primary' : 'btn-outline'}" id="btnPrevMob">Móvil</button>
              </div>
            </div>
            <div class="preview-frame-wrap">
              \${liveUrl ? \`<iframe id="previewIframe" class="preview-frame \${state.previewMode === 'mobile' ? 'mobile' : ''}" src="\${esc(liveUrl)}"></iframe>\` : \`<div style="padding:48px;text-align:center;color:var(--muted)">Guarda y publica tu tienda en <strong>Configuración</strong> para activar la vista previa en vivo.</div>\`}
            </div>
          </div>
        </div>
      \`;
    }

    function renderFinances(sd) {
      const s = sd?.stats || {};
      const ch = s.by_channel || {};
      return \`
        <div class="page-head"><div><h1 class="page-title">Finanzas de Tienda</h1><p class="page-sub">Resumen de ventas online por canal y liquidaciones 360 Pay (48 h hábiles).</p></div></div>
        <div class="kpi-grid">
          <div class="card card-pad card-lift stagger-1"><div class="card-label" style="margin:0">Ingresos totales</div><div class="kpi-val" data-count-pen="\${Number(s.revenue_cents || 0)}">\${fmt(s.revenue_cents)}</div></div>
          <div class="card card-pad card-lift stagger-2"><div class="card-label" style="margin:0">Pedidos pagados</div><div class="kpi-val" data-count-int="\${Number(s.paid_orders || 0)}">\${Number(s.paid_orders || 0)}</div></div>
          <div class="card card-pad card-lift stagger-3"><div class="card-label" style="margin:0">Tienda Web</div><div class="kpi-val" data-count-pen="\${Number(ch.web_cents || 0)}">\${fmt(ch.web_cents)}</div></div>
          <div class="card card-pad card-lift stagger-4"><div class="card-label" style="margin:0">WhatsApp + Agentes IA</div><div class="kpi-val" data-count-pen="\${Number(ch.whatsapp_cents || 0) + Number(ch.kuota_agent_cents || 0) + Number(ch.external_agent_cents || 0)}">\${fmt(Number(ch.whatsapp_cents || 0) + Number(ch.kuota_agent_cents || 0) + Number(ch.external_agent_cents || 0))}</div></div>
        </div>
        <div class="card card-pad">
          <div class="card-label">Desglose por canal Agentic Commerce</div>
          <table>
            <thead><tr><th>Canal</th><th>Volumen confirmado</th></tr></thead>
            <tbody>
              <tr><td>Tienda Web (/t/\${esc(sd?.store?.slug || '...')})</td><td><strong>\${fmt(ch.web_cents)}</strong></td></tr>
              <tr><td>Agente WhatsApp</td><td><strong>\${fmt(ch.whatsapp_cents)}</strong></td></tr>
              <tr><td>Agente de Compras Kuota</td><td><strong>\${fmt(ch.kuota_agent_cents)}</strong></td></tr>
              <tr><td>Agentes Externos (UCP / MCP)</td><td><strong>\${fmt(ch.external_agent_cents)}</strong></td></tr>
            </tbody>
          </table>
        </div>
      \`;
    }

    function renderCustomers() {
      const map = new Map();
      for (const o of state.orders || []) {
        const key = o.buyer_phone || o.buyer_name || o.id;
        const prev = map.get(key) || { name: o.buyer_name || 'Cliente Web', phone: o.buyer_phone || '—', count: 0, spent: 0 };
        prev.count += 1;
        prev.spent += Number(o.total_cents || 0);
        map.set(key, prev);
      }
      const rows = Array.from(map.values());
      return \`
        <div class="page-head"><div><h1 class="page-title">Clientes</h1><p class="page-sub">\${rows.length} compradores registrados desde tus canales online.</p></div></div>
        <div class="card"><div class="table-wrap"><table>
          <thead><tr><th>Nombre</th><th>Celular</th><th>Pedidos</th><th>Total comprado</th></tr></thead>
          <tbody>
            \${!rows.length ? '<tr><td colspan="4" style="text-align:center;color:var(--muted);padding:32px">Aún no hay compradores en tu tienda online.</td></tr>' : rows.map((c) => \`
              <tr><td><strong>\${esc(c.name)}</strong></td><td>\${esc(c.phone)}</td><td>\${c.count}</td><td><strong>\${fmt(c.spent)}</strong></td></tr>
            \`).join('')}
          </tbody>
        </table></div></div>
      \`;
    }

    function renderMarketing(sd) {
      const st = sd?.store || {};
      return \`
        <div class="page-head">
          <div><h1 class="page-title">Marketing, SEO y Agentes IA</h1><p class="page-sub">Controla cómo Google, ChatGPT, Gemini y el Agente Kuota encuentran y venden tu catálogo.</p></div>
          <button class="btn btn-primary" id="btnSaveMarketing">Guardar cambios</button>
        </div>
        <div class="editor-grid">
          <div style="display:flex;flex-direction:column;gap:20px">
            <div class="card card-pad stagger-1">
              <div class="card-label">Posicionamiento SEO (Google y Redes)</div>
              <div class="field"><label>Título SEO (meta title)</label><input class="input" id="mkSeoTitle" placeholder="\${esc(st.title || '')} · Tienda oficial" value="\${esc(st.seo_title || '')}" /></div>
              <div class="field" style="margin-bottom:0"><label>Descripción SEO (meta description)</label><textarea class="textarea" id="mkSeoDesc" rows="3" placeholder="Compra online con Yape, Plin o tarjeta y boleta automática…">\${esc(st.seo_description || '')}</textarea></div>
            </div>

            <div class="card card-pad stagger-2">
              <div class="row-between" style="margin-bottom:12px">
                <div>
                  <div class="card-label" style="margin:0">Simulador en vivo · Comercio Agéntico (UCP + MCP)</div>
                  <div style="font-size:12.5px;color:var(--muted);margin-top:3px">Así compra un cliente con tu catálogo real desde WhatsApp, Claude o ChatGPT</div>
                </div>
                <button type="button" class="btn btn-outline btn-sm" id="btnReplaySim">Volver a probar</button>
              </div>
              <div class="sim-box" id="agentSimBox"></div>
            </div>
          </div>

          <div style="display:flex;flex-direction:column;gap:20px">
            <div class="card card-pad stagger-2">
              <div class="card-label">Protocolo Agentic Commerce (UCP + MCP)</div>
              <div class="field">
                <label>Acceso de agentes IA</label>
                <select class="select" id="mkAgentsMode">
                  <option value="ALL" \${(st.agents_mode || 'ALL') === 'ALL' ? 'selected' : ''}>Todos (Agente Kuota + Claude / ChatGPT / Gemini MCP &amp; UCP)</option>
                  <option value="KUOTA_ONLY" \${st.agents_mode === 'KUOTA_ONLY' ? 'selected' : ''}>Solo Agente Kuota</option>
                  <option value="NONE" \${st.agents_mode === 'NONE' ? 'selected' : ''}>Desactivado (solo compras directas web)</option>
                </select>
              </div>
              <div class="field"><label>Monto máximo por pedido de agente (S/)</label><input class="input" id="mkMaxOrder" type="number" min="10" max="50000" value="\${Math.round(Number(st.agent_max_order_cents || 200000) / 100)}" /></div>
              <div class="divider"></div>
              <div class="card-label" style="margin-bottom:8px">Conectar tu propio agente (Claude / ChatGPT / Grok)</div>
              <div class="code-box" style="margin-bottom:10px">MCP URL: \${esc(sd?.mcp_url || '—')}<br/>UCP Manifest: \${esc(sd?.ucp_url || '—')}</div>
              <div style="display:flex;gap:8px;flex-wrap:wrap">
                <button type="button" class="btn btn-outline btn-sm" data-copy="\${esc(sd?.mcp_url || '')}">Copiar servidor MCP</button>
                <button type="button" class="btn btn-outline btn-sm" data-copy="\${esc(sd?.ucp_url || '')}">Copiar UCP JSON</button>
              </div>
              <p class="help-text">En Claude (Personalizar → Conectores → Añadir conector personalizado) o ChatGPT (Apps / MCP) pega tu URL MCP para consultar stock real y crear pedidos 360 Pay sin custodia.</p>
            </div>
          </div>
        </div>
      \`;
    }

    function renderReconciliation() {
      const rec = state.recData || { summary: {}, vouchers: [], bank_entries: [] };
      const sm = rec.summary || {};
      const vouchers = Array.isArray(rec.vouchers) ? rec.vouchers : [];
      const entries = Array.isArray(rec.bank_entries) ? rec.bank_entries : [];
      const stPill = (s) => {
        if (s === 'AUTO_MATCHED' || s === 'MANUAL_MATCHED') return '<span class="pill pill-green">Conciliado</span>';
        if (s === 'DUPLICATE_SUSPECT') return '<span class="pill" style="background:#fef2f2;color:#b91c1c">Duplicado · Alerta</span>';
        if (s === 'NEEDS_REVIEW') return '<span class="pill pill-amber">Revisar</span>';
        if (s === 'REJECTED') return '<span class="pill" style="background:#f3f4f6;color:#6b7280">Rechazado</span>';
        return '<span class="pill pill-purple">Sin abono</span>';
      };

      return \`
        <div class="page-head">
          <div>
            <h1 class="page-title">Conciliación Bancaria en Tiempo Real</h1>
            <p class="page-sub">Cruza automáticamente vouchers recibidos por WhatsApp contra tus abonos Yape/Plin y estados de cuenta BCP, BBVA, Interbank o Scotiabank.</p>
          </div>
          <button class="btn btn-outline btn-sm" id="btnRunReconcile">Ejecutar cruce ahora</button>
        </div>

        <div style="display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:14px;margin-bottom:18px">
          <div class="card card-pad"><div style="font-size:12px;color:var(--muted);font-weight:700">Conciliados auto</div><div style="font-size:22px;font-weight:800;color:#047857;margin-top:4px">\${sm.matched_count || 0}</div><div style="font-size:11.5px;color:var(--muted)">\${fmt(sm.reconciled_cents || 0)}</div></div>
          <div class="card card-pad"><div style="font-size:12px;color:var(--muted);font-weight:700">Pendientes / Revisar</div><div style="font-size:22px;font-weight:800;color:var(--primary);margin-top:4px">\${(sm.unmatched_count || 0) + (sm.needs_review_count || 0)}</div><div style="font-size:11.5px;color:var(--muted)">\${fmt(sm.pending_cents || 0)}</div></div>
          <div class="card card-pad"><div style="font-size:12px;color:var(--muted);font-weight:700">Alertas duplicados</div><div style="font-size:22px;font-weight:800;color:#b91c1c;margin-top:4px">\${sm.duplicate_alerts_count || 0}</div><div style="font-size:11.5px;color:var(--muted)">Protección anti-fraude</div></div>
          <div class="card card-pad"><div style="font-size:12px;color:var(--muted);font-weight:700">Abonos bancarios</div><div style="font-size:22px;font-weight:800;color:var(--text);margin-top:4px">\${sm.bank_total_entries || 0}</div><div style="font-size:11.5px;color:var(--muted)">\${fmt(sm.bank_total_cents || 0)}</div></div>
        </div>

        <div class="editor-grid">
          <div style="display:flex;flex-direction:column;gap:16px">
            <div class="card card-pad">
              <div class="card-label">Vouchers de WhatsApp y pagos recibidos (\${vouchers.length})</div>
              <div class="table-wrap"><table>
                <thead><tr><th>Monto / Canal</th><th>Referencia / Pagador</th><th>Estado y Confianza</th><th style="text-align:right">Acción</th></tr></thead>
                <tbody>
                  \${!vouchers.length ? '<tr><td colspan="4" style="color:var(--muted);padding:24px;text-align:center">Cuando un cliente envíe un voucher por WhatsApp o lo registres, aparecerá aquí y se cruzará en vivo.</td></tr>' : vouchers.map((v) => \`
                    <tr>
                      <td><strong>\${fmt(v.amount_cents)}</strong><div style="font-size:11px;color:var(--muted)">\${esc(v.channel)} · \${esc(v.source)}\${v.ocr_provider && v.ocr_provider !== 'TEXT_PARSER' ? (' · ' + esc(v.ocr_provider)) : ''}</div></td>
                      <td><code style="font-size:11.5px">\${esc(v.operation_ref || 'Sin ref')}</code><div style="font-size:11.5px;color:var(--muted)">\${esc(v.payer_name || v.customer_phone || '')}</div>\${v.image_url ? \`<a href="\${esc(v.image_url)}" target="_blank" rel="noopener" style="font-size:11px;color:var(--primary);font-weight:700">Ver captura ↗</a>\` : ''}</td>
                      <td>\${stPill(v.status)}<div style="font-size:11px;color:var(--muted);margin-top:3px">\${v.confidence_score ? (v.confidence_score + '% · ') : ''}\${esc(v.match_reason || '')}</div></td>
                      <td style="text-align:right;white-space:nowrap">
                        \${['UNMATCHED','NEEDS_REVIEW','DUPLICATE_SUSPECT'].includes(v.status) ? \`<button class="btn btn-outline btn-sm" data-approve-vch="\${esc(v.id)}">Aprobar</button> <button class="btn btn-outline btn-sm" style="color:var(--red)" data-reject-vch="\${esc(v.id)}">Rechazar</button>\` : '<span style="font-size:11.5px;color:var(--muted)">Cerrado</span>'}
                      </td>
                    </tr>
                  \`).join('')}
                </tbody>
              </table></div>
            </div>

            <div class="card card-pad">
              <div class="card-label">Últimos abonos bancarios / Yape / Plin (\${entries.length})</div>
              <div class="table-wrap"><table>
                <thead><tr><th>Banco / Canal</th><th>Monto</th><th>Operación / Detalle</th><th>Estado</th></tr></thead>
                <tbody>
                  \${!entries.length ? '<tr><td colspan="4" style="color:var(--muted);padding:20px;text-align:center">Importa un extracto CSV o recibe notificaciones Yape/Plin desde tu app Android.</td></tr>' : entries.slice(0, 15).map((e) => \`
                    <tr>
                      <td><strong>\${esc(e.bank_name)}</strong><div style="font-size:11px;color:var(--muted)">\${esc(e.source)}</div></td>
                      <td><strong>\${fmt(e.amount_cents)}</strong></td>
                      <td><code style="font-size:11.5px">\${esc(e.operation_ref || '-')}</code><div style="font-size:11.5px;color:var(--muted)">\${esc(e.payer_name || e.description || '')}</div></td>
                      <td><span class="pill \${e.status === 'MATCHED' ? 'pill-green' : ''}">\${e.status === 'MATCHED' ? 'Cruzado' : 'Disponible'}</span></td>
                    </tr>
                  \`).join('')}
                </tbody>
              </table></div>
            </div>
          </div>

          <div class="card card-pad" style="align-self:start">
            <div class="card-label">Importar Estado de Cuenta CSV</div>
            <p class="help-text" style="margin:0 0 10px">Pega las filas CSV de tu estado de cuenta BCP, BBVA, Interbank, Scotiabank, Yape o Plin (los egresos negativos se ignoran automáticamente).</p>
            <div class="field">
              <label>Banco por defecto</label>
              <select class="select" id="recDefaultBank">
                <option value="BCP">BCP</option>
                <option value="BBVA">BBVA</option>
                <option value="INTERBANK">Interbank</option>
                <option value="SCOTIABANK">Scotiabank</option>
                <option value="YAPE">Yape</option>
                <option value="PLIN">Plin</option>
              </select>
            </div>
            <div class="field">
              <label>Contenido CSV</label>
              <textarea class="textarea" id="recCsvInput" rows="7" placeholder="Fecha,Descripcion,Abono,Operacion,Pagador&#10;04/12/2026,Yape recibido,120.00,SEG-482,Juan Perez"></textarea>
            </div>
            <button class="btn btn-primary" id="btnImportBankCsv" style="width:100%">Importar y conciliar ahora</button>
          </div>
        </div>
      \`;
    }

    function renderMcpAgents() {
      const mcp = state.mcpData || {};
      const oauthUrl = mcp.mcp_store_oauth_url || (window.location.origin + '/mcp/store');
      const connectors = Array.isArray(mcp.connectors) ? mcp.connectors : [];
      const activeConns = connectors.filter((c) => c.status === 'ACTIVE');
      const activity = Array.isArray(mcp.recent_activity) ? mcp.recent_activity : [];
      const latest = state.lastCreatedMcpToken;

      return \`
        <div class="page-head">
          <div>
            <h1 class="page-title">Agentes IA · Centro de Control MCP</h1>
            <p class="page-sub">Conecta tu tienda a Claude.ai, ChatGPT o Cursor con OAuth 2.1 (Celular + PIN), audita qué productos suben tus agentes y revoca accesos en un clic.</p>
          </div>
          <span class="pill pill-purple">\${activeConns.length} \${activeConns.length === 1 ? 'LLM activo' : 'LLMs activos'} · \${mcp.tools_count || 23} herramientas</span>
        </div>

        <div class="editor-grid">
          <div style="display:flex;flex-direction:column;gap:16px">
            <div class="card card-pad">
              <div class="card-label">Conexión directa con Login OAuth 2.1 (Recomendado)</div>
              <p class="help-text" style="margin:0 0 12px">Pega esta URL como servidor MCP remoto en <strong>Claude.ai</strong>, <strong>ChatGPT</strong> o <strong>Cursor</strong>. Al conectar se abrirá la pantalla oficial de Kuota para autorizar con tu Celular y PIN.</p>
              <div style="display:flex;gap:8px;margin-bottom:12px">
                <input class="input" readonly value="\${esc(oauthUrl)}" style="font-family:ui-monospace,Consolas,monospace;font-size:12.5px" />
                <button class="btn btn-primary btn-sm" data-copy="\${esc(oauthUrl)}">Copiar URL</button>
              </div>
              <div style="background:var(--surface-tint);border:1px solid var(--border);border-radius:12px;padding:12px;font-size:12.5px;color:var(--text);line-height:1.6">
                <strong>Qué puede hacer tu LLM al iniciar sesión:</strong><br/>
                • Crear, editar y eliminar productos individuales o subir <strong>hasta 100 productos en lote</strong> (<code>merchant_bulk_upsert_products</code>).<br/>
                • Subir y alojar fotos de producto directamente en Kuota (<code>merchant_upload_product_photo</code>).<br/>
                • Consultar pedidos y avanzar estados (<code>accept</code>, <code>ship</code>, <code>reject</code>) sincronizados al instante con tu app móvil.
              </div>
            </div>

            <div class="card card-pad">
              <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:12px;gap:10px">
                <div class="card-label" style="margin:0">LLMs y sesiones conectadas (\${connectors.length})</div>
                <button class="btn btn-outline btn-sm" id="btnRefreshMcp">Actualizar</button>
              </div>
              <div class="table-wrap"><table>
                <thead><tr><th>Cliente IA</th><th>Método</th><th>Estado</th><th>Último uso</th><th style="text-align:right">Acción</th></tr></thead>
                <tbody>
                  \${!connectors.length ? '<tr><td colspan="5" style="color:var(--muted);padding:24px;text-align:center">Aún no has conectado ningún LLM. Pega la URL de arriba en Claude.ai o ChatGPT para empezar.</td></tr>' : connectors.map((c) => \`
                    <tr>
                      <td><strong>\${esc(c.client_name)}</strong><div style="font-size:11px;color:var(--muted);font-family:ui-monospace,Consolas,monospace">\${esc(c.token_prefix)}</div></td>
                      <td><span class="pill \${c.auth_method === 'OAUTH_2_1' ? 'pill-purple' : ''}">\${c.auth_method === 'OAUTH_2_1' ? 'OAuth 2.1' : 'Token manual'}</span></td>
                      <td><span class="pill \${c.status === 'ACTIVE' ? 'pill-green' : 'pill-amber'}">\${c.status === 'ACTIVE' ? 'Activo' : 'Revocado'}</span></td>
                      <td style="font-size:12px;color:var(--muted)">\${c.last_used_at ? esc(new Date(c.last_used_at).toLocaleString('es-PE')) : 'Sin uso aún'}</td>
                      <td style="text-align:right">
                        \${c.status === 'ACTIVE' ? \`<button class="btn btn-outline btn-sm" style="color:var(--red);border-color:#fecaca" data-revoke-mcp="\${esc(c.id)}" data-revoke-name="\${esc(c.client_name)}">Revocar</button>\` : '<span style="font-size:12px;color:var(--muted)">Inactivo</span>'}
                      </td>
                    </tr>
                  \`).join('')}
                </tbody>
              </table></div>
            </div>

            <div class="card card-pad">
              <div class="card-label">Bitácora de actividad de Agentes IA</div>
              <div class="table-wrap"><table>
                <thead><tr><th>Herramienta</th><th>Resumen</th><th>Agente</th><th>Fecha</th></tr></thead>
                <tbody>
                  \${!activity.length ? '<tr><td colspan="4" style="color:var(--muted);padding:20px;text-align:center">Aquí aparecerá cada producto, carga masiva, foto o pedido gestionado desde tus LLMs.</td></tr>' : activity.map((a) => \`
                    <tr>
                      <td><code style="font-size:11.5px">\${esc(a.tool_name)}</code></td>
                      <td style="font-size:12.5px">\${esc(a.summary)}</td>
                      <td style="font-size:12px;color:var(--muted)">\${esc(a.client_name)}</td>
                      <td style="font-size:11.5px;color:var(--muted)">\${esc(new Date(a.created_at).toLocaleString('es-PE'))}</td>
                    </tr>
                  \`).join('')}
                </tbody>
              </table></div>
            </div>
          </div>

          <div style="display:flex;flex-direction:column;gap:16px">
            <div class="card card-pad">
              <div class="card-label">Token manual (CLI / scripts sin OAuth)</div>
              <p class="help-text" style="margin:0 0 12px">Si prefieres conectar un script o agente propio con encabezado <code>Authorization: Bearer kmc_...</code>, genera una llave firmada con tu PIN.</p>
              <div class="field"><label>Nombre del cliente</label><input class="input" id="mcpClientName" placeholder="Ej. Script Catálogo / Cursor" maxlength="40" /></div>
              <div class="field"><label>PIN de seguridad (6 dígitos)</label><input class="input" id="mcpCreatePin" type="password" inputmode="numeric" maxlength="6" placeholder="••••••" /></div>
              <button class="btn btn-primary" id="btnCreateMcpToken" style="width:100%">Generar llave kmc_</button>
              \${latest ? \`
                <div style="margin-top:14px;background:#ecfdf5;border:1px solid #a7f3d0;border-radius:12px;padding:12px">
                  <div style="font-size:12px;font-weight:800;color:#047857;margin-bottom:6px">Llave creada (guárdala ahora, no volverá a mostrarse):</div>
                  <div style="display:flex;gap:6px">
                    <input class="input" readonly value="\${esc(latest.token)}" style="font-family:ui-monospace,Consolas,monospace;font-size:11.5px" />
                    <button class="btn btn-outline btn-sm" data-copy="\${esc(latest.token)}">Copiar</button>
                  </div>
                </div>
              \` : ''}
            </div>

            <div class="card card-pad" style="border-color:#fecaca">
              <div class="card-label" style="color:var(--red)">Revocación de emergencia</div>
              <p class="help-text" style="margin:0 0 12px">Desconecta al instante todos los LLMs activos y sus <code>refresh_token</code> OAuth 2.1.</p>
              <div class="field"><label>Confirma con tu PIN (6 dígitos)</label><input class="input" id="mcpRevokeAllPin" type="password" inputmode="numeric" maxlength="6" placeholder="••••••" /></div>
              <button class="btn btn-outline" id="btnRevokeAllMcp" style="width:100%;color:var(--red);border-color:#fecaca" \${activeConns.length === 0 ? 'disabled' : ''}>Revocar todos (\${activeConns.length})</button>
            </div>
          </div>
        </div>
      \`;
    }

    function renderSellLink(sd) {
      return \`
        <div class="page-head"><div><h1 class="page-title">Cobrar con Link (360 Pay)</h1><p class="page-sub">Usa tu app móvil Kuota para emitir links de cobro con confirmación PIN / biometría o comparte el enlace directo de cualquier producto.</p></div></div>
        <div class="card card-pad">
          <div class="card-label">Enlaces directos de tus productos</div>
          <div class="table-wrap"><table>
            <thead><tr><th>Producto</th><th>Precio</th><th>Enlace directo</th><th style="text-align:right">Copiar</th></tr></thead>
            <tbody>
              \${!(sd?.catalog || []).length ? '<tr><td colspan="4" style="color:var(--muted);padding:24px;text-align:center">Crea un producto primero.</td></tr>' : (sd.catalog || []).map((p) => {
                const url = sd?.storefront_url ? (sd.storefront_url + '?p=' + encodeURIComponent(p.product_id)) : 'Publica tu tienda primero';
                return \`<tr><td><strong>\${esc(p.name)}</strong></td><td>\${fmt(p.price_cents)}</td><td><code style="font-size:12px">\${esc(url)}</code></td><td style="text-align:right"><button class="btn btn-outline btn-sm" data-copy="\${esc(url)}">Copiar link</button></td></tr>\`;
              }).join('')}
            </tbody>
          </table></div>
        </div>
      \`;
    }

    function renderSettings(sd) {
      const st = sd?.store || {};
      const methods = sd?.delivery_methods || [];
      return \`
        <div class="page-head">
          <div><h1 class="page-title">Configuración de Tienda</h1><p class="page-sub">Identidad, enlace público /t/:slug, horarios, métodos de entrega y estado de publicación.</p></div>
          <div style="display:flex;gap:10px">
            \${st.status === 'LIVE' ? '<button class="btn btn-outline" id="btnPauseStore">Pausar tienda</button>' : '<button class="btn btn-outline" id="btnPublishStore">Publicar ahora</button>'}
            <button class="btn btn-primary" id="btnSaveSettings">Guardar configuración</button>
          </div>
        </div>
        <div class="editor-grid">
          <div class="card card-pad">
            <div class="card-label">Identidad y Enlace</div>
            <div class="field"><label>Nombre de la tienda</label><input class="input" id="stTitle" value="\${esc(st.title || sd?.merchant_name || '')}" /></div>
            <div class="field"><label>Enlace público (/t/...)</label><input class="input" id="stSlug" value="\${esc(st.slug || sd?.suggested_slug || '')}" /></div>
            <div class="field"><label>Descripción corta (tagline)</label><input class="input" id="stTagline" value="\${esc(st.tagline || '')}" /></div>
            <div class="field"><label>Logo URL</label><input class="input" id="stLogo" placeholder="https://..." value="\${esc(st.logo_url || '')}" /></div>
            <div style="display:grid;grid-template-columns:1fr 1fr;gap:12px">
              <div class="field"><label>WhatsApp de atención</label><input class="input" id="stWa" placeholder="9XXXXXXXX" value="\${esc(st.whatsapp_phone || '')}" /></div>
              <div class="field"><label>Horario de atención</label><input class="input" id="stSched" value="\${esc(st.schedule_text || 'Lunes a sábado 9:00 a.m. – 8:00 p.m.')}" /></div>
            </div>
          </div>
          <div class="card card-pad">
            <div class="card-label">Devoluciones y Entregas</div>
            <div class="field"><label>Plazo de devolución (días)</label><input class="input" id="stRetDays" type="number" min="1" max="30" value="\${Number(st.return_window_days || 7)}" /></div>
            <div class="field"><label>Política de cambios y devoluciones</label><textarea class="textarea" id="stRetPolicy" rows="3">\${esc(st.return_policy_text || '')}</textarea></div>
            <div class="divider"></div>
            <div class="card-label">Métodos de entrega activos</div>
            \${methods.map((m) => \`<div style="padding:8px 0;border-bottom:1px solid var(--border);font-size:13px"><strong>\${esc(m.label)}</strong> · \${m.fee_cents ? fmt(m.fee_cents) : 'Gratis'} <span style="color:var(--muted)">(\${esc(m.eta_text)})</span></div>\`).join('') || '<div class="help-text">Se crearán automáticamente al guardar.</div>'}
          </div>
        </div>
      \`;
    }

    function render() {
      const sess = getSession();
      if (!sess) return renderAuth();
      const sd = state.storeData;
      const st = sd?.store;
      const slugLabel = st?.slug || sd?.suggested_slug || 'mi-tienda';
      const merchantName = sd?.merchant_name || ('Comercio ' + (sess.phone || ''));
      const initials = merchantName.split(/\\s+/).map((w) => w[0]).join('').slice(0, 2).toUpperCase() || 'KS';
      const isCatalogView = ['products', 'product_editor', 'collections', 'inventory', 'orders'].includes(state.view);

      let mainHtml = '<div style="padding:48px;text-align:center;color:var(--muted)">Cargando tu estudio…</div>';
      if (sd) {
        if (state.view === 'home') mainHtml = renderHome(sd);
        else if (state.view === 'products') mainHtml = renderProducts(sd);
        else if (state.view === 'product_editor') mainHtml = renderProductEditor(sd);
        else if (state.view === 'collections') mainHtml = renderCollections(sd);
        else if (state.view === 'inventory') mainHtml = renderInventory(sd);
        else if (state.view === 'orders') mainHtml = renderOrders();
        else if (state.view === 'finances') mainHtml = renderFinances(sd);
        else if (state.view === 'reconciliation') mainHtml = renderReconciliation();
        else if (state.view === 'customers') mainHtml = renderCustomers();
        else if (state.view === 'marketing') mainHtml = renderMarketing(sd);
        else if (state.view === 'online_store') mainHtml = renderOnlineStore(sd);
        else if (state.view === 'mcp_agents') mainHtml = renderMcpAgents();
        else if (state.view === 'sell_link') mainHtml = renderSellLink(sd);
        else if (state.view === 'settings') mainHtml = renderSettings(sd);
      }

      document.getElementById('root').innerHTML = \`
        <div class="app">
          <aside class="sidebar">
            <div class="sb-head">
              <img class="brand-logo-sm" src="/brand/KuotaLogotipo.png" alt="Kuota" />
              <span class="brand-sub">Studio</span>
            </div>
            <div class="sb-store-wrap">
              <button type="button" class="sb-store" id="btnCopyStoreUrl" title="Copiar enlace de tu tienda">
                <span class="sb-store-left">
                  <span class="status-dot \${st?.status === 'LIVE' ? '' : 'draft'}"></span>
                  <span class="sb-store-slug">\${esc(slugLabel)}</span>
                </span>
                <span style="color:#9ca3af;font-size:12px">⇅</span>
              </button>
            </div>
            <nav class="sb-nav">
              <button class="nav-item \${state.view === 'home' ? 'active' : ''}" data-nav="home"><span class="nav-left"><svg class="nav-ico" viewBox="0 0 24 24"><path d="M3 10.5 12 3l9 7.5V21h-6v-6H9v6H3z"/></svg>Inicio</span></button>
              <button class="nav-item \${isCatalogView ? 'active' : ''}" id="btnToggleCatalog">
                <span class="nav-left"><svg class="nav-ico" viewBox="0 0 24 24"><rect x="3" y="3" width="7" height="7" rx="1"/><rect x="14" y="3" width="7" height="7" rx="1"/><rect x="3" y="14" width="7" height="7" rx="1"/><rect x="14" y="14" width="7" height="7" rx="1"/></svg>Catálogo</span>
                <span style="font-size:11px">\${state.catalogOpen ? '⌃' : '⌄'}</span>
              </button>
              \${state.catalogOpen ? \`
                <div class="nav-sub">
                  <button class="nav-item \${['products','product_editor'].includes(state.view) ? 'active' : ''}" data-nav="products">Productos</button>
                  <button class="nav-item \${state.view === 'collections' ? 'active' : ''}" data-nav="collections">Colecciones</button>
                  <button class="nav-item \${state.view === 'inventory' ? 'active' : ''}" data-nav="inventory">Inventario</button>
                  <button class="nav-item \${state.view === 'orders' ? 'active' : ''}" data-nav="orders">Pedidos \${sd?.stats?.awaiting_accept_count ? '<span class="pill pill-purple">' + sd.stats.awaiting_accept_count + '</span>' : ''}</button>
                </div>
              \` : ''}
              <button class="nav-item \${state.view === 'finances' ? 'active' : ''}" data-nav="finances"><span class="nav-left"><svg class="nav-ico" viewBox="0 0 24 24"><circle cx="12" cy="12" r="9"/><path d="M12 7v10M9.5 10c0-1 1.1-1.5 2.5-1.5s2.5.6 2.5 1.7-1 1.5-2.5 1.8-2.5.8-2.5 1.8 1.1 1.7 2.5 1.7 2.5-.6 2.5-1.5"/></svg>Finanzas</span></button>
              <button class="nav-item \${state.view === 'reconciliation' ? 'active' : ''}" data-nav="reconciliation"><span class="nav-left"><svg class="nav-ico" viewBox="0 0 24 24"><path d="M9 12l2 2 4-4"/><rect x="3" y="4" width="18" height="16" rx="2"/></svg>Conciliación</span>\${(state.recData?.summary?.duplicate_alerts_count) ? '<span class="pill" style="background:#fef2f2;color:#b91c1c">' + state.recData.summary.duplicate_alerts_count + '</span>' : ''}</button>
              <button class="nav-item \${state.view === 'customers' ? 'active' : ''}" data-nav="customers"><span class="nav-left"><svg class="nav-ico" viewBox="0 0 24 24"><circle cx="12" cy="8" r="4"/><path d="M4 20c1.5-3.5 4.5-5 8-5s6.5 1.5 8 5"/></svg>Clientes</span></button>
              <button class="nav-item \${state.view === 'marketing' ? 'active' : ''}" data-nav="marketing"><span class="nav-left"><svg class="nav-ico" viewBox="0 0 24 24"><path d="M3 11l18-5v12L3 13v-2z"/><path d="M7 14v5"/></svg>Marketing y SEO</span></button>

              <div class="sb-sec">Canales de venta</div>
              <div class="nav-item \${state.view === 'online_store' ? 'active' : ''}" data-nav="online_store">
                <span class="nav-left"><svg class="nav-ico" viewBox="0 0 24 24"><path d="M3 9l1-5h16l1 5"/><path d="M4 9v11h16V9"/><path d="M9 20v-6h6v6"/></svg>Tienda Online</span>
                \${sd?.storefront_url ? \`<a class="eye-btn" href="\${esc(sd.storefront_url)}" target="_blank" rel="noopener" title="Abrir tienda en vivo" onclick="event.stopPropagation()"><svg class="nav-ico" viewBox="0 0 24 24"><path d="M2 12s4-7 10-7 10 7 10 7-4 7-10 7S2 12 2 12z"/><circle cx="12" cy="12" r="3"/></svg></a>\` : ''}
              </div>
              <div class="nav-item \${state.view === 'mcp_agents' ? 'active' : ''}" data-nav="mcp_agents">
                <span class="nav-left"><svg class="nav-ico" viewBox="0 0 24 24"><rect x="4" y="4" width="16" height="12" rx="3"/><path d="M9 20h6M12 16v4M9 10h.01M15 10h.01"/></svg>Agentes IA · MCP</span>
                \${((state.mcpData?.connectors || []).filter((c) => c.status === 'ACTIVE').length) ? '<span class="pill pill-purple">' + (state.mcpData.connectors.filter((c) => c.status === 'ACTIVE').length) + '</span>' : ''}
              </div>
              <div class="nav-item \${state.view === 'sell_link' ? 'active' : ''}" data-nav="sell_link">
                <span class="nav-left"><svg class="nav-ico" viewBox="0 0 24 24"><path d="M10 13a5 5 0 0 0 7.1 0l2.8-2.8a5 5 0 0 0-7.1-7.1L11 4.9"/><path d="M14 11a5 5 0 0 0-7.1 0L4.1 13.8a5 5 0 1 0 7.1 7.1L13 19.1"/></svg>Cobrar con Link</span>
              </div>
            </nav>
            <div class="sb-foot">
              <button class="nav-item \${state.view === 'settings' ? 'active' : ''}" data-nav="settings"><span class="nav-left"><svg class="nav-ico" viewBox="0 0 24 24"><circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09a1.65 1.65 0 0 0-1-1.51 1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09a1.65 1.65 0 0 0 1.51-1 1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9c.26.6.85 1 1.51 1H21a2 2 0 1 1 0 4h-.09c-.66 0-1.25.4-1.51 1z"/></svg>Configuración</span></button>
            </div>
          </aside>

          <div class="main">
            <header class="topbar">
              <div class="topbar-left">
                \${st?.status === 'LIVE' ? '<span class="pill pill-green">Tienda en línea</span>' : '<span class="pill pill-amber">Borrador / Pausada</span>'}
                <span class="sync-badge" id="syncStatusPill"><span class="sync-dot \${state.syncLive ? '' : 'wait'}"></span>\${state.syncLive ? 'Sincronizado en tiempo real' : 'Conectando sincronización…'}</span>
              </div>
              <div class="topbar-right">
                \${sd?.storefront_url ? \`<a class="btn btn-outline btn-sm" href="\${esc(sd.storefront_url)}" target="_blank" rel="noopener">Ver web ↗</a>\` : ''}
                <div class="avatar-pill">
                  <span class="avatar-sq">\${esc(initials)}</span>
                  <span>\${esc(merchantName.slice(0, 24))}</span>
                </div>
                <button class="btn btn-outline btn-sm" id="btnLogout">Salir</button>
              </div>
            </header>
            <div class="content">\${mainHtml}</div>
          </div>
        </div>
      \`;

      bindEvents();
    }

    function bindEvents() {
      document.querySelectorAll('[data-nav]').forEach((el) => {
        el.addEventListener('click', (e) => {
          e.preventDefault();
          state.view = el.getAttribute('data-nav');
          render();
        });
      });

      const toggleCat = document.getElementById('btnToggleCatalog');
      if (toggleCat) toggleCat.addEventListener('click', () => { state.catalogOpen = !state.catalogOpen; render(); });

      const copyStore = document.getElementById('btnCopyStoreUrl');
      if (copyStore) copyStore.addEventListener('click', () => {
        const u = state.storeData?.storefront_url;
        if (u && navigator.clipboard) { navigator.clipboard.writeText(u); showToast('Enlace copiado: ' + u); }
        else { state.view = 'settings'; render(); }
      });

      const logoutBtn = document.getElementById('btnLogout');
      if (logoutBtn) logoutBtn.addEventListener('click', async () => {
        stopSyncStream();
        await api('/auth/sessions/current', { method: 'DELETE' }).catch(() => {});
        saveSession(null);
        state.storeData = null;
        render();
      });

      document.querySelectorAll('[data-copy]').forEach((b) => {
        b.addEventListener('click', () => {
          const val = b.getAttribute('data-copy');
          if (val && navigator.clipboard) { navigator.clipboard.writeText(val); showToast('Enlace copiado'); }
        });
      });

      // Products list
      const btnNew = document.getElementById('btnNewProd');
      if (btnNew) btnNew.addEventListener('click', () => openProductEditor(null));
      document.querySelectorAll('[data-edit-prod]').forEach((b) => {
        b.addEventListener('click', () => {
          const pid = b.getAttribute('data-edit-prod');
          const found = (state.storeData?.catalog || []).find((x) => x.product_id === pid);
          if (found) openProductEditor(found);
        });
      });
      document.querySelectorAll('[data-del-prod]').forEach((b) => {
        b.addEventListener('click', async () => {
          const pid = b.getAttribute('data-del-prod');
          const pname = b.getAttribute('data-del-name') || 'este producto';
          if (!confirm('¿Eliminar "' + pname + '" del catálogo y de tu app móvil?')) return;
          try {
            await api('/store/me/products/' + encodeURIComponent(pid), { method: 'DELETE' });
            showToast('Producto eliminado en Studio y app móvil');
            await loadStudioData();
          } catch (ex) { showToast(ex.message); }
        });
      });
      const prodSearch = document.getElementById('prodSearch');
      if (prodSearch) prodSearch.addEventListener('input', () => {
        const q = prodSearch.value.trim().toLowerCase();
        document.querySelectorAll('#prodTbody tr[data-search]').forEach((tr) => {
          tr.style.display = !q || tr.getAttribute('data-search').includes(q) ? '' : 'none';
        });
      });

      // Product editor bindings
      document.querySelectorAll('.rt-btn[data-cmd]').forEach((b) => {
        b.addEventListener('click', () => {
          document.getElementById('peRichEditor')?.focus();
          document.execCommand(b.getAttribute('data-cmd'), false, b.getAttribute('data-val') || null);
        });
      });
      const rtLink = document.getElementById('rtLinkBtn');
      if (rtLink) rtLink.addEventListener('click', () => {
        const u = prompt('Ingresa el enlace HTTPS:');
        if (u && /^https?:\\/\\//i.test(u)) document.execCommand('createLink', false, u);
      });

      const btnAddUrl = document.getElementById('btnAddMediaUrl');
      if (btnAddUrl) btnAddUrl.addEventListener('click', () => {
        const u = prompt('Pega la URL HTTPS de la imagen:');
        if (u && /^https?:\\/\\//i.test(u.trim())) {
          state.draftPhotos = [...state.draftPhotos, u.trim()].slice(0, 8);
          render();
        }
      });
      const fileInp = document.getElementById('pePhotoFile');
      if (fileInp) fileInp.addEventListener('change', (e) => {
        const f = e.target.files && e.target.files[0];
        if (!f) return;
        const reader = new FileReader();
        reader.onload = () => {
          const img = new Image();
          img.onload = () => {
            const canvas = document.createElement('canvas');
            const max = 900;
            const scale = Math.min(1, max / Math.max(img.width, img.height));
            canvas.width = Math.round(img.width * scale);
            canvas.height = Math.round(img.height * scale);
            canvas.getContext('2d').drawImage(img, 0, 0, canvas.width, canvas.height);
            const dataUrl = canvas.toDataURL('image/jpeg', 0.8);
            state.draftPhotos = [...state.draftPhotos, dataUrl].slice(0, 8);
            render();
          };
          img.src = reader.result;
        };
        reader.readAsDataURL(f);
      });
      document.querySelectorAll('[data-rm-photo]').forEach((b) => {
        b.addEventListener('click', () => {
          const idx = Number(b.getAttribute('data-rm-photo'));
          state.draftPhotos.splice(idx, 1);
          render();
        });
      });

      const addTagFn = () => {
        const inp = document.getElementById('peTagInput');
        if (!inp) return;
        const raw = inp.value.split(',').map((t) => t.trim()).filter(Boolean);
        if (!raw.length) return;
        state.draftTags = Array.from(new Set([...state.draftTags, ...raw])).slice(0, 20);
        inp.value = '';
        render();
      };
      const btnAddTag = document.getElementById('btnAddTag');
      if (btnAddTag) btnAddTag.addEventListener('click', addTagFn);
      const tagInp = document.getElementById('peTagInput');
      if (tagInp) tagInp.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); addTagFn(); } });
      document.querySelectorAll('[data-rm-tag]').forEach((b) => {
        b.addEventListener('click', () => {
          state.draftTags.splice(Number(b.getAttribute('data-rm-tag')), 1);
          render();
        });
      });

      const btnSaveProd = document.getElementById('btnSaveProduct');
      if (btnSaveProd) btnSaveProd.addEventListener('click', async () => {
        btnSaveProd.disabled = true;
        try {
          const name = document.getElementById('peTitle').value.trim();
          const price = Number(document.getElementById('pePrice').value);
          const compareRaw = document.getElementById('peComparePrice').value;
          const editorEl = document.getElementById('peRichEditor');
          const richHtml = editorEl ? editorEl.innerHTML : '';
          const plainDesc = editorEl ? (editorEl.textContent || '').trim() : '';
          const sku = document.getElementById('peSku').value.trim();
          const status = document.getElementById('peStatus').value;
          const hidden = document.getElementById('peHidden').checked;
          const category = document.getElementById('peCategory').value.trim() || 'General';
          const stockRaw = document.getElementById('peStock').value;
          const weightVal = Number(document.getElementById('peWeight').value || 0);
          const weightUnit = document.getElementById('peWeightUnit').value === 'kg' ? 'kg' : 'g';
          const weightGrams = weightUnit === 'kg' ? Math.round(weightVal * 1000) : Math.round(weightVal);
          const agentExcluded = document.getElementById('peAgentExcluded').checked;
          const selectedCols = Array.from(document.querySelectorAll('.pe-col-cb:checked')).map((cb) => cb.value);
          const variants = document.getElementById('peVariants').value
            .split('\\n')
            .map((line) => {
              const parts = line.split(':');
              if (parts.length < 2) return null;
              const vName = parts[0].trim();
              const opts = parts.slice(1).join(':').split(',').map((o) => o.trim()).filter(Boolean);
              return vName && opts.length ? { name: vName, options: opts } : null;
            })
            .filter(Boolean);

          const payload = {
            name,
            price_cents: Math.round(price * 100),
            compare_at_price_cents: compareRaw ? Math.round(Number(compareRaw) * 100) : null,
            description: plainDesc,
            rich_description_html: richHtml,
            photos: state.draftPhotos,
            category,
            collections: selectedCols,
            tags: state.draftTags,
            variants,
            stock: stockRaw === '' ? null : Number(stockRaw),
            status,
            visible: status === 'PUBLISHED',
            hidden_from_storefront: hidden,
            weight_grams: weightGrams,
            weight_unit: weightUnit,
            sku: sku || null,
            agent_excluded: agentExcluded
          };

          if (state.editingProduct) {
            await api('/store/me/products/' + encodeURIComponent(state.editingProduct.product_id), { method: 'PUT', body: JSON.stringify(payload) });
            showToast('Producto actualizado');
          } else {
            await api('/store/me/products', { method: 'POST', body: JSON.stringify(payload) });
            showToast('Producto creado');
          }
          state.view = 'products';
          await loadStudioData();
        } catch (ex) {
          showToast(ex.message);
          btnSaveProd.disabled = false;
        }
      });

      // Collections
      const colForm = document.getElementById('colForm');
      if (colForm) colForm.addEventListener('submit', async (e) => {
        e.preventDefault();
        try {
          await api('/store/me/collections', {
            method: 'POST',
            body: JSON.stringify({
              name: document.getElementById('colName').value.trim(),
              description: document.getElementById('colDesc').value.trim(),
              image_url: document.getElementById('colImg').value.trim() || null
            })
          });
          showToast('Colección creada');
          await loadStudioData();
        } catch (ex) { showToast(ex.message); }
      });
      document.querySelectorAll('[data-del-col]').forEach((b) => {
        b.addEventListener('click', async () => {
          try {
            await api('/store/me/collections/' + encodeURIComponent(b.getAttribute('data-del-col')), { method: 'DELETE' });
            showToast('Colección eliminada');
            await loadStudioData();
          } catch (ex) { showToast(ex.message); }
        });
      });

      // Inventory inline save
      document.querySelectorAll('[data-save-inv]').forEach((b) => {
        b.addEventListener('click', async () => {
          const pid = b.getAttribute('data-save-inv');
          const raw = document.getElementById('inv-' + pid).value;
          try {
            await api('/store/me/products/' + encodeURIComponent(pid), {
              method: 'PUT',
              body: JSON.stringify({ stock: raw === '' ? null : Number(raw) })
            });
            showToast('Stock actualizado');
            await loadStudioData();
          } catch (ex) { showToast(ex.message); }
        });
      });

      // Orders
      const btnRefOrd = document.getElementById('btnRefreshOrders');
      if (btnRefOrd) btnRefOrd.addEventListener('click', loadStudioData);
      document.querySelectorAll('[data-ord-act]').forEach((b) => {
        b.addEventListener('click', async () => {
          const act = b.getAttribute('data-ord-act');
          const oid = b.getAttribute('data-ord-id');
          try {
            let body = {};
            if (act === 'deliver') {
              const code = prompt('Ingresa el código de entrega de 6 caracteres del cliente:');
              if (!code) return;
              body = { delivery_code: code.trim().toUpperCase() };
            }
            await api('/store/me/orders/' + encodeURIComponent(oid) + '/' + act, { method: 'POST', body: JSON.stringify(body) });
            showToast('Pedido actualizado');
            await loadStudioData();
          } catch (ex) { showToast(ex.message); }
        });
      });

      // Animación suave de contadores KPI (60fps, igual que AnimatedAmount de la app móvil)
      if (!window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
        document.querySelectorAll('[data-count-pen], [data-count-int]').forEach((el) => {
          const isPen = el.hasAttribute('data-count-pen');
          const target = Number(el.getAttribute(isPen ? 'data-count-pen' : 'data-count-int') || 0);
          if (!Number.isFinite(target) || target <= 0) return;
          const start = performance.now();
          const dur = 480;
          const tick = (now) => {
            const p = Math.min(1, (now - start) / dur);
            const eased = 1 - Math.pow(1 - p, 3);
            const v = Math.round(target * eased);
            el.textContent = isPen ? fmt(v) : String(v);
            if (p < 1) requestAnimationFrame(tick);
          };
          requestAnimationFrame(tick);
        });
      }

      // Simulador animado paso a paso de Comercio Agéntico (estilo Alter con tu catálogo real)
      const simBox = document.getElementById('agentSimBox');
      let simTimers = [];
      function runAgentSim() {
        simTimers.forEach(clearTimeout);
        simTimers = [];
        if (!simBox) return;
        const firstProd = (state.storeData?.catalog || [])[0];
        const pName = firstProd ? firstProd.name : 'Producto de tu catálogo';
        const pPrice = firstProd ? fmt(firstProd.price_cents) : 'S/ 89.00';
        const stName = state.storeData?.store?.title || state.storeData?.merchant_name || 'Tu tienda Kuota';
        simBox.innerHTML = '';
        const steps = [
          { delay: 120, cls: 'user', html: 'Hola, busco <strong>' + esc(pName) + '</strong> para entrega hoy en Lima.' },
          { delay: 750, typing: true },
          { delay: 1450, cls: 'agent', html: '<strong>' + esc(stName) + '</strong> tiene disponible <strong>' + esc(pName) + '</strong> a <strong>' + esc(pPrice) + '</strong> (stock verificado vía MCP). ¿Confirmas el pedido?' },
          { delay: 2350, cls: 'user', html: 'Sí, confirmar pedido y pagar con Yape / 360 Pay.' },
          { delay: 3000, cls: 'sys', html: 'Pedido confirmado · Código 360 Pay generado · Boleta electrónica automática · Stock actualizado en tu app Kuota' }
        ];
        steps.forEach((st) => {
          simTimers.push(setTimeout(() => {
            if (!document.getElementById('agentSimBox')) return;
            simBox.querySelectorAll('.typing-dots').forEach((n) => n.remove());
            if (st.typing) {
              const t = document.createElement('div');
              t.className = 'typing-dots';
              t.innerHTML = '<span></span><span></span><span></span>';
              simBox.appendChild(t);
            } else {
              const d = document.createElement('div');
              d.className = 'sim-msg ' + st.cls;
              d.innerHTML = st.html;
              simBox.appendChild(d);
            }
          }, st.delay));
        });
      }
      if (simBox) {
        runAgentSim();
        const replay = document.getElementById('btnReplaySim');
        if (replay) replay.addEventListener('click', runAgentSim);
      }

      // Theme Customizer
      const presetKuota = document.getElementById('btnPresetKuota');
      if (presetKuota) presetKuota.addEventListener('click', () => {
        const map = { thColor: '#00248b', thAccent: '#10b981', thBg: '#f9f9ff' };
        Object.keys(map).forEach((k) => {
          const inp = document.getElementById(k);
          const lbl = document.getElementById(k + 'Val');
          if (inp) inp.value = map[k];
          if (lbl) lbl.textContent = map[k];
        });
        showToast('Paleta oficial Kuota aplicada. Haz clic en Guardar para publicar.');
      });
      ['thColor', 'thAccent', 'thBg'].forEach((id) => {
        const el = document.getElementById(id);
        if (el) el.addEventListener('input', () => {
          const lbl = document.getElementById(id + 'Val');
          if (lbl) lbl.textContent = el.value;
        });
      });
      const prevDesk = document.getElementById('btnPrevDesk');
      const prevMob = document.getElementById('btnPrevMob');
      if (prevDesk) prevDesk.addEventListener('click', () => { state.previewMode = 'desktop'; render(); });
      if (prevMob) prevMob.addEventListener('click', () => { state.previewMode = 'mobile'; render(); });
      const btnSaveTheme = document.getElementById('btnSaveTheme');
      if (btnSaveTheme) btnSaveTheme.addEventListener('click', async () => {
        btnSaveTheme.disabled = true;
        try {
          await api('/store/me', {
            method: 'PUT',
            body: JSON.stringify({
              announcement_enabled: document.getElementById('thAnnOn').checked,
              announcement_bar: document.getElementById('thAnnText').value.trim(),
              hero_title: document.getElementById('thHeroTitle').value.trim(),
              hero_subtitle: document.getElementById('thHeroSub').value.trim(),
              banner_url: document.getElementById('thBanner').value.trim(),
              theme_color: document.getElementById('thColor').value,
              accent_color: document.getElementById('thAccent').value,
              bg_color: document.getElementById('thBg').value,
              font_family: document.getElementById('thFont').value,
              layout_style: document.getElementById('thLayout').value,
              button_radius: document.getElementById('thRadius').value,
              instagram_url: document.getElementById('thIg').value.trim(),
              tiktok_url: document.getElementById('thTt').value.trim(),
              facebook_url: document.getElementById('thFb').value.trim(),
              footer_text: document.getElementById('thFooter').value.trim(),
              show_whatsapp_fab: document.getElementById('thShowWa').checked,
              show_agent_badge: document.getElementById('thShowAgent').checked
            })
          });
          state.previewBump = Date.now();
          showToast('Diseño web guardado y publicado en vivo');
          await loadStudioData();
        } catch (ex) { showToast(ex.message); btnSaveTheme.disabled = false; }
      });

      // Marketing & SEO
      const btnSaveMk = document.getElementById('btnSaveMarketing');
      if (btnSaveMk) btnSaveMk.addEventListener('click', async () => {
        try {
          await api('/store/me', {
            method: 'PUT',
            body: JSON.stringify({
              seo_title: document.getElementById('mkSeoTitle').value.trim(),
              seo_description: document.getElementById('mkSeoDesc').value.trim(),
              agents_mode: document.getElementById('mkAgentsMode').value,
              agent_max_order_cents: Math.round(Number(document.getElementById('mkMaxOrder').value || 2000) * 100)
            })
          });
          showToast('SEO y configuración de agentes IA guardados');
          await loadStudioData();
        } catch (ex) { showToast(ex.message); }
      });

      // Settings
      const btnSaveSet = document.getElementById('btnSaveSettings');
      if (btnSaveSet) btnSaveSet.addEventListener('click', async () => {
        try {
          await api('/store/me', {
            method: 'PUT',
            body: JSON.stringify({
              title: document.getElementById('stTitle').value.trim(),
              slug: document.getElementById('stSlug').value.trim(),
              tagline: document.getElementById('stTagline').value.trim(),
              logo_url: document.getElementById('stLogo').value.trim(),
              whatsapp_phone: document.getElementById('stWa').value.trim(),
              schedule_text: document.getElementById('stSched').value.trim(),
              return_window_days: Number(document.getElementById('stRetDays').value || 7),
              return_policy_text: document.getElementById('stRetPolicy').value.trim()
            })
          });
          showToast('Configuración guardada');
          await loadStudioData();
        } catch (ex) { showToast(ex.message); }
      });
      const btnPause = document.getElementById('btnPauseStore');
      if (btnPause) btnPause.addEventListener('click', async () => {
        try { await api('/store/me/pause', { method: 'POST' }); showToast('Tienda pausada'); await loadStudioData(); } catch (ex) { showToast(ex.message); }
      });
      const btnPub = document.getElementById('btnPublishStore');
      if (btnPub) btnPub.addEventListener('click', async () => {
        try { await api('/store/me/publish', { method: 'POST' }); showToast('¡Tienda publicada en vivo!'); await loadStudioData(); } catch (ex) { showToast(ex.message); }
      });

      // Centro de Control MCP / OAuth 2.1
      const btnRefMcp = document.getElementById('btnRefreshMcp');
      if (btnRefMcp) btnRefMcp.addEventListener('click', async () => {
        try { state.mcpData = await api('/store/me/mcp-connectors'); render(); showToast('Sesiones MCP actualizadas'); } catch (ex) { showToast(ex.message); }
      });
      document.querySelectorAll('[data-revoke-mcp]').forEach((b) => {
        b.addEventListener('click', async () => {
          const cid = b.getAttribute('data-revoke-mcp');
          const cname = b.getAttribute('data-revoke-name') || 'este agente';
          if (!confirm('¿Revocar acceso de "' + cname + '"? Sus tokens OAuth 2.1 dejarán de funcionar de inmediato.')) return;
          try {
            await api('/store/me/mcp-connectors/' + encodeURIComponent(cid), { method: 'DELETE' });
            showToast('Acceso revocado para ' + cname);
            state.mcpData = await api('/store/me/mcp-connectors');
            render();
          } catch (ex) { showToast(ex.message); }
        });
      });
      const btnCreateMcp = document.getElementById('btnCreateMcpToken');
      if (btnCreateMcp) btnCreateMcp.addEventListener('click', async () => {
        const clientName = (document.getElementById('mcpClientName')?.value || '').trim() || 'Cliente MCP Studio';
        const pin = (document.getElementById('mcpCreatePin')?.value || '').trim();
        if (!/^\\d{6}$/.test(pin)) { showToast('Ingresa tu PIN de 6 dígitos'); return; }
        btnCreateMcp.disabled = true;
        try {
          const created = await api('/store/me/mcp-connectors', {
            method: 'POST',
            body: JSON.stringify({ client_name: clientName, pin })
          });
          state.lastCreatedMcpToken = created;
          state.mcpData = await api('/store/me/mcp-connectors');
          showToast('Llave kmc_ creada. Cópiala ahora.');
          render();
        } catch (ex) { showToast(ex.message); btnCreateMcp.disabled = false; }
      });
      const btnRevokeAll = document.getElementById('btnRevokeAllMcp');
      if (btnRevokeAll) btnRevokeAll.addEventListener('click', async () => {
        const pin = (document.getElementById('mcpRevokeAllPin')?.value || '').trim();
        if (!/^\\d{6}$/.test(pin)) { showToast('Ingresa tu PIN de 6 dígitos'); return; }
        if (!confirm('¿Revocar todos los LLMs conectados a tu tienda?')) return;
        btnRevokeAll.disabled = true;
        try {
          const res = await api('/store/me/mcp-connectors/revoke-all', {
            method: 'POST',
            body: JSON.stringify({ pin })
          });
          state.lastCreatedMcpToken = null;
          state.mcpData = await api('/store/me/mcp-connectors');
          showToast('Se revocaron ' + (res.revoked_count || 0) + ' accesos MCP');
          render();
        } catch (ex) { showToast(ex.message); btnRevokeAll.disabled = false; }
      });

      // Conciliación Bancaria en Tiempo Real
      const btnRunRec = document.getElementById('btnRunReconcile');
      if (btnRunRec) btnRunRec.addEventListener('click', async () => {
        try {
          const r = await api('/merchants/me/reconciliation/run', { method: 'POST', body: '{}' });
          state.recData = await api('/merchants/me/reconciliation/overview');
          showToast('Cruce completado: ' + (r.auto_matched || 0) + ' conciliados');
          render();
        } catch (ex) { showToast(ex.message); }
      });
      const btnImpCsv = document.getElementById('btnImportBankCsv');
      if (btnImpCsv) btnImpCsv.addEventListener('click', async () => {
        const csv = (document.getElementById('recCsvInput')?.value || '').trim();
        const default_bank = document.getElementById('recDefaultBank')?.value || 'BCP';
        if (!csv) { showToast('Pega el texto CSV de tu estado de cuenta'); return; }
        btnImpCsv.disabled = true;
        try {
          const r = await api('/merchants/me/reconciliation/statements/import', {
            method: 'POST',
            body: JSON.stringify({ csv, default_bank })
          });
          state.recData = await api('/merchants/me/reconciliation/overview');
          showToast('Importados ' + (r.imported || 0) + ' abonos · ' + (r.reconciliation?.auto_matched || 0) + ' conciliados');
          render();
        } catch (ex) { showToast(ex.message); btnImpCsv.disabled = false; }
      });
      document.querySelectorAll('[data-approve-vch]').forEach((b) => {
        b.addEventListener('click', async () => {
          const vid = b.getAttribute('data-approve-vch');
          try {
            await api('/merchants/me/reconciliation/vouchers/' + encodeURIComponent(vid) + '/approve', { method: 'POST', body: '{}' });
            state.recData = await api('/merchants/me/reconciliation/overview');
            showToast('Voucher aprobado y conciliado');
            render();
          } catch (ex) { showToast(ex.message); }
        });
      });
      document.querySelectorAll('[data-reject-vch]').forEach((b) => {
        b.addEventListener('click', async () => {
          const vid = b.getAttribute('data-reject-vch');
          try {
            await api('/merchants/me/reconciliation/vouchers/' + encodeURIComponent(vid) + '/reject', { method: 'POST', body: '{}' });
            state.recData = await api('/merchants/me/reconciliation/overview');
            showToast('Voucher rechazado');
            render();
          } catch (ex) { showToast(ex.message); }
        });
      });
    }

    if (getSession()) loadStudioData();
    else render();
  </script>
</body>
</html>`);
});
