// StorageProvider pattern: one interface, several back-ends.
//  - external_url: always available, no Google Cloud configuration needed.
//  - firebase:     Firebase Storage (needs the Blaze plan).
//  - google_drive: Google Drive through Cloud Functions (needs Blaze + a service
//                  account with access to the organization's Drive folder). The
//                  browser never talks to Drive directly, so volunteers don't need
//                  access to the association's Drive and the 2D permissions hold.
import { UPLOADS_ENABLED, app } from '../../firebase';
import type { DocumentDirection, DocumentSource, OrganizationSettings } from '../../types';

export interface StoredFile {
  source: DocumentSource;
  fileName: string;
  fileUrl: string;
  driveFileId: string;
  mimeType: string;
}

export interface UploadContext {
  documentId: string;
  direction: DocumentDirection;
  scopeCommunityId: string;
  scopeCampaignId: string | null;
  /** 'YYYY' of the movement, used by Drive folder templates. */
  year: string;
}

export interface DriveFile {
  id: string;
  name: string;
  mimeType: string;
  modifiedTime: string;
}

export interface StorageProvider {
  id: 'firebase' | 'google_drive';
  upload: (file: File, ctx: UploadContext) => Promise<StoredFile>;
  listInbox?: (search: string) => Promise<DriveFile[]>;
  linkExisting?: (fileId: string, ctx: UploadContext) => Promise<StoredFile>;
}

/** Callable functions accept ~10 MB requests; base64 adds a third, so files stay under 7 MB. */
export const MAX_UPLOAD_BYTES = 7 * 1024 * 1024;
export const ACCEPTED_TYPES = 'application/pdf,image/png,image/jpeg,image/webp,image/heic';

const firebaseStorageProvider: StorageProvider = {
  id: 'firebase',
  async upload(file, ctx) {
    const { getStorage, ref, uploadBytes, getDownloadURL } = await import('firebase/storage');
    const safeName = file.name.replace(/[^\w.\- ]+/g, '_').slice(0, 150);
    // Path carries the scope so storage.rules can check the 2D permissions.
    const objectRef = ref(
      getStorage(app),
      `documents/${ctx.scopeCommunityId}/${ctx.scopeCampaignId ?? 'none'}/${ctx.documentId}/${safeName}`,
    );
    await uploadBytes(objectRef, file, { contentType: file.type });
    return {
      source: 'firebase_storage',
      fileName: file.name.slice(0, 200),
      fileUrl: await getDownloadURL(objectRef),
      driveFileId: '',
      mimeType: file.type.slice(0, 100),
    };
  },
};

async function callable<Req, Res>(name: string, data: Req): Promise<Res> {
  const { getFunctions, httpsCallable } = await import('firebase/functions');
  const fn = httpsCallable<Req, Res>(getFunctions(app, 'europe-west1'), name);
  return (await fn(data)).data;
}

function fileToBase64(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result).split(',')[1] ?? '');
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(file);
  });
}

interface DriveResult {
  fileId: string;
  name: string;
  mimeType: string;
  webViewLink: string;
}

const driveProvider: StorageProvider = {
  id: 'google_drive',
  async upload(file, ctx) {
    const res = await callable<Record<string, unknown>, DriveResult>('driveUpload', {
      ...ctx,
      fileName: file.name,
      mimeType: file.type,
      base64: await fileToBase64(file),
    });
    return { source: 'google_drive_upload', fileName: res.name, fileUrl: res.webViewLink, driveFileId: res.fileId, mimeType: res.mimeType };
  },
  async listInbox(search) {
    return callable<{ search: string }, DriveFile[]>('driveListInbox', { search });
  },
  async linkExisting(fileId, ctx) {
    const res = await callable<Record<string, unknown>, DriveResult>('driveLinkExisting', { ...ctx, fileId });
    return { source: 'google_drive_existing', fileName: res.name, fileUrl: res.webViewLink, driveFileId: res.fileId, mimeType: res.mimeType };
  },
};

/** Provider for file uploads in this deployment, or null when only URLs are allowed. */
export function getUploadProvider(settings: OrganizationSettings | null): StorageProvider | null {
  if (!UPLOADS_ENABLED || !settings) return null;
  return settings.storageConfig.provider === 'google_drive' ? driveProvider : firebaseStorageProvider;
}

/**
 * Opens a Drive document through the backend (the user may not have Drive access).
 * Other sources open their URL directly.
 */
export async function openDriveDocument(documentId: string) {
  const res = await callable<{ documentId: string }, { base64: string; mimeType: string }>('driveGetFile', { documentId });
  const bytes = Uint8Array.from(atob(res.base64), (c) => c.charCodeAt(0));
  const url = URL.createObjectURL(new Blob([bytes], { type: res.mimeType }));
  window.open(url, '_blank', 'noopener');
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}
