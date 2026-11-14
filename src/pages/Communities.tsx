import { useState, type FormEvent } from 'react';
import { Link } from 'react-router-dom';
import { addDoc, collection, doc, orderBy, query, serverTimestamp, updateDoc } from 'firebase/firestore';
import { db } from '../firebase';
import { useAuth } from '../AuthContext';
import { useCollection } from '../hooks';
import { ErrorBox, Loading } from '../components';
import { formatEUR, totals } from '../money';
import type { Community, Tx } from '../types';

export default function Communities() {
  const { isAdmin, user } = useAuth();
  const communities = useCollection<Community>(() => query(collection(db, 'communities'), orderBy('name')), []);
  const txs = useCollection<Tx>(() => query(collection(db, 'transactions')), []);
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function create(e: FormEvent) {
    e.preventDefault();
    if (!user) return;
    setBusy(true);
    setError(null);
    try {
      await addDoc(collection(db, 'communities'), {
        name: name.trim(),
        description: description.trim(),
        active: true,
        createdAt: serverTimestamp(),
        createdBy: user.uid,
      });
      setName('');
      setDescription('');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'No se pudo crear la comunidad.');
    } finally {
      setBusy(false);
    }
  }

  async function toggle(c: Community) {
    setError(null);
    try {
      await updateDoc(doc(db, 'communities', c.id), { active: !c.active });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'No se pudo actualizar.');
    }
  }

  if (communities.loading || txs.loading) return <Loading />;

  return (
    <>
      <h1>Comunidades</h1>
      <p className="muted">
        Cada comunidad es una capa de abstracción sobre la cuenta bancaria de la asociación: sus movimientos y
        campañas se contabilizan por separado.
      </p>
      <ErrorBox message={communities.error ?? txs.error ?? error} />

      <div className="cards">
        {communities.data.map((c) => {
          const t = totals(txs.data.filter((x) => x.communityId === c.id));
          return (
            <div key={c.id} className="card community-card">
              <Link to={`/comunidades/${c.id}`}>
                <h3>
                  {c.name} {!c.active && <span className="badge badge-closed">Inactiva</span>}
                </h3>
              </Link>
              <p className="muted small">{c.description || 'Sin descripción'}</p>
              <div className={`big ${t.balance < 0 ? 'neg' : 'pos'}`}>{formatEUR(t.balance)}</div>
              {isAdmin && (
                <button className="link" onClick={() => void toggle(c)}>
                  {c.active ? 'Desactivar' : 'Reactivar'}
                </button>
              )}
            </div>
          );
        })}
      </div>

      {isAdmin && (
        <form className="card form" onSubmit={create}>
          <h3>Nueva comunidad</h3>
          <label>
            Nombre
            <input value={name} onChange={(e) => setName(e.target.value)} maxLength={80} placeholder="GDG Ourense" required />
          </label>
          <label>
            Descripción
            <input value={description} onChange={(e) => setDescription(e.target.value)} maxLength={500} />
          </label>
          <button className="primary" disabled={busy}>
            Crear comunidad
          </button>
        </form>
      )}
    </>
  );
}
