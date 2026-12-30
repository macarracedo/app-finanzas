import { useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { addDoc, arrayUnion, doc, serverTimestamp, setDoc, writeBatch } from 'firebase/firestore';
import { auth, db } from '../../firebase';
import { col, ref, useAccessibleCampaigns, useBillingConfig, useDriveConfig, useVisibleCommunities } from '../../data';
import { contactDisplayName, formatDate, formatIban, formatNumber, todayISO } from '../../lib/format';
import { useInvoiceSaveMode, type InvoiceSaveMode } from '../../lib/invoiceMode';
import { useErrorMessage, useSession } from '../../session';
import logoPositive from '../../assets/images/positive/logo.png';
import type { ContactEntry } from '../../types';
import { Alert, Button, Check, ErrorText, Field, Icon, IconButton, M3Modal, Segmented } from '../../ui';
import { checkFolderWritePermission, connectDriveWithWrite, ensureDriveFolder, hasDriveWriteScope, isDriveConnected, uploadPdfToDrive } from '../drive/driveApi';
import { DriveConnect } from '../drive/DriveBrowser';
import { nextInvoiceNumber, type InvoiceStage } from './amount';
import { renderInvoiceElementToPdfBlob } from './invoicePdf';
import {
  getInvoiceLocale,
  INVOICE_LABELS,
  INVOICE_LANGUAGES,
  isBankTransferMethod,
  resolveInvoiceLanguageOptions,
  resolvePaymentMethods,
  type InvoiceLanguage,
} from './invoiceLang';

interface LineItem {
  id: string;
  concept: string;
  qty: string;
  unitPrice: string;
}

export interface InvoiceInitialData {
  communityId?: string;
  campaignId?: string;
  contactId?: string;
  recipientName?: string;
  recipientTaxId?: string;
  concept?: string;
  amountCents?: number;
  vatIncluded?: boolean;
  issueDate?: string;
  notes?: string;
  movementId?: string;
  movementIds?: string[];
  stage?: InvoiceStage;
  invoiceNumber?: string;
  draftVersion?: number;
}

interface Props {
  open: boolean;
  existingNumbers: string[];
  contacts: ContactEntry[];
  initialData?: InvoiceInitialData;
  onClose: () => void;
}

const ASSOCIATION_LOGO_PATH = '/logos/association/GDGColorLogoName_Csr.png';
const GDG_OURENSE_INVOICE_LOGO_PATH = '/logos/gdg/GDGOurenseColorLogoName_Vertical.png';

function resolveInvoiceLogoUrl(raw?: string | null): string {
  const trimmed = (raw ?? '').trim();
  if (!trimmed) return '';
  const m = trimmed.match(/^https?:\/\/(?:www\.)?gdg\.gal(\/logos\/.+)$/i);
  if (m) return m[1];
  return trimmed;
}

function resolveCommunityInvoiceLogoUrl(community: { name?: string; logoUrl?: string } | null): string {
  if (!community) return '';
  const normName = (community.name ?? '')
    .toLocaleLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]/g, '');
  if (normName === 'gdgourense' || (normName.includes('gdg') && normName.includes('ourense'))) {
    return GDG_OURENSE_INVOICE_LOGO_PATH;
  }
  return resolveInvoiceLogoUrl(community.logoUrl);
}

function parseNum(raw: string): number {
  const n = Number(raw.trim().replace(/\./g, '').replace(',', '.'));
  return Number.isFinite(n) ? n : 0;
}

function formatLongDate(iso: string, locale: string): string {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(iso)) return '';
  const [y, m, d] = iso.split('-').map(Number);
  const dt = new Date(y, m - 1, d);
  const long = new Intl.DateTimeFormat(locale, { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' }).format(dt);
  const short = `${String(d).padStart(2, '0')}/${String(m).padStart(2, '0')}/${y}`;
  return `${long} (${short})`;
}

function addDaysDDMMYYYY(iso: string, days: number): string {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(iso)) return '';
  const [y, m, d] = iso.split('-').map(Number);
  const dt = new Date(y, m - 1, d);
  dt.setDate(dt.getDate() + Math.max(0, Math.round(days)));
  return `${String(dt.getDate()).padStart(2, '0')}/${String(dt.getMonth() + 1).padStart(2, '0')}/${dt.getFullYear()}`;
}

function addDaysISO(iso: string, days: number): string {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(iso)) return '';
  const [y, m, d] = iso.split('-').map(Number);
  const dt = new Date(y, m - 1, d);
  dt.setDate(dt.getDate() + Math.round(days));
  return `${dt.getFullYear()}-${String(dt.getMonth() + 1).padStart(2, '0')}-${String(dt.getDate()).padStart(2, '0')}`;
}

