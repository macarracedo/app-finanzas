import { useMemo, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { addDoc, serverTimestamp, updateDoc } from 'firebase/firestore';
import {
  col,
  ref,
  useAccessibleCampaigns,
  useAccessibleMovements,
  useCommunities,
  useCommunityCampaigns,
  useCommunityMovements,
  useVisibleCommunities,
} from '../../data';
import { useErrorMessage, useSession } from '../../session';
import { formatDate } from '../../lib/format';
import { Button, EmptyState, ErrorText, Field, Icon, Loading, M3Card, M3Modal, Stat, StatusChip } from '../../ui';
import type { Community, LedgerMovementL2L3 } from '../../types';
import { CampaignStatusChip } from '../ledger/chips';
import { signedCents, totals } from '../ledger/service';
import MovementTable from '../ledger/MovementTable';
import MovementFormModal from '../ledger/MovementFormModal';
import MovementDrawer from '../ledger/MovementDrawer';
import CampaignFormModal from '../campaigns/CampaignFormModal';

export function CommunitiesPage() {
  const { t } = useTranslation();
  const { labels, money, perms } = useSession();
  const communities = useVisibleCommunities();
  const movements = useAccessibleMovements();
  const [form, setForm] = useState<{ editing: Community | null } | null>(null);
  const errorMessage = useErrorMessage();
  const [error, setError] = useState<string | null>(null);
  const navigate = useNavigate();

  const balances = useMemo(() => {
    const m = new Map<string, { balance: number; count: number }>();
    for (const x of movements.data) {
      const b = m.get(x.communityId) ?? { balance: 0, count: 0 };
      b.balance += signedCents(x);
      b.count += 1;
      m.set(x.communityId, b);
    }
    return m;
  }, [movements.data]);

  if (communities.loading) return <Loading />;

  return (
    <div className="page">
      <div className="page-header">
        <div>
          <h1>{labels.communities}</h1>
          <div className="subtitle">
            {t('communities.subtitle', { community: labels.communityLower, campaigns: labels.campaignsLower })}
          </div>
        </div>
        {perms.canManageCommunities && (
          <Button variant="filled" icon="add" onClick={() => setForm({ editing: null })}>
            {t('communities.create', { community: labels.communityLower })}
          </Button>
        )}
      </div>
      <ErrorText message={communities.error ?? error} />
      {communities.data.length === 0 ? (
        <M3Card>
          <EmptyState
            title={t('communities.emptyTitle', { communities: labels.communitiesLower })}
            text={perms.canManageCommunities ? t('communities.emptyText') : undefined}
            icon="diversity_3"
          />
        </M3Card>
      ) : (
        <div className="grid-cards">
          {communities.data.map((c) => {
            const b = balances.get(c.id) ?? { balance: 0, count: 0 };
            return (
              <M3Card
                key={c.id}
                onClick={() => navigate(`/communities/${c.id}`)}
                title={c.name}
                actions={!c.active ? <StatusChip>{t('communities.inactive')}</StatusChip> : undefined}
              >
                <p className="muted small" style={{ minHeight: 20, margin: '0 0 12px' }}>
                  {c.description}
                </p>
                <div className={`stat-value ${b.balance < 0 ? 'neg' : ''}`}>{money.format(b.balance)}</div>
                <div className="row" style={{ justifyContent: 'space-between' }}>
                  <span className="muted xsmall">{t('communities.movements', { count: b.count })}</span>
                  {perms.canManageCommunities && (
                    <span className="row" style={{ gap: 0 }} onClick={(e) => e.stopPropagation()}>
                      <Button variant="text" small onClick={() => setForm({ editing: c })}>
                        {t('common.edit')}
                      </Button>
                      <Button
                        variant="text"
                        small
                        onClick={() =>
                          void updateDoc(ref.community(c.id), { active: !c.active }).catch((e) => setError(errorMessage(e)))
                        }
                      >
                        {c.active ? t('communities.deactivate') : t('communities.reactivate')}
                      </Button>
                    </span>
                  )}
                </div>
              </M3Card>
            );
          })}
        </div>
      )}
      <CommunityFormModal open={!!form} editing={form?.editing ?? null} onClose={() => setForm(null)} />
    </div>
  );
}

function CommunityFormModal({ open, editing, onClose }: { open: boolean; editing: Community | null; onClose: () => void }) {
  if (!open) return null;
  return <CommunityForm editing={editing} onClose={onClose} />;
}

function CommunityForm({ editing, onClose }: { editing: Community | null; onClose: () => void }) {
  const { t } = useTranslation();
  const { labels, perms } = useSession();
  const errorMessage = useErrorMessage();
  const [name, setName] = useState(editing?.name ?? '');
  const [description, setDescription] = useState(editing?.description ?? '');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function submit() {
    if (!name.trim()) return setError(t('errors.required'));
    setBusy(true);
    try {
      const data = { name: name.trim().slice(0, 80), description: description.trim().slice(0, 500) };
      if (editing) await updateDoc(ref.community(editing.id), data);
      else
        await addDoc(col.communities(), {
          ...data,
          active: true,
          isDefault: false,
          createdAt: serverTimestamp(),
          createdBy: perms.uid,
        });
      onClose();
    } catch (e) {
      setError(errorMessage(e));
      setBusy(false);
    }
  }

  return (
    <M3Modal
      open
      icon="diversity_3"
      title={
        editing
          ? t('communities.editTitle', { community: labels.communityLower })
          : t('communities.create', { community: labels.communityLower })
      }
      onClose={onClose}
      footer={
        <>
          <Button variant="text" onClick={onClose} disabled={busy}>
            {t('common.cancel')}
          </Button>
          <Button variant="filled" onClick={() => void submit()} disabled={busy}>
            {t('common.save')}
          </Button>
        </>
      }
    >
      <div className="form">
        <Field label={t('common.name')}>
          <input value={name} maxLength={80} placeholder={t('communities.namePlaceholder')} onChange={(e) => setName(e.target.value)} />
        </Field>
        <Field label={t('common.description')}>
          <textarea value={description} maxLength={500} onChange={(e) => setDescription(e.target.value)} />
        </Field>
        <ErrorText message={error} />
      </div>
    </M3Modal>
  );
}

export function CommunityDetail() {
  const { id = '' } = useParams();
  const { t } = useTranslation();
  const { labels, money, locale, perms } = useSession();
  const navigate = useNavigate();
  const communities = useCommunities();
  const community = communities.data.find((c) => c.id === id) ?? null;
  const readable = perms.canReadCommunity(id);
  const scope = { communityId: id, campaignId: null };
  const movements = useCommunityMovements(perms.canIn(scope, 'movements.read') ? id : '');
  const campaigns = useCommunityCampaigns(perms.canIn(scope, 'campaigns.read') ? id : '');
  const allCampaigns = useAccessibleCampaigns();
  const [movementForm, setMovementForm] = useState<{ editing: LedgerMovementL2L3 | null } | null>(null);
  const [openId, setOpenId] = useState<string | null>(null);
  const [creatingCampaign, setCreatingCampaign] = useState(false);

  const campaignsMap = useMemo(() => new Map(campaigns.data.map((c) => [c.id, c])), [campaigns.data]);
  const communitiesMap = useMemo(() => new Map(communities.data.map((c) => [c.id, c])), [communities.data]);
  const byCampaign = useMemo(() => {
    const m = new Map<string, number>();
    movements.data.forEach((x) => x.campaignId && m.set(x.campaignId, (m.get(x.campaignId) ?? 0) + signedCents(x)));
    return m;
  }, [movements.data]);

  if (communities.loading || movements.loading) return <Loading />;
  if (!community || !readable) return <ErrorText message={t('errors.notFound')} />;

  const all = totals(movements.data);
  const level2 = totals(movements.data.filter((m) => m.level === 2));
  const opened = movements.data.find((m) => m.id === openId) ?? null;
  const canContribute =
    perms.canContributeCommunity(id) || campaigns.data.some((c) => perms.canContributeCampaign(c));

  return (
    <div className="page">
      <div className="breadcrumb">
        <Link to="/communities">{labels.communities}</Link>
      </div>
      <div className="page-header">
        <div>
          <div className="row">
            <h1>{community.name}</h1>
            {!community.active && <StatusChip>{t('communities.inactive')}</StatusChip>}
          </div>
          {community.description && <div className="subtitle">{community.description}</div>}
        </div>
      </div>
      <ErrorText message={movements.error ?? campaigns.error} />
      <div className="stats">
        <Stat label={t('flow.incomes')} value={money.format(all.income)} tone="pos" icon="south_west" />
        <Stat label={t('flow.expenses')} value={money.format(all.expense)} tone="neg" icon="north_east" />
        <Stat label={t('flow.balance')} value={money.format(all.balance)} tone={all.balance < 0 ? 'neg' : undefined} icon="account_balance_wallet" />
        <Stat
          label={t('movements.level2')}
          value={money.format(level2.balance)}
          icon="layers"
          sub={t('movements.filterL2', { community: labels.community })}
        />
      </div>

      <section className="section">
        <div className="section-head">
          <h2>{labels.campaigns}</h2>
          {perms.canCreateCampaign(id) && community.active && (
            <Button variant="tonal" small icon="add" onClick={() => setCreatingCampaign(true)}>
              {t('campaigns.create', { campaign: labels.campaignLower })}
            </Button>
          )}
        </div>
        {campaigns.data.length === 0 ? (
          <M3Card>
            <EmptyState title={t('campaigns.emptyTitle', { campaigns: labels.campaignsLower })} icon="event" />
          </M3Card>
        ) : (
          <div className="grid-cards">
            {[...campaigns.data]
              .sort((a, b) => (a.startDate < b.startDate ? 1 : -1))
              .map((c) => {
                const result = byCampaign.get(c.id) ?? 0;
                return (
                  <M3Card key={c.id} compact onClick={() => navigate(`/campaigns/${c.id}`)}>
                    <div className="row" style={{ justifyContent: 'space-between' }}>
                      <span className="card-title ellipsis">{c.name}</span>
                      <CampaignStatusChip status={c.status} />
                    </div>
                    <div className="muted xsmall" style={{ margin: '4px 0 8px' }}>
                      <Icon name="calendar_today" /> {formatDate(c.startDate, locale)} – {formatDate(c.endDate, locale)}
                    </div>
                    <div className={`ui strong tabular ${result < 0 ? 'neg' : 'pos'}`}>{money.formatSigned(result)}</div>
                  </M3Card>
                );
              })}
          </div>
        )}
      </section>

      <section className="section">
        <MovementTable
          title={t('movements.title')}
          movements={movements.data}
          campaigns={campaignsMap}
          communities={communitiesMap}
          showLevelFilter
          onOpen={(m) => setOpenId(m.id)}
          actions={
            canContribute && (
              <Button variant="filled" small icon="add" onClick={() => setMovementForm({ editing: null })}>
                {t('movements.new')}
              </Button>
            )
          }
        />
      </section>

      <MovementFormModal
        open={!!movementForm}
        editing={movementForm?.editing ?? null}
        communities={communities.data}
        campaigns={allCampaigns.data.length ? allCampaigns.data : campaigns.data}
        fixedCommunityId={id}
        onClose={(createdId) => {
          setMovementForm(null);
          if (createdId) setOpenId(createdId);
        }}
      />
      <MovementDrawer
        movement={opened}
        campaigns={campaignsMap}
        communities={communitiesMap}
        onClose={() => setOpenId(null)}
        onEdit={(m) => setMovementForm({ editing: m })}
      />
      <CampaignFormModal
        open={creatingCampaign}
        editing={null}
        communities={communities.data}
        fixedCommunityId={id}
        onClose={(cid) => {
          setCreatingCampaign(false);
          if (cid) navigate(`/campaigns/${cid}`);
        }}
      />
    </div>
  );
}
