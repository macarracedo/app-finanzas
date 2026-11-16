// Drive folder catalog: which folders hold invoices, what kind they are and which
// community they belong to. Pure functions (no Firebase, no network) so the
// matching and the sync plan are unit-tested.
import { normalizeLabel } from '../bank/import/statement';
import type { Community, DocumentDirection, DriveCatalogConfig, DriveFolderRule, FinancialDocument } from '../../types';
import type { ScannedFile } from './driveApi';

export const DEFAULT_RULES: DriveFolderRule[] = [
  { path: 'Facturas Recibidas', direction: 'received', communityId: '' },
  { path: 'Facturas Emitidas', direction: 'issued', communityId: '' },
];

export type CatalogConfigDraft = Omit<DriveCatalogConfig, 'lastSyncAt' | 'lastSyncBy' | 'updatedAt'>;

export function emptyCatalogConfig(): CatalogConfigDraft {
  return {
    rootFolderId: '',
    rootFolderName: '',
    rules: DEFAULT_RULES.map((r) => ({ ...r })),
    communityFolders: {},
    defaultCommunityId: '',
  };
}

export function documentIdForDrive(fileId: string): string {
  return `gd-${fileId}`;
}

export function splitPath(path: string): string[] {
  return path
    .split('/')
    .map((s) => s.trim())
    .filter(Boolean);
}

export interface CommunityFolder {
  id: string;
  folder: string;
}

/** Folder name expected for each community under {community}. */
export function communityFolderList(config: Pick<DriveCatalogConfig, 'communityFolders'>, communities: Community[]): CommunityFolder[] {
  return communities.map((c) => ({ id: c.id, folder: config.communityFolders[c.id]?.trim() || c.name }));
}

const same = (a: string, b: string) => normalizeLabel(a) === normalizeLabel(b);

/** Matches one pattern segment; returns the community id for {community}. */
function segment(pattern: string, actual: string, communities: CommunityFolder[]): { ok: boolean; communityId?: string } {
  const p = pattern.trim();
  if (p === '*') return { ok: true };
  if (p === '{year}') return { ok: /^\d{4}$/.test(actual.trim()) };
  if (p === '{community}') {
    const c = communities.find((x) => same(x.folder, actual));
    return c ? { ok: true, communityId: c.id } : { ok: false };
  }
  return { ok: same(p, actual) };
}

export interface FolderMatch {
  ruleIndex: number;
  direction: DocumentDirection;
  communityId: string;
}

export type NoMatchReason = 'noRule' | 'noCommunity';

/**
 * First rule whose path is a prefix of the file's folder path (files in deeper
 * subfolders, e.g. one per year, belong to the same rule).
 */
export function matchFolder(
  rules: DriveFolderRule[],
  folderPath: string[],
  communities: CommunityFolder[],
  defaultCommunityId: string,
): FolderMatch | NoMatchReason {
  let reason: NoMatchReason = 'noRule';
  for (const [ruleIndex, rule] of rules.entries()) {
    const segs = splitPath(rule.path);
    if (segs.length === 0 || folderPath.length < segs.length) continue;
    let communityId = '';
    let ok = true;
    for (let i = 0; i < segs.length && ok; i++) {
      const m = segment(segs[i], folderPath[i], communities);
      ok = m.ok;
      if (m.communityId) communityId = m.communityId;
    }
    if (!ok) continue;
    const community = rule.communityId || communityId || defaultCommunityId;
    if (!community) {
      reason = 'noCommunity';
      continue;
    }
    return { ruleIndex, direction: rule.direction, communityId: community };
  }
  return reason;
}

/** Kind of a file picked in the explorer: from its catalog folder, else the fallback. */
export function directionForPick(
  config: Pick<DriveCatalogConfig, 'rules' | 'communityFolders'> | null,
  communities: Community[],
  folderPath: string[] | null,
  fallback: DocumentDirection,
): DocumentDirection {
  if (!config || !folderPath) return fallback;
  const match = matchFolder(config.rules, folderPath, communityFolderList(config, communities), 'any');
  return typeof match === 'string' ? fallback : match.direction;
}

/** Whether a folder can contain catalog files, so the scan only enters useful folders. */
export function mayContainMatches(rules: DriveFolderRule[], folderPath: string[], communities: CommunityFolder[]): boolean {
  return rules.some((rule) => {
    const segs = splitPath(rule.path);
    if (segs.length === 0) return false;
    const n = Math.min(segs.length, folderPath.length);
    for (let i = 0; i < n; i++) if (!segment(segs[i], folderPath[i], communities).ok) return false;
    return true;
  });
}

function validDate(y: number, m: number, d: number): boolean {
  const dt = new Date(Date.UTC(y, m - 1, d));
  return y >= 1990 && y <= 2100 && dt.getUTCMonth() === m - 1 && dt.getUTCDate() === d;
}

