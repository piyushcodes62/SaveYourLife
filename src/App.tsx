import { useState } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import {
  LayoutDashboard, Barcode, ScanLine, LineChart, LogOut, HeartPulse, Settings, X, Check, ShieldCheck, Trash2, Info,
} from 'lucide-react';
import { useAuth } from '@/lib/auth';
import { computeTargets } from '@/lib/nutrition';
import { clearUserLocalData, upsertProfile } from '@/lib/storage';
import type { ActivityLevel, Goal, Sex, TrackType } from '@/lib/types';
import Dashboard from '@/pages/Dashboard';
import Scanner from '@/pages/Scanner';
import LabelCheck from '@/pages/LabelCheck';
import Progress from '@/pages/Progress';
import Onboarding from '@/pages/Onboarding';
import Login from '@/pages/Login';
import PrivacyModal from '@/components/PrivacyModal';

const TABS = [
  { id: 'home', label: 'Today', icon: LayoutDashboard },
  { id: 'scan', label: 'Add Food', icon: Barcode },
  { id: 'label', label: 'Label Check', icon: ScanLine },
  { id: 'progress', label: 'Progress', icon: LineChart },
];

export default function App() {
  const { session, profile, loading, refreshProfile, signOut } = useAuth();
  const [tab, setTab] = useState('home');
  const [showSettings, setShowSettings] = useState(false);

  // Settings form state initialized when modal opens
  const [trackType, setTrackType] = useState<TrackType>('no_gym');
  const [goal, setGoal] = useState<Goal>('maintain');
  const [activity, setActivity] = useState<ActivityLevel>('moderate');
  const [weightKg, setWeightKg] = useState('');
  const [heightCm, setHeightCm] = useState('');
  const [age, setAge] = useState('');
  const [sex, setSex] = useState<Sex>('male');
  const [savingSettings, setSavingSettings] = useState(false);
  const [settingsError, setSettingsError] = useState<string | null>(null);
  const [confirmReset, setConfirmReset] = useState(false);
  const [showPrivacy, setShowPrivacy] = useState(false);
  const [serverStatus, setServerStatus] = useState<{ groq: boolean; usda: boolean }>({
    groq: false,
    usda: false,
  });

  if (loading) {
    return (
      <div className="min-h-screen bg-slate-50 flex items-center justify-center">
        <HeartPulse className="w-8 h-8 text-emerald-600 animate-pulse" />
      </div>
    );
  }

  if (!session) return <Login onDone={() => setTab('home')} />;
  if (!profile) return <Onboarding onDone={() => setTab('home')} />;

  const openSettings = () => {
    setTrackType(profile.track_type);
    setGoal(profile.goal);
    setActivity((profile.activity_level as ActivityLevel) ?? 'moderate');
    setWeightKg(String(profile.weight_kg ?? 70));
    setHeightCm(String(profile.height_cm ?? 172));
    setAge(String(profile.age ?? 28));
    setSex(profile.sex ?? 'male');
    setSettingsError(null);
    setConfirmReset(false);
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

    upsertProfile({
      ...profile,
      track_type: trackType,
      goal,
      activity_level: activity,
      weight_kg: w,
      height_cm: h,
      age: a,
      sex,
      daily_calorie_goal: targets.calories,
      daily_step_goal: targets.steps,
      daily_water_goal_ml: targets.waterMl,
      updated_at: new Date().toISOString(),
    });
    await refreshProfile();
    setSavingSettings(false);
    setShowSettings(false);
  };

  const handleResetLocalData = async () => {
    clearUserLocalData(profile.id);
    setConfirmReset(false);
    setShowSettings(false);
    await refreshProfile();
  };

  return (
    <div className="min-h-screen bg-slate-50 text-slate-900 pb-24 lg:pb-10 lg:pl-64">
      {/* Desktop Sidebar */}
      <aside className="hidden lg:flex fixed inset-y-0 left-0 w-64 flex-col border-r border-slate-200/80 bg-white p-6">
        <div className="flex items-center gap-3 mb-9">
          <div className="w-9 h-9 rounded-xl bg-emerald-600 flex items-center justify-center shadow-sm">
            <HeartPulse className="w-5 h-5 text-white" strokeWidth={2.4} />
          </div>
          <div>
            <span className="font-display font-bold tracking-tight text-slate-900 block leading-none">SaveYourLife</span>
            <span className="text-[11px] text-emerald-700 font-semibold">Precision Health</span>
          </div>
        </div>

        <nav className="space-y-1">
          {TABS.map((t) => (
            <button
              key={t.id}
              onClick={() => setTab(t.id)}
              className={`w-full flex items-center gap-3 px-4 py-2.5 rounded-xl text-sm font-semibold transition ${
                tab === t.id
                  ? 'bg-emerald-50 text-emerald-700 border border-emerald-200/70'
                  : 'text-slate-600 hover:text-slate-900 hover:bg-slate-100/70'
              }`}
            >
              <t.icon className="w-4 h-4" /> {t.label}
            </button>
          ))}
        </nav>

        <div className="mt-auto pt-6 border-t border-slate-100 space-y-1">
          <div className="px-3 py-2 mb-2 rounded-xl bg-slate-50 border border-slate-200/70">
            <div className="flex items-center justify-between gap-1">
              <p className="text-xs font-bold text-slate-800 truncate">{profile.full_name || profile.email}</p>
              {session.isDemo && (
                <span className="shrink-0 text-[9px] font-bold uppercase tracking-wider bg-amber-100 text-amber-800 px-1.5 py-0.5 rounded">
                  Demo
                </span>
              )}
            </div>
            <p className="text-[11px] text-slate-500">
              {profile.daily_calorie_goal} kcal · {profile.track_type === 'gym' ? 'Gym' : 'Wellness'}
            </p>
          </div>
          <button
            onClick={openSettings}
            className="w-full flex items-center gap-3 px-4 py-2.5 rounded-xl text-sm font-semibold text-slate-600 hover:text-slate-900 hover:bg-slate-100 transition"
          >
            <Settings className="w-4 h-4" /> Settings
          </button>
          <button
            onClick={signOut}
            className="w-full flex items-center gap-3 px-4 py-2.5 rounded-xl text-sm font-semibold text-slate-600 hover:text-rose-600 hover:bg-rose-50 transition"
          >
            <LogOut className="w-4 h-4" /> Sign out
          </button>
        </div>
      </aside>

      {/* Mobile Top Bar */}
      <header className="lg:hidden sticky top-0 z-30 flex items-center justify-between px-5 py-3.5 bg-white/90 backdrop-blur border-b border-slate-200/80">
        <div className="flex items-center gap-2.5">
          <div className="w-8 h-8 rounded-lg bg-emerald-600 flex items-center justify-center">
            <HeartPulse className="w-4 h-4 text-white" strokeWidth={2.4} />
          </div>
          <span className="font-display font-bold tracking-tight text-slate-900">SaveYourLife</span>
        </div>
        <div className="flex gap-1">
          <button onClick={openSettings} className="p-2 text-slate-500 hover:text-slate-900 transition">
            <Settings className="w-5 h-5" />
          </button>
          <button onClick={signOut} className="p-2 text-slate-500 hover:text-rose-600 transition">
            <LogOut className="w-5 h-5" />
          </button>
        </div>
      </header>

      <main className="max-w-4xl mx-auto px-4 sm:px-6 py-6 lg:py-9">
        <AnimatePresence mode="wait">
          <motion.div
            key={tab}
            initial={{ opacity: 0, y: 10 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -10 }}
            transition={{ duration: 0.2 }}
          >
            {tab === 'home' && <Dashboard onNavigate={setTab} />}
            {tab === 'scan' && <Scanner onNavigate={setTab} />}
            {tab === 'label' && <LabelCheck onLogged={() => setTab('home')} />}
            {tab === 'progress' && <Progress />}
          </motion.div>
        </AnimatePresence>
      </main>

      {/* Mobile Bottom Nav */}
      <nav className="lg:hidden fixed bottom-0 inset-x-0 z-30 flex bg-white/95 backdrop-blur border-t border-slate-200 pb-safe">
        {TABS.map((t) => (
          <button
            key={t.id}
            onClick={() => setTab(t.id)}
            className={`flex-1 flex flex-col items-center gap-1 py-2.5 text-[11px] font-semibold transition ${
              tab === t.id ? 'text-emerald-600' : 'text-slate-500'
            }`}
          >
            <t.icon className="w-5 h-5" /> {t.label}
          </button>
        ))}
      </nav>

      {/* Settings Modal */}
      <AnimatePresence>
        {showSettings && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            className="fixed inset-0 z-50 bg-slate-900/40 backdrop-blur-sm flex items-end sm:items-center justify-center p-0 sm:p-6"
            onClick={() => setShowSettings(false)}
          >
            <motion.form
              initial={{ y: 50 }}
              animate={{ y: 0 }}
              exit={{ y: 50 }}
              transition={{ type: 'spring', bounce: 0.15 }}
              onClick={(e) => e.stopPropagation()}
              onSubmit={saveSettings}
              className="w-full sm:max-w-lg max-h-[90vh] overflow-y-auto bg-white border border-slate-200 rounded-t-3xl sm:rounded-3xl p-6 space-y-4 shadow-soft"
            >
              <div className="flex items-center justify-between">
                <h2 className="text-lg font-display font-bold text-slate-900">Settings</h2>
                <button type="button" onClick={() => setShowSettings(false)} className="text-slate-400 hover:text-slate-700">
                  <X className="w-5 h-5" />
                </button>
              </div>

              <div className="grid grid-cols-2 gap-3 text-sm">
                <label className="block">
                  <span className="text-xs font-semibold text-slate-600">Lifestyle Track</span>
                  <select
                    value={trackType}
                    onChange={(e) => setTrackType(e.target.value as TrackType)}
                    className="mt-1 w-full bg-slate-50 border border-slate-200 rounded-xl px-3 py-2.5"
                  >
                    <option value="gym">Gym / Training</option>
                    <option value="no_gym">Daily Wellness (No gym)</option>
                  </select>
                </label>
                <label className="block">
                  <span className="text-xs font-semibold text-slate-600">Goal</span>
                  <select
                    value={goal}
                    onChange={(e) => setGoal(e.target.value as Goal)}
                    className="mt-1 w-full bg-slate-50 border border-slate-200 rounded-xl px-3 py-2.5"
                  >
                    <option value="lose">Lose fat</option>
                    <option value="maintain">Maintain</option>
                    <option value="gain">Build muscle</option>
                  </select>
                </label>
                <label className="block">
                  <span className="text-xs font-semibold text-slate-600">Weight (kg)</span>
                  <input
                    type="number"
                    step="0.1"
                    value={weightKg}
                    onChange={(e) => setWeightKg(e.target.value)}
                    className="mt-1 w-full bg-slate-50 border border-slate-200 rounded-xl px-3 py-2.5"
                  />
                </label>
                <label className="block">
                  <span className="text-xs font-semibold text-slate-600">Height (cm)</span>
                  <input
                    type="number"
                    value={heightCm}
                    onChange={(e) => setHeightCm(e.target.value)}
                    className="mt-1 w-full bg-slate-50 border border-slate-200 rounded-xl px-3 py-2.5"
                  />
                </label>
                <label className="block">
                  <span className="text-xs font-semibold text-slate-600">Age</span>
                  <input
                    type="number"
                    value={age}
                    onChange={(e) => setAge(e.target.value)}
                    className="mt-1 w-full bg-slate-50 border border-slate-200 rounded-xl px-3 py-2.5"
                  />
                </label>
                <label className="block">
                  <span className="text-xs font-semibold text-slate-600">Sex</span>
                  <select
                    value={sex}
                    onChange={(e) => setSex(e.target.value as Sex)}
                    className="mt-1 w-full bg-slate-50 border border-slate-200 rounded-xl px-3 py-2.5"
                  >
                    <option value="male">Male</option>
                    <option value="female">Female</option>
                    <option value="other">Other</option>
                  </select>
                </label>
                <label className="col-span-2 block">
                  <span className="text-xs font-semibold text-slate-600">Activity Level (PAL)</span>
                  <select
                    value={activity}
                    onChange={(e) => setActivity(e.target.value as ActivityLevel)}
                    className="mt-1 w-full bg-slate-50 border border-slate-200 rounded-xl px-3 py-2.5"
                  >
                    <option value="sedentary">Sedentary (1.2×)</option>
                    <option value="light">Lightly active (1.375×)</option>
                    <option value="moderate">Moderate (1.55×)</option>
                    <option value="active">Very active (1.725×)</option>
                    <option value="athlete">Athlete (1.9×)</option>
                  </select>
                </label>
              </div>

              <div className="pt-3 border-t border-slate-100 space-y-2.5 text-xs">
                <p className="font-bold uppercase tracking-wider text-slate-500 flex items-center gap-1.5">
                  <ShieldCheck className="w-3.5 h-3.5 text-emerald-600" /> Verification &amp; Server Integrations
                </p>
                <div className="grid grid-cols-2 gap-2">
                  <div className="bg-slate-50 border border-slate-200/80 rounded-xl px-3 py-2">
                    <p className="text-[10px] text-slate-500 font-semibold uppercase">Account Status</p>
                    <p className="font-bold text-slate-800 mt-0.5">
                      {session.isDemo ? 'Portfolio Demo' : session.emailVerified ? 'Email Verified' : 'Unverified'}
                    </p>
                  </div>
                  <div className="bg-slate-50 border border-slate-200/80 rounded-xl px-3 py-2">
                    <p className="text-[10px] text-slate-500 font-semibold uppercase">Phone Verification</p>
                    <p className="font-bold text-amber-700 mt-0.5">Unavailable (No SMS)</p>
                  </div>
                  <div className="bg-slate-50 border border-slate-200/80 rounded-xl px-3 py-2">
                    <p className="text-[10px] text-slate-500 font-semibold uppercase">AI Coach</p>
                    <p className="font-bold text-slate-800 mt-0.5">
                      {serverStatus.groq ? 'Groq Server Proxy' : 'Smart Local Coach'}
                    </p>
                  </div>
                  <div className="bg-slate-50 border border-slate-200/80 rounded-xl px-3 py-2">
                    <p className="text-[10px] text-slate-500 font-semibold uppercase">USDA FoodData</p>
                    <p className="font-bold text-slate-800 mt-0.5">
                      {serverStatus.usda ? 'Server Proxy Active' : 'Disabled (OFF + Local Active)'}
                    </p>
                  </div>
                </div>
                <p className="text-[11px] text-slate-500 leading-relaxed">
                  Health, nutrition, weight, sleep, and activity logs are stored locally in browser{' '}
                  <code className="bg-slate-100 px-1 rounded">localStorage</code> (unencrypted). Never a medical service.
                </p>
              </div>

              {settingsError && (
                <p className="text-xs rounded-xl px-3 py-2 bg-rose-50 text-rose-700 border border-rose-200">
                  {settingsError}
                </p>
              )}

              <button
                type="submit"
                disabled={savingSettings}
                className="w-full flex items-center justify-center gap-2 bg-emerald-600 hover:bg-emerald-700 disabled:opacity-60 text-white font-bold py-3 rounded-xl transition text-sm"
              >
                <Check className="w-4 h-4" /> Save &amp; Recalculate Official Targets
              </button>

              <div className="pt-2 border-t border-slate-100 flex flex-wrap items-center justify-between gap-2">
                <button
                  type="button"
                  onClick={() => setShowPrivacy(true)}
                  className="inline-flex items-center gap-1.5 text-xs font-semibold text-slate-600 hover:text-emerald-700"
                >
                  <Info className="w-3.5 h-3.5" /> Privacy &amp; Portfolio Policy
                </button>
                {!confirmReset ? (
                  <button
                    type="button"
                    onClick={() => setConfirmReset(true)}
                    className="inline-flex items-center gap-1.5 text-xs font-semibold text-rose-600 hover:text-rose-700"
                  >
                    <Trash2 className="w-3.5 h-3.5" /> Reset / Delete Local Data
                  </button>
                ) : (
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => void handleResetLocalData()}
                      className="text-xs font-bold bg-rose-600 hover:bg-rose-700 text-white px-3 py-1.5 rounded-lg"
                    >
                      Confirm Delete
                    </button>
                    <button
                      type="button"
                      onClick={() => setConfirmReset(false)}
                      className="text-xs font-semibold text-slate-500 hover:text-slate-700 px-2 py-1.5"
                    >
                      Cancel
                    </button>
                  </div>
                )}
              </div>
            </motion.form>
          </motion.div>
        )}
      </AnimatePresence>

      <PrivacyModal open={showPrivacy} onClose={() => setShowPrivacy(false)} />
    </div>
  );
}
