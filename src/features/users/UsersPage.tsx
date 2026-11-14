import { useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { updateDoc } from 'firebase/firestore';
import { col, ref, useAccessibleCampaigns, useAccessibleMovements, useDirectory, useVisibleCommunities } from '../../data';
import { useCollection } from '../../lib/hooks';
import { useErrorMessage, useSession } from '../../session';
import { Alert, Button, ErrorText, FilterChip, Loading, M3Modal, StatusChip, VCard } from '../../ui';
import type { CampaignRole, CommunityRole, GlobalRole, UserDoc } from '../../types';
import { BankStatusChip } from '../ledger/chips';

const PENDING = ['pending_receipt', 'pending_review', 'approved'];

export default function UsersPage() {
  const { t } = useTranslation();
  const { labels, money } = useSession();
  const users = useCollection<UserDoc>(() => col.users(), []);
  const directory = useDirectory();
  const movements = useAccessibleMovements();
  const [search, setSearch] = useState('');
  const [noRoleOnly, setNoRoleOnly] = useState(false);
  const [editing, setEditing] = useState<UserDoc | null>(null);

  const pendingByUser = useMemo(() => {
    const m = new Map<string, number>();
    movements.data
      .filter((x) => x.payerType === 'user' && x.payerId && PENDING.includes(x.reimbursementStatus))
      .forEach((x) => m.set(x.payerId!, (m.get(x.payerId!) ?? 0) + x.amountCents));
    return m;
  }, [movements.data]);

  const roleCount = (u: UserDoc) =>
    (u.globalRole !== 'member' ? 1 : 0) + Object.keys(u.communities).length + Object.keys(u.campaigns).length;
  const withoutRole = users.data.filter((u) => roleCount(u) === 0).length;
  const q = search.trim().toLocaleLowerCase();
  const rows = users.data
    .filter((u) => !noRoleOnly || roleCount(u) === 0)
    .filter((u) => !q || u.displayName.toLocaleLowerCase().includes(q) || u.email.toLocaleLowerCase().includes(q))
    .sort((a, b) => roleCount(a) - roleCount(b) || a.displayName.localeCompare(b.displayName));

  if (users.loading) return <Loading />;

  return (
    <div className="page">
      <div className="page-header">
        <div>
          <h1>{t('users.title')}</h1>
          <div className="subtitle">{t('users.subtitle', { community: labels.communityLower, campaign: labels.campaignLower })}</div>
        </div>
      </div>
      <ErrorText message={users.error} />
      {withoutRole > 0 && (
        <div style={{ marginBottom: 16 }}>
          <Alert tone="warning" icon="person_alert">
            {t('users.withoutRole', { count: withoutRole })}
          </Alert>
        </div>
      )}
      <div className="row" style={{ marginBottom: 16 }}>
        <input
          type="search"
          value={search}
          placeholder={t('users.searchPlaceholder')}
          onChange={(e) => setSearch(e.target.value)}
          style={{ maxWidth: 360 }}
        />
        <FilterChip selected={noRoleOnly} onClick={() => setNoRoleOnly(!noRoleOnly)} icon="person_off">
          {t('users.filterNoRole')}
        </FilterChip>
      </div>
      <div className="grid-cards">
        {rows.map((u) => {
          const dir = directory.byId.get(u.id);
          const pending = pendingByUser.get(u.id) ?? 0;
          const count = roleCount(u);
          return (
            <VCard
              key={u.id}
              name={u.displayName}
              subtitle={u.email}
              photoURL={u.photoURL}
              onClick={() => setEditing(u)}
              chips={
                <>
                  <StatusChip tone={u.globalRole === 'superadmin' ? 'primary' : count === 0 ? 'warning' : 'neutral'} icon="shield_person">
                    {count === 0 ? t('roles.none') : t(`roles.global.${u.globalRole}`)}
                  </StatusChip>
                  {count > 0 && u.globalRole === 'member' && <StatusChip>{t('users.rolesCount', { count })}</StatusChip>}
                  <BankStatusChip status={dir?.bankStatus ?? 'missing'} />
                </>
              }
              footer={
                <>
                  <span className="muted xsmall">{t('payers.pendingReimbursement')}</span>
                  <span className={`tabular strong${pending > 0 ? ' neg' : ''}`}>{money.format(pending)}</span>
                </>
              }
            />
          );
        })}
      </div>
      <UserRolesModal user={editing} onClose={() => setEditing(null)} />
    </div>
  );
}

function UserRolesModal({ user, onClose }: { user: UserDoc | null; onClose: () => void }) {
  if (!user) return null;
  return <UserRolesForm key={user.id} user={user} onClose={onClose} />;
}

function UserRolesForm({ user, onClose }: { user: UserDoc; onClose: () => void }) {
  const { t } = useTranslation();
  const { perms, labels, intermediateEnabled, settings } = useSession();
  const errorMessage = useErrorMessage();
  const communities = useVisibleCommunities();
  const campaigns = useAccessibleCampaigns();
  const [globalRole, setGlobalRole] = useState<GlobalRole>(user.globalRole);
  const [communityRoles, setCommunityRoles] = useState<Record<string, CommunityRole>>({ ...user.communities });
  const [campaignRoles, setCampaignRoles] = useState<Record<string, CampaignRole>>({ ...user.campaigns });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const isSelf = user.id === perms.uid;

  const communityName = new Map(communities.data.map((c) => [c.id, c.name]));
  const scopeName = (cid: string) =>
    intermediateEnabled ? communityName.get(cid) ?? '' : settings?.name ?? '';

  const setCommunity = (id: string, role: string) => {
    const next = { ...communityRoles };
    if (role) next[id] = role as CommunityRole;
    else delete next[id];
    setCommunityRoles(next);
  };
  const setCampaign = (id: string, role: string) => {
    const next = { ...campaignRoles };
    if (role) next[id] = role as CampaignRole;
    else delete next[id];
    setCampaignRoles(next);
  };

  async function save() {
    setBusy(true);
    setError(null);
    try {
      await updateDoc(ref.user(user.id), {
        globalRole: isSelf ? user.globalRole : globalRole,
        communities: communityRoles,
        campaigns: campaignRoles,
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
      wide
      icon="manage_accounts"
      title={t('users.editRoles', { name: user.displayName })}
      onClose={onClose}
      footer={
        <>
          <Button variant="text" onClick={onClose} disabled={busy}>
            {t('common.cancel')}
          </Button>
          <Button variant="filled" onClick={() => void save()} disabled={busy}>
            {busy ? t('common.saving') : t('common.save')}
          </Button>
        </>
      }
    >
      <div className="stack" style={{ gap: 20 }}>
        <div className="muted small">{user.email}</div>
        <section>
          <h3 style={{ marginBottom: 8 }}>{t('users.globalRole')}</h3>
          {isSelf && <Alert tone="info">{t('users.selfSuperadmin')}</Alert>}
          <div className="stack" style={{ gap: 8, marginTop: 8 }}>
            {(['member', 'board_viewer', 'superadmin'] as const).map((r) => (
              <label key={r} className="check">
                <input type="radio" name="globalRole" checked={globalRole === r} disabled={isSelf} onChange={() => setGlobalRole(r)} />
                <span>
                  <strong className="ui">{t(`roles.global.${r}`)}</strong>
                  <div className="muted small">
                    {t(`roles.globalHint.${r}`, { community: labels.communityLower, campaign: labels.campaignLower })}
                  </div>
                </span>
              </label>
            ))}
          </div>
        </section>

        {globalRole !== 'superadmin' && (
          <>
            <section>
              <h3 style={{ marginBottom: 8 }}>{t('users.communityRoles', { community: labels.communityLower })}</h3>
              {communities.data.length === 0 ? (
                <p className="muted">{t('users.noCommunities', { communities: labels.communitiesLower })}</p>
              ) : (
                <ul className="list">
                  {communities.data.map((c) => (
                    <li key={c.id}>
                      <span className="grow">
                        {intermediateEnabled ? c.name : settings?.name}
                        {communityRoles[c.id] && (
                          <div className="muted xsmall">
                            {t(`roles.communityHint.${communityRoles[c.id]}`, { campaigns: labels.campaignsLower })}
                          </div>
                        )}
                      </span>
                      <select value={communityRoles[c.id] ?? ''} onChange={(e) => setCommunity(c.id, e.target.value)} style={{ width: 180 }}>
                        <option value="">{t('roles.none')}</option>
                        {(['treasurer', 'staff', 'viewer'] as const).map((r) => (
                          <option key={r} value={r}>
                            {t(`roles.community.${r}`)}
                          </option>
                        ))}
                      </select>
                    </li>
                  ))}
                </ul>
              )}
            </section>
            <section>
              <h3 style={{ marginBottom: 8 }}>{t('users.campaignRoles', { campaign: labels.campaignLower })}</h3>
              {campaigns.data.length === 0 ? (
                <p className="muted">{t('users.noCampaigns', { campaigns: labels.campaignsLower })}</p>
              ) : (
                <ul className="list">
                  {campaigns.data.map((c) => (
                    <li key={c.id}>
                      <span className="grow">
                        {c.name}
                        <div className="muted xsmall">
                          {scopeName(c.communityId)}
                          {campaignRoles[c.id] && ` · ${t(`roles.campaignHint.${campaignRoles[c.id]}`)}`}
                        </div>
                      </span>
                      <select value={campaignRoles[c.id] ?? ''} onChange={(e) => setCampaign(c.id, e.target.value)} style={{ width: 180 }}>
                        <option value="">{t('roles.none')}</option>
                        {(['manager', 'volunteer', 'viewer'] as const).map((r) => (
                          <option key={r} value={r}>
                            {t(`roles.campaign.${r}`)}
                          </option>
                        ))}
                      </select>
                    </li>
                  ))}
                </ul>
              )}
            </section>
          </>
        )}
        <ErrorText message={error} />
      </div>
    </M3Modal>
  );
}
