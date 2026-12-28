// Read-only Google Drive access from the browser, with the signed-in user's own
// Google account (no Cloud Functions, so it works on the free plan).
//
// Safety: the OAuth scope is drive.readonly. With it Google lets the app list
// folders (including the shared drives the user belongs to) and view/download
// files, but never create, move, rename, share or delete anything. On top of
// that, every request in this module is an HTTP GET. Anything that does not fit
// is fixed in Drive. Downloaded files stay in the browser's memory.
//
// The access token is kept in sessionStorage (cleared on tab close / disconnect)
// and lasts ~50 minutes (Google OAuth access tokens expire after one hour).
import { GoogleAuthProvider, reauthenticateWithPopup, type User, type UserCredential } from 'firebase/auth';
import { auth } from '../../firebase';
import { DriveError } from './errors';

export const DRIVE_SCOPE = 'https://www.googleapis.com/auth/drive.readonly';
export const DRIVE_WRITE_SCOPE = 'https://www.googleapis.com/auth/drive.file';
export const FOLDER_MIME = 'application/vnd.google-apps.folder';
const SHORTCUT_MIME = 'application/vnd.google-apps.shortcut';
const API = 'https://www.googleapis.com/drive/v3/';
const FILE_FIELDS = 'id,name,mimeType,webViewLink,createdTime,modifiedTime,size';
// Shared drives (Google Workspace) are included: an association folder often lives there.
const ALL_DRIVES = { supportsAllDrives: 'true', includeItemsFromAllDrives: 'true', corpora: 'allDrives' };

export interface DriveItem {
  id: string;
  name: string;
  mimeType: string;
  webViewLink: string;
  createdTime?: string;
  modifiedTime: string;
  /** Bytes; absent for Google Docs/Sheets/Slides. */
  size?: number;
}

export interface DrivePage {
  items: DriveItem[];
  nextPageToken: string | null;
}

const STORAGE_KEY = 'gdg.drive.session';

type DriveSession = { uid: string; token: string; expiresAt: number; canWrite?: boolean };

