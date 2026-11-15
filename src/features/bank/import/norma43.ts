// Parser for AEB "Norma 43" / Cuaderno 43 statements (Spanish banking standard).
// Fixed-width 80-character records:
//   11 account header · 22 movement · 23 complementary concept · 24 currency
//   equivalence · 33 account totals · 88 end of file.
import type { ParsedStatement } from './adapters';
import type { BankLineInput } from '../service';
import { checkBalances, emptyInfo } from './statement';

const field = (line: string, from: number, to: number) => line.slice(from - 1, to);

function yymmdd(s: string): string | null {
  if (!/^\d{6}$/.test(s)) return null;
  const yy = Number(s.slice(0, 2));
  const year = yy >= 70 ? 1900 + yy : 2000 + yy;
  const iso = `${year}-${s.slice(2, 4)}-${s.slice(4, 6)}`;
  const d = new Date(`${iso}T12:00:00`);
  return Number.isNaN(d.getTime()) || d.toISOString().slice(0, 10) !== iso ? null : iso;
}

/** Amount with 2 implied decimals, converted to the currency's minor units. */
function amount(digits: string, factor: number): number | null {
  if (!/^\d{14}$/.test(digits)) return null;
  return Math.round((Number(digits) / 100) * factor);
}

/** Decodes the file as Windows-1252 (the usual Norma 43 encoding), UTF-8 if it looks like it. */
export function decodeStatement(buffer: ArrayBuffer): string {
  const utf8 = new TextDecoder('utf-8', { fatal: false }).decode(buffer);
  if (!utf8.includes('�')) return utf8;
  return new TextDecoder('windows-1252').decode(buffer);
}

/** ISO 4217 numeric → alphabetic, for the currencies a Spanish account may use. */
const CURRENCIES: Record<string, string> = { '978': 'EUR', '840': 'USD', '826': 'GBP', '756': 'CHF' };

export function parseNorma43(text: string, factor = 100): ParsedStatement {
  const rows = text.split(/\r?\n/).map((l) => l.replace(/\r$/, ''));
  const lines: (BankLineInput & { extra: string[] })[] = [];
  const errors: ParsedStatement['errors'] = [];
  const info = emptyInfo();
  let opening: number | null = null;
  let closing: number | null = null;
  let skipped = 0;
  let current: (BankLineInput & { extra: string[] }) | null = null;

  rows.forEach((raw, i) => {
    if (!raw.trim()) return;
    const line = raw.padEnd(80, ' ');
    const type = line.slice(0, 2);
    switch (type) {
      case '11': {
        const entity = field(line, 3, 6);
        const office = field(line, 7, 10);
        const account = field(line, 11, 20);
        info.accountLabel = `${entity} ${office} ${account}`;
        info.periodFrom = yymmdd(field(line, 21, 26)) ?? '';
        info.periodTo = yymmdd(field(line, 27, 32)) ?? '';
        info.holder = field(line, 52, 77).trim();
        info.currency = CURRENCIES[field(line, 48, 50)] ?? '';
        const initial = amount(field(line, 34, 47), factor);
        if (initial !== null) opening = field(line, 33, 33) === '1' ? -initial : initial; // 1 = deudor
        break;
      }
      case '22': {
        const date = yymmdd(field(line, 11, 16));
        const valueDate = yymmdd(field(line, 17, 22)) ?? '';
        const value = amount(field(line, 29, 42), factor);
        const sign = field(line, 28, 28);
        if (date && value === 0) {
          skipped++;
          current = null;
          break;
        }
        if (!date || value === null || (sign !== '1' && sign !== '2')) {
          errors.push({ row: i + 1, message: 'import.errors.n43Movement' });
          current = null;
          break;
        }
        const nonZero = (s: string) => (/^0*$/.test(s) ? '' : s);
        const reference1 = nonZero(field(line, 53, 64).trim());
        const reference2 = field(line, 65, 80).trim();
        const documentNumber = nonZero(field(line, 43, 52).trim());
        current = {
          date,
          valueDate,
          amountCents: sign === '1' ? -value : value, // 1 = debe (cargo), 2 = haber (abono)
          concept: '',
          reference: reference1 || documentNumber,
          extra: reference2 ? [reference2] : [],
        };
        lines.push(current);
        break;
      }
      case '23': {
        if (current) {
          for (const part of [field(line, 5, 42), field(line, 43, 80)]) if (part.trim()) current.extra.push(part.trim());
        }
        break;
      }
      case '33': {
        // 59: sign of the final balance (1 = deudor), 60-73: final balance.
        const final = amount(field(line, 60, 73), factor);
        if (final !== null) closing = field(line, 59, 59) === '1' ? -final : final;
        current = null;
        break;
      }
      case '24':
      case '88':
        current = type === '24' ? current : null;
        break;
      default:
        errors.push({ row: i + 1, message: 'import.errors.n43Record' });
    }
  });

  const out = lines.map(({ extra, ...l }) => ({
    ...l,
    concept: (extra.join(' ').replace(/\s+/g, ' ').trim() || l.reference || '—').slice(0, 500),
  }));
  return {
    lines: out,
    errors,
    skipped,
    info: { ...info, ...checkBalances(out, { opening, closing }) },
  };
}
