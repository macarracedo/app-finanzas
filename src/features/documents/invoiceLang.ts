import type { BillingConfig, Community, OrganizationSettings } from '../../types';

export type InvoiceLanguage = 'es' | 'gl' | 'en';

export const INVOICE_LANGUAGES: { code: InvoiceLanguage; label: string; intlLocale: string }[] = [
  { code: 'es', label: 'Español', intlLocale: 'es-ES' },
  { code: 'gl', label: 'Galego', intlLocale: 'gl-ES' },
  { code: 'en', label: 'English', intlLocale: 'en-GB' },
];

export const VALID_LANG_CODES = new Set<InvoiceLanguage>(['es', 'gl', 'en']);

export function localeToInvoiceLang(raw: string | undefined | null): InvoiceLanguage | null {
  if (!raw) return null;
  const prefix = raw.trim().toLowerCase().slice(0, 2);
  return VALID_LANG_CODES.has(prefix as InvoiceLanguage) ? (prefix as InvoiceLanguage) : null;
}

export function normalizeLangList(raw: unknown): InvoiceLanguage[] {
  if (!Array.isArray(raw)) return [];
  const out: InvoiceLanguage[] = [];
  for (const item of raw) {
    if (typeof item === 'string') {
      const code = localeToInvoiceLang(item);
      if (code && !out.includes(code)) out.push(code);
    }
  }
  return out;
}

export function getOrgInvoiceLanguages(
  billing: BillingConfig | null | undefined,
  settings?: Pick<OrganizationSettings, 'locale' | 'locales'> | null,
): {
  available: InvoiceLanguage[];
  defaultLang: InvoiceLanguage;
} {
  const fromSettings = normalizeLangList(settings?.locales);
  const fromSettingsPrimary = localeToInvoiceLang(settings?.locale);
  const fromBilling = normalizeLangList(billing?.availableLanguages);

  let effectiveAvailable: InvoiceLanguage[] = [];
  if (fromSettings.length > 0) {
    effectiveAvailable = fromSettings;
  } else if (fromBilling.length > 0) {
    effectiveAvailable = fromBilling;
  } else if (fromSettingsPrimary) {
    effectiveAvailable = [fromSettingsPrimary];
  } else {
    effectiveAvailable = ['es'];
  }

  const rawDefault =
    (fromSettings.length > 0 ? fromSettings[0] : null) ??
    fromSettingsPrimary ??
    billing?.defaultLanguage ??
    null;
  const defaultLang: InvoiceLanguage =
    rawDefault && effectiveAvailable.includes(rawDefault)
      ? rawDefault
      : effectiveAvailable.includes('es')
        ? 'es'
        : effectiveAvailable[0];
  return { available: effectiveAvailable, defaultLang };
}

export function resolveInvoiceLanguageOptions(
  billing: BillingConfig | null | undefined,
  community: Community | null | undefined,
  settings?: Pick<OrganizationSettings, 'locale' | 'locales'> | null,
): {
  orgAvailable: InvoiceLanguage[];
  orgDefault: InvoiceLanguage;
  available: InvoiceLanguage[];
  defaultLang: InvoiceLanguage;
} {
  const { available: orgAvailable, defaultLang: orgDefault } = getOrgInvoiceLanguages(billing, settings);
  const extra = normalizeLangList(community?.invoiceLanguages);
  const available: InvoiceLanguage[] = [...orgAvailable];
  for (const code of extra) {
    if (!available.includes(code)) available.push(code);
  }
  const commDefault = community?.defaultInvoiceLanguage;
  const defaultLang: InvoiceLanguage =
    commDefault && available.includes(commDefault) ? commDefault : orgDefault;
  return { orgAvailable, orgDefault, available, defaultLang };
}

export interface InvoiceLabels {
  title: string;
  stageDraft: string;
  stagePaid: string;
  identifier: string;
  date: string;
  printingDate: string;
  client: string;
  address: string;
  city: string;
  taxId: string;
  concept: string;
  qty: string;
  unit: string;
  cost: string;
  vat: string;
  totalWithVat: string;
  subtotal: string;
  paymentMethod: string;
  base: string;
  totalInvoice: string;
  bankTransfer: (bankName: string) => string;
  paidOn: (dateText: string) => string;
  paymentDueLine: (days: number, dueDate: string) => string;
}

