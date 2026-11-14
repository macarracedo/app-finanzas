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
  reference: string;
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

/** Writes new lines in batches (Firestore allows 500 writes per batch). */
export async function importLines(lines: HashedLine[], source: BankSource, uid: string): Promise<number> {
  const batchId = `${source}-${Date.now()}`;
  let written = 0;
  for (let i = 0; i < lines.length; i += 400) {
    const batch = writeBatch(db);
    for (const l of lines.slice(i, i + 400)) batch.set(ref.bank(l.id), lineData(l, source, batchId, uid));
    await batch.commit();
    written += Math.min(400, lines.length - i);
  }
  return written;
}

export async function deleteBankLine(id: string) {
  await deleteDoc(ref.bank(id));
}
