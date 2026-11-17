// Roles, user access and account merging (admins). Effective permissions are
// compiled into each user's `grants`, which the security rules check, so any
// change to a role is propagated to the users that hold it.
import {
  deleteDoc,
  getDoc,
  getDocs,
  query,
  serverTimestamp,
  setDoc,
  where,
  writeBatch,
  type DocumentReference,
  type WriteBatch,
} from 'firebase/firestore';
import type { TFunction } from 'i18next';
import { db } from '../../firebase';
import { col, ref } from '../../data';
import {
  BUILT_IN_ROLES,
  CUSTOM_ROLE,
  EMPTY_GRANTS,
  cleanPermissions,
  compileGrants,
  legacyAssignments,
  pruneAssignments,
  type Assignments,
  type Grants,
  type PermissionKey,
  type RoleDef,
  type RoleScope,
} from '../../lib/permissionCatalog';
import { rankOf, type Rank } from '../../lib/permissions';
import type { FinancialProfile, Role, UserDoc } from '../../types';

export function roleMap(roles: Role[]): Map<string, RoleDef> {
  return new Map(roles.map((r) => [r.id, r]));
}

/** Built-in role documents, named in the organization's language. */
export function builtInRoleDocs(t: TFunction) {
  return BUILT_IN_ROLES.map((r) => ({
    id: r.id,
    data: {
      name: t(`roles.builtIn.${r.id}.name` as never) as string,
      description: t(`roles.builtIn.${r.id}.description` as never) as string,
      scope: r.scope,
      permissions: r.permissions,
      system: true,
      updatedAt: serverTimestamp(),
    },
  }));
}

/** Adds to a batch the built-in roles that are missing. */
export function addMissingBuiltIns(batch: WriteBatch, t: TFunction, existing: Set<string>) {
  for (const r of builtInRoleDocs(t)) if (!existing.has(r.id)) batch.set(ref.role(r.id), r.data);
}

export function assignmentsOf(u: UserDoc): Assignments {
  return { orgRoleId: u.orgRoleId ?? '', communities: u.communities, campaigns: u.campaigns };
}

/** Profiles that still use the fixed roles from before granular permissions. */
export function needsMigration(u: UserDoc): boolean {
  return !u.mergedInto && (u.grants === undefined || u.globalRole === 'board_viewer');
}

interface Commit {
  batch: WriteBatch;
  count: number;
}

/** Writes in batches of `size` (each write is validated against a few documents). */
async function inBatches<T>(items: T[], size: number, add: (b: WriteBatch, item: T) => void) {
  for (let i = 0; i < items.length; i += size) {
    const c: Commit = { batch: writeBatch(db), count: 0 };
    for (const item of items.slice(i, i + size)) {
      add(c.batch, item);
      c.count += 1;
    }
    if (c.count) await c.batch.commit();
  }
}

/**
 * First step after this update: creates the missing built-in roles and moves
 * every old profile (fixed roles) to assignments + compiled grants.
 * `canWrite` filters the users the current admin may change.
 */
export async function migrateToRoles(
  t: TFunction,
  roles: Role[],
  users: UserDoc[],
  canWrite: (u: UserDoc) => boolean,
): Promise<number> {
  const existing = new Set(roles.map((r) => r.id));
  const seed = writeBatch(db);
  addMissingBuiltIns(seed, t, existing);
  await seed.commit();
  const all = roleMap([
    ...roles,
    ...builtInRoleDocs(t)
      .filter((r) => !existing.has(r.id))
      .map((r) => ({ ...r.data, id: r.id, updatedAt: null as never }) as Role),
  ]);
  const pending = users.filter((u) => needsMigration(u) && canWrite(u));
  await inBatches(pending, 100, (b, u) => {
    const { rank, assignments } = legacyAssignments(u);
    const a = pruneAssignments(assignments, all);
    b.update(ref.user(u.id), {
      globalRole: rank,
      orgRoleId: a.orgRoleId,
      communities: a.communities,
      campaigns: a.campaigns,
      grants: compileGrants(a, all, u.grants ?? EMPTY_GRANTS),
    });
  });
  return pending.length;
}

