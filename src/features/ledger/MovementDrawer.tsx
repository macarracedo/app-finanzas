import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { doc, getDoc, query, where } from 'firebase/firestore';
import { db } from '../../firebase';
import { col, useBillingConfig } from '../../data';
import { useCollection } from '../../lib/hooks';
import type { ContactEntry, FinancialDocument, FinancialProfile } from '../../types';
import { useErrorMessage, useSession } from '../../session';
import { formatDate, formatIban } from '../../lib/format';
import { buildEpcQrPayload, buildSepaPain001Xml, resolveBankPortalUrl, splitPostalAddress } from '../../lib/sepa';
import { MarkdownView } from '../../lib/markdown';
import { Alert, Avatar, Button, ErrorText, Field, IconButton, M3Modal, SideDrawer } from '../../ui';
import type { Campaign, Community, LedgerMovementL2L3 } from '../../types';
import { FlowChip, ReconciliationChip, ReimbursementChip } from './chips';
import { approveMovement, deleteMovement, movementReconciliation, returnMovement, signedCents, submitReceipt } from './service';
import { usePeople } from './people';
import MovementBankLinks from '../bank/MovementBankLinks';
import DocumentsSection from '../documents/DocumentsSection';
import { CreateInvoiceModal } from '../documents/CreateInvoiceModal';
import { extractInvoiceDetails } from '../documents/amount';
import { ContactLink } from '../payers/ContactLink';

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
  const [fullscreen, setFullscreen] = useState(false);
  const [creatingInvoice, setCreatingInvoice] = useState(false);
  const [showTransfer, setShowTransfer] = useState(false);
  const [copiedField, setCopiedField] = useState<string | null>(null);
  const [payerIban, setPayerIban] = useState<string>('');
  const [editableConcept, setEditableConcept] = useState<string>('');
  const [sepaQrUrl, setSepaQrUrl] = useState<string>('');
  const [invoiceStageTarget, setInvoiceStageTarget] = useState<{
    stage: 'invoice' | 'paid';
    sourceDoc: FinancialDocument;
    invoiceNumber: string;
  } | null>(null);
  const [note, setNote] = useState('');

  const billingConfig = useBillingConfig();
  const contacts = useCollection<ContactEntry>(() => col.contacts(), []);
  const issuedDocs = useCollection<FinancialDocument>(
    () => (creatingInvoice || invoiceStageTarget ? query(col.documents(), where('direction', '==', 'issued')) : null),
    [creatingInvoice, Boolean(invoiceStageTarget)],
  );
  useEffect(() => {
    setPayerIban('');
    if (!showTransfer || !m || m.payerType !== 'user' || !m.payerId) return;
    if (!(perms.canManagePayers || perms.canVerifyPayers)) return;
    let cancelled = false;
    getDoc(doc(db, 'financial_profiles', m.payerId))
      .then((snap) => {
        if (cancelled || !snap.exists()) return;
        const fp = snap.data() as Partial<FinancialProfile>;
        if (fp.iban) setPayerIban(fp.iban);
      })
      .catch(() => {
        /* ignore permission or fetch errors */
      });
    return () => {
      cancelled = true;
    };
  }, [showTransfer, m, perms.canManagePayers, perms.canVerifyPayers]);

  const qrPayer = m ? people.payer(m) : null;
  const qrContact = m
    ? contacts.data.find(
        (c) => c.id === m.contactId || (m.payerType === 'user' && m.payerId && c.linkedUserId === m.payerId),
      )
    : undefined;
  const qrBaseConcept = m ? (m.title || m.description || '').trim() : '';
  const qrCampaignName = m?.campaignId ? campaigns.get(m.campaignId)?.name?.trim() ?? '' : '';
  const qrCommunityName = m ? communities.get(m.communityId)?.name?.trim() ?? '' : '';
  const qrDefaultConcept = [qrBaseConcept, qrCampaignName || qrCommunityName].filter(Boolean).join(' - ');
  const qrConcept = editableConcept;
  const qrIbanRaw = m ? qrContact?.ibans[0]?.iban || m.iban || payerIban || '' : '';
  const qrBeneficiary = qrContact?.name || qrPayer?.name || settings?.name || 'Beneficiario';
  const qrAmountCents = m?.amountCents ?? 0;

  useEffect(() => {
    if (showTransfer) {
      setEditableConcept(qrDefaultConcept);
    }
  }, [showTransfer, m?.id, qrDefaultConcept]);

  useEffect(() => {
    if (!showTransfer || !qrIbanRaw || qrAmountCents <= 0) {
      setSepaQrUrl('');
      return;
    }
    let cancelled = false;
    const payload = buildEpcQrPayload({
      beneficiaryName: qrBeneficiary,
      iban: qrIbanRaw,
      amountCents: qrAmountCents,
      concept: qrConcept,
    });
    import('qrcode')
      .then((QRCode) => QRCode.toDataURL(payload, { width: 180, margin: 1 }))
      .then((url) => {
        if (!cancelled) setSepaQrUrl(url);
      })
      .catch(() => {
        if (!cancelled) setSepaQrUrl('');
      });
    return () => {
      cancelled = true;
    };
  }, [showTransfer, qrBeneficiary, qrIbanRaw, qrAmountCents, qrConcept]);

  if (!m) return null;
  const existingInvoiceNumbers = issuedDocs.data
    .map((doc) => extractInvoiceDetails(doc.fileName).invoiceNumber)
    .filter(Boolean);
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
  const contact = contacts.data.find(
    (c) => c.id === m.contactId || (m.payerType === 'user' && m.payerId && c.linkedUserId === m.payerId),
  );
  const canSeeAudit =
    perms.rank === 'superadmin' || perms.rank === 'admin' || (m ? m.createdBy === perms.uid : false);
  const canReturn = canReview && (m.reimbursementStatus === 'pending_review' || m.reimbursementStatus === 'approved');
  const isReconciled = m.amountCents > 0 && m.reconciledCents >= m.amountCents;
  const canTransfer = perms.isAdmin && m.type === 'expense' && !isReconciled;
  const transferConcept = editableConcept;
  const transferIbanRaw = contact?.ibans[0]?.iban || m.iban || payerIban || '';
  const transferIban = transferIbanRaw ? formatIban(transferIbanRaw) : '';
  const transferAmount = money.toInput(m.amountCents);
  const transferBeneficiary = contact?.name || payer?.name || settings?.name || 'Beneficiario';
  const transferTaxId = (contact?.taxId ?? '').trim();
  const transferSwift = (contact?.ibans?.[0]?.swift ?? '').trim().toUpperCase();
  const transferEmail = (contact?.emails?.find((e) => e.email?.trim())?.email ?? '').trim();
  const transferAddr = splitPostalAddress(contact?.address, contact?.city);
  const debtorIban = billingConfig.data?.iban || '';
  const debtorName = billingConfig.data?.name || settings?.name || 'Organizacion';
  const bankPortalUrl = resolveBankPortalUrl(
    billingConfig.data?.bankAppId,
    billingConfig.data?.bankPortalUrl,
    debtorIban,
  );

  function downloadSepaXml() {
    if (!transferIbanRaw || !debtorIban) return;
    const xml = buildSepaPain001Xml({
      debtorName,
      debtorIban,
      creditorName: transferBeneficiary,
      creditorIban: transferIbanRaw,
      amountCents: m!.amountCents,
      concept: transferConcept,
      messageId: `TRF-${m!.id.slice(0, 12)}`,
    });
    const blob = new Blob([xml], { type: 'application/xml;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `transferencia-${m!.date || 'sepa'}-${m!.id.slice(0, 8)}.xml`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
  }

  async function copyTransferField(field: string, value: string) {
    if (!value) return;
    try {
      await navigator.clipboard.writeText(value);
      setCopiedField(field);
      window.setTimeout(() => setCopiedField((prev) => (prev === field ? null : prev)), 1500);
    } catch {
      /* clipboard unavailable */
    }
  }

  const renderCopyField = (key: string, label: string, value: string, tabular = false) => (
    <Field label={label}>
      <div className="row" style={{ gap: 8, alignItems: 'center', flexWrap: 'nowrap' }}>
        <input readOnly className={tabular ? 'tabular' : undefined} value={value} placeholder="—" style={{ flex: 1, minWidth: 0 }} />
        {value && (
          <IconButton
            icon={copiedField === key ? 'check' : 'content_copy'}
            label={copiedField === key ? t('movements.copied') : t('common.copy')}
            onClick={() => void copyTransferField(key, value)}
          />
        )}
      </div>
    </Field>
  );

  return (
    <SideDrawer
      open
      fullscreen={fullscreen}
      title={t('movements.detail')}
      onClose={onClose}
      headerExtra={
        <span className="contact-fullscreen-toggle">
          <IconButton
            icon={fullscreen ? 'fullscreen_exit' : 'fullscreen'}
            label={fullscreen ? t('contacts.exitFullscreen') : t('contacts.fullscreen')}
            onClick={() => setFullscreen((f) => !f)}
          />
        </span>
      }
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
          {canTransfer && (
            <Button variant="tonal" icon="account_balance" disabled={busy} onClick={() => setShowTransfer(true)}>
              {t('movements.makeTransfer')}
            </Button>
          )}
          {perms.isAdmin && m.type === 'income' && m.documentIds.length === 0 && (
            <Button variant="tonal" icon="receipt_long" disabled={busy} onClick={() => setCreatingInvoice(true)}>
              {t('issuedInvoices.createButton')}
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
          <div className="ui" style={{ fontSize: '1.05rem', marginTop: 4, fontWeight: 600 }}>
            {m.title || m.description}
          </div>
          {m.description && (
            <div style={{ marginTop: 6 }}>
              <MarkdownView content={m.description} />
            </div>
          )}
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
          <dt>{t('contacts.singular')}</dt>
          <dd>
            {contact ? (
              <details>
                <summary style={{ cursor: 'pointer', fontWeight: 500, display: 'inline-flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
                  <ContactLink contact={contact} avatarSize={18} />
                  {contact.ibans[0]?.iban ? <span className="muted small tabular">({contact.ibans[0].iban})</span> : null}
                </summary>
                <div className="stack small muted" style={{ gap: 4, marginTop: 6 }}>
                  {contact.ibans.map((i, idx) => (
                    <div key={idx}>
                      {i.label}: {i.iban}
                      {i.bankName ? ` (${i.bankName})` : ''}
                    </div>
                  ))}
                  {contact.phones.filter((p) => p.phone).map((p, idx) => (
                    <div key={idx}>
                      {p.label}: {p.phone}
                    </div>
                  ))}
                  {contact.emails.filter((e) => e.email).map((e, idx) => (
                    <div key={idx}>
                      {e.label}: {e.email}
                    </div>
                  ))}
                  {contact.websiteUrl && (
                    <div>
                      <a href={contact.websiteUrl} target="_blank" rel="noreferrer">
                        {contact.websiteUrl}
                      </a>
                    </div>
                  )}
                </div>
              </details>
            ) : m.iban ? (
              m.iban
            ) : (
              <Button variant="text" small onClick={() => onEdit(m)}>
                {t('common.edit')}
              </Button>
            )}
          </dd>
          {canSeeAudit && (
            <>
              <dt>{t('information.lastUpdate')}</dt>
              <dd>
                {people.userName(m.updatedBy ?? m.createdBy) || t('common.unknown')}
                {m.updatedAt?.toDate ? ` · ${m.updatedAt.toDate().toLocaleString()}` : ''}
              </dd>
              <dt>{t('movements.createdBy')}</dt>
              <dd>
                {people.userName(m.createdBy) || t('common.unknown')}
                {m.createdAt?.toDate ? ` · ${m.createdAt.toDate().toLocaleString()}` : ''}
              </dd>
            </>
          )}
        </dl>

        <DocumentsSection
          movement={m}
          canEdit={perms.canEditMovement(m) || (isPayer && m.reimbursementStatus === 'pending_receipt')}
          onGenerateInvoiceStage={(stage, sourceDoc) => {
            const invoiceNumber = extractInvoiceDetails(sourceDoc.fileName).invoiceNumber;
            setInvoiceStageTarget({ stage, sourceDoc, invoiceNumber });
          }}
        />
        {perms.canSeeBank && <MovementBankLinks movement={m} />}
        <ErrorText message={error} />
      </div>

      <M3Modal
        open={showTransfer}
        title={t('movements.transferTitle')}
        icon="account_balance"
        onClose={() => setShowTransfer(false)}
        footer={
          <div className="row" style={{ gap: 8, flexWrap: 'wrap', justifyContent: 'flex-end', width: '100%' }}>
            {bankPortalUrl && (
              <Button
                variant="outlined"
                icon="open_in_new"
                onClick={() => window.open(bankPortalUrl, '_blank', 'noopener,noreferrer')}
              >
                {t('movements.openBankPortal')}
              </Button>
            )}
            <Button
              variant="tonal"
              icon="download"
              disabled={!transferIbanRaw || !debtorIban}
              onClick={downloadSepaXml}
            >
              {t('movements.downloadSepaXml')}
            </Button>
            <Button variant="filled" onClick={() => setShowTransfer(false)}>
              {t('common.close')}
            </Button>
          </div>
        }
      >
        <div className="stack" style={{ gap: 12 }}>
          {!transferIban && (
            <Alert tone="warning" icon="warning">
              {t('movements.transferIbanMissing')}
            </Alert>
          )}
          {!debtorIban && (
            <Alert tone="info" icon="info">
              {t('movements.transferDebtorIbanMissing')}
            </Alert>
          )}
          {renderCopyField('beneficiary', t('movements.transferBeneficiary'), transferBeneficiary)}
          {renderCopyField('taxId', t('movements.transferTaxId'), transferTaxId, true)}
          {renderCopyField('iban', 'IBAN', transferIban, true)}
          {transferSwift && renderCopyField('swift', 'SWIFT', transferSwift, true)}
          <Field label={t('movements.transferConcept')}>
            <div className="row" style={{ gap: 8, alignItems: 'center', flexWrap: 'nowrap' }}>
              <input
                value={editableConcept}
                onChange={(e) => setEditableConcept(e.target.value)}
                style={{ flex: 1, minWidth: 0 }}
              />
              {editableConcept && (
                <IconButton
                  icon={copiedField === 'concept' ? 'check' : 'content_copy'}
                  label={copiedField === 'concept' ? t('movements.copied') : t('common.copy')}
                  onClick={() => void copyTransferField('concept', editableConcept)}
                />
              )}
            </div>
          </Field>
          {renderCopyField('amount', t('movements.transferAmount'), transferAmount, true)}
          <div className="form-grid">
            {renderCopyField('address', t('movements.transferAddress'), transferAddr.address)}
            {renderCopyField('city', t('movements.transferCity'), transferAddr.city)}
          </div>
          <div className="form-grid">
            {renderCopyField('postalCode', t('movements.transferPostalCode'), transferAddr.postalCode, true)}
            {renderCopyField('email', t('movements.transferEmail'), transferEmail)}
          </div>
          {sepaQrUrl && (
            <div className="stack" style={{ alignItems: 'center', gap: 6, paddingTop: 6 }}>
              <div className="small muted">{t('movements.sepaQrTitle')}</div>
              <img
                src={sepaQrUrl}
                alt={t('movements.sepaQrTitle')}
                style={{ width: 168, height: 168, borderRadius: 8, background: '#fff', padding: 6, border: '1px solid var(--outline)' }}
              />
              <div className="xsmall muted" style={{ textAlign: 'center' }}>{t('movements.sepaQrHint')}</div>
            </div>
          )}
        </div>
      </M3Modal>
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
      {(creatingInvoice || invoiceStageTarget) && (
        <CreateInvoiceModal
          open
          existingNumbers={
            invoiceStageTarget?.invoiceNumber
              ? existingInvoiceNumbers.filter((n) => n !== invoiceStageTarget.invoiceNumber)
              : existingInvoiceNumbers
          }
          contacts={contacts.data}
          initialData={
            invoiceStageTarget
              ? (() => {
                  const draftInfo = extractInvoiceDetails(invoiceStageTarget.sourceDoc.fileName);
                  return {
                    stage: invoiceStageTarget.stage,
                    invoiceNumber: invoiceStageTarget.invoiceNumber || draftInfo.invoiceNumber || undefined,
                    communityId: invoiceStageTarget.sourceDoc.scopeCommunityId || m.communityId,
                    campaignId: invoiceStageTarget.sourceDoc.scopeCampaignId ?? m.campaignId ?? '',
                    contactId: invoiceStageTarget.sourceDoc.contactId ?? contact?.id ?? m.contactId ?? '',
                    recipientName: draftInfo.recipientName || undefined,
                    recipientTaxId: draftInfo.taxId || undefined,
                    concept: draftInfo.concept || undefined,
                    amountCents: invoiceStageTarget.sourceDoc.amountCents ?? draftInfo.amountCents ?? m.amountCents,
                    vatIncluded: true,
                    issueDate:
                      invoiceStageTarget.sourceDoc.issueDate ||
                      invoiceStageTarget.sourceDoc.documentDate ||
                      draftInfo.issueDate ||
                      m.date,
                    movementId: m.id,
                  };
                })()
              : {
                  communityId: m.communityId,
                  campaignId: m.campaignId ?? '',
                  contactId: contact?.id ?? m.contactId ?? '',
                  concept: m.title || m.description,
                  amountCents: m.amountCents,
                  vatIncluded: true,
                  issueDate: m.date,
                  movementId: m.id,
                }
          }
          onClose={() => {
            setCreatingInvoice(false);
            setInvoiceStageTarget(null);
          }}
        />
      )}
    </SideDrawer>
  );
}
