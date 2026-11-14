import { Link } from 'react-router-dom';
import { collection, orderBy, query } from 'firebase/firestore';
import { db } from '../firebase';
import { useCollection } from '../hooks';
import { ErrorBox, Loading, StatusBadge, TotalsRow } from '../components';
import { TransactionTable } from '../components';
import { formatEUR, totals } from '../money';
import type { Campaign, Community, Tx } from '../types';

export default function Dashboard() {
  const communities = useCollection<Community>(() => query(collection(db, 'communities'), orderBy('name')), []);
  const txs = useCollection<Tx>(() => query(collection(db, 'transactions'), orderBy('date', 'desc')), []);
  const campaigns = useCollection<Campaign>(() => query(collection(db, 'campaigns'), orderBy('startDate', 'desc')), []);

  if (communities.loading || txs.loading || campaigns.loading) return <Loading />;
  const error = communities.error ?? txs.error ?? campaigns.error;

  const communityNames = Object.fromEntries(communities.data.map((c) => [c.id, c.name]));
  const campaignNames = Object.fromEntries(campaigns.data.map((c) => [c.id, c.name]));
  const active = campaigns.data.filter((c) => c.status === 'active');

  return (
    <>
      <h1>Panel</h1>
      <ErrorBox message={error} />

      <section>
        <h2>Cuenta de la asociación</h2>
        <p className="muted small">Suma de todos los movimientos de todas las comunidades.</p>
        <TotalsRow t={totals(txs.data)} />
      </section>

      <section>
        <h2>Por comunidad</h2>
        {communities.data.length === 0 ? (
          <p className="muted">Aún no hay comunidades.</p>
        ) : (
          <div className="cards">
            {communities.data.map((c) => {
              const t = totals(txs.data.filter((x) => x.communityId === c.id));
              return (
                <Link key={c.id} to={`/comunidades/${c.id}`} className="card community-card">
                  <h3>
                    {c.name} {!c.active && <span className="badge badge-closed">Inactiva</span>}
                  </h3>
                  <div className={`big ${t.balance < 0 ? 'neg' : 'pos'}`}>{formatEUR(t.balance)}</div>
                  <div className="muted small">
                    {formatEUR(t.income)} ingresos · {formatEUR(t.expense)} gastos
                  </div>
                </Link>
              );
            })}
          </div>
        )}
      </section>

      <section>
        <h2>Campañas activas</h2>
        {active.length === 0 ? (
          <p className="muted">No hay campañas activas.</p>
        ) : (
          <ul className="list">
            {active.map((c) => (
              <li key={c.id}>
                <Link to={`/campanas/${c.id}`}>{c.name}</Link> <StatusBadge status={c.status} />{' '}
                <span className="muted">· {communityNames[c.communityId]}</span>
              </li>
            ))}
          </ul>
        )}
      </section>

      <section>
        <h2>Últimos movimientos</h2>
        <TransactionTable
          txs={txs.data.slice(0, 10)}
          canWrite={() => false}
          onEdit={() => undefined}
          communityNames={communityNames}
          campaignNames={campaignNames}
        />
      </section>
    </>
  );
}
