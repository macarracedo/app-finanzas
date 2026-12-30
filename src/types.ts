import type { Timestamp } from 'firebase/firestore';
import type { Grants, PermissionKey, RoleScope } from './lib/permissionCatalog';

// ---------------------------------------------------------------------------
// Conventions
// - Money is stored as integer minor units (cents for EUR): `*Cents` fields.
// - Calendar dates are stored as 'YYYY-MM-DD' strings (no time-zone drift).
// - Optional strings are stored as '' and optional references as null, so every
//   document always has the same keys (simpler, stricter security rules).
// ---------------------------------------------------------------------------

// 1. Organization settings (single document: organization_settings/main)
export interface HierarchyConfig {
  enableIntermediateLevel: boolean; // true: Org -> Community -> Campaign | false: Org -> Campaign
  intermediateLabel: string; // e.g. "Comunidad"
  intermediateLabelPlural: string; // e.g. "Comunidades"
  campaignLabel: string; // e.g. "Campaña"
  campaignLabelPlural: string; // e.g. "Campañas"
}

export interface ComplianceRules {
  requireBankCertificate: boolean;
  requireExpenseApproval: boolean;
}

export type StorageProviderId = 'firebase' | 'google_drive';

export interface StorageConfig {
  provider: StorageProviderId;
  driveRootFolderId: string;
  driveIssuedTemplate: string; // "{year}/{community}/Emitidas"
  driveReceivedTemplate: string; // "{year}/{community}/Recibidas"
  driveInboxFolderId: string;
}

export interface CategoryConfig {
  income: string[];
  expense: string[];
}

export interface OrganizationSettings {
  name: string;
  logoUrl: string;
  primaryColor: string;
  /** Optional accent color override used in dark mode. */
  primaryColorDark?: string;
  supportSubjectPrefix?: string;
  currency: string;
  locale: string;
  /** Ordered list of organization languages/locales; the first entry matches `locale` (default). */
  locales?: string[];
  hierarchyConfig: HierarchyConfig;
  complianceRules: ComplianceRules;
  storageConfig: StorageConfig;
  categories: CategoryConfig;
  invoiceSaveModeDefault?: 'download_pdf' | 'drive_upload';
  createdAt: Timestamp;
  updatedAt: Timestamp;
}

// 2. Permissions: an administration rank plus roles per scope (organization,
//    community, campaign) made of granular permissions (src/lib/permissionCatalog.ts).
/**
 * Administration rank. superadmin: everything. admin: everything except
 * changing other admins or superadmins. member: only what their roles grant.
 * 'board_viewer' only appears in profiles created before roles existed.
 */
export type GlobalRole = 'superadmin' | 'admin' | 'member' | 'board_viewer';

/** roles/{roleId} — a named set of permissions for one scope. */
export interface Role {
  id: string;
  name: string;
  description: string;
  websiteUrl?: string;
  logoUrl?: string;
  coverUrl?: string;
  scope: RoleScope;
  permissions: PermissionKey[];
  /** Built-in role: it can be edited but not deleted. */
  system: boolean;
  updatedAt: Timestamp;
}

/** users/{uid} — private (email). Readable by the owner and admins only. */
export interface UserDoc {
  id: string;
  email: string;
  displayName: string;
  photoURL: string;
  globalRole: GlobalRole;
  /** Organization-wide role: '' none, a role id, or 'custom'. */
  orgRoleId?: string;
  /** communityId -> role id (or 'custom'). */
  communities: Record<string, string>;
  /** campaignId -> role id (or 'custom'). */
  campaigns: Record<string, string>;
  /** Effective permissions compiled from the roles (missing in old profiles). */
  grants?: Grants;
  /** Secondary account of another user: signing in with it acts as that user. */
  mergedInto?: string | null;
  createdAt: Timestamp;
}

export type BankStatus = 'missing' | 'pending' | 'verified' | 'rejected';

/** directory/{uid} — public card (no PII) readable by every user with a role. */
export interface DirectoryEntry {
  id: string;
  displayName: string;
  photoURL: string;
  bankStatus: BankStatus;
  /** Set when this account was merged into another user. */
  mergedInto?: string | null;
}

/** financial_profiles/{uid} — IBAN and bank certificate. Owner + superadmin. */
export interface FinancialProfile {
  id: string;
  holderName: string;
  iban: string;
  certificateUrl: string;
  updatedAt: Timestamp;
}

/** external_payers/{id} — people without an account who advanced money. */
export interface ExternalPayer {
  id: string;
  name: string;
  taxId: string;
  iban: string;
  certificateUrl: string;
  bankStatus: BankStatus;
  notes: string;
  mergedIntoUid: string | null;
  createdAt: Timestamp;
  createdBy: string;
  updatedAt: Timestamp;
}

// Hierarchy
export interface ContactIban {
  label: string;
  iban: string;
  bankName?: string;
  swift?: string;
}

export interface ContactEmail {
  label: string;
  email: string;
}

export interface ContactPhone {
  label: string;
  phone: string;
}

