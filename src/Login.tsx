// The login. The server checks the password and sets a cookie the page can't read; every /api request needs that cookie.
// The note in localStorage only decides whether "/" opens the app or the public home page. It unlocks nothing.
import { useEffect, useState, type FormEvent, type ReactNode } from 'react';
import { Navigate, useLocation } from 'react-router-dom';
import { BrandMark } from './icons';
import type { Person } from './live/api';
import { useApp } from './state';

const KEY = 'ae.signedIn';

export function isSignedIn() {
  try {
    return localStorage.getItem(KEY) === '1';
  } catch {
    return false;
  }
}

function remember(on: boolean) {
  try {
    if (on) localStorage.setItem(KEY, '1');
    else localStorage.removeItem(KEY);
  } catch {
    /* private window: "/" shows the home page, and the Log in link still works */
  }
}

export async function signOut() {
  try {
    await fetch('/api/logout', { method: 'POST' });
  } catch {
    /* no connection: the note below is still cleared, and the cookie runs out by itself */
  }
  remember(false);
  location.assign('/');
}

/** The server said this browser isn't logged in. */
export function sessionEnded() {
  remember(false);
  if (location.pathname !== '/login') location.assign('/login');
}

async function askSession(): Promise<{ on: boolean; person: Person | null }> {
  try {
    const r = await fetch('/api/session');
    const out = await r.json();
    return { on: !!out.signedIn, person: out.person ?? null };
  } catch {
    // Vite with no API server behind it, showing sample data only. A built site never takes this path.
    return { on: import.meta.env.DEV, person: null };
  }
}

export function LoginGate({ children }: { children: ReactNode }) {
  const { pathname } = useLocation();
  const [signedIn, setSignedIn] = useState<boolean | null>(null);
  const [name, setName] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [sending, setSending] = useState(false);
  const { setMe } = useApp();

  useEffect(() => {
    askSession().then(({ on, person }) => {
      remember(on);
      setMe(person);
      // The note was out of date: the session ran out, so "/" goes back to the public home page.
      if (!on && location.pathname === '/') location.reload();
      else setSignedIn(on);
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  if (signedIn === null) return null;
  if (signedIn) return pathname === '/login' ? <Navigate to="/" replace /> : <>{children}</>;

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setSending(true);
    setError('');
    try {
      const r = await fetch('/api/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ name, password }) });
      const out = await r.json();
      if (r.ok && out.ok) {
        remember(true);
        setMe((await askSession()).person);
        setSignedIn(true);
      } else {
        setError(out.summary ?? 'Could not log in.');
      }
    } catch {
      setError("Can't reach the server. Try again in a minute.");
    }
    setSending(false);
  };

  return (
    <main className="login-page">
      <form className="login-card" onSubmit={submit}>
        <div className="login-brand">
          <BrandMark />
          <span>Ads engine</span>
        </div>
        <h1>Log in</h1>
        <label>
          Name
          <input value={name} onChange={(e) => setName(e.target.value)} autoComplete="username" autoFocus required />
        </label>
        <label>
          Password
          <input type="password" value={password} onChange={(e) => setPassword(e.target.value)} autoComplete="current-password" required />
        </label>
        {error && (
          <p className="login-error" role="alert">
            {error}
          </p>
        )}
        <button className="btn primary login-submit" type="submit" disabled={sending}>
          {sending ? 'Logging in…' : 'Log in'}
        </button>
      </form>
    </main>
  );
}

/** /setup#token=… — a new person (or one whose password was reset) picks their password. The token is in the
 *  part after #, which browsers never send to any server, so it doesn't land in logs. */
export function SetupPage() {
  const token = new URLSearchParams(location.hash.slice(1)).get('token') ?? '';
  const [password, setPassword] = useState('');
  const [again, setAgain] = useState('');
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [sending, setSending] = useState(false);
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (password !== again) return setMsg({ ok: false, text: 'The two passwords are not the same.' });
    setSending(true);
    try {
      const r = await fetch('/api/setup-password', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ token, password }) });
      const out = await r.json();
      setMsg({ ok: !!out.ok, text: out.summary ?? (out.ok ? 'Done.' : 'Could not set the password.') });
      if (out.ok) history.replaceState(null, '', '/setup'); // the link is used up; drop it from the address bar
    } catch {
      setMsg({ ok: false, text: "Can't reach the server. Try again in a minute." });
    }
    setSending(false);
  };
  return (
    <main className="login-page">
      <form className="login-card" onSubmit={submit}>
        <div className="login-brand">
          <BrandMark />
          <span>Ads engine</span>
        </div>
        <h1>Set your password</h1>
        {!token && !msg?.ok ? (
          <p className="login-error" role="alert">This link is missing its code. Ask an admin for a new setup link.</p>
        ) : msg?.ok ? (
          <>
            <p role="status">{msg.text}</p>
            <a className="btn primary login-submit" href="/login">Go to log in</a>
          </>
        ) : (
          <>
            <p className="small muted">At least 12 characters. A short sentence is easy to remember and hard to guess.</p>
            <label>
              New password
              <input type="password" value={password} onChange={(e) => setPassword(e.target.value)} autoComplete="new-password" minLength={12} autoFocus required />
            </label>
            <label>
              Same password again
              <input type="password" value={again} onChange={(e) => setAgain(e.target.value)} autoComplete="new-password" minLength={12} required />
            </label>
            {msg && <p className="login-error" role="alert">{msg.text}</p>}
            <button className="btn primary login-submit" type="submit" disabled={sending}>
              {sending ? 'Saving…' : 'Save password'}
            </button>
          </>
        )}
      </form>
    </main>
  );
}
