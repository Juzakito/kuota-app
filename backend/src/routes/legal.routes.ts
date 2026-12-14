// Páginas legales públicas (Privacidad, Términos) y Libro de Reclamaciones virtual.
//   GET  /legal/privacidad   GET /legal/terminos   GET /reclamaciones
//   POST /api/v1/complaints  (registra el reclamo o queja y devuelve el número de hoja)
// Datos de la empresa (razón social, RUC, domicilio, correo) salen de variables de entorno:
// KUOTA_COMPANY_NAME, KUOTA_COMPANY_RUC, KUOTA_COMPANY_ADDRESS, KUOTA_CONTACT_EMAIL.
import { Router, type Request, type Response } from 'express';
import { randomInt } from 'node:crypto';
import { db } from '../db/database.js';
import { randomId } from '../security/crypto.js';
import { rateLimit } from '../security/guards.js';
import { fail } from '../security/http.js';
import { notifyComplaintCreated } from '../services/complaints.js';

export const legalRouter = Router();

const company = () => ({
  name: process.env.KUOTA_COMPANY_NAME || 'Kuota',
  ruc: process.env.KUOTA_COMPANY_RUC || '',
  address: process.env.KUOTA_COMPANY_ADDRESS || '',
  email: process.env.KUOTA_CONTACT_EMAIL || ''
});

