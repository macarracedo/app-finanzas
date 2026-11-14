import { useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { useAccessibleCampaigns, useVisibleCommunities } from '../../data';
import { useSession } from '../../session';
import { formatDate } from '../../lib/format';
import { Button, EmptyState, ErrorText, FilterChips, Loading } from '../../ui';
import type { CampaignStatus } from '../../types';
import { CampaignStatusChip } from '../ledger/chips';
import CampaignFormModal from './CampaignFormModal';

export default function CampaignsPage() {
  const { t } = useTranslation();
  const { labels, locale, perms, intermediateEnabled } = useSession();
  const navigate = useNavigate();
  const campaigns = useAccessibleCampaigns();
  const communities = useVisibleCommunities();
  const [status, setStatus] = useState<'all' | CampaignStatus>('all');
  const [creating, setCreating] = useState(false);

  const communityName = useMemo(() => new Map(communities.data.map((c) => [c.id, c.name])), [communities.data]);
  const canCreate = communities.data.some((c) => perms.canManageCommunity(c.id) && c.active);
  const rows = campaigns.data.filter((c) => status === 'all' || c.status === status);

  if (campaigns.loading || communities.loading) return <Loading />;

  return (
    <div className="page">
      <div className="page-header">
        <div>
          <h1>{labels.campaigns}</h1>
          <div className="subtitle">{t('campaigns.subtitle', { campaign: labels.campaignLower })}</div>
        </div>
        {canCreate && (
          <Button variant="filled" icon="add" onClick={() => setCreating(true)}>
            {t('campaigns.create', { campaign: labels.campaignLower })}
          </Button>
        )}
      </div>
      <ErrorText message={campaigns.error} />
      <div className="table-card">
        <div className="table-toolbar">
          <div className="filter-chips">
            <FilterChips
              value={status}
              onChange={setStatus}
              options={[
                { value: 'all', label: t('common.all') },
                { value: 'active', label: t('campaignStatus.active') },
                { value: 'draft', label: t('campaignStatus.draft') },
                { value: 'closed', label: t('campaignStatus.closed') },
              ]}
            />
          </div>
        </div>
        {rows.length === 0 ? (
          <EmptyState
            title={t('campaigns.emptyTitle', { campaigns: labels.campaignsLower })}
            text={canCreate ? t('campaigns.emptyText') : undefined}
            icon="event"
            action={
              canCreate && (
                <Button variant="tonal" icon="add" onClick={() => setCreating(true)}>
                  {t('campaigns.create', { campaign: labels.campaignLower })}
                </Button>
              )
            }
          />
        ) : (
          <div className="table-scroll">
            <table>
              <thead>
                <tr>
                  <th>{t('common.name')}</th>
                  {intermediateEnabled && <th>{labels.community}</th>}
                  <th>{t('common.status')}</th>
                  <th>{t('campaigns.startDate')}</th>
                  <th>{t('campaigns.endDate')}</th>
                  <th>{t('movements.yourRole')}</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((c) => {
                  const role = perms.campaignRole(c.id);
                  return (
                    <tr key={c.id} className="clickable" onClick={() => navigate(`/campaigns/${c.id}`)}>
                      <td>
                        <div className="strong">{c.name}</div>
                        {c.description && <div className="muted xsmall ellipsis" style={{ maxWidth: 360 }}>{c.description}</div>}
                      </td>
                      {intermediateEnabled && <td>{communityName.get(c.communityId) ?? '—'}</td>}
                      <td>
                        <CampaignStatusChip status={c.status} />
                      </td>
                      <td>{formatDate(c.startDate, locale)}</td>
                      <td>{formatDate(c.endDate, locale)}</td>
                      <td className="muted small">
                        {role
                          ? t(`roles.campaign.${role}`)
                          : perms.communityRole(c.communityId)
                            ? t(`roles.community.${perms.communityRole(c.communityId)!}`)
                            : perms.isBoard
                              ? t(`roles.global.${perms.isSuper ? 'superadmin' : 'board_viewer'}`)
                              : '—'}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>
      <CampaignFormModal
        open={creating}
        editing={null}
        communities={communities.data}
        onClose={(id) => {
          setCreating(false);
          if (id) navigate(`/campaigns/${id}`);
        }}
      />
    </div>
  );
}
