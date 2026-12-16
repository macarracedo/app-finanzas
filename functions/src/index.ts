// Google Drive integration (Phase 3). Requires the Firebase Blaze plan.
//
// The browser never calls Drive: these callable functions run with the
// project's service account (share the organization's Drive folder with it) and
// check the caller's permissions (users/{uid}.grants) in Firestore first. Volunteers therefore
// never need direct access to the association's Drive.
import { initializeApp } from 'firebase-admin/app';
import { getFirestore } from 'firebase-admin/firestore';
import { setGlobalOptions } from 'firebase-functions/v2';
import { HttpsError, onCall, type CallableRequest } from 'firebase-functions/v2/https';
import { auth as gauth, drive as driveApi, type drive_v3 } from '@googleapis/drive';
import { Readable } from 'node:stream';

initializeApp();
setGlobalOptions({ region: 'europe-west1', maxInstances: 5 });
const db = getFirestore();

const MAX_BYTES = 7 * 1024 * 1024;

/** Effective permissions compiled by the admin client (see src/lib/permissionCatalog.ts). */
interface Grants {
  org?: string[];
  communities?: Record<string, string[]>;
  campaigns?: Record<string, string[]>;
  any?: string[];
}

interface UserDoc {
  globalRole: 'superadmin' | 'admin' | 'member' | 'board_viewer';
  grants?: Grants;
  mergedInto?: string;
}

interface Scope {
  scopeCommunityId: string;
  scopeCampaignId: string | null;
  direction: 'issued' | 'received';
  documentId: string;
  year: string;
}

function driveClient(): drive_v3.Drive {
  const auth = new gauth.GoogleAuth({ scopes: ['https://www.googleapis.com/auth/drive'] });
  return driveApi({ version: 'v3', auth });
}

async function loadUser(req: CallableRequest): Promise<{ uid: string; user: UserDoc }> {
  const uid = req.auth?.uid;
  if (!uid) throw new HttpsError('unauthenticated', 'Sign in required.');
  const snap = await db.doc(`users/${uid}`).get();
  if (!snap.exists) throw new HttpsError('permission-denied', 'No profile.');
  let user = snap.data() as UserDoc;
  // A linked (merged) account acts with the permissions of its main account.
  if (user.mergedInto) {
    const main = await db.doc(`users/${user.mergedInto}`).get();
    if (!main.exists) throw new HttpsError('permission-denied', 'No profile.');
    user = main.data() as UserDoc;
  }
  return { uid, user };
}

async function loadSettings() {
  const snap = await db.doc('organization_settings/main').get();
  const storage = snap.get('storageConfig') as
    | {
        provider: string;
        driveRootFolderId: string;
        driveIssuedTemplate: string;
        driveReceivedTemplate: string;
        driveInboxFolderId: string;
      }
    | undefined;
  if (!storage || storage.provider !== 'google_drive') {
    throw new HttpsError('failed-precondition', 'Google Drive storage is not enabled in the settings.');
  }
  return storage;
}

function str(v: unknown, max: number): string {
  if (typeof v !== 'string' || v.length === 0 || v.length > max) throw new HttpsError('invalid-argument', 'Invalid input.');
  return v;
}

function parseScope(data: Record<string, unknown>): Scope {
  const direction = data.direction === 'issued' ? 'issued' : data.direction === 'received' ? 'received' : null;
  if (!direction) throw new HttpsError('invalid-argument', 'Invalid direction.');
  const year = str(data.year, 4);
  if (!/^\d{4}$/.test(year)) throw new HttpsError('invalid-argument', 'Invalid year.');
  return {
    scopeCommunityId: str(data.scopeCommunityId, 128),
    scopeCampaignId: data.scopeCampaignId == null ? null : str(data.scopeCampaignId, 128),
    direction,
    documentId: str(data.documentId, 128),
    year,
  };
}

const isAdmin = (u: UserDoc) => u.globalRole === 'superadmin' || u.globalRole === 'admin';

/** True when the user holds the permission at organization, community or campaign level. */
function can(u: UserDoc, perm: string, communityId: string | null, campaignId: string | null): boolean {
  if (isAdmin(u)) return true;
  const g = u.grants;
  if (!g) return false;
  return (
    !!g.org?.includes(perm) ||
    (communityId !== null && !!g.communities?.[communityId]?.includes(perm)) ||
    (campaignId !== null && !!g.campaigns?.[campaignId]?.includes(perm))
  );
}

