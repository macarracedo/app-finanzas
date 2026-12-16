import { useMemo, useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { col } from '../../data';
import { useCollection } from '../../lib/hooks';
import { useSession } from '../../session';
import { byDateDesc, formatDate } from '../../lib/format';
import { Avatar, Button, EmptyState, FilterChip, FilterChips, Icon } from '../../ui';
import type { Campaign, Community, ContactEntry, LedgerMovementL2L3, ReimbursementStatus } from '../../types';
import { ReconciliationChip, ReimbursementChip } from './chips';
import { movementReconciliation, signedCents } from './service';
import { usePeople } from './people';

type LevelFilter = 'all' | '2' | '3';
type TypeFilter = 'all' | 'income' | 'expense';
type SortKey = 'date' | 'description' | 'scope' | 'payer' | 'amount';

interface Filters {
  search: string;
  from: string;
  to: string;
  /** '' any | 'association' | 'user:<id>' | 'external_person:<id>' */
  payer: string;
  /** '' any | 'l2:<communityId>' | 'l3:<campaignId>' */
  scope: string;
  category: string;
  status: '' | ReimbursementStatus;
  reconciliation: '' | 'unreconciled' | 'partial' | 'reconciled';
  createdBy: string;
  min: string;
  max: string;
}

const EMPTY: Filters = {
  search: '',
  from: '',
  to: '',
  payer: '',
  scope: '',
  category: '',
  status: '',
  reconciliation: '',
  createdBy: '',
  min: '',
  max: '',
};

const STATUSES: ReimbursementStatus[] = ['not_applicable', 'pending_receipt', 'pending_review', 'approved', 'reimbursed'];

interface Props {
  movements: LedgerMovementL2L3[];
  campaigns: Map<string, Campaign>;
  communities?: Map<string, Community>;
  onOpen: (m: LedgerMovementL2L3) => void;
  showLevelFilter?: boolean;
  showScope?: boolean;
  actions?: ReactNode;
  limit?: number;
  emptyAction?: ReactNode;
  title?: ReactNode;
}

const fold = (s: string) => s.toLocaleLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '');

