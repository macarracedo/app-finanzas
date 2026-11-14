import type { Timestamp } from 'firebase/firestore';

export type Role = 'pending' | 'viewer' | 'treasurer' | 'admin';
export type FlowType = 'income' | 'expense';
export type CampaignStatus = 'draft' | 'active' | 'closed';

export interface UserProfile {
  id: string;
  email: string;
  displayName: string;
  photoURL?: string;
  role: Role;
  communityIds: string[];
  createdAt: Timestamp;
}

export interface Community {
  id: string;
  name: string;
  description: string;
  active: boolean;
  createdAt: Timestamp;
  createdBy: string;
}

export interface Campaign {
  id: string;
  communityId: string;
  name: string;
  description: string;
  startDate: Timestamp;
  endDate: Timestamp;
  status: CampaignStatus;
  createdAt: Timestamp;
  createdBy: string;
  updatedAt: Timestamp;
}

export interface BudgetLine {
  id: string;
  type: FlowType;
  category: string;
  concept: string;
  plannedCents: number;
}

export interface Tx {
  id: string;
  communityId: string;
  campaignId: string | null;
  type: FlowType;
  amountCents: number;
  date: Timestamp;
  concept: string;
  category: string;
  notes: string;
  createdAt: Timestamp;
  createdBy: string;
  updatedAt: Timestamp;
}

export const ROLE_LABELS: Record<Role, string> = {
  pending: 'Pendiente',
  viewer: 'Lectura',
  treasurer: 'Tesorería',
  admin: 'Administración',
};

export const STATUS_LABELS: Record<CampaignStatus, string> = {
  draft: 'Borrador',
  active: 'Activa',
  closed: 'Cerrada',
};
