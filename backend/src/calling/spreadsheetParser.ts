// Parser y generador puro en TypeScript para Excel (.xlsx OOXML) y CSV/TSV (RFC 4180) sin dependencias externas vulnerables.
// Soporta bases refrescables de clientes de Kuota (Perú): normalización E.164 (+51), RUC/DNI, mapeo inteligente de columnas
// y exportación a .xlsx real (compatible con Microsoft Excel, LibreOffice Calc y Google Sheets) y .csv UTF-8 con BOM.
import zlib from 'node:zlib';

export interface ParsedSheet {
  format: 'XLSX' | 'CSV';
  sheetName: string;
  headers: string[];
  rows: Record<string, string>[];
}

export type ContactFieldKey =
  | 'full_name'
  | 'business_name'
  | 'phone_raw'
  | 'alt_phone'
  | 'ruc'
  | 'dni'
  | 'email'
  | 'city'
  | 'district'
  | 'segment'
  | 'kyc_status'
  | 'debt_soles'
  | 'priority'
  | 'external_key';

export type ColumnMapping = Partial<Record<ContactFieldKey, string>>;

// ------------------------------------------------------------------ XML helpers
function decodeXmlEntities(input: string): string {
  return input
    .replace(/&#x([0-9a-fA-F]+);/g, (_m, hex) => String.fromCodePoint(parseInt(hex, 16)))
    .replace(/&#(\d+);/g, (_m, dec) => String.fromCodePoint(parseInt(dec, 10)))
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&amp;/g, '&');
}

function escapeXml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

function colLettersToIndex(letters: string): number {
  let idx = 0;
  for (let i = 0; i < letters.length; i++) {
    idx = idx * 26 + (letters.charCodeAt(i) - 64);
  }
  return idx - 1;
}

function colIndexToLetters(index: number): string {
  let n = index + 1;
  let s = '';
  while (n > 0) {
    const rem = (n - 1) % 26;
    s = String.fromCharCode(65 + rem) + s;
    n = Math.floor((n - 1) / 26);
  }
  return s;
}

// ------------------------------------------------------------------ ZIP (OOXML) reader
function readZipEntries(buf: Buffer): Map<string, Buffer> {
  // Localizar End of Central Directory (signature 0x06054b50)
  let eocdOffset = -1;
  const minOffset = Math.max(0, buf.length - 65557);
  for (let i = buf.length - 22; i >= minOffset; i--) {
    if (buf.readUInt32LE(i) === 0x06054b50) {
      eocdOffset = i;
      break;
    }
  }
  if (eocdOffset < 0) throw new Error('Archivo .xlsx inválido (no es un contenedor ZIP/OOXML válido).');

  const totalEntries = buf.readUInt16LE(eocdOffset + 10);
  const cdOffset = buf.readUInt32LE(eocdOffset + 16);
  const entries = new Map<string, Buffer>();

  let pos = cdOffset;
  for (let i = 0; i < totalEntries; i++) {
    if (pos + 46 > buf.length || buf.readUInt32LE(pos) !== 0x02014b50) break;
    const compressionMethod = buf.readUInt16LE(pos + 10);
    const compressedSize = buf.readUInt32LE(pos + 20);
    const uncompressedSize = buf.readUInt32LE(pos + 24);
    const nameLen = buf.readUInt16LE(pos + 28);
    const extraLen = buf.readUInt16LE(pos + 30);
    const commentLen = buf.readUInt16LE(pos + 32);
    const localHeaderOffset = buf.readUInt32LE(pos + 42);
    const name = buf.subarray(pos + 46, pos + 46 + nameLen).toString('utf8');
    pos += 46 + nameLen + extraLen + commentLen;

    // Protección contra zip-bombs (máximo 25 MB descomprimido por entrada)
    if (uncompressedSize > 25 * 1024 * 1024) {
      throw new Error(`Entrada ${name} excede el tamaño máximo permitido (25 MB).`);
    }
    if (localHeaderOffset + 30 > buf.length || buf.readUInt32LE(localHeaderOffset) !== 0x04034b50) continue;
    const localNameLen = buf.readUInt16LE(localHeaderOffset + 26);
    const localExtraLen = buf.readUInt16LE(localHeaderOffset + 28);
    const dataStart = localHeaderOffset + 30 + localNameLen + localExtraLen;
    const compressed = buf.subarray(dataStart, dataStart + compressedSize);

    if (compressionMethod === 0) {
      entries.set(name, Buffer.from(compressed));
    } else if (compressionMethod === 8) {
      entries.set(name, zlib.inflateRawSync(compressed));
    }
  }
  return entries;
}

function parseSharedStrings(xml: string): string[] {
  const out: string[] = [];
  const siRegex = /<si(?:\s[^>]*)?>([\s\S]*?)<\/si>/g;
  let m: RegExpExecArray | null;
  while ((m = siRegex.exec(xml)) !== null) {
    const inner = m[1];
    const parts: string[] = [];
    const tRegex = /<t(?:\s[^>]*)?>([\s\S]*?)<\/t>/g;
    let tm: RegExpExecArray | null;
    while ((tm = tRegex.exec(inner)) !== null) {
      parts.push(decodeXmlEntities(tm[1]));
    }
    out.push(parts.join(''));
  }
  return out;
}

function parseXlsxWorksheet(sheetXml: string, sharedStrings: string[]): string[][] {
  const matrix: string[][] = [];
  const rowRegex = /<row(?:\s[^>]*)?>([\s\S]*?)<\/row>/g;
  let rm: RegExpExecArray | null;
  while ((rm = rowRegex.exec(sheetXml)) !== null) {
    const rowBody = rm[1];
    const rowCells: string[] = [];
    const cellRegex = /<c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g;
    let cm: RegExpExecArray | null;
    let autoCol = 0;
    while ((cm = cellRegex.exec(rowBody)) !== null) {
      const attrs = cm[1] ?? '';
      const body = cm[2] ?? '';
      const refMatch = /\br="([A-Z]+)\d+"/.exec(attrs);
      const colIdx = refMatch ? colLettersToIndex(refMatch[1]) : autoCol;
      autoCol = colIdx + 1;
      const typeMatch = /\bt="([^"]+)"/.exec(attrs);
      const cellType = typeMatch ? typeMatch[1] : '';

      let val = '';
      if (cellType === 's') {
        const vMatch = /<v>([\s\S]*?)<\/v>/.exec(body);
        const idx = vMatch ? Number(vMatch[1].trim()) : -1;
        val = idx >= 0 && idx < sharedStrings.length ? sharedStrings[idx] : '';
      } else if (cellType === 'inlineStr') {
        const tMatches = [...body.matchAll(/<t(?:\s[^>]*)?>([\s\S]*?)<\/t>/g)];
        val = tMatches.map((t) => decodeXmlEntities(t[1])).join('');
      } else if (cellType === 'b') {
        const vMatch = /<v>([\s\S]*?)<\/v>/.exec(body);
        val = vMatch && vMatch[1].trim() === '1' ? 'true' : 'false';
      } else {
        const vMatch = /<v>([\s\S]*?)<\/v>/.exec(body);
        const rawVal = vMatch ? decodeXmlEntities(vMatch[1].trim()) : '';
        if (rawVal && (/^[+-]?\d+(?:\.\d+)?[eE][+-]?\d+$/.test(rawVal) || /^\d+\.0+$/.test(rawVal))) {
          const n = Number(rawVal);
          val = Number.isFinite(n) && Math.abs(n) < 1e15 && Math.abs(n - Math.round(n)) < 1e-4 ? String(Math.round(n)) : rawVal;
        } else {
          val = rawVal;
        }
      }
      while (rowCells.length <= colIdx) rowCells.push('');
      rowCells[colIdx] = val;
    }
    if (rowCells.some((c) => c.trim() !== '')) {
      matrix.push(rowCells);
    }
  }
  return matrix;
}

