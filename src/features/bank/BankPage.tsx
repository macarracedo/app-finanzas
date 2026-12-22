import { useMemo, useState } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { col, useBankImports, useBankTransactions } from '../../data';
import { useCollection } from '../../lib/hooks';
import { useErrorMessage, useSession } from '../../session';
import { formatDate, isISODate, maskIban, todayISO } from '../../lib/format';
import { Button, EmptyState, ErrorText, Field, FilterChip, FilterChips, Loading, M3Modal, Progress, Segmented, Stat } from '../../ui';
import type { BankImport, ContactEntry, ReconciliationStatus } from '../../types';
import { balanceUpTo } from './import/statement';
import { ReconciliationChip } from '../ledger/chips';
import { bankRemaining } from './reconciliation';
import { DuplicateBankLineError, createManualLine } from './service';
import ReconciliationDrawer from './ReconciliationDrawer';
import ImportModal from './import/ImportModal';

export default function BankPage() {
  const { t } = useTranslation();
  const { money, locale, perms } = useSession();
  const bank = useBankTransactions(true);
  const imports = useBankImports(true);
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
        .filter((b) => !q || (b.title ?? '').toLocaleLowerCase().includes(q) || b.bankConcept.toLocaleLowerCase().includes(q) || b.bankReference.toLocaleLowerCase().includes(q)),
    [bank.data, status, direction, q],
  );

  if (bank.loading) return <Loading />;

  const balance = bank.data.reduce((s, b) => s + b.amountCents, 0);
  const pending = bank.data.reduce((s, b) => s + bankRemaining(b), 0);
  const unreconciled = bank.data.filter((b) => b.reconciliationStatus !== 'reconciled').length;
  const opened = bank.data.find((b) => b.id === openId) ?? null;
  // Latest balance the bank itself reported, compared with what the app adds up to that day.
  const lastStatement = imports.data.find((i) => i.closingBalanceCents !== null && i.closingDate);
  const appAtStatement = lastStatement ? balanceUpTo(bank.data, lastStatement.closingDate) : 0;
  const statementGap = lastStatement ? (lastStatement.closingBalanceCents ?? 0) - appAtStatement : 0;

  return (
    <div className="page">
      <div className="page-header">
        <div>
          <h1>{t('bank.title')}</h1>
          <div className="subtitle">{t('bank.subtitle')}</div>
        </div>
        {perms.canEditBank && (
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
        {lastStatement && (
          <Stat
            label={t('bank.bankSays')}
            value={money.format(lastStatement.closingBalanceCents ?? 0)}
            icon={statementGap === 0 ? 'verified' : 'warning'}
            tone={statementGap === 0 ? undefined : 'neg'}
            sub={
              statementGap === 0
                ? t('bank.bankSaysOk', { date: formatDate(lastStatement.closingDate, locale) })
                : t('bank.bankSaysGap', { date: formatDate(lastStatement.closingDate, locale), amount: money.formatSigned(-statementGap) })
            }
          />
        )}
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
                perms.canEditBank && (
                  <Button variant="tonal" icon="upload_file" onClick={() => setImporting(true)}>
                    {t('bank.import')}
                  </Button>
                )
              }
            />
          ) : rows.length === 0 ? (
            <EmptyState title={t('movements.noMatches')} icon="filter_alt_off" />
          ) : (
            <>
              <div className="table-scroll desktop-table">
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
                          <div className="ellipsis">{b.title || b.bankConcept}</div>
                          <div className="muted xsmall ellipsis">
                            {[t(`bank.source.${b.source}`), b.operationType, b.bankReference].filter(Boolean).join(' · ')}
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
                        <td className="num">
                          <div className={b.amountCents > 0 ? 'pos' : 'neg'}>{money.formatSigned(b.amountCents)}</div>
                          {typeof b.balanceCents === 'number' && (
                            <div className="muted xsmall tabular">{t('bank.balanceAfter', { amount: money.format(b.balanceCents) })}</div>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <div className="mobile-list">
                {rows.map((b) => (
                  <button key={b.id} type="button" className="mobile-list-item" onClick={() => setOpenId(b.id)}>
                    <div className="mobile-list-row">
                      <div style={{ minWidth: 0, flex: 1 }}>
                        <div className="ellipsis" style={{ fontWeight: 600 }}>
                          {b.title || b.bankConcept}
                        </div>
                        <div className="muted xsmall ellipsis">
                          {[t(`bank.source.${b.source}`), b.operationType, b.bankReference].filter(Boolean).join(' · ')}
                        </div>
                      </div>
                      <div style={{ textAlign: 'right', flexShrink: 0 }}>
                        <div className={`tabular ${b.amountCents > 0 ? 'pos' : 'neg'}`} style={{ fontWeight: 600 }}>
                          {money.formatSigned(b.amountCents)}
                        </div>
                        <div className="muted xsmall tabular">{formatDate(b.date, locale)}</div>
                      </div>
                    </div>
                    <div className="mobile-list-row" style={{ alignItems: 'center' }}>
                      <ReconciliationChip status={b.reconciliationStatus} />
                      <span className="muted xsmall tabular">
                        {money.format(b.reconciledCents)} / {money.format(Math.abs(b.amountCents))}
                      </span>
                    </div>
                  </button>
                ))}
              </div>
            </>
          )}
        </div>
      </section>

      {imports.data.length > 0 && <StatementHistory imports={imports.data} />}

      <ReconciliationDrawer bankTx={opened} onClose={() => setOpenId(null)} />
      <ManualLineModal open={manual} onClose={(id) => {
        setManual(false);
        if (id) setOpenId(id);
      }} />
      <ImportModal open={importing} onClose={() => setImporting(false)} bankLines={bank.data} imports={imports.data} />
    </div>
  );
}

