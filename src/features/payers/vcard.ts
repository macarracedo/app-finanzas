import { formatIban } from '../../lib/format';
import type { ContactEntry } from '../../types';

function escapeVCard(value: string): string {
  return value
    .replace(/\\/g, '\\\\')
    .replace(/\r?\n/g, '\\n')
    .replace(/,/g, '\\,')
    .replace(/;/g, '\\;');
}

function safeFileName(name: string): string {
  const cleaned = name
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9-_]+/gi, '-')
    .replace(/^-+|-+$/g, '');
  return cleaned || 'contact';
}

/** Builds a vCard 3.0 string from a contact entry. */
export function buildContactVCard(contact: ContactEntry): string {
  const lines: string[] = ['BEGIN:VCARD', 'VERSION:3.0'];
  const name = contact.name.trim();
  lines.push(`FN:${escapeVCard(name)}`);

  if (contact.type === 'company') {
    lines.push('N:;;;;');
    lines.push(`ORG:${escapeVCard(name)}`);
  } else {
    const parts = name.split(/\s+/).filter(Boolean);
    const first = parts[0] ?? '';
    const last = parts.slice(1).join(' ');
    lines.push(`N:${escapeVCard(last)};${escapeVCard(first)};;;`);
  }

  for (const p of contact.phones) {
    if (!p.phone.trim()) continue;
    lines.push(`TEL;TYPE=VOICE:${p.phone.trim()}`);
  }

  for (const e of contact.emails) {
    if (!e.email.trim()) continue;
    lines.push(`EMAIL;TYPE=INTERNET:${e.email.trim()}`);
  }

  if (contact.websiteUrl?.trim()) {
    lines.push(`URL:${contact.websiteUrl.trim()}`);
  }

  const ibanNotes = contact.ibans
    .filter((i) => i.iban.trim())
    .map((i) => {
      const label = i.label ? `${i.label}: ` : '';
      const bank = i.bankName ? ` (${i.bankName})` : '';
      return `${label}${formatIban(i.iban)}${bank}`;
    });
  if (ibanNotes.length > 0) {
    lines.push(`NOTE:${escapeVCard(`IBAN: ${ibanNotes.join(' | ')}`)}`);
  }

  lines.push('END:VCARD');
  return `${lines.join('\r\n')}\r\n`;
}

/** Downloads the contact as a .vcf file. */
export function downloadContactVCard(contact: ContactEntry): void {
  const vcard = buildContactVCard(contact);
  const blob = new Blob([vcard], { type: 'text/vcard;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `${safeFileName(contact.name)}.vcf`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

/** Triggers native contact import via Web Share when supported, or falls back to .vcf download. */
export async function addContactToDevice(contact: ContactEntry): Promise<void> {
  const vcard = buildContactVCard(contact);
  const fileName = `${safeFileName(contact.name)}.vcf`;
  if (typeof navigator !== 'undefined' && typeof File !== 'undefined' && navigator.share) {
    try {
      const file = new File([vcard], fileName, { type: 'text/vcard' });
      if (navigator.canShare?.({ files: [file] })) {
        await navigator.share({
          files: [file],
          title: contact.name,
        });
        return;
      }
    } catch (err) {
      if (err instanceof DOMException && err.name === 'AbortError') return;
    }
  }
  downloadContactVCard(contact);
}