const esc = (s: unknown) =>
  String(s ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');

const STYLE = `
:root{--brand:#1A3BB0;--ink:#0B2545;--mut:#4A5F7E;--line:#AFC5F6;--bg:#E6EDFD;--surface:#FFFEFF}
*{box-sizing:border-box}
body{margin:0;font-family:'Inter',system-ui,-apple-system,sans-serif;color:var(--ink);background:var(--bg);line-height:1.6;-webkit-font-smoothing:antialiased}
header{background:var(--brand);color:#FFFEFF;padding:26px 20px 32px}
header .brand{display:flex;align-items:center;gap:10px;font-family:'Plus Jakarta Sans',sans-serif;font-weight:700;font-size:19px;letter-spacing:-.02em}
header .brand img{width:32px;height:32px;border-radius:999px;display:block;border:1px solid rgba(255,254,255,.24)}
header h1{font-family:'Plus Jakarta Sans',sans-serif;font-size:24px;font-weight:700;letter-spacing:-.02em;margin:14px 0 4px}
header p{margin:0;color:#E6EDFD;font-size:13.5px}
main{max-width:760px;margin:-16px auto 40px;background:var(--surface);border:1px solid rgba(175,197,246,.65);border-radius:24px;padding:24px 22px 30px;box-shadow:0 4px 16px rgba(11,37,69,.06)}
h2{font-family:'Plus Jakarta Sans',sans-serif;font-size:16px;font-weight:700;color:var(--ink);margin:22px 0 6px}
p,li{font-size:14.5px;color:var(--mut)}
ul{padding-left:20px}
a{color:var(--brand);font-weight:500}
.note{background:var(--bg);border:1px solid rgba(175,197,246,.7);border-radius:16px;padding:12px 14px;font-size:13px;color:var(--ink)}
label{display:block;font-family:'Plus Jakarta Sans',sans-serif;font-size:13px;font-weight:600;color:var(--ink);margin:14px 0 5px}
input,select,textarea{width:100%;font:inherit;font-size:15px;padding:12px 14px;border:1px solid var(--line);border-radius:16px;background:var(--surface);color:var(--ink)}
input:focus,select:focus,textarea:focus{outline:none;border-color:var(--brand);box-shadow:0 0 0 3px rgba(26,59,176,.14)}
textarea{min-height:110px;resize:vertical}
.row{display:grid;grid-template-columns:1fr 1fr;gap:12px}
@media(max-width:520px){.row{grid-template-columns:1fr}}
button{margin-top:20px;width:100%;border:0;border-radius:999px;padding:15px;font-family:'Plus Jakarta Sans',sans-serif;font-weight:600;font-size:15.5px;color:#FFFEFF;background:var(--brand);cursor:pointer}
button:hover{background:var(--ink)}
button:disabled{opacity:.6;cursor:progress}
.err{display:none;margin-top:14px;background:#fef3f2;border:1px solid #fecdca;color:#b42318;border-radius:16px;padding:10px 12px;font-size:13.5px}
.ok{text-align:center;padding:10px 0}
.ok .code{display:inline-block;margin:10px 0;font-family:'Plus Jakarta Sans',sans-serif;font-size:22px;font-weight:700;letter-spacing:1px;background:var(--bg);color:var(--brand);border-radius:16px;padding:8px 18px}
footer{text-align:center;font-size:12px;color:var(--mut);padding:0 20px 30px}
`;

function page(title: string, subtitle: string, body: string, extraScript = ''): string {
  return `<!DOCTYPE html><html lang="es"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="theme-color" content="#E6EDFD"><link rel="icon" type="image/png" href="/brand/LogoKuota_.png"><link rel="icon" type="image/svg+xml" href="/kuota-icon.svg"><link rel="stylesheet" href="/fonts/kuota-fonts.css"><title>${esc(title)} · Kuota</title><style>${STYLE}</style></head><body>
<header><div class="brand"><img src="/brand/LogoKuota_.png" alt="Kuota"><span>Kuota</span></div><h1>${esc(title)}</h1><p>${esc(subtitle)}</p></header>
<main>${body}</main>
<footer>© ${new Date().getFullYear()} Kuota · <a href="/legal/privacidad">Privacidad</a> · <a href="/legal/terminos">Términos</a> · <a href="/legal/eliminar-cuenta">Eliminar cuenta</a> · <a href="/reclamaciones">Libro de Reclamaciones</a></footer>
${extraScript ? `<script>${extraScript}</script>` : ''}</body></html>`;
}

function send(res: Response, html: string) {
  res.removeHeader('Content-Security-Policy');
  res.setHeader('Content-Security-Policy', "default-src 'self'; font-src 'self'; script-src 'unsafe-inline'; style-src 'self' 'unsafe-inline'; connect-src 'self'; img-src 'self' data:; frame-ancestors 'none'");
  res.setHeader('Cache-Control', 'public, max-age=300');
  res.type('html').send(html);
}

function contactLine(): string {
  const c = company();
  const parts = [c.email ? `correo <a href="mailto:${esc(c.email)}">${esc(c.email)}</a>` : '', 'el <a href="/reclamaciones">Libro de Reclamaciones virtual</a>'].filter(Boolean);
  return parts.join(' o por ');
}

// ----------------------------------------------------------------------------- Privacidad
legalRouter.get('/legal/privacidad', (_req: Request, res: Response) => {
  const c = company();
  const statusNote = c.ruc
    ? ''
    : ' (sociedad S.A.C. en proceso de constitución y trámite de RUC en Perú; los datos registrales y fiscales definitivos se publicarán aquí al concluir su inscripción)';
  const who = `${esc(c.name)}${c.ruc ? ` (RUC ${esc(c.ruc)})` : ''}${c.address ? `, con domicilio en ${esc(c.address)}` : ''}${statusNote}`;
  send(
    res,
    page(
      'Política de Privacidad',
      'Tratamiento de datos personales · Ley 29733 y su Reglamento (DS 016-2024-JUS) · Versión 2026.2',
      `<p>${who}, es responsable del tratamiento de los datos personales que recoge a través de la app móvil Kuota, Kuota Studio y <b>kuota.pro</b>. <b>Aviso de fase piloto:</b> los cobros con tarjeta operan actualmente en modo pruebas/sandbox (<code>KUOTA_SANDBOX=1</code>) sin movimiento de dinero real.</p>
<h2>1. Datos que tratamos</h2>
<ul>
<li><b>Identificación:</b> nombres, DNI, RUC, fecha y datos de verificación de identidad.</li>
<li><b>Contacto:</b> número de celular, correo electrónico y, si lo autorizas, ubicación del negocio.</li>
<li><b>Verificación (KYC):</b> imagen del documento, selfie y prueba de vida, procesados por un proveedor de verificación de identidad.</li>
<li><b>Financieros y comerciales:</b> ventas, cobros, cuentas de abono (CCI), línea de crédito, cuotas, historial de pagos y score.</li>
<li><b>Notificaciones de abono (Validador Yape y Plin):</b> si otorgas el permiso de acceso a notificaciones en Android, Kuota filtra exclusivamente notificaciones de la lista blanca de apps financieras peruanas (Yape, Plin/Interbank, BCP, BBVA, Scotiabank, Lukita) para extraer monto, pagador y operación. <b>Nunca leemos mensajes privados, SMS personales ni chats de otras aplicaciones.</b></li>
<li><b>Técnicos y de seguridad:</b> identificador y tipo de dispositivo, dirección IP, registros de acceso y de operaciones.</li>
</ul>
<h2>2. Para qué los usamos (finalidades)</h2>
<ul>
<li>Crear y administrar tu cuenta, verificar tu identidad y prevenir fraude y lavado de activos.</li>
<li>Evaluar y otorgar tu línea de crédito, calcular tu score y gestionar cobranzas.</li>
<li>Emitir links y QR de cobro, procesar pagos y conciliar abonos.</li>
<li>Cumplir obligaciones legales y atender requerimientos de autoridades.</li>
<li>Atender consultas, reclamos y brindar soporte.</li>
</ul>
<p>El uso de tus datos para <b>ofertas comerciales o publicidad</b> requiere tu consentimiento separado y puedes retirarlo en cualquier momento.</p>
<h2>3. Base legal y consentimiento</h2>
<p>Tratamos tus datos con tu <b>consentimiento libre, previo, expreso, informado e inequívoco</b> al registrarte, y sin necesidad de este cuando es indispensable para ejecutar la relación contractual o cumplir una obligación legal.</p>
<h2>4. Destinatarios y encargados</h2>
<p>Para prestar el servicio compartimos únicamente los datos necesarios con proveedores que actúan como <b>encargados de tratamiento</b>: <b>Vercel Inc.</b> (infraestructura web/API), <b>Supabase Inc.</b> (base de datos PostgreSQL), <b>360 Pay</b> (infraestructura de cobros y liquidación) y <b>Didit</b> (verificación de identidad KYC). Todos están sujetos a confidencialidad y medidas de seguridad equivalentes. Podemos entregar información a autoridades competentes cuando la ley lo exija.</p>
<h2>5. Transferencias internacionales</h2>
<p>Proveedores tecnológicos como Vercel Inc., Supabase Inc. y Didit alojan o tratan datos fuera del Perú (EE. UU. / UE) bajo garantías contractuales y medidas de seguridad conformes a la Ley 29733 y el DS 016-2024-JUS.</p>
<h2>6. Plazo de conservación</h2>
<p>Conservamos tus datos mientras mantengas una relación con Kuota y, después, por los plazos exigidos por la normativa financiera, tributaria y de medios de pago (hasta 5 años para registros de operaciones). Luego se eliminan o anonimizan.</p>
<h2>7. Seguridad e incidentes (48 horas)</h2>
<p>Aplicamos medidas técnicas y organizativas: PIN almacenado con hash robusto (scrypt + pepper), sesiones cortas ligadas al dispositivo, cifrado en tránsito (TLS), control de acceso por privilegio mínimo y bitácora inmutable de operaciones. Ante un incidente que afecte tus datos personales, notificaremos a la Autoridad Nacional de Protección de Datos Personales (ANPD) y al Centro Nacional de Seguridad Digital en un plazo máximo de <b>48 horas</b> conforme al DS 016-2024-JUS.</p>
<h2>8. Tus derechos (ARCO, portabilidad y eliminación de cuenta)</h2>
<p>Puedes ejercer en cualquier momento tus derechos de <b>acceso, rectificación, cancelación, oposición</b> y <b>portabilidad</b>, revocar tu consentimiento o solicitar la eliminación de tu cuenta en <a href="/legal/eliminar-cuenta">/legal/eliminar-cuenta</a> o por ${contactLine()}; responderemos dentro del plazo legal. Si consideras que no se atendió tu solicitud, puedes acudir a la Autoridad Nacional de Protección de Datos Personales (Ministerio de Justicia y Derechos Humanos).</p>
<h2>9. Decisiones automatizadas</h2>
<p>El score comercial y cualquier evaluación crediticia futura se apoyan en procesos automatizados. Puedes solicitar revisión humana de una decisión que te afecte.</p>
<h2>10. Cambios</h2>
<p>Si actualizamos esta política te lo comunicaremos en la app y en <b>kuota.pro/privacidad</b>. Versión vigente: <b>2026.2</b>.</p>`
    )
  );
});

// ------------------------------------------------------------------------------ Términos
legalRouter.get('/legal/terminos', (_req: Request, res: Response) => {
  const c = company();
  const entityNote = c.ruc ? ` (RUC ${esc(c.ruc)})` : ' (sociedad S.A.C. en proceso de constitución en Perú)';
  send(
    res,
    page(
      'Términos y Condiciones',
      'Servicio Kuota · Versión 2026.2',
      `<p>Estos términos regulan el uso de la app, Kuota Studio y los servicios de ${esc(c.name)}${entityNote}. <b>Aviso de fase piloto:</b> los cobros con tarjeta vía 360 Pay operan actualmente en modo pruebas/sandbox (<code>KUOTA_SANDBOX=1</code>) sin movimiento de dinero real hasta completar el alta societaria y contractual. Al registrarte aceptas estas condiciones y la <a href="/legal/privacidad">Política de Privacidad</a>.</p>
<h2>1. El servicio</h2>
<p>Kuota ofrece a comercios y proveedores herramientas tecnológicas para registrar ventas, validar notificaciones de abonos Yape/Plin en Android, emitir boletas y generar <b>links y QR de cobro</b> sobre riel 360 Pay (sin captación de depósitos del público ni custodia de saldos). El módulo de financiamiento comercial <b>aKuotas!</b> se encuentra en <b>Fase 2 (pre-lanzamiento)</b> y no otorga créditos reales hasta completar la constitución societaria, el Registro previo UIF-Perú (Res. SBS 650-2024), SPLAFT y Hoja Resumen TCEA.</p>
<h2>2. Tu cuenta y tu PIN</h2>
<ul>
<li>Debes ser mayor de edad y brindar información veraz. Podemos pedirte verificar tu identidad.</li>
<li>Tu <b>PIN de 6 dígitos es personal e intransferible</b>. Kuota nunca te lo pedirá por llamada, WhatsApp ni mensaje.</li>
<li>Eres responsable de las operaciones autorizadas con tu PIN. Si sospechas un uso no autorizado, cambia tu PIN, desvincula el dispositivo y escríbenos de inmediato.</li>
</ul>
<h2>3. Tarifas, cobros y liquidación</h2>
<p>Planes vigentes: <b>Freemium S/ 0</b> (hasta 3 ventas/día), <b>Basic S/ 80 + IGV/mes</b> (hasta S/ 5,000/tx, hasta 2 usuarios) y <b>Pro S/ 120 + IGV/mes</b> (sin tope, Multi-POS, hasta 5 usuarios). Comisión por cobro con tarjeta: <b>1 % + IGV (mínimo S/ 4.50 + IGV)</b>; pagos Yape/Plin: 0 % comisión Kuota. Cualquier cambio de tarifas será notificado con al menos <b>30 días calendario</b> de anticipación. Los links de cobro tienen monto, titular y vencimiento fijos, con liquidación estimada de hasta 48 horas hábiles al CCI del comercio.</p>
<h2>4. Crédito aKuotas! (Fase 2 · Pre-lanzamiento)</h2>
<ul>
<li>Actualmente <b>no operativo con dinero real</b>. Toda operación futura requerirá aceptación expresa de la <b>Hoja Resumen con monto financiado, interés total, total a pagar, cronograma y TEA/TCEA</b>, sujeta a cumplimiento previo del Registro UIF-Perú (Res. SBS 650-2024) y normativa aplicable.</li>
<li>Solo podrá mantenerse una compra a crédito activa a la vez, con opción de pago anticipado.</li>
</ul>
<h2>5. Uso permitido</h2>
<p>No puedes usar Kuota para actividades ilícitas, lavado de activos, fraude, suplantación de identidad ni para vulnerar la seguridad del servicio. Podemos suspender o cerrar cuentas que incumplan estos términos.</p>
<h2>6. Prevención de lavado de activos</h2>
<p>Aplicamos controles de conocimiento del cliente (KYC) y monitoreo antifraude; podemos solicitar información adicional y reportar operaciones sospechosas a las autoridades competentes conforme a ley.</p>
<h2>7. Responsabilidad</h2>
<p>Hacemos esfuerzos razonables para mantener el servicio disponible. Kuota no responde por interrupciones de terceros (redes, bancos, billeteras, pasarelas) ni por operaciones autorizadas por ti con tu PIN.</p>
<h2>8. Reclamos</h2>
<p>Puedes presentar un reclamo o queja en el <a href="/reclamaciones">Libro de Reclamaciones virtual</a>. Responderemos en un plazo máximo de <b>15 días hábiles improrrogables</b> (Ley N.° 31435).</p>
<h2>9. Ley aplicable</h2>
<p>Estos términos se rigen por las leyes del Perú. Versión vigente: <b>2026.2</b>.</p>`
    )
  );
});

// ---------------------------------------------------------------------- Libro de Reclamaciones
const FORM_SCRIPT = `
(function(){
var f=document.getElementById("f"),err=document.getElementById("err"),btn=document.getElementById("send");
f.addEventListener("submit",function(e){
  e.preventDefault();err.style.display="none";btn.disabled=true;btn.textContent="Enviando...";
  var d={};new FormData(f).forEach(function(v,k){d[k]=v});
  fetch("/api/v1/complaints",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify(d)})
  .then(function(r){return r.json().then(function(j){return{s:r.status,j:j}})})
  .then(function(x){
    if(x.s===201){
      document.querySelector("main").innerHTML='<div class="ok"><h2>Hoja de reclamación registrada</h2><div class="code">'+x.j.code+'</div><p>Guarda este número. '+(x.j.email_sent?'Te enviamos una copia a tu correo. ':'')+'Responderemos al correo que indicaste a más tardar el <b>'+x.j.due_date_label+'</b> (15 días hábiles).</p><p><a href="/reclamaciones">Registrar otro</a></p></div>';
      window.scrollTo(0,0);
    }else{
      err.textContent=(x.j&&x.j.error&&x.j.error.message)||"No pudimos registrar tu reclamo. Inténtalo de nuevo.";err.style.display="block";
      btn.disabled=false;btn.textContent="Enviar hoja de reclamación";
    }
  })
  .catch(function(){err.textContent="Error de red. Revisa tu conexión e inténtalo de nuevo.";err.style.display="block";btn.disabled=false;btn.textContent="Enviar hoja de reclamación"});
});
})();
`;

legalRouter.get('/libro-de-reclamaciones', (_req: Request, res: Response) => {
  res.redirect(301, '/reclamaciones');
});

legalRouter.get('/legal/libro-de-reclamaciones', (_req: Request, res: Response) => {
  res.redirect(301, '/reclamaciones');
});

legalRouter.get('/legal/reclamaciones', (_req: Request, res: Response) => {
  res.redirect(301, '/reclamaciones');
});

legalRouter.get('/reclamaciones', (_req: Request, res: Response) => {
  const c = company();
  send(
    res,
    page(
      'Libro de Reclamaciones',
      'Hoja de reclamación virtual · Ley 29571 (Código de Protección y Defensa del Consumidor)',
      `<div class="note"><b>${esc(c.name)}</b>${c.ruc ? ` · RUC ${esc(c.ruc)}` : ''}${c.address ? ` · ${esc(c.address)}` : ''}<br>
<b>Reclamo:</b> disconformidad con el servicio o producto. <b>Queja:</b> malestar por la atención, sin relación con el servicio. Responderemos en un máximo de <b>15 días hábiles</b>.</div>
<form id="f" autocomplete="on">
<label for="kind">Tipo</label>
<select id="kind" name="kind" required><option value="RECLAMO">Reclamo</option><option value="QUEJA">Queja</option></select>
<label for="full_name">Nombre completo</label>
<input id="full_name" name="full_name" required minlength="3" maxlength="120" autocomplete="name">
<div class="row">
<div><label for="doc_type">Documento</label><select id="doc_type" name="doc_type"><option value="DNI">DNI</option><option value="CE">Carné de extranjería</option><option value="RUC">RUC</option></select></div>
<div><label for="doc_number">Número</label><input id="doc_number" name="doc_number" required inputmode="numeric" maxlength="12"></div>
</div>
<div class="row">
<div><label for="phone">Celular</label><input id="phone" name="phone" required inputmode="numeric" maxlength="9" placeholder="9XXXXXXXX" autocomplete="tel"></div>
<div><label for="email">Correo electrónico</label><input id="email" name="email" type="email" required maxlength="120" autocomplete="email"></div>
</div>
<label for="address">Domicilio (opcional)</label>
<input id="address" name="address" maxlength="160" autocomplete="street-address">
<label for="service">Servicio relacionado</label>
<select id="service" name="service"><option value="Cobros y links de pago">Cobros y links de pago</option><option value="Línea de crédito y cuotas">Línea de crédito y cuotas</option><option value="Cuenta, PIN y seguridad">Cuenta, PIN y seguridad</option><option value="Verificación de identidad">Verificación de identidad</option><option value="Otro">Otro</option></select>
<label for="claim_amount">Monto reclamado en S/ (opcional)</label>
<input id="claim_amount" name="claim_amount" inputmode="decimal" maxlength="12" placeholder="0.00">
<label for="description">Detalle del reclamo o queja</label>
<textarea id="description" name="description" required minlength="10" maxlength="2000"></textarea>
<label for="request">¿Qué solución esperas? (opcional)</label>
<textarea id="request" name="request" maxlength="1000" style="min-height:70px"></textarea>
<p class="note" style="margin-top:14px">La formulación del reclamo no impide acudir a otras vías de solución de controversias ni es requisito previo para interponer una denuncia ante el INDECOPI. Tus datos se tratan según nuestra <a href="/legal/privacidad">Política de Privacidad</a>.</p>
<div class="err" id="err"></div>
<button type="submit" id="send">Enviar hoja de reclamación</button>
</form>`,
      FORM_SCRIPT
    )
  );
});

// --------------------------------------------------------------------------- registro (API)
/** Suma días hábiles (lunes a viernes; no considera feriados). */
export function addBusinessDays(from: Date, days: number): Date {
  const d = new Date(from);
  let left = days;
  while (left > 0) {
    d.setUTCDate(d.getUTCDate() + 1);
    const wd = d.getUTCDay();
    if (wd !== 0 && wd !== 6) left -= 1;
  }
  return d;
}

const dateLabel = (d: Date) => d.toLocaleDateString('es-PE', { timeZone: 'America/Lima', day: 'numeric', month: 'long', year: 'numeric' });

legalRouter.post('/api/v1/complaints', rateLimit({ name: 'complaints', windowMs: 10 * 60_000, max: 5 }), async (req: Request, res: Response) => {
  const b = (req.body ?? {}) as Record<string, unknown>;
  const str = (v: unknown, max: number) => (typeof v === 'string' ? v.replace(/[\u0000-\u001f]/g, ' ').trim().slice(0, max) : '');
  const kind = b.kind === 'QUEJA' ? 'QUEJA' : b.kind === 'RECLAMO' ? 'RECLAMO' : '';
  const fullName = str(b.full_name, 120);
  const docType = ['DNI', 'CE', 'RUC'].includes(String(b.doc_type)) ? String(b.doc_type) : 'DNI';
  const docNumber = str(b.doc_number, 12).replace(/\D/g, '');
  const phone = str(b.phone, 9).replace(/\D/g, '');
  const email = str(b.email, 120).toLowerCase();
  const description = str(b.description, 2000);
  const request = str(b.request, 1000);
  const address = str(b.address, 160);
  const service = str(b.service, 80);
  const amountRaw = str(b.claim_amount, 12).replace(',', '.');
  const amount = amountRaw ? Number(amountRaw) : null;

  if (!kind) return fail(res, 422, 'KIND_INVALID', 'Elige si es un reclamo o una queja.');
  if (fullName.length < 3) return fail(res, 422, 'NAME_INVALID', 'Ingresa tu nombre completo.');
  const docOk = docType === 'DNI' ? docNumber.length === 8 : docType === 'RUC' ? docNumber.length === 11 : docNumber.length >= 6;
  if (!docOk) return fail(res, 422, 'DOC_INVALID', 'Revisa el número de tu documento.');
  if (phone.length !== 9) return fail(res, 422, 'PHONE_INVALID', 'Ingresa un celular de 9 dígitos.');
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email)) return fail(res, 422, 'EMAIL_INVALID', 'Ingresa un correo válido para enviarte la respuesta.');
  if (description.length < 10) return fail(res, 422, 'DESCRIPTION_INVALID', 'Cuéntanos con más detalle qué ocurrió.');
  if (amount !== null && (!Number.isFinite(amount) || amount < 0 || amount > 10_000_000)) return fail(res, 422, 'AMOUNT_INVALID', 'El monto reclamado no es válido.');

  const now = new Date();
  const due = addBusinessDays(now, 15);
  const id = randomId('cmp', 8);
  let code = '';
  for (let attempt = 0; attempt < 5 && !code; attempt++) {
    const candidate = `HR-${now.getUTCFullYear()}-${String(randomInt(0, 1_000_000)).padStart(6, '0')}`;
    const inserted = await db.run(
      `INSERT INTO complaints (id, code, kind, full_name, doc_type, doc_number, phone, email, address, service, claim_amount_cents, description, request, merchant_id, status, created_at, due_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'RECEIVED', ?, ?) ON CONFLICT (code) DO NOTHING`,
      id, candidate, kind, fullName, docType, docNumber, phone, email, address || null, service || null,
      amount === null ? null : Math.round(amount * 100), description, request || null,
      typeof req.headers['x-merchant-id'] === 'string' ? String(req.headers['x-merchant-id']).slice(0, 40) : null,
      now.toISOString(), due.toISOString()
    );
    if (inserted.changes) code = candidate;
  }
  if (!code) return fail(res, 503, 'TRY_AGAIN', 'No pudimos registrar tu hoja ahora. Inténtalo de nuevo.');
  // Copia al cliente y alerta a operaciones. Un fallo de correo no invalida el reclamo (ya quedó registrado).
  const mailed = await notifyComplaintCreated({
    code, kind, full_name: fullName, email, phone, doc_type: docType, doc_number: docNumber,
    service, description, request, claim_amount_cents: amount === null ? null : Math.round(amount * 100), due_label: dateLabel(due)
  }).catch(() => ({ customer: false, ops: false }));
  res.status(201).json({ code, kind, due_at: due.toISOString(), due_date_label: dateLabel(due), email_sent: mailed.customer });
});

