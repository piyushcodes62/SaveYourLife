import { useEffect, useMemo, useState } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import {
  ArrowLeft, ArrowRight, Calculator, Check, Dumbbell, Salad, ShieldCheck, Sparkles,
} from 'lucide-react';
import { computeTargets } from '@/lib/nutrition';
import { upsertProfile } from '@/lib/storage';
import { syncProfileToServer, trackLifecycleEvent } from '@/lib/sync';
import { useAuth } from '@/lib/auth';
import type { ActivityLevel, DietaryPreference, Goal, Profile, Sex, TrackType } from '@/lib/types';
import { Alert, BrandMark, Button, Card } from '@/components/ui';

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

const DIETS: { id: DietaryPreference; label: string }[] = [
  { id: 'none', label: 'No restriction' },
  { id: 'vegetarian', label: 'Vegetarian' },
  { id: 'eggetarian', label: 'Eggetarian' },
  { id: 'vegan', label: 'Vegan' },
  { id: 'pescatarian', label: 'Pescatarian' },
  { id: 'gluten_free', label: 'Gluten-free' },
  { id: 'keto', label: 'Low-carb / Keto' },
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
  const [fullName, setFullName] = useState(session?.fullName || '');
  const [dietaryPref, setDietaryPref] = useState<DietaryPreference>('none');
  const [allergiesText, setAllergiesText] = useState('');
  const [aiConsent, setAiConsent] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    window.scrollTo(0, 0);
  }, [step]);

  const steps = ['Your path', 'Body metrics', 'Your goal'];
  const validMetrics =
    Number(age) >= 12 &&
    Number(age) <= 100 &&
    Number(heightCm) >= 100 &&
    Number(heightCm) <= 240 &&
    Number(weightKg) >= 30 &&
    Number(weightKg) <= 280;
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
  const ageNumber = Number(age) || 27;
  const isAdolescent = ageNumber < 18;

  const finish = async () => {
    if (!session) return;
    setBusy(true);
    setError(null);
    try {
      const now = new Date().toISOString();
      const allergies = allergiesText
        .split(',')
        .map((a) => a.trim())
        .filter(Boolean)
        .slice(0, 12);

      const profilePayload: Profile = {
        id: session.userId,
        email: session.email,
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
        dietary_preference: dietaryPref,
        allergies,
        ai_consent: aiConsent,
        reminders_enabled: false,
        reminder_time: '09:00',
        created_at: now,
        updated_at: now,
      };
      upsertProfile(profilePayload);
      await syncProfileToServer(profilePayload);
      trackLifecycleEvent('onboarding_completed', { trackType, goal });
      await refreshProfile();
      onDone();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not save your profile.');
    } finally {
      setBusy(false);
    }
  };

  const optionCls = (active: boolean) =>
    `w-full rounded-2xl border p-4 text-left transition-all ${
      active
        ? 'border-primary bg-primary-soft ring-2 ring-primary/20'
        : 'border-line bg-surface2/60 hover:border-line2 hover:bg-surface2'
    }`;

  return (
    <div className="relative min-h-screen overflow-hidden bg-canvas text-ink">
      <div className="hero-grid pointer-events-none absolute inset-0" aria-hidden="true" />
      <div className="relative mx-auto flex min-h-screen w-full max-w-2xl flex-col justify-center px-4 py-8 sm:px-6">
        {/* Brand bar */}
        <div className="mb-6 flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <BrandMark className="h-9 w-9 rounded-xl" iconClassName="h-4 w-4" />
            <span className="font-display text-lg font-extrabold tracking-tight text-ink">SaveYourLife</span>
          </div>
        </div>

        {/* Stepper */}
        <nav aria-label="Onboarding progress" className="mb-5">
          <ol className="flex gap-2">
            {steps.map((s, i) => {
              const done = i < step;
              const current = i === step;
              return (
                <li key={s} className="flex-1">
                  <div className="h-1.5 overflow-hidden rounded-full bg-surface3">
                    <div
                      className={`h-full rounded-full transition-all duration-300 ${
                        i <= step ? 'w-full bg-primary' : 'w-0'
                      }`}
                    />
                  </div>
                  <p
                    aria-current={current ? 'step' : undefined}
                    className={`mt-2 flex items-center gap-1 text-xs ${
                      current ? 'font-bold text-primary-text' : done ? 'font-semibold text-ink2' : 'text-muted'
                    }`}
                  >
                    {done && <Check className="h-3 w-3" aria-hidden="true" />}
                    <span className="hidden sm:inline">Step {i + 1} · </span>
                    {s}
                  </p>
                </li>
              );
            })}
          </ol>
        </nav>

        <motion.div initial={{ opacity: 0, y: 14 }} animate={{ opacity: 1, y: 0 }}>
          <Card className="overflow-hidden shadow-soft">
            <div className="p-5 sm:p-8">
              <AnimatePresence mode="wait">
                {step === 0 && (
                  <motion.div
                    key="step-0"
                    initial={{ opacity: 0, x: 12 }}
                    animate={{ opacity: 1, x: 0 }}
                    exit={{ opacity: 0, x: -12 }}
                    transition={{ duration: 0.18 }}
                    className="space-y-5"
                  >
                    <div>
                      <p className="text-[11px] font-bold uppercase tracking-[0.16em] text-primary-text">Welcome</p>
                      <h1 className="mt-1 font-display text-2xl font-extrabold tracking-tight text-ink">
                        Which lifestyle describes you best?
                      </h1>
                      <p className="mt-1.5 text-sm leading-relaxed text-muted">
                        We tailor your protein formula, post-meal suggestions, and coach tone around this.
                      </p>
                    </div>

                    <div className="space-y-3" role="group" aria-label="Lifestyle track">
                      <button
                        type="button"
                        aria-pressed={trackType === 'gym'}
                        onClick={() => setTrackType('gym')}
                        className={optionCls(trackType === 'gym')}
                      >
                        <div className="flex items-center gap-4">
                          <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-2xl bg-primary-soft text-primary-text">
                            <Dumbbell className="h-6 w-6" />
                          </div>
                          <div className="min-w-0 flex-1">
                            <p className="font-display text-sm font-bold text-ink">I train / go to the gym</p>
                            <p className="mt-0.5 text-xs leading-relaxed text-muted sm:text-sm">
                              Higher protein (1.8–2.0 g/kg), strength picks, recovery guidance.
                            </p>
                          </div>
                          {trackType === 'gym' && <Check className="h-4 w-4 shrink-0 text-primary" />}
                        </div>
                      </button>
                      <button
                        type="button"
                        aria-pressed={trackType === 'no_gym'}
                        onClick={() => setTrackType('no_gym')}
                        className={optionCls(trackType === 'no_gym')}
                      >
                        <div className="flex items-center gap-4">
                          <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-2xl bg-info-soft text-info-text">
                            <Salad className="h-6 w-6" />
                          </div>
                          <div className="min-w-0 flex-1">
                            <p className="font-display text-sm font-bold text-ink">Daily wellness (no gym)</p>
                            <p className="mt-0.5 text-xs leading-relaxed text-muted sm:text-sm">
                              Clean food grades, walking goals, simple everyday habits.
                            </p>
                          </div>
                          {trackType === 'no_gym' && <Check className="h-4 w-4 shrink-0 text-primary" />}
                        </div>
                      </button>
                    </div>

                    <div className="grid gap-3 sm:grid-cols-2">
                      <div>
                        <label htmlFor="onboarding-name" className="field-label">
                          Display name (optional)
                        </label>
                        <input
                          id="onboarding-name"
                          value={fullName}
                          onChange={(e) => setFullName(e.target.value)}
                          maxLength={80}
                          placeholder="Alex"
                          autoComplete="given-name"
                          className="field"
                        />
                      </div>
                      <div>
                        <label htmlFor="onboarding-diet" className="field-label">
                          Dietary preference
                        </label>
                        <select
                          id="onboarding-diet"
                          value={dietaryPref}
                          onChange={(e) => setDietaryPref(e.target.value as DietaryPreference)}
                          className="field field-select"
                        >
                          {DIETS.map((d) => (
                            <option key={d.id} value={d.id}>
                              {d.label}
                            </option>
                          ))}
                        </select>
                      </div>
                    </div>
                    <div>
                      <label htmlFor="onboarding-allergies" className="field-label">
                        Allergies or ingredients to avoid (comma-separated, optional)
                      </label>
                      <input
                        id="onboarding-allergies"
                        value={allergiesText}
                        onChange={(e) => setAllergiesText(e.target.value)}
                        maxLength={160}
                        placeholder="e.g. peanuts, dairy, gluten"
                        className="field"
                      />
                      <p className="field-hint">Used to personalize guidance and flag foods. Always verify labels directly.</p>
                    </div>
                  </motion.div>
                )}

                {step === 1 && (
                  <motion.div
                    key="step-1"
                    initial={{ opacity: 0, x: 12 }}
                    animate={{ opacity: 1, x: 0 }}
                    exit={{ opacity: 0, x: -12 }}
                    transition={{ duration: 0.18 }}
                    className="space-y-5"
                  >
                    <div>
                      <p className="text-[11px] font-bold uppercase tracking-[0.16em] text-primary-text">Step 2</p>
                      <h1 className="mt-1 font-display text-2xl font-extrabold tracking-tight text-ink">Your body metrics</h1>
                      <p className="mt-1.5 text-sm leading-relaxed text-muted">
                        Used with {isAdolescent ? 'the FAO/WHO/UNU (ages 12–17)' : 'the Mifflin-St Jeor'}, IOM, and EFSA equations to calculate your nutrient targets.
                      </p>
                    </div>

                    <div className="grid grid-cols-2 gap-3">
                      <div>
                        <label htmlFor="onboarding-age" className="field-label">
                          Age (12–100)
                        </label>
                        <input
                          id="onboarding-age"
                          type="number"
                          min="12"
                          max="100"
                          value={age}
                          onChange={(e) => setAge(e.target.value)}
                          aria-invalid={!age || Number(age) < 12 || Number(age) > 100}
                          className="field"
                        />
                      </div>
                      <div>
                        <label htmlFor="onboarding-sex" className="field-label">
                          Biological sex
                        </label>
                        <select
                          id="onboarding-sex"
                          value={sex}
                          onChange={(e) => setSex(e.target.value as Sex)}
                          className="field field-select"
                        >
                          <option value="male">Male</option>
                          <option value="female">Female</option>
                          <option value="other">Other</option>
                        </select>
                      </div>
                      <div>
                        <label htmlFor="onboarding-height" className="field-label">
                          Height (cm, 100–240)
                        </label>
                        <input
                          id="onboarding-height"
                          type="number"
                          min="100"
                          max="240"
                          value={heightCm}
                          onChange={(e) => setHeightCm(e.target.value)}
                          aria-invalid={!heightCm || Number(heightCm) < 100 || Number(heightCm) > 240}
                          className="field"
                        />
                      </div>
                      <div>
                        <label htmlFor="onboarding-weight" className="field-label">
                          Weight (kg, 30–280)
                        </label>
                        <input
                          id="onboarding-weight"
                          type="number"
                          min="30"
                          max="280"
                          step="0.1"
                          value={weightKg}
                          onChange={(e) => setWeightKg(e.target.value)}
                          aria-invalid={!weightKg || Number(weightKg) < 30 || Number(weightKg) > 280}
                          className="field"
                        />
                      </div>
                    </div>
                    {!validMetrics && (
                      <Alert tone="warning">
                        Enter age 12–100, height 100–240 cm, and weight 30–280 kg to continue.
                      </Alert>
                    )}

                    <div>
                      <p className="field-label">Daily activity level (PAL multiplier)</p>
                      <div className="mt-1 grid gap-2 sm:grid-cols-2" role="group" aria-label="Daily activity level">
                        {ACTIVITY.map((a) => (
                          <button
                            key={a.id}
                            type="button"
                            aria-pressed={activityLevel === a.id}
                            onClick={() => setActivityLevel(a.id)}
                            className={`${optionCls(activityLevel === a.id)} !p-3`}
                          >
                            <span className="block text-sm font-bold text-ink">{a.label}</span>
                            <span className="mt-0.5 block text-xs text-muted">{a.hint}</span>
                          </button>
                        ))}
                      </div>
                    </div>
                  </motion.div>
                )}

                {step === 2 && (
                  <motion.div
                    key="step-2"
                    initial={{ opacity: 0, x: 12 }}
                    animate={{ opacity: 1, x: 0 }}
                    exit={{ opacity: 0, x: -12 }}
                    transition={{ duration: 0.18 }}
                    className="space-y-5"
                  >
                    <div>
                      <p className="text-[11px] font-bold uppercase tracking-[0.16em] text-primary-text">Final step</p>
                      <h1 className="mt-1 font-display text-2xl font-extrabold tracking-tight text-ink">
                        Your goal &amp; nutrient blueprint
                      </h1>
                      <p className="mt-1.5 text-sm leading-relaxed text-muted">
                        Choose your goal — your daily targets update live below.
                      </p>
                    </div>

                    <div className="space-y-2.5" role="group" aria-label="Primary goal">
                      {GOALS.map((g) => (
                        <button
                          key={g.id}
                          type="button"
                          aria-pressed={goal === g.id}
                          onClick={() => setGoal(g.id)}
                          className={optionCls(goal === g.id)}
                        >
                          <div className="flex items-start justify-between gap-3">
                            <div>
                              <p className="font-display text-sm font-bold text-ink">{g.label}</p>
                              <p className="mt-0.5 text-xs text-muted">
                                {g.id === 'lose' && isAdolescent
                                  ? 'Up to 250 kcal below TDEE (growth-safe) + higher protein'
                                  : g.hint}
                              </p>
                            </div>
                            {goal === g.id && <Check className="mt-0.5 h-4 w-4 shrink-0 text-primary" />}
                          </div>
                        </button>
                      ))}
                    </div>

                    <div className="space-y-3 rounded-2xl border border-primary-soft2 bg-primary-soft/70 p-4">
                      <p className="flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-[0.14em] text-primary-text">
                        <Calculator className="h-3.5 w-3.5" /> Formula preview
                      </p>
                      <p className="text-xs leading-relaxed text-ink2">
                        {preview.formulaNote} · BMI {preview.bmi} ({preview.bmiCategory})
                      </p>
                      <div className="grid grid-cols-3 gap-2 text-center sm:grid-cols-6">
                        {[
                          ['Calories', `${preview.calories}`],
                          ['Protein', `${preview.protein}g`],
                          ['Carbs', `${preview.carbs}g`],
                          ['Fat', `${preview.fat}g`],
                          ['Fiber', `${preview.fiber}g`],
                          ['Water', `${(preview.waterMl / 1000).toFixed(1)}L`],
                        ].map(([k, v]) => (
                          <div key={k} className="rounded-xl border border-line bg-surface px-1.5 py-2">
                            <p className="font-display text-sm font-extrabold tabular-nums text-ink">{v}</p>
                            <p className="mt-0.5 text-[11px] font-semibold uppercase tracking-wide text-muted">{k}</p>
                          </div>
                        ))}
                      </div>
                    </div>

                    <label className="flex cursor-pointer items-start gap-3 rounded-2xl border border-line bg-surface2 p-3.5 text-xs leading-relaxed text-ink2">
                      <input
                        type="checkbox"
                        checked={aiConsent}
                        onChange={(e) => setAiConsent(e.target.checked)}
                        className="mt-0.5 h-4 w-4 shrink-0 rounded border-line2 accent-[rgb(var(--c-primary))]"
                      />
                      <span>
                        Allow the AI Wellness Coach to use my daily targets, meal logs, and dietary restrictions for
                        personalized informational suggestions (you can change this anytime in Settings).
                      </span>
                    </label>

                    {error && <Alert tone="danger">{error}</Alert>}
                  </motion.div>
                )}
              </AnimatePresence>
            </div>

            {/* Footer actions */}
            <div className="flex flex-col-reverse gap-2.5 border-t border-line bg-surface2/60 px-5 py-4 sm:flex-row sm:items-center sm:justify-between sm:px-8">
              <div>
                {step > 0 ? (
                  <Button
                    type="button"
                    variant="ghost"
                    onClick={() => setStep(step - 1)}
                    leftIcon={<ArrowLeft className="h-4 w-4" />}
                  >
                    Back
                  </Button>
                ) : (
                  <span className="inline-flex items-center gap-1.5 text-xs text-muted">
                    <ShieldCheck className="h-3.5 w-3.5 text-primary-text" /> Stored privately in your workspace
                  </span>
                )}
              </div>
              {step < 2 ? (
                <Button
                  type="button"
                  onClick={() => canNext && setStep(step + 1)}
                  disabled={!canNext}
                  rightIcon={<ArrowRight className="h-4 w-4" />}
                  className="sm:min-w-[150px]"
                >
                  Continue
                </Button>
              ) : (
                <Button
                  type="button"
                  onClick={() => void finish()}
                  loading={busy}
                  rightIcon={!busy ? <Sparkles className="h-4 w-4" /> : undefined}
                  className="sm:min-w-[180px]"
                >
                  {busy ? 'Saving…' : 'Start Tracking'}
                </Button>
              )}
            </div>
          </Card>
        </motion.div>

        <p className="mt-5 text-center text-[11px] leading-relaxed text-faint">
          Target estimates are informational only and not medical advice. You can adjust everything later in Settings.
        </p>
      </div>
    </div>
  );
}
