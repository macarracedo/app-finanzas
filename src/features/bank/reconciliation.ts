// Level 1 <-> Level 2/3 reconciliation. Every operation runs inside a Firestore
// transaction so the reconciled amounts on both sides never drift apart.
import { runTransaction, serverTimestamp } from 'firebase/firestore';
import { db } from '../../firebase';
import { ref } from '../../data';
import type { BankTransactionL1, LedgerMovementL2L3, ReconciliationStatus } from '../../types';

export interface AllocationRequest {
  movementId: string;
  cents: number;
}

export function bankStatusFor(reconciled: number, amountCents: number): ReconciliationStatus {
  const abs = Math.abs(amountCents);
  if (reconciled <= 0) return 'unreconciled';
  if (reconciled >= abs) return 'reconciled';
  return 'partial';
}

export function bankRemaining(b: Pick<BankTransactionL1, 'amountCents' | 'reconciledCents'>): number {
  return Math.abs(b.amountCents) - b.reconciledCents;
}

export function movementRemaining(m: Pick<LedgerMovementL2L3, 'amountCents' | 'reconciledCents'>): number {
  return m.amountCents - m.reconciledCents;
}

/** Positive bank lines match incomes; negative ones match expenses. */
export function signMatches(b: Pick<BankTransactionL1, 'amountCents'>, m: Pick<LedgerMovementL2L3, 'type'>): boolean {
  return b.amountCents > 0 ? m.type === 'income' : m.type === 'expense';
}

export class ReconciliationError extends Error {
  constructor(public readonly reason: 'not_found' | 'sign' | 'nothing_left' | 'over_allocated') {
    super(reason);
  }
}

/**
 * Links one bank line with one or more movements (1:N). Calling it once per bank
 * line from the movement side gives the N:M relation.
 */
export async function linkAllocations(bankId: string, links: AllocationRequest[], options?: { markReimbursed?: boolean }) {
  await runTransaction(db, async (tx) => {
    const bankRef = ref.bank(bankId);
    const bankSnap = await tx.get(bankRef);
    if (!bankSnap.exists()) throw new ReconciliationError('not_found');
    const bank = { id: bankSnap.id, ...bankSnap.data() } as BankTransactionL1;
    const movementSnaps = await Promise.all(links.map((l) => tx.get(ref.movement(l.movementId))));

    const allocations = { ...bank.allocations };
    let bankReconciled = bank.reconciledCents;
    const abs = Math.abs(bank.amountCents);
    const updates: { id: string; data: Record<string, unknown> }[] = [];

    links.forEach((link, i) => {
      const snap = movementSnaps[i];
      if (!snap.exists()) throw new ReconciliationError('not_found');
      const m = { id: snap.id, ...snap.data() } as LedgerMovementL2L3;
      if (!signMatches(bank, m)) throw new ReconciliationError('sign');
      const cents = Math.min(link.cents, movementRemaining(m), abs - bankReconciled);
      if (cents <= 0) throw new ReconciliationError('nothing_left');
      if (link.cents > cents) throw new ReconciliationError('over_allocated');
      allocations[m.id] = (allocations[m.id] ?? 0) + cents;
      bankReconciled += cents;
      const data: Record<string, unknown> = {
        linkedBankTransactionIds: m.linkedBankTransactionIds.includes(bankId)
          ? m.linkedBankTransactionIds
          : [...m.linkedBankTransactionIds, bankId],
        reconciledCents: m.reconciledCents + cents,
        updatedAt: serverTimestamp(),
      };
      if (options?.markReimbursed && m.reimbursementStatus === 'approved') data.reimbursementStatus = 'reimbursed';
      updates.push({ id: m.id, data });
    });

    for (const u of updates) tx.update(ref.movement(u.id), u.data);
    tx.update(bankRef, {
      allocations,
      reconciledCents: bankReconciled,
      reconciliationStatus: bankStatusFor(bankReconciled, bank.amountCents),
      updatedAt: serverTimestamp(),
    });
  });
}

/** Removes the link between a bank line and a movement, on both sides. */
export async function unlinkAllocation(bankId: string, movementId: string) {
  await runTransaction(db, async (tx) => {
    const bankRef = ref.bank(bankId);
    const movementRef = ref.movement(movementId);
    const [bankSnap, movementSnap] = await Promise.all([tx.get(bankRef), tx.get(movementRef)]);
    if (!bankSnap.exists()) throw new ReconciliationError('not_found');
    const bank = bankSnap.data() as BankTransactionL1;
    const cents = bank.allocations[movementId] ?? 0;
    const allocations = { ...bank.allocations };
    delete allocations[movementId];
    const bankReconciled = Math.max(0, bank.reconciledCents - cents);
    tx.update(bankRef, {
      allocations,
      reconciledCents: bankReconciled,
      reconciliationStatus: bankStatusFor(bankReconciled, bank.amountCents),
      updatedAt: serverTimestamp(),
    });
    if (movementSnap.exists()) {
      const m = movementSnap.data() as LedgerMovementL2L3;
      const data: Record<string, unknown> = {
        linkedBankTransactionIds: m.linkedBankTransactionIds.filter((id) => id !== bankId),
        reconciledCents: Math.max(0, m.reconciledCents - cents),
        updatedAt: serverTimestamp(),
      };
      // Undo a liquidation if the payout line is unlinked.
      if (m.reimbursementStatus === 'reimbursed') data.reimbursementStatus = 'approved';
      tx.update(movementRef, data);
    }
  });
}

/** Stable id for a bank line: duplicates collapse into the same document. */
export async function bankLineHash(parts: {
  date: string;
  amountCents: number;
  concept: string;
  reference: string;
  occurrence: number;
}): Promise<string> {
  const norm = (s: string) => s.normalize('NFKC').replace(/\s+/g, ' ').trim().toUpperCase();
  const text = [parts.date, parts.amountCents, norm(parts.concept), norm(parts.reference), parts.occurrence].join('|');
  const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  return Array.from(new Uint8Array(buf))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('')
    .slice(0, 40);
}
