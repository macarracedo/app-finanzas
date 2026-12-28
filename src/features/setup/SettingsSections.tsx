// Form sections shared by the First-Run Wizard and the Settings page.
import { useTranslation } from 'react-i18next';
import { Button, Check, Field, IconButton, Segmented, StatusChip, TagEditor } from '../../ui';
import { INVOICE_LANGUAGES, localeToInvoiceLang } from '../documents/invoiceLang';
import { deriveDarkAccent, deriveLightAccent, isValidHexColor } from '../../lib/color';
import type { SettingsDraft } from './presets';

interface Props {
  draft: SettingsDraft;
  onChange: (d: SettingsDraft) => void;
}

function getDraftLocales(draft: SettingsDraft): string[] {
  if (Array.isArray(draft.locales) && draft.locales.length > 0) return draft.locales;
  const fallback = draft.locale.trim() || 'es-ES';
  return [fallback];
}

export function IdentityFields({ draft, onChange }: Props) {
  const { t } = useTranslation();
  const locales = getDraftLocales(draft);

  const setLocales = (next: string[]) => {
    const clean = next.length > 0 ? next : ['es-ES'];
    onChange({ ...draft, locales: clean, locale: clean[0] });
  };

  const addLocale = (intlLocale: string) => {
    if (locales.includes(intlLocale)) return;
    setLocales([...locales, intlLocale]);
  };

  const removeLocale = (index: number) => {
    if (locales.length <= 1) return;
    setLocales(locales.filter((_, i) => i !== index));
  };

  const moveLocale = (index: number, delta: -1 | 1) => {
    const target = index + delta;
    if (target < 0 || target >= locales.length) return;
    const next = [...locales];
    const [item] = next.splice(index, 1);
    next.splice(target, 0, item);
    setLocales(next);
  };

  const usedCodes = new Set(locales.map((l) => localeToInvoiceLang(l)).filter(Boolean));
  return (
    <div className="form">
      <Field label={t('setup.orgName')}>
        <input
          value={draft.name}
          maxLength={100}
          required
          placeholder={t('setup.orgNamePlaceholder')}
          onChange={(e) => onChange({ ...draft, name: e.target.value })}
        />
      </Field>
      <Field label={t('setup.logoUrl')} hint={t('setup.logoHint')}>
        <input
          type="url"
          value={draft.logoUrl}
          maxLength={2000}
          placeholder="https://"
          onChange={(e) => onChange({ ...draft, logoUrl: e.target.value })}
        />
      </Field>
      <div className="form-grid">
        <Field label={t('setup.primaryColor')}>
          <div className="row">
            <input
              type="color"
              value={draft.primaryColor}
              onChange={(e) => {
                const next = e.target.value.toUpperCase();
                onChange({ ...draft, primaryColor: next, primaryColorDark: deriveDarkAccent(next) });
              }}
            />
            <input
              value={draft.primaryColor}
              maxLength={7}
              pattern="^#[0-9A-Fa-f]{6}$"
              style={{ width: 120 }}
              onChange={(e) => {
                const next = e.target.value;
                onChange({
                  ...draft,
                  primaryColor: next,
                  ...(isValidHexColor(next) ? { primaryColorDark: deriveDarkAccent(next) } : {}),
                });
              }}
            />
          </div>
        </Field>
        <Field label={t('setup.primaryColorDark')} hint={t('setup.primaryColorDarkHint')}>
          <div className="row">
            <input
              type="color"
              value={draft.primaryColorDark || '#8AB4F8'}
              onChange={(e) => {
                const next = e.target.value.toUpperCase();
                onChange({ ...draft, primaryColorDark: next, primaryColor: deriveLightAccent(next) });
              }}
            />
            <input
              value={draft.primaryColorDark ?? ''}
              maxLength={7}
              placeholder="#8AB4F8"
              style={{ width: 120 }}
              onChange={(e) => {
                const next = e.target.value;
                onChange({
                  ...draft,
                  primaryColorDark: next,
                  ...(isValidHexColor(next) ? { primaryColor: deriveLightAccent(next) } : {}),
                });
              }}
            />
          </div>
        </Field>
        <Field label={t('setup.currency')} hint={t('setup.currencyHint')}>
          <input
            value={draft.currency}
            maxLength={3}
            pattern="^[A-Z]{3}$"
            required
            onChange={(e) => onChange({ ...draft, currency: e.target.value.toUpperCase() })}
          />
        </Field>
      </div>
      <Field label={t('setup.locale')} hint={t('billingSettings.availableLanguagesHint')}>
        <div className="stack" style={{ gap: 8 }}>
          {locales.map((loc, idx) => {
            const langInfo = INVOICE_LANGUAGES.find((l) => l.code === localeToInvoiceLang(loc));
            const label = langInfo ? `${langInfo.label} (${loc})` : loc;
            return (
              <div
                key={`${loc}-${idx}`}
                className="row"
                style={{
                  gap: 8,
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  padding: '6px 10px',
                  borderRadius: 10,
                  border: '1px solid var(--outline)',
                  background: 'var(--surface-2)',
                  color: 'var(--text)',
                }}
              >
                <div className="row" style={{ gap: 8, alignItems: 'center' }}>
                  <span className="small strong">{label}</span>
                  {idx === 0 && (
                    <StatusChip tone="primary">{t('billingSettings.defaultBadge')}</StatusChip>
                  )}
                </div>
                <div className="row" style={{ gap: 2 }}>
                  <IconButton
                    icon="arrow_upward"
                    label={t('billingSettings.moveUp')}
                    disabled={idx === 0}
                    onClick={() => moveLocale(idx, -1)}
                  />
                  <IconButton
                    icon="arrow_downward"
                    label={t('billingSettings.moveDown')}
                    disabled={idx === locales.length - 1}
                    onClick={() => moveLocale(idx, 1)}
                  />
                  <IconButton
                    icon="delete"
                    label={t('common.remove')}
                    disabled={locales.length <= 1}
                    onClick={() => removeLocale(idx)}
                  />
                </div>
              </div>
            );
          })}
          {INVOICE_LANGUAGES.some((l) => !usedCodes.has(l.code)) && (
            <div className="row" style={{ gap: 8, flexWrap: 'wrap' }}>
              {INVOICE_LANGUAGES.filter((l) => !usedCodes.has(l.code)).map((lang) => (
                <Button
                  key={lang.code}
                  type="button"
                  variant="tonal"
                  small
                  icon="add"
                  onClick={() => addLocale(lang.intlLocale)}
                >
                  {`${lang.label} (${lang.intlLocale})`}
                </Button>
              ))}
            </div>
          )}
        </div>
      </Field>
    </div>
  );
}

