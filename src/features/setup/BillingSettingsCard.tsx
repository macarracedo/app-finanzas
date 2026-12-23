import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { serverTimestamp, setDoc } from 'firebase/firestore';
import { ref, useBillingConfig } from '../../data';
import {
  DEFAULT_PAYMENT_METHODS,
  getOrgInvoiceLanguages,
  INVOICE_LANGUAGES,
  isBankTransferMethod,
  type InvoiceLanguage,
} from '../documents/invoiceLang';
import { useErrorMessage, useSession } from '../../session';
import { BANK_PORTALS, detectBankFromIban, getBankPortalById } from '../../lib/sepa';
import { Alert, Button, Check, ErrorText, Field, IconButton, M3Card, StatusChip } from '../../ui';

interface BillingDraft {
  name: string;
  taxId: string;
  address1: string;
  address2: string;
  paymentMethod: string;
  paymentMethods: string[];
  bankName: string;
  iban: string;
  bankAppId: string;
  bankPortalUrl: string;
  defaultVatRate: string;
  defaultVatIncluded: boolean;
  allowVatOverride: boolean;
  paymentDueDays: string;
  availableLanguages: InvoiceLanguage[];
  defaultLanguage: InvoiceLanguage;
}

const EMPTY: BillingDraft = {
  name: '',
  taxId: '',
  address1: '',
  address2: '',
  paymentMethod: 'Efectivo',
  paymentMethods: [...DEFAULT_PAYMENT_METHODS],
  bankName: '',
  iban: '',
  bankAppId: '',
  bankPortalUrl: '',
  defaultVatRate: '21',
  defaultVatIncluded: false,
  allowVatOverride: false,
  paymentDueDays: '30',
  availableLanguages: ['es'],
  defaultLanguage: 'es',
};

