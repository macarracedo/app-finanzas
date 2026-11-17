// Catalog of granular permissions, the built-in roles and how a user's role
// assignments are compiled into the `grants` the security rules check.
//
// Scopes: a permission granted at the organization level applies everywhere;
// at a community, to that community and its campaigns; at a campaign, to that
// campaign only. Some permissions only make sense organization-wide.
//
// Keep PERMISSION_KEYS in sync with PERMS in firestore.rules.

export type RoleScope = 'org' | 'community' | 'campaign';

export const PERMISSION_GROUPS = ['bank', 'campaigns', 'budget', 'movements', 'people', 'organization'] as const;
export type PermissionGroup = (typeof PERMISSION_GROUPS)[number];

export const PERMISSIONS = [
  { key: 'bank.read', group: 'bank', scopes: ['org'] },
  { key: 'bank.edit', group: 'bank', scopes: ['org'] },
  { key: 'bank.reconcile', group: 'bank', scopes: ['org'] },
  { key: 'campaigns.read', group: 'campaigns', scopes: ['org', 'community'] },
  { key: 'campaigns.create', group: 'campaigns', scopes: ['org', 'community'] },
  { key: 'campaigns.edit', group: 'campaigns', scopes: ['org', 'community', 'campaign'] },
  { key: 'campaigns.delete', group: 'campaigns', scopes: ['org', 'community', 'campaign'] },
  { key: 'budget.read', group: 'budget', scopes: ['org', 'community', 'campaign'] },
  { key: 'budget.edit', group: 'budget', scopes: ['org', 'community', 'campaign'] },
  { key: 'movements.read', group: 'movements', scopes: ['org', 'community', 'campaign'] },
  { key: 'movements.create', group: 'movements', scopes: ['org', 'community', 'campaign'] },
  { key: 'movements.edit', group: 'movements', scopes: ['org', 'community', 'campaign'] },
  { key: 'movements.delete', group: 'movements', scopes: ['org', 'community', 'campaign'] },
  { key: 'movements.review', group: 'movements', scopes: ['org', 'community', 'campaign'] },
  { key: 'payers.manage', group: 'people', scopes: ['org', 'community'] },
  { key: 'payers.verify', group: 'people', scopes: ['org'] },
  { key: 'communities.manage', group: 'organization', scopes: ['org'] },
  { key: 'settings.manage', group: 'organization', scopes: ['org'] },
  { key: 'drive.sync', group: 'organization', scopes: ['org'] },
] as const satisfies readonly { key: string; group: PermissionGroup; scopes: readonly RoleScope[] }[];

export type PermissionKey = (typeof PERMISSIONS)[number]['key'];
export const PERMISSION_KEYS: PermissionKey[] = PERMISSIONS.map((p) => p.key);

/** Permissions that can be granted at a given scope, in catalog order. */
export function permissionsForScope(scope: RoleScope): PermissionKey[] {
  return PERMISSIONS.filter((p) => (p.scopes as readonly RoleScope[]).includes(scope)).map((p) => p.key);
}

export function isPermissionKey(v: string): v is PermissionKey {
  return (PERMISSION_KEYS as string[]).includes(v);
}

/** Effective permissions of a user, written by admins and read by the rules. */
export interface Grants {
  org: PermissionKey[];
  communities: Record<string, PermissionKey[]>;
  campaigns: Record<string, PermissionKey[]>;
  /** Union of every list above ("has it somewhere"). */
  any: PermissionKey[];
}

export const EMPTY_GRANTS: Grants = { org: [], communities: {}, campaigns: {}, any: [] };

/** Assignment value meaning "permissions edited by hand for this user". */
export const CUSTOM_ROLE = 'custom';

export interface RoleDef {
  id: string;
  name: string;
  description: string;
  scope: RoleScope;
  permissions: PermissionKey[];
  system: boolean;
}

export interface Assignments {
  orgRoleId: string;
  communities: Record<string, string>;
  campaigns: Record<string, string>;
}

/** Built-in roles (they mirror the original fixed roles). Names are i18n keys. */
export const BUILT_IN_ROLES: { id: string; scope: RoleScope; permissions: PermissionKey[] }[] = [
  { id: 'board_viewer', scope: 'org', permissions: ['bank.read', 'campaigns.read', 'budget.read', 'movements.read'] },
  {
    id: 'treasurer',
    scope: 'community',
    permissions: [
      'campaigns.read',
      'campaigns.create',
      'campaigns.edit',
      'budget.read',
      'budget.edit',
      'movements.read',
      'movements.create',
      'movements.edit',
      'movements.delete',
      'movements.review',
      'payers.manage',
    ],
  },
  { id: 'staff', scope: 'community', permissions: ['campaigns.read', 'budget.read', 'movements.read', 'movements.create'] },
  { id: 'community_viewer', scope: 'community', permissions: ['campaigns.read', 'budget.read', 'movements.read'] },
  {
    id: 'manager',
    scope: 'campaign',
    permissions: [
      'campaigns.edit',
      'budget.read',
      'budget.edit',
      'movements.read',
      'movements.create',
      'movements.edit',
      'movements.delete',
      'movements.review',
    ],
  },
  { id: 'volunteer', scope: 'campaign', permissions: ['budget.read', 'movements.create'] },
  { id: 'campaign_viewer', scope: 'campaign', permissions: ['budget.read', 'movements.read'] },
];

