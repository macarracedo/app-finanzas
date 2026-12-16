import { useState, type ReactNode } from 'react';
import { NavLink, useLocation } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { useSession } from '../session';
import { useLocalState } from '../lib/hooks';
import { useTheme, type ThemeMode } from '../lib/theme';
import { BRANCH_NAME, BRANCH_NAME_ENUM, CURRENT_VERSION, LOG } from '../information';
import { Alert, Avatar, Icon, IconButton } from '../ui';

interface NavItem {
  to: string;
  icon: string;
  label: string;
  end?: boolean;
}

export default function AppShell({ children }: { children: ReactNode }) {
  const { t } = useTranslation();
  const { settings, profile, linkedFrom, perms, labels, intermediateEnabled, signOut } = useSession();
  const [collapsed, setCollapsed] = useLocalState('nav.collapsed', false);
  const [mobileOpen, setMobileOpen] = useState(false);
  const [theme, setTheme] = useTheme();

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
  const location = useLocation();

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
          {settings?.logoUrl ? <img src={settings.logoUrl} alt="" /> : <Icon name="account_balance" filled />}
          <span className="ellipsis">{settings?.name}</span>
          {LOG && (
            <span className="small muted" style={{ fontWeight: 500, marginLeft: 4 }}>
              v{CURRENT_VERSION}
              {BRANCH_NAME !== BRANCH_NAME_ENUM.PRO ? ` · ${BRANCH_NAME.toUpperCase()}` : ''}
            </span>
          )}
        </div>
        <span className="spacer" />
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
