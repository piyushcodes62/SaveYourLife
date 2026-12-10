import { useEffect, useState } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import {
  HeartPulse, Mail, Lock, User, Phone, Dumbbell, Salad, Eye, EyeOff,
  Loader2, ArrowRight, ArrowLeft, ShieldCheck, KeyRound, CheckCircle2, Sparkles,
} from 'lucide-react';
import {
  loginOrSeedDemoAccount,
  registerLocalUser,
  requestPasswordOtp,
  resetPasswordWithOtp,
  signInLocalUser,
  verifyPasswordOtp,
} from '@/lib/storage';
import { useAuth } from '@/lib/auth';

type Mode = 'login' | 'register' | 'forgot';
type OtpStep = 'request' | 'verify' | 'reset';

export default function Login({ onDone }: { onDone: () => void }) {
  const { refreshSession } = useAuth();
  const [mode, setMode] = useState<Mode>('login');
  const [identifier, setIdentifier] = useState('');
  const [email, setEmail] = useState('');
  const [phone, setPhone] = useState('');
  const [password, setPassword] = useState('');
  const [fullName, setFullName] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  // Forgot-password OTP state
  const [otpChannel, setOtpChannel] = useState<'email' | 'phone'>('email');
  const [otpTarget, setOtpTarget] = useState('');
  const [otpStep, setOtpStep] = useState<OtpStep>('request');
  const [otpInput, setOtpInput] = useState('');
  const [demoOtpBanner, setDemoOtpBanner] = useState<string | null>(null);
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [resendSeconds, setResendSeconds] = useState(0);

  useEffect(() => {
    if (resendSeconds <= 0) return;
    const t = setTimeout(() => setResendSeconds((s) => s - 1), 1000);
    return () => clearTimeout(t);
  }, [resendSeconds]);

  const resetForgotFlow = () => {
    setOtpStep('request');
    setOtpInput('');
    setDemoOtpBanner(null);
    setNewPassword('');
    setConfirmPassword('');
    setError(null);
    setNotice(null);
  };

  const handleAuthSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setNotice(null);
    setBusy(true);
    try {
      if (mode === 'register') {
        await registerLocalUser({ fullName, email, phone, password });
        refreshSession();
        onDone();
      } else if (mode === 'login') {
        await signInLocalUser(identifier, password);
        refreshSession();
        onDone();
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Something went wrong.');
    } finally {
      setBusy(false);
    }
  };

  const handleDemoLogin = async () => {
    setBusy(true);
    setError(null);
    try {
      await loginOrSeedDemoAccount();
      refreshSession();
      onDone();
    } finally {
      setBusy(false);
    }
  };

  const handleSendOtp = (e?: React.FormEvent) => {
    e?.preventDefault();
    setError(null);
    setNotice(null);
    try {
      const res = requestPasswordOtp(otpChannel, otpTarget);
      setDemoOtpBanner(res.code);
      setNotice(`6-digit OTP sent to ${res.maskedTarget} (valid for 5 min).`);
      setOtpStep('verify');
      setResendSeconds(30);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not send OTP.');
    }
  };

  const handleVerifyOtp = (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    try {
      verifyPasswordOtp(otpChannel, otpTarget, otpInput);
      setNotice('OTP verified! Create your new password below.');
      setOtpStep('reset');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Invalid OTP.');
    }
  };

  const handleResetPassword = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    if (newPassword.length < 8) {
      setError('Password must be at least 8 characters.');
      return;
    }
    if (newPassword !== confirmPassword) {
      setError('Passwords do not match.');
      return;
    }
    setBusy(true);
    try {
      await resetPasswordWithOtp({
        channel: otpChannel,
        target: otpTarget,
        code: otpInput,
        newPassword,
      });
      refreshSession();
      onDone();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not update password.');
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
            <p className="text-xs text-emerald-700 font-semibold">Nutrition & Habit Intelligence</p>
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
                title: 'Local-first & private',
                text: 'Runs instantaneously offline on your device with salted password hashing and OTP recovery.',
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
          Powered by Open Food Facts, USDA FoodData Central, and on-device Tesseract OCR.
        </p>
      </div>

      {/* Right panel — auth & OTP recovery */}
      <div className="flex-1 flex items-center justify-center p-6">
        <motion.div
          initial={{ opacity: 0, y: 20 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.35 }}
          className="w-full max-w-md bg-white border border-slate-200/80 rounded-3xl p-7 sm:p-8 shadow-soft"
        >
          <div className="lg:hidden flex items-center gap-3 mb-7">
            <div className="w-10 h-10 rounded-xl bg-emerald-600 flex items-center justify-center">
              <HeartPulse className="w-5 h-5 text-white" strokeWidth={2.3} />
            </div>
            <span className="text-xl font-display font-bold tracking-tight text-slate-900">SaveYourLife</span>
          </div>

          {mode !== 'forgot' && (
            <div className="flex p-1 rounded-xl bg-slate-100 border border-slate-200/70 mb-6">
              {(['login', 'register'] as const).map((m) => (
                <button
                  key={m}
                  type="button"
                  onClick={() => {
                    setMode(m);
                    setError(null);
                    setNotice(null);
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
            {mode !== 'forgot' ? (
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
                      ? 'Sign in with your email or phone number.'
                      : 'Add your email and phone so you can recover your account via OTP anytime.'}
                  </p>
                </div>

                {mode === 'register' ? (
                  <>
                    <label className="block">
                      <span className="text-xs font-semibold text-slate-600">Full name</span>
                      <div className="relative mt-1.5">
                        <User className="absolute left-3.5 top-1/2 -translate-y-1/2 w-4 h-4 text-slate-400" />
                        <input
                          type="text"
                          required
                          value={fullName}
                          onChange={(e) => setFullName(e.target.value)}
                          placeholder="Alex Rivera"
                          className={inputCls}
                        />
                      </div>
                    </label>
                    <label className="block">
                      <span className="text-xs font-semibold text-slate-600">Email</span>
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
                    <label className="block">
                      <span className="text-xs font-semibold text-slate-600">Phone number (for OTP recovery)</span>
                      <div className="relative mt-1.5">
                        <Phone className="absolute left-3.5 top-1/2 -translate-y-1/2 w-4 h-4 text-slate-400" />
                        <input
                          type="tel"
                          value={phone}
                          onChange={(e) => setPhone(e.target.value)}
                          placeholder="+91 98765 43210"
                          autoComplete="tel"
                          className={inputCls}
                        />
                      </div>
                    </label>
                  </>
                ) : (
                  <label className="block">
                    <span className="text-xs font-semibold text-slate-600">Email or phone number</span>
                    <div className="relative mt-1.5">
                      <Mail className="absolute left-3.5 top-1/2 -translate-y-1/2 w-4 h-4 text-slate-400" />
                      <input
                        type="text"
                        required
                        value={identifier}
                        onChange={(e) => setIdentifier(e.target.value)}
                        placeholder="you@example.com or +91..."
                        autoComplete="username"
                        className={inputCls}
                      />
                    </div>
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
                      placeholder={mode === 'register' ? 'At least 8 characters' : 'Your password'}
                      autoComplete={mode === 'login' ? 'current-password' : 'new-password'}
                      className={`${inputCls} pr-11`}
                    />
                    <button
                      type="button"
                      onClick={() => setShowPassword((v) => !v)}
                      className="absolute right-3.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-700"
                      tabIndex={-1}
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

                {error && (
                  <p className="text-sm rounded-xl px-3.5 py-2.5 bg-rose-50 text-rose-700 border border-rose-200">
                    {error}
                  </p>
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
                    <span className="bg-white px-2.5 text-slate-400 font-semibold">or explore instantly</span>
                  </div>
                </div>

                <button
                  type="button"
                  onClick={handleDemoLogin}
                  disabled={busy}
                  className="w-full flex items-center justify-center gap-2 bg-emerald-50 hover:bg-emerald-100 text-emerald-800 border border-emerald-200 font-semibold py-2.5 rounded-xl transition text-sm"
                >
                  <Sparkles className="w-4 h-4" /> Try Demo Profile (7 days pre-loaded)
                </button>
              </motion.form>
            ) : (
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
                    <KeyRound className="w-5 h-5 text-emerald-600" /> Reset password with OTP
                  </h2>
                  <p className="text-sm text-slate-500 mt-1">
                    Verify your registered email or phone number with a 6-digit OTP to set a new password.
                  </p>
                </div>

                {/* Channel switch */}
                {otpStep === 'request' && (
                  <form onSubmit={handleSendOtp} className="space-y-4">
                    <div className="grid grid-cols-2 gap-2 p-1 rounded-xl bg-slate-100 border border-slate-200/70">
                      {(['email', 'phone'] as const).map((ch) => (
                        <button
                          key={ch}
                          type="button"
                          onClick={() => {
                            setOtpChannel(ch);
                            setOtpTarget('');
                            setError(null);
                          }}
                          className={`py-2 rounded-lg text-xs font-semibold transition ${
                            otpChannel === ch ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-500 hover:text-slate-800'
                          }`}
                        >
                          {ch === 'email' ? 'Via Email' : 'Via Phone Number'}
                        </button>
                      ))}
                    </div>

                    <label className="block">
                      <span className="text-xs font-semibold text-slate-600">
                        {otpChannel === 'email' ? 'Registered email address' : 'Registered phone number'}
                      </span>
                      <div className="relative mt-1.5">
                        {otpChannel === 'email' ? (
                          <Mail className="absolute left-3.5 top-1/2 -translate-y-1/2 w-4 h-4 text-slate-400" />
                        ) : (
                          <Phone className="absolute left-3.5 top-1/2 -translate-y-1/2 w-4 h-4 text-slate-400" />
                        )}
                        <input
                          type={otpChannel === 'email' ? 'email' : 'tel'}
                          required
                          value={otpTarget}
                          onChange={(e) => setOtpTarget(e.target.value)}
                          placeholder={otpChannel === 'email' ? 'you@example.com' : '+91 98765 43210'}
                          className={inputCls}
                        />
                      </div>
                    </label>

                    {error && (
                      <p className="text-sm rounded-xl px-3.5 py-2.5 bg-rose-50 text-rose-700 border border-rose-200">{error}</p>
                    )}

                    <button
                      type="submit"
                      className="w-full bg-emerald-600 hover:bg-emerald-700 text-white font-bold py-3 rounded-xl transition"
                    >
                      Send 6-digit OTP
                    </button>
                  </form>
                )}

                {otpStep === 'verify' && (
                  <form onSubmit={handleVerifyOtp} className="space-y-4">
                    {demoOtpBanner && (
                      <div className="rounded-2xl bg-emerald-50 border border-emerald-200 p-3.5 text-xs text-emerald-900 space-y-1">
                        <p className="font-bold flex items-center gap-1.5">
                          <CheckCircle2 className="w-4 h-4 text-emerald-600" /> Local OTP Verification Preview
                        </p>
                        <p>
                          Your 6-digit verification code is:{' '}
                          <span className="font-mono font-extrabold text-base tracking-widest bg-white px-2 py-0.5 rounded border border-emerald-300">
                            {demoOtpBanner}
                          </span>
                        </p>
                      </div>
                    )}

                    {notice && <p className="text-xs text-slate-600">{notice}</p>}

                    <label className="block">
                      <span className="text-xs font-semibold text-slate-600">Enter 6-digit OTP</span>
                      <input
                        type="text"
                        inputMode="numeric"
                        maxLength={6}
                        required
                        value={otpInput}
                        onChange={(e) => setOtpInput(e.target.value.replace(/\D/g, ''))}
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
                        disabled={resendSeconds > 0}
                        onClick={() => handleSendOtp()}
                        className="px-4 py-3 rounded-xl border border-slate-200 text-xs font-semibold text-slate-600 hover:bg-slate-50 disabled:opacity-50"
                      >
                        {resendSeconds > 0 ? `Resend (${resendSeconds}s)` : 'Resend OTP'}
                      </button>
                      <button
                        type="submit"
                        disabled={otpInput.length !== 6}
                        className="flex-1 bg-emerald-600 hover:bg-emerald-700 disabled:opacity-40 text-white font-bold py-3 rounded-xl transition"
                      >
                        Verify OTP
                      </button>
                    </div>
                  </form>
                )}

                {otpStep === 'reset' && (
                  <form onSubmit={handleResetPassword} className="space-y-4">
                    {notice && (
                      <p className="text-xs text-emerald-700 bg-emerald-50 border border-emerald-200 rounded-xl px-3 py-2 font-medium">
                        {notice}
                      </p>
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
                          placeholder="At least 8 characters"
                          className={`${inputCls} pr-11`}
                        />
                        <button
                          type="button"
                          onClick={() => setShowPassword((v) => !v)}
                          className="absolute right-3.5 top-1/2 -translate-y-1/2 text-slate-400"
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
                      className="w-full bg-emerald-600 hover:bg-emerald-700 text-white font-bold py-3 rounded-xl transition flex items-center justify-center gap-2"
                    >
                      {busy && <Loader2 className="w-4 h-4 animate-spin" />}
                      Save New Password & Sign In
                    </button>
                  </form>
                )}
              </motion.div>
            )}
          </AnimatePresence>
        </motion.div>
      </div>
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
  if (score <= 2) return { pct: 55, label: 'Fair — add numbers or symbols', bar: 'bg-amber-500', textCls: 'text-amber-600' };
  if (score === 3) return { pct: 80, label: 'Good password', bar: 'bg-emerald-500', textCls: 'text-emerald-600' };
  return { pct: 100, label: 'Strong password', bar: 'bg-emerald-600', textCls: 'text-emerald-700' };
}
