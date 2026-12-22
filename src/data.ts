// Firestore access layer. Every query here is shaped so that the security rules
// can prove it safe for the current user's roles (rules are not filters).
import { useMemo } from 'react';
import { collection, doc, query, where, type Query } from 'firebase/firestore';
import { db } from './firebase';
import { useSession } from './session';
import { useCollection, useDocument, useDocumentsById, useQueries, type DocState, type ListState } from './lib/hooks';
import type {
  BankImport,
  BankTransactionL1,
  BillingConfig,
  BudgetLine,
  Campaign,
  Community,
  DirectoryEntry,
  DriveCatalogConfig,
  ExternalPayer,
  FinancialDocument,
  LedgerMovementL2L3,
  Role,
  UserDoc,
} from './types';
import type { Perms } from './lib/permissions';
import type { PermissionKey } from './lib/permissionCatalog';

export const col = {
  communities: () => collection(db, 'communities'),
  contacts: () => collection(db, 'contacts'),
  campaigns: () => collection(db, 'campaigns'),
  budgetLines: (campaignId: string) => collection(db, 'campaigns', campaignId, 'budget_lines'),
  movements: () => collection(db, 'ledger_movements'),
  bank: () => collection(db, 'bank_transactions'),
  directory: () => collection(db, 'directory'),
  users: () => collection(db, 'users'),
  externalPayers: () => collection(db, 'external_payers'),
  documents: () => collection(db, 'documents'),
  importTemplates: () => collection(db, 'import_templates'),
  bankImports: () => collection(db, 'bank_imports'),
  roles: () => collection(db, 'roles'),
};

export const ref = {
  community: (id: string) => doc(db, 'communities', id),
  campaign: (id: string) => doc(db, 'campaigns', id),
  movement: (id: string) => doc(db, 'ledger_movements', id),
  bank: (id: string) => doc(db, 'bank_transactions', id),
  bankImport: (id: string) => doc(db, 'bank_imports', id),
  user: (id: string) => doc(db, 'users', id),
  directory: (id: string) => doc(db, 'directory', id),
  financialProfile: (id: string) => doc(db, 'financial_profiles', id),
  externalPayer: (id: string) => doc(db, 'external_payers', id),
  document: (id: string) => doc(db, 'documents', id),
  driveConfig: () => doc(db, 'organization_settings', 'drive'),
  billingConfig: () => doc(db, 'organization_settings', 'billing'),
  role: (id: string) => doc(db, 'roles', id),
};

/** Drive folder catalog configuration (null until a superadmin saves it). */
export function useDriveConfig(): DocState<DriveCatalogConfig> {
  return useDocument<DriveCatalogConfig>(() => ref.driveConfig(), []);
}

/** Organization billing configuration for issued invoices (null until a superadmin saves it). */
export function useBillingConfig(): DocState<BillingConfig> {
  return useDocument<BillingConfig>(() => ref.billingConfig(), []);
}

const byName = <T extends { name: string }>(a: T, b: T) => a.name.localeCompare(b.name);

/** All communities (names are readable by every user with a role). */
export function useCommunities(): ListState<Community> {
  const s = useCollection<Community>(() => col.communities(), []);
  return useMemo(() => ({ ...s, data: [...s.data].sort(byName) }), [s]);
}

/**
 * Communities shown in the UI. With the intermediate level disabled, only the
 * internal default community exists from the user's point of view.
 */
export function useVisibleCommunities(): ListState<Community> & { defaultCommunity: Community | null } {
  const { perms, intermediateEnabled } = useSession();
  const all = useCommunities();
  return useMemo(() => {
    const defaultCommunity = all.data.find((c) => c.isDefault) ?? null;
    const data = intermediateEnabled
      ? all.data.filter((c) => !c.isDefault && perms.canReadCommunity(c.id))
      : all.data.filter((c) => c.isDefault && perms.canReadCommunity(c.id));
    return { ...all, data, defaultCommunity };
  }, [all, intermediateEnabled, perms]);
}

/** Communities where the user holds `p` (empty when held organization-wide). */
function communitiesWith(perms: Perms, p: PermissionKey): string[] {
  return perms.communityIds.filter((id) => (perms.grants.communities[id] ?? []).includes(p));
}

function campaignsWith(perms: Perms, p: PermissionKey): string[] {
  return perms.campaignIds.filter((id) => (perms.grants.campaigns[id] ?? []).includes(p));
}

/** Campaigns the user can read: all with campaigns.read, per community/campaign otherwise. */
export function useAccessibleCampaigns(): ListState<Campaign> {
  const { perms } = useSession();
  const all = perms.readsAllCampaigns;
  const communityIds = all ? [] : communitiesWith(perms, 'campaigns.read');
  const communityKey = communityIds.join('|');
  const byCommunity = useQueries<Campaign>(() => {
    if (all) return [col.campaigns()];
    return communityIds.map((cid) => query(col.campaigns(), where('communityId', '==', cid)));
  }, [all, communityKey]);
  const byId = useDocumentsById<Campaign>(ref.campaign, all ? [] : perms.campaignIds);
  return useMemo(() => {
    const m = new Map<string, Campaign>();
    byCommunity.data.forEach((c) => m.set(c.id, c));
    byId.data.forEach((c) => m.set(c.id, c));
    return {
      data: Array.from(m.values()).sort((a, b) => (a.startDate < b.startDate ? 1 : -1)),
      loading: byCommunity.loading || byId.loading,
      error: byCommunity.error ?? byId.error,
    };
  }, [byCommunity, byId]);
}

