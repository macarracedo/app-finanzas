// Firestore side of the Drive catalog. Nothing here writes to Drive.
import { getDoc, getDocs, serverTimestamp, setDoc, updateDoc, writeBatch } from 'firebase/firestore';
import { db } from '../../firebase';
import { col, ref } from '../../data';
import type { DocumentDirection, DriveCatalogConfig, FinancialDocument, LedgerMovementL2L3 } from '../../types';
import { documentIdForDrive, parseFileName, type CatalogConfigDraft, type SyncPlan } from './catalog';
import type { DriveItem } from './driveApi';

export async function saveCatalogConfig(draft: CatalogConfigDraft, current: DriveCatalogConfig | null) {
  await setDoc(ref.driveConfig(), {
    rootFolderId: draft.rootFolderId,
    rootFolderName: draft.rootFolderName.slice(0, 200),
    rules: draft.rules
      .map((r) => ({ path: r.path.trim().replace(/^\/+|\/+$/g, ''), direction: r.direction, communityId: r.communityId }))
      .filter((r) => r.path !== ''),
    communityFolders: Object.fromEntries(
      Object.entries(draft.communityFolders)
        .map(([k, v]) => [k, v.trim()] as const)
        .filter(([, v]) => v !== ''),
    ),
    defaultCommunityId: draft.defaultCommunityId,
    lastSyncAt: current?.lastSyncAt ?? null,
    lastSyncBy: current?.lastSyncBy ?? '',
    updatedAt: serverTimestamp(),
  });
}

export async function loadAllDocuments(): Promise<FinancialDocument[]> {
  const snap = await getDocs(col.documents());
  return snap.docs.map((d) => ({ id: d.id, ...d.data() }) as FinancialDocument);
}

const BATCH = 200;

/** Registers new files and refreshes renamed/moved ones (superadmin). */
export async function applySyncPlan(plan: SyncPlan, uid: string, onProgress?: (done: number, total: number) => void) {
  const ops: ((b: ReturnType<typeof writeBatch>) => void)[] = [];
  for (const e of plan.create) {
    ops.push((b) =>
      b.set(ref.document(e.docId), {
        direction: e.direction,
        source: 'google_drive_link',
        fileName: e.file.name.slice(0, 200),
        fileUrl: e.file.webViewLink,
        driveFileId: e.file.id,
        mimeType: e.file.mimeType.slice(0, 100),
        uploadedBy: uid,
        uploadedAt: serverTimestamp(),
        linkedMovementIds: [],
        scopeCommunityId: e.communityId,
        scopeCampaignId: null,
        documentDate: e.documentDate,
        drivePath: e.drivePath,
        syncedAt: serverTimestamp(),
      }),
    );
  }
  for (const u of plan.update) {
    ops.push((b) =>
      b.update(ref.document(u.doc.id), {
        fileName: u.entry.file.name.slice(0, 200),
        direction: u.entry.direction,
        documentDate: u.entry.documentDate,
        drivePath: u.entry.drivePath,
        syncedAt: serverTimestamp(),
      }),
    );
  }
  for (let i = 0; i < ops.length; i += BATCH) {
    const batch = writeBatch(db);
    ops.slice(i, i + BATCH).forEach((op) => op(batch));
    await batch.commit();
    onProgress?.(Math.min(i + BATCH, ops.length), ops.length);
  }
  await updateDoc(ref.driveConfig(), { lastSyncAt: serverTimestamp(), lastSyncBy: uid, updatedAt: serverTimestamp() });
}

export interface PickedDriveFile extends DriveItem {
  /** Folder path relative to the catalog root, or null when picked from elsewhere. */
  folderPath: string[] | null;
  direction: DocumentDirection;
}

export interface AttachResult {
  attached: number;
  /** Already registered in a scope the user cannot change: ask the treasury. */
  blocked: string[];
}

/**
 * Links Drive files to a movement in one batch. A file already registered (by the
 * folder sync or another movement) is reused: Drive files are never duplicated.
 */
export async function attachDriveFiles(files: PickedDriveFile[], m: LedgerMovementL2L3, uid: string): Promise<AttachResult> {
  const batch = writeBatch(db);
  const ids: string[] = [];
  const blocked: string[] = [];
  for (const f of files) {
    const docId = documentIdForDrive(f.id);
    if (m.documentIds.includes(docId)) continue;
    let existing: FinancialDocument | null = null;
    try {
      const snap = await getDoc(ref.document(docId));
      existing = snap.exists() ? ({ id: snap.id, ...snap.data() } as FinancialDocument) : null;
    } catch {
      blocked.push(f.name);
      continue;
    }
    if (existing) {
      batch.update(ref.document(docId), {
        linkedMovementIds: [...existing.linkedMovementIds.filter((id) => id !== m.id), m.id],
      });
    } else {
      batch.set(ref.document(docId), {
        direction: f.direction,
        source: 'google_drive_link',
        fileName: f.name.slice(0, 200),
        fileUrl: f.webViewLink,
        driveFileId: f.id,
        mimeType: f.mimeType.slice(0, 100),
        uploadedBy: uid,
        uploadedAt: serverTimestamp(),
        linkedMovementIds: [m.id],
        scopeCommunityId: m.communityId,
        scopeCampaignId: m.campaignId,
        documentDate: parseFileName(f.name).date,
        drivePath: (f.folderPath ?? []).join('/').slice(0, 500),
        syncedAt: null,
      });
    }
    ids.push(docId);
  }
  if (ids.length === 0) return { attached: 0, blocked };
  batch.update(ref.movement(m.id), {
    documentIds: [...m.documentIds, ...ids].slice(0, 50),
    updatedAt: serverTimestamp(),
  });
  await batch.commit();
  return { attached: ids.length, blocked };
}
