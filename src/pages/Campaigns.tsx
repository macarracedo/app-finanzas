import { Link } from 'react-router-dom';
import { collection, orderBy, query } from 'firebase/firestore';
import { db } from '../firebase';
import { useCollection } from '../hooks';
import { ErrorBox, Loading, StatusBadge } from '../components';
import { formatDate } from '../money';
import type { Campaign, Community } from '../types';

export default function Campaigns() {
  const campaigns = useCollection<Campaign>(() => query(collection(db, 'campaigns'), orderBy('startDate', 'desc')), []);
  const communities = useCollection<Community>(() => query(collection(db, 'communities'), orderBy('name')), []);

  if (campaigns.loading || communities.loading) return <Loading />;

  const names = Object.fromEntries(communities.data.map((c) => [c.id, c.name]));

  return (
    <>
      <h1>Campañas presupuestarias</h1>
      <p className="muted">
        Cada campaña (un DevFest, un taller…) se presupuesta y se evalúa de forma aislada. Para crear una, entra en la
        comunidad correspondiente.
      </p>
      <ErrorBox message={campaigns.error ?? communities.error} />
      {campaigns.data.length === 0 ? (
        <p className="muted">Todavía no hay campañas.</p>
      ) : (
        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                <th>Campaña</th>
                <th>Comunidad</th>
                <th>Estado</th>
                <th>Fechas</th>
              </tr>
            </thead>
            <tbody>
              {campaigns.data.map((c) => (
                <tr key={c.id}>
                  <td>
                    <Link to={`/campanas/${c.id}`}>{c.name}</Link>
                  </td>
                  <td>
                    <Link to={`/comunidades/${c.communityId}`}>{names[c.communityId] ?? '—'}</Link>
                  </td>
                  <td>
                    <StatusBadge status={c.status} />
                  </td>
                  <td>
                    {formatDate(c.startDate)} – {formatDate(c.endDate)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </>
  );
}