function readStoredSession(): DriveSession | null {
  try {
    if (typeof window === 'undefined') return null;
    const raw = window.sessionStorage.getItem(STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<DriveSession>;
    if (
      typeof parsed.uid === 'string' &&
      typeof parsed.token === 'string' &&
      typeof parsed.expiresAt === 'number' &&
      parsed.expiresAt > Date.now()
    ) {
      return {
        uid: parsed.uid,
        token: parsed.token,
        expiresAt: parsed.expiresAt,
        canWrite: Boolean(parsed.canWrite),
      };
    }
    window.sessionStorage.removeItem(STORAGE_KEY);
  } catch {
    /* storage unavailable */
  }
  return null;
}

/** True when the active Drive session has write/upload permission (`drive.file`). */
export function hasDriveWriteScope(_uid?: string): boolean {
  if (!session) session = readStoredSession();
  if (!session) return false;
  if (session.expiresAt <= Date.now()) {
    writeStoredSession(null);
    return false;
  }
  return session.uid === auth.currentUser?.uid && Boolean(session.canWrite);
}

const DRIVE_SESSION_EVENT = 'gdg-drive-session';

export function subscribeDriveSession(listener: () => void): () => void {
  if (typeof window === 'undefined') return () => {};
  window.addEventListener(DRIVE_SESSION_EVENT, listener);
  return () => window.removeEventListener(DRIVE_SESSION_EVENT, listener);
}

function writeStoredSession(next: DriveSession | null) {
  const prev = session;
  const changed =
    Boolean(prev) !== Boolean(next) ||
    prev?.token !== next?.token ||
    prev?.uid !== next?.uid ||
    Boolean(prev?.canWrite) !== Boolean(next?.canWrite);
  session = next;
  try {
    if (typeof window === 'undefined') return;
    if (next) window.sessionStorage.setItem(STORAGE_KEY, JSON.stringify(next));
    else window.sessionStorage.removeItem(STORAGE_KEY);
    if (changed) {
      queueMicrotask(() => window.dispatchEvent(new Event(DRIVE_SESSION_EVENT)));
    }
  } catch {
    /* storage unavailable */
  }
}

let session: DriveSession | null = readStoredSession();

/**
 * The token belongs to the signed-in Firebase account (which may be a merged,
 * secondary account of the effective user), so it is checked against it.
 */
export function isDriveConnected(_uid?: string): boolean {
  if (!session) session = readStoredSession();
  if (!session) return false;
  if (session.expiresAt <= Date.now()) {
    writeStoredSession(null);
    return false;
  }
  return session.uid === auth.currentUser?.uid;
}

export function disconnectDrive() {
  writeStoredSession(null);
}

/**
 * Asks Google (popup) for read-only Drive metadata access with the same Google
 * account the user signed in with.
 */
export async function connectDrive(user: User): Promise<void> {
  const google = user.providerData.find((p) => p.providerId === 'google.com');
  if (!google) throw new DriveError('noGoogleAccount');
  const provider = new GoogleAuthProvider();
  provider.addScope(DRIVE_SCOPE);
  provider.setCustomParameters({ login_hint: google.email ?? '' });
  let result: UserCredential;
  try {
    result = await reauthenticateWithPopup(user, provider);
  } catch (e) {
    const code = (e as { code?: string })?.code ?? '';
    if (code === 'auth/popup-closed-by-user' || code === 'auth/cancelled-popup-request') throw new DriveError('popupClosed');
    if (code === 'auth/popup-blocked') throw new DriveError('popupBlocked');
    if (code === 'auth/user-mismatch') throw new DriveError('accountMismatch');
    throw new DriveError('generic', (e as Error)?.message ?? '');
  }
  const token = GoogleAuthProvider.credentialFromResult(result)?.accessToken;
  if (!token) throw new DriveError('noToken');
  writeStoredSession({ uid: user.uid, token, expiresAt: Date.now() + 50 * 60_000 });
}

/**
 * Asks Google (popup) for Drive read + file-write access (`drive.file`) so the
 * user can upload generated invoice PDFs directly to Drive.
 */
export async function connectDriveWithWrite(user: User): Promise<void> {
  const google = user.providerData.find((p) => p.providerId === 'google.com');
  if (!google) throw new DriveError('noGoogleAccount');
  const provider = new GoogleAuthProvider();
  provider.addScope(DRIVE_SCOPE);
  provider.addScope(DRIVE_WRITE_SCOPE);
  provider.setCustomParameters({ login_hint: google.email ?? '', prompt: 'consent' });
  let result: UserCredential;
  try {
    result = await reauthenticateWithPopup(user, provider);
  } catch (e) {
    const code = (e as { code?: string })?.code ?? '';
    if (code === 'auth/popup-closed-by-user' || code === 'auth/cancelled-popup-request') throw new DriveError('popupClosed');
    if (code === 'auth/popup-blocked') throw new DriveError('popupBlocked');
    if (code === 'auth/user-mismatch') throw new DriveError('accountMismatch');
    throw new DriveError('generic', (e as Error)?.message ?? '');
  }
  const token = GoogleAuthProvider.credentialFromResult(result)?.accessToken;
  if (!token) throw new DriveError('noToken');
  writeStoredSession({ uid: user.uid, token, expiresAt: Date.now() + 50 * 60_000, canWrite: true });
}

async function get<T>(path: string, params: Record<string, string>): Promise<T> {
  return (await request(path, params)).json() as Promise<T>;
}

/** GET only: this module never sends anything that could change Drive. */
async function request(path: string, params: Record<string, string>): Promise<Response> {
  if (!session) session = readStoredSession();
  if (!session || session.expiresAt <= Date.now()) {
    writeStoredSession(null);
    throw new DriveError('notConnected');
  }
  const url = new URL(path, API);
  Object.entries(params).forEach(([k, v]) => url.searchParams.set(k, v));
  const res = await fetch(url, { method: 'GET', headers: { Authorization: `Bearer ${session.token}` } });
  if (res.ok) return res;
  const body = (await res.json().catch(() => null)) as {
    error?: { message?: string; status?: string; errors?: { reason?: string }[]; details?: { reason?: string }[] };
  } | null;
  const reasons = [
    body?.error?.status,
    ...(body?.error?.errors ?? []).map((x) => x.reason),
    ...(body?.error?.details ?? []).map((x) => x.reason),
  ].filter(Boolean) as string[];
  const message = body?.error?.message ?? res.statusText;
  if (res.status === 401) {
    writeStoredSession(null);
    throw new DriveError('expired');
  }
  if (reasons.some((r) => ['accessNotConfigured', 'SERVICE_DISABLED'].includes(r)) || /has not been used|is disabled/i.test(message)) {
    throw new DriveError('apiDisabled', message);
  }
  if (reasons.some((r) => ['insufficientPermissions', 'ACCESS_TOKEN_SCOPE_INSUFFICIENT'].includes(r))) {
    throw new DriveError('scopeDenied');
  }
  if (res.status === 404) throw new DriveError('notFound');
  throw new DriveError('generic', message);
}

const ID_RE = /^[A-Za-z0-9_-]{1,200}$/;

export function isDriveId(id: string): boolean {
  return ID_RE.test(id);
}

/** Drive query string literal. */
const quote = (s: string) => `'${s.replace(/\\/g, '\\\\').replace(/'/g, "\\'")}'`;

function checkId(id: string): string {
  if (id !== 'root' && !ID_RE.test(id)) throw new DriveError('notFound');
  return id;
}

interface FilesResponse {
  files?: Partial<DriveItem>[];
  nextPageToken?: string;
}

function toItem(f: Partial<DriveItem>): DriveItem {
  return {
    id: f.id ?? '',
    name: f.name ?? '',
    mimeType: f.mimeType ?? '',
    webViewLink: f.webViewLink || `https://drive.google.com/file/d/${f.id}/view`,
    modifiedTime: f.modifiedTime ?? '',
    ...(f.size !== undefined ? { size: Number(f.size) } : {}),
  };
}

async function listFiles(q: string, pageToken: string | null, pageSize: number, orderBy?: string): Promise<DrivePage> {
  const res = await get<FilesResponse>('files', {
    ...ALL_DRIVES,
    q,
    pageSize: String(pageSize),
    fields: `nextPageToken,files(${FILE_FIELDS})`,
    ...(orderBy ? { orderBy } : {}),
    ...(pageToken ? { pageToken } : {}),
  });
  return {
    items: (res.files ?? []).filter((f) => f.id && f.mimeType !== SHORTCUT_MIME).map(toItem),
    nextPageToken: res.nextPageToken ?? null,
  };
}

/**
 * Checks whether a Drive file actually exists and is not trashed.
 * Returns `false` when Drive reports 404 or `trashed === true`.
 */
export async function checkDriveFileExists(fileId: string): Promise<boolean> {
  try {
    const res = await get<{ id?: string; trashed?: boolean }>(`files/${checkId(fileId)}`, {
      supportsAllDrives: 'true',
      fields: 'id,trashed',
    });
    return Boolean(res.id) && !res.trashed;
  } catch (e) {
    if (e instanceof DriveError && e.code === 'notFound') return false;
    throw e;
  }
}

/**
 * Checks whether the active Drive user can create files/subfolders inside `folderId`
 * by inspecting `capabilities.canAddChildren`.
 */
export async function checkFolderWritePermission(
  folderId: string,
): Promise<{ id: string; name: string; canAddChildren: boolean }> {
  const res = await get<{ id?: string; name?: string; mimeType?: string; capabilities?: { canAddChildren?: boolean } }>(
    `files/${checkId(folderId)}`,
    {
      supportsAllDrives: 'true',
      fields: 'id,name,mimeType,capabilities(canAddChildren)',
    },
  );
  return {
    id: res.id ?? folderId,
    name: res.name ?? folderId,
    canAddChildren: Boolean(res.capabilities?.canAddChildren),
  };
}

/**
 * Finds an existing non-trashed subfolder by exact name (case-insensitive) inside
 * `parentFolderId`, or creates it when missing (requires write scope).
 */
export async function ensureDriveFolder(name: string, parentFolderId: string): Promise<string> {
  if (!session) session = readStoredSession();
  if (!session || session.expiresAt <= Date.now()) {
    writeStoredSession(null);
    throw new DriveError('notConnected');
  }
  if (!session.canWrite) throw new DriveError('scopeDenied');

  const safeName = name.trim();
  if (!safeName) return checkId(parentFolderId);

  const page = await listFolder(parentFolderId);
  const existing = page.items.find(
    (item) => item.mimeType === FOLDER_MIME && item.name.trim().toLowerCase() === safeName.toLowerCase(),
  );
  if (existing) return existing.id;

  const url = new URL('files', API);
  url.searchParams.set('supportsAllDrives', 'true');
  url.searchParams.set('fields', 'id,name');

  const res = await fetch(url, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${session.token}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      name: safeName,
      mimeType: FOLDER_MIME,
      parents: [checkId(parentFolderId)],
    }),
  });
  if (!res.ok) {
    const body = (await res.json().catch(() => null)) as { error?: { message?: string } } | null;
    if (res.status === 401) {
      writeStoredSession(null);
      throw new DriveError('expired');
    }
    if (res.status === 403) throw new DriveError('scopeDenied', body?.error?.message ?? '');
    throw new DriveError('generic', body?.error?.message ?? res.statusText);
  }
  const created = (await res.json()) as { id?: string };
  if (!created.id) throw new DriveError('generic', 'Drive folder creation returned no id');
  return created.id;
}