export interface AccessChange {
  rank: Rank;
  assignments: Assignments;
  /** Hand-edited permissions for the scopes assigned to CUSTOM_ROLE. */
  custom?: Partial<Grants>;
}

/** Grants for a user, taking hand-edited (custom) scopes from `custom` or the current grants. */
export function grantsFor(change: AccessChange, roles: Map<string, RoleDef>, current: Grants | undefined): Grants {
  const prev = current ?? EMPTY_GRANTS;
  const base: Grants = {
    org: change.custom?.org ?? prev.org,
    communities: { ...prev.communities, ...(change.custom?.communities ?? {}) },
    campaigns: { ...prev.campaigns, ...(change.custom?.campaigns ?? {}) },
    any: [],
  };
  return compileGrants(change.assignments, roles, base);
}

export function accessPatch(change: AccessChange, roles: Map<string, RoleDef>, current: UserDoc) {
  const assignments = pruneAssignments(change.assignments, roles);
  return {
    globalRole: change.rank,
    orgRoleId: assignments.orgRoleId,
    communities: assignments.communities,
    campaigns: assignments.campaigns,
    grants: grantsFor({ ...change, assignments }, roles, current.grants),
  };
}

export async function saveUserAccess(user: UserDoc, change: AccessChange, roles: Map<string, RoleDef>) {
  const batch = writeBatch(db);
  batch.update(ref.user(user.id), accessPatch(change, roles, user));
  await batch.commit();
}

/** Saves several users at once (permission matrix). */
export async function saveManyAccess(changes: { user: UserDoc; change: AccessChange }[], roles: Map<string, RoleDef>) {
  await inBatches(changes, 200, (b, { user, change }) => b.update(ref.user(user.id), accessPatch(change, roles, user)));
}

/** Users whose grants depend on `roleId`, recompiled with the new role definitions. */
async function propagate(roleId: string, roles: Map<string, RoleDef>, users: UserDoc[], canWrite: (u: UserDoc) => boolean) {
  const affected = users.filter(
    (u) =>
      canWrite(u) &&
      rankOf(u.globalRole) === 'member' &&
      !u.mergedInto &&
      (u.orgRoleId === roleId ||
        Object.values(u.communities).includes(roleId) ||
        Object.values(u.campaigns).includes(roleId)),
  );
  await inBatches(affected, 200, (b, u) => {
    const a = pruneAssignments(assignmentsOf(u), roles);
    b.update(ref.user(u.id), {
      orgRoleId: a.orgRoleId,
      communities: a.communities,
      campaigns: a.campaigns,
      grants: compileGrants(a, roles, u.grants ?? EMPTY_GRANTS),
    });
  });
  return affected.length;
}

export interface RoleInput {
  id?: string;
  name: string;
  description: string;
  scope: RoleScope;
  permissions: PermissionKey[];
}

export function roleIdFrom(name: string, taken: Set<string>): string {
  const base =
    name
      .toLowerCase()
      .normalize('NFD')
      .replace(/[̀-ͯ]/g, '')
      .replace(/[^a-z0-9]+/g, '_')
      .replace(/^_+|_+$/g, '')
      .slice(0, 30) || 'rol';
  let id = base === CUSTOM_ROLE ? `${base}_1` : base;
  for (let i = 2; taken.has(id); i += 1) id = `${base}_${i}`;
  return id;
}

/** Creates or updates roles and propagates the changes to their users. */
export async function saveRoles(
  inputs: RoleInput[],
  current: Role[],
  users: UserDoc[],
  canWrite: (u: UserDoc) => boolean,
): Promise<number> {
  const taken = new Set(current.map((r) => r.id));
  const next = new Map<string, RoleDef>(roleMap(current));
  const changed: string[] = [];
  for (const input of inputs) {
    const id = input.id ?? roleIdFrom(input.name, taken);
    taken.add(id);
    const old = current.find((r) => r.id === id);
    const permissions = cleanPermissions(input.permissions, input.scope);
    await setDoc(ref.role(id), {
      name: input.name.trim().slice(0, 60),
      description: input.description.trim().slice(0, 300),
      scope: old?.scope ?? input.scope,
      permissions,
      system: old?.system ?? false,
      updatedAt: serverTimestamp(),
    });
    next.set(id, { id, name: input.name, description: input.description, scope: old?.scope ?? input.scope, permissions, system: old?.system ?? false });
    changed.push(id);
  }
  let count = 0;
  for (const id of changed) count += await propagate(id, next, users, canWrite);
  return count;
}