/** Mirrors the document create rule in firestore.rules. */
function canContribute(u: UserDoc, scope: Scope): boolean {
  return (
    can(u, 'movements.create', scope.scopeCommunityId, scope.scopeCampaignId) ||
    can(u, 'movements.edit', scope.scopeCommunityId, scope.scopeCampaignId)
  );
}

function canContributeAnywhere(u: UserDoc): boolean {
  return isAdmin(u) || !!u.grants?.any?.some((p) => p === 'movements.create' || p === 'movements.edit');
}

/** Mirrors the document read rule in firestore.rules (plus the first linked movement's payer). */
async function canRead(uid: string, u: UserDoc, d: FirebaseFirestore.DocumentData): Promise<boolean> {
  if (can(u, 'movements.read', d.scopeCommunityId ?? null, d.scopeCampaignId ?? null)) return true;
  if (d.uploadedBy === uid) return true;
  const first = (d.linkedMovementIds as string[] | undefined)?.[0];
  if (!first) return false;
  const m = (await db.doc(`ledger_movements/${first}`).get()).data();
  if (!m) return false;
  return m.payerId === uid || m.createdBy === uid || can(u, 'movements.read', m.communityId ?? null, m.campaignId ?? null);
}

async function assertScope(scope: Scope) {
  const community = await db.doc(`communities/${scope.scopeCommunityId}`).get();
  if (!community.exists) throw new HttpsError('not-found', 'Community not found.');
  let campaignName = '';
  if (scope.scopeCampaignId) {
    const campaign = await db.doc(`campaigns/${scope.scopeCampaignId}`).get();
    if (!campaign.exists || campaign.get('communityId') !== scope.scopeCommunityId) {
      throw new HttpsError('invalid-argument', 'Campaign does not belong to the community.');
    }
    campaignName = campaign.get('name');
  }
  return { communityName: community.get('name') as string, campaignName };
}

function sanitizeSegment(s: string): string {
  return s.replace(/[\\/]/g, '-').trim().slice(0, 100) || '-';
}

