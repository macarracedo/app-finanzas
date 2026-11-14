import { useState, type FormEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { authErrorKey, useSession } from '../../session';
import { Alert, Button, ErrorText, Field, Icon, M3Card } from '../../ui';

export function LoginPage() {
  const { t } = useTranslation();
  const { signInEmail, registerEmail, signInGoogle, resetPassword } = useSession();
  const [mode, setMode] = useState<'login' | 'register'>('login');
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [info, setInfo] = useState<string | null>(null);

  async function run(action: () => Promise<void>) {
    setBusy(true);
    setError(null);
    setInfo(null);
    try {
      await action();
    } catch (e) {
      setError(t(authErrorKey(e)));
      setBusy(false);
    }
  }

  function submit(e: FormEvent) {
    e.preventDefault();
    void run(() => (mode === 'login' ? signInEmail(email, password) : registerEmail(name, email, password)));
  }

  async function forgot() {
    if (!email) {
      setInfo(t('auth.resetNeedsEmail'));
      return;
    }
    await resetPassword(email).catch(() => undefined);
    setInfo(t('auth.resetSent'));
  }

  return (
    <main className="center-page">
      <M3Card className="auth-card">
        <Icon name="account_balance" className="ui" />
        <h1>{t('defaults.appName')}</h1>
        <p className="muted" style={{ margin: 0 }}>
          {t('auth.tagline')}
        </p>
        <Button variant="outlined" icon="login" onClick={() => void run(signInGoogle)} disabled={busy}>
          {t('auth.google')}
        </Button>
        <div className="divider">{t('auth.orEmail')}</div>
        <form className="form" onSubmit={submit}>
          {mode === 'register' && (
            <Field label={t('auth.name')}>
              <input value={name} onChange={(e) => setName(e.target.value)} maxLength={100} required autoComplete="name" />
            </Field>
          )}
          <Field label={t('auth.email')}>
            <input type="email" autoComplete="email" value={email} onChange={(e) => setEmail(e.target.value)} required />
          </Field>
          <Field label={t('auth.password')}>
            <input
              type="password"
              autoComplete={mode === 'login' ? 'current-password' : 'new-password'}
              minLength={6}
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              required
            />
          </Field>
          <ErrorText message={error} />
          {info && <Alert tone="info">{info}</Alert>}
          <Button type="submit" variant="filled" disabled={busy}>
            {mode === 'login' ? t('auth.signIn') : t('auth.register')}
          </Button>
        </form>
        <div className="row" style={{ justifyContent: 'space-between' }}>
          <span className="small muted">
            {mode === 'login' ? t('auth.firstTime') : t('auth.haveAccount')}{' '}
            <button
              type="button"
              className="btn text sm"
              onClick={() => {
                setMode(mode === 'login' ? 'register' : 'login');
                setError(null);
              }}
            >
              {mode === 'login' ? t('auth.register') : t('auth.signIn')}
            </button>
          </span>
          {mode === 'login' && (
            <button type="button" className="btn text sm" onClick={() => void forgot()}>
              {t('auth.forgot')}
            </button>
          )}
        </div>
      </M3Card>
    </main>
  );
}

export function NoAccessPage() {
  const { t } = useTranslation();
  const { profile, signOut } = useSession();
  return (
    <main className="center-page">
      <M3Card className="auth-card">
        <Icon name="hourglass_top" />
        <h1>{t('access.noAccessTitle')}</h1>
        <p className="muted" style={{ margin: 0 }}>
          {t('access.noAccessText', { email: profile?.email ?? '' })}
        </p>
        <Button variant="outlined" icon="logout" onClick={() => void signOut()}>
          {t('auth.signOut')}
        </Button>
      </M3Card>
    </main>
  );
}

export function SessionErrorPage() {
  const { t } = useTranslation();
  const { error, signOut } = useSession();
  return (
    <main className="center-page">
      <M3Card className="auth-card">
        <h1>{t('access.errorTitle')}</h1>
        <ErrorText message={error ?? t('errors.generic')} />
        <Button variant="outlined" icon="logout" onClick={() => void signOut()}>
          {t('auth.signOut')}
        </Button>
      </M3Card>
    </main>
  );
}
