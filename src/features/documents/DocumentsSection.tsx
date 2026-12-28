import { useEffect, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useCommunities, useDocumentsByIds, useDriveConfig } from '../../data';
import { useErrorMessage, useSession } from '../../session';
import { isHttpUrl, yearOf } from '../../lib/format';
import { Alert, Button, EmptyState, ErrorText, Field, Icon, IconButton, Loading, M3Modal, Segmented, StatusChip, type Tone } from '../../ui';
import type { DocumentDirection, FinancialDocument, LedgerMovementL2L3 } from '../../types';
import { ACCEPTED_TYPES, MAX_UPLOAD_BYTES, getUploadProvider, openDriveDocument, type DriveFile, type StoredFile } from './storage';
import { createAndLinkDocument, newDocumentId, unlinkDocument } from './service';
import { detectInvoiceStage, extractAmountFromFile, extractAmountFromName, extractDraftVersion, parseAmountExpression, type InvoiceStage } from './amount';
import { CatalogList, DirectionChip, PendingDocuments, expectedDirection, useReusableDocuments } from './DocumentPickers';
import { DocumentViewerModal, canPreview, hasOwnDriveFile, viewTargetOf, type ViewTarget } from './DocumentViewer';
import { checkDriveFileExists, isDriveConnected, subscribeDriveSession } from '../drive/driveApi';
import DriveBrowser, { type PickedItem } from '../drive/DriveBrowser';
import { directionForPick } from '../drive/catalog';
import { attachDocuments, type PickedDriveFile } from '../drive/service';

export { DirectionChip };

const SOURCE_ICON: Record<FinancialDocument['source'], string> = {
  external_url: 'link',
  firebase_storage: 'cloud_done',
  google_drive_upload: 'drive',
  google_drive_existing: 'drive',
  google_drive_link: 'drive',
};

function GoogleDriveLogo({ size = 18 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 87.3 78" aria-hidden="true" style={{ flexShrink: 0, display: 'block' }}>
      <path d="M6.6 66.85l3.85 6.65c.8 1.4 1.95 2.5 3.3 3.3l13.75-23.8H0c0 1.55.4 3.1 1.2 4.5l5.4 9.35z" fill="#0066da" />
      <path d="M43.65 25L29.9 1.2c-1.35.8-2.5 1.9-3.3 3.3l-25.4 44A9.06 9.06 0 000 53h27.5L43.65 25z" fill="#00ac47" />
      <path d="M73.55 76.8c1.35-.8 2.5-1.9 3.3-3.3l1.6-2.75 7.65-13.25c.8-1.4 1.2-2.95 1.2-4.5H59.8l5.85 11.5 7.9 12.3z" fill="#ea4335" />
      <path d="M43.65 25L57.4 1.2C56.05.4 54.5 0 52.9 0H34.4c-1.6 0-3.15.45-4.5 1.2L43.65 25z" fill="#00832d" />
      <path d="M59.8 53H27.5L13.75 76.8c1.35.8 2.9 1.2 4.5 1.2h50.8c1.6 0 3.15-.45 4.5-1.2L59.8 53z" fill="#2684fc" />
      <path d="M73.4 26.5l-12.7-22c-.8-1.4-1.95-2.5-3.3-3.3L43.65 25l16.15 28h27.45c0-1.55-.4-3.1-1.2-4.5l-12.65-22z" fill="#ffba00" />
    </svg>
  );
}

const STAGE_TONE: Record<InvoiceStage, Tone> = {
  draft: 'warning',
  invoice: 'primary',
  paid: 'success',
};