export function parseXlsxBuffer(buf: Buffer): ParsedSheet {
  const entries = readZipEntries(buf);
  const sharedBuf = entries.get('xl/sharedStrings.xml');
  const sharedStrings = sharedBuf ? parseSharedStrings(sharedBuf.toString('utf8')) : [];

  // Resolver la primera hoja desde workbook.xml / rels o fallback xl/worksheets/sheet1.xml
  let sheetPath = 'xl/worksheets/sheet1.xml';
  let sheetName = 'Hoja1';
  const wbXml = entries.get('xl/workbook.xml')?.toString('utf8');
  const relsXml = entries.get('xl/_rels/workbook.xml.rels')?.toString('utf8');
  if (wbXml) {
    const sheetTag = /<sheet\b([^>]+)\/?>/.exec(wbXml);
    if (sheetTag) {
      const nMatch = /\bname="([^"]+)"/.exec(sheetTag[1]);
      if (nMatch) sheetName = decodeXmlEntities(nMatch[1]);
      const rIdMatch = /\br:id="([^"]+)"/.exec(sheetTag[1]);
      if (rIdMatch && relsXml) {
        const relRegex = new RegExp(`<Relationship\\b[^>]*\\bId="${rIdMatch[1]}"[^>]*\\bTarget="([^"]+)"`);
        const relMatch = relRegex.exec(relsXml);
        if (relMatch) {
          const target = relMatch[1].replace(/^\/+/, '');
          sheetPath = target.startsWith('xl/') ? target : `xl/${target}`;
        }
      }
    }
  }

  let sheetBuf = entries.get(sheetPath);
  if (!sheetBuf) {
    const firstSheetKey = [...entries.keys()].find((k) => /^xl\/worksheets\/sheet\d+\.xml$/i.test(k));
    if (firstSheetKey) sheetBuf = entries.get(firstSheetKey);
  }
  if (!sheetBuf) throw new Error('No se encontró ninguna hoja de cálculo dentro del archivo .xlsx.');

  const matrix = parseXlsxWorksheet(sheetBuf.toString('utf8'), sharedStrings);
  return matrixToParsedSheet(matrix, 'XLSX', sheetName);
}

