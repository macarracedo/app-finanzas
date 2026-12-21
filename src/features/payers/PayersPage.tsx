import { useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { collection } from 'firebase/firestore';
import { db } from '../../firebase';
import { ref, useAccessibleCampaigns, useAccessibleMovements, useDirectory, useExternalPayers, useRoles, useUsers } from '../../data';
import { useCollection, useDocument } from '../../lib/hooks';
import { rankOf } from '../../lib/permissions';
import { useErrorMessage, useSession } from '../../session';
import { formatDate, formatIban, isHttpUrl, isValidIban, maskIban } from '../../lib/format';
import { getDefaultViewMode, type ViewMode } from '../../lib/viewMode';
import { Alert, Avatar, Button, EmptyState, ErrorText, Field, Icon, Loading, M3Card, M3Modal, Segmented, SideDrawer, StatusChip, VCard } from '../../ui';
import type { BankStatus, DirectoryEntry, ExternalPayer, FinancialProfile, LedgerMovementL2L3 } from '../../types';
import { BankStatusChip, ReimbursementChip } from '../ledger/chips';
import {
  createExternalPayer,
  mergeExternalIntoUser,
  setExternalBankStatus,
  setUserBankStatus,
  updateExternalPayer,
  type ExternalPayerInput,
} from './service';

const OPEN = ['pending_receipt', 'pending_review', 'approved'];

type Selected = { kind: 'user'; entry: DirectoryEntry } | { kind: 'external'; entry: ExternalPayer };

export default function PayersPage() {
  const { t } = useTranslation();
  const { money, perms } = useSession();
  const directory = useDirectory();
  const externals = useExternalPayers(true);
  const movements = useAccessibleMovements();
  const usersList = useUsers(perms.canManageUsers);
  const roles = useRoles();
  const financialProfiles = useCollection<FinancialProfile>(
    () => (perms.canManagePayers || perms.canVerifyPayers ? collection(db, 'financial_profiles') : null),
    [perms.canManagePayers, perms.canVerifyPayers],
  );
  const usersById = useMemo(() => new Map(usersList.data.map((u) => [u.id, u])), [usersList.data]);
  const fpById = useMemo(() => new Map(financialProfiles.data.map((fp) => [fp.id, fp])), [financialProfiles.data]);
  const roleLabel = (uid: string) => {
    const u = usersById.get(uid);
    if (!u) return '—';
    const rank = rankOf(u.globalRole);
    if (rank !== 'member') return t(`roles.rank.${rank}`);
    if (u.orgRoleId) return roles.byId.get(u.orgRoleId)?.name ?? t('roles.rank.member');
    return t('roles.rank.member');
  };
  const [tab, setTab] = useState<'users' | 'external'>('users');
  const [view, setView] = useState<ViewMode>(() => getDefaultViewMode());
  const [search, setSearch] = useState('');
  const [selected, setSelected] = useState<Selected | null>(null);
  const [creating, setCreating] = useState(false);

  const pending = useMemo(() => {
    const m = new Map<string, number>();
    movements.data
      .filter((x) => x.payerId && OPEN.includes(x.reimbursementStatus))
      .forEach((x) => {
        const remaining = Math.max(0, (x.amountCents ?? 0) - (x.reconciledCents ?? 0));
        m.set(`${x.payerType}:${x.payerId}`, (m.get(`${x.payerType}:${x.payerId}`) ?? 0) + remaining);
      });
    return m;
  }, [movements.data]);

  const q = search.trim().toLocaleLowerCase();
  const users = directory.data.filter((d) => !q || d.displayName.toLocaleLowerCase().includes(q));
  const ext = externals.data.filter(
    (x) => !q || x.name.toLocaleLowerCase().includes(q) || x.taxId.toLocaleLowerCase().includes(q),
  );

  if (directory.loading || externals.loading) return <Loading />;

  const footer = (key: string) => {
    const amount = pending.get(key) ?? 0;
    return (
      <>
        <span className="muted xsmall">{t('payers.pendingReimbursement')}</span>
        <span className={`tabular strong${amount > 0 ? ' neg' : ''}`}>{money.format(amount)}</span>
      </>
    );
  };

  return (
    <div className="page">
      <div className="page-header">
        <div>
          <h1>{t('payers.title')}</h1>
          <div className="subtitle">{t('payers.subtitle')}</div>
        </div>
        {perms.canManagePayers && (
          <Button variant="filled" icon="person_add" onClick={() => setCreating(true)}>
            {t('payers.addExternal')}
          </Button>
        )}
      </div>
      <ErrorText message={directory.error ?? externals.error} />
      <div className="row" style={{ marginBottom: 16, justifyContent: 'space-between', gap: 10 }}>
        <Segmented
          value={tab}
          onChange={setTab}
          options={[
            { value: 'users', label: t('payers.tabUsers', { count: directory.data.length }), icon: 'person' },
            { value: 'external', label: t('payers.tabExternal', { count: externals.data.length }), icon: 'badge' },
          ]}
        />
        <div className="row" style={{ gap: 8, flex: 1, justifyContent: 'flex-end', minWidth: 220 }}>
          <input
            type="search"
            value={search}
            placeholder={t('payers.search')}
            onChange={(e) => setSearch(e.target.value)}
            style={{ maxWidth: 300, flex: 1, minWidth: 0 }}
          />
          <div
            role="group"
            aria-label={t('profile.viewModeTitle')}
            style={{
              display: 'inline-flex',
              flexShrink: 0,
              border: '1px solid var(--outline)',
              borderRadius: 'var(--radius-pill)',
              overflow: 'hidden',
              background: 'var(--surface)',
            }}
          >
            <button
              type="button"
              title={t('profile.viewCards')}
              aria-label={t('profile.viewCards')}
              aria-pressed={view === 'cards'}
              onClick={() => setView('cards')}
              style={{
                display: 'inline-flex',
                alignItems: 'center',
                justifyContent: 'center',
                padding: '6px 12px',
                border: 'none',
                cursor: 'pointer',
                background: view === 'cards' ? 'var(--primary-container)' : 'transparent',
                color: view === 'cards' ? 'var(--on-primary-container)' : 'var(--text-2)',
              }}
            >
              <Icon name="grid_view" />
            </button>
            <button
              type="button"
              title={t('profile.viewTable')}
              aria-label={t('profile.viewTable')}
              aria-pressed={view === 'table'}
              onClick={() => setView('table')}
              style={{
                display: 'inline-flex',
                alignItems: 'center',
                justifyContent: 'center',
                padding: '6px 12px',
                border: 'none',
                borderLeft: '1px solid var(--outline)',
                cursor: 'pointer',
                background: view === 'table' ? 'var(--primary-container)' : 'transparent',
                color: view === 'table' ? 'var(--on-primary-container)' : 'var(--text-2)',
              }}
            >
              <Icon name="table_rows" />
            </button>
          </div>
        </div>
      </div>

      {tab === 'users' ? (
        view === 'cards' ? (
          <div className="grid-cards">
            {users.map((d) => (
              <VCard
                key={d.id}
                name={d.displayName}
                photoURL={d.photoURL}
                onClick={() => setSelected({ kind: 'user', entry: d })}
                chips={<BankStatusChip status={d.bankStatus} />}
                footer={footer(`user:${d.id}`)}
              />
            ))}
          </div>
        ) : (
          <M3Card>
            <div className="table-wrap desktop-table">
              <table>
                <thead>
                  <tr>
                    <th>{t('common.name')}</th>
                    <th>{t('roles.title')}</th>
                    <th>{t('profile.bankData')}</th>
                    <th className="num">{t('payers.pendingReimbursement')}</th>
                  </tr>
                </thead>
                <tbody>
                  {users.map((d) => {
                    const amount = pending.get(`user:${d.id}`) ?? 0;
                    const fp = fpById.get(d.id);
                    return (
                      <tr key={d.id} className="clickable" onClick={() => setSelected({ kind: 'user', entry: d })}>
                        <td>
                          <span className="row" style={{ gap: 10, alignItems: 'center' }}>
                            <Avatar name={d.displayName} photoURL={d.photoURL} size="sm" />
                            <span style={{ fontWeight: 500 }}>{d.displayName}</span>
                          </span>
                        </td>
                        <td className="small">{roleLabel(d.id)}</td>
                        <td>
                          <div className="row" style={{ gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
                            <BankStatusChip status={d.bankStatus} />
                            {fp?.iban && <span className="small muted tabular">{maskIban(fp.iban)}</span>}
                          </div>
                        </td>
                        <td className={`num tabular${amount > 0 ? ' neg' : ''}`} style={{ fontWeight: 600, whiteSpace: 'nowrap' }}>
                          {money.format(amount)}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
            <div className="mobile-list">
              {users.map((d) => {
                const amount = pending.get(`user:${d.id}`) ?? 0;
                const fp = fpById.get(d.id);
                return (
                  <div
                    key={d.id}
                    role="button"
                    tabIndex={0}
                    className="mobile-list-item"
                    onClick={() => setSelected({ kind: 'user', entry: d })}
                    onKeyDown={(e) => (e.key === 'Enter' ? setSelected({ kind: 'user', entry: d }) : undefined)}
                  >
                    <div className="mobile-list-row" style={{ alignItems: 'center' }}>
                      <span className="row" style={{ gap: 10, alignItems: 'center', minWidth: 0, flex: 1 }}>
                        <Avatar name={d.displayName} photoURL={d.photoURL} size="sm" />
                        <div style={{ minWidth: 0 }}>
                          <div className="ellipsis" style={{ fontWeight: 600 }}>{d.displayName}</div>
                          <div className="xsmall muted ellipsis">{roleLabel(d.id)}</div>
                        </div>
                      </span>
                      <div style={{ textAlign: 'right', flexShrink: 0 }}>
                        <div className={`tabular${amount > 0 ? ' neg' : ''}`} style={{ fontWeight: 600 }}>
                          {money.format(amount)}
                        </div>
                        <div className="xsmall muted">{t('payers.pendingReimbursement')}</div>
                      </div>
                    </div>
                    <div className="mobile-list-row" style={{ alignItems: 'center' }}>
                      <BankStatusChip status={d.bankStatus} />
                      {fp?.iban && <span className="xsmall muted tabular">{maskIban(fp.iban)}</span>}
                    </div>
                  </div>
                );
              })}
            </div>
          </M3Card>
        )
      ) : ext.length === 0 ? (
        <M3Card>
          <EmptyState
            title={t('payers.noExternal')}
            text={t('payers.noExternalText')}
            icon="badge"
            action={
              <Button variant="tonal" icon="person_add" onClick={() => setCreating(true)}>
                {t('payers.addExternal')}
              </Button>
            }
          />
        </M3Card>
      ) : view === 'cards' ? (
        <div className="grid-cards">
          {ext.map((x) => (
            <VCard
              key={x.id}
              name={x.name}
              subtitle={x.taxId || t('payers.noTaxId')}
              onClick={() => setSelected({ kind: 'external', entry: x })}
              chips={
                <>
                  <BankStatusChip status={x.bankStatus} />
                  {x.mergedIntoUid && (
                    <StatusChip tone="primary" icon="merge">
                      {t('payers.merged')}
                    </StatusChip>
                  )}
                </>
              }
              footer={footer(`external_person:${x.id}`)}
            />
          ))}
        </div>
      ) : (
        <M3Card>
          <div className="table-wrap desktop-table">
            <table>
              <thead>
                <tr>
                  <th>{t('common.name')}</th>
                  <th>{t('roles.title')}</th>
                  <th>{t('profile.bankData')}</th>
                  <th className="num">{t('payers.pendingReimbursement')}</th>
                </tr>
              </thead>
              <tbody>
                {ext.map((x) => {
                  const amount = pending.get(`external_person:${x.id}`) ?? 0;
                  return (
                    <tr key={x.id} className="clickable" onClick={() => setSelected({ kind: 'external', entry: x })}>
                      <td>
                        <div style={{ fontWeight: 500 }}>{x.name}</div>
                        <div className="xsmall muted">{x.taxId || t('payers.noTaxId')}</div>
                      </td>
                      <td>
                        <div className="row" style={{ gap: 4, flexWrap: 'wrap' }}>
                          <span className="small">{t('movements.externalPerson')}</span>
                          {x.mergedIntoUid && (
                            <StatusChip tone="primary" icon="merge">
                              {t('payers.merged')}
                            </StatusChip>
                          )}
                        </div>
                      </td>
                      <td>
                        <div className="row" style={{ gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
                          <BankStatusChip status={x.bankStatus} />
                          {x.iban && <span className="small muted tabular">{maskIban(x.iban)}</span>}
                        </div>
                      </td>
                      <td className={`num tabular${amount > 0 ? ' neg' : ''}`}>{money.format(amount)}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          <div className="mobile-list">
            {ext.map((x) => {
              const amount = pending.get(`external_person:${x.id}`) ?? 0;
              return (
                <div
                  key={x.id}
                  role="button"
                  tabIndex={0}
                  className="mobile-list-item"
                  onClick={() => setSelected({ kind: 'external', entry: x })}
                  onKeyDown={(e) => (e.key === 'Enter' ? setSelected({ kind: 'external', entry: x }) : undefined)}
                >
                  <div className="mobile-list-row" style={{ alignItems: 'center' }}>
                    <div style={{ minWidth: 0, flex: 1 }}>
                      <div className="ellipsis" style={{ fontWeight: 600 }}>{x.name}</div>
                      <div className="muted xsmall ellipsis">
                        {t('movements.externalPerson')} · {x.taxId || t('payers.noTaxId')}
                      </div>
                    </div>
                    <div style={{ textAlign: 'right', flexShrink: 0 }}>
                      <div className={`tabular${amount > 0 ? ' neg' : ''}`} style={{ fontWeight: 600 }}>
                        {money.format(amount)}
                      </div>
                      <div className="xsmall muted">{t('payers.pendingReimbursement')}</div>
                    </div>
                  </div>
                  <div className="mobile-list-row" style={{ alignItems: 'center' }}>
                    <div className="row" style={{ gap: 4 }}>
                      <BankStatusChip status={x.bankStatus} />
                      {x.mergedIntoUid && (
                        <StatusChip tone="primary" icon="merge">
                          {t('payers.merged')}
                        </StatusChip>
                      )}
                    </div>
                    {x.iban && <span className="xsmall muted tabular">{maskIban(x.iban)}</span>}
                  </div>
                </div>
              );
            })}
          </div>
        </M3Card>
      )}

      {selected && (
        <PayerDrawer
          key={`${selected.kind}:${selected.entry.id}`}
          selected={
            selected.kind === 'user'
              ? { kind: 'user', entry: directory.byId.get(selected.entry.id) ?? selected.entry }
              : { kind: 'external', entry: externals.data.find((x) => x.id === selected.entry.id) ?? selected.entry }
          }
          movements={movements.data}
          onClose={() => setSelected(null)}
          canVerify={perms.canVerifyPayers}
        />
      )}
      {creating && <ExternalPayerModal editing={null} onClose={() => setCreating(false)} />}
    </div>
  );
}

function PayerDrawer({
  selected,
  movements,
  onClose,
  canVerify,
}: {
  selected: Selected;
  movements: LedgerMovementL2L3[];
  onClose: () => void;
  canVerify: boolean;
}) {
  const { t } = useTranslation();
  const { money, locale, perms } = useSession();
  const errorMessage = useErrorMessage();
  const campaigns = useAccessibleCampaigns();
  const isUser = selected.kind === 'user';
  const fp = useDocument<FinancialProfile>(
    () => (isUser && perms.canVerifyPayers ? ref.financialProfile(selected.entry.id) : null),
    [isUser, selected.entry.id, perms.canVerifyPayers],
  );
  const [editing, setEditing] = useState(false);
  const [merging, setMerging] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const payerType = isUser ? 'user' : 'external_person';
  const list = movements
    .filter((m) => m.payerType === payerType && m.payerId === selected.entry.id && m.reimbursementStatus !== 'not_applicable')
    .sort((a, b) => (a.date < b.date ? 1 : -1));
  const campaignName = new Map(campaigns.data.map((c) => [c.id, c.name]));
  const name = isUser ? selected.entry.displayName : selected.entry.name;
  const status: BankStatus = selected.entry.bankStatus;
  const iban = isUser ? fp.data?.iban ?? '' : selected.entry.iban;
  const certificateUrl = isUser ? fp.data?.certificateUrl ?? '' : selected.entry.certificateUrl;
  const holder = isUser ? fp.data?.holderName ?? '' : selected.entry.name;

  async function setStatus(s: BankStatus) {
    setBusy(true);
    setError(null);
    try {
      if (isUser) await setUserBankStatus(selected.entry.id, s);
      else await setExternalBankStatus(selected.entry.id, s);
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  }

  const showBank = !isUser || perms.canVerifyPayers;

  return (
    <SideDrawer
      open
      title={name}
      onClose={onClose}
      footer={
        <>
          {!isUser && perms.isAdmin && !selected.entry.mergedIntoUid && (
            <Button variant="text" icon="merge" onClick={() => setMerging(true)}>
              {t('payers.merge')}
            </Button>
          )}
          {!isUser && perms.canManagePayers && (
            <Button icon="edit" onClick={() => setEditing(true)}>
              {t('common.edit')}
            </Button>
          )}
          {canVerify && status !== 'missing' && (
            <>
              <Button variant="tonal" danger icon="gpp_bad" disabled={busy || status === 'rejected'} onClick={() => void setStatus('rejected')}>
                {t('payers.reject')}
              </Button>
              <Button variant="filled" icon="verified" disabled={busy || status === 'verified'} onClick={() => void setStatus('verified')}>
                {t('payers.verify')}
              </Button>
            </>
          )}
        </>
      }
    >
      <div className="stack">
        <div className="row">
          <BankStatusChip status={status} />
          {!isUser && selected.entry.mergedIntoUid && <StatusChip tone="primary">{t('payers.merged')}</StatusChip>}
        </div>
        {showBank ? (
          <dl className="kv">
            <dt>{t('profile.holderName')}</dt>
            <dd>{holder || '—'}</dd>
            {!isUser && (
              <>
                <dt>{t('payers.taxId')}</dt>
                <dd>{selected.entry.taxId || '—'}</dd>
              </>
            )}
            <dt>IBAN</dt>
            <dd className="tabular">{iban ? (perms.canVerifyPayers ? formatIban(iban) : maskIban(iban)) : '—'}</dd>
            <dt>{t('profile.certificateUrl')}</dt>
            <dd>
              {certificateUrl ? (
                <a href={certificateUrl} target="_blank" rel="noreferrer noopener">
                  {t('payers.openCertificate')}
                </a>
              ) : (
                '—'
              )}
            </dd>
            {!isUser && selected.entry.notes && (
              <>
                <dt>{t('common.notes')}</dt>
                <dd>{selected.entry.notes}</dd>
              </>
            )}
          </dl>
        ) : (
          <p className="muted small">{t('payers.bankDataPrivate')}</p>
        )}
        <h3>{t('payers.advances')}</h3>
        {list.length === 0 ? (
          <p className="muted small">{t('payers.noAdvances')}</p>
        ) : (
          <ul className="list">
            {list.map((m) => (
              <li key={m.id}>
                <span className="grow">
                  <div className="ellipsis">{m.description}</div>
                  <div className="muted xsmall">
                    {formatDate(m.date, locale)}
                    {m.campaignId && ` · ${campaignName.get(m.campaignId) ?? ''}`}
                  </div>
                </span>
                <ReimbursementChip status={m.reimbursementStatus} />
                <span className="tabular">{money.format(m.amountCents)}</span>
              </li>
            ))}
          </ul>
        )}
        <ErrorText message={error} />
      </div>
      {editing && !isUser && <ExternalPayerModal editing={selected.entry} onClose={() => setEditing(false)} />}
      {merging && !isUser && <MergeModal external={selected.entry} onClose={() => setMerging(false)} onMerged={onClose} />}
    </SideDrawer>
  );
}

function ExternalPayerModal({ editing, onClose }: { editing: ExternalPayer | null; onClose: () => void }) {
  const { t } = useTranslation();
  const { perms } = useSession();
  const errorMessage = useErrorMessage();
  const [form, setForm] = useState<ExternalPayerInput>({
    name: editing?.name ?? '',
    taxId: editing?.taxId ?? '',
    iban: editing ? formatIban(editing.iban) : '',
    certificateUrl: editing?.certificateUrl ?? '',
    notes: editing?.notes ?? '',
  });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const set = (patch: Partial<ExternalPayerInput>) => setForm({ ...form, ...patch });

  async function submit() {
    if (!form.name.trim()) return setError(t('errors.required'));
    if (!isValidIban(form.iban)) return setError(t('errors.ibanInvalid'));
    if (form.certificateUrl.trim() && !isHttpUrl(form.certificateUrl)) return setError(t('errors.urlInvalid'));
    setBusy(true);
    setError(null);
    try {
      if (editing) await updateExternalPayer(editing, form);
      else await createExternalPayer(form, perms.uid);
      onClose();
    } catch (e) {
      setError(errorMessage(e));
      setBusy(false);
    }
  }

  return (
    <M3Modal
      open
      icon="person_add"
      title={editing ? t('payers.editExternal') : t('payers.addExternal')}
      onClose={onClose}
      footer={
        <>
          <Button variant="text" onClick={onClose} disabled={busy}>
            {t('common.cancel')}
          </Button>
          <Button variant="filled" onClick={() => void submit()} disabled={busy}>
            {t('common.save')}
          </Button>
        </>
      }
    >
      <div className="form">
        <div className="form-grid">
          <Field label={t('common.name')}>
            <input value={form.name} maxLength={100} onChange={(e) => set({ name: e.target.value })} />
          </Field>
          <Field label={t('payers.taxId')}>
            <input value={form.taxId} maxLength={20} onChange={(e) => set({ taxId: e.target.value })} />
          </Field>
        </div>
        <Field label="IBAN">
          <input value={form.iban} maxLength={42} className="tabular" onChange={(e) => set({ iban: e.target.value })} />
        </Field>
        <Field label={t('profile.certificateUrl')} hint={t('profile.certificateHint')}>
          <input type="url" value={form.certificateUrl} maxLength={2000} onChange={(e) => set({ certificateUrl: e.target.value })} />
        </Field>
        <Field label={t('common.notes')}>
          <textarea value={form.notes} maxLength={500} onChange={(e) => set({ notes: e.target.value })} />
        </Field>
        <ErrorText message={error} />
      </div>
    </M3Modal>
  );
}

function MergeModal({ external, onClose, onMerged }: { external: ExternalPayer; onClose: () => void; onMerged: () => void }) {
  const { t } = useTranslation();
  const directory = useDirectory();
  const errorMessage = useErrorMessage();
  const [uid, setUid] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<number | null>(null);

  async function submit() {
    if (!uid) return;
    setBusy(true);
    setError(null);
    try {
      setDone(await mergeExternalIntoUser(external, uid));
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <M3Modal
      open
      icon="merge"
      title={t('payers.mergeTitle', { name: external.name })}
      onClose={onClose}
      footer={
        done === null ? (
          <>
            <Button variant="text" onClick={onClose} disabled={busy}>
              {t('common.cancel')}
            </Button>
            <Button variant="filled" onClick={() => void submit()} disabled={busy || !uid}>
              {t('payers.merge')}
            </Button>
          </>
        ) : (
          <Button
            variant="filled"
            onClick={() => {
              onClose();
              onMerged();
            }}
          >
            {t('common.close')}
          </Button>
        )
      }
    >
      <div className="form">
        <p className="muted" style={{ margin: 0 }}>
          {t('payers.mergeText')}
        </p>
        <Field label={t('payers.mergeInto')}>
          <select value={uid} onChange={(e) => setUid(e.target.value)} disabled={done !== null}>
            <option value="">{t('movements.pickPayer')}</option>
            {directory.data.map((d) => (
              <option key={d.id} value={d.id}>
                {d.displayName}
              </option>
            ))}
          </select>
        </Field>
        {done !== null && <Alert tone="success">{t('payers.mergeDone', { count: done })}</Alert>}
        <ErrorText message={error} />
      </div>
    </M3Modal>
  );
}
