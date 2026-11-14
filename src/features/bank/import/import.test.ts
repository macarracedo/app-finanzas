import { describe, expect, it } from 'vitest';
import { parseNorma43 } from './norma43';
import { BUILTIN_TEMPLATES, applyTemplate, detectDelimiter, parseCsv } from './tabular';
import { detectAdapter } from './adapters';

const pad = (s: string, n: number) => s.padEnd(n, ' ').slice(0, n);

function n43(): string {
  const header = '11' + '2080' + '0001' + '0123456789' + '260101' + '260131' + '2' + '00000000150000' + '978' + '3' + pad('GALICIA DEVELOPERS GROUP', 26) + '   ';
  const mov1 = '22' + '    ' + '0001' + '260115' + '260116' + '02' + '123' + '1' + '00000000012550' + '0000000000' + '000000000001' + pad('CATERING DEVFEST', 16);
  const comp1 = '23' + '01' + pad('PAGO PROVEEDOR CATERING', 38) + pad('', 38);
  const mov2 = '22' + '    ' + '0001' + '260120' + '260120' + '01' + '456' + '2' + '00000000030000' + '0000000000' + '000000000000' + pad('PATROCINIO ACME', 16);
  const end = '33' + '2080' + '0001' + '0123456789' + '0'.repeat(60);
  const eof = '88' + '9'.repeat(18) + '0'.repeat(60);
  return [header, mov1, comp1, mov2, end, eof].join('\r\n');
}

describe('Norma 43', () => {
  it('builds 80-char fixtures', () => {
    n43()
      .split('\r\n')
      .forEach((l) => expect(l.length).toBe(80));
  });

  it('parses movements, signs, dates and complementary concepts', () => {
    const res = parseNorma43(n43(), 100);
    expect(res.errors).toEqual([]);
    expect(res.info?.account).toBe('0123456789');
    expect(res.info?.initialBalance).toBe('150000');
    expect(res.lines).toEqual([
      {
        date: '2026-01-15',
        valueDate: '2026-01-16',
        amountCents: -12550,
        reference: '000000000001',
        concept: 'CATERING DEVFEST PAGO PROVEEDOR CATERING',
      },
      {
        date: '2026-01-20',
        valueDate: '2026-01-20',
        amountCents: 30000,
        reference: '',
        concept: 'PATROCINIO ACME',
      },
    ]);
  });

  it('reports malformed movement records', () => {
    const bad = '22' + ' '.repeat(78);
    expect(parseNorma43(bad).errors).toHaveLength(1);
  });

  it('is detected by content', () => {
    expect(detectAdapter('extracto.txt', n43())?.id).toBe('norma43');
    expect(detectAdapter('extracto.csv', 'Fecha;Concepto')?.id).toBe('csv');
    expect(detectAdapter('extracto.xlsx', '')?.id).toBe('xlsx');
  });
});

describe('CSV + column mapping', () => {
  const csv = [
    'Fecha ctble;Fecha valor;Concepto;Importe;Saldo',
    '15/01/2026;16/01/2026;"Catering; DevFest";-125,50;1.374,50',
    '20/01/2026;20/01/2026;Patrocinio ACME;1.300,00;2.674,50',
    '21/01/2026;21/01/2026;Fila rota;abc;0',
  ].join('\n');

  it('detects the delimiter and respects quotes', () => {
    expect(detectDelimiter(csv)).toBe(';');
    const rows = parseCsv(csv, ';');
    expect(rows[1][2]).toBe('Catering; DevFest');
    expect(rows).toHaveLength(4);
  });

  it('maps columns with the ABANCA template and reports bad rows', () => {
    const { id: _id, uncalibrated: _u, ...tpl } = BUILTIN_TEMPLATES[0];
    void _id;
    void _u;
    const res = applyTemplate(parseCsv(csv, ';'), tpl, 100);
    expect(res.lines).toEqual([
      { date: '2026-01-15', valueDate: '2026-01-16', amountCents: -12550, concept: 'Catering; DevFest', reference: '' },
      { date: '2026-01-20', valueDate: '2026-01-20', amountCents: 130000, concept: 'Patrocinio ACME', reference: '' },
    ]);
    expect(res.errors).toEqual([{ row: 4, message: 'import.errors.amount' }]);
  });

  it('supports split debit/credit columns', () => {
    const rows = parseCsv('Date,Description,Debit,Credit\n2026-02-01,Fee,"1,234.50",\n2026-02-02,Grant,,500.00', ',');
    const res = applyTemplate(
      rows,
      {
        name: 'x',
        delimiter: ',',
        skipRows: 0,
        dateColumn: 'Date',
        valueDateColumn: '',
        conceptColumn: 'Description',
        referenceColumn: '',
        amountMode: 'split',
        amountColumn: '',
        debitColumn: 'Debit',
        creditColumn: 'Credit',
        dateFormat: 'YYYY-MM-DD',
        decimalSeparator: '.',
      },
      100,
    );
    expect(res.lines.map((l) => l.amountCents)).toEqual([-123450, 50000]);
  });

  it('flags a template whose columns do not exist', () => {
    const res = applyTemplate([['A', 'B'], ['1', '2']], { ...BUILTIN_TEMPLATES[1] }, 100);
    expect(res.errors[0].message).toBe('import.errors.mapping');
  });
});
