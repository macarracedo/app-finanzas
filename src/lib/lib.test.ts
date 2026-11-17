import { describe, expect, it } from 'vitest';
import { isISODate, isValidIban, makeMoney, maskIban, parseAmount } from './format';
import { makePerms } from './permissions';
import {
  BUILT_IN_ROLES,
  CUSTOM_ROLE,
  EMPTY_GRANTS,
  PERMISSION_KEYS,
  cleanPermissions,
  compileGrants,
  legacyAssignments,
  permissionsForScope,
  pruneAssignments,
  type Assignments,
} from './permissionCatalog';
import type { LedgerMovementL2L3, UserDoc } from '../types';

describe('money', () => {
  it('parses Spanish and English formats into minor units', () => {
    expect(parseAmount('1.234,56')).toBe(123456);
    expect(parseAmount('1,234.56')).toBe(123456);
    expect(parseAmount('12,5')).toBe(1250);
    expect(parseAmount('1.234')).toBe(123400);
    expect(parseAmount('-30')).toBe(-3000);
    expect(parseAmount('(45,10)')).toBe(-4510);
    expect(parseAmount('abc')).toBeNull();
  });

  it('formats with the organization currency and locale', () => {
    const eur = makeMoney('EUR', 'es-ES');
    expect(eur.factor).toBe(100);
    expect(eur.parse('0')).toBeNull();
    expect(eur.parse('19,99')).toBe(1999);
    expect(eur.toInput(1999)).toBe('19,99');
    const jpy = makeMoney('JPY', 'ja-JP');
    expect(jpy.factor).toBe(1);
    expect(jpy.parse('1500')).toBe(1500);
  });

  it('validates calendar dates', () => {
    expect(isISODate('2026-02-28')).toBe(true);
    expect(isISODate('2026-02-30')).toBe(false);
    expect(isISODate('28/02/2026')).toBe(false);
  });
});

describe('IBAN', () => {
  it('checks the mod-97 control digits', () => {
    expect(isValidIban('ES91 2100 0418 4502 0005 1332')).toBe(true);
    expect(isValidIban('ES91 2100 0418 4502 0005 1333')).toBe(false);
    expect(isValidIban('')).toBe(true);
    expect(maskIban('ES9121000418450200051332')).toBe('ES91 •••• •••• 1332');
  });
});

function user(patch: Partial<UserDoc>): UserDoc {
  return {
    id: 'u1',
    email: 'a@b.c',
    displayName: 'A',
    photoURL: '',
    globalRole: 'member',
    communities: {},
    campaigns: {},
    createdAt: null as never,
    ...patch,
  };
}

function movement(patch: Partial<LedgerMovementL2L3>): LedgerMovementL2L3 {
  return {
    id: 'm1',
    level: 3,
    communityId: 'c1',
    campaignId: 'k1',
    budgetLineId: null,
    type: 'expense',
    date: '2026-01-01',
    amountCents: 1000,
    description: 'x',
    category: 'y',
    payerType: 'user',
    payerId: 'u1',
    reimbursementStatus: 'pending_receipt',
    reviewNote: '',
    linkedBankTransactionIds: [],
    documentIds: [],
    reconciledCents: 0,
    createdAt: null as never,
    createdBy: 'u1',
    updatedAt: null as never,
    ...patch,
  };
}

const roles = new Map(BUILT_IN_ROLES.map((r) => [r.id, { ...r, name: r.id, description: '', system: true }]));

/** A member whose grants are compiled from role assignments, like an admin would save them. */
function withRoles(a: Partial<Assignments>, patch: Partial<UserDoc> = {}): UserDoc {
  const assignments: Assignments = { orgRoleId: '', communities: {}, campaigns: {}, ...a };
  return user({ ...assignments, grants: compileGrants(assignments, roles), ...patch });
}

