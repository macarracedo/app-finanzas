import { useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useBankTransactions } from '../../data';
import { useErrorMessage, useSession } from '../../session';
import { formatDate, isISODate, todayISO } from '../../lib/format';
import { Button, EmptyState, ErrorText, Field, FilterChip, FilterChips, Loading, M3Modal, Progress, Segmented, Stat } from '../../ui';
import type { ReconciliationStatus } from '../../types';
import { ReconciliationChip } from '../ledger/chips';
import { bankRemaining } from './reconciliation';
import { DuplicateBankLineError, createManualLine } from './service';
import ReconciliationDrawer from './ReconciliationDrawer';
import ImportModal from './import/ImportModal';

export default function BankPage() {
  const { t } = useTranslation();
  const { money, locale, perms } = useSession();
  const bank = useBankTransactions(true);
  const [status, setStatus] = useState<'all' | ReconciliationStatus>('all');
  const [direction, setDirection] = useState<'all' | 'in' | 'out'>('all');
  const [search, setSearch] = useState('');
  const [openId, setOpenId] = useState<string | null>(null);
  const [manual, setManual] = useState(false);
  const [importing, setImporting] = useState(false);

  const q = search.trim().toLocaleLowerCase();
  const rows = useMemo(
    () =>
      bank.data
        .filter((b) => status === 'all' || b.reconciliationStatus === status)
        .filter((b) => direction === 'all' || (direction === 'in' ? b.amountCents > 0 : b.amountCents < 0))
        .filter((b) => !q || b.bankConcept.toLocaleLowerCase().includes(q) || b.bankReference.toLocaleLowerCase().includes(q)),
    [bank.data, status, direction, q],
  );

  if (bank.loading) return <Loading />;

  const balance = bank.data.reduce((s, b) => s + b.amountCents, 0);
  const pending = bank.data.reduce((s, b) => s + bankRemaining(b), 0);
  const unreconciled = bank.data.filter((b) => b.reconciliationStatus !== 'reconciled').length;
  const opened = bank.data.find((b) => b.id === openId) ?? null;

  return (
    <div className="page">
      <div className="page-header">
        <div>
          <h1>{t('bank.title')}</h1>
          <div className="subtitle">{t('bank.subtitle')}</div>
        </div>
        {perms.canManageBank && (
          <div className="row">
            <Button icon="edit_note" onClick={() => setManual(true)}>
              {t('bank.addManual')}
            </Button>
            <Button variant="filled" icon="upload_file" onClick={() => setImporting(true)}>
              {t('bank.import')}
            </Button>
          </div>
        )}
      </div>
      <ErrorText message={bank.error} />
      <div className="stats">
        <Stat label={t('bank.balance')} value={money.format(balance)} tone={balance < 0 ? 'neg' : undefined} icon="account_balance" />
        <Stat label={t('bank.pendingToReconcile')} value={money.format(pending)} icon="rule" />
        <Stat label={t('bank.unreconciledCount')} value={unreconciled} icon="link_off" />
      </div>

      <section className="section">
        <div className="table-card">
          <div className="table-toolbar">
            <div className="filter-chips">
              <FilterChips
                value={status}
                onChange={setStatus}
                options={[
                  { value: 'all', label: t('common.all') },
                  { value: 'unreconciled', label: t('reconciliation.unreconciled') },
                  { value: 'partial', label: t('reconciliation.partial') },
                  { value: 'reconciled', label: t('reconciliation.reconciled') },
                ]}
              />
              <span className="filter-sep" />
              <FilterChip selected={direction === 'in'} onClick={() => setDirection(direction === 'in' ? 'all' : 'in')}>
                {t('bank.in')}
              </FilterChip>
              <FilterChip selected={direction === 'out'} onClick={() => setDirection(direction === 'out' ? 'all' : 'out')}>
                {t('bank.out')}
              </FilterChip>
            </div>
            <input
              type="search"
              value={search}
              placeholder={t('bank.search')}
              onChange={(e) => setSearch(e.target.value)}
              style={{ maxWidth: 260, height: 36 }}
            />
          </div>
          {bank.data.length === 0 ? (
            <EmptyState
              title={t('bank.emptyTitle')}
              text={t('bank.emptyText')}
              icon="account_balance"
              action={
                perms.canManageBank && (
                  <Button variant="tonal" icon="upload_file" onClick={() => setImporting(true)}>
                    {t('bank.import')}
                  </Button>
                )
              }
            />
          ) : rows.length === 0 ? (
            <EmptyState title={t('movements.noMatches')} icon="filter_alt_off" />
          ) : (
            <div className="table-scroll">
              <table>
                <thead>
                  <tr>
                    <th>{t('common.date')}</th>
                    <th>{t('bank.concept')}</th>
                    <th>{t('common.status')}</th>
                    <th style={{ width: 140 }}>{t('bank.reconciledColumn')}</th>
                    <th className="num">{t('common.amount')}</th>
                  </tr>
                </thead>
                <tbody>
                  {rows.map((b) => (
                    <tr key={b.id} className="clickable" onClick={() => setOpenId(b.id)}>
                      <td style={{ whiteSpace: 'nowrap' }}>{formatDate(b.date, locale)}</td>
                      <td style={{ maxWidth: 420 }}>
                        <div className="ellipsis">{b.bankConcept}</div>
                        <div className="muted xsmall ellipsis">
                          {t(`bank.source.${b.source}`)}
                          {b.bankReference && ` · ${b.bankReference}`}
                        </div>
                      </td>
                      <td>
                        <ReconciliationChip status={b.reconciliationStatus} />
                      </td>
                      <td>
                        <Progress value={b.reconciledCents} max={Math.abs(b.amountCents)} />
                        <div className="muted xsmall tabular">
                          {money.format(b.reconciledCents)} / {money.format(Math.abs(b.amountCents))}
                        </div>
                      </td>
                      <td className={`num ${b.amountCents > 0 ? 'pos' : 'neg'}`}>{money.formatSigned(b.amountCents)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      </section>

      <ReconciliationDrawer bankTx={opened} onClose={() => setOpenId(null)} />
      <ManualLineModal open={manual} onClose={(id) => {
        setManual(false);
        if (id) setOpenId(id);
      }} />
      <ImportModal open={importing} onClose={() => setImporting(false)} />
    </div>
  );
}

function ManualLineModal({ open, onClose }: { open: boolean; onClose: (id?: string) => void }) {
  if (!open) return null;
  return <ManualLineForm onClose={onClose} />;
}

function ManualLineForm({ onClose }: { onClose: (id?: string) => void }) {
  const { t } = useTranslation();
  const { money, perms, settings } = useSession();
  const errorMessage = useErrorMessage();
  const [direction, setDirection] = useState<'in' | 'out'>('out');
  const [date, setDate] = useState(todayISO());
  const [valueDate, setValueDate] = useState('');
  const [amount, setAmount] = useState('');
  const [concept, setConcept] = useState('');
  const [reference, setReference] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function submit() {
    const cents = money.parse(amount);
    if (cents === null) return setError(t('errors.amountInvalid'));
    if (!isISODate(date) || (valueDate && !isISODate(valueDate))) return setError(t('errors.dateInvalid'));
    if (!concept.trim()) return setError(t('errors.required'));
    setBusy(true);
    setError(null);
    try {
      const id = await createManualLine(
        { date, valueDate, amountCents: direction === 'in' ? cents : -cents, concept, reference },
        perms.uid,
      );
      onClose(id);
    } catch (e) {
      setError(e instanceof DuplicateBankLineError ? t('bank.duplicate') : errorMessage(e));
      setBusy(false);
    }
  }

  return (
    <M3Modal
      open
      icon="edit_note"
      title={t('bank.manualTitle')}
      onClose={() => onClose()}
      footer={
        <>
          <Button variant="text" onClick={() => onClose()} disabled={busy}>
            {t('common.cancel')}
          </Button>
          <Button variant="filled" onClick={() => void submit()} disabled={busy}>
            {t('common.save')}
          </Button>
        </>
      }
    >
      <div className="form">
        <Segmented
          value={direction}
          onChange={setDirection}
          options={[
            { value: 'out', label: t('bank.out'), icon: 'north_east' },
            { value: 'in', label: t('bank.in'), icon: 'south_west' },
          ]}
        />
        <div className="form-grid">
          <Field label={t('common.date')}>
            <input type="date" value={date} onChange={(e) => setDate(e.target.value)} />
          </Field>
          <Field label={`${t('bank.valueDate')} (${t('common.optional')})`}>
            <input type="date" value={valueDate} onChange={(e) => setValueDate(e.target.value)} />
          </Field>
          <Field label={`${t('common.amount')} (${settings?.currency ?? ''})`}>
            <input inputMode="decimal" className="tabular" value={amount} onChange={(e) => setAmount(e.target.value)} />
          </Field>
        </div>
        <Field label={t('bank.concept')}>
          <input value={concept} maxLength={500} onChange={(e) => setConcept(e.target.value)} />
        </Field>
        <Field label={`${t('bank.reference')} (${t('common.optional')})`}>
          <input value={reference} maxLength={100} onChange={(e) => setReference(e.target.value)} />
        </Field>
        <ErrorText message={error} />
      </div>
    </M3Modal>
  );
}
