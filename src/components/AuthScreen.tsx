import React, { useEffect, useState } from 'react';
import { ShieldCheck, KeyRound, Sun, Moon, CheckCircle2, UserPlus, Mail } from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { apiFetch } from '../lib/api';

type AuthMode = 'login' | 'register' | 'forgot' | 'activate' | 'reset' | 'bootstrap';

function getInitialAction(): { mode: AuthMode; token: string } {
  try {
    const params = new URLSearchParams(window.location.search);
    const action = params.get('action');
    const token = params.get('token') || '';
    if (action === 'activate-account' && token) return { mode: 'activate', token };
    if (action === 'reset-password' && token) return { mode: 'reset', token };
  } catch {
    // ignore
  }
  return { mode: 'login', token: '' };
}

export const AuthScreen: React.FC = () => {
  const {
    signInWithGoogle,
    signInWithPassword,
    submitRegistrationRequest,
    bootstrapLocalAdmin,
    darkMode,
    toggleDarkMode,
  } = useAuth();

  const initial = getInitialAction();
  const [mode, setMode] = useState<AuthMode>(initial.mode);
  const [actionToken, setActionToken] = useState(initial.token);
  const [canClaimLocalAdmin, setCanClaimLocalAdmin] = useState(false);

  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [phone, setPhone] = useState('');
  const [requestedRole, setRequestedRole] = useState('OPERATIONS_OPERATOR');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [mfaCode, setMfaCode] = useState('');
  const [mfaRequired, setMfaRequired] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  useEffect(() => {
    apiFetch<{ canClaimLocalAdmin: boolean }>('/auth/bootstrap-status')
      .then((res) => setCanClaimLocalAdmin(res.canClaimLocalAdmin))
      .catch(() => {});
  }, []);

  const clearUrlAction = () => {
    try {
      const url = new URL(window.location.href);
      url.searchParams.delete('action');
      url.searchParams.delete('token');
      window.history.replaceState({}, '', url.toString());
    } catch {
      // ignore
    }
  };

  const handleGoogle = async () => {
    setError(null);
    setNotice(null);
    setBusy(true);
    try {
      await signInWithGoogle();
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Google sign-in failed.');
    } finally {
      setBusy(false);
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setNotice(null);
    setBusy(true);
    try {
      if (mode === 'login') {
        await signInWithPassword(email, password, mfaRequired ? mfaCode : undefined);
      } else if (mode === 'bootstrap') {
        await bootstrapLocalAdmin({ name, email, password });
      } else if (mode === 'register') {
        if (password !== confirmPassword) {
          throw new Error('Passwords do not match.');
        }
        const res = await submitRegistrationRequest({
          name,
          email,
          phone: phone.trim() || undefined,
          password,
          requestedRole,
        });
        setNotice(res.message);
        setPassword('');
        setConfirmPassword('');
      } else if (mode === 'forgot') {
        const res = await apiFetch<{ message: string }>('/auth/password-reset/request', {
          method: 'POST',
          body: JSON.stringify({ email }),
        });
        setNotice(res.message);
      } else if (mode === 'activate') {
        const res = await apiFetch<{ message: string }>('/auth/activate-account', {
          method: 'POST',
          body: JSON.stringify({ token: actionToken }),
        });
        setNotice(res.message);
        clearUrlAction();
        setMode('login');
      } else if (mode === 'reset') {
        if (password !== confirmPassword) {
          throw new Error('Passwords do not match.');
        }
        const res = await apiFetch<{ message: string }>('/auth/password-reset/confirm', {
          method: 'POST',
          body: JSON.stringify({ token: actionToken, newPassword: password }),
        });
        setNotice(res.message);
        setPassword('');
        setConfirmPassword('');
        clearUrlAction();
        setMode('login');
      }
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Request failed.';
      if (msg.toLowerCase().includes('multi-factor')) {
        setMfaRequired(true);
      }
      setError(msg);
    } finally {
      setBusy(false);
    }
  };

  const switchMode = (next: AuthMode) => {
    setMode(next);
    setError(null);
    setNotice(null);
  };

  return (
    <div className="min-h-screen relative flex items-center justify-center p-6 bg-[#0E1826] text-[#0F172A] dark:text-slate-100 overflow-hidden">
      <img
        src="/src/assets/images/ev_charger_outline_1796899032427.jpg"
        alt="EV charger and electric vehicle outline background"
        referrerPolicy="no-referrer"
        className="absolute inset-0 w-full h-full object-cover object-center select-none pointer-events-none"
      />
      <div className="absolute inset-0 bg-[#0B1120]/30 pointer-events-none" />

      <button
        type="button"
        onClick={toggleDarkMode}
        className="absolute top-6 right-6 z-20 p-2 rounded-lg border border-slate-700/80 bg-[#0E1826]/65 text-slate-200 hover:bg-slate-800 transition-colors backdrop-blur-xs"
        title="Toggle light or dark theme"
      >
        {darkMode ? <Sun className="w-4 h-4" /> : <Moon className="w-4 h-4" />}
      </button>

      <div className="relative z-10 w-full max-w-md bg-white/55 dark:bg-[#0F172A]/50 backdrop-blur-md border border-white/40 dark:border-slate-600/40 rounded-xl p-8 shadow-2xl">
        <div className="mb-5 text-center">
          <h2 className="font-display text-2xl font-bold tracking-tight text-slate-900 dark:text-white">
            PRIME CSMS
          </h2>
          <p className="text-[11px] font-medium tracking-widest uppercase text-slate-700 dark:text-slate-300 mt-1">
            CHARGING STATION MANAGEMENT SYSTEM
          </p>
        </div>

        {/* Mode Switcher */}
        {mode !== 'activate' && mode !== 'reset' && (
          <div className="flex items-center gap-1 p-1 bg-white/40 dark:bg-slate-800/50 border border-white/30 dark:border-slate-700/50 rounded-lg mb-5 backdrop-blur-xs">
            <button
              type="button"
              onClick={() => switchMode('login')}
              className={`flex-1 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                mode === 'login'
                  ? 'bg-white/85 dark:bg-slate-900/80 text-slate-900 dark:text-white shadow-xs'
                  : 'text-slate-700 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white'
              }`}
            >
              Sign In
            </button>
            <button
              type="button"
              onClick={() => switchMode('register')}
              className={`flex-1 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                mode === 'register'
                  ? 'bg-white/85 dark:bg-slate-900/80 text-slate-900 dark:text-white shadow-xs'
                  : 'text-slate-700 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white'
              }`}
            >
              Request Access
            </button>
            {canClaimLocalAdmin && (
              <button
                type="button"
                onClick={() => switchMode('bootstrap')}
                className={`flex-1 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                  mode === 'bootstrap'
                    ? 'bg-white/85 dark:bg-slate-900/80 text-slate-900 dark:text-white shadow-xs'
                    : 'text-slate-700 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white'
                }`}
              >
                Admin Setup
              </button>
            )}
          </div>
        )}

        {mode === 'login' && (
          <>
            <button
              type="button"
              disabled={busy}
              onClick={handleGoogle}
              className="w-full flex items-center justify-center gap-2.5 px-4 py-2.5 rounded-lg bg-red-600/95 hover:bg-red-700 text-white font-medium text-sm transition-colors disabled:opacity-60 whitespace-nowrap"
            >
              <ShieldCheck className="w-4 h-4" />
              <span>Continue with Google Account</span>
            </button>

            <div className="my-4 flex items-center gap-3">
              <div className="flex-1 h-px bg-slate-400/50 dark:bg-slate-600/60" />
              <span className="text-xs font-medium text-slate-700 dark:text-slate-300">or email &amp; password</span>
              <div className="flex-1 h-px bg-slate-400/50 dark:bg-slate-600/60" />
            </div>
          </>
        )}

        {error && (
          <div className="mb-4 px-3.5 py-2.5 rounded-lg bg-red-50/85 dark:bg-red-950/70 border border-red-200 dark:border-red-900 text-xs text-red-700 dark:text-red-300">
            {error}
          </div>
        )}

        {notice && (
          <div className="mb-4 px-3.5 py-2.5 rounded-lg bg-emerald-50/85 dark:bg-emerald-950/70 border border-emerald-200 dark:border-emerald-900 text-xs text-emerald-700 dark:text-emerald-300 flex items-start gap-2">
            <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5" />
            <span>{notice}</span>
          </div>
        )}

        <form onSubmit={handleSubmit} className="space-y-3.5">
          {(mode === 'register' || mode === 'bootstrap') && (
            <div>
              <label className="block text-xs font-medium text-slate-800 dark:text-slate-200 mb-1">
                Full Name
              </label>
              <input
                type="text"
                required
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="Full Name"
                className="w-full px-3 py-2 text-sm rounded-lg border border-slate-300/80 dark:border-slate-600/70 bg-white/65 dark:bg-slate-900/55 text-slate-900 dark:text-slate-100 placeholder:text-slate-500 dark:placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-red-500/40"
              />
            </div>
          )}

          {(mode === 'login' || mode === 'register' || mode === 'forgot' || mode === 'bootstrap') && (
            <div>
              <label className="block text-xs font-medium text-slate-800 dark:text-slate-200 mb-1">
                Email Address
              </label>
              <input
                type="email"
                required
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="user@primerenewables.com.np"
                className="w-full px-3 py-2 text-sm rounded-lg border border-slate-300/80 dark:border-slate-600/70 bg-white/65 dark:bg-slate-900/55 text-slate-900 dark:text-slate-100 placeholder:text-slate-500 dark:placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-red-500/40"
              />
            </div>
          )}

          {mode === 'register' && (
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-medium text-slate-800 dark:text-slate-200 mb-1">
                  Phone (Optional)
                </label>
                <input
                  type="tel"
                  value={phone}
                  onChange={(e) => setPhone(e.target.value)}
                  placeholder="+977-98..."
                  className="w-full px-3 py-2 text-sm rounded-lg border border-slate-300/80 dark:border-slate-600/70 bg-white/65 dark:bg-slate-900/55 text-slate-900 dark:text-slate-100 placeholder:text-slate-500 dark:placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-red-500/40"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-800 dark:text-slate-200 mb-1">
                  Requested Role
                </label>
                <select
                  value={requestedRole}
                  onChange={(e) => setRequestedRole(e.target.value)}
                  className="w-full px-2.5 py-2 text-sm rounded-lg border border-slate-300/80 dark:border-slate-600/70 bg-white/65 dark:bg-slate-900/55 text-slate-900 dark:text-slate-100"
                >
                  <option value="CPO_ADMIN">Administrator</option>
                  <option value="STATION_MANAGER">Station Manager</option>
                  <option value="OPERATIONS_OPERATOR">Operator</option>
                  <option value="FINANCE_MANAGER">Finance</option>
                  <option value="MAINTENANCE_TECHNICIAN">Maintenance</option>
                </select>
              </div>
            </div>
          )}

          {(mode === 'activate' || mode === 'reset') && (
            <div>
              <label className="block text-xs font-medium text-slate-800 dark:text-slate-200 mb-1">
                Verification Token
              </label>
              <input
                type="text"
                required
                value={actionToken}
                onChange={(e) => setActionToken(e.target.value)}
                className="w-full px-3 py-2 text-xs font-mono rounded-lg border border-slate-300/80 dark:border-slate-600/70 bg-white/65 dark:bg-slate-900/55 text-slate-900 dark:text-slate-100"
              />
            </div>
          )}

          {(mode === 'login' || mode === 'register' || mode === 'bootstrap' || mode === 'reset') && (
            <div>
              <label className="block text-xs font-medium text-slate-800 dark:text-slate-200 mb-1">
                {mode === 'reset' ? 'New Password' : 'Password'}
              </label>
              <input
                type="password"
                required
                minLength={mode === 'login' ? 6 : 8}
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder={mode === 'login' ? 'Enter password' : 'Min. 8 chars with letters & numbers'}
                className="w-full px-3 py-2 text-sm rounded-lg border border-slate-300/80 dark:border-slate-600/70 bg-white/65 dark:bg-slate-900/55 text-slate-900 dark:text-slate-100 placeholder:text-slate-500 dark:placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-red-500/40"
              />
            </div>
          )}

          {(mode === 'register' || mode === 'reset') && (
            <div>
              <label className="block text-xs font-medium text-slate-800 dark:text-slate-200 mb-1">
                Confirm Password
              </label>
              <input
                type="password"
                required
                minLength={8}
                value={confirmPassword}
                onChange={(e) => setConfirmPassword(e.target.value)}
                placeholder="Repeat password"
                className="w-full px-3 py-2 text-sm rounded-lg border border-slate-300/80 dark:border-slate-600/70 bg-white/65 dark:bg-slate-900/55 text-slate-900 dark:text-slate-100 placeholder:text-slate-500 dark:placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-red-500/40"
              />
            </div>
          )}

          {mode === 'login' && mfaRequired && (
            <div>
              <label className="block text-xs font-medium text-slate-800 dark:text-slate-200 mb-1">
                Authenticator Code (6 digits)
              </label>
              <input
                type="text"
                inputMode="numeric"
                pattern="\d{6}"
                maxLength={6}
                required
                value={mfaCode}
                onChange={(e) => setMfaCode(e.target.value.replace(/\D/g, '').slice(0, 6))}
                placeholder="123456"
                className="w-full px-3 py-2 text-sm tracking-widest font-mono rounded-lg border border-slate-300/80 dark:border-slate-600/70 bg-white/65 dark:bg-slate-900/55 text-slate-900 dark:text-slate-100"
              />
            </div>
          )}

          <button
            type="submit"
            disabled={busy}
            className="w-full inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-lg bg-slate-900 hover:bg-slate-800 dark:bg-slate-100 dark:hover:bg-white text-white dark:text-slate-900 font-medium text-sm transition-colors disabled:opacity-60"
          >
            {mode === 'register' ? (
              <UserPlus className="w-4 h-4" />
            ) : mode === 'forgot' ? (
              <Mail className="w-4 h-4" />
            ) : (
              <KeyRound className="w-4 h-4" />
            )}
            <span>
              {busy
                ? 'Processing...'
                : mode === 'login'
                  ? 'Sign In'
                  : mode === 'register'
                    ? 'Submit Registration Request'
                    : mode === 'forgot'
                      ? 'Request Password Recovery'
                      : mode === 'activate'
                        ? 'Activate Account'
                        : mode === 'reset'
                          ? 'Set New Password'
                          : 'Initialize Super Admin'}
            </span>
          </button>
        </form>

        <div className="mt-4 flex items-center justify-between text-xs text-slate-700 dark:text-slate-300">
          {mode === 'login' ? (
            <button
              type="button"
              onClick={() => switchMode('forgot')}
              className="font-medium hover:text-red-600 dark:hover:text-red-400 hover:underline"
            >
              Forgot password?
            </button>
          ) : (
            <button
              type="button"
              onClick={() => switchMode('login')}
              className="font-medium hover:text-red-600 dark:hover:text-red-400 hover:underline"
            >
              Back to Sign In
            </button>
          )}
          {mode === 'register' && (
            <span className="text-[11px] text-slate-700 dark:text-slate-300">Requires Super Admin approval</span>
          )}
          {mode === 'forgot' && (
            <span className="text-[11px] text-slate-700 dark:text-slate-300">Admin-approved reset link</span>
          )}
        </div>
      </div>
    </div>
  );
};