export const INVOICE_LABELS: Record<InvoiceLanguage, InvoiceLabels> = {
  es: {
    title: 'FACTURA',
    stageDraft: 'BORRADOR',
    stagePaid: 'PAGADA',
    identifier: 'Identificador:',
    date: 'Fecha:',
    printingDate: 'Fecha de impresión:',
    client: 'Cliente:',
    address: 'Dirección:',
    city: 'Ciudad:',
    taxId: 'C.I.F. / N.I.F.:',
    concept: 'CONCEPTO',
    qty: 'CANTIDAD',
    unit: 'UNIDAD',
    cost: 'COSTE',
    vat: 'IVA',
    totalWithVat: 'TOTAL C/ IVA',
    subtotal: 'Subtotal',
    paymentMethod: 'MÉTODO DE PAGO',
    base: 'Base',
    totalInvoice: 'TOTAL FACTURA',
    bankTransfer: (bankName) => `Pago por transferencia bancaria${bankName ? ` a ${bankName}` : ''}`,
    paidOn: (dateText) => `* Pago efectuado el ${dateText}`,
    paymentDueLine: (days, dueDate) => `* Fecha límite de pago: ${days} días desde la fecha de la factura (hasta ${dueDate})`,
  },
  gl: {
    title: 'FACTURA',
    stageDraft: 'BORRADOR',
    stagePaid: 'PAGADA',
    identifier: 'Identificador:',
    date: 'Data:',
    printingDate: 'Data de impresión:',
    client: 'Cliente:',
    address: 'Enderezo:',
    city: 'Cidade:',
    taxId: 'C.I.F. / N.I.F.:',
    concept: 'CONCEPTO',
    qty: 'CANTIDADE',
    unit: 'UNIDADE',
    cost: 'CUSTO',
    vat: 'IVE',
    totalWithVat: 'TOTAL C/ IVE',
    subtotal: 'Subtotal',
    paymentMethod: 'MÉTODO DE PAGO',
    base: 'Base',
    totalInvoice: 'TOTAL FACTURA',
    bankTransfer: (bankName) => `Pago por transferencia bancaria${bankName ? ` a ${bankName}` : ''}`,
    paidOn: (dateText) => `* Pago efectuado o ${dateText}`,
    paymentDueLine: (days, dueDate) => `* Data límite de pago: ${days} días desde a data da factura (ata o ${dueDate})`,
  },
  en: {
    title: 'INVOICE',
    stageDraft: 'DRAFT',
    stagePaid: 'PAID',
    identifier: 'Identifier:',
    date: 'Date:',
    printingDate: 'Printing date:',
    client: 'Client:',
    address: 'Address:',
    city: 'City:',
    taxId: 'Tax ID / VAT:',
    concept: 'DESCRIPTION',
    qty: 'QTY',
    unit: 'UNIT',
    cost: 'AMOUNT',
    vat: 'VAT',
    totalWithVat: 'TOTAL W/ VAT',
    subtotal: 'Subtotal',
    paymentMethod: 'PAYMENT METHOD',
    base: 'Subtotal',
    totalInvoice: 'TOTAL INVOICE',
    bankTransfer: (bankName) => `Payment by bank transfer${bankName ? ` to ${bankName}` : ''}`,
    paidOn: (dateText) => `* Payment made on ${dateText}`,
    paymentDueLine: (days, dueDate) => `* Payment due date: ${days} days from invoice date (until ${dueDate})`,
  },
};

export function getInvoiceLocale(lang: InvoiceLanguage): string {
  return INVOICE_LANGUAGES.find((l) => l.code === lang)?.intlLocale ?? 'es-ES';
}

export const DEFAULT_PAYMENT_METHODS = ['Efectivo', 'Transferencia bancaria'];

export function isBankTransferMethod(method: string): boolean {
  return /transfer|banco|bank/i.test(method);
}

export function resolvePaymentMethods(
  configured: string[] | undefined,
  iban: string | undefined,
): string[] {
  const base =
    Array.isArray(configured) && configured.length > 0
      ? configured.map((m) => m.trim()).filter(Boolean)
      : DEFAULT_PAYMENT_METHODS;
  const hasIban = Boolean(iban?.trim());
  const valid = hasIban ? base : base.filter((m) => !isBankTransferMethod(m));
  return valid.length > 0 ? valid : ['Efectivo'];
}
