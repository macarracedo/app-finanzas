import { addDoc, deleteDoc, serverTimestamp, updateDoc } from 'firebase/firestore';
import { col, ref } from '../../data';
import type { ComplianceRules, FlowType, LedgerMovementL2L3, PayerType, ReimbursementStatus } from '../../types';

export interface MovementInput {
  communityId: string;
  campaignId: string | null;
  budgetLineId: string | null;
  type: FlowType;
  date: string;
  amountCents: number;
  description: string;
  category: string;
  payerType: PayerType;
  payerId: string | null;
}

function initialStatus(payerType: PayerType): ReimbursementStatus {
  return payerType === 'association_direct' ? 'not_applicable' : 'pending_receipt';
}

function normalize(input: MovementInput): MovementInput & { level: 2 | 3 } {
  const payerType: PayerType = input.type === 'income' ? 'association_direct' : input.payerType;
  return {
    ...input,
    description: input.description.trim(),
    category: input.category.trim(),
    payerType,
    payerId: payerType === 'association_direct' ? null : input.payerId,
    budgetLineId: input.campaignId ? input.budgetLineId : null,
    level: input.campaignId ? 3 : 2,
  };
}

export async function createMovement(input: MovementInput, uid: string): Promise<string> {
  const data = normalize(input);
  const created = await addDoc(col.movements(), {
    ...data,
    reimbursementStatus: initialStatus(data.payerType),
    reviewNote: '',
    linkedBankTransactionIds: [],
    documentIds: [],
    reconciledCents: 0,
    createdAt: serverTimestamp(),
    createdBy: uid,
    updatedAt: serverTimestamp(),
  });
  return created.id;
}

export async function updateMovement(current: LedgerMovementL2L3, input: MovementInput): Promise<void> {
  const data = normalize(input);
  let reimbursementStatus = current.reimbursementStatus;
  if (data.payerType === 'association_direct') reimbursementStatus = 'not_applicable';
  else if (current.reimbursementStatus === 'not_applicable') reimbursementStatus = 'pending_receipt';
  await updateDoc(ref.movement(current.id), { ...data, reimbursementStatus, updatedAt: serverTimestamp() });
}

/** Payer hands in the receipt: goes to review, or straight to approved if no approval is required. */
export async function submitReceipt(m: LedgerMovementL2L3, rules: ComplianceRules): Promise<void> {
  await updateDoc(ref.movement(m.id), {
    reimbursementStatus: rules.requireExpenseApproval ? 'pending_review' : 'approved',
    reviewNote: '',
    updatedAt: serverTimestamp(),
  });
}

export async function approveMovement(m: LedgerMovementL2L3): Promise<void> {
  await updateDoc(ref.movement(m.id), { reimbursementStatus: 'approved', reviewNote: '', updatedAt: serverTimestamp() });
}

export async function returnMovement(m: LedgerMovementL2L3, note: string): Promise<void> {
  await updateDoc(ref.movement(m.id), {
    reimbursementStatus: 'pending_receipt',
    reviewNote: note.trim().slice(0, 500),
    updatedAt: serverTimestamp(),
  });
}

export async function deleteMovement(m: LedgerMovementL2L3): Promise<void> {
  await deleteDoc(ref.movement(m.id));
}

export function signedCents(m: Pick<LedgerMovementL2L3, 'type' | 'amountCents'>): number {
  return m.type === 'income' ? m.amountCents : -m.amountCents;
}

export interface Totals {
  income: number;
  expense: number;
  balance: number;
}

export function totals(list: Pick<LedgerMovementL2L3, 'type' | 'amountCents'>[]): Totals {
  let income = 0;
  let expense = 0;
  for (const m of list) {
    if (m.type === 'income') income += m.amountCents;
    else expense += m.amountCents;
  }
  return { income, expense, balance: income - expense };
}

export function movementReconciliation(m: Pick<LedgerMovementL2L3, 'reconciledCents' | 'amountCents'>) {
  if (m.reconciledCents <= 0) return 'unreconciled' as const;
  if (m.reconciledCents >= m.amountCents) return 'reconciled' as const;
  return 'partial' as const;
}
