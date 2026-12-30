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
    const { extractTextFromBlob } = await import('./pdfText');
    const text = await extractTextFromBlob(file, file.type, file.name);
    if (!text) return fromName;
    const totalKeywords = [
      /(?:total\s+factura|importe\s+total|total\s+a\s+pagar|amount\s+due|grand\s+total|total\s+eur|total)\s*[:\-]?\s*(?:€|EUR|USD|\$)?\s*(\d{1,3}(?:[.,]\d{3})*[.,]\d{2}|\d+[.,]\d{2})/gi,
    ];
    let best: number | null = null;
    for (const re of totalKeywords) {
      let match: RegExpExecArray | null;
      while ((match = re.exec(text)) !== null) {
        const parsed = parseAmount(match[1]);
        if (parsed !== null && parsed > 0) {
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

export type InvoiceStage = 'draft' | 'invoice' | 'paid';

export function detectInvoiceStage(fileName: string, drivePath = ''): InvoiceStage {
  const hay = `${fileName} ${drivePath}`
    .toLocaleLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '');
  if (/\b(pagad[ao]|abonad[ao]|cobrad[ao]|paid)\b/.test(hay)) return 'paid';
  if (/\b(borrador|boceto|previa|previo|proforma|draft|preview)\b/.test(hay)) return 'draft';
  return 'invoice';
}

export const INVOICE_NUMBER_RE = /\b(20\d{2})(\d{2,})\b/;

/** Returns the next unique invoice number for `year` in `YYYYXX` format (min 2 sequence digits). */
export function nextInvoiceNumber(year: number | string, existing: Iterable<string>): string {
  const prefix = String(year);
  let maxSeq = 0;
  for (const num of existing) {
    const clean = num.trim();
    if (clean.startsWith(prefix) && /^\d+$/.test(clean)) {
      const seq = Number.parseInt(clean.slice(prefix.length), 10);
      if (Number.isFinite(seq) && seq > maxSeq) maxSeq = seq;
    }
  }
  const next = maxSeq + 1;
  return `${prefix}${String(next).padStart(2, '0')}`;
}

/** Extracts the draft iteration number from a filename (`borrador` -> 1, `borrador - v2` or `borrador v2` -> 2). */
export function extractDraftVersion(fileName: string): number {
  const m = fileName.match(/\b(?:borrador|boceto|previa|previo|proforma|draft|preview)\s*(?:-\s*)?v(\d+)\b/i);
  if (m) {
    const n = Number(m[1]);
    return Number.isFinite(n) && n >= 1 ? n : 1;
  }
  return 1;
}

export function buildStageFileName(fileName: string, target: 'draft' | 'invoice' | 'paid', draftVersion = 1): string {
  const extMatch = fileName.match(/(\.[a-z0-9]{2,5})$/i);
  const ext = extMatch ? extMatch[1] : '.pdf';
  const base = fileName
    .replace(/\.[a-z0-9]{2,5}$/i, '')
    .replace(
      /\s*-\s*(pagad[ao]|abonad[ao]|cobrad[ao]|paid|borrador|boceto|previa|previo|proforma|draft|preview)(\s*-\s*v\d+)?\s*$/i,
      '',
    )
    .trim();
  if (target === 'paid') return `${base} - pagada${ext}`;
  if (target === 'draft') {
    return draftVersion >= 2 ? `${base} - borrador - v${draftVersion}${ext}` : `${base} - borrador${ext}`;
  }
  return `${base}${ext}`;
}

export function invoiceGroupKey(fileName: string, invoiceNumber = ''): string {
  if (invoiceNumber.trim()) {
    return `num:${invoiceNumber.trim().toLowerCase().replace(/\s+/g, '')}`;
  }
  const base = fileName
    .replace(/\.[a-z0-9]{2,5}$/i, '')
    .toLocaleLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/\b(pagad[ao]|abonad[ao]|cobrad[ao]|paid|borrador|boceto|previa|previo|proforma|draft|preview)\b(\s*-\s*v\d+)?/g, ' ')
    .replace(/[_\-\s]+/g, ' ')
    .trim();
  return `name:${base || fileName.toLowerCase()}`;
}

export interface ExtractedInvoiceDetails {
  amountCents: number | null;
  issueDate: string;
  printingDate: string;
  invoiceNumber: string;
  taxId: string;
  recipientName: string;
  recipientAddress: string;
  recipientCity: string;
  issuerName: string;
  issuerTaxId: string;
  issuerAddress: string;
  concept: string;
  iban: string;
}

/**
 * Parses the preferred issued-invoice filename convention:
 *   `<number> - Factura <Company> (<CIF>) - <Concept> [- borrador | - pagada].ext`
 */
function parseStructuredFileName(fileName: string): {
  invoiceNumber: string;
  recipientName: string;
  taxId: string;
  concept: string;
} | null {
  const base = fileName.replace(/\.[a-z0-9]{2,5}$/i, '').trim();
  const parts = base.split(/\s*-\s*/).map((s) => s.trim()).filter(Boolean);
  if (parts.length < 2) return null;

  // Locate the "Factura <Company> (<CIF>)" segment
  const factIdx = parts.findIndex((p) => /^factura\b/i.test(p));
  if (factIdx === -1) return null;

  // Everything before "Factura ..." is the invoice number (e.g. "202601")
  const rawPrefix = factIdx > 0 ? parts.slice(0, factIdx).join('-').trim() : '';
  const invoiceNumber = rawPrefix.match(INVOICE_NUMBER_RE)?.[0] ?? rawPrefix;

  const companySeg = parts[factIdx].replace(/^factura\s*/i, '').trim();
  const cifMatch = companySeg.match(/\(([^)]+)\)/);
  const taxId = cifMatch ? cifMatch[1].replace(/\s+/g, '').toUpperCase() : '';
  const recipientName = companySeg.replace(/\([^)]*\)/g, '').trim();

  // Remaining parts after the company segment, excluding stage keywords ("borrador", "pagada", "v2", etc.)
  const stageRe = /^(?:(?:pagad[ao]|abonad[ao]|cobrad[ao]|paid|borrador|boceto|previa|previo|proforma|draft|preview)(?:\s+v\d+)?|v\d+)$/i;
  const conceptParts = parts.slice(factIdx + 1).filter((p) => !stageRe.test(p));
  const concept = conceptParts.join(' - ').trim();

  return { invoiceNumber, recipientName, taxId, concept };
}

