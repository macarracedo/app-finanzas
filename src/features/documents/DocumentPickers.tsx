// Pickers shared by "Add receipt" (existing movement) and the new-movement form:
// the list of already registered documents (Drive catalog included) and the
// list of selected documents waiting to be linked.
import { useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { query, where, type Query } from 'firebase/firestore';
import { col } from '../../data';
import { useQueries, type ListState } from '../../lib/hooks';
import { useSession } from '../../session';
import { formatDate } from '../../lib/format';
import { EmptyState, FilterChips, Icon, IconButton, Loading, StatusChip } from '../../ui';
import type { DocumentDirection, FinancialDocument, FlowType } from '../../types';
import { canPreview } from './DocumentViewer';
import { mimeIcon } from '../drive/DriveBrowser';
import type { PickedDriveFile } from '../drive/service';

export function DirectionChip({ direction }: { direction: DocumentDirection }) {
  const { t } = useTranslation();
  return (
    <StatusChip tone={direction === 'issued' ? 'success' : 'primary'} icon={direction === 'issued' ? 'outbox' : 'move_to_inbox'}>
      {t(`documents.direction.${direction}`)}
    </StatusChip>
  );
}

/** Documents the user can already read, to reuse them (N:M). */
export function useReusableDocuments(enabled: boolean): ListState<FinancialDocument> {
  const { perms } = useSession();
  const all = perms.readsAllMovements;
  const has = (list: string[] | undefined) => (list ?? []).includes('movements.read');
  const communityIds = all ? [] : perms.communityIds.filter((id) => has(perms.grants.communities[id]));
  const campaignIds = all ? [] : perms.campaignIds.filter((id) => has(perms.grants.campaigns[id]));
  const key = `${enabled}|${all}|${perms.uid}|${communityIds.join(',')}|${campaignIds.join(',')}`;
  return useQueries<FinancialDocument>(() => {
    if (!enabled) return [];
    if (all) return [col.documents()];
    const qs: Query[] = communityIds.map((cid) => query(col.documents(), where('scopeCommunityId', '==', cid)));
    campaignIds.forEach((id) => qs.push(query(col.documents(), where('scopeCampaignId', '==', id))));
    qs.push(query(col.documents(), where('uploadedBy', '==', perms.uid)));
    return qs;
  }, [key]);
}

const DAY = 86_400_000;
const daysBetween = (a: string, b: string) => Math.abs(Date.parse(a) - Date.parse(b)) / DAY;
const fold = (s: string, locale: string) =>
  s.toLocaleLowerCase(locale).normalize('NFD').replace(/[̀-ͯ]/g, '');

type Filter = 'suggested' | 'unlinked' | 'all';

export function expectedDirection(type: FlowType): DocumentDirection {
  return type === 'income' ? 'issued' : 'received';
}

/**
 * Registered documents with search and suggestions: unlinked documents of the
 * expected kind dated close to the movement come first.
 */
export function CatalogList({
  docs,
  date,
  type,
  excludeIds,
  selected,
  onToggle,
  onPreview,
}: {
  docs: ListState<FinancialDocument>;
  date: string;
  type: FlowType;
  excludeIds: string[];
  selected: Set<string>;
  onToggle: (d: FinancialDocument) => void;
  onPreview: (d: FinancialDocument) => void;
}) {
  const { t } = useTranslation();
  const { locale } = useSession();
  const [search, setSearch] = useState('');
  const [filter, setFilter] = useState<Filter>('suggested');

  const options = useMemo(() => {
    const words = fold(search, locale).split(/\s+/).filter(Boolean);
    const expected = expectedDirection(type);
    const distance = (d: FinancialDocument) =>
      d.documentDate && date ? daysBetween(d.documentDate, date) : Number.POSITIVE_INFINITY;
    const list = docs.data
      .filter((d) => !excludeIds.includes(d.id))
      .filter((d) => {
        const hay = fold(`${d.fileName} ${d.drivePath ?? ''}`, locale);
        return words.every((w) => hay.includes(w));
      })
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
  }, [docs.data, excludeIds, date, type, search, filter, locale]);

  return (
    <div className="stack" style={{ gap: 8 }}>
      <input
        type="search"
        value={search}
        placeholder={t('documents.searchExisting')}
        onChange={(e) => setSearch(e.target.value)}
      />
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
      {docs.loading ? (
        <Loading />
      ) : options.rows.length === 0 ? (
        <EmptyState
          title={filter === 'suggested' && !search.trim() ? t('documents.noSuggestions') : t('documents.noExisting')}
          icon="library_books"
        />
      ) : (
        <ul className="list catalog-list">
          {options.rows.map((d) => (
            <li key={d.id} className={selected.has(d.id) ? 'selected' : undefined}>
              <input id={`doc-${d.id}`} type="checkbox" checked={selected.has(d.id)} onChange={() => onToggle(d)} />
              <Icon name={mimeIcon(d.mimeType)} />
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
              <IconButton
                icon={canPreview(d) ? 'visibility' : 'open_in_new'}
                label={canPreview(d) ? t('documents.preview') : t('common.open')}
                onClick={() => (canPreview(d) ? onPreview(d) : window.open(d.fileUrl, '_blank', 'noopener,noreferrer'))}
              />
              <DirectionChip direction={d.direction} />
            </li>
          ))}
        </ul>
      )}
      {options.total > options.rows.length && (
        <div className="muted xsmall">{t('documents.refineSearch', { count: options.total })}</div>
      )}
    </div>
  );
}

/** Selected documents (registered or picked in Drive) waiting to be linked. */
export function PendingDocuments({
  existing,
  drive,
  registeredDriveIds,
  previewId,
  onPreviewExisting,
  onPreviewDrive,
  onRemoveExisting,
  onRemoveDrive,
  onDriveDirection,
}: {
  existing: FinancialDocument[];
  drive: PickedDriveFile[];
  registeredDriveIds?: Set<string>;
  previewId?: string | null;
  onPreviewExisting: (d: FinancialDocument) => void;
  onPreviewDrive: (f: PickedDriveFile) => void;
  onRemoveExisting: (d: FinancialDocument) => void;
  onRemoveDrive: (f: PickedDriveFile) => void;
  onDriveDirection: (f: PickedDriveFile, direction: DocumentDirection) => void;
}) {
  const { t } = useTranslation();
  if (existing.length === 0 && drive.length === 0) return null;
  return (
    <ul className="list pending-docs">
      {existing.map((d) => (
        <li key={d.id} className={previewId === d.driveFileId ? 'selected' : undefined}>
          <Icon name={mimeIcon(d.mimeType)} />
          <span className="grow ellipsis">{d.fileName}</span>
          <DirectionChip direction={d.direction} />
          {canPreview(d) && <IconButton icon="visibility" label={t('documents.preview')} onClick={() => onPreviewExisting(d)} />}
          <IconButton icon="close" label={t('common.remove')} onClick={() => onRemoveExisting(d)} />
        </li>
      ))}
      {drive.map((f) => (
        <li key={f.id} className={previewId === f.id ? 'selected' : undefined}>
          <Icon name={mimeIcon(f.mimeType)} />
          <span className="grow">
            <span className="ellipsis" style={{ display: 'block' }}>
              {f.name}
            </span>
            {f.folderPath && <span className="muted xsmall">{f.folderPath.join('/')}</span>}
          </span>
          {registeredDriveIds?.has(f.id) && <StatusChip tone="success">{t('drive.registered')}</StatusChip>}
          <select
            value={f.direction}
            aria-label={t('documents.directionLabel')}
            onChange={(e) => onDriveDirection(f, e.target.value as DocumentDirection)}
          >
            <option value="received">{t('documents.direction.received')}</option>
            <option value="issued">{t('documents.direction.issued')}</option>
          </select>
          <IconButton icon="visibility" label={t('documents.preview')} onClick={() => onPreviewDrive(f)} />
          <IconButton icon="close" label={t('common.remove')} onClick={() => onRemoveDrive(f)} />
        </li>
      ))}
    </ul>
  );
}
