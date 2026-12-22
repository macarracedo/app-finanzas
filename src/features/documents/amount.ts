import { parseAmount } from '../../lib/format';

/**
 * Extracts a positive amount in minor units (cents) from a filename if present.
 * Prioritizes explicit currency symbols/codes (€, EUR, $, USD), then decimal numbers
 * that do not look like dates (e.g. 2026-03-12).
 */
export function extractAmountFromName(name: string): number | null {
  if (!name) return null;
  // Strip file extension
  const base = name.replace(/\.[a-z0-9]{2,5}$/i, '');

  // 1. Explicit currency marker: e.g. "1.234,56€", "123.45 EUR", "EUR 45,00"
  const currencyPatterns = [
    /(?:€|EUR|USD|\$)\s*(\d{1,3}(?:[.,\s]\d{3})*(?:[.,]\d{2})|\d+(?:[.,]\d{1,2})?)/i,
    /(\d{1,3}(?:[.,\s]\d{3})*(?:[.,]\d{2})|\d+(?:[.,]\d{1,2})?)\s*(?:€|EUR|USD|\$)/i,
  ];
  for (const re of currencyPatterns) {
    const m = base.match(re);
    if (m) {
      const parsed = parseAmount(m[1].replace(/\s/g, ''));
      if (parsed !== null && parsed > 0) return parsed;
    }
  }

  // 2. Decimal amount with 2 decimal digits, avoiding dates (YYYY-MM-DD / DD.MM.YYYY)
  const sanitized = base
    .replace(/\b\d{4}[-_./]\d{2}[-_./]\d{2}\b/g, ' ')
    .replace(/\b\d{2}[-_./]\d{2}[-_./]\d{4}\b/g, ' ');
  const decimalMatches = sanitized.match(/(?:^|[^\d])(\d{1,3}(?:[.,]\d{3})*[.,]\d{2})(?:[^\d]|$)/g);
  if (decimalMatches && decimalMatches.length > 0) {
    const last = decimalMatches[decimalMatches.length - 1].replace(/^[^\d]+|[^\d]+$/g, '');
    const parsed = parseAmount(last);
    if (parsed !== null && parsed > 0) return parsed;
  }

  return null;
}

/**
 * Attempts to read a likely invoice total amount from an uploaded File's text content
 * (works for plain text/XML/CSV and uncompressed text streams inside PDFs).
 * Falls back to filename extraction when nothing is found in the content.
 */
export async function extractAmountFromFile(file: File): Promise<number | null> {
  const fromName = extractAmountFromName(file.name);
  const canInspectText =
    file.size <= 5 * 1024 * 1024 &&
    (file.type.startsWith('text/') ||
      file.type === 'application/pdf' ||
      /\.(pdf|txt|xml|csv|json)$/i.test(file.name));

  if (!canInspectText) return fromName;

  try {
    const text = await file.text();
    const totalKeywords = [
      /(?:importe\s+total|total\s+factura|total\s+a\s+pagar|amount\s+due|grand\s+total|total\s+eur|total)\s*[:\-]?\s*(?:€|EUR|USD|\$)?\s*(\d{1,3}(?:[.,]\d{3})*[.,]\d{2}|\d+[.,]\d{2})/gi,
    ];
    let best: number | null = null;
    for (const re of totalKeywords) {
      let match: RegExpExecArray | null;
      while ((match = re.exec(text)) !== null) {
        const parsed = parseAmount(match[1]);
        if (parsed !== null && parsed > 0) {
          // Prefer the largest keyword-matched total (typically the grand total rather than subtotal/tax)
          if (best === null || parsed > best) best = parsed;
        }
      }
    }
    return best ?? fromName;
  } catch {
    return fromName;
  }
}

/**
 * Safely evaluates a basic arithmetic expression (e.g. "5+6", "10,5*2", "(12+8)/2")
 * and returns the positive result in minor units (cents), or null if invalid.
 * Supports `,` and `.` decimal separators and standard operator precedence. No eval.
 */
export function parseAmountExpression(input: string, factor = 100): number | null {
  const raw = input.trim();
  if (!raw) return null;
  // Fast path: plain number with no operators
  if (!/[+\-*/()]/.test(raw)) {
    const v = parseAmount(raw, factor);
    return v !== null && v > 0 ? v : null;
  }

  // Tokenize numbers, operators, and parentheses
  const tokens: string[] = [];
  let i = 0;
  while (i < raw.length) {
    const ch = raw[i];
    if (/\s/.test(ch)) {
      i++;
      continue;
    }
    if ('+-*/()'.includes(ch)) {
      tokens.push(ch);
      i++;
      continue;
    }
    if (/[\d.,]/.test(ch)) {
      let num = '';
      while (i < raw.length && /[\d.,]/.test(raw[i])) {
        num += raw[i];
        i++;
      }
      tokens.push(num);
      continue;
    }
    // Reject unexpected characters (letters, symbols, etc.)
    return null;
  }

  let pos = 0;
  const peek = () => tokens[pos];
  const consume = () => tokens[pos++];

  function parseExpr(): number | null {
    let left = parseTerm();
    if (left === null) return null;
    while (peek() === '+' || peek() === '-') {
      const op = consume();
      const right = parseTerm();
      if (right === null) return null;
      left = op === '+' ? left + right : left - right;
    }
    return left;
  }

  function parseTerm(): number | null {
    let left = parseFactor();
    if (left === null) return null;
    while (peek() === '*' || peek() === '/') {
      const op = consume();
      const right = parseFactor();
      if (right === null) return null;
      if (op === '/') {
        if (right === 0) return null;
        left = left / right;
      } else {
        left = left * right;
      }
    }
    return left;
  }

  function parseFactor(): number | null {
    const tok = peek();
    if (!tok) return null;
    if (tok === '+') {
      consume();
      return parseFactor();
    }
    if (tok === '-') {
      consume();
      const v = parseFactor();
      return v === null ? null : -v;
    }
    if (tok === '(') {
      consume();
      const v = parseExpr();
      if (v === null || consume() !== ')') return null;
      return v;
    }
    consume();
    const scaled = parseAmount(tok, factor);
    return scaled === null ? null : scaled / factor;
  }

  const value = parseExpr();
  if (value === null || pos !== tokens.length || !Number.isFinite(value)) return null;
  const cents = Math.round(value * factor);
  return cents > 0 ? cents : null;
}
