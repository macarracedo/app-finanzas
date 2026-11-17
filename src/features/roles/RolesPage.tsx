import { useMemo, useState, type ReactNode } from 'react';
import { useSearchParams } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { useAccessibleCampaigns, useRoles, useUsers, useVisibleCommunities } from '../../data';
import { useErrorMessage, useSession } from '../../session';
import { Alert, Button, ErrorText, Field, Loading, M3Card, M3Modal, Segmented, StatusChip } from '../../ui';
import {
  CUSTOM_ROLE,
  PERMISSIONS,
  PERMISSION_GROUPS,
  cleanPermissions,
  permissionsForScope,
  type PermissionKey,
  type RoleScope,
} from '../../lib/permissionCatalog';
import { rankOf } from '../../lib/permissions';
import type { Campaign, Role, UserDoc } from '../../types';
import { RoleSelect } from '../users/UsersPage';
import { MigrationBanner } from './MigrationBanner';
import {
  assignmentsOf,
  deleteRole,
  roleMap,
  saveManyAccess,
  saveRoles,
  usersWithRole,
  type AccessChange,
} from './service';

const SCOPES: RoleScope[] = ['org', 'community', 'campaign'];

/** Interpolation values for permission labels ("Crear {{campaigns}}"). */
function useEntityLabels() {
  const { labels } = useSession();
  return {
    community: labels.communityLower,
    communities: labels.communitiesLower,
    campaign: labels.campaignLower,
    campaigns: labels.campaignsLower,
  };
}

function groupsFor(scope: RoleScope) {
  const keys = new Set(permissionsForScope(scope));
  return PERMISSION_GROUPS.map((g) => ({
    group: g,
    keys: PERMISSIONS.filter((p) => p.group === g && keys.has(p.key)).map((p) => p.key as PermissionKey),
  })).filter((g) => g.keys.length > 0);
}