export function useCommunityCampaigns(communityId: string): ListState<Campaign> {
  return useCollection<Campaign>(
    () => (communityId ? query(col.campaigns(), where('communityId', '==', communityId)) : null),
    [communityId],
  );
}

export function useBudgetLines(campaignId: string): ListState<BudgetLine> {
  return useCollection<BudgetLine>(() => (campaignId ? col.budgetLines(campaignId) : null), [campaignId]);
}

export function useCommunityMovements(communityId: string): ListState<LedgerMovementL2L3> {
  return useCollection<LedgerMovementL2L3>(
    () => (communityId ? query(col.movements(), where('communityId', '==', communityId)) : null),
    [communityId],
  );
}

/** Campaign movements: all of them, or only the user's own for volunteers. */
export function useCampaignMovements(campaign: Campaign | null): ListState<LedgerMovementL2L3> {
  const { perms } = useSession();
  const all = campaign ? perms.canSeeAllCampaignMovements(campaign) : false;
  return useCollection<LedgerMovementL2L3>(() => {
    if (!campaign) return null;
    const base = query(col.movements(), where('campaignId', '==', campaign.id));
    return all ? base : query(base, where('createdBy', '==', perms.uid));
  }, [campaign?.id, all, perms.uid]);
}

/** Every movement the user may read (dashboard). */
export function useAccessibleMovements(): ListState<LedgerMovementL2L3> {
  const { perms } = useSession();
  const all = perms.readsAllMovements;
  const communityIds = all ? [] : communitiesWith(perms, 'movements.read');
  const campaignIds = all ? [] : campaignsWith(perms, 'movements.read');
  const key = `${all}|${communityIds.join(',')}|${campaignIds.join(',')}|${perms.uid}`;
  return useQueries<LedgerMovementL2L3>(() => {
    if (all) return [col.movements()];
    const qs: Query[] = communityIds.map((cid) => query(col.movements(), where('communityId', '==', cid)));
    campaignIds.forEach((id) => qs.push(query(col.movements(), where('campaignId', '==', id))));
    if (perms.uid) {
      qs.push(query(col.movements(), where('createdBy', '==', perms.uid)));
      qs.push(query(col.movements(), where('payerId', '==', perms.uid)));
    }
    return qs;
  }, [key]);
}

/**
 * Public cards of the users. `data` leaves out accounts merged into another
 * user (they are the same person); `byId` keeps them for old references.
 */
export function useDirectory(): ListState<DirectoryEntry> & { byId: Map<string, DirectoryEntry> } {
  const s = useCollection<DirectoryEntry>(() => col.directory(), []);
  return useMemo(
    () => ({
      ...s,
      data: s.data.filter((d) => !d.mergedInto).sort((a, b) => a.displayName.localeCompare(b.displayName)),
      byId: new Map(s.data.map((d) => [d.id, d])),
    }),
    [s],
  );
}

export function useRoles(): ListState<Role> & { byId: Map<string, Role> } {
  const s = useCollection<Role>(() => col.roles(), []);
  return useMemo(
    () => ({ ...s, data: [...s.data].sort(byName), byId: new Map(s.data.map((r) => [r.id, r])) }),
    [s],
  );
}

export function useUsers(enabled: boolean): ListState<UserDoc> {
  return useCollection<UserDoc>(() => (enabled ? col.users() : null), [enabled]);
}

export function useExternalPayers(enabled: boolean): ListState<ExternalPayer> {
  const s = useCollection<ExternalPayer>(() => (enabled ? col.externalPayers() : null), [enabled]);
  return useMemo(() => ({ ...s, data: [...s.data].sort(byName) }), [s]);
}

export function useBankTransactions(enabled: boolean): ListState<BankTransactionL1> {
  const s = useCollection<BankTransactionL1>(() => (enabled ? col.bank() : null), [enabled]);
  return useMemo(
    () => ({ ...s, data: [...s.data].sort((a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : 0)) }),
    [s],
  );
}

/** Imported statement files, newest closing date first (board and superadmin). */
export function useBankImports(enabled: boolean): ListState<BankImport> {
  const s = useCollection<BankImport>(() => (enabled ? col.bankImports() : null), [enabled]);
  const millis = (i: BankImport) => i.importedAt?.toMillis() ?? Number.MAX_SAFE_INTEGER; // pending write = newest
  return useMemo(
    () => ({
      ...s,
      data: [...s.data].sort((a, b) =>
        a.closingDate !== b.closingDate ? (a.closingDate < b.closingDate ? 1 : -1) : millis(b) - millis(a),
      ),
    }),
    [s],
  );
}

export function useDocumentsByIds(ids: string[]): ListState<FinancialDocument> {
  return useDocumentsById<FinancialDocument>(ref.document, ids);
}
