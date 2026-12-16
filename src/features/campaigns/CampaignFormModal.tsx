import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { addDoc, serverTimestamp, updateDoc } from 'firebase/firestore';
import { col, ref } from '../../data';
import { useErrorMessage, useSession } from '../../session';
import { isISODate, todayISO } from '../../lib/format';
import { Button, ErrorText, Field, M3Modal } from '../../ui';
import { CommunityImageField } from '../communities/CommunityImageField';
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
  const manageable = communities.filter((c) => perms.canCreateCampaign(c.id) && c.active);
  const [communityId, setCommunityId] = useState(editing?.communityId ?? fixedCommunityId ?? manageable[0]?.id ?? '');
  const [name, setName] = useState(editing?.name ?? '');
  const [description, setDescription] = useState(editing?.description ?? '');
  const [websiteUrl, setWebsiteUrl] = useState(editing?.websiteUrl ?? '');
  const [logoUrl, setLogoUrl] = useState(editing?.logoUrl ?? '');
  const [coverUrl, setCoverUrl] = useState(editing?.coverUrl ?? '');
  const [importingWeb, setImportingWeb] = useState(false);
  const [importedPreview, setImportedPreview] = useState<{
    name?: string;
    description?: string;
    coverUrl?: string;
  } | null>(null);
  const [pickName, setPickName] = useState(true);
  const [pickDesc, setPickDesc] = useState(true);
  const [pickCover, setPickCover] = useState(true);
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
      websiteUrl: websiteUrl.trim().slice(0, 500),
      logoUrl: logoUrl.trim(),
      coverUrl: coverUrl.trim().slice(0, 500),
      startDate,
      endDate,
      status,
      updatedAt: serverTimestamp(),
    };
    try {
      if (editing) {
        const canAssignCommunity = !editing.communityId || editing.communityId === 'default';
        await updateDoc(ref.campaign(editing.id), canAssignCommunity ? { ...data, communityId } : data);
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

  async function importFromWeb() {
    const raw = websiteUrl.trim();
    if (!raw) return;
    setImportingWeb(true);
    setError(null);
    try {
      const targetUrl = /^https?:\/\//i.test(raw) ? raw : `https://${raw}`;
      try {
        const mlRes = await fetch(`https://api.microlink.io/?url=${encodeURIComponent(targetUrl)}`);
        if (mlRes.ok) {
          const mlJson = (await mlRes.json()) as {
            status?: string;
            data?: { title?: string; description?: string; image?: { url?: string }; logo?: { url?: string }; screenshot?: { url?: string } };
          };
          if (mlJson.status === 'success' && mlJson.data) {
            const next = {
              name: mlJson.data.title?.slice(0, 100),
              description: mlJson.data.description?.slice(0, 1000),
              coverUrl: (mlJson.data.image?.url || mlJson.data.logo?.url || mlJson.data.screenshot?.url)?.slice(0, 500),
            };
            setPickName(Boolean(next.name));
            setPickDesc(Boolean(next.description));
            setPickCover(Boolean(next.coverUrl));
            setImportedPreview(next);
            return;
          }
        }
      } catch {
        // Fallback to HTML proxies
      }
      let html = '';
      const candidates = [
        `https://api.allorigins.win/raw?url=${encodeURIComponent(targetUrl)}`,
        `https://corsproxy.io/?${encodeURIComponent(targetUrl)}`,
        `https://api.codetabs.com/v1/proxy?quest=${encodeURIComponent(targetUrl)}`,
      ];
      for (const url of candidates) {
        try {
          const res = await fetch(url);
          if (res.ok) {
            const text = await res.text();
            if (text) {
              html = text;
              break;
            }
          }
        } catch {
          // Try next proxy
        }
      }
      if (!html) throw new Error(t('campaigns.importWebError'));

      const doc = new DOMParser().parseFromString(html, 'text/html');
      const getMeta = (sel: string) => doc.querySelector(sel)?.getAttribute('content')?.trim() ?? '';
      const importedName = getMeta('meta[property="og:title"]') || doc.title?.trim() || '';
      const importedDesc = getMeta('meta[property="og:description"]') || getMeta('meta[name="description"]');
      const importedCover = getMeta('meta[property="og:image"]') || getMeta('meta[name="twitter:image"]');

      const next = {
        name: importedName ? importedName.slice(0, 100) : undefined,
        description: importedDesc ? importedDesc.slice(0, 1000) : undefined,
        coverUrl: importedCover ? new URL(importedCover, targetUrl).toString().slice(0, 500) : undefined,
      };
      setPickName(Boolean(next.name));
      setPickDesc(Boolean(next.description));
      setPickCover(Boolean(next.coverUrl));
      setImportedPreview(next);
    } catch {
      setError(t('campaigns.importWebError'));
    } finally {
      setImportingWeb(false);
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
        {intermediateEnabled && (!editing || !editing.communityId || editing.communityId === 'default') && !fixedCommunityId && (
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
        <Field label={t('campaigns.websiteUrl')}>
          <div className="row" style={{ gap: 8 }}>
            <input
              type="url"
              value={websiteUrl}
              maxLength={500}
              placeholder="https://..."
              onChange={(e) => setWebsiteUrl(e.target.value)}
            />
            <Button
              type="button"
              variant="outlined"
              onClick={() => void importFromWeb()}
              disabled={importingWeb || !websiteUrl.trim()}
            >
              {importingWeb ? t('campaigns.importingWeb') : t('campaigns.importFromWeb')}
            </Button>
          </div>
        </Field>
        <CommunityImageField label={t('setup.logoUrl')} value={logoUrl} onChange={setLogoUrl} />
        <Field label={t('campaigns.coverUrl')}>
          <input
            type="url"
            value={coverUrl}
            maxLength={500}
            placeholder="https://..."
            onChange={(e) => setCoverUrl(e.target.value)}
          />
          {coverUrl.trim() && (
            <div style={{ marginTop: 8 }}>
              <img
                src={coverUrl.trim()}
                alt=""
                style={{ maxWidth: 220, maxHeight: 110, objectFit: 'cover', borderRadius: 8, border: '1px solid var(--outline)' }}
              />
            </div>
          )}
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
      {importedPreview && (
        <M3Modal open onClose={() => setImportedPreview(null)} title={t('campaigns.importFromWeb')}>
          <div className="stack" style={{ gap: 12 }}>
            <div className="row" style={{ gap: 8 }}>
              <Button
                type="button"
                variant="text"
                small
                onClick={() => {
                  setPickName(Boolean(importedPreview.name));
                  setPickDesc(Boolean(importedPreview.description));
                  setPickCover(Boolean(importedPreview.coverUrl));
                }}
              >
                {t('campaigns.selectAll')}
              </Button>
              <Button
                type="button"
                variant="text"
                small
                onClick={() => {
                  setPickName(false);
                  setPickDesc(false);
                  setPickCover(false);
                }}
              >
                {t('campaigns.deselectAll')}
              </Button>
            </div>
            {importedPreview.name && (
              <label className="row" style={{ gap: 8, alignItems: 'flex-start', cursor: 'pointer' }}>
                <input type="checkbox" checked={pickName} onChange={(e) => setPickName(e.target.checked)} />
                <div>
                  <div className="xsmall muted">{t('common.name')}</div>
                  <div className="small" style={{ fontWeight: 500 }}>{importedPreview.name}</div>
                </div>
              </label>
            )}
            {importedPreview.description && (
              <label className="row" style={{ gap: 8, alignItems: 'flex-start', cursor: 'pointer' }}>
                <input type="checkbox" checked={pickDesc} onChange={(e) => setPickDesc(e.target.checked)} />
                <div>
                  <div className="xsmall muted">{t('common.description')}</div>
                  <div className="small">{importedPreview.description}</div>
                </div>
              </label>
            )}
            {importedPreview.coverUrl && (
              <label className="row" style={{ gap: 8, alignItems: 'flex-start', cursor: 'pointer' }}>
                <input type="checkbox" checked={pickCover} onChange={(e) => setPickCover(e.target.checked)} />
                <div>
                  <div className="xsmall muted">{t('campaigns.coverUrl')}</div>
                  <img
                    src={importedPreview.coverUrl}
                    alt=""
                    style={{ maxWidth: 220, maxHeight: 120, objectFit: 'cover', borderRadius: 8, marginTop: 4, border: '1px solid var(--outline)' }}
                  />
                </div>
              </label>
            )}
            <div className="row end" style={{ gap: 8 }}>
              <Button type="button" variant="text" onClick={() => setImportedPreview(null)}>
                {t('common.cancel')}
              </Button>
              <Button
                type="button"
                variant="filled"
                onClick={() => {
                  if (pickName && importedPreview.name) setName(importedPreview.name);
                  if (pickDesc && importedPreview.description) setDescription(importedPreview.description);
                  if (pickCover && importedPreview.coverUrl) setCoverUrl(importedPreview.coverUrl);
                  setImportedPreview(null);
                }}
              >
                {t('common.save')}
              </Button>
            </div>
          </div>
        </M3Modal>
      )}
    </M3Modal>
  );
}
