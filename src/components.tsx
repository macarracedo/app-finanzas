import { useState, type FormEvent } from 'react';
import { Link } from 'react-router-dom';
import { Timestamp, addDoc, collection, deleteDoc, doc, serverTimestamp, updateDoc } from 'firebase/firestore';
import { db } from './firebase';
import { useAuth } from './AuthContext';
import {
  centsToInput,
  dateInputToDate,
  formatDate,
  formatEUR,
  parseEuros,
  signedCents,
  toDateInput,
  type Totals,
} from './money';
import { STATUS_LABELS, type CampaignStatus, type FlowType, type Tx } from './types';

export const DEFAULT_CATEGORIES = [
  'Cuotas',
  'Patrocinio',
  'Entradas',
  'Catering',
  'Alquiler de espacio',
  'Material',
  'Marketing',
  'Ponentes',
  'Comisiones bancarias',
  'Otros',
];

export function Loading() {
  return <p className="muted">Cargando…</p>;
}

export function ErrorBox({ message }: { message: string | null }) {
  if (!message) return null;
  return (
    <p className="error" role="alert">
      {message}
    </p>
  );
}

export function StatusBadge({ status }: { status: CampaignStatus }) {
  return <span className={`badge badge-${status}`}>{STATUS_LABELS[status]}</span>;
}

export function Stat({ label, cents, tone }: { label: string; cents: number; tone?: 'pos' | 'neg' | 'auto' }) {
  const cls = tone === 'auto' ? (cents < 0 ? 'neg' : cents > 0 ? 'pos' : '') : tone ?? '';
  return (
    <div className="stat">
      <span className="stat-label">{label}</span>
      <strong className={`stat-value ${cls}`}>{formatEUR(cents)}</strong>
    </div>
  );
}

export function TotalsRow({ t }: { t: Totals }) {
  return (
    <div className="stats">
      <Stat label="Ingresos" cents={t.income} tone="pos" />
      <Stat label="Gastos" cents={t.expense} tone="neg" />
      <Stat label="Saldo" cents={t.balance} tone="auto" />
    </div>
  );
}

interface TableProps {
  txs: Tx[];
  canWrite: (communityId: string) => boolean;
  onEdit: (t: Tx) => void;
  campaignNames?: Record<string, string>;
  communityNames?: Record<string, string>;
}

export function TransactionTable({ txs, canWrite, onEdit, campaignNames, communityNames }: TableProps) {
  const [error, setError] = useState<string | null>(null);

  async function remove(t: Tx) {
    if (!window.confirm(`¿Eliminar el movimiento "${t.concept}"?`)) return;
    try {
      await deleteDoc(doc(db, 'transactions', t.id));
    } catch (e) {
      setError(e instanceof Error ? e.message : 'No se pudo eliminar.');
    }
  }

  if (txs.length === 0) return <p className="muted">Todavía no hay movimientos.</p>;

  return (
    <>
      <ErrorBox message={error} />
      <div className="table-wrap">
        <table>
          <thead>
            <tr>
              <th>Fecha</th>
              <th>Concepto</th>
              {communityNames && <th>Comunidad</th>}
              <th>Categoría</th>
              {campaignNames && <th>Campaña</th>}
              <th className="num">Importe</th>
              <th />
            </tr>
          </thead>
          <tbody>
            {txs.map((t) => (
              <tr key={t.id}>
                <td>{formatDate(t.date)}</td>
                <td>
                  {t.concept}
                  {t.notes && <div className="muted small">{t.notes}</div>}
                </td>
                {communityNames && (
                  <td>
                    <Link to={`/comunidades/${t.communityId}`}>{communityNames[t.communityId] ?? '—'}</Link>
                  </td>
                )}
                <td>{t.category}</td>
                {campaignNames && (
                  <td>
                    {t.campaignId ? (
                      <Link to={`/campanas/${t.campaignId}`}>{campaignNames[t.campaignId] ?? '—'}</Link>
                    ) : (
                      <span className="muted">—</span>
                    )}
                  </td>
                )}
                <td className={`num ${t.type === 'income' ? 'pos' : 'neg'}`}>{formatEUR(signedCents(t))}</td>
                <td className="actions">
                  {canWrite(t.communityId) && (
                    <>
                      <button className="link" onClick={() => onEdit(t)}>
                        Editar
                      </button>
                      <button className="link danger" onClick={() => remove(t)}>
                        Eliminar
                      </button>
                    </>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </>
  );
}

interface FormProps {
  communityId: string;
  campaignId: string | null;
  categories: string[];
  editing: Tx | null;
  onClose: () => void;
}

export function TransactionForm({ communityId, campaignId, categories, editing, onClose }: FormProps) {
  const { user } = useAuth();
  const [date, setDate] = useState(toDateInput(editing?.date));
  const [type, setType] = useState<FlowType>(editing?.type ?? 'expense');
  const [amount, setAmount] = useState(editing ? centsToInput(editing.amountCents) : '');
  const [concept, setConcept] = useState(editing?.concept ?? '');
  const [category, setCategory] = useState(editing?.category ?? '');
  const [notes, setNotes] = useState(editing?.notes ?? '');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function submit(e: FormEvent) {
    e.preventDefault();
    const cents = parseEuros(amount);
    if (cents === null) return setError('Introduce un importe válido mayor que 0 (por ejemplo 125,50).');
    if (!date) return setError('Indica la fecha.');
    if (!user) return;
    setBusy(true);
    setError(null);
    const data = {
      communityId,
      campaignId,
      type,
      amountCents: cents,
      date: Timestamp.fromDate(dateInputToDate(date)),
      concept: concept.trim(),
      category: category.trim(),
      notes: notes.trim(),
      updatedAt: serverTimestamp(),
    };
    try {
      if (editing) {
        await updateDoc(doc(db, 'transactions', editing.id), data);
      } else {
        await addDoc(collection(db, 'transactions'), {
          ...data,
          createdAt: serverTimestamp(),
          createdBy: user.uid,
        });
      }
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'No se pudo guardar el movimiento.');
      setBusy(false);
    }
  }

  return (
    <form className="card form" onSubmit={submit}>
      <h3>{editing ? 'Editar movimiento' : 'Nuevo movimiento'}</h3>
      <div className="grid">
        <label>
          Fecha
          <input type="date" value={date} onChange={(e) => setDate(e.target.value)} required />
        </label>
        <label>
          Tipo
          <select value={type} onChange={(e) => setType(e.target.value as FlowType)}>
            <option value="expense">Gasto</option>
            <option value="income">Ingreso</option>
          </select>
        </label>
        <label>
          Importe (€)
          <input
            inputMode="decimal"
            placeholder="0,00"
            value={amount}
            onChange={(e) => setAmount(e.target.value)}
            required
          />
        </label>
        <label>
          Categoría
          <input
            list="tx-categories"
            value={category}
            onChange={(e) => setCategory(e.target.value)}
            maxLength={50}
            required
          />
          <datalist id="tx-categories">
            {categories.map((c) => (
              <option key={c} value={c} />
            ))}
          </datalist>
        </label>
      </div>
      <label>
        Concepto
        <input value={concept} onChange={(e) => setConcept(e.target.value)} maxLength={120} required />
      </label>
      <label>
        Notas (opcional)
        <input value={notes} onChange={(e) => setNotes(e.target.value)} maxLength={500} />
      </label>
      <ErrorBox message={error} />
      <div className="row">
        <button className="primary" disabled={busy}>
          {busy ? 'Guardando…' : 'Guardar'}
        </button>
        <button type="button" onClick={onClose} disabled={busy}>
          Cancelar
        </button>
      </div>
    </form>
  );
}
