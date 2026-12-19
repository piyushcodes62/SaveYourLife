import { Suspense, lazy, useEffect, useState } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import {
  LayoutDashboard, Barcode, ScanLine, LineChart, LogOut, Settings, Check,
  ShieldCheck, Trash2, Info, Sparkles, Bell, Download, RefreshCw, ChevronRight,
  Smartphone, Leaf, CloudOff, AlertTriangle,
} from 'lucide-react';
import { useAuth } from '@/lib/auth';
import { computeTargets } from '@/lib/nutrition';
import { clearAllAppLocalData, clearUserLocalData, getDailyLogs, getMeals, upsertProfile } from '@/lib/storage';
import { flushSyncOutbox, getPendingSyncCount, syncProfileToServer } from '@/lib/sync';
import type { ActivityLevel, DietaryPreference, Goal, Sex, TrackType } from '@/lib/types';
import Dashboard from '@/pages/Dashboard';
import Onboarding from '@/pages/Onboarding';
import Login from '@/pages/Login';
import PrivacyModal from '@/components/PrivacyModal';
import { Alert, Badge, BrandMark, Button, Field, Modal, Toggle } from '@/components/ui';
import type { PublicRoute } from '@/pages/PublicPages';

const Scanner = lazy(() => import('@/pages/Scanner'));
const LabelCheck = lazy(() => import('@/pages/LabelCheck'));
const Progress = lazy(() => import('@/pages/Progress'));
const PricingModal = lazy(() => import('@/components/PricingModal'));
const PublicPages = lazy(() => import('@/pages/PublicPages'));

const TABS = [
  { id: 'home', label: 'Today', icon: LayoutDashboard },
  { id: 'scan', label: 'Add Food', icon: Barcode },
  { id: 'label', label: 'Label Check', icon: ScanLine },
  { id: 'progress', label: 'Progress', icon: LineChart },
];

const PUBLIC_ROUTE_MAP: Record<string, PublicRoute> = {
  '/': 'home',
  '/features': 'features',
  '/pricing': 'pricing',
  '/about': 'about',
  '/faq': 'faq',
  '/contact': 'contact',
  '/privacy': 'privacy',
  '/terms': 'terms',
  '/disclaimer': 'disclaimer',
};

function detectInitialPublicView(): { showLogin: boolean; loginMode: 'login' | 'register'; route: PublicRoute } {
  const search = new URLSearchParams(window.location.search);
  const hash = window.location.hash;
  if (
    search.get('auth') ||
    search.get('token_hash') ||
    hash.includes('access_token') ||
    hash.includes('type=recovery') ||
    hash.includes('type=signup') ||
    window.location.pathname === '/login'
  ) {
    return { showLogin: true, loginMode: 'login', route: 'home' };
  }
  const route = PUBLIC_ROUTE_MAP[window.location.pathname] ?? 'home';
  return { showLogin: false, loginMode: 'login', route };
}

function WorkspaceLoader({ label = 'Loading…' }: { label?: string }) {
  return (
    <div className="flex min-h-screen flex-col items-center justify-center gap-3 bg-canvas">
      <BrandMark className="h-12 w-12 rounded-2xl" iconClassName="h-6 w-6 animate-pulse" />
      <p className="text-xs font-semibold text-muted">{label}</p>
    </div>
  );
}

