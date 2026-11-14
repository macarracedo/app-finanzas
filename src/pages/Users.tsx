import { useState } from 'react';
import { collection, doc, orderBy, query, updateDoc } from 'firebase/firestore';
import { db } from '../firebase';
import { useAuth } from '../AuthContext';
import { useCollection } from '../hooks';
import { ErrorBox, Loading } from '../components';
import { ROLE_LABELS, type Community, type Role, type UserProfile } from '../types';

function UserRow({ u, communities, isSelf }: { u: UserProfile; communities: Community[]; isSelf: boolean }) {
  const [role, setRole] = useState<Role>(u.role);
  const [ids, setIds] = useState<string[]>(u.communityIds);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const dirty = role !== u.role || ids.length !== u.communityIds.length || ids.some((i) => !u.communityIds.includes(i));

  async function save() {
    setBusy(true);
    setError(null);
    try {
      await updateDoc(doc(db, 'users', u.id), { role, communityIds: ids });
    } catch (e) {
      setError(e instanceof Error ? e.message : 'No se pudo guardar.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <tr>
      <td>
        {u.displayName}
        <div className="muted small">{u.email}</div>
      </td>
      <td>
        <select value={role} onChange={(e) => setRole(e.target.value as Role)} disabled={isSelf}>
          {(Object.keys(ROLE_LABELS) as Role[]).map((r) => (
            <option key={r} value={r}>
              {ROLE_LABELS[r]}
            </option>
          ))}
        </select>
      </td>
      <td>
        {role === 'treasurer' ? (
          <div className="checks">
            {communities.map((c) => (
              <label key={c.id} className="check">
                <input
                  type="checkbox"
                  checked={ids.includes(c.id)}
                  onChange={(e) => setIds(e.target.checked ? [...ids, c.id] : ids.filter((i) => i !== c.id))}
                />
                {c.name}
              </label>
            ))}
          </div>
        ) : (
          <span className="muted small">{role === 'admin' ? 'Todas' : '—'}</span>
        )}
        <ErrorBox message={error} />
      </td>
      <td className="actions">
        <button className="primary" disabled={!dirty || busy} onClick={() => void save()}>
          Guardar
        </button>
      </td>
    </tr>
  );
}

export default function Users() {
  const { user } = useAuth();
  const users = useCollection<UserProfile>(() => query(collection(db, 'users'), orderBy('createdAt', 'desc')), []);
  const communities = useCollection<Community>(() => query(collection(db, 'communities'), orderBy('name')), []);

  if (users.loading || communities.loading) return <Loading />;

  const pending = users.data.filter((u) => u.role === 'pending').length;

  return (
    <>
      <h1>Usuarios</h1>
      <p className="muted">
        Las cuentas nuevas quedan <strong>pendientes</strong> hasta que les asignes un rol. <em>Lectura</em> ve todo;{' '}
        <em>Tesorería</em> además registra movimientos y campañas de las comunidades asignadas; <em>Administración</em>{' '}
        gestiona usuarios y comunidades.
      </p>
      {pending > 0 && <p className="notice">Hay {pending} cuenta(s) pendiente(s) de aprobación.</p>}
      <ErrorBox message={users.error ?? communities.error} />
      <div className="table-wrap">
        <table>
          <thead>
            <tr>
              <th>Usuario</th>
              <th>Rol</th>
              <th>Comunidades (tesorería)</th>
              <th />
            </tr>
          </thead>
          <tbody>
            {users.data.map((u) => (
              <UserRow key={u.id + u.role + u.communityIds.join()} u={u} communities={communities.data} isSelf={u.id === user?.uid} />
            ))}
          </tbody>
        </table>
      </div>
    </>
  );
}