// ------------------------------------------------------------------ CSV / TSV parser
function detectDelimiter(sample: string): string {
  const firstLine = sample.split(/\r?\n/)[0] ?? '';
  const counts = [
    { d: ';', n: (firstLine.match(/;/g) || []).length },
    { d: ',', n: (firstLine.match(/,/g) || []).length },
    { d: '\t', n: (firstLine.match(/\t/g) || []).length }
  ].sort((a, b) => b.n - a.n);
  return counts[0].n > 0 ? counts[0].d : ',';
}

export function parseCsvText(rawText: string): ParsedSheet {
  const text = rawText.replace(/^\uFEFF/, '');
  const delim = detectDelimiter(text);
  const matrix: string[][] = [];
  let row: string[] = [];
  let cell = '';
  let inQuotes = false;

  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (inQuotes) {
      if (ch === '"') {
        if (text[i + 1] === '"') {
          cell += '"';
          i++;
        } else {
          inQuotes = false;
        }
      } else {
        cell += ch;
      }
    } else if (ch === '"') {
      inQuotes = true;
    } else if (ch === delim) {
      row.push(cell.trim());
      cell = '';
    } else if (ch === '\r') {
      if (text[i + 1] === '\n') i++;
      row.push(cell.trim());
      if (row.some((c) => c !== '')) matrix.push(row);
      row = [];
      cell = '';
    } else if (ch === '\n') {
      row.push(cell.trim());
      if (row.some((c) => c !== '')) matrix.push(row);
      row = [];
      cell = '';
    } else {
      cell += ch;
    }
  }
  if (cell.length > 0 || row.length > 0) {
    row.push(cell.trim());
    if (row.some((c) => c !== '')) matrix.push(row);
  }
  return matrixToParsedSheet(matrix, 'CSV', 'CSV');
}

function matrixToParsedSheet(matrix: string[][], format: 'XLSX' | 'CSV', sheetName: string): ParsedSheet {
  if (matrix.length === 0) return { format, sheetName, headers: [], rows: [] };
  const rawHeaders = matrix[0].map((h, i) => (h.trim() ? h.trim() : `col_${i + 1}`));
  const seen = new Map<string, number>();
  const headers = rawHeaders.map((h) => {
    const count = seen.get(h) ?? 0;
    seen.set(h, count + 1);
    return count === 0 ? h : `${h}_${count + 1}`;
  });
  const rows: Record<string, string>[] = [];
  for (let r = 1; r < matrix.length; r++) {
    const vals = matrix[r];
    const obj: Record<string, string> = {};
    let hasValue = false;
    for (let c = 0; c < headers.length; c++) {
      const v = (vals[c] ?? '').trim();
      obj[headers[c]] = v;
      if (v !== '') hasValue = true;
    }
    if (hasValue) rows.push(obj);
  }
  return { format, sheetName, headers, rows };
}

