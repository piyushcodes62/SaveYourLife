import { useEffect, useState } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import {
  ArrowLeft,
  ArrowRight,
  CheckCircle2,
  Dumbbell,
  Eye,
  EyeOff,
  HeartPulse,
  Info,
  KeyRound,
  Lock,
  Mail,
  Phone,
  Salad,
  ShieldCheck,
  Sparkles,
  User,
} from 'lucide-react';
import { useAuth } from '@/lib/auth';
import PrivacyModal from '@/components/PrivacyModal';
import { Alert, Badge, BrandMark, Button, Field, Segmented } from '@/components/ui';

type Mode = 'login' | 'register' | 'verify' | 'forgot';
type ForgotStep = 'request' | 'reset';

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
const E164_RE = /^\+[1-9]\d{7,14}$/;

const BRAND_POINTS = [
  {
    icon: Dumbbell,
    title: 'Science-backed body targets',
    text: 'Mifflin-St Jeor BMR, PAL TDEE, ISSN protein, IOM fiber, and WHO sugar and sodium caps computed for your body.',
  },
  {
    icon: Salad,
    title: 'Smart product instructions',
    text: 'Every food search, barcode scan, and label photo gives clear prep, pairing, portion, and safety cards.',
  },
  {
    icon: ShieldCheck,
    title: 'Verified auth & local-first logs',
    text: 'Server-managed email verification, HttpOnly sessions, rate-limited password recovery, and local-first health tracking when configured.',
  },
];