// ------------------------------------------------ APK-062 · Eliminación web de cuenta (Google Play + Ley 29733 ARCO)
const DELETE_SCRIPT = `
(function(){
var f=document.getElementById("df"),err=document.getElementById("err"),btn=document.getElementById("send");
f.addEventListener("submit",function(e){
  e.preventDefault();err.style.display="none";btn.disabled=true;btn.textContent="Registrando solicitud...";
  var d={};new FormData(f).forEach(function(v,k){d[k]=v});
  fetch("/api/v1/legal/eliminar-cuenta",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify(d)})
  .then(function(r){return r.json().then(function(j){return{s:r.status,j:j}})})
  .then(function(x){
    if(x.s===201){
      var m=document.querySelector("main"),w=document.createElement("div"),h=document.createElement("h2"),c=document.createElement("div"),p1=document.createElement("p"),p2=document.createElement("p");
      w.className="ok";h.textContent="Solicitud de eliminación registrada";c.className="code";c.textContent=String(x.j.request_id||"");
      p1.textContent=String(x.j.retention_note||"");p2.textContent="Plazo máximo de atención: "+String(x.j.response_sla||"10 días hábiles")+" (Ley 29733).";
      w.appendChild(h);w.appendChild(c);w.appendChild(p1);w.appendChild(p2);m.replaceChildren(w);
      window.scrollTo(0,0);
    }else{
      err.textContent=(x.j&&x.j.error&&x.j.error.message)||"No pudimos registrar tu solicitud. Inténtalo de nuevo.";err.style.display="block";
      btn.disabled=false;btn.textContent="Solicitar eliminación de cuenta";
    }
  })
  .catch(function(){err.textContent="Error de red. Revisa tu conexión e inténtalo de nuevo.";err.style.display="block";btn.disabled=false;btn.textContent="Solicitar eliminación de cuenta"});
});
})();
`;

