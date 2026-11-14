import { useMemo, useState, type FormEvent } from 'react';
import { Link, useParams } from 'react-router-dom';
import { Timestamp, addDoc, collection, doc, orderBy, query, serverTimestamp, where } from 'firebase/firestore';
import { db } from '../firebase';
import { useAuth } from '../AuthContext';
import { useCollection, useDocument } from '../hooks';
import {
  DEFAULT_CATEGORIES,
  ErrorBox,
  Loading,
  StatusBadge,
  TotalsRow,
  TransactionForm,
  TransactionTable,
} from '../components';
import { dateInputToDate, formatDate, toDateInput, totals } from '../money';
import type { Campaign, Community, Tx } from '../types';

export default function CommunityDetail() {
  const { id = '' } = useParams();
  const { canWrite, user } = useAuth();
  const community = useDocument<Community>(() => doc(db, 'communities', id), [id]);
  const txs = useCollection<Tx>(
    () => query(collection(db, 'transactions'), where('communityId', '==', id), orderBy('date', 'desc')),
    [id],
  );
  const campaigns = useCollection<Campaign>(
    () => query(collection(db, 'campaigns'), where('communityId', '==', id), orderBy('startDate', 'desc')),
    [id],
  );

  const [filter, setFilter] = useState<string>('all'); // 'all' | 'none' | campaignId
  const [form, setForm] = useState<{ editing: Tx | null } | null>(null);

  // new campaign form
  const [showCampaign, setShowCampaign] = useState(false);
  const [cName, setCName] = useState('');
  const [cDesc, setCDesc] = useState('');
  const [cStart, setCStart] = useState(toDateInput(undefined));
  const [cEnd, setCEnd] = useState(toDateInput(undefined));
  const [cBusy, setCBusy] = useState(false);
  const [cError, setCError] = useState<string | null>(null);

  const categories = useMemo(
    () => Array.from(new Set([...DEFAULT_CATEGORIES, ...txs.data.map((t) => t.category)])).sort(),
    [txs.data],
  );

  if (community.loading || txs.loading || campaigns.loading) return <Loading />;
  if (!community.data) return <ErrorBox message={community.error ?? 'La comunidad no existe.'} />;

  const writable = canWrite(id);
  const campaignNames = Object.fromEntries(campaigns.data.map((c) => [c.id, c.name]));
  const visible = txs.data.filter((t) =>
    filter === 'all' ? true : filter === 'none' ? t.campaignId === null : t.campaignId === filter,
  );

  async function createCampaign(e: FormEvent) {
    e.preventDefault();
    if (!user) return;
    setCBusy(true);
    setCError(null);
    try {
      await addDoc(collection(db, 'campaigns'), {
        communityId: id,
        name: cName.trim(),
        description: cDesc.trim(),
        startDate: Timestamp.fromDate(dateInputToDate(cStart)),
        endDate: Timestamp.fromDate(dateInputToDate(cEnd)),
        status: 'draft',
        createdAt: serverTimestamp(),
        createdBy: user.uid,
        updatedAt: serverTimestamp(),
      });
      setCName('');
      setCDesc('');
      setShowCampaign(false);
    } catch (err) {
      setCError(err instanceof Error ? err.message : 'No se pudo crear la campaña.');
    } finally {
      setCBusy(false);
    }
  }

  return (
    <>
      <p className="small">
        <Link to="/comunidades">← Comunidades</Link>
      </p>
      <h1>
        {community.data.name} {!community.data.active && <span className="badge badge-closed">Inactiva</span>}
      </h1>
      {community.data.description && <p className="muted">{community.data.description}</p>}
      <ErrorBox message={txs.error ?? campaigns.error} />

      <TotalsRow t={totals(txs.data)} />

      <section>
        <div className="section-head">
          <h2>Campañas presupuestarias</h2>
          {writable && !showCampaign && (
            <button onClick={() => setShowCampaign(true)}>Nueva campaña</button>
          )}
        </div>
        {showCampaign && (
          <form className="card form" onSubmit={createCampaign}>
            <h3>Nueva campaña</h3>
            <label>
              Nombre
              <input value={cName} onChange={(e) => setCName(e.target.value)} maxLength={100} placeholder="DevFest 2026" required />
            </label>
            <label>
              Descripción
              <input value={cDesc} onChange={(e) => setCDesc(e.target.value)} maxLength={1000} />
            </label>
            <div className="grid">
              <label>
                Inicio
                <input type="date" value={cStart} onChange={(e) => setCStart(e.target.value)} required />
              </label>
              <label>
                Fin
                <input type="date" value={cEnd} min={cStart} onChange={(e) => setCEnd(e.target.value)} required />
              </label>
            </div>
            <ErrorBox message={cError} />
            <div className="row">
              <button className="primary" disabled={cBusy}>
                Crear campaña
              </button>
              <button type="button" onClick={() => setShowCampaign(false)}>
                Cancelar
              </button>
            </div>
          </form>
        )}
        {campaigns.data.length === 0 ? (
          <p className="muted">Esta comunidad no tiene campañas.</p>
        ) : (
          <ul className="list">
            {campaigns.data.map((c) => (
              <li key={c.id}>
                <Link to={`/campanas/${c.id}`}>{c.name}</Link> <StatusBadge status={c.status} />{' '}
                <span className="muted">
                  · {formatDate(c.startDate)} – {formatDate(c.endDate)}
                </span>
              </li>
            ))}
          </ul>
        )}
      </section>

      <section>
        <div className="section-head">
          <h2>Movimientos</h2>
          <div className="row">
            <select value={filter} onChange={(e) => setFilter(e.target.value)} aria-label="Filtrar movimientos">
              <option value="all">Todos</option>
              <option value="none">Sin campaña</option>
              {campaigns.data.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            </select>
            {writable && !form && <button onClick={() => setForm({ editing: null })}>Nuevo movimiento</button>}
          </div>
        </div>
        {form && (
          <TransactionForm
            key={form.editing?.id ?? 'new'}
            communityId={id}
            campaignId={form.editing ? form.editing.campaignId : filter !== 'all' && filter !== 'none' ? filter : null}
            categories={categories}
            editing={form.editing}
            onClose={() => setForm(null)}
          />
        )}
        <TransactionTable
          txs={visible}
          canWrite={canWrite}
          onEdit={(t) => setForm({ editing: t })}
          campaignNames={campaignNames}
        />
      </section>
    </>
  );
}