export default function Login({
  onDone,
  initialMode = 'login',
  onBackHome,
}: {
  onDone: () => void;
  initialMode?: 'login' | 'register';
  onBackHome?: () => void;
}) {
  const { refreshSession, enterDemoMode, authConfigured } = useAuth();
  const [mode, setMode] = useState<Mode>(initialMode);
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
  const iconInputCls = 'field pl-10';
  const eyeButtonCls =
    'absolute right-1.5 top-1/2 inline-flex h-8 w-8 -translate-y-1/2 items-center justify-center rounded-lg text-muted transition-colors hover:bg-surface3 hover:text-ink';

  return (
    <div className="flex min-h-screen bg-canvas text-ink">
      {/* Brand story panel */}
      <aside className="cosmic-band relative hidden w-[46%] shrink-0 flex-col justify-between overflow-hidden p-10 text-forest-ink lg:flex xl:p-12">
        <div
          className="pointer-events-none absolute -right-24 -top-24 h-80 w-80 rounded-full border border-forest-ink/10"
          aria-hidden="true"
        />
        <div
          className="pointer-events-none absolute -bottom-32 -left-20 h-96 w-96 rounded-full border border-forest-ink/10"
          aria-hidden="true"
        />
        <div
          className="pointer-events-none absolute bottom-24 right-10 h-40 w-40 rounded-full border border-forest-ink/10"
          aria-hidden="true"
        />

        <div className="relative flex items-center gap-3">
          <span className="flex h-11 w-11 items-center justify-center rounded-2xl bg-forest-ink text-forest-deep">
            <HeartPulse className="h-5 w-5" strokeWidth={2.4} aria-hidden="true" />
          </span>
          <div>
            <p className="font-display text-xl font-extrabold tracking-tight text-forest-ink">SaveYourLife</p>
            <p className="text-xs font-medium text-forest-ink/70">Everyday nutrition, made clear</p>
          </div>
        </div>

        <div className="relative my-8 space-y-8">
          <div>
            <span className="inline-flex items-center gap-2 rounded-full border border-forest-ink/20 bg-forest-ink/10 px-3 py-1.5 text-xs font-semibold text-forest-ink">
              <Sparkles className="h-3.5 w-3.5" aria-hidden="true" />
              Calm, science-based wellness tracking
            </span>
            <p className="mt-5 font-display text-4xl font-extrabold leading-[1.08] tracking-tight text-forest-ink xl:text-5xl">
              Scan it.
              <br />
              Understand it.
              <br />
              <span className="text-forest-ink/65">Live healthier.</span>
            </p>
            <p className="mt-4 max-w-md text-sm leading-relaxed text-forest-ink/80">
              One quiet workspace for your meals, macros, water, steps, sleep, and everyday wellness habits.
            </p>
          </div>

          <div className="max-w-lg space-y-3">
            {BRAND_POINTS.map((point) => (
              <div
                key={point.title}
                className="flex gap-3.5 rounded-2xl border border-forest-ink/10 bg-forest-ink/[0.06] p-4"
              >
                <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-forest-ink/10 text-forest-ink">
                  <point.icon className="h-5 w-5" aria-hidden="true" />
                </span>
                <div>
                  <p className="text-sm font-bold text-forest-ink">{point.title}</p>
                  <p className="mt-0.5 text-sm leading-relaxed text-forest-ink/75">{point.text}</p>
                </div>
              </div>
            ))}
          </div>
        </div>

        <div className="relative space-y-1.5 text-xs leading-relaxed text-forest-ink/65">
          <p>
            Portfolio showcase · Powered by Open Food Facts, USDA FoodData Central (when configured), and on-device
            Tesseract OCR.
          </p>
          <p>Informational wellness guidance only — not medical advice.</p>
        </div>
      </aside>

      {/* Auth panel */}
      <div className="flex min-h-screen min-w-0 flex-1 flex-col">
        <header className="flex items-center justify-between gap-3 px-4 py-4 sm:px-8">
          <div className="flex items-center gap-2.5 lg:hidden">
            <BrandMark className="h-8 w-8 rounded-lg" iconClassName="h-4 w-4" />
            <span className="font-display text-base font-extrabold tracking-tight text-ink">SaveYourLife</span>
          </div>
          <p className="hidden text-xs font-bold uppercase tracking-[0.16em] text-muted lg:block">Account access</p>
          <div className="flex items-center gap-2">
            {onBackHome && (
              <Button
                type="button"
                variant="ghost"
                size="sm"
                onClick={onBackHome}
                leftIcon={<ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" />}
              >
                Back to home
              </Button>
            )}
          </div>
        </header>

        <main className="flex flex-1 items-center justify-center px-4 pb-8 pt-2 sm:px-8">
          <motion.div
            initial={{ opacity: 0, y: 14 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.3 }}
            className="w-full max-w-[460px]"
          >
            <div className="rounded-3xl border border-line bg-surface p-5 shadow-soft sm:p-8">
              {!authConfigured && (
                <Alert tone="warning" title="Live auth awaits Supabase configuration" className="mb-5">
                  Configure <code className="code-chip">SUPABASE_URL</code> and{' '}
                  <code className="code-chip">SUPABASE_ANON_KEY</code> (see{' '}
                  <code className="code-chip">AUTHENTICATION_SETUP.md</code>), or choose{' '}
                  <strong className="font-semibold">Try Demo Profile</strong> below.
                </Alert>
              )}

              {(mode === 'login' || mode === 'register') && (
                <div className="mb-6">
                  <Segmented<'login' | 'register'>
                    ariaLabel="Authentication mode"
                    value={mode}
                    onChange={(next) => {
                      setMode(next);
                      setError(null);
                      setNotice(null);
                      setUnverifiedEmail(null);
                    }}
                    options={[
                      { value: 'login', label: 'Sign in' },
                      { value: 'register', label: 'Create account' },
                    ]}
                  />
                </div>
              )}

              <AnimatePresence mode="wait">
                {(mode === 'login' || mode === 'register') && (
                  <motion.form
                    key={mode}
                    initial={{ opacity: 0, y: 8 }}
                    animate={{ opacity: 1, y: 0 }}
                    exit={{ opacity: 0, y: -8 }}
                    transition={{ duration: 0.16 }}
                    onSubmit={handleAuthSubmit}
                    className="space-y-4"
                  >
                    <div>
                      <h1 className="font-display text-2xl font-extrabold tracking-tight text-ink">
                        {mode === 'login' ? 'Welcome back' : 'Create your account'}
                      </h1>
                      <p className="mt-1.5 text-sm leading-relaxed text-muted">
                        {mode === 'login'
                          ? 'Sign in with your verified email and password.'
                          : 'We will send a verification link or code to confirm your email before activating login.'}
                      </p>
                    </div>

                    {mode === 'register' && (
                      <Field label="Full name">
                        <div className="relative">
                          <User
                            className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-faint"
                            aria-hidden="true"
                          />
                          <input
                            id="auth-full-name"
                            type="text"
                            required
                            maxLength={80}
                            autoComplete="name"
                            value={fullName}
                            onChange={(e) => setFullName(e.target.value)}
                            placeholder="Alex Rivera"
                            className={iconInputCls}
                          />
                        </div>
                      </Field>
                    )}

                    <Field label="Email address">
                      <div className="relative">
                        <Mail
                          className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-faint"
                          aria-hidden="true"
                        />
                        <input
                          id="auth-email"
                          type="email"
                          required
                          autoComplete="email"
                          value={email}
                          onChange={(e) => setEmail(e.target.value)}
                          placeholder="you@example.com"
                          className={iconInputCls}
                        />
                      </div>
                    </Field>

                    {mode === 'register' && (
                      <Field
                        label={
                          <span className="flex flex-wrap items-center justify-between gap-2">
                            <span>Phone number (optional)</span>
                            <Badge tone="warning">SMS verification unavailable</Badge>
                          </span>
                        }
                        hint="Validated for country-code format only (E.164, e.g. +919876543210). SMS OTP verification is disabled because no SMS provider is configured."
                      >
                        <div className="relative">
                          <Phone
                            className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-faint"
                            aria-hidden="true"
                          />
                          <input
                            id="auth-phone"
                            type="tel"
                            autoComplete="tel"
                            value={phone}
                            onChange={(e) => setPhone(e.target.value)}
                            placeholder="+919876543210"
                            className={iconInputCls}
                          />
                        </div>
                      </Field>
                    )}

                    <div>
                      <div className="mb-1.5 flex items-center justify-between gap-2">
                        <label htmlFor="auth-password" className="field-label !mb-0">
                          Password
                        </label>
                        {mode === 'login' && (
                          <button
                            type="button"
                            onClick={() => {
                              setMode('forgot');
                              resetForgotFlow();
                              setForgotEmail(email);
                            }}
                            className="rounded-md text-xs font-semibold text-primary-text underline-offset-4 hover:underline"
                          >
                            Forgot password?
                          </button>
                        )}
                      </div>
                      <div className="relative">
                        <Lock
                          className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-faint"
                          aria-hidden="true"
                        />
                        <input
                          id="auth-password"
                          type={showPassword ? 'text' : 'password'}
                          required
                          value={password}
                          onChange={(e) => setPassword(e.target.value)}
                          placeholder={mode === 'register' ? 'Min 8 characters, letters + numbers' : 'Your password'}
                          autoComplete={mode === 'login' ? 'current-password' : 'new-password'}
                          className="field pl-10 pr-11"
                        />
                        <button
                          type="button"
                          onClick={() => setShowPassword((v) => !v)}
                          className={eyeButtonCls}
                          aria-label={showPassword ? 'Hide password' : 'Show password'}
                          aria-pressed={showPassword}
                        >
                          {showPassword ? (
                            <EyeOff className="h-4 w-4" aria-hidden="true" />
                          ) : (
                            <Eye className="h-4 w-4" aria-hidden="true" />
                          )}
                        </button>
                      </div>
                      {mode === 'register' && password.length > 0 && (
                        <div className="mt-2 space-y-1.5" aria-live="polite">
                          <div className="h-1.5 overflow-hidden rounded-full bg-surface3">
                            <div
                              className={`h-full rounded-full transition-all ${strength.bar}`}
                              style={{ width: `${strength.pct}%` }}
                            />
                          </div>
                          <p className={`text-xs font-medium ${strength.textCls}`}>{strength.label}</p>
                        </div>
                      )}
                    </div>

                    {mode === 'register' && (
                      <Field label="Confirm password">
                        <div className="relative">
                          <Lock
                            className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-faint"
                            aria-hidden="true"
                          />
                          <input
                            id="auth-confirm-password"
                            type={showPassword ? 'text' : 'password'}
                            required
                            value={confirmRegPassword}
                            onChange={(e) => setConfirmRegPassword(e.target.value)}
                            placeholder="Repeat password"
                            autoComplete="new-password"
                            className={iconInputCls}
                          />
                        </div>
                      </Field>
                    )}

                    {notice && <Alert tone="success">{notice}</Alert>}

                    {error && (
                      <Alert tone="danger">
                        <p>{error}</p>
                        {unverifiedEmail && (
                          <button
                            type="button"
                            onClick={() => {
                              setVerifyEmailAddr(unverifiedEmail);
                              setMode('verify');
                              setError(null);
                            }}
                            className="mt-1.5 inline-flex items-center gap-1 rounded-md text-xs font-bold underline underline-offset-2 hover:no-underline"
                          >
                            Enter verification code or resend email
                            <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
                          </button>
                        )}
                      </Alert>
                    )}

                    <Button
                      type="submit"
                      size="lg"
                      fullWidth
                      loading={busy}
                      rightIcon={!busy ? <ArrowRight className="h-4 w-4" aria-hidden="true" /> : undefined}
                    >
                      {mode === 'login' ? 'Sign in' : 'Create account'}
                    </Button>

                    <div className="relative py-1.5">
                      <div className="absolute inset-0 flex items-center" aria-hidden="true">
                        <div className="w-full border-t border-line" />
                      </div>
                      <div className="relative flex justify-center">
                        <span className="bg-surface px-3 text-xs font-medium text-muted">
                          or explore the portfolio demo
                        </span>
                      </div>
                    </div>

                    <Button
                      type="button"
                      variant="brandSoft"
                      size="lg"
                      fullWidth
                      disabled={busy}
                      onClick={handleDemoLogin}
                      leftIcon={<Sparkles className="h-4 w-4 shrink-0" aria-hidden="true" />}
                      className="!h-auto !justify-start !whitespace-normal py-3 text-left"
                    >
                      <span className="flex min-w-0 flex-col items-start gap-1">
                        <span className="text-sm font-bold">Try Demo Profile</span>
                        <span className="text-xs font-medium leading-snug opacity-80">
                          7 days pre-loaded · local browser sandbox, no account needed
                        </span>
                      </span>
                    </Button>
                  </motion.form>
                )}

                {mode === 'verify' && (
                  <motion.div
                    key="verify"
                    initial={{ opacity: 0, y: 8 }}
                    animate={{ opacity: 1, y: 0 }}
                    exit={{ opacity: 0, y: -8 }}
                    transition={{ duration: 0.16 }}
                    className="space-y-5"
                  >
                    <div>
                      <Button
                        type="button"
                        variant="ghost"
                        size="sm"
                        className="-ml-2"
                        onClick={() => {
                          setMode('login');
                          setError(null);
                          setNotice(null);
                        }}
                        leftIcon={<ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" />}
                      >
                        Back to sign in
                      </Button>
                    </div>

                    <div className="flex items-start gap-3">
                      <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl border border-primary-soft2 bg-primary-soft text-primary-text">
                        <CheckCircle2 className="h-5 w-5" aria-hidden="true" />
                      </span>
                      <div>
                        <h1 className="font-display text-2xl font-extrabold tracking-tight text-ink">
                          Verify your email
                        </h1>
                        <p className="mt-1.5 text-sm leading-relaxed text-muted">
                          Click the verification link sent to your inbox, or enter the 6-digit verification code from
                          the email.
                        </p>
                      </div>
                    </div>

                    {notice && <Alert tone="success">{notice}</Alert>}

                    <form onSubmit={handleVerifyOtp} className="space-y-4">
                      <Field label="Registered email">
                        <div className="relative">
                          <Mail
                            className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-faint"
                            aria-hidden="true"
                          />
                          <input
                            id="verify-email"
                            type="email"
                            required
                            autoComplete="email"
                            value={verifyEmailAddr}
                            onChange={(e) => setVerifyEmailAddr(e.target.value)}
                            placeholder="you@example.com"
                            className={iconInputCls}
                          />
                        </div>
                      </Field>

                      <div>
                        <label htmlFor="verify-otp" className="field-label">
                          6-digit verification code
                        </label>
                        <input
                          id="verify-otp"
                          type="text"
                          inputMode="numeric"
                          autoComplete="one-time-code"
                          maxLength={6}
                          required
                          value={verifyOtp}
                          onChange={(e) => setVerifyOtp(e.target.value.replace(/\D/g, ''))}
                          placeholder="123456"
                          className="field py-3 text-center font-mono text-xl font-semibold tracking-[0.35em] placeholder:text-faint"
                        />
                        <p className="field-hint">
                          The code expires shortly. Request a new email if it does not arrive.
                        </p>
                      </div>

                      {error && <Alert tone="danger">{error}</Alert>}

                      <div className="flex flex-col-reverse gap-2 sm:flex-row">
                        <Button
                          type="button"
                          variant="secondary"
                          onClick={() => void handleResendVerification()}
                          disabled={busy || resendSeconds > 0}
                          className="w-full sm:w-auto sm:shrink-0"
                        >
                          {resendSeconds > 0 ? `Resend in ${resendSeconds}s` : 'Resend email'}
                        </Button>
                        <Button
                          type="submit"
                          loading={busy}
                          disabled={verifyOtp.length !== 6}
                          rightIcon={
                            verifyOtp.length === 6 && !busy ? (
                              <CheckCircle2 className="h-4 w-4" aria-hidden="true" />
                            ) : undefined
                          }
                          className="w-full sm:flex-1"
                        >
                          Verify email
                        </Button>
                      </div>
                    </form>
                  </motion.div>
                )}

                {mode === 'forgot' && (
                  <motion.div
                    key="forgot"
                    initial={{ opacity: 0, y: 8 }}
                    animate={{ opacity: 1, y: 0 }}
                    exit={{ opacity: 0, y: -8 }}
                    transition={{ duration: 0.16 }}
                    className="space-y-5"
                  >
                    <div>
                      <Button
                        type="button"
                        variant="ghost"
                        size="sm"
                        className="-ml-2"
                        onClick={() => {
                          setMode('login');
                          resetForgotFlow();
                        }}
                        leftIcon={<ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" />}
                      >
                        Back to sign in
                      </Button>
                    </div>

                    <div className="flex items-start gap-3">
                      <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl border border-primary-soft2 bg-primary-soft text-primary-text">
                        <KeyRound className="h-5 w-5" aria-hidden="true" />
                      </span>
                      <div>
                        <h1 className="font-display text-2xl font-extrabold tracking-tight text-ink">
                          Reset password
                        </h1>
                        <p className="mt-1.5 text-sm leading-relaxed text-muted">
                          {forgotStep === 'request'
                            ? 'Request a time-limited password-reset link sent to your registered email.'
                            : 'Choose a strong new password. Existing sessions will be signed out.'}
                        </p>
                      </div>
                    </div>

                    {forgotStep === 'request' && (
                      <form onSubmit={handleSendResetEmail} className="space-y-4">
                        <div className="flex flex-col gap-1.5 rounded-2xl border border-line bg-surface2 px-3.5 py-3 sm:flex-row sm:items-center sm:justify-between">
                          <span className="flex items-center gap-2 text-xs font-medium text-ink2">
                            <Phone className="h-3.5 w-3.5 text-muted" aria-hidden="true" />
                            SMS OTP reset
                          </span>
                          <Badge tone="warning" className="self-start sm:self-auto">
                            Unavailable · no SMS provider
                          </Badge>
                        </div>

                        <Field label="Registered email address">
                          <div className="relative">
                            <Mail
                              className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-faint"
                              aria-hidden="true"
                            />
                            <input
                              id="forgot-email"
                              type="email"
                              required
                              autoComplete="email"
                              value={forgotEmail}
                              onChange={(e) => setForgotEmail(e.target.value)}
                              placeholder="you@example.com"
                              className={iconInputCls}
                            />
                          </div>
                        </Field>

                        {notice && (
                          <Alert tone="info">
                            <p>{notice}</p>
                            <button
                              type="button"
                              onClick={() => {
                                setForgotStep('reset');
                                setError(null);
                                setRecoveryOtp('');
                              }}
                              className="mt-1.5 inline-flex items-center gap-1 rounded-md text-xs font-bold underline underline-offset-2 hover:no-underline"
                            >
                              I have a 6-digit recovery code
                              <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
                            </button>
                          </Alert>
                        )}

                        {error && <Alert tone="danger">{error}</Alert>}

                        <Button
                          type="submit"
                          size="lg"
                          fullWidth
                          loading={busy}
                          disabled={busy || resendSeconds > 0}
                        >
                          {resendSeconds > 0 ? `Wait ${resendSeconds}s to resend` : 'Send reset email'}
                        </Button>
                      </form>
                    )}

                    {forgotStep === 'reset' && (
                      <form onSubmit={handleResetPassword} className="space-y-4">
                        {notice && <Alert tone="info">{notice}</Alert>}

                        {!resetTokenHash && !resetAccessToken && (
                          <>
                            <Field label="Registered email">
                              <input
                                id="reset-email"
                                type="email"
                                required
                                autoComplete="email"
                                value={forgotEmail}
                                onChange={(e) => setForgotEmail(e.target.value)}
                                placeholder="you@example.com"
                                className="field"
                              />
                            </Field>
                            <div>
                              <label htmlFor="reset-otp" className="field-label">
                                6-digit recovery code
                              </label>
                              <input
                                id="reset-otp"
                                type="text"
                                inputMode="numeric"
                                autoComplete="one-time-code"
                                maxLength={6}
                                required
                                value={recoveryOtp}
                                onChange={(e) => setRecoveryOtp(e.target.value.replace(/\D/g, ''))}
                                placeholder="123456"
                                className="field py-3 text-center font-mono text-xl font-semibold tracking-[0.35em] placeholder:text-faint"
                              />
                            </div>
                          </>
                        )}

                        <div>
                          <label htmlFor="reset-new-password" className="field-label">
                            New password
                          </label>
                          <div className="relative">
                            <Lock
                              className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-faint"
                              aria-hidden="true"
                            />
                            <input
                              id="reset-new-password"
                              type={showPassword ? 'text' : 'password'}
                              required
                              value={newPassword}
                              onChange={(e) => setNewPassword(e.target.value)}
                              placeholder="Min 8 characters, letters + numbers"
                              autoComplete="new-password"
                              className="field pl-10 pr-11"
                            />
                            <button
                              type="button"
                              onClick={() => setShowPassword((v) => !v)}
                              className={eyeButtonCls}
                              aria-label={showPassword ? 'Hide new password' : 'Show new password'}
                              aria-pressed={showPassword}
                            >
                              {showPassword ? (
                                <EyeOff className="h-4 w-4" aria-hidden="true" />
                              ) : (
                                <Eye className="h-4 w-4" aria-hidden="true" />
                              )}
                            </button>
                          </div>
                          {newPassword.length > 0 && (
                            <div className="mt-2 space-y-1.5" aria-live="polite">
                              <div className="h-1.5 overflow-hidden rounded-full bg-surface3">
                                <div
                                  className={`h-full rounded-full transition-all ${strength.bar}`}
                                  style={{ width: `${strength.pct}%` }}
                                />
                              </div>
                              <p className={`text-xs font-medium ${strength.textCls}`}>{strength.label}</p>
                            </div>
                          )}
                        </div>

                        <Field label="Confirm new password">
                          <div className="relative">
                            <Lock
                              className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-faint"
                              aria-hidden="true"
                            />
                            <input
                              id="reset-confirm-password"
                              type={showPassword ? 'text' : 'password'}
                              required
                              value={confirmPassword}
                              onChange={(e) => setConfirmPassword(e.target.value)}
                              placeholder="Repeat new password"
                              autoComplete="new-password"
                              className={iconInputCls}
                            />
                          </div>
                        </Field>

                        {error && <Alert tone="danger">{error}</Alert>}

                        <Button type="submit" size="lg" fullWidth loading={busy}>
                          Update password
                        </Button>
                      </form>
                    )}
                  </motion.div>
                )}
              </AnimatePresence>
            </div>
          </motion.div>
        </main>

        <footer className="flex flex-col items-center justify-between gap-2 px-4 pb-6 text-center text-xs text-muted sm:flex-row sm:px-8 sm:text-left">
          <span>Portfolio / Demo App · Not medical advice</span>
          <button
            type="button"
            onClick={() => setShowPrivacy(true)}
            className="inline-flex items-center gap-1.5 rounded-md font-semibold text-primary-text underline-offset-4 hover:underline"
          >
            <Info className="h-3.5 w-3.5" aria-hidden="true" /> Privacy Policy
          </button>
        </footer>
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

  if (pw.length < 8) {
    return { pct: 25, label: 'Too short (minimum 8 characters)', bar: 'bg-danger', textCls: 'text-danger-text' };
  }
  if (!/[A-Za-z]/.test(pw) || !/\d/.test(pw)) {
    return {
      pct: 40,
      label: 'Include both letters and numbers',
      bar: 'bg-warn',
      textCls: 'text-warn-text',
    };
  }
  if (score <= 2) {
    return {
      pct: 60,
      label: 'Fair — add uppercase letters or symbols',
      bar: 'bg-warn',
      textCls: 'text-warn-text',
    };
  }
  if (score === 3) {
    return { pct: 80, label: 'Good password', bar: 'bg-success', textCls: 'text-success-text' };
  }
  return { pct: 100, label: 'Strong password', bar: 'bg-primary', textCls: 'text-primary-text' };
}