export function CreateInvoiceModal({ open, existingNumbers, contacts, initialData, onClose }: Props) {
  const { t } = useTranslation();
  const { settings, perms, money, labels, intermediateEnabled } = useSession();
  const errorMessage = useErrorMessage();
  const communities = useVisibleCommunities();
  const campaigns = useAccessibleCampaigns();
  const billingConfig = useBillingConfig();
  const driveConfig = useDriveConfig();
  const previewRef = useRef<HTMLDivElement>(null);
  const previewSheetRef = useRef<HTMLDivElement>(null);
  const [previewScale, setPreviewScale] = useState(1);
  const isSuper = perms.rank === 'superadmin';

  const defaultYear = todayISO().slice(0, 4);
  const [invoiceNumber, setInvoiceNumber] = useState(() => nextInvoiceNumber(defaultYear, existingNumbers));
  const [numberEdited, setNumberEdited] = useState(false);
  const [issueDate, setIssueDate] = useState(() =>
    initialData?.stage === 'paid' && initialData?.issueDate ? initialData.issueDate : todayISO(),
  );
  const [stage, setStage] = useState<InvoiceStage>('draft');
  const [saveMode, setSaveMode] = useInvoiceSaveMode(perms.isAdmin, settings?.invoiceSaveModeDefault ?? 'download_pdf');
  const effectiveStage: InvoiceStage = perms.isAdmin ? stage : 'draft';
  const [paymentDate, setPaymentDate] = useState(() => todayISO());
  const [communityId, setCommunityId] = useState<string>(() => communities.data.find((c) => c.active)?.id ?? '');
  const [campaignId, setCampaignId] = useState<string>('');
  const [contactId, setContactId] = useState<string>('');
  const [invoiceLang, setInvoiceLang] = useState<InvoiceLanguage>('es');

  // Issuer fields
  const [issuerName, setIssuerName] = useState(settings?.name || '');
  const [issuerTaxId, setIssuerTaxId] = useState('');
  const [issuerAddress1, setIssuerAddress1] = useState('');
  const [issuerAddress2, setIssuerAddress2] = useState('');

  // Recipient fields
  const [recipientName, setRecipientName] = useState('');
  const [recipientAddress, setRecipientAddress] = useState('');
  const [recipientCity, setRecipientCity] = useState('');
  const [recipientTaxId, setRecipientTaxId] = useState('');

  // Payment fields
  const [paymentMethod, setPaymentMethod] = useState('Transferencia bancaria');
  const [bankName, setBankName] = useState('');
  const [paymentIban, setPaymentIban] = useState('');
  const [vatRate, setVatRate] = useState('21');
  const [vatIncluded, setVatIncluded] = useState(false);
  const [paymentDueDays, setPaymentDueDays] = useState('30');
  const [notes, setNotes] = useState('');

  const [lines, setLines] = useState<LineItem[]>(() => [
    {
      id: '1',
      concept: initialData?.concept?.trim() || `Patrocinio de temporada ${defaultYear}`,
      qty: '1',
      unitPrice: initialData?.amountCents && initialData.amountCents > 0 ? money.toInput(initialData.amountCents) : '',
    },
  ]);
  const [firstConceptEdited, setFirstConceptEdited] = useState(() => Boolean(initialData?.concept?.trim()));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [billingHydrated, setBillingHydrated] = useState(false);
  const [initialHydrated, setInitialHydrated] = useState(false);
  const [contactHydrated, setContactHydrated] = useState(false);
  const [driveRev, setDriveRev] = useState(0);
  const [driveAuthBusy, setDriveAuthBusy] = useState(false);
  const [confirmDownloadOnly, setConfirmDownloadOnly] = useState(false);
  const [logoSrc, setLogoSrc] = useState<string>(() => resolveInvoiceLogoUrl(settings?.logoUrl) || ASSOCIATION_LOGO_PATH);
  useEffect(() => {
    setLogoSrc(resolveInvoiceLogoUrl(settings?.logoUrl) || ASSOCIATION_LOGO_PATH);
  }, [settings?.logoUrl]);
  const [attemptedSave, setAttemptedSave] = useState(false);
  const [flashMissing, setFlashMissing] = useState(false);
  const flashTimerRef = useRef<number | null>(null);

  useEffect(() => {
    return () => {
      if (flashTimerRef.current !== null) window.clearTimeout(flashTimerRef.current);
    };
  }, []);

  useEffect(() => {
    if (!open) return;
    const el = previewSheetRef.current;
    if (!el) return;
    const updateScale = () => {
      if (window.innerWidth >= 960) {
        setPreviewScale(1);
        return;
      }
      const availW = el.clientWidth;
      if (availW > 0 && availW < 595) {
        setPreviewScale(availW / 595);
      } else {
        setPreviewScale(1);
      }
    };
    updateScale();
    const ro = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(updateScale) : null;
    ro?.observe(el);
    window.addEventListener('resize', updateScale);
    return () => {
      ro?.disconnect();
      window.removeEventListener('resize', updateScale);
    };
  }, [open]);

  const triggerMissingFlash = () => {
    setAttemptedSave(true);
    if (flashTimerRef.current !== null) window.clearTimeout(flashTimerRef.current);
    setFlashMissing(true);
    flashTimerRef.current = window.setTimeout(() => {
      setFlashMissing(false);
      flashTimerRef.current = null;
    }, 1000);
  };

  useEffect(() => {
    if (billingConfig.loading || billingHydrated) return;
    const b = billingConfig.data;
    if (b) {
      if (b.name) setIssuerName(b.name);
      if (b.taxId) setIssuerTaxId(b.taxId);
      if (b.address1) setIssuerAddress1(b.address1);
      if (b.address2) setIssuerAddress2(b.address2);
      if (b.paymentMethod) setPaymentMethod(b.paymentMethod);
      if (b.bankName) setBankName(b.bankName);
      if (b.iban) setPaymentIban(b.iban);
      if (typeof b.defaultVatRate === 'number') setVatRate(String(b.defaultVatRate));
      if (typeof b.defaultVatIncluded === 'boolean' && initialData?.vatIncluded === undefined) {
        setVatIncluded(b.defaultVatIncluded);
      }
      if (typeof b.paymentDueDays === 'number') setPaymentDueDays(String(b.paymentDueDays));
    }
    setBillingHydrated(true);
  }, [billingConfig.loading, billingConfig.data, billingHydrated]);

  useEffect(() => {
    if (!open || !initialData || initialHydrated) return;
    if (initialData.communityId !== undefined) setCommunityId(initialData.communityId);
    if (initialData.campaignId !== undefined) setCampaignId(initialData.campaignId);
    if (initialData.issueDate && (isSuper || initialData.stage === 'paid')) setIssueDate(initialData.issueDate);
    if (initialData.notes) setNotes(initialData.notes);
    if (initialData.stage) setStage(initialData.stage);
    if (initialData.vatIncluded !== undefined) setVatIncluded(initialData.vatIncluded);
    if (initialData.invoiceNumber) {
      setInvoiceNumber(initialData.invoiceNumber);
      setNumberEdited(true);
    }
    const hasInitialAmount = Boolean(initialData.amountCents && initialData.amountCents > 0);
    const initialConcept = initialData.concept?.trim() || '';
    if (hasInitialAmount || initialConcept) {
      setLines((prev) =>
        prev.map((l, i) =>
          i === 0
            ? {
                ...l,
                ...(hasInitialAmount ? { unitPrice: money.toInput(initialData.amountCents!) } : {}),
                ...(initialConcept ? { concept: initialConcept } : {}),
              }
            : l,
        ),
      );
      if (initialConcept) setFirstConceptEdited(true);
    }
    if (initialData.contactId) {
      setContactId(initialData.contactId);
      const c = contacts.find((x) => x.id === initialData.contactId);
      if (c) {
        setRecipientName(c.name || '');
        if (c.taxId) setRecipientTaxId(c.taxId);
        if (c.address) setRecipientAddress(c.address);
        if (c.city) setRecipientCity(c.city);
        setContactHydrated(true);
      }
    } else {
      if (initialData.recipientName?.trim()) setRecipientName(initialData.recipientName.trim());
      if (initialData.recipientTaxId?.trim()) setRecipientTaxId(initialData.recipientTaxId.trim().toUpperCase());
      setContactHydrated(true);
    }
    setInitialHydrated(true);
  }, [open, initialData, initialHydrated, contacts, isSuper, money]);

  useEffect(() => {
    if (!open || !initialHydrated || contactHydrated || !contactId || contacts.length === 0) return;
    const c = contacts.find((x) => x.id === contactId);
    if (c) {
      setRecipientName(c.name || '');
      if (c.taxId) setRecipientTaxId(c.taxId);
      if (c.address) setRecipientAddress(c.address);
      if (c.city) setRecipientCity(c.city);
    }
    setContactHydrated(true);
  }, [open, initialHydrated, contactHydrated, contactId, contacts]);

  const existingSet = useMemo(() => new Set(existingNumbers.map((n) => n.trim()).filter(Boolean)), [existingNumbers]);
  const defaultConcept = useMemo(() => {
    const campName = campaignId ? campaigns.data.find((c) => c.id === campaignId)?.name?.trim() : '';
    return campName ? `Patrocinio del evento ${campName}` : `Patrocinio de temporada ${defaultYear}`;
  }, [campaignId, campaigns.data, defaultYear]);

  useEffect(() => {
    if (firstConceptEdited || initialData?.concept?.trim()) return;
    setLines((prev) => {
      if (prev.length === 0 || prev[0].concept === defaultConcept) return prev;
      return [{ ...prev[0], concept: defaultConcept }, ...prev.slice(1)];
    });
  }, [defaultConcept, firstConceptEdited, initialData?.concept]);

  const expectedNumber = useMemo(
    () => nextInvoiceNumber((issueDate || todayISO()).slice(0, 4), existingNumbers),
    [issueDate, existingNumbers],
  );
  const isCommunityTreasurer = Boolean(
    communityId &&
      (perms.grants.communities[communityId]?.includes('movements.review') ||
        perms.grants.communities[communityId]?.includes('payers.manage')),
  );
  const initialInvoiceNumber = initialData?.invoiceNumber?.trim() || '';
  const canEditNumber = perms.rank === 'superadmin' || isCommunityTreasurer;
  useEffect(() => {
    if (initialInvoiceNumber) return;
    if (!numberEdited || !canEditNumber) {
      setInvoiceNumber(expectedNumber);
    }
  }, [expectedNumber, numberEdited, canEditNumber, initialInvoiceNumber]);
  const cleanNumber = invoiceNumber.trim();
  const isDuplicateNumber = Boolean(cleanNumber && existingSet.has(cleanNumber));
  const isNotNextNumber = Boolean(
    cleanNumber && cleanNumber !== expectedNumber && (!initialInvoiceNumber || cleanNumber !== initialInvoiceNumber),
  );
  const preservedIssueDate = Boolean(initialData?.stage === 'paid' && initialData?.issueDate?.trim());
  const effectiveIssueDateCheck = isSuper || preservedIssueDate ? issueDate : todayISO();
  const todayDate = todayISO();
  const invoiceDateForPayment = (effectiveIssueDateCheck || todayDate).trim();
  const paymentDateMin =
    invoiceDateForPayment && invoiceDateForPayment < todayDate ? addDaysISO(invoiceDateForPayment, 1) : todayDate;
  const paymentDateMax = todayDate;

  useEffect(() => {
    if (!perms.isAdmin || effectiveStage !== 'paid') return;
    if (!paymentDate || paymentDate < paymentDateMin || paymentDate > paymentDateMax) {
      setPaymentDate(paymentDateMax);
    }
  }, [perms.isAdmin, effectiveStage, paymentDate, paymentDateMin, paymentDateMax]);

  const missing = useMemo(() => {
    const numberMissing = !cleanNumber || isDuplicateNumber || (!canEditNumber && isNotNextNumber);
    const issueDateMissing = !effectiveIssueDateCheck.trim();
    const paymentDateInvalid =
      perms.isAdmin &&
      effectiveStage === 'paid' &&
      (!paymentDate.trim() || paymentDate < paymentDateMin || paymentDate > paymentDateMax);
    const communityMissing = intermediateEnabled && !perms.isAdmin && !communityId;
    const recipientNameMissing = !recipientName.trim();
    const recipientTaxIdMissing = !recipientTaxId.trim();
    const recipientAddressMissing = !recipientAddress.trim();
    const recipientCityMissing = !recipientCity.trim();
    const lineErrors = lines.map((l) => ({
      concept: !l.concept.trim(),
      qty: parseNum(l.qty || '0') <= 0,
      unitPrice: parseNum(l.unitPrice || '0') <= 0,
    }));
    const hasAnyLineError = lineErrors.some((le) => le.concept || le.qty || le.unitPrice);
    const anyMissing =
      numberMissing ||
      issueDateMissing ||
      paymentDateInvalid ||
      communityMissing ||
      recipientNameMissing ||
      recipientTaxIdMissing ||
      recipientAddressMissing ||
      recipientCityMissing ||
      hasAnyLineError;
    return {
      number: numberMissing,
      issueDate: issueDateMissing,
      paymentDate: paymentDateInvalid,
      community: communityMissing,
      recipientName: recipientNameMissing,
      recipientTaxId: recipientTaxIdMissing,
      recipientAddress: recipientAddressMissing,
      recipientCity: recipientCityMissing,
      lines: lineErrors,
      any: anyMissing,
    };
  }, [
    cleanNumber,
    isDuplicateNumber,
    canEditNumber,
    isNotNextNumber,
    effectiveIssueDateCheck,
    effectiveStage,
    paymentDate,
    paymentDateMin,
    paymentDateMax,
    intermediateEnabled,
    perms.isAdmin,
    communityId,
    recipientName,
    recipientTaxId,
    recipientAddress,
    recipientCity,
    lines,
  ]);

  const flashClass = (isErr: boolean) => {
    if (!isErr) return '';
    if (flashMissing) return 'field-flash-error';
    if (attemptedSave) return 'field-required-error';
    return '';
  };

  const filteredContacts = useMemo(() => {
    if (!communityId) return contacts;
    const matched = contacts.filter((c) => (c.communityIds ?? []).includes(communityId));
    return matched.length > 0 ? matched : contacts;
  }, [contacts, communityId]);

  const communityOptions = useMemo(
    () => communities.data.filter((c) => perms.canReadCommunity(c.id) && (c.active || c.id === communityId)),
    [communities.data, perms, communityId],
  );
  const campaignOptions = campaigns.data.filter((c) => !communityId || c.communityId === communityId);

  useEffect(() => {
    if (communities.loading) return;
    if (communityId === '' && perms.isAdmin) return;
    if (!communityId || !communityOptions.some((c) => c.id === communityId)) {
      const first = perms.isAdmin ? '' : (communityOptions[0]?.id ?? '');
      if (first !== communityId) {
        setCommunityId(first);
        setCampaignId('');
      }
    }
  }, [communities.loading, communityId, communityOptions, perms.isAdmin]);

  const handleSelectContact = (id: string) => {
    setContactId(id);
    const c = contacts.find((x) => x.id === id);
    if (!c) return;
    setRecipientName(c.name || '');
    if (c.taxId) setRecipientTaxId(c.taxId);
    if (c.address) setRecipientAddress(c.address);
    if (c.city) setRecipientCity(c.city);
    const iban = c.ibans?.find((i) => i.iban)?.iban ?? '';
    if (iban && !paymentIban) setPaymentIban(iban);
    const bName = c.ibans?.find((i) => i.bankName)?.bankName ?? '';
    if (bName && !bankName) setBankName(bName);
  };

  const canEditVat = isSuper || Boolean(billingConfig.data?.allowVatOverride);

  const totals = useMemo(() => {
    let baseCents = 0;
    let vatCents = 0;
    let totalCents = 0;
    const vatPct = Math.max(0, parseNum(vatRate || '0'));
    const computed = lines.map((l) => {
      const qty = Math.max(0, parseNum(l.qty || '0'));
      const price = Math.max(0, parseNum(l.unitPrice || '0'));
      const rawLine = Math.round(qty * price * 100);
      let lineBase: number;
      let lineVat: number;
      let lineTotal: number;
      if (vatIncluded) {
        lineTotal = rawLine;
        lineBase = Math.round((lineTotal * 100) / (100 + vatPct));
        lineVat = lineTotal - lineBase;
      } else {
        lineBase = rawLine;
        lineVat = Math.round((lineBase * vatPct) / 100);
        lineTotal = lineBase + lineVat;
      }
      const unitBaseCents = qty > 0 ? Math.round(lineBase / qty) : lineBase;
      baseCents += lineBase;
      vatCents += lineVat;
      totalCents += lineTotal;
      return { ...l, lineBase, lineVat, lineTotal, unitBaseCents, qty, price, vatPct };
    });
    return { computed, baseCents, vatCents, totalCents, avgVat: vatPct };
  }, [lines, vatRate, vatIncluded]);

  const selectedCommunity = useMemo(
    () => communities.data.find((c) => c.id === communityId) ?? null,
    [communities.data, communityId],
  );
  const communityInvoiceLogo = useMemo(
    () => (communityId ? resolveCommunityInvoiceLogoUrl(selectedCommunity) : ''),
    [communityId, selectedCommunity],
  );
  const langOptions = useMemo(
    () => resolveInvoiceLanguageOptions(billingConfig.data, selectedCommunity, settings),
    [billingConfig.data, selectedCommunity, settings],
  );
  const paymentMethodOptions = useMemo(
    () => resolvePaymentMethods(billingConfig.data?.paymentMethods, paymentIban || billingConfig.data?.iban),
    [billingConfig.data?.paymentMethods, billingConfig.data?.iban, paymentIban],
  );

  useEffect(() => {
    if (!paymentMethodOptions.includes(paymentMethod)) {
      const configuredDefault = billingConfig.data?.paymentMethod;
      const next =
        configuredDefault && paymentMethodOptions.includes(configuredDefault)
          ? configuredDefault
          : (paymentMethodOptions[0] ?? 'Efectivo');
      setPaymentMethod(next);
    }
  }, [paymentMethodOptions, paymentMethod, billingConfig.data?.paymentMethod]);

  useEffect(() => {
    setInvoiceLang(langOptions.defaultLang);
  }, [communityId, langOptions.defaultLang]);

  // Pad to at least 4 rows to match the reference template
  const emptyRows = Math.max(0, 4 - totals.computed.length);
  const invLocale = getInvoiceLocale(invoiceLang);
  const invL = INVOICE_LABELS[invoiceLang];
  const printDateText = formatLongDate(todayISO(), invLocale);
  const paidDateText = formatLongDate(paymentDate, invLocale);
  const dueDaysNum = Math.max(0, Math.min(365, Math.round(Number(paymentDueDays) || 0)));
  const dueDateText = addDaysDDMMYYYY(effectiveIssueDateCheck, dueDaysNum);
  const stageBanner = effectiveStage === 'paid' ? invL.stagePaid : effectiveStage === 'draft' ? invL.stageDraft : '';

  const computedFileName = useMemo(() => {
    const cleanNum = invoiceNumber.trim() || '—';
    const mainConcept = lines.map((l) => l.concept.trim()).find(Boolean) || 'Servicios';
    const recipientPart = recipientName.trim() || '—';
    const cifPart = recipientTaxId.trim() ? ` (${recipientTaxId.trim().toUpperCase()})` : '';
    const draftVer = initialData?.draftVersion && initialData.draftVersion >= 2 ? ` v${initialData.draftVersion}` : '';
    const suffix =
      effectiveStage === 'draft'
        ? ` - borrador${draftVer}`
        : effectiveStage === 'paid'
          ? ' - pagada'
          : '';
    return `${cleanNum} - Factura ${recipientPart}${cifPart} - ${mainConcept}${suffix}.pdf`.slice(0, 200);
  }, [invoiceNumber, lines, recipientName, recipientTaxId, initialData?.draftVersion, effectiveStage]);

  const addLine = () =>
    setLines((prev) => [
      ...prev,
      { id: `${Date.now()}-${prev.length}`, concept: '', qty: '1', unitPrice: '' },
    ]);

  const removeLine = (id: string) =>
    setLines((prev) => (prev.length > 1 ? prev.filter((l) => l.id !== id) : prev));

  const updateLine = (id: string, patch: Partial<LineItem>) =>
    setLines((prev) => prev.map((l) => (l.id === id ? { ...l, ...patch } : l)));

  async function enableDriveWrite() {
    if (!auth.currentUser) {
      setError(t('issuedInvoices.driveRequiredToSave'));
      return;
    }
    setDriveAuthBusy(true);
    setError(null);
    try {
      await connectDriveWithWrite(auth.currentUser);
      setDriveRev((n) => n + 1);
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setDriveAuthBusy(false);
    }
  }

  async function save(skipDownloadConfirm = false) {
    setError(null);
    const effectiveIssueDate = effectiveIssueDateCheck;
    const cleanNum = invoiceNumber.trim();
    if (missing.any) {
      triggerMissingFlash();
      if (isDuplicateNumber) {
        setError(t('issuedInvoices.duplicateNumber', { number: cleanNum }));
      } else if (!canEditNumber && isNotNextNumber) {
        setError(t('issuedInvoices.invalidSequence', { expected: expectedNumber }));
      } else if (missing.paymentDate) {
        setError(t('issuedInvoices.paymentDateInvalid'));
      } else {
        setError(t('errors.required'));
      }
      return;
    }
    const targetCommunity =
      communityId && perms.canReadCommunity(communityId)
        ? communityId
        : perms.isAdmin
          ? ''
          : (communityOptions[0]?.id ?? '');
    if (!targetCommunity && !perms.isAdmin) {
      triggerMissingFlash();
      setError(t('errors.required'));
      return;
    }
    if (saveMode === 'download_pdf' && !skipDownloadConfirm) {
      setConfirmDownloadOnly(true);
      return;
    }
    if (saveMode === 'drive_upload') {
      if (!isDriveConnected(perms.uid)) {
        setError(t('issuedInvoices.driveRequiredToSave'));
        return;
      }
      if (!hasDriveWriteScope(perms.uid)) {
        setError(t('issuedInvoices.driveWritePermissionRequired'));
        return;
      }
      if (!driveConfig.data?.rootFolderId) {
        setError(t('issuedInvoices.driveFolderMissing'));
        return;
      }
    }
    const fileName = computedFileName;

    setBusy(true);
    setError(null);
    try {
      let source: 'google_drive_link' | 'external_url' = 'external_url';
      let fileUrl = `https://invoice.local/${encodeURIComponent(cleanNum)}`;
      let driveFileId = '';
      let drivePath = '';
      let fixedDocId: string | null = null;

      if (saveMode === 'drive_upload') {
        const previewEl = previewRef.current;
        if (!previewEl) throw new Error(t('issuedInvoices.driveUploadFailed'));
        const rootId = driveConfig.data!.rootFolderId;
        const year = effectiveIssueDate.slice(0, 4);
        const commObj = communities.data.find((c) => c.id === targetCommunity);
        const commFolder =
          (targetCommunity && driveConfig.data?.communityFolders?.[targetCommunity]) ||
          commObj?.name ||
          '';
        const rules = driveConfig.data?.rules ?? [];
        const matchedRule =
          rules.find((r) => r.direction === 'issued' && (!r.communityId || r.communityId === targetCommunity)) ??
          rules.find((r) => r.direction === 'issued');
        const rawSegments = (matchedRule?.path ?? '')
          .split('/')
          .map((seg) =>
            seg
              .replace(/\{year\}/gi, year)
              .replace(/\{community\}/gi, commFolder)
              .trim(),
          )
          .filter(Boolean);

        let targetFolderId = rootId;
        const resolvedSegments: string[] = [];
        try {
          for (const seg of rawSegments) {
            const parentPerm = await checkFolderWritePermission(targetFolderId);
            if (!parentPerm.canAddChildren) {
              throw new Error(t('issuedInvoices.driveFolderNoWriteAccess', { folder: parentPerm.name }));
            }
            targetFolderId = await ensureDriveFolder(seg, targetFolderId);
            resolvedSegments.push(seg);
          }
          const finalPerm = await checkFolderWritePermission(targetFolderId);
          if (!finalPerm.canAddChildren) {
            throw new Error(t('issuedInvoices.driveFolderNoWriteAccess', { folder: finalPerm.name }));
          }
          const pdfBlob = await renderInvoiceElementToPdfBlob(previewEl);
          const uploaded = await uploadPdfToDrive(fileName, pdfBlob, targetFolderId);
          source = 'google_drive_link';
          driveFileId = uploaded.id;
          fileUrl = uploaded.webViewLink;
          drivePath = resolvedSegments.join('/');
          fixedDocId = `gd-${uploaded.id}`;
        } catch (uploadErr) {
          throw new Error(`${t('issuedInvoices.driveUploadFailed')} (${errorMessage(uploadErr)})`);
        }
      }

      const linkedMovementIds = Array.from(
        new Set(
          [...(initialData?.movementIds ?? []), ...(initialData?.movementId ? [initialData.movementId] : [])].filter(
            Boolean,
          ),
        ),
      );
      const payload = {
        direction: 'issued' as const,
        source,
        fileName,
        fileUrl,
        driveFileId,
        ...(drivePath ? { drivePath } : {}),
        mimeType: 'application/pdf',
        uploadedBy: perms.uid,
        uploadedAt: serverTimestamp(),
        linkedMovementIds,
        scopeCommunityId: targetCommunity,
        scopeCampaignId: campaignId || null,
        documentDate: effectiveIssueDate,
        issueDate: effectiveIssueDate,
        amountCents: totals.totalCents,
        contactId: contactId || null,
      };
      if (linkedMovementIds.length > 0) {
        const docRef = fixedDocId ? ref.document(fixedDocId) : doc(col.documents());
        const batch = writeBatch(db);
        batch.set(docRef, payload);
        for (const movId of linkedMovementIds) {
          batch.update(ref.movement(movId), {
            documentIds: arrayUnion(docRef.id),
            updatedAt: serverTimestamp(),
          });
        }
        await batch.commit();
      } else if (fixedDocId) {
        await setDoc(ref.document(fixedDocId), payload);
      } else {
        await addDoc(col.documents(), payload);
      }
      if (saveMode === 'download_pdf') {
        window.print();
      }
      onClose();
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <M3Modal
      open={open}
      fullscreen
      icon="receipt_long"
      title={t('issuedInvoices.createTitle')}
      onClose={onClose}
      footer={
        <>
          <Button type="button" variant="text" onClick={onClose} disabled={busy}>
            {t('common.cancel')}
          </Button>
          <Button type="button" variant="outlined" icon="print" onClick={() => window.print()}>
            {t('issuedInvoices.printPreview')}
          </Button>
          <Button
            type="button"
            variant="filled"
            icon="save"
            disabled={busy}
            aria-disabled={busy || missing.any}
            className={missing.any ? 'btn-locked' : undefined}
            onClick={() => void save()}
          >
            {busy ? t('common.saving') : t('issuedInvoices.saveInvoice')}
          </Button>
        </>
      }
    >
      <div className="invoice-creator-grid">
        <div className="form invoice-creator-form">
          <div className="invoice-meta-row">
            <div className="invoice-meta-input">
              <Field
                label={`${t('issuedInvoices.invoiceNumber')} *`}
                hint={
                  isDuplicateNumber
                    ? t('issuedInvoices.duplicateNumber', { number: cleanNumber })
                    : isNotNextNumber
                      ? t('issuedInvoices.invalidSequence', { expected: expectedNumber })
                      : !canEditNumber
                        ? t('issuedInvoices.numberLockedHint')
                        : undefined
                }
              >
                <input
                  value={invoiceNumber}
                  className={`tabular ${flashClass(missing.number)}`}
                  disabled={!canEditNumber}
                  onChange={(e) => {
                    setNumberEdited(true);
                    setInvoiceNumber(e.target.value);
                  }}
                  placeholder={expectedNumber}
                  style={
                    !flashMissing && (isDuplicateNumber || (!canEditNumber && isNotNextNumber))
                      ? { borderColor: 'var(--error)' }
                      : undefined
                  }
                />
              </Field>
            </div>
            <div className="invoice-meta-input">
              <Field label={`${t('issuedInvoices.issueDate')} *`}>
                <input
                  type="date"
                  className={flashClass(missing.issueDate)}
                  value={effectiveIssueDateCheck}
                  disabled={!isSuper}
                  onChange={(e) => {
                    if (!isSuper) return;
                    setIssueDate(e.target.value);
                    if (/^\d{4}/.test(e.target.value) && !invoiceNumber.startsWith(e.target.value.slice(0, 4))) {
                      setInvoiceNumber(nextInvoiceNumber(e.target.value.slice(0, 4), existingNumbers));
                    }
                  }}
                />
              </Field>
            </div>
            {perms.isAdmin && (
              <>
                <div className="invoice-meta-seg">
                  <Field label={t('common.status')}>
                    <Segmented<InvoiceStage>
                      value={stage}
                      onChange={setStage}
                      options={[
                        { value: 'draft', label: t('issuedInvoices.stage.draft') },
                        { value: 'invoice', label: t('issuedInvoices.stage.invoice') },
                        { value: 'paid', label: t('issuedInvoices.stage.paid') },
                      ]}
                    />
                  </Field>
                </div>
                <div className="invoice-meta-seg">
                  <Field label={t('issuedInvoices.saveModeTitle')}>
                    <Segmented<InvoiceSaveMode>
                      value={saveMode}
                      onChange={setSaveMode}
                      options={[
                        { value: 'download_pdf', label: t('issuedInvoices.saveModeDownload') },
                        { value: 'drive_upload', label: t('issuedInvoices.saveModeDrive') },
                      ]}
                    />
                  </Field>
                </div>
              </>
            )}
          </div>

          {!perms.isAdmin && (
            <Alert tone="info">{t('issuedInvoices.memberDraftNotice')}</Alert>
          )}

          {perms.isAdmin && effectiveStage === 'paid' && (
            <Field label={t('issuedInvoices.paymentDate')} hint={t('issuedInvoices.paymentDateHint')}>
              <input
                type="date"
                className={flashClass(missing.paymentDate)}
                value={paymentDate}
                min={paymentDateMin}
                max={paymentDateMax}
                onChange={(e) => setPaymentDate(e.target.value)}
              />
            </Field>
          )}

          <div className="form-grid">
            {intermediateEnabled && (
              <Field label={perms.isAdmin ? labels.community : `${labels.community} *`}>
                <select
                  value={communityId}
                  className={flashClass(missing.community)}
                  onChange={(e) => {
                    setCommunityId(e.target.value);
                    setCampaignId('');
                  }}
                >
                  {perms.isAdmin && (
                    <option value="">
                      {settings?.name || t('issuedInvoices.organizationLevel')}
                    </option>
                  )}
                  {communityOptions.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name}
                    </option>
                  ))}
                </select>
              </Field>
            )}
            <Field label={labels.campaign}>
              <select value={campaignId} onChange={(e) => setCampaignId(e.target.value)}>
                <option value="">{t('movements.campaignNone', { campaign: labels.campaignLower })}</option>
                {campaignOptions.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
              </select>
            </Field>
            <Field label={t('billingSettings.invoiceLanguage')}>
              <select
                value={invoiceLang}
                onChange={(e) => setInvoiceLang(e.target.value as InvoiceLanguage)}
              >
                {INVOICE_LANGUAGES.filter((l) => langOptions.available.includes(l.code)).map((lang) => (
                  <option key={lang.code} value={lang.code}>
                    {lang.label}
                  </option>
                ))}
              </select>
            </Field>
          </div>

          {isSuper && (
            <>
              <div className="form-grid">
                <Field label="Entidad emisora">
                  <input value={issuerName} onChange={(e) => setIssuerName(e.target.value)} placeholder="Asociación Galicia Developers Group" />
                </Field>
                <Field label="CIF emisor">
                  <input value={issuerTaxId} className="tabular" onChange={(e) => setIssuerTaxId(e.target.value)} placeholder="G24814436" />
                </Field>
              </div>

              <div className="form-grid">
                <Field label="Dirección emisora (línea 1)">
                  <input value={issuerAddress1} onChange={(e) => setIssuerAddress1(e.target.value)} placeholder="Edificio Politécnico S/N" />
                </Field>
                <Field label="Dirección emisora (línea 2)">
                  <input value={issuerAddress2} onChange={(e) => setIssuerAddress2(e.target.value)} placeholder="Campus de Ourense, Ourense 32004" />
                </Field>
              </div>
            </>
          )}

          <Field label={t('issuedInvoices.recipient')}>
            <select value={contactId} onChange={(e) => handleSelectContact(e.target.value)}>
              <option value="">{t('issuedInvoices.unassigned')}</option>
              {filteredContacts.map((c) => (
                <option key={c.id} value={c.id}>
                  {contactDisplayName(c)}
                  {c.nickname?.trim() && c.nickname.trim() !== c.name.trim() ? ` (${c.name})` : ''}
                </option>
              ))}
            </select>
          </Field>

          <div className="form-grid">
            <Field label={`${t('issuedInvoices.companyName')} *`}>
              <input
                value={recipientName}
                className={flashClass(missing.recipientName)}
                onChange={(e) => setRecipientName(e.target.value)}
              />
            </Field>
            <Field label={`${t('issuedInvoices.taxId')} *`}>
              <input
                value={recipientTaxId}
                className={`tabular ${flashClass(missing.recipientTaxId)}`}
                onChange={(e) => setRecipientTaxId(e.target.value)}
              />
            </Field>
          </div>

          <div className="form-grid">
            <Field label="Dirección cliente *">
              <input
                value={recipientAddress}
                className={flashClass(missing.recipientAddress)}
                onChange={(e) => setRecipientAddress(e.target.value)}
              />
            </Field>
            <Field label="Ciudad / CP *">
              <input
                value={recipientCity}
                className={flashClass(missing.recipientCity)}
                onChange={(e) => setRecipientCity(e.target.value)}
              />
            </Field>
          </div>

          <div className="stack" style={{ gap: 8 }}>
            <div className="row" style={{ justifyContent: 'space-between', alignItems: 'center' }}>
              <span className="small strong">{`${t('issuedInvoices.lines')} *`}</span>
              <Button type="button" variant="tonal" small icon="add" onClick={addLine}>
                {t('issuedInvoices.addLine')}
              </Button>
            </div>
            {lines.map((l, idx) => {
              const le = missing.lines[idx];
              return (
                <div key={l.id} className="invoice-line-row">
                  <input
                    placeholder={`${t('issuedInvoices.concept')} *`}
                    className={flashClass(Boolean(le?.concept))}
                    value={l.concept}
                    onChange={(e) => {
                      if (idx === 0) setFirstConceptEdited(true);
                      updateLine(l.id, { concept: e.target.value });
                    }}
                  />
                  <input
                    placeholder={`${t('issuedInvoices.qty')} *`}
                    className={`tabular ${flashClass(Boolean(le?.qty))}`}
                    value={l.qty}
                    onChange={(e) => updateLine(l.id, { qty: e.target.value })}
                  />
                  <input
                    placeholder={`${t('issuedInvoices.unitPrice')} *`}
                    className={`tabular ${flashClass(Boolean(le?.unitPrice))}`}
                    value={l.unitPrice}
                    onChange={(e) => updateLine(l.id, { unitPrice: e.target.value })}
                  />
                  <IconButton
                    icon="delete"
                    label={t('common.remove')}
                    disabled={lines.length === 1}
                    onClick={() => removeLine(l.id)}
                  />
                </div>
              );
            })}
          </div>

          <div className="form-grid">
            <Field label={t('billingSettings.paymentMethod')}>
              <select value={paymentMethod} onChange={(e) => setPaymentMethod(e.target.value)}>
                {paymentMethodOptions.map((m) => (
                  <option key={m} value={m}>
                    {m}
                  </option>
                ))}
              </select>
            </Field>
            <Field
              label={t('billingSettings.defaultVatRate')}
              hint={!canEditVat ? t('billingSettings.vatLockedHint') : undefined}
            >
              <input
                type="text"
                className="tabular"
                disabled={!canEditVat}
                value={vatRate}
                onChange={(e) => setVatRate(e.target.value)}
                placeholder="21"
              />
            </Field>
          </div>

          <Check
            checked={vatIncluded}
            onChange={setVatIncluded}
            label={t('issuedInvoices.vatIncluded')}
            hint={t('issuedInvoices.vatIncludedHint')}
          />

          {isSuper && (
            <div className="form-grid">
              <Field label="Banco">
                <input value={bankName} onChange={(e) => setBankName(e.target.value)} placeholder="Abanca" />
              </Field>
              <Field label="IBAN">
                <input value={paymentIban} className="tabular" onChange={(e) => setPaymentIban(e.target.value)} placeholder="ES00 0000 0000 0000 0000 0000" />
              </Field>
            </div>
          )}

          {effectiveStage !== 'paid' && perms.isAdmin && (
            <Field label={t('billingSettings.paymentDueDays')}>
              <input
                type="number"
                min={0}
                max={365}
                className="tabular"
                value={paymentDueDays}
                onChange={(e) => setPaymentDueDays(e.target.value)}
                placeholder="30"
                style={{ maxWidth: 160 }}
              />
            </Field>
          )}

          <Field label={t('issuedInvoices.notes')}>
            <textarea rows={2} value={notes} onChange={(e) => setNotes(e.target.value)} />
          </Field>

          {saveMode === 'drive_upload' && !isDriveConnected(perms.uid) && (
            <div className="stack" style={{ gap: 8 }}>
              <Alert tone="warning">{t('issuedInvoices.driveRequiredToSave')}</Alert>
              <DriveConnect onConnected={() => { setDriveRev((n) => n + 1); setError(null); }} />
            </div>
          )}
          {saveMode === 'drive_upload' && isDriveConnected(perms.uid) && !hasDriveWriteScope(perms.uid) && (
            <div key={driveRev} className="stack" style={{ gap: 8 }}>
              <Alert tone="warning">{t('issuedInvoices.driveWritePermissionRequired')}</Alert>
              <div>
                <Button
                  type="button"
                  variant="tonal"
                  icon="verified_user"
                  disabled={driveAuthBusy}
                  onClick={() => void enableDriveWrite()}
                >
                  {driveAuthBusy ? t('common.loading') : t('issuedInvoices.enableDriveWrite')}
                </Button>
              </div>
            </div>
          )}
          <Alert tone="info">{t('issuedInvoices.saveHint')}</Alert>
          <ErrorText message={error} />
        </div>

        <aside className="invoice-preview-pane">
          <div className="invoice-preview-filename" title={computedFileName}>
            <Icon name="description" />
            <div style={{ minWidth: 0, flex: 1 }}>
              <div className="xsmall muted">{t('issuedInvoices.previewFileName')}</div>
              <div className="small strong" style={{ overflowWrap: 'anywhere' }}>{computedFileName}</div>
            </div>
          </div>
          <div ref={previewSheetRef} className="invoice-preview-sheet">
          <div
            className="invoice-preview-scale-box"
            style={
              previewScale < 1
                ? {
                    width: Math.round(595 * previewScale),
                    height: Math.round(842 * previewScale),
                  }
                : undefined
            }
          >
          <div
            ref={previewRef}
            className="invoice-paper invoice-a4"
            style={
              previewScale < 1
                ? {
                    width: 595,
                    height: 842,
                    maxWidth: 'none',
                    transform: `scale(${previewScale})`,
                    transformOrigin: 'top left',
                  }
                : undefined
            }
          >
            {/* Top header: Logo | FACTURA | PAGADA / BORRADOR */}
            <div className="inv-header">
              <img
                src={logoSrc}
                onError={() => {
                  if (logoSrc !== ASSOCIATION_LOGO_PATH) setLogoSrc(ASSOCIATION_LOGO_PATH);
                  else if (logoSrc !== logoPositive) setLogoSrc(logoPositive);
                }}
                alt={issuerName || settings?.name || ''}
                className="inv-logo"
              />
              <div className="inv-title">{invL.title}</div>
              <div className={`inv-stage${effectiveStage === 'draft' ? ' is-draft' : effectiveStage === 'paid' ? ' is-paid' : ''}`}>{stageBanner}</div>
            </div>

            {/* Metadata + Issuer box */}
            <div className="inv-box inv-meta-box">
              <div className="inv-kv-col">
                <div className="inv-kv-row">
                  <span className="inv-label">{invL.identifier}</span>
                  <span className="tabular">{invoiceNumber || '—'}</span>
                </div>
                <div className="inv-kv-row">
                  <span className="inv-label">{invL.date}</span>
                  <span className="tabular">{effectiveIssueDateCheck ? formatDate(effectiveIssueDateCheck, invLocale) : '—'}</span>
                </div>
                <div className="inv-kv-row">
                  <span className="inv-label">{invL.printingDate}</span>
                  <span className="inv-muted">{printDateText}</span>
                </div>
              </div>
              <div className="inv-issuer-col">
                <div>{issuerName || settings?.name || '—'}</div>
                {issuerTaxId && <div className="tabular">{issuerTaxId.toUpperCase()}</div>}
                {issuerAddress1 && <div>{issuerAddress1}</div>}
                {issuerAddress2 && <div>{issuerAddress2}</div>}
              </div>
            </div>

            {/* Client box */}
            <div className="inv-box">
              <div className="inv-kv-col">
                <div className="inv-kv-row">
                  <span className="inv-label">{invL.client}</span>
                  <span>{recipientName || '—'}</span>
                </div>
                <div className="inv-kv-row">
                  <span className="inv-label">{invL.address}</span>
                  <span>{recipientAddress || '—'}</span>
                </div>
                <div className="inv-kv-row">
                  <span className="inv-label">{invL.city}</span>
                  <span>{recipientCity || '—'}</span>
                </div>
                <div className="inv-kv-row">
                  <span className="inv-label">{invL.taxId}</span>
                  <span className="tabular">{recipientTaxId ? recipientTaxId.toUpperCase() : '—'}</span>
                </div>
              </div>
            </div>

            {/* Concept table */}
            <div className="inv-table-wrap">
              <table className="inv-table">
                <thead>
                  <tr>
                    <th>{invL.concept}</th>
                    <th className="num inv-col-sm">{invL.qty}</th>
                    <th className="num inv-col-md">{invL.unit}</th>
                    <th className="num inv-col-md">{invL.cost}</th>
                    <th className="num inv-col-md">{invL.vat}</th>
                    <th className="num inv-col-lg">{invL.totalWithVat}</th>
                  </tr>
                </thead>
                <tbody>
                  {totals.computed.map((l) => (
                    <tr key={l.id}>
                      <td>{l.concept || '—'}</td>
                      <td className="num tabular inv-muted">{formatNumber(l.qty || 0, invLocale)}</td>
                      <td className="num tabular inv-muted">{money.format(vatIncluded ? l.unitBaseCents : Math.round(l.price * 100))}</td>
                      <td className="num tabular">{money.format(l.lineBase)}</td>
                      <td className="num tabular inv-muted">{money.format(l.lineVat)}</td>
                      <td className="num tabular">{money.format(l.lineTotal)}</td>
                    </tr>
                  ))}
                  {Array.from({ length: emptyRows }).map((_, idx) => (
                    <tr key={`empty-${idx}`} className="inv-empty-row">
                      <td />
                      <td />
                      <td />
                      <td />
                      <td />
                      <td />
                    </tr>
                  ))}
                </tbody>
                <tfoot>
                  <tr>
                    <td colSpan={2} className="inv-no-border" />
                    <td className="inv-subtotal-label">{invL.subtotal}</td>
                    <td className="num tabular inv-subtotal-cell">{money.format(totals.baseCents)}</td>
                    <td className="num tabular inv-subtotal-cell inv-muted">{money.format(totals.vatCents)}</td>
                    <td className="num tabular inv-subtotal-cell">{money.format(totals.totalCents)}</td>
                  </tr>
                </tfoot>
              </table>
            </div>

            {/* Payment method + Totals box */}
            <div className="inv-summary-box">
              <div className="inv-summary-top">
                <div className="inv-pay-method">
                  <div className="inv-bold">{invL.paymentMethod}</div>
                  <div>{paymentMethod || '—'}</div>
                </div>
                <div className={`inv-summary-stage${effectiveStage === 'draft' ? ' is-draft' : effectiveStage === 'paid' ? ' is-paid' : ''}`}>{stageBanner}</div>
                <div className="inv-summary-nums">
                  <div className="inv-summary-row">
                    <span className="inv-bold">{invL.base}</span>
                    <span className="tabular">{money.format(totals.baseCents)}</span>
                  </div>
                  <div className="inv-summary-row">
                    <span className="inv-bold">{invL.vat}</span>
                    <span className="tabular inv-muted">{totals.avgVat.toFixed(2).replace('.', ',')}%</span>
                    <span className="tabular">{money.format(totals.vatCents)}</span>
                  </div>
                </div>
              </div>
              <div className="inv-summary-total">
                <span>{invL.totalInvoice}</span>
                <span className="tabular">{money.format(totals.totalCents)}</span>
              </div>
            </div>

            {/* Bank details footer box */}
            <div className="inv-box inv-footer-box">
              <div className="inv-footer-text">
                {isBankTransferMethod(paymentMethod) ? (
                  <>
                    <div>{invL.bankTransfer(bankName)}</div>
                    {paymentIban && (
                      <div className="inv-bold tabular" style={{ marginTop: 2 }}>
                        IBAN: {formatIban(paymentIban)}
                      </div>
                    )}
                  </>
                ) : (
                  <div>{paymentMethod || '—'}</div>
                )}
                {effectiveStage === 'paid' && paidDateText && (
                  <div style={{ marginTop: 10 }}>{invL.paidOn(paidDateText)}</div>
                )}
                {effectiveStage !== 'paid' && dueDateText && (
                  <div style={{ marginTop: 10 }}>{invL.paymentDueLine(dueDaysNum, dueDateText)}</div>
                )}
                {notes && <div style={{ marginTop: 8, whiteSpace: 'pre-wrap' }}>{notes}</div>}
              </div>
              {communityInvoiceLogo && selectedCommunity && (
                <img
                  src={communityInvoiceLogo}
                  alt={selectedCommunity.name}
                  className="inv-footer-community-logo"
                />
              )}
            </div>
          </div>
          </div>
          </div>
        </aside>
      </div>
      <M3Modal
        open={confirmDownloadOnly}
        icon="warning"
        title={t('issuedInvoices.downloadConfirmTitle')}
        onClose={() => setConfirmDownloadOnly(false)}
        footer={
          <>
            <Button variant="text" onClick={() => setConfirmDownloadOnly(false)} disabled={busy}>
              {t('common.cancel')}
            </Button>
            <Button
              variant="filled"
              icon="download"
              disabled={busy}
              onClick={() => {
                setConfirmDownloadOnly(false);
                void save(true);
              }}
            >
              {t('issuedInvoices.downloadConfirmAction')}
            </Button>
          </>
        }
      >
        <Alert tone="warning">{t('issuedInvoices.downloadConfirmMessage')}</Alert>
      </M3Modal>
    </M3Modal>
  );
}
