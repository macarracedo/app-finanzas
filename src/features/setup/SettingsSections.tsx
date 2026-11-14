// Form sections shared by the First-Run Wizard and the Settings page.
import { useTranslation } from 'react-i18next';
import { Check, Field, Segmented, TagEditor } from '../../ui';
import type { SettingsDraft } from './presets';

interface Props {
  draft: SettingsDraft;
  onChange: (d: SettingsDraft) => void;
}

export function IdentityFields({ draft, onChange }: Props) {
  const { t } = useTranslation();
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
              onChange={(e) => onChange({ ...draft, primaryColor: e.target.value.toUpperCase() })}
            />
            <input
              value={draft.primaryColor}
              maxLength={7}
              pattern="^#[0-9A-Fa-f]{6}$"
              style={{ width: 120 }}
              onChange={(e) => onChange({ ...draft, primaryColor: e.target.value })}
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
        <Field label={t('setup.locale')} hint={t('setup.localeHint')}>
          <input
            value={draft.locale}
            maxLength={20}
            required
            onChange={(e) => onChange({ ...draft, locale: e.target.value })}
          />
        </Field>
      </div>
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
    /^[A-Z]{3}$/.test(d.currency) &&
    d.locale.trim().length >= 2 &&
    (d.logoUrl === '' || /^https?:\/\//i.test(d.logoUrl)) &&
    h.campaignLabel.trim() !== '' &&
    h.campaignLabelPlural.trim() !== '' &&
    (!h.enableIntermediateLevel || (h.intermediateLabel.trim() !== '' && h.intermediateLabelPlural.trim() !== ''))
  );
}

/** Trims every text value before saving. */
export function cleanDraft(d: SettingsDraft): SettingsDraft {
  const h = d.hierarchyConfig;
  const s = d.storageConfig;
  return {
    ...d,
    name: d.name.trim(),
    logoUrl: d.logoUrl.trim(),
    locale: d.locale.trim(),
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
