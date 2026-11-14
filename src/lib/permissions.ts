// Client-side mirror of the 2D permission model enforced in firestore.rules.
// The UI uses it to hide what the rules would reject anyway; the rules remain
// the source of truth.
import type { Campaign, CampaignRole, CommunityRole, LedgerMovementL2L3, UserDoc } from '../types';

export interface Perms {
  uid: string;
  isSuper: boolean;
  isBoard: boolean; // superadmin or board_viewer: read everything
  hasAnyRole: boolean;
  isAnyTreasurer: boolean;
  communityRole: (communityId: string) => CommunityRole | undefined;
  campaignRole: (campaignId: string) => CampaignRole | undefined;
  /** Communities where the user has an explicit role. */
  communityIds: string[];
  /** Campaigns where the user has an explicit role. */
  campaignIds: string[];
  canSeeBank: boolean;
  canManageBank: boolean;
  canReadCommunity: (communityId: string) => boolean;
  canManageCommunity: (communityId: string) => boolean;
  canContributeCommunity: (communityId: string) => boolean;
  canReadCampaign: (c: Pick<Campaign, 'id' | 'communityId'>) => boolean;
  /** Read every movement of the campaign (volunteers only see their own). */
  canSeeAllCampaignMovements: (c: Pick<Campaign, 'id' | 'communityId'>) => boolean;
  canManageCampaign: (c: Pick<Campaign, 'id' | 'communityId'>) => boolean;
  canContributeCampaign: (c: Pick<Campaign, 'id' | 'communityId'>) => boolean;
  canManageMovement: (m: Pick<LedgerMovementL2L3, 'communityId' | 'campaignId'>) => boolean;
  canEditMovement: (m: LedgerMovementL2L3) => boolean;
  canDeleteMovement: (m: LedgerMovementL2L3) => boolean;
}

const OPEN_STATUSES = ['pending_receipt', 'pending_review'];

export function makePerms(user: UserDoc | null): Perms {
  const uid = user?.id ?? '';
  const g = user?.globalRole;
  const communities = user?.communities ?? {};
  const campaigns = user?.campaigns ?? {};
  const isSuper = g === 'superadmin';
  const isBoard = isSuper || g === 'board_viewer';
  const communityRole = (id: string) => communities[id];
  const campaignRole = (id: string) => campaigns[id];

  const canReadCommunity = (id: string) => isBoard || !!communityRole(id);
  const canManageCommunity = (id: string) => isSuper || communityRole(id) === 'treasurer';
  const canContributeCommunity = (id: string) => canManageCommunity(id) || communityRole(id) === 'staff';
  const canManageCampaign = (c: Pick<Campaign, 'id' | 'communityId'>) =>
    canManageCommunity(c.communityId) || campaignRole(c.id) === 'manager';
  const canContributeCampaign = (c: Pick<Campaign, 'id' | 'communityId'>) =>
    canManageCampaign(c) || communityRole(c.communityId) === 'staff' || campaignRole(c.id) === 'volunteer';

  const canManageMovement = (m: Pick<LedgerMovementL2L3, 'communityId' | 'campaignId'>) =>
    isSuper ||
    communityRole(m.communityId) === 'treasurer' ||
    (m.campaignId !== null && campaignRole(m.campaignId) === 'manager');

  const canContributeMovement = (m: Pick<LedgerMovementL2L3, 'communityId' | 'campaignId'>) =>
    canManageMovement(m) ||
    communityRole(m.communityId) === 'staff' ||
    (m.campaignId !== null && campaignRole(m.campaignId) === 'volunteer');

  const ownOpen = (m: LedgerMovementL2L3) =>
    m.createdBy === uid &&
    canContributeMovement(m) &&
    m.linkedBankTransactionIds.length === 0 &&
    (OPEN_STATUSES.includes(m.reimbursementStatus) || m.reimbursementStatus === 'not_applicable');

  return {
    uid,
    isSuper,
    isBoard,
    hasAnyRole: isBoard || Object.keys(communities).length > 0 || Object.keys(campaigns).length > 0,
    isAnyTreasurer: isSuper || Object.values(communities).includes('treasurer'),
    communityRole,
    campaignRole,
    communityIds: Object.keys(communities),
    campaignIds: Object.keys(campaigns),
    canSeeBank: isBoard,
    canManageBank: isSuper,
    canReadCommunity,
    canManageCommunity,
    canContributeCommunity,
    canReadCampaign: (c) => canReadCommunity(c.communityId) || !!campaignRole(c.id),
    canSeeAllCampaignMovements: (c) =>
      canReadCommunity(c.communityId) || ['manager', 'viewer'].includes(campaignRole(c.id) ?? ''),
    canManageCampaign,
    canContributeCampaign,
    canManageMovement,
    canEditMovement: (m) => {
      if (m.reimbursementStatus === 'reimbursed' && !isSuper) return false;
      return canManageMovement(m) || ownOpen(m);
    },
    canDeleteMovement: (m) =>
      m.linkedBankTransactionIds.length === 0 &&
      m.reimbursementStatus !== 'reimbursed' &&
      (canManageMovement(m) || ownOpen(m)),
  };
}
