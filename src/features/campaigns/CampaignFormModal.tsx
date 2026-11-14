import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { addDoc, serverTimestamp, updateDoc } from 'firebase/firestore';
import { col, ref } from '../../data';
import { useErrorMessage, useSession } from '../../session';
import { isISODate, todayISO } from '../../lib/format';
import { Button, ErrorText, Field, M3Modal } from '../../ui';
import type { Campaign, CampaignStatus, Community } from '../../types';

interface Props {
  open: boolean;
  onClose: (createdId?: string) => void;
  editing: Campaign | null;
  communities: Community[];
  fixedCommunityId?: string;
}

export default function CampaignFormModal(props: Props) {
  if (!props.open) return null;
  return <CampaignForm {...props} />;
}

function CampaignForm({ onClose, editing, communities, fixedCommunityId }: Props) {
  const { t } = useTranslation();
  const { perms, labels, intermediateEnabled } = useSession();
  const errorMessage = useErrorMessage();
  const manageable = communities.filter((c) => perms.canManageCommunity(c.id) && c.active);
  const [communityId, setCommunityId] = useState(editing?.communityId ?? fixedCommunityId ?? manageable[0]?.id ?? '');
  const [name, setName] = useState(editing?.name ?? '');
  const [description, setDescription] = useState(editing?.description ?? '');
  const [startDate, setStartDate] = useState(editing?.startDate ?? todayISO());
  const [endDate, setEndDate] = useState(editing?.endDate ?? todayISO());
  const [status, setStatus] = useState<CampaignStatus>(editing?.status ?? 'draft');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function submit() {
    if (!name.trim() || !communityId) return setError(t('errors.required'));
    if (!isISODate(startDate) || !isISODate(endDate)) return setError(t('errors.dateInvalid'));
    if (endDate < startDate) return setError(t('campaigns.datesInvalid'));
    setBusy(true);
    setError(null);
    const data = {
      name: name.trim().slice(0, 100),
      description: description.trim().slice(0, 1000),
      startDate,
      endDate,
      status,
      updatedAt: serverTimestamp(),
    };
    try {
      if (editing) {
        await updateDoc(ref.campaign(editing.id), data);
        onClose();
      } else {
        const created = await addDoc(col.campaigns(), {
          ...data,
          communityId,
          createdAt: serverTimestamp(),
          createdBy: perms.uid,
        });
        onClose(created.id);
      }
    } catch (e) {
      setError(errorMessage(e));
      setBusy(false);
    }
  }

  return (
    <M3Modal
      open
      icon="event"
      title={
        editing ? t('campaigns.editTitle', { campaign: labels.campaignLower }) : t('campaigns.create', { campaign: labels.campaignLower })
      }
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
        {intermediateEnabled && !editing && !fixedCommunityId && (
          <Field label={labels.community}>
            <select value={communityId} onChange={(e) => setCommunityId(e.target.value)}>
              {manageable.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            </select>
          </Field>
        )}
        <Field label={t('common.name')}>
          <input value={name} maxLength={100} required placeholder={t('campaigns.namePlaceholder')} onChange={(e) => setName(e.target.value)} />
        </Field>
        <Field label={t('common.description')}>
          <textarea value={description} maxLength={1000} onChange={(e) => setDescription(e.target.value)} />
        </Field>
        <div className="form-grid">
          <Field label={t('campaigns.startDate')}>
            <input type="date" value={startDate} onChange={(e) => setStartDate(e.target.value)} required />
          </Field>
          <Field label={t('campaigns.endDate')}>
            <input type="date" value={endDate} min={startDate} onChange={(e) => setEndDate(e.target.value)} required />
          </Field>
          <Field label={t('common.status')}>
            <select value={status} onChange={(e) => setStatus(e.target.value as CampaignStatus)}>
              {(['draft', 'active', 'closed'] as const).map((s) => (
                <option key={s} value={s}>
                  {t(`campaignStatus.${s}`)}
                </option>
              ))}
            </select>
          </Field>
        </div>
        <ErrorText message={error} />
      </div>
    </M3Modal>
  );
}
