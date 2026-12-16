import { useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { useAccessibleCampaigns, useRoles, useVisibleCommunities } from '../../data';
import { CUSTOM_ROLE } from '../../lib/permissionCatalog';
import { useSession } from '../../session';
import { formatDate } from '../../lib/format';
import { Button, EmptyState, ErrorText, FilterChips, Loading } from '../../ui';
import type { CampaignStatus } from '../../types';
import { CampaignStatusChip } from '../ledger/chips';
import CampaignFormModal from './CampaignFormModal';

export default function CampaignsPage() {
  const { t } = useTranslation();
  const { labels, locale, perms, profile, intermediateEnabled } = useSession();
  const navigate = useNavigate();
  const campaigns = useAccessibleCampaigns();
  const communities = useVisibleCommunities();
  const [status, setStatus] = useState<'all' | CampaignStatus>('all');
  const [creating, setCreating] = useState(false);

  const communityName = useMemo(() => new Map(communities.data.map((c) => [c.id, c.name])), [communities.data]);
  const roles = useRoles();
  const canCreate = communities.data.some((c) => perms.canCreateCampaign(c.id) && c.active);
  const roleLabel = (campaignId: string, communityId: string) => {
    const roleId = profile?.campaigns[campaignId] || profile?.communities[communityId] || profile?.orgRoleId || '';
    if (perms.isAdmin) return t(`roles.rank.${perms.rank}`);
    if (roleId === CUSTOM_ROLE) return t('roles.custom');
    return roles.byId.get(roleId)?.name ?? '—';
  };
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
                  return (
                    <tr key={c.id} className="clickable" onClick={() => navigate(`/campaigns/${c.id}`)}>
                      <td>
                        <div className="row" style={{ gap: 10, alignItems: 'center' }}>
                          {c.logoUrl && (
                            <img
                              src={c.logoUrl}
                              alt=""
                              style={{ width: 24, height: 24, objectFit: 'contain', borderRadius: 4, flexShrink: 0 }}
                            />
                          )}
                          <div className="strong">{c.name}</div>
                        </div>
                        {c.description && <div className="muted xsmall ellipsis" style={{ maxWidth: 360 }}>{c.description}</div>}
                      </td>
                      {intermediateEnabled && <td>{communityName.get(c.communityId) ?? '—'}</td>}
                      <td>
                        <CampaignStatusChip status={c.status} />
                      </td>
                      <td>{formatDate(c.startDate, locale)}</td>
                      <td>{formatDate(c.endDate, locale)}</td>
                      <td className="muted small">{roleLabel(c.id, c.communityId)}</td>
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
