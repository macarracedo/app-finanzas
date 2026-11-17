import { useState, type ReactNode } from 'react';
import { NavLink, useLocation } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { useSession } from '../session';
import { useLocalState } from '../lib/hooks';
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
        </div>
        <span className="spacer" />
        <div className="row" style={{ gap: 4 }}>
          <span className="small muted desktop-only ellipsis" style={{ maxWidth: 220 }}>
            {profile?.displayName} · {t(`roles.rank.${perms.rank}`)}
          </span>
          <Avatar name={profile?.displayName ?? ''} photoURL={profile?.photoURL} size="sm" />
          <IconButton icon="logout" label={t('auth.signOut')} onClick={() => void signOut()} />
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
