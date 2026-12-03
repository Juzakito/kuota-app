// Generador de Comprobante Visual PNG (Canvas 2x para WhatsApp) y Ticket Térmico 58mm — Kuota v3.8.
import QRCode from 'qrcode';

export interface ReceiptPayload {
  businessName: string;
  amountCents: number;
  channelLabel: string;
  statusLabel: string;
  concept: string;
  payerName?: string | null;
  operationRef?: string | null;
  boletaNumber?: string | null;
  occurredAt: string;
  saleId: string;
}

export function formatReceiptSoles(cents: number): string {
  const safe = Math.max(0, Number(cents || 0));
  return `S/ ${(safe / 100).toLocaleString('es-PE', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

export function formatReceiptDateTime(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleString('es-PE', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit'
  });
}

function drawRoundedRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number
) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}

function truncateText(ctx: CanvasRenderingContext2D, text: string, maxWidth: number): string {
  if (ctx.measureText(text).width <= maxWidth) return text;
  let out = text;
  while (out.length > 3 && ctx.measureText(`${out}…`).width > maxWidth) {
    out = out.slice(0, -1);
  }
  return `${out}…`;
}

function loadImage(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = reject;
    img.src = src;
  });
}

/**
 * Renderiza un comprobante profesional en PNG (760×1040 px) listo para compartir por WhatsApp.
 */
export async function renderReceiptPngDataUrl(data: ReceiptPayload): Promise<string> {
  const W = 760;
  const H = 1040;
  const canvas = document.createElement('canvas');
  canvas.width = W;
  canvas.height = H;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('No pudimos crear el lienzo del comprobante.');

  // Fondo exterior claro
  ctx.fillStyle = '#eef2ff';
  ctx.fillRect(0, 0, W, H);

  // Tarjeta blanca principal
  ctx.save();
  ctx.shadowColor = 'rgba(0, 36, 139, 0.14)';
  ctx.shadowBlur = 28;
  ctx.shadowOffsetY = 12;
  drawRoundedRect(ctx, 36, 36, W - 72, H - 72, 34);
  ctx.fillStyle = '#ffffff';
  ctx.fill();
  ctx.restore();

  // Clip interno a la tarjeta
  ctx.save();
  drawRoundedRect(ctx, 36, 36, W - 72, H - 72, 34);
  ctx.clip();

  // Encabezado gradiente Kuota
  const grad = ctx.createLinearGradient(36, 36, W - 36, 280);
  grad.addColorStop(0, '#00248b');
  grad.addColorStop(1, '#1a3bb0');
  ctx.fillStyle = grad;
  ctx.fillRect(36, 36, W - 72, 232);

  // Círculo decorativo
  ctx.fillStyle = 'rgba(255,255,255,0.08)';
  ctx.beginPath();
  ctx.arc(W - 90, 95, 110, 0, Math.PI * 2);
  ctx.fill();

  // Badge superior
  drawRoundedRect(ctx, 72, 72, 238, 40, 20);
  ctx.fillStyle = 'rgba(16, 185, 129, 0.25)';
  ctx.fill();
  ctx.fillStyle = '#a7f3d0';
  ctx.font = '800 18px system-ui, -apple-system, Segoe UI, sans-serif';
  ctx.fillText('✓  COMPROBANTE KUOTA', 90, 98);

  // Nombre del negocio
  ctx.fillStyle = '#ffffff';
  ctx.font = '900 36px system-ui, -apple-system, Segoe UI, sans-serif';
  ctx.fillText(truncateText(ctx, data.businessName || 'Comercio Kuota', W - 144), 72, 168);

  ctx.fillStyle = 'rgba(255,255,255,0.85)';
  ctx.font = '600 20px system-ui, -apple-system, Segoe UI, sans-serif';
  ctx.fillText(
    data.boletaNumber ? `Boleta electrónica · ${data.boletaNumber}` : 'Constancia de pago verificada',
    72,
    210
  );

  // Monto destacado
  ctx.fillStyle = '#4a5f7e';
  ctx.font = '700 18px system-ui, -apple-system, Segoe UI, sans-serif';
  ctx.textAlign = 'center';
  ctx.fillText('MONTO RECIBIDO', W / 2, 326);

  ctx.fillStyle = '#00248b';
  ctx.font = '900 68px system-ui, -apple-system, Segoe UI, sans-serif';
  ctx.fillText(formatReceiptSoles(data.amountCents), W / 2, 404);

  // Pill estado + canal
  const pillText = `${data.statusLabel.toUpperCase()}  ·  ${data.channelLabel.toUpperCase()}`;
  ctx.font = '800 17px system-ui, -apple-system, Segoe UI, sans-serif';
  const pillW = Math.min(W - 144, ctx.measureText(pillText).width + 48);
  drawRoundedRect(ctx, (W - pillW) / 2, 426, pillW, 38, 19);
  ctx.fillStyle = '#ecfdf5';
  ctx.fill();
  ctx.fillStyle = '#065f46';
  ctx.fillText(pillText, W / 2, 451);

  // Tabla de detalles
  ctx.textAlign = 'left';
  drawRoundedRect(ctx, 72, 492, W - 144, 248, 22);
  ctx.fillStyle = '#f7f9ff';
  ctx.fill();
  ctx.strokeStyle = '#e1e8f8';
  ctx.lineWidth = 2;
  ctx.stroke();

  const rows: Array<[string, string]> = [
    ['Cliente', data.payerName || 'Cliente general'],
    ['Concepto', data.concept || 'Venta validada'],
    ['N° Operación', data.operationRef || data.saleId.slice(0, 16)],
    ['Fecha y hora', formatReceiptDateTime(data.occurredAt)]
  ];

  rows.forEach(([label, val], idx) => {
    const y = 542 + idx * 56;
    if (idx > 0) {
      ctx.strokeStyle = '#e5ebf8';
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.moveTo(96, y - 34);
      ctx.lineTo(W - 96, y - 34);
      ctx.stroke();
    }
    ctx.fillStyle = '#5a6b8c';
    ctx.font = '600 20px system-ui, -apple-system, Segoe UI, sans-serif';
    ctx.textAlign = 'left';
    ctx.fillText(label, 96, y);

    ctx.fillStyle = '#0b2545';
    ctx.font = '800 20px system-ui, -apple-system, Segoe UI, sans-serif';
    ctx.textAlign = 'right';
    ctx.fillText(truncateText(ctx, val, 360), W - 96, y);
  });

  // Línea perforada separadora
  ctx.save();
  ctx.setLineDash([10, 8]);
  ctx.strokeStyle = '#cbd7f2';
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(72, 774);
  ctx.lineTo(W - 72, 774);
  ctx.stroke();
  ctx.restore();

  // QR de verificación + leyenda inferior
  const qrPayload = `KUOTA|${data.saleId}|${data.amountCents}|${data.operationRef || ''}|${data.occurredAt}`;
  try {
    const qrDataUrl = await QRCode.toDataURL(qrPayload, {
      errorCorrectionLevel: 'M',
      margin: 1,
      width: 164,
      color: { dark: '#0b2545', light: '#ffffff' }
    });
    const qrImg = await loadImage(qrDataUrl);
    drawRoundedRect(ctx, 84, 800, 152, 152, 16);
    ctx.fillStyle = '#ffffff';
    ctx.fill();
    ctx.strokeStyle = '#e1e8f8';
    ctx.lineWidth = 2;
    ctx.stroke();
    ctx.drawImage(qrImg, 92, 808, 136, 136);
  } catch {
    /* sin QR */
  }

  ctx.textAlign = 'left';
  ctx.fillStyle = '#0b2545';
  ctx.font = '800 21px system-ui, -apple-system, Segoe UI, sans-serif';
  ctx.fillText('Pago validado con Kuota', 260, 852);

  ctx.fillStyle = '#5a6b8c';
  ctx.font = '600 17px system-ui, -apple-system, Segoe UI, sans-serif';
  ctx.fillText('Conserva este comprobante como constancia', 260, 886);
  ctx.fillText('de tu operación. Verificado en tiempo real.', 260, 912);

  ctx.fillStyle = '#1a3bb0';
  ctx.font = '800 16px Consolas, monospace';
  ctx.fillText(`ID: ${data.saleId.slice(0, 22)}`, 260, 944);

  ctx.restore();
  return canvas.toDataURL('image/png');
}

function escHtml(v: string): string {
  return v
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

/**
 * Genera un ticket térmico monocromático optimizado para impresoras Bluetooth 58mm / 80mm.
 */
export function buildThermalTicket58mmHtml(data: ReceiptPayload): string {
  return `<!doctype html>
<html lang="es">
<head>
<meta charset="utf-8">
<title>Ticket 58mm · ${escHtml(data.businessName)}</title>
<style>
@page { size: 58mm auto; margin: 2mm; }
body { width: 54mm; margin: 0 auto; font-family: "Courier New", Consolas, monospace; font-size: 11px; color: #000; line-height: 1.35; }
.c { text-align: center; }
.b { font-weight: 700; }
.big { font-size: 18px; font-weight: 900; margin: 6px 0; }
.hr { border-top: 1px dashed #000; margin: 6px 0; }
.row { display: flex; justify-content: space-between; gap: 6px; margin: 2px 0; }
.row span:last-child { text-align: right; font-weight: 700; word-break: break-word; }
.foot { font-size: 9.5px; margin-top: 8px; text-align: center; }
</style>
</head>
<body>
  <div class="c b" style="font-size:13px">${escHtml((data.businessName || 'COMERCIO KUOTA').toUpperCase())}</div>
  <div class="c">${escHtml(data.boletaNumber ? `BOLETA ${data.boletaNumber}` : 'NOTA DE VENTA / COMPROBANTE')}</div>
  <div class="hr"></div>
  <div class="c">MONTO PAGADO</div>
  <div class="c big">${escHtml(formatReceiptSoles(data.amountCents))}</div>
  <div class="c b">${escHtml(data.statusLabel.toUpperCase())} · ${escHtml(data.channelLabel.toUpperCase())}</div>
  <div class="hr"></div>
  <div class="row"><span>Fecha:</span><span>${escHtml(formatReceiptDateTime(data.occurredAt))}</span></div>
  ${data.payerName ? `<div class="row"><span>Cliente:</span><span>${escHtml(data.payerName)}</span></div>` : ''}
  <div class="row"><span>Concepto:</span><span>${escHtml(data.concept || 'Venta validada')}</span></div>
  ${data.operationRef ? `<div class="row"><span>Operación:</span><span>${escHtml(data.operationRef)}</span></div>` : ''}
  <div class="hr"></div>
  <div class="foot">Verificado con Kuota<br>Ref: ${escHtml(data.saleId.slice(0, 18))}<br>¡Gracias por su compra!</div>
</body>
</html>`;
}

export interface DailyCloseTicketPayload {
  businessName: string;
  dateLabel: string;
  totalCents: number;
  count: number;
  avgTicketCents: number;
  expensesCents: number;
  expensesCount: number;
  netProfitCents: number;
  channels: Array<{ label: string; count: number; cents: number }>;
  topConcept?: { label: string; cents: number } | null;
}

/**
 * Genera el ticket térmico 58mm del Cierre de Caja / Corte Z diario.
 */
export function buildDailyCloseTicket58mmHtml(data: DailyCloseTicketPayload): string {
  const channelsHtml = data.channels
    .map(
      (c) =>
        `<div class="row"><span>${escHtml(c.label)} (${c.count})</span><span>${escHtml(formatReceiptSoles(c.cents))}</span></div>`
    )
    .join('');

  return `<!doctype html>
<html lang="es">
<head>
<meta charset="utf-8">
<title>Corte Z 58mm · ${escHtml(data.businessName)}</title>
<style>
@page { size: 58mm auto; margin: 2mm; }
body { width: 54mm; margin: 0 auto; font-family: "Courier New", Consolas, monospace; font-size: 11px; color: #000; line-height: 1.35; }
.c { text-align: center; }
.b { font-weight: 700; }
.big { font-size: 17px; font-weight: 900; margin: 4px 0; }
.hr { border-top: 1px dashed #000; margin: 6px 0; }
.row { display: flex; justify-content: space-between; gap: 6px; margin: 2px 0; }
.row span:last-child { text-align: right; font-weight: 700; word-break: break-word; }
.foot { font-size: 9.5px; margin-top: 8px; text-align: center; }
</style>
</head>
<body>
  <div class="c b" style="font-size:13px">${escHtml((data.businessName || 'COMERCIO KUOTA').toUpperCase())}</div>
  <div class="c b">CIERRE DE CAJA · CORTE Z</div>
  <div class="c">${escHtml(data.dateLabel)}</div>
  <div class="hr"></div>
  <div class="c">TOTAL INGRESOS HOY</div>
  <div class="c big">${escHtml(formatReceiptSoles(data.totalCents))}</div>
  <div class="row"><span>Operaciones:</span><span>${data.count}</span></div>
  <div class="row"><span>Ticket prom.:</span><span>${escHtml(formatReceiptSoles(data.avgTicketCents))}</span></div>
  ${channelsHtml ? `<div class="hr"></div><div class="b">DESGLOSE POR CANAL</div>${channelsHtml}` : ''}
  <div class="hr"></div>
  <div class="row"><span>Gastos (${data.expensesCount}):</span><span>-${escHtml(formatReceiptSoles(data.expensesCents))}</span></div>
  <div class="row b"><span>UTILIDAD NETA:</span><span>${escHtml(formatReceiptSoles(data.netProfitCents))}</span></div>
  ${data.topConcept ? `<div class="hr"></div><div class="row"><span>Top hoy:</span><span>${escHtml(data.topConcept.label)} (${escHtml(formatReceiptSoles(data.topConcept.cents))})</span></div>` : ''}
  <div class="hr"></div>
  <div class="foot">Generado con Kuota · Hora Lima<br>Documento de control interno</div>
</body>
</html>`;
}
