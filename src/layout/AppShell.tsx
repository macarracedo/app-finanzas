import { useEffect, useRef, useState, type ReactNode } from 'react';
import { NavLink, useLocation } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { useSession } from '../session';
import { useAccessibleCampaigns, useCommunities } from '../data';
import { useBackToClose, useLocalState } from '../lib/hooks';
import { useTheme, useResolvedTheme, type ThemeMode } from '../lib/theme';
import { usePwaInstall, type PwaIconStyle } from '../lib/pwa';
import logoPositive from '../assets/images/positive/logo.png';
import logoNegative from '../assets/images/negative/logo.png';
import { BRANCH_NAME, BRANCH_NAME_ENUM, CURRENT_VERSION, LOG } from '../information';
import { Alert, Avatar, Button, Icon, IconButton, M3Modal } from '../ui';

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
  const [collapsed, setCollapsed] = useLocalState('nav.collapsed', false);
  const [mobileOpen, setMobileOpen] = useState(false);
  useBackToClose(mobileOpen, () => setMobileOpen(false));
  const [compactHeader, setCompactHeader] = useState(false);
  const lastScrollY = useRef(0);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    lastScrollY.current = window.scrollY;
    const onScroll = () => {
      const y = window.scrollY;
      if (y <= 16) {
        setCompactHeader(false);
      } else if (y > lastScrollY.current + 6 && y > 40) {
        setCompactHeader(true);
      } else if (y < lastScrollY.current - 6) {
        setCompactHeader(false);
      }
      lastScrollY.current = y;
    };
    window.addEventListener('scroll', onScroll, { passive: true });
    return () => window.removeEventListener('scroll', onScroll);
  }, []);
  const [theme, setTheme] = useTheme();
  const resolvedTheme = useResolvedTheme();
  const pwa = usePwaInstall();
  const [installPickerOpen, setInstallPickerOpen] = useState(false);

  function handleInstallClick() {
    if (pwa.isPro) {
      setInstallPickerOpen(true);
    } else {
      void pwa.install();
    }
  }
  const communities = useCommunities();
  const campaigns = useAccessibleCampaigns();

  const accessibleCommunities = communities.data.filter(
    (c) => !c.isDefault && (perms.readsAllCampaigns || perms.readsAllMovements || perms.communityIds.includes(c.id)),
  );
  const location = useLocation();
  const communityMatch = location.pathname.match(/^\/communities\/([^/]+)/);
  const campaignMatch = location.pathname.match(/^\/campaigns\/([^/]+)/);
  const isCampaignView = Boolean(campaignMatch);
  const isCommunityView = Boolean(communityMatch) || isCampaignView;
  // Ordered from highest to lowest permissions; show scoped roles only when viewing that scope.
  const campaignOnlyRoles = new Set(['manager', 'volunteer', 'campaign_viewer']);
  const communityOnlyRoles = new Set(['treasurer', 'staff', 'community_viewer']);
  const allDevRoles = [
    'superadmin',
    'admin',
    'treasurer',
    'manager',
    'board_viewer',
    'staff',
    'community_viewer',
    'volunteer',
    'campaign_viewer',
    'member',
  ] as const;
  const devRoles: string[] = allDevRoles.filter((r) => {
    if (r === 'superadmin' && !(isLocalhost || realRole === 'superadmin')) return false;
    if (campaignOnlyRoles.has(r) && !isCampaignView) return false;
    if (communityOnlyRoles.has(r) && !isCommunityView) return false;
    return true;
  });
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

  const brandTarget = activeCommunity ? `/communities/${activeCommunity.id}` : '/';
  const brandName = activeCommunity?.name || settings?.name;
  const defaultLogo = resolvedTheme === 'dark' ? logoNegative : logoPositive;
  const brandLogo = activeCommunity
    ? (resolvedTheme === 'dark' ? activeCommunity.logoNegativeUrl || activeCommunity.logoUrl : activeCommunity.logoUrl) || defaultLogo
    : defaultLogo;
  const accentColor =
    resolvedTheme === 'dark'
      ? activeCommunity?.primaryColorDark || activeCommunity?.primaryColor || settings?.primaryColorDark || settings?.primaryColor || ''
      : activeCommunity?.primaryColor || settings?.primaryColor || '';

  const topbarRef = useRef<HTMLElement>(null);
  const brandRef = useRef<HTMLAnchorElement>(null);
  const brandTextRef = useRef<HTMLDivElement>(null);
  const brandNameRef = useRef<HTMLSpanElement>(null);
  const [hideBrandName, setHideBrandName] = useState(false);

  const sidebarHeaderRef = useRef<HTMLDivElement>(null);
  const sidebarBrandRef = useRef<HTMLAnchorElement>(null);
  const sidebarBrandNameRef = useRef<HTMLSpanElement>(null);
  const [hideSidebarBrandName, setHideSidebarBrandName] = useState(false);

  useEffect(() => {
    const topbar = topbarRef.current;
    const brand = brandRef.current;
    const textEl = brandTextRef.current;
    const nameEl = brandNameRef.current;
    if (!topbar || !brand || !textEl || !nameEl) return;

    const mq = window.matchMedia('(max-width: 860px)');
    const check = () => {
      if (!mq.matches || !brandName) {
        setHideBrandName(false);
        return;
      }

      const prevTextDisplay = textEl.style.display;
      const prevTextVisibility = textEl.style.visibility;
      const prevNameWhiteSpace = nameEl.style.whiteSpace;
      const prevNameOverflow = nameEl.style.overflow;
      textEl.style.display = 'flex';
      textEl.style.visibility = 'hidden';
      nameEl.style.whiteSpace = 'nowrap';
      nameEl.style.overflow = 'visible';
      const neededNameWidth = nameEl.scrollWidth;
      textEl.style.display = prevTextDisplay;
      textEl.style.visibility = prevTextVisibility;
      nameEl.style.whiteSpace = prevNameWhiteSpace;
      nameEl.style.overflow = prevNameOverflow;

      const brandStyle = getComputedStyle(brand);
      const brandGap = parseFloat(brandStyle.columnGap || brandStyle.gap) || 10;
      const logoEl = brand.querySelector('img');
      const logoWidth = logoEl ? logoEl.getBoundingClientRect().width : 0;

      const topbarStyle = getComputedStyle(topbar);
      const topbarGap = parseFloat(topbarStyle.columnGap || topbarStyle.gap) || 8;
      const padX = (parseFloat(topbarStyle.paddingLeft) || 0) + (parseFloat(topbarStyle.paddingRight) || 0);

      let siblingsWidth = 0;
      let siblingCount = 0;
      Array.from(topbar.children).forEach((child) => {
        if (child === brand) return;
        const el = child as HTMLElement;
        if (el.classList.contains('spacer')) return;
        if (getComputedStyle(el).display === 'none') return;
        siblingsWidth += el.getBoundingClientRect().width;
        siblingCount += 1;
      });

      const topbarWidth = Math.min(topbar.clientWidth, document.documentElement.clientWidth || topbar.clientWidth);
      const availableForBrand = topbarWidth - padX - siblingsWidth - topbarGap * siblingCount;
      const availableForName = availableForBrand - logoWidth - brandGap;
      setHideBrandName(neededNameWidth > availableForName + 1);
    };

    check();
    const ro = new ResizeObserver(check);
    ro.observe(topbar);
    const logoEl = brand.querySelector('img');
    if (logoEl) ro.observe(logoEl);
    mq.addEventListener('change', check);
    return () => {
      ro.disconnect();
      mq.removeEventListener('change', check);
    };
  }, [brandName, compactHeader, brandLogo]);

  useEffect(() => {
    const header = sidebarHeaderRef.current;
    const brand = sidebarBrandRef.current;
    const nameEl = sidebarBrandNameRef.current;
    if (!header || !brand || !nameEl) return;

    const mq = window.matchMedia('(max-width: 860px)');
    const check = () => {
      if (!mq.matches || !brandName || !mobileOpen) {
        setHideSidebarBrandName(false);
        return;
      }

      const prevDisplay = nameEl.style.display;
      const prevVisibility = nameEl.style.visibility;
      const prevWhiteSpace = nameEl.style.whiteSpace;
      const prevOverflow = nameEl.style.overflow;
      nameEl.style.display = 'inline';
      nameEl.style.visibility = 'hidden';
      nameEl.style.whiteSpace = 'nowrap';
      nameEl.style.overflow = 'visible';
      const neededNameWidth = nameEl.scrollWidth;
      nameEl.style.display = prevDisplay;
      nameEl.style.visibility = prevVisibility;
      nameEl.style.whiteSpace = prevWhiteSpace;
      nameEl.style.overflow = prevOverflow;

      const brandStyle = getComputedStyle(brand);
      const brandGap = parseFloat(brandStyle.columnGap || brandStyle.gap) || 10;
      const logoEl = brand.querySelector('img');
      const logoWidth = logoEl ? logoEl.getBoundingClientRect().width : 0;

      const headerStyle = getComputedStyle(header);
      const headerGap = parseFloat(headerStyle.columnGap || headerStyle.gap) || 8;
      const padX = (parseFloat(headerStyle.paddingLeft) || 0) + (parseFloat(headerStyle.paddingRight) || 0);
      const closeBtn = header.querySelector('span');
      const closeWidth = closeBtn ? closeBtn.getBoundingClientRect().width : 40;

      const headerWidth = Math.min(header.clientWidth, document.documentElement.clientWidth || header.clientWidth);
      const availableForName = headerWidth - padX - closeWidth - headerGap - logoWidth - brandGap;
      setHideSidebarBrandName(neededNameWidth > availableForName + 1);
    };

    check();
    const ro = new ResizeObserver(check);
    ro.observe(header);
    const logoEl = brand.querySelector('img');
    if (logoEl) ro.observe(logoEl);
    mq.addEventListener('change', check);
    return () => {
      ro.disconnect();
      mq.removeEventListener('change', check);
    };
  }, [brandName, brandLogo, mobileOpen]);

  useEffect(() => {
    document.title = brandName || 'Finanzas';
  }, [brandName]);

  useEffect(() => {
    const root = document.documentElement.style;
    const raw = accentColor.trim();
    const match = raw.match(/^#([0-9a-fA-F]{6})$/);
    if (!raw || raw.toLowerCase() === '#1a73e8' || !match) {
      root.removeProperty('--primary');
      root.removeProperty('--primary-hover');
      root.removeProperty('--primary-container');
      root.removeProperty('--on-primary');
      root.removeProperty('--on-primary-container');
      return;
    }

    const r = parseInt(match[1].slice(0, 2), 16) / 255;
    const g = parseInt(match[1].slice(2, 4), 16) / 255;
    const b = parseInt(match[1].slice(4, 6), 16) / 255;
    const lin = (c: number) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
    const lum = 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b);

    if (resolvedTheme === 'dark') {
      if (lum < 0.25) {
        // Lift dark brand colors (e.g. HackVigo #1b1464) so text & buttons stay readable on dark surfaces.
        root.setProperty('--primary', `color-mix(in srgb, ${raw} 42%, white)`);
        root.setProperty('--primary-hover', `color-mix(in srgb, ${raw} 28%, white)`);
        root.setProperty('--on-primary', '#0b0e14');
        root.setProperty('--primary-container', `color-mix(in srgb, ${raw} 48%, #1b1d22)`);
        root.setProperty('--on-primary-container', `color-mix(in srgb, ${raw} 20%, white)`);
      } else {
        root.setProperty('--primary', raw);
        root.setProperty('--primary-hover', `color-mix(in srgb, ${raw} 82%, white)`);
        root.setProperty('--on-primary', lum > 0.45 ? '#111318' : '#ffffff');
        root.setProperty('--primary-container', `color-mix(in srgb, ${raw} 24%, #1b1d22)`);
        root.setProperty('--on-primary-container', `color-mix(in srgb, ${raw} 65%, white)`);
      }
    } else {
      root.setProperty('--primary', raw);
      root.setProperty('--primary-hover', `color-mix(in srgb, ${raw} 82%, black)`);
      root.setProperty('--on-primary', lum > 0.55 ? '#111318' : '#ffffff');
      root.setProperty('--primary-container', `color-mix(in srgb, ${raw} 12%, white)`);
      root.setProperty('--on-primary-container', `color-mix(in srgb, ${raw} 82%, black)`);
    }
  }, [accentColor, resolvedTheme]);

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
        { to: '/issued-invoices', icon: 'receipt_long', label: t('nav.issuedInvoices') },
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
      <header ref={topbarRef} className={`topbar${compactHeader ? ' compact' : ''}`}>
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
        <NavLink
          ref={brandRef}
          to={brandTarget}
          className={`brand${hideBrandName ? ' brand-logo-only' : ''}`}
          style={{ textDecoration: 'none' }}
          title={brandName || undefined}
          aria-label={brandName || undefined}
        >
          <img src={brandLogo} alt={hideBrandName ? (brandName || '') : ''} />
          <div ref={brandTextRef} className="brand-text">
            <span ref={brandNameRef} className="brand-name ellipsis">{brandName}</span>
            {LOG && (
              <span className="small muted" style={{ fontWeight: 500, whiteSpace: 'nowrap' }}>
                v{CURRENT_VERSION}
                {BRANCH_NAME !== BRANCH_NAME_ENUM.PRO ? ` · ${BRANCH_NAME.toUpperCase()}` : ''}
              </span>
            )}
          </div>
        </NavLink>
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
            {devRoleOverride && devRoleOverride !== 'superadmin' && (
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
        {pwa.canInstall && (
          <Button
            type="button"
            variant="tonal"
            small
            icon="install_mobile"
            onClick={handleInstallClick}
          >
            <span className="desktop-only">{t('pwa.install')}</span>
          </Button>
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
        <div
          ref={sidebarHeaderRef}
          className="mobile-only row sidebar-header"
          style={{
            flexWrap: 'nowrap',
            alignItems: 'center',
            gap: 8,
            width: '100%',
            boxSizing: 'border-box',
            padding: '0 16px 12px 12px',
            marginBottom: 8,
            borderBottom: '1px solid var(--outline)',
            flexShrink: 0,
          }}
        >
          <span style={{ flexShrink: 0 }}>
            <IconButton icon="close" label={t('common.close')} onClick={() => setMobileOpen(false)} />
          </span>
          <NavLink
            ref={sidebarBrandRef}
            to={brandTarget}
            className={`brand${hideSidebarBrandName ? ' brand-logo-only' : ''}`}
            style={{ flex: 1, minWidth: 0, overflow: 'hidden', textDecoration: 'none' }}
            title={brandName || undefined}
            aria-label={brandName || undefined}
            onClick={() => setMobileOpen(false)}
          >
            <img src={brandLogo} alt={hideSidebarBrandName ? (brandName || '') : ''} />
            <span ref={sidebarBrandNameRef} className="brand-name ellipsis">{brandName}</span>
          </NavLink>
        </div>
        <div className="sidebar-body">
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
        {canSwitchRole && (
          <div className="mobile-only stack" style={{ padding: '8px 12px', gap: 8, borderTop: '1px solid var(--outline)', marginTop: 8 }}>
            <div className="xsmall muted" style={{ fontWeight: 600 }}>Role preview</div>
            <div className="row" style={{ gap: 6, flexWrap: 'wrap' }}>
              {devRoles.map((r) => {
                const active = (devRoleOverride ?? perms.rank) === r;
                return (
                  <button
                    key={r}
                    type="button"
                    className={`chip${active ? ' active' : ''}`}
                    style={{
                      cursor: 'pointer',
                      background: active ? 'var(--primary-container)' : undefined,
                      color: active ? 'var(--on-primary-container)' : undefined,
                    }}
                    onClick={() => setDevRoleOverride(devRoleOverride === r ? null : r)}
                  >
                    {r}
                  </button>
                );
              })}
            </div>
            {devRoleOverride && devRoleOverride !== 'superadmin' && (
              <div className="stack" style={{ gap: 4 }}>
                <div className="xsmall muted">{labels.communities}</div>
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
            )}
          </div>
        )}
        </div>
        <div className="sidebar-footer">
        {pwa.canInstall && (
          <button
            type="button"
            className="nav-item"
            style={{ width: '100%', border: 'none', background: 'transparent', textAlign: 'left' }}
            onClick={() => {
              setMobileOpen(false);
              handleInstallClick();
            }}
          >
            <Icon name="install_mobile" />
            <span className="nav-label">{t('pwa.install')}</span>
          </button>
        )}
        <button
          type="button"
          className="nav-item"
          style={{ width: '100%', border: 'none', background: 'transparent', textAlign: 'left' }}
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
        </div>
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
      <M3Modal
        open={installPickerOpen}
        onClose={() => setInstallPickerOpen(false)}
        title={t('pwa.install')}
        icon="install_mobile"
        footer={
          <>
            <Button variant="text" onClick={() => setInstallPickerOpen(false)}>
              {t('common.cancel')}
            </Button>
            <Button
              variant="filled"
              icon="install_mobile"
              onClick={() => {
                setInstallPickerOpen(false);
                void pwa.install();
              }}
            >
              {t('pwa.install')}
            </Button>
          </>
        }
      >
        <div className="stack" style={{ gap: 14 }}>
          <div className="small muted">{t('pwa.chooseIcon')}</div>
          <div className="grid-2" style={{ gap: 12 }}>
            {(
              [
                {
                  id: 'circle' as PwaIconStyle,
                  label: t('pwa.iconCircle'),
                  src: '/assets/icons/pwa/pro-circle-192.png',
                },
                {
                  id: 'transparent' as PwaIconStyle,
                  label: t('pwa.iconTransparent'),
                  src: '/assets/icons/pwa/pro-transparent-192.png',
                },
              ]
            ).map((opt) => {
              const selected = pwa.iconStyle === opt.id;
              return (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => pwa.setIconStyle(opt.id)}
                  style={{
                    display: 'flex',
                    flexDirection: 'column',
                    alignItems: 'center',
                    gap: 10,
                    padding: 16,
                    borderRadius: 14,
                    border: `2px solid ${selected ? 'var(--primary)' : 'var(--outline)'}`,
                    background: selected ? 'var(--primary-container)' : 'var(--surface)',
                    color: 'var(--text)',
                    cursor: 'pointer',
                  }}
                >
                  <img
                    src={opt.src}
                    alt={opt.label}
                    style={{ width: 72, height: 72, objectFit: 'contain' }}
                  />
                  <span className="small" style={{ fontWeight: 600 }}>{opt.label}</span>
                </button>
              );
            })}
          </div>
        </div>
      </M3Modal>
    </div>
  );
}