export function BillingSettingsCard({ readOnly = false }: { readOnly?: boolean }) {
  const { t } = useTranslation();
  const { settings } = useSession();
  const billing = useBillingConfig();
  const errorMessage = useErrorMessage();
  const orgLangs = getOrgInvoiceLanguages(billing.data, settings);

  const [draft, setDraft] = useState<BillingDraft>(EMPTY);
  const [newMethod, setNewMethod] = useState('');
  const [hydrated, setHydrated] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);

  useEffect(() => {
    if (billing.loading || hydrated) return;
    if (billing.data) {
      const langs = getOrgInvoiceLanguages(billing.data);
      const ordered: InvoiceLanguage[] = [
        langs.defaultLang,
        ...langs.available.filter((l) => l !== langs.defaultLang),
      ];
      const rawMethods =
        Array.isArray(billing.data.paymentMethods) && billing.data.paymentMethods.length > 0
          ? billing.data.paymentMethods
          : [...DEFAULT_PAYMENT_METHODS];
      const ibanVal = billing.data.iban || '';
      const detectedBank = detectBankFromIban(ibanVal);
      const bankAppId = billing.data.bankAppId || detectedBank?.id || '';
      const bankPortalUrl = billing.data.bankPortalUrl || getBankPortalById(bankAppId)?.portalUrl || '';
      const validMethods = ibanVal.trim()
        ? rawMethods
        : rawMethods.filter((m) => !isBankTransferMethod(m));
      const methods = validMethods.length > 0 ? validMethods : ['Efectivo'];
      const defaultMethod = methods.includes(billing.data.paymentMethod)
        ? billing.data.paymentMethod
        : methods[0];
      setDraft({
        name: billing.data.name || '',
        taxId: billing.data.taxId || '',
        address1: billing.data.address1 || '',
        address2: billing.data.address2 || '',
        paymentMethod: defaultMethod,
        paymentMethods: methods,
        bankName: billing.data.bankName || '',
        iban: ibanVal,
        bankAppId,
        bankPortalUrl,
        defaultVatRate: String(billing.data.defaultVatRate ?? 21),
        defaultVatIncluded: Boolean(billing.data.defaultVatIncluded),
        allowVatOverride: Boolean(billing.data.allowVatOverride),
        paymentDueDays: String(billing.data.paymentDueDays ?? 30),
        availableLanguages: ordered,
        defaultLanguage: ordered[0],
      });
    } else {
      setDraft({
        ...EMPTY,
        name: settings?.name || '',
        paymentMethods: ['Efectivo'],
        paymentMethod: 'Efectivo',
      });
    }
    setHydrated(true);
  }, [billing.loading, billing.data, hydrated, settings?.name]);

  const set = (patch: Partial<BillingDraft>) => {
    setSaved(false);
    setDraft((prev) => ({ ...prev, ...patch }));
  };

  const hasIban = Boolean(draft.iban.trim());

  const addPaymentMethod = (raw: string) => {
    const clean = raw.trim();
    if (!clean) return;
    if (isBankTransferMethod(clean) && !hasIban) {
      setError(t('billingSettings.bankTransferNeedsIban'));
      return;
    }
    if (draft.paymentMethods.some((m) => m.toLocaleLowerCase() === clean.toLocaleLowerCase())) return;
    setError(null);
    setSaved(false);
    setDraft((prev) => ({
      ...prev,
      paymentMethods: [...prev.paymentMethods, clean],
      paymentMethod: prev.paymentMethod || clean,
    }));
    setNewMethod('');
  };

  const removePaymentMethod = (method: string) => {
    if (draft.paymentMethods.length <= 1) return;
    setSaved(false);
    setDraft((prev) => {
      const next = prev.paymentMethods.filter((m) => m !== method);
      return {
        ...prev,
        paymentMethods: next,
        paymentMethod: next.includes(prev.paymentMethod) ? prev.paymentMethod : next[0],
      };
    });
  };

  async function save() {
    setBusy(true);
    setError(null);
    setSaved(false);
    try {
      const ibanClean = draft.iban.trim();
      const baseMethods = draft.paymentMethods.length > 0 ? draft.paymentMethods : ['Efectivo'];
      const hasTransferWithoutIban = !ibanClean && baseMethods.some((m) => isBankTransferMethod(m));
      if (hasTransferWithoutIban) {
        setError(t('billingSettings.bankTransferNeedsIban'));
        setBusy(false);
        return;
      }
      const validDefaultMethod = baseMethods.includes(draft.paymentMethod) ? draft.paymentMethod : baseMethods[0];
      const available = draft.availableLanguages.length > 0 ? draft.availableLanguages : (['es'] as InvoiceLanguage[]);
      const defaultLanguage = available[0];
      const parsedVat = Number(draft.defaultVatRate.trim().replace(',', '.'));
      const defaultVatRate = Number.isFinite(parsedVat) ? Math.min(100, Math.max(0, parsedVat)) : 21;
      const parsedDueDays = Math.round(Number(draft.paymentDueDays.trim()));
      const paymentDueDays = Number.isFinite(parsedDueDays) ? Math.min(365, Math.max(0, parsedDueDays)) : 30;
      await setDoc(ref.billingConfig(), {
        name: draft.name.trim(),
        taxId: draft.taxId.trim().toUpperCase(),
        address1: draft.address1.trim(),
        address2: draft.address2.trim(),
        paymentMethod: validDefaultMethod,
        paymentMethods: baseMethods,
        bankName: draft.bankName.trim(),
        iban: ibanClean,
        bankAppId: draft.bankAppId.trim(),
        bankPortalUrl: draft.bankPortalUrl.trim(),
        defaultVatRate,
        defaultVatIncluded: draft.defaultVatIncluded,
        allowVatOverride: draft.allowVatOverride,
        paymentDueDays,
        availableLanguages: available,
        defaultLanguage,
        updatedAt: serverTimestamp(),
      });
      setSaved(true);
    } catch (e) {
      console.error('[BillingSettingsCard] save failed:', e);
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <M3Card title={t('billingSettings.title')}>
      <div className="form">
        <p className="muted small" style={{ margin: 0 }}>
          {t('billingSettings.intro')}
        </p>
        {readOnly && <Alert tone="info" icon="lock">{t('billingSettings.readOnlyNotice')}</Alert>}
        {saved && <Alert tone="success">{t('billingSettings.saved')}</Alert>}
        <ErrorText message={error} />

        <div className="form-grid">
          <Field label={t('billingSettings.entityName')}>
            <input
              value={draft.name}
              disabled={readOnly}
              onChange={(e) => set({ name: e.target.value })}
              placeholder="Asociación Galicia Developers Group"
            />
          </Field>
          <Field label={t('billingSettings.taxId')}>
            <input
              value={draft.taxId}
              disabled={readOnly}
              className="tabular"
              onChange={(e) => set({ taxId: e.target.value })}
              placeholder="G24814436"
            />
          </Field>
        </div>

        <div className="form-grid">
          <Field label={t('billingSettings.address1')}>
            <input
              value={draft.address1}
              disabled={readOnly}
              onChange={(e) => set({ address1: e.target.value })}
              placeholder="Edificio Politécnico S/N"
            />
          </Field>
          <Field label={t('billingSettings.address2')}>
            <input
              value={draft.address2}
              disabled={readOnly}
              onChange={(e) => set({ address2: e.target.value })}
              placeholder="Campus de Ourense, Ourense 32004"
            />
          </Field>
        </div>

        <div className="form-grid">
          <Field label={t('billingSettings.bankName')}>
            <input
              value={draft.bankName}
              disabled={readOnly}
              onChange={(e) => set({ bankName: e.target.value })}
              placeholder="Abanca"
            />
          </Field>
          <Field label={t('billingSettings.iban')}>
            <input
              value={draft.iban}
              disabled={readOnly}
              className="tabular"
              onChange={(e) => {
                const nextIban = e.target.value;
                setError(null);
                setDraft((prev) => {
                  const nextMethods = nextIban.trim()
                    ? prev.paymentMethods
                    : prev.paymentMethods.filter((m) => !isBankTransferMethod(m));
                  const safeMethods = nextMethods.length > 0 ? nextMethods : ['Efectivo'];
                  const detected = detectBankFromIban(nextIban);
                  const shouldAutofillBank = Boolean(detected) && (!prev.bankAppId || prev.bankAppId === detected?.id);
                  return {
                    ...prev,
                    iban: nextIban,
                    ...(shouldAutofillBank && detected
                      ? {
                          bankAppId: detected.id,
                          bankPortalUrl: prev.bankPortalUrl.trim() ? prev.bankPortalUrl : detected.portalUrl,
                          bankName: prev.bankName.trim() ? prev.bankName : detected.name.replace(/\s+Empresas$/, ''),
                        }
                      : {}),
                    paymentMethods: safeMethods,
                    paymentMethod: safeMethods.includes(prev.paymentMethod) ? prev.paymentMethod : safeMethods[0],
                  };
                });
                setSaved(false);
              }}
              placeholder="ES00 0000 0000 0000 0000 0000"
            />
          </Field>
        </div>

        <div className="form-grid">
          <Field label={t('billingSettings.bankApp')} hint={t('billingSettings.bankAppHint')}>
            <select
              value={draft.bankAppId}
              disabled={readOnly}
              onChange={(e) => {
                const nextId = e.target.value;
                const option = getBankPortalById(nextId);
                set({
                  bankAppId: nextId,
                  bankPortalUrl: option ? option.portalUrl : draft.bankPortalUrl,
                });
              }}
            >
              <option value="">{t('billingSettings.bankAppCustom')}</option>
              {BANK_PORTALS.map((b) => (
                <option key={b.id} value={b.id}>
                  {b.name} ({b.code})
                </option>
              ))}
            </select>
          </Field>
          <Field label={t('billingSettings.bankPortalUrl')}>
            <input
              type="url"
              value={draft.bankPortalUrl}
              disabled={readOnly}
              onChange={(e) => set({ bankPortalUrl: e.target.value })}
              placeholder="https://be.abanca.com/"
            />
          </Field>
        </div>

        <Field label={t('billingSettings.paymentMethods')} hint={t('billingSettings.paymentMethodsHint')}>
          <div className="stack" style={{ gap: 8 }}>
            <div className="row" style={{ gap: 8, flexWrap: 'wrap' }}>
              {draft.paymentMethods.map((method) => {
                const isDefault = method === draft.paymentMethod;
                return (
                  <span
                    key={method}
                    className="row small"
                    style={{
                      gap: 6,
                      alignItems: 'center',
                      padding: '4px 10px',
                      borderRadius: 999,
                      border: `1px solid ${isDefault ? 'var(--primary)' : 'var(--outline)'}`,
                      background: isDefault ? 'var(--primary-container)' : 'var(--surface-2)',
                      color: isDefault ? 'var(--on-primary-container)' : 'var(--text)',
                    }}
                  >
                    <button
                      type="button"
                      disabled={readOnly || isDefault}
                      onClick={() => set({ paymentMethod: method })}
                      style={{
                        background: 'none',
                        border: 'none',
                        padding: 0,
                        cursor: readOnly || isDefault ? 'default' : 'pointer',
                        color: 'inherit',
                        font: 'inherit',
                        display: 'inline-flex',
                        alignItems: 'center',
                        gap: 6,
                      }}
                    >
                      <span>{method}</span>
                      {isDefault && <StatusChip tone="primary">{t('billingSettings.defaultBadge')}</StatusChip>}
                    </button>
                    {!readOnly && draft.paymentMethods.length > 1 && (
                      <IconButton
                        icon="close"
                        label={t('common.remove')}
                        onClick={() => removePaymentMethod(method)}
                      />
                    )}
                  </span>
                );
              })}
            </div>
            {!readOnly && (
              <div className="row" style={{ gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
                <input
                  style={{ flex: '1 1 180px', minWidth: 160 }}
                  value={newMethod}
                  placeholder={t('billingSettings.addPaymentMethod')}
                  onChange={(e) => setNewMethod(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') {
                      e.preventDefault();
                      addPaymentMethod(newMethod);
                    }
                  }}
                />
                <Button type="button" variant="tonal" small icon="add" onClick={() => addPaymentMethod(newMethod)}>
                  {t('common.add')}
                </Button>
                {DEFAULT_PAYMENT_METHODS.filter((m) => !draft.paymentMethods.includes(m)).map((m) => {
                  const blocked = isBankTransferMethod(m) && !hasIban;
                  return (
                    <Button
                      key={m}
                      type="button"
                      variant="outlined"
                      small
                      icon="add"
                      disabled={blocked}
                      title={blocked ? t('billingSettings.bankTransferNeedsIban') : undefined}
                      onClick={() => addPaymentMethod(m)}
                    >
                      {m}
                    </Button>
                  );
                })}
              </div>
            )}
            {!hasIban && (
              <div className="xsmall muted">{t('billingSettings.bankTransferNeedsIban')}</div>
            )}
          </div>
        </Field>

        <Field label={t('billingSettings.paymentMethod')}>
          <select
            value={draft.paymentMethod}
            disabled={readOnly}
            onChange={(e) => set({ paymentMethod: e.target.value })}
          >
            {draft.paymentMethods.map((m) => (
              <option key={m} value={m}>
                {m}
              </option>
            ))}
          </select>
        </Field>

        <div className="form-grid">
          <Field label={t('billingSettings.defaultVatRate')}>
            <input
              type="text"
              className="tabular"
              disabled={readOnly}
              value={draft.defaultVatRate}
              onChange={(e) => set({ defaultVatRate: e.target.value })}
              placeholder="21"
            />
          </Field>
          <div
            style={{
              display: 'flex',
              alignItems: 'flex-end',
              paddingBottom: 4,
              opacity: readOnly ? 0.55 : 1,
              pointerEvents: readOnly ? 'none' : undefined,
            }}
          >
            <Check
              checked={draft.defaultVatIncluded}
              onChange={(v) => {
                if (!readOnly) set({ defaultVatIncluded: v });
              }}
              label={t('issuedInvoices.vatIncluded')}
              hint={t('issuedInvoices.vatIncludedHint')}
            />
          </div>
          <div
            style={{
              display: 'flex',
              alignItems: 'flex-end',
              paddingBottom: 4,
              opacity: readOnly ? 0.55 : 1,
              pointerEvents: readOnly ? 'none' : undefined,
            }}
          >
            <Check
              checked={draft.allowVatOverride}
              onChange={(v) => {
                if (!readOnly) set({ allowVatOverride: v });
              }}
              label={t('billingSettings.allowVatOverride')}
              hint={t('billingSettings.allowVatOverrideHint')}
            />
          </div>
        </div>

        <Field label={t('billingSettings.paymentDueDays')} hint={t('billingSettings.paymentDueDaysHint')}>
          <input
            type="number"
            min={0}
            max={365}
            className="tabular"
            disabled={readOnly}
            value={draft.paymentDueDays}
            onChange={(e) => set({ paymentDueDays: e.target.value })}
            placeholder="30"
            style={{ maxWidth: 160 }}
          />
        </Field>

        <Field label={t('billingSettings.availableLanguages')} hint={t('billingSettings.managedInIdentity')}>
          <div className="row" style={{ gap: 8, flexWrap: 'wrap' }}>
            {orgLangs.available.map((code, idx) => {
              const lang = INVOICE_LANGUAGES.find((l) => l.code === code);
              return (
                <StatusChip key={code} tone={idx === 0 ? 'primary' : 'neutral'}>
                  {lang?.label ?? code}
                  {idx === 0 ? ` · ${t('billingSettings.defaultBadge')}` : ''}
                </StatusChip>
              );
            })}
          </div>
        </Field>

        {!readOnly && (
          <div className="row" style={{ justifyContent: 'flex-end' }}>
            <Button type="button" variant="filled" icon="save" disabled={busy} onClick={() => void save()}>
              {busy ? t('common.saving') : t('common.save')}
            </Button>
          </div>
        )}
      </div>
    </M3Card>
  );
}
