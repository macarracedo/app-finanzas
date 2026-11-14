import { useMemo, useState, type FormEvent } from 'react';
import { Link, useParams } from 'react-router-dom';
import {
  addDoc,
  collection,
  deleteDoc,
  doc,
  orderBy,
  query,
  serverTimestamp,
  updateDoc,
  where,
} from 'firebase/firestore';
import { db } from '../firebase';
import { useAuth } from '../AuthContext';
import { useCollection, useDocument } from '../hooks';
import {
  DEFAULT_CATEGORIES,
  ErrorBox,
  Loading,
  Stat,
  StatusBadge,
  TransactionForm,
  TransactionTable,
} from '../components';
import { formatDate, formatEUR, parseEuros, totals } from '../money';
import { STATUS_LABELS, type BudgetLine, type Campaign, type CampaignStatus, type Community, type FlowType, type Tx } from '../types';

interface Row {
  type: FlowType;
  category: string;
  planned: number;
  actual: number;
}

export default function CampaignDetail() {
  const { id = '' } = useParams();
  const { canWrite } = useAuth();
  const campaign = useDocument<Campaign>(() => doc(db, 'campaigns', id), [id]);
  const community = useDocument<Community>(
    () => (campaign.data ? doc(db, 'communities', campaign.data.communityId) : null),
    [campaign.data?.communityId],
  );
  const lines = useCollection<BudgetLine>(() => query(collection(db, 'campaigns', id, 'lines')), [id]);
  const txs = useCollection<Tx>(
    () => query(collection(db, 'transactions'), where('campaignId', '==', id), orderBy('date', 'desc')),
    [id],
  );

  const [form, setForm] = useState<{ editing: Tx | null } | null>(null);
  const [error, setError] = useState<string | null>(null);

  // new budget line
  const [lType, setLType] = useState<FlowType>('expense');
  const [lCategory, setLCategory] = useState('');
  const [lConcept, setLConcept] = useState('');
  const [lAmount, setLAmount] = useState('');

  const categories = useMemo(
    () =>
      Array.from(new Set([...DEFAULT_CATEGORIES, ...lines.data.map((l) => l.category), ...txs.data.map((t) => t.category)])).sort(),
    [lines.data, txs.data],
  );

  const rows = useMemo<Row[]>(() => {
    const map = new Map<string, Row>();
    const get = (type: FlowType, category: string) => {
      const key = `${type}|${category}`;
      let r = map.get(key);
      if (!r) {
        r = { type, category, planned: 0, actual: 0 };
        map.set(key, r);
      }
      return r;
    };
    for (const l of lines.data) get(l.type, l.category).planned += l.plannedCents;
    for (const t of txs.data) get(t.type, t.category).actual += t.amountCents;
    return Array.from(map.values()).sort((a, b) =>
      a.type === b.type ? a.category.localeCompare(b.category) : a.type === 'income' ? -1 : 1,
    );
  }, [lines.data, txs.data]);

  if (campaign.loading || lines.loading || txs.loading) return <Loading />;
  if (!campaign.data) return <ErrorBox message={campaign.error ?? 'La campaña no existe.'} />;

  const c = campaign.data;
  const writable = canWrite(c.communityId);
  const planned = {
    income: lines.data.filter((l) => l.type === 'income').reduce((s, l) => s + l.plannedCents, 0),
    expense: lines.data.filter((l) => l.type === 'expense').reduce((s, l) => s + l.plannedCents, 0),
  };
  const actual = totals(txs.data);

  async function run(action: () => Promise<unknown>) {
    setError(null);
    try {
      await action();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Ha ocurrido un error.');
    }
  }

  function addLine(e: FormEvent) {
    e.preventDefault();
    const cents = parseEuros(lAmount);
    if (cents === null) return setError('Introduce un importe válido mayor que 0.');
    void run(async () => {
      await addDoc(collection(db, 'campaigns', id, 'lines'), {
        type: lType,
        category: lCategory.trim(),
        concept: lConcept.trim(),
        plannedCents: cents,
      });
      setLConcept('');
      setLAmount('');
    });
  }

  return (
    <>
      <p className="small">
        <Link to="/campanas">← Campañas</Link>
        {community.data && (
          <>
            {' · '}
            <Link to={`/comunidades/${c.communityId}`}>{community.data.name}</Link>
          </>
        )}
      </p>
      <h1>
        {c.name} <StatusBadge status={c.status} />
      </h1>
      {c.description && <p className="muted">{c.description}</p>}
      <p className="muted small">
        {formatDate(c.startDate)} – {formatDate(c.endDate)}
      </p>
      <ErrorBox message={error ?? lines.error ?? txs.error} />

      {writable && (
        <label className="inline">
          Estado:{' '}
          <select
            value={c.status}
            onChange={(e) =>
              void run(() =>
                updateDoc(doc(db, 'campaigns', id), {
                  status: e.target.value as CampaignStatus,
                  updatedAt: serverTimestamp(),
                }),
              )
            }
          >
            {(Object.keys(STATUS_LABELS) as CampaignStatus[]).map((s) => (
              <option key={s} value={s}>
                {STATUS_LABELS[s]}
              </option>
            ))}
          </select>
        </label>
      )}

      <section>
        <h2>Presupuesto vs. real</h2>
        <div className="stats">
          <Stat label="Ingresos previstos" cents={planned.income} />
          <Stat label="Gastos previstos" cents={planned.expense} />
          <Stat label="Resultado previsto" cents={planned.income - planned.expense} tone="auto" />
        </div>
        <div className="stats">
          <Stat label="Ingresos reales" cents={actual.income} tone="pos" />
          <Stat label="Gastos reales" cents={actual.expense} tone="neg" />
          <Stat label="Resultado real" cents={actual.balance} tone="auto" />
        </div>

        {rows.length > 0 && (
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>Categoría</th>
                  <th>Tipo</th>
                  <th className="num">Previsto</th>
                  <th className="num">Real</th>
                  <th className="num">Desviación</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((r) => {
                  const diff = r.actual - r.planned;
                  // Over budget on expenses, or under on income, is "bad".
                  const bad = r.type === 'expense' ? diff > 0 : diff < 0;
                  return (
                    <tr key={`${r.type}|${r.category}`}>
                      <td>{r.category}</td>
                      <td>{r.type === 'income' ? 'Ingreso' : 'Gasto'}</td>
                      <td className="num">{formatEUR(r.planned)}</td>
                      <td className="num">{formatEUR(r.actual)}</td>
                      <td className={`num ${diff === 0 ? '' : bad ? 'neg' : 'pos'}`}>
                        {diff > 0 ? '+' : ''}
                        {formatEUR(diff)}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>

      <section>
        <h2>Líneas de presupuesto</h2>
        {lines.data.length === 0 ? (
          <p className="muted">Aún no hay líneas de presupuesto.</p>
        ) : (
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>Concepto</th>
                  <th>Categoría</th>
                  <th>Tipo</th>
                  <th className="num">Previsto</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {[...lines.data]
                  .sort((a, b) => a.type.localeCompare(b.type) || a.category.localeCompare(b.category))
                  .map((l) => (
                    <tr key={l.id}>
                      <td>{l.concept}</td>
                      <td>{l.category}</td>
                      <td>{l.type === 'income' ? 'Ingreso' : 'Gasto'}</td>
                      <td className="num">{formatEUR(l.plannedCents)}</td>
                      <td className="actions">
                        {writable && (
                          <button
                            className="link danger"
                            onClick={() => void run(() => deleteDoc(doc(db, 'campaigns', id, 'lines', l.id)))}
                          >
                            Eliminar
                          </button>
                        )}
                      </td>
                    </tr>
                  ))}
              </tbody>
            </table>
          </div>
        )}
        {writable && (
          <form className="card form" onSubmit={addLine}>
            <h3>Añadir línea</h3>
            <div className="grid">
              <label>
                Tipo
                <select value={lType} onChange={(e) => setLType(e.target.value as FlowType)}>
                  <option value="expense">Gasto</option>
                  <option value="income">Ingreso</option>
                </select>
              </label>
              <label>
                Categoría
                <input list="line-categories" value={lCategory} onChange={(e) => setLCategory(e.target.value)} maxLength={50} required />
                <datalist id="line-categories">
                  {categories.map((cat) => (
                    <option key={cat} value={cat} />
                  ))}
                </datalist>
              </label>
              <label>
                Importe previsto (€)
                <input inputMode="decimal" placeholder="0,00" value={lAmount} onChange={(e) => setLAmount(e.target.value)} required />
              </label>
            </div>
            <label>
              Concepto
              <input value={lConcept} onChange={(e) => setLConcept(e.target.value)} maxLength={100} required />
            </label>
            <button className="primary">Añadir</button>
          </form>
        )}
      </section>

      <section>
        <div className="section-head">
          <h2>Movimientos de la campaña</h2>
          {writable && !form && <button onClick={() => setForm({ editing: null })}>Nuevo movimiento</button>}
        </div>
        {form && (
          <TransactionForm
            key={form.editing?.id ?? 'new'}
            communityId={c.communityId}
            campaignId={id}
            categories={categories}
            editing={form.editing}
            onClose={() => setForm(null)}
          />
        )}
        <TransactionTable txs={txs.data} canWrite={canWrite} onEdit={(t) => setForm({ editing: t })} />
      </section>
    </>
  );
}
