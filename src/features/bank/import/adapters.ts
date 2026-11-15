// Bank import adapters (Level 1).
//
// BankImportAdapter: file-based imports (Norma 43, CSV, Excel).
// BankSyncAdapter:   future PSD2 / Open Banking connectors (e.g. through an
//                    aggregator). Defined here so a connector can be added later
//                    without touching the accounting core: it only has to return
//                    BankLineInput[] that go through the same hash/dedupe pipeline.
import type { BankSource } from '../../../types';
import type { BankLineInput } from '../service';
import type { StatementInfo } from './statement';

export interface ParsedStatement {
  lines: BankLineInput[];
  /** Row-level problems (row number + message key) that were skipped. */
  errors: { row: number; message: string }[];
  /** Rows without money movement (e.g. "account opening 0,00"), left out on purpose. */
  skipped: number;
  /** What the file says about the account, period and balances. */
  info: StatementInfo;
}

export interface BankImportAdapter {
  id: Extract<BankSource, 'norma43' | 'csv' | 'xlsx'>;
  /** Cheap detection from file name / first bytes. */
  accepts: (fileName: string, head: string) => boolean;
}

export interface BankAccountRef {
  id: string;
  iban: string;
  name: string;
}

/** Contract for a future Open Banking (PSD2) read-only connector. */
export interface BankSyncAdapter {
  id: string;
  name: string;
  /** Starts the consent flow with the bank / aggregator (redirect or popup). */
  connect: () => Promise<void>;
  listAccounts: () => Promise<BankAccountRef[]>;
  /** Booked transactions since an ISO date, already normalized. */
  fetchTransactions: (accountId: string, sinceISO: string) => Promise<BankLineInput[]>;
  disconnect: () => Promise<void>;
}

/** Registry of available PSD2 connectors (none shipped yet). */
export const bankSyncAdapters: BankSyncAdapter[] = [];

export const norma43Adapter: BankImportAdapter = {
  id: 'norma43',
  accepts: (fileName, head) => /\.(n43|aeb|q43|txt)$/i.test(fileName) && /^11\d{4}/.test(head.trimStart()),
};

export const csvAdapter: BankImportAdapter = {
  id: 'csv',
  accepts: (fileName) => /\.(csv|txt|tsv)$/i.test(fileName),
};

export const xlsxAdapter: BankImportAdapter = {
  id: 'xlsx',
  accepts: (fileName) => /\.xlsx$/i.test(fileName),
};

export function detectAdapter(fileName: string, head: string): BankImportAdapter | null {
  for (const a of [norma43Adapter, xlsxAdapter, csvAdapter]) if (a.accepts(fileName, head)) return a;
  return null;
}
