import { useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { query, where, type Query } from 'firebase/firestore';
import { col, useDocumentsByIds } from '../../data';
import { useQueries } from '../../lib/hooks';
import { useErrorMessage, useSession } from '../../session';
import { isHttpUrl, yearOf } from '../../lib/format';
import { Alert, Button, EmptyState, ErrorText, Field, Icon, Loading, M3Modal, Segmented, StatusChip } from '../../ui';
import type { DocumentDirection, FinancialDocument, LedgerMovementL2L3 } from '../../types';
import { ACCEPTED_TYPES, MAX_UPLOAD_BYTES, getUploadProvider, openDriveDocument, type DriveFile, type StoredFile } from './storage';
import { createAndLinkDocument, linkExistingDocument, newDocumentId, unlinkDocument } from './service';

const SOURCE_ICON: Record<FinancialDocument['source'], string> = {
  external_url: 'link',
  firebase_storage: 'cloud_done',
  google_drive_upload: 'add_to_drive',
  google_drive_existing: 'add_to_drive',
};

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

type Mode = 'url' | 'upload' | 'drive' | 'existing';

function AddDocumentModal({ movement: m, onClose }: { movement: LedgerMovementL2L3; onClose: () => void }) {
  const { t } = useTranslation();
  const { perms, settings } = useSession();
  const errorMessage = useErrorMessage();
  const provider = getUploadProvider(settings);
  const driveInbox = provider?.listInbox && !!settings?.storageConfig.driveInboxFolderId;
  const [direction, setDirection] = useState<DocumentDirection>(m.type === 'income' ? 'issued' : 'received');
  const [mode, setMode] = useState<Mode>('url');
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
    if (mode !== 'existing') return [];
    if (perms.isBoard) return [col.documents()];
    const qs: Query[] = perms.communityIds.map((cid) => query(col.documents(), where('scopeCommunityId', '==', cid)));
    perms.campaignIds
      .filter((id) => ['manager', 'viewer'].includes(perms.campaignRole(id) ?? ''))
      .forEach((id) => qs.push(query(col.documents(), where('scopeCampaignId', '==', id))));
    qs.push(query(col.documents(), where('uploadedBy', '==', perms.uid)));
    return qs;
  }, [mode, perms.uid, perms.isBoard]);
  const existingOptions = useMemo(
    () =>
      existing.data
        .filter((d) => !m.documentIds.includes(d.id))
        .sort((a, b) => (b.uploadedAt?.toMillis() ?? 0) - (a.uploadedAt?.toMillis() ?? 0))
        .slice(0, 100),
    [existing.data, m.documentIds],
  );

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
              onClick={() => setMode(o.value)}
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
        {mode === 'existing' &&
          (existing.loading ? (
            <Loading />
          ) : existingOptions.length === 0 ? (
            <EmptyState title={t('documents.noExisting')} icon="library_books" />
          ) : (
            <ul className="list">
              {existingOptions.map((d) => (
                <li key={d.id}>
                  <input type="radio" name="existing-doc" checked={existingId === d.id} onChange={() => setExistingId(d.id)} aria-label={d.fileName} />
                  <Icon name={SOURCE_ICON[d.source]} />
                  <span className="grow ellipsis">{d.fileName}</span>
                  <DirectionChip direction={d.direction} />
                </li>
              ))}
            </ul>
          ))}
        <ErrorText message={error} />
      </div>
    </M3Modal>
  );
}
