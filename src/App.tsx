import { BrowserRouter, Navigate, NavLink, Route, Routes } from 'react-router-dom';
import { AuthProvider, useAuth } from './AuthContext';
import { ErrorBox, Loading } from './components';
import Login from './pages/Login';
import Pending from './pages/Pending';
import Dashboard from './pages/Dashboard';
import Communities from './pages/Communities';
import CommunityDetail from './pages/CommunityDetail';
import Campaigns from './pages/Campaigns';
import CampaignDetail from './pages/CampaignDetail';
import Users from './pages/Users';
import { ROLE_LABELS } from './types';

function Shell() {
  const { profile, isAdmin, signOut } = useAuth();
  return (
    <>
      <header className="topbar">
        <div className="topbar-inner">
          <strong className="brand">GDG Finanzas</strong>
          <nav>
            <NavLink to="/" end>
              Panel
            </NavLink>
            <NavLink to="/comunidades">Comunidades</NavLink>
            <NavLink to="/campanas">Campañas</NavLink>
            {isAdmin && <NavLink to="/usuarios">Usuarios</NavLink>}
          </nav>
          <div className="who">
            <span className="small">
              {profile?.displayName} · {profile ? ROLE_LABELS[profile.role] : ''}
            </span>
            <button onClick={() => void signOut()}>Salir</button>
          </div>
        </div>
      </header>
      <main className="page">
        <Routes>
          <Route path="/" element={<Dashboard />} />
          <Route path="/comunidades" element={<Communities />} />
          <Route path="/comunidades/:id" element={<CommunityDetail />} />
          <Route path="/campanas" element={<Campaigns />} />
          <Route path="/campanas/:id" element={<CampaignDetail />} />
          {isAdmin && <Route path="/usuarios" element={<Users />} />}
          <Route path="*" element={<Navigate to="/" replace />} />
        </Routes>
      </main>
    </>
  );
}

function Gate() {
  const { user, profile, isMember, loading, error, signOut } = useAuth();
  if (loading) return <Loading />;
  if (!user) return <Login />;
  if (!profile) {
    return (
      <main className="login">
        <div className="card login-card">
          <h1>No se pudo cargar tu perfil</h1>
          <ErrorBox message={error} />
          <button onClick={() => void signOut()}>Cerrar sesión</button>
        </div>
      </main>
    );
  }
  if (!isMember) return <Pending />;
  return <Shell />;
}

export default function App() {
  return (
    <AuthProvider>
      <BrowserRouter>
        <Gate />
      </BrowserRouter>
    </AuthProvider>
  );
}