describe('granular permissions', () => {
  it('isolates a campaign volunteer', () => {
    const p = makePerms(withRoles({ campaigns: { k1: 'volunteer' } }));
    expect(p.hasAnyRole).toBe(true);
    expect(p.canSeeBank).toBe(false);
    expect(p.canReadCommunity('c1')).toBe(false);
    expect(p.canReadCampaign({ id: 'k1', communityId: 'c1' })).toBe(true);
    expect(p.canReadCampaign({ id: 'k2', communityId: 'c1' })).toBe(false);
    expect(p.canReadBudget({ id: 'k1', communityId: 'c1' })).toBe(true);
    expect(p.canEditBudget({ id: 'k1', communityId: 'c1' })).toBe(false);
    expect(p.canSeeAllCampaignMovements({ id: 'k1', communityId: 'c1' })).toBe(false);
    expect(p.canEditMovement(movement({}))).toBe(true);
    expect(p.canEditMovement(movement({ createdBy: 'other' }))).toBe(false);
    expect(p.canEditMovement(movement({ reimbursementStatus: 'approved' }))).toBe(false);
    expect(p.canEditAnyMovement(movement({}))).toBe(false);
  });

  it('lets a community treasurer manage only their community, campaigns included', () => {
    const p = makePerms(withRoles({ communities: { c1: 'treasurer' } }));
    expect(p.canManagePayers).toBe(true);
    expect(p.canEditAnyMovement(movement({ createdBy: 'other' }))).toBe(true);
    expect(p.canReviewMovement(movement({}))).toBe(true);
    expect(p.canEditAnyMovement(movement({ communityId: 'c2', campaignId: null }))).toBe(false);
    expect(p.canCreateCampaign('c1')).toBe(true);
    expect(p.canDeleteCampaign({ id: 'k1', communityId: 'c1' })).toBe(false);
    expect(p.canSeeBank).toBe(false);
    expect(p.canManageUsers).toBe(false);
  });

  it('gives the board read access and admins everything', () => {
    const board = makePerms(withRoles({ orgRoleId: 'board_viewer' }));
    expect(board.canSeeBank).toBe(true);
    expect(board.canEditBank).toBe(false);
    expect(board.readsAllMovements).toBe(true);
    expect(board.canEditAnyMovement(movement({}))).toBe(false);
    const admin = makePerms(user({ globalRole: 'admin' }));
    expect(admin.canEditBank).toBe(true);
    expect(admin.canManageUsers).toBe(true);
    expect(admin.canDeleteMovement(movement({ linkedBankTransactionIds: ['b1'] }))).toBe(false);
  });

  it("doesn't let admins manage their peers", () => {
    const admin = makePerms(user({ id: 'a1', globalRole: 'admin' }));
    expect(admin.canManageUser({ id: 'm1', globalRole: 'member' })).toBe(true);
    expect(admin.canManageUser({ id: 'a2', globalRole: 'admin' })).toBe(false);
    expect(admin.canManageUser({ id: 's1', globalRole: 'superadmin' })).toBe(false);
    expect(admin.canManageUser({ id: 'a1', globalRole: 'admin' })).toBe(false);
    const sa = makePerms(user({ id: 's1', globalRole: 'superadmin' }));
    expect(sa.canManageUser({ id: 'a2', globalRole: 'admin' })).toBe(true);
  });

  it('separates editing, reviewing and deleting movements', () => {
    const editor = makePerms(
      withRoles({ communities: { c1: CUSTOM_ROLE } }, {}),
    );
    expect(editor.hasAnyRole).toBe(false); // custom without previous grants = nothing
    const custom = user({
      communities: { c1: CUSTOM_ROLE },
      grants: compileGrants({ orgRoleId: '', communities: { c1: CUSTOM_ROLE }, campaigns: {} }, roles, {
        ...EMPTY_GRANTS,
        communities: { c1: ['movements.read', 'movements.edit'] },
      }),
    });
    const p = makePerms(custom);
    expect(p.canEditAnyMovement(movement({ createdBy: 'other' }))).toBe(true);
    expect(p.canReviewMovement(movement({}))).toBe(false);
    expect(p.canDeleteMovement(movement({ createdBy: 'other' }))).toBe(false);
  });

  it('treats a member without roles (or an old profile) as having no access', () => {
    expect(makePerms(user({})).hasAnyRole).toBe(false);
    expect(makePerms(user({ globalRole: 'board_viewer' })).hasAnyRole).toBe(false);
  });
});

describe('role catalog', () => {
  it('compiles assignments into grants, scoped and unioned', () => {
    const g = compileGrants(
      { orgRoleId: 'board_viewer', communities: { c1: 'staff' }, campaigns: { k1: 'manager', k2: 'nope' } },
      roles,
    );
    expect(g.org).toEqual(['bank.read', 'campaigns.read', 'budget.read', 'movements.read']);
    expect(g.communities.c1).toContain('movements.create');
    expect(g.campaigns.k1).toContain('movements.review');
    expect(g.campaigns.k2).toBeUndefined();
    expect(g.any).toContain('bank.read');
    expect(g.any).toContain('budget.edit');
  });

  it('drops permissions that do not apply to the scope', () => {
    expect(cleanPermissions(['bank.read', 'movements.read', 'movements.read', 'x'], 'campaign')).toEqual(['movements.read']);
    expect(permissionsForScope('org')).toHaveLength(PERMISSION_KEYS.length);
    expect(permissionsForScope('campaign')).not.toContain('campaigns.create');
  });

  it('keeps hand-edited (custom) permissions when recompiling', () => {
    const prev = { ...EMPTY_GRANTS, campaigns: { k1: ['budget.read' as const] } };
    const g = compileGrants({ orgRoleId: '', communities: {}, campaigns: { k1: CUSTOM_ROLE } }, roles, prev);
    expect(g.campaigns.k1).toEqual(['budget.read']);
    expect(g.any).toEqual(['budget.read']);
  });

  it('migrates the old fixed roles', () => {
    const { rank, assignments } = legacyAssignments({
      globalRole: 'board_viewer',
      communities: { c1: 'viewer' },
      campaigns: { k1: 'viewer', k2: 'volunteer' },
    });
    expect(rank).toBe('member');
    expect(assignments).toEqual({
      orgRoleId: 'board_viewer',
      communities: { c1: 'community_viewer' },
      campaigns: { k1: 'campaign_viewer', k2: 'volunteer' },
    });
    expect(legacyAssignments({ globalRole: 'superadmin', communities: {}, campaigns: {} }).rank).toBe('superadmin');
  });

  it('prunes deleted roles from assignments', () => {
    const a = pruneAssignments({ orgRoleId: 'gone', communities: { c1: 'treasurer', c2: 'manager' }, campaigns: {} }, roles);
    expect(a).toEqual({ orgRoleId: '', communities: { c1: 'treasurer' }, campaigns: {} });
  });
});
