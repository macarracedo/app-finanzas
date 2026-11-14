import { useAuth } from '../AuthContext';

export default function Pending() {
  const { profile, signOut } = useAuth();
  return (
    <main className="login">
      <div className="card login-card">
        <h1>Cuenta pendiente de aprobación</h1>
        <p>
          Has iniciado sesión como <strong>{profile?.email}</strong>, pero todavía no tienes acceso a los datos
          económicos.
        </p>
        <p className="muted">
          Pide a un administrador de GDG que apruebe tu cuenta y te asigne un rol. Cuando lo haga, esta pantalla se
          actualizará sola.
        </p>
        <button onClick={() => void signOut()}>Cerrar sesión</button>
      </div>
    </main>
  );
}
