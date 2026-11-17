import { useState } from 'react';
import { Link } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { useErrorMessage, useSession } from '../../session';
import { formatDate } from '../../lib/format';
import { Alert, Avatar, Button, ErrorText, Field, M3Modal, SideDrawer } from '../../ui';
import type { Campaign, Community, LedgerMovementL2L3 } from '../../types';
import { FlowChip, ReconciliationChip, ReimbursementChip } from './chips';
import { approveMovement, deleteMovement, movementReconciliation, returnMovement, signedCents, submitReceipt } from './service';
import { usePeople } from './people';
import MovementBankLinks from '../bank/MovementBankLinks';
import DocumentsSection from '../documents/DocumentsSection';

interface Props {
  movement: LedgerMovementL2L3 | null;
  campaigns: Map<string, Campaign>;
  communities: Map<string, Community>;
  onClose: () => void;
  onEdit: (m: LedgerMovementL2L3) => void;
}

export default function MovementDrawer({ movement: m, campaigns, communities, onClose, onEdit }: Props) {
  const { t } = useTranslation();
  const { perms, money, locale, labels, settings, intermediateEnabled } = useSession();
  const errorMessage = useErrorMessage();
  const people = usePeople();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [returning, setReturning] = useState(false);
  const [note, setNote] = useState('');

  if (!m) return null;
  const campaign = m.campaignId ? campaigns.get(m.campaignId) : undefined;
  const community = communities.get(m.communityId);
  const payer = people.payer(m);
  const canManage = perms.canEditAnyMovement(m);
  const canReview = perms.canReviewMovement(m);
  const isPayer = m.payerType === 'user' && m.payerId === perms.uid;
  const rules = settings?.complianceRules ?? { requireExpenseApproval: true, requireBankCertificate: false };

  async function run(action: () => Promise<void>, close = false) {
    setBusy(true);
    setError(null);
    try {
      await action();
      if (close) onClose();
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  }

  const canSubmitReceipt =
    m.reimbursementStatus === 'pending_receipt' &&
    (canManage ||
      (m.createdBy === perms.uid && perms.canEditMovement(m)) ||
      isPayer);
  const canApprove = canReview && m.reimbursementStatus === 'pending_review';
  const canReturn = canReview && (m.reimbursementStatus === 'pending_review' || m.reimbursementStatus === 'approved');

  return (
    <SideDrawer
      open
      title={t('movements.detail')}
      onClose={onClose}
      footer={
        <>
          {perms.canDeleteMovement(m) && (
            <Button
              variant="text"
              danger
              icon="delete"
              disabled={busy}
              onClick={() =>
                window.confirm(t('common.deleteConfirm', { name: m.description })) && void run(() => deleteMovement(m), true)
              }
            >
              {t('common.delete')}
            </Button>
          )}
          {perms.canEditMovement(m) && (
            <Button icon="edit" disabled={busy} onClick={() => onEdit(m)}>
              {t('common.edit')}
            </Button>
          )}
          {canReturn && (
            <Button variant="tonal" icon="undo" disabled={busy} onClick={() => setReturning(true)}>
              {t('movements.returnToPayer')}
            </Button>
          )}
          {canApprove && (
            <Button variant="filled" icon="task_alt" disabled={busy} onClick={() => void run(() => approveMovement(m))}>
              {t('movements.approve')}
            </Button>
          )}
          {canSubmitReceipt && (
            <Button variant="filled" icon="receipt_long" disabled={busy} onClick={() => void run(() => submitReceipt(m, rules))}>
              {t('movements.markReceipt')}
            </Button>
          )}
        </>
      }
    >
      <div className="stack">
        <div>
          <div className={`stat-value ${m.type === 'income' ? 'pos' : 'neg'}`}>{money.formatSigned(signedCents(m))}</div>
          <div className="ui" style={{ fontSize: '1.05rem', marginTop: 4 }}>
            {m.description}
          </div>
          <div className="row" style={{ marginTop: 8, gap: 6 }}>
            <FlowChip type={m.type} />
            {m.reimbursementStatus !== 'not_applicable' && <ReimbursementChip status={m.reimbursementStatus} />}
            {perms.canSeeBank && <ReconciliationChip status={movementReconciliation(m)} />}
          </div>
        </div>
        {m.reviewNote && m.reimbursementStatus === 'pending_receipt' && (
          <Alert tone="warning" icon="feedback">
            <strong>{t('movements.reviewNote')}:</strong> {m.reviewNote}
          </Alert>
        )}
        <dl className="kv">
          <dt>{t('common.date')}</dt>
          <dd>{formatDate(m.date, locale)}</dd>
          <dt>{t('common.category')}</dt>
          <dd>{m.category}</dd>
          {intermediateEnabled && (
            <>
              <dt>{labels.community}</dt>
              <dd>
                {community ? (
                  perms.canReadCommunity(community.id) ? (
                    <Link to={`/communities/${community.id}`}>{community.name}</Link>
                  ) : (
                    community.name
                  )
                ) : (
                  '—'
                )}
              </dd>
            </>
          )}
          <dt>{labels.campaign}</dt>
          <dd>
            {campaign ? <Link to={`/campaigns/${campaign.id}`}>{campaign.name}</Link> : t('movements.campaignNone', { campaign: labels.campaignLower })}
          </dd>
          <dt>{t('movements.levelLabel')}</dt>
          <dd>{m.level === 3 ? t('movements.level3') : t('movements.level2')}</dd>
          <dt>{t('movements.payerType')}</dt>
          <dd>
            {payer ? (
              <span className="row" style={{ gap: 8 }}>
                <Avatar name={payer.name || '?'} photoURL={payer.photoURL} size="sm" />
                {payer.name || t('common.unknown')}
                <span className="muted small">· {t(`payerType.${m.payerType}`)}</span>
              </span>
            ) : (
              t('payerType.association_direct')
            )}
          </dd>
          <dt>{t('movements.createdBy')}</dt>
          <dd>{people.userName(m.createdBy) || t('common.unknown')}</dd>
        </dl>

        <DocumentsSection
          movement={m}
          canEdit={perms.canEditMovement(m) || (isPayer && m.reimbursementStatus === 'pending_receipt')}
        />
        {perms.canSeeBank && <MovementBankLinks movement={m} />}
        <ErrorText message={error} />
      </div>

      <M3Modal
        open={returning}
        title={t('movements.returnToPayer')}
        icon="undo"
        onClose={() => setReturning(false)}
        footer={
          <>
            <Button variant="text" onClick={() => setReturning(false)}>
              {t('common.cancel')}
            </Button>
            <Button
              variant="filled"
              disabled={busy || !note.trim()}
              onClick={() =>
                void run(async () => {
                  await returnMovement(m, note);
                  setReturning(false);
                  setNote('');
                })
              }
            >
              {t('common.confirm')}
            </Button>
          </>
        }
      >
        <Field label={t('movements.returnReason')}>
          <textarea
            value={note}
            maxLength={500}
            placeholder={t('movements.returnReasonPlaceholder')}
            onChange={(e) => setNote(e.target.value)}
          />
        </Field>
      </M3Modal>
    </SideDrawer>
  );
}
