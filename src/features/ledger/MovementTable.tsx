import { useMemo, useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { useSession } from '../../session';
import { byDateDesc, formatDate } from '../../lib/format';
import { Avatar, EmptyState, FilterChip, FilterChips } from '../../ui';
import type { Campaign, Community, LedgerMovementL2L3 } from '../../types';
import { ReconciliationChip, ReimbursementChip } from './chips';
import { movementReconciliation, signedCents } from './service';
import { usePeople } from './people';

type LevelFilter = 'all' | '2' | '3';
type TypeFilter = 'all' | 'income' | 'expense';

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
  const [level, setLevel] = useState<LevelFilter>('all');
  const [type, setType] = useState<TypeFilter>('all');
  const [pending, setPending] = useState(false);

  const rows = useMemo(() => {
    const list = movements
      .filter((m) => level === 'all' || String(m.level) === level)
      .filter((m) => type === 'all' || m.type === type)
      .filter((m) => !pending || ['pending_receipt', 'pending_review', 'approved'].includes(m.reimbursementStatus))
      .sort(byDateDesc);
    return limit ? list.slice(0, limit) : list;
  }, [movements, level, type, pending, limit]);

  const showFilters = !limit;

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
              </>
            )}
          </div>
          {actions && <div className="row">{actions}</div>}
        </div>
      )}
      {rows.length === 0 ? (
        movements.length === 0 ? (
          <EmptyState title={t('movements.emptyTitle')} text={t('movements.emptyText')} action={emptyAction} icon="receipt_long" />
        ) : (
          <EmptyState title={t('movements.noMatches')} icon="filter_alt_off" />
        )
      ) : (
        <div className="table-scroll">
          <table>
            <thead>
              <tr>
                <th>{t('common.date')}</th>
                <th>{t('movements.description')}</th>
                {showScope && <th>{t('movements.scope')}</th>}
                <th>{t('movements.payer')}</th>
                <th>{t('common.status')}</th>
                <th className="num">{t('common.amount')}</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((m) => {
                const payer = people.payer(m);
                const campaign = m.campaignId ? campaigns.get(m.campaignId) : undefined;
                const community = communities?.get(m.communityId);
                return (
                  <tr key={m.id} className="clickable" onClick={() => onOpen(m)}>
                    <td className="tabular" style={{ whiteSpace: 'nowrap' }}>
                      {formatDate(m.date, locale)}
                    </td>
                    <td style={{ maxWidth: 320 }}>
                      <div className="ellipsis">{m.description}</div>
                      <div className="muted xsmall ellipsis">{m.category}</div>
                    </td>
                    {showScope && (
                      <td style={{ maxWidth: 220 }}>
                        <div className="ellipsis">
                          {campaign ? campaign.name : community && !community.isDefault ? community.name : t('movements.level2')}
                        </div>
                        <div className="muted xsmall">{t('common.level', { level: m.level })}</div>
                      </td>
                    )}
                    <td>
                      {payer ? (
                        <span className="row" style={{ flexWrap: 'nowrap', gap: 8 }}>
                          <Avatar name={payer.name || '?'} photoURL={payer.photoURL} size="sm" />
                          <span className="ellipsis" style={{ maxWidth: 140 }}>
                            {payer.name || (payer.kind === 'external_person' ? t('movements.externalPerson') : t('common.unknown'))}
                          </span>
                        </span>
                      ) : (
                        <span className="muted small">{t('movements.associationShort')}</span>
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
      )}
    </div>
  );
}
