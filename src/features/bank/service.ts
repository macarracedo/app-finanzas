import { deleteDoc, documentId, getDocs, query, runTransaction, serverTimestamp, where, writeBatch } from 'firebase/firestore';
import { db } from '../../firebase';
import { col, ref } from '../../data';
import type { BankSource } from '../../types';
import { bankLineHash } from './reconciliation';

export interface BankLineInput {
  date: string;
  valueDate: string;
  amountCents: number;
  concept: string;
  title?: string;
  description?: string;
  reference: string;
  /** Running balance after the line, when the bank provides it. Not part of the hash. */
  balanceCents?: number | null;
  /** Bank's operation type, when provided. Not part of the hash. */
  operationType?: string;
}

/** What gets stored in bank_imports alongside the lines (see types.BankImport). */
export interface StatementRecord {
  format: string;
  formatName: string;
  fileName: string;
  accountIban: string;
  accountLabel: string;
  periodFrom: string;
  periodTo: string;
  currency: string;
  openingBalanceCents: number | null;
  closingBalanceCents: number | null;
  closingDate: string;
  metadata: Record<string, string>;
  linesInFile: number;
  balanceBreaks: number;
}

export interface HashedLine extends BankLineInput {
  id: string;
}

/** Hashes lines; identical lines inside the same file get an occurrence counter. */
export async function hashLines(lines: BankLineInput[]): Promise<HashedLine[]> {
  const seen = new Map<string, number>();
  const out: HashedLine[] = [];
  for (const l of lines) {
    const key = `${l.date}|${l.amountCents}|${l.concept}|${l.reference}`;
    const occurrence = seen.get(key) ?? 0;
    seen.set(key, occurrence + 1);
    out.push({ ...l, id: await bankLineHash({ ...l, occurrence }) });
  }
  return out;
}

function lineData(l: BankLineInput, source: BankSource, batchId: string, uid: string) {
  return {
    date: l.date,
    valueDate: l.valueDate,
    amountCents: l.amountCents,
    bankConcept: l.concept.trim().slice(0, 500),
    bankReference: l.reference.trim().slice(0, 100),
    balanceCents: typeof l.balanceCents === 'number' ? l.balanceCents : null,
    operationType: (l.operationType ?? '').trim().slice(0, 100),
    allocations: {},
    reconciledCents: 0,
    reconciliationStatus: 'unreconciled',
    documentIds: [],
    source,
    importBatchId: batchId,
    createdAt: serverTimestamp(),
    createdBy: uid,
    updatedAt: serverTimestamp(),
  };
}

export class DuplicateBankLineError extends Error {}

export async function createManualLine(input: BankLineInput, uid: string): Promise<string> {
  const [line] = await hashLines([input]);
  await runTransaction(db, async (tx) => {
    const snap = await tx.get(ref.bank(line.id));
    if (snap.exists()) throw new DuplicateBankLineError();
    tx.set(ref.bank(line.id), lineData(line, 'manual', '', uid));
  });
  return line.id;
}

/** Returns the ids among `ids` that already exist in Level 1. */
export async function existingIds(ids: string[]): Promise<Set<string>> {
  const found = new Set<string>();
  for (let i = 0; i < ids.length; i += 30) {
    const chunk = ids.slice(i, i + 30);
    const snap = await getDocs(query(col.bank(), where(documentId(), 'in', chunk)));
    snap.docs.forEach((d) => found.add(d.id));
  }
  return found;
}

/**
 * Writes new lines in batches (Firestore allows 500 writes per batch). The
 * statement record (account, period, balances, header data) goes in the first
 * batch, so a failed import never leaves lines without their statement.
 */
export async function importLines(
  lines: HashedLine[],
  source: BankSource,
  uid: string,
  statement: StatementRecord,
): Promise<number> {
  const batchId = `${source}-${Date.now()}`;
  let written = 0;
  for (let i = 0; i < Math.max(lines.length, 1); i += 400) {
    const batch = writeBatch(db);
    if (i === 0) {
      batch.set(ref.bankImport(batchId), {
        ...statement,
        source,
        fileName: statement.fileName.slice(0, 200) || '—',
        linesImported: lines.length,
        importedBy: uid,
        importedAt: serverTimestamp(),
      });
    }
    for (const l of lines.slice(i, i + 400)) batch.set(ref.bank(l.id), lineData(l, source, batchId, uid));
    await batch.commit();
    written += Math.min(400, lines.length - i);
  }
  return written;
}

export async function deleteBankLine(id: string) {
  await deleteDoc(ref.bank(id));
}
