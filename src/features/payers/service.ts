import { addDoc, getDoc, getDocs, query, serverTimestamp, updateDoc, where, writeBatch } from 'firebase/firestore';
import { db } from '../../firebase';
import { col, ref } from '../../data';
import { normalizeIban } from '../../lib/format';
import type { BankStatus, ExternalPayer, FinancialProfile } from '../../types';

export interface BankDataInput {
  holderName: string;
  iban: string;
  certificateUrl: string;
}

/** Saves the user's own bank data. Changing IBAN or certificate resets the verification. */
export async function saveOwnFinancialProfile(
  uid: string,
  input: BankDataInput,
  previous: FinancialProfile | null,
  currentStatus: BankStatus,
) {
  const iban = normalizeIban(input.iban);
  const certificateUrl = input.certificateUrl.trim();
  const changed = !previous || previous.iban !== iban || previous.certificateUrl !== certificateUrl;
  const batch = writeBatch(db);
  batch.set(ref.financialProfile(uid), {
    holderName: input.holderName.trim().slice(0, 100),
    iban,
    certificateUrl,
    updatedAt: serverTimestamp(),
  });
  if (changed || currentStatus === 'missing') {
    batch.update(ref.directory(uid), { bankStatus: iban && certificateUrl ? 'pending' : 'missing' });
  }
  await batch.commit();
}

export async function setUserBankStatus(uid: string, status: BankStatus) {
  await updateDoc(ref.directory(uid), { bankStatus: status });
}

export interface ExternalPayerInput {
  name: string;
  taxId: string;
  iban: string;
  certificateUrl: string;
  notes: string;
}

function cleanExternal(input: ExternalPayerInput) {
  return {
    name: input.name.trim().slice(0, 100),
    taxId: input.taxId.trim().toUpperCase().slice(0, 20),
    iban: normalizeIban(input.iban),
    certificateUrl: input.certificateUrl.trim(),
    notes: input.notes.trim().slice(0, 500),
  };
}

export async function createExternalPayer(input: ExternalPayerInput, uid: string): Promise<string> {
  const data = cleanExternal(input);
  const created = await addDoc(col.externalPayers(), {
    ...data,
    bankStatus: data.iban && data.certificateUrl ? 'pending' : 'missing',
    mergedIntoUid: null,
    createdAt: serverTimestamp(),
    createdBy: uid,
    updatedAt: serverTimestamp(),
  });
  return created.id;
}

export async function updateExternalPayer(current: ExternalPayer, input: ExternalPayerInput) {
  const data = cleanExternal(input);
  const changed = current.iban !== data.iban || current.certificateUrl !== data.certificateUrl;
  await updateDoc(ref.externalPayer(current.id), {
    ...data,
    ...(changed ? { bankStatus: data.iban && data.certificateUrl ? 'pending' : 'missing' } : {}),
    updatedAt: serverTimestamp(),
  });
}

export async function setExternalBankStatus(id: string, status: BankStatus) {
  await updateDoc(ref.externalPayer(id), { bankStatus: status, updatedAt: serverTimestamp() });
}

/**
 * Merges an external payer into a registered user: every movement paid by the
 * external person is re-assigned to the user, bank data is copied if the user
 * has none, and the external card is marked as merged. Movements are written in
 * small batches (each write is validated against several referenced documents).
 */
export async function mergeExternalIntoUser(external: ExternalPayer, uid: string): Promise<number> {
  const snap = await getDocs(
    query(col.movements(), where('payerType', '==', 'external_person'), where('payerId', '==', external.id)),
  );
  const docs = snap.docs;
  for (let i = 0; i < docs.length; i += 3) {
    const batch = writeBatch(db);
    for (const d of docs.slice(i, i + 3)) {
      batch.update(d.ref, { payerType: 'user', payerId: uid, updatedAt: serverTimestamp() });
    }
    await batch.commit();
  }

  const final = writeBatch(db);
  const profileSnap = await getDoc(ref.financialProfile(uid));
  const profile = profileSnap.exists() ? (profileSnap.data() as FinancialProfile) : null;
  if (external.iban && (!profile || !profile.iban)) {
    final.set(ref.financialProfile(uid), {
      holderName: profile?.holderName || external.name,
      iban: external.iban,
      certificateUrl: external.certificateUrl,
      updatedAt: serverTimestamp(),
    });
    final.update(ref.directory(uid), { bankStatus: external.bankStatus });
  }
  final.update(ref.externalPayer(external.id), { mergedIntoUid: uid, updatedAt: serverTimestamp() });
  await final.commit();
  return docs.length;
}