export default function MovementTable({
  movements,
  campaigns,
  communities,
  onOpen,
  showLevelFilter,
  showScope = true,
  actions,
  limit,
  emptyAction,
  title,
}: Props) {
  const { t } = useTranslation();
  const { money, locale, labels, perms } = useSession();
  const people = usePeople();
  const contacts = useCollection<ContactEntry>(() => col.contacts(), []);
  const contactsById = useMemo(() => new Map(contacts.data.map((c) => [c.id, c])), [contacts.data]);
  const [level, setLevel] = useState<LevelFilter>('all');
  const [type, setType] = useState<TypeFilter>('all');
  const [pending, setPending] = useState(false);
  const [open, setOpen] = useState(false);
  const [f, setF] = useState<Filters>(EMPTY);
  const [sort, setSort] = useState<{ key: SortKey; dir: 1 | -1 }>({ key: 'date', dir: -1 });
  const set = (patch: Partial<Filters>) => setF({ ...f, ...patch });

  const payerKey = (m: LedgerMovementL2L3) =>
    m.payerType === 'association_direct' || !m.payerId ? 'association' : `${m.payerType}:${m.payerId}`;
  const payerName = (m: LedgerMovementL2L3) => {
    const p = people.payer(m);
    if (!p) return t('movements.associationShort');
    return p.name || (p.kind === 'external_person' ? t('movements.externalPerson') : t('common.unknown'));
  };
  const scopeKey = (m: LedgerMovementL2L3) => (m.campaignId ? `l3:${m.campaignId}` : `l2:${m.communityId}`);
  const scopeName = (m: LedgerMovementL2L3) => {
    const campaign = m.campaignId ? campaigns.get(m.campaignId) : undefined;
    const community = communities?.get(m.communityId);
    return campaign ? campaign.name : community && !community.isDefault ? community.name : t('movements.level2');
  };

  // Options come from the movements in the table, so every choice matches something.
  const options = useMemo(() => {
    const payers = new Map<string, string>();
    const scopes = new Map<string, string>();
    const categories = new Set<string>();
    const creators = new Map<string, string>();
    for (const m of movements) {
      payers.set(payerKey(m), payerName(m));
      scopes.set(scopeKey(m), scopeName(m));
      categories.add(m.category);
      creators.set(m.createdBy, people.userName(m.createdBy) || t('common.unknown'));
    }
    const sorted = (m: Map<string, string>) => Array.from(m.entries()).sort((a, b) => a[1].localeCompare(b[1]));
    return {
      payers: sorted(payers),
      scopes: sorted(scopes),
      categories: Array.from(categories).sort((a, b) => a.localeCompare(b)),
      creators: sorted(creators),
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [movements, people, campaigns, communities]);

  const active = (Object.keys(EMPTY) as (keyof Filters)[]).filter((k) => f[k] !== '').length;
  const min = f.min ? money.parse(f.min) : null;
  const max = f.max ? money.parse(f.max) : null;

  const rows = useMemo(() => {
    const words = fold(f.search).split(/\s+/).filter(Boolean);
    const list = movements
      .filter((m) => level === 'all' || String(m.level) === level)
      .filter((m) => type === 'all' || m.type === type)
      .filter((m) => !pending || ['pending_receipt', 'pending_review', 'approved'].includes(m.reimbursementStatus))
      .filter((m) => {
        if (words.length && !words.every((w) => fold(`${m.title ?? ''} ${m.description} ${m.category}`).includes(w))) return false;
        if (f.from && m.date < f.from) return false;
        if (f.to && m.date > f.to) return false;
        if (f.payer && payerKey(m) !== f.payer) return false;
        if (f.scope && scopeKey(m) !== f.scope) return false;
        if (f.category && m.category !== f.category) return false;
        if (f.status && m.reimbursementStatus !== f.status) return false;
        if (f.reconciliation && movementReconciliation(m) !== f.reconciliation) return false;
        if (f.createdBy && m.createdBy !== f.createdBy) return false;
        if (min !== null && m.amountCents < min) return false;
        if (max !== null && m.amountCents > max) return false;
        return true;
      });
    const cmp: Record<SortKey, (a: LedgerMovementL2L3, b: LedgerMovementL2L3) => number> = {
      date: (a, b) => -byDateDesc(a, b),
      description: (a, b) => (a.title || a.description).localeCompare(b.title || b.description),
      scope: (a, b) => scopeName(a).localeCompare(scopeName(b)),
      payer: (a, b) => payerName(a).localeCompare(payerName(b)),
      amount: (a, b) => signedCents(a) - signedCents(b),
    };
    list.sort((a, b) => cmp[sort.key](a, b) * sort.dir || byDateDesc(a, b));
    return limit ? list.slice(0, limit) : list;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [movements, level, type, pending, f, sort, limit, min, max, people, campaigns, communities]);

  const showFilters = !limit;
  const sortBy = (key: SortKey) =>
    setSort(sort.key === key ? { key, dir: sort.dir === 1 ? -1 : 1 } : { key, dir: key === 'date' || key === 'amount' ? -1 : 1 });
  const Th = ({ k, children, className }: { k: SortKey; children: ReactNode; className?: string }) =>
    showFilters ? (
      <th className={className} aria-sort={sort.key === k ? (sort.dir === 1 ? 'ascending' : 'descending') : undefined}>
        <button type="button" className="sort-button" onClick={() => sortBy(k)}>
          {children}
          {sort.key === k && <Icon name={sort.dir === 1 ? 'arrow_upward' : 'arrow_downward'} />}
        </button>
      </th>
    ) : (
      <th className={className}>{children}</th>
    );

  return (
    <div className="table-card">
      {(title || actions || showFilters) && (
        <div className="table-toolbar">
          <div className="filter-chips">
            {title && <h2 style={{ marginRight: 8 }}>{title}</h2>}
            {showFilters && showLevelFilter && (
              <>
                <FilterChips
                  value={level}
                  onChange={setLevel}
                  options={[
                    { value: 'all', label: t('movements.filterAll') },
                    { value: '2', label: t('movements.filterL2', { community: labels.community }) },
                    { value: '3', label: t('movements.filterL3', { campaign: labels.campaign }) },
                  ]}
                />
                <span className="filter-sep" />
              </>
            )}
            {showFilters && (
              <>
                <FilterChip selected={type === 'income'} onClick={() => setType(type === 'income' ? 'all' : 'income')}>
                  {t('flow.incomes')}
                </FilterChip>
                <FilterChip selected={type === 'expense'} onClick={() => setType(type === 'expense' ? 'all' : 'expense')}>
                  {t('flow.expenses')}
                </FilterChip>
                <FilterChip selected={pending} onClick={() => setPending(!pending)} icon="pending_actions">
                  {t('movements.filterPending')}
                </FilterChip>
                <FilterChip selected={open || active > 0} onClick={() => setOpen(!open)} icon="filter_list">
                  {active > 0 ? t('movements.filtersCount', { count: active }) : t('movements.filters')}
                </FilterChip>
              </>
            )}
          </div>
          {actions && <div className="row">{actions}</div>}
        </div>
      )}
      {showFilters && open && (
        <div className="filter-panel">
          <input
            type="search"
            value={f.search}
            placeholder={t('movements.search')}
            onChange={(e) => set({ search: e.target.value })}
            className="wide"
          />
          <label>
            <span>{t('movements.dateFrom')}</span>
            <input type="date" value={f.from} onChange={(e) => set({ from: e.target.value })} />
          </label>
          <label>
            <span>{t('movements.dateTo')}</span>
            <input type="date" value={f.to} onChange={(e) => set({ to: e.target.value })} />
          </label>
          <label>
            <span>{t('movements.payer')}</span>
            <select value={f.payer} onChange={(e) => set({ payer: e.target.value })}>
              <option value="">{t('movements.anyPayer')}</option>
              {options.payers.map(([k, name]) => (
                <option key={k} value={k}>
                  {name}
                </option>
              ))}
            </select>
          </label>
          {showScope && (
            <label>
              <span>{t('movements.scope')}</span>
              <select value={f.scope} onChange={(e) => set({ scope: e.target.value })}>
                <option value="">{t('movements.anyScope')}</option>
                {options.scopes.map(([k, name]) => (
                  <option key={k} value={k}>
                    {name}
                  </option>
                ))}
              </select>
            </label>
          )}
          <label>
            <span>{t('common.category')}</span>
            <select value={f.category} onChange={(e) => set({ category: e.target.value })}>
              <option value="">{t('movements.anyCategory')}</option>
              {options.categories.map((c) => (
                <option key={c} value={c}>
                  {c}
                </option>
              ))}
            </select>
          </label>
          <label>
            <span>{t('common.status')}</span>
            <select value={f.status} onChange={(e) => set({ status: e.target.value as Filters['status'] })}>
              <option value="">{t('movements.anyStatus')}</option>
              {STATUSES.map((s) => (
                <option key={s} value={s}>
                  {t(`reimbursement.${s}`)}
                </option>
              ))}
            </select>
          </label>
          {perms.canSeeBank && (
            <label>
              <span>{t('movements.reconciliationFilter')}</span>
              <select
                value={f.reconciliation}
                onChange={(e) => set({ reconciliation: e.target.value as Filters['reconciliation'] })}
              >
                <option value="">{t('movements.anyStatus')}</option>
                {(['unreconciled', 'partial', 'reconciled'] as const).map((s) => (
                  <option key={s} value={s}>
                    {t(`reconciliation.${s}`)}
                  </option>
                ))}
              </select>
            </label>
          )}
          <label>
            <span>{t('movements.createdBy')}</span>
            <select value={f.createdBy} onChange={(e) => set({ createdBy: e.target.value })}>
              <option value="">{t('movements.anyCreator')}</option>
              {options.creators.map(([k, name]) => (
                <option key={k} value={k}>
                  {name}
                </option>
              ))}
            </select>
          </label>
          <label>
            <span>{t('movements.amountMin')}</span>
            <input inputMode="decimal" value={f.min} onChange={(e) => set({ min: e.target.value })} className="tabular" />
          </label>
          <label>
            <span>{t('movements.amountMax')}</span>
            <input inputMode="decimal" value={f.max} onChange={(e) => set({ max: e.target.value })} className="tabular" />
          </label>
          <label>
            <span>{t('movements.sortBy')}</span>
            <div className="row" style={{ gap: 6, flexWrap: 'nowrap' }}>
              <select
                value={sort.key}
                onChange={(e) => setSort((s) => ({ ...s, key: e.target.value as SortKey }))}
                style={{ flex: 1, minWidth: 0 }}
              >
                <option value="date">{t('common.date')}</option>
                <option value="description">{t('bank.concept')}</option>
                {showScope && <option value="scope">{t('movements.scope')}</option>}
                <option value="payer">{t('movements.payer')}</option>
                <option value="amount">{t('common.amount')}</option>
              </select>
              <Button
                type="button"
                variant="outlined"
                small
                icon={sort.dir === 1 ? 'arrow_upward' : 'arrow_downward'}
                onClick={() => setSort((s) => ({ ...s, dir: s.dir === 1 ? -1 : 1 }))}
                title={sort.dir === 1 ? t('movements.sortAsc') : t('movements.sortDesc')}
              />
            </div>
          </label>
          <div className="filter-panel-foot">
            <span className="muted small">{t('movements.showing', { shown: rows.length, total: movements.length })}</span>
            {active > 0 && (
              <Button variant="text" small icon="filter_alt_off" onClick={() => setF(EMPTY)}>
                {t('movements.clearFilters')}
              </Button>
            )}
          </div>
        </div>
      )}
      {rows.length === 0 ? (
        movements.length === 0 ? (
          <EmptyState title={t('movements.emptyTitle')} text={t('movements.emptyText')} action={emptyAction} icon="receipt_long" />
        ) : (
          <EmptyState title={t('movements.noMatches')} icon="filter_alt_off" />
        )
      ) : (
        <>
          <div className="table-scroll desktop-table">
            <table>
              <thead>
                <tr>
                  <Th k="date">{t('common.date')}</Th>
                  <Th k="description">{t('bank.concept')}</Th>
                  {showScope && <Th k="scope">{t('movements.scope')}</Th>}
                  <Th k="payer">{t('movements.payer')}</Th>
                  <th>{t('common.status')}</th>
                  <Th k="amount" className="num">
                    {t('common.amount')}
                  </Th>
                </tr>
              </thead>
              <tbody>
                {rows.map((m) => {
                  const payer = people.payer(m);
                  return (
                    <tr key={m.id} className="clickable" onClick={() => onOpen(m)}>
                      <td className="tabular" style={{ whiteSpace: 'nowrap' }}>
                        {formatDate(m.date, locale)}
                      </td>
                      <td style={{ maxWidth: 320 }}>
                        <div className="ellipsis">{m.title || m.description}</div>
                        <div className="muted xsmall ellipsis">{m.category}</div>
                      </td>
                      {showScope && (
                        <td style={{ maxWidth: 220 }}>
                          <div className="ellipsis">{scopeName(m)}</div>
                          <div className="muted xsmall">{t('common.level', { level: m.level })}</div>
                        </td>
                      )}
                      <td>
                        {payer ? (
                          <span className="row" style={{ flexWrap: 'nowrap', gap: 8 }}>
                            <Avatar name={payer.name || '?'} photoURL={payer.photoURL} size="sm" />
                            <span className="ellipsis" style={{ maxWidth: 140 }}>
                              {payerName(m)}
                            </span>
                          </span>
                        ) : (
                          <div>
                            <span className="muted small">{t('movements.associationShort')}</span>
                            {(m.contactId || m.iban) && (() => {
                              const c = m.contactId ? contactsById.get(m.contactId) : undefined;
                              return (
                                <div className="row muted xsmall" style={{ gap: 4, alignItems: 'center', maxWidth: 180 }}>
                                  {c?.photoUrl && (
                                    <img
                                      src={c.photoUrl}
                                      alt=""
                                      style={{ width: 14, height: 14, borderRadius: '50%', objectFit: 'cover', flexShrink: 0 }}
                                    />
                                  )}
                                  <span className="ellipsis">{c?.name || m.iban}</span>
                                </div>
                              );
                            })()}
                          </div>
                        )}
                      </td>
                      <td>
                        <div className="row" style={{ gap: 4 }}>
                          {m.reimbursementStatus !== 'not_applicable' && <ReimbursementChip status={m.reimbursementStatus} />}
                          {perms.canSeeBank && <ReconciliationChip status={movementReconciliation(m)} />}
                        </div>
                      </td>
                      <td className={`num ${m.type === 'income' ? 'pos' : 'neg'}`}>{money.formatSigned(signedCents(m))}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          <div className="mobile-list">
            {rows.map((m) => {
              const payer = people.payer(m);
              const contact = !payer && m.contactId ? contactsById.get(m.contactId) : undefined;
              return (
                <button key={m.id} type="button" className="mobile-list-item" onClick={() => onOpen(m)}>
                  <div className="mobile-list-row">
                    <div style={{ minWidth: 0, flex: 1 }}>
                      <div className="ellipsis" style={{ fontWeight: 600 }}>
                        {m.title || m.description}
                      </div>
                      <div className="muted xsmall ellipsis">
                        {[m.category, showScope ? scopeName(m) : ''].filter(Boolean).join(' · ')}
                      </div>
                    </div>
                    <div style={{ textAlign: 'right', flexShrink: 0 }}>
                      <div className={`tabular ${m.type === 'income' ? 'pos' : 'neg'}`} style={{ fontWeight: 600 }}>
                        {money.formatSigned(signedCents(m))}
                      </div>
                      <div className="muted xsmall tabular">{formatDate(m.date, locale)}</div>
                    </div>
                  </div>
                  <div className="mobile-list-row" style={{ alignItems: 'center' }}>
                    <div className="row small muted" style={{ gap: 6, minWidth: 0, flex: 1 }}>
                      {payer ? (
                        <>
                          <Avatar name={payer.name || '?'} photoURL={payer.photoURL} size="sm" />
                          <span className="ellipsis">{payerName(m)}</span>
                        </>
                      ) : (
                        <>
                          {contact?.photoUrl && (
                            <img
                              src={contact.photoUrl}
                              alt=""
                              style={{ width: 16, height: 16, borderRadius: '50%', objectFit: 'cover', flexShrink: 0 }}
                            />
                          )}
                          <span className="ellipsis">
                            {contact?.name || m.iban || t('movements.associationShort')}
                          </span>
                        </>
                      )}
                    </div>
                    <div className="row" style={{ gap: 4, flexShrink: 0 }}>
                      {m.reimbursementStatus !== 'not_applicable' && <ReimbursementChip status={m.reimbursementStatus} />}
                      {perms.canSeeBank && <ReconciliationChip status={movementReconciliation(m)} />}
                    </div>
                  </div>
                </button>
              );
            })}
          </div>
        </>
      )}
    </div>
  );
}
