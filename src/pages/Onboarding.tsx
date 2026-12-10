import { useMemo, useState } from 'react';
import { motion } from 'framer-motion';
import { Dumbbell, Salad, Loader2, ArrowRight, ArrowLeft, Calculator } from 'lucide-react';
import { computeTargets } from '@/lib/nutrition';
import { upsertProfile } from '@/lib/storage';
import { useAuth } from '@/lib/auth';
import type { ActivityLevel, Goal, Sex, TrackType } from '@/lib/types';

const ACTIVITY: { id: ActivityLevel; label: string; hint: string }[] = [
  { id: 'sedentary', label: 'Sedentary (1.2×)', hint: 'Desk job, minimal exercise' },
  { id: 'light', label: 'Lightly active (1.375×)', hint: 'Light walks 1–3 days/wk' },
  { id: 'moderate', label: 'Moderate (1.55×)', hint: 'Active 3–5 days/wk' },
  { id: 'active', label: 'Very active (1.725×)', hint: 'Hard training 6–7 days/wk' },
];

const GOALS: { id: Goal; label: string; hint: string }[] = [
  { id: 'lose', label: 'Lose fat steadily', hint: '500 kcal below TDEE (~0.45 kg/wk) + higher protein' },
  { id: 'maintain', label: 'Maintain & feel energized', hint: 'Match TDEE with balanced macros & fiber' },
  { id: 'gain', label: 'Build lean muscle', hint: '+300 kcal controlled surplus + 1.8 g/kg protein' },
];

