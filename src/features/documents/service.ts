import { doc, collection, serverTimestamp, updateDoc, writeBatch } from 'firebase/firestore';
import { db } from '../../firebase';
import { ref } from '../../data';
import type { FinancialDocument, LedgerMovementL2L3 } from '../../types';
import type { StoredFile } from './storage';

export function newDocumentId(): string {
  return doc(collection(db, 'documents')).id;
}

/** Creates the document and links it to the movement in one atomic batch. */
export async function createAndLinkDocument(
  documentId: string,
  movement: LedgerMovementL2L3,
  file: StoredFile,
  direction: FinancialDocument['direction'],
  uid: string,
  amountCents?: number | null,
) {
  const batch = writeBatch(db);
  batch.set(ref.document(documentId), {
    direction,
    source: file.source,
    fileName: file.fileName.slice(0, 200),
    fileUrl: file.fileUrl,
    driveFileId: file.driveFileId,
    mimeType: file.mimeType.slice(0, 100),
    uploadedBy: uid,
    uploadedAt: serverTimestamp(),
    linkedMovementIds: [movement.id],
    scopeCommunityId: movement.communityId,
    scopeCampaignId: movement.campaignId,
    ...(amountCents !== undefined ? { amountCents } : {}),
  });
  batch.update(ref.movement(movement.id), {
    documentIds: [...movement.documentIds, documentId],
    updatedAt: serverTimestamp(),
  });
  await batch.commit();
}

/** Updates only the stored invoice amount of a document. */
export async function updateDocumentAmount(documentId: string, amountCents: number | null) {
  await updateDoc(ref.document(documentId), { amountCents });
}

/** Updates optional invoice metadata fields on a document. */
export async function updateDocumentMetadata(
  documentId: string,
  patch: Partial<Pick<FinancialDocument, 'amountCents' | 'issueDate' | 'contactId' | 'scopeCommunityId' | 'scopeCampaignId'>>,
) {
  await updateDoc(ref.document(documentId), patch);
}

/** N:M — links an existing document (e.g. an invoice split across campaigns). */
export async function linkExistingDocument(document: FinancialDocument, movement: LedgerMovementL2L3) {
  if (movement.documentIds.includes(document.id)) return;
  const batch = writeBatch(db);
  batch.update(ref.document(document.id), {
    linkedMovementIds: [...document.linkedMovementIds.filter((id) => id !== movement.id), movement.id],
  });
  batch.update(ref.movement(movement.id), {
    documentIds: [...movement.documentIds, document.id],
    updatedAt: serverTimestamp(),
  });
  await batch.commit();
}

/**
 * Unlinks on both sides; deletes the document when it was the uploader's last link,
 * except documents from the Drive folder sync, which stay in the catalog.
 */
export async function unlinkDocument(document: FinancialDocument, movement: LedgerMovementL2L3, uid: string) {
  const remaining = document.linkedMovementIds.filter((id) => id !== movement.id);
  const batch = writeBatch(db);
  if (remaining.length === 0 && document.uploadedBy === uid && !document.syncedAt) batch.delete(ref.document(document.id));
  else batch.update(ref.document(document.id), { linkedMovementIds: remaining });
  batch.update(ref.movement(movement.id), {
    documentIds: movement.documentIds.filter((id) => id !== document.id),
    updatedAt: serverTimestamp(),
  });
  await batch.commit();
}