export default function App() {
  const { session, profile, entitlements, loading, refreshProfile, signOut } = useAuth();
  const [tab, setTab] = useState('home');
  const [showSettings, setShowSettings] = useState(false);
  const [showPricing, setShowPricing] = useState(false);

  // Public site / Login routing when unauthenticated
  const initialPublic = detectInitialPublicView();
  const [publicRoute, setPublicRoute] = useState<PublicRoute>(initialPublic.route);
  const [showLoginScreen, setShowLoginScreen] = useState(initialPublic.showLogin);
  const [loginInitialMode, setLoginInitialMode] = useState<'login' | 'register'>(initialPublic.loginMode);

  // Settings form state initialized when modal opens
  const [trackType, setTrackType] = useState<TrackType>('no_gym');
  const [goal, setGoal] = useState<Goal>('maintain');
  const [activity, setActivity] = useState<ActivityLevel>('moderate');
  const [weightKg, setWeightKg] = useState('');
  const [heightCm, setHeightCm] = useState('');
  const [age, setAge] = useState('');
  const [sex, setSex] = useState<Sex>('male');
  const [dietaryPref, setDietaryPref] = useState<DietaryPreference>('none');
  const [allergiesText, setAllergiesText] = useState('');
  const [aiConsent, setAiConsent] = useState(false);
  const [remindersEnabled, setRemindersEnabled] = useState(false);
  const [reminderTime, setReminderTime] = useState('09:00');
  const [savingSettings, setSavingSettings] = useState(false);
  const [settingsError, setSettingsError] = useState<string | null>(null);
  const [confirmReset, setConfirmReset] = useState(false);
  const [showDeleteAccount, setShowDeleteAccount] = useState(false);
  const [deleteConfirmText, setDeleteConfirmText] = useState('');
  const [showPrivacy, setShowPrivacy] = useState(false);
  const [serverStatus, setServerStatus] = useState<{ groq: boolean; usda: boolean }>({
    groq: false,
    usda: false,
  });
  const [pendingSync, setPendingSync] = useState(0);

  // Keep browser back/forward in sync with public routes when signed out.
  useEffect(() => {
    const onPopState = () => {
      const view = detectInitialPublicView();
      setPublicRoute(view.route);
      setShowLoginScreen(view.showLogin);
      setLoginInitialMode(view.loginMode);
    };
    window.addEventListener('popstate', onPopState);
    return () => window.removeEventListener('popstate', onPopState);
  }, []);

  // Surface pending offline/local-first writes and retry status.
  useEffect(() => {
    if (!session || session.isDemo) {
      setPendingSync(0);
      return;
    }
    const userId = session.userId;
    setPendingSync(getPendingSyncCount(userId));
    const onStatus = (event: Event) => {
      const detail = (event as CustomEvent<{ userId?: string; pending?: number }>).detail;
      if (detail?.userId === userId && typeof detail.pending === 'number') {
        setPendingSync(detail.pending);
      }
    };
    window.addEventListener('syl-sync-status', onStatus);
    return () => window.removeEventListener('syl-sync-status', onStatus);
  }, [session]);

  // Gentle opt-in daily reminder check while app is open (browser notifications
  // cannot fire once the tab is closed; disclosed in Settings).
  useEffect(() => {
    if (!profile?.reminders_enabled || typeof Notification === 'undefined' || Notification.permission !== 'granted') {
      return;
    }
    const targetTime = profile.reminder_time || '09:00';
    let lastFiredKey = '';
    const maybeNotify = () => {
      const now = new Date();
      const hhmm = `${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`;
      const key = `${now.getFullYear()}-${now.getMonth()}-${now.getDate()}T${hhmm}`;
      if (hhmm !== targetTime || lastFiredKey === key) return;
      lastFiredKey = key;
      try {
        new Notification('SaveYourLife Daily Check-In', {
          body: 'Log your meals, water, and steps when convenient.',
        });
      } catch {
        // Some browsers restrict Notification construction; ignore silently.
      }
    };
    maybeNotify();
    const timer = setInterval(maybeNotify, 30_000);
    return () => clearInterval(timer);
  }, [profile?.reminders_enabled, profile?.reminder_time]);

  if (loading) {
    return <WorkspaceLoader label="Preparing your wellness workspace…" />;
  }

  const navigatePublic = (r: PublicRoute) => {
    setPublicRoute(r);
    setShowLoginScreen(false);
    const path = r === 'home' ? '/' : `/${r}`;
    if (window.location.pathname !== path) {
      // Leaving the sign-in screen replaces its history entry so Back does not
      // reopen the auth form; normal public navigation pushes a new entry.
      if (window.location.pathname === '/login') {
        window.history.replaceState(null, '', path);
      } else {
        window.history.pushState(null, '', path);
      }
      window.scrollTo(0, 0);
    }
  };

  const openLogin = (mode: 'login' | 'register' = 'login') => {
    setLoginInitialMode(mode);
    setShowLoginScreen(true);
    if (window.location.pathname !== '/login') {
      window.history.pushState(null, '', '/login');
    }
    window.scrollTo(0, 0);
  };

  const finishLogin = () => {
    if (window.location.pathname === '/login') {
      window.history.replaceState(null, '', '/');
    }
    setPublicRoute('home');
    setShowLoginScreen(false);
    setTab('home');
    window.scrollTo(0, 0);
  };

  if (!session) {
    if (showLoginScreen) {
      return (
        <Login
          initialMode={loginInitialMode}
          onBackHome={() => navigatePublic('home')}
          onDone={finishLogin}
        />
      );
    }
    return (
      <Suspense fallback={<WorkspaceLoader label="Loading SaveYourLife…" />}>
        <PublicPages
          route={publicRoute}
          onNavigate={navigatePublic}
          onOpenAuth={openLogin}
        />
      </Suspense>
    );
  }

  if (!profile) return <Onboarding onDone={() => setTab('home')} />;

  const openSettings = () => {
    setTrackType(profile.track_type);
    setGoal(profile.goal);
    setActivity((profile.activity_level as ActivityLevel) ?? 'moderate');
    setWeightKg(String(profile.weight_kg ?? 70));
    setHeightCm(String(profile.height_cm ?? 172));
    setAge(String(profile.age ?? 28));
    setSex(profile.sex ?? 'male');
    setDietaryPref(profile.dietary_preference ?? 'none');
    setAllergiesText((profile.allergies ?? []).join(', '));
    setAiConsent(Boolean(profile.ai_consent));
    setRemindersEnabled(Boolean(profile.reminders_enabled));
    setReminderTime(profile.reminder_time || '09:00');
    setSettingsError(null);
    setConfirmReset(false);
    setShowDeleteAccount(false);
    setDeleteConfirmText('');
    setShowSettings(true);

    void Promise.all([
      fetch('/api/coach', { credentials: 'same-origin' })
        .then((r) => (r.ok ? r.json() : { liveAiEnabled: false }))
        .catch(() => ({ liveAiEnabled: false })),
      fetch('/api/food?action=status', { credentials: 'same-origin' })
        .then((r) => (r.ok ? r.json() : { usdaEnabled: false }))
        .catch(() => ({ usdaEnabled: false })),
    ]).then(([coachRes, foodRes]) => {
      setServerStatus({
        groq: Boolean((coachRes as { liveAiEnabled?: boolean }).liveAiEnabled),
        usda: Boolean((foodRes as { usdaEnabled?: boolean }).usdaEnabled),
      });
    });
  };

  const handleToggleReminders = async (checked: boolean) => {
    if (!checked) {
      setRemindersEnabled(false);
      return;
    }
    if (typeof Notification === 'undefined') {
      setRemindersEnabled(false);
      setSettingsError('This browser does not support notifications, so daily reminders cannot be enabled.');
      return;
    }
    if (Notification.permission === 'denied') {
      setRemindersEnabled(false);
      setSettingsError('Notifications are blocked in your browser settings. Allow them for this site to enable reminders.');
      return;
    }
    if (Notification.permission === 'default') {
      let permission: NotificationPermission = 'denied';
      try {
        permission = await Notification.requestPermission();
      } catch {
        permission = 'denied';
      }
      if (permission !== 'granted') {
        setRemindersEnabled(false);
        setSettingsError('Notification permission was not granted, so daily reminders remain off.');
        return;
      }
    }
    setSettingsError(null);
    setRemindersEnabled(true);
  };

  const saveSettings = async (e: React.FormEvent) => {
    e.preventDefault();
    setSettingsError(null);
    const w = parseFloat(weightKg);
    const h = parseFloat(heightCm);
    const a = parseInt(age, 10);
    if (!Number.isFinite(w) || w < 30 || w > 280) {
      setSettingsError('Weight must be between 30 and 280 kg.');
      return;
    }
    if (!Number.isFinite(h) || h < 100 || h > 240) {
      setSettingsError('Height must be between 100 and 240 cm.');
      return;
    }
    if (!Number.isFinite(a) || a < 12 || a > 100) {
      setSettingsError('Age must be between 12 and 100.');
      return;
    }

    setSavingSettings(true);
    const targets = computeTargets({
      sex,
      age: a,
      heightCm: h,
      weightKg: w,
      activityLevel: activity,
      goal,
      trackType,
    });

    const updatedProfile = upsertProfile({
      ...profile,
      track_type: trackType,
      goal,
      activity_level: activity,
      weight_kg: w,
      height_cm: h,
      age: a,
      sex,
      dietary_preference: dietaryPref,
      allergies: allergiesText.split(',').map((x) => x.trim()).filter(Boolean).slice(0, 12),
      ai_consent: aiConsent,
      reminders_enabled: remindersEnabled,
      reminder_time: reminderTime,
      daily_calorie_goal: targets.calories,
      daily_step_goal: targets.steps,
      daily_water_goal_ml: targets.waterMl,
      updated_at: new Date().toISOString(),
    });
    await syncProfileToServer(updatedProfile, session.isDemo);
    await refreshProfile();
    setSavingSettings(false);
    setShowSettings(false);
  };

  const handleResetLocalData = async () => {
    setSettingsError(null);
    // Demo data is local-only, so clear it. Signed-in accounts re-bootstrap
    // from the server (authoritative) instead of being dropped to onboarding.
    if (session.isDemo) {
      clearUserLocalData(profile.id);
    }
    setConfirmReset(false);
    setShowSettings(false);
    await refreshProfile();
  };

  const handleExportData = async () => {
    const download = (text: string, name: string) => {
      const blob = new Blob([text], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = name;
      a.click();
      URL.revokeObjectURL(url);
    };
    if (!session.isDemo) {
      try {
        const res = await fetch('/api/data?resource=export', { credentials: 'same-origin' });
        if (res.ok) {
          download(await res.text(), 'saveyourlife-export.json');
          return;
        }
      } catch {
        // fallback to local cache
      }
    }
    download(
      JSON.stringify({ profile, meals: getMeals(profile.id), dailyLogs: getDailyLogs(profile.id) }, null, 2),
      'saveyourlife-local-export.json',
    );
  };

  const handleDeleteAccount = async () => {
    setSettingsError(null);
    if (deleteConfirmText !== 'DELETE MY ACCOUNT') {
      setSettingsError('Type DELETE MY ACCOUNT exactly to confirm.');
      return;
    }
    try {
      if (!session.isDemo) {
        const res = await fetch('/api/data?resource=delete-account', {
          method: 'POST',
          credentials: 'same-origin',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ confirmText: deleteConfirmText }),
        });
        let data: { error?: string; authDeleted?: boolean; message?: string } = {};
        try {
          data = (await res.json()) as typeof data;
        } catch {
          data = {};
        }
        if (!res.ok) {
          setSettingsError(data.error || 'Could not delete account.');
          return;
        }
        if (data.authDeleted !== true) {
          setSettingsError(
            'Account deletion was not completed (your sign-in record still exists). No local data was cleared.',
          );
          return;
        }
      }
    } catch {
      setSettingsError('Network error while deleting account. Nothing was confirmed deleted; please retry.');
      return;
    }
    clearAllAppLocalData();
    setShowSettings(false);
    await signOut();
  };

  const initials = (profile.full_name || profile.email || 'SY')
    .trim()
    .split(/\s+/)
    .map((part) => part[0])
    .join('')
    .slice(0, 2)
    .toUpperCase();

  return (
    <div className="min-h-screen bg-canvas text-ink lg:pl-[272px]">
      {/* Desktop Sidebar */}
      <aside className="fixed inset-y-0 left-0 z-40 hidden w-[272px] flex-col border-r border-line bg-surface px-4 py-5 lg:flex">
        <div className="flex items-center justify-between gap-2 px-2">
          <button
            type="button"
            onClick={() => setTab('home')}
            className="flex min-w-0 items-center gap-3 rounded-xl text-left"
          >
            <BrandMark className="h-10 w-10 rounded-2xl" iconClassName="h-5 w-5" />
            <span className="min-w-0">
              <span className="block font-display text-[17px] font-extrabold leading-none tracking-tight text-ink">
                SaveYourLife
              </span>
              <span className="mt-1 block truncate text-[11px] font-medium text-muted">
                Everyday wellness companion
              </span>
            </span>
          </button>
        </div>

        <nav className="mt-7 space-y-1" aria-label="Primary">
          <p className="px-3.5 pb-2 text-[11px] font-bold uppercase tracking-[0.16em] text-faint">Workspace</p>
          {TABS.map((t) => {
            const active = tab === t.id;
            return (
              <button
                key={t.id}
                type="button"
                onClick={() => setTab(t.id)}
                aria-current={active ? 'page' : undefined}
                className={`group flex w-full items-center gap-3 rounded-xl px-3.5 py-2.5 text-sm font-semibold transition-colors ${
                  active
                    ? 'bg-primary-soft text-primary-text'
                    : 'text-muted hover:bg-surface2 hover:text-ink'
                }`}
              >
                <t.icon
                  className={`h-[18px] w-[18px] shrink-0 ${
                    active ? 'text-primary-text' : 'text-faint group-hover:text-ink2'
                  }`}
                />
                <span className="flex-1 text-left">{t.label}</span>
                {active ? <span className="h-1.5 w-1.5 rounded-full bg-primary" aria-hidden="true" /> : null}
              </button>
            );
          })}
        </nav>

        <div className="mt-auto space-y-3 pt-5">
          <div className="rounded-2xl border border-line bg-surface2 p-3.5">
            <div className="flex items-center gap-3">
              <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full border border-primary-soft2 bg-primary-soft text-[11px] font-bold text-primary-text">
                {initials}
              </span>
              <div className="min-w-0 flex-1">
                <p className="truncate text-xs font-bold text-ink">{profile.full_name || profile.email}</p>
                <p className="truncate text-[11px] text-muted">
                  {profile.daily_calorie_goal} kcal · {profile.track_type === 'gym' ? 'Gym / training' : 'Daily wellness'}
                </p>
              </div>
            </div>
            <div className="mt-3 flex items-center justify-between gap-2">
              {session.isDemo ? (
                <Badge tone="warning">Demo sandbox</Badge>
              ) : (
                <Badge tone={entitlements.plan === 'pro' ? 'brand' : 'neutral'}>
                  {entitlements.plan === 'pro' ? 'Pro plan' : 'Free plan'}
                </Badge>
              )}
              <span className="text-[11px] text-muted">{entitlements.limits.aiCoachDailyLimit} AI chats/day</span>
            </div>
          </div>

          {entitlements.plan === 'free' && (
            <div className="rounded-2xl border border-primary-soft2 bg-primary-soft p-3.5">
              <div className="flex items-center gap-2 text-primary-text">
                <Sparkles className="h-4 w-4" />
                <p className="text-xs font-bold">Go deeper with Pro</p>
              </div>
              <p className="mt-1 text-[11px] leading-relaxed text-ink2">
                Meal planner, 365-day history, CSV reports and 50 coach chats a day.
              </p>
              <Button
                size="sm"
                className="mt-3 w-full"
                onClick={() => setShowPricing(true)}
                rightIcon={<ChevronRight className="h-3.5 w-3.5" />}
              >
                Upgrade to Pro
              </Button>
            </div>
          )}

          <div className="space-y-1 border-t border-line pt-3">
            <button
              type="button"
              onClick={openSettings}
              className="flex w-full items-center gap-3 rounded-xl px-3.5 py-2.5 text-sm font-semibold text-muted transition-colors hover:bg-surface2 hover:text-ink"
            >
              <Settings className="h-[18px] w-[18px]" /> Settings
            </button>
            <button
              type="button"
              onClick={() => void signOut()}
              className="flex w-full items-center gap-3 rounded-xl px-3.5 py-2.5 text-sm font-semibold text-muted transition-colors hover:bg-danger-soft hover:text-danger-text"
            >
              <LogOut className="h-[18px] w-[18px]" /> Sign out
            </button>
          </div>
        </div>
      </aside>

      {/* Mobile Top Bar */}
      <header className="sticky top-0 z-30 border-b border-line bg-surface/90 backdrop-blur-xl lg:hidden">
        <div className="flex h-14 items-center justify-between gap-2 px-3 sm:px-6">
          <button
            type="button"
            onClick={() => setTab('home')}
            className="flex min-w-0 items-center gap-2.5 rounded-lg"
          >
            <BrandMark className="h-8 w-8 rounded-xl" iconClassName="h-4 w-4" />
            <span className="font-display text-[16px] font-extrabold tracking-tight text-ink">SaveYourLife</span>
          </button>
          <div className="flex items-center gap-1">
            {entitlements.plan === 'free' && (
              <button
                type="button"
                onClick={() => setShowPricing(true)}
                className="mr-0.5 hidden h-9 items-center gap-1 rounded-lg border border-primary-soft2 bg-primary-soft px-2.5 text-[11px] font-bold text-primary-text min-[390px]:inline-flex"
              >
                <Sparkles className="h-3.5 w-3.5" /> Pro
              </button>
            )}
            <button
              type="button"
              onClick={openSettings}
              aria-label="Open settings"
              className="inline-flex h-9 w-9 items-center justify-center rounded-xl text-muted transition-colors hover:bg-surface2 hover:text-ink"
            >
              <Settings className="h-[18px] w-[18px]" />
            </button>
            <button
              type="button"
              onClick={() => void signOut()}
              aria-label="Sign out"
              className="inline-flex h-9 w-9 items-center justify-center rounded-xl text-muted transition-colors hover:bg-danger-soft hover:text-danger-text"
            >
              <LogOut className="h-[18px] w-[18px]" />
            </button>
          </div>
        </div>
      </header>

      <main className="mx-auto w-full max-w-5xl px-4 pb-28 pt-6 sm:px-6 lg:px-8 lg:pb-12 lg:pt-8">
        {pendingSync > 0 && (
          <Alert tone="warning" className="mb-5" role="status" icon={<CloudOff className="h-4 w-4" />}>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="font-medium">
                {pendingSync} change{pendingSync === 1 ? '' : 's'} saved on this device and waiting to sync. Keep
                the app open; retrying automatically.
              </span>
              <Button
                type="button"
                variant="secondary"
                size="sm"
                onClick={() => void flushSyncOutbox(profile.id)}
                leftIcon={<RefreshCw className="h-3.5 w-3.5" />}
              >
                Retry now
              </Button>
            </div>
          </Alert>
        )}

        <Suspense
          fallback={
            <div className="flex justify-center py-20">
              <BrandMark className="h-10 w-10 rounded-2xl" iconClassName="h-5 w-5 animate-pulse" />
            </div>
          }
        >
          <AnimatePresence mode="wait">
            <motion.div
              key={tab}
              initial={{ opacity: 0, y: 10 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -8 }}
              transition={{ duration: 0.2 }}
            >
              {tab === 'home' && <Dashboard onNavigate={setTab} onOpenPricing={() => setShowPricing(true)} />}
              {tab === 'scan' && <Scanner onNavigate={setTab} onOpenPricing={() => setShowPricing(true)} />}
              {tab === 'label' && <LabelCheck onLogged={() => setTab('home')} />}
              {tab === 'progress' && <Progress onOpenPricing={() => setShowPricing(true)} />}
            </motion.div>
          </AnimatePresence>
        </Suspense>
      </main>

      {/* Mobile Bottom Nav */}
      <nav
        aria-label="Primary mobile navigation"
        className="fixed inset-x-0 bottom-0 z-40 border-t border-line bg-surface/95 pb-safe backdrop-blur-xl lg:hidden"
      >
        <div className="mx-auto flex max-w-lg items-stretch px-2">
          {TABS.map((t) => {
            const active = tab === t.id;
            return (
              <button
                key={t.id}
                type="button"
                onClick={() => setTab(t.id)}
                aria-current={active ? 'page' : undefined}
                className="group flex flex-1 flex-col items-center gap-1 px-1 pb-2 pt-2.5 text-[11px] font-semibold"
              >
                <span
                  className={`flex h-7 w-12 items-center justify-center rounded-full transition-colors ${
                    active ? 'bg-primary-soft text-primary-text' : 'text-muted group-hover:text-ink'
                  }`}
                >
                  <t.icon className="h-[18px] w-[18px]" />
                </span>
                <span className={active ? 'text-primary-text' : 'text-muted'}>{t.label}</span>
              </button>
            );
          })}
        </div>
      </nav>

      {/* Settings Modal */}
      <Modal
        open={showSettings}
        onClose={() => setShowSettings(false)}
        labelledBy="settings-title"
        closeLabel="Close settings"
        size="lg"
      >
        <form onSubmit={saveSettings} className="space-y-6 p-5 sm:p-7">
          <div className="pr-10">
            <div className="flex items-center gap-3">
              <span className="inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-2xl border border-primary-soft2 bg-primary-soft text-primary-text">
                <Settings className="h-5 w-5" />
              </span>
              <div className="min-w-0">
                <h2 id="settings-title" className="font-display text-lg font-extrabold text-ink">
                  Account &amp; wellness settings
                </h2>
                <p className="mt-0.5 text-xs text-muted">
                  {session.isDemo
                    ? 'Portfolio demo · stored only in this browser'
                    : session.emailVerified
                      ? 'Verified account · synced with your private workspace'
                      : 'Account · email verification pending'}
                </p>
              </div>
            </div>
          </div>

          <section className="space-y-3" aria-labelledby="settings-profile-heading">
            <h3
              id="settings-profile-heading"
              className="text-[11px] font-bold uppercase tracking-[0.14em] text-faint"
            >
              Profile &amp; body metrics
            </h3>
            <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
              <Field label="Lifestyle track">
                <select
                  value={trackType}
                  onChange={(e) => setTrackType(e.target.value as TrackType)}
                  className="field field-select"
                >
                  <option value="gym">Gym / training</option>
                  <option value="no_gym">Daily wellness (no gym)</option>
                </select>
              </Field>
              <Field label="Goal">
                <select
                  value={goal}
                  onChange={(e) => setGoal(e.target.value as Goal)}
                  className="field field-select"
                >
                  <option value="lose">Lose fat</option>
                  <option value="maintain">Maintain</option>
                  <option value="gain">Build muscle</option>
                </select>
              </Field>
              <Field label="Activity level (PAL)">
                <select
                  value={activity}
                  onChange={(e) => setActivity(e.target.value as ActivityLevel)}
                  className="field field-select"
                >
                  <option value="sedentary">Sedentary (1.2×)</option>
                  <option value="light">Lightly active (1.375×)</option>
                  <option value="moderate">Moderate (1.55×)</option>
                  <option value="active">Very active (1.725×)</option>
                  <option value="athlete">Athlete (1.9×)</option>
                </select>
              </Field>
              <Field label="Weight (kg)">
                <input
                  type="number"
                  step="0.1"
                  value={weightKg}
                  onChange={(e) => setWeightKg(e.target.value)}
                  className="field"
                />
              </Field>
              <Field label="Height (cm)">
                <input
                  type="number"
                  value={heightCm}
                  onChange={(e) => setHeightCm(e.target.value)}
                  className="field"
                />
              </Field>
              <Field label="Age">
                <input
                  type="number"
                  value={age}
                  onChange={(e) => setAge(e.target.value)}
                  className="field"
                />
              </Field>
              <Field label="Sex">
                <select
                  value={sex}
                  onChange={(e) => setSex(e.target.value as Sex)}
                  className="field field-select"
                >
                  <option value="male">Male</option>
                  <option value="female">Female</option>
                  <option value="other">Other</option>
                </select>
              </Field>
              <Field label="Dietary preference">
                <select
                  value={dietaryPref}
                  onChange={(e) => setDietaryPref(e.target.value as DietaryPreference)}
                  className="field field-select"
                >
                  <option value="none">No restriction</option>
                  <option value="vegetarian">Vegetarian</option>
                  <option value="eggetarian">Eggetarian</option>
                  <option value="vegan">Vegan</option>
                  <option value="pescatarian">Pescatarian</option>
                  <option value="gluten_free">Gluten-free</option>
                  <option value="keto">Low-carb / Keto</option>
                </select>
              </Field>
              <Field label="Allergies (comma-separated)" className="sm:col-span-2 lg:col-span-3">
                <input
                  value={allergiesText}
                  onChange={(e) => setAllergiesText(e.target.value)}
                  placeholder="peanuts, dairy"
                  className="field"
                />
              </Field>
            </div>
          </section>

          <section className="space-y-3 border-t border-line pt-5" aria-labelledby="settings-consent-heading">
            <h3
              id="settings-consent-heading"
              className="text-[11px] font-bold uppercase tracking-[0.14em] text-faint"
            >
              Consent &amp; reminders
            </h3>
            <Toggle
              checked={aiConsent}
              onChange={setAiConsent}
              label="Share meal context with AI Coach"
              description="Lets the coach use today's targets, meals, and restrictions for personalized informational guidance."
            />
            <Toggle
              checked={remindersEnabled}
              onChange={(next) => void handleToggleReminders(next)}
              label={
                <span className="inline-flex items-center gap-1.5">
                  <Bell className="h-3.5 w-3.5 text-primary-text" /> Daily check-in reminder
                </span>
              }
              description="Uses browser notifications and only fires while SaveYourLife is open in a tab (no background push server is configured)."
            />
            <div className="flex items-center justify-between gap-3 rounded-2xl border border-line bg-surface2 px-3.5 py-2.5">
              <label htmlFor="reminder-time" className="text-xs font-semibold text-ink2">
                Preferred reminder time
              </label>
              <input
                id="reminder-time"
                type="time"
                value={reminderTime}
                onChange={(e) => setReminderTime(e.target.value)}
                aria-label="Daily reminder time"
                className="field h-9 w-32 px-3 py-1.5 text-xs"
              />
            </div>
          </section>

          <section className="space-y-3 border-t border-line pt-5" aria-labelledby="settings-plan-heading">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3
                id="settings-plan-heading"
                className="text-[11px] font-bold uppercase tracking-[0.14em] text-faint"
              >
                Plan &amp; integrations
              </h3>
              <Button
                type="button"
                variant="brandSoft"
                size="sm"
                onClick={() => {
                  setShowSettings(false);
                  setShowPricing(true);
                }}
                rightIcon={<ChevronRight className="h-3.5 w-3.5" />}
              >
                Manage subscription ({entitlements.plan.toUpperCase()})
              </Button>
            </div>
            <div className="grid gap-2.5 sm:grid-cols-2">
              <div className="flex items-start gap-3 rounded-2xl border border-line bg-surface2 px-3.5 py-3">
                <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0 text-primary-text" />
                <div className="min-w-0">
                  <p className="text-[11px] font-bold uppercase tracking-wider text-muted">Account status</p>
                  <p className="mt-0.5 text-xs font-bold text-ink">
                    {session.isDemo ? 'Portfolio demo' : session.emailVerified ? 'Email verified' : 'Unverified'}
                  </p>
                </div>
              </div>
              <div className="flex items-start gap-3 rounded-2xl border border-line bg-surface2 px-3.5 py-3">
                <Smartphone className="mt-0.5 h-4 w-4 shrink-0 text-warn-text" />
                <div className="min-w-0">
                  <p className="text-[11px] font-bold uppercase tracking-wider text-muted">Phone verification</p>
                  <p className="mt-0.5 text-xs font-bold text-warn-text">Unavailable (no SMS)</p>
                </div>
              </div>
              <div className="flex items-start gap-3 rounded-2xl border border-line bg-surface2 px-3.5 py-3">
                <Sparkles className="mt-0.5 h-4 w-4 shrink-0 text-primary-text" />
                <div className="min-w-0">
                  <p className="text-[11px] font-bold uppercase tracking-wider text-muted">AI coach</p>
                  <p className="mt-0.5 text-xs font-bold text-ink">
                    {serverStatus.groq ? 'Groq server proxy' : 'Smart local coach'}
                  </p>
                </div>
              </div>
              <div className="flex items-start gap-3 rounded-2xl border border-line bg-surface2 px-3.5 py-3">
                <Leaf className="mt-0.5 h-4 w-4 shrink-0 text-primary-text" />
                <div className="min-w-0">
                  <p className="text-[11px] font-bold uppercase tracking-wider text-muted">USDA FoodData</p>
                  <p className="mt-0.5 text-xs font-bold text-ink">
                    {serverStatus.usda ? 'Server proxy active' : 'Disabled (local foods active)'}
                  </p>
                </div>
              </div>
            </div>
          </section>

          {settingsError && <Alert tone="danger">{settingsError}</Alert>}

          <div className="flex flex-col-reverse gap-2 border-t border-line pt-5 sm:flex-row sm:items-center sm:justify-end">
            <Button type="button" variant="ghost" onClick={() => setShowSettings(false)}>
              Cancel
            </Button>
            <Button
              type="submit"
              loading={savingSettings}
              leftIcon={<Check className="h-4 w-4" />}
              className="sm:min-w-[250px]"
            >
              Save &amp; recalculate targets
            </Button>
          </div>

          <section className="space-y-3 border-t border-line pt-5" aria-labelledby="settings-data-heading">
            <h3
              id="settings-data-heading"
              className="text-[11px] font-bold uppercase tracking-[0.14em] text-faint"
            >
              Data &amp; privacy
            </h3>
            <div className="flex flex-wrap items-center gap-2">
              <Button
                type="button"
                variant="secondary"
                size="sm"
                onClick={() => setShowPrivacy(true)}
                leftIcon={<Info className="h-3.5 w-3.5" />}
              >
                Privacy policy
              </Button>
              <Button
                type="button"
                variant="secondary"
                size="sm"
                onClick={() => void handleExportData()}
                leftIcon={<Download className="h-3.5 w-3.5" />}
              >
                Export JSON
              </Button>
              {!confirmReset ? (
                <Button
                  type="button"
                  variant="dangerSoft"
                  size="sm"
                  onClick={() => setConfirmReset(true)}
                  leftIcon={<RefreshCw className="h-3.5 w-3.5" />}
                >
                  {session.isDemo ? 'Reset demo data' : 'Re-sync local cache'}
                </Button>
              ) : (
                <span className="inline-flex flex-wrap items-center gap-1.5 rounded-xl border border-danger-line bg-danger-soft px-2 py-1">
                  <span className="px-1 text-[11px] font-semibold text-danger-text">
                    {session.isDemo ? 'Reset demo data?' : 'Re-sync local cache?'}
                  </span>
                  <Button
                    type="button"
                    variant="danger"
                    size="sm"
                    onClick={() => void handleResetLocalData()}
                  >
                    {session.isDemo ? 'Confirm reset' : 'Confirm re-sync'}
                  </Button>
                  <Button type="button" variant="ghost" size="sm" onClick={() => setConfirmReset(false)}>
                    Cancel
                  </Button>
                </span>
              )}
            </div>
            <p className="text-[11px] leading-relaxed text-muted">
              {session.isDemo
                ? 'Demo data lives only in this browser and can be reset at any time.'
                : 'Re-syncing refreshes your local cache from your server workspace, which stays authoritative.'}
            </p>
          </section>

          {!session.isDemo && (
            <section className="rounded-2xl border border-danger-line bg-danger-soft/60 p-4">
              {!showDeleteAccount ? (
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div className="min-w-0">
                    <p className="flex items-center gap-1.5 text-xs font-bold text-danger-text">
                      <AlertTriangle className="h-3.5 w-3.5" /> Delete account &amp; cloud data
                    </p>
                    <p className="mt-1 text-[11px] leading-relaxed text-ink2">
                      Permanently removes your account and cascaded wellness records. This cannot be undone.
                    </p>
                  </div>
                  <Button
                    type="button"
                    variant="dangerSoft"
                    size="sm"
                    onClick={() => setShowDeleteAccount(true)}
                    leftIcon={<Trash2 className="h-3.5 w-3.5" />}
                  >
                    Delete account…
                  </Button>
                </div>
              ) : (
                <div className="space-y-3">
                  <p className="text-xs font-bold text-danger-text">
                    Type DELETE MY ACCOUNT to confirm permanent deletion:
                  </p>
                  <input
                    value={deleteConfirmText}
                    onChange={(e) => setDeleteConfirmText(e.target.value)}
                    placeholder="DELETE MY ACCOUNT"
                    aria-label="Type DELETE MY ACCOUNT to confirm"
                    className="field border-danger-line bg-surface"
                  />
                  <div className="flex flex-wrap gap-2">
                    <Button
                      type="button"
                      variant="danger"
                      size="sm"
                      onClick={() => void handleDeleteAccount()}
                      leftIcon={<Trash2 className="h-3.5 w-3.5" />}
                    >
                      Delete account
                    </Button>
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      onClick={() => setShowDeleteAccount(false)}
                    >
                      Cancel
                    </Button>
                  </div>
                </div>
              )}
            </section>
          )}
        </form>
      </Modal>

      <Suspense fallback={null}>
        <PricingModal open={showPricing} onClose={() => setShowPricing(false)} />
      </Suspense>
      <PrivacyModal open={showPrivacy} onClose={() => setShowPrivacy(false)} />
    </div>
  );
}