function escapeQuery(s: string): string {
  return s.replace(/\\/g, '\\\\').replace(/'/g, "\\'");
}

async function ensureFolder(drive: drive_v3.Drive, parentId: string, name: string): Promise<string> {
  const q = `'${escapeQuery(parentId)}' in parents and name = '${escapeQuery(name)}' and mimeType = 'application/vnd.google-apps.folder' and trashed = false`;
  const found = await drive.files.list({ q, fields: 'files(id)', supportsAllDrives: true, includeItemsFromAllDrives: true });
  const existing = found.data.files?.[0]?.id;
  if (existing) return existing;
  const created = await drive.files.create({
    requestBody: { name, parents: [parentId], mimeType: 'application/vnd.google-apps.folder' },
    fields: 'id',
    supportsAllDrives: true,
  });
  return created.data.id!;
}

/** "{year}/{community}/Recibidas" -> nested folders under the root (created on demand). */
async function resolveFolder(drive: drive_v3.Drive, rootId: string, template: string, vars: Record<string, string>) {
  const path = (template || '{year}')
    .replace(/\{(\w+)\}/g, (_, k: string) => vars[k] ?? '')
    .split('/')
    .map(sanitizeSegment)
    .filter((s) => s !== '-');
  let current = rootId;
  for (const segment of path) current = await ensureFolder(drive, current, segment);
  return current;
}

async function targetFolder(drive: drive_v3.Drive, scope: Scope) {
  const settings = await loadSettings();
  if (!settings.driveRootFolderId) throw new HttpsError('failed-precondition', 'Drive root folder is not configured.');
  const { communityName, campaignName } = await assertScope(scope);
  const template = scope.direction === 'issued' ? settings.driveIssuedTemplate : settings.driveReceivedTemplate;
  return resolveFolder(drive, settings.driveRootFolderId, template, {
    year: scope.year,
    community: communityName,
    campaign: campaignName,
  });
}

export const driveUpload = onCall({ memory: '512MiB' }, async (req) => {
  const { uid, user } = await loadUser(req);
  const data = (req.data ?? {}) as Record<string, unknown>;
  const scope = parseScope(data);
  if (!canContribute(user, scope)) throw new HttpsError('permission-denied', 'Not allowed in this scope.');
  const fileName = str(data.fileName, 200);
  const mimeType = str(data.mimeType, 100);
  if (!/^(application\/pdf|image\/(png|jpeg|webp|heic))$/.test(mimeType)) {
    throw new HttpsError('invalid-argument', 'Unsupported file type.');
  }
  const bytes = Buffer.from(str(data.base64, Math.ceil((MAX_BYTES * 4) / 3) + 8), 'base64');
  if (bytes.length === 0 || bytes.length > MAX_BYTES) throw new HttpsError('invalid-argument', 'File too large.');

  const drive = driveClient();
  const folderId = await targetFolder(drive, scope);
  const created = await drive.files.create({
    requestBody: { name: fileName, parents: [folderId], appProperties: { documentId: scope.documentId, uploadedBy: uid } },
    media: { mimeType, body: Readable.from(bytes) },
    fields: 'id,name,mimeType,webViewLink',
    supportsAllDrives: true,
  });
  return {
    fileId: created.data.id,
    name: created.data.name,
    mimeType: created.data.mimeType,
    webViewLink: created.data.webViewLink,
  };
});

export const driveListInbox = onCall(async (req) => {
  const { user } = await loadUser(req);
  if (!canContributeAnywhere(user)) throw new HttpsError('permission-denied', 'Not allowed.');
  const settings = await loadSettings();
  if (!settings.driveInboxFolderId) throw new HttpsError('failed-precondition', 'Drive inbox folder is not configured.');
  const search = typeof req.data?.search === 'string' ? req.data.search.slice(0, 100) : '';
  const q =
    `'${escapeQuery(settings.driveInboxFolderId)}' in parents and trashed = false and mimeType != 'application/vnd.google-apps.folder'` +
    (search ? ` and name contains '${escapeQuery(search)}'` : '');
  const res = await driveClient().files.list({
    q,
    fields: 'files(id,name,mimeType,modifiedTime)',
    orderBy: 'modifiedTime desc',
    pageSize: 50,
    supportsAllDrives: true,
    includeItemsFromAllDrives: true,
  });
  return (res.data.files ?? []).map((f) => ({ id: f.id, name: f.name, mimeType: f.mimeType, modifiedTime: f.modifiedTime }));
});

/** Links a file from the inbox folder and files it into the classified folder. */
export const driveLinkExisting = onCall(async (req) => {
  const { user } = await loadUser(req);
  const data = (req.data ?? {}) as Record<string, unknown>;
  const scope = parseScope(data);
  if (!canContribute(user, scope)) throw new HttpsError('permission-denied', 'Not allowed in this scope.');
  const fileId = str(data.fileId, 200);
  const settings = await loadSettings();
  const drive = driveClient();
  const file = await drive.files.get({ fileId, fields: 'id,name,mimeType,parents,webViewLink', supportsAllDrives: true });
  // Only files dropped in the inbox can be linked (not arbitrary files of the Drive).
  if (!settings.driveInboxFolderId || !file.data.parents?.includes(settings.driveInboxFolderId)) {
    throw new HttpsError('permission-denied', 'The file is not in the inbox folder.');
  }
  const folderId = await targetFolder(drive, scope);
  const moved = await drive.files.update({
    fileId,
    addParents: folderId,
    removeParents: settings.driveInboxFolderId,
    fields: 'id,name,mimeType,webViewLink',
    supportsAllDrives: true,
  });
  return { fileId: moved.data.id, name: moved.data.name, mimeType: moved.data.mimeType, webViewLink: moved.data.webViewLink };
});

/** Streams a Drive document to a user allowed to read it in Firestore. */
export const driveGetFile = onCall({ memory: '512MiB' }, async (req) => {
  const { uid, user } = await loadUser(req);
  const documentId = str(req.data?.documentId, 128);
  const snap = await db.doc(`documents/${documentId}`).get();
  const d = snap.data();
  if (!d || !d.driveFileId) throw new HttpsError('not-found', 'Document not found.');
  if (!(await canRead(uid, user, d))) throw new HttpsError('permission-denied', 'Not allowed.');
  const drive = driveClient();
  const meta = await drive.files.get({ fileId: d.driveFileId, fields: 'size,mimeType', supportsAllDrives: true });
  if (Number(meta.data.size ?? 0) > MAX_BYTES) throw new HttpsError('failed-precondition', 'File too large to stream.');
  const content = await drive.files.get(
    { fileId: d.driveFileId, alt: 'media', supportsAllDrives: true },
    { responseType: 'arraybuffer' },
  );
  return { base64: Buffer.from(content.data as ArrayBuffer).toString('base64'), mimeType: meta.data.mimeType ?? 'application/octet-stream' };
});