export default function Onboarding({ onDone }: { onDone: () => void }) {
  const { session, refreshProfile } = useAuth();
  const [step, setStep] = useState(0);
  const [trackType, setTrackType] = useState<TrackType>('no_gym');
  const [goal, setGoal] = useState<Goal>('maintain');
  const [sex, setSex] = useState<Sex>('male');
  const [age, setAge] = useState('27');
  const [heightCm, setHeightCm] = useState('174');
  const [weightKg, setWeightKg] = useState('72');
  const [activityLevel, setActivityLevel] = useState<ActivityLevel>('moderate');
  const [fullName, setFullName] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const steps = ['Your path', 'Body metrics', 'Your goal'];
  const validMetrics =
    Number(age) >= 12 && Number(age) <= 100 && Number(heightCm) >= 100 && Number(weightKg) >= 30;
  const canNext = step !== 1 || validMetrics;

  const preview = useMemo(
    () =>
      computeTargets({
        sex,
        age: Number(age) || 27,
        heightCm: Number(heightCm) || 174,
        weightKg: Number(weightKg) || 72,
        activityLevel,
        goal,
        trackType,
      }),
    [sex, age, heightCm, weightKg, activityLevel, goal, trackType],
  );

  const finish = async () => {
    if (!session) return;
    setBusy(true);
    setError(null);
    try {
      const now = new Date().toISOString();
      upsertProfile({
        id: session.userId,
        email: session.email,
        phone: session.phone,
        full_name: fullName.trim() || null,
        track_type: trackType,
        goal,
        sex,
        age: Number(age),
        height_cm: Number(heightCm),
        weight_kg: Number(weightKg),
        activity_level: activityLevel,
        daily_calorie_goal: preview.calories,
        daily_step_goal: preview.steps,
        daily_water_goal_ml: preview.waterMl,
        created_at: now,
        updated_at: now,
      });
      await refreshProfile();
      onDone();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not save your profile.');
    } finally {
      setBusy(false);
    }
  };

  const optionBtn = (active: boolean) =>
    `w-full text-left rounded-2xl border p-4 transition-all ${
      active
        ? 'border-emerald-500 bg-emerald-50/70 ring-2 ring-emerald-500/20'
        : 'border-slate-200 bg-slate-50/50 hover:border-slate-300 hover:bg-white'
    }`;

  return (
    <div className="min-h-screen bg-slate-50 text-slate-900 flex items-center justify-center p-6">
      <motion.div initial={{ opacity: 0, y: 16 }} animate={{ opacity: 1, y: 0 }} className="w-full max-w-xl">
        <div className="flex gap-2 mb-6">
          {steps.map((s, i) => (
            <div key={s} className="flex-1">
              <div className={`h-1.5 rounded-full transition-colors ${i <= step ? 'bg-emerald-600' : 'bg-slate-200'}`} />
              <p className={`text-xs mt-2 ${i === step ? 'text-emerald-700 font-bold' : 'text-slate-500'}`}>{s}</p>
            </div>
          ))}
        </div>

        <div className="bg-white border border-slate-200/80 rounded-3xl p-6 sm:p-8 shadow-soft">
          {step === 0 && (
            <div className="space-y-4">
              <h1 className="text-2xl font-display font-bold text-slate-900">Which lifestyle describes you best?</h1>
              <p className="text-sm text-slate-500 -mt-2">
                We tailor your protein formula, post-meal suggestions, and coach tone around this.
              </p>
              <button type="button" onClick={() => setTrackType('gym')} className={optionBtn(trackType === 'gym')}>
                <div className="flex items-center gap-4">
                  <div className="w-12 h-12 rounded-xl bg-emerald-100 flex items-center justify-center shrink-0">
                    <Dumbbell className="w-6 h-6 text-emerald-700" />
                  </div>
                  <div>
                    <p className="font-bold text-slate-900">I train / go to the gym</p>
                    <p className="text-sm text-slate-500">Higher protein (1.8–2.0 g/kg), strength picks, recovery guidance.</p>
                  </div>
                </div>
              </button>
              <button type="button" onClick={() => setTrackType('no_gym')} className={optionBtn(trackType === 'no_gym')}>
                <div className="flex items-center gap-4">
                  <div className="w-12 h-12 rounded-xl bg-sky-100 flex items-center justify-center shrink-0">
                    <Salad className="w-6 h-6 text-sky-700" />
                  </div>
                  <div>
                    <p className="font-bold text-slate-900">Daily wellness (no gym)</p>
                    <p className="text-sm text-slate-500">Clean food grades, walking goals, simple everyday habits.</p>
                  </div>
                </div>
              </button>
              <label className="block pt-2">
                <span className="text-xs font-semibold text-slate-600">Display name (optional)</span>
                <input
                  value={fullName}
                  onChange={(e) => setFullName(e.target.value)}
                  placeholder="Alex"
                  className="mt-1.5 w-full bg-slate-50 border border-slate-200 rounded-xl px-4 py-3 text-sm text-slate-900 placeholder:text-slate-400 focus:outline-none focus:bg-white focus:border-emerald-500"
                />
              </label>
            </div>
          )}

          {step === 1 && (
            <div className="space-y-4">
              <h1 className="text-2xl font-display font-bold text-slate-900">Your body metrics</h1>
              <p className="text-sm text-slate-500 -mt-2">
                Used with the Mifflin-St Jeor, IOM, and EFSA equations to calculate your exact nutrient targets.
              </p>
              <div className="grid grid-cols-2 gap-3">
                <label className="block">
                  <span className="text-xs font-semibold text-slate-600">Age</span>
                  <input
                    type="number"
                    min="12"
                    max="100"
                    value={age}
                    onChange={(e) => setAge(e.target.value)}
                    className="mt-1.5 w-full bg-slate-50 border border-slate-200 rounded-xl px-4 py-3 text-sm text-slate-900 focus:outline-none focus:bg-white focus:border-emerald-500"
                  />
                </label>
                <label className="block">
                  <span className="text-xs font-semibold text-slate-600">Biological sex</span>
                  <select
                    value={sex}
                    onChange={(e) => setSex(e.target.value as Sex)}
                    className="mt-1.5 w-full bg-slate-50 border border-slate-200 rounded-xl px-4 py-3 text-sm text-slate-900 focus:outline-none focus:bg-white focus:border-emerald-500"
                  >
                    <option value="male">Male</option>
                    <option value="female">Female</option>
                    <option value="other">Other</option>
                  </select>
                </label>
                <label className="block">
                  <span className="text-xs font-semibold text-slate-600">Height (cm)</span>
                  <input
                    type="number"
                    min="100"
                    max="240"
                    value={heightCm}
                    onChange={(e) => setHeightCm(e.target.value)}
                    className="mt-1.5 w-full bg-slate-50 border border-slate-200 rounded-xl px-4 py-3 text-sm text-slate-900 focus:outline-none focus:bg-white focus:border-emerald-500"
                  />
                </label>
                <label className="block">
                  <span className="text-xs font-semibold text-slate-600">Weight (kg)</span>
                  <input
                    type="number"
                    min="30"
                    max="280"
                    step="0.1"
                    value={weightKg}
                    onChange={(e) => setWeightKg(e.target.value)}
                    className="mt-1.5 w-full bg-slate-50 border border-slate-200 rounded-xl px-4 py-3 text-sm text-slate-900 focus:outline-none focus:bg-white focus:border-emerald-500"
                  />
                </label>
              </div>
              <div>
                <span className="text-xs font-semibold text-slate-600">Daily activity level (PAL multiplier)</span>
                <div className="grid grid-cols-2 gap-2 mt-2">
                  {ACTIVITY.map((a) => (
                    <button
                      key={a.id}
                      type="button"
                      onClick={() => setActivityLevel(a.id)}
                      className={`${optionBtn(activityLevel === a.id)} !p-3`}
                    >
                      <p className="text-sm font-bold text-slate-900">{a.label}</p>
                      <p className="text-xs text-slate-500">{a.hint}</p>
                    </button>
                  ))}
                </div>
              </div>
            </div>
          )}

          {step === 2 && (
            <div className="space-y-4">
              <h1 className="text-2xl font-display font-bold text-slate-900">Your goal & official nutrient blueprint</h1>
              <p className="text-sm text-slate-500 -mt-2">Choose your goal — your daily targets update live below.</p>
              <div className="space-y-2.5">
                {GOALS.map((g) => (
                  <button key={g.id} type="button" onClick={() => setGoal(g.id)} className={optionBtn(goal === g.id)}>
                    <p className="font-bold text-slate-900">{g.label}</p>
                    <p className="text-xs text-slate-500 mt-0.5">{g.hint}</p>
                  </button>
                ))}
              </div>

              <div className="rounded-2xl bg-emerald-50/70 border border-emerald-200 p-4 space-y-2.5">
                <p className="text-xs font-bold uppercase tracking-wider text-emerald-800 flex items-center gap-1.5">
                  <Calculator className="w-3.5 h-3.5" /> Official Formula Preview
                </p>
                <p className="text-xs text-slate-600">{preview.formulaNote} · BMI {preview.bmi} ({preview.bmiCategory})</p>
                <div className="grid grid-cols-3 sm:grid-cols-6 gap-2 text-center pt-1">
                  {[
                    ['Calories', `${preview.calories}`],
                    ['Protein', `${preview.protein}g`],
                    ['Carbs', `${preview.carbs}g`],
                    ['Fat', `${preview.fat}g`],
                    ['Fiber', `${preview.fiber}g`],
                    ['Water', `${(preview.waterMl / 1000).toFixed(1)}L`],
                  ].map(([k, v]) => (
                    <div key={k} className="bg-white rounded-xl py-2 border border-emerald-100">
                      <p className="text-sm font-extrabold text-slate-900">{v}</p>
                      <p className="text-[10px] text-slate-500 uppercase">{k}</p>
                    </div>
                  ))}
                </div>
              </div>

              {error && <p className="text-sm text-rose-600">{error}</p>}
            </div>
          )}

          <div className="flex gap-3 mt-7">
            {step > 0 && (
              <button
                type="button"
                onClick={() => setStep(step - 1)}
                className="flex items-center gap-2 px-4 py-3 rounded-xl border border-slate-200 text-sm font-semibold text-slate-700 hover:bg-slate-50 transition"
              >
                <ArrowLeft className="w-4 h-4" /> Back
              </button>
            )}
            {step < 2 ? (
              <button
                type="button"
                onClick={() => canNext && setStep(step + 1)}
                disabled={!canNext}
                className="flex-1 flex items-center justify-center gap-2 bg-emerald-600 hover:bg-emerald-700 disabled:opacity-40 text-white font-bold py-3 rounded-xl transition"
              >
                Continue <ArrowRight className="w-4 h-4" />
              </button>
            ) : (
              <button
                type="button"
                onClick={finish}
                disabled={busy}
                className="flex-1 flex items-center justify-center gap-2 bg-emerald-600 hover:bg-emerald-700 disabled:opacity-60 text-white font-bold py-3 rounded-xl transition"
              >
                {busy && <Loader2 className="w-4 h-4 animate-spin" />}
                Start Tracking
              </button>
            )}
          </div>
        </div>
      </motion.div>
    </div>
  );
}
