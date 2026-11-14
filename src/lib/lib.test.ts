import { describe, expect, it } from 'vitest';
import { isISODate, isValidIban, makeMoney, maskIban, parseAmount } from './format';
import { makePerms } from './permissions';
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

describe('2D permissions', () => {
  it('isolates a campaign volunteer', () => {
    const p = makePerms(user({ campaigns: { k1: 'volunteer' } }));
    expect(p.canSeeBank).toBe(false);
    expect(p.canReadCommunity('c1')).toBe(false);
    expect(p.canReadCampaign({ id: 'k1', communityId: 'c1' })).toBe(true);
    expect(p.canReadCampaign({ id: 'k2', communityId: 'c1' })).toBe(false);
    expect(p.canSeeAllCampaignMovements({ id: 'k1', communityId: 'c1' })).toBe(false);
    expect(p.canEditMovement(movement({}))).toBe(true);
    expect(p.canEditMovement(movement({ createdBy: 'other' }))).toBe(false);
    expect(p.canEditMovement(movement({ reimbursementStatus: 'approved' }))).toBe(false);
    expect(p.canManageMovement(movement({}))).toBe(false);
  });

  it('lets a community treasurer manage only their community', () => {
    const p = makePerms(user({ communities: { c1: 'treasurer' } }));
    expect(p.isAnyTreasurer).toBe(true);
    expect(p.canManageMovement(movement({ createdBy: 'other' }))).toBe(true);
    expect(p.canManageMovement(movement({ communityId: 'c2', campaignId: null }))).toBe(false);
    expect(p.canSeeBank).toBe(false);
  });

  it('gives the board read access and superadmins everything', () => {
    const board = makePerms(user({ globalRole: 'board_viewer' }));
    expect(board.canSeeBank).toBe(true);
    expect(board.canManageBank).toBe(false);
    expect(board.canManageMovement(movement({}))).toBe(false);
    const sa = makePerms(user({ globalRole: 'superadmin' }));
    expect(sa.canManageBank).toBe(true);
    expect(sa.canDeleteMovement(movement({ linkedBankTransactionIds: ['b1'] }))).toBe(false);
  });

  it('treats a member without roles as having no access', () => {
    expect(makePerms(user({})).hasAnyRole).toBe(false);
  });
});
