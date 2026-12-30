import { useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { deleteDoc, getDoc, query, where } from 'firebase/firestore';
import { col, ref, useAccessibleCampaigns, useBillingConfig, useCommunities, useDriveConfig } from '../../data';
import { useCollection } from '../../lib/hooks';
import { contactDisplayName, formatDate, formatIban } from '../../lib/format';
import { getDefaultViewMode, type ViewMode } from '../../lib/viewMode';
import { useErrorMessage, useSession } from '../../session';
import type { ContactEntry, FinancialDocument, LedgerMovementL2L3 } from '../../types';
import { Alert, Button, EmptyState, ErrorText, Field, FilterChips, Icon, Loading, M3Card, SideDrawer, StatusChip, type Tone } from '../../ui';
import { ContactLink } from '../payers/ContactLink';
import { checkDriveFileExists, downloadFile, isDriveConnected, subscribeDriveSession } from '../drive/driveApi';
import { DocumentViewer, canPreview, hasOwnDriveFile, viewTargetOf } from './DocumentViewer';
import {
  detectInvoiceStage,
  extractDraftVersion,
  extractInvoiceDetails,
  invoiceGroupKey,
  parseAmountExpression,
  type ExtractedInvoiceDetails,
  type InvoiceStage,
} from './amount';
import { unlinkDocument, updateDocumentMetadata } from './service';
import { CreateInvoiceModal, type InvoiceInitialData } from './CreateInvoiceModal';
import { extractTextFromBlob } from './pdfText';

type SortKey = 'number' | 'name' | 'status' | 'amount' | 'issueDate' | 'createdDate' | 'recipient' | 'campaign';
type StageFilter = 'all' | InvoiceStage;

const STAGE_TONE: Record<InvoiceStage, Tone> = {
  draft: 'warning',
  invoice: 'primary',
  paid: 'success',
};

const STAGE_ORDER: Record<InvoiceStage, number> = {
  paid: 3,
  invoice: 2,
  draft: 1,
};

interface InvoiceGroup {
  key: string;
  year: string;
  invoiceNumber: string;
  displayName: string;
  docs: { doc: FinancialDocument; stage: InvoiceStage; info: ExtractedInvoiceDetails }[];
  primary: FinancialDocument;
  stages: InvoiceStage[];
  amountCents: number | null;
  issueDate: string;
  createdDate: string;
  contactId: string | null;
  campaignId: string | null;
  hasDuplicateStage: boolean;
}

function createdDateIso(d: FinancialDocument): string {
  try {
    const dt = d.uploadedAt?.toDate?.();
    if (dt) return dt.toISOString().slice(0, 10);
  } catch {
    /* ignore */
  }
  return '';
}

function effectiveIssueDate(d: FinancialDocument, info?: ExtractedInvoiceDetails): string {
  if (d.issueDate) return d.issueDate;
  if (d.documentDate) return d.documentDate;
  return (info ?? extractInvoiceDetails(d.fileName)).issueDate;
}

function effectiveAmountCents(d: FinancialDocument, info?: ExtractedInvoiceDetails): number | null {
  if (d.amountCents !== undefined && d.amountCents !== null) return d.amountCents;
  return (info ?? extractInvoiceDetails(d.fileName)).amountCents;
}

function badgeStagesOf(stages: InvoiceStage[]): InvoiceStage[] {
  if (stages.includes('paid')) return ['paid'];
  if (stages.includes('invoice')) return ['invoice'];
  if (stages.includes('draft')) return ['draft'];
  return [];
}

function docTimestampMs(d: FinancialDocument): number {
  const ts = d.uploadedAt as { toMillis?: () => number; toDate?: () => Date } | undefined;
  if (ts?.toMillis) return ts.toMillis();
  if (ts?.toDate) return ts.toDate().getTime();
  return 0;
}

function yearOfDoc(d: FinancialDocument, info?: ExtractedInvoiceDetails): string {
  const date = effectiveIssueDate(d, info) || createdDateIso(d);
  return /^\d{4}/.test(date) ? date.slice(0, 4) : '—';
}

export default function IssuedInvoicesPage() {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const { money, locale, perms, labels } = useSession();
  const driveConfig = useDriveConfig();
  const campaigns = useAccessibleCampaigns();
  const docs = useCollection<FinancialDocument>(
    () => query(col.documents(), where('direction', '==', 'issued')),
    [],
  );
  const contacts = useCollection<ContactEntry>(() => col.contacts(), []);
  const [view, setView] = useState<ViewMode>(() => getDefaultViewMode());
  const [search, setSearch] = useState('');
  const [stageFilter, setStageFilter] = useState<StageFilter>('all');
  const [sort, setSort] = useState<{ key: SortKey; dir: 1 | -1 }>({ key: 'number', dir: -1 });
  const [selectedKey, setSelectedKey] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);
  const [stageModalData, setStageModalData] = useState<InvoiceInitialData | null>(null);
  const [missingDriveIds, setMissingDriveIds] = useState<Set<string>>(() => new Set());
  const [driveRev, setDriveRev] = useState(0);

  useEffect(() => subscribeDriveSession(() => setDriveRev((n) => n + 1)), []);

  const contactsById = useMemo(() => new Map(contacts.data.map((c) => [c.id, c])), [contacts.data]);
  const campaignsById = useMemo(() => new Map(campaigns.data.map((c) => [c.id, c])), [campaigns.data]);
  const hasIssuedRule = (driveConfig.data?.rules ?? []).some((r) => r.direction === 'issued');
  const driveConnected = isDriveConnected(perms.uid);
  void driveRev;

  const driveCheckKey = useMemo(
    () =>
      docs.data
        .filter((d) => hasOwnDriveFile(d))
        .map((d) => `${d.id}:${viewTargetOf(d).driveFileId ?? ''}`)
        .sort()
        .join('|'),
    [docs.data],
  );

  useEffect(() => {
    if (!driveCheckKey || !driveConnected) {
      setMissingDriveIds(new Set());
      return;
    }
    let cancelled = false;
    const pairs = driveCheckKey.split('|').filter(Boolean);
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
  }, [driveCheckKey, driveConnected]);

  const isMissingFile = (d: FinancialDocument) => !hasOwnDriveFile(d) || missingDriveIds.has(d.id);

  const groups = useMemo<InvoiceGroup[]>(() => {
    const map = new Map<string, { doc: FinancialDocument; stage: InvoiceStage; info: ExtractedInvoiceDetails }[]>();
    const visibleDocs = perms.isAdmin
      ? docs.data
      : docs.data.filter((d) => perms.communityIds.includes(d.scopeCommunityId));
    for (const d of visibleDocs) {
      const info = extractInvoiceDetails(d.fileName);
      const stage = detectInvoiceStage(d.fileName, d.drivePath ?? '');
      const key = invoiceGroupKey(d.fileName, info.invoiceNumber);
      const arr = map.get(key) ?? [];
      arr.push({ doc: d, stage, info });
      map.set(key, arr);
    }

    const result: InvoiceGroup[] = [];
    for (const [key, entries] of map.entries()) {
      entries.sort((a, b) => {
        const stageDiff = STAGE_ORDER[b.stage] - STAGE_ORDER[a.stage];
        if (stageDiff !== 0) return stageDiff;
        if (a.stage === 'draft' && b.stage === 'draft') {
          const verDiff = extractDraftVersion(b.doc.fileName) - extractDraftVersion(a.doc.fileName);
          if (verDiff !== 0) return verDiff;
        }
        return docTimestampMs(b.doc) - docTimestampMs(a.doc);
      });
      const primaryEntry = entries[0];
      const primary = primaryEntry.doc;
      const stages = Array.from(new Set(entries.map((e) => e.stage))).sort((a, b) => STAGE_ORDER[a] - STAGE_ORDER[b]);
      const invoiceNumber = entries.find((e) => e.info.invoiceNumber)?.info.invoiceNumber ?? '';
      const amountCents =
        entries.map((e) => effectiveAmountCents(e.doc, e.info)).find((v) => v !== null) ?? null;
      const issueDate =
        entries.map((e) => effectiveIssueDate(e.doc, e.info)).find((v) => !!v) ?? '';
      const createdDate =
        entries.map((e) => createdDateIso(e.doc)).sort()[0] ?? '';
      const contactId =
        entries.map((e) => e.doc.contactId).find((v) => !!v) ?? null;
      const campaignId =
        entries.map((e) => e.doc.scopeCampaignId).find((v) => !!v) ?? null;
      const year =
        invoiceNumber && /^(20\d{2})/.test(invoiceNumber)
          ? invoiceNumber.slice(0, 4)
          : yearOfDoc(primary, primaryEntry.info);
      const stageCounts = new Map<InvoiceStage, number>();
      entries.forEach((e) => stageCounts.set(e.stage, (stageCounts.get(e.stage) ?? 0) + 1));
      const hasDuplicateStage = (stageCounts.get('invoice') ?? 0) > 1 || (stageCounts.get('paid') ?? 0) > 1;
      result.push({
        key,
        year,
        invoiceNumber,
        displayName: primary.fileName,
        docs: entries,
        primary,
        stages,
        amountCents,
        issueDate,
        createdDate,
        contactId,
        campaignId,
        hasDuplicateStage,
      });
    }
    return result;
  }, [docs.data, perms.isAdmin, perms.communityIds]);

  const filtered = useMemo(() => {
    const q = search.trim().toLocaleLowerCase();
    const list = groups.filter((g) => {
      if (stageFilter !== 'all' && !g.stages.includes(stageFilter)) return false;
      if (!q) return true;
      const c = g.contactId ? contactsById.get(g.contactId) : undefined;
      const camp = g.campaignId ? campaignsById.get(g.campaignId) : undefined;
      return (
        g.displayName.toLocaleLowerCase().includes(q) ||
        g.invoiceNumber.toLocaleLowerCase().includes(q) ||
        (c?.name ?? '').toLocaleLowerCase().includes(q) ||
        (c?.nickname ?? '').toLocaleLowerCase().includes(q) ||
        (camp?.name ?? '').toLocaleLowerCase().includes(q) ||
        g.year.includes(q) ||
        g.docs.some((e) => e.doc.fileName.toLocaleLowerCase().includes(q) || (e.doc.drivePath ?? '').toLocaleLowerCase().includes(q))
      );
    });

    const stageRank = (g: InvoiceGroup) => Math.max(...g.stages.map((st) => STAGE_ORDER[st]));

    list.sort((a, b) => {
      let cmp = 0;
      if (sort.key === 'number') cmp = a.invoiceNumber.localeCompare(b.invoiceNumber, locale, { numeric: true });
      else if (sort.key === 'name') cmp = a.displayName.localeCompare(b.displayName, locale);
      else if (sort.key === 'status') cmp = stageRank(a) - stageRank(b);
      else if (sort.key === 'amount') cmp = (a.amountCents ?? 0) - (b.amountCents ?? 0);
      else if (sort.key === 'createdDate') cmp = a.createdDate.localeCompare(b.createdDate);
      else if (sort.key === 'recipient') {
        const na = (a.contactId ? contactsById.get(a.contactId)?.name : '') ?? '';
        const nb = (b.contactId ? contactsById.get(b.contactId)?.name : '') ?? '';
        cmp = na.localeCompare(nb, locale);
      } else if (sort.key === 'campaign') {
        const ca = (a.campaignId ? campaignsById.get(a.campaignId)?.name : '') ?? '';
        const cb = (b.campaignId ? campaignsById.get(b.campaignId)?.name : '') ?? '';
        cmp = ca.localeCompare(cb, locale);
      } else cmp = (a.issueDate || a.createdDate).localeCompare(b.issueDate || b.createdDate);
      if (cmp !== 0) return cmp * sort.dir;

      // Default tie-breakers: invoice number DESC, issue date DESC, created date DESC
      const numCmp = b.invoiceNumber.localeCompare(a.invoiceNumber, locale, { numeric: true });
      if (numCmp !== 0) return numCmp;
      const issueCmp = b.issueDate.localeCompare(a.issueDate);
      if (issueCmp !== 0) return issueCmp;
      return b.createdDate.localeCompare(a.createdDate);
    });
    return list;
  }, [groups, search, stageFilter, sort, contactsById, campaignsById, locale]);

  const groupedByYear = useMemo(() => {
    const map = new Map<string, InvoiceGroup[]>();
    for (const g of filtered) {
      const list = map.get(g.year) ?? [];
      list.push(g);
      map.set(g.year, list);
    }
    return Array.from(map.entries()).sort(([a], [b]) => (a === '—' ? 1 : b === '—' ? -1 : b.localeCompare(a)));
  }, [filtered]);

  const toggleSort = (key: SortKey) =>
    setSort((prev) =>
      prev.key === key
        ? { key, dir: prev.dir === 1 ? -1 : 1 }
        : {
            key,
            dir: key === 'name' || key === 'number' || key === 'recipient' || key === 'campaign' ? 1 : -1,
          },
    );

  const sortHead = (key: SortKey, label: string, numeric = false) => (
    <th className={numeric ? 'num' : undefined}>
      <button type="button" className="sort-button" onClick={() => toggleSort(key)}>
        <span>{label}</span>
        {sort.key === key && <Icon name={sort.dir === 1 ? 'arrow_upward' : 'arrow_downward'} />}
      </button>
    </th>
  );

  function openCreateContact(d: FinancialDocument, extracted?: ExtractedInvoiceDetails, communityId?: string) {
    const info = extracted ?? extractInvoiceDetails(d.fileName);
    const params = new URLSearchParams();
    if (info.recipientName) params.set('name', info.recipientName);
    if (info.taxId) params.set('taxId', info.taxId);
    if (info.iban) params.set('iban', info.iban);
    const cid = communityId ?? d.scopeCommunityId;
    if (cid) params.set('communityId', cid);
    params.set('returnTo', '/issued-invoices');
    navigate(`/contacts?${params.toString()}`);
  }

  const selectedGroup = selectedKey ? groups.find((g) => g.key === selectedKey) ?? null : null;

  if (docs.loading || driveConfig.loading) return <Loading />;

  return (
    <div className="page">
      <div className="page-header">
        <div>
          <h1>{t('issuedInvoices.title')}</h1>
          <div className="subtitle">{t('issuedInvoices.subtitle')}</div>
        </div>
        <div className="row" style={{ gap: 8 }}>
          {perms.isAdmin && (
            <Button variant="outlined" icon="settings" onClick={() => navigate('/settings')}>
              {t('issuedInvoices.openSettings')}
            </Button>
          )}
          <Button variant="filled" icon="add" onClick={() => setCreating(true)}>
            {perms.isAdmin ? t('issuedInvoices.createButton') : t('issuedInvoices.createDraftButton')}
          </Button>
        </div>
      </div>

      {!hasIssuedRule && !driveConfig.data?.rootFolderId && (
        <div style={{ marginBottom: 16 }}>
          <Alert tone="warning" icon="folder_off">
            {t('issuedInvoices.folderNotConfigured')}
          </Alert>
        </div>
      )}

      <ErrorText message={docs.error} />

      <div className="row" style={{ marginBottom: 16, justifyContent: 'space-between', alignItems: 'center', gap: 12, flexWrap: 'wrap' }}>
        <div className="row" style={{ gap: 12, alignItems: 'center', flexWrap: 'wrap', flex: 1, minWidth: 0 }}>
          <input
            type="search"
            value={search}
            placeholder={t('issuedInvoices.search')}
            onChange={(e) => setSearch(e.target.value)}
            style={{ maxWidth: 320, flex: '1 1 200px', minWidth: 180 }}
          />
          <div className="filter-chips" style={{ margin: 0 }}>
            <FilterChips<StageFilter>
              value={stageFilter}
              onChange={setStageFilter}
              options={[
                { value: 'all', label: t('common.all') },
                { value: 'draft', label: t('issuedInvoices.stage.draft') },
                { value: 'invoice', label: t('issuedInvoices.stage.invoice') },
                { value: 'paid', label: t('issuedInvoices.stage.paid') },
              ]}
            />
          </div>
        </div>
        <div
          role="group"
          aria-label={t('profile.viewModeTitle')}
          style={{
            display: 'inline-flex',
            flexShrink: 0,
            border: '1px solid var(--outline)',
            borderRadius: 999,
            padding: 2,
            gap: 2,
            background: 'var(--surface)',
          }}
        >
          <Button
            type="button"
            small
            variant={view === 'table' ? 'filled' : 'text'}
            icon="table_rows"
            onClick={() => setView('table')}
          >
            {t('profile.viewTable')}
          </Button>
          <Button
            type="button"
            small
            variant={view === 'cards' ? 'filled' : 'text'}
            icon="grid_view"
            onClick={() => setView('cards')}
          >
            {t('profile.viewCards')}
          </Button>
        </div>
      </div>

      {groupedByYear.length === 0 ? (
        <M3Card>
          <EmptyState
            title={t('issuedInvoices.emptyTitle')}
            text={t('issuedInvoices.emptyText')}
            icon="receipt_long"
            action={
              perms.isAdmin && (
                <Button variant="tonal" icon="settings" onClick={() => navigate('/settings')}>
                  {t('issuedInvoices.openSettings')}
                </Button>
              )
            }
          />
        </M3Card>
      ) : (
        <div className="stack" style={{ gap: 24 }}>
          {groupedByYear.map(([year, items]) => {
            const yearTotal = items.reduce((sum, g) => sum + (g.amountCents ?? 0), 0);
            return (
              <section key={year} className="stack" style={{ gap: 10 }}>
                <div className="row" style={{ justifyContent: 'space-between', alignItems: 'baseline', flexWrap: 'wrap', gap: 8 }}>
                  <h2 style={{ margin: 0 }}>{year}</h2>
                  <span className="small muted tabular">
                    {t('issuedInvoices.yearSummary', { count: items.length, total: money.format(yearTotal) })}
                  </span>
                </div>

                {view === 'table' ? (
                  <M3Card>
                    <div className="table-wrap desktop-table">
                      <table>
                        <thead>
                          <tr>
                            {sortHead('number', t('issuedInvoices.invoiceNumber'))}
                            {sortHead('name', t('common.name'))}
                            {sortHead('status', t('common.status'))}
                            {sortHead('amount', t('common.amount'), true)}
                            {sortHead('issueDate', t('issuedInvoices.issueDate'))}
                            {sortHead('createdDate', t('issuedInvoices.createdDate'))}
                            {sortHead('recipient', t('issuedInvoices.recipient'))}
                            {sortHead('campaign', labels.campaign)}
                          </tr>
                        </thead>
                        <tbody>
                          {items.map((g) => {
                            const contact = g.contactId ? contactsById.get(g.contactId) : undefined;
                            const campaign = g.campaignId ? campaignsById.get(g.campaignId) : undefined;
                            const badgeStages = badgeStagesOf(g.stages);
                            return (
                              <tr key={g.key} className="clickable" onClick={() => setSelectedKey(g.key)}>
                                <td className="tabular" style={{ whiteSpace: 'nowrap' }}>
                                  {g.invoiceNumber || '—'}
                                </td>
                                <td>
                                  <div style={{ minWidth: 0, overflowWrap: 'anywhere' }}>{g.displayName}</div>
                                </td>
                                <td style={{ whiteSpace: 'nowrap' }}>
                                  <div className="row" style={{ gap: 4, flexWrap: 'wrap' }}>
                                    {badgeStages.map((st) => (
                                      <StatusChip key={st} tone={STAGE_TONE[st]}>
                                        {t(`issuedInvoices.stage.${st}`)}
                                      </StatusChip>
                                    ))}
                                    {g.hasDuplicateStage && (
                                      <StatusChip tone="error" icon="warning">
                                        {g.docs.length}
                                      </StatusChip>
                                    )}
                                    {g.docs.some((e) => isMissingFile(e.doc)) && (
                                      <StatusChip tone="error" icon="error">
                                        {t('issuedInvoices.missingFileBadge')}
                                      </StatusChip>
                                    )}
                                    {badgeStages.length === 0 && !g.hasDuplicateStage && !g.docs.some((e) => isMissingFile(e.doc)) && (
                                      <span className="muted xsmall">—</span>
                                    )}
                                  </div>
                                </td>
                                <td className="num tabular" style={{ whiteSpace: 'nowrap' }}>
                                  {g.amountCents !== null ? money.format(g.amountCents) : <span className="muted xsmall">—</span>}
                                </td>
                                <td className="tabular" style={{ whiteSpace: 'nowrap' }}>
                                  {g.issueDate ? formatDate(g.issueDate, locale) : '—'}
                                </td>
                                <td className="muted tabular" style={{ whiteSpace: 'nowrap' }}>
                                  {g.createdDate ? formatDate(g.createdDate, locale) : '—'}
                                </td>
                                <td onClick={(e) => e.stopPropagation()}>
                                  {contact ? (
                                    <ContactLink contact={contact} avatarSize={18} />
                                  ) : (
                                    <Button
                                      variant="text"
                                      small
                                      icon="person_add"
                                      onClick={() => openCreateContact(g.primary)}
                                    >
                                      {t('issuedInvoices.createContact')}
                                    </Button>
                                  )}
                                </td>
                                <td>
                                  {campaign ? campaign.name : <span className="muted xsmall">—</span>}
                                </td>
                              </tr>
                            );
                          })}
                        </tbody>
                        <tfoot>
                          <tr className="issued-total-row">
                            <td colSpan={3}>
                              {t('common.total')}
                            </td>
                            <td className="num tabular" style={{ whiteSpace: 'nowrap' }}>
                              {money.format(yearTotal)}
                            </td>
                            <td colSpan={4} />
                          </tr>
                        </tfoot>
                      </table>
                    </div>
                    <div className="mobile-list">
                      {items.map((g) => {
                        const contact = g.contactId ? contactsById.get(g.contactId) : undefined;
                        return (
                          <div
                            key={g.key}
                            role="button"
                            tabIndex={0}
                            className="mobile-list-item"
                            onClick={() => setSelectedKey(g.key)}
                            onKeyDown={(e) => (e.key === 'Enter' ? setSelectedKey(g.key) : undefined)}
                          >
                            <div className="mobile-list-row" style={{ alignItems: 'flex-start' }}>
                              <div style={{ minWidth: 0, flex: 1 }}>
                                {g.invoiceNumber && (
                                  <div className="xsmall muted tabular">{g.invoiceNumber}</div>
                                )}
                                <div style={{ overflowWrap: 'anywhere' }}>{g.displayName}</div>
                                {(badgeStagesOf(g.stages).length > 0 || g.docs.some((e) => isMissingFile(e.doc))) && (
                                  <div className="row" style={{ gap: 4, marginTop: 4, flexWrap: 'wrap' }}>
                                    {badgeStagesOf(g.stages).map((st) => (
                                        <StatusChip key={st} tone={STAGE_TONE[st]}>
                                          {t(`issuedInvoices.stage.${st}`)}
                                        </StatusChip>
                                      ))}
                                    {g.docs.some((e) => isMissingFile(e.doc)) && (
                                      <StatusChip tone="error" icon="error">
                                        {t('issuedInvoices.missingFileBadge')}
                                      </StatusChip>
                                    )}
                                  </div>
                                )}
                              </div>
                              <div style={{ textAlign: 'right', flexShrink: 0 }}>
                                <div className="tabular">
                                  {g.amountCents !== null ? money.format(g.amountCents) : '—'}
                                </div>
                                <div className="xsmall muted tabular">
                                  {g.issueDate ? formatDate(g.issueDate, locale) : '—'}
                                </div>
                              </div>
                            </div>
                            <div className="mobile-list-row" style={{ alignItems: 'center' }} onClick={(e) => e.stopPropagation()}>
                              {contact ? (
                                <ContactLink contact={contact} avatarSize={16} />
                              ) : (
                                <Button variant="text" small icon="person_add" onClick={() => openCreateContact(g.primary)}>
                                  {t('issuedInvoices.createContact')}
                                </Button>
                              )}
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  </M3Card>
                ) : (
                  <div className="issued-cards-grid">
                    {items.map((g) => {
                      const contact = g.contactId ? contactsById.get(g.contactId) : undefined;
                      const previewable = canPreview(g.primary);
                      return (
                        <M3Card key={g.key} className="issued-card" onClick={() => setSelectedKey(g.key)}>
                          <div className="issued-card-preview" onClick={(e) => e.stopPropagation()}>
                            {previewable && driveConnected ? (
                              <DocumentViewer target={viewTargetOf(g.primary)} height="180px" />
                            ) : (
                              <button
                                type="button"
                                className="issued-card-placeholder"
                                onClick={() => setSelectedKey(g.key)}
                              >
                                <Icon name="description" />
                                <span className="xsmall muted">
                                  {previewable ? t('issuedInvoices.openPreview') : t('documents.noPreview')}
                                </span>
                              </button>
                            )}
                          </div>
                          <div className="stack" style={{ gap: 6, marginTop: 10 }}>
                            <div className="row" style={{ justifyContent: 'space-between', alignItems: 'flex-start', gap: 8 }}>
                              <div style={{ flex: 1, minWidth: 0, overflowWrap: 'anywhere' }} title={g.displayName}>
                                {g.invoiceNumber && <div className="xsmall muted tabular">{g.invoiceNumber}</div>}
                                <div>{g.displayName}</div>
                              </div>
                              <div className="tabular strong" style={{ flexShrink: 0 }}>
                                {g.amountCents !== null ? money.format(g.amountCents) : '—'}
                              </div>
                            </div>
                            {(badgeStagesOf(g.stages).length > 0 || g.docs.some((e) => isMissingFile(e.doc))) && (
                              <div className="row" style={{ gap: 4, flexWrap: 'wrap' }}>
                                {badgeStagesOf(g.stages).map((st) => (
                                    <StatusChip key={st} tone={STAGE_TONE[st]}>
                                      {t(`issuedInvoices.stage.${st}`)}
                                    </StatusChip>
                                  ))}
                                {g.docs.some((e) => isMissingFile(e.doc)) && (
                                  <StatusChip tone="error" icon="error">
                                    {t('issuedInvoices.missingFileBadge')}
                                  </StatusChip>
                                )}
                              </div>
                            )}
                            <div className="row xsmall muted" style={{ gap: 10, flexWrap: 'wrap' }}>
                              <span>{t('issuedInvoices.issueDate')}: {g.issueDate ? formatDate(g.issueDate, locale) : '—'}</span>
                              <span>{t('issuedInvoices.createdDate')}: {g.createdDate ? formatDate(g.createdDate, locale) : '—'}</span>
                            </div>
                            <div onClick={(e) => e.stopPropagation()}>
                              {contact ? (
                                <ContactLink contact={contact} avatarSize={16} />
                              ) : (
                                <Button variant="text" small icon="person_add" onClick={() => openCreateContact(g.primary)}>
                                  {t('issuedInvoices.createContact')}
                                </Button>
                              )}
                            </div>
                          </div>
                        </M3Card>
                      );
                    })}
                  </div>
                )}
              </section>
            );
          })}
        </div>
      )}

      {selectedGroup && (
        <IssuedInvoiceDrawer
          group={selectedGroup}
          contacts={contacts.data}
          missingDriveIds={missingDriveIds}
          onClose={() => setSelectedKey(null)}
          onCreateContact={openCreateContact}
          onOpenCreateStage={(data) => setStageModalData(data)}
        />
      )}
      {(creating || stageModalData) && (
        <CreateInvoiceModal
          open
          existingNumbers={groups
            .map((g) => g.invoiceNumber)
            .filter((n) => Boolean(n) && (!stageModalData?.invoiceNumber || n !== stageModalData.invoiceNumber))}
          contacts={contacts.data}
          initialData={stageModalData ?? undefined}
          onClose={() => {
            setCreating(false);
            setStageModalData(null);
          }}
        />
      )}
    </div>
  );
}

function IssuedInvoiceDrawer({
  group,
  contacts,
  missingDriveIds,
  onClose,
  onCreateContact,
  onOpenCreateStage,
}: {
  group: InvoiceGroup;
  contacts: ContactEntry[];
  missingDriveIds: Set<string>;
  onClose: () => void;
  onCreateContact: (doc: FinancialDocument, extracted?: ExtractedInvoiceDetails, communityId?: string) => void;
  onOpenCreateStage: (data: InvoiceInitialData) => void;
}) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const { money, locale, perms, labels, settings, intermediateEnabled } = useSession();
  const errorMessage = useErrorMessage();
  const communities = useCommunities();
  const campaigns = useAccessibleCampaigns();
  const billingConfig = useBillingConfig();
  const [activeDocId, setActiveDocId] = useState(group.primary.id);
  useEffect(() => {
    setActiveDocId(group.primary.id);
  }, [group.key, group.primary.id]);
  const activeEntry = group.docs.find((e) => e.doc.id === activeDocId) ?? group.docs[0];
  const d = activeEntry.doc;
  const target = viewTargetOf(d);
  const isDocMissing = (docItem: FinancialDocument) => !hasOwnDriveFile(docItem) || missingDriveIds.has(docItem.id);
  const hasRealFile = !isDocMissing(d);
  const canEdit = perms.isAdmin || d.uploadedBy === perms.uid || perms.canManagePayers;
  const [editing, setEditing] = useState(false);
  const fieldsDisabled = !canEdit || !editing;

  const [extracted, setExtracted] = useState<ExtractedInvoiceDetails>(() => activeEntry.info);
  const [amount, setAmount] = useState<string>(() => {
    const initial = d.amountCents ?? activeEntry.info.amountCents;
    return initial !== null ? money.toInput(initial) : '';
  });
  const [issueDate, setIssueDate] = useState<string>(d.issueDate || d.documentDate || activeEntry.info.issueDate);
  const [communityId, setCommunityId] = useState<string>(d.scopeCommunityId ?? '');
  const [campaignId, setCampaignId] = useState<string>(d.scopeCampaignId ?? '');
  const [contactId, setContactId] = useState<string>(d.contactId ?? group.contactId ?? '');
  const [busy, setBusy] = useState(false);
  const [extracting, setExtracting] = useState(false);
  const [extractMsg, setExtractMsg] = useState<{ tone: 'success' | 'info' | 'error'; text: string } | null>(null);
  const [extractDraft, setExtractDraft] = useState<{
    values: {
      invoiceNumber: string;
      amount: string;
      issueDate: string;
      printingDate: string;
      taxId: string;
      recipientName: string;
      recipientAddress: string;
      recipientCity: string;
      issuerName: string;
      issuerTaxId: string;
      issuerAddress: string;
      concept: string;
      iban: string;
      contactId: string;
    };
    selected: Record<string, boolean>;
    sameAsCurrent: Record<string, boolean>;
  } | null>(null);
  const [driveCreatedDate, setDriveCreatedDate] = useState<string>('');
  const [linkedMovements, setLinkedMovements] = useState<{ id: string; data: LedgerMovementL2L3 | null }[]>([]);
  const [saved, setSaved] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const missingData =
    !amount.trim() ||
    !issueDate ||
    !contactId ||
    !(extracted.invoiceNumber || group.invoiceNumber);

  async function extractNow() {
    if (!target.driveFileId || !isDriveConnected(perms.uid)) {
      setExtractMsg({ tone: 'info', text: t('issuedInvoices.connectToExtract') });
      return;
    }
    setEditing(true);
    setExtracting(true);
    setExtractMsg(null);
    setExtractDraft(null);
    setError(null);
    try {
      const f = await downloadFile(target.driveFileId);
      if (f.createdTime) setDriveCreatedDate(f.createdTime.slice(0, 10));
      const text = await extractTextFromBlob(f.blob, f.mimeType, f.name);
      const info = extractInvoiceDetails(d.fileName, text);

      const cleanIban = info.iban.replace(/\s+/g, '').toUpperCase();
      const cleanTax = info.taxId.replace(/\s+/g, '').toUpperCase();
      const lowerRec = info.recipientName.toLocaleLowerCase();
      const matched = contacts.find(
        (c) =>
          (cleanTax && c.taxId && c.taxId.replace(/\s+/g, '').toUpperCase() === cleanTax) ||
          (cleanIban && c.ibans?.some((i) => i.iban.replace(/\s+/g, '').toUpperCase() === cleanIban)) ||
          (lowerRec && c.name.toLocaleLowerCase().includes(lowerRec)),
      );

      const values = {
        invoiceNumber: info.invoiceNumber,
        amount: info.amountCents !== null ? money.toInput(info.amountCents) : '',
        issueDate: info.issueDate,
        printingDate: info.printingDate,
        taxId: info.taxId,
        recipientName: info.recipientName,
        recipientAddress: info.recipientAddress,
        recipientCity: info.recipientCity,
        issuerName: info.issuerName,
        issuerTaxId: info.issuerTaxId,
        issuerAddress: info.issuerAddress,
        concept: info.concept,
        iban: info.iban ? formatIban(info.iban) : '',
        contactId: matched?.id ?? '',
      };

      const norm = (s: string) => s.trim().toLocaleLowerCase().replace(/\s+/g, ' ');
      const sameAsCurrent: Record<string, boolean> = {
        invoiceNumber: Boolean(values.invoiceNumber) && norm(values.invoiceNumber) === norm(extracted.invoiceNumber),
        amount: Boolean(values.amount) && norm(values.amount) === norm(amount),
        issueDate: Boolean(values.issueDate) && values.issueDate === issueDate,
        printingDate: Boolean(values.printingDate) && values.printingDate === (extracted.printingDate || created),
        taxId: Boolean(values.taxId) && norm(values.taxId) === norm(extracted.taxId),
        recipientName: Boolean(values.recipientName) && norm(values.recipientName) === norm(extracted.recipientName),
        recipientAddress: Boolean(values.recipientAddress) && norm(values.recipientAddress) === norm(extracted.recipientAddress),
        recipientCity: Boolean(values.recipientCity) && norm(values.recipientCity) === norm(extracted.recipientCity),
        issuerName: Boolean(values.issuerName) && norm(values.issuerName) === norm(extracted.issuerName),
        issuerTaxId: Boolean(values.issuerTaxId) && norm(values.issuerTaxId) === norm(extracted.issuerTaxId),
        issuerAddress: Boolean(values.issuerAddress) && norm(values.issuerAddress) === norm(extracted.issuerAddress),
        concept: Boolean(values.concept) && norm(values.concept) === norm(extracted.concept),
        iban: Boolean(values.iban) && values.iban.replace(/\s+/g, '').toUpperCase() === extracted.iban.replace(/\s+/g, '').toUpperCase(),
        contactId: Boolean(values.contactId) && values.contactId === contactId,
      };

      const selected: Record<string, boolean> = {
        invoiceNumber: Boolean(values.invoiceNumber) && !sameAsCurrent.invoiceNumber,
        amount: Boolean(values.amount) && !sameAsCurrent.amount,
        issueDate: Boolean(values.issueDate) && !sameAsCurrent.issueDate,
        printingDate: Boolean(values.printingDate) && !sameAsCurrent.printingDate,
        taxId: Boolean(values.taxId) && !sameAsCurrent.taxId,
        recipientName: Boolean(values.recipientName) && !sameAsCurrent.recipientName,
        recipientAddress: Boolean(values.recipientAddress) && !sameAsCurrent.recipientAddress,
        recipientCity: Boolean(values.recipientCity) && !sameAsCurrent.recipientCity,
        issuerName: Boolean(values.issuerName) && !sameAsCurrent.issuerName,
        issuerTaxId: Boolean(values.issuerTaxId) && !sameAsCurrent.issuerTaxId,
        issuerAddress: Boolean(values.issuerAddress) && !sameAsCurrent.issuerAddress,
        concept: Boolean(values.concept) && !sameAsCurrent.concept,
        iban: Boolean(values.iban) && !sameAsCurrent.iban,
        contactId: Boolean(values.contactId) && !sameAsCurrent.contactId,
      };

      const foundAny = Object.values(values).some(Boolean);
      if (!foundAny) {
        setExtractMsg({ tone: 'info', text: t('issuedInvoices.extractNone') });
      } else {
        setExtractDraft({ values, selected, sameAsCurrent });
      }
    } catch (e) {
      setExtractMsg({ tone: 'error', text: errorMessage(e) });
    } finally {
      setExtracting(false);
    }
  }

  function applyExtractDraft() {
    if (!extractDraft) return;
    const { values, selected } = extractDraft;
    if (selected.amount && values.amount.trim()) setAmount(values.amount.trim());
    if (selected.issueDate && values.issueDate.trim()) setIssueDate(values.issueDate.trim());
    if (selected.contactId && values.contactId) setContactId(values.contactId);
    setExtracted((prev) => ({
      ...prev,
      ...(selected.invoiceNumber ? { invoiceNumber: values.invoiceNumber.trim() } : {}),
      ...(selected.printingDate ? { printingDate: values.printingDate.trim() } : {}),
      ...(selected.taxId ? { taxId: values.taxId.trim().toUpperCase() } : {}),
      ...(selected.recipientName ? { recipientName: values.recipientName.trim() } : {}),
      ...(selected.recipientAddress ? { recipientAddress: values.recipientAddress.trim() } : {}),
      ...(selected.recipientCity ? { recipientCity: values.recipientCity.trim() } : {}),
      ...(selected.issuerName ? { issuerName: values.issuerName.trim() } : {}),
      ...(selected.issuerTaxId ? { issuerTaxId: values.issuerTaxId.trim().toUpperCase() } : {}),
      ...(selected.issuerAddress ? { issuerAddress: values.issuerAddress.trim() } : {}),
      ...(selected.concept ? { concept: values.concept.trim() } : {}),
      ...(selected.iban ? { iban: values.iban.replace(/\s+/g, '').toUpperCase() } : {}),
    }));
    setExtractDraft(null);
    setExtractMsg({ tone: 'success', text: t('issuedInvoices.extractSuccess') });
  }

  useEffect(() => {
    setExtracted(activeEntry.info);
    const initial = d.amountCents ?? activeEntry.info.amountCents;
    setAmount(initial !== null ? money.toInput(initial) : '');
    setIssueDate(d.issueDate || d.documentDate || activeEntry.info.issueDate);
    setCommunityId(d.scopeCommunityId ?? '');
    setCampaignId(d.scopeCampaignId ?? '');
    setContactId(d.contactId ?? group.contactId ?? '');
    setSaved(false);
    setError(null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeDocId]);

  // Best-effort extraction from file content when Drive is connected.
  useEffect(() => {
    if (!target.driveFileId || !isDriveConnected(perms.uid)) return;
    let cancelled = false;
    downloadFile(target.driveFileId)
      .then(async (f) => {
        if (cancelled) return;
        if (f.createdTime) setDriveCreatedDate(f.createdTime.slice(0, 10));
        const text = await extractTextFromBlob(f.blob, f.mimeType, f.name);
        if (cancelled) return;
        const info = extractInvoiceDetails(d.fileName, text);
        setExtracted(info);
        if ((d.amountCents === undefined || d.amountCents === null) && info.amountCents !== null) {
          setAmount((prev) => prev || money.toInput(info.amountCents!));
        }
        if (!d.issueDate && !d.documentDate && info.issueDate) {
          setIssueDate((prev) => prev || info.issueDate);
        }
      })
      .catch(() => {
        /* ignore extraction errors; preview handles auth messages */
      });
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [d.id, target.driveFileId, perms.uid]);

  useEffect(() => {
    const ids = d.linkedMovementIds ?? [];
    if (hasRealFile || ids.length === 0) {
      setLinkedMovements([]);
      return;
    }
    let cancelled = false;
    Promise.all(
      ids.map(async (id) => {
        try {
          const snap = await getDoc(ref.movement(id));
          return { id, data: snap.exists() ? ({ id: snap.id, ...snap.data() } as LedgerMovementL2L3) : null };
        } catch {
          return { id, data: null };
        }
      }),
    ).then((rows) => {
      if (!cancelled) setLinkedMovements(rows);
    });
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [d.id, d.linkedMovementIds.join(',')]);

  const linkedContact = contacts.find((c) => c.id === contactId);
  const hasDraft = group.stages.includes('draft');
  const hasInvoice = group.stages.includes('invoice');
  const hasPaid = group.stages.includes('paid');
  const canCreateNewDraft = hasDraft && !hasInvoice && !hasPaid;
  const canGenerateInvoice = perms.isAdmin && hasDraft && !hasInvoice;
  const canGeneratePaid = perms.isAdmin && hasInvoice && !hasPaid;

  function openStagePreview(targetStage: 'draft' | 'invoice' | 'paid') {
    const parsedAmount = amount.trim() ? (parseAmountExpression(amount) ?? money.parse(amount)) : (d.amountCents ?? null);
    let nextDraftVersion: number | undefined;
    if (targetStage === 'draft') {
      const draftEntries = group.docs.filter((e) => e.stage === 'draft');
      const maxVer = draftEntries.reduce((max, e) => Math.max(max, extractDraftVersion(e.doc.fileName)), draftEntries.length);
      nextDraftVersion = Math.max(2, maxVer + 1);
    }
    const issuedEntry = group.docs.find((e) => e.stage === 'invoice');
    const resolvedIssueDate =
      targetStage === 'paid' && issuedEntry
        ? issuedEntry.doc.issueDate ||
          issuedEntry.doc.documentDate ||
          issuedEntry.info.issueDate ||
          issueDate.trim() ||
          d.issueDate ||
          d.documentDate ||
          group.issueDate ||
          undefined
        : issueDate.trim() || d.issueDate || d.documentDate || group.issueDate || undefined;
    const linkedIds = Array.from(new Set(group.docs.flatMap((e) => e.doc.linkedMovementIds ?? []).filter(Boolean)));
    onOpenCreateStage({
      stage: targetStage,
      invoiceNumber: group.invoiceNumber || extracted.invoiceNumber || undefined,
      draftVersion: nextDraftVersion,
      communityId: communityId || d.scopeCommunityId || '',
      campaignId: campaignId || d.scopeCampaignId || '',
      contactId: contactId || '',
      recipientName: extracted.recipientName || undefined,
      recipientTaxId: extracted.taxId || undefined,
      concept: extracted.concept || extractInvoiceDetails(d.fileName).concept || undefined,
      amountCents: parsedAmount && parsedAmount > 0 ? parsedAmount : undefined,
      vatIncluded: true,
      issueDate: resolvedIssueDate,
      movementIds: linkedIds.length > 0 ? linkedIds : undefined,
    });
  }
  const communityOptions = communities.data.filter((c) => c.active || c.id === communityId);
  const campaignOptions = campaigns.data.filter((c) => !communityId || c.communityId === communityId || c.id === campaignId);
  const filteredContacts = useMemo(() => {
    if (!communityId) return contacts;
    const matched = contacts.filter((c) => (c.communityIds ?? []).includes(communityId));
    return matched.length > 0 ? matched : contacts;
  }, [contacts, communityId]);
  const created = driveCreatedDate || createdDateIso(d);

  async function save() {
    setBusy(true);
    setError(null);
    setSaved(false);
    try {
      const parsedAmount = amount.trim() ? (parseAmountExpression(amount) ?? money.parse(amount)) : null;
      await Promise.all(
        group.docs.map((e) =>
          updateDocumentMetadata(e.doc.id, {
            amountCents: parsedAmount,
            issueDate: issueDate.trim(),
            contactId: contactId || null,
            ...(perms.isAdmin && communityId
              ? { scopeCommunityId: communityId, scopeCampaignId: campaignId || null }
              : {}),
          }),
        ),
      );
      setSaved(true);
      setEditing(false);
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  }

  async function deleteMissingFileRef() {
    if (!perms.isSuper) return;
    if (d.linkedMovementIds.length > 0) {
      setError(t('issuedInvoices.deleteMissingRefLinked'));
      return;
    }
    if (!window.confirm(t('issuedInvoices.deleteMissingRefConfirm', { name: d.fileName }))) return;
    setBusy(true);
    setError(null);
    try {
      await deleteDoc(ref.document(d.id));
      const remaining = group.docs.filter((e) => e.doc.id !== d.id);
      if (remaining.length > 0) {
        setActiveDocId(remaining[0].doc.id);
      } else {
        onClose();
      }
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  }

  async function unlinkMovementRef(mov: LedgerMovementL2L3) {
    if (!perms.isSuper) return;
    setBusy(true);
    setError(null);
    try {
      await unlinkDocument(d, mov, perms.uid);
      setLinkedMovements((prev) => prev.filter((item) => item.id !== mov.id));
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  }

  function goToMovement(mov: LedgerMovementL2L3) {
    const dest = mov.campaignId ? `/campaigns/${mov.campaignId}` : `/communities/${mov.communityId}`;
    onClose();
    navigate(dest);
  }

  return (
    <SideDrawer
      open
      wide
      title={t('issuedInvoices.detailTitle')}
      onClose={onClose}
      footer={
        canEdit ? (
          <div className="row" style={{ gap: 8, flexWrap: 'wrap', justifyContent: 'flex-end', width: '100%' }}>
            {canCreateNewDraft && (
              <Button variant="tonal" icon="post_add" disabled={busy} onClick={() => openStagePreview('draft')}>
                {t('issuedInvoices.newDraft')}
              </Button>
            )}
            {canGenerateInvoice && (
              <Button variant="tonal" icon="description" disabled={busy} onClick={() => openStagePreview('invoice')}>
                {t('issuedInvoices.generateInvoice')}
              </Button>
            )}
            {canGeneratePaid && (
              <Button variant="tonal" icon="paid" disabled={busy} onClick={() => openStagePreview('paid')}>
                {t('issuedInvoices.generatePaid')}
              </Button>
            )}
            {!editing ? (
              <Button variant="outlined" icon="edit" disabled={busy} onClick={() => setEditing(true)}>
                {t('issuedInvoices.editInvoice')}
              </Button>
            ) : (
              <>
                <Button variant="text" disabled={busy} onClick={() => setEditing(false)}>
                  {t('common.cancel')}
                </Button>
                <Button variant="filled" icon="save" disabled={busy} onClick={() => void save()}>
                  {busy ? t('common.saving') : t('issuedInvoices.saveMetadata')}
                </Button>
              </>
            )}
          </div>
        ) : undefined
      }
    >
      <div className="invoice-detail-split">
        <div className="invoice-detail-preview">
          {hasRealFile ? (
            <DocumentViewer key={d.id} target={target} fillHeight />
          ) : (
            <div className="stack" style={{ gap: 12 }}>
              <Alert tone="error" icon="error">
                {t('issuedInvoices.missingFileError')}
              </Alert>
              {perms.isSuper && (
                <div>
                  <Button
                    variant="outlined"
                    icon="delete"
                    disabled={busy}
                    onClick={() => void deleteMissingFileRef()}
                  >
                    {t('issuedInvoices.deleteMissingRef')}
                  </Button>
                </div>
              )}
              {d.linkedMovementIds.length > 0 && (
                <div className="stack" style={{ gap: 8 }}>
                  <div className="small muted">{t('issuedInvoices.deleteMissingRefLinked')}</div>
                  <div className="stack" style={{ gap: 6 }}>
                    {(linkedMovements.length > 0
                      ? linkedMovements
                      : d.linkedMovementIds.map((id) => ({ id, data: null as LedgerMovementL2L3 | null }))
                    ).map(({ id, data: mov }) => (
                      <M3Card key={id} compact>
                        <div className="row" style={{ justifyContent: 'space-between', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                          {mov ? (
                            <button
                              type="button"
                              className="row"
                              style={{
                                gap: 8,
                                flex: 1,
                                minWidth: 0,
                                background: 'none',
                                border: 'none',
                                padding: 0,
                                cursor: 'pointer',
                                textAlign: 'left',
                                color: 'inherit',
                                alignItems: 'center',
                              }}
                              onClick={() => goToMovement(mov)}
                            >
                              <span className="small muted tabular" style={{ flexShrink: 0 }}>
                                {formatDate(mov.date, locale)}
                              </span>
                              <span className="small ellipsis" style={{ flex: 1, minWidth: 0 }}>
                                {mov.title || mov.description || id}
                              </span>
                              <span className="small tabular" style={{ flexShrink: 0 }}>
                                {money.format(mov.amountCents)}
                              </span>
                            </button>
                          ) : (
                            <span className="small muted tabular" style={{ flex: 1, minWidth: 0 }}>
                              {id}
                            </span>
                          )}
                          {mov && (
                            <div className="row" style={{ gap: 4, flexShrink: 0 }}>
                              <Button
                                type="button"
                                small
                                variant="text"
                                icon="open_in_new"
                                disabled={busy}
                                onClick={() => goToMovement(mov)}
                              >
                                {t('issuedInvoices.goToMovement')}
                              </Button>
                              {perms.isSuper && (
                                <Button
                                  type="button"
                                  small
                                  variant="outlined"
                                  icon="link_off"
                                  disabled={busy}
                                  onClick={() => void unlinkMovementRef(mov)}
                                >
                                  {t('issuedInvoices.unlinkMovement')}
                                </Button>
                              )}
                            </div>
                          )}
                        </div>
                      </M3Card>
                    ))}
                  </div>
                </div>
              )}
            </div>
          )}
        </div>

        <div className="invoice-detail-meta">
          <div>
            {group.invoiceNumber && (
              <div className="small muted tabular">{t('issuedInvoices.invoiceNumber')}: {group.invoiceNumber}</div>
            )}
            <div style={{ fontSize: '1.05rem', overflowWrap: 'anywhere' }}>{d.fileName}</div>
            {d.drivePath && <div className="muted small">{d.drivePath}</div>}
          </div>

          {group.docs.length > 1 && (
            <div className="stack" style={{ gap: 6 }}>
              <div className="xsmall muted" style={{ fontWeight: 600 }}>{t('issuedInvoices.versions')}</div>
              <div className="row" style={{ gap: 6, flexWrap: 'wrap' }}>
                {group.docs.map((e) => {
                  const ver = e.stage === 'draft' ? extractDraftVersion(e.doc.fileName) : 1;
                  const stageLabel =
                    e.stage === 'draft' && ver >= 2
                      ? `${t('issuedInvoices.stage.draft')} v${ver}`
                      : t(`issuedInvoices.stage.${e.stage}`);
                  const missingFile = isDocMissing(e.doc);
                  return (
                    <Button
                      key={e.doc.id}
                      small
                      icon={missingFile ? 'error' : undefined}
                      variant={e.doc.id === d.id ? 'filled' : 'outlined'}
                      onClick={() => setActiveDocId(e.doc.id)}
                    >
                      {stageLabel}
                    </Button>
                  );
                })}
              </div>
            </div>
          )}

        {missingData && canPreview(d) && (
          <div className="stack" style={{ gap: 8 }}>
            <div>
              <Button
                variant="tonal"
                icon="document_scanner"
                disabled={extracting}
                onClick={() => void extractNow()}
              >
                {extracting ? t('issuedInvoices.extracting') : t('issuedInvoices.extractButton')}
              </Button>
            </div>
            {extractDraft && (
              <M3Card compact>
                <div className="stack" style={{ gap: 10 }}>
                  <div className="row" style={{ justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 8 }}>
                    <span className="small strong">{t('issuedInvoices.reviewExtracted')}</span>
                    <div className="row" style={{ gap: 6 }}>
                      <Button
                        type="button"
                        variant="text"
                        small
                        onClick={() =>
                          setExtractDraft((prev) => {
                            if (!prev) return prev;
                            const next: Record<string, boolean> = {};
                            (Object.keys(prev.values) as (keyof typeof prev.values)[]).forEach((k) => {
                              next[k] = Boolean(prev.values[k]) && !prev.sameAsCurrent[k];
                            });
                            return { ...prev, selected: next };
                          })
                        }
                      >
                        {t('issuedInvoices.selectAll')}
                      </Button>
                      <Button
                        type="button"
                        variant="text"
                        small
                        onClick={() =>
                          setExtractDraft((prev) => {
                            if (!prev) return prev;
                            const next: Record<string, boolean> = {};
                            Object.keys(prev.values).forEach((k) => {
                              next[k] = false;
                            });
                            return { ...prev, selected: next };
                          })
                        }
                      >
                        {t('issuedInvoices.deselectAll')}
                      </Button>
                    </div>
                  </div>
                  {(
                    [
                      ['invoiceNumber', t('issuedInvoices.invoiceNumber'), 'text'],
                      ['amount', t('common.amount'), 'text'],
                      ['issueDate', t('issuedInvoices.issueDate'), 'date'],
                      ['printingDate', t('issuedInvoices.printingDate'), 'date'],
                      ['recipientName', t('issuedInvoices.recipient'), 'text'],
                      ['recipientAddress', t('issuedInvoices.address'), 'text'],
                      ['recipientCity', t('issuedInvoices.city'), 'text'],
                      ['taxId', t('issuedInvoices.taxId'), 'text'],
                      ['issuerName', t('issuedInvoices.issuer'), 'text'],
                      ['issuerTaxId', `${t('issuedInvoices.issuer')} (${t('issuedInvoices.taxId')})`, 'text'],
                      ['issuerAddress', `${t('issuedInvoices.issuer')} (${t('issuedInvoices.address')})`, 'text'],
                      ['concept', t('issuedInvoices.concept'), 'text'],
                      ['iban', 'IBAN', 'text'],
                    ] as const
                  )
                    .filter(([key]) => Boolean(extractDraft.values[key]))
                    .map(([key, label, inputType]) => {
                      const isSame = Boolean(extractDraft.sameAsCurrent[key]);
                      return (
                        <div key={key} className="row" style={{ gap: 8, alignItems: 'center', flexWrap: 'nowrap' }}>
                          <input
                            type="checkbox"
                            checked={Boolean(extractDraft.selected[key])}
                            disabled={isSame}
                            onChange={(e) =>
                              setExtractDraft((prev) =>
                                prev ? { ...prev, selected: { ...prev.selected, [key]: e.target.checked } } : prev,
                              )
                            }
                            aria-label={label}
                          />
                          <span className="small muted" style={{ width: 115, flexShrink: 0 }}>{label}</span>
                          <input
                            type={inputType}
                            value={extractDraft.values[key]}
                            style={{ flex: 1, minWidth: 0 }}
                            onChange={(e) =>
                              setExtractDraft((prev) =>
                                prev
                                  ? {
                                      ...prev,
                                      values: { ...prev.values, [key]: e.target.value },
                                      selected: { ...prev.selected, [key]: true },
                                      sameAsCurrent: { ...prev.sameAsCurrent, [key]: false },
                                    }
                                  : prev,
                              )
                            }
                          />
                          {isSame && (
                            <StatusChip tone="success" icon="check_circle">
                              {t('issuedInvoices.matchesCurrent')}
                            </StatusChip>
                          )}
                        </div>
                      );
                    })}
                  {extractDraft.values.contactId && (
                    <div className="row" style={{ gap: 8, alignItems: 'center', flexWrap: 'nowrap' }}>
                      <input
                        type="checkbox"
                        checked={Boolean(extractDraft.selected.contactId)}
                        onChange={(e) =>
                          setExtractDraft((prev) =>
                            prev ? { ...prev, selected: { ...prev.selected, contactId: e.target.checked } } : prev,
                          )
                        }
                        aria-label={t('contacts.singular')}
                      />
                      <span className="small muted" style={{ width: 115, flexShrink: 0 }}>{t('contacts.singular')}</span>
                      <select
                        value={extractDraft.values.contactId}
                        style={{ flex: 1, minWidth: 0 }}
                        onChange={(e) =>
                          setExtractDraft((prev) =>
                            prev
                              ? {
                                  ...prev,
                                  values: { ...prev.values, contactId: e.target.value },
                                  selected: { ...prev.selected, contactId: Boolean(e.target.value) },
                                }
                              : prev,
                          )
                        }
                      >
                        <option value="">{t('issuedInvoices.unassigned')}</option>
                        {contacts.map((c) => (
                          <option key={c.id} value={c.id}>
                            {contactDisplayName(c)}
                          </option>
                        ))}
                      </select>
                    </div>
                  )}
                  <div className="row" style={{ justifyContent: 'flex-end', gap: 8 }}>
                    <Button type="button" variant="text" small onClick={() => setExtractDraft(null)}>
                      {t('common.cancel')}
                    </Button>
                    <Button type="button" variant="filled" small icon="check" onClick={applyExtractDraft}>
                      {t('issuedInvoices.applySelected')}
                    </Button>
                  </div>
                </div>
              </M3Card>
            )}
            {extractMsg && <Alert tone={extractMsg.tone}>{extractMsg.text}</Alert>}
          </div>
        )}

        <div className="stack" style={{ gap: 10 }}>
          <M3Card compact>
            <div className="xsmall muted" style={{ fontWeight: 600, marginBottom: 6 }}>
              {t('issuedInvoices.groupInvoice')}
            </div>
            <dl className="kv">
              <dt>{t('issuedInvoices.invoiceNumber')}</dt>
              <dd className="tabular">{extracted.invoiceNumber || group.invoiceNumber || '—'}</dd>
              <dt>{t('issuedInvoices.issueDate')}</dt>
              <dd className="tabular">
                {(() => {
                  const dt = issueDate || extracted.issueDate || d.issueDate || d.documentDate || '';
                  return dt ? formatDate(dt, locale) : '—';
                })()}
              </dd>
              <dt>{t('issuedInvoices.printingDate')}</dt>
              <dd className="tabular">
                {(extracted.printingDate || created) ? formatDate(extracted.printingDate || created, locale) : '—'}
              </dd>
              {extracted.concept && (
                <>
                  <dt>{t('common.description')}</dt>
                  <dd>{extracted.concept}</dd>
                </>
              )}
              {extracted.iban && (
                <>
                  <dt>IBAN</dt>
                  <dd className="tabular">{formatIban(extracted.iban)}</dd>
                </>
              )}
            </dl>
          </M3Card>

          <M3Card compact>
            <div className="xsmall muted" style={{ fontWeight: 600, marginBottom: 6 }}>
              {t('issuedInvoices.groupClient')}
            </div>
            <dl className="kv">
              <dt>{t('issuedInvoices.recipient')}</dt>
              <dd>
                {editing ? (
                  <div className="row" style={{ gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
                    <select
                      value={contactId}
                      disabled={fieldsDisabled}
                      onChange={(e) => setContactId(e.target.value)}
                      style={{ flex: 1, minWidth: 160 }}
                    >
                      <option value="">{t('issuedInvoices.unassigned')}</option>
                      {filteredContacts.map((c) => (
                        <option key={c.id} value={c.id}>
                          {contactDisplayName(c)}
                        </option>
                      ))}
                    </select>
                    {linkedContact ? (
                      <ContactLink contact={linkedContact} avatarSize={18} />
                    ) : (
                      <Button variant="outlined" small icon="person_add" onClick={() => onCreateContact(d, extracted, communityId)}>
                        {t('issuedInvoices.createContact')}
                      </Button>
                    )}
                  </div>
                ) : linkedContact ? (
                  <ContactLink contact={linkedContact} avatarSize={18} />
                ) : canEdit ? (
                  <Button variant="outlined" small icon="person_add" onClick={() => onCreateContact(d, extracted, communityId)}>
                    {t('issuedInvoices.createContact')}
                  </Button>
                ) : (
                  '—'
                )}
              </dd>
              <dt>{t('common.name')}</dt>
              <dd>{extracted.recipientName || linkedContact?.name || '—'}</dd>
              <dt>{t('issuedInvoices.address')}</dt>
              <dd>{extracted.recipientAddress || linkedContact?.address || '—'}</dd>
              <dt>{t('issuedInvoices.city')}</dt>
              <dd>{extracted.recipientCity || linkedContact?.city || '—'}</dd>
              <dt>{t('issuedInvoices.taxId')}</dt>
              <dd className="tabular">{extracted.taxId || linkedContact?.taxId || '—'}</dd>
            </dl>
          </M3Card>

          <M3Card compact>
            <div className="xsmall muted" style={{ fontWeight: 600, marginBottom: 6 }}>
              {t('issuedInvoices.groupIssuer')}
            </div>
            <dl className="kv">
              <dt>{t('issuedInvoices.issuer')}</dt>
              <dd>{extracted.issuerName || billingConfig.data?.name || settings?.name || '—'}</dd>
              <dt>{t('issuedInvoices.taxId')}</dt>
              <dd className="tabular">{extracted.issuerTaxId || billingConfig.data?.taxId || '—'}</dd>
              <dt>{t('issuedInvoices.address')}</dt>
              <dd>
                {extracted.issuerAddress ||
                  [billingConfig.data?.address1, billingConfig.data?.address2].filter(Boolean).join(', ') ||
                  '—'}
              </dd>
            </dl>
          </M3Card>

          <M3Card compact>
            <div className="xsmall muted" style={{ fontWeight: 600, marginBottom: 8 }}>
              {t('issuedInvoices.groupManagement')}
            </div>
            <div className="form">
              <div className="form-grid">
                <Field label={t('common.amount')}>
                  <input
                    type="text"
                    className="tabular"
                    placeholder="0,00"
                    disabled={fieldsDisabled}
                    value={amount}
                    onChange={(e) => setAmount(e.target.value)}
                    onBlur={() => {
                      const raw = amount.trim();
                      if (!/[+\-*/()]/.test(raw)) return;
                      const result = parseAmountExpression(raw);
                      if (result !== null) setAmount(money.toInput(result));
                    }}
                  />
                </Field>
                <Field label={t('issuedInvoices.issueDate')}>
                  <input
                    type="date"
                    disabled={fieldsDisabled}
                    value={issueDate}
                    onChange={(e) => setIssueDate(e.target.value)}
                  />
                </Field>
              </div>
              <div className="form-grid">
                {intermediateEnabled && (
                  <Field label={labels.community}>
                    <select
                      value={communityId}
                      disabled={fieldsDisabled || !perms.isAdmin}
                      onChange={(e) => {
                        setCommunityId(e.target.value);
                        setCampaignId('');
                      }}
                    >
                      {communityOptions.map((c) => (
                        <option key={c.id} value={c.id}>
                          {c.name}
                        </option>
                      ))}
                    </select>
                  </Field>
                )}
                <Field label={labels.campaign}>
                  <select
                    value={campaignId}
                    disabled={fieldsDisabled || !perms.isAdmin}
                    onChange={(e) => setCampaignId(e.target.value)}
                  >
                    <option value="">{t('movements.campaignNone', { campaign: labels.campaignLower })}</option>
                    {campaignOptions.map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.name}
                      </option>
                    ))}
                  </select>
                </Field>
              </div>
              {saved && <Alert tone="success">{t('issuedInvoices.savedMetadata')}</Alert>}
              <ErrorText message={error} />
            </div>
          </M3Card>
        </div>
        </div>
      </div>
    </SideDrawer>
  );
}
