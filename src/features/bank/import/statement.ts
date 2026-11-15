// Format-independent statement metadata: what the bank says about the file
// (account, period, currency, balances) and the checks we can run with it.
// Every adapter (Norma 43, CSV/Excel templates, future PSD2) fills a
// StatementInfo so the preview, the bank_imports record and the balance
// checks work the same way for any bank.
import { isValidIban, normalizeIban } from '../../../lib/format';
import type { BankLineInput } from '../service';

export interface StatementInfo {
  iban: string;
  /** Account label when there is no IBAN (e.g. Norma 43 entity · office · account). */
  accountLabel: string;
  holder: string;
  periodFrom: string;
  periodTo: string;
  /** ISO 4217 code, '' if the file does not say. */
  currency: string;
  openingBalanceCents: number | null;
  closingBalanceCents: number | null;
  /** Date of the movement the closing balance refers to. */
  closingDate: string;
  /** 'ok': balances chain; 'breaks': some lines do not chain; 'unknown': no balances in the file. */
  balanceCheck: 'ok' | 'breaks' | 'unknown';
  /** Dates of the lines whose running balance does not follow from the previous one. */
  balanceBreakDates: string[];
  /** Raw key/value pairs found before the table (or in the file header). */
  fields: Record<string, string>;
}

export function emptyInfo(): StatementInfo {
  return {
    iban: '',
    accountLabel: '',
    holder: '',
    periodFrom: '',
    periodTo: '',
    currency: '',
    openingBalanceCents: null,
    closingBalanceCents: null,
    closingDate: '',
    balanceCheck: 'unknown',
    balanceBreakDates: [],
    fields: {},
  };
}

/** Case-, accent- and punctuation-insensitive form used to compare column names and labels. */
export function normalizeLabel(s: string): string {
  return s
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLocaleUpperCase('en')
    .replace(/[^A-Z0-9]+/g, ' ')
    .trim();
}

const IBAN_CANDIDATE = /\b[A-Z]{2}\d{2}(?:\s?[A-Z0-9]{4}){2,7}(?:\s?[A-Z0-9]{1,4})?\b/;
const DATE_TOKEN = /\d{4}-\d{2}-\d{2}|\d{1,2}[/.-]\d{1,2}[/.-]\d{2,4}/g;

export function findIban(text: string): string {
  const m = text.toLocaleUpperCase('en').match(IBAN_CANDIDATE);
  if (!m) return '';
  const iban = normalizeIban(m[0]);
  return isValidIban(iban) ? iban : '';
}

/**
 * Reads the rows that precede the movements table. Banks put the account, the
 * period and the filters used for the export there, usually as "LABEL:;value"
 * rows or as a single cell. Works for any bank: nothing here is ABANCA-specific.
 */
export function extractPreamble(rows: unknown[][], parseDate: (s: string) => string | null): Partial<StatementInfo> {
  const fields: Record<string, string> = {};
  let iban = '';
  let periodFrom = '';
  let periodTo = '';
  rows.forEach((r, i) => {
    const cells = r.map((c) => String(c ?? '').trim()).filter(Boolean);
    if (cells.length === 0) return;
    let label: string;
    let value: string;
    if (cells.length === 1) {
      const colon = cells[0].indexOf(':');
      label = colon > 0 ? cells[0].slice(0, colon) : '';
      value = colon > 0 ? cells[0].slice(colon + 1).trim() : cells[0];
    } else {
      label = cells[0];
      value = cells.slice(1).join(' ');
    }
    label = label.replace(/[:\s]+$/, '').trim();
    const foundIban = findIban(cells.join(' '));
    if (foundIban && !iban) {
      iban = foundIban;
      if (!label) label = 'IBAN';
    }
    const dates = (value.match(DATE_TOKEN) ?? []).map(parseDate).filter((d): d is string => !!d);
    if (dates.length >= 2 && !periodFrom) {
      [periodFrom, periodTo] = dates[0] <= dates[1] ? [dates[0], dates[1]] : [dates[1], dates[0]];
    }
    const key = (label || `#${i + 1}`).slice(0, 60);
    if (Object.keys(fields).length < 30) fields[key] = value.slice(0, 200);
  });
  return { iban, periodFrom, periodTo, fields };
}

/**
 * Verifies the bank's running balance line by line (in either file order) or,
 * when the file only gives opening/closing totals, the overall sum.
 */
export function checkBalances(
  lines: BankLineInput[],
  totals: { opening: number | null; closing: number | null } = { opening: null, closing: null },
): Pick<StatementInfo, 'openingBalanceCents' | 'closingBalanceCents' | 'closingDate' | 'balanceCheck' | 'balanceBreakDates'> {
  const unknown = {
    openingBalanceCents: totals.opening,
    closingBalanceCents: totals.closing,
    closingDate: '',
    balanceCheck: 'unknown' as const,
    balanceBreakDates: [],
  };
  if (lines.length === 0) return unknown;

  const withBalance = lines.every((l) => typeof l.balanceCents === 'number');
  if (withBalance) {
    const bal = (i: number) => lines[i].balanceCents as number;
    const amt = (i: number) => lines[i].amountCents;
    const asc: number[] = [];
    const desc: number[] = [];
    for (let i = 1; i < lines.length; i++) {
      if (bal(i - 1) + amt(i) !== bal(i)) asc.push(i);
      if (bal(i) + amt(i - 1) !== bal(i - 1)) desc.push(i - 1);
    }
    const ascending = asc.length <= desc.length;
    const breaks = ascending ? asc : desc;
    const first = ascending ? 0 : lines.length - 1;
    const last = ascending ? lines.length - 1 : 0;
    return {
      openingBalanceCents: bal(first) - amt(first),
      closingBalanceCents: bal(last),
      closingDate: lines[last].date,
      balanceCheck: breaks.length === 0 ? 'ok' : 'breaks',
      balanceBreakDates: breaks.map((i) => lines[i].date),
    };
  }

  if (totals.opening !== null && totals.closing !== null) {
    const sum = lines.reduce((s, l) => s + l.amountCents, 0);
    const closingDate = lines.map((l) => l.date).sort().at(-1) ?? '';
    return {
      openingBalanceCents: totals.opening,
      closingBalanceCents: totals.closing,
      closingDate,
      balanceCheck: totals.opening + sum === totals.closing ? 'ok' : 'breaks',
      balanceBreakDates: totals.opening + sum === totals.closing ? [] : [closingDate],
    };
  }
  return unknown;
}

/** Balance of the app's Level 1 lines up to (and including) a date. */
export function balanceUpTo(lines: { date: string; amountCents: number }[], date: string, inclusive = true): number {
  return lines.reduce((s, l) => ((inclusive ? l.date <= date : l.date < date) ? s + l.amountCents : s), 0);
}