export function parseSpreadsheetInput(input: {
  fileName?: string;
  contentBase64?: string;
  csvText?: string;
}): ParsedSheet {
  if (input.contentBase64) {
    const cleanB64 = input.contentBase64.replace(/^data:[^;]+;base64,/, '').trim();
    const buf = Buffer.from(cleanB64, 'base64');
    // Detección por magic bytes ZIP ('PK\x03\x04') o extensión .xlsx
    const isZip = buf.length >= 4 && buf[0] === 0x50 && buf[1] === 0x4b && buf[2] === 0x03 && buf[3] === 0x04;
    if (isZip || (input.fileName ?? '').toLowerCase().endsWith('.xlsx')) {
      return parseXlsxBuffer(buf);
    }
    return parseCsvText(buf.toString('utf8'));
  }
  if (typeof input.csvText === 'string') {
    return parseCsvText(input.csvText);
  }
  throw new Error('Envía un archivo Excel (.xlsx) o CSV válido.');
}

// ------------------------------------------------------------------ Auto-mapeo inteligente
const HEADER_ALIASES: Record<ContactFieldKey, RegExp> = {
  full_name: /^(nombre(_?completo)?|full_?name|cliente|contacto|titular|representante|razon_?social|name)$/i,
  business_name: /^(negocio|empresa|comercio|razon_?social|nombre_?comercial|business(_?name)?|tienda|bodega|company)$/i,
  phone_raw: /^(tel_?principal|telefono|tel|celular|movil|whatsapp|whatsapp_?phone|phone(_?raw|_?e164)?|numero|fono|contacto_?tel)$/i,
  alt_phone: /^(whatsapp|tel_?extra|telefono_?2|celular_?2|alt_?phone|otro_?telefono|telefono_?alterno)$/i,
  ruc: /^(ruc|ruc_?empresa|tax_?id|numero_?ruc)$/i,
  dni: /^(dni|documento|doc|nro_?doc|ce|carnet)$/i,
  email: /^(email_?principal|email|correo|correo_?electronico|mail)$/i,
  city: /^(zona|ciudad|city|departamento|provincia|region)$/i,
  district: /^(distrito|district|barrio)$/i,
  segment: /^(nicho|categoria|segmento|rubro|giro|vertical|category|segment|plan)$/i,
  kyc_status: /^(kyc|kyc_?status|estado_?kyc|estado_?registro|etapa|tier)$/i,
  debt_soles: /^(deuda|saldo|monto|monto_?pendiente|debt|cuota|importe)$/i,
  priority: /^(prioridad|priority|pre_?score|puntaje_?sdr|score|peso)$/i,
  external_key: /^(place_?id|id|id_?externo|external_?key|codigo|codigo_?cliente)$/i
};

function normalizeHeaderKey(h: string): string {
  return h
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_|_$/g, '');
}

export function autoMapColumns(headers: string[]): ColumnMapping {
  const mapping: ColumnMapping = {};
  const normalized = headers.map((h) => ({ raw: h, norm: normalizeHeaderKey(h) }));
  for (const [field, regex] of Object.entries(HEADER_ALIASES) as [ContactFieldKey, RegExp][]) {
    const exact = normalized.find((h) => regex.test(h.norm));
    if (exact) {
      mapping[field] = exact.raw;
    }
  }
  // Preferir columna 'whatsapp' explícita para alt_phone (útil cuando tel_principal es fijo y tel_extra viene antes que whatsapp)
  const waCol = normalized.find((h) => /^whatsapp(_?phone)?$/.test(h.norm) && h.raw !== mapping.phone_raw);
  if (waCol) mapping.alt_phone = waCol.raw;
  // Fallback heurístico parcial si no hubo match exacto
  if (!mapping.phone_raw) {
    const p = normalized.find((h) => /tel|cel|whats|fono|phone|movil/.test(h.norm));
    if (p) mapping.phone_raw = p.raw;
  }
  if (!mapping.full_name) {
    const n = normalized.find((h) => /nomb|client|contact|titular|razon/.test(h.norm));
    if (n) mapping.full_name = n.raw;
  }
  if (!mapping.business_name) {
    const b = normalized.find((h) => /negoc|empres|comerc|tiend|razon/.test(h.norm));
    if (b && b.raw !== mapping.full_name) mapping.business_name = b.raw;
  }
  return mapping;
}