export default function RolesPage() {
  const { t } = useTranslation();
  const [params, setParams] = useSearchParams();
  const users = useUsers(true);
  const roles = useRoles();
  const tab = params.get('tab') === 'matrix' ? 'matrix' : 'roles';

  if (users.loading || roles.loading) return <Loading />;

  return (
    <div className="page">
      <div className="page-header">
        <div>
          <h1>{t('roles.title')}</h1>
          <div className="subtitle">{t('roles.subtitle')}</div>
        </div>
      </div>
      <ErrorText message={users.error ?? roles.error} />
      <MigrationBanner users={users.data} roles={roles.data} />
      <div style={{ marginBottom: 16 }}>
        <Segmented
          value={tab}
          onChange={(v) => setParams(v === 'matrix' ? { tab: 'matrix' } : {})}
          options={[
            { value: 'roles', label: t('roles.tabRoles'), icon: 'badge' },
            { value: 'matrix', label: t('roles.tabMatrix'), icon: 'table_view' },
          ]}
        />
      </div>
      {tab === 'roles' ? (
        <RolesTab roles={roles.data} users={users.data} />
      ) : (
        <MatrixTab roles={roles.data} users={users.data} initialUser={params.get('user')} />
      )}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Roles x permissions, one table per scope
// ---------------------------------------------------------------------------

function RolesTab({ roles, users }: { roles: Role[]; users: UserDoc[] }) {
  const { t } = useTranslation();
  const { perms } = useSession();
  const errorMessage = useErrorMessage();
  const [draft, setDraft] = useState<Record<string, PermissionKey[]>>({});
  const [editing, setEditing] = useState<{ role: Role | null; scope: RoleScope } | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const dirty = Object.keys(draft).filter((id) => {
    const r = roles.find((x) => x.id === id);
    return r && draft[id].join() !== cleanPermissions(r.permissions, r.scope).join();
  });

  const toggle = (r: Role, key: PermissionKey) => {
    const current = draft[r.id] ?? r.permissions;
    const next = current.includes(key) ? current.filter((k) => k !== key) : [...current, key];
    setDraft({ ...draft, [r.id]: cleanPermissions(next, r.scope) });
    setNotice(null);
  };

  async function save() {
    setBusy(true);
    setError(null);
    try {
      const inputs = dirty.map((id) => {
        const r = roles.find((x) => x.id === id)!;
        return { id, name: r.name, description: r.description, scope: r.scope, permissions: draft[id] };
      });
      const count = await saveRoles(inputs, roles, users, (u) => perms.canManageUser(u));
      setDraft({});
      setNotice(count > 0 ? t('roles.saved', { count }) : t('roles.savedNoUsers'));
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="stack" style={{ gap: 16 }}>
      <M3Card title={t('roles.ranksTitle')}>
        <p className="muted small" style={{ marginTop: 0 }}>
          {t('roles.ranksText')}
        </p>
        <div className="row">
          {(['superadmin', 'admin'] as const).map((r) => (
            <StatusChip key={r} tone="primary" icon="shield_person">
              {t(`roles.rank.${r}`)} · {users.filter((u) => !u.mergedInto && rankOf(u.globalRole) === r).length}
            </StatusChip>
          ))}
        </div>
      </M3Card>
      {notice && <Alert tone="success">{notice}</Alert>}
      <ErrorText message={error} />
      {SCOPES.map((scope) => (
        <ScopeRolesTable
          key={scope}
          scope={scope}
          roles={roles.filter((r) => r.scope === scope)}
          users={users}
          draft={draft}
          onToggle={toggle}
          onEdit={(role) => setEditing({ role, scope })}
          onCreate={() => setEditing({ role: null, scope })}
        />
      ))}
      {dirty.length > 0 && (
        <div className="save-bar">
          <span className="grow">{t('roles.saveChanges', { count: dirty.length })}</span>
          <Button variant="text" onClick={() => setDraft({})} disabled={busy}>
            {t('roles.discard')}
          </Button>
          <Button variant="filled" icon="save" onClick={() => void save()} disabled={busy}>
            {busy ? t('common.saving') : t('roles.saveChanges', { count: dirty.length })}
          </Button>
        </div>
      )}
      {editing && (
        <RoleModal
          role={editing.role}
          scope={editing.scope}
          roles={roles}
          users={users}
          onClose={() => setEditing(null)}
        />
      )}
    </div>
  );
}

function ScopeRolesTable({
  scope,
  roles,
  users,
  draft,
  onToggle,
  onEdit,
  onCreate,
}: {
  scope: RoleScope;
  roles: Role[];
  users: UserDoc[];
  draft: Record<string, PermissionKey[]>;
  onToggle: (r: Role, key: PermissionKey) => void;
  onEdit: (r: Role) => void;
  onCreate: () => void;
}) {
  const { t } = useTranslation();
  const { labels } = useSession();
  const entity = useEntityLabels();
  const groups = groupsFor(scope);
  const title = t(`roles.scope.${scope}`, { community: labels.communityLower, campaign: labels.campaignLower });

  return (
    <div className="table-card">
      <div className="table-toolbar">
        <div>
          <h2>{title}</h2>
          <div className="muted small">{t(`roles.scopeHint.${scope}`, entity)}</div>
        </div>
        <Button variant="tonal" small icon="add" onClick={onCreate}>
          {t('roles.newRole')}
        </Button>
      </div>
      <div className="table-scroll">
        <table className="perm-table">
          <thead>
            <tr>
              <th className="sticky-col">{t('roles.permission')}</th>
              {roles.map((r) => (
                <th key={r.id} className="center">
                  <button type="button" className="link-button" onClick={() => onEdit(r)} title={r.description}>
                    {r.name}
                  </button>
                  <div className="muted xsmall">{t('roles.usersCount', { count: usersWithRole(r.id, users).length })}</div>
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {groups.map((g) => (
              <GroupRows key={g.group} label={t(`roles.group.${g.group}`, entity)} span={roles.length + 1}>
                {g.keys.map((key) => (
                  <tr key={key}>
                    <td className="sticky-col">
                      <div>{t(`roles.perm.${key}`, entity)}</div>
                      <div className="muted xsmall">{t(`roles.permHint.${key}`, entity)}</div>
                    </td>
                    {roles.map((r) => {
                      const list = draft[r.id] ?? r.permissions;
                      return (
                        <td key={r.id} className="center">
                          <input
                            type="checkbox"
                            checked={list.includes(key)}
                            aria-label={`${r.name}: ${t(`roles.perm.${key}`, entity)}`}
                            onChange={() => onToggle(r, key)}
                          />
                        </td>
                      );
                    })}
                  </tr>
                ))}
              </GroupRows>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

function GroupRows({ label, span, children }: { label: string; span: number; children: ReactNode }) {
  return (
    <>
      <tr className="group-row">
        <td colSpan={span}>{label}</td>
      </tr>
      {children}
    </>
  );
}

function RoleModal({
  role,
  scope,
  roles,
  users,
  onClose,
}: {
  role: Role | null;
  scope: RoleScope;
  roles: Role[];
  users: UserDoc[];
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const { perms, labels } = useSession();
  const errorMessage = useErrorMessage();
  const [name, setName] = useState(role?.name ?? '');
  const [description, setDescription] = useState(role?.description ?? '');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const holders = role ? usersWithRole(role.id, users) : [];

  async function submit() {
    if (!name.trim()) return setError(t('errors.required'));
    setBusy(true);
    setError(null);
    try {
      await saveRoles(
        [{ id: role?.id, name, description, scope, permissions: role?.permissions ?? [] }],
        roles,
        users,
        (u) => perms.canManageUser(u),
      );
      onClose();
    } catch (e) {
      setError(errorMessage(e));
      setBusy(false);
    }
  }

  async function remove() {
    if (!role) return;
    if (holders.length > 0) return setError(t('roles.deleteInUse'));
    if (!window.confirm(t('common.deleteConfirm', { name: role.name }))) return;
    setBusy(true);
    try {
      await deleteRole(role);
      onClose();
    } catch (e) {
      setError(errorMessage(e));
      setBusy(false);
    }
  }

  return (
    <M3Modal
      open
      icon="badge"
      title={role ? t('roles.editRole') : t('roles.newRole')}
      onClose={onClose}
      footer={
        <>
          {role && !role.system && (
            <Button variant="text" danger icon="delete" onClick={() => void remove()} disabled={busy}>
              {t('common.delete')}
            </Button>
          )}
          <span className="spacer" />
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
        <div className="row">
          <StatusChip icon="category">
            {t(`roles.scope.${scope}`, { community: labels.communityLower, campaign: labels.campaignLower })}
          </StatusChip>
          {role?.system && <StatusChip>{t('roles.builtInChip')}</StatusChip>}
          {role && <StatusChip icon="group">{t('roles.usersCount', { count: holders.length })}</StatusChip>}
        </div>
        <Field label={t('roles.roleName')}>
          <input value={name} maxLength={60} onChange={(e) => setName(e.target.value)} />
        </Field>
        <Field label={t('common.description')}>
          <textarea value={description} maxLength={300} onChange={(e) => setDescription(e.target.value)} />
        </Field>
        <ErrorText message={error} />
      </div>
    </M3Modal>
  );
}

// ---------------------------------------------------------------------------
// Users x permissions for one scope; editing a cell makes the user's
// assignment for that scope "custom".
// ---------------------------------------------------------------------------

type ScopeKey = string; // 'org' | 'c:<communityId>' | 'k:<campaignId>'

interface CellDraft {
  roleId: string;
  list: PermissionKey[];
}

function scopeInfo(key: ScopeKey, campaigns: Campaign[]) {
  if (key === 'org') return { scope: 'org' as const, id: '', communityId: '' };
  const [kind, id] = [key.slice(0, 1), key.slice(2)];
  if (kind === 'c') return { scope: 'community' as const, id, communityId: id };
  return { scope: 'campaign' as const, id, communityId: campaigns.find((c) => c.id === id)?.communityId ?? '' };
}

function MatrixTab({ roles, users, initialUser }: { roles: Role[]; users: UserDoc[]; initialUser: string | null }) {
  const { t } = useTranslation();
  const { perms, settings, labels, intermediateEnabled } = useSession();
  const errorMessage = useErrorMessage();
  const entity = useEntityLabels();
  const communities = useVisibleCommunities();
  const campaigns = useAccessibleCampaigns();
  const [scopeKey, setScopeKey] = useState<ScopeKey>('org');
  const [mode, setMode] = useState<'granted' | 'everyone'>(initialUser ? 'everyone' : 'granted');
  const [picked, setPicked] = useState<Set<string>>(() => new Set(initialUser ? [initialUser] : []));
  const [search, setSearch] = useState('');
  const [draft, setDraft] = useState<Record<string, Record<ScopeKey, CellDraft>>>({});
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const info = scopeInfo(scopeKey, campaigns.data);
  const groups = groupsFor(info.scope);
  const keys = groups.flatMap((g) => g.keys);
  const byRole = useMemo(() => new Map(roles.map((r) => [r.id, r])), [roles]);
  const main = users.filter((u) => !u.mergedInto);

  const stored = (u: UserDoc): CellDraft => {
    const g = u.grants;
    if (info.scope === 'org') return { roleId: u.orgRoleId ?? '', list: g?.org ?? [] };
    if (info.scope === 'community') return { roleId: u.communities[info.id] ?? '', list: g?.communities[info.id] ?? [] };
    return { roleId: u.campaigns[info.id] ?? '', list: g?.campaigns[info.id] ?? [] };
  };
  const cell = (u: UserDoc) => draft[u.id]?.[scopeKey] ?? stored(u);
  const inherited = (u: UserDoc, key: PermissionKey): string | null => {
    if (info.scope === 'org') return null;
    if (u.grants?.org.includes(key)) return t('roles.viaOrg');
    if (info.scope === 'campaign' && u.grants?.communities[info.communityId]?.includes(key)) {
      return t('roles.viaCommunity', { community: labels.communityLower });
    }
    return null;
  };

  const q = search.trim().toLocaleLowerCase();
  const rows = main
    .filter((u) => (picked.size > 0 ? picked.has(u.id) : true))
    .filter((u) => !q || u.displayName.toLocaleLowerCase().includes(q) || u.email.toLocaleLowerCase().includes(q))
    .filter((u) => picked.size > 0 || mode === 'everyone' || rankOf(u.globalRole) !== 'member' || cell(u).list.length > 0)
    .sort((a, b) => a.displayName.localeCompare(b.displayName));

  const setCell = (u: UserDoc, next: CellDraft) => {
    setDraft({ ...draft, [u.id]: { ...(draft[u.id] ?? {}), [scopeKey]: next } });
    setNotice(null);
  };
  const toggle = (u: UserDoc, key: PermissionKey) => {
    const c = cell(u);
    const list = c.list.includes(key) ? c.list.filter((k) => k !== key) : [...c.list, key];
    setCell(u, { roleId: CUSTOM_ROLE, list: cleanPermissions(list, info.scope) });
  };
  const pickRole = (u: UserDoc, roleId: string) => {
    const role = byRole.get(roleId);
    setCell(u, {
      roleId,
      list: roleId === CUSTOM_ROLE ? stored(u).list : role ? cleanPermissions(role.permissions, info.scope) : [],
    });
  };

  const changedUsers = Object.keys(draft).filter((id) =>
    Object.entries(draft[id]).some(([sk, c]) => {
      const u = users.find((x) => x.id === id);
      if (!u) return false;
      const prevInfo = scopeInfo(sk, campaigns.data);
      const prev =
        prevInfo.scope === 'org'
          ? { roleId: u.orgRoleId ?? '', list: u.grants?.org ?? [] }
          : prevInfo.scope === 'community'
            ? { roleId: u.communities[prevInfo.id] ?? '', list: u.grants?.communities[prevInfo.id] ?? [] }
            : { roleId: u.campaigns[prevInfo.id] ?? '', list: u.grants?.campaigns[prevInfo.id] ?? [] };
      return prev.roleId !== c.roleId || prev.list.join() !== c.list.join();
    }),
  );

  async function save() {
    setBusy(true);
    setError(null);
    try {
      const changes: { user: UserDoc; change: AccessChange }[] = changedUsers.map((id) => {
        const user = users.find((u) => u.id === id)!;
        const a = assignmentsOf(user);
        const assignments = { orgRoleId: a.orgRoleId, communities: { ...a.communities }, campaigns: { ...a.campaigns } };
        const custom: AccessChange['custom'] = { communities: {}, campaigns: {} };
        for (const [sk, c] of Object.entries(draft[id])) {
          const s = scopeInfo(sk, campaigns.data);
          if (s.scope === 'org') {
            assignments.orgRoleId = c.roleId;
            if (c.roleId === CUSTOM_ROLE) custom.org = c.list;
          } else {
            const target = s.scope === 'community' ? assignments.communities : assignments.campaigns;
            const customTarget = s.scope === 'community' ? custom.communities! : custom.campaigns!;
            // An empty hand-made list is "no access" for that scope.
            if (!c.roleId || (c.roleId === CUSTOM_ROLE && c.list.length === 0)) delete target[s.id];
            else target[s.id] = c.roleId;
            if (c.roleId === CUSTOM_ROLE) customTarget[s.id] = c.list;
          }
        }
        if (assignments.orgRoleId === CUSTOM_ROLE && custom.org?.length === 0) assignments.orgRoleId = '';
        return { user, change: { rank: rankOf(user.globalRole), assignments, custom } };
      });
      await saveManyAccess(changes, roleMap(roles));
      setDraft({});
      setNotice(t('roles.saved', { count: changes.length }));
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  }

  const changeScope = (next: ScopeKey) => setScopeKey(next);

  return (
    <div className="stack" style={{ gap: 16 }}>
      <Alert tone="info" icon="tips_and_updates">
        {t('roles.matrixHint')}
      </Alert>
      {notice && <Alert tone="success">{notice}</Alert>}
      <ErrorText message={error} />
      <div className="table-card">
        <div className="table-toolbar">
          <div className="row">
            <label className="row" style={{ gap: 8 }}>
              <span className="muted small">{t('roles.matrixScope')}</span>
              <select value={scopeKey} onChange={(e) => changeScope(e.target.value)} style={{ minWidth: 220 }}>
                <option value="org">{settings?.name ?? t('roles.scope.org')}</option>
                {intermediateEnabled && communities.data.length > 0 && (
                  <optgroup label={labels.communities}>
                    {communities.data.map((c) => (
                      <option key={c.id} value={`c:${c.id}`}>
                        {c.name}
                      </option>
                    ))}
                  </optgroup>
                )}
                {!intermediateEnabled && communities.defaultCommunity && (
                  <option value={`c:${communities.defaultCommunity.id}`}>
                    {t('roles.scope.community', { community: labels.communityLower })}
                  </option>
                )}
                {campaigns.data.length > 0 && (
                  <optgroup label={labels.campaigns}>
                    {campaigns.data.map((c) => (
                      <option key={c.id} value={`k:${c.id}`}>
                        {c.name}
                      </option>
                    ))}
                  </optgroup>
                )}
              </select>
            </label>
            <Segmented
              value={mode}
              onChange={setMode}
              options={[
                { value: 'granted', label: t('roles.matrixAll') },
                { value: 'everyone', label: t('roles.matrixEveryone') },
              ]}
            />
            <UserPicker users={main} picked={picked} onChange={setPicked} />
          </div>
          <input
            type="search"
            value={search}
            placeholder={t('roles.searchUser')}
            onChange={(e) => setSearch(e.target.value)}
            style={{ maxWidth: 220, height: 36 }}
          />
        </div>
        {rows.length === 0 ? (
          <p className="muted" style={{ padding: 16 }}>
            {t('roles.matrixEmpty')}
          </p>
        ) : (
          <div className="table-scroll">
            <table className="perm-table matrix">
              <thead>
                <tr>
                  <th className="sticky-col" rowSpan={2}>
                    {t('roles.matrixUsers')}
                  </th>
                  <th rowSpan={2}>{t('roles.roleColumn')}</th>
                  {groups.map((g) => (
                    <th key={g.group} colSpan={g.keys.length} className="center group-head">
                      {t(`roles.group.${g.group}`, entity)}
                    </th>
                  ))}
                </tr>
                <tr>
                  {keys.map((key) => (
                    <th key={key} className="perm-head" title={t(`roles.permHint.${key}`, entity)}>
                      <span>{t(`roles.perm.${key}`, entity)}</span>
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {rows.map((u) => {
                  const rank = rankOf(u.globalRole);
                  const editable = rank === 'member' && perms.canManageUser(u);
                  const c = cell(u);
                  const changed = !!draft[u.id]?.[scopeKey];
                  return (
                    <tr key={u.id} className={changed ? 'changed' : undefined}>
                      <td className="sticky-col">
                        <div className="ellipsis" style={{ maxWidth: 200 }}>
                          {u.displayName}
                        </div>
                        <div className="muted xsmall ellipsis" style={{ maxWidth: 200 }}>
                          {u.email}
                        </div>
                      </td>
                      <td>
                        {rank !== 'member' ? (
                          <StatusChip tone="primary" icon="shield_person">
                            {t(`roles.rank.${rank}`)}
                          </StatusChip>
                        ) : (
                          <RoleSelect
                            scope={info.scope}
                            value={c.roleId}
                            roles={roles}
                            disabled={!editable}
                            width={170}
                            onChange={(v) => pickRole(u, v)}
                          />
                        )}
                      </td>
                      {keys.map((key) => {
                        const via = rank !== 'member' ? t('roles.adminRow') : inherited(u, key);
                        const checked = !!via || c.list.includes(key);
                        return (
                          <td key={key} className={`center${via ? ' inherited' : ''}`} title={via ?? undefined}>
                            <input
                              type="checkbox"
                              checked={checked}
                              disabled={!editable || !!via}
                              aria-label={`${u.displayName}: ${t(`roles.perm.${key}`, entity)}`}
                              onChange={() => toggle(u, key)}
                            />
                          </td>
                        );
                      })}
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>
      {changedUsers.length > 0 && (
        <div className="save-bar">
          <span className="grow">{t('roles.saveChanges', { count: changedUsers.length })}</span>
          <Button variant="text" onClick={() => setDraft({})} disabled={busy}>
            {t('roles.discard')}
          </Button>
          <Button variant="filled" icon="save" onClick={() => void save()} disabled={busy}>
            {busy ? t('common.saving') : t('roles.saveChanges', { count: changedUsers.length })}
          </Button>
        </div>
      )}
    </div>
  );
}

/** Drop-down checklist to choose which people the matrix shows. */
function UserPicker({
  users,
  picked,
  onChange,
}: {
  users: UserDoc[];
  picked: Set<string>;
  onChange: (next: Set<string>) => void;
}) {
  const { t } = useTranslation();
  const [filter, setFilter] = useState('');
  const q = filter.trim().toLocaleLowerCase();
  return (
    <details className="picker">
      <summary className="btn sm">
        {t('roles.matrixPick')}
        {picked.size > 0 && ` · ${picked.size}`}
      </summary>
      <div className="picker-panel">
        <input type="search" value={filter} placeholder={t('roles.searchUser')} onChange={(e) => setFilter(e.target.value)} />
        <ul className="list">
          {users
            .filter((u) => !q || u.displayName.toLocaleLowerCase().includes(q) || u.email.toLocaleLowerCase().includes(q))
            .sort((a, b) => a.displayName.localeCompare(b.displayName))
            .map((u) => (
              <li key={u.id}>
                <label className="check" style={{ width: '100%' }}>
                  <input
                    type="checkbox"
                    checked={picked.has(u.id)}
                    onChange={() => {
                      const next = new Set(picked);
                      if (next.has(u.id)) next.delete(u.id);
                      else next.add(u.id);
                      onChange(next);
                    }}
                  />
                  <span className="ellipsis">{u.displayName}</span>
                </label>
              </li>
            ))}
        </ul>
        {picked.size > 0 && (
          <Button variant="text" small onClick={() => onChange(new Set())}>
            {t('movements.clearFilters')}
          </Button>
        )}
      </div>
    </details>
  );
}
