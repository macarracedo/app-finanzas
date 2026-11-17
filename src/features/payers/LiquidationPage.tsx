import { useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ref, useAccessibleCampaigns, useAccessibleMovements, useBankTransactions, useDirectory, useExternalPayers } from '../../data';
import { useDocument } from '../../lib/hooks';
import { useSession } from '../../session';
import { formatDate, formatIban, todayISO } from '../../lib/format';
import { Alert, Avatar, Button, EmptyState, ErrorText, Loading, M3Card, M3Modal, Segmented, StatusChip } from '../../ui';
import type { BankStatus, FinancialProfile, LedgerMovementL2L3 } from '../../types';
import { BankStatusChip, ReconciliationChip } from '../ledger/chips';
import { bankRemaining, linkAllocations, movementRemaining } from '../bank/reconciliation';
import { useReconciliationErrorMessage } from '../bank/ReconciliationDrawer';
import { DuplicateBankLineError, createManualLine } from '../bank/service';

interface Group {
  key: string;
  payerType: 'user' | 'external_person';
  payerId: string;
  name: string;
  photoURL: string;
  bankStatus: BankStatus;
  iban: string;
  movements: LedgerMovementL2L3[];
}

/** Settlement tool: approved advances grouped by payer, paid with one bank transfer. */
export default function LiquidationPage() {
  const { t } = useTranslation();
  const { money } = useSession();
  const movements = useAccessibleMovements();
  const directory = useDirectory();
  const externals = useExternalPayers(true);
  const [settling, setSettling] = useState<{ group: Group; ids: string[] } | null>(null);

  const groups = useMemo<Group[]>(() => {
    const m = new Map<string, Group>();
    const extById = new Map(externals.data.map((x) => [x.id, x]));
    for (const x of movements.data) {
      if (x.reimbursementStatus !== 'approved' || !x.payerId || x.payerType === 'association_direct') continue;
      const key = `${x.payerType}:${x.payerId}`;
      let g = m.get(key);
      if (!g) {
        const d = x.payerType === 'user' ? directory.byId.get(x.payerId) : undefined;
        const e = x.payerType === 'external_person' ? extById.get(x.payerId) : undefined;
        g = {
          key,
          payerType: x.payerType,
          payerId: x.payerId,
          name: d?.displayName ?? e?.name ?? '?',
          photoURL: d?.photoURL ?? '',
          bankStatus: d?.bankStatus ?? e?.bankStatus ?? 'missing',
          iban: e?.iban ?? '',
          movements: [],
        };
        m.set(key, g);
      }
      g.movements.push(x);
    }
    return Array.from(m.values()).sort((a, b) => a.name.localeCompare(b.name));
  }, [movements.data, directory.byId, externals.data]);

  if (movements.loading || directory.loading) return <Loading />;

  const total = groups.reduce((s, g) => s + g.movements.reduce((a, m) => a + movementRemaining(m), 0), 0);

  return (
    <div className="page">
      <div className="page-header">
        <div>
          <h1>{t('liquidation.title')}</h1>
          <div className="subtitle">{t('liquidation.subtitle')}</div>
        </div>
        <StatusChip tone="warning" icon="payments">
          {t('liquidation.totalPending', { amount: money.format(total) })}
        </StatusChip>
      </div>
      <ErrorText message={movements.error} />
      {groups.length === 0 ? (
        <M3Card>
          <EmptyState title={t('liquidation.emptyTitle')} text={t('liquidation.emptyText')} icon="task_alt" />
        </M3Card>
      ) : (
        <div className="stack">
          {groups.map((g) => (
            <PayerGroup key={g.key} group={g} onSettle={(ids) => setSettling({ group: g, ids })} />
          ))}
        </div>
      )}
      {settling && <SettleModal group={settling.group} ids={settling.ids} onClose={() => setSettling(null)} />}
    </div>
  );
}

