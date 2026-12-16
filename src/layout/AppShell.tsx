import { useEffect, useState, type ReactNode } from 'react';
import { NavLink, useLocation } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { useSession } from '../session';
import { useAccessibleCampaigns, useCommunities } from '../data';
import { useLocalState } from '../lib/hooks';
import { useTheme, useResolvedTheme, type ThemeMode } from '../lib/theme';
import logoPositive from '../assets/images/positive/logo.png';
import logoNegative from '../assets/images/negative/logo.png';
import { BRANCH_NAME, BRANCH_NAME_ENUM, CURRENT_VERSION, LOG } from '../information';
import { Alert, Avatar, Icon, IconButton } from '../ui';
import type { GlobalRole } from '../types';

interface NavItem {
  to: string;
  icon: string;
  label: string;
  end?: boolean;
}

export default function AppShell({ children }: { children: ReactNode }) {
  const { t } = useTranslation();
  const {
    settings,
    profile,
    linkedFrom,
    perms,
    labels,
    intermediateEnabled,
    signOut,
    devRoleOverride,
    setDevRoleOverride,
    devCommunityIds,
    setDevCommunityIds,
  } = useSession();
  const isLocalhost =
    typeof window !== 'undefined' &&
    (window.location.hostname === 'localhost' || window.location.hostname === '127.0.0.1');
  const realRole = profile?.globalRole;
  const canSwitchRole = isLocalhost || realRole === 'superadmin' || realRole === 'admin';
  const devRoles: GlobalRole[] = isLocalhost || realRole === 'superadmin'
    ? ['superadmin', 'admin', 'member', 'board_viewer']
    : ['admin', 'member', 'board_viewer'];
  const [collapsed, setCollapsed] = useLocalState('nav.collapsed', false);
  const [mobileOpen, setMobileOpen] = useState(false);
  const [theme, setTheme] = useTheme();
  const resolvedTheme = useResolvedTheme();
  const communities = useCommunities();
  const campaigns = useAccessibleCampaigns();

  const accessibleCommunities = communities.data.filter(
    (c) => !c.isDefault && (perms.readsAllCampaigns || perms.readsAllMovements || perms.communityIds.includes(c.id)),
  );
  const location = useLocation();
  const communityMatch = location.pathname.match(/^\/communities\/([^/]+)/);
  const campaignMatch = location.pathname.match(/^\/campaigns\/([^/]+)/);
  const selectedCampaign = campaignMatch?.[1]
    ? campaigns.data.find((c) => c.id === campaignMatch[1])
    : undefined;
  const selectedCommunityId = communityMatch?.[1] || selectedCampaign?.communityId;
  const activeCommunity =
    accessibleCommunities.length === 1
      ? accessibleCommunities[0]
      : accessibleCommunities.length > 1 && selectedCommunityId
        ? accessibleCommunities.find((c) => c.id === selectedCommunityId)
        : undefined;

  const brandName = activeCommunity?.name || settings?.name;
  const defaultLogo = resolvedTheme === 'dark' ? logoNegative : logoPositive;
  const brandLogo = activeCommunity
    ? (resolvedTheme === 'dark' ? activeCommunity.logoNegativeUrl || activeCommunity.logoUrl : activeCommunity.logoUrl) || defaultLogo
    : defaultLogo;
  const accentColor = activeCommunity?.primaryColor || settings?.primaryColor || '';

  useEffect(() => {
    document.title = brandName || 'Finanzas';
  }, [brandName]);

  useEffect(() => {
    const root = document.documentElement;
    if (accentColor) {
      root.style.setProperty('--primary', accentColor);
    } else {
      root.style.removeProperty('--primary');
    }
  }, [accentColor]);

  const nextTheme: Record<ThemeMode, ThemeMode> = {
    auto: 'light',
    light: 'dark',
    dark: 'auto',
  };
  const themeMeta: Record<ThemeMode, { icon: string; label: string }> = {
    auto: { icon: 'brightness_auto', label: t('profile.themeAuto') },
    light: { icon: 'light_mode', label: t('profile.themeLight') },
    dark: { icon: 'dark_mode', label: t('profile.themeDark') },
  };

  const sections: { title?: string; items: NavItem[] }[] = [
    {
      items: [
        { to: '/', icon: 'space_dashboard', label: t('nav.dashboard'), end: true },
        ...(intermediateEnabled && (perms.readsAllCampaigns || perms.readsAllMovements || perms.communityIds.length > 0)
          ? [{ to: '/communities', icon: 'diversity_3', label: labels.communities }]
          : []),
        { to: '/campaigns', icon: 'event', label: labels.campaigns },
      ],
    },
    {
      title: t('nav.sectionAccounting'),
      items: [
        ...(perms.canSeeBank ? [{ to: '/bank', icon: 'account_balance', label: t('nav.bank') }] : []),
        ...(perms.canLiquidate ? [{ to: '/liquidation', icon: 'payments', label: t('nav.liquidation') }] : []),
      ],
    },
    {
      title: t('nav.sectionPeople'),
      items: [
        ...(perms.canManagePayers || perms.canVerifyPayers ? [{ to: '/payers', icon: 'badge', label: t('nav.payers') }] : []),
        { to: '/contacts', icon: 'contacts', label: t('contacts.title') },
        { to: '/me', icon: 'account_circle', label: t('nav.myProfile') },
      ],
    },
    {
      title: t('nav.sectionAdmin'),
      items: [
        ...(perms.canManageUsers
          ? [
              { to: '/users', icon: 'manage_accounts', label: t('nav.users') },
              { to: '/roles', icon: 'admin_panel_settings', label: t('nav.roles') },
            ]
          : []),
        ...(perms.canManageSettings || perms.canSyncDrive ? [{ to: '/settings', icon: 'settings', label: t('nav.settings') }] : []),
      ],
    },
    {
      title: t('nav.information'),
      items: [
        { to: '/faq', icon: 'quiz', label: t('help.faqTitle') },
        { to: '/manual', icon: 'menu_book', label: t('help.manualTitle') },
        { to: '/information', icon: 'info', label: t('nav.information') },
        { to: '/support', icon: 'support_agent', label: t('support.title') },
      ],
    },
  ];

  return (
    <div className={`shell${collapsed ? ' collapsed' : ''}`}>
      <header className="topbar">
        <span className="mobile-only">
          <IconButton icon="menu" label={t('nav.menu')} onClick={() => setMobileOpen(true)} />
        </span>
        <span className="desktop-only">
          <IconButton
            icon={collapsed ? 'menu_open' : 'menu'}
            label={collapsed ? t('nav.expand') : t('nav.collapse')}
            onClick={() => setCollapsed(!collapsed)}
          />
        </span>
        <div className="brand">
          <img src={brandLogo} alt="" />
          <div style={{ display: 'flex', alignItems: 'baseline', gap: 6, minWidth: 0 }}>
            <span className="ellipsis">{brandName}</span>
            {LOG && (
              <span className="small muted" style={{ fontWeight: 500, whiteSpace: 'nowrap' }}>
                v{CURRENT_VERSION}
                {BRANCH_NAME !== BRANCH_NAME_ENUM.PRO ? ` · ${BRANCH_NAME.toUpperCase()}` : ''}
              </span>
            )}
          </div>
        </div>
        <span className="spacer" />
        {canSwitchRole && (
          <div className="row desktop-only" style={{ gap: 8, marginRight: 8, flexShrink: 0, alignItems: 'center' }}>
            <div
              role="group"
              aria-label="Role preview"
              style={{
                display: 'inline-flex',
                flexShrink: 0,
                border: '1px solid var(--outline)',
                borderRadius: 'var(--radius-pill)',
                overflow: 'hidden',
                background: 'var(--surface)',
              }}
            >
              {devRoles.map((r, idx) => {
                const active = (devRoleOverride ?? perms.rank) === r;
                const isDefault = r === realRole;
                return (
                  <button
                    key={r}
                    type="button"
                    aria-pressed={active}
                    onClick={() => setDevRoleOverride(devRoleOverride === r ? null : r)}
                    style={{
                      display: 'inline-flex',
                      alignItems: 'center',
                      gap: 4,
                      padding: '4px 10px',
                      border: 'none',
                      borderLeft: idx > 0 ? '1px solid var(--outline)' : 'none',
                      fontFamily: 'var(--font-ui)',
                      fontSize: '0.75rem',
                      fontWeight: 500,
                      whiteSpace: 'nowrap',
                      cursor: 'pointer',
                      background: active ? 'var(--primary-container)' : 'transparent',
                      color: active ? 'var(--on-primary-container)' : 'var(--text-2)',
                    }}
                  >
                    {isDefault && <Icon name="verified_user" />}
                    <span>{r}</span>
                  </button>
                );
              })}
            </div>
            {(devRoleOverride === 'member' || devRoleOverride === 'board_viewer') && (
              <details style={{ position: 'relative', flexShrink: 0 }}>
                <summary
                  style={{
                    listStyle: 'none',
                    cursor: 'pointer',
                    height: 30,
                    padding: '4px 12px',
                    borderRadius: 'var(--radius-pill)',
                    border: '1px solid var(--outline)',
                    background: 'var(--surface)',
                    fontSize: '0.75rem',
                    fontFamily: 'var(--font-ui)',
                    display: 'inline-flex',
                    alignItems: 'center',
                    gap: 6,
                    whiteSpace: 'nowrap',
                  }}
                >
                  <span>
                    {labels.communities}
                    {devCommunityIds.length > 0 ? ` (${devCommunityIds.length})` : ''}
                  </span>
                  <Icon name="expand_more" />
                </summary>
                <div
                  style={{
                    position: 'absolute',
                    top: 'calc(100% + 4px)',
                    right: 0,
                    minWidth: 200,
                    padding: 8,
                    background: 'var(--surface)',
                    border: '1px solid var(--outline)',
                    borderRadius: 8,
                    boxShadow: 'var(--elev-3)',
                    zIndex: 40,
                    display: 'flex',
                    flexDirection: 'column',
                    gap: 6,
                  }}
                >
                  {communities.data
                    .filter((c) => !c.isDefault)
                    .map((c) => {
                      const checked = devCommunityIds.includes(c.id);
                      return (
                        <label key={c.id} className="row small" style={{ gap: 8, cursor: 'pointer' }}>
                          <input
                            type="checkbox"
                            checked={checked}
                            onChange={() =>
                              setDevCommunityIds(
                                checked ? devCommunityIds.filter((id) => id !== c.id) : [...devCommunityIds, c.id],
                              )
                            }
                          />
                          <span>{c.name}</span>
                        </label>
                      );
                    })}
                </div>
              </details>
            )}
          </div>
        )}
        <div className="user-menu">
          <button type="button" className="user-menu-trigger" aria-haspopup="menu">
            <span className="small muted desktop-only ellipsis" style={{ maxWidth: 200 }}>
              {profile?.displayName}
            </span>
            <Avatar name={profile?.displayName ?? ''} photoURL={profile?.photoURL} size="sm" />
          </button>
          <div className="user-menu-dropdown" role="menu">
            <NavLink to="/me" className="user-menu-item" role="menuitem">
              <Icon name="account_circle" />
              <span>{t('profile.viewProfile')}</span>
            </NavLink>
            <button type="button" className="user-menu-item" role="menuitem" onClick={() => void signOut()}>
              <Icon name="logout" />
              <span>{t('auth.signOut')}</span>
            </button>
          </div>
        </div>
      </header>
      {mobileOpen && <div className="drawer-scrim mobile-only" onClick={() => setMobileOpen(false)} />}
      <nav className={`sidebar${mobileOpen ? ' open' : ''}`} aria-label={t('nav.menu')}>
        {sections
          .filter((s) => s.items.length > 0)
          .map((s, i) => (
            <div key={i}>
              {s.title && <div className="nav-section">{s.title}</div>}
              {s.items.map((item) => (
                <NavLink
                  key={item.to}
                  to={item.to}
                  end={item.end}
                  className={({ isActive }) =>
                    `nav-item${isActive || (!item.end && location.pathname.startsWith(item.to)) ? ' active' : ''}`
                  }
                  title={collapsed ? item.label : undefined}
                  onClick={() => setMobileOpen(false)}
                >
                  <Icon name={item.icon} />
                  <span className="nav-label">{item.label}</span>
                </NavLink>
              ))}
            </div>
          ))}
        <button
          type="button"
          className="nav-item"
          style={{ marginTop: 'auto', width: '100%', border: 'none', background: 'transparent', textAlign: 'left' }}
          onClick={() => setTheme(nextTheme[theme])}
          title={`${t('profile.appearanceTitle')}: ${themeMeta[theme].label}`}
        >
          <Icon name={themeMeta[theme].icon} />
          <span className="nav-label">{`${t('profile.appearanceTitle')}: ${themeMeta[theme].label}`}</span>
        </button>
        {BRANCH_NAME !== BRANCH_NAME_ENUM.PRO && (
          <div
            className="nav-label small muted"
            style={{ padding: '8px 16px 0', fontSize: '0.75rem', whiteSpace: 'nowrap' }}
          >
            v{CURRENT_VERSION} · {BRANCH_NAME.toUpperCase()}
          </div>
        )}
      </nav>
      <main className="content">
        {linkedFrom && (
          <div style={{ marginBottom: 16 }}>
            <Alert tone="info" icon="link">
              {t('users.signedInAs', { email: linkedFrom.email, name: profile?.displayName ?? '' })}
            </Alert>
          </div>
        )}
        {children}
      </main>
    </div>
  );
}
