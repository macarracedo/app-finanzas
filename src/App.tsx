import type { ReactNode } from 'react';
import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom';
import { SessionProvider, useSession } from './session';
import { Loading } from './ui';
import AppShell from './layout/AppShell';
import { LoginPage, NoAccessPage, SessionErrorPage } from './features/auth/AuthPages';
import SetupWizard from './features/setup/SetupWizard';
import SettingsPage from './features/setup/SettingsPage';
import Dashboard from './features/dashboard/Dashboard';
import { CommunitiesPage, CommunityDetail } from './features/communities/CommunitiesPages';
import CampaignsPage from './features/campaigns/CampaignsPage';
import CampaignDetail from './features/campaigns/CampaignDetail';
import UsersPage from './features/users/UsersPage';
import BankPage from './features/bank/BankPage';
import PayersPage from './features/payers/PayersPage';
import LiquidationPage from './features/payers/LiquidationPage';
import FinancialProfilePage from './features/payers/FinancialProfilePage';

/** Route guard: renders children only when `allowed`, otherwise goes home. */
function Guard({ allowed, children }: { allowed: boolean; children: ReactNode }) {
  return allowed ? <>{children}</> : <Navigate to="/" replace />;
}

function AppRoutes() {
  const { perms, intermediateEnabled } = useSession();
  return (
    <AppShell>
      <Routes>
        <Route path="/" element={<Dashboard />} />
        <Route
          path="/communities"
          element={
            <Guard allowed={intermediateEnabled && (perms.isBoard || perms.communityIds.length > 0)}>
              <CommunitiesPage />
            </Guard>
          }
        />
        <Route path="/communities/:id" element={<CommunityDetail />} />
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
        <Route
          path="/payers"
          element={
            <Guard allowed={perms.isAnyTreasurer}>
              <PayersPage />
            </Guard>
          }
        />
        <Route
          path="/liquidation"
          element={
            <Guard allowed={perms.isSuper}>
              <LiquidationPage />
            </Guard>
          }
        />
        <Route path="/me" element={<FinancialProfilePage />} />
        <Route
          path="/users"
          element={
            <Guard allowed={perms.isSuper}>
              <UsersPage />
            </Guard>
          }
        />
        <Route
          path="/settings"
          element={
            <Guard allowed={perms.isSuper}>
              <SettingsPage />
            </Guard>
          }
        />
        <Route path="*" element={<Navigate to="/" replace />} />
      </Routes>
    </AppShell>
  );
}

function Gate() {
  const { status, perms } = useSession();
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
    case 'ready':
      return perms.hasAnyRole ? <AppRoutes /> : <NoAccessPage />;
  }
}

export default function App() {
  return (
    <SessionProvider>
      <BrowserRouter>
        <Gate />
      </BrowserRouter>
    </SessionProvider>
  );
}