export function StructureFields({ draft, onChange }: Props) {
  const { t } = useTranslation();
  const h = draft.hierarchyConfig;
  const set = (patch: Partial<typeof h>) => onChange({ ...draft, hierarchyConfig: { ...h, ...patch } });
  return (
    <div className="form">
      <Check
        checked={h.enableIntermediateLevel}
        onChange={(v) => set({ enableIntermediateLevel: v })}
        label={t('setup.enableIntermediate', { campaigns: h.campaignLabelPlural.toLocaleLowerCase() })}
        hint={t('setup.enableIntermediateHint')}
      />
      {h.enableIntermediateLevel && (
        <div className="form-grid">
          <Field label={t('setup.intermediateLabel')}>
            <input value={h.intermediateLabel} maxLength={40} required onChange={(e) => set({ intermediateLabel: e.target.value })} />
          </Field>
          <Field label={t('setup.intermediateLabelPlural')}>
            <input
              value={h.intermediateLabelPlural}
              maxLength={40}
              required
              onChange={(e) => set({ intermediateLabelPlural: e.target.value })}
            />
          </Field>
        </div>
      )}
      <div className="form-grid">
        <Field label={t('setup.campaignLabel')}>
          <input value={h.campaignLabel} maxLength={40} required onChange={(e) => set({ campaignLabel: e.target.value })} />
        </Field>
        <Field label={t('setup.campaignLabelPlural')}>
          <input value={h.campaignLabelPlural} maxLength={40} required onChange={(e) => set({ campaignLabelPlural: e.target.value })} />
        </Field>
      </div>
    </div>
  );
}

