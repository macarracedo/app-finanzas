import { useState } from 'react';

export type InvoiceSaveMode = 'download_pdf' | 'drive_upload';

const STORAGE_KEY = 'app_invoice_save_mode';

export function getInvoiceSaveMode(isAdmin: boolean, platformDefault: InvoiceSaveMode = 'download_pdf'): InvoiceSaveMode {
  if (!isAdmin) return 'drive_upload';
  if (typeof window === 'undefined') return platformDefault;
  const saved = window.localStorage.getItem(STORAGE_KEY);
  if (saved === 'download_pdf' || saved === 'drive_upload') return saved;
  return platformDefault;
}

export function setInvoiceSaveMode(mode: InvoiceSaveMode): void {
  if (typeof window !== 'undefined') {
    window.localStorage.setItem(STORAGE_KEY, mode);
  }
}

export function useInvoiceSaveMode(
  isAdmin: boolean,
  platformDefault: InvoiceSaveMode = 'download_pdf',
): [InvoiceSaveMode, (mode: InvoiceSaveMode) => void] {
  const [mode, setMode] = useState<InvoiceSaveMode>(() => getInvoiceSaveMode(isAdmin, platformDefault));

  const update = (next: InvoiceSaveMode) => {
    if (!isAdmin) return;
    setInvoiceSaveMode(next);
    setMode(next);
  };

  return [isAdmin ? mode : 'drive_upload', update];
}