legalRouter.get('/legal/eliminar-cuenta', (_req: Request, res: Response) => {
  const c = company();
  send(
    res,
    page(
      'Eliminar mi cuenta Kuota',
      'Derecho de cancelación ARCO (Ley 29733) y política de eliminación de cuenta de Google Play',
      `<div class="note"><b>${esc(c.name)}</b>${c.ruc ? ` · RUC ${esc(c.ruc)}` : ''}<br>
Puedes solicitar la eliminación de tu cuenta desde la app (<b>Cuenta › Eliminar mi cuenta</b>) o mediante este formulario web aunque ya hayas desinstalado la aplicación.</div>
<h2>¿Qué datos se eliminan y cuáles se conservan por ley?</h2>
<ul>
<li><b>Se eliminan / desactivan de inmediato tras validar tu identidad:</b> perfil de usuario, acceso con PIN, dispositivos vinculados, preferencias de comprador, catálogo de productos y sesiones activas.</li>
<li><b>Se conservan bloqueados por obligación legal (5 años):</b> comprobantes de pago, boletas electrónicas, registros de cobros, liquidaciones y bitácora de prevención de lavado de activos (SUNAT y Ley 29733).</li>
</ul>
<form id="df" autocomplete="on">
<div class="row">
<div><label for="phone">Celular registrado en Kuota</label><input id="phone" name="phone" required inputmode="numeric" maxlength="9" placeholder="9XXXXXXXX" autocomplete="tel"></div>
<div><label for="account_type">Tipo de cuenta</label><select id="account_type" name="account_type"><option value="BOTH">Comercio y Comprador</option><option value="MERCHANT">Solo Comercio</option><option value="BUYER">Solo Comprador</option></select></div>
</div>
<label for="email">Correo electrónico para enviarte la constancia (opcional)</label>
<input id="email" name="email" type="email" maxlength="120" autocomplete="email" placeholder="nombre@correo.com">
<label for="reason">Motivo de la solicitud (opcional)</label>
<textarea id="reason" name="reason" maxlength="300" style="min-height:80px" placeholder="Ej. Ya no utilizaré el servicio"></textarea>
<div class="err" id="err"></div>
<button type="submit" id="send">Solicitar eliminación de cuenta</button>
</form>`,
      DELETE_SCRIPT
    )
  );
});

