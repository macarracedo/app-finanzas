import { useEffect, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { query, where, type Query } from 'firebase/firestore';
import { col, useCommunities, useDocumentsByIds, useDriveConfig } from '../../data';
import { useQueries } from '../../lib/hooks';
import { useErrorMessage, useSession } from '../../session';
import { formatDate, isHttpUrl, yearOf } from '../../lib/format';
import {
  Alert,
  Button,
  EmptyState,
  ErrorText,
  Field,
  FilterChips,
  Icon,
  IconButton,
  Loading,
  M3Modal,
  Segmented,
  StatusChip,
} from '../../ui';
import type { DocumentDirection, FinancialDocument, LedgerMovementL2L3 } from '../../types';
import { ACCEPTED_TYPES, MAX_UPLOAD_BYTES, getUploadProvider, openDriveDocument, type DriveFile, type StoredFile } from './storage';
import { createAndLinkDocument, linkExistingDocument, newDocumentId, unlinkDocument } from './service';
import DriveBrowser, { mimeIcon, type PickedItem } from '../drive/DriveBrowser';
import { communityFolderList, matchFolder } from '../drive/catalog';
import { attachDriveFiles, type PickedDriveFile } from '../drive/service';

const SOURCE_ICON: Record<FinancialDocument['source'], string> = {
  external_url: 'link',
  firebase_storage: 'cloud_done',
  google_drive_upload: 'add_to_drive',
  google_drive_existing: 'add_to_drive',
  google_drive_link: 'add_to_drive',
};

const DAY = 86_400_000;
const daysBetween = (a: string, b: string) => Math.abs(Date.parse(a) - Date.parse(b)) / DAY;

export function DirectionChip({ direction }: { direction: DocumentDirection }) {
  const { t } = useTranslation();
  return (
    <StatusChip tone={direction === 'issued' ? 'success' : 'primary'} icon={direction === 'issued' ? 'outbox' : 'move_to_inbox'}>
      {t(`documents.direction.${direction}`)}
    </StatusChip>
  );
}

export default function DocumentsSection({ movement: m, canEdit }: { movement: LedgerMovementL2L3; canEdit: boolean }) {
  const { t } = useTranslation();
  const { perms } = useSession();
  const errorMessage = useErrorMessage();
  const docs = useDocumentsByIds(m.documentIds);
  const [adding, setAdding] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function open(d: FinancialDocument) {
    setError(null);
    try {
      if (d.source === 'google_drive_upload' || d.source === 'google_drive_existing') await openDriveDocument(d.id);
      else window.open(d.fileUrl, '_blank', 'noopener,noreferrer');
    } catch (e) {
      setError(errorMessage(e));
    }
  }

  return (
    <section>
      <div className="section-head" style={{ marginBottom: 4 }}>
        <h3>{t('documents.title')}</h3>
        {canEdit && (
          <Button variant="tonal" small icon="attach_file" onClick={() => setAdding(true)}>
            {t('documents.add')}
          </Button>
        )}
      </div>
      {docs.loading && m.documentIds.length > 0 ? (
        <Loading />
      ) : docs.data.length === 0 ? (
        <p className="muted small">{m.type === 'expense' ? t('documents.noneExpense') : t('documents.none')}</p>
      ) : (
        <ul className="list">
          {docs.data.map((d) => (
            <li key={d.id}>
              <Icon name={SOURCE_ICON[d.source]} />
              <span className="grow">
                <button type="button" className="btn text sm" style={{ padding: 0, height: 'auto' }} onClick={() => void open(d)}>
                  <span className="ellipsis" style={{ maxWidth: 260 }}>
                    {d.fileName}
                  </span>
                </button>
                {d.drivePath && <div className="muted xsmall ellipsis">{d.drivePath}</div>}
                {d.linkedMovementIds.length > 1 && (
                  <div className="muted xsmall">{t('documents.sharedWith', { count: d.linkedMovementIds.length - 1 })}</div>
                )}
              </span>
              <DirectionChip direction={d.direction} />
              {canEdit && (
                <Button
                  variant="text"
                  small
                  onClick={() => void unlinkDocument(d, m, perms.uid).catch((e) => setError(errorMessage(e)))}
                >
                  {t('common.remove')}
                </Button>
              )}
            </li>
          ))}
        </ul>
      )}
      <ErrorText message={error ?? docs.error} />
      {adding && <AddDocumentModal movement={m} onClose={() => setAdding(false)} />}
    </section>
  );
}

type Mode = 'url' | 'upload' | 'drive' | 'gdrive' | 'existing';
type ExistingFilter = 'suggested' | 'unlinked' | 'all';

function AddDocumentModal({ movement: m, onClose }: { movement: LedgerMovementL2L3; onClose: () => void }) {
  const { t } = useTranslation();
  const { perms, settings, locale } = useSession();
  const errorMessage = useErrorMessage();
  const provider = getUploadProvider(settings);
  const driveInbox = provider?.listInbox && !!settings?.storageConfig.driveInboxFolderId;
  const driveConfig = useDriveConfig();
  const catalog = driveConfig.data;
  const [direction, setDirection] = useState<DocumentDirection>(m.type === 'income' ? 'issued' : 'received');
  const communities = useCommunities();
  const [mode, setMode] = useState<Mode>('url');
  const [modeTouched, setModeTouched] = useState(false);
  // With a Drive catalog, picking an already registered invoice is the usual path.
  useEffect(() => {
    if (!modeTouched && catalog?.rootFolderId) setMode('existing');
  }, [catalog?.rootFolderId, modeTouched]);
  const [browsing, setBrowsing] = useState(false);
  const [picked, setPicked] = useState<PickedDriveFile[]>([]);
  const [search, setSearch] = useState('');
  const [filter, setFilter] = useState<ExistingFilter>('suggested');
  const [url, setUrl] = useState('');
  const [fileName, setFileName] = useState('');
  const [file, setFile] = useState<File | null>(null);
  const [driveSearch, setDriveSearch] = useState('');
  const [driveFiles, setDriveFiles] = useState<DriveFile[] | null>(null);
  const [driveId, setDriveId] = useState<string | null>(null);
  const [existingId, setExistingId] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Documents the user can already read, to share one invoice across movements (N:M).
  const existing = useQueries<FinancialDocument>(() => {
    if (mode !== 'existing' && mode !== 'gdrive') return [];
    if (perms.isBoard) return [col.documents()];
    const qs: Query[] = perms.communityIds.map((cid) => query(col.documents(), where('scopeCommunityId', '==', cid)));
    perms.campaignIds
      .filter((id) => ['manager', 'viewer'].includes(perms.campaignRole(id) ?? ''))
      .forEach((id) => qs.push(query(col.documents(), where('scopeCampaignId', '==', id))));
    qs.push(query(col.documents(), where('uploadedBy', '==', perms.uid)));
    return qs;
  }, [mode === 'existing' || mode === 'gdrive', perms.uid, perms.isBoard]);

  // Suggestions: documents dated close to the movement, of the expected kind, not linked yet.
  const existingOptions = useMemo(() => {
    const words = search
      .toLocaleLowerCase(locale)
      .normalize('NFD')
      .replace(/[̀-ͯ]/g, '')
      .split(/\s+/)
      .filter(Boolean);
    const haystack = (d: FinancialDocument) =>
      `${d.fileName} ${d.drivePath ?? ''}`.toLocaleLowerCase(locale).normalize('NFD').replace(/[̀-ͯ]/g, '');
    const expected: DocumentDirection = m.type === 'income' ? 'issued' : 'received';
    const distance = (d: FinancialDocument) => (d.documentDate ? daysBetween(d.documentDate, m.date) : Number.POSITIVE_INFINITY);
    const list = existing.data
      .filter((d) => !m.documentIds.includes(d.id))
      .filter((d) => words.every((w) => haystack(d).includes(w)))
      .filter((d) => {
        if (words.length > 0 || filter === 'all') return true;
        if (filter === 'unlinked') return d.linkedMovementIds.length === 0;
        return d.linkedMovementIds.length === 0 && d.direction === expected && distance(d) <= 45;
      });
    const byDate = (a: FinancialDocument, b: FinancialDocument) =>
      (b.documentDate || '').localeCompare(a.documentDate || '') ||
      (b.uploadedAt?.toMillis() ?? 0) - (a.uploadedAt?.toMillis() ?? 0);
    list.sort(filter === 'suggested' && words.length === 0 ? (a, b) => distance(a) - distance(b) : byDate);
    return { rows: list.slice(0, 100), total: list.length };
  }, [existing.data, m.documentIds, m.date, m.type, search, filter, locale]);

  const registeredDriveIds = useMemo(
    () => new Set(existing.data.filter((d) => d.driveFileId).map((d) => d.driveFileId)),
    [existing.data],
  );

  function pickFromDrive(items: PickedItem[]) {
    const folders = catalog ? communityFolderList(catalog, communities.data) : [];
    setPicked((prev) => {
      const map = new Map(prev.map((p) => [p.id, p]));
      for (const { item, folderPath } of items) {
        const match =
          catalog && folderPath ? matchFolder(catalog.rules, folderPath, folders, catalog.defaultCommunityId || 'any') : null;
        map.set(item.id, { ...item, folderPath, direction: match && typeof match !== 'string' ? match.direction : direction });
      }
      return Array.from(map.values());
    });
    setBrowsing(false);
  }

  const ctx = (documentId: string) => ({
    documentId,
    direction,
    scopeCommunityId: m.communityId,
    scopeCampaignId: m.campaignId,
    year: yearOf(m.date),
  });

  async function searchDrive() {
    if (!provider?.listInbox) return;
    setBusy(true);
    setError(null);
    try {
      setDriveFiles(await provider.listInbox(driveSearch));
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  }

  async function submit() {
    setBusy(true);
    setError(null);
    try {
      if (mode === 'gdrive') {
        if (picked.length === 0) throw new Error(t('errors.required'));
        const res = await attachDriveFiles(picked, m, perms.uid);
        if (res.blocked.length > 0) {
          setError(t('drive.blocked', { files: res.blocked.join(', ') }));
          setPicked((p) => p.filter((f) => res.blocked.includes(f.name)));
          setBusy(false);
          return;
        }
        onClose();
        return;
      }
      if (mode === 'existing') {
        const d = existing.data.find((x) => x.id === existingId);
        if (!d) throw new Error(t('errors.required'));
        await linkExistingDocument(d, m);
        onClose();
        return;
      }
      const documentId = newDocumentId();
      let stored: StoredFile;
      if (mode === 'url') {
        if (!isHttpUrl(url)) throw new Error(t('errors.urlInvalid'));
        stored = {
          source: 'external_url',
          fileName: (fileName.trim() || url.trim().split('/').pop() || url.trim()).slice(0, 200),
          fileUrl: url.trim(),
          driveFileId: '',
          mimeType: '',
        };
      } else if (mode === 'upload') {
        if (!provider || !file) throw new Error(t('errors.required'));
        if (file.size > MAX_UPLOAD_BYTES) throw new Error(t('documents.tooLarge'));
        stored = await provider.upload(file, ctx(documentId));
      } else {
        if (!provider?.linkExisting || !driveId) throw new Error(t('errors.required'));
        stored = await provider.linkExisting(driveId, ctx(documentId));
      }
      await createAndLinkDocument(documentId, m, stored, direction, perms.uid);
      onClose();
    } catch (e) {
      setError(errorMessage(e));
      setBusy(false);
    }
  }

  const modes: { value: Mode; label: string; icon: string }[] = [
    { value: 'url', label: t('documents.modeUrl'), icon: 'link' },
    ...(provider ? [{ value: 'upload' as const, label: t('documents.modeUpload'), icon: 'upload' }] : []),
    ...(driveInbox ? [{ value: 'drive' as const, label: t('documents.modeDrive'), icon: 'add_to_drive' }] : []),
    { value: 'gdrive', label: t('documents.modePickDrive'), icon: 'add_to_drive' },
    { value: 'existing', label: t('documents.modeExisting'), icon: 'library_books' },
  ];

  return (
    <M3Modal
      open
      wide
      icon="attach_file"
      title={t('documents.add')}
      onClose={onClose}
      footer={
        <>
          <Button variant="text" onClick={onClose} disabled={busy}>
            {t('common.cancel')}
          </Button>
          <Button variant="filled" onClick={() => void submit()} disabled={busy}>
            {busy ? t('common.saving') : t('documents.attach')}
          </Button>
        </>
      }
    >
      <div className="form">
        <Field label={t('documents.directionLabel')} hint={t('documents.directionHint')}>
          <div>
            <Segmented
              value={direction}
              onChange={setDirection}
              options={[
                { value: 'received', label: t('documents.direction.received'), icon: 'move_to_inbox' },
                { value: 'issued', label: t('documents.direction.issued'), icon: 'outbox' },
              ]}
            />
          </div>
        </Field>
        <div className="filter-chips">
          {modes.map((o) => (
            <button
              key={o.value}
              type="button"
              className={`filter-chip${mode === o.value ? ' selected' : ''}`}
              onClick={() => {
                setMode(o.value);
                setModeTouched(true);
              }}
            >
              <Icon name={mode === o.value ? 'check' : o.icon} />
              {o.label}
            </button>
          ))}
        </div>
        {!provider && <Alert tone="info">{t('settings.uploadsDisabled')}</Alert>}

        {mode === 'url' && (
          <>
            <Field label={t('documents.url')}>
              <input type="url" value={url} maxLength={2000} placeholder="https://" onChange={(e) => setUrl(e.target.value)} />
            </Field>
            <Field label={`${t('documents.fileName')} (${t('common.optional')})`}>
              <input value={fileName} maxLength={200} placeholder={t('documents.fileNamePlaceholder')} onChange={(e) => setFileName(e.target.value)} />
            </Field>
          </>
        )}
        {mode === 'upload' && (
          <Field label={t('documents.file')} hint={t('documents.fileHint')}>
            <input type="file" accept={ACCEPTED_TYPES} onChange={(e) => setFile(e.target.files?.[0] ?? null)} />
          </Field>
        )}
        {mode === 'drive' && (
          <>
            <div className="row">
              <input
                type="search"
                value={driveSearch}
                placeholder={t('documents.driveSearch')}
                onChange={(e) => setDriveSearch(e.target.value)}
                style={{ flex: 1 }}
              />
              <Button icon="search" onClick={() => void searchDrive()} disabled={busy}>
                {t('common.search')}
              </Button>
            </div>
            {driveFiles &&
              (driveFiles.length === 0 ? (
                <EmptyState title={t('documents.driveEmpty')} icon="search_off" />
              ) : (
                <ul className="list">
                  {driveFiles.map((f) => (
                    <li key={f.id}>
                      <input type="radio" name="drive-file" checked={driveId === f.id} onChange={() => setDriveId(f.id)} aria-label={f.name} />
                      <span className="grow ellipsis">{f.name}</span>
                      <span className="muted xsmall">{f.modifiedTime.slice(0, 10)}</span>
                    </li>
                  ))}
                </ul>
              ))}
          </>
        )}
        {mode === 'gdrive' && (
          <>
            <div className="row">
              <Button variant="tonal" icon="folder_open" onClick={() => setBrowsing(true)}>
                {picked.length > 0 ? t('drive.addMore') : t('drive.openDrive')}
              </Button>
              <span className="muted small">{t('drive.pickHint')}</span>
            </div>
            {picked.length > 0 && (
              <ul className="list">
                {picked.map((f) => (
                  <li key={f.id}>
                    <Icon name={mimeIcon(f.mimeType)} />
                    <span className="grow">
                      <a href={f.webViewLink} target="_blank" rel="noopener noreferrer" className="ellipsis" style={{ display: 'block' }}>
                        {f.name}
                      </a>
                      {f.folderPath && <span className="muted xsmall">{f.folderPath.join('/')}</span>}
                    </span>
                    {registeredDriveIds.has(f.id) && <StatusChip tone="success">{t('drive.registered')}</StatusChip>}
                    <select
                      value={f.direction}
                      aria-label={t('documents.directionLabel')}
                      onChange={(e) =>
                        setPicked((p) => p.map((x) => (x.id === f.id ? { ...x, direction: e.target.value as DocumentDirection } : x)))
                      }
                    >
                      <option value="received">{t('documents.direction.received')}</option>
                      <option value="issued">{t('documents.direction.issued')}</option>
                    </select>
                    <IconButton icon="close" label={t('common.remove')} onClick={() => setPicked((p) => p.filter((x) => x.id !== f.id))} />
                  </li>
                ))}
              </ul>
            )}
          </>
        )}
        {mode === 'existing' && (
          <>
            <div className="row">
              <input
                type="search"
                value={search}
                placeholder={t('documents.searchExisting')}
                onChange={(e) => setSearch(e.target.value)}
                style={{ flex: 1 }}
              />
            </div>
            {!search.trim() && (
              <div className="filter-chips">
                <FilterChips
                  value={filter}
                  onChange={setFilter}
                  options={[
                    { value: 'suggested', label: t('documents.filterSuggested'), icon: 'auto_awesome' },
                    { value: 'unlinked', label: t('documents.filterUnlinked'), icon: 'link_off' },
                    { value: 'all', label: t('common.all'), icon: 'list' },
                  ]}
                />
              </div>
            )}
            {existing.loading ? (
              <Loading />
            ) : existingOptions.rows.length === 0 ? (
              <EmptyState
                title={filter === 'suggested' && !search.trim() ? t('documents.noSuggestions') : t('documents.noExisting')}
                icon="library_books"
              />
            ) : (
              <ul className="list">
                {existingOptions.rows.map((d) => (
                  <li key={d.id}>
                    <input
                      id={`doc-${d.id}`}
                      type="radio"
                      name="existing-doc"
                      checked={existingId === d.id}
                      onChange={() => setExistingId(d.id)}
                    />
                    <Icon name={SOURCE_ICON[d.source]} />
                    <label htmlFor={`doc-${d.id}`} className="grow" style={{ cursor: 'pointer' }}>
                      <span className="ellipsis" style={{ display: 'block' }}>
                        {d.fileName}
                      </span>
                      <span className="muted xsmall">
                        {[
                          d.documentDate ? formatDate(d.documentDate, locale) : '',
                          d.drivePath ?? '',
                          d.linkedMovementIds.length > 0 ? t('documents.linkedTo', { count: d.linkedMovementIds.length }) : '',
                        ]
                          .filter(Boolean)
                          .join(' · ')}
                      </span>
                    </label>
                    {d.fileUrl && (
                      <IconButton
                        icon="open_in_new"
                        label={t('common.open')}
                        onClick={() => window.open(d.fileUrl, '_blank', 'noopener,noreferrer')}
                      />
                    )}
                    <DirectionChip direction={d.direction} />
                  </li>
                ))}
              </ul>
            )}
            {existingOptions.total > existingOptions.rows.length && (
              <div className="muted xsmall">{t('documents.refineSearch', { count: existingOptions.total })}</div>
            )}
          </>
        )}
        <ErrorText message={error} />
      </div>
      {browsing && (
        <DriveBrowser
          mode="files"
          root={catalog?.rootFolderId ? { id: catalog.rootFolderId, name: catalog.rootFolderName } : null}
          registered={registeredDriveIds}
          onPickFiles={pickFromDrive}
          onClose={() => setBrowsing(false)}
        />
      )}
    </M3Modal>
  );
}