/**
 * Uploads a PDF Blob into `parentFolderId` using Google Drive v3 multipart upload.
 * Requires an active Drive session with `drive.file` write permission.
 */
export async function uploadPdfToDrive(
  fileName: string,
  pdfBlob: Blob,
  parentFolderId: string,
): Promise<DriveItem> {
  if (!session) session = readStoredSession();
  if (!session || session.expiresAt <= Date.now()) {
    writeStoredSession(null);
    throw new DriveError('notConnected');
  }
  if (!session.canWrite) throw new DriveError('scopeDenied');

  const boundary = `gdg-invoice-${Date.now()}-${Math.random().toString(16).slice(2)}`;
  const metadata = JSON.stringify({
    name: fileName,
    mimeType: 'application/pdf',
    parents: [checkId(parentFolderId)],
  });

  const body = new Blob([
    `--${boundary}\r\n`,
    'Content-Type: application/json; charset=UTF-8\r\n\r\n',
    metadata,
    `\r\n--${boundary}\r\n`,
    'Content-Type: application/pdf\r\n\r\n',
    pdfBlob,
    `\r\n--${boundary}--`,
  ]);

  const url = new URL('https://www.googleapis.com/upload/drive/v3/files');
  url.searchParams.set('uploadType', 'multipart');
  url.searchParams.set('supportsAllDrives', 'true');
  url.searchParams.set('fields', FILE_FIELDS);

  const res = await fetch(url, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${session.token}`,
      'Content-Type': `multipart/related; boundary=${boundary}`,
    },
    body,
  });

  if (!res.ok) {
    const errBody = (await res.json().catch(() => null)) as {
      error?: { message?: string; errors?: { reason?: string }[] };
    } | null;
    if (res.status === 401) {
      writeStoredSession(null);
      throw new DriveError('expired');
    }
    const reasons = (errBody?.error?.errors ?? []).map((x) => x.reason ?? '');
    if (res.status === 403 || reasons.some((r) => ['insufficientPermissions', 'ACCESS_TOKEN_SCOPE_INSUFFICIENT'].includes(r))) {
      throw new DriveError('scopeDenied', errBody?.error?.message ?? '');
    }
    throw new DriveError('generic', errBody?.error?.message ?? res.statusText);
  }

  const uploaded = (await res.json()) as Partial<DriveItem>;
  if (!uploaded.id) throw new DriveError('generic', 'Drive upload returned no file id');
  return toItem(uploaded);
}

/**
 * Uploads a JSON payload (e.g. a backup file) into `parentFolderId` via Drive v3 multipart upload.
 * Requires an active Drive session with `drive.file` write permission.
 */
export async function uploadJsonToDrive(
  fileName: string,
  payload: unknown,
  parentFolderId: string,
): Promise<DriveItem> {
  if (!session) session = readStoredSession();
  if (!session || session.expiresAt <= Date.now()) {
    writeStoredSession(null);
    throw new DriveError('notConnected');
  }
  if (!session.canWrite) throw new DriveError('scopeDenied');

  const jsonBlob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
  const boundary = `gdg-json-${Date.now()}-${Math.random().toString(16).slice(2)}`;
  const metadata = JSON.stringify({
    name: fileName,
    mimeType: 'application/json',
    parents: [checkId(parentFolderId)],
  });
  const body = new Blob([
    `--${boundary}\r\n`,
    'Content-Type: application/json; charset=UTF-8\r\n\r\n',
    metadata,
    `\r\n--${boundary}\r\n`,
    'Content-Type: application/json\r\n\r\n',
    jsonBlob,
    `\r\n--${boundary}--`,
  ]);
  const url = new URL('https://www.googleapis.com/upload/drive/v3/files');
  url.searchParams.set('uploadType', 'multipart');
  url.searchParams.set('supportsAllDrives', 'true');
  url.searchParams.set('fields', FILE_FIELDS);
  const res = await fetch(url, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${session.token}`,
      'Content-Type': `multipart/related; boundary=${boundary}`,
    },
    body,
  });
  if (!res.ok) {
    const errBody = (await res.json().catch(() => null)) as { error?: { message?: string } } | null;
    if (res.status === 401) {
      writeStoredSession(null);
      throw new DriveError('expired');
    }
    if (res.status === 403) throw new DriveError('scopeDenied', errBody?.error?.message ?? '');
    throw new DriveError('generic', errBody?.error?.message ?? res.statusText);
  }
  const uploaded = (await res.json()) as Partial<DriveItem>;
  if (!uploaded.id) throw new DriveError('generic', 'Drive upload returned no file id');
  return toItem(uploaded);
}