export interface ContactEntry {
  id: string;
  type: 'person' | 'company';
  nickname?: string;
  name: string;
  taxId?: string;
  address?: string;
  city?: string;
  notes?: string;
  websiteUrl?: string;
  photoUrl?: string;
  ibans: ContactIban[];
  emails: ContactEmail[];
  phones: ContactPhone[];
  communityIds?: string[];
  tags?: string[];
  linkedUserId?: string;
  createdAt: Timestamp;
  updatedAt: Timestamp;
  createdBy: string;
  updatedBy?: string;
}

export interface Community {
  id: string;
  name: string;
  description: string;
  logoUrl?: string;
  logoNegativeUrl?: string;
  primaryColor?: string;
  /** Optional accent color override used in dark mode. */
  primaryColorDark?: string;
  /** Additional invoice languages enabled for this community (inherits organization languages). */
  invoiceLanguages?: ('es' | 'gl' | 'en')[];
  /** Default invoice language for this community ('' inherits organization default). */
  defaultInvoiceLanguage?: 'es' | 'gl' | 'en' | '';
  active: boolean;
  /** Internal community used when the intermediate level is disabled. */
  isDefault: boolean;
  createdAt: Timestamp;
  createdBy: string;
}

export type CampaignStatus = 'draft' | 'active' | 'closed';

export interface Campaign {
  id: string;
  communityId: string;
  name: string;
  description: string;
  websiteUrl?: string;
  logoUrl?: string;
  coverUrl?: string;
  startDate: string;
  endDate: string;
  status: CampaignStatus;
  createdAt: Timestamp;
  createdBy: string;
  updatedAt: Timestamp;
}

export type FlowType = 'income' | 'expense';

export interface BudgetLine {
  id: string;
  type: FlowType;
  category: string;
  concept: string;
  plannedCents: number;
}

// 3. Three logical accounting levels
export type ReconciliationStatus = 'unreconciled' | 'partial' | 'reconciled';
export type BankSource = 'manual' | 'norma43' | 'csv' | 'xlsx' | 'psd2';

/** bank_transactions/{importHash} — Level 1, the real bank statement. */
export interface BankTransactionL1 {
  id: string;
  date: string;
  valueDate: string;
  /** Signed: positive = money in, negative = money out. */
  amountCents: number;
  bankConcept: string;
  title?: string;
  description?: string;
  bankReference: string;
  contactId?: string;
  /** movementId -> absolute cents of this bank line assigned to that movement. */
  allocations: Record<string, number>;
  reconciledCents: number;
  reconciliationStatus: ReconciliationStatus;
  documentIds: string[];
  source: BankSource;
  /** Id of the bank_imports record ('' for manual lines). */
  importBatchId: string;
  /** Account balance after this line, as reported by the bank (null if unknown). */
  balanceCents?: number | null;
  /** Bank's own operation type ("TRANSFERENCIA", "RECIBO"...), '' if unknown. */
  operationType?: string;
  createdAt: Timestamp;
  createdBy: string;
  updatedAt: Timestamp;
}

/** bank_imports/{batchId} — one imported statement file and what the bank said about it. */
export interface BankImport {
  id: string;
  /** Format id: 'norma43', a built-in template id or 'template'. */
  format: string;
  formatName: string;
  source: BankSource;
  fileName: string;
  accountIban: string;
  /** Free-form account label when there is no IBAN (e.g. Norma 43 entity/office/account). */
  accountLabel: string;
  periodFrom: string;
  periodTo: string;
  currency: string;
  openingBalanceCents: number | null;
  closingBalanceCents: number | null;
  /** Date the closing balance refers to (last movement). */
  closingDate: string;
  /** Raw key/value data found in the file header (preamble). */
  metadata: Record<string, string>;
  linesInFile: number;
  linesImported: number;
  balanceBreaks: number;
  importedBy: string;
  importedAt: Timestamp;
}

export type PayerType = 'user' | 'external_person' | 'association_direct';
export type ReimbursementStatus =
  | 'not_applicable'
  | 'pending_receipt'
  | 'pending_review'
  | 'approved'
  | 'reimbursed';

/** ledger_movements/{id} — Level 2 (community) or Level 3 (campaign). */
export interface LedgerMovementL2L3 {
  id: string;
  level: 2 | 3;
  communityId: string;
  campaignId: string | null; // required when level === 3
  budgetLineId: string | null;
  type: FlowType;
  date: string;
  /** Always positive; the sign is given by `type`. */
  amountCents: number;
  title?: string;
  description: string;
  category: string;
  payerType: PayerType;
  payerId: string | null;
  reimbursementStatus: ReimbursementStatus;
  updatedBy?: string;
  contactId?: string;
  iban?: string;
  reviewNote: string;
  linkedBankTransactionIds: string[];
  documentIds: string[];
  /** Absolute cents already matched against Level 1 lines. */
  reconciledCents: number;
  createdAt: Timestamp;
  createdBy: string;
  updatedAt: Timestamp;
}