/** Imported statement files with what the bank reported in each one. */
function StatementHistory({ imports }: { imports: BankImport[] }) {
  const { t } = useTranslation();
  const { money, locale } = useSession();
  return (
    <section className="section">
      <h2>{t('bank.statements')}</h2>
      <div className="table-card">
        <div className="table-scroll">
          <table>
            <thead>
              <tr>
                <th>{t('bank.statementFile')}</th>
                <th>{t('import.info.account')}</th>
                <th>{t('import.info.period')}</th>
                <th className="num">{t('bank.statementLines')}</th>
                <th className="num">{t('import.info.closing')}</th>
              </tr>
            </thead>
            <tbody>
              {imports.map((i) => (
                <tr key={i.id}>
                  <td style={{ maxWidth: 280 }}>
                    <div className="ellipsis">{i.fileName}</div>
                    <div className="muted xsmall">
                      {i.formatName}
                      {i.importedAt && ` · ${i.importedAt.toDate().toLocaleDateString(locale)}`}
                    </div>
                  </td>
                  <td className="tabular small">{i.accountIban ? maskIban(i.accountIban) : i.accountLabel || '—'}</td>
                  <td className="small" style={{ whiteSpace: 'nowrap' }}>
                    {i.periodFrom ? `${formatDate(i.periodFrom, locale)} – ${formatDate(i.periodTo, locale)}` : '—'}
                  </td>
                  <td className="num">
                    {t('bank.statementLinesValue', { imported: i.linesImported, total: i.linesInFile })}
                    {i.balanceBreaks > 0 && (
                      <div className="xsmall neg">{t('bank.statementBreaks', { count: i.balanceBreaks })}</div>
                    )}
                  </td>
                  <td className="num">
                    {i.closingBalanceCents !== null ? money.format(i.closingBalanceCents) : '—'}
                    {i.closingDate && <div className="muted xsmall">{formatDate(i.closingDate, locale)}</div>}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </section>
  );
}

function ManualLineModal({ open, onClose }: { open: boolean; onClose: (id?: string) => void }) {
  if (!open) return null;
  return <ManualLineForm onClose={onClose} />;
}

function ManualLineForm({ onClose }: { onClose: (id?: string) => void }) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const location = useLocation();
  const { money, perms, settings } = useSession();
  const errorMessage = useErrorMessage();
  const [direction, setDirection] = useState<'in' | 'out'>('out');
  const [date, setDate] = useState(todayISO());
  const [valueDate, setValueDate] = useState('');
  const [amount, setAmount] = useState('');
  const [concept, setConcept] = useState('');
  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [reference, setReference] = useState('');
  const [contactId, setContactId] = useState('');
  const [manualIban, setManualIban] = useState('');
  const contacts = useCollection<ContactEntry>(() => col.contacts(), []);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function submit() {
    const cents = money.parse(amount);
    if (cents === null) return setError(t('errors.amountInvalid'));
    if (!isISODate(date) || (valueDate && !isISODate(valueDate))) return setError(t('errors.dateInvalid'));
    if (!title.trim() || !concept.trim()) return setError(t('errors.required'));
    setBusy(true);
    setError(null);
    try {
      const id = await createManualLine(
        { date, valueDate, amountCents: direction === 'in' ? cents : -cents, concept, reference, title: title.trim(), description: description.trim() },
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
        <Field label={t('common.name')}>
          <input required value={title} maxLength={120} onChange={(e) => setTitle(e.target.value)} />
        </Field>
        <Field label={`${t('common.description')} (${t('common.optional')})`}>
          <textarea rows={2} value={description} maxLength={500} onChange={(e) => setDescription(e.target.value)} />
        </Field>
        <Field label={t('bank.concept')}>
          <input value={concept} maxLength={500} onChange={(e) => setConcept(e.target.value)} />
        </Field>
        <Field label={t('contacts.singular')}>
          <div className="row" style={{ gap: 8 }}>
            <select
              value={contactId}
              onChange={(e) => {
                const id = e.target.value;
                setContactId(id);
                const c = contacts.data.find((x) => x.id === id);
                if (c) {
                  if (!reference.trim()) setReference(c.name);
                  setManualIban(c.ibans[0]?.iban ?? '');
                } else {
                  setManualIban('');
                }
              }}
            >
              <option value="">—</option>
              {contacts.data.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            </select>
            <Button
              type="button"
              variant="outlined"
              small
              icon="add"
              onClick={() => {
                const params = new URLSearchParams();
                const prefillName = (concept.trim() || title.trim() || reference.trim()).slice(0, 120);
                if (prefillName) params.set('name', prefillName);
                const prefillNotes = description.trim().slice(0, 1000);
                if (prefillNotes) params.set('notes', prefillNotes);
                if (manualIban.trim()) params.set('iban', manualIban.trim());
                params.set('returnTo', `${location.pathname}${location.search}`);
                onClose();
                navigate(`/contacts?${params.toString()}`);
              }}
            >
              {t('contacts.new')}
            </Button>
          </div>
        </Field>
        <Field label={t('contacts.iban')}>
          <div className="row" style={{ gap: 8 }}>
            <input
              placeholder="ES00 0000 0000 0000 0000 0000"
              value={manualIban}
              disabled={Boolean(contactId)}
              onChange={(e) => setManualIban(e.target.value)}
            />
            {contactId && (
              <Button
                type="button"
                variant="outlined"
                small
                icon="edit"
                onClick={() => {
                  const returnTo = encodeURIComponent(`${location.pathname}${location.search}`);
                  onClose();
                  navigate(`/contacts?edit=${encodeURIComponent(contactId)}&returnTo=${returnTo}`);
                }}
              >
                {t('common.edit')}
              </Button>
            )}
          </div>
        </Field>
        <Field label={`${t('bank.reference')} (${t('common.optional')})`}>
          <input value={reference} maxLength={100} onChange={(e) => setReference(e.target.value)} />
        </Field>
        <ErrorText message={error} />
      </div>
    </M3Modal>
  );
}
