import { useEffect, useState, type FormEvent } from 'react';
import { GraduationCap, MailCheck, User, X } from 'lucide-react';
import {
  ALLOWED_EMAIL_DOMAIN,
  COLLEGES_AND_DEPARTMENTS,
  DEPARTMENTS,
  HALLS,
  LEVELS,
  type UserProfile,
} from '../shared/constants.ts';
import { apiRequest, setAuthToken } from '../lib/api.ts';

interface AuthModalProps {
  open: boolean;
  initialMode?: 'login' | 'register';
  onClose: () => void;
  onAuthenticated: (user: UserProfile, loginAs?: 'student' | 'tutor') => void;
  onToast: (msg: string, tone?: 'success' | 'error') => void;
}

export function AuthModal({
  open,
  initialMode = 'login',
  onClose,
  onAuthenticated,
  onToast,
}: AuthModalProps) {
  const [mode, setMode] = useState<'login' | 'register' | 'otp'>(initialMode);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');

  // Login fields
  const [loginAs, setLoginAs] = useState<'student' | 'tutor'>('student');
  const [identifier, setIdentifier] = useState('');
  const [loginPassword, setLoginPassword] = useState('');

  // Student Registration fields
  const [username, setUsername] = useState('');
  const [fullName, setFullName] = useState('');
  const [email, setEmail] = useState('');
  const [regNumber, setRegNumber] = useState('');
  const [department, setDepartment] = useState<string>(DEPARTMENTS[2] || DEPARTMENTS[0]);
  const [level, setLevel] = useState<number>(200);
  const [hall, setHall] = useState<string>(HALLS[0]);
  const [roomNumber, setRoomNumber] = useState('');
  const [regPassword, setRegPassword] = useState('');

  // OTP fields
  const [otpEmail, setOtpEmail] = useState('');
  const [otpCode, setOtpCode] = useState('');
  const [devOtpPreview, setDevOtpPreview] = useState('');

  useEffect(() => {
    if (!open) return;
    setMode(initialMode);
    setError('');
  }, [open, initialMode]);

  if (!open) return null;

  async function handleLogin(e: FormEvent) {
    e.preventDefault();
    setError('');
    setLoading(true);
    try {
      const res = await apiRequest<{ token: string; user: UserProfile }>('/api/auth/login', {
        method: 'POST',
        body: JSON.stringify({ identifier, password: loginPassword, loginAs }),
      });
      setAuthToken(res.token);
      onAuthenticated(res.user, loginAs);
      onToast(
        loginAs === 'tutor'
          ? `Welcome to Tutor Hub, ${res.user.fullName}`
          : `Welcome back, ${res.user.fullName}`
      );
      onClose();
    } catch (err: any) {
      if (err.data?.needsVerification && err.data?.email) {
        setOtpEmail(err.data.email);
        setMode('otp');
        setError('Please verify your @stu.cu.edu.ng OTP first.');
      } else {
        setError(err.message);
      }
    } finally {
      setLoading(false);
    }
  }

  async function handleRegister(e: FormEvent) {
    e.preventDefault();
    setError('');
    if (!email.trim().toLowerCase().endsWith(ALLOWED_EMAIL_DOMAIN)) {
      setError(`Email must end with ${ALLOWED_EMAIL_DOMAIN}`);
      return;
    }

    setLoading(true);
    try {
      const res = await apiRequest<{ email: string; devOtpPreview: string; message: string }>(
        '/api/auth/register',
        {
          method: 'POST',
          body: JSON.stringify({
            username,
            fullName,
            email,
            password: regPassword,
            regNumber,
            department,
            level,
            hall,
            roomNumber,
          }),
        }
      );
      setOtpEmail(res.email);
      setDevOtpPreview(res.devOtpPreview || '');
      setMode('otp');
      onToast(res.message);
    } catch (err: any) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  }

  async function handleVerifyOtp(e: FormEvent) {
    e.preventDefault();
    setError('');
    setLoading(true);
    try {
      const res = await apiRequest<{ token: string; user: UserProfile }>('/api/auth/verify-otp', {
        method: 'POST',
        body: JSON.stringify({ email: otpEmail, otp: otpCode }),
      });
      setAuthToken(res.token);
      onAuthenticated(res.user, 'student');
      onToast('Student email verified! Welcome to Hebron Learn.');
      onClose();
    } catch (err: any) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  }

  async function handleResendOtp() {
    setError('');
    setLoading(true);
    try {
      const res = await apiRequest<{ devOtpPreview: string }>('/api/auth/resend-otp', {
        method: 'POST',
        body: JSON.stringify({ email: otpEmail }),
      });
      setDevOtpPreview(res.devOtpPreview || '');
      onToast('Fresh verification OTP issued.');
    } catch (err: any) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4 backdrop-blur-xs">
      <div className="relative w-full max-w-xl rounded-2xl border border-slate-200 bg-white shadow-xl max-h-[92vh] overflow-y-auto">
        <div className="flex items-center justify-between border-b border-slate-200 px-6 py-4">
          <img
            src="/assets/aistudio/hebron_learn_logo.png"
            alt="Hebron Learn"
            className="h-9 sm:h-10 w-auto object-contain"
          />
          <button
            type="button"
            onClick={onClose}
            aria-label="Close modal"
            className="rounded-lg p-2 text-slate-500 hover:bg-slate-100 hover:text-slate-900"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        <div className="px-6 pt-4">
          <div className="flex items-center gap-1 rounded-xl bg-slate-100 p-1">
            <button
              type="button"
              onClick={() => {
                setMode('login');
                setError('');
              }}
              className={`flex-1 rounded-lg px-3 py-2 text-xs font-semibold whitespace-nowrap transition-colors ${
                mode === 'login'
                  ? 'bg-white text-slate-900 shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              Sign In
            </button>
            <button
              type="button"
              onClick={() => {
                setMode('register');
                setError('');
              }}
              className={`flex-1 rounded-lg px-3 py-2 text-xs font-semibold whitespace-nowrap transition-colors ${
                mode === 'register' || mode === 'otp'
                  ? 'bg-white text-slate-900 shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              Create Student Account
            </button>
          </div>
        </div>

        <div className="p-6">
          {error && (
            <div className="mb-4 rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800">
              {error}
            </div>
          )}

          {mode === 'login' && (
            <form onSubmit={handleLogin} className="space-y-4">
              <div>
                <h2 className="text-xl font-bold text-slate-900">Campus Portal Sign In</h2>
                <p className="mt-1 text-sm text-slate-600">
                  Choose Student or Tutor sign in using your verified{' '}
                  <span className="font-mono text-xs">@stu.cu.edu.ng</span> email or username.
                </p>
              </div>

              {/* Student vs Tutor Login Selector */}
              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  onClick={() => {
                    setLoginAs('student');
                    setError('');
                  }}
                  className={`flex items-center justify-center gap-2 rounded-xl border px-3 py-2.5 text-xs font-semibold transition-colors ${
                    loginAs === 'student'
                      ? 'border-blue-700 bg-blue-50 text-blue-900'
                      : 'border-slate-200 bg-white text-slate-600 hover:bg-slate-50'
                  }`}
                >
                  <User className="h-4 w-4" />
                  Log In as Student
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setLoginAs('tutor');
                    setError('');
                  }}
                  className={`flex items-center justify-center gap-2 rounded-xl border px-3 py-2.5 text-xs font-semibold transition-colors ${
                    loginAs === 'tutor'
                      ? 'border-blue-700 bg-blue-50 text-blue-900'
                      : 'border-slate-200 bg-white text-slate-600 hover:bg-slate-50'
                  }`}
                >
                  <GraduationCap className="h-4 w-4" />
                  Log In as Tutor
                </button>
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                  Email or Username
                </label>
                <input
                  type="text"
                  required
                  value={identifier}
                  onChange={(e) => setIdentifier(e.target.value)}
                  placeholder={loginAs === 'tutor' ? 'chidiogo.nwachukwu@stu.cu.edu.ng' : 'jane.doe@stu.cu.edu.ng'}
                  className="w-full rounded-xl border border-slate-300 px-3.5 py-2.5 text-sm focus:border-blue-600 focus:outline-none"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1.5">Password</label>
                <input
                  type="password"
                  required
                  value={loginPassword}
                  onChange={(e) => setLoginPassword(e.target.value)}
                  placeholder="Enter your password"
                  className="w-full rounded-xl border border-slate-300 px-3.5 py-2.5 text-sm focus:border-blue-600 focus:outline-none"
                />
              </div>
              <button
                type="submit"
                disabled={loading}
                className="w-full rounded-xl bg-blue-700 px-4 py-2.5 text-sm font-semibold text-white hover:bg-blue-800 disabled:opacity-60 transition-colors"
              >
                {loading
                  ? 'Signing in...'
                  : loginAs === 'tutor'
                    ? 'Sign In to Tutor Hub'
                    : 'Sign In as Student'}
              </button>
              {loginAs === 'tutor' && (
                <p className="text-[11px] text-slate-500 text-center">
                  You must first have a verified student account and an approved tutor profile. Apply anytime via{' '}
                  <span className="font-semibold text-slate-700">Become a Tutor</span>.
                </p>
              )}
            </form>
          )}

          {mode === 'register' && (
            <form onSubmit={handleRegister} className="space-y-4">
              <div>
                <h2 className="text-xl font-bold text-slate-900">Create Student Account</h2>
                <p className="mt-1 text-sm text-slate-600">
                  All tutors start as verified <span className="font-mono text-xs">@stu.cu.edu.ng</span> students. Once registered, use{' '}
                  <span className="font-semibold text-slate-800">Become a Tutor</span> to apply.
                </p>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">Full Name</label>
                  <input
                    type="text"
                    required
                    value={fullName}
                    onChange={(e) => setFullName(e.target.value)}
                    placeholder="Chinedu Okafor"
                    className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm focus:border-blue-600 focus:outline-none"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">Username</label>
                  <input
                    type="text"
                    required
                    value={username}
                    onChange={(e) => setUsername(e.target.value)}
                    placeholder="chinedu.o"
                    className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm focus:border-blue-600 focus:outline-none"
                  />
                </div>
                <div className="sm:col-span-2">
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    University Email (@stu.cu.edu.ng)
                  </label>
                  <input
                    type="email"
                    required
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    placeholder="chinedu.okafor@stu.cu.edu.ng"
                    className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm focus:border-blue-600 focus:outline-none"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    Reg / Matric Number
                  </label>
                  <input
                    type="text"
                    required
                    value={regNumber}
                    onChange={(e) => setRegNumber(e.target.value)}
                    placeholder="23CH034219"
                    className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm font-mono focus:border-blue-600 focus:outline-none"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">Level</label>
                  <select
                    value={level}
                    onChange={(e) => setLevel(Number(e.target.value))}
                    className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm bg-white focus:border-blue-600 focus:outline-none"
                  >
                    {LEVELS.map((l) => (
                      <option key={l} value={l}>
                        {l} Level
                      </option>
                    ))}
                  </select>
                </div>
                <div className="sm:col-span-2">
                  <label className="block text-xs font-semibold text-slate-700 mb-1">Department</label>
                  <select
                    value={department}
                    onChange={(e) => setDepartment(e.target.value)}
                    className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm bg-white focus:border-blue-600 focus:outline-none"
                  >
                    {COLLEGES_AND_DEPARTMENTS.map((c) => (
                      <optgroup key={c.college} label={c.college}>
                        {c.departments.map((d) => (
                          <option key={d} value={d}>
                            {d}
                          </option>
                        ))}
                      </optgroup>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    Hall of Residence
                  </label>
                  <select
                    value={hall}
                    onChange={(e) => setHall(e.target.value)}
                    className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm bg-white focus:border-blue-600 focus:outline-none"
                  >
                    {HALLS.map((h) => (
                      <option key={h} value={h}>
                        {h} Hall
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">Room Number</label>
                  <input
                    type="text"
                    required
                    value={roomNumber}
                    onChange={(e) => setRoomNumber(e.target.value)}
                    placeholder="B204"
                    className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm font-mono focus:border-blue-600 focus:outline-none"
                  />
                </div>
                <div className="sm:col-span-2">
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    Password (minimum 8 characters)
                  </label>
                  <input
                    type="password"
                    required
                    minLength={8}
                    value={regPassword}
                    onChange={(e) => setRegPassword(e.target.value)}
                    placeholder="Create a secure password"
                    className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm focus:border-blue-600 focus:outline-none"
                  />
                </div>
              </div>

              <button
                type="submit"
                disabled={loading}
                className="w-full rounded-xl bg-blue-700 px-4 py-2.5 text-sm font-semibold text-white hover:bg-blue-800 disabled:opacity-60 transition-colors"
              >
                {loading ? 'Sending OTP...' : 'Register Student Account & Verify Email'}
              </button>
            </form>
          )}

          {mode === 'otp' && (
            <form onSubmit={handleVerifyOtp} className="space-y-4">
              <div className="flex items-start gap-3">
                <div className="rounded-xl bg-blue-50 p-2.5 text-blue-700">
                  <MailCheck className="h-5 w-5" />
                </div>
                <div>
                  <h2 className="text-xl font-bold text-slate-900">Verify Student Email</h2>
                  <p className="mt-1 text-sm text-slate-600">
                    Enter the 6-digit OTP issued for <span className="font-mono text-slate-900">{otpEmail}</span>.
                  </p>
                </div>
              </div>

              {devOtpPreview && (
                <div className="rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-xs text-emerald-900">
                  Sandbox OTP Preview (SMTP bypass for testing):{' '}
                  <span className="font-mono font-bold text-sm tracking-widest ml-1">{devOtpPreview}</span>
                </div>
              )}

              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1.5">6-Digit OTP Code</label>
                <input
                  type="text"
                  required
                  maxLength={6}
                  value={otpCode}
                  onChange={(e) => setOtpCode(e.target.value.replace(/\D/g, ''))}
                  placeholder="123456"
                  className="w-full rounded-xl border border-slate-300 px-4 py-3 text-center text-lg font-mono tracking-[0.4em] focus:border-blue-600 focus:outline-none"
                />
              </div>
              <button
                type="submit"
                disabled={loading || otpCode.length !== 6}
                className="w-full rounded-xl bg-emerald-600 px-4 py-2.5 text-sm font-semibold text-white hover:bg-emerald-700 disabled:opacity-60 transition-colors"
              >
                {loading ? 'Verifying...' : 'Confirm Verification & Sign In'}
              </button>
              <div className="flex items-center justify-between text-xs text-slate-600">
                <button type="button" onClick={handleResendOtp} className="font-semibold text-blue-700 hover:underline">
                  Resend 6-digit OTP
                </button>
                <button type="button" onClick={() => setMode('register')} className="hover:underline">
                  Back to Registration
                </button>
              </div>
            </form>
          )}
        </div>
      </div>
    </div>
  );
}
