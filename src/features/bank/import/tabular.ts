// CSV / Excel parsing and the visual column mapper's transformation.
import type { ImportTemplate } from '../../../types';
import type { ParsedStatement } from './adapters';

export type Cell = string | number | boolean | Date | null;
export type TemplateDraft = Omit<ImportTemplate, 'id' | 'createdAt'>;

/** Built-in starting points. ABANCA's layout must be checked against a real export. */
export const BUILTIN_TEMPLATES: (TemplateDraft & { id: string; uncalibrated?: boolean })[] = [
  {
    id: 'builtin-abanca',
    name: 'ABANCA',
    uncalibrated: true,
    delimiter: ';',
    skipRows: 0,
    dateColumn: 'Fecha ctble',
    valueDateColumn: 'Fecha valor',
    conceptColumn: 'Concepto',
    referenceColumn: '',
    amountMode: 'single',
    amountColumn: 'Importe',
    debitColumn: '',
    creditColumn: '',
    dateFormat: 'DD/MM/YYYY',
    decimalSeparator: ',',
  },
  {
    id: 'builtin-generic',
    name: 'Genérico (Fecha; Concepto; Importe)',
    delimiter: '',
    skipRows: 0,
    dateColumn: 'Fecha',
    valueDateColumn: '',
    conceptColumn: 'Concepto',
    referenceColumn: '',
    amountMode: 'single',
    amountColumn: 'Importe',
    debitColumn: '',
    creditColumn: '',
    dateFormat: 'DD/MM/YYYY',
    decimalSeparator: ',',
  },
];

export function detectDelimiter(text: string): string {
  const sample = text.split(/\r?\n/).slice(0, 10).join('\n');
  const counts = [';', ',', '\t'].map((d) => ({ d, n: sample.split(d).length }));
  return counts.sort((a, b) => b.n - a.n)[0].d;
}

/** RFC 4180-ish CSV parser (quotes, escaped quotes, newlines inside quotes). */
export function parseCsv(text: string, delimiter: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = '';
  let quoted = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (quoted) {
      if (ch === '"') {
        if (text[i + 1] === '"') {
          cell += '"';
          i++;
        } else quoted = false;
      } else cell += ch;
    } else if (ch === '"') quoted = true;
    else if (ch === delimiter) {
      row.push(cell);
      cell = '';
    } else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && text[i + 1] === '\n') i++;
      row.push(cell);
      rows.push(row);
      row = [];
      cell = '';
    } else cell += ch;
  }
  if (cell !== '' || row.length > 0) {
    row.push(cell);
    rows.push(row);
  }
  return rows.filter((r) => r.some((c) => c.trim() !== ''));
}

export async function readXlsx(file: File): Promise<Cell[][]> {
  const { readSheet } = await import('read-excel-file/browser');
  const rows = (await readSheet(file)) as unknown as Cell[][];
  return rows.filter((r) => r.some((c) => c !== null && String(c).trim() !== ''));
}

const pad = (n: number) => String(n).padStart(2, '0');

function parseDate(cell: Cell, format: ImportTemplate['dateFormat']): string | null {
  if (cell instanceof Date) return `${cell.getFullYear()}-${pad(cell.getMonth() + 1)}-${pad(cell.getDate())}`;
  const s = String(cell ?? '').trim();
  if (!s) return null;
  let y: number;
  let m: number;
  let d: number;
  const parts = s.split(/[/\-. ]/).map(Number);
  if (parts.length < 3 || parts.some((p) => Number.isNaN(p))) return null;
  if (/^\d{4}-\d{1,2}-\d{1,2}/.test(s) || format === 'YYYY-MM-DD') [y, m, d] = parts;
  else if (format === 'MM/DD/YYYY') [m, d, y] = parts;
  else [d, m, y] = parts;
  if (y < 100) y += 2000;
  const iso = `${y}-${pad(m)}-${pad(d)}`;
  const date = new Date(`${iso}T12:00:00`);
  return Number.isNaN(date.getTime()) || date.toISOString().slice(0, 10) !== iso ? null : iso;
}

function parseTemplatedAmount(cell: Cell, decimal: ',' | '.', factor: number): number | null {
  if (typeof cell === 'number') return Number.isFinite(cell) ? Math.round(cell * factor) : null;
  let s = String(cell ?? '').trim();
  if (!s) return null;
  const negative = /^-|^\(.*\)$|-$/.test(s.replace(/\s/g, ''));
  s = s.replace(/[^\d.,]/g, '');
  s = decimal === ',' ? s.replace(/\./g, '').replace(',', '.') : s.replace(/,/g, '');
  const n = Number(s);
  if (!s || !Number.isFinite(n)) return null;
  const minor = Math.round(n * factor);
  return negative ? -minor : minor;
}

export function headerOf(rows: Cell[][], skipRows: number): string[] {
  return (rows[skipRows] ?? []).map((c, i) => String(c ?? '').trim() || `#${i + 1}`);
}

export function applyTemplate(rows: Cell[][], tpl: TemplateDraft, factor: number): ParsedStatement {
  const header = headerOf(rows, tpl.skipRows);
  const col = (name: string) => (name ? header.indexOf(name) : -1);
  const iDate = col(tpl.dateColumn);
  const iValue = col(tpl.valueDateColumn);
  const iConcept = col(tpl.conceptColumn);
  const iRef = col(tpl.referenceColumn);
  const iAmount = col(tpl.amountColumn);
  const iDebit = col(tpl.debitColumn);
  const iCredit = col(tpl.creditColumn);
  const errors: ParsedStatement['errors'] = [];
  const missing =
    iDate < 0 || iConcept < 0 || (tpl.amountMode === 'single' ? iAmount < 0 : iDebit < 0 && iCredit < 0);
  if (missing) return { lines: [], errors: [{ row: tpl.skipRows + 1, message: 'import.errors.mapping' }] };

  const lines: ParsedStatement['lines'] = [];
  rows.slice(tpl.skipRows + 1).forEach((r, k) => {
    const rowNumber = tpl.skipRows + 2 + k;
    const date = parseDate(r[iDate], tpl.dateFormat);
    let cents: number | null;
    if (tpl.amountMode === 'single') cents = parseTemplatedAmount(r[iAmount], tpl.decimalSeparator, factor);
    else {
      const debit = iDebit >= 0 ? parseTemplatedAmount(r[iDebit], tpl.decimalSeparator, factor) : null;
      const credit = iCredit >= 0 ? parseTemplatedAmount(r[iCredit], tpl.decimalSeparator, factor) : null;
      cents = (credit ? Math.abs(credit) : 0) - (debit ? Math.abs(debit) : 0);
    }
    const concept = String(r[iConcept] ?? '').replace(/\s+/g, ' ').trim();
    if (!date) return errors.push({ row: rowNumber, message: 'import.errors.date' });
    if (cents === null || cents === 0) return errors.push({ row: rowNumber, message: 'import.errors.amount' });
    lines.push({
      date,
      valueDate: iValue >= 0 ? parseDate(r[iValue], tpl.dateFormat) ?? '' : '',
      amountCents: cents,
      concept: (concept || '—').slice(0, 500),
      reference: iRef >= 0 ? String(r[iRef] ?? '').trim().slice(0, 100) : '',
    });
  });
  return { lines, errors };
}
