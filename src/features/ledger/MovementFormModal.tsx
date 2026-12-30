import { useEffect, useMemo, useState } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { collection, query, where } from 'firebase/firestore';
import { db } from '../../firebase';
import { col, useBudgetLines, useDocumentsByIds } from '../../data';
import { useCollection } from '../../lib/hooks';
import { useErrorMessage, useSession } from '../../session';
import { contactDisplayName, isISODate, todayISO } from '../../lib/format';
import { MarkdownView } from '../../lib/markdown';
import { Alert, Avatar, Button, ErrorText, Field, Icon, IconButton, M3Modal, Segmented } from '../../ui';
import type { Campaign, Community, ContactEntry, FinancialDocument, FinancialProfile, FlowType, LedgerMovementL2L3, PayerType } from '../../types';
import { createMovement, updateMovement } from './service';
import { usePeople } from './people';
import { CatalogList, PendingDocuments, expectedDirection, useReusableDocuments } from '../documents/DocumentPickers';
import { DocumentViewer, canPreview, viewTargetOf, type ViewTarget } from '../documents/DocumentViewer';
import { usePickFromDrive } from '../documents/DocumentsSection';
import { CreateInvoiceModal } from '../documents/CreateInvoiceModal';
import { extractAmountFromName, extractInvoiceDetails, parseAmountExpression } from '../documents/amount';
import { updateDocumentAmount } from '../documents/service';
import DriveBrowser from '../drive/DriveBrowser';
import { parseFileName } from '../drive/catalog';
import { attachDocuments, type PickedDriveFile } from '../drive/service';

const NO_IDS: string[] = [];

interface Props {
  open: boolean;
  onClose: (createdId?: string) => void;
  editing: LedgerMovementL2L3 | null;
  communities: Community[];
  campaigns: Campaign[];
  fixedCommunityId?: string;
  fixedCampaignId?: string;
  initialContactId?: string;
  initialIban?: string;
}

export default function MovementFormModal(props: Props) {
  if (!props.open) return null;
  return <MovementForm {...props} />;
}

