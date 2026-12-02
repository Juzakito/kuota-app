/**
 * Kuota v4.2 · Parser puro y generador de plantilla CSV para importación masiva de Mi catálogo.
 * Soporta comas (,) y punto y coma (;) usados por Excel en español (Perú), comillas y prefijo "S/".
 */
export interface ParsedCatalogCsvItem {
  name: string;
  price_cents: number;
  stock: number | null;
  barcode: string | null;
}

export interface CatalogCsvParseResult {
  items: ParsedCatalogCsvItem[];
  errors: Array<{ line: number; reason: string }>;
}

export const CATALOG_CSV_TEMPLATE = [
  'nombre,precio,stock,codigo_barras',
  'Inca Kola 1.5L,6.50,24,7750182001234',
  'Arroz Costeño 1kg,4.80,40,7750670000112',
  'Polo Algodón Pima,35.00,15,'
].join('\n');

function splitCsvLine(line: string, delimiter: ',' | ';'): string[] {
  const cells: string[] = [];
  let cur = '';
  let inQuotes = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (ch === '"') {
      if (inQuotes && line[i + 1] === '"') {
        cur += '"';
        i += 1;
      } else {
        inQuotes = !inQuotes;
      }
    } else if (ch === delimiter && !inQuotes) {
      cells.push(cur.trim());
      cur = '';
    } else {
      cur += ch;
    }
  }
  cells.push(cur.trim());
  return cells;
}

function parsePriceToCents(raw: string): number {
  const cleaned = raw
    .replace(/s\/\.?/gi, '')
    .replace(/\s+/g, '')
    .replace(/,(?=\d{1,2}$)/, '.')
    .replace(/,/g, '');
  const n = Number(cleaned);
  if (!Number.isFinite(n) || n < 0.5 || n > 500_000) return NaN;
  return Math.round(n * 100);
}

export function parseCatalogCsv(rawText: string): CatalogCsvParseResult {
  const text = String(rawText || '').replace(/^\uFEFF/, '');
  const rawLines = text.split(/\r?\n/);
  const items: ParsedCatalogCsvItem[] = [];
  const errors: Array<{ line: number; reason: string }> = [];

  const firstNonEmpty = rawLines.find((l) => l.trim().length > 0) || '';
  const semiCount = (firstNonEmpty.match(/;/g) || []).length;
  const commaCount = (firstNonEmpty.match(/,/g) || []).length;
  const delimiter: ',' | ';' = semiCount > commaCount ? ';' : ',';

  let headerChecked = false;
  for (let idx = 0; idx < rawLines.length; idx++) {
    const lineNum = idx + 1;
    const trimmed = rawLines[idx].trim();
    if (!trimmed) continue;

    const cols = splitCsvLine(trimmed, delimiter);
    if (!headerChecked) {
      headerChecked = true;
      const c0 = (cols[0] || '').toLowerCase();
      const c1 = (cols[1] || '').toLowerCase();
      if ((c0.includes('nombre') || c0.includes('producto') || c0 === 'name') && (c1.includes('precio') || c1.includes('price'))) {
        continue;
      }
    }

    const name = (cols[0] || '').replace(/\s+/g, ' ').trim().slice(0, 80);
    const priceCents = parsePriceToCents(cols[1] || '');
    const rawStock = (cols[2] || '').trim();
    const rawBarcode = (cols[3] || '').replace(/[^A-Za-z0-9_-]/g, '').slice(0, 32);

    if (name.length < 2) {
      errors.push({ line: lineNum, reason: 'Nombre muy corto (mínimo 2 caracteres).' });
      continue;
    }
    if (!Number.isFinite(priceCents)) {
      errors.push({ line: lineNum, reason: `Precio inválido ("${cols[1] || ''}").` });
      continue;
    }

    let stock: number | null = null;
    if (rawStock !== '') {
      const sNum = Number(rawStock);
      if (!Number.isFinite(sNum) || sNum < 0) {
        errors.push({ line: lineNum, reason: `Stock inválido ("${rawStock}").` });
        continue;
      }
      stock = Math.floor(sNum);
    }

    items.push({
      name,
      price_cents: priceCents,
      stock,
      barcode: rawBarcode.length >= 3 ? rawBarcode : null
    });

    if (items.length >= 50) break;
  }

  return { items, errors };
}

function csvSafeCell(v: unknown): string {
  const s = String(v ?? '').replace(/[\r\n]+/g, ' ');
  const neutralized = /^[=+\-@\t\r]/.test(s) ? `'${s}` : s;
  return `"${neutralized.replace(/"/g, '""')}"`;
}

export function serializeCatalogCsv(
  items: Array<{ name: string; price_cents: number; stock?: number | null; barcode?: string | null }>
): string {
  const header = 'nombre,precio,stock,codigo_barras';
  const rows = items.map((it) =>
    [
      csvSafeCell(it.name),
      (Number(it.price_cents || 0) / 100).toFixed(2),
      it.stock !== null && it.stock !== undefined ? String(Math.max(0, Math.floor(Number(it.stock)))) : '',
      csvSafeCell(it.barcode || '')
    ].join(',')
  );
  return [header, ...rows].join('\n');
}
