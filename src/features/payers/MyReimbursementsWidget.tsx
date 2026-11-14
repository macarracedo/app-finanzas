import { Link } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { useSession } from '../../session';
import { formatDate } from '../../lib/format';
import { Icon, M3Card } from '../../ui';
import type { LedgerMovementL2L3 } from '../../types';
import { ReimbursementChip } from '../ledger/chips';

/** Actionable alerts for money the current user advanced. */
export default function MyReimbursementsWidget({
  movements,
  onOpen,
}: {
  movements: LedgerMovementL2L3[];
  onOpen: (m: LedgerMovementL2L3) => void;
}) {
  const { t } = useTranslation();
  const { perms, money, locale } = useSession();
  const mine = movements.filter((m) => m.payerType === 'user' && m.payerId === perms.uid);
  const needReceipt = mine.filter((m) => m.reimbursementStatus === 'pending_receipt');
  const awaiting = mine.filter((m) => m.reimbursementStatus === 'pending_review' || m.reimbursementStatus === 'approved');
  if (needReceipt.length === 0 && awaiting.length === 0) return null;
  const sum = (list: LedgerMovementL2L3[]) => list.reduce((s, m) => s + m.amountCents, 0);

  const block = (title: string, icon: string, list: LedgerMovementL2L3[], tone: 'warning' | 'primary') =>
    list.length > 0 && (
      <M3Card
        compact
        title={
          <span className="row" style={{ gap: 8 }}>
            <Icon name={icon} className={tone === 'warning' ? '' : ''} />
            {title}
          </span>
        }
        actions={<span className="ui strong tabular">{money.format(sum(list))}</span>}
      >
        <ul className="list">
          {list.slice(0, 5).map((m) => (
            <li key={m.id} style={{ cursor: 'pointer' }} onClick={() => onOpen(m)}>
              <span className="grow">
                <div className="ellipsis">{m.description}</div>
                <div className="muted xsmall">{formatDate(m.date, locale)}</div>
              </span>
              <ReimbursementChip status={m.reimbursementStatus} />
              <span className="tabular">{money.format(m.amountCents)}</span>
            </li>
          ))}
        </ul>
        {list.length > 5 && (
          <Link to="/me" className="small">
            {t('payers.seeAll', { count: list.length })}
          </Link>
        )}
      </M3Card>
    );

  return (
    <section className="section">
      <div className="grid-2">
        {block(t('payers.widgetReceipts'), 'receipt_long', needReceipt, 'warning')}
        {block(t('payers.widgetPending'), 'savings', awaiting, 'primary')}
      </div>
    </section>
  );
}
