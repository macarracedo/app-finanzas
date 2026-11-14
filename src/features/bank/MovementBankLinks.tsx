import { useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ref, useBankTransactions } from '../../data';
import { useDocumentsById } from '../../lib/hooks';
import { useSession } from '../../session';
import { formatDate } from '../../lib/format';
import { Button, EmptyState, ErrorText, Field, M3Modal } from '../../ui';
import type { BankTransactionL1, LedgerMovementL2L3 } from '../../types';
import { ReconciliationChip } from '../ledger/chips';
import { bankRemaining, linkAllocations, movementRemaining, signMatches, unlinkAllocation } from './reconciliation';
import { useReconciliationErrorMessage } from './ReconciliationDrawer';

/** Inverse flow: from a Level 2/3 movement, see and manage its Level 1 links. */
export default function MovementBankLinks({ movement: m }: { movement: LedgerMovementL2L3 }) {
  const { t } = useTranslation();
  const { money, locale, perms } = useSession();
  const linked = useDocumentsById<BankTransactionL1>(ref.bank, m.linkedBankTransactionIds);
  const reconErrorMessage = useReconciliationErrorMessage();
  const [linking, setLinking] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function unlink(bankId: string) {
    setBusy(true);
    setError(null);
    try {
      await unlinkAllocation(bankId, m.id);
    } catch (e) {
      setError(reconErrorMessage(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <section>
      <div className="section-head" style={{ marginBottom: 4 }}>
        <h3>{t('movements.linkedBank')}</h3>
        {perms.canManageBank && movementRemaining(m) > 0 && (
          <Button variant="tonal" small icon="link" onClick={() => setLinking(true)}>
            {t('movements.linkBank')}
          </Button>
        )}
      </div>
      <p className="muted small" style={{ margin: '0 0 6px' }}>
        {t('movements.reconciledAmount', { amount: money.format(m.reconciledCents), total: money.format(m.amountCents) })}
      </p>
      {linked.data.length === 0 ? (
        <p className="muted small">{t('movements.noLinkedBank')}</p>
      ) : (
        <ul className="list">
          {linked.data.map((b) => (
            <li key={b.id}>
              <span className="grow">
                <div className="ellipsis">{b.bankConcept}</div>
                <div className="muted xsmall">
                  {formatDate(b.date, locale)} · {money.formatSigned(b.amountCents)}
                </div>
              </span>
              <span className="tabular strong">{money.format(b.allocations[m.id] ?? 0)}</span>
              {perms.canManageBank && (
                <Button variant="text" small disabled={busy} onClick={() => void unlink(b.id)}>
                  {t('movements.unlink')}
                </Button>
              )}
            </li>
          ))}
        </ul>
      )}
      <ErrorText message={error} />
      {linking && <LinkToBankModal movement={m} onClose={() => setLinking(false)} />}
    </section>
  );
}

function LinkToBankModal({ movement: m, onClose }: { movement: LedgerMovementL2L3; onClose: () => void }) {
  const { t } = useTranslation();
  const { money, locale } = useSession();
  const bank = useBankTransactions(true);
  const reconErrorMessage = useReconciliationErrorMessage();
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [amount, setAmount] = useState('');
  const [search, setSearch] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const left = movementRemaining(m);

  const q = search.trim().toLocaleLowerCase();
  const candidates = useMemo(
    () =>
      bank.data
        .filter((b) => signMatches(b, m) && bankRemaining(b) > 0)
        .filter((b) => !q || b.bankConcept.toLocaleLowerCase().includes(q) || b.bankReference.toLocaleLowerCase().includes(q))
        .sort(
          (x, y) =>
            Math.abs(bankRemaining(x) - left) - Math.abs(bankRemaining(y) - left) ||
            Math.abs(new Date(x.date).getTime() - new Date(m.date).getTime()) -
              Math.abs(new Date(y.date).getTime() - new Date(m.date).getTime()),
        )
        .slice(0, 50),
    [bank.data, m, q, left],
  );

  async function submit() {
    const cents = money.parse(amount);
    if (!selectedId || cents === null) return setError(t('errors.amountInvalid'));
    setBusy(true);
    setError(null);
    try {
      await linkAllocations(selectedId, [{ movementId: m.id, cents }]);
      onClose();
    } catch (e) {
      setError(reconErrorMessage(e));
      setBusy(false);
    }
  }

  return (
    <M3Modal
      open
      wide
      icon="link"
      title={t('bank.linkToBank')}
      onClose={onClose}
      footer={
        <>
          <Button variant="text" onClick={onClose} disabled={busy}>
            {t('common.cancel')}
          </Button>
          <Button variant="filled" onClick={() => void submit()} disabled={busy || !selectedId}>
            {t('bank.allocate')}
          </Button>
        </>
      }
    >
      <div className="form">
        <p className="muted small" style={{ margin: 0 }}>
          {t('bank.bankCandidatesHint')} {t('bank.movementRemaining', { amount: money.format(left) })}
        </p>
        <input type="search" value={search} placeholder={t('bank.search')} onChange={(e) => setSearch(e.target.value)} />
        {candidates.length === 0 ? (
          <EmptyState title={t('bank.noBankCandidates')} icon="search_off" />
        ) : (
          <ul className="list">
            {candidates.map((b) => (
              <li key={b.id}>
                <input
                  type="radio"
                  name="bank-line"
                  checked={selectedId === b.id}
                  onChange={() => {
                    setSelectedId(b.id);
                    setAmount(money.toInput(Math.min(left, bankRemaining(b))));
                  }}
                  aria-label={b.bankConcept}
                />
                <span className="grow">
                  <div className="ellipsis">{b.bankConcept}</div>
                  <div className="muted xsmall">
                    {formatDate(b.date, locale)} · {t('bank.remaining')}: {money.format(bankRemaining(b))}
                  </div>
                </span>
                <ReconciliationChip status={b.reconciliationStatus} />
                <span className={`tabular ${b.amountCents > 0 ? 'pos' : 'neg'}`}>{money.formatSigned(b.amountCents)}</span>
              </li>
            ))}
          </ul>
        )}
        {selectedId && (
          <Field label={t('bank.allocate')}>
            <input inputMode="decimal" className="tabular" value={amount} onChange={(e) => setAmount(e.target.value)} />
          </Field>
        )}
        <ErrorText message={error} />
      </div>
    </M3Modal>
  );
}