/** Folders first, then files, by name. 'root' is the user's My Drive. */
export function listFolder(folderId: string, pageToken: string | null = null, pageSize = 200): Promise<DrivePage> {
  return listFiles(`${quote(checkId(folderId))} in parents and trashed = false`, pageToken, pageSize, 'folder,name_natural');
}

/** Files (not folders) whose name contains the text, anywhere the user can see. */
export function searchFiles(text: string, pageToken: string | null = null): Promise<DrivePage> {
  return listFiles(
    `name contains ${quote(text.slice(0, 100))} and trashed = false and mimeType != ${quote(FOLDER_MIME)}`,
    pageToken,
    100,
  );
}

export function listSharedWithMe(pageToken: string | null = null): Promise<DrivePage> {
  return listFiles('sharedWithMe = true and trashed = false', pageToken, 200, 'folder,name_natural');
}

/** Shared drives, presented as folders. */
export async function listSharedDrives(): Promise<DriveItem[]> {
  const res = await get<{ drives?: { id: string; name: string }[] }>('drives', { pageSize: '100', fields: 'drives(id,name)' });
  return (res.drives ?? []).map((d) => ({ id: d.id, name: d.name, mimeType: FOLDER_MIME, webViewLink: '', modifiedTime: '' }));
}

export async function getItem(id: string): Promise<DriveItem> {
  return toItem(await get<Partial<DriveItem>>(`files/${checkId(id)}`, { supportsAllDrives: 'true', fields: FILE_FIELDS }));
}

