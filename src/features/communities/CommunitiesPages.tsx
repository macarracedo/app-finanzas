import { useMemo, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { addDoc, serverTimestamp, updateDoc } from 'firebase/firestore';
import { CommunityImageField } from './CommunityImageField';
import { useResolvedTheme } from '../../lib/theme';
import { deriveDarkAccent, deriveLightAccent, isValidHexColor, resolveAccentColor } from '../../lib/color';
import { getDefaultViewMode, type ViewMode } from '../../lib/viewMode';
import {
  col,
  ref,
  useAccessibleCampaigns,
  useAccessibleMovements,
  useBillingConfig,
  useCommunities,
  useCommunityCampaigns,
  useCommunityMovements,
  useVisibleCommunities,
} from '../../data';
import {
  getOrgInvoiceLanguages,
  INVOICE_LANGUAGES,
  normalizeLangList,
  type InvoiceLanguage,
} from '../documents/invoiceLang';
import { useErrorMessage, useSession } from '../../session';
import { formatDate } from '../../lib/format';
import { Button, EmptyState, ErrorText, Field, Icon, Loading, M3Card, M3Modal, Stat, StatusChip } from '../../ui';
import type { Community, LedgerMovementL2L3 } from '../../types';
import { CampaignStatusChip } from '../ledger/chips';
import { signedCents, totals } from '../ledger/service';
import MovementTable from '../ledger/MovementTable';
import MovementFormModal from '../ledger/MovementFormModal';
import MovementDrawer from '../ledger/MovementDrawer';
import CampaignFormModal from '../campaigns/CampaignFormModal';

export function CommunitiesPage() {
  const resolvedTheme = useResolvedTheme();
  const [view, setView] = useState<ViewMode>(() => getDefaultViewMode());
  const { t } = useTranslation();
  const { labels, money, perms } = useSession();
  const communities = useVisibleCommunities();
  const movements = useAccessibleMovements();
  const [form, setForm] = useState<{ editing: Community | null } | null>(null);
  const errorMessage = useErrorMessage();
  const [error, setError] = useState<string | null>(null);
  const navigate = useNavigate();

  const balances = useMemo(() => {
    const m = new Map<string, { balance: number; count: number }>();
    for (const x of movements.data) {
      const b = m.get(x.communityId) ?? { balance: 0, count: 0 };
      b.balance += signedCents(x);
      b.count += 1;
      m.set(x.communityId, b);
    }
    return m;
  }, [movements.data]);

  if (communities.loading) return <Loading />;

  return (
    <div className="page">
      <div className="page-header">
        <div>
          <h1>{labels.communities}</h1>
          <div className="subtitle">
            {t('communities.subtitle', { community: labels.communityLower, campaigns: labels.campaignsLower })}
          </div>
        </div>
        <div className="row" style={{ gap: 10, marginLeft: 'auto' }}>
          {perms.canManageCommunities && (
            <Button variant="filled" icon="add" onClick={() => setForm({ editing: null })}>
              {t('communities.create', { community: labels.communityLower })}
            </Button>
          )}
          <div
            role="group"
            aria-label={t('profile.viewModeTitle')}
            style={{
              display: 'inline-flex',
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
      <ErrorText message={communities.error ?? error} />
      {communities.data.length === 0 ? (
        <M3Card>
          <EmptyState
            title={t('communities.emptyTitle', { communities: labels.communitiesLower })}
            text={perms.canManageCommunities ? t('communities.emptyText') : undefined}
            icon="diversity_3"
          />
        </M3Card>
      ) : view === 'table' ? (
        <M3Card>
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>{t('common.name')}</th>
                  <th>{t('common.description')}</th>
                  <th className="num">{t('dashboard.bankBalance')}</th>
                  <th>{t('common.status')}</th>
                  {perms.canManageCommunities && <th />}
                </tr>
              </thead>
              <tbody>
                {communities.data.map((c) => {
                  const b = balances.get(c.id) ?? { balance: 0, count: 0 };
                  const logo = resolvedTheme === 'dark' ? c.logoNegativeUrl || c.logoUrl : c.logoUrl;
                  return (
                    <tr
                      key={c.id}
                      style={{ cursor: 'pointer' }}
                      onClick={() => navigate(`/communities/${c.id}`)}
                    >
                      <td>
                        <span className="row" style={{ gap: 10, alignItems: 'center' }}>
                          {logo && (
                            <img
                              src={logo}
                              alt=""
                              style={{ width: 24, height: 24, objectFit: 'contain', borderRadius: 4 }}
                            />
                          )}
                          <span style={{ fontWeight: 500 }}>{c.name}</span>
                        </span>
                      </td>
                      <td className="muted small">{c.description}</td>
                      <td className={`num ${b.balance < 0 ? 'neg' : ''}`}>{money.format(b.balance)}</td>
                      <td>
                        {!c.active ? <StatusChip>{t('communities.inactive')}</StatusChip> : <span className="small muted">{t('communities.movements', { count: b.count })}</span>}
                      </td>
                      {perms.canManageCommunities && (
                        <td className="num" onClick={(e) => e.stopPropagation()}>
                          <Button variant="text" small onClick={() => setForm({ editing: c })}>
                            {t('common.edit')}
                          </Button>
                          <Button
                            variant="text"
                            small
                            onClick={() =>
                              void updateDoc(ref.community(c.id), { active: !c.active }).catch((e) => setError(errorMessage(e)))
                            }
                          >
                            {c.active ? t('communities.deactivate') : t('communities.reactivate')}
                          </Button>
                        </td>
                      )}
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </M3Card>
      ) : (
        <div className="grid-cards">
          {communities.data.map((c) => {
            const b = balances.get(c.id) ?? { balance: 0, count: 0 };
            const logo = resolvedTheme === 'dark' ? c.logoNegativeUrl || c.logoUrl : c.logoUrl;
            const cardAccent = resolveAccentColor(resolvedTheme, c.primaryColor, c.primaryColorDark);
            return (
              <div
                key={c.id}
                style={{
                  display: 'flex',
                  height: '100%',
                  ...(cardAccent
                    ? { border: `2px solid ${cardAccent}`, borderRadius: 'var(--radius-card)' }
                    : {}),
                }}
              >
                <M3Card
                  onClick={() => navigate(`/communities/${c.id}`)}
                  className="full-height-card"
                  title={
                    <span className="row" style={{ gap: 10, alignItems: 'center' }}>
                      {logo && (
                        <img
                          src={logo}
                          alt=""
                          style={{ width: 28, height: 28, objectFit: 'contain', borderRadius: 6 }}
                        />
                      )}
                      <span>{c.name}</span>
                    </span>
                  }
                  actions={!c.active ? <StatusChip>{t('communities.inactive')}</StatusChip> : undefined}
                >
                <p className="muted small" style={{ minHeight: 20, margin: '0 0 12px' }}>
                  {c.description}
                </p>
                <div className={`stat-value ${b.balance < 0 ? 'neg' : ''}`}>{money.format(b.balance)}</div>
                <div className="row" style={{ justifyContent: 'space-between' }}>
                  <span className="muted xsmall">{t('communities.movements', { count: b.count })}</span>
                  {perms.canManageCommunities && (
                    <span className="row" style={{ gap: 0 }} onClick={(e) => e.stopPropagation()}>
                      <Button variant="text" small onClick={() => setForm({ editing: c })}>
                        {t('common.edit')}
                      </Button>
                      <Button
                        variant="text"
                        small
                        onClick={() =>
                          void updateDoc(ref.community(c.id), { active: !c.active }).catch((e) => setError(errorMessage(e)))
                        }
                      >
                        {c.active ? t('communities.deactivate') : t('communities.reactivate')}
                      </Button>
                    </span>
                  )}
                </div>
                </M3Card>
              </div>
            );
          })}
        </div>
      )}
      <CommunityFormModal open={!!form} editing={form?.editing ?? null} onClose={() => setForm(null)} />
    </div>
  );
}

function CommunityFormModal({ open, editing, onClose }: { open: boolean; editing: Community | null; onClose: () => void }) {
  if (!open) return null;
  return <CommunityForm editing={editing} onClose={onClose} />;
}

function CommunityForm({ editing, onClose }: { editing: Community | null; onClose: () => void }) {
  const { t } = useTranslation();
  const { labels, perms, settings } = useSession();
  const billingConfig = useBillingConfig();
  const errorMessage = useErrorMessage();
  const [name, setName] = useState(editing?.name ?? '');
  const [description, setDescription] = useState(editing?.description ?? '');
  const [logoUrl, setLogoUrl] = useState(editing?.logoUrl ?? '');
  const [logoNegativeUrl, setLogoNegativeUrl] = useState(editing?.logoNegativeUrl ?? '');
  const [primaryColor, setPrimaryColor] = useState(editing?.primaryColor ?? '');
  const [primaryColorDark, setPrimaryColorDark] = useState(editing?.primaryColorDark ?? '');
  const [extraLangs, setExtraLangs] = useState<InvoiceLanguage[]>(() => normalizeLangList(editing?.invoiceLanguages));
  const [defaultLang, setDefaultLang] = useState<InvoiceLanguage | ''>(editing?.defaultInvoiceLanguage ?? '');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const { available: orgAvailable, defaultLang: orgDefault } = useMemo(
    () => getOrgInvoiceLanguages(billingConfig.data, settings),
    [billingConfig.data, settings],
  );
  const allCommunityLangs = useMemo(() => {
    const combined: InvoiceLanguage[] = [...orgAvailable];
    for (const code of extraLangs) {
      if (!combined.includes(code)) combined.push(code);
    }
    return combined;
  }, [orgAvailable, extraLangs]);

  const toggleExtraLang = (code: InvoiceLanguage) => {
    if (orgAvailable.includes(code)) return;
    setExtraLangs((prev) => {
      const next = prev.includes(code) ? prev.filter((l) => l !== code) : [...prev, code];
      if (!next.includes(defaultLang as InvoiceLanguage) && !orgAvailable.includes(defaultLang as InvoiceLanguage)) {
        setDefaultLang('');
      }
      return next;
    });
  };

  async function submit() {
    if (!name.trim()) return setError(t('errors.required'));
    setBusy(true);
    try {
      const cleanedExtras = extraLangs.filter((c) => !orgAvailable.includes(c));
      const validDefault =
        defaultLang && (orgAvailable.includes(defaultLang) || cleanedExtras.includes(defaultLang))
          ? defaultLang
          : '';
      const data = {
        name: name.trim().slice(0, 80),
        description: description.trim().slice(0, 500),
        logoUrl: logoUrl.trim(),
        logoNegativeUrl: logoNegativeUrl.trim(),
        primaryColor: primaryColor.trim().slice(0, 20),
        primaryColorDark: primaryColorDark.trim().slice(0, 20),
        invoiceLanguages: cleanedExtras,
        defaultInvoiceLanguage: validDefault,
      };
      if (editing) await updateDoc(ref.community(editing.id), data);
      else
        await addDoc(col.communities(), {
          ...data,
          active: true,
          isDefault: false,
          createdAt: serverTimestamp(),
          createdBy: perms.uid,
        });
      onClose();
    } catch (e) {
      setError(errorMessage(e));
      setBusy(false);
    }
  }

  return (
    <M3Modal
      open
      icon="diversity_3"
      title={
        editing
          ? t('communities.editTitle', { community: labels.communityLower })
          : t('communities.create', { community: labels.communityLower })
      }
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
        <Field label={t('common.name')}>
          <input value={name} maxLength={80} placeholder={t('communities.namePlaceholder')} onChange={(e) => setName(e.target.value)} />
        </Field>
        <Field label={t('common.description')}>
          <textarea value={description} maxLength={500} onChange={(e) => setDescription(e.target.value)} />
        </Field>
        <div className={logoUrl.trim() ? 'grid-2' : undefined} style={{ gap: 12 }}>
          <CommunityImageField
            label={t('communities.logoPositive')}
            value={logoUrl}
            onChange={setLogoUrl}
          />
          {logoUrl.trim() && (
            <CommunityImageField
              label={t('communities.logoNegative')}
              value={logoNegativeUrl}
              onChange={setLogoNegativeUrl}
            />
          )}
        </div>
        <Field label={t('setup.primaryColor')}>
          <div className="row" style={{ gap: 8 }}>
            <input
              type="color"
              value={primaryColor || '#1a73e8'}
              onChange={(e) => {
                const next = e.target.value.toUpperCase();
                setPrimaryColor(next);
                setPrimaryColorDark(deriveDarkAccent(next));
              }}
              style={{ width: 44, height: 36, padding: 2 }}
            />
            <input
              value={primaryColor}
              maxLength={20}
              placeholder="#1a73e8"
              onChange={(e) => {
                const next = e.target.value;
                setPrimaryColor(next);
                if (isValidHexColor(next)) setPrimaryColorDark(deriveDarkAccent(next));
              }}
            />
            {logoUrl.trim() && (
              <Button
                type="button"
                variant="outlined"
                small
                onClick={() => {
                  const img = new Image();
                  img.crossOrigin = 'anonymous';
                  img.onload = () => {
                    const canvas = document.createElement('canvas');
                    const size = 48;
                    canvas.width = size;
                    canvas.height = size;
                    const ctx = canvas.getContext('2d');
                    if (!ctx) return;
                    ctx.drawImage(img, 0, 0, size, size);
                    try {
                      const data = ctx.getImageData(0, 0, size, size).data;
                      const counts = new Map<string, number>();
                      for (let i = 0; i < data.length; i += 4) {
                        const r = data[i], g = data[i + 1], b = data[i + 2], a = data[i + 3];
                        if (a < 128) continue;
                        // Skip near-white and near-black pixels
                        if ((r > 235 && g > 235 && b > 235) || (r < 20 && g < 20 && b < 20)) continue;
                        const qr = Math.round(r / 16) * 16;
                        const qg = Math.round(g / 16) * 16;
                        const qb = Math.round(b / 16) * 16;
                        const hex = `#${[qr, qg, qb].map((v) => Math.min(255, v).toString(16).padStart(2, '0')).join('')}`;
                        counts.set(hex, (counts.get(hex) ?? 0) + 1);
                      }
                      let best = '';
                      let bestCount = 0;
                      for (const [hex, count] of counts) {
                        if (count > bestCount) {
                          best = hex;
                          bestCount = count;
                        }
                      }
                      if (best) {
                        const upper = best.toUpperCase();
                        setPrimaryColor(upper);
                        setPrimaryColorDark(deriveDarkAccent(upper));
                      }
                    } catch {
                      // CORS-tainted external image
                    }
                  };
                  img.src = logoUrl.trim();
                }}
              >
                {t('communities.extractFromLogo')}
              </Button>
            )}
          </div>
        </Field>
        <Field label={t('setup.primaryColorDark')} hint={t('setup.primaryColorDarkHint')}>
          <div className="row" style={{ gap: 8 }}>
            <input
              type="color"
              value={primaryColorDark || '#8ab4f8'}
              onChange={(e) => {
                const next = e.target.value.toUpperCase();
                setPrimaryColorDark(next);
                setPrimaryColor(deriveLightAccent(next));
              }}
              style={{ width: 44, height: 36, padding: 2 }}
            />
            <input
              value={primaryColorDark}
              maxLength={20}
              placeholder="#8ab4f8"
              onChange={(e) => {
                const next = e.target.value;
                setPrimaryColorDark(next);
                if (isValidHexColor(next)) setPrimaryColor(deriveLightAccent(next));
              }}
            />
          </div>
        </Field>
        <div className="form-grid">
          <Field label={t('billingSettings.communityLanguages')} hint={t('billingSettings.communityLanguagesHint')}>
            <div className="row" style={{ gap: 12, flexWrap: 'wrap' }}>
              {INVOICE_LANGUAGES.map((lang) => {
                const inherited = orgAvailable.includes(lang.code);
                const checked = inherited || extraLangs.includes(lang.code);
                return (
                  <label key={lang.code} className="row small" style={{ gap: 6, cursor: inherited ? 'default' : 'pointer' }}>
                    <input
                      type="checkbox"
                      checked={checked}
                      disabled={inherited}
                      onChange={() => toggleExtraLang(lang.code)}
                    />
                    <span>
                      {lang.label}
                      {inherited ? ` (${t('billingSettings.inherited')})` : ''}
                    </span>
                  </label>
                );
              })}
            </div>
          </Field>
          <Field label={t('billingSettings.defaultLanguage')}>
            <select value={defaultLang} onChange={(e) => setDefaultLang(e.target.value as InvoiceLanguage | '')}>
              <option value="">
                {t('billingSettings.inheritOrgDefault', {
                  lang: INVOICE_LANGUAGES.find((l) => l.code === orgDefault)?.label ?? orgDefault,
                })}
              </option>
              {INVOICE_LANGUAGES.filter((l) => allCommunityLangs.includes(l.code)).map((lang) => (
                <option key={lang.code} value={lang.code}>
                  {lang.label}
                </option>
              ))}
            </select>
          </Field>
        </div>
        <ErrorText message={error} />
      </div>
    </M3Modal>
  );
}

export function CommunityDetail() {
  const { id = '' } = useParams();
  const { t } = useTranslation();
  const { labels, money, locale, perms } = useSession();
  const navigate = useNavigate();
  const communities = useCommunities();
  const community = communities.data.find((c) => c.id === id) ?? null;
  const readable = perms.canReadCommunity(id);
  const scope = { communityId: id, campaignId: null };
  const movements = useCommunityMovements(perms.canIn(scope, 'movements.read') ? id : '');
  const campaigns = useCommunityCampaigns(perms.canIn(scope, 'campaigns.read') ? id : '');
  const allCampaigns = useAccessibleCampaigns();
  const [movementForm, setMovementForm] = useState<{ editing: LedgerMovementL2L3 | null } | null>(null);
  const [openId, setOpenId] = useState<string | null>(null);
  const [creatingCampaign, setCreatingCampaign] = useState(false);

  const campaignsMap = useMemo(() => new Map(campaigns.data.map((c) => [c.id, c])), [campaigns.data]);
  const communitiesMap = useMemo(() => new Map(communities.data.map((c) => [c.id, c])), [communities.data]);
  const byCampaign = useMemo(() => {
    const m = new Map<string, number>();
    movements.data.forEach((x) => x.campaignId && m.set(x.campaignId, (m.get(x.campaignId) ?? 0) + signedCents(x)));
    return m;
  }, [movements.data]);

  if (communities.loading || movements.loading) return <Loading />;
  if (!community || !readable) return <ErrorText message={t('errors.notFound')} />;

  const all = totals(movements.data);
  const level2 = totals(movements.data.filter((m) => m.level === 2));
  const opened = movements.data.find((m) => m.id === openId) ?? null;
  const canContribute =
    perms.canContributeCommunity(id) || campaigns.data.some((c) => perms.canContributeCampaign(c));

  return (
    <div className="page">
      <div className="breadcrumb">
        <Link to="/communities">{labels.communities}</Link>
      </div>
      <div className="page-header">
        <div>
          <div className="row">
            <h1>{community.name}</h1>
            {!community.active && <StatusChip>{t('communities.inactive')}</StatusChip>}
          </div>
          {community.description && <div className="subtitle">{community.description}</div>}
        </div>
      </div>
      <ErrorText message={movements.error ?? campaigns.error} />
      <div className="stats">
        <Stat label={t('flow.incomes')} value={money.format(all.income)} tone="pos" icon="south_west" />
        <Stat label={t('flow.expenses')} value={money.format(all.expense)} tone="neg" icon="north_east" />
        <Stat label={t('flow.balance')} value={money.format(all.balance)} tone={all.balance < 0 ? 'neg' : undefined} icon="account_balance_wallet" />
        <Stat
          label={t('movements.level2')}
          value={money.format(level2.balance)}
          icon="layers"
          sub={t('movements.filterL2', { community: labels.community })}
        />
      </div>

      <section className="section">
        <div className="section-head">
          <h2>{labels.campaigns}</h2>
          {perms.canCreateCampaign(id) && community.active && (
            <Button variant="tonal" small icon="add" onClick={() => setCreatingCampaign(true)}>
              {t('campaigns.create', { campaign: labels.campaignLower })}
            </Button>
          )}
        </div>
        {campaigns.data.length === 0 ? (
          <M3Card>
            <EmptyState title={t('campaigns.emptyTitle', { campaigns: labels.campaignsLower })} icon="event" />
          </M3Card>
        ) : (
          <div className="grid-cards">
            {[...campaigns.data]
              .sort((a, b) => (a.startDate < b.startDate ? 1 : -1))
              .map((c) => {
                const result = byCampaign.get(c.id) ?? 0;
                return (
                  <M3Card key={c.id} compact onClick={() => navigate(`/campaigns/${c.id}`)}>
                    <div className="row" style={{ justifyContent: 'space-between' }}>
                      <span className="card-title ellipsis">{c.name}</span>
                      <CampaignStatusChip status={c.status} />
                    </div>
                    <div className="muted xsmall" style={{ margin: '4px 0 8px' }}>
                      <Icon name="calendar_today" /> {formatDate(c.startDate, locale)} – {formatDate(c.endDate, locale)}
                    </div>
                    <div className={`ui strong tabular ${result < 0 ? 'neg' : 'pos'}`}>{money.formatSigned(result)}</div>
                  </M3Card>
                );
              })}
          </div>
        )}
      </section>

      <section className="section">
        <MovementTable
          title={t('movements.title')}
          movements={movements.data}
          campaigns={campaignsMap}
          communities={communitiesMap}
          showLevelFilter
          onOpen={(m) => setOpenId(m.id)}
          actions={
            canContribute && (
              <Button variant="filled" small icon="add" onClick={() => setMovementForm({ editing: null })}>
                {t('movements.new')}
              </Button>
            )
          }
        />
      </section>

      <MovementFormModal
        open={!!movementForm}
        editing={movementForm?.editing ?? null}
        communities={communities.data}
        campaigns={allCampaigns.data.length ? allCampaigns.data : campaigns.data}
        fixedCommunityId={id}
        onClose={(createdId) => {
          setMovementForm(null);
          if (createdId) setOpenId(createdId);
        }}
      />
      <MovementDrawer
        movement={opened}
        campaigns={campaignsMap}
        communities={communitiesMap}
        onClose={() => setOpenId(null)}
        onEdit={(m) => setMovementForm({ editing: m })}
      />
      <CampaignFormModal
        open={creatingCampaign}
        editing={null}
        communities={communities.data}
        fixedCommunityId={id}
        onClose={(cid) => {
          setCreatingCampaign(false);
          if (cid) navigate(`/campaigns/${cid}`);
        }}
      />
    </div>
  );
}