// 4. Documents (issued vs received invoices / receipts)
export type DocumentDirection = 'issued' | 'received';
export type DocumentSource =
  | 'firebase_storage'
  | 'google_drive_upload'
  | 'google_drive_existing'
  /** A Drive file linked from the browser (read-only access); document id is `gd-<fileId>`. */
  | 'google_drive_link'
  | 'external_url';

export interface FinancialDocument {
  id: string;
  direction: DocumentDirection;
  source: DocumentSource;
  fileName: string;
  fileUrl: string;
  driveFileId: string;
  mimeType: string;
  uploadedBy: string;
  uploadedAt: Timestamp;
  linkedMovementIds: string[];
  /** Permission scope: where the document was attached. */
  scopeCommunityId: string;
  scopeCampaignId: string | null;
  /** Optional (Drive files): date read from the file name, 'YYYY-MM-DD' or ''. */
  documentDate?: string;
  /** Optional (Drive files): folder path relative to the catalog root, '' if unknown. */
  drivePath?: string;
  /** Set when the document comes from the Drive folder sync (it stays when unlinked). */
  syncedAt?: Timestamp | null;
  /** Optional invoice amount in positive minor units (cents). */
  amountCents?: number | null;
  /** Optional invoice issue date ('YYYY-MM-DD'). */
  issueDate?: string;
  /** Optional linked recipient/issuer contact id. */
  contactId?: string | null;
}

/** One folder of the Drive catalog, relative to the root folder. */
export interface DriveFolderRule {
  /** e.g. "Tesorería/Facturas Recibidas" or "{year}/{community}/Recibidas". */
  path: string;
  direction: DocumentDirection;
  /** '' = from the {community} folder, or the default community. */
  communityId: string;
}

/** organization_settings/drive — the Drive folder catalog (superadmin). */
export interface DriveCatalogConfig {
  rootFolderId: string;
  rootFolderName: string;
  rules: DriveFolderRule[];
  /** Folder name of each community for {community}; the community name when missing. */
  communityFolders: Record<string, string>;
  defaultCommunityId: string;
  lastSyncAt: Timestamp | null;
  lastSyncBy: string;
  updatedAt: Timestamp;
}

/** organization_settings/billing — organization billing details for issued invoices (superadmin). */
export interface BillingConfig {
  name: string;
  taxId: string;
  address1: string;
  address2: string;
  paymentMethod: string;
  paymentMethods?: string[];
  bankName: string;
  iban: string;
  bankAppId?: string;
  bankPortalUrl?: string;
  /** Default VAT percentage applied to every invoice line (e.g. 21). */
  defaultVatRate?: number;
  /** Default value for whether entered invoice prices already include VAT. */
  defaultVatIncluded?: boolean;
  /** When true, non-superadmin users may override the VAT rate inside an invoice. */
  allowVatOverride?: boolean;
  /** Default number of days until payment is due for unpaid/draft invoices (default 30). */
  paymentDueDays?: number;
  availableLanguages?: ('es' | 'gl' | 'en')[];
  defaultLanguage?: 'es' | 'gl' | 'en';
  updatedAt: Timestamp;
}

// Bank import templates (CSV / Excel column mapping)
export type BackupType = 'full' | 'database' | 'settings';
export type BackupFrequency = 'daily' | 'every_12h' | 'weekly';
export type BackupLimitAction = 'delete_oldest' | 'stop_backups';

export interface BackupSettings {
  frequency: BackupFrequency;
  scheduledTime: string;
  maxCopies: number;
  limitAction: BackupLimitAction;
  driveEnabled: boolean;
  driveAutoSync: boolean;
  driveAccount: string;
  driveFolderLocation: string;
  lastRunAt?: string;
  updatedAt?: Timestamp;
}

export interface BackupSummary {
  communitiesCount: number;
  campaignsCount: number;
  movementsCount: number;
  bankTransactionsCount: number;
  documentsCount: number;
  contactsCount: number;
  usersCount: number;
}

export interface BackupRecord {
  id: string;
  name: string;
  type: BackupType;
  createdAt: string;
  sizeBytes: number;
  sizeFormatted: string;
  status: 'completed' | 'failed';
  isAuto: boolean;
  driveSynced: boolean;
  driveFileId?: string;
  driveFileUrl?: string;
  driveLocation?: string;
  createdBy: string;
  summary: BackupSummary;
}

export interface ImportTemplate {
  id: string;
  name: string;
  delimiter: string; // ',', ';', '\t' or '' (auto)
  skipRows: number;
  dateColumn: string;
  valueDateColumn: string;
  conceptColumn: string;
  referenceColumn: string;
  amountMode: 'single' | 'split';
  amountColumn: string;
  debitColumn: string;
  creditColumn: string;
  /** Optional columns (missing in templates saved before they existed). */
  balanceColumn?: string;
  operationTypeColumn?: string;
  currencyColumn?: string;
  dateFormat: 'DD/MM/YYYY' | 'YYYY-MM-DD' | 'MM/DD/YYYY' | 'DD-MM-YYYY';
  decimalSeparator: ',' | '.';
  createdAt: Timestamp;
}
