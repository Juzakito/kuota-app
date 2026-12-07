// Backoffice operativo interno de Kuota (/ops).
// Sin datos embebidos: exige KUOTA_ADMIN_TOKEN en sesión del navegador para consultar /api/v1/internal/*.
// Seguridad: noindex, nofollow, CSP estricta ('self'), X-Frame-Options: DENY, Referrer-Policy: no-referrer.
import { Router } from 'express';

export const opsPageRouter = Router();

const OPS_HTML = `<!doctype html>
<html lang="es">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width,initial-scale=1" />
  <meta name="robots" content="noindex, nofollow" />
  <link rel="icon" type="image/png" href="/brand/LogoKuota_.png" />
  <link rel="icon" type="image/svg+xml" href="/kuota-icon.svg" />
  <title>Kuota Ops · Backoffice Operativo</title>
  <style>
    :root { --bg:#f5f7ff; --card:#ffffff; --ink:#0b2545; --muted:#4a5f7e; --brand:#1a3bb0; --brand-dark:#00248b; --line:#dce4f7; --ok:#047857; --warn:#b45309; --bad:#b91c1c; }
    * { box-sizing:border-box; }
    body { margin:0; font-family:system-ui,-apple-system,Segoe UI,Roboto,sans-serif; background:var(--bg); color:var(--ink); }
    header { background:linear-gradient(135deg,var(--brand-dark),var(--brand)); color:#fff; padding:16px 24px; display:flex; flex-wrap:wrap; align-items:center; justify-content:space-between; gap:12px; }
    header h1 { margin:0; font-size:18px; font-weight:800; letter-spacing:-0.02em; }
    header .sub { font-size:12px; opacity:0.85; }
    main { max-width:1160px; margin:20px auto; padding:0 16px 48px; }
    .card { background:var(--card); border:1px solid var(--line); border-radius:16px; padding:18px; margin-bottom:16px; box-shadow:0 2px 10px rgba(11,37,69,0.04); }
    .login-box { max-width:440px; margin:48px auto; }
    label { display:block; font-size:12px; font-weight:700; color:var(--muted); margin:10px 0 4px; }
    input, select, textarea { width:100%; padding:10px 12px; border:1px solid #c5cfe8; border-radius:10px; font-size:13px; color:var(--ink); background:#fff; }
    button { border:0; border-radius:10px; padding:9px 14px; font-size:12px; font-weight:700; cursor:pointer; }
    .btn-primary { background:var(--brand); color:#fff; }
    .btn-primary:hover { background:var(--brand-dark); }
    .btn-ghost { background:#eef3ff; color:var(--brand-dark); }
    .btn-ok { background:#d1fae5; color:var(--ok); }
    .btn-bad { background:#fee2e2; color:var(--bad); }
    .row { display:flex; flex-wrap:wrap; gap:10px; align-items:center; }
    .grid { display:grid; grid-template-columns:repeat(auto-fit,minmax(160px,1fr)); gap:10px; margin-top:12px; }
    .kpi { background:#f8faff; border:1px solid var(--line); border-radius:12px; padding:12px; }
    .kpi .k { font-size:11px; color:var(--muted); font-weight:700; text-transform:uppercase; }
    .kpi .v { font-size:22px; font-weight:900; margin-top:4px; }
    .badge { display:inline-block; padding:3px 9px; border-radius:999px; font-size:11px; font-weight:800; }
    .b-ok { background:#d1fae5; color:var(--ok); }
    .b-warn { background:#fef3c7; color:var(--warn); }
    .b-bad { background:#fee2e2; color:var(--bad); }
    .tabs { display:flex; flex-wrap:wrap; gap:8px; margin-bottom:16px; }
    .tabs button { background:#fff; border:1px solid var(--line); color:var(--muted); }
    .tabs button.active { background:var(--brand); color:#fff; border-color:var(--brand); }
    table { width:100%; border-collapse:collapse; font-size:12px; }
    th, td { text-align:left; padding:10px 8px; border-bottom:1px solid #eef2fb; vertical-align:top; }
    th { font-size:11px; text-transform:uppercase; color:var(--muted); }
    .mono { font-family:ui-monospace,SFMono-Regular,Consolas,monospace; }
    .muted { color:var(--muted); font-size:12px; }
    .toast { position:fixed; bottom:20px; right:20px; background:#0b2545; color:#fff; padding:10px 14px; border-radius:12px; font-size:12px; font-weight:700; display:none; z-index:99; max-width:340px; }
    .hidden { display:none !important; }
    .form-grid { display:grid; grid-template-columns:repeat(auto-fit,minmax(170px,1fr)); gap:10px; }
  </style>
</head>
<body>
  <header>
    <div class="row" style="gap:12px">
      <img src="/brand/LogoKuota_.png" alt="Kuota" style="width:36px;height:36px;border-radius:10px;border:1px solid rgba(255,255,255,.22);display:block;flex-shrink:0" />
      <div>
        <h1>Kuota Ops · Backoffice Operativo</h1>
        <div class="sub">Revisiones KYB RUC 20 · Disputas POS · Liquidaciones · Salud operativa · ARCO</div>
      </div>
    </div>
    <div id="hdr-actions" class="row hidden">
      <span id="hdr-actor" class="sub"></span>
      <a href="/cx" class="btn-ghost" style="text-decoration:none;border-radius:10px;padding:9px 14px;font-size:12px;font-weight:700">Kuota CX (Calling)</a>
      <button type="button" class="btn-ghost" id="btn-refresh">Actualizar</button>
      <button type="button" class="btn-bad" id="btn-logout">Cerrar sesión</button>
    </div>
  </header>

  <main>
    <section id="login-view" class="card login-box">
      <img src="/brand/KuotaLogotipo.png" alt="Kuota" style="height:26px;width:auto;display:block;margin-bottom:14px" />
      <h2 style="margin:0 0 6px;font-size:17px;">Acceso restringido de operaciones</h2>
      <p class="muted" style="margin:0 0 12px;">Ingresa tu <strong>KUOTA_ADMIN_TOKEN</strong>. El token solo se guarda en memoria de pestaña (<code>sessionStorage</code>).</p>
      <form id="login-form">
        <label for="inp-actor">Nombre del operador (auditoría HMAC)</label>
        <input id="inp-actor" type="text" placeholder="ej. jose.operaciones" value="ops" required />
        <label for="inp-token">Token de administrador (KUOTA_ADMIN_TOKEN)</label>
        <input id="inp-token" type="password" placeholder="Mínimo 32 caracteres" autocomplete="off" required />
        <div id="login-err" class="muted" style="color:var(--bad);margin-top:8px;font-weight:700;"></div>
        <div style="margin-top:14px;">
          <button type="submit" class="btn-primary" style="width:100%;padding:11px;">Entrar al backoffice</button>
        </div>
      </form>
    </section>

    <section id="app-view" class="hidden">
      <div class="card">
        <div class="row" style="justify-content:space-between;">
          <div class="row">
            <strong>Estado del sistema:</strong>
            <span id="health-badge" class="badge b-ok">Cargando…</span>
            <span id="health-time" class="muted"></span>
          </div>
          <div class="row">
            <button type="button" class="btn-ghost" id="btn-reminders">Despachar recordatorios WA</button>
            <button type="button" class="btn-ghost" id="btn-recon">Correr conciliación</button>
            <button type="button" class="btn-ghost" id="btn-audit">Verificar bitácora HMAC</button>
          </div>
        </div>
        <div id="health-alerts" class="muted" style="margin-top:8px;color:var(--bad);font-weight:700;"></div>
        <div id="kpi-grid" class="grid"></div>
      </div>

      <div class="tabs" id="tabs">
        <button type="button" data-tab="ruc" class="active">RUC 20 pendientes</button>
        <button type="button" data-tab="golive">Go-Live (Dinero Real)</button>
        <button type="button" data-tab="dbstats">Base de datos</button>
        <button type="button" data-tab="errors">Errores 5xx</button>
        <button type="button" data-tab="disputes">Disputas POS</button>
        <button type="button" data-tab="payouts">Liquidaciones (payouts)</button>
        <button type="button" data-tab="complaints">Libro de Reclamaciones</button>
        <button type="button" data-tab="deletions">Eliminaciones ARCO</button>
      </div>

      <div id="panel-ruc" class="card"></div>
      <div id="panel-golive" class="card hidden"></div>
      <div id="panel-dbstats" class="card hidden"></div>
      <div id="panel-errors" class="card hidden"></div>
      <div id="panel-disputes" class="card hidden"></div>
      <div id="panel-payouts" class="card hidden"></div>
      <div id="panel-complaints" class="card hidden"></div>
      <div id="panel-deletions" class="card hidden"></div>
    </section>
  </main>

  <div id="toast" class="toast" role="status"></div>

  <script>
    (function () {
      const TOKEN_KEY = 'kuota.ops.token';
      const ACTOR_KEY = 'kuota.ops.actor';
      let currentTab = 'ruc';

      const $ = (id) => document.getElementById(id);
      const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;' }[c]));
      const soles = (c) => 'S/ ' + (Number(c || 0) / 100).toFixed(2);
      const dt = (iso) => iso ? new Date(iso).toLocaleString('es-PE') : '—';

      let toastTimer = null;
      function notify(msg) {
        const el = $('toast');
        el.textContent = msg;
        el.style.display = 'block';
        clearTimeout(toastTimer);
        toastTimer = setTimeout(() => { el.style.display = 'none'; }, 4000);
      }

      async function api(path, opts) {
        const token = sessionStorage.getItem(TOKEN_KEY) || '';
        const actor = sessionStorage.getItem(ACTOR_KEY) || 'ops';
        const res = await fetch('/api/v1/internal' + path, {
          ...(opts || {}),
          headers: {
            'Content-Type': 'application/json',
            'Authorization': 'Bearer ' + token,
            'X-Admin-Actor': actor,
            ...((opts && opts.headers) || {})
          }
        });
        const data = res.status === 204 ? null : await res.json().catch(() => ({}));
        if (!res.ok) {
          if (res.status === 401 || res.status === 403) logout('Token inválido o sin permisos.');
          throw new Error((data && data.error && data.error.message) || ('HTTP ' + res.status));
        }
        return data;
      }

      function logout(msg) {
        sessionStorage.removeItem(TOKEN_KEY);
        $('app-view').classList.add('hidden');
        $('hdr-actions').classList.add('hidden');
        $('login-view').classList.remove('hidden');
        $('login-err').textContent = msg || '';
      }

      function showApp() {
        $('login-view').classList.add('hidden');
        $('app-view').classList.remove('hidden');
        $('hdr-actions').classList.remove('hidden');
        $('hdr-actor').textContent = 'Operador: ' + (sessionStorage.getItem(ACTOR_KEY) || 'ops');
      }

      async function loadHealth() {
        const h = await api('/ops/health?notify=0');
        const b = $('health-badge');
        b.textContent = h.status;
        b.className = 'badge ' + (h.status === 'HEALTHY' ? 'b-ok' : 'b-bad');
        $('health-time').textContent = 'Actualizado ' + dt(h.checked_at);
        $('health-alerts').textContent = (h.alerts && h.alerts.length) ? 'Alertas: ' + h.alerts.join(' · ') : '';
        const m = h.metrics || {};
        const items = [
          ['RUC 20 pendientes', m.pending_ruc_reviews ?? 0],
          ['Disputas abiertas', m.open_disputes ?? 0],
          ['Parseo Validador 24h', (m.listener_parse_rate_pct ?? 100) + '%'],
          ['Abonos rechazados 24h', m.rejected_payouts_24h ?? 0],
          ['Webhooks rechazados 24h', m.rejected_webhooks_24h ?? 0],
          ['Agente por conciliar', m.agent_pending_reconciliations ?? 0]
        ];
        $('kpi-grid').innerHTML = items.map(([k, v]) => '<div class="kpi"><div class="k">' + esc(k) + '</div><div class="v">' + esc(v) + '</div></div>').join('');
      }

      async function loadRuc() {
        const r = await api('/ruc-reviews');
        const rows = r.data || [];
        if (!rows.length) {
          $('panel-ruc').innerHTML = '<h3 style="margin-top:0;">Revisiones RUC 20 (KYB)</h3><p class="muted">No hay comercios esperando revisión manual de RUC.</p>';
          return;
        }
        $('panel-ruc').innerHTML = '<h3 style="margin-top:0;">Revisiones RUC 20 pendientes (' + rows.length + ')</h3><table><thead><tr><th>Comercio</th><th>RUC</th><th>Titular / Rep. Legal</th><th>Solicitado</th><th>Acción</th></tr></thead><tbody>' +
          rows.map((x) => '<tr><td><strong>' + esc(x.business_name) + '</strong><div class="muted mono">' + esc(x.id) + '</div></td><td class="mono"><strong>' + esc(x.ruc) + '</strong></td><td>' + esc(x.full_name) + '<div class="muted">DNI: ' + esc(x.dni) + (x.legal_rep_dni ? ' · Rep: ' + esc(x.legal_rep_dni) : '') + '</div></td><td>' + esc(dt(x.ruc_review_at)) + '</td><td class="row"><button type="button" class="btn-ok" data-ruc-act="approve" data-id="' + esc(x.id) + '">Aprobar</button><button type="button" class="btn-bad" data-ruc-act="reject" data-id="' + esc(x.id) + '">Rechazar</button></td></tr>').join('') +
          '</tbody></table>';
      }

      async function loadGoLive() {
        const g = await api('/golive-readiness');
        const rows = g.checks || [];
        const badgeCls = g.ready_for_live ? 'b-ok' : 'b-warn';
        const badgeTxt = g.ready_for_live ? 'LISTO PARA DINERO REAL' : (g.mode || 'PENDIENTE') + ' (' + g.required_passed + '/' + g.required_total + ' obligatorios)';
        $('panel-golive').innerHTML =
          '<div class="row" style="justify-content:space-between;margin-bottom:12px;">' +
            '<div><h3 style="margin:0;">Pase a Dinero Real (Go-Live Readiness)</h3><div class="muted">Puntaje total: ' + esc(g.score_pct) + '% (' + esc(g.passed) + '/' + esc(g.total) + ' controles) · Sin exponer secretos</div></div>' +
            '<span class="badge ' + badgeCls + '">' + esc(badgeTxt) + '</span>' +
          '</div>' +
          '<table><thead><tr><th>Control</th><th>Prioridad</th><th>Estado</th><th>Detalle / Acción</th></tr></thead><tbody>' +
          rows.map((c) =>
            '<tr><td><strong>' + esc(c.label) + '</strong><div class="muted mono">' + esc(c.id) + '</div></td>' +
            '<td><span class="badge ' + (c.required ? 'b-warn' : 'b-ok') + '">' + (c.required ? 'Obligatorio' : 'Recomendado') + '</span></td>' +
            '<td><span class="badge ' + (c.ok ? 'b-ok' : (c.required ? 'b-bad' : 'b-warn')) + '">' + (c.ok ? 'OK' : 'Pendiente') + '</span></td>' +
            '<td>' + esc(c.detail) + '</td></tr>'
          ).join('') +
          '</tbody></table>';
      }

      async function loadDbStats() {
        const s = await api('/ops/db-stats');
        const conns = s.connections || { active: 0, total: 0 };
        const slow = s.slow_queries || [];
        const tables = s.top_tables || [];
        $('panel-dbstats').innerHTML =
          '<div class="row" style="justify-content:space-between;margin-bottom:12px;">' +
            '<div><h3 style="margin:0;">Observabilidad PostgreSQL</h3><div class="muted">pg_stat_statements, peso por tabla y conexiones</div></div>' +
            '<span class="badge ' + (s.pg_stat_statements_enabled ? 'b-ok' : 'b-warn') + '">' + (s.pg_stat_statements_enabled ? 'pg_stat_statements ACTIVO' : 'pg_stat_statements N/D') + '</span>' +
          '</div>' +
          '<div class="grid" style="margin-bottom:16px;">' +
            '<div class="kpi"><div class="k">Tamaño BD</div><div class="v">' + esc(s.db_size_pretty || 'N/D') + '</div></div>' +
            '<div class="kpi"><div class="k">Conexiones activas</div><div class="v">' + esc(conns.active) + ' / ' + esc(conns.total) + '</div></div>' +
            '<div class="kpi"><div class="k">Tablas monitoreadas</div><div class="v">' + esc(tables.length) + '</div></div>' +
          '</div>' +
          '<h4>Top consultas por tiempo medio (pg_stat_statements)</h4>' +
          (slow.length ? '<table><thead><tr><th>Consulta</th><th>Media (ms)</th><th>Llamadas</th><th>Total (ms)</th></tr></thead><tbody>' +
            slow.map((q) => '<tr><td class="mono" style="font-size:11px;">' + esc(q.query_sample) + '</td><td><strong>' + esc(q.mean_ms) + '</strong></td><td>' + esc(q.calls) + '</td><td>' + esc(q.total_ms) + '</td></tr>').join('') +
            '</tbody></table>' : '<p class="muted">Sin estadísticas de consultas aún.</p>') +
          '<h4 style="margin-top:16px;">Top tablas por peso en disco</h4>' +
          (tables.length ? '<table><thead><tr><th>Tabla</th><th>Filas est.</th><th>Peso total</th></tr></thead><tbody>' +
            tables.map((t) => '<tr><td class="mono"><strong>' + esc(t.table_name) + '</strong></td><td>' + esc(t.rows_est) + '</td><td>' + esc(t.size_pretty) + '</td></tr>').join('') +
            '</tbody></table>' : '<p class="muted">Sin estadísticas de tablas.</p>');
      }

      async function loadErrors() {
        const s = await api('/ops/errors');
        const statusCls = s.status === 'OK' ? 'b-ok' : s.status === 'SPIKE' ? 'b-bad' : 'b-warn';
        const statusTxt = s.status === 'OK' ? 'SIN ERRORES 5xx' : s.status === 'SPIKE' ? 'PICO DE ERRORES' : 'ERRORES AISLADOS';
        const top = (s.top_routes_7d && s.top_routes_7d.length) ? s.top_routes_7d : (s.top_routes_24h || []);
        const recentRows = s.recent || [];
        $('panel-errors').innerHTML =
          '<div class="row" style="justify-content:space-between;margin-bottom:12px;">' +
            '<div><h3 style="margin:0;">Errores 5xx del servidor</h3><div class="muted">Sin datos personales · ruta normalizada + X-Request-Id para buscar en logs de Railway · ' + (s.persistent ? 'historial persistente (30 días)' : 'solo memoria desde ' + esc(dt(s.since))) + '</div></div>' +
            '<span class="badge ' + statusCls + '">' + esc(statusTxt) + '</span>' +
          '</div>' +
          '<div class="grid" style="margin-bottom:16px;">' +
            '<div class="kpi"><div class="k">Últimos 5 min</div><div class="v">' + esc(s.window_5min) + ' / ' + esc(s.threshold_5min) + '</div></div>' +
            '<div class="kpi"><div class="k">Últimas 24 h</div><div class="v">' + esc(s.last_24h) + '</div></div>' +
            '<div class="kpi"><div class="k">Últimos 7 días</div><div class="v">' + esc(s.last_7d ?? '—') + '</div></div>' +
            '<div class="kpi"><div class="k">Alertas enviadas</div><div class="v">' + esc(s.alerts_sent) + '</div></div>' +
          '</div>' +
          '<h4>Rutas más afectadas (' + ((s.top_routes_7d && s.top_routes_7d.length) ? '7 días' : '24 h') + ')</h4>' +
          (top.length ? '<table><thead><tr><th>Ruta</th><th>Errores</th></tr></thead><tbody>' +
            top.map((r) => '<tr><td class="mono">' + esc(r.route) + '</td><td><strong>' + esc(r.count) + '</strong></td></tr>').join('') +
            '</tbody></table>' : '<p class="muted">Sin errores 5xx en las últimas 24 horas.</p>') +
          '<h4 style="margin-top:16px;">Últimos eventos</h4>' +
          (recentRows.length ? '<table><thead><tr><th>Hora</th><th>Ruta</th><th>Estado</th><th>X-Request-Id</th></tr></thead><tbody>' +
            recentRows.map((e) => '<tr><td>' + esc(dt(e.at)) + '</td><td class="mono">' + esc(e.method + ' ' + e.route) + '</td><td><span class="badge b-bad">' + esc(e.status) + '</span></td><td class="mono" style="font-size:11px;">' + esc(e.request_id || '—') + '</td></tr>').join('') +
            '</tbody></table>' : '<p class="muted">Sin eventos registrados desde el último reinicio.</p>');
      }

      async function loadDisputes() {
        const r = await api('/disputes');
        const rows = r.data || [];
        if (!rows.length) {
          $('panel-disputes').innerHTML = '<h3 style="margin-top:0;">Disputas Kuota POS</h3><p class="muted">No hay disputas registradas.</p>';
          return;
        }
        $('panel-disputes').innerHTML = '<h3 style="margin-top:0;">Disputas Kuota POS (' + rows.length + ')</h3><table><thead><tr><th>Comercio / Link</th><th>Motivo y evidencia</th><th>Estado</th><th>Vence</th><th>Acción</th></tr></thead><tbody>' +
          rows.map((d) => {
            const open = d.status === 'OPEN' || d.status === 'EVIDENCE_SUBMITTED';
            const cls = open ? 'b-warn' : d.status === 'RESOLVED_MERCHANT' ? 'b-ok' : 'b-bad';
            return '<tr><td><strong>' + esc(d.business_name || d.merchant_id) + '</strong><div class="muted mono">' + esc(d.link_id) + '</div></td><td><div>' + esc(d.reason) + '</div><div class="muted">' + esc(d.evidence_note || 'Sin evidencia') + '</div></td><td><span class="badge ' + cls + '">' + esc(d.status) + '</span></td><td>' + esc(dt(d.response_due_at || d.created_at)) + '</td><td>' +
              (open ? '<div class="row"><button type="button" class="btn-ok" data-disp-act="RESOLVED_MERCHANT" data-id="' + esc(d.id) + '">Favor comercio</button><button type="button" class="btn-bad" data-disp-act="RESOLVED_BUYER" data-id="' + esc(d.id) + '">Favor cliente</button></div>' : '<span class="muted">Cerrada</span>') +
              '</td></tr>';
          }).join('') + '</tbody></table>';
      }

      async function loadPayouts() {
        const r = await api('/payout-events');
        const rows = r.data || [];
        $('panel-payouts').innerHTML =
          '<h3 style="margin-top:0;">Registrar evento de liquidación bancaria</h3>' +
          '<form id="payout-form" class="form-grid" style="margin-bottom:16px;">' +
            '<div><label>Merchant ID</label><input name="merchant_id" required placeholder="mer_..." /></div>' +
            '<div><label>Sale ID (opcional)</label><input name="sale_id" placeholder="sale_..." /></div>' +
            '<div><label>Monto (S/)</label><input name="amount_soles" type="number" step="0.01" min="0.01" required placeholder="100.00" /></div>' +
            '<div><label>Estado</label><select name="status"><option value="SETTLED">SETTLED (Abonado)</option><option value="REJECTED">REJECTED (Rechazado)</option><option value="RETURNED">RETURNED (Devuelto)</option><option value="SCHEDULED">SCHEDULED</option></select></div>' +
            '<div><label>Motivo (si rechazo/devolución)</label><input name="reason" placeholder="Cuenta bloqueada / CCI inválido" /></div>' +
            '<div style="display:flex;align-items:flex-end;"><button type="submit" class="btn-primary" style="width:100%;">Registrar evento</button></div>' +
          '</form>' +
          '<h3>Últimos eventos de liquidación (' + rows.length + ')</h3>' +
          (rows.length ? '<table><thead><tr><th>Fecha</th><th>Comercio</th><th>Monto</th><th>Estado</th><th>Motivo</th></tr></thead><tbody>' +
            rows.map((p) => '<tr><td>' + esc(dt(p.occurred_at)) + '</td><td><strong>' + esc(p.business_name || p.merchant_id) + '</strong><div class="muted mono">' + esc(p.sale_id || p.id) + '</div></td><td class="mono"><strong>' + esc(soles(p.amount_cents)) + '</strong></td><td><span class="badge ' + (p.status === 'SETTLED' ? 'b-ok' : p.status === 'SCHEDULED' ? 'b-warn' : 'b-bad') + '">' + esc(p.status) + '</span></td><td>' + esc(p.reason || '—') + '</td></tr>').join('') +
          '</tbody></table>' : '<p class="muted">Sin eventos registrados.</p>');
      }

      async function loadComplaints() {
        const r = await api('/complaints');
        const rows = r.data || [];
        if (!rows.length) {
          $('panel-complaints').innerHTML = '<h3 style="margin-top:0;">Libro de Reclamaciones</h3><p class="muted">No hay reclamos registrados.</p>';
          return;
        }
        $('panel-complaints').innerHTML = '<h3 style="margin-top:0;">Libro de Reclamaciones (' + rows.length + ')</h3><table><thead><tr><th>Código</th><th>Consumidor</th><th>Detalle</th><th>Estado</th><th>Acción</th></tr></thead><tbody>' +
          rows.map((c) => '<tr><td class="mono"><strong>' + esc(c.code) + '</strong></td><td>' + esc(c.full_name) + '<div class="muted">' + esc(c.email) + '</div></td><td>' + esc(c.description || c.detail || '—') + '</td><td><span class="badge ' + (c.status === 'RESPONDED' ? 'b-ok' : 'b-warn') + '">' + esc(c.status) + '</span></td><td>' +
            (c.status === 'RECEIVED' ? '<button type="button" class="btn-primary" data-comp-code="' + esc(c.code) + '">Responder</button>' : '<span class="muted">Respondido</span>') +
          '</td></tr>').join('') + '</tbody></table>';
      }

      async function loadDeletions() {
        const r = await api('/deletions');
        const rows = r.data || [];
        if (!rows.length) {
          $('panel-deletions').innerHTML = '<h3 style="margin-top:0;">Solicitudes ARCO · Ley 29733</h3><p class="muted">Sin solicitudes de eliminación registradas.</p>';
          return;
        }
        $('panel-deletions').innerHTML = '<h3 style="margin-top:0;">Solicitudes ARCO · Ley 29733 (' + rows.length + ')</h3><table><thead><tr><th>Fecha</th><th>Actor</th><th>ID</th><th>Motivo</th><th>Estado</th></tr></thead><tbody>' +
          rows.map((x) => '<tr><td>' + esc(dt(x.requested_at)) + '</td><td>' + esc(x.actor_type) + '</td><td class="mono">' + esc(x.actor_id) + '</td><td>' + esc(x.reason || '—') + '</td><td><span class="badge b-warn">' + esc(x.status) + '</span></td></tr>').join('') +
          '</tbody></table>';
      }

      async function refreshAll() {
        try {
          await loadHealth();
          if (currentTab === 'ruc') await loadRuc();
          else if (currentTab === 'golive') await loadGoLive();
          else if (currentTab === 'dbstats') await loadDbStats();
          else if (currentTab === 'errors') await loadErrors();
          else if (currentTab === 'disputes') await loadDisputes();
          else if (currentTab === 'payouts') await loadPayouts();
          else if (currentTab === 'complaints') await loadComplaints();
          else if (currentTab === 'deletions') await loadDeletions();
        } catch (e) {
          notify('Error: ' + e.message);
        }
      }

      $('login-form').addEventListener('submit', async (e) => {
        e.preventDefault();
        $('login-err').textContent = '';
        sessionStorage.setItem(TOKEN_KEY, $('inp-token').value.trim());
        sessionStorage.setItem(ACTOR_KEY, $('inp-actor').value.trim() || 'ops');
        try {
          await loadHealth();
          $('inp-token').value = '';
          showApp();
          await refreshAll();
        } catch (err) {
          logout(err.message);
        }
      });

      $('btn-logout').addEventListener('click', () => logout('Sesión cerrada.'));
      $('btn-refresh').addEventListener('click', () => refreshAll());
      $('btn-reminders').addEventListener('click', async () => {
        try {
          const r = await api('/reminders/dispatch', { method: 'POST', body: '{}' });
          notify('Recordatorios procesados: ' + (r.processed ?? 0));
        } catch (e) { notify(e.message); }
      });
      $('btn-recon').addEventListener('click', async () => {
        try {
          const r = await api('/reconciliation/scheduled', { method: 'POST', body: '{}' });
          notify('Conciliación ejecutada (' + (r.status || 'OK') + ')');
        } catch (e) { notify(e.message); }
      });
      $('btn-audit').addEventListener('click', async () => {
        try {
          const r = await api('/audit/verify');
          notify((r.ok ?? r.valid) ? 'Bitácora HMAC íntegra (' + (r.count ?? r.checked ?? 0) + ' registros)' : 'ALERTA: cadena HMAC rota');
        } catch (e) { notify(e.message); }
      });

      $('tabs').addEventListener('click', (e) => {
        const btn = e.target.closest('button[data-tab]');
        if (!btn) return;
        currentTab = btn.dataset.tab;
        Array.from($('tabs').querySelectorAll('button')).forEach((b) => b.classList.toggle('active', b === btn));
        ['ruc', 'golive', 'dbstats', 'errors', 'disputes', 'payouts', 'complaints', 'deletions'].forEach((t) => {
          $('panel-' + t).classList.toggle('hidden', t !== currentTab);
        });
        refreshAll();
      });

      document.body.addEventListener('click', async (e) => {
        const rucBtn = e.target.closest('button[data-ruc-act]');
        if (rucBtn) {
          const act = rucBtn.dataset.rucAct;
          const id = rucBtn.dataset.id;
          if (!confirm('¿Confirmas ' + (act === 'approve' ? 'APROBAR' : 'RECHAZAR') + ' el RUC de ' + id + '?')) return;
          try {
            await api('/ruc-reviews/' + encodeURIComponent(id) + '/' + act, { method: 'POST', body: '{}' });
            notify('Revisión RUC actualizada (' + act + ').');
            refreshAll();
          } catch (err) { notify(err.message); }
          return;
        }
        const dispBtn = e.target.closest('button[data-disp-act]');
        if (dispBtn) {
          const st = dispBtn.dataset.dispAct;
          const id = dispBtn.dataset.id;
          const note = prompt('Nota de resolución (opcional):') || '';
          try {
            await api('/disputes/' + encodeURIComponent(id) + '/resolve', { method: 'POST', body: JSON.stringify({ status: st, note }) });
            notify('Disputa resuelta (' + st + ').');
            refreshAll();
          } catch (err) { notify(err.message); }
          return;
        }
        const compBtn = e.target.closest('button[data-comp-code]');
        if (compBtn) {
          const code = compBtn.dataset.compCode;
          const response = prompt('Respuesta formal para el reclamo ' + code + ':');
          if (!response || response.trim().length < 5) return;
          try {
            await api('/complaints/' + encodeURIComponent(code) + '/respond', { method: 'POST', body: JSON.stringify({ response: response.trim() }) });
            notify('Reclamo ' + code + ' respondido.');
            refreshAll();
          } catch (err) { notify(err.message); }
        }
      });

      document.body.addEventListener('submit', async (e) => {
        if (e.target && e.target.id === 'payout-form') {
          e.preventDefault();
          const fd = new FormData(e.target);
          try {
            await api('/payout-events', {
              method: 'POST',
              body: JSON.stringify({
                merchant_id: String(fd.get('merchant_id') || '').trim(),
                sale_id: String(fd.get('sale_id') || '').trim() || undefined,
                amount_cents: Math.round(Number(fd.get('amount_soles') || 0) * 100),
                status: String(fd.get('status') || 'SETTLED'),
                reason: String(fd.get('reason') || '').trim() || undefined
              })
            });
            notify('Evento de liquidación registrado.');
            refreshAll();
          } catch (err) { notify(err.message); }
        }
      });

      if (sessionStorage.getItem(TOKEN_KEY)) {
        showApp();
        refreshAll();
      }
    })();
  </script>
</body>
</html>`;

opsPageRouter.get('/', (_req, res) => {
  res.setHeader('Content-Type', 'text/html; charset=utf-8');
  res.setHeader('X-Robots-Tag', 'noindex, nofollow');
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('Referrer-Policy', 'no-referrer');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader(
    'Content-Security-Policy',
    "default-src 'none'; img-src 'self' data:; style-src 'unsafe-inline'; script-src 'unsafe-inline'; connect-src 'self'; frame-ancestors 'none'"
  );
  res.send(OPS_HTML);
});
