import { useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useAccessibleCampaigns, useAccessibleMovements } from '../../data';
import { useErrorMessage, useSession } from '../../session';
import { formatDate } from '../../lib/format';
import { Alert, Button, EmptyState, ErrorText, Progress, SideDrawer, Stat } from '../../ui';
import type { BankTransactionL1, LedgerMovementL2L3 } from '../../types';
import { ReconciliationChip, ReimbursementChip } from '../ledger/chips';
import {
  ReconciliationError,
  bankRemaining,
  linkAllocations,
  movementRemaining,
  signMatches,
  unlinkAllocation,
} from './reconciliation';
import { deleteBankLine } from './service';

export function useReconciliationErrorMessage() {
  const { t } = useTranslation();
  const errorMessage = useErrorMessage();
  return (e: unknown) => (e instanceof ReconciliationError ? t(`bank.errors.${e.reason}`) : errorMessage(e));
}

/** Level 1 line -> link one or many Level 2/3 movements (1:N / N:M). */
export default function ReconciliationDrawer({ bankTx, onClose }: { bankTx: BankTransactionL1 | null; onClose: () => void }) {
  if (!bankTx) return null;
  return <Drawer key={bankTx.id} bankTx={bankTx} onClose={onClose} />;
}

function Drawer({ bankTx: b, onClose }: { bankTx: BankTransactionL1; onClose: () => void }) {
  const { t } = useTranslation();
  const { money, locale, perms } = useSession();
  const movements = useAccessibleMovements();
  const campaigns = useAccessibleCampaigns();
  const reconErrorMessage = useReconciliationErrorMessage();
  const [selection, setSelection] = useState<Record<string, string>>({});
  const [search, setSearch] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const byId = useMemo(() => new Map(movements.data.map((m) => [m.id, m])), [movements.data]);
  const campaignName = useMemo(() => new Map(campaigns.data.map((c) => [c.id, c.name])), [campaigns.data]);
  const remaining = bankRemaining(b);
  const linked = Object.entries(b.allocations);
  const canManage = perms.canReconcile;

  const q = search.trim().toLocaleLowerCase();
  const candidates = useMemo(() => {
    const dateDiff = (m: LedgerMovementL2L3) => Math.abs(new Date(m.date).getTime() - new Date(b.date).getTime());
    return movements.data
      .filter((m) => signMatches(b, m) && movementRemaining(m) > 0)
      .filter((m) => !q || m.description.toLocaleLowerCase().includes(q) || m.category.toLocaleLowerCase().includes(q))
      .sort(
        (x, y) =>
          Math.abs(movementRemaining(x) - remaining) - Math.abs(movementRemaining(y) - remaining) || dateDiff(x) - dateDiff(y),
      )
      .slice(0, 50);
  }, [movements.data, b, q, remaining]);

  const selected = Object.entries(selection)
    .map(([id, input]) => ({ id, cents: money.parse(input) }))
    .filter((s) => byId.has(s.id));
  const selectedTotal = selected.reduce((s, x) => s + (x.cents ?? 0), 0);
  const invalid = selected.some((s) => s.cents === null || s.cents > movementRemaining(byId.get(s.id)!));
  const over = selectedTotal > remaining;

  const toggle = (m: LedgerMovementL2L3) => {
    const next = { ...selection };
    if (next[m.id] !== undefined) delete next[m.id];
    else {
      const left = remaining - selectedTotal;
      next[m.id] = money.toInput(Math.max(0, Math.min(movementRemaining(m), left > 0 ? left : movementRemaining(m))));
    }
    setSelection(next);
  };

  async function run(action: () => Promise<void>) {
    setBusy(true);
    setError(null);
    try {
      await action();
    } catch (e) {
      setError(reconErrorMessage(e));
    } finally {
      setBusy(false);
    }
  }

  const describe = (m: LedgerMovementL2L3 | undefined) =>
    m ? `${formatDate(m.date, locale)} · ${m.campaignId ? campaignName.get(m.campaignId) ?? '' : t('movements.level2')}` : '';

  return (
    <SideDrawer
      open
      wide
      title={t('bank.reconcileTitle')}
      onClose={onClose}
      footer={
        canManage && (
          <>
            {linked.length === 0 && perms.canEditBank && (
              <Button
                variant="text"
                danger
                icon="delete"
                disabled={busy}
                onClick={() =>
                  window.confirm(t('common.deleteConfirm', { name: b.bankConcept })) &&
                  void run(async () => {
                    await deleteBankLine(b.id);
                    onClose();
                  })
                }
              >
                {t('bank.deleteLine')}
              </Button>
            )}
            <Button
              variant="filled"
              icon="link"
              disabled={busy || selected.length === 0 || invalid || over}
              onClick={() =>
                void run(async () => {
                  await linkAllocations(
                    b.id,
                    selected.map((s) => ({ movementId: s.id, cents: s.cents! })),
                  );
                  setSelection({});
                })
              }
            >
              {t('bank.linkSelected', { count: selected.length })}
            </Button>
          </>
        )
      }
    >
      <div className="stack">
        <div>
          <div className={`stat-value ${b.amountCents > 0 ? 'pos' : 'neg'}`}>{money.formatSigned(b.amountCents)}</div>
          <div className="ui" style={{ marginTop: 4 }}>
            {b.bankConcept}
          </div>
          <div className="row muted small" style={{ marginTop: 6 }}>
            {formatDate(b.date, locale)}
            {b.valueDate && ` · ${t('bank.valueDate')}: ${formatDate(b.valueDate, locale)}`}
            {b.bankReference && ` · ${b.bankReference}`}
            <ReconciliationChip status={b.reconciliationStatus} />
          </div>
        </div>
        <div className="grid-2">
          <Stat label={t('bank.allocated')} value={money.format(b.reconciledCents)} icon="link" />
          <Stat label={t('bank.remaining')} value={money.format(remaining)} icon="pending" tone={remaining > 0 ? undefined : 'pos'} />
        </div>
        <Progress value={b.reconciledCents} max={Math.abs(b.amountCents)} />

        <section>
          <h3 style={{ margin: '8px 0' }}>{t('bank.linkedMovements')}</h3>
          {linked.length === 0 ? (
            <p className="muted small">{t('bank.noLinks')}</p>
          ) : (
            <ul className="list">
              {linked.map(([movementId, cents]) => {
                const m = byId.get(movementId);
                return (
                  <li key={movementId}>
                    <span className="grow">
                      <div className="ellipsis">{m?.description ?? movementId}</div>
                      <div className="muted xsmall">{describe(m)}</div>
                    </span>
                    {m && m.reimbursementStatus !== 'not_applicable' && <ReimbursementChip status={m.reimbursementStatus} />}
                    <span className="tabular strong">{money.format(cents)}</span>
                    {canManage && (
                      <Button variant="text" small disabled={busy} onClick={() => void run(() => unlinkAllocation(b.id, movementId))}>
                        {t('bank.unlink')}
                      </Button>
                    )}
                  </li>
                );
              })}
            </ul>
          )}
        </section>

        {canManage && remaining > 0 && (
          <section>
            <h3 style={{ margin: '8px 0 2px' }}>{t('bank.candidates')}</h3>
            <p className="muted small" style={{ margin: '0 0 8px' }}>
              {t('bank.candidatesHint')}
            </p>
            <input
              type="search"
              value={search}
              placeholder={t('bank.searchCandidates')}
              onChange={(e) => setSearch(e.target.value)}
            />
            {candidates.length === 0 ? (
              <EmptyState title={t('bank.noCandidates')} icon="search_off" />
            ) : (
              <ul className="list">
                {candidates.map((m) => {
                  const isSel = selection[m.id] !== undefined;
                  return (
                    <li key={m.id}>
                      <input type="checkbox" checked={isSel} onChange={() => toggle(m)} aria-label={m.description} />
                      <span className="grow">
                        <div className="ellipsis">{m.description}</div>
                        <div className="muted xsmall">
                          {describe(m)} · {t('bank.movementRemaining', { amount: money.format(movementRemaining(m)) })}
                        </div>
                      </span>
                      {isSel ? (
                        <input
                          inputMode="decimal"
                          className="tabular"
                          style={{ width: 110, height: 36 }}
                          value={selection[m.id]}
                          onChange={(e) => setSelection({ ...selection, [m.id]: e.target.value })}
                          aria-label={t('bank.allocate')}
                        />
                      ) : (
                        <span className="tabular">{money.format(m.amountCents)}</span>
                      )}
                    </li>
                  );
                })}
              </ul>
            )}
            {selected.length > 0 && (
              <div style={{ marginTop: 12 }}>
                <Alert tone={over || invalid ? 'error' : 'info'}>
                  {t('bank.selectedTotal', { amount: money.format(selectedTotal) })} ·{' '}
                  {t('bank.remainingAfter', { amount: money.format(remaining - selectedTotal) })}
                  {over && ` · ${t('bank.overAllocated')}`}
                </Alert>
              </div>
            )}
          </section>
        )}
        {remaining === 0 && <Alert tone="success">{t('bank.fullyReconciled')}</Alert>}
        <ErrorText message={error} />
      </div>
    </SideDrawer>
  );
}
