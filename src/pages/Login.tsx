import { useState, type FormEvent } from 'react';
import { authErrorMessage, useAuth } from '../AuthContext';
import { ErrorBox } from '../components';

export default function Login() {
  const { signInEmail, registerEmail, signInGoogle } = useAuth();
  const [mode, setMode] = useState<'login' | 'register'>('login');
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function run(action: () => Promise<void>) {
    setBusy(true);
    setError(null);
    try {
      await action();
    } catch (e) {
      setError(authErrorMessage(e));
      setBusy(false);
    }
  }

  function submit(e: FormEvent) {
    e.preventDefault();
    void run(() => (mode === 'login' ? signInEmail(email, password) : registerEmail(name, email, password)));
  }

  return (
    <main className="login">
      <div className="card login-card">
        <h1>GDG Finanzas</h1>
        <p className="muted">Gestión económica de las comunidades de Galicia Developers Group.</p>

        <button className="google" onClick={() => void run(signInGoogle)} disabled={busy}>
          Continuar con Google
        </button>
        <div className="divider">
          <span>o con email</span>
        </div>

        <form className="form" onSubmit={submit}>
          {mode === 'register' && (
            <label>
              Nombre
              <input value={name} onChange={(e) => setName(e.target.value)} maxLength={100} required />
            </label>
          )}
          <label>
            Email
            <input type="email" autoComplete="email" value={email} onChange={(e) => setEmail(e.target.value)} required />
          </label>
          <label>
            Contraseña
            <input
              type="password"
              autoComplete={mode === 'login' ? 'current-password' : 'new-password'}
              minLength={6}
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              required
            />
          </label>
          <ErrorBox message={error} />
          <button className="primary" disabled={busy}>
            {mode === 'login' ? 'Entrar' : 'Crear cuenta'}
          </button>
        </form>

        <p className="muted small">
          {mode === 'login' ? '¿Primera vez?' : '¿Ya tienes cuenta?'}{' '}
          <button
            className="link"
            onClick={() => {
              setMode(mode === 'login' ? 'register' : 'login');
              setError(null);
            }}
          >
            {mode === 'login' ? 'Crear cuenta' : 'Entrar'}
          </button>
        </p>
      </div>
    </main>
  );
}
