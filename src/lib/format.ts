// Money and date helpers. Everything locale/currency dependent reads from
// OrganizationSettings (passed in), never from hardcoded values.

export interface Money {
  /** 10^fractionDigits of the currency (100 for EUR). */
  factor: number;
  digits: number;
  format: (minor: number) => string;
  formatSigned: (minor: number) => string;
  /** Parses user input into positive minor units, or null. */
  parse: (input: string) => number | null;
  /** Parses a possibly negative amount (bank lines), or null. */
  parseSigned: (input: string) => number | null;
  toInput: (minor: number) => string;
}

export function makeMoney(currency: string, locale: string): Money {
  let nf: Intl.NumberFormat;
  try {
    nf = new Intl.NumberFormat(locale, {
      style: 'currency',
      currency,
      useGrouping: 'always',
    } as unknown as Intl.NumberFormatOptions);
  } catch {
    nf = new Intl.NumberFormat('es-ES', {
      style: 'currency',
      currency: 'EUR',
      useGrouping: 'always',
    } as unknown as Intl.NumberFormatOptions);
  }
  const digits = nf.resolvedOptions().maximumFractionDigits ?? 2;
  const factor = 10 ** digits;
  const decimalSep = (1.5).toLocaleString(locale).includes(',') ? ',' : '.';
  return {
    factor,
    digits,
    format: (minor) => nf.format(minor / factor),
    formatSigned: (minor) => (minor > 0 ? '+' : '') + nf.format(minor / factor),
    parse: (input) => {
      const v = parseAmount(input, factor);
      return v !== null && v > 0 ? v : null;
    },
    parseSigned: (input) => {
      const v = parseAmount(input, factor);
      return v !== null && v !== 0 ? v : null;
    },
    toInput: (minor) => (minor / factor).toFixed(digits).replace('.', decimalSep),
  };
}

/** Formats a plain quantity/number with a mandatory thousands separator (e.g. 1000 -> 1.000). */
export function formatNumber(value: number, locale = 'es-ES'): string {
  try {
    return new Intl.NumberFormat(locale, {
      useGrouping: 'always',
      maximumFractionDigits: 4,
    } as unknown as Intl.NumberFormatOptions).format(value);
  } catch {
    return new Intl.NumberFormat('es-ES', {
      useGrouping: 'always',
      maximumFractionDigits: 4,
    } as unknown as Intl.NumberFormatOptions).format(value);
  }
}

/**
 * Accepts "1.234,56", "1,234.56", "1234.5", "-12,30", "12 €"...
 * The last separator followed by 1-2 digits is the decimal separator;
 * followed by 3 digits it is treated as a thousands separator.
 */
export function parseAmount(input: string, factor = 100): number | null {
  const raw = input.trim();
  const negative = /^-|^\(.*\)$|-$/.test(raw.replace(/\s/g, ''));
  let s = raw.replace(/[^\d.,]/g, '');
  if (!/\d/.test(s)) return null;
  const last = Math.max(s.lastIndexOf(','), s.lastIndexOf('.'));
  let intPart = s;
  let fracPart = '';
  if (last >= 0) {
    const after = s.slice(last + 1);
    if (after.length > 0 && after.length <= 2) {
      intPart = s.slice(0, last);
      fracPart = after;
    }
  }
  intPart = intPart.replace(/[.,]/g, '');
  s = `${intPart || '0'}.${fracPart || '0'}`;
  const value = Number(s);
  if (!Number.isFinite(value)) return null;
  const minor = Math.round(value * factor);
  if (!Number.isSafeInteger(minor)) return null;
  return negative ? -minor : minor;
}

// Dates ----------------------------------------------------------------------

export function todayISO(): string {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

export function isISODate(s: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s)) return false;
  const d = new Date(`${s}T12:00:00`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === s;
}

export function formatDate(iso: string, locale: string): string {
  if (!iso) return '';
  const d = new Date(`${iso}T12:00:00`);
  return Number.isNaN(d.getTime()) ? iso : d.toLocaleDateString(locale);
}

export function yearOf(iso: string): string {
  return iso.slice(0, 4);
}

// Misc -------------------------------------------------------------------------

export function initials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return '?';
  return (parts[0][0] + (parts.length > 1 ? parts[parts.length - 1][0] : '')).toUpperCase();
}

/** Preferred display name for a contact: nickname when present, otherwise legal/full name. */
export function contactDisplayName(c?: { nickname?: string; name?: string } | null): string {
  if (!c) return '';
  return c.nickname?.trim() || c.name?.trim() || '';
}

export function byDateDesc<T extends { date: string }>(a: T, b: T): number {
  return a.date < b.date ? 1 : a.date > b.date ? -1 : 0;
}

/** Normalizes an IBAN (no spaces, upper case). */
export function normalizeIban(iban: string): string {
  return iban.replace(/\s+/g, '').toUpperCase();
}

/** ISO 13616 mod-97 check. Empty string is considered valid (optional). */
export function isValidIban(iban: string): boolean {
  const s = normalizeIban(iban);
  if (s === '') return true;
  if (!/^[A-Z]{2}\d{2}[A-Z0-9]{10,30}$/.test(s)) return false;
  const rearranged = s.slice(4) + s.slice(0, 4);
  let remainder = 0;
  for (const ch of rearranged) {
    const code = ch >= 'A' && ch <= 'Z' ? String(ch.charCodeAt(0) - 55) : ch;
    for (const digit of code) remainder = (remainder * 10 + Number(digit)) % 97;
  }
  return remainder === 1;
}

export function formatIban(iban: string): string {
  return normalizeIban(iban).replace(/(.{4})/g, '$1 ').trim();
}

export function maskIban(iban: string): string {
  const s = normalizeIban(iban);
  if (s.length < 8) return s;
  return `${s.slice(0, 4)} •••• •••• ${s.slice(-4)}`;
}

export function isHttpUrl(s: string): boolean {
  return /^https?:\/\/\S+$/i.test(s.trim());
}

const ES_BANK_CODES: Record<string, string> = {
  '0049': 'Banco Santander',
  '0073': 'Openbank',
  '0081': 'Banco Sabadell',
  '0128': 'Bankinter',
  '0182': 'BBVA',
  '0186': 'Banco Mediolanum',
  '0239': 'EVO Banco',
  '1465': 'ING',
  '1563': 'N26',
  '2080': 'Abanca',
  '2085': 'Ibercaja',
  '2095': 'Kutxabank',
  '2100': 'CaixaBank',
  '2103': 'Unicaja',
  '3035': 'Laboral Kutxa',
  '3058': 'Cajamar',
};

/** Guesses bank name from a Spanish IBAN (ESkk BBBB ...). */
export function guessBankNameFromIban(iban: string): string {
  const clean = iban.replace(/\s+/g, '').toUpperCase();
  if (clean.startsWith('ES') && clean.length >= 8) {
    const bankCode = clean.slice(4, 8);
    return ES_BANK_CODES[bankCode] ?? '';
  }
  return '';
}
