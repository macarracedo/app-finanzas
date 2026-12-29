import { Suspense, lazy, type ReactNode } from 'react';
import { BrowserRouter, Navigate, Route, Routes, useParams } from 'react-router-dom';
import { BRANCH_NAME, BRANCH_NAME_ENUM } from './information';
import { SessionProvider, useSession } from './session';
import { Loading } from './ui';
import { MobileButtonTooltip } from './ui/MobileButtonTooltip';
import AppShell from './layout/AppShell';
import { LoginPage, NoAccessPage, SessionErrorPage } from './features/auth/AuthPages';
import Dashboard from './features/dashboard/Dashboard';

// Less frequent screens are split into their own chunks.
const SetupWizard = lazy(() => import('./features/setup/SetupWizard'));
const SettingsPage = lazy(() => import('./features/setup/SettingsPage'));
const CommunitiesPage = lazy(() =>
  import('./features/communities/CommunitiesPages').then((m) => ({ default: m.CommunitiesPage })),
);
const CommunityDetail = lazy(() =>
  import('./features/communities/CommunitiesPages').then((m) => ({ default: m.CommunityDetail })),
);
const CampaignsPage = lazy(() => import('./features/campaigns/CampaignsPage'));
const CampaignDetail = lazy(() => import('./features/campaigns/CampaignDetail'));
const UsersPage = lazy(() => import('./features/users/UsersPage'));
const RolesPage = lazy(() => import('./features/roles/RolesPage'));
const BankPage = lazy(() => import('./features/bank/BankPage'));
const IssuedInvoicesPage = lazy(() => import('./features/documents/IssuedInvoicesPage'));
const PayersPage = lazy(() => import('./features/payers/PayersPage'));
const ContactsPage = lazy(() => import('./features/payers/ContactsPage'));
const LiquidationPage = lazy(() => import('./features/payers/LiquidationPage'));
const FinancialProfilePage = lazy(() => import('./features/payers/FinancialProfilePage'));
const InformationPage = lazy(() => import('./features/information/InformationPage'));
const HelpPage = lazy(() => import('./features/help/HelpPage'));
const FaqPage = lazy(() => import('./features/help/FaqPage'));
const SupportPage = lazy(() => import('./features/help/SupportPage'));

/** Route guard: renders children only when `allowed`, or dimmed during role preview. */
function Guard({ allowed, children }: { allowed: boolean; children: ReactNode }) {
  const { devRoleOverride } = useSession();
  if (allowed) return <>{children}</>;
  if (devRoleOverride) {
    return <div style={{ opacity: 0.45, pointerEvents: 'none' }}>{children}</div>;
  }
  return <Navigate to="/" replace />;
}

function CommunityDetailGuard() {
  const { id } = useParams();
  const { perms } = useSession();
  const allowed =
    perms.readsAllCampaigns ||
    perms.readsAllMovements ||
    (id ? perms.communityIds.includes(id) : false);
  return (
    <Guard allowed={allowed}>
      <CommunityDetail />
    </Guard>
  );
}

function AppRoutes() {
  const { perms, intermediateEnabled } = useSession();
  return (
    <AppShell>
      <Suspense fallback={<Loading />}>
      <Routes>
        <Route path="/" element={<Dashboard />} />
        <Route
          path="/communities"
          element={
            <Guard allowed={intermediateEnabled && (perms.readsAllCampaigns || perms.readsAllMovements || perms.communityIds.length > 0)}>
              <CommunitiesPage />
            </Guard>
          }
        />
        <Route path="/communities/:id" element={<CommunityDetailGuard />} />
        <Route path="/campaigns" element={<CampaignsPage />} />
        <Route path="/campaigns/:id" element={<CampaignDetail />} />
        <Route
          path="/bank"
          element={
            <Guard allowed={perms.canSeeBank}>
              <BankPage />
            </Guard>
          }
        />
        <Route path="/issued-invoices" element={<IssuedInvoicesPage />} />
        <Route
          path="/payers"
          element={
            <Guard allowed={perms.canManagePayers || perms.canVerifyPayers}>
              <PayersPage />
            </Guard>
          }
        />
        <Route
          path="/liquidation"
          element={
            <Guard allowed={perms.canLiquidate}>
              <LiquidationPage />
            </Guard>
          }
        />
        <Route path="/me" element={<FinancialProfilePage />} />
        <Route path="/contacts" element={<ContactsPage />} />
        <Route path="/information" element={<InformationPage />} />
        <Route path="/help" element={<HelpPage />} />
        <Route path="/manual" element={<HelpPage />} />
        <Route path="/faq" element={<FaqPage />} />
        <Route path="/support" element={<SupportPage />} />
        <Route
          path="/users"
          element={
            <Guard allowed={perms.canManageUsers}>
              <UsersPage />
            </Guard>
          }
        />
        <Route
          path="/roles"
          element={
            <Guard allowed={perms.canManageUsers}>
              <RolesPage />
            </Guard>
          }
        />
        <Route
          path="/settings"
          element={
            <Guard allowed={perms.canManageSettings || perms.canSyncDrive}>
              <SettingsPage />
            </Guard>
          }
        />
        <Route path="*" element={<Navigate to="/" replace />} />
      </Routes>
      </Suspense>
    </AppShell>
  );
}

function Gate() {
  const { status, perms, realPerms } = useSession();
  switch (status) {
    case 'loading':
      return (
        <div className="center-page">
          <Loading />
        </div>
      );
    case 'signed_out':
      return <LoginPage />;
    case 'needs_setup':
      return <SetupWizard />;
    case 'error':
      return <SessionErrorPage />;
    case 'ready': {
      const isLocalhost =
        typeof window !== 'undefined' &&
        (window.location.hostname === 'localhost' || window.location.hostname === '127.0.0.1');
      const isDevDeployment =
        typeof window !== 'undefined' &&
        (window.location.hostname === 'gdg-private-dev.web.app' || BRANCH_NAME !== BRANCH_NAME_ENUM.PRO);
      if (isDevDeployment && !isLocalhost && !realPerms.isAdmin) {
        return <NoAccessPage />;
      }
      return realPerms.hasAnyRole || perms.hasAnyRole ? <AppRoutes /> : <NoAccessPage />;
    }
  }
}

export default function App() {
  return (
    <SessionProvider>
      <BrowserRouter>
        <Suspense
          fallback={
            <div className="center-page">
              <Loading />
            </div>
          }
        >
          <Gate />
        </Suspense>
        <MobileButtonTooltip />
      </BrowserRouter>
    </SessionProvider>
  );
}