/**
 * Extracts structured metadata from an invoice's filename and optional text content.
 * Pure client-side best-effort helper used when displaying issued invoices that were
 * synced from Drive without manually entered platform metadata.
 */
export function extractInvoiceDetails(fileName: string, text = ''): ExtractedInvoiceDetails {
  const combined = text ? `${text}\n${fileName}` : fileName;
  const structured = parseStructuredFileName(fileName);

  // Amount: prefer text total keywords, fallback to filename
  let amountCents: number | null = null;
  if (text) {
    const totalRe =
      /(?:importe\s+total|total\s+factura|total\s+a\s+pagar|amount\s+due|grand\s+total|total\s+eur|total)\s*[:\-]?\s*(?:€|EUR|USD|\$)?\s*(\d{1,3}(?:[.,]\d{3})*[.,]\d{2}|\d+[.,]\d{2})/gi;
    let m: RegExpExecArray | null;
    while ((m = totalRe.exec(text)) !== null) {
      const parsed = parseAmount(m[1]);
      if (parsed !== null && parsed > 0 && (amountCents === null || parsed > amountCents)) {
        amountCents = parsed;
      }
    }
  }
  if (amountCents === null) amountCents = extractAmountFromName(fileName);

  // Issue date: prioritize explicit label inside document text, then YYYY-MM-DD / YYYYMMDD / DD/MM/YYYY
  let issueDate = '';
  if (text) {
    const labeledIso = text.match(/(?:fecha\s+de\s+emisi[oó]n|fecha\s+factura|issue\s+date|date\s+of\s+issue|fecha)\s*[:\-]?\s*(20\d{2})[-_/.](0[1-9]|1[0-2])[-_/.](0[1-9]|[12]\d|3[01])\b/i);
    const labeledEu = text.match(/(?:fecha\s+de\s+emisi[oó]n|fecha\s+factura|issue\s+date|date\s+of\s+issue|fecha)\s*[:\-]?\s*(0[1-9]|[12]\d|3[01])[/-](0[1-9]|1[0-2])[/-](20\d{2})\b/i);
    if (labeledIso) issueDate = `${labeledIso[1]}-${labeledIso[2]}-${labeledIso[3]}`;
    else if (labeledEu) issueDate = `${labeledEu[3]}-${labeledEu[2]}-${labeledEu[1]}`;
  }
  if (!issueDate) {
    const isoMatch = combined.match(/\b(20\d{2})[-_/.](0[1-9]|1[0-2])[-_/.](0[1-9]|[12]\d|3[01])\b/);
    if (isoMatch) {
      issueDate = `${isoMatch[1]}-${isoMatch[2]}-${isoMatch[3]}`;
    } else {
      const compactMatch = fileName.match(/\b(20\d{2})(0[1-9]|1[0-2])(0[1-9]|[12]\d|3[01])\b/);
      if (compactMatch) {
        issueDate = `${compactMatch[1]}-${compactMatch[2]}-${compactMatch[3]}`;
      } else {
        const euMatch = combined.match(/\b(0[1-9]|[12]\d|3[01])[/-](0[1-9]|1[0-2])[/-](20\d{2})\b/);
        if (euMatch) issueDate = `${euMatch[3]}-${euMatch[2]}-${euMatch[1]}`;
      }
    }
  }

  // Invoice number: structured filename takes priority, then YYYYXX format, then generic pattern
  let invoiceNumber = structured?.invoiceNumber ?? '';
  if (!invoiceNumber) {
    const seqMatch = fileName.match(INVOICE_NUMBER_RE);
    if (seqMatch) {
      invoiceNumber = seqMatch[0];
    } else {
      const numMatch = combined.match(/(?:factura|invoice|n[º°.]|num\.?|ref\.?)\s*[:#\-]?\s*([A-Z0-9]{1,6}[-/][A-Z0-9-/]{2,20}|20\d{2}[-/]\d{1,6})/i);
      if (numMatch) invoiceNumber = numMatch[1].trim();
    }
  }

  // Spanish / EU tax ID (NIF/CIF): structured parenthesized CIF takes priority
  let taxId = structured?.taxId ?? '';
  if (!taxId) {
    const taxMatch = combined.match(/\b([ABCDEFGHJKLMNPQRSUVW]\d{7}[0-9A-J]|\d{8}[TRWAGMYFPDXBNJZSQVHLCKE])\b/i);
    if (taxMatch) taxId = taxMatch[1].toUpperCase();
  }

  // IBAN
  let iban = '';
  const ibanMatch = combined.match(/\b([A-Z]{2}\d{2}(?:\s?[A-Z0-9]{4}){3,7}(?:\s?[A-Z0-9]{1,4})?)\b/);
  if (ibanMatch) iban = ibanMatch[1].replace(/\s+/g, '').toUpperCase();

  // Recipient name: structured filename takes priority, then text, then cleaned filename
  let recipientName = structured?.recipientName ?? '';
  if (!recipientName && text) {
    const recMatch = text.match(/(?:facturar\s+a|cliente|bill\s+to|destinatario|entidad)\s*[:\-]?\s*([^\r\n]{2,80})/i);
    if (recMatch) recipientName = recMatch[1].trim();
  }
  if (!recipientName) {
    const cleaned = fileName
      .replace(/\.[a-z0-9]{2,5}$/i, '')
      .replace(/\b20\d{2}[-_.]?\d{2}[-_.]?\d{2}\b/g, '')
      .replace(/\b\d{1,3}(?:[.,]\d{3})*[.,]\d{2}\s*(?:€|EUR)?\b/gi, '')
      .replace(/factura|invoice|emitida/gi, '')
      .replace(/[_-]+/g, ' ')
      .trim();
    if (cleaned.length >= 2) recipientName = cleaned.slice(0, 80);
  }

  // Printing date: look for explicit "Fecha de impresión / Data de impresión / Printing date"
  let printingDate = '';
  if (text) {
    const printIso = text.match(
      /(?:fecha\s+de\s+impresi[oó]n|data\s+de\s+impresi[oó]n|printing\s+date)[^\r\n]{0,60}?(20\d{2})[-_/.](0[1-9]|1[0-2])[-_/.](0[1-9]|[12]\d|3[01])\b/i,
    );
    const printEu = text.match(
      /(?:fecha\s+de\s+impresi[oó]n|data\s+de\s+impresi[oó]n|printing\s+date)[^\r\n]{0,60}?(0[1-9]|[12]\d|3[01])[/-](0[1-9]|1[0-2])[/-](20\d{2})\b/i,
    );
    if (printIso) printingDate = `${printIso[1]}-${printIso[2]}-${printIso[3]}`;
    else if (printEu) printingDate = `${printEu[3]}-${printEu[2]}-${printEu[1]}`;
  }

  // Extract Client block (name, address, city) and Issuer block (name, taxId, address) from PDF text
  let recipientAddress = '';
  let recipientCity = '';
  let issuerName = '';
  let issuerTaxId = '';
  let issuerAddress = '';

  if (text) {
    const rawLines = text
      .split(/\r?\n/)
      .map((l) => l.replace(/\s+/g, ' ').trim())
      .filter(Boolean);

    // Client block: lines following "Cliente" / "Client" / "Facturar a" / "Destinatario"
    const clientHeaderIdx = rawLines.findIndex((l) => /^(?:cliente|client|facturar\s+a|bill\s+to|destinatario)\s*:?$/i.test(l));
    if (clientHeaderIdx !== -1) {
      const stopRe = /^(?:concepto|descripci[oó]n|description|cantidad|qty|precio|price|importe|subtotal|base\s+imponible|total|forma\s+de\s+pago|payment)/i;
      const clientLines: string[] = [];
      for (let i = clientHeaderIdx + 1; i < Math.min(rawLines.length, clientHeaderIdx + 7); i++) {
        const line = rawLines[i];
        if (stopRe.test(line)) break;
        if (/^(?:cif|nif|vat|tax\s*id)/i.test(line)) continue;
        clientLines.push(line);
      }
      // Typically: [0] = company name, [1] = street address, [2] = city / postal code
      if (clientLines.length >= 2) recipientAddress = clientLines[1];
      if (clientLines.length >= 3) recipientCity = clientLines[2];
    }

    // Fallback explicit address/city labels
    if (!recipientAddress) {
      const addrMatch = text.match(/(?:direcci[oó]n|enderezo|address)\s*[:\-]\s*([^\r\n]{3,100})/i);
      if (addrMatch) recipientAddress = addrMatch[1].trim();
    }
    if (!recipientCity) {
      const cityMatch = text.match(/(?:ciudad|localidad|cidade|city)\s*[:\-]\s*([^\r\n]{2,80})/i);
      if (cityMatch) recipientCity = cityMatch[1].trim();
    }

    // Issuer / Association block: lines following "Emisor" / "Issuer" or containing a different CIF/NIF than client
    const issuerHeaderIdx = rawLines.findIndex((l) => /^(?:emisor|issuer|asociaci[oó]n)\s*:?$/i.test(l));
    const taxIdRe = /\b([ABCDEFGHJKLMNPQRSUVW]\d{7}[0-9A-J]|\d{8}[TRWAGMYFPDXBNJZSQVHLCKE])\b/i;
    if (issuerHeaderIdx !== -1) {
      const stopRe = /^(?:cliente|client|facturar\s+a|bill\s+to|destinatario|concepto|descripci[oó]n)/i;
      const issuerAddrParts: string[] = [];
      for (let i = issuerHeaderIdx + 1; i < Math.min(rawLines.length, issuerHeaderIdx + 7); i++) {
        const line = rawLines[i];
        if (stopRe.test(line)) break;
        const tMatch = line.match(taxIdRe);
        if (tMatch && /^(?:cif|nif|vat|tax\s*id)/i.test(line)) {
          issuerTaxId = tMatch[1].toUpperCase();
          continue;
        }
        if (!issuerName) issuerName = line;
        else issuerAddrParts.push(line);
      }
      issuerAddress = issuerAddrParts.join(', ');
    } else {
      // Find first CIF/NIF in text that differs from recipient's taxId
      const allTaxMatches = Array.from(text.matchAll(/\b([ABCDEFGHJKLMNPQRSUVW]\d{7}[0-9A-J]|\d{8}[TRWAGMYFPDXBNJZSQVHLCKE])\b/gi))
        .map((m) => m[1].toUpperCase());
      const otherTax = allTaxMatches.find((tId) => !taxId || tId !== taxId);
      if (otherTax) issuerTaxId = otherTax;
    }
  }

  const concept = structured?.concept ?? '';

  return {
    amountCents,
    issueDate,
    printingDate,
    invoiceNumber,
    taxId,
    recipientName,
    recipientAddress,
    recipientCity,
    issuerName,
    issuerTaxId,
    issuerAddress,
    concept,
    iban,
  };
}
