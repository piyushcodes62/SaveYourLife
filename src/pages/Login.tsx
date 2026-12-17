import { useEffect, useState } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import {
  HeartPulse, Mail, Lock, User, Phone, Dumbbell, Salad, Eye, EyeOff,
  Loader2, ArrowRight, ArrowLeft, ShieldCheck, KeyRound, CheckCircle2, Sparkles, AlertTriangle, Info,
} from 'lucide-react';
import { useAuth } from '@/lib/auth';
import PrivacyModal from '@/components/PrivacyModal';

type Mode = 'login' | 'register' | 'verify' | 'forgot';
type ForgotStep = 'request' | 'reset';

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
const E164_RE = /^\+[1-9]\d{7,14}$/;

export default function Login({ onDone }: { onDone: () => void }) {
  const { refreshSession, enterDemoMode, authConfigured } = useAuth();
  const [mode, setMode] = useState<Mode>('login');
  const [email, setEmail] = useState('');
  const [phone, setPhone] = useState('');
  const [password, setPassword] = useState('');
  const [confirmRegPassword, setConfirmRegPassword] = useState('');
  const [fullName, setFullName] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [unverifiedEmail, setUnverifiedEmail] = useState<string | null>(null);
  const [showPrivacy, setShowPrivacy] = useState(false);

  // Email verification state (real server-side verification only)
  const [verifyEmailAddr, setVerifyEmailAddr] = useState('');
  const [verifyOtp, setVerifyOtp] = useState('');

  // Forgot-password & reset state (real email reset link or email recovery OTP)
  const [forgotEmail, setForgotEmail] = useState('');
  const [forgotStep, setForgotStep] = useState<ForgotStep>('request');
  const [resetAccessToken, setResetAccessToken] = useState('');
  const [resetTokenHash, setResetTokenHash] = useState('');
  const [recoveryOtp, setRecoveryOtp] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [resendSeconds, setResendSeconds] = useState(0);

  useEffect(() => {
    if (resendSeconds <= 0) return;
    const t = setTimeout(() => setResendSeconds((s) => s - 1), 1000);
    return () => clearTimeout(t);
  }, [resendSeconds]);

  // Handle email verification and password-reset callback URLs safely
  useEffect(() => {
    const search = new URLSearchParams(window.location.search);
    const hashStr = window.location.hash.startsWith('#') ? window.location.hash.slice(1) : '';
    const hash = new URLSearchParams(hashStr);

    const authParam = search.get('auth');
    const typeParam = hash.get('type') || search.get('type');
    const tokenHash = search.get('token_hash') || hash.get('token_hash') || '';
    const accessToken = hash.get('access_token') || '';
    const refreshToken = hash.get('refresh_token') || '';
    const urlError = hash.get('error_description') || search.get('error_description');

    if (authParam || typeParam || tokenHash || accessToken || urlError) {
      // Strip sensitive tokens/hashes from URL immediately
      window.history.replaceState(null, '', window.location.pathname);
    }

    if (urlError) {
      setError(urlError);
      return;
    }

    if (authParam === 'reset' || typeParam === 'recovery') {
      setMode('forgot');
      setForgotStep('reset');
      if (tokenHash) setResetTokenHash(tokenHash);
      if (accessToken) setResetAccessToken(accessToken);
      setNotice('Reset link verified. Enter and confirm your new password below.');
      return;
    }

    if (authParam === 'verify' || typeParam === 'signup') {
      if (tokenHash || accessToken) {
        setMode('verify');
        setBusy(true);
        void (async () => {
          try {
            const res = await fetch('/api/auth?action=verify-email', {
              method: 'POST',
              credentials: 'same-origin',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify(
                tokenHash
                  ? { tokenHash, type: 'signup' }
                  : { accessToken, refreshToken },
              ),
            });
            const data = (await res.json()) as { error?: string; message?: string; user?: unknown };
            if (!res.ok) {
              setError(data.error || 'Verification link is invalid or has expired.');
            } else {
              if (data.user) {
                await refreshSession();
                onDone();
              } else {
                setMode('login');
                setNotice(data.message || 'Email verified! You can now sign in.');
              }
            }
          } catch {
            setError('Could not reach verification endpoint.');
          } finally {
            setBusy(false);
          }
        })();
      }
    }
  }, [onDone, refreshSession]);

  const resetForgotFlow = () => {
    setForgotStep('request');
    setResetAccessToken('');
    setResetTokenHash('');
    setRecoveryOtp('');
    setNewPassword('');
    setConfirmPassword('');
    setError(null);
    setNotice(null);
  };

  const handleAuthSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setNotice(null);
    setUnverifiedEmail(null);

    const cleanEmail = email.trim().toLowerCase();
    if (!EMAIL_RE.test(cleanEmail)) {
      setError('Enter a valid email address.');
      return;
    }

    if (mode === 'register') {
      const cleanPhone = phone.replace(/[\s().-]/g, '').trim();
      if (cleanPhone && !E164_RE.test(cleanPhone)) {
        setError('Phone number must include country code in E.164 format (e.g. +919876543210).');
        return;
      }
      if (password.length < 8 || !/[A-Za-z]/.test(password) || !/\d/.test(password)) {
        setError('Password must be at least 8 characters and include a letter and a number.');
        return;
      }
      if (password !== confirmRegPassword) {
        setError('Passwords do not match.');
        return;
      }
    }

    setBusy(true);
    try {
      const action = mode === 'register' ? 'register' : 'login';
      const payload =
        mode === 'register'
          ? { fullName: fullName.trim(), email: cleanEmail, phone: phone.trim() || undefined, password }
          : { email: cleanEmail, password };

      const res = await fetch(`/api/auth?action=${action}`, {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      const data = (await res.json()) as {
        error?: string;
        code?: string;
        message?: string;
        retryAfterSeconds?: number;
      };

      if (!res.ok) {
        if (res.status === 403 && data.code === 'EMAIL_NOT_VERIFIED') {
          setUnverifiedEmail(cleanEmail);
        }
        if (res.status === 429 && data.retryAfterSeconds) {
          setResendSeconds((prev) => Math.max(prev, Math.min(120, data.retryAfterSeconds!)));
        }
        setError(data.error || 'Authentication failed.');
        return;
      }

      if (mode === 'register') {
        setVerifyEmailAddr(cleanEmail);
        setVerifyOtp('');
        setMode('verify');
        setResendSeconds(60);
        setNotice(
          data.message ||
            'Check your inbox for a verification link or 6-digit code. You must verify your email before signing in.',
        );
      } else {
        await refreshSession();
        onDone();
      }
    } catch {
      setError('Network error while contacting authentication server.');
    } finally {
      setBusy(false);
    }
  };

  const handleVerifyOtp = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setNotice(null);
    setBusy(true);
    try {
      const res = await fetch('/api/auth?action=verify-email', {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: verifyEmailAddr.trim().toLowerCase(), otp: verifyOtp.trim() }),
      });
      const data = (await res.json()) as { error?: string; message?: string; user?: unknown };
      if (!res.ok) {
        setError(data.error || 'Verification failed.');
        return;
      }
      if (data.user) {
        await refreshSession();
        onDone();
      } else {
        setMode('login');
        setEmail(verifyEmailAddr);
        setNotice(data.message || 'Email verified! You can now sign in.');
      }
    } catch {
      setError('Could not verify email right now.');
    } finally {
      setBusy(false);
    }
  };

  const handleResendVerification = async () => {
    const targetEmail = (verifyEmailAddr || unverifiedEmail || email).trim().toLowerCase();
    if (!EMAIL_RE.test(targetEmail)) {
      setError('Enter your email address first.');
      return;
    }
    setError(null);
    setNotice(null);
    setBusy(true);
    try {
      const res = await fetch('/api/auth?action=resend-verification', {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: targetEmail }),
      });
      const data = (await res.json()) as { error?: string; message?: string; retryAfterSeconds?: number };
      if (!res.ok) {
        setError(data.error || 'Could not resend verification email.');
        if (data.retryAfterSeconds) setResendSeconds(data.retryAfterSeconds);
        return;
      }
      setResendSeconds(60);
      setNotice(data.message || 'If an unverified account matches that email, a new verification email was sent.');
    } catch {
      setError('Network error while resending verification.');
    } finally {
      setBusy(false);
    }
  };

  const handleDemoLogin = () => {
    enterDemoMode();
    onDone();
  };

  const handleSendResetEmail = async (e?: React.FormEvent) => {
    e?.preventDefault();
    setError(null);
    setNotice(null);
    const cleanEmail = forgotEmail.trim().toLowerCase();
    if (!EMAIL_RE.test(cleanEmail)) {
      setError('Enter a valid email address.');
      return;
    }
    setBusy(true);
    try {
      const res = await fetch('/api/auth?action=forgot-password', {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: cleanEmail }),
      });
      const data = (await res.json()) as { error?: string; message?: string; retryAfterSeconds?: number };
      if (!res.ok) {
        setError(data.error || 'Could not process password reset request.');
        if (data.retryAfterSeconds) setResendSeconds(data.retryAfterSeconds);
        return;
      }
      setResendSeconds(60);
      setNotice(
        data.message ||
          'If an account is registered for that email, a password-reset link has been sent. Open the link in your email or enter your recovery code below.',
      );
    } catch {
      setError('Network error while requesting password reset.');
    } finally {
      setBusy(false);
    }
  };

  const handleResetPassword = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    if (newPassword.length < 8 || !/[A-Za-z]/.test(newPassword) || !/\d/.test(newPassword)) {
      setError('New password must be at least 8 characters and include a letter and a number.');
      return;
    }
    if (newPassword !== confirmPassword) {
      setError('Passwords do not match.');
      return;
    }
    if (!resetTokenHash && !resetAccessToken && !/^\d{6}$/.test(recoveryOtp.trim())) {
      setError('Open the reset link from your email or enter the 6-digit recovery code.');
      return;
    }
    setBusy(true);
    try {
      const payload = resetTokenHash
        ? { tokenHash: resetTokenHash, newPassword }
        : resetAccessToken
          ? { accessToken: resetAccessToken, newPassword }
          : { email: forgotEmail.trim().toLowerCase(), otp: recoveryOtp.trim(), newPassword };

      const res = await fetch('/api/auth?action=reset-password', {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      const data = (await res.json()) as { error?: string; message?: string };
      if (!res.ok) {
        setError(data.error || 'Could not update password.');
        return;
      }
      resetForgotFlow();
      setMode('login');
      setNotice(
        data.message ||
          'Password updated and existing sessions signed out. Please sign in with your new password.',
      );
    } catch {
      setError('Network error while resetting password.');
    } finally {
      setBusy(false);
    }
  };

  const strength = passwordStrength(mode === 'forgot' ? newPassword : password);
  const inputCls =
    'w-full bg-slate-50 border border-slate-200 rounded-xl pl-11 pr-4 py-3 text-sm text-slate-900 placeholder:text-slate-400 focus:outline-none focus:bg-white focus:border-emerald-500 focus:ring-2 focus:ring-emerald-500/15 transition';

  return (
    <div className="min-h-screen bg-slate-50 text-slate-900 flex">
      {/* Left panel — bright editorial brand story */}
      <div className="hidden lg:flex w-[45%] relative flex-col justify-between p-12 overflow-hidden bg-gradient-to-br from-white via-emerald-50/70 to-teal-50 border-r border-slate-200/80">
        <div className="absolute -top-28 -left-28 w-96 h-96 rounded-full bg-emerald-200/35 blur-3xl" />
        <div className="absolute bottom-0 right-0 w-80 h-80 rounded-full bg-teal-200/30 blur-3xl" />

        <div className="relative flex items-center gap-3">
          <div className="w-11 h-11 rounded-2xl bg-emerald-600 flex items-center justify-center shadow-sm">
            <HeartPulse className="w-6 h-6 text-white" strokeWidth={2.3} />
          </div>
          <div>
            <span className="text-2xl font-display font-bold tracking-tight text-slate-900">SaveYourLife</span>
            <p className="text-xs text-emerald-700 font-semibold">Nutrition &amp; Habit Intelligence</p>
          </div>
        </div>

        <div className="relative space-y-8">
          <h1 className="text-5xl font-display font-extrabold leading-[1.08] tracking-tight text-slate-900">
            Scan it.<br />
            <span className="text-emerald-600">Understand it.</span><br />
            Live healthier.
          </h1>
          <div className="space-y-4 max-w-md">
            {[
              {
                icon: Dumbbell,
                title: 'Science-backed body targets',
                text: 'Mifflin-St Jeor BMR, PAL TDEE, ISSN protein, IOM fiber, and WHO sugar/sodium caps computed for your body.',
              },
              {
                icon: Salad,
                title: 'Smart product instructions',
                text: 'Every food search, barcode scan, and label photo gives clear prep, pairing, portion, and safety cards.',
              },
              {
                icon: ShieldCheck,
                title: 'Verified auth & local-first logs',
                text: 'Server-managed email verification, HttpOnly sessions, rate-limited password recovery, and local-first health tracking.',
              },
            ].map((f) => (
              <div key={f.title} className="flex gap-4 bg-white/80 backdrop-blur border border-slate-200/70 rounded-2xl p-4 shadow-card">
                <div className="shrink-0 w-10 h-10 rounded-xl bg-emerald-100 flex items-center justify-center">
                  <f.icon className="w-5 h-5 text-emerald-700" />
                </div>
                <div>
                  <p className="font-bold text-sm text-slate-900">{f.title}</p>
                  <p className="text-xs text-slate-600 leading-relaxed mt-0.5">{f.text}</p>
                </div>
              </div>
            ))}
          </div>
        </div>

        <p className="relative text-xs text-slate-500">
          Portfolio showcase · Powered by Open Food Facts, USDA FoodData Central (when configured), and on-device Tesseract OCR.
        </p>
      </div>

      {/* Right panel — server-managed auth & demo sandbox */}
      <div className="flex-1 flex items-center justify-center p-6">
        <motion.div
          initial={{ opacity: 0, y: 20 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.35 }}
          className="w-full max-w-md bg-white border border-slate-200/80 rounded-3xl p-7 sm:p-8 shadow-soft"
        >
          <div className="lg:hidden flex items-center gap-3 mb-6">
            <div className="w-10 h-10 rounded-xl bg-emerald-600 flex items-center justify-center">
              <HeartPulse className="w-5 h-5 text-white" strokeWidth={2.3} />
            </div>
            <span className="text-xl font-display font-bold tracking-tight text-slate-900">SaveYourLife</span>
          </div>

          {!authConfigured && (
            <div className="mb-5 rounded-2xl bg-amber-50 border border-amber-200 px-3.5 py-2.5 text-xs text-amber-900 flex items-start gap-2">
              <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
              <div>
                <p className="font-bold">Live auth awaiting Supabase configuration</p>
                <p className="mt-0.5 text-amber-800">
                  Configure <code className="bg-white/80 px-1 rounded">SUPABASE_URL</code> and{' '}
                  <code className="bg-white/80 px-1 rounded">SUPABASE_ANON_KEY</code> (see{' '}
                  <code className="bg-white/80 px-1 rounded">AUTHENTICATION_SETUP.md</code>), or click{' '}
                  <strong>Try Demo Profile</strong> below.
                </p>
              </div>
            </div>
          )}

          {(mode === 'login' || mode === 'register') && (
            <div className="flex p-1 rounded-xl bg-slate-100 border border-slate-200/70 mb-6">
              {(['login', 'register'] as const).map((m) => (
                <button
                  key={m}
                  type="button"
                  onClick={() => {
                    setMode(m);
                    setError(null);
                    setNotice(null);
                    setUnverifiedEmail(null);
                  }}
                  className={`relative flex-1 py-2.5 text-sm font-semibold rounded-lg transition-colors ${
                    mode === m ? 'text-slate-900' : 'text-slate-500 hover:text-slate-800'
                  }`}
                >
                  {mode === m && (
                    <motion.span
                      layoutId="auth-tab"
                      className="absolute inset-0 rounded-lg bg-white shadow-sm"
                      transition={{ type: 'spring', bounce: 0.2, duration: 0.45 }}
                    />
                  )}
                  <span className="relative">{m === 'login' ? 'Sign in' : 'Create account'}</span>
                </button>
              ))}
            </div>
          )}

          <AnimatePresence mode="wait">
            {(mode === 'login' || mode === 'register') && (
              <motion.form
                key={mode}
                initial={{ opacity: 0, x: mode === 'login' ? -12 : 12 }}
                animate={{ opacity: 1, x: 0 }}
                exit={{ opacity: 0, x: mode === 'login' ? 12 : -12 }}
                transition={{ duration: 0.2 }}
                onSubmit={handleAuthSubmit}
                className="space-y-4"
              >
                <div>
                  <h2 className="text-2xl font-display font-bold text-slate-900">
                    {mode === 'login' ? 'Welcome back' : 'Create your account'}
                  </h2>
                  <p className="text-sm text-slate-500 mt-1">
                    {mode === 'login'
                      ? 'Sign in with your verified email and password.'
                      : 'We will send a verification link or code to confirm your email before activating login.'}
                  </p>
                </div>

                {mode === 'register' && (
                  <label className="block">
                    <span className="text-xs font-semibold text-slate-600">Full name</span>
                    <div className="relative mt-1.5">
                      <User className="absolute left-3.5 top-1/2 -translate-y-1/2 w-4 h-4 text-slate-400" />
                      <input
                        type="text"
                        required
                        maxLength={80}
                        value={fullName}
                        onChange={(e) => setFullName(e.target.value)}
                        placeholder="Alex Rivera"
                        className={inputCls}
                      />
                    </div>
                  </label>
                )}

                <label className="block">
                  <span className="text-xs font-semibold text-slate-600">Email address</span>
                  <div className="relative mt-1.5">
                    <Mail className="absolute left-3.5 top-1/2 -translate-y-1/2 w-4 h-4 text-slate-400" />
                    <input
                      type="email"
                      required
                      value={email}
                      onChange={(e) => setEmail(e.target.value)}
                      placeholder="you@example.com"
                      autoComplete="email"
                      className={inputCls}
                    />
                  </div>
                </label>

                {mode === 'register' && (
                  <label className="block">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xs font-semibold text-slate-600">Phone number (optional)</span>
                      <span className="text-[10px] font-semibold text-amber-700 bg-amber-50 border border-amber-200 px-2 py-0.5 rounded-full">
                        SMS verification unavailable
                      </span>
                    </div>
                    <div className="relative mt-1.5">
                      <Phone className="absolute left-3.5 top-1/2 -translate-y-1/2 w-4 h-4 text-slate-400" />
                      <input
                        type="tel"
                        value={phone}
                        onChange={(e) => setPhone(e.target.value)}
                        placeholder="+919876543210 (E.164)"
                        autoComplete="tel"
                        className={inputCls}
                      />
                    </div>
                    <p className="text-[11px] text-slate-400 mt-1">
                      Validated for country-code format only; SMS OTP verification is disabled because no SMS provider is configured.
                    </p>
                  </label>
                )}

                <label className="block">
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-semibold text-slate-600">Password</span>
                    {mode === 'login' && (
                      <button
                        type="button"
                        onClick={() => {
                          setMode('forgot');
                          resetForgotFlow();
                          setForgotEmail(email);
                        }}
                        className="text-xs font-semibold text-emerald-600 hover:text-emerald-700"
                      >
                        Forgot password?
                      </button>
                    )}
                  </div>
                  <div className="relative mt-1.5">
                    <Lock className="absolute left-3.5 top-1/2 -translate-y-1/2 w-4 h-4 text-slate-400" />
                    <input
                      type={showPassword ? 'text' : 'password'}
                      required
                      value={password}
                      onChange={(e) => setPassword(e.target.value)}
                      placeholder={mode === 'register' ? 'Min 8 chars, letters + numbers' : 'Your password'}
                      autoComplete={mode === 'login' ? 'current-password' : 'new-password'}
                      className={`${inputCls} pr-11`}
                    />
                    <button
                      type="button"
                      onClick={() => setShowPassword((v) => !v)}
                      className="absolute right-3.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-700"
                      tabIndex={-1}
                      aria-label={showPassword ? 'Hide password' : 'Show password'}
                    >
                      {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                    </button>
                  </div>
                  {mode === 'register' && password.length > 0 && (
                    <div className="mt-2 space-y-1">
                      <div className="h-1.5 rounded-full bg-slate-100 overflow-hidden">
                        <div
                          className={`h-full rounded-full transition-all ${strength.bar}`}
                          style={{ width: `${strength.pct}%` }}
                        />
                      </div>
                      <p className={`text-[11px] font-medium ${strength.textCls}`}>{strength.label}</p>
                    </div>
                  )}
                </label>

                {mode === 'register' && (
                  <label className="block">
                    <span className="text-xs font-semibold text-slate-600">Confirm password</span>
                    <div className="relative mt-1.5">
                      <Lock className="absolute left-3.5 top-1/2 -translate-y-1/2 w-4 h-4 text-slate-400" />
                      <input
                        type={showPassword ? 'text' : 'password'}
                        required
                        value={confirmRegPassword}
                        onChange={(e) => setConfirmRegPassword(e.target.value)}
                        placeholder="Repeat password"
                        autoComplete="new-password"
                        className={inputCls}
                      />
                    </div>
                  </label>
                )}

                {notice && (
                  <p className="text-xs text-emerald-800 bg-emerald-50 border border-emerald-200 rounded-xl px-3.5 py-2.5 font-medium">
                    {notice}
                  </p>
                )}

                {error && (
                  <div className="text-sm rounded-xl px-3.5 py-2.5 bg-rose-50 text-rose-700 border border-rose-200 space-y-1.5">
                    <p>{error}</p>
                    {unverifiedEmail && (
                      <button
                        type="button"
                        onClick={() => {
                          setVerifyEmailAddr(unverifiedEmail);
                          setMode('verify');
                          setError(null);
                        }}
                        className="text-xs font-bold underline text-rose-800"
                      >
                        Enter verification code or resend email →
                      </button>
                    )}
                  </div>
                )}

                <button
                  type="submit"
                  disabled={busy}
                  className="w-full flex items-center justify-center gap-2 bg-emerald-600 hover:bg-emerald-700 disabled:opacity-60 text-white font-bold py-3 rounded-xl transition shadow-sm"
                >
                  {busy && <Loader2 className="w-4 h-4 animate-spin" />}
                  {mode === 'login' ? 'Sign in' : 'Create account'}
                  {!busy && <ArrowRight className="w-4 h-4" />}
                </button>

                <div className="relative py-2">
                  <div className="absolute inset-0 flex items-center">
                    <div className="w-full border-t border-slate-200" />
                  </div>
                  <div className="relative flex justify-center text-xs uppercase">
                    <span className="bg-white px-2.5 text-slate-400 font-semibold">or explore portfolio demo</span>
                  </div>
                </div>

                <button
                  type="button"
                  onClick={handleDemoLogin}
                  disabled={busy}
                  className="w-full flex flex-col items-center justify-center gap-0.5 bg-emerald-50 hover:bg-emerald-100 text-emerald-800 border border-emerald-200 font-semibold py-2.5 px-3 rounded-xl transition text-sm"
                >
                  <span className="flex items-center gap-2">
                    <Sparkles className="w-4 h-4" /> Try Demo Profile (7 days pre-loaded)
                  </span>
                  <span className="text-[10px] font-normal text-emerald-700">
                    Local browser portfolio sandbox · no server account required
                  </span>
                </button>
              </motion.form>
            )}

            {mode === 'verify' && (
              <motion.div
                key="verify"
                initial={{ opacity: 0, y: 10 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: -10 }}
                className="space-y-4"
              >
                <button
                  type="button"
                  onClick={() => {
                    setMode('login');
                    setError(null);
                    setNotice(null);
                  }}
                  className="inline-flex items-center gap-1.5 text-xs font-semibold text-slate-500 hover:text-slate-900"
                >
                  <ArrowLeft className="w-3.5 h-3.5" /> Back to sign in
                </button>

                <div>
                  <h2 className="text-2xl font-display font-bold text-slate-900 flex items-center gap-2">
                    <CheckCircle2 className="w-5 h-5 text-emerald-600" /> Verify your email
                  </h2>
                  <p className="text-sm text-slate-500 mt-1">
                    Click the verification link sent to your inbox, or enter the 6-digit verification code from the email.
                  </p>
                </div>

                {notice && (
                  <p className="text-xs text-emerald-800 bg-emerald-50 border border-emerald-200 rounded-xl px-3.5 py-2.5 font-medium">
                    {notice}
                  </p>
                )}

                <form onSubmit={handleVerifyOtp} className="space-y-3">
                  <label className="block">
                    <span className="text-xs font-semibold text-slate-600">Registered email</span>
                    <div className="relative mt-1.5">
                      <Mail className="absolute left-3.5 top-1/2 -translate-y-1/2 w-4 h-4 text-slate-400" />
                      <input
                        type="email"
                        required
                        value={verifyEmailAddr}
                        onChange={(e) => setVerifyEmailAddr(e.target.value)}
                        placeholder="you@example.com"
                        className={inputCls}
                      />
                    </div>
                  </label>

                  <label className="block">
                    <span className="text-xs font-semibold text-slate-600">6-digit email verification code</span>
                    <input
                      type="text"
                      inputMode="numeric"
                      maxLength={6}
                      required
                      value={verifyOtp}
                      onChange={(e) => setVerifyOtp(e.target.value.replace(/\D/g, ''))}
                      placeholder="123456"
                      className="mt-1.5 w-full text-center font-mono text-xl tracking-[0.4em] bg-slate-50 border border-slate-200 rounded-xl py-3 text-slate-900 focus:outline-none focus:bg-white focus:border-emerald-500"
                    />
                  </label>

                  {error && (
                    <p className="text-sm rounded-xl px-3.5 py-2.5 bg-rose-50 text-rose-700 border border-rose-200">{error}</p>
                  )}

                  <div className="flex gap-2">
                    <button
                      type="button"
                      disabled={busy || resendSeconds > 0}
                      onClick={() => void handleResendVerification()}
                      className="px-4 py-3 rounded-xl border border-slate-200 text-xs font-semibold text-slate-600 hover:bg-slate-50 disabled:opacity-50"
                    >
                      {resendSeconds > 0 ? `Resend (${resendSeconds}s)` : 'Resend email'}
                    </button>
                    <button
                      type="submit"
                      disabled={busy || verifyOtp.length !== 6}
                      className="flex-1 bg-emerald-600 hover:bg-emerald-700 disabled:opacity-40 text-white font-bold py-3 rounded-xl transition flex items-center justify-center gap-2"
                    >
                      {busy && <Loader2 className="w-4 h-4 animate-spin" />}
                      Verify Email
                    </button>
                  </div>
                </form>
              </motion.div>
            )}

            {mode === 'forgot' && (
              <motion.div
                key="forgot"
                initial={{ opacity: 0, y: 10 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: -10 }}
                className="space-y-4"
              >
                <button
                  type="button"
                  onClick={() => {
                    setMode('login');
                    resetForgotFlow();
                  }}
                  className="inline-flex items-center gap-1.5 text-xs font-semibold text-slate-500 hover:text-slate-900"
                >
                  <ArrowLeft className="w-3.5 h-3.5" /> Back to sign in
                </button>

                <div>
                  <h2 className="text-2xl font-display font-bold text-slate-900 flex items-center gap-2">
                    <KeyRound className="w-5 h-5 text-emerald-600" /> Reset password
                  </h2>
                  <p className="text-sm text-slate-500 mt-1">
                    {forgotStep === 'request'
                      ? 'Request a time-limited password-reset link sent to your registered email.'
                      : 'Choose a strong new password. Existing sessions will be signed out.'}
                  </p>
                </div>

                {forgotStep === 'request' && (
                  <form onSubmit={handleSendResetEmail} className="space-y-4">
                    <div className="rounded-xl bg-slate-50 border border-slate-200 px-3 py-2 text-[11px] text-slate-600 flex items-center justify-between">
                      <span>SMS OTP reset</span>
                      <span className="font-semibold text-amber-700">Unavailable (no SMS provider)</span>
                    </div>

                    <label className="block">
                      <span className="text-xs font-semibold text-slate-600">Registered email address</span>
                      <div className="relative mt-1.5">
                        <Mail className="absolute left-3.5 top-1/2 -translate-y-1/2 w-4 h-4 text-slate-400" />
                        <input
                          type="email"
                          required
                          value={forgotEmail}
                          onChange={(e) => setForgotEmail(e.target.value)}
                          placeholder="you@example.com"
                          className={inputCls}
                        />
                      </div>
                    </label>

                    {notice && (
                      <div className="text-xs text-emerald-800 bg-emerald-50 border border-emerald-200 rounded-xl px-3.5 py-2.5 space-y-2">
                        <p className="font-medium">{notice}</p>
                        <button
                          type="button"
                          onClick={() => {
                            setForgotStep('reset');
                            setError(null);
                          }}
                          className="font-bold underline text-emerald-900"
                        >
                          I have a 6-digit recovery code →
                        </button>
                      </div>
                    )}

                    {error && (
                      <p className="text-sm rounded-xl px-3.5 py-2.5 bg-rose-50 text-rose-700 border border-rose-200">{error}</p>
                    )}

                    <button
                      type="submit"
                      disabled={busy || resendSeconds > 0}
                      className="w-full bg-emerald-600 hover:bg-emerald-700 disabled:opacity-60 text-white font-bold py-3 rounded-xl transition flex items-center justify-center gap-2"
                    >
                      {busy && <Loader2 className="w-4 h-4 animate-spin" />}
                      {resendSeconds > 0 ? `Wait ${resendSeconds}s to resend` : 'Send Password Reset Email'}
                    </button>
                  </form>
                )}

                {forgotStep === 'reset' && (
                  <form onSubmit={handleResetPassword} className="space-y-4">
                    {notice && (
                      <p className="text-xs text-emerald-700 bg-emerald-50 border border-emerald-200 rounded-xl px-3 py-2 font-medium">
                        {notice}
                      </p>
                    )}

                    {!resetTokenHash && !resetAccessToken && (
                      <>
                        <label className="block">
                          <span className="text-xs font-semibold text-slate-600">Registered email</span>
                          <input
                            type="email"
                            required
                            value={forgotEmail}
                            onChange={(e) => setForgotEmail(e.target.value)}
                            placeholder="you@example.com"
                            className="mt-1.5 w-full bg-slate-50 border border-slate-200 rounded-xl px-3.5 py-2.5 text-sm"
                          />
                        </label>
                        <label className="block">
                          <span className="text-xs font-semibold text-slate-600">6-digit recovery code</span>
                          <input
                            type="text"
                            inputMode="numeric"
                            maxLength={6}
                            required
                            value={recoveryOtp}
                            onChange={(e) => setRecoveryOtp(e.target.value.replace(/\D/g, ''))}
                            placeholder="123456"
                            className="mt-1.5 w-full text-center font-mono text-xl tracking-[0.4em] bg-slate-50 border border-slate-200 rounded-xl py-2.5 text-slate-900"
                          />
                        </label>
                      </>
                    )}

                    <label className="block">
                      <span className="text-xs font-semibold text-slate-600">New password</span>
                      <div className="relative mt-1.5">
                        <Lock className="absolute left-3.5 top-1/2 -translate-y-1/2 w-4 h-4 text-slate-400" />
                        <input
                          type={showPassword ? 'text' : 'password'}
                          required
                          value={newPassword}
                          onChange={(e) => setNewPassword(e.target.value)}
                          placeholder="Min 8 chars, letters + numbers"
                          autoComplete="new-password"
                          className={`${inputCls} pr-11`}
                        />
                        <button
                          type="button"
                          onClick={() => setShowPassword((v) => !v)}
                          className="absolute right-3.5 top-1/2 -translate-y-1/2 text-slate-400"
                          tabIndex={-1}
                        >
                          {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                        </button>
                      </div>
                      {newPassword.length > 0 && (
                        <p className={`text-[11px] font-medium mt-1 ${strength.textCls}`}>{strength.label}</p>
                      )}
                    </label>

                    <label className="block">
                      <span className="text-xs font-semibold text-slate-600">Confirm new password</span>
                      <div className="relative mt-1.5">
                        <Lock className="absolute left-3.5 top-1/2 -translate-y-1/2 w-4 h-4 text-slate-400" />
                        <input
                          type={showPassword ? 'text' : 'password'}
                          required
                          value={confirmPassword}
                          onChange={(e) => setConfirmPassword(e.target.value)}
                          placeholder="Repeat password"
                          autoComplete="new-password"
                          className={inputCls}
                        />
                      </div>
                    </label>

                    {error && (
                      <p className="text-sm rounded-xl px-3.5 py-2.5 bg-rose-50 text-rose-700 border border-rose-200">{error}</p>
                    )}

                    <button
                      type="submit"
                      disabled={busy}
                      className="w-full bg-emerald-600 hover:bg-emerald-700 disabled:opacity-60 text-white font-bold py-3 rounded-xl transition flex items-center justify-center gap-2"
                    >
                      {busy && <Loader2 className="w-4 h-4 animate-spin" />}
                      Update Password
                    </button>
                  </form>
                )}
              </motion.div>
            )}
          </AnimatePresence>

          <div className="mt-6 pt-4 border-t border-slate-100 flex items-center justify-between text-[11px] text-slate-500">
            <span>Portfolio / Demo App · Not medical advice</span>
            <button
              type="button"
              onClick={() => setShowPrivacy(true)}
              className="inline-flex items-center gap-1 font-semibold text-emerald-700 hover:underline"
            >
              <Info className="w-3 h-3" /> Privacy Policy
            </button>
          </div>
        </motion.div>
      </div>

      <PrivacyModal open={showPrivacy} onClose={() => setShowPrivacy(false)} />
    </div>
  );
}

function passwordStrength(pw: string) {
  let score = 0;
  if (pw.length >= 8) score++;
  if (/[A-Z]/.test(pw) && /[a-z]/.test(pw)) score++;
  if (/\d/.test(pw)) score++;
  if (/[^A-Za-z0-9]/.test(pw)) score++;

  if (pw.length < 8) return { pct: 25, label: 'Too short (min 8 characters)', bar: 'bg-rose-500', textCls: 'text-rose-600' };
  if (!/[A-Za-z]/.test(pw) || !/\d/.test(pw)) {
    return { pct: 40, label: 'Include both letters and numbers', bar: 'bg-amber-500', textCls: 'text-amber-600' };
  }
  if (score <= 2) return { pct: 60, label: 'Fair — add uppercase or symbols', bar: 'bg-amber-500', textCls: 'text-amber-600' };
  if (score === 3) return { pct: 80, label: 'Good password', bar: 'bg-emerald-500', textCls: 'text-emerald-600' };
  return { pct: 100, label: 'Strong password', bar: 'bg-emerald-600', textCls: 'text-emerald-700' };
}