/**
 * Reads a leading date (YYYYMMDD, YYYY-MM-DD, YYYY_MM_DD, YYYY.MM.DD) and the
 * rest of the name (merchant and concept) without the extension.
 */
export function parseFileName(name: string): { date: string; title: string } {
  const base = name.replace(/\.[A-Za-z0-9]{1,5}$/, '');
  const m = /^\s*(\d{4})([-_. ]?)(\d{2})\2(\d{2})(?!\d)/.exec(base);
  if (m && validDate(+m[1], +m[3], +m[4])) {
    const title = base.slice(m[0].length).replace(/^[\s\-_.,·]+/, '').trim();
    return { date: `${m[1]}-${m[3]}-${m[4]}`, title };
  }
  return { date: '', title: base.trim() };
}

/** Drive file id inside a Drive / Docs URL (documents linked by hand before the catalog). */
export function driveIdFromUrl(url: string): string | null {
  if (!/^https:\/\/(drive|docs)\.google\.com\//.test(url)) return null;
  const m = /\/d\/([A-Za-z0-9_-]{10,})/.exec(url) ?? /[?&]id=([A-Za-z0-9_-]{10,})/.exec(url);
  return m ? m[1] : null;
}

export interface CatalogEntry {
  docId: string;
  file: ScannedFile;
  direction: DocumentDirection;
  communityId: string;
  documentDate: string;
  drivePath: string;
}

export interface CatalogUpdate {
  entry: CatalogEntry;
  doc: FinancialDocument;
  /** Fields that changed in Drive (name, folder…) and will be refreshed. */
  changes: ('fileName' | 'direction' | 'documentDate' | 'drivePath')[];
}

export interface SyncPlan {
  create: CatalogEntry[];
  update: CatalogUpdate[];
  unchanged: number;
  /** Files outside the configured folders or without a community: fix them in Drive. */
  unmatched: { file: ScannedFile; reason: NoMatchReason }[];
  /** Already registered by hand with a Drive link: not duplicated. */
  linkedByUrl: { file: ScannedFile; doc: FinancialDocument }[];
  /** Registered with another community; the scope of a document cannot change. */
  communityChanged: CatalogUpdate[];
  /** Catalog documents whose file is no longer in the folders (only when the scan is complete). */
  missing: FinancialDocument[];
}

export function planSync(
  files: ScannedFile[],
  existing: FinancialDocument[],
  config: Pick<DriveCatalogConfig, 'rules' | 'communityFolders' | 'defaultCommunityId'>,
  communities: Community[],
  complete: boolean,
): SyncPlan {
  const folders = communityFolderList(config, communities);
  const byId = new Map(existing.map((d) => [d.id, d]));
  const byUrlId = new Map<string, FinancialDocument>();
  existing.forEach((d) => {
    if (d.source === 'google_drive_link') return;
    const id = d.driveFileId || driveIdFromUrl(d.fileUrl);
    if (id) byUrlId.set(id, d);
  });

  const plan: SyncPlan = { create: [], update: [], unchanged: 0, unmatched: [], linkedByUrl: [], communityChanged: [], missing: [] };
  const seen = new Set<string>();
  for (const file of files) {
    if (seen.has(file.id)) continue; // a file can live in two folders
    seen.add(file.id);
    const match = matchFolder(config.rules, file.folderPath, folders, config.defaultCommunityId);
    if (typeof match === 'string') {
      plan.unmatched.push({ file, reason: match });
      continue;
    }
    const entry: CatalogEntry = {
      docId: documentIdForDrive(file.id),
      file,
      direction: match.direction,
      communityId: match.communityId,
      documentDate: parseFileName(file.name).date,
      drivePath: file.folderPath.join('/').slice(0, 500),
    };
    const doc = byId.get(entry.docId);
    if (!doc) {
      const manual = byUrlId.get(file.id);
      if (manual) plan.linkedByUrl.push({ file, doc: manual });
      else plan.create.push(entry);
      continue;
    }
    const changes: CatalogUpdate['changes'] = [];
    if (doc.fileName !== file.name.slice(0, 200)) changes.push('fileName');
    if (doc.direction !== entry.direction) changes.push('direction');
    if ((doc.documentDate ?? '') !== entry.documentDate) changes.push('documentDate');
    if ((doc.drivePath ?? '') !== entry.drivePath) changes.push('drivePath');
    const update = { entry, doc, changes };
    if (doc.syncedAt && doc.scopeCommunityId !== entry.communityId) plan.communityChanged.push(update);
    if (changes.length > 0) plan.update.push(update);
    else plan.unchanged += 1;
  }
  if (complete) {
    plan.missing = existing.filter((d) => d.source === 'google_drive_link' && !!d.syncedAt && !seen.has(d.driveFileId));
  }
  return plan;
}