// ------------------------------------------------------------------ Validadores Perú (Teléfono E.164 / RUC / DNI)
export function normalizePeruPhone(raw: string): { e164: string; valid: boolean } {
  // Si vienen múltiples números separados por coma/barra (ej. "905478875, 919442004"), tomar el primero válido
  const parts = String(raw ?? '').split(/[,/|;]+/).map((p) => p.trim()).filter(Boolean);
  if (parts.length > 1) {
    for (const p of parts) {
      const r = normalizePeruPhone(p);
      if (r.valid) return r;
    }
  }
  const rawTrim = parts[0] ?? '';
  if (!rawTrim) return { e164: '', valid: false };
  // Expandir notación científica de Excel/Sheets (ej. "9.82113245E8" -> "982113245")
  let trimmed = rawTrim;
  if (/^\d+(?:\.\d+)?[eE][+-]?\d+$/.test(rawTrim)) {
    const n = Number(rawTrim);
    if (Number.isFinite(n) && Math.abs(n) < 1e15) trimmed = String(Math.round(n));
  }
  const hasPlus = trimmed.startsWith('+');
  const digits = trimmed.replace(/\D/g, '');
  if (!digits) return { e164: '', valid: false };

  // Celular peruano de 9 dígitos empezando en 9
  if (/^9\d{8}$/.test(digits)) return { e164: `+51${digits}`, valid: true };
  // Celular peruano con prefijo 51
  if (/^519\d{8}$/.test(digits)) return { e164: `+${digits}`, valid: true };
  // Celular peruano con 0051
  if (/^00519\d{8}$/.test(digits)) return { e164: `+${digits.slice(2)}`, valid: true };
  // Teléfono fijo Lima (01 + 7 dígitos o 1 + 7 dígitos) o provincias (0XX + 6 dígitos)
  if (/^0?1\d{7}$/.test(digits)) return { e164: `+51${digits.replace(/^0/, '')}`, valid: true };
  if (/^511\d{7}$/.test(digits)) return { e164: `+${digits}`, valid: true };
  if (/^0?[4-8]\d{7}$/.test(digits)) return { e164: `+51${digits.replace(/^0/, '')}`, valid: true };
  if (/^51[4-8]\d{7}$/.test(digits)) return { e164: `+${digits}`, valid: true };
  // Internacional E.164 explícito (8 a 15 dígitos)
  if (hasPlus && digits.length >= 8 && digits.length <= 15) return { e164: `+${digits}`, valid: true };

  return { e164: digits.length >= 7 ? `+${digits}` : '', valid: false };
}

export function cleanRuc(raw: string | null | undefined): string | null {
  let s = String(raw ?? '').trim();
  if (/^\d+(?:\.\d+)?[eE][+-]?\d+$/.test(s)) {
    const n = Number(s);
    if (Number.isFinite(n) && Math.abs(n) < 1e15) s = String(Math.round(n));
  }
  const digits = s.replace(/\D/g, '');
  return /^(10|15|17|20)\d{9}$/.test(digits) ? digits : null;
}

export function cleanDni(raw: string | null | undefined): string | null {
  const digits = String(raw ?? '').replace(/\D/g, '');
  return /^\d{8,9}$/.test(digits) ? digits : null;
}

export function parseMoneyToCents(raw: string | number | null | undefined): number {
  if (typeof raw === 'number' && Number.isFinite(raw)) return Math.max(0, Math.round(raw * 100));
  const cleaned = String(raw ?? '')
    .replace(/S\/|PEN|\s/gi, '')
    .replace(/,/g, '.')
    .replace(/[^0-9.-]/g, '');
  const n = Number(cleaned);
  return Number.isFinite(n) && n > 0 ? Math.round(n * 100) : 0;
}

// ------------------------------------------------------------------ Generadores CSV y XLSX (OOXML real)
export function buildCsvBuffer(headers: string[], rows: (string | number | null | undefined)[][]): Buffer {
  const esc = (v: string | number | null | undefined) => {
    const s = String(v ?? '');
    return /[",;\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  const lines = [headers.map(esc).join(','), ...rows.map((r) => r.map(esc).join(','))];
  // UTF-8 BOM para que Excel en Windows abra tildes/ñ correctamente al doble clic
  return Buffer.from('\uFEFF' + lines.join('\r\n'), 'utf8');
}

const CRC_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let i = 0; i < 256; i++) {
    let c = i;
    for (let k = 0; k < 8; k++) c = (c & 1) ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[i] = c >>> 0;
  }
  return t;
})();

function crc32(buf: Buffer): number {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  }
  return (c ^ 0xffffffff) >>> 0;
}

