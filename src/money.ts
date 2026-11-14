import type { Timestamp } from 'firebase/firestore';
import type { Tx } from './types';

const eur = new Intl.NumberFormat('es-ES', { style: 'currency', currency: 'EUR' });

export function formatEUR(cents: number): string {
  return eur.format(cents / 100);
}

/** Parses "1.234,56", "1234.56" or "12" into cents. Returns null when invalid or not positive. */
export function parseEuros(input: string): number | null {
  let s = input.replace(/[€\s]/g, '');
  if (!s) return null;
  if (s.includes(',')) s = s.replace(/\./g, '').replace(',', '.');
  if (!/^\d+(\.\d{1,2})?$/.test(s)) return null;
  const cents = Math.round(Number(s) * 100);
  return Number.isSafeInteger(cents) && cents > 0 ? cents : null;
}

export function centsToInput(cents: number): string {
  return (cents / 100).toFixed(2).replace('.', ',');
}

export function signedCents(t: Pick<Tx, 'type' | 'amountCents'>): number {
  return t.type === 'income' ? t.amountCents : -t.amountCents;
}

export interface Totals {
  income: number;
  expense: number;
  balance: number;
}

export function totals(txs: Pick<Tx, 'type' | 'amountCents'>[]): Totals {
  let income = 0;
  let expense = 0;
  for (const t of txs) {
    if (t.type === 'income') income += t.amountCents;
    else expense += t.amountCents;
  }
  return { income, expense, balance: income - expense };
}

export function formatDate(ts: Timestamp | undefined): string {
  return ts ? ts.toDate().toLocaleDateString('es-ES') : '';
}

export function toDateInput(ts: Timestamp | undefined): string {
  const d = ts ? ts.toDate() : new Date();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${d.getFullYear()}-${m}-${day}`;
}

/** Noon local time avoids off-by-one days across time zones. */
export function dateInputToDate(value: string): Date {
  return new Date(`${value}T12:00:00`);
}