function InvoiceStageChip({ doc, missingFile = false }: { doc: FinancialDocument; missingFile?: boolean }) {
  const { t } = useTranslation();
  if (doc.direction !== 'issued') return null;
  if (missingFile || !hasOwnDriveFile(doc)) {
    return (
      <StatusChip tone="error" icon="error">
        {t('issuedInvoices.missingFileBadge')}
      </StatusChip>
    );
  }
  const stage = detectInvoiceStage(doc.fileName, doc.drivePath ?? '');
  const draftVer = stage === 'draft' ? extractDraftVersion(doc.fileName) : 1;
  const label =
    stage === 'draft' && draftVer >= 2
      ? `${t('issuedInvoices.stage.draft')} v${draftVer}`
      : t(`issuedInvoices.stage.${stage}`);
  return <StatusChip tone={STAGE_TONE[stage]}>{label}</StatusChip>;
}

function SourceIcon({ source }: { source: FinancialDocument['source'] }) {
  const icon = SOURCE_ICON[source];
  if (icon === 'drive') return <GoogleDriveLogo size={18} />;
  return <Icon name={icon} />;
}

export default function DocumentsSection({
  movement: m,
  canEdit,
  onGenerateInvoiceStage,
}: {
  movement: LedgerMovementL2L3;
  canEdit: boolean;
  onGenerateInvoiceStage?: (stage: 'invoice' | 'paid', sourceDoc: FinancialDocument) => void;
}) {
  const { t } = useTranslation();
  const { perms, money } = useSession();
  const errorMessage = useErrorMessage();
  const docs = useDocumentsByIds(m.documentIds);
  const [adding, setAdding] = useState(false);
  const [viewing, setViewing] = useState<ViewTarget | null>(null);
  const [missingDriveIds, setMissingDriveIds] = useState<Set<string>>(() => new Set());
  const [driveRev, setDriveRev] = useState(0);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => subscribeDriveSession(() => setDriveRev((n) => n + 1)), []);

  const issuedDriveKey = docs.data
    .filter((d) => d.direction === 'issued' && hasOwnDriveFile(d))
    .map((d) => `${d.id}:${viewTargetOf(d).driveFileId ?? ''}`)
    .sort()
    .join('|');

  useEffect(() => {
    if (!issuedDriveKey || !isDriveConnected(perms.uid)) {
      setMissingDriveIds(new Set());
      return;
    }
    let cancelled = false;
    const pairs = issuedDriveKey.split('|').filter(Boolean);
    Promise.all(
      pairs.map(async (pair) => {
        const [docId, fileId] = pair.split(':');
        if (!fileId) return { docId, missing: true };
        try {
          const exists = await checkDriveFileExists(fileId);
          return { docId, missing: !exists };
        } catch {
          return { docId, missing: false };
        }
      }),
    ).then((results) => {
      if (cancelled) return;
      setMissingDriveIds(new Set(results.filter((r) => r.missing).map((r) => r.docId)));
    });
    return () => {
      cancelled = true;
    };
  }, [issuedDriveKey, perms.uid, driveRev]);

  const isBacked = (d: FinancialDocument) => hasOwnDriveFile(d) && !missingDriveIds.has(d.id);
  const showDirectionChip = (d: FinancialDocument) => {
    if (d.direction !== 'issued') return true;
    if (!isBacked(d)) return false;
    return detectInvoiceStage(d.fileName, d.drivePath ?? '') !== 'draft';
  };

  const docTimestampMs = (d: FinancialDocument): number => {
    const ts = d.uploadedAt as { toMillis?: () => number; toDate?: () => Date } | undefined;
    if (ts?.toMillis) return ts.toMillis();
    if (ts?.toDate) return ts.toDate().getTime();
    return 0;
  };
  const stageRank = (d: FinancialDocument): number => {
    if (d.direction !== 'issued') return 4;
    const st = detectInvoiceStage(d.fileName, d.drivePath ?? '');
    return st === 'paid' ? 3 : st === 'invoice' ? 2 : 1;
  };
  const sortedDocs = useMemo(
    () =>
      [...docs.data].sort((a, b) => {
        const rankDiff = stageRank(b) - stageRank(a);
        if (rankDiff !== 0) return rankDiff;
        if (
          a.direction === 'issued' &&
          b.direction === 'issued' &&
          detectInvoiceStage(a.fileName, a.drivePath ?? '') === 'draft' &&
          detectInvoiceStage(b.fileName, b.drivePath ?? '') === 'draft'
        ) {
          const verDiff = extractDraftVersion(b.fileName) - extractDraftVersion(a.fileName);
          if (verDiff !== 0) return verDiff;
        }
        return docTimestampMs(b) - docTimestampMs(a);
      }),
    [docs.data],
  );
  const amountOf = (d: FinancialDocument): number | null =>
    d.amountCents !== undefined && d.amountCents !== null ? d.amountCents : extractAmountFromName(d.fileName);
  const issuedDocs = sortedDocs.filter((d) => d.direction === 'issued' && isBacked(d));
  const hasMissingIssuedFile = sortedDocs.some((d) => d.direction === 'issued' && !isBacked(d));
  const draftDoc = issuedDocs.find((d) => detectInvoiceStage(d.fileName, d.drivePath ?? '') === 'draft');
  const normalDoc = issuedDocs.find((d) => detectInvoiceStage(d.fileName, d.drivePath ?? '') === 'invoice');
  const hasPaidDoc = issuedDocs.some((d) => detectInvoiceStage(d.fileName, d.drivePath ?? '') === 'paid');
  const isReconciled = m.amountCents > 0 && m.reconciledCents >= m.amountCents;
  const canPromoteToInvoice = Boolean(
    onGenerateInvoiceStage && perms.isAdmin && !isReconciled && draftDoc && !normalDoc && !hasPaidDoc,
  );
  const canPromoteToPaid = Boolean(
    onGenerateInvoiceStage && perms.isAdmin && !isReconciled && normalDoc && !hasPaidDoc,
  );
  const hasAnyAmount = docs.data.some((d) => amountOf(d) !== null);
  const totalInvoicesCents = docs.data.reduce((sum, d) => sum + (amountOf(d) ?? 0), 0);
  const hasMismatch = hasAnyAmount && totalInvoicesCents !== m.amountCents;
  const diffCents = totalInvoicesCents - m.amountCents;

  async function open(d: FinancialDocument) {
    setError(null);
    try {
      if (d.source === 'google_drive_upload' || d.source === 'google_drive_existing') await openDriveDocument(d.id);
      else if (canPreview(d)) setViewing(viewTargetOf(d));
      else window.open(d.fileUrl, '_blank', 'noopener,noreferrer');
    } catch (e) {
      setError(errorMessage(e));
    }
  }

  return (
    <section>
      <div className="section-head" style={{ marginBottom: 4, flexWrap: 'wrap', gap: 6 }}>
        <h3>{t('documents.title')}</h3>
        <div className="row" style={{ gap: 6, flexWrap: 'wrap' }}>
          {canPromoteToInvoice && draftDoc && onGenerateInvoiceStage && (
            <Button variant="tonal" small icon="description" onClick={() => onGenerateInvoiceStage('invoice', draftDoc)}>
              {t('issuedInvoices.generateInvoice')}
            </Button>
          )}
          {canPromoteToPaid && normalDoc && onGenerateInvoiceStage && (
            <Button variant="tonal" small icon="paid" onClick={() => onGenerateInvoiceStage('paid', normalDoc)}>
              {t('issuedInvoices.generatePaid')}
            </Button>
          )}
          {canEdit && (
            <Button variant="tonal" small icon="attach_file" onClick={() => setAdding(true)}>
              {t('documents.add')}
            </Button>
          )}
        </div>
      </div>
      {docs.loading && m.documentIds.length > 0 ? (
        <Loading />
      ) : docs.data.length === 0 ? (
        <p className="muted small">{m.type === 'expense' ? t('documents.noneExpense') : t('documents.none')}</p>
      ) : docs.data.length > 1 ? (
        <div className="stack" style={{ gap: 8 }}>
          <table className="invoice-table">
            <thead>
              <tr>
                <th>{t('documents.title')}</th>
                <th className="num invoice-col-amount">{t('documents.invoiceAmount')}</th>
                <th className="invoice-col-actions" />
              </tr>
            </thead>
            <tbody>
              {sortedDocs.map((d) => {
                const val = amountOf(d);
                return (
                  <tr key={d.id}>
                    <td>
                      <div className="row" style={{ gap: 6, alignItems: 'center', flexWrap: 'nowrap', minWidth: 0 }}>
                        <SourceIcon source={d.source} />
                        <div style={{ minWidth: 0, flex: 1 }}>
                          <button
                            type="button"
                            className="btn text sm"
                            style={{ padding: 0, height: 'auto', textAlign: 'left', maxWidth: '100%', minWidth: 0, color: 'inherit' }}
                            onClick={() => void open(d)}
                            title={d.fileName}
                          >
                            <span className="ellipsis" style={{ display: 'block', maxWidth: '100%' }}>
                              {d.fileName}
                            </span>
                          </button>
                          <div className="row" style={{ gap: 4, marginTop: 2, flexWrap: 'wrap' }}>
                            {showDirectionChip(d) && <DirectionChip direction={d.direction} />}
                            <InvoiceStageChip doc={d} missingFile={missingDriveIds.has(d.id)} />
                          </div>
                        </div>
                      </div>
                    </td>
                    <td className="num tabular invoice-col-amount" style={{ whiteSpace: 'nowrap' }}>
                      {val !== null ? money.format(val) : <span className="muted xsmall">{t('documents.amountMissing')}</span>}
                    </td>
                    <td className="invoice-col-actions">
                      <div className="row" style={{ gap: 0, justifyContent: 'flex-end', flexWrap: 'nowrap' }}>
                        {canPreview(d) && d.source !== 'google_drive_upload' && d.source !== 'google_drive_existing' && (
                          <IconButton
                            icon="visibility"
                            label={t('documents.preview')}
                            onClick={(e) => {
                              e.stopPropagation();
                              void open(d);
                            }}
                          />
                        )}
                        {canEdit && (
                          <IconButton
                            icon="close"
                            label={t('common.remove')}
                            onClick={(e) => {
                              e.stopPropagation();
                              void unlinkDocument(d, m, perms.uid).catch((err) => setError(errorMessage(err)));
                            }}
                          />
                        )}
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
            <tfoot>
              <tr>
                <td style={{ fontWeight: 600 }}>{t('documents.invoiceTotal')}</td>
                <td
                  className={`num tabular invoice-col-amount${hasMismatch ? ' neg' : ''}`}
                  style={{ fontWeight: 700, whiteSpace: 'nowrap', color: hasMismatch ? 'var(--error)' : undefined }}
                >
                  {money.format(totalInvoicesCents)}
                </td>
                <td className="invoice-col-actions" />
              </tr>
            </tfoot>
          </table>
          {hasMissingIssuedFile && (
            <Alert tone="error" icon="error">
              {t('issuedInvoices.missingFileError')}
            </Alert>
          )}
          {hasMismatch && (
            <Alert tone="error" icon="error">
              {t('documents.totalMismatch', {
                total: money.format(totalInvoicesCents),
                expected: money.format(m.amountCents),
                diff: money.formatSigned(diffCents),
              })}
            </Alert>
          )}
        </div>
      ) : (
        <div className="stack" style={{ gap: 8 }}>
          <ul className="list">
            {sortedDocs.map((d) => {
              const val = amountOf(d);
              return (
                <li key={d.id} style={{ flexDirection: 'column', alignItems: 'stretch', gap: 8 }}>
                  <div className="row" style={{ gap: 8, alignItems: 'flex-start', flexWrap: 'nowrap', minWidth: 0 }}>
                    <SourceIcon source={d.source} />
                    <div style={{ flex: 1, minWidth: 0 }}>
                      <button
                        type="button"
                        className="btn text sm"
                        style={{ padding: 0, height: 'auto', textAlign: 'left', maxWidth: '100%', minWidth: 0, whiteSpace: 'normal', overflowWrap: 'anywhere' }}
                        onClick={() => void open(d)}
                        title={d.fileName}
                      >
                        {d.fileName}
                      </button>
                      {d.drivePath && <div className="muted xsmall" style={{ overflowWrap: 'anywhere', marginTop: 2 }}>{d.drivePath}</div>}
                      {d.linkedMovementIds.length > 1 && (
                        <div className="muted xsmall">{t('documents.sharedWith', { count: d.linkedMovementIds.length - 1 })}</div>
                      )}
                    </div>
                  </div>
                  <div className="row" style={{ gap: 6, alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap' }}>
                    <div className="row" style={{ gap: 6, alignItems: 'center', flexWrap: 'wrap' }}>
                      {showDirectionChip(d) && <DirectionChip direction={d.direction} />}
                      <InvoiceStageChip doc={d} missingFile={missingDriveIds.has(d.id)} />
                      {val !== null && (
                        <span className={`small tabular${hasMismatch ? ' neg' : ''}`} style={{ fontWeight: 600, whiteSpace: 'nowrap' }}>
                          {money.format(val)}
                        </span>
                      )}
                    </div>
                    <div className="row" style={{ gap: 2, alignItems: 'center', flexShrink: 0 }}>
                      {canPreview(d) && d.source !== 'google_drive_upload' && d.source !== 'google_drive_existing' && (
                        <IconButton
                          icon="visibility"
                          label={t('documents.preview')}
                          onClick={(e) => {
                            e.stopPropagation();
                            void open(d);
                          }}
                        />
                      )}
                      {canEdit && (
                        <Button
                          variant="text"
                          small
                          onClick={() => void unlinkDocument(d, m, perms.uid).catch((e) => setError(errorMessage(e)))}
                        >
                          {t('common.remove')}
                        </Button>
                      )}
                    </div>
                  </div>
                </li>
              );
            })}
          </ul>
          {hasMissingIssuedFile && (
            <Alert tone="error" icon="error">
              {t('issuedInvoices.missingFileError')}
            </Alert>
          )}
          {hasMismatch && (
            <Alert tone="error" icon="error">
              {t('documents.totalMismatch', {
                total: money.format(totalInvoicesCents),
                expected: money.format(m.amountCents),
                diff: money.formatSigned(diffCents),
              })}
            </Alert>
          )}
        </div>
      )}
      <ErrorText message={error ?? docs.error} />
      {adding && <AddDocumentModal movement={m} onClose={() => setAdding(false)} />}
      {viewing && <DocumentViewerModal target={viewing} onClose={() => setViewing(null)} />}
    </section>
  );
}

type Mode = 'url' | 'upload' | 'drive' | 'gdrive' | 'existing';

/** Drive files picked in the explorer, with their kind from the catalog folder. */
export function usePickFromDrive(fallback: DocumentDirection) {
  const catalog = useDriveConfig().data;
  const communities = useCommunities();
  return {
    catalog,
    toPicked: (items: PickedItem[]): PickedDriveFile[] =>
      items.map(({ item, folderPath }) => ({
        ...item,
        folderPath,
        direction: directionForPick(catalog, communities.data, folderPath, fallback),
      })),
  };
}

function AddDocumentModal({ movement: m, onClose }: { movement: LedgerMovementL2L3; onClose: () => void }) {
  const { t } = useTranslation();
  const { perms, settings, money } = useSession();
  const errorMessage = useErrorMessage();
  const provider = getUploadProvider(settings);
  const driveInbox = provider?.listInbox && !!settings?.storageConfig.driveInboxFolderId;
  const [direction, setDirection] = useState<DocumentDirection>(expectedDirection(m.type));
  const { catalog, toPicked } = usePickFromDrive(direction);
  const [mode, setMode] = useState<Mode>('url');
  const [modeTouched, setModeTouched] = useState(false);
  // With a Drive catalog, picking an already registered invoice is the usual path.
  useEffect(() => {
    if (!modeTouched && catalog?.rootFolderId) setMode('existing');
  }, [catalog?.rootFolderId, modeTouched]);
  const [browsing, setBrowsing] = useState(false);
  const [picked, setPicked] = useState<PickedDriveFile[]>([]);
  const [chosen, setChosen] = useState<FinancialDocument[]>([]);
  const [viewing, setViewing] = useState<ViewTarget | null>(null);
  const [url, setUrl] = useState('');
  const [fileName, setFileName] = useState('');
  const [file, setFile] = useState<File | null>(null);
  const [invoiceAmount, setInvoiceAmount] = useState('');
  const [amountTouched, setAmountTouched] = useState(false);
  const [driveSearch, setDriveSearch] = useState('');
  const [driveFiles, setDriveFiles] = useState<DriveFile[] | null>(null);
  const [driveId, setDriveId] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const existing = useReusableDocuments(mode === 'existing' || mode === 'gdrive');
  const registeredDriveIds = useMemo(
    () => new Set(existing.data.filter((d) => d.driveFileId).map((d) => d.driveFileId)),
    [existing.data],
  );
  const chosenIds = useMemo(() => new Set(chosen.map((d) => d.id)), [chosen]);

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
      if (mode === 'gdrive' || mode === 'existing') {
        const set = mode === 'gdrive' ? { drive: picked } : { existing: chosen };
        if ((set.drive?.length ?? 0) + (set.existing?.length ?? 0) === 0) throw new Error(t('errors.required'));
        const res = await attachDocuments(m, set, perms.uid);
        if (res.blocked.length > 0) {
          setError(t('drive.blocked', { files: res.blocked.join(', ') }));
          setPicked((p) => p.filter((f) => res.blocked.includes(f.name)));
          setBusy(false);
          return;
        }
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
      const parsedAmount = invoiceAmount.trim()
        ? (parseAmountExpression(invoiceAmount) ?? money.parse(invoiceAmount))
        : null;
      await createAndLinkDocument(documentId, m, stored, direction, perms.uid, parsedAmount);
      onClose();
    } catch (e) {
      setError(errorMessage(e));
      setBusy(false);
    }
  }

  const modes: { value: Mode; label: string; icon: string }[] = [
    { value: 'existing', label: t('documents.modeExisting'), icon: 'library_books' },
    { value: 'gdrive', label: t('documents.modePickDrive'), icon: 'add_to_drive' },
    { value: 'url', label: t('documents.modeUrl'), icon: 'link' },
    ...(provider ? [{ value: 'upload' as const, label: t('documents.modeUpload'), icon: 'upload' }] : []),
    ...(driveInbox ? [{ value: 'drive' as const, label: t('documents.modeDrive'), icon: 'add_to_drive' }] : []),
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
        {(mode === 'url' || mode === 'upload' || mode === 'drive') && (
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
        )}
        {!provider && mode === 'upload' && <Alert tone="info">{t('settings.uploadsDisabled')}</Alert>}

        {mode === 'url' && (
          <>
            <Field label={t('documents.url')}>
              <input
                type="url"
                value={url}
                maxLength={2000}
                placeholder="https://"
                onChange={(e) => {
                  const v = e.target.value;
                  setUrl(v);
                  if (!amountTouched && !fileName.trim()) {
                    const detected = extractAmountFromName(v.split('/').pop() || '');
                    if (detected !== null) setInvoiceAmount(money.toInput(detected));
                  }
                }}
              />
            </Field>
            <Field label={`${t('documents.fileName')} (${t('common.optional')})`}>
              <input
                value={fileName}
                maxLength={200}
                placeholder={t('documents.fileNamePlaceholder')}
                onChange={(e) => {
                  const v = e.target.value;
                  setFileName(v);
                  if (!amountTouched) {
                    const detected = extractAmountFromName(v);
                    if (detected !== null) setInvoiceAmount(money.toInput(detected));
                  }
                }}
              />
            </Field>
          </>
        )}
        {mode === 'upload' && (
          <Field label={t('documents.file')} hint={t('documents.fileHint')}>
            <input
              type="file"
              accept={ACCEPTED_TYPES}
              onChange={(e) => {
                const pickedFile = e.target.files?.[0] ?? null;
                setFile(pickedFile);
                if (pickedFile && !amountTouched) {
                  void extractAmountFromFile(pickedFile).then((detected) => {
                    if (detected !== null) setInvoiceAmount(money.toInput(detected));
                  });
                }
              }}
            />
          </Field>
        )}
        {(mode === 'url' || mode === 'upload' || mode === 'drive') && (
          <Field label={`${t('documents.invoiceAmount')} (${t('common.optional')})`} hint={t('documents.invoiceAmountHint')}>
            <input
              type="text"
              className="tabular"
              placeholder="0,00"
              value={invoiceAmount}
              onChange={(e) => {
                setAmountTouched(true);
                setInvoiceAmount(e.target.value);
              }}
              onBlur={() => {
                const raw = invoiceAmount.trim();
                if (!/[+\-*/()]/.test(raw)) return;
                const result = parseAmountExpression(raw);
                if (result !== null) {
                  setAmountTouched(true);
                  setInvoiceAmount(money.toInput(result));
                }
              }}
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  const raw = invoiceAmount.trim();
                  if (/[+\-*/()]/.test(raw)) {
                    const result = parseAmountExpression(raw);
                    if (result !== null) {
                      e.preventDefault();
                      setAmountTouched(true);
                      setInvoiceAmount(money.toInput(result));
                    }
                  }
                }
              }}
            />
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
            <PendingDocuments
              existing={[]}
              drive={picked}
              registeredDriveIds={registeredDriveIds}
              onPreviewExisting={() => undefined}
              onPreviewDrive={(f) => setViewing({ name: f.name, driveFileId: f.id, url: f.webViewLink })}
              onRemoveExisting={() => undefined}
              onRemoveDrive={(f) => setPicked((p) => p.filter((x) => x.id !== f.id))}
              onDriveDirection={(f, d) => setPicked((p) => p.map((x) => (x.id === f.id ? { ...x, direction: d } : x)))}
            />
          </>
        )}
        {mode === 'existing' && (
          <CatalogList
            docs={existing}
            date={m.date}
            type={m.type}
            excludeIds={m.documentIds}
            selected={chosenIds}
            onToggle={(d) => setChosen((c) => (c.some((x) => x.id === d.id) ? c.filter((x) => x.id !== d.id) : [...c, d]))}
            onPreview={(d) => setViewing(viewTargetOf(d))}
          />
        )}
        <ErrorText message={error} />
      </div>
      {browsing && (
        <DriveBrowser
          mode="files"
          root={catalog?.rootFolderId ? { id: catalog.rootFolderId, name: catalog.rootFolderName } : null}
          registered={registeredDriveIds}
          onPickFiles={(items) => {
            setPicked((prev) => {
              const map = new Map(prev.map((p) => [p.id, p]));
              toPicked(items).forEach((p) => map.set(p.id, p));
              return Array.from(map.values());
            });
            setBrowsing(false);
          }}
          onClose={() => setBrowsing(false)}
        />
      )}
      {viewing && <DocumentViewerModal target={viewing} onClose={() => setViewing(null)} />}
    </M3Modal>
  );
}