const ORDER = new Map(PERMISSION_KEYS.map((k, i) => [k, i]));

/** Valid, unique permissions for the scope, in catalog order. */
export function cleanPermissions(list: readonly string[], scope: RoleScope): PermissionKey[] {
  const allowed = new Set(permissionsForScope(scope));
  return Array.from(new Set(list))
    .filter((k): k is PermissionKey => isPermissionKey(k) && allowed.has(k))
    .sort((a, b) => ORDER.get(a)! - ORDER.get(b)!);
}

/**
 * Compiles role assignments into grants. Assignments set to CUSTOM_ROLE keep
 * the permissions already granted (`previous`); unknown roles grant nothing.
 */
export function compileGrants(a: Assignments, roles: Map<string, RoleDef>, previous: Grants = EMPTY_GRANTS): Grants {
  const resolve = (roleId: string, scope: RoleScope, prev: PermissionKey[] | undefined): PermissionKey[] => {
    if (!roleId) return [];
    if (roleId === CUSTOM_ROLE) return cleanPermissions(prev ?? [], scope);
    const role = roles.get(roleId);
    return role && role.scope === scope ? cleanPermissions(role.permissions, scope) : [];
  };
  const org = resolve(a.orgRoleId, 'org', previous.org);
  const communities: Record<string, PermissionKey[]> = {};
  for (const [id, roleId] of Object.entries(a.communities)) {
    const list = resolve(roleId, 'community', previous.communities[id]);
    if (list.length) communities[id] = list;
  }
  const campaigns: Record<string, PermissionKey[]> = {};
  for (const [id, roleId] of Object.entries(a.campaigns)) {
    const list = resolve(roleId, 'campaign', previous.campaigns[id]);
    if (list.length) campaigns[id] = list;
  }
  const all = new Set<PermissionKey>([...org, ...Object.values(communities).flat(), ...Object.values(campaigns).flat()]);
  return { org, communities, campaigns, any: PERMISSION_KEYS.filter((k) => all.has(k)) };
}

/** Assignments with every role id that no longer exists (or has another scope) removed. */
export function pruneAssignments(a: Assignments, roles: Map<string, RoleDef>): Assignments {
  const ok = (roleId: string, scope: RoleScope) => roleId === CUSTOM_ROLE || roles.get(roleId)?.scope === scope;
  return {
    orgRoleId: a.orgRoleId && ok(a.orgRoleId, 'org') ? a.orgRoleId : '',
    communities: Object.fromEntries(Object.entries(a.communities).filter(([, r]) => ok(r, 'community'))),
    campaigns: Object.fromEntries(Object.entries(a.campaigns).filter(([, r]) => ok(r, 'campaign'))),
  };
}

/** Role ids used before granular permissions existed, mapped to the built-in roles. */
const LEGACY_COMMUNITY: Record<string, string> = { treasurer: 'treasurer', staff: 'staff', viewer: 'community_viewer' };
const LEGACY_CAMPAIGN: Record<string, string> = { manager: 'manager', volunteer: 'volunteer', viewer: 'campaign_viewer' };

export interface LegacyUser {
  globalRole: string;
  orgRoleId?: string;
  communities: Record<string, string>;
  campaigns: Record<string, string>;
}

/** Converts a pre-roles profile (globalRole board_viewer, fixed role names) into assignments. */
export function legacyAssignments(u: LegacyUser): { rank: 'superadmin' | 'admin' | 'member'; assignments: Assignments } {
  const rank = u.globalRole === 'superadmin' || u.globalRole === 'admin' ? u.globalRole : 'member';
  const map = (src: Record<string, string>, legacy: Record<string, string>) =>
    Object.fromEntries(Object.entries(src).map(([id, r]) => [id, legacy[r] ?? r]));
  return {
    rank,
    assignments: {
      orgRoleId: u.orgRoleId || (u.globalRole === 'board_viewer' ? 'board_viewer' : ''),
      communities: map(u.communities, LEGACY_COMMUNITY),
      campaigns: map(u.campaigns, LEGACY_CAMPAIGN),
    },
  };
}

/** True when the grants of a scope entry differ from what its role would give. */
export function sameList(a: readonly string[], b: readonly string[]): boolean {
  return a.length === b.length && a.every((x, i) => x === b[i]);
}