/** Larger files are opened in Drive instead of being loaded into the page. */
export const MAX_PREVIEW_BYTES = 30 * 1024 * 1024;

const GOOGLE_NATIVE = 'application/vnd.google-apps.';

export interface DownloadedFile {
  blob: Blob;
  /** File name to save it with (Google Docs are exported as PDF). */
  name: string;
  mimeType: string;
  /** Real file creation timestamp in Google Drive (ISO 8601). */
  createdTime?: string;
  /** Real file last modification timestamp in Google Drive (ISO 8601). */
  modifiedTime?: string;
}

/**
 * Downloads a file's content into memory (read-only GET). Google Docs, Sheets and
 * Slides are exported as PDF.
 */
export async function downloadFile(id: string): Promise<DownloadedFile> {
  const meta = await getItem(id);
  if (meta.mimeType === FOLDER_MIME) throw new DriveError('notFound');
  if (meta.size !== undefined && meta.size > MAX_PREVIEW_BYTES) throw new DriveError('tooLarge');
  if (meta.mimeType.startsWith(GOOGLE_NATIVE)) {
    const res = await request(`files/${checkId(id)}/export`, { mimeType: 'application/pdf' });
    return {
      blob: await res.blob(),
      name: `${meta.name}.pdf`,
      mimeType: 'application/pdf',
      createdTime: meta.createdTime,
      modifiedTime: meta.modifiedTime,
    };
  }
  const res = await request(`files/${checkId(id)}`, { alt: 'media', supportsAllDrives: 'true' });
  const blob = await res.blob();
  const mimeType = meta.mimeType || blob.type;
  return {
    blob: blob.type === mimeType ? blob : new Blob([blob], { type: mimeType }),
    name: meta.name,
    mimeType,
    createdTime: meta.createdTime,
    modifiedTime: meta.modifiedTime,
  };
}