export async function deleteRole(role: Role) {
  await deleteDoc(ref.role(role.id));
}

export function usersWithRole(roleId: string, users: UserDoc[]): UserDoc[] {
  return users.filter(
    (u) =>
      !u.mergedInto &&
      (u.orgRoleId === roleId ||
        Object.values(u.communities).includes(roleId) ||
        Object.values(u.campaigns).includes(roleId)),
  );
}

// ---------------------------------------------------------------------------
// Account merging: a secondary account acts as its main user.
// ---------------------------------------------------------------------------

async function reassign(refs: DocumentReference[], patch: Record<string, unknown>) {
  await inBatches(refs, 100, (b, r) => b.update(r, patch));
}

/**
 * Merges `secondary` into `main`: signing in with the secondary account will
 * act as the main user. Its movements (created or paid) and documents move to
 * the main user, and its bank data is copied if the main user has none.
 * Returns the number of re-assigned movements and documents.
 */
export async function mergeUsers(secondary: UserDoc, main: UserDoc): Promise<number> {
  // 1) Mark the account as merged first: the rules check it to allow moving its data.
  const b1 = writeBatch(db);
  b1.update(ref.user(secondary.id), {
    mergedInto: main.id,
    globalRole: 'member',
    orgRoleId: '',
    communities: {},
    campaigns: {},
    grants: EMPTY_GRANTS,
  });
  b1.update(ref.directory(secondary.id), { mergedInto: main.id });
  await b1.commit();

  // 2) Data of the secondary account.
  const created = await getDocs(query(col.movements(), where('createdBy', '==', secondary.id)));
  const paid = await getDocs(
    query(col.movements(), where('payerType', '==', 'user'), where('payerId', '==', secondary.id)),
  );
  const docs = await getDocs(query(col.documents(), where('uploadedBy', '==', secondary.id)));
  const updates = new Map<string, { ref: DocumentReference; patch: Record<string, unknown> }>();
  created.docs.forEach((d) => updates.set(d.id, { ref: d.ref, patch: { createdBy: main.id } }));
  paid.docs.forEach((d) => {
    const u = updates.get(d.id) ?? { ref: d.ref, patch: {} };
    u.patch.payerId = main.id;
    updates.set(d.id, u);
  });
  await inBatches(Array.from(updates.values()), 100, (b, u) =>
    b.update(u.ref, { ...u.patch, updatedAt: serverTimestamp() }),
  );
  await reassign(
    docs.docs.map((d) => d.ref),
    { uploadedBy: main.id },
  );

  // 3) Bank data, only when the main user has none.
  const [secondaryFp, mainFp] = await Promise.all([
    getDoc(ref.financialProfile(secondary.id)),
    getDoc(ref.financialProfile(main.id)),
  ]);
  const from = secondaryFp.exists() ? (secondaryFp.data() as FinancialProfile) : null;
  const to = mainFp.exists() ? (mainFp.data() as FinancialProfile) : null;
  if (from?.iban && !to?.iban) {
    const status = (await getDoc(ref.directory(secondary.id))).data()?.bankStatus ?? 'pending';
    const b3 = writeBatch(db);
    b3.set(ref.financialProfile(main.id), {
      holderName: to?.holderName || from.holderName,
      iban: from.iban,
      certificateUrl: from.certificateUrl,
      updatedAt: serverTimestamp(),
    });
    b3.update(ref.directory(main.id), { bankStatus: status });
    await b3.commit();
  }
  return updates.size + docs.size;
}

/** Separates a merged account again. The data already moved stays with the main user. */
export async function unmergeUser(secondary: UserDoc) {
  const batch = writeBatch(db);
  batch.update(ref.user(secondary.id), { mergedInto: null });
  batch.update(ref.directory(secondary.id), { mergedInto: null });
  await batch.commit();
}
