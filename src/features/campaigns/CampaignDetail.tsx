import { useMemo, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { addDoc, deleteDoc, doc, serverTimestamp, updateDoc } from 'firebase/firestore';
import { db } from '../../firebase';
import { col, ref, useAccessibleCampaigns, useBudgetLines, useCampaignMovements, useCommunities } from '../../data';
import { useDocument } from '../../lib/hooks';
import { useErrorMessage, useSession } from '../../session';
import { formatDate } from '../../lib/format';
import { Alert, Button, EmptyState, ErrorText, Field, Icon, Loading, M3Modal, Progress, Segmented, Stat } from '../../ui';
import type { BudgetLine, Campaign, CampaignStatus, FlowType, LedgerMovementL2L3 } from '../../types';
import { CampaignStatusChip } from '../ledger/chips';
import MovementTable from '../ledger/MovementTable';
import MovementFormModal from '../ledger/MovementFormModal';
import MovementDrawer from '../ledger/MovementDrawer';
import { totals } from '../ledger/service';
import CampaignFormModal from './CampaignFormModal';

interface Row {
  type: FlowType;
  category: string;
  planned: number;
  actual: number;
}

export default function CampaignDetail() {
  const { id = '' } = useParams();
  const { t } = useTranslation();
  const { perms, labels, money, locale, intermediateEnabled } = useSession();
  const navigate = useNavigate();
  const campaignDoc = useDocument<Campaign>(() => ref.campaign(id), [id]);
  const campaign = campaignDoc.data;
  const canReadBudget = campaign ? perms.canReadBudget(campaign) : false;
  const lines = useBudgetLines(canReadBudget ? id : '');
  const movements = useCampaignMovements(campaign);
  const communities = useCommunities();
  const accessibleCampaigns = useAccessibleCampaigns();
  const errorMessage = useErrorMessage();

  const [movementForm, setMovementForm] = useState<{ editing: LedgerMovementL2L3 | null } | null>(null);
  const [openId, setOpenId] = useState<string | null>(null);
  const [editingCampaign, setEditingCampaign] = useState(false);
  const [lineForm, setLineForm] = useState<{ editing: BudgetLine | null } | null>(null);
  const [collapsedVs, setCollapsedVs] = useState(false);
  const [collapsedLines, setCollapsedLines] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const seeAll = campaign ? perms.canSeeAllCampaignMovements(campaign) : false;
  const rows = useMemo<Row[]>(() => {
    const map = new Map<string, Row>();
    const get = (type: FlowType, category: string) => {
      const key = `${type}|${category}`;
      let r = map.get(key);
      if (!r) map.set(key, (r = { type, category, planned: 0, actual: 0 }));
      return r;
    };
    lines.data.forEach((l) => (get(l.type, l.category).planned += l.plannedCents));
    if (seeAll) movements.data.forEach((m) => (get(m.type, m.category).actual += m.amountCents));
    return Array.from(map.values()).sort((a, b) =>
      a.type === b.type ? a.category.localeCompare(b.category) : a.type === 'income' ? -1 : 1,
    );
  }, [lines.data, movements.data, seeAll]);

  if (campaignDoc.loading) return <Loading />;
  if (!campaign) return <ErrorText message={campaignDoc.error ?? t('errors.notFound')} />;

  const community = communities.data.find((c) => c.id === campaign.communityId);
  const canManage = perms.canEditCampaign(campaign);
  const canEditBudget = perms.canEditBudget(campaign);
  // Deleting needs to see every movement, to be sure none would be orphaned.
  const canDelete = perms.canDeleteCampaign(campaign) && seeAll;
  const canContribute = perms.canContributeCampaign(campaign);

  async function removeCampaign() {
    if (!campaign) return;
    if (movements.data.length > 0) return setError(t('campaigns.deleteHasMovements'));
    if (!window.confirm(t('common.deleteConfirm', { name: campaign.name }))) return;
    try {
      for (const l of lines.data) await deleteDoc(doc(db, 'campaigns', id, 'budget_lines', l.id));
      await deleteDoc(ref.campaign(id));
      navigate('/campaigns');
    } catch (e) {
      setError(errorMessage(e));
    }
  }
  const planned = {
    income: lines.data.filter((l) => l.type === 'income').reduce((s, l) => s + l.plannedCents, 0),
    expense: lines.data.filter((l) => l.type === 'expense').reduce((s, l) => s + l.plannedCents, 0),
  };
  const actual = totals(movements.data);
  const campaignsMap = new Map(accessibleCampaigns.data.map((c) => [c.id, c]));
  campaignsMap.set(campaign.id, campaign);
  const communitiesMap = new Map(communities.data.map((c) => [c.id, c]));
  const opened = movements.data.find((m) => m.id === openId) ?? null;

  async function setStatus(status: CampaignStatus) {
    setError(null);
    try {
      await updateDoc(ref.campaign(id), { status, updatedAt: serverTimestamp() });
    } catch (e) {
      setError(errorMessage(e));
    }
  }

  return (
    <div className="page">
      <div className="breadcrumb">
        <Link to="/campaigns">{labels.campaigns}</Link>
        {intermediateEnabled && community && (
          <>
            <Icon name="chevron_right" />
            {perms.canReadCommunity(community.id) ? <Link to={`/communities/${community.id}`}>{community.name}</Link> : community.name}
          </>
        )}
      </div>
      <div className="page-header">
        <div>
          <div className="row">
            <h1>{campaign.name}</h1>
            <CampaignStatusChip status={campaign.status} />
          </div>
          <div className="subtitle">
            {formatDate(campaign.startDate, locale)} – {formatDate(campaign.endDate, locale)}
            {campaign.description && ` · ${campaign.description}`}
          </div>
        </div>
        <div className="row">
          {canManage && (
            <>
              <Segmented
                value={campaign.status}
                onChange={(s) => void setStatus(s)}
                options={(['draft', 'active', 'closed'] as const).map((s) => ({ value: s, label: t(`campaignStatus.${s}`) }))}
              />
              <Button icon="edit" onClick={() => setEditingCampaign(true)}>
                {t('common.edit')}
              </Button>
            </>
          )}
          {canDelete && (
            <Button variant="text" danger icon="delete" onClick={() => void removeCampaign()}>
              {t('common.delete')}
            </Button>
          )}
        </div>
      </div>
      <ErrorText message={error ?? lines.error ?? movements.error} />
      {!seeAll && <Alert tone="info">{t('campaigns.onlyOwnNotice')}</Alert>}

      <section className="section">
        {canReadBudget && (
        <div className="stats">
          <Stat label={t('campaigns.plannedIncome')} value={money.format(planned.income)} icon="savings" />
          <Stat label={t('campaigns.plannedExpense')} value={money.format(planned.expense)} icon="shopping_cart" />
          <Stat
            label={t('campaigns.plannedResult')}
            value={money.formatSigned(planned.income - planned.expense)}
            tone={planned.income - planned.expense < 0 ? 'neg' : 'pos'}
            icon="query_stats"
          />
        </div>
        )}
        {seeAll && (
          <div className="stats" style={{ marginTop: 12 }}>
            <Stat label={t('campaigns.actualIncome')} value={money.format(actual.income)} tone="pos" icon="south_west" />
            <Stat label={t('campaigns.actualExpense')} value={money.format(actual.expense)} tone="neg" icon="north_east" />
            <Stat
              label={t('campaigns.actualResult')}
              value={money.formatSigned(actual.balance)}
              tone={actual.balance < 0 ? 'neg' : 'pos'}
              icon="account_balance_wallet"
            />
          </div>
        )}
      </section>

      {seeAll && rows.length > 0 && (
        <section className="section">
          <div className="table-card">
            <div className="table-toolbar" style={{ cursor: 'pointer' }} onClick={() => setCollapsedVs(!collapsedVs)}>
              <h2>{t('campaigns.budgetVsActual')}</h2>
              <Icon name={collapsedVs ? 'expand_more' : 'expand_less'} />
            </div>
            {!collapsedVs && (
            <div className="table-scroll">
              <table>
                <thead>
                  <tr>
                    <th>{t('common.category')}</th>
                    <th>{t('common.type')}</th>
                    <th className="num">{t('campaigns.planned')}</th>
                    <th className="num">{t('campaigns.actual')}</th>
                    <th style={{ width: 160 }}>{t('campaigns.execution')}</th>
                    <th className="num">{t('campaigns.deviation')}</th>
                  </tr>
                </thead>
                <tbody>
                  {rows.map((r) => {
                    const diff = r.actual - r.planned;
                    const bad = r.type === 'expense' ? diff > 0 : diff < 0;
                    return (
                      <tr key={`${r.type}|${r.category}`}>
                        <td>{r.category}</td>
                        <td>{t(`flow.${r.type}`)}</td>
                        <td className="num">{money.format(r.planned)}</td>
                        <td className="num">{money.format(r.actual)}</td>
                        <td>
                          <Progress value={r.actual} max={r.planned} />
                        </td>
                        <td className={`num ${diff === 0 ? '' : bad ? 'neg' : 'pos'}`}>{money.formatSigned(diff)}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
            )}
          </div>
        </section>
      )}

      {canReadBudget && (
      <section className="section">
        <div className="table-card">
          <div className="table-toolbar" style={{ cursor: 'pointer' }} onClick={() => setCollapsedLines(!collapsedLines)}>
            <h2>{t('campaigns.lines')}</h2>
            <div className="row" style={{ gap: 8, alignItems: 'center' }}>
              {canEditBudget && (
                <span onClick={(e) => e.stopPropagation()}>
                  <Button variant="tonal" small icon="add" onClick={() => setLineForm({ editing: null })}>
                    {t('campaigns.addLine')}
                  </Button>
                </span>
              )}
              <Icon name={collapsedLines ? 'expand_more' : 'expand_less'} />
            </div>
          </div>
          {!collapsedLines && (lines.data.length === 0 ? (
            <EmptyState title={t('campaigns.noLines')} icon="request_quote" />
          ) : (
            <div className="table-scroll">
              <table>
                <thead>
                  <tr>
                    <th>{t('campaigns.concept')}</th>
                    <th>{t('common.category')}</th>
                    <th>{t('common.type')}</th>
                    <th className="num">{t('campaigns.planned')}</th>
                    {canEditBudget && <th />}
                  </tr>
                </thead>
                <tbody>
                  {[...lines.data]
                    .sort((a, b) => a.type.localeCompare(b.type) || a.category.localeCompare(b.category))
                    .map((l) => (
                      <tr key={l.id}>
                        <td>{l.concept}</td>
                        <td>{l.category}</td>
                        <td>{t(`flow.${l.type}`)}</td>
                        <td className="num">{money.format(l.plannedCents)}</td>
                        {canEditBudget && (
                          <td className="actions">
                            <Button variant="text" small onClick={() => setLineForm({ editing: l })}>
                              {t('common.edit')}
                            </Button>
                            <Button
                              variant="text"
                              small
                              danger
                              onClick={() =>
                                window.confirm(t('common.deleteConfirm', { name: l.concept })) &&
                                void deleteDoc(doc(db, 'campaigns', id, 'budget_lines', l.id)).catch((e) => setError(errorMessage(e)))
                              }
                            >
                              {t('common.delete')}
                            </Button>
                          </td>
                        )}
                      </tr>
                    ))}
                </tbody>
                <tfoot>
                  <tr>
                    <td colSpan={3}>{t('campaigns.plannedResult')}</td>
                    <td className="num">{money.formatSigned(planned.income - planned.expense)}</td>
                    {canEditBudget && <td />}
                  </tr>
                </tfoot>
              </table>
            </div>
          ))}
        </div>
      </section>
      )}

      <section className="section">
        <MovementTable
          title={t('movements.title')}
          movements={movements.data}
          campaigns={campaignsMap}
          communities={communitiesMap}
          showScope={false}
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
        campaigns={Array.from(campaignsMap.values())}
        fixedCampaignId={campaign.id}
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
        open={editingCampaign}
        editing={campaign}
        communities={communities.data}
        onClose={() => setEditingCampaign(false)}
      />
      <BudgetLineModal
        open={!!lineForm}
        campaignId={id}
        editing={lineForm?.editing ?? null}
        onClose={() => setLineForm(null)}
      />
    </div>
  );
}

function BudgetLineModal({
  open,
  campaignId,
  editing,
  onClose,
}: {
  open: boolean;
  campaignId: string;
  editing: BudgetLine | null;
  onClose: () => void;
}) {
  if (!open) return null;
  return <BudgetLineForm campaignId={campaignId} editing={editing} onClose={onClose} />;
}

function BudgetLineForm({ campaignId, editing, onClose }: { campaignId: string; editing: BudgetLine | null; onClose: () => void }) {
  const { t } = useTranslation();
  const { money, settings } = useSession();
  const errorMessage = useErrorMessage();
  const [type, setType] = useState<FlowType>(editing?.type ?? 'expense');
  const [category, setCategory] = useState(editing?.category ?? '');
  const [concept, setConcept] = useState(editing?.concept ?? '');
  const [amount, setAmount] = useState(editing ? money.toInput(editing.plannedCents) : '');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function submit() {
    const cents = money.parse(amount);
    if (cents === null) return setError(t('errors.amountInvalid'));
    if (!category.trim() || !concept.trim()) return setError(t('errors.required'));
    setBusy(true);
    const data = { type, category: category.trim().slice(0, 50), concept: concept.trim().slice(0, 100), plannedCents: cents };
    try {
      if (editing) await updateDoc(doc(db, 'campaigns', campaignId, 'budget_lines', editing.id), data);
      else await addDoc(col.budgetLines(campaignId), data);
      onClose();
    } catch (e) {
      setError(errorMessage(e));
      setBusy(false);
    }
  }

  return (
    <M3Modal
      open
      icon="request_quote"
      title={editing ? t('campaigns.editLine') : t('campaigns.addLine')}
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
        <Segmented
          value={type}
          onChange={setType}
          options={[
            { value: 'expense', label: t('flow.expense') },
            { value: 'income', label: t('flow.income') },
          ]}
        />
        <div className="form-grid">
          <Field label={t('common.category')}>
            <input list="line-categories" value={category} maxLength={50} onChange={(e) => setCategory(e.target.value)} />
            <datalist id="line-categories">
              {(settings?.categories[type] ?? []).map((c) => (
                <option key={c} value={c} />
              ))}
            </datalist>
          </Field>
          <Field label={`${t('campaigns.plannedAmount')} (${settings?.currency ?? ''})`}>
            <input inputMode="decimal" className="tabular" value={amount} onChange={(e) => setAmount(e.target.value)} />
          </Field>
        </div>
        <Field label={t('campaigns.concept')}>
          <input value={concept} maxLength={100} onChange={(e) => setConcept(e.target.value)} />
        </Field>
        <ErrorText message={error} />
      </div>
    </M3Modal>
  );
}

