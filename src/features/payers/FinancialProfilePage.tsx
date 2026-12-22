import { useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { addDoc, doc, serverTimestamp, updateDoc } from 'firebase/firestore';
import { col, ref, useAccessibleCampaigns, useAccessibleMovements, useCommunities } from '../../data';
import { db } from '../../firebase';
import { useCollection, useDocument } from '../../lib/hooks';
import { useErrorMessage, useSession } from '../../session';
import { formatIban, isHttpUrl, isValidIban } from '../../lib/format';
import { useTheme, type ThemeMode } from '../../lib/theme';
import { useLanguage, type LanguageMode } from '../../i18n';
import { useDefaultViewMode, type ViewMode } from '../../lib/viewMode';
import { useInvoiceSaveMode, type InvoiceSaveMode } from '../../lib/invoiceMode';
import { Alert, Avatar, Button, ErrorText, Field, Loading, M3Card } from '../../ui';
import type { ContactEmail, ContactEntry, ContactPhone, DirectoryEntry, FinancialProfile, LedgerMovementL2L3 } from '../../types';
import { BankStatusChip } from '../ledger/chips';
import MovementTable from '../ledger/MovementTable';
import MovementDrawer from '../ledger/MovementDrawer';
import MovementFormModal from '../ledger/MovementFormModal';
import { saveOwnFinancialProfile } from './service';

export default function FinancialProfilePage() {
  const { t } = useTranslation();
  const { perms, profile, settings } = useSession();
  const fp = useDocument<FinancialProfile>(() => ref.financialProfile(perms.uid), [perms.uid]);
  const dir = useDocument<DirectoryEntry>(() => ref.directory(perms.uid), [perms.uid]);
  const movements = useAccessibleMovements();
  const campaigns = useAccessibleCampaigns();
  const communities = useCommunities();
  const [openId, setOpenId] = useState<string | null>(null);
  const [editing, setEditing] = useState<LedgerMovementL2L3 | null>(null);

  const mine = useMemo(
    () => movements.data.filter((m) => m.payerType === 'user' && m.payerId === perms.uid),
    [movements.data, perms.uid],
  );
  const campaignsMap = useMemo(() => new Map(campaigns.data.map((c) => [c.id, c])), [campaigns.data]);
  const communitiesMap = useMemo(() => new Map(communities.data.map((c) => [c.id, c])), [communities.data]);

  if (fp.loading || dir.loading) return <Loading />;
  const status = dir.data?.bankStatus ?? 'missing';

  return (
    <div className="page">
      <div className="page-header">
        <div className="row" style={{ gap: 16, flexWrap: 'nowrap', minWidth: 0, maxWidth: '100%' }}>
          <Avatar name={profile?.displayName ?? ''} photoURL={profile?.photoURL} size="lg" />
          <div style={{ minWidth: 0, flex: 1 }}>
            <div className="row" style={{ gap: 10, alignItems: 'center', flexWrap: 'wrap' }}>
              <h1>{t('profile.title')}</h1>
              <span className="chip">{t(`roles.rank.${perms.rank}`)}</span>
            </div>
            <div className="subtitle">{t('profile.subtitle')}</div>
          </div>
        </div>
        <BankStatusChip status={status} />
      </div>
      {settings?.complianceRules.requireBankCertificate && status !== 'verified' && (
        <div style={{ marginBottom: 16 }}>
          <Alert tone="warning">{t('profile.certificateRequired')}</Alert>
        </div>
      )}
      {status === 'rejected' && (
        <div style={{ marginBottom: 16 }}>
          <Alert tone="error">{t('profile.rejected')}</Alert>
        </div>
      )}
      <div className="profile-prefs-grid">
        <ThemeSettingsCard />
        <LanguageSettingsCard />
        <ViewModeSettingsCard />
        {perms.isAdmin && <InvoiceSaveModeSettingsCard />}
      </div>
      <div className="profile-main-grid">
        <LinkedContactCard />
        <BankDataForm key={fp.data?.updatedAt?.toMillis() ?? 'new'} current={fp.data} status={status} />
      </div>

      <section className="section">
        <MovementTable
          title={t('profile.myAdvances')}
          movements={mine}
          campaigns={campaignsMap}
          communities={communitiesMap}
          onOpen={(m) => setOpenId(m.id)}
        />
      </section>
      <MovementDrawer
        movement={mine.find((m) => m.id === openId) ?? null}
        campaigns={campaignsMap}
        communities={communitiesMap}
        onClose={() => setOpenId(null)}
        onEdit={setEditing}
      />
      <MovementFormModal
        open={!!editing}
        editing={editing}
        communities={communities.data}
        campaigns={campaigns.data}
        onClose={() => setEditing(null)}
      />
    </div>
  );
}

function ThemeSettingsCard() {
  const { t } = useTranslation();
  const [theme, setTheme] = useTheme();
  const options: { value: ThemeMode; label: string }[] = [
    { value: 'auto', label: t('profile.themeAuto') },
    { value: 'light', label: t('profile.themeLight') },
    { value: 'dark', label: t('profile.themeDark') },
  ];

  return (
    <M3Card>
      <div className="profile-pref-body">
        <div>
          <h2 style={{ marginBottom: 4 }}>{t('profile.appearanceTitle')}</h2>
          <div className="subtitle">{t('profile.appearanceHint')}</div>
        </div>
        <div className="profile-pref-actions" role="radiogroup" aria-label={t('profile.appearanceTitle')}>
          {options.map((opt) => (
            <Button
              key={opt.value}
              type="button"
              variant={theme === opt.value ? 'filled' : 'outlined'}
              aria-checked={theme === opt.value}
              role="radio"
              onClick={() => setTheme(opt.value)}
            >
              {opt.label}
            </Button>
          ))}
        </div>
      </div>
    </M3Card>
  );
}

function LanguageSettingsCard() {
  const { t } = useTranslation();
  const [language, setLanguage] = useLanguage();
  const options: { value: LanguageMode; label: string }[] = [
    { value: 'auto', label: t('profile.languageAuto') },
    { value: 'es', label: 'Español' },
    { value: 'gl', label: 'Galego' },
    { value: 'en', label: 'English' },
  ];

  return (
    <M3Card>
      <div className="profile-pref-body">
        <div>
          <h2 style={{ marginBottom: 4 }}>{t('profile.languageTitle')}</h2>
          <div className="subtitle">{t('profile.languageHint')}</div>
        </div>
        <div className="profile-pref-actions" role="radiogroup" aria-label={t('profile.languageTitle')}>
          {options.map((opt) => (
            <Button
              key={opt.value}
              type="button"
              variant={language === opt.value ? 'filled' : 'outlined'}
              aria-checked={language === opt.value}
              role="radio"
              onClick={() => setLanguage(opt.value)}
            >
              {opt.label}
            </Button>
          ))}
        </div>
      </div>
    </M3Card>
  );
}

function ViewModeSettingsCard() {
  const { t } = useTranslation();
  const [viewMode, setViewMode] = useDefaultViewMode();
  const options: { value: ViewMode; label: string }[] = [
    { value: 'cards', label: t('profile.viewCards') },
    { value: 'table', label: t('profile.viewTable') },
  ];

  return (
    <M3Card>
      <div className="profile-pref-body">
        <div>
          <h2 style={{ marginBottom: 4 }}>{t('profile.viewModeTitle')}</h2>
          <div className="subtitle">{t('profile.viewModeHint')}</div>
        </div>
        <div className="profile-pref-actions" role="radiogroup" aria-label={t('profile.viewModeTitle')}>
          {options.map((opt) => (
            <Button
              key={opt.value}
              type="button"
              variant={viewMode === opt.value ? 'filled' : 'outlined'}
              aria-checked={viewMode === opt.value}
              role="radio"
              onClick={() => setViewMode(opt.value)}
            >
              {opt.label}
            </Button>
          ))}
        </div>
      </div>
    </M3Card>
  );
}

function InvoiceSaveModeSettingsCard() {
  const { t } = useTranslation();
  const { perms, settings } = useSession();
  const [saveMode, setSaveMode] = useInvoiceSaveMode(perms.isAdmin, settings?.invoiceSaveModeDefault ?? 'download_pdf');
  const options: { value: InvoiceSaveMode; label: string }[] = [
    { value: 'download_pdf', label: t('issuedInvoices.saveModeDownload') },
    { value: 'drive_upload', label: t('issuedInvoices.saveModeDrive') },
  ];

  return (
    <M3Card>
      <div className="profile-pref-body">
        <div>
          <h2 style={{ marginBottom: 4 }}>{t('issuedInvoices.saveModeTitle')}</h2>
          <div className="subtitle">{t('issuedInvoices.saveModeHint')}</div>
        </div>
        <div className="profile-pref-actions" role="radiogroup" aria-label={t('issuedInvoices.saveModeTitle')}>
          {options.map((opt) => (
            <Button
              key={opt.value}
              type="button"
              variant={saveMode === opt.value ? 'filled' : 'outlined'}
              aria-checked={saveMode === opt.value}
              role="radio"
              onClick={() => setSaveMode(opt.value)}
            >
              {opt.label}
            </Button>
          ))}
        </div>
      </div>
    </M3Card>
  );
}

function LinkedContactCard() {
  const { t } = useTranslation();
  const { perms, profile } = useSession();
  const errorMessage = useErrorMessage();
  const contacts = useCollection<ContactEntry>(() => col.contacts(), []);
  const linked = contacts.data.find((c) => c.linkedUserId === perms.uid);

  const [websiteUrl, setWebsiteUrl] = useState(linked?.websiteUrl ?? '');
  const [emails, setEmails] = useState<ContactEmail[]>(
    linked?.emails?.length ? linked.emails : [{ label: t('contacts.defaultLabel'), email: '' }],
  );
  const [phones, setPhones] = useState<ContactPhone[]>(
    linked?.phones?.length ? linked.phones : [{ label: t('contacts.defaultLabel'), phone: '' }],
  );
  const [tagsText, setTagsText] = useState((linked?.tags ?? []).join(', '));
  const [busy, setBusy] = useState(false);
  const [saved, setSaved] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function save() {
    setBusy(true);
    setSaved(false);
    setError(null);
    try {
      const payload = {
        websiteUrl: websiteUrl.trim().slice(0, 500),
        emails: emails.map((e) => ({ label: e.label.trim() || t('contacts.defaultLabel'), email: e.email.trim() })).filter((e) => e.email),
        phones: phones.map((p) => ({ label: p.label.trim() || t('contacts.defaultLabel'), phone: p.phone.trim() })).filter((p) => p.phone),
        tags: tagsText.split(',').map((s) => s.trim()).filter(Boolean),
        updatedAt: serverTimestamp(),
        updatedBy: perms.uid,
      };
      if (linked) {
        await updateDoc(doc(db, 'contacts', linked.id), payload);
      } else {
        await addDoc(col.contacts(), {
          type: 'person',
          name: profile?.displayName ?? 'User',
          photoUrl: profile?.photoURL ?? '',
          ibans: [],
          ...payload,
          linkedUserId: perms.uid,
          createdAt: serverTimestamp(),
          createdBy: perms.uid,
        });
      }
      setSaved(true);
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <M3Card title={t('contacts.title')}>
      <div className="form">
        <Field label={t('campaigns.websiteUrl')}>
          <input type="url" value={websiteUrl} placeholder="https://..." onChange={(e) => setWebsiteUrl(e.target.value)} />
        </Field>
        <div className="stack" style={{ gap: 8 }}>
          <div className="row between">
            <span className="small" style={{ fontWeight: 600 }}>{t('auth.email')}</span>
            {emails.length < 2 && (
              <Button type="button" variant="text" small icon="add" onClick={() => setEmails([...emails, { label: t('contacts.secondaryLabel'), email: '' }])}>
                {t('contacts.add')}
              </Button>
            )}
          </div>
          {emails.map((item, idx) => (
            <div key={idx} className="grid-2" style={{ gap: 8 }}>
              <input placeholder={t('contacts.label')} value={item.label} onChange={(e) => setEmails(emails.map((x, i) => (i === idx ? { ...x, label: e.target.value } : x)))} />
              <input type="email" placeholder="email@..." value={item.email} onChange={(e) => setEmails(emails.map((x, i) => (i === idx ? { ...x, email: e.target.value } : x)))} />
            </div>
          ))}
        </div>
        <div className="stack" style={{ gap: 8 }}>
          <div className="row between">
            <span className="small" style={{ fontWeight: 600 }}>{t('contacts.phone')}</span>
            {phones.length < 2 && (
              <Button type="button" variant="text" small icon="add" onClick={() => setPhones([...phones, { label: t('contacts.secondaryLabel'), phone: '' }])}>
                {t('contacts.add')}
              </Button>
            )}
          </div>
          {phones.map((item, idx) => (
            <div key={idx} className="grid-2" style={{ gap: 8 }}>
              <input placeholder={t('contacts.label')} value={item.label} onChange={(e) => setPhones(phones.map((x, i) => (i === idx ? { ...x, label: e.target.value } : x)))} />
              <input type="tel" placeholder="+34..." value={item.phone} onChange={(e) => setPhones(phones.map((x, i) => (i === idx ? { ...x, phone: e.target.value } : x)))} />
            </div>
          ))}
        </div>
        <Field label={`${t('contacts.label')} (tags)`}>
          <input value={tagsText} placeholder="tag1, tag2..." onChange={(e) => setTagsText(e.target.value)} />
        </Field>
        <ErrorText message={error} />
        {saved && <Alert tone="success">{t('settings.saved')}</Alert>}
        <div className="row end">
          <Button type="button" variant="filled" onClick={() => void save()} disabled={busy}>
            {busy ? t('common.saving') : t('common.save')}
          </Button>
        </div>
      </div>
    </M3Card>
  );
}

function BankDataForm({ current, status }: { current: FinancialProfile | null; status: DirectoryEntry['bankStatus'] }) {
  const { t } = useTranslation();
  const { perms, profile } = useSession();
  const errorMessage = useErrorMessage();
  const [holderName, setHolderName] = useState(current?.holderName ?? profile?.displayName ?? '');
  const [iban, setIban] = useState(current ? formatIban(current.iban) : '');
  const [certificateUrl, setCertificateUrl] = useState(current?.certificateUrl ?? '');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);

  async function save() {
    if (!isValidIban(iban)) return setError(t('errors.ibanInvalid'));
    if (certificateUrl.trim() && !isHttpUrl(certificateUrl)) return setError(t('errors.urlInvalid'));
    setBusy(true);
    setError(null);
    setSaved(false);
    try {
      await saveOwnFinancialProfile(perms.uid, { holderName, iban, certificateUrl }, current, status);
      setSaved(true);
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <M3Card title={t('profile.bankData')}>
      <div className="form">
        <div className="form-grid">
          <Field label={t('profile.holderName')}>
            <input value={holderName} maxLength={100} onChange={(e) => setHolderName(e.target.value)} />
          </Field>
          <Field label="IBAN" hint={t('profile.ibanHint')}>
            <input
              value={iban}
              maxLength={42}
              className="tabular"
              placeholder="ES00 0000 0000 0000 0000 0000"
              onChange={(e) => setIban(e.target.value)}
            />
          </Field>
        </div>
        <Field label={t('profile.certificateUrl')} hint={t('profile.certificateHint')}>
          <input type="url" value={certificateUrl} maxLength={2000} placeholder="https://" onChange={(e) => setCertificateUrl(e.target.value)} />
        </Field>
        {saved && <Alert tone="success">{t('profile.saved')}</Alert>}
        <ErrorText message={error} />
        <div className="row" style={{ justifyContent: 'flex-end' }}>
          <Button variant="filled" icon="save" disabled={busy} onClick={() => void save()}>
            {busy ? t('common.saving') : t('common.save')}
          </Button>
        </div>
      </div>
    </M3Card>
  );
}
