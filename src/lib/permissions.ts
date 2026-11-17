// Client-side mirror of the permission model enforced in firestore.rules.
// The UI uses it to hide what the rules would reject anyway; the rules remain
// the source of truth.
import type { Campaign, LedgerMovementL2L3, UserDoc } from '../types';
import { EMPTY_GRANTS, type Grants, type PermissionKey } from './permissionCatalog';

export type Rank = 'superadmin' | 'admin' | 'member';

export interface Scope {
  communityId: string;
  campaignId: string | null;
}

type CampaignRef = Pick<Campaign, 'id' | 'communityId'>;

export interface Perms {
  /** Effective user id (the main account when signed in with a merged one). */
  uid: string;
  rank: Rank;
  isSuper: boolean;
  /** superadmin or admin. */
  isAdmin: boolean;
  hasAnyRole: boolean;
  grants: Grants;
  /** Granted organization-wide. */
  can: (p: PermissionKey) => boolean;
  /** Granted somewhere (organization, any community or any campaign). */
  canAnywhere: (p: PermissionKey) => boolean;
  /** Granted for that community / campaign (or organization-wide). */
  canIn: (scope: Scope, p: PermissionKey) => boolean;
  /** Communities / campaigns where the user has some permission of their own. */
  communityIds: string[];
  campaignIds: string[];
  canSeeBank: boolean;
  canEditBank: boolean;
  canReconcile: boolean;
  /** Liquidation of reimbursements: reconcile, read the bank and the payers' bank data. */
  canLiquidate: boolean;
  canManageCommunities: boolean;
  canManageSettings: boolean;
  canSyncDrive: boolean;
  canManagePayers: boolean;
  canVerifyPayers: boolean;
  /** Users, roles and account merging (admins only). */
  canManageUsers: boolean;
  /** Can change this user's rank, roles and merges. */
  canManageUser: (u: Pick<UserDoc, 'id' | 'globalRole'>) => boolean;
  readsAllCampaigns: boolean;
  readsAllMovements: boolean;
  canReadCommunity: (communityId: string) => boolean;
  canCreateCampaign: (communityId: string) => boolean;
  /** Can register Level 2 movements in the community. */
  canContributeCommunity: (communityId: string) => boolean;
  canReadCampaign: (c: CampaignRef) => boolean;
  /** Reads every movement of the campaign (otherwise only their own). */
  canSeeAllCampaignMovements: (c: CampaignRef) => boolean;
  canReadBudget: (c: CampaignRef) => boolean;
  canEditBudget: (c: CampaignRef) => boolean;
  canEditCampaign: (c: CampaignRef) => boolean;
  canDeleteCampaign: (c: CampaignRef) => boolean;
  canContributeCampaign: (c: CampaignRef) => boolean;
  /** Create and edit any movement of the scope, with any payer. */
  canEditAnyMovement: (m: Scope) => boolean;
  canReviewMovement: (m: Scope) => boolean;
  canEditMovement: (m: LedgerMovementL2L3) => boolean;
  canDeleteMovement: (m: LedgerMovementL2L3) => boolean;
}

const OPEN_STATUSES = ['not_applicable', 'pending_receipt', 'pending_review'];

export function rankOf(globalRole: string | undefined): Rank {
  return globalRole === 'superadmin' || globalRole === 'admin' ? globalRole : 'member';
}

/** `user` is the effective profile (the main account of a merged one). */
export function makePerms(user: UserDoc | null): Perms {
  const uid = user?.id ?? '';
  const rank = rankOf(user?.globalRole);
  const isSuper = rank === 'superadmin';
  const isAdmin = isSuper || rank === 'admin';
  const g = user?.grants ?? EMPTY_GRANTS;

  const can = (p: PermissionKey) => isAdmin || g.org.includes(p);
  const canAnywhere = (p: PermissionKey) => isAdmin || g.any.includes(p);
  const inCommunity = (id: string, p: PermissionKey) => can(p) || (g.communities[id] ?? []).includes(p);
  const inCampaign = (id: string, p: PermissionKey) => (g.campaigns[id] ?? []).includes(p);
  const canIn = (s: Scope, p: PermissionKey) =>
    inCommunity(s.communityId, p) || (s.campaignId !== null && inCampaign(s.campaignId, p));
  const inCamp = (c: CampaignRef, p: PermissionKey) => canIn({ communityId: c.communityId, campaignId: c.id }, p);
  const hasCampaignGrant = (id: string) => (g.campaigns[id] ?? []).length > 0;

  const canEditAnyMovement = (m: Scope) => canIn(m, 'movements.edit');
  const canContribute = (m: Scope) => canIn(m, 'movements.create') || canEditAnyMovement(m);
  const ownOpen = (m: LedgerMovementL2L3) =>
    m.createdBy === uid &&
    canContribute(m) &&
    m.linkedBankTransactionIds.length === 0 &&
    OPEN_STATUSES.includes(m.reimbursementStatus);

  const communityIds = Object.keys(g.communities);
  const campaignIds = Object.keys(g.campaigns);

  return {
    uid,
    rank,
    isSuper,
    isAdmin,
    hasAnyRole: isAdmin || g.any.length > 0,
    grants: g,
    can,
    canAnywhere,
    canIn,
    communityIds,
    campaignIds,
    canSeeBank: can('bank.read'),
    canEditBank: can('bank.edit'),
    canReconcile: can('bank.reconcile'),
    canLiquidate: can('bank.reconcile') && can('bank.read') && can('payers.verify'),
    canManageCommunities: can('communities.manage'),
    canManageSettings: can('settings.manage'),
    canSyncDrive: can('drive.sync'),
    canManagePayers: canAnywhere('payers.manage'),
    canVerifyPayers: can('payers.verify'),
    canManageUsers: isAdmin,
    canManageUser: (u) => isSuper || (isAdmin && u.id !== uid && rankOf(u.globalRole) === 'member'),
    readsAllCampaigns: can('campaigns.read'),
    readsAllMovements: can('movements.read'),
    canReadCommunity: (id) =>
      inCommunity(id, 'movements.read') || inCommunity(id, 'campaigns.read') || (g.communities[id] ?? []).length > 0,
    canCreateCampaign: (id) => inCommunity(id, 'campaigns.create'),
    canContributeCommunity: (id) => canContribute({ communityId: id, campaignId: null }),
    canReadCampaign: (c) => inCommunity(c.communityId, 'campaigns.read') || hasCampaignGrant(c.id),
    canSeeAllCampaignMovements: (c) => inCamp(c, 'movements.read'),
    canReadBudget: (c) => inCamp(c, 'budget.read'),
    canEditBudget: (c) => inCamp(c, 'budget.edit'),
    canEditCampaign: (c) => inCamp(c, 'campaigns.edit'),
    canDeleteCampaign: (c) => inCamp(c, 'campaigns.delete'),
    canContributeCampaign: (c) => canContribute({ communityId: c.communityId, campaignId: c.id }),
    canEditAnyMovement,
    canReviewMovement: (m) => canIn(m, 'movements.review'),
    canEditMovement: (m) => {
      if (isAdmin) return true;
      if (m.reimbursementStatus === 'reimbursed') return false;
      return canEditAnyMovement(m) || ownOpen(m);
    },
    canDeleteMovement: (m) =>
      m.linkedBankTransactionIds.length === 0 &&
      m.reimbursementStatus !== 'reimbursed' &&
      (canIn(m, 'movements.delete') || ownOpen(m)),
  };
}
