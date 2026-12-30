import { useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import QRCode from 'qrcode';
import { addDoc, collection, doc, serverTimestamp, updateDoc } from 'firebase/firestore';
import { col, useAccessibleCampaigns, useAccessibleMovements, useCommunities, useDirectory, useUsers } from '../../data';
import { db } from '../../firebase';
import { useCollection } from '../../lib/hooks';
import { contactDisplayName, formatDate, formatIban, guessBankNameFromIban, isValidIban } from '../../lib/format';
import { useErrorMessage, useSession } from '../../session';
import type {
  Community,
  ContactEmail,
  ContactEntry,
  ContactIban,
  ContactPhone,
  FinancialProfile,
  LedgerMovementL2L3,
} from '../../types';
import { Avatar, Button, EmptyState, ErrorText, Field, FilterChip, IconButton, Loading, M3Card, M3Modal } from '../../ui';
import { CommunityImageField } from '../communities/CommunityImageField';
import MovementDrawer from '../ledger/MovementDrawer';
import MovementFormModal from '../ledger/MovementFormModal';
import { usePeople } from '../ledger/people';
import { addContactToDevice, buildContactVCard, downloadContactVCard } from './vcard';

export default function ContactsPage() {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const { perms, money, user, profile } = useSession();
  const contacts = useCollection<ContactEntry>(() => col.contacts(), []);
  const directory = useDirectory();
  const users = useUsers(perms.canManageUsers);
  const financialProfiles = useCollection<FinancialProfile>(
    () => (perms.canManagePayers || perms.canVerifyPayers ? collection(db, 'financial_profiles') : null),
    [perms.canManagePayers, perms.canVerifyPayers],
  );
  const communities = useCommunities();
  const campaigns = useAccessibleCampaigns();
  const movements = useAccessibleMovements();
  const people = usePeople();
  const [editing, setEditing] = useState<ContactEntry | null | 'new'>(() => {
    if (typeof window === 'undefined') return null;
    const params = new URLSearchParams(window.location.search);
    return params.get('name') ? 'new' : null;
  });
  const [search, setSearch] = useState('');
  const [selected, setSelected] = useState<ContactEntry | null>(null);
  const [selectedMovement, setSelectedMovement] = useState<LedgerMovementL2L3 | null>(null);
  const [creatingMovementFor, setCreatingMovementFor] = useState<ContactEntry | null>(null);
  const [editingMovement, setEditingMovement] = useState<LedgerMovementL2L3 | null>(null);
  const [dismissedEditParam, setDismissedEditParam] = useState(false);
  const [dismissedViewParam, setDismissedViewParam] = useState(false);
  const [sortKey, setSortKey] = useState<'name' | 'iban' | 'email' | 'phone'>('name');
  const [sortDir, setSortDir] = useState<'asc' | 'desc'>('asc');
  const [filtersOpen, setFiltersOpen] = useState(false);
  const [typeFilter, setTypeFilter] = useState<'all' | 'person' | 'company'>('all');
  const [communityFilter, setCommunityFilter] = useState<string>('');
  const [ibanFilter, setIbanFilter] = useState<'all' | 'with' | 'without'>('all');

  function toggleSort(key: 'name' | 'iban' | 'email' | 'phone') {
    if (sortKey === key) setSortDir((d) => (d === 'asc' ? 'desc' : 'asc'));
    else {
      setSortKey(key);
      setSortDir('asc');
    }
  }

  if (contacts.loading || directory.loading || users.loading) return <Loading />;

  const canSeeAll = perms.readsAllCampaigns || perms.readsAllMovements;
  const accessibleCommunities = communities.data.filter(
    (c) => !c.isDefault && (canSeeAll || perms.communityIds.includes(c.id)),
  );
  const allCommunityIds = communities.data.filter((c) => !c.isDefault).map((c) => c.id);
  const usersById = new Map(users.data.map((u) => [u.id, u]));
  const fpById = new Map(financialProfiles.data.map((fp) => [fp.id, fp]));
  const visibleContacts = contacts.data
    .filter((c) => canSeeAll || !c.communityIds?.length || c.communityIds.some((id) => perms.communityIds.includes(id)))
    .map((c) => {
      if (!c.linkedUserId) return c;
      const d = directory.data.find((x) => x.id === c.linkedUserId);
      const u = usersById.get(c.linkedUserId);
      const fp = fpById.get(c.linkedUserId);
      const ibans = fp?.iban
        ? [{ label: c.ibans[0]?.label || t('contacts.defaultLabel'), iban: fp.iban, bankName: guessBankNameFromIban(fp.iban) }, ...c.ibans.slice(1)]
        : c.ibans;
      const emails = u?.email
        ? [{ label: c.emails[0]?.label || t('contacts.defaultLabel'), email: u.email }, ...c.emails.slice(1)]
        : c.emails;
      return {
        ...c,
        name: d?.displayName || c.name,
        photoUrl: d?.photoURL || c.photoUrl,
        ibans,
        emails,
      };
    });
  const linkedUserIds = new Set(contacts.data.map((c) => c.linkedUserId).filter(Boolean));
  const syncedUserContacts: ContactEntry[] = directory.data
    .filter((d) => !d.mergedInto && !linkedUserIds.has(d.id))
    .map((d) => {
      const u = usersById.get(d.id);
      const fp = fpById.get(d.id);
      const userComms =
        u?.globalRole === 'superadmin' || u?.globalRole === 'admin'
          ? allCommunityIds
          : Object.keys(u?.communities ?? {});
      const userIbans: ContactIban[] = fp?.iban
        ? [{ label: t('contacts.defaultLabel'), iban: fp.iban, bankName: guessBankNameFromIban(fp.iban) }]
        : [];
      return {
        id: `user_${d.id}`,
        type: 'person',
        name: d.displayName,
        photoUrl: d.photoURL,
        ibans: userIbans,
        emails: u?.email ? [{ label: t('contacts.defaultLabel'), email: u.email }] : [],
        phones: [],
        communityIds: userComms,
        linkedUserId: d.id,
        createdAt: contacts.data[0]?.createdAt as ContactEntry['createdAt'],
        updatedAt: contacts.data[0]?.updatedAt as ContactEntry['updatedAt'],
        createdBy: d.id,
      };
    });
  const q = search.trim().toLowerCase();
  const activeFilters =
    (typeFilter !== 'all' ? 1 : 0) + (communityFilter ? 1 : 0) + (ibanFilter !== 'all' ? 1 : 0);
  const list = [...visibleContacts, ...syncedUserContacts]
    .filter((c) => {
      if (typeFilter !== 'all' && c.type !== typeFilter) return false;
      if (communityFilter && !(c.communityIds ?? []).includes(communityFilter)) return false;
      if (ibanFilter === 'with' && c.ibans.length === 0) return false;
      if (ibanFilter === 'without' && c.ibans.length > 0) return false;
      if (!q) return true;
      const inName = c.name.toLowerCase().includes(q) || (c.nickname ?? '').toLowerCase().includes(q);
      const inIban = c.ibans.some((i) => i.iban.toLowerCase().includes(q) || (i.bankName ?? '').toLowerCase().includes(q));
      const inEmail = c.emails.some((e) => e.email.toLowerCase().includes(q));
      const inPhone = c.phones.some((p) => p.phone.toLowerCase().includes(q));
      const inTags = (c.tags ?? []).some((t) => t.toLowerCase().includes(q));
      return inName || inIban || inEmail || inPhone || inTags;
    })
    .sort((a, b) => {
      const val = (c: ContactEntry) => {
        if (sortKey === 'iban') return c.ibans[0]?.iban ?? '';
        if (sortKey === 'email') return c.emails[0]?.email ?? '';
        if (sortKey === 'phone') return c.phones[0]?.phone ?? '';
        return contactDisplayName(c);
      };
      const cmp = val(a).localeCompare(val(b));
      return sortDir === 'asc' ? cmp : -cmp;
    });
  const editParam =
    !dismissedEditParam && typeof window !== 'undefined'
      ? new URLSearchParams(window.location.search).get('edit') ?? ''
      : '';
  const viewParam =
    !dismissedViewParam && typeof window !== 'undefined'
      ? new URLSearchParams(window.location.search).get('view') ?? ''
      : '';
  const activeSelected =
    selected ?? (viewParam ? visibleContacts.find((c) => c.id === viewParam) ?? null : null);
  const activeEditing =
    editing ?? (editParam ? list.find((c) => c.id === editParam) ?? null : null);

  return (
    <div className="page">
      <div className="page-header">
        <div>
          <h1>{t('contacts.title')}</h1>
          <div className="subtitle">{t('contacts.subtitle')}</div>
        </div>
        <Button variant="filled" icon="add" onClick={() => setEditing('new')}>
          {t('contacts.new')}
        </Button>
      </div>

      <div className="row contacts-search-bar" style={{ marginBottom: 12, gap: 8, flexWrap: 'nowrap', alignItems: 'stretch' }}>
        <input
          type="search"
          value={search}
          placeholder={t('users.searchPlaceholder')}
          onChange={(e) => setSearch(e.target.value)}
          style={{ maxWidth: 360, flex: 1, minWidth: 0 }}
        />
        <div style={{ flexShrink: 0, display: 'flex' }}>
          <FilterChip
            selected={filtersOpen || activeFilters > 0}
            onClick={() => setFiltersOpen((o) => !o)}
            icon="filter_list"
          >
            {activeFilters > 0 ? t('movements.filtersCount', { count: activeFilters }) : t('movements.filters')}
          </FilterChip>
        </div>
      </div>

      {filtersOpen && (
        <div style={{ marginBottom: 16 }}>
          <M3Card>
            <div className="filter-panel" style={{ borderBottom: 0, padding: 0 }}>
              <label>
                <span>{t('contacts.type')}</span>
                <select
                  value={typeFilter}
                  onChange={(e) => setTypeFilter(e.target.value as 'all' | 'person' | 'company')}
                >
                  <option value="all">{t('common.all')}</option>
                  <option value="person">{t('contacts.person')}</option>
                  <option value="company">{t('contacts.company')}</option>
                </select>
              </label>
              <label>
                <span>{t('contacts.label')}</span>
                <select value={communityFilter} onChange={(e) => setCommunityFilter(e.target.value)}>
                  <option value="">{t('common.all')}</option>
                  {accessibleCommunities.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name}
                    </option>
                  ))}
                </select>
              </label>
              <label>
                <span>{t('contacts.iban')}</span>
                <select
                  value={ibanFilter}
                  onChange={(e) => setIbanFilter(e.target.value as 'all' | 'with' | 'without')}
                >
                  <option value="all">{t('common.all')}</option>
                  <option value="with">{t('common.yes')}</option>
                  <option value="without">{t('common.no')}</option>
                </select>
              </label>
              <label>
                <span>{t('movements.sortBy')}</span>
                <div className="row" style={{ gap: 6, flexWrap: 'nowrap' }}>
                  <select
                    value={sortKey}
                    onChange={(e) => setSortKey(e.target.value as 'name' | 'iban' | 'email' | 'phone')}
                    style={{ flex: 1, minWidth: 0 }}
                  >
                    <option value="name">{t('common.name')}</option>
                    <option value="iban">{t('contacts.iban')}</option>
                    <option value="phone">{t('contacts.phone')}</option>
                    <option value="email">{t('auth.email')}</option>
                  </select>
                  <Button
                    type="button"
                    variant="outlined"
                    small
                    icon={sortDir === 'asc' ? 'arrow_upward' : 'arrow_downward'}
                    onClick={() => setSortDir((d) => (d === 'asc' ? 'desc' : 'asc'))}
                    title={sortDir === 'asc' ? t('movements.sortAsc') : t('movements.sortDesc')}
                  />
                </div>
              </label>
              {activeFilters > 0 && (
                <div className="filter-panel-foot">
                  <span />
                  <Button
                    type="button"
                    variant="text"
                    small
                    icon="filter_alt_off"
                    onClick={() => {
                      setTypeFilter('all');
                      setCommunityFilter('');
                      setIbanFilter('all');
                    }}
                  >
                    {t('movements.clearFilters')}
                  </Button>
                </div>
              )}
            </div>
          </M3Card>
        </div>
      )}

      {list.length === 0 ? (
        <M3Card>
          <EmptyState title={t('contacts.emptyTitle')} text={t('contacts.emptyText')} icon="contacts" />
        </M3Card>
      ) : (
        <M3Card>
          <div className="table-wrap desktop-table">
            <table>
              <thead>
                <tr>
                  <th style={{ cursor: 'pointer' }} onClick={() => toggleSort('name')}>
                    {t('common.name')} {sortKey === 'name' ? (sortDir === 'asc' ? '▲' : '▼') : ''}
                  </th>
                  <th style={{ cursor: 'pointer' }} onClick={() => toggleSort('iban')}>
                    {t('contacts.iban')} {sortKey === 'iban' ? (sortDir === 'asc' ? '▲' : '▼') : ''}
                  </th>
                  <th style={{ cursor: 'pointer' }} onClick={() => toggleSort('phone')}>
                    {t('contacts.phone')} {sortKey === 'phone' ? (sortDir === 'asc' ? '▲' : '▼') : ''}
                  </th>
                  <th style={{ cursor: 'pointer' }} onClick={() => toggleSort('email')}>
                    {t('auth.email')} {sortKey === 'email' ? (sortDir === 'asc' ? '▲' : '▼') : ''}
                  </th>
                  <th>{t('contacts.label')}</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {list.map((c) => (
                  <tr key={c.id} className="clickable" onClick={() => setSelected(c)}>
                    <td>
                      <span className="row" style={{ gap: 10, alignItems: 'center' }}>
                        <Avatar name={contactDisplayName(c)} photoURL={c.photoUrl} size="sm" />
                        <div>
                          <div style={{ fontWeight: 500 }}>{contactDisplayName(c)}</div>
                          {c.nickname?.trim() && c.nickname.trim() !== c.name.trim() && (
                            <div className="muted xsmall">{c.name}</div>
                          )}
                          {c.websiteUrl && (
                            <a href={c.websiteUrl} target="_blank" rel="noreferrer" className="xsmall">
                              {c.websiteUrl.replace(/^https?:\/\//, '')}
                            </a>
                          )}
                        </div>
                      </span>
                    </td>
                    <td className="small">
                      {c.ibans[0] && (
                        <span>
                          {formatIban(c.ibans[0].iban)}
                          {c.ibans[0].bankName && <span className="muted xsmall"> ({c.ibans[0].bankName})</span>}
                        </span>
                      )}
                    </td>
                    <td className="small">
                      {c.phones[0]?.phone ?? ''}
                    </td>
                    <td className="small">
                      {c.emails[0]?.email ?? ''}
                    </td>
                    <td className="small">
                      <div className="row" style={{ gap: 4, flexWrap: 'wrap' }}>
                        {(c.communityIds ?? []).map((cid) => {
                          const comm = communities.data.find((x) => x.id === cid);
                          return comm ? (
                            <span key={cid} className="chip">{comm.name}</span>
                          ) : null;
                        })}
                        {(c.tags ?? []).map((tag) => (
                          <span key={tag} className="chip">{tag}</span>
                        ))}
                      </div>
                    </td>
                    <td className="num" onClick={(e) => e.stopPropagation()}>
                      <Button variant="text" small onClick={() => setEditing(c)}>
                        {t('common.edit')}
                      </Button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <div className="mobile-list">
            {list.map((c) => (
              <div key={c.id} className="mobile-list-item" onClick={() => setSelected(c)}>
                <div className="mobile-list-row" style={{ alignItems: 'center' }}>
                  <div className="row" style={{ gap: 10, alignItems: 'center', minWidth: 0, flex: 1 }}>
                    <Avatar name={contactDisplayName(c)} photoURL={c.photoUrl} size="sm" />
                    <div style={{ minWidth: 0 }}>
                      <div className="ellipsis" style={{ fontWeight: 600 }}>{contactDisplayName(c)}</div>
                      {c.nickname?.trim() && c.nickname.trim() !== c.name.trim() && (
                        <div className="muted xsmall ellipsis">{c.name}</div>
                      )}
                      {c.websiteUrl && (
                        <div className="muted xsmall ellipsis">{c.websiteUrl.replace(/^https?:\/\//, '')}</div>
                      )}
                    </div>
                  </div>
                  <Button
                    variant="text"
                    small
                    icon="edit"
                    onClick={(e) => {
                      e.stopPropagation();
                      setEditing(c);
                    }}
                  >
                    {t('common.edit')}
                  </Button>
                </div>
                {c.ibans[0] && (
                  <div className="small tabular">
                    {formatIban(c.ibans[0].iban)}
                    {c.ibans[0].bankName && <span className="muted xsmall"> ({c.ibans[0].bankName})</span>}
                  </div>
                )}
                {(c.phones[0]?.phone || c.emails[0]?.email) && (
                  <div className="row small muted" style={{ gap: 10, flexWrap: 'wrap' }}>
                    {c.phones[0]?.phone && <span>{c.phones[0].phone}</span>}
                    {c.emails[0]?.email && <span className="ellipsis">{c.emails[0].email}</span>}
                  </div>
                )}
                {((c.communityIds?.length ?? 0) > 0 || (c.tags?.length ?? 0) > 0) && (
                  <div className="row" style={{ gap: 4, flexWrap: 'wrap' }}>
                    {(c.communityIds ?? []).map((cid) => {
                      const comm = communities.data.find((x) => x.id === cid);
                      return comm ? <span key={cid} className="chip">{comm.name}</span> : null;
                    })}
                    {(c.tags ?? []).map((tag) => (
                      <span key={tag} className="chip">{tag}</span>
                    ))}
                  </div>
                )}
              </div>
            ))}
          </div>
        </M3Card>
      )}

      {activeSelected && (
        <ContactDetailModal
          contact={activeSelected}
          communities={communities.data}
          movements={movements.data}
          canCreateMovement={accessibleCommunities.some(
            (c) =>
              c.active &&
              (perms.canContributeCommunity(c.id) ||
                campaigns.data.some((cp) => cp.communityId === c.id && perms.canContributeCampaign(cp))),
          )}
          canSeeAudit={
            profile?.globalRole === 'admin' ||
            profile?.globalRole === 'superadmin' ||
            activeSelected.createdBy === user?.uid
          }
          userName={(uid) => (uid ? people.userName(uid) : '')}
          money={money}
          onClose={() => {
            setSelected(null);
            setDismissedViewParam(true);
            if (viewParam) navigate('/contacts', { replace: true });
          }}
          onEdit={() => {
            const target = activeSelected;
            setSelected(null);
            setDismissedViewParam(true);
            setEditing(target);
          }}
          onCreateMovement={() => setCreatingMovementFor(activeSelected)}
          onSelectMovement={(m) => setSelectedMovement(m)}
        />
      )}
      <MovementDrawer
        movement={selectedMovement}
        campaigns={new Map(campaigns.data.map((c) => [c.id, c]))}
        communities={new Map(communities.data.map((c) => [c.id, c]))}
        onClose={() => setSelectedMovement(null)}
        onEdit={(m) => {
          setSelectedMovement(null);
          setEditingMovement(m);
        }}
      />
      <MovementFormModal
        open={Boolean(creatingMovementFor || editingMovement)}
        onClose={() => {
          setCreatingMovementFor(null);
          setEditingMovement(null);
        }}
        editing={editingMovement}
        communities={communities.data}
        campaigns={campaigns.data}
        initialContactId={creatingMovementFor?.id}
        initialIban={creatingMovementFor?.ibans[0]?.iban ?? ''}
      />
      {activeEditing && (
        <ContactFormModal
          editing={activeEditing === 'new' ? null : activeEditing}
          existing={list}
          communities={accessibleCommunities}
          synced={
            activeEditing !== 'new' && activeEditing.linkedUserId
              ? {
                  name: directory.data.find((x) => x.id === activeEditing.linkedUserId)?.displayName || '',
                  photoUrl: directory.data.find((x) => x.id === activeEditing.linkedUserId)?.photoURL || '',
                  iban: fpById.get(activeEditing.linkedUserId)?.iban || '',
                  email: usersById.get(activeEditing.linkedUserId)?.email || '',
                }
              : undefined
          }
          uid={perms.uid}
          onClose={() => {
            setEditing(null);
            setDismissedEditParam(true);
            const returnTo =
              typeof window !== 'undefined' ? new URLSearchParams(window.location.search).get('returnTo') : null;
            if (returnTo) navigate(returnTo);
          }}
        />
      )}
    </div>
  );
}

function ContactFormModal({
  editing,
  existing,
  communities,
  synced,
  uid,
  onClose,
}: {
  editing: ContactEntry | null;
  existing: ContactEntry[];
  communities: { id: string; name: string }[];
  synced?: { name: string; photoUrl: string; iban: string; email: string };
  uid: string;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const { perms } = useSession();
  const errorMessage = useErrorMessage();
  const [type, setType] = useState<'person' | 'company'>(editing?.type ?? 'person');
  const prefillName =
    typeof window !== 'undefined' ? new URLSearchParams(window.location.search).get('name') ?? '' : '';
  const prefillTaxId =
    typeof window !== 'undefined' ? new URLSearchParams(window.location.search).get('taxId') ?? '' : '';
  const prefillAddress =
    typeof window !== 'undefined' ? new URLSearchParams(window.location.search).get('address') ?? '' : '';
  const prefillCity =
    typeof window !== 'undefined' ? new URLSearchParams(window.location.search).get('city') ?? '' : '';
  const prefillNotes =
    typeof window !== 'undefined' ? new URLSearchParams(window.location.search).get('notes') ?? '' : '';
  const [nickname, setNickname] = useState(editing?.nickname ?? '');
  const [name, setName] = useState(editing?.name ?? prefillName);
  const [taxId, setTaxId] = useState(editing?.taxId ?? prefillTaxId);
  const [address, setAddress] = useState(editing?.address ?? prefillAddress);
  const [city, setCity] = useState(editing?.city ?? prefillCity);
  const [notes, setNotes] = useState(editing?.notes ?? prefillNotes);
  const [websiteUrl, setWebsiteUrl] = useState(editing?.websiteUrl ?? '');
  const [photoUrl, setPhotoUrl] = useState(editing?.photoUrl ?? '');
  const prefillCommunityId =
    typeof window !== 'undefined' ? new URLSearchParams(window.location.search).get('communityId') ?? '' : '';
  const [communityIds, setCommunityIds] = useState<string[]>(
    editing?.communityIds ?? (prefillCommunityId ? [prefillCommunityId] : communities.length === 1 ? [communities[0].id] : []),
  );
  const [tagsText, setTagsText] = useState((editing?.tags ?? []).join(', '));
  const prefillIban =
    typeof window !== 'undefined' ? new URLSearchParams(window.location.search).get('iban') ?? '' : '';
  const [ibans, setIbans] = useState<ContactIban[]>(
    editing?.ibans?.length
      ? editing.ibans
      : [{ label: t('contacts.defaultLabel'), iban: prefillIban, bankName: prefillIban ? guessBankNameFromIban(prefillIban) : '' }],
  );
  const [emails, setEmails] = useState<ContactEmail[]>(
    editing?.emails?.length ? editing.emails : [{ label: t('contacts.defaultLabel'), email: '' }],
  );
  const [phones, setPhones] = useState<ContactPhone[]>(
    editing?.phones?.length ? editing.phones : [{ label: t('contacts.defaultLabel'), phone: '' }],
  );
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function submit() {
    const cleanName = name.trim();
    const rawNickname = nickname.trim();
    const cleanNickname =
      rawNickname && rawNickname.toLocaleLowerCase() === cleanName.toLocaleLowerCase() ? '' : rawNickname;
    if (rawNickname && !cleanNickname) {
      setNickname('');
    }
    const cleanIbans = ibans
      .map((i) => ({ ...i, iban: i.iban.replace(/\s+/g, '').toUpperCase(), label: i.label.trim() || t('contacts.defaultLabel') }))
      .filter((i) => i.iban);

    if (!cleanName) {
      return setError(t('errors.required'));
    }
    for (const item of cleanIbans) {
      if (!isValidIban(item.iban)) return setError(t('errors.ibanInvalid'));
    }

    const others = existing.filter((c) => c.id !== editing?.id);
    if (others.some((c) => c.name.trim().toLowerCase() === cleanName.toLowerCase())) {
      return setError(t('contacts.duplicateName'));
    }
    for (const item of cleanIbans) {
      if (others.some((c) => c.ibans.some((o) => o.iban.replace(/\s+/g, '').toUpperCase() === item.iban))) {
        return setError(t('contacts.duplicateIban'));
      }
    }

    setBusy(true);
    setError(null);
    try {
      const payload = {
        type,
        nickname: cleanNickname.slice(0, 120),
        name: cleanName.slice(0, 120),
        taxId: taxId.trim().toUpperCase().slice(0, 40),
        address: address.trim().slice(0, 200),
        city: city.trim().slice(0, 120),
        notes: notes.trim().slice(0, 1000),
        websiteUrl: websiteUrl.trim().slice(0, 500),
        photoUrl: photoUrl.trim(),
        ibans: cleanIbans,
        emails: emails.map((e) => ({ label: e.label.trim() || t('contacts.defaultLabel'), email: e.email.trim() })).filter((e) => e.email),
        phones: phones.map((p) => ({ label: p.label.trim() || t('contacts.defaultLabel'), phone: p.phone.trim() })).filter((p) => p.phone),
        communityIds,
        tags: tagsText.split(',').map((s) => s.trim()).filter(Boolean),
        updatedAt: serverTimestamp(),
        updatedBy: uid,
      };
      const isVirtualUser = editing?.id.startsWith('user_');
      if (editing && !isVirtualUser) {
        await updateDoc(doc(db, 'contacts', editing.id), payload);
      } else {
        const created = await addDoc(col.contacts(), {
          ...payload,
          ...(editing?.linkedUserId ? { linkedUserId: editing.linkedUserId } : {}),
          createdAt: serverTimestamp(),
          createdBy: uid,
        });
        const movementId =
          typeof window !== 'undefined' ? new URLSearchParams(window.location.search).get('movementId') : null;
        if (movementId) {
          await updateDoc(doc(db, 'ledger_movements', movementId), {
            contactId: created.id,
            iban: cleanIbans[0]?.iban ?? null,
            updatedAt: serverTimestamp(),
            updatedBy: uid,
          });
        }
      }
      onClose();
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  }

  const nicknameSameAsName = Boolean(
    nickname.trim() && name.trim() && nickname.trim().toLocaleLowerCase() === name.trim().toLocaleLowerCase(),
  );

  return (
    <M3Modal open wide onClose={onClose} title={editing ? t('contacts.edit') : t('contacts.new')}>
      <div className="form">
        <div className="form-grid">
          <Field label={t('contacts.type')}>
            <select value={type} onChange={(e) => setType(e.target.value as 'person' | 'company')}>
              <option value="person">{t('contacts.person')}</option>
              <option value="company">{t('contacts.company')}</option>
            </select>
          </Field>
          <Field label={t('contacts.nickname')}>
            <input
              value={nickname}
              maxLength={120}
              className={nicknameSameAsName ? 'field-required-error' : undefined}
              placeholder={t('contacts.nicknamePlaceholder')}
              onChange={(e) => setNickname(e.target.value)}
            />
            {nicknameSameAsName && <ErrorText message={t('contacts.nicknameSameAsName')} />}
          </Field>
        </div>
        <Field label={type === 'company' ? t('contacts.entityName') : t('contacts.personName')}>
          <input value={name} maxLength={120} disabled={Boolean(synced?.name)} onChange={(e) => setName(e.target.value)} />
        </Field>
        {!synced?.photoUrl && (
          <CommunityImageField label={t('contacts.photo')} value={photoUrl} onChange={setPhotoUrl} />
        )}
        <div className="form-grid">
          <Field label={t('campaigns.websiteUrl')}>
            <input type="url" value={websiteUrl} placeholder="https://..." onChange={(e) => setWebsiteUrl(e.target.value)} />
          </Field>
          <Field label={`${t('contacts.label')} (tags)`}>
            <input
              value={tagsText}
              placeholder="tag1, tag2..."
              onChange={(e) => setTagsText(e.target.value)}
            />
          </Field>
        </div>
        {communities.length > 0 && (
          <Field label={t('contacts.label')}>
            <div className="row" style={{ gap: 8, flexWrap: 'wrap' }}>
              {communities.map((c) => {
                const checked = communityIds.includes(c.id);
                return (
                  <label key={c.id} className="row" style={{ gap: 4, cursor: 'pointer' }}>
                    <input
                      type="checkbox"
                      checked={checked}
                      onChange={() =>
                        setCommunityIds(checked ? communityIds.filter((id) => id !== c.id) : [...communityIds, c.id])
                      }
                    />
                    <span className="small">{c.name}</span>
                  </label>
                );
              })}
            </div>
          </Field>
        )}
        <div className="form-grid">
          <Field label={t('contacts.taxId')}>
            <input
              value={taxId}
              className="tabular"
              placeholder="B12345678"
              onChange={(e) => setTaxId(e.target.value)}
            />
          </Field>
          <Field label={t('contacts.address')}>
            <input
              value={address}
              placeholder="Rúa..."
              onChange={(e) => setAddress(e.target.value)}
            />
          </Field>
          <Field label={t('contacts.city')}>
            <input
              value={city}
              placeholder="32004 Ourense"
              onChange={(e) => setCity(e.target.value)}
            />
          </Field>
        </div>
        <Field label={t('contacts.notes')}>
          <textarea
            rows={2}
            value={notes}
            maxLength={1000}
            placeholder={t('contacts.notesPlaceholder')}
            onChange={(e) => setNotes(e.target.value)}
          />
        </Field>

        <div className="stack" style={{ gap: 8 }}>
          <div className="row between">
            <span className="small" style={{ fontWeight: 600 }}>{t('contacts.iban')}</span>
            {ibans.length < 2 && (
              <Button type="button" variant="text" small icon="add" onClick={() => setIbans([...ibans, { label: t('contacts.secondaryLabel'), iban: '', bankName: '' }])}>
                {t('contacts.add')}
              </Button>
            )}
          </div>
          {ibans.map((item, idx) => (
            <div key={idx} className="grid-2" style={{ gap: 8 }}>
              <input
                placeholder="ES00 0000 0000 0000 0000 0000"
                value={item.iban}
                disabled={idx === 0 && Boolean(synced?.iban)}
                onChange={(e) => {
                  const val = e.target.value;
                  const guessed = guessBankNameFromIban(val);
                  setIbans(ibans.map((x, i) => (i === idx ? { ...x, iban: val, bankName: x.bankName || guessed } : x)));
                }}
              />
              <input
                placeholder={t('contacts.label')}
                value={item.label}
                onChange={(e) => setIbans(ibans.map((x, i) => (i === idx ? { ...x, label: e.target.value } : x)))}
              />
              <input
                placeholder={t('contacts.bankName')}
                value={item.bankName ?? ''}
                onChange={(e) => setIbans(ibans.map((x, i) => (i === idx ? { ...x, bankName: e.target.value } : x)))}
              />
            </div>
          ))}
        </div>

        <div className="stack" style={{ gap: 8 }}>
          <div className="row between">
            <span className="small" style={{ fontWeight: 600 }}>{t('auth.email')}</span>
            {emails.length < 2 && (
              <Button type="button" variant="text" small icon="add" onClick={() => setEmails([...emails, { label: t('contacts.secondaryLabel'), email: '' }])}>
                {t('contacts.add')}
              </Button>
            )}
          </div>
          {emails.map((item, idx) => (
            <div key={idx} className="grid-2" style={{ gap: 8 }}>
              <input
                type="email"
                placeholder="email@..."
                value={item.email}
                disabled={idx === 0 && Boolean(synced?.email)}
                onChange={(e) => setEmails(emails.map((x, i) => (i === idx ? { ...x, email: e.target.value } : x)))}
              />
              <input
                placeholder={t('contacts.label')}
                value={item.label}
                onChange={(e) => setEmails(emails.map((x, i) => (i === idx ? { ...x, label: e.target.value } : x)))}
              />
            </div>
          ))}
        </div>

        <div className="stack" style={{ gap: 8 }}>
          <div className="row between">
            <span className="small" style={{ fontWeight: 600 }}>{t('contacts.phone')}</span>
            {phones.length < 2 && (
              <Button type="button" variant="text" small icon="add" onClick={() => setPhones([...phones, { label: t('contacts.secondaryLabel'), phone: '' }])}>
                {t('contacts.add')}
              </Button>
            )}
          </div>
          {phones.map((item, idx) => (
            <div key={idx} className="grid-2" style={{ gap: 8 }}>
              <input
                type="tel"
                placeholder="+34..."
                value={item.phone}
                onChange={(e) => setPhones(phones.map((x, i) => (i === idx ? { ...x, phone: e.target.value } : x)))}
              />
              <input
                placeholder={t('contacts.label')}
                value={item.label}
                onChange={(e) => setPhones(phones.map((x, i) => (i === idx ? { ...x, label: e.target.value } : x)))}
              />
            </div>
          ))}
        </div>

        <ErrorText message={error} />
        {editing && (perms.rank === 'superadmin' || perms.rank === 'admin' || editing.createdBy === uid) && (
          <div className="small muted" style={{ borderTop: '1px solid var(--outline)', paddingTop: 8 }}>
            <div>
              {t('information.lastUpdate')}: {editing.updatedBy ?? editing.createdBy}
              {editing.updatedAt?.toDate ? ` · ${editing.updatedAt.toDate().toLocaleString()}` : ''}
            </div>
            <div>
              {t('movements.createdBy')}: {editing.createdBy}
              {editing.createdAt?.toDate ? ` · ${editing.createdAt.toDate().toLocaleString()}` : ''}
            </div>
          </div>
        )}
        <div className="row end" style={{ gap: 8 }}>
          <Button type="button" variant="text" onClick={onClose} disabled={busy}>
            {t('common.cancel')}
          </Button>
          <Button type="button" variant="filled" onClick={() => void submit()} disabled={busy}>
            {busy ? t('common.saving') : t('common.save')}
          </Button>
        </div>
      </div>
    </M3Modal>
  );
}

function ContactDetailModal({
  contact,
  communities,
  movements,
  canCreateMovement,
  canSeeAudit,
  userName,
  money,
  onClose,
  onEdit,
  onCreateMovement,
  onSelectMovement,
}: {
  contact: ContactEntry;
  communities: Community[];
  movements: LedgerMovementL2L3[];
  canCreateMovement: boolean;
  canSeeAudit: boolean;
  userName: (uid?: string | null) => string;
  money: { formatSigned: (cents: number) => string };
  onClose: () => void;
  onEdit: () => void;
  onCreateMovement: () => void;
  onSelectMovement: (m: LedgerMovementL2L3) => void;
}) {
  const { t, i18n } = useTranslation();
  const locale = i18n.language;
  const [fullscreen, setFullscreen] = useState(false);
  const [qrUrl, setQrUrl] = useState<string>('');

  const associatedMovements = useMemo(() => {
    const contactIbans = new Set(
      contact.ibans.map((i) => i.iban.replace(/\s+/g, '').toUpperCase()).filter(Boolean),
    );
    return movements
      .filter((m) => {
        if (m.contactId === contact.id) return true;
        if (contact.linkedUserId && m.payerType === 'user' && m.payerId === contact.linkedUserId) return true;
        if (m.iban && contactIbans.has(m.iban.replace(/\s+/g, '').toUpperCase())) return true;
        return false;
      })
      .sort((a, b) => b.date.localeCompare(a.date));
  }, [contact, movements]);

  useEffect(() => {
    let active = true;
    const vcard = buildContactVCard(contact);
    void QRCode.toDataURL(vcard, { width: 180, margin: 1 })
      .then((url) => {
        if (active) setQrUrl(url);
      })
      .catch(() => {
        if (active) setQrUrl('');
      });
    return () => {
      active = false;
    };
  }, [contact]);

  return (
    <M3Modal
      open
      wide
      fullscreen={fullscreen}
      mobileFullscreen
      onClose={onClose}
      title={contactDisplayName(contact)}
      headerActions={
        <span className="contact-fullscreen-toggle">
          <IconButton
            icon={fullscreen ? 'fullscreen_exit' : 'fullscreen'}
            label={fullscreen ? t('contacts.exitFullscreen') : t('contacts.fullscreen')}
            onClick={() => setFullscreen((f) => !f)}
          />
        </span>
      }
    >
      <div className="stack" style={{ gap: 20 }}>
        {canCreateMovement && (
          <div className="row" style={{ gap: 8, justifyContent: 'flex-end', flexWrap: 'wrap' }}>
            <Button type="button" variant="tonal" icon="add_card" onClick={onCreateMovement}>
              {t('contacts.newMovement')}
            </Button>
          </div>
        )}

        <div className={`contact-detail-grid${fullscreen ? ' is-fullscreen' : ''}`}>
          <div className="stack" style={{ gap: 16 }}>
            <div style={{ display: 'flex', justifyContent: 'center', width: '100%' }}>
              {contact.photoUrl ? (
                <img
                  src={contact.photoUrl}
                  alt={contact.name}
                  style={{
                    width: '100%',
                    maxHeight: 260,
                    objectFit: 'contain',
                    borderRadius: 16,
                    border: '1px solid var(--outline)',
                    background: 'var(--surface-2)',
                    padding: contact.type === 'company' ? 16 : 0,
                  }}
                />
              ) : (
                <Avatar name={contact.name} size="lg" />
              )}
            </div>
            <div className="stack" style={{ gap: 12, fontSize: '0.95rem', lineHeight: 1.45 }}>
              {contact.nickname?.trim() && contact.nickname.trim() !== contact.name.trim() && (
                <div>
                  <div className="muted small">
                    {contact.type === 'company' ? t('contacts.entityName') : t('contacts.personName')}
                  </div>
                  <div>{contact.name}</div>
                </div>
              )}
              <div>
                <div className="muted small">{t('contacts.type')}</div>
                <div>{contact.type === 'company' ? t('contacts.company') : t('contacts.person')}</div>
              </div>
              {contact.websiteUrl && (
                <div>
                  <div className="muted small">{t('campaigns.websiteUrl')}</div>
                  <a href={contact.websiteUrl} target="_blank" rel="noreferrer">
                    {contact.websiteUrl}
                  </a>
                </div>
              )}
              {contact.ibans.length > 0 && (
                <div>
                  <div className="muted small">{t('contacts.iban')}</div>
                  {contact.ibans.map((i, idx) => (
                    <div key={idx} className="tabular">
                      {i.label}: {formatIban(i.iban)}
                      {i.bankName ? ` (${i.bankName})` : ''}
                    </div>
                  ))}
                </div>
              )}
              {(contact.taxId || contact.address || contact.city) && (
                <div>
                  <div className="muted small">{t('contacts.billingData')}</div>
                  {contact.taxId && <div className="tabular">{t('contacts.taxId')}: {contact.taxId}</div>}
                  {contact.address && <div>{contact.address}</div>}
                  {contact.city && <div>{contact.city}</div>}
                </div>
              )}
              {contact.notes && (
                <div>
                  <div className="muted small">{t('contacts.notes')}</div>
                  <div style={{ whiteSpace: 'pre-wrap' }}>{contact.notes}</div>
                </div>
              )}
              {contact.phones.some((p) => p.phone) && (
                <div>
                  <div className="muted small">{t('contacts.phone')}</div>
                  {contact.phones.filter((p) => p.phone).map((p, idx) => (
                    <div key={idx}>
                      {p.label}: {p.phone}
                    </div>
                  ))}
                </div>
              )}
              {contact.emails.some((e) => e.email) && (
                <div>
                  <div className="muted small">{t('auth.email')}</div>
                  {contact.emails.filter((e) => e.email).map((e, idx) => (
                    <div key={idx}>
                      {e.label}: {e.email}
                    </div>
                  ))}
                </div>
              )}
              {((contact.communityIds?.length ?? 0) > 0 || (contact.tags?.length ?? 0) > 0) && (
                <div className="row" style={{ gap: 6, flexWrap: 'wrap' }}>
                  {(contact.communityIds ?? []).map((cid) => {
                    const comm = communities.find((x) => x.id === cid);
                    return comm ? <span key={cid} className="chip">{comm.name}</span> : null;
                  })}
                  {(contact.tags ?? []).map((tag) => (
                    <span key={tag} className="chip">{tag}</span>
                  ))}
                </div>
              )}
            </div>
          </div>

          <div className="stack" style={{ gap: 10 }}>
            <div style={{ fontWeight: 600 }}>
              {t('contacts.movementsTitle')} ({associatedMovements.length})
            </div>
            {associatedMovements.length === 0 ? (
              <div className="small muted">{t('contacts.movementsEmpty')}</div>
            ) : (
              <div className="table-wrap" style={{ maxHeight: fullscreen ? 420 : 240, overflowY: 'auto' }}>
                <table>
                  <thead>
                    <tr>
                      <th>{t('common.date')}</th>
                      <th>{t('bank.concept')}</th>
                      <th className="num">{t('common.amount')}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {associatedMovements.map((m) => (
                      <tr key={m.id} className="clickable" onClick={() => onSelectMovement(m)}>
                        <td className="small" style={{ whiteSpace: 'nowrap' }}>{formatDate(m.date, locale)}</td>
                        <td className="small">{m.title || m.description}</td>
                        <td className={`num small ${m.type === 'income' ? 'pos' : 'neg'}`}>
                          {money.formatSigned(m.type === 'income' ? m.amountCents : -m.amountCents)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </div>

        <div
          className="stack"
          style={{
            gap: 12,
            padding: 14,
            borderRadius: 12,
            border: '1px solid var(--outline)',
            background: 'var(--surface-container-low, rgba(0,0,0,0.02))',
          }}
        >
          <div style={{ fontWeight: 600 }}>{t('contacts.vcardTitle')}</div>
          <div className="row" style={{ gap: 16, alignItems: 'center', flexWrap: 'wrap' }}>
            {qrUrl && (
              <img
                src={qrUrl}
                alt={`vCard QR ${contact.name}`}
                style={{ width: 140, height: 140, borderRadius: 10, background: '#fff', padding: 6 }}
              />
            )}
            <div className="stack" style={{ gap: 8, flex: 1, minWidth: 200 }}>
              <div className="small muted">{t('contacts.vcardHint')}</div>
              <div className="row" style={{ gap: 8, flexWrap: 'wrap' }}>
                <Button type="button" variant="outlined" icon="download" onClick={() => downloadContactVCard(contact)}>
                  {t('contacts.downloadVcf')}
                </Button>
                <Button type="button" variant="tonal" icon="person_add" onClick={() => void addContactToDevice(contact)}>
                  {t('contacts.addToContacts')}
                </Button>
              </div>
            </div>
          </div>
        </div>

        {canSeeAudit && (
          <div className="stack xsmall muted" style={{ gap: 4 }}>
            <div>
              {t('information.lastUpdate')}: {userName(contact.updatedBy ?? contact.createdBy) || t('common.unknown')}
              {contact.updatedAt?.toDate ? ` · ${contact.updatedAt.toDate().toLocaleString()}` : ''}
            </div>
            <div>
              {t('movements.createdBy')}: {userName(contact.createdBy) || t('common.unknown')}
              {contact.createdAt?.toDate ? ` · ${contact.createdAt.toDate().toLocaleString()}` : ''}
            </div>
          </div>
        )}

        <div className="row end" style={{ gap: 8 }}>
          <Button type="button" variant="text" onClick={onClose}>
            {t('common.close')}
          </Button>
          <Button type="button" variant="filled" icon="edit" onClick={onEdit}>
            {t('common.edit')}
          </Button>
        </div>
      </div>
    </M3Modal>
  );
}
