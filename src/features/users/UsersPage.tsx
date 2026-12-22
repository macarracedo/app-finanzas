import { useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { collection } from 'firebase/firestore';
import { db } from '../../firebase';
import { useCollection } from '../../lib/hooks';
import { maskIban } from '../../lib/format';
import { getDefaultViewMode, type ViewMode } from '../../lib/viewMode';
import { Avatar, Icon, M3Card } from '../../ui';
import {
  useAccessibleCampaigns,
  useAccessibleMovements,
  useDirectory,
  useExternalPayers,
  useRoles,
  useUsers,
  useVisibleCommunities,
} from '../../data';
import { useErrorMessage, useSession } from '../../session';
import { Alert, Button, ErrorText, Field, FilterChip, Loading, M3Modal, StatusChip, VCard } from '../../ui';
import { CUSTOM_ROLE, type RoleScope } from '../../lib/permissionCatalog';
import { rankOf, type Rank } from '../../lib/permissions';
import type { FinancialProfile, Role, UserDoc } from '../../types';
import { BankStatusChip } from '../ledger/chips';
import { MigrationBanner } from '../roles/MigrationBanner';
import { assignmentsOf, mergeUsers, roleMap, saveUserAccess, unmergeUser } from '../roles/service';

const PENDING = ['pending_receipt', 'pending_review', 'approved'];

export function roleCount(u: UserDoc) {
  return (
    (rankOf(u.globalRole) !== 'member' ? 1 : 0) +
    (u.orgRoleId || u.globalRole === 'board_viewer' ? 1 : 0) +
    Object.keys(u.communities).length +
    Object.keys(u.campaigns).length
  );
}

const fold = (s: string) =>
  s.toLocaleLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/\s+/g, ' ').trim();