function PayerGroup({ group: g, onSettle }: { group: Group; onSettle: (ids: string[]) => void }) {
  const { t } = useTranslation();
  const { money, locale, settings } = useSession();
  const campaigns = useAccessibleCampaigns();
  const fp = useDocument<FinancialProfile>(
    () => (g.payerType === 'user' ? ref.financialProfile(g.payerId) : null),
    [g.payerType, g.payerId],
  );
  const [selected, setSelected] = useState<Set<string>>(() => new Set(g.movements.map((m) => m.id)));
  const campaignName = new Map(campaigns.data.map((c) => [c.id, c.name]));
  const iban = g.payerType === 'user' ? fp.data?.iban ?? '' : g.iban;
  const blocked = !!settings?.complianceRules.requireBankCertificate && g.bankStatus !== 'verified';
  const sum = g.movements.filter((m) => selected.has(m.id)).reduce((s, m) => s + movementRemaining(m), 0);

  return (
    <M3Card
      title={
        <span className="row" style={{ gap: 10 }}>
          <Avatar name={g.name} photoURL={g.photoURL} size="sm" />
          {g.name}
          <BankStatusChip status={g.bankStatus} />
        </span>
      }
      actions={
        <Button variant="filled" icon="payments" disabled={blocked || selected.size === 0} onClick={() => onSettle([...selected])}>
          {t('liquidation.settle', { amount: money.format(sum) })}
        </Button>
      }
    >
      <div className="muted small tabular" style={{ marginBottom: 8 }}>
        IBAN: {iban ? formatIban(iban) : t('liquidation.noIban')}
      </div>
      {blocked && (
        <div style={{ marginBottom: 8 }}>
          <Alert tone="warning">{t('liquidation.blockedCertificate')}</Alert>
        </div>
      )}
      <ul className="list">
        {g.movements.map((m) => (
          <li key={m.id}>
            <input
              type="checkbox"
              checked={selected.has(m.id)}
              aria-label={m.description}
              onChange={(e) => {
                const next = new Set(selected);
                if (e.target.checked) next.add(m.id);
                else next.delete(m.id);
                setSelected(next);
              }}
            />
            <span className="grow">
              <div className="ellipsis">{m.description}</div>
              <div className="muted xsmall">
                {formatDate(m.date, locale)}
                {m.campaignId && ` · ${campaignName.get(m.campaignId) ?? ''}`}
              </div>
            </span>
            <span className="tabular">{money.format(movementRemaining(m))}</span>
          </li>
        ))}
      </ul>
    </M3Card>
  );
}

function SettleModal({ group: g, ids, onClose }: { group: Group; ids: string[]; onClose: () => void }) {
  const { t } = useTranslation();
  const { money, locale, perms } = useSession();
  const bank = useBankTransactions(true);
  const reconErrorMessage = useReconciliationErrorMessage();
  const [mode, setMode] = useState<'existing' | 'new'>('existing');
  const [bankId, setBankId] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const chosen = g.movements.filter((m) => ids.includes(m.id));
  const total = chosen.reduce((s, m) => s + movementRemaining(m), 0);
  const candidates = bank.data
    .filter((b) => b.amountCents < 0 && bankRemaining(b) >= total)
    .sort((a, b) => Math.abs(bankRemaining(a) - total) - Math.abs(bankRemaining(b) - total))
    .slice(0, 30);

  async function settle() {
    setBusy(true);
    setError(null);
    try {
      let target = bankId;
      if (mode === 'new') {
        target = await createManualLine(
          {
            date: todayISO(),
            valueDate: '',
            amountCents: -total,
            concept: t('liquidation.transferConcept', { name: g.name }),
            reference: '',
          },
          perms.uid,
        );
      }
      if (!target) return;
      // Atomic: links every expense to the payout line and marks them reimbursed.
      await linkAllocations(
        target,
        chosen.map((m) => ({ movementId: m.id, cents: movementRemaining(m) })),
        { markReimbursed: true },
      );
      onClose();
    } catch (e) {
      setError(e instanceof DuplicateBankLineError ? t('bank.duplicate') : reconErrorMessage(e));
      setBusy(false);
    }
  }

  return (
    <M3Modal
      open
      wide
      icon="payments"
      title={t('liquidation.settleTitle', { name: g.name })}
      onClose={onClose}
      footer={
        <>
          <Button variant="text" onClick={onClose} disabled={busy}>
            {t('common.cancel')}
          </Button>
          <Button variant="filled" icon="done_all" disabled={busy || (mode === 'existing' && !bankId)} onClick={() => void settle()}>
            {t('liquidation.confirm', { amount: money.format(total) })}
          </Button>
        </>
      }
    >
      <div className="form">
        <p className="muted" style={{ margin: 0 }}>
          {t('liquidation.settleText', { count: chosen.length, amount: money.format(total) })}
        </p>
        {perms.canEditBank && (
          <Segmented
            value={mode}
            onChange={setMode}
            options={[
              { value: 'existing', label: t('liquidation.existingTransfer'), icon: 'account_balance' },
              { value: 'new', label: t('liquidation.newTransfer'), icon: 'add' },
            ]}
          />
        )}
        {mode === 'existing' ? (
          candidates.length === 0 ? (
            <EmptyState title={t('liquidation.noTransfers')} text={t('liquidation.noTransfersText')} icon="search_off" />
          ) : (
            <ul className="list">
              {candidates.map((b) => (
                <li key={b.id}>
                  <input type="radio" name="payout" checked={bankId === b.id} onChange={() => setBankId(b.id)} aria-label={b.bankConcept} />
                  <span className="grow">
                    <div className="ellipsis">{b.bankConcept}</div>
                    <div className="muted xsmall">
                      {formatDate(b.date, locale)} · {t('bank.remaining')}: {money.format(bankRemaining(b))}
                    </div>
                  </span>
                  <ReconciliationChip status={b.reconciliationStatus} />
                  <span className="tabular neg">{money.formatSigned(b.amountCents)}</span>
                </li>
              ))}
            </ul>
          )
        ) : (
          <Alert tone="info">{t('liquidation.newTransferText', { amount: money.format(total) })}</Alert>
        )}
        <ErrorText message={error} />
      </div>
    </M3Modal>
  );
}