function buildZipBuffer(files: { name: string; data: Buffer }[]): Buffer {
  const localParts: Buffer[] = [];
  const centralParts: Buffer[] = [];
  let offset = 0;

  for (const file of files) {
    const nameBuf = Buffer.from(file.name, 'utf8');
    const crc = crc32(file.data);
    const compressed = zlib.deflateRawSync(file.data);

    const local = Buffer.alloc(30 + nameBuf.length);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(0, 6);
    local.writeUInt16LE(8, 8); // DEFLATE
    local.writeUInt16LE(0, 10);
    local.writeUInt16LE(0, 12);
    local.writeUInt32LE(crc, 14);
    local.writeUInt32LE(compressed.length, 18);
    local.writeUInt32LE(file.data.length, 22);
    local.writeUInt16LE(nameBuf.length, 26);
    local.writeUInt16LE(0, 28);
    nameBuf.copy(local, 30);

    const central = Buffer.alloc(46 + nameBuf.length);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt16LE(20, 4);
    central.writeUInt16LE(20, 6);
    central.writeUInt16LE(0, 8);
    central.writeUInt16LE(8, 10);
    central.writeUInt16LE(0, 12);
    central.writeUInt16LE(0, 14);
    central.writeUInt32LE(crc, 16);
    central.writeUInt32LE(compressed.length, 20);
    central.writeUInt32LE(file.data.length, 24);
    central.writeUInt16LE(nameBuf.length, 28);
    central.writeUInt16LE(0, 30);
    central.writeUInt16LE(0, 32);
    central.writeUInt16LE(0, 34);
    central.writeUInt16LE(0, 36);
    central.writeUInt32LE(0, 38);
    central.writeUInt32LE(offset, 42);
    nameBuf.copy(central, 46);

    localParts.push(local, compressed);
    centralParts.push(central);
    offset += local.length + compressed.length;
  }

  const centralBuf = Buffer.concat(centralParts);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(0, 4);
  eocd.writeUInt16LE(0, 6);
  eocd.writeUInt16LE(files.length, 8);
  eocd.writeUInt16LE(files.length, 10);
  eocd.writeUInt32LE(centralBuf.length, 12);
  eocd.writeUInt32LE(offset, 16);
  eocd.writeUInt16LE(0, 20);

  return Buffer.concat([...localParts, centralBuf, eocd]);
}

export function buildXlsxBuffer(
  sheetName: string,
  headers: string[],
  rows: (string | number | null | undefined)[][]
): Buffer {
  const safeSheet = escapeXml(sheetName.replace(/[\\/?*[\]:]/g, '').slice(0, 31) || 'Clientes');
  const allRows: (string | number | null | undefined)[][] = [headers, ...rows];
  const xmlRows = allRows.map((cells, rIdx) => {
    const rNum = rIdx + 1;
    const xmlCells = cells.map((val, cIdx) => {
      const ref = `${colIndexToLetters(cIdx)}${rNum}`;
      if (typeof val === 'number' && Number.isFinite(val)) {
        return `<c r="${ref}"><v>${val}</v></c>`;
      }
      const str = escapeXml(String(val ?? ''));
      return `<c r="${ref}" t="inlineStr"><is><t>${str}</t></is></c>`;
    });
    return `<row r="${rNum}">${xmlCells.join('')}</row>`;
  });

  const sheetXml =
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
    `<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">` +
    `<sheetData>${xmlRows.join('')}</sheetData></worksheet>`;

  const workbookXml =
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
    `<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" ` +
    `xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">` +
    `<sheets><sheet name="${safeSheet}" sheetId="1" r:id="rId1"/></sheets></workbook>`;

  const wbRelsXml =
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
    `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">` +
    `<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/>` +
    `</Relationships>`;

  const rootRelsXml =
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
    `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">` +
    `<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/>` +
    `</Relationships>`;

  const contentTypesXml =
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
    `<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">` +
    `<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>` +
    `<Default Extension="xml" ContentType="application/xml"/>` +
    `<Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>` +
    `<Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>` +
    `</Types>`;

  return buildZipBuffer([
    { name: '[Content_Types].xml', data: Buffer.from(contentTypesXml, 'utf8') },
    { name: '_rels/.rels', data: Buffer.from(rootRelsXml, 'utf8') },
    { name: 'xl/workbook.xml', data: Buffer.from(workbookXml, 'utf8') },
    { name: 'xl/_rels/workbook.xml.rels', data: Buffer.from(wbRelsXml, 'utf8') },
    { name: 'xl/worksheets/sheet1.xml', data: Buffer.from(sheetXml, 'utf8') }
  ]);
}
