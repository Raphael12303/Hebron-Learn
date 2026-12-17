import { useEffect, useState, type FormEvent } from 'react';
import { KeyRound, ShieldCheck } from 'lucide-react';
import type { UserProfile } from '../shared/constants.ts';
import { apiRequest, setAuthToken } from '../lib/api.ts';

interface AdminGateProps {
  onAuthenticated: (user: UserProfile) => void;
  onExitAdminRoute: () => void;
  onToast: (msg: string, tone?: 'success' | 'error') => void;
}

export function AdminGate({ onAuthenticated, onExitAdminRoute, onToast }: AdminGateProps) {
  const [adminClaimed, setAdminClaimed] = useState<boolean | null>(null);
  const [envPasscodeConfigured, setEnvPasscodeConfigured] = useState(false);
  const [usePasscodeClaim, setUsePasscodeClaim] = useState(false);

  const [email, setEmail] = useState('');
  const [fullName, setFullName] = useState('Campus Administrator');
  const [password, setPassword] = useState('');
  const [passcode, setPasscode] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    apiRequest<{ adminClaimed: boolean; envPasscodeConfigured: boolean }>('/api/auth/bootstrap-status')
      .then((res) => {
        setAdminClaimed(res.adminClaimed);
        setEnvPasscodeConfigured(res.envPasscodeConfigured);
        setUsePasscodeClaim(!res.adminClaimed);
      })
      .catch(() => {
        setAdminClaimed(true);
        setUsePasscodeClaim(false);
      });
  }, []);

  const isClaimMode = adminClaimed === false || (envPasscodeConfigured && usePasscodeClaim);

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    setError('');
    setLoading(true);
    try {
      if (isClaimMode) {
        const res = await apiRequest<{ token: string; user: UserProfile }>('/api/auth/claim-admin', {
          method: 'POST',
          body: JSON.stringify({
            email,
            fullName,
            password,
            passcode,
          }),
        });
        setAuthToken(res.token);
        onAuthenticated(res.user);
        onToast('Admin session unlocked.');
      } else {
        const res = await apiRequest<{ token: string; user: UserProfile }>('/api/auth/login', {
          method: 'POST',
          body: JSON.stringify({ identifier: email, password }),
        });
        if (res.user.role !== 'admin') {
          setError('This account does not have administrator privileges.');
          return;
        }
        setAuthToken(res.token);
        onAuthenticated(res.user);
        onToast('Admin session unlocked.');
      }
    } catch (err: any) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className="min-h-screen bg-[#F8FAFC] flex items-center justify-center p-4">
      <div className="w-full max-w-md rounded-2xl border border-slate-200 bg-white p-6 sm:p-8 shadow-sm space-y-5">
        <div className="flex items-center justify-between">
          <img
            src="/assets/aistudio/hebron_learn_logo.png"
            alt="Hebron Learn"
            className="h-9 sm:h-10 w-auto object-contain"
          />
          <button
            type="button"
            onClick={onExitAdminRoute}
            className="text-xs font-semibold text-slate-500 hover:text-slate-900"
          >
            Back to App
          </button>
        </div>

        <div className="flex items-start gap-3">
          <div className="rounded-xl bg-violet-50 p-2.5 text-violet-800">
            <ShieldCheck className="h-5 w-5" />
          </div>
          <div>
            <h1 className="text-xl font-bold text-slate-900">
              {adminClaimed === false
                ? 'Initialize Admin Access'
                : isClaimMode
                  ? 'Claim or Reset Admin Access'
                  : 'Admin Console Sign In'}
            </h1>
            <p className="mt-1 text-xs text-slate-600 leading-relaxed">
              {adminClaimed === false
                ? 'Set your @stu.cu.edu.ng admin email and password once to lock and protect /admin. You can change the password anytime inside the console.'
                : isClaimMode
                  ? 'Verify with your server ADMIN_PASSCODE to assign or reset an @stu.cu.edu.ng admin account and password.'
                  : 'Sign in with your administrator email and password to manage tutors, applications, and payments.'}
            </p>
          </div>
        </div>

        {error && (
          <div className="rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-xs text-red-800">
            {error}
          </div>
        )}

        <form onSubmit={handleSubmit} className="space-y-4">
          {isClaimMode && (
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">Admin Full Name</label>
              <input
                type="text"
                required
                value={fullName}
                onChange={(e) => setFullName(e.target.value)}
                className="w-full rounded-xl border border-slate-300 px-3.5 py-2.5 text-sm focus:border-violet-700 focus:outline-none"
              />
            </div>
          )}

          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1">
              Admin Email (@stu.cu.edu.ng)
            </label>
            <input
              type="email"
              required
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder="rogwanighie.2402036@stu.cu.edu.ng"
              className="w-full rounded-xl border border-slate-300 px-3.5 py-2.5 text-sm font-mono focus:border-violet-700 focus:outline-none"
            />
          </div>

          {isClaimMode && envPasscodeConfigured && (
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">
                Server Admin Passcode
              </label>
              <div className="relative">
                <KeyRound className="h-4 w-4 text-slate-400 absolute left-3 top-3" />
                <input
                  type="password"
                  required
                  value={passcode}
                  onChange={(e) => setPasscode(e.target.value)}
                  className="w-full rounded-xl border border-slate-300 pl-9 pr-3.5 py-2.5 text-sm focus:border-violet-700 focus:outline-none"
                />
              </div>
            </div>
          )}

          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1">
              {isClaimMode ? 'Set Admin Password (min 8 characters)' : 'Admin Password'}
            </label>
            <input
              type="password"
              required
              minLength={8}
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder="Enter admin password"
              className="w-full rounded-xl border border-slate-300 px-3.5 py-2.5 text-sm focus:border-violet-700 focus:outline-none"
            />
          </div>

          <button
            type="submit"
            disabled={loading || adminClaimed === null}
            className="w-full rounded-xl bg-violet-900 px-4 py-2.5 text-sm font-semibold text-white hover:bg-violet-950 disabled:opacity-60 transition-colors"
          >
            {loading
              ? 'Verifying...'
              : isClaimMode
                ? 'Save & Open /admin'
                : 'Sign In to /admin'}
          </button>
        </form>

        {adminClaimed === true && envPasscodeConfigured && (
          <div className="pt-1 text-center">
            <button
              type="button"
              onClick={() => {
                setError('');
                setUsePasscodeClaim((prev) => !prev);
              }}
              className="text-xs font-semibold text-violet-700 hover:text-violet-900"
            >
              {usePasscodeClaim
                ? 'Back to Email & Password Sign In'
                : 'Claim or Reset Admin Password with Server Passcode'}
            </button>
          </div>
        )}
      </div>
    </div>
  );
}
