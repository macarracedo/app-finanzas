import { useEffect, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useBudgetLines } from '../../data';
import { useErrorMessage, useSession } from '../../session';
import { isISODate, todayISO } from '../../lib/format';
import { Alert, Button, ErrorText, Field, M3Modal, Segmented } from '../../ui';
import type { Campaign, Community, FlowType, LedgerMovementL2L3, PayerType } from '../../types';
import { createMovement, updateMovement } from './service';
import { usePeople } from './people';

interface Props {
  open: boolean;
  onClose: (createdId?: string) => void;
  editing: LedgerMovementL2L3 | null;
  communities: Community[];
  campaigns: Campaign[];
  fixedCommunityId?: string;
  fixedCampaignId?: string;
}

export default function MovementFormModal(props: Props) {
  if (!props.open) return null;
  return <MovementForm {...props} />;
}

function MovementForm({ onClose, editing, communities, campaigns, fixedCommunityId, fixedCampaignId }: Props) {
  const { t } = useTranslation();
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
      (c.status !== 'closed' || perms.canManageCampaign(c) || c.id === editing?.campaignId),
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
  const [description, setDescription] = useState(editing?.description ?? '');
  const [category, setCategory] = useState(editing?.category ?? '');
  const [payerType, setPayerType] = useState<PayerType>(editing?.payerType ?? 'association_direct');
  const [payerId, setPayerId] = useState<string>(editing?.payerId ?? '');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const scope = { communityId, campaignId: campaignId || null };
  const canPickAnyone = perms.canManageMovement(scope);
  const locked = !!editing && editing.linkedBankTransactionIds.length > 0;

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
    const cents = money.parse(amount);
    if (cents === null) return setError(t('errors.amountInvalid'));
    if (!isISODate(date)) return setError(t('errors.dateInvalid'));
    if (!communityId || !description.trim() || !category.trim()) return setError(t('errors.required'));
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
      description: description.slice(0, 200),
      category: category.slice(0, 50),
      payerType: effectivePayer,
      payerId: effectivePayer === 'association_direct' ? null : payerId,
    };
    try {
      if (editing) {
        await updateMovement(editing, input);
        onClose();
      } else {
        onClose(await createMovement(input, perms.uid));
      }
    } catch (e) {
      setError(errorMessage(e));
      setBusy(false);
    }
  }

  const payerOptions: { value: PayerType; label: string }[] = [
    { value: 'association_direct', label: t('payerType.association_direct') },
    { value: 'user', label: t('payerType.user') },
    ...(perms.isAnyTreasurer && canPickAnyone ? [{ value: 'external_person' as const, label: t('payerType.external_person') }] : []),
  ];

  return (
    <M3Modal
      open
      wide
      icon={editing ? 'edit' : 'add_card'}
      title={editing ? t('movements.edit') : t('movements.new')}
      onClose={() => onClose()}
      footer={
        <>
          <Button variant="text" onClick={() => onClose()} disabled={busy}>
            {t('common.cancel')}
          </Button>
          <Button variant="filled" onClick={() => void submit()} disabled={busy}>
            {busy ? t('common.saving') : t('common.save')}
          </Button>
        </>
      }
    >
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
            <input type="date" value={date} required onChange={(e) => setDate(e.target.value)} />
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
        <Field label={t('movements.description')}>
          <input
            value={description}
            maxLength={200}
            required
            placeholder={t('movements.descriptionPlaceholder')}
            onChange={(e) => setDescription(e.target.value)}
          />
        </Field>
        {type === 'expense' && (
          <div className="form-grid">
            <Field label={t('movements.payerType')}>
              <select
                value={payerType}
                onChange={(e) => {
                  const v = e.target.value as PayerType;
                  setPayerType(v);
                  setPayerId(v === 'user' && !canPickAnyone ? perms.uid : '');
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
        <ErrorText message={error} />
      </div>
    </M3Modal>
  );
}
