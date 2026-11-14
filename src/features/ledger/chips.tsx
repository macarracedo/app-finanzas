import { useTranslation } from 'react-i18next';
import { StatusChip, type Tone } from '../../ui';
import type { BankStatus, CampaignStatus, ReconciliationStatus, ReimbursementStatus } from '../../types';

const REIMB: Record<ReimbursementStatus, { tone: Tone; icon: string }> = {
  not_applicable: { tone: 'neutral', icon: 'account_balance' },
  pending_receipt: { tone: 'warning', icon: 'receipt_long' },
  pending_review: { tone: 'warning', icon: 'hourglass_top' },
  approved: { tone: 'success', icon: 'task_alt' },
  reimbursed: { tone: 'success', icon: 'paid' },
};

export function ReimbursementChip({ status }: { status: ReimbursementStatus }) {
  const { t } = useTranslation();
  const s = REIMB[status];
  return (
    <StatusChip tone={s.tone} icon={s.icon}>
      {t(`reimbursement.${status}`)}
    </StatusChip>
  );
}

const RECON: Record<ReconciliationStatus, { tone: Tone; icon: string }> = {
  unreconciled: { tone: 'warning', icon: 'link_off' },
  partial: { tone: 'warning', icon: 'timelapse' },
  reconciled: { tone: 'success', icon: 'link' },
};

export function ReconciliationChip({ status }: { status: ReconciliationStatus }) {
  const { t } = useTranslation();
  const s = RECON[status];
  return (
    <StatusChip tone={s.tone} icon={s.icon}>
      {t(`reconciliation.${status}`)}
    </StatusChip>
  );
}

const CAMPAIGN: Record<CampaignStatus, Tone> = { draft: 'neutral', active: 'primary', closed: 'success' };

export function CampaignStatusChip({ status }: { status: CampaignStatus }) {
  const { t } = useTranslation();
  return <StatusChip tone={CAMPAIGN[status]}>{t(`campaignStatus.${status}`)}</StatusChip>;
}

const BANK: Record<BankStatus, { tone: Tone; icon: string }> = {
  missing: { tone: 'neutral', icon: 'credit_card_off' },
  pending: { tone: 'warning', icon: 'pending' },
  verified: { tone: 'success', icon: 'verified' },
  rejected: { tone: 'error', icon: 'gpp_bad' },
};

export function BankStatusChip({ status }: { status: BankStatus }) {
  const { t } = useTranslation();
  const s = BANK[status];
  return (
    <StatusChip tone={s.tone} icon={s.icon}>
      {t(`bankStatus.${status}`)}
    </StatusChip>
  );
}

export function FlowChip({ type }: { type: 'income' | 'expense' }) {
  const { t } = useTranslation();
  return (
    <StatusChip tone={type === 'income' ? 'success' : 'error'} icon={type === 'income' ? 'south_west' : 'north_east'}>
      {t(`flow.${type}`)}
    </StatusChip>
  );
}