export default function UsersPage() {
  const [view, setView] = useState<ViewMode>(() => getDefaultViewMode());
  const { t } = useTranslation();
  const { labels, money, perms } = useSession();
  const users = useUsers(true);
  const roles = useRoles();
  const directory = useDirectory();
  const movements = useAccessibleMovements();
  const financialProfiles = useCollection<FinancialProfile>(
    () => (perms.canManagePayers || perms.canVerifyPayers ? collection(db, 'financial_profiles') : null),
    [perms.canManagePayers, perms.canVerifyPayers],
  );
  const fpById = useMemo(() => new Map(financialProfiles.data.map((fp) => [fp.id, fp])), [financialProfiles.data]);
  const [search, setSearch] = useState('');
  const [noRoleOnly, setNoRoleOnly] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);

  const pendingByUser = useMemo(() => {
    const m = new Map<string, number>();
    movements.data
      .filter((x) => x.payerType === 'user' && x.payerId && PENDING.includes(x.reimbursementStatus))
      .forEach((x) => {
        const remaining = Math.max(0, (x.amountCents ?? 0) - (x.reconciledCents ?? 0));
        m.set(x.payerId!, (m.get(x.payerId!) ?? 0) + remaining);
      });
    return m;
  }, [movements.data]);

  const byId = useMemo(() => new Map(users.data.map((u) => [u.id, u])), [users.data]);
  const main = users.data.filter((u) => !u.mergedInto);
  const withoutRole = main.filter((u) => roleCount(u) === 0).length;
  const q = fold(search);
  const rows = users.data
    .filter((u) => !noRoleOnly || (roleCount(u) === 0 && !u.mergedInto))
    .filter((u) => !q || fold(u.displayName).includes(q) || u.email.toLocaleLowerCase().includes(q))
    .sort(
      (a, b) =>
        Number(!!a.mergedInto) - Number(!!b.mergedInto) || roleCount(a) - roleCount(b) || a.displayName.localeCompare(b.displayName),
    );

  if (users.loading || roles.loading) return <Loading />;
  const editing = editingId ? byId.get(editingId) ?? null : null;

  return (
    <div className="page">
      <div className="page-header">
        <div>
          <h1>{t('users.title')}</h1>
          <div className="subtitle">{t('users.subtitle', { community: labels.communityLower, campaign: labels.campaignLower })}</div>
        </div>
        <div
          role="group"
          aria-label={t('profile.viewModeTitle')}
          style={{
            display: 'inline-flex',
            border: '1px solid var(--outline)',
            borderRadius: 'var(--radius-pill)',
            overflow: 'hidden',
            background: 'var(--surface)',
            marginLeft: 'auto',
          }}
        >
          <button
            type="button"
            title={t('profile.viewCards')}
            aria-label={t('profile.viewCards')}
            aria-pressed={view === 'cards'}
            onClick={() => setView('cards')}
            style={{
              display: 'inline-flex',
              alignItems: 'center',
              justifyContent: 'center',
              padding: '6px 12px',
              border: 'none',
              cursor: 'pointer',
              background: view === 'cards' ? 'var(--primary-container)' : 'transparent',
              color: view === 'cards' ? 'var(--on-primary-container)' : 'var(--text-2)',
            }}
          >
            <Icon name="grid_view" />
          </button>
          <button
            type="button"
            title={t('profile.viewTable')}
            aria-label={t('profile.viewTable')}
            aria-pressed={view === 'table'}
            onClick={() => setView('table')}
            style={{
              display: 'inline-flex',
              alignItems: 'center',
              justifyContent: 'center',
              padding: '6px 12px',
              border: 'none',
              borderLeft: '1px solid var(--outline)',
              cursor: 'pointer',
              background: view === 'table' ? 'var(--primary-container)' : 'transparent',
              color: view === 'table' ? 'var(--on-primary-container)' : 'var(--text-2)',
            }}
          >
            <Icon name="table_rows" />
          </button>
        </div>
      </div>
      <ErrorText message={users.error ?? roles.error} />
      <MigrationBanner users={users.data} roles={roles.data} />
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
      {view === 'table' ? (
        <M3Card>
          <div className="table-wrap desktop-table">
            <table>
              <thead>
                <tr>
                  <th>{t('common.name')}</th>
                  <th>{t('auth.email')}</th>
                  <th>{t('roles.title')}</th>
                  <th>{t('profile.bankData')}</th>
                  <th className="num">{t('payers.pendingReimbursement')}</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((u) => {
                  const count = roleCount(u);
                  const rank = rankOf(u.globalRole);
                  const linkedTo = u.mergedInto ? byId.get(u.mergedInto) : undefined;
                  const dir = directory.byId.get(u.id);
                  const fp = fpById.get(u.id);
                  const pending = pendingByUser.get(u.id) ?? 0;
                  return (
                    <tr key={u.id} style={{ cursor: 'pointer' }} onClick={() => setEditingId(u.id)}>
                      <td>
                        <span className="row" style={{ gap: 10, alignItems: 'center' }}>
                          <Avatar name={u.displayName} photoURL={u.photoURL} size="sm" />
                          <span style={{ fontWeight: 500 }}>{u.displayName}</span>
                        </span>
                      </td>
                      <td className="small muted">{u.email}</td>
                      <td>
                        {u.mergedInto ? (
                          <StatusChip tone="primary" icon="link">
                            {t('users.linkedTo', { name: linkedTo?.displayName ?? '—' })}
                          </StatusChip>
                        ) : (
                          <StatusChip tone={rank !== 'member' ? 'primary' : count === 0 ? 'warning' : 'neutral'} icon="shield_person">
                            {rank !== 'member' ? t(`roles.rank.${rank}`) : count === 0 ? t('roles.none') : t('users.rolesCount', { count })}
                          </StatusChip>
                        )}
                      </td>
                      <td>
                        {dir ? (
                          <div className="row" style={{ gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
                            <BankStatusChip status={dir.bankStatus} />
                            {fp?.iban && <span className="small muted tabular">{maskIban(fp.iban)}</span>}
                          </div>
                        ) : (
                          <span className="small muted">—</span>
                        )}
                      </td>
                      <td className={`num tabular${pending > 0 ? ' neg' : ''}`} style={{ fontWeight: 600, whiteSpace: 'nowrap' }}>
                        {money.format(pending)}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          <div className="mobile-list">
            {rows.map((u) => {
              const count = roleCount(u);
              const rank = rankOf(u.globalRole);
              const linkedTo = u.mergedInto ? byId.get(u.mergedInto) : undefined;
              const dir = directory.byId.get(u.id);
              const fp = fpById.get(u.id);
              const pending = pendingByUser.get(u.id) ?? 0;
              return (
                <div
                  key={u.id}
                  role="button"
                  tabIndex={0}
                  className="mobile-list-item"
                  onClick={() => setEditingId(u.id)}
                  onKeyDown={(e) => (e.key === 'Enter' ? setEditingId(u.id) : undefined)}
                >
                  <div className="mobile-list-row" style={{ alignItems: 'center' }}>
                    <span className="row" style={{ gap: 10, alignItems: 'center', minWidth: 0, flex: 1 }}>
                      <Avatar name={u.displayName} photoURL={u.photoURL} size="sm" />
                      <div style={{ minWidth: 0 }}>
                        <div className="ellipsis" style={{ fontWeight: 600 }}>{u.displayName}</div>
                        <div className="xsmall muted ellipsis">{u.email}</div>
                      </div>
                    </span>
                    <div style={{ textAlign: 'right', flexShrink: 0 }}>
                      <div className={`tabular${pending > 0 ? ' neg' : ''}`} style={{ fontWeight: 600 }}>
                        {money.format(pending)}
                      </div>
                      <div className="xsmall muted">{t('payers.pendingReimbursement')}</div>
                    </div>
                  </div>
                  <div className="mobile-list-row" style={{ alignItems: 'center', flexWrap: 'wrap', gap: 6 }}>
                    {u.mergedInto ? (
                      <StatusChip tone="primary" icon="link">
                        {t('users.linkedTo', { name: linkedTo?.displayName ?? '—' })}
                      </StatusChip>
                    ) : (
                      <StatusChip tone={rank !== 'member' ? 'primary' : count === 0 ? 'warning' : 'neutral'} icon="shield_person">
                        {rank !== 'member' ? t(`roles.rank.${rank}`) : count === 0 ? t('roles.none') : t('users.rolesCount', { count })}
                      </StatusChip>
                    )}
                    {dir && <BankStatusChip status={dir.bankStatus} />}
                    {fp?.iban && <span className="xsmall muted tabular">{maskIban(fp.iban)}</span>}
                  </div>
                </div>
              );
            })}
          </div>
        </M3Card>
      ) : (
        <div className="grid-cards">
        {rows.map((u) => {
          const dir = directory.byId.get(u.id);
          const pending = pendingByUser.get(u.id) ?? 0;
          const count = roleCount(u);
          const rank = rankOf(u.globalRole);
          const linkedTo = u.mergedInto ? byId.get(u.mergedInto) : undefined;
          const linkedHere = users.data.filter((x) => x.mergedInto === u.id).length;
          return (
            <VCard
              key={u.id}
              name={u.displayName}
              subtitle={u.email}
              photoURL={u.photoURL}
              onClick={() => setEditingId(u.id)}
              chips={
                u.mergedInto ? (
                  <StatusChip tone="primary" icon="link">
                    {t('users.linkedTo', { name: linkedTo?.displayName ?? '—' })}
                  </StatusChip>
                ) : (
                  <>
                    <StatusChip
                      tone={rank !== 'member' ? 'primary' : count === 0 ? 'warning' : 'neutral'}
                      icon="shield_person"
                    >
                      {rank !== 'member' ? t(`roles.rank.${rank}`) : count === 0 ? t('roles.none') : t('users.rolesCount', { count })}
                    </StatusChip>
                    {linkedHere > 0 && <StatusChip icon="link">{linkedHere}</StatusChip>}
                    <BankStatusChip status={dir?.bankStatus ?? 'missing'} />
                  </>
                )
              }
              footer={
                !u.mergedInto && (
                  <>
                    <span className="muted xsmall">{t('payers.pendingReimbursement')}</span>
                    <span className={`tabular strong${pending > 0 ? ' neg' : ''}`}>{money.format(pending)}</span>
                  </>
                )
              }
            />
          );
        })}
      </div>
      )}
      {editing && (
        <UserAccessForm
          key={editing.id}
          user={editing}
          users={users.data}
          roles={roles.data}
          onClose={() => setEditingId(null)}
        />
      )}
    </div>
  );
}

/** Role picker for one scope: no role, the roles of that scope, or keep the custom permissions. */
export function RoleSelect({
  scope,
  value,
  roles,
  onChange,
  disabled,
  width = 200,
}: {
  scope: RoleScope;
  value: string;
  roles: Role[];
  onChange: (roleId: string) => void;
  disabled?: boolean;
  width?: number;
}) {
  const { t } = useTranslation();
  return (
    <select value={value} disabled={disabled} onChange={(e) => onChange(e.target.value)} style={{ width }}>
      <option value="">{scope === 'org' ? t('roles.noRole') : t('roles.none')}</option>
      {roles
        .filter((r) => r.scope === scope)
        .map((r) => (
          <option key={r.id} value={r.id}>
            {r.name}
          </option>
        ))}
      {value === CUSTOM_ROLE && <option value={CUSTOM_ROLE}>{t('users.customKeep')}</option>}
    </select>
  );
}

function UserAccessForm({
  user,
  users,
  roles,
  onClose,
}: {
  user: UserDoc;
  users: UserDoc[];
  roles: Role[];
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const { perms, labels, intermediateEnabled, settings } = useSession();
  const navigate = useNavigate();
  const errorMessage = useErrorMessage();
  const communities = useVisibleCommunities();
  const campaigns = useAccessibleCampaigns();
  const externals = useExternalPayers(perms.canManagePayers);
  const initial = assignmentsOf(user);
  const [rank, setRank] = useState<Rank>(rankOf(user.globalRole));
  const [orgRoleId, setOrgRoleId] = useState(initial.orgRoleId || (user.globalRole === 'board_viewer' ? 'board_viewer' : ''));
  const [communityRoles, setCommunityRoles] = useState<Record<string, string>>({ ...initial.communities });
  const [campaignRoles, setCampaignRoles] = useState<Record<string, string>>({ ...initial.campaigns });
  const [linking, setLinking] = useState(false);
  const [showRolesInfo, setShowRolesInfo] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const isSelf = user.id === perms.uid;
  const canEdit = perms.canManageUser(user) && !(user.mergedInto && !perms.isSuper && mainRank(user, users) !== 'member');
  const linked = users.filter((u) => u.mergedInto === user.id);
  const linkedTo = user.mergedInto ? users.find((u) => u.id === user.mergedInto) : undefined;
  const rankOptions: Rank[] = perms.isSuper ? ['member', 'admin', 'superadmin'] : ['member'];
  const externalMatch = externals.data.find((x) => !x.mergedIntoUid && fold(x.name) === fold(user.displayName));

  const communityName = new Map(communities.data.map((c) => [c.id, c.name]));
  const scopeName = (cid: string) => (intermediateEnabled ? communityName.get(cid) ?? '' : settings?.name ?? '');

  const setIn = (map: Record<string, string>, id: string, roleId: string) => {
    const next = { ...map };
    if (roleId) next[id] = roleId;
    else delete next[id];
    return next;
  };

  async function save() {
    setBusy(true);
    setError(null);
    try {
      await saveUserAccess(
        user,
        {
          rank: isSelf ? rankOf(user.globalRole) : rank,
          assignments: { orgRoleId, communities: communityRoles, campaigns: campaignRoles },
        },
        roleMap(roles),
      );
      onClose();
    } catch (e) {
      setError(errorMessage(e));
      setBusy(false);
    }
  }

  async function unlink() {
    if (!window.confirm(t('users.unlinkConfirm', { email: user.email, name: linkedTo?.displayName ?? '' }))) return;
    setBusy(true);
    setError(null);
    try {
      await unmergeUser(user);
      onClose();
    } catch (e) {
      setError(errorMessage(e));
      setBusy(false);
    }
  }

  if (user.mergedInto) {
    return (
      <M3Modal
        open
        icon="link"
        title={user.displayName}
        onClose={onClose}
        footer={
          <>
            <Button variant="text" onClick={onClose} disabled={busy}>
              {t('common.close')}
            </Button>
            {canEdit && (
              <Button variant="tonal" danger icon="link_off" onClick={() => void unlink()} disabled={busy}>
                {t('users.unlink')}
              </Button>
            )}
          </>
        }
      >
        <div className="stack">
          <div className="muted small">{user.email}</div>
          <Alert tone="info" icon="link">
            {t('users.linkedToHint', { name: linkedTo?.displayName ?? '—' })}
          </Alert>
          <ErrorText message={error} />
        </div>
      </M3Modal>
    );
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
          <Button variant="text" icon="table_view" onClick={() => navigate(`/roles?tab=matrix&user=${user.id}`)} disabled={busy}>
            {t('users.openMatrix')}
          </Button>
          <Button variant="text" icon="info" onClick={() => setShowRolesInfo(true)} disabled={busy}>
            {t('users.rolesInfo')}
          </Button>
          <span className="spacer" />
          <Button variant="text" onClick={onClose} disabled={busy}>
            {t('common.cancel')}
          </Button>
          {canEdit && (
            <Button variant="filled" onClick={() => void save()} disabled={busy}>
              {busy ? t('common.saving') : t('common.save')}
            </Button>
          )}
        </>
      }
    >
      <div className="stack" style={{ gap: 20 }}>
        <div className="muted small">{user.email}</div>
        {!canEdit && <Alert tone="info">{t('users.readOnly')}</Alert>}
        {externalMatch && (
          <Alert tone="info" icon="badge">
            {t('users.externalMatch', { name: externalMatch.name })}
          </Alert>
        )}
        <section>
          <h3 style={{ marginBottom: 8 }}>{t('users.rank')}</h3>
          {isSelf && rank === 'superadmin' && <Alert tone="info">{t('users.selfSuperadmin')}</Alert>}
          <div className="stack" style={{ gap: 8, marginTop: 8 }}>
            {(['member', 'admin', 'superadmin'] as const).map((r) => (
              <label key={r} className="check">
                <input
                  type="radio"
                  name="rank"
                  checked={rank === r}
                  disabled={!canEdit || isSelf || !rankOptions.includes(r)}
                  onChange={() => setRank(r)}
                />
                <span>
                  <strong className="ui">{t(`roles.rank.${r}`)}</strong>
                  <div className="muted small">{t(`roles.rankHint.${r}`)}</div>
                </span>
              </label>
            ))}
          </div>
        </section>

        {rank !== 'member' ? (
          <Alert tone="info" icon="verified_user">
            {t('users.adminAll')}
          </Alert>
        ) : (
          <>
            <section>
              <h3 style={{ marginBottom: 8 }}>{t('users.orgRole')}</h3>
              <ul className="list">
                <li>
                  <span className="grow">
                    {settings?.name}
                    <div className="muted xsmall">
                      {orgRoleId === CUSTOM_ROLE
                        ? t('roles.customHint')
                        : roles.find((r) => r.id === orgRoleId)?.description ?? t('roles.scopeHint.org')}
                    </div>
                  </span>
                  <RoleSelect scope="org" value={orgRoleId} roles={roles} onChange={setOrgRoleId} disabled={!canEdit} />
                </li>
              </ul>
            </section>
            <section>
              <h3 style={{ marginBottom: 8 }}>{t('users.communityRoles', { community: labels.communityLower })}</h3>
              {communities.data.length === 0 ? (
                <p className="muted">{t('users.noCommunities', { communities: labels.communitiesLower })}</p>
              ) : (
                <ul className="list">
                  {communities.data.map((c) => {
                    const roleId = communityRoles[c.id] ?? '';
                    return (
                      <li key={c.id}>
                        <span className="grow">
                          {intermediateEnabled ? c.name : settings?.name}
                          {roleId && (
                            <div className="muted xsmall">
                              {roleId === CUSTOM_ROLE ? t('roles.customHint') : roles.find((r) => r.id === roleId)?.description}
                            </div>
                          )}
                        </span>
                        <RoleSelect
                          scope="community"
                          value={roleId}
                          roles={roles}
                          disabled={!canEdit}
                          onChange={(v) => setCommunityRoles(setIn(communityRoles, c.id, v))}
                        />
                      </li>
                    );
                  })}
                </ul>
              )}
            </section>
            <section>
              <h3 style={{ marginBottom: 8 }}>{t('users.campaignRoles', { campaign: labels.campaignLower })}</h3>
              {(() => {
                const selectedCommunityIds = new Set(
                  Object.entries(communityRoles)
                    .filter(([, rid]) => Boolean(rid))
                    .map(([cid]) => cid),
                );
                const visibleCampaigns = intermediateEnabled
                  ? campaigns.data.filter(
                      (c) => selectedCommunityIds.has(c.communityId) || Boolean(campaignRoles[c.id]),
                    )
                  : campaigns.data;
                if (visibleCampaigns.length === 0) {
                  return <p className="muted">{t('users.noCampaigns', { campaigns: labels.campaignsLower })}</p>;
                }
                return (
                  <ul className="list">
                    {visibleCampaigns.map((c) => {
                      const roleId = campaignRoles[c.id] ?? '';
                      return (
                        <li key={c.id}>
                          <span className="grow">
                            {c.name}
                            <div className="muted xsmall">
                              {scopeName(c.communityId)}
                              {roleId &&
                                ` · ${roleId === CUSTOM_ROLE ? t('roles.customHint') : roles.find((r) => r.id === roleId)?.description ?? ''}`}
                            </div>
                          </span>
                          <RoleSelect
                            scope="campaign"
                            value={roleId}
                            roles={roles}
                            disabled={!canEdit}
                            onChange={(v) => setCampaignRoles(setIn(campaignRoles, c.id, v))}
                          />
                        </li>
                      );
                    })}
                  </ul>
                );
              })()}
            </section>
          </>
        )}

        <section>
          <div className="section-head">
            <h3>{t('users.linkedAccounts')}</h3>
            {canEdit && (
              <Button variant="tonal" small icon="add_link" onClick={() => setLinking(true)} disabled={busy}>
                {t('users.linkAccount')}
              </Button>
            )}
          </div>
          <p className="muted small" style={{ marginTop: 0 }}>
            {t('users.linkedAccountsHint')}
          </p>
          {linked.length === 0 ? (
            <p className="muted small">{t('users.noLinked')}</p>
          ) : (
            <ul className="list">
              {linked.map((u) => (
                <li key={u.id}>
                  <span className="grow">
                    {u.displayName}
                    <div className="muted xsmall">{u.email}</div>
                  </span>
                </li>
              ))}
            </ul>
          )}
        </section>
        <ErrorText message={error} />
      </div>
      {linking && <LinkAccountModal main={user} users={users} onClose={() => setLinking(false)} />}
      {showRolesInfo && (
        <RolesInfoModal
          roles={roles}
          currentRank={rank}
          assignedRoleIds={
            new Set([
              ...(orgRoleId ? [orgRoleId] : []),
              ...Object.values(communityRoles).filter(Boolean),
              ...Object.values(campaignRoles).filter(Boolean),
            ])
          }
          onClose={() => setShowRolesInfo(false)}
        />
      )}
    </M3Modal>
  );
}

function mainRank(u: UserDoc, users: UserDoc[]): Rank {
  return rankOf(users.find((x) => x.id === u.mergedInto)?.globalRole);
}

function RolesInfoModal({
  roles,
  currentRank,
  assignedRoleIds,
  onClose,
}: {
  roles: Role[];
  currentRank: Rank;
  assignedRoleIds: Set<string>;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const { labels } = useSession();
  const scopes: { scope: RoleScope; title: string }[] = [
    { scope: 'org', title: t('roles.scope.org') },
    { scope: 'community', title: labels.community },
    { scope: 'campaign', title: labels.campaign },
  ];

  return (
    <M3Modal
      open
      wide
      icon="info"
      title={t('users.rolesInfoTitle')}
      onClose={onClose}
      footer={
        <Button variant="filled" onClick={onClose}>
          {t('common.close')}
        </Button>
      }
    >
      <div className="stack" style={{ gap: 20 }}>
        <section className="stack" style={{ gap: 8 }}>
          <h3 style={{ margin: 0 }}>{t('users.rank')}</h3>
          <div className="stack" style={{ gap: 8 }}>
            {(['member', 'admin', 'superadmin'] as const).map((r) => (
              <div
                key={r}
                className="card"
                style={{
                  padding: '10px 12px',
                  border: `1px solid ${currentRank === r ? 'var(--primary)' : 'var(--outline)'}`,
                  borderRadius: 10,
                }}
              >
                <div className="row" style={{ gap: 8, alignItems: 'center' }}>
                  <strong className="ui">{t(`roles.rank.${r}`)}</strong>
                  {currentRank === r && <StatusChip tone="primary">{t('users.roleAssigned')}</StatusChip>}
                </div>
                <div className="muted small" style={{ marginTop: 4 }}>{t(`roles.rankHint.${r}`)}</div>
              </div>
            ))}
          </div>
        </section>

        {scopes.map(({ scope, title }) => {
          const scopeRoles = roles.filter((r) => r.scope === scope);
          if (scopeRoles.length === 0) return null;
          return (
            <section key={scope} className="stack" style={{ gap: 8 }}>
              <h3 style={{ margin: 0 }}>{title}</h3>
              <div className="stack" style={{ gap: 8 }}>
                {scopeRoles.map((role) => {
                  const isAssigned = assignedRoleIds.has(role.id);
                  return (
                    <div
                      key={role.id}
                      className="card"
                      style={{
                        padding: '10px 12px',
                        border: `1px solid ${isAssigned ? 'var(--primary)' : 'var(--outline)'}`,
                        borderRadius: 10,
                      }}
                    >
                      <div className="row" style={{ gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
                        <strong className="ui">{role.name}</strong>
                        {isAssigned && <StatusChip tone="primary">{t('users.roleAssigned')}</StatusChip>}
                      </div>
                      {role.description && (
                        <div className="muted small" style={{ marginTop: 2 }}>{role.description}</div>
                      )}
                      {role.permissions.length > 0 && (
                        <ul className="small" style={{ margin: '6px 0 0', paddingLeft: 18 }}>
                          {role.permissions.map((perm) => (
                            <li key={perm}>{t(`roles.perm.${perm}`)}</li>
                          ))}
                        </ul>
                      )}
                    </div>
                  );
                })}
              </div>
            </section>
          );
        })}
      </div>
    </M3Modal>
  );
}

function LinkAccountModal({ main, users, onClose }: { main: UserDoc; users: UserDoc[]; onClose: () => void }) {
  const { t } = useTranslation();
  const { perms } = useSession();
  const errorMessage = useErrorMessage();
  const [id, setId] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<number | null>(null);

  // Main accounts without linked accounts of their own, that this admin may change.
  const candidates = users.filter(
    (u) =>
      u.id !== main.id &&
      !u.mergedInto &&
      !users.some((x) => x.mergedInto === u.id) &&
      u.id !== perms.uid &&
      perms.canManageUser(u),
  );

  async function submit() {
    const secondary = candidates.find((u) => u.id === id);
    if (!secondary) return;
    setBusy(true);
    setError(null);
    try {
      setDone(await mergeUsers(secondary, main));
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <M3Modal
      open
      icon="add_link"
      title={t('users.linkTitle', { name: main.displayName })}
      onClose={onClose}
      footer={
        done === null ? (
          <>
            <Button variant="text" onClick={onClose} disabled={busy}>
              {t('common.cancel')}
            </Button>
            <Button variant="filled" icon="link" onClick={() => void submit()} disabled={busy || !id}>
              {t('users.link')}
            </Button>
          </>
        ) : (
          <Button variant="filled" onClick={onClose}>
            {t('common.close')}
          </Button>
        )
      }
    >
      <div className="form">
        <p className="muted" style={{ margin: 0 }}>
          {t('users.linkText', { name: main.displayName })}
        </p>
        {candidates.length === 0 ? (
          <Alert tone="info">{t('users.linkNoCandidates')}</Alert>
        ) : (
          <Field label={t('users.linkPick')}>
            <select value={id} onChange={(e) => setId(e.target.value)} disabled={done !== null || busy}>
              <option value="">—</option>
              {candidates.map((u) => (
                <option key={u.id} value={u.id}>
                  {u.displayName} · {u.email}
                </option>
              ))}
            </select>
          </Field>
        )}
        {done !== null && <Alert tone="success">{t('users.linkDone', { count: done })}</Alert>}
        <ErrorText message={error} />
      </div>
    </M3Modal>
  );
}