legalRouter.post('/api/v1/legal/eliminar-cuenta', rateLimit({ name: 'arco-delete-web', windowMs: 10 * 60_000, max: 5 }), async (req: Request, res: Response) => {
  const b = (req.body ?? {}) as Record<string, unknown>;
  const rawPhone = typeof b.phone === 'string' ? b.phone.replace(/\D/g, '') : '';
  const p9 = rawPhone.length === 11 && rawPhone.startsWith('51') ? rawPhone.slice(2) : rawPhone;
  if (!/^9\d{8}$/.test(p9)) {
    return fail(res, 422, 'PHONE_INVALID', 'Ingresa el celular peruano de 9 dígitos asociado a tu cuenta.');
  }
  const phoneE164 = `+51${p9}`;
  const reqType = b.account_type === 'MERCHANT' || b.account_type === 'BUYER' ? b.account_type : 'BOTH';
  const email = typeof b.email === 'string' ? b.email.trim().toLowerCase().slice(0, 120) : '';
  if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email)) {
    return fail(res, 422, 'EMAIL_INVALID', 'Ingresa un correo electrónico válido o déjalo vacío.');
  }
  const reasonBase = typeof b.reason === 'string' && b.reason.trim() ? b.reason.trim().slice(0, 220) : 'WEB_ARCO_REQUEST';
  const reason = email ? `${reasonBase} | contacto:${email}` : reasonBase;
  const now = new Date().toISOString();

  const requestId = randomId('del', 8);
  let recorded = 0;

  if (reqType === 'MERCHANT' || reqType === 'BOTH') {
    const m = (await db.get(
      `SELECT m.id, m.user_id FROM merchant_profiles m
       LEFT JOIN users u ON u.id = m.user_id
       WHERE u.phone = ? OR m.phone = ? LIMIT 1`,
      phoneE164,
      p9
    )) as { id: string; user_id: string | null } | undefined;
    const actorId = m?.id ?? `web:${phoneE164}`;
    await db.run(
      "INSERT INTO account_deletion_requests (id, actor_type, actor_id, reason, status, source, requested_at) VALUES (?, 'MERCHANT', ?, ?, 'REQUESTED', 'WEB_PUBLIC', ?)",
      requestId,
      actorId,
      reason.slice(0, 300),
      now
    );
    recorded += 1;
  }

  if (reqType === 'BUYER' || reqType === 'BOTH') {
    const bp = (await db.get('SELECT id FROM buyer_profiles WHERE phone = ? LIMIT 1', phoneE164)) as { id: string } | undefined;
    const buyerReqId = recorded === 0 ? requestId : randomId('del', 8);
    await db.run(
      "INSERT INTO account_deletion_requests (id, actor_type, actor_id, reason, status, source, requested_at) VALUES (?, 'BUYER', ?, ?, 'REQUESTED', 'WEB_PUBLIC', ?)",
      buyerReqId,
      bp?.id ?? `web:${phoneE164}`,
      reason.slice(0, 300),
      now
    );
  }

  res.status(201).json({
    request_id: requestId,
    status: 'REQUESTED',
    response_sla: '10 días hábiles',
    retention_note:
      'Recibimos tu solicitud. Validaremos tu titularidad por WhatsApp/celular y eliminaremos tus datos personales y acceso. Los comprobantes tributarios y registros financieros se conservan bloqueados por 5 años conforme a ley.'
  });
});
