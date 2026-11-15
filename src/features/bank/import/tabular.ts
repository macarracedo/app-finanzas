// CSV / Excel parsing and the visual column mapper's transformation.
//
// A bank format is just data: a template that names the columns. Rows before
// the table header (account, period, filters...) are found automatically and
// kept as statement metadata, and an optional balance column lets us check the
// file line by line. Adding another bank means adding a template, not code.
import type { ImportTemplate } from '../../../types';
import type { ParsedStatement } from './adapters';
import { checkBalances, emptyInfo, extractPreamble, normalizeLabel } from './statement';

export type Cell = string | number | boolean | Date | null;
export type TemplateDraft = Omit<ImportTemplate, 'id' | 'createdAt'>;
export type BuiltinTemplate = TemplateDraft & {
  id: string;
  /** Recognised automatically when every named column is in the file. */
  autoDetect?: boolean;
  uncalibrated?: boolean;
};

export const BUILTIN_TEMPLATES: BuiltinTemplate[] = [
  {
    // Calibrated with a real "Movimientos" export from ABANCA online banking:
    // IBAN, "CONSULTAR POR", "PERIODO" and "TIPO OPERACIÓN" rows, then the table.
    id: 'builtin-abanca-csv',
    name: 'CSV ABANCA',
    autoDetect: true,
    delimiter: ';',
    skipRows: 0,
    dateColumn: 'F. OPERACIÓN',
    valueDateColumn: 'F. VALOR',
    conceptColumn: 'DESCRIPCIÓN',
    referenceColumn: 'REFERENCIA',
    amountMode: 'single',
    amountColumn: 'IMPORTE',
    debitColumn: '',
    creditColumn: '',
    balanceColumn: 'SALDO',
    operationTypeColumn: 'TIPO OPERACIÓN',
    currencyColumn: 'DIVISA',
    // ISO dates (2026-05-20) are recognised whatever the format says; this also accepts 20/05/2026.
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
    balanceColumn: 'Saldo',
    operationTypeColumn: '',
    currencyColumn: '',
    dateFormat: 'DD/MM/YYYY',
    decimalSeparator: ',',
  },
];

/** Strips the builtin-only flags, leaving what can be edited and saved. */
export function toDraft(t: TemplateDraft & { id?: string; autoDetect?: boolean; uncalibrated?: boolean; createdAt?: unknown }): TemplateDraft {
  return {
    name: t.name,
    delimiter: t.delimiter,
    skipRows: t.skipRows,
    dateColumn: t.dateColumn,
    valueDateColumn: t.valueDateColumn,
    conceptColumn: t.conceptColumn,
    referenceColumn: t.referenceColumn,
    amountMode: t.amountMode,
    amountColumn: t.amountColumn,
    debitColumn: t.debitColumn,
    creditColumn: t.creditColumn,
    balanceColumn: t.balanceColumn ?? '',
    operationTypeColumn: t.operationTypeColumn ?? '',
    currencyColumn: t.currencyColumn ?? '',
    dateFormat: t.dateFormat,
    decimalSeparator: t.decimalSeparator,
  };
}

export function detectDelimiter(text: string): string {
  const sample = text.split(/\r?\n/).slice(0, 15).join('\n');
  const counts = [';', ',', '\t'].map((d) => ({ d, n: sample.split(d).length }));
  return counts.sort((a, b) => b.n - a.n)[0].d;
}

/** RFC 4180-ish CSV parser (quotes, escaped quotes, newlines inside quotes). Drops blank rows. */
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
const isoOf = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const text = (c: Cell) => (c instanceof Date ? isoOf(c) : String(c ?? '').trim());

