import { useMemo, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import {
  useAccessibleCampaigns,
  useAccessibleMovements,
  useBankTransactions,
  useCommunities,
  useVisibleCommunities,
} from '../../data';
import { useSession } from '../../session';
import { formatDate } from '../../lib/format';
import { EmptyState, ErrorText, Icon, Loading, M3Card, Stat } from '../../ui';
import { CampaignStatusChip } from '../ledger/chips';
import MovementTable from '../ledger/MovementTable';
import MovementDrawer from '../ledger/MovementDrawer';
import MovementFormModal from '../ledger/MovementFormModal';
import type { LedgerMovementL2L3 } from '../../types';
import { signedCents, totals } from '../ledger/service';
import MyReimbursementsWidget from '../payers/MyReimbursementsWidget';

export default function Dashboard() {
  const { t } = useTranslation();
  const { profile, perms, labels, money, locale, intermediateEnabled } = useSession();
  const navigate = useNavigate();
  const movements = useAccessibleMovements();
  const campaigns = useAccessibleCampaigns();
  const visible = useVisibleCommunities();
  const communities = useCommunities();
  const bank = useBankTransactions(perms.canSeeBank);
  const [openId, setOpenId] = useState<string | null>(null);
  const [editing, setEditing] = useState<LedgerMovementL2L3 | null>(null);

  const campaignsMap = useMemo(() => new Map(campaigns.data.map((c) => [c.id, c])), [campaigns.data]);
  const communitiesMap = useMemo(() => new Map(communities.data.map((c) => [c.id, c])), [communities.data]);
  const byCommunity = useMemo(() => {
    const m = new Map<string, number>();
    movements.data.forEach((x) => m.set(x.communityId, (m.get(x.communityId) ?? 0) + signedCents(x)));
    return m;
  }, [movements.data]);

  if (movements.loading || campaigns.loading) return <Loading />;

  const ledger = totals(movements.data);
  const bankBalance = bank.data.reduce((s, b) => s + b.amountCents, 0);
  const unreconciled = bank.data.filter((b) => b.reconciliationStatus !== 'reconciled').length;
  const active = campaigns.data.filter((c) => c.status === 'active');
  const opened = movements.data.find((m) => m.id === openId) ?? null;

  return (
    <div className="page">
      <div className="page-header">
        <div>
          <h1>{t('dashboard.greeting', { name: profile?.displayName.split(' ')[0] ?? '' })}</h1>
        </div>
      </div>
      <ErrorText message={movements.error ?? campaigns.error} />

      <div className="stats">
        {perms.canSeeBank && (
          <Stat
            label={t('dashboard.bankBalance')}
            value={money.format(bankBalance)}
            icon="account_balance"
            tone={bankBalance < 0 ? 'neg' : undefined}
            sub={
              <Link to="/bank">
                {t('dashboard.bankBalanceHint')} · {t('dashboard.unreconciled')}: {unreconciled}
              </Link>
            }
          />
        )}
        <Stat
          label={t('dashboard.ledgerBalance')}
          value={money.format(ledger.balance)}
          tone={ledger.balance < 0 ? 'neg' : undefined}
          icon="account_balance_wallet"
          sub={t('dashboard.ledgerBalanceHint')}
        />
        <Stat label={t('flow.incomes')} value={money.format(ledger.income)} tone="pos" icon="south_west" />
        <Stat label={t('flow.expenses')} value={money.format(ledger.expense)} tone="neg" icon="north_east" />
      </div>

      <MyReimbursementsWidget movements={movements.data} onOpen={(m) => setOpenId(m.id)} />

      {intermediateEnabled && visible.data.length > 0 && (
        <section className="section">
          <div className="section-head">
            <h2>{t('dashboard.byCommunity', { community: labels.communityLower })}</h2>
          </div>
          <div className="grid-cards">
            {visible.data.map((c) => {
              const bal = byCommunity.get(c.id) ?? 0;
              return (
                <M3Card key={c.id} compact onClick={() => navigate(`/communities/${c.id}`)}>
                  <div className="card-title">{c.name}</div>
                  <div className={`stat-value ${bal < 0 ? 'neg' : ''}`}>{money.format(bal)}</div>
                </M3Card>
              );
            })}
          </div>
        </section>
      )}

      <section className="section">
        <div className="section-head">
          <h2>{t('dashboard.activeCampaigns', { campaigns: labels.campaigns })}</h2>
          <Link to="/campaigns" className="small">
            {labels.campaigns} <Icon name="arrow_forward" />
          </Link>
        </div>
        {active.length === 0 ? (
          <M3Card>
            <EmptyState title={t('dashboard.noActiveCampaigns', { campaigns: labels.campaignsLower })} icon="event" />
          </M3Card>
        ) : (
          <div className="grid-cards">
            {active.map((c) => (
              <M3Card key={c.id} compact onClick={() => navigate(`/campaigns/${c.id}`)}>
                <div className="row" style={{ justifyContent: 'space-between' }}>
                  <span className="card-title ellipsis">{c.name}</span>
                  <CampaignStatusChip status={c.status} />
                </div>
                <div className="muted xsmall">
                  {intermediateEnabled && `${communitiesMap.get(c.communityId)?.name ?? ''} · `}
                  {formatDate(c.startDate, locale)} – {formatDate(c.endDate, locale)}
                </div>
              </M3Card>
            ))}
          </div>
        )}
      </section>

      <section className="section">
        <MovementTable
          title={t('dashboard.recent')}
          movements={movements.data}
          campaigns={campaignsMap}
          communities={communitiesMap}
          limit={8}
          onOpen={(m) => setOpenId(m.id)}
        />
      </section>

      <MovementDrawer
        movement={opened}
        campaigns={campaignsMap}
        communities={communitiesMap}
        onClose={() => setOpenId(null)}
        onEdit={(m) => setEditing(m)}
      />
      <MovementFormModal
        open={!!editing}
        editing={editing}
        communities={communities.data}
        campaigns={campaigns.data}
        onClose={() => setEditing(null)}
      />
    </div>
  );
}