function MovementForm({ onClose, editing, communities, campaigns, fixedCommunityId, fixedCampaignId, initialContactId, initialIban }: Props) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const location = useLocation();
  const { perms, settings, labels, money, profile, intermediateEnabled } = useSession();
  const errorMessage = useErrorMessage();
  const people = usePeople();

  const contributableCommunities = useMemo(
    () =>
      communities.filter(
        (c) =>
          c.active &&
          (perms.canContributeCommunity(c.id) ||
            campaigns.some((cp) => cp.communityId === c.id && perms.canContributeCampaign(cp))),
      ),
    [communities, campaigns, perms],
  );

  const fixedCampaign = fixedCampaignId ? campaigns.find((c) => c.id === fixedCampaignId) : undefined;
  const [communityId, setCommunityId] = useState<string>(
    editing?.communityId ?? fixedCampaign?.communityId ?? fixedCommunityId ?? contributableCommunities[0]?.id ?? '',
  );
  const campaignOptions = campaigns.filter(
    (c) =>
      c.communityId === communityId &&
      (perms.canContributeCampaign(c) || c.id === editing?.campaignId) &&
      (c.status !== 'closed' || perms.canEditCampaign(c) || c.id === editing?.campaignId),
  );
  const allowLevel2 = perms.canContributeCommunity(communityId);
  const [campaignId, setCampaignId] = useState<string>(
    editing ? editing.campaignId ?? '' : fixedCampaignId ?? (allowLevel2 ? '' : campaignOptions[0]?.id ?? ''),
  );
  const lines = useBudgetLines(campaignId);
  const [budgetLineId, setBudgetLineId] = useState<string>(editing?.budgetLineId ?? '');
  const [type, setType] = useState<FlowType>(editing?.type ?? 'expense');
  const [date, setDate] = useState(editing?.date ?? todayISO());
  const [amount, setAmount] = useState(editing ? money.toInput(editing.amountCents) : '');
  const [title, setTitle] = useState(editing?.title ?? editing?.description ?? '');
  const [description, setDescription] = useState(editing?.description ?? '');
  const [descMode, setDescMode] = useState<'code' | 'preview' | 'split'>('code');
  const [category, setCategory] = useState(editing?.category ?? '');
  const [payerType, setPayerType] = useState<PayerType>(
    editing?.payerType ?? (initialContactId ? 'association_direct' : 'association_direct'),
  );
  const [payerId, setPayerId] = useState<string>(editing?.payerId ?? '');
  const [contactId, setContactId] = useState<string>(editing?.contactId ?? initialContactId ?? '');
  const [manualIban, setManualIban] = useState<string>(editing?.iban ?? initialIban ?? '');
  const [creatingInvoice, setCreatingInvoice] = useState(false);
  const [fullscreen, setFullscreen] = useState(false);
  const contacts = useCollection<ContactEntry>(() => col.contacts(), []);
  const issuedDocs = useCollection<FinancialDocument>(
    () => (creatingInvoice ? query(col.documents(), where('direction', '==', 'issued')) : null),
    [creatingInvoice],
  );
  const existingInvoiceNumbers = issuedDocs.data
    .map((doc) => extractInvoiceDetails(doc.fileName).invoiceNumber)
    .filter(Boolean);
  const financialProfiles = useCollection<FinancialProfile>(
    () => (perms.canManagePayers || perms.canVerifyPayers ? collection(db, 'financial_profiles') : null),
    [perms.canManagePayers, perms.canVerifyPayers],
  );
  const fpById = useMemo(
    () => new Map(financialProfiles.data.map((fp) => [fp.id, fp])),
    [financialProfiles.data],
  );
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Existing documents when editing, with editable per-invoice amounts.
  const linkedDocs = useDocumentsByIds(editing?.documentIds ?? NO_IDS);
  const [docAmounts, setDocAmounts] = useState<Record<string, string>>({});
  const [editedDocIds, setEditedDocIds] = useState<Record<string, boolean>>({});
  useEffect(() => {
    if (!editing || linkedDocs.data.length === 0) return;
    setDocAmounts((prev) => {
      const next = { ...prev };
      let changed = false;
      for (const d of linkedDocs.data) {
        if (editedDocIds[d.id] || prev[d.id] !== undefined) continue;
        const initial =
          d.amountCents !== undefined && d.amountCents !== null ? d.amountCents : extractAmountFromName(d.fileName);
        next[d.id] = initial !== null ? money.toInput(initial) : '';
        changed = true;
      }
      return changed ? next : prev;
    });
  }, [editing, linkedDocs.data, editedDocIds, money]);

  const parsedDocAmounts = useMemo(() => {
    const map = new Map<string, number | null>();
    for (const d of linkedDocs.data) {
      const raw = (docAmounts[d.id] ?? '').trim();
      map.set(d.id, raw ? (parseAmountExpression(raw) ?? money.parse(raw)) : null);
    }
    return map;
  }, [linkedDocs.data, docAmounts, money]);
  const hasAnyDocAmount = Array.from(parsedDocAmounts.values()).some((v) => v !== null);
  const docsTotalCents = Array.from(parsedDocAmounts.values()).reduce<number>((sum, v) => sum + (v ?? 0), 0);
  const movementTargetCents = money.parse(amount) ?? editing?.amountCents ?? 0;
  const docsTotalMismatch = hasAnyDocAmount && movementTargetCents > 0 && docsTotalCents !== movementTargetCents;

  // Receipts linked on creation (new movements only), with a side preview to read the amount.
  const [dateTouched, setDateTouched] = useState(false);
  const [docsPanel, setDocsPanel] = useState(false);
  const [browsing, setBrowsing] = useState(false);
  const [chosen, setChosen] = useState<FinancialDocument[]>([]);
  const [picked, setPicked] = useState<PickedDriveFile[]>([]);
  const [preview, setPreview] = useState<ViewTarget | null>(null);
  const [createdId, setCreatedId] = useState<string | null>(null);
  const reusable = useReusableDocuments(!editing && (docsPanel || browsing || picked.length > 0));
  const { catalog, toPicked } = usePickFromDrive(expectedDirection(type));
  const registeredDriveIds = useMemo(
    () => new Set(reusable.data.filter((d) => d.driveFileId).map((d) => d.driveFileId)),
    [reusable.data],
  );
  const chosenIds = useMemo(() => new Set(chosen.map((d) => d.id)), [chosen]);

  /** Fills empty fields from the receipt: date and merchant/concept from "YYYYMMDD merchant concept.pdf". */
  function prefill(name: string, documentDate: string) {
    const parsed = parseFileName(name);
    if (!description.trim() && parsed.title) setDescription(parsed.title.slice(0, 200));
    const d = documentDate || parsed.date;
    if (!dateTouched && d) setDate(d);
  }

  const scope = { communityId, campaignId: campaignId || null };
  const canPickAnyone = perms.canEditAnyMovement(scope);
  const locked = !!editing && (editing.linkedBankTransactionIds?.length ?? 0) > 0;

  useEffect(() => {
    if (!contactId && manualIban.trim()) {
      const clean = manualIban.replace(/\s+/g, '').toUpperCase();
      const matched = contacts.data.find((c) =>
        c.ibans.some((i) => i.iban.replace(/\s+/g, '').toUpperCase() === clean),
      );
      if (matched) setContactId(matched.id);
    }
  }, [contacts.data, contactId, manualIban]);

  // Keep the selections consistent when the scope changes.
  useEffect(() => {
    if (campaignId && !campaignOptions.some((c) => c.id === campaignId) && campaignId !== fixedCampaignId) {
      setCampaignId(allowLevel2 ? '' : campaignOptions[0]?.id ?? '');
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [communityId]);
  useEffect(() => {
    if (budgetLineId && !lines.loading && !lines.data.some((l) => l.id === budgetLineId)) setBudgetLineId('');
  }, [lines, budgetLineId]);
  useEffect(() => {
    if (payerType === 'user' && !canPickAnyone && payerId !== perms.uid) setPayerId(perms.uid);
  }, [payerType, canPickAnyone, payerId, perms.uid]);

  const categories = settings?.categories[type] ?? [];
  const lineOptions = lines.data.filter((l) => l.type === type);

  async function submit() {
    if (!title.trim()) return setError(t('errors.required'));
    const cents = money.parse(amount);
    if (cents === null) return setError(t('errors.amountInvalid'));
    if (!isISODate(date)) return setError(t('errors.dateInvalid'));
    if (!communityId || !category.trim()) return setError(t('errors.required'));
    if (!campaignId && !allowLevel2) return setError(t('errors.required'));
    const effectivePayer: PayerType = type === 'income' ? 'association_direct' : payerType;
    if (effectivePayer !== 'association_direct' && !payerId) return setError(t('movements.pickPayer'));
    setBusy(true);
    setError(null);
    const input = {
      communityId,
      campaignId: campaignId || null,
      budgetLineId: campaignId && budgetLineId ? budgetLineId : null,
      type,
      date,
      amountCents: cents,
      title: title.trim().slice(0, 120),
      description: (description.trim() || title.trim()).slice(0, 2000),
      category: category.slice(0, 50),
      payerType: effectivePayer,
      payerId: effectivePayer === 'association_direct' ? null : payerId,
      contactId: effectivePayer === 'association_direct' ? contactId || null : null,
      iban: effectivePayer === 'association_direct' ? manualIban.trim() || null : null,
    };
    let newId: string | null = null;
    try {
      if (editing) {
        await updateMovement(editing, input);
        const docUpdates = linkedDocs.data
          .map((d) => {
            const nextVal = parsedDocAmounts.get(d.id) ?? null;
            const prevVal = d.amountCents ?? null;
            return nextVal !== prevVal ? updateDocumentAmount(d.id, nextVal) : null;
          })
          .filter((p): p is Promise<void> => p !== null);
        if (docUpdates.length > 0) await Promise.all(docUpdates);
        onClose();
        return;
      }
      newId = await createMovement(input, perms.uid);
      // A new movement starts without documents (rules), so they are linked right after.
      if (chosen.length + picked.length > 0) {
        const res = await attachDocuments(
          { id: newId, communityId, campaignId: campaignId || null, documentIds: [] },
          { existing: chosen, drive: picked },
          perms.uid,
        );
        if (res.blocked.length > 0) {
          setCreatedId(newId);
          setError(t('movements.docsLinkFailed', { message: t('drive.blocked', { files: res.blocked.join(', ') }) }));
          setBusy(false);
          return;
        }
      }
      onClose(newId);
    } catch (e) {
      if (newId) {
        // The movement exists: never offer "save" again (it would duplicate it).
        setCreatedId(newId);
        setError(t('movements.docsLinkFailed', { message: errorMessage(e) }));
      } else setError(errorMessage(e));
      setBusy(false);
    }
  }

  const payerOptions: { value: PayerType; label: string }[] = [
    { value: 'association_direct', label: t('payerType.association_direct') },
    { value: 'user', label: t('payerType.user') },
    ...(perms.canManagePayers && canPickAnyone ? [{ value: 'external_person' as const, label: t('payerType.external_person') }] : []),
  ];

  return (
    <M3Modal
      open
      wide
      fullscreen={fullscreen}
      icon={editing ? 'edit' : 'add_card'}
      title={editing ? t('movements.edit') : t('movements.new')}
      onClose={() => onClose(createdId ?? undefined)}
      headerActions={
        <span className="contact-fullscreen-toggle">
          <IconButton
            icon={fullscreen ? 'fullscreen_exit' : 'fullscreen'}
            label={fullscreen ? t('contacts.exitFullscreen') : t('contacts.fullscreen')}
            onClick={() => setFullscreen((f) => !f)}
          />
        </span>
      }
      footer={
        createdId ? (
          <Button variant="filled" onClick={() => onClose(createdId)}>
            {t('common.close')}
          </Button>
        ) : (
          <>
            <Button variant="text" onClick={() => onClose()} disabled={busy}>
              {t('common.cancel')}
            </Button>
            {perms.isAdmin && editing && type === 'income' && editing.documentIds.length === 0 && (
              <Button variant="tonal" icon="receipt_long" disabled={busy} onClick={() => setCreatingInvoice(true)}>
                {t('issuedInvoices.createButton')}
              </Button>
            )}
            <Button variant="filled" onClick={() => void submit()} disabled={busy}>
              {busy ? t('common.saving') : t('common.save')}
            </Button>
          </>
        )
      }
    >
      <div className={preview ? 'with-preview' : undefined}>
      <div className="form">
        {locked && <Alert tone="warning">{t('movements.lockedReconciled')}</Alert>}
        <Segmented
          value={type}
          onChange={(v) => !locked && setType(v)}
          options={[
            { value: 'expense', label: t('flow.expense'), icon: 'north_east' },
            { value: 'income', label: t('flow.income'), icon: 'south_west' },
          ]}
        />
        <div className="form-grid">
          {intermediateEnabled && (
            <Field label={labels.community}>
              <select
                value={communityId}
                disabled={locked || !!fixedCommunityId || !!fixedCampaignId}
                onChange={(e) => setCommunityId(e.target.value)}
              >
                {contributableCommunities.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
                {communityId && !contributableCommunities.some((c) => c.id === communityId) && (
                  <option value={communityId}>{communities.find((c) => c.id === communityId)?.name ?? communityId}</option>
                )}
              </select>
            </Field>
          )}
          <Field label={labels.campaign}>
            <select value={campaignId} disabled={locked || !!fixedCampaignId} onChange={(e) => setCampaignId(e.target.value)}>
              {allowLevel2 && <option value="">{t('movements.campaignNone', { campaign: labels.campaignLower })}</option>}
              {campaignOptions.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            </select>
          </Field>
          {campaignId && (
            <Field label={t('movements.budgetLine')}>
              <select value={budgetLineId} onChange={(e) => setBudgetLineId(e.target.value)}>
                <option value="">{t('movements.budgetLineNone')}</option>
                {lineOptions.map((l) => (
                  <option key={l.id} value={l.id}>
                    {l.category} · {l.concept}
                  </option>
                ))}
              </select>
            </Field>
          )}
        </div>
        <div className="form-grid">
          <Field label={t('common.date')}>
            <input
              type="date"
              value={date}
              required
              onChange={(e) => {
                setDate(e.target.value);
                setDateTouched(true);
              }}
            />
          </Field>
          <Field label={`${t('common.amount')} (${settings?.currency ?? ''})`}>
            <input
              inputMode="decimal"
              value={amount}
              disabled={locked}
              placeholder={money.toInput(0)}
              required
              onChange={(e) => setAmount(e.target.value)}
              className="tabular"
            />
          </Field>
          <Field label={t('common.category')}>
            <input
              list="movement-categories"
              value={category}
              maxLength={50}
              required
              onChange={(e) => {
                setCategory(e.target.value);
                const line = lineOptions.find((l) => l.category === e.target.value);
                if (line && !budgetLineId) setBudgetLineId(line.id);
              }}
            />
            <datalist id="movement-categories">
              {categories.map((c) => (
                <option key={c} value={c} />
              ))}
            </datalist>
          </Field>
        </div>
        <Field label={t('bank.concept')}>
          <input
            required
            value={title}
            maxLength={120}
            onChange={(e) => setTitle(e.target.value)}
          />
        </Field>
        <div className="field">
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8, flexWrap: 'wrap' }}>
            <span className="field__label">{t('movements.description')} ({t('common.optional')})</span>
            <Segmented
              value={descMode}
              onChange={(v) => setDescMode(v as 'code' | 'preview' | 'split')}
              options={[
                { value: 'code', label: t('help.modeCode', { defaultValue: 'Markdown' }) },
                { value: 'preview', label: t('help.modePreview', { defaultValue: 'Vista previa' }) },
                { value: 'split', label: t('help.modeSplit', { defaultValue: 'Paralelo' }) },
              ]}
            />
          </div>
          {descMode === 'code' && (
            <textarea
              rows={5}
              value={description}
              maxLength={2000}
              placeholder={t('movements.descriptionPlaceholder')}
              onChange={(e) => setDescription(e.target.value)}
            />
          )}
          {descMode === 'preview' && (
            <div
              onClick={() => setDescMode('split')}
              title={t('common.edit')}
              style={{
                minHeight: 112,
                padding: '10px 12px',
                borderRadius: 10,
                border: '1px solid var(--md-outline-variant)',
                background: 'var(--md-surface-container-low)',
                cursor: 'pointer',
              }}
            >
              <MarkdownView content={description || '—'} />
            </div>
          )}
          {descMode === 'split' && (
            <div className="md-split">
              <textarea
                rows={5}
                value={description}
                maxLength={2000}
                placeholder={t('movements.descriptionPlaceholder')}
                onChange={(e) => setDescription(e.target.value)}
                style={{ minHeight: 140 }}
              />
              <div
                style={{
                  minHeight: 140,
                  padding: '10px 12px',
                  borderRadius: 10,
                  border: '1px solid var(--md-outline-variant)',
                  background: 'var(--md-surface-container-low)',
                  overflow: 'auto',
                }}
              >
                <MarkdownView content={description || '—'} />
              </div>
            </div>
          )}
        </div>
        {type === 'expense' && (
          <div className="form-grid">
            <Field label={t('movements.payerType')}>
              <select
                value={payerType}
                onChange={(e) => {
                  const v = e.target.value as PayerType;
                  setPayerType(v);
                  setPayerId(v === 'user' && !canPickAnyone ? perms.uid : '');
                  if (v !== 'association_direct') {
                    setContactId('');
                    setManualIban('');
                  }
                }}
              >
                {payerOptions.map((o) => (
                  <option key={o.value} value={o.value}>
                    {o.label}
                  </option>
                ))}
              </select>
            </Field>
            {payerType === 'user' && (
              <Field label={t('movements.payer')}>
                <select value={payerId} disabled={!canPickAnyone} onChange={(e) => setPayerId(e.target.value)}>
                  <option value="">{t('movements.pickPayer')}</option>
                  {!canPickAnyone && (
                    <option value={perms.uid}>{t('movements.payerMe', { name: profile?.displayName ?? '' })}</option>
                  )}
                  {canPickAnyone &&
                    people.directory.data.map((d) => (
                      <option key={d.id} value={d.id}>
                        {d.id === perms.uid ? t('movements.payerMe', { name: d.displayName }) : d.displayName}
                      </option>
                    ))}
                </select>
              </Field>
            )}
            {payerType === 'external_person' && (
              <Field label={t('movements.payer')}>
                <select value={payerId} onChange={(e) => setPayerId(e.target.value)}>
                  <option value="">{t('movements.pickPayer')}</option>
                  {people.externals.data
                    .filter((x) => !x.mergedIntoUid)
                    .map((x) => (
                      <option key={x.id} value={x.id}>
                        {x.name}
                      </option>
                    ))}
                </select>
              </Field>
            )}
          </div>
        )}
        {(type === 'income' || payerType === 'association_direct') && (
          <>
            <Field label={t('contacts.singular')}>
              <div className="row" style={{ gap: 8, alignItems: 'center' }}>
                <details style={{ position: 'relative', flex: 1 }}>
                  <summary
                    style={{
                      listStyle: 'none',
                      cursor: 'pointer',
                      padding: '6px 10px',
                      borderRadius: 8,
                      border: '1px solid var(--outline)',
                      background: 'var(--surface)',
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'space-between',
                      gap: 8,
                    }}
                  >
                    {(() => {
                      const selContact = contacts.data.find((x) => x.id === contactId);
                      const selUser = contactId.startsWith('user_')
                        ? people.directory.data.find((d) => `user_${d.id}` === contactId)
                        : undefined;
                      const label = contactDisplayName(selContact) || selUser?.displayName || '—';
                      const photo = selContact?.photoUrl || selUser?.photoURL;
                      return (
                        <span className="row" style={{ gap: 8, alignItems: 'center' }}>
                          {(selContact || selUser) && <Avatar name={label} photoURL={photo} size="sm" />}
                          <span className="small">{label}</span>
                        </span>
                      );
                    })()}
                    <Icon name="expand_more" />
                  </summary>
                  <div
                    style={{
                      position: 'absolute',
                      top: 'calc(100% + 4px)',
                      left: 0,
                      right: 0,
                      maxHeight: 220,
                      overflowY: 'auto',
                      background: 'var(--surface)',
                      border: '1px solid var(--outline)',
                      borderRadius: 8,
                      boxShadow: 'var(--elev-3)',
                      zIndex: 50,
                      padding: 4,
                    }}
                  >
                    <button
                      type="button"
                      className="user-menu-item"
                      onClick={(e) => {
                        setContactId('');
                        setManualIban('');
                        e.currentTarget.closest('details')?.removeAttribute('open');
                      }}
                    >
                      —
                    </button>
                    {contacts.data
                      .filter(
                        (c) =>
                          perms.readsAllCampaigns ||
                          perms.readsAllMovements ||
                          c.createdBy === perms.uid ||
                          !c.communityIds?.length ||
                          (communityId && c.communityIds.includes(communityId)),
                      )
                      .map((c) => (
                        <button
                          key={c.id}
                          type="button"
                          className="user-menu-item"
                          onClick={(e) => {
                            setContactId(c.id);
                            const iban = c.ibans[0]?.iban || (c.linkedUserId ? fpById.get(c.linkedUserId)?.iban : '') || '';
                            setManualIban(iban);
                            e.currentTarget.closest('details')?.removeAttribute('open');
                          }}
                        >
                          <Avatar name={contactDisplayName(c)} photoURL={c.photoUrl} size="sm" />
                          <span>{contactDisplayName(c)}</span>
                        </button>
                      ))}
                    {people.directory.data
                      .filter((d) => !d.mergedInto && !contacts.data.some((c) => c.linkedUserId === d.id))
                      .map((d) => (
                        <button
                          key={`user_${d.id}`}
                          type="button"
                          className="user-menu-item"
                          onClick={(e) => {
                            setContactId(`user_${d.id}`);
                            setManualIban(fpById.get(d.id)?.iban ?? '');
                            e.currentTarget.closest('details')?.removeAttribute('open');
                          }}
                        >
                          <Avatar name={d.displayName} photoURL={d.photoURL} size="sm" />
                          <span>{d.displayName}</span>
                        </button>
                      ))}
                  </div>
                </details>
                <Button
                  type="button"
                  variant="outlined"
                  small
                  icon="add"
                  onClick={() => {
                    const params = new URLSearchParams();
                    const prefillName = (title.trim() || description.trim()).slice(0, 120);
                    if (prefillName) params.set('name', prefillName);
                    const prefillNotes = description.trim().slice(0, 1000);
                    if (prefillNotes) params.set('notes', prefillNotes);
                    if (manualIban.trim()) params.set('iban', manualIban.trim());
                    if (communityId) params.set('communityId', communityId);
                    if (editing) params.set('movementId', editing.id);
                    params.set('returnTo', `${location.pathname}${location.search}`);
                    onClose();
                    navigate(`/contacts?${params.toString()}`);
                  }}
                >
                  {t('contacts.new')}
                </Button>
              </div>
            </Field>
            <Field label={t('contacts.iban')}>
              <div className="row" style={{ gap: 8 }}>
                <input
                  placeholder="ES00 0000 0000 0000 0000 0000"
                  value={manualIban}
                  disabled={Boolean(contactId)}
                  onChange={(e) => setManualIban(e.target.value)}
                />
                {contactId && (
                  <Button
                    type="button"
                    variant="outlined"
                    small
                    icon="edit"
                    onClick={() => {
                  const returnTo = encodeURIComponent(`${location.pathname}${location.search}`);
                  onClose();
                  navigate(`/contacts?edit=${encodeURIComponent(contactId)}&returnTo=${returnTo}`);
                }}
                  >
                    {t('common.edit')}
                  </Button>
                )}
              </div>
            </Field>
          </>
        )}
        {editing && linkedDocs.data.length > 0 && (
          <Field label={t('documents.title')} hint={t('documents.invoiceAmountHint')}>
            <div className="stack" style={{ gap: 8 }}>
              <div className="table-wrap">
                <table>
                  <thead>
                    <tr>
                      <th>{t('documents.title')}</th>
                      <th className="num" style={{ width: 140 }}>{t('documents.invoiceAmount')}</th>
                      <th style={{ width: 44 }} />
                    </tr>
                  </thead>
                  <tbody>
                    {linkedDocs.data.map((d) => {
                      const previewable = canPreview(d);
                      const openDoc = () =>
                        previewable ? setPreview(viewTargetOf(d)) : window.open(d.fileUrl, '_blank', 'noopener,noreferrer');
                      return (
                        <tr key={d.id}>
                          <td>
                            <button
                              type="button"
                              className="btn text sm"
                              style={{ padding: 0, height: 'auto', textAlign: 'left', color: 'inherit' }}
                              onClick={openDoc}
                              title={d.fileName}
                            >
                              <span className="ellipsis" style={{ maxWidth: 220, display: 'inline-block' }}>
                                {d.fileName}
                              </span>
                            </button>
                          </td>
                          <td className="num">
                            <input
                              type="text"
                              className="tabular"
                              placeholder="0,00"
                              style={{ textAlign: 'right', maxWidth: 120 }}
                              value={docAmounts[d.id] ?? ''}
                              onChange={(e) => {
                                const v = e.target.value;
                                setEditedDocIds((prev) => ({ ...prev, [d.id]: true }));
                                setDocAmounts((prev) => ({ ...prev, [d.id]: v }));
                              }}
                              onBlur={() => {
                                const raw = (docAmounts[d.id] ?? '').trim();
                                if (!/[+\-*/()]/.test(raw)) return;
                                const result = parseAmountExpression(raw);
                                if (result !== null) {
                                  setEditedDocIds((prev) => ({ ...prev, [d.id]: true }));
                                  setDocAmounts((prev) => ({ ...prev, [d.id]: money.toInput(result) }));
                                }
                              }}
                              onKeyDown={(e) => {
                                if (e.key === 'Enter') {
                                  const raw = (docAmounts[d.id] ?? '').trim();
                                  if (/[+\-*/()]/.test(raw)) {
                                    const result = parseAmountExpression(raw);
                                    if (result !== null) {
                                      e.preventDefault();
                                      setEditedDocIds((prev) => ({ ...prev, [d.id]: true }));
                                      setDocAmounts((prev) => ({ ...prev, [d.id]: money.toInput(result) }));
                                    }
                                  }
                                }
                              }}
                            />
                          </td>
                          <td style={{ textAlign: 'right', whiteSpace: 'nowrap' }}>
                            <IconButton
                              icon={previewable ? 'visibility' : 'open_in_new'}
                              label={previewable ? t('documents.preview') : t('common.open')}
                              onClick={openDoc}
                            />
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                  {linkedDocs.data.length > 1 && (
                    <tfoot>
                      <tr>
                        <td style={{ fontWeight: 600 }}>{t('documents.invoiceTotal')}</td>
                        <td
                          className={`num tabular${docsTotalMismatch ? ' neg' : ''}`}
                          style={{ fontWeight: 700, color: docsTotalMismatch ? 'var(--error)' : undefined }}
                        >
                          {money.format(docsTotalCents)}
                        </td>
                        <td />
                      </tr>
                    </tfoot>
                  )}
                </table>
              </div>
              {docsTotalMismatch && (
                <Alert tone="error" icon="error">
                  {t('documents.totalMismatch', {
                    total: money.format(docsTotalCents),
                    expected: money.format(movementTargetCents),
                    diff: money.formatSigned(docsTotalCents - movementTargetCents),
                  })}
                </Alert>
              )}
            </div>
          </Field>
        )}
        {!editing && (
          <Field label={`${t('movements.documents')} (${t('common.optional')})`} hint={t('movements.documentsHint')}>
            <div className="stack" style={{ gap: 8 }}>
              <div className="row">
                <Button
                  variant={docsPanel ? 'filled' : 'tonal'}
                  small
                  icon="library_books"
                  onClick={() => setDocsPanel((v) => !v)}
                >
                  {t('documents.modeExisting')}
                </Button>
                <Button variant="tonal" small icon="add_to_drive" onClick={() => setBrowsing(true)}>
                  {t('documents.modePickDrive')}
                </Button>
              </div>
              <PendingDocuments
                existing={chosen}
                drive={picked}
                registeredDriveIds={registeredDriveIds}
                previewId={preview?.driveFileId}
                onPreviewExisting={(d) => setPreview(viewTargetOf(d))}
                onPreviewDrive={(f) => setPreview({ name: f.name, driveFileId: f.id, url: f.webViewLink })}
                onRemoveExisting={(d) => setChosen((c) => c.filter((x) => x.id !== d.id))}
                onRemoveDrive={(f) => setPicked((p) => p.filter((x) => x.id !== f.id))}
                onDriveDirection={(f, d) => setPicked((p) => p.map((x) => (x.id === f.id ? { ...x, direction: d } : x)))}
              />
              {docsPanel && (
                <CatalogList
                  docs={reusable}
                  date={date}
                  type={type}
                  excludeIds={NO_IDS}
                  selected={chosenIds}
                  onToggle={(d) => {
                    if (chosenIds.has(d.id)) {
                      setChosen((c) => c.filter((x) => x.id !== d.id));
                      return;
                    }
                    setChosen((c) => [...c, d]);
                    prefill(d.fileName, d.documentDate ?? '');
                    if (!preview) setPreview(viewTargetOf(d));
                  }}
                  onPreview={(d) => setPreview(viewTargetOf(d))}
                />
              )}
            </div>
          </Field>
        )}
        <ErrorText message={error} />
      </div>
      {preview && (
        <aside className="preview-pane" aria-label={t('documents.preview')}>
          <div className="row" style={{ justifyContent: 'flex-end' }}>
            <IconButton icon="close" label={t('movements.closePreview')} onClick={() => setPreview(null)} />
          </div>
          <DocumentViewer target={preview} height={fullscreen ? 'calc(100vh - 210px)' : 'calc(100vh - 230px)'} fillHeight />
        </aside>
      )}
      </div>
      {browsing && (
        <DriveBrowser
          mode="files"
          root={catalog?.rootFolderId ? { id: catalog.rootFolderId, name: catalog.rootFolderName } : null}
          registered={registeredDriveIds}
          onPickFiles={(items) => {
            const add = toPicked(items);
            setPicked((prev) => {
              const map = new Map(prev.map((p) => [p.id, p]));
              add.forEach((p) => map.set(p.id, p));
              return Array.from(map.values());
            });
            if (add[0]) {
              prefill(add[0].name, '');
              if (!preview) setPreview({ name: add[0].name, driveFileId: add[0].id, url: add[0].webViewLink });
            }
            setBrowsing(false);
          }}
          onClose={() => setBrowsing(false)}
        />
      )}
      {creatingInvoice && editing && (
        <CreateInvoiceModal
          open={creatingInvoice}
          existingNumbers={existingInvoiceNumbers}
          contacts={contacts.data}
          initialData={{
            communityId,
            campaignId,
            contactId,
            concept: title || description,
            amountCents: money.parse(amount) ?? editing.amountCents,
            issueDate: date,
            movementId: editing.id,
          }}
          onClose={() => setCreatingInvoice(false)}
        />
      )}
    </M3Modal>
  );
}
