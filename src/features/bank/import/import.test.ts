import { describe, expect, it } from 'vitest';
import { parseNorma43 } from './norma43';
import {
  BUILTIN_TEMPLATES,
  applyTemplate,
  detectDelimiter,
  detectHeaderRow,
  matchTemplate,
  parseCsv,
  toDraft,
} from './tabular';
import { detectAdapter } from './adapters';
import { checkBalances, extractPreamble } from './statement';

const pad = (s: string, n: number) => s.padEnd(n, ' ').slice(0, n);
const abanca = BUILTIN_TEMPLATES.find((b) => b.id === 'builtin-abanca-csv')!;
const generic = BUILTIN_TEMPLATES.find((b) => b.id === 'builtin-generic')!;

function n43(): string {
  const header = '11' + '2080' + '0001' + '0123456789' + '260101' + '260131' + '2' + '00000000150000' + '978' + '3' + pad('GALICIA DEVELOPERS GROUP', 26) + '   ';
  const mov1 = '22' + '    ' + '0001' + '260115' + '260116' + '02' + '123' + '1' + '00000000012550' + '0000000000' + '000000000001' + pad('CATERING DEVFEST', 16);
  const comp1 = '23' + '01' + pad('PAGO PROVEEDOR CATERING', 38) + pad('', 38);
  const mov2 = '22' + '    ' + '0001' + '260120' + '260120' + '01' + '456' + '2' + '00000000030000' + '0000000000' + '000000000000' + pad('PATROCINIO ACME', 16);
  // 1500,00 - 125,50 + 300,00 = 1674,50 (sign 2 = acreedor)
  const end = '33' + '2080' + '0001' + '0123456789' + '00001' + '00000000012550' + '00001' + '00000000030000' + '2' + '00000000167450' + '978' + '    ';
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

  it('reads account, period, currency and checks opening + movements = closing', () => {
    const { info } = parseNorma43(n43(), 100);
    expect(info.accountLabel).toBe('2080 0001 0123456789');
    expect(info.holder).toBe('GALICIA DEVELOPERS GROUP');
    expect([info.periodFrom, info.periodTo]).toEqual(['2026-01-01', '2026-01-31']);
    expect(info.currency).toBe('EUR');
    expect(info.openingBalanceCents).toBe(150000);
    expect(info.closingBalanceCents).toBe(167450);
    expect(info.balanceCheck).toBe('ok');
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

// Same layout as ABANCA's "Movimientos" CSV export, with made-up data and a sample IBAN.
const ABANCA_CSV = [
  'ES9121000418450200051332',
  ';;;;;;;;',
  'CONSULTAR POR::;Fecha operación;;;;;;;',
  'PERIODO:;2025-12-01 - 2026-11-30;;;;;;;',
  'TIPO OPERACIÓN:;Todas;;;;;;;',
  ';;;;;;;;',
  'F. VALOR;F. CONTABLE;F. OPERACIÓN;TIPO OPERACIÓN;DESCRIPCIÓN;REFERENCIA;IMPORTE;SALDO;DIVISA',
  '2026-05-20;2026-05-20;2026-05-20;INGRESOS EN EFECTIVO;APERTURA CUENTA;;0,00;0,00;EUR',
  '2026-05-22;2026-05-22;2026-05-22;ORDEN EXTRANJERO;PLATAFORMA DE ENTRADAS;G00000000;74,50;74,50;EUR',
  '2026-05-22;2026-05-22;2026-05-22;ORDEN EXTRANJERO;PLATAFORMA DE ENTRADAS;G00000000;182,02;256,52;EUR',
  '2026-08-25;2026-08-25;2026-08-25;TRANSFERENCIAS PROPIA ENTIDAD;FACTURA 123 - IMPRENTA;;-314,60;-58,08;EUR',
  '2026-10-13;2026-10-13;2026-10-13;ORDEN EXTRANJERO;PATROCINIO;G00000000;2.683,26;2.625,18;EUR',
  '2026-11-12;2026-11-12;2026-11-12;OPERACIONES EN OTRA CAJA;GASTOS DEVFEST - CATERING;;-1.225,05;1.400,13;EUR',
  '',
].join('\r\n');

describe('CSV ABANCA', () => {
  const rows = parseCsv(ABANCA_CSV, detectDelimiter(ABANCA_CSV));

  it('is recognised by its columns, after the info rows', () => {
    expect(matchTemplate(rows, BUILTIN_TEMPLATES)?.id).toBe('builtin-abanca-csv');
    expect(detectHeaderRow(rows, toDraft(abanca))).toBe(4); // blank rows are dropped
  });

  it('keeps the header data: IBAN, period and export filters', () => {
    const { info } = applyTemplate(rows, toDraft(abanca), 100);
    expect(info.iban).toBe('ES9121000418450200051332');
    expect([info.periodFrom, info.periodTo]).toEqual(['2025-12-01', '2026-11-30']);
    expect(info.currency).toBe('EUR');
    expect(info.fields).toEqual({
      IBAN: 'ES9121000418450200051332',
      'CONSULTAR POR': 'Fecha operación',
      PERIODO: '2025-12-01 - 2026-11-30',
      'TIPO OPERACIÓN': 'Todas',
    });
  });

  it('imports movements with balance and operation type, skipping zero rows', () => {
    const res = applyTemplate(rows, toDraft(abanca), 100);
    expect(res.errors).toEqual([]);
    expect(res.skipped).toBe(1);
    expect(res.lines).toHaveLength(5);
    expect(res.lines[0]).toEqual({
      date: '2026-05-22',
      valueDate: '2026-05-22',
      amountCents: 7450,
      concept: 'PLATAFORMA DE ENTRADAS',
      reference: 'G00000000',
      balanceCents: 7450,
      operationType: 'ORDEN EXTRANJERO',
    });
    expect(res.lines[3].amountCents).toBe(268326);
    expect(res.lines[4].amountCents).toBe(-122505);
  });

  it('checks the running balance and gives opening and closing balances', () => {
    const { info } = applyTemplate(rows, toDraft(abanca), 100);
    expect(info.balanceCheck).toBe('ok');
    expect(info.openingBalanceCents).toBe(0);
    expect(info.closingBalanceCents).toBe(140013);
    expect(info.closingDate).toBe('2026-11-12');
  });

  it('flags a filtered export whose balances do not chain', () => {
    const filtered = rows.filter((r) => r[3] !== 'TRANSFERENCIAS PROPIA ENTIDAD');
    const { info } = applyTemplate(filtered, toDraft(abanca), 100);
    expect(info.balanceCheck).toBe('breaks');
    expect(info.balanceBreakDates).toEqual(['2026-10-13']);
  });

  it('matches columns regardless of accents and case', () => {
    const plain = ABANCA_CSV.replace(/Ó/g, 'O').toLowerCase();
    const res = applyTemplate(parseCsv(plain, ';'), toDraft(abanca), 100);
    expect(res.lines).toHaveLength(5);
    expect(res.info.balanceCheck).toBe('ok');
  });
});

describe('Generic statement helpers', () => {
  it('reads label/value preambles from any bank', () => {
    const p = extractPreamble(
      [['Cuenta: ES91 2100 0418 4502 0005 1332'], ['Desde', '01/01/2026', 'Hasta', '31/03/2026'], ['Titular', 'Asociación X']],
      (s) => {
        const [d, m, y] = s.split('/');
        return `${y}-${m}-${d}`;
      },
    );
    expect(p.iban).toBe('ES9121000418450200051332');
    expect([p.periodFrom, p.periodTo]).toEqual(['2026-01-01', '2026-03-31']);
    expect(p.fields?.Titular).toBe('Asociación X');
  });

  it('checks balances in newest-first files too', () => {
    const lines = [
      { date: '2026-02-03', valueDate: '', amountCents: -500, concept: 'b', reference: '', balanceCents: 1500 },
      { date: '2026-02-01', valueDate: '', amountCents: 2000, concept: 'a', reference: '', balanceCents: 2000 },
    ];
    expect(checkBalances(lines)).toMatchObject({
      balanceCheck: 'ok',
      openingBalanceCents: 0,
      closingBalanceCents: 1500,
      closingDate: '2026-02-03',
    });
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

  it('maps columns with a template and reports bad rows', () => {
    const tpl = { ...toDraft(generic), dateColumn: 'Fecha ctble', valueDateColumn: 'Fecha valor' };
    const res = applyTemplate(parseCsv(csv, ';'), tpl, 100);
    expect(res.lines).toEqual([
      { date: '2026-01-15', valueDate: '2026-01-16', amountCents: -12550, concept: 'Catering; DevFest', reference: '', balanceCents: 137450 },
      { date: '2026-01-20', valueDate: '2026-01-20', amountCents: 130000, concept: 'Patrocinio ACME', reference: '', balanceCents: 267450 },
    ]);
    expect(res.errors).toEqual([{ row: 4, message: 'import.errors.amount' }]);
    expect(res.info.balanceCheck).toBe('ok');
  });

  it('does not auto-detect the generic template', () => {
    expect(matchTemplate(parseCsv(csv, ';'), BUILTIN_TEMPLATES)).toBeNull();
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
    const res = applyTemplate([['A', 'B'], ['1', '2']], toDraft(generic), 100);
    expect(res.errors[0].message).toBe('import.errors.mapping');
  });
});