export interface ScannedFile extends DriveItem {
  /** Folder names from the scanned root down to the file's folder. */
  folderPath: string[];
}

export interface ScanResult {
  files: ScannedFile[];
  folders: number;
  /** True when the limits stopped the scan: some files may be missing. */
  truncated: boolean;
}

/**
 * Walks the folder tree under rootId, entering only the folders accepted by
 * shouldDescend (so unrelated parts of the Drive are never listed).
 */
export async function scanTree(
  rootId: string,
  shouldDescend: (path: string[]) => boolean,
  onProgress?: (folders: number, files: number) => void,
  limits = { folders: 500, files: 5000 },
): Promise<ScanResult> {
  const queue: { id: string; path: string[] }[] = [{ id: rootId, path: [] }];
  const files: ScannedFile[] = [];
  let folders = 0;
  while (queue.length > 0) {
    const folder = queue.shift()!;
    folders += 1;
    if (folders > limits.folders) return { files, folders: folders - 1, truncated: true };
    let pageToken: string | null = null;
    do {
      const page: DrivePage = await listFolder(folder.id, pageToken, 1000);
      for (const item of page.items) {
        if (item.mimeType === FOLDER_MIME) {
          const path = [...folder.path, item.name];
          if (shouldDescend(path)) queue.push({ id: item.id, path });
        } else {
          files.push({ ...item, folderPath: folder.path });
          if (files.length >= limits.files) return { files, folders, truncated: true };
        }
      }
      pageToken = page.nextPageToken;
      onProgress?.(folders, files.length);
    } while (pageToken);
  }
  return { files, folders, truncated: false };
}