export function RulesFields({ draft, onChange }: Props) {
  const { t } = useTranslation();
  const c = draft.complianceRules;
  const s = draft.storageConfig;
  const setS = (patch: Partial<typeof s>) => onChange({ ...draft, storageConfig: { ...s, ...patch } });
  return (
    <div className="form">
      <Check
        checked={c.requireExpenseApproval}
        onChange={(v) => onChange({ ...draft, complianceRules: { ...c, requireExpenseApproval: v } })}
        label={t('setup.requireExpenseApproval')}
        hint={t('setup.requireExpenseApprovalHint')}
      />
      <Check
        checked={c.requireBankCertificate}
        onChange={(v) => onChange({ ...draft, complianceRules: { ...c, requireBankCertificate: v } })}
        label={t('setup.requireBankCertificate')}
        hint={t('setup.requireBankCertificateHint')}
      />
      <Field label={t('issuedInvoices.saveModeTitle')}>
        <div>
          <Segmented<'download_pdf' | 'drive_upload'>
            value={draft.invoiceSaveModeDefault ?? 'download_pdf'}
            onChange={(v) => onChange({ ...draft, invoiceSaveModeDefault: v })}
            options={[
              { value: 'download_pdf', label: t('issuedInvoices.saveModeDownload'), icon: 'download' },
              { value: 'drive_upload', label: t('issuedInvoices.saveModeDrive'), icon: 'add_to_drive' },
            ]}
          />
        </div>
      </Field>
      <Field label={t('setup.storageProvider')}>
        <div>
          <Segmented
            value={s.provider}
            onChange={(v) => setS({ provider: v })}
            options={[
              { value: 'firebase', label: t('setup.storageFirebase'), icon: 'cloud' },
              { value: 'google_drive', label: t('setup.storageDrive'), icon: 'add_to_drive' },
            ]}
          />
        </div>
      </Field>
      {s.provider === 'google_drive' && (
        <>
          <div className="form-grid">
            <Field label={t('setup.driveRootFolderId')}>
              <input value={s.driveRootFolderId} maxLength={200} onChange={(e) => setS({ driveRootFolderId: e.target.value.trim() })} />
            </Field>
            <Field label={t('setup.driveInboxFolderId')}>
              <input value={s.driveInboxFolderId} maxLength={200} onChange={(e) => setS({ driveInboxFolderId: e.target.value.trim() })} />
            </Field>
          </div>
          <div className="form-grid">
            <Field label={t('setup.driveIssuedTemplate')} hint={t('setup.driveTemplateHint')}>
              <input value={s.driveIssuedTemplate} maxLength={200} onChange={(e) => setS({ driveIssuedTemplate: e.target.value })} />
            </Field>
            <Field label={t('setup.driveReceivedTemplate')} hint={t('setup.driveTemplateHint')}>
              <input value={s.driveReceivedTemplate} maxLength={200} onChange={(e) => setS({ driveReceivedTemplate: e.target.value })} />
            </Field>
          </div>
        </>
      )}
    </div>
  );
}

export function CategoryFields({ draft, onChange }: Props) {
  const { t } = useTranslation();
  const cats = draft.categories;
  return (
    <div className="grid-2">
      <Field label={t('setup.incomeCategories')}>
        <TagEditor
          values={cats.income}
          onChange={(v) => onChange({ ...draft, categories: { ...cats, income: v.slice(0, 50) } })}
          placeholder={t('setup.addCategory')}
          removeLabel={t('common.remove')}
        />
      </Field>
      <Field label={t('setup.expenseCategories')}>
        <TagEditor
          values={cats.expense}
          onChange={(v) => onChange({ ...draft, categories: { ...cats, expense: v.slice(0, 50) } })}
          placeholder={t('setup.addCategory')}
          removeLabel={t('common.remove')}
        />
      </Field>
    </div>
  );
}

/** Basic client-side validation mirroring the rules' isValidSettings(). */
export function isDraftValid(d: SettingsDraft): boolean {
  const h = d.hierarchyConfig;
  return (
    d.name.trim().length > 0 &&
    /^#[0-9A-Fa-f]{6}$/.test(d.primaryColor) &&
    (!d.primaryColorDark || /^#[0-9A-Fa-f]{6}$/.test(d.primaryColorDark.trim())) &&
    /^[A-Z]{3}$/.test(d.currency) &&
    d.locale.trim().length >= 2 &&
    (d.logoUrl === '' || /^https?:\/\//i.test(d.logoUrl) || d.logoUrl.startsWith('/')) &&
    h.campaignLabel.trim() !== '' &&
    h.campaignLabelPlural.trim() !== '' &&
    (!h.enableIntermediateLevel || (h.intermediateLabel.trim() !== '' && h.intermediateLabelPlural.trim() !== ''))
  );
}

/** Trims every text value before saving. */
export function cleanDraft(d: SettingsDraft): SettingsDraft {
  const h = d.hierarchyConfig;
  const s = d.storageConfig;
  const locales = Array.isArray(d.locales) && d.locales.length > 0
    ? d.locales.map((l) => l.trim()).filter(Boolean)
    : [d.locale.trim() || 'es-ES'];
  return {
    ...d,
    name: d.name.trim(),
    logoUrl: d.logoUrl.trim(),
    primaryColorDark: (d.primaryColorDark ?? '').trim(),
    invoiceSaveModeDefault: d.invoiceSaveModeDefault === 'drive_upload' ? 'drive_upload' : 'download_pdf',
    locale: locales[0] ?? 'es-ES',
    locales: locales.slice(0, 10),
    hierarchyConfig: {
      ...h,
      intermediateLabel: h.intermediateLabel.trim(),
      intermediateLabelPlural: h.intermediateLabelPlural.trim(),
      campaignLabel: h.campaignLabel.trim(),
      campaignLabelPlural: h.campaignLabelPlural.trim(),
    },
    storageConfig: {
      ...s,
      driveIssuedTemplate: s.driveIssuedTemplate.trim(),
      driveReceivedTemplate: s.driveReceivedTemplate.trim(),
    },
  };
}