export function parseDate(cell: Cell, format: ImportTemplate['dateFormat']): string | null {
  if (cell instanceof Date) return isoOf(cell);
  const s = String(cell ?? '').trim();
  if (!s) return null;
  let y: number;
  let m: number;
  let d: number;
  const parts = s.split(/[/\-. ]/).filter(Boolean).slice(0, 3).map(Number);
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

export function headerOf(rows: Cell[][], headerRow: number): string[] {
  return (rows[headerRow] ?? []).map((c, i) => text(c) || `#${i + 1}`);
}

/** Index of `name` in the header, ignoring case, accents and punctuation. */
export function findColumn(header: string[], name: string | undefined): number {
  if (!name) return -1;
  const target = normalizeLabel(name);
  return header.findIndex((h) => normalizeLabel(h) === target);
}

function requiredColumns(tpl: TemplateDraft): string[] {
  const amount = tpl.amountMode === 'single' ? [tpl.amountColumn] : [tpl.debitColumn || tpl.creditColumn];
  return [tpl.dateColumn, tpl.conceptColumn, ...amount].filter(Boolean);
}

function allColumns(tpl: TemplateDraft): string[] {
  return [
    tpl.dateColumn,
    tpl.valueDateColumn,
    tpl.conceptColumn,
    tpl.referenceColumn,
    ...(tpl.amountMode === 'single' ? [tpl.amountColumn] : [tpl.debitColumn, tpl.creditColumn]),
    tpl.balanceColumn,
    tpl.operationTypeColumn,
    tpl.currencyColumn,
  ].filter((c): c is string => !!c);
}

/**
 * Row that holds the table header: the template's own `skipRows` if the
 * columns are there, otherwise the first row (of the first 60) that contains
 * every required column. Banks change how many info rows they put on top.
 */
export function detectHeaderRow(rows: Cell[][], tpl: TemplateDraft, strict = false): number | null {
  const wanted = strict ? allColumns(tpl) : requiredColumns(tpl);
  if (wanted.length === 0) return null;
  const fits = (r: number) => {
    const header = headerOf(rows, r);
    return wanted.every((c) => findColumn(header, c) >= 0);
  };
  if (rows[tpl.skipRows] && fits(tpl.skipRows)) return tpl.skipRows;
  for (let r = 0; r < Math.min(rows.length, 60); r++) if (fits(r)) return r;
  return null;
}

/** First template that recognises the file by all of its columns (bank formats and saved templates). */
export function matchTemplate<T extends TemplateDraft & { autoDetect?: boolean }>(rows: Cell[][], templates: T[]): T | null {
  return templates.find((t) => t.autoDetect && allColumns(t).length >= 3 && detectHeaderRow(rows, t, true) !== null) ?? null;
}

/** Rewrites the template's column names to the exact spelling used in this file. */
export function resolveColumns(tpl: TemplateDraft, header: string[]): TemplateDraft {
  const fix = (name: string | undefined) => {
    const i = findColumn(header, name);
    return i >= 0 ? header[i] : name ?? '';
  };
  return {
    ...tpl,
    dateColumn: fix(tpl.dateColumn),
    valueDateColumn: fix(tpl.valueDateColumn),
    conceptColumn: fix(tpl.conceptColumn),
    referenceColumn: fix(tpl.referenceColumn),
    amountColumn: fix(tpl.amountColumn),
    debitColumn: fix(tpl.debitColumn),
    creditColumn: fix(tpl.creditColumn),
    balanceColumn: fix(tpl.balanceColumn),
    operationTypeColumn: fix(tpl.operationTypeColumn),
    currencyColumn: fix(tpl.currencyColumn),
  };
}

export function applyTemplate(rows: Cell[][], tpl: TemplateDraft, factor: number): ParsedStatement {
  const headerRow = detectHeaderRow(rows, tpl) ?? tpl.skipRows;
  const header = headerOf(rows, headerRow);
  const col = (name: string | undefined) => findColumn(header, name);
  const iDate = col(tpl.dateColumn);
  const iValue = col(tpl.valueDateColumn);
  const iConcept = col(tpl.conceptColumn);
  const iRef = col(tpl.referenceColumn);
  const iAmount = col(tpl.amountColumn);
  const iDebit = col(tpl.debitColumn);
  const iCredit = col(tpl.creditColumn);
  const iBalance = col(tpl.balanceColumn);
  const iType = col(tpl.operationTypeColumn);
  const iCurrency = col(tpl.currencyColumn);
  const errors: ParsedStatement['errors'] = [];
  const missing =
    iDate < 0 || iConcept < 0 || (tpl.amountMode === 'single' ? iAmount < 0 : iDebit < 0 && iCredit < 0);
  if (missing) {
    return { lines: [], errors: [{ row: headerRow + 1, message: 'import.errors.mapping' }], skipped: 0, info: emptyInfo() };
  }

  const lines: ParsedStatement['lines'] = [];
  const currencies = new Set<string>();
  let skipped = 0;
  rows.slice(headerRow + 1).forEach((r, k) => {
    const rowNumber = headerRow + 2 + k;
    const date = parseDate(r[iDate], tpl.dateFormat);
    let cents: number | null;
    if (tpl.amountMode === 'single') cents = parseTemplatedAmount(r[iAmount], tpl.decimalSeparator, factor);
    else {
      const debit = iDebit >= 0 ? parseTemplatedAmount(r[iDebit], tpl.decimalSeparator, factor) : null;
      const credit = iCredit >= 0 ? parseTemplatedAmount(r[iCredit], tpl.decimalSeparator, factor) : null;
      cents = debit === null && credit === null ? null : (credit ? Math.abs(credit) : 0) - (debit ? Math.abs(debit) : 0);
    }
    const concept = text(r[iConcept]).replace(/\s+/g, ' ');
    if (!date) return errors.push({ row: rowNumber, message: 'import.errors.date' });
    if (cents === null) return errors.push({ row: rowNumber, message: 'import.errors.amount' });
    if (cents === 0) {
      skipped++; // no money moved: "account opening", informative rows...
      return;
    }
    if (iCurrency >= 0 && text(r[iCurrency])) currencies.add(text(r[iCurrency]).toUpperCase());
    const balance = iBalance >= 0 ? parseTemplatedAmount(r[iBalance], tpl.decimalSeparator, factor) : null;
    lines.push({
      date,
      valueDate: iValue >= 0 ? parseDate(r[iValue], tpl.dateFormat) ?? '' : '',
      amountCents: cents,
      concept: (concept || '—').slice(0, 500),
      reference: iRef >= 0 ? text(r[iRef]).slice(0, 100) : '',
      ...(balance !== null ? { balanceCents: balance } : {}),
      ...(iType >= 0 && text(r[iType]) ? { operationType: text(r[iType]).slice(0, 100) } : {}),
    });
  });

  const preamble = extractPreamble(
    rows.slice(0, headerRow).map((r) => r.map(text)),
    (s) => parseDate(s, tpl.dateFormat),
  );
  const dates = lines.map((l) => l.date).sort();
  return {
    lines,
    errors,
    skipped,
    info: {
      ...emptyInfo(),
      ...preamble,
      periodFrom: preamble.periodFrom || dates[0] || '',
      periodTo: preamble.periodTo || dates.at(-1) || '',
      currency: [...currencies].join(', '),
      ...checkBalances(lines),
    },
  };
}
