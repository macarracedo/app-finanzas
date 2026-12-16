import { useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ref, useAccessibleCampaigns, useAccessibleMovements, useCommunities } from '../../data';
import { useDocument } from '../../lib/hooks';
import { useErrorMessage, useSession } from '../../session';
import { formatIban, isHttpUrl, isValidIban } from '../../lib/format';
import { useTheme, type ThemeMode } from '../../lib/theme';
import { useLanguage, type LanguageMode } from '../../i18n';
import { useDefaultViewMode, type ViewMode } from '../../lib/viewMode';
import { Alert, Avatar, Button, ErrorText, Field, Loading, M3Card } from '../../ui';
import type { DirectoryEntry, FinancialProfile, LedgerMovementL2L3 } from '../../types';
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
        <div className="row" style={{ gap: 16 }}>
          <Avatar name={profile?.displayName ?? ''} photoURL={profile?.photoURL} size="lg" />
          <div>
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
      <ThemeSettingsCard />
      <LanguageSettingsCard />
      <ViewModeSettingsCard />
      <BankDataForm key={fp.data?.updatedAt?.toMillis() ?? 'new'} current={fp.data} status={status} />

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
    <div style={{ marginBottom: 20 }}>
      <M3Card>
        <div className="row between" style={{ gap: 16, flexWrap: 'wrap' }}>
          <div>
            <h2 style={{ marginBottom: 4 }}>{t('profile.appearanceTitle')}</h2>
            <div className="subtitle">{t('profile.appearanceHint')}</div>
          </div>
          <div className="row" role="radiogroup" aria-label={t('profile.appearanceTitle')} style={{ gap: 8 }}>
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
    </div>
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
    <div style={{ marginBottom: 20 }}>
      <M3Card>
        <div className="row between" style={{ gap: 16, flexWrap: 'wrap' }}>
          <div>
            <h2 style={{ marginBottom: 4 }}>{t('profile.languageTitle')}</h2>
            <div className="subtitle">{t('profile.languageHint')}</div>
          </div>
          <div className="row" role="radiogroup" aria-label={t('profile.languageTitle')} style={{ gap: 8, flexWrap: 'wrap' }}>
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
    </div>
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
    <div style={{ marginBottom: 20 }}>
      <M3Card>
        <div className="row between" style={{ gap: 16, flexWrap: 'wrap' }}>
          <div>
            <h2 style={{ marginBottom: 4 }}>{t('profile.viewModeTitle')}</h2>
            <div className="subtitle">{t('profile.viewModeHint')}</div>
          </div>
          <div className="row" role="radiogroup" aria-label={t('profile.viewModeTitle')} style={{ gap: 8 }}>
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
    </div>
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
