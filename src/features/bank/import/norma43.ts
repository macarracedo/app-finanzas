// Parser for AEB "Norma 43" / Cuaderno 43 statements (Spanish banking standard).
// Fixed-width 80-character records:
//   11 account header · 22 movement · 23 complementary concept · 24 currency
//   equivalence · 33 account totals · 88 end of file.
import type { ParsedStatement } from './adapters';
import type { BankLineInput } from '../service';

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

export function parseNorma43(text: string, factor = 100): ParsedStatement {
  const rows = text.split(/\r?\n/).map((l) => l.replace(/\r$/, ''));
  const lines: (BankLineInput & { extra: string[] })[] = [];
  const errors: ParsedStatement['errors'] = [];
  const info: Record<string, string> = {};
  let current: (BankLineInput & { extra: string[] }) | null = null;

  rows.forEach((raw, i) => {
    if (!raw.trim()) return;
    const line = raw.padEnd(80, ' ');
    const type = line.slice(0, 2);
    switch (type) {
      case '11': {
        info.bank = field(line, 3, 6);
        info.office = field(line, 7, 10);
        info.account = field(line, 11, 20);
        info.from = yymmdd(field(line, 21, 26)) ?? '';
        info.to = yymmdd(field(line, 27, 32)) ?? '';
        info.name = field(line, 52, 77).trim();
        const initial = amount(field(line, 34, 47), factor);
        if (initial !== null) info.initialBalance = String(field(line, 33, 33) === '1' ? -initial : initial);
        break;
      }
      case '22': {
        const date = yymmdd(field(line, 11, 16));
        const valueDate = yymmdd(field(line, 17, 22)) ?? '';
        const value = amount(field(line, 29, 42), factor);
        const sign = field(line, 28, 28);
        if (!date || value === null || value === 0 || (sign !== '1' && sign !== '2')) {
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
      case '24':
      case '33':
      case '88':
        current = type === '24' ? current : null;
        break;
      default:
        errors.push({ row: i + 1, message: 'import.errors.n43Record' });
    }
  });

  return {
    lines: lines.map(({ extra, ...l }) => ({
      ...l,
      concept: (extra.join(' ').replace(/\s+/g, ' ').trim() || l.reference || '—').slice(0, 500),
    })),
    errors,
    info,
  };
}
