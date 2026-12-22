import { useEffect, useState } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import { format, subDays } from 'date-fns';
import {
  Barcode, Calculator, CalendarDays, Check, ChevronDown, ChevronUp, Droplets, Dumbbell,
  Flame, Footprints, Info, Lock, Minus, Moon, Pencil, Plus, Sparkles, Trash2,
  TrendingDown, TrendingUp, Utensils, Weight,
} from 'lucide-react';
import { useAuth } from '@/lib/auth';
import { calorieDeficit, calorieSurplus, computeTargets, computeTargetsFromProfile } from '@/lib/nutrition';
import {
  addWorkoutToDate, deleteMeal, getDailyLogForDate, getDailyLogs, getMeals,
  updateMeal, upsertDailyLog, upsertProfile,
} from '@/lib/storage';
import { syncAddMealToServer, syncDailyLogToServer, syncDeleteMealToServer, syncProfileToServer } from '@/lib/sync';
import { GRADE_COLORS } from '@/lib/food';
import type { DailyLog, FoodProduct, Meal, SafetyGrade } from '@/lib/types';
import CoachCard from '@/components/CoachCard';
import ProductInstructionCards from '@/components/ProductInstructionCards';
import HealthyKeyPoints from '@/components/HealthyKeyPoints';
import { Alert, Badge, Button, Card, EmptyState, Modal, PageHeader } from '@/components/ui';

interface MealPlanSlot {
  slot: string;
  targetKcal: number;
  suggestion: string;
}

export default function Dashboard({
  onNavigate,
  onOpenPricing,
}: {
  onNavigate: (tab: string) => void;
  onOpenPricing?: () => void;
}) {
  const { userId, profile, entitlements, refreshProfile } = useAuth();
  const today = format(new Date(), 'yyyy-MM-dd');

  const [meals, setMeals] = useState<Meal[]>([]);
  const [log, setLog] = useState<DailyLog | null>(null);
  const [recentLogs, setRecentLogs] = useState<DailyLog[]>([]);
  const [streakDays, setStreakDays] = useState(0);
  const [weeklyAvgKcal, setWeeklyAvgKcal] = useState<number | null>(null);
  const [showBlueprint, setShowBlueprint] = useState(false);
  const [mealPlan, setMealPlan] = useState<{ meals: MealPlanSlot[]; disclaimer?: string } | null>(null);

  const [weightInput, setWeightInput] = useState('');
  const [stepsInput, setStepsInput] = useState('');
  const [sleepInput, setSleepInput] = useState('');
  const [workoutName, setWorkoutName] = useState('');
  const [workoutMin, setWorkoutMin] = useState('30');

  // Inspect / Edit meal modal
  const [inspectMeal, setInspectMeal] = useState<Meal | null>(null);
  const [editCalories, setEditCalories] = useState('');

  const reload = () => {
    if (!userId) return;
    const allUserMeals = getMeals(userId);
    const allMeals = allUserMeals.filter((m) => format(new Date(m.logged_at), 'yyyy-MM-dd') === today);
    setMeals(allMeals);
    setLog(getDailyLogForDate(userId, today));
    const logs30 = getDailyLogs(userId, format(subDays(new Date(), 29), 'yyyy-MM-dd'));
    const logs7 = logs30.filter((l) => l.log_date >= format(subDays(new Date(), 6), 'yyyy-MM-dd'));
    setRecentLogs(logs7);

    // Compute habit streak & 7-day average intake
    const activeDates = new Set<string>();
    for (const m of allUserMeals) activeDates.add(format(new Date(m.logged_at), 'yyyy-MM-dd'));
    for (const l of logs30) {
      if (l.steps > 0 || l.water_ml > 0 || l.weight_kg != null || l.sleep_hours != null) {
        activeDates.add(l.log_date);
      }
    }
    let streak = 0;
    for (let i = 0; i < 30; i++) {
      const d = format(subDays(new Date(), i), 'yyyy-MM-dd');
      if (activeDates.has(d)) streak += 1;
      else if (i > 0) break;
    }
    setStreakDays(streak);

    const last7Meals = allUserMeals.filter((m) => format(new Date(m.logged_at), 'yyyy-MM-dd') >= format(subDays(new Date(), 6), 'yyyy-MM-dd'));
    const byDay = new Map<string, number>();
    for (const m of last7Meals) {
      const d = format(new Date(m.logged_at), 'yyyy-MM-dd');
      byDay.set(d, (byDay.get(d) ?? 0) + Number(m.calories || 0));
    }
    if (byDay.size > 0) {
      const sum = Array.from(byDay.values()).reduce((a, b) => a + b, 0);
      setWeeklyAvgKcal(Math.round(sum / byDay.size));
    } else {
      setWeeklyAvgKcal(null);
    }
  };

  useEffect(() => {
    reload();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [userId]);

  useEffect(() => {
    if (!entitlements.limits.mealPlanner) {
      setMealPlan(null);
      return;
    }
    void fetch('/api/data?resource=meal-plan', { credentials: 'same-origin' })
      .then((r) => (r.ok ? r.json() : null))
      .then((data: { meals?: MealPlanSlot[]; disclaimer?: string } | null) => {
        if (data?.meals) setMealPlan({ meals: data.meals, disclaimer: data.disclaimer });
      })
      .catch(() => {});
  }, [entitlements.limits.mealPlanner]);

  const targets = computeTargetsFromProfile(profile);
  const deficitKcal = calorieDeficit(targets);
  const surplusKcal = calorieSurplus(targets);
  const eaten = meals.reduce((s, m) => s + Number(m.calories), 0);
  const protein = meals.reduce((s, m) => s + Number(m.protein_g), 0);
  const carbs = meals.reduce((s, m) => s + Number(m.carbs_g), 0);
  const fat = meals.reduce((s, m) => s + Number(m.fat_g), 0);
  const fiber = meals.reduce((s, m) => s + Number(m.fiber_g || 0), 0);
  const sugar = meals.reduce((s, m) => s + Number(m.sugar_g || 0), 0);
  const sodium = meals.reduce((s, m) => s + Number(m.sodium_mg || 0), 0);

  const steps = log?.steps ?? 0;
  const waterMl = log?.water_ml ?? 0;
  const over = eaten > targets.calories;

  const saveLog = (patch: Partial<DailyLog>) => {
    if (!userId) return;
    const next = upsertDailyLog(userId, today, patch);
    setLog(next);
    setRecentLogs(getDailyLogs(userId, format(subDays(new Date(), 6), 'yyyy-MM-dd')));
    void syncDailyLogToServer(next);
  };

  const weighIn = async () => {
    const w = parseFloat(weightInput);
    if (!Number.isFinite(w) || w < 20 || w > 350 || !profile) return;
    saveLog({ weight_kg: w });
    const nextTargets = computeTargets({
      sex: profile.sex ?? 'other',
      age: profile.age ?? 28,
      heightCm: profile.height_cm ?? 172,
      weightKg: w,
      activityLevel: profile.activity_level ?? 'moderate',
      goal: profile.goal,
      trackType: profile.track_type,
    });
    const updatedProfile = upsertProfile({
      ...profile,
      weight_kg: w,
      daily_calorie_goal: nextTargets.calories,
      daily_step_goal: nextTargets.steps,
      daily_water_goal_ml: nextTargets.waterMl,
      updated_at: new Date().toISOString(),
    });
    await syncProfileToServer(updatedProfile);
    await refreshProfile();
    setWeightInput('');
  };

  const addSteps = () => {
    const s = parseInt(stepsInput, 10);
    if (!Number.isFinite(s) || s <= 0 || s > 100000) return;
    saveLog({ steps: Math.min(200000, steps + s) });
    setStepsInput('');
  };

  const addWater = (ml: number) => {
    saveLog({ water_ml: Math.max(0, waterMl + ml) });
  };

  const saveSleep = () => {
    const hrs = parseFloat(sleepInput);
    if (!Number.isFinite(hrs) || hrs <= 0 || hrs > 24) return;
    saveLog({ sleep_hours: Math.round(hrs * 10) / 10 });
    setSleepInput('');
  };

  const logWorkout = () => {
    if (!userId) return;
    const mins = Math.max(1, Math.min(600, parseInt(workoutMin, 10) || 25));
    const label = (workoutName.trim() || (profile?.track_type === 'gym' ? 'Strength Training' : 'Brisk Walk')).slice(0, 100);
    const weight = profile?.weight_kg ?? 70;
    const burn = Math.round(mins * (weight * 0.085));
    const next = addWorkoutToDate(userId, today, {
      name: label,
      duration_min: mins,
      calories_burned: burn,
      type: profile?.track_type === 'gym' ? 'strength' : 'walk',
    });
    setLog(next);
    void syncDailyLogToServer(next);
    setWorkoutName('');
  };

  const handleDeleteMeal = (id: string) => {
    if (!userId) return;
    deleteMeal(userId, id);
    void syncDeleteMealToServer(id, userId);
    if (inspectMeal?.id === id) setInspectMeal(null);
    reload();
  };

  const handleSaveMealCalories = () => {
    if (!userId || !inspectMeal) return;
    const nextCal = parseFloat(editCalories);
    if (!Number.isFinite(nextCal) || nextCal < 0 || nextCal > 20000) return;
    const factor = inspectMeal.calories > 0 ? nextCal / inspectMeal.calories : 1;
    const updated = updateMeal(userId, inspectMeal.id, {
      calories: Math.round(nextCal),
      protein_g: Math.round(inspectMeal.protein_g * factor * 10) / 10,
      carbs_g: Math.round(inspectMeal.carbs_g * factor * 10) / 10,
      fat_g: Math.round(inspectMeal.fat_g * factor * 10) / 10,
      fiber_g: Math.round((inspectMeal.fiber_g || 0) * factor * 10) / 10,
      sugar_g: Math.round((inspectMeal.sugar_g || 0) * factor * 10) / 10,
      sodium_mg: Math.round((inspectMeal.sodium_mg || 0) * factor),
    });
    if (updated) {
      setInspectMeal(updated);
      void syncAddMealToServer(updated);
    }
    setEditCalories('');
    reload();
  };

  const GoalIcon = profile?.goal === 'lose' ? TrendingDown : profile?.goal === 'gain' ? TrendingUp : Flame;
  const firstName = profile?.full_name?.trim().split(/\s+/)[0] || '';
  const stepsPct = Math.min(100, (steps / Math.max(1, targets.steps)) * 100);
  const waterPct = Math.min(100, (waterMl / Math.max(1, targets.waterMl)) * 100);

  const mealToProduct = (m: Meal): FoodProduct => ({
    name: m.name,
    brand: m.brand,
    barcode: m.barcode || `meal-${m.id}`,
    servingG: m.serving_g || 100,
    servingLabel: `${m.serving_g || 100}g`,
    source: 'Local Verified',
    perServing: {
      calories: m.calories,
      protein: m.protein_g,
      carbs: m.carbs_g,
      fat: m.fat_g,
      fiber: m.fiber_g || 0,
      sugar: m.sugar_g || 0,
      sodium: m.sodium_mg || 0,
    },
    nutriScore: m.nutri_score,
    additives: m.additives ?? [],
    safetyGrade: ((m.safety_grade as SafetyGrade) || 'C'),
    safetyNotes: m.safety_notes ?? ['Logged meal'],
  });

  return (
    <div className="space-y-6">
      <PageHeader
        eyebrow={format(new Date(), 'EEEE, d MMMM')}
        icon={CalendarDays}
        title={
          <>
            {firstName ? `Hi ${firstName}, ` : ''}
            {profile?.track_type === 'gym' ? "let's fuel your training" : "let's build clean habits"}
          </>
        }
        description={
          <span className="inline-flex items-center gap-1.5">
            <GoalIcon className="h-4 w-4 shrink-0 text-primary-text" />
            {profile?.goal === 'lose'
              ? deficitKcal > 0
                ? `Fat loss target: ${targets.calories} kcal (TDEE − ${deficitKcal} kcal)`
                : `Calorie target: ${targets.calories} kcal (safety floor for your age)`
              : profile?.goal === 'gain'
                ? surplusKcal > 0
                  ? `Lean gain target: ${targets.calories} kcal (TDEE + ${surplusKcal} kcal)`
                  : `Calorie target: ${targets.calories} kcal (safety floor for your age)`
                : `Maintenance target: ${targets.calories} kcal`}
          </span>
        }
        actions={
          <Button
            type="button"
            variant="secondary"
            size="sm"
            onClick={() => setShowBlueprint((v) => !v)}
            aria-expanded={showBlueprint}
            aria-controls="body-blueprint-panel"
            leftIcon={<Calculator className="h-3.5 w-3.5 text-primary-text" />}
            rightIcon={showBlueprint ? <ChevronUp className="h-3.5 w-3.5" /> : <ChevronDown className="h-3.5 w-3.5" />}
          >
            BMI {targets.bmi} · BMR {targets.bmr} · TDEE {targets.tdee}
          </Button>
        }
      />

      {/* Retention Summary Strip */}
      <div className="grid gap-3 min-[440px]:grid-cols-3">
        <Card className="p-4">
          <div className="flex items-center justify-between gap-2">
            <p className="text-[11px] font-bold uppercase tracking-[0.12em] text-muted">Habit Streak</p>
            <span className="flex h-7 w-7 items-center justify-center rounded-lg bg-warn-soft text-warn-text">
              <Flame className="h-3.5 w-3.5" />
            </span>
          </div>
          <p className="mt-1.5 font-display text-xl font-extrabold tracking-tight text-ink">
            {streakDays} day{streakDays === 1 ? '' : 's'}
          </p>
          <p className="mt-0.5 text-xs text-muted">Consecutive logs</p>
        </Card>
        <Card className="p-4">
          <div className="flex items-center justify-between gap-2">
            <p className="text-[11px] font-bold uppercase tracking-[0.12em] text-muted">7-Day Avg Intake</p>
            <span className="flex h-7 w-7 items-center justify-center rounded-lg bg-info-soft text-info-text">
              <TrendingUp className="h-3.5 w-3.5" />
            </span>
          </div>
          <p className="mt-1.5 font-display text-xl font-extrabold tracking-tight text-ink">
            {weeklyAvgKcal != null ? `${weeklyAvgKcal}` : '—'}
            {weeklyAvgKcal != null && <span className="ml-1 text-xs font-semibold text-muted">kcal</span>}
          </p>
          <p className="mt-0.5 text-xs text-muted">Target {targets.calories} kcal</p>
        </Card>
        <Card className="p-4">
          <div className="flex items-center justify-between gap-2">
            <p className="text-[11px] font-bold uppercase tracking-[0.12em] text-muted">Current Plan</p>
            <span className="flex h-7 w-7 items-center justify-center rounded-lg bg-primary-soft text-primary-text">
              <Sparkles className="h-3.5 w-3.5" />
            </span>
          </div>
          <div className="mt-1.5 flex flex-wrap items-center justify-between gap-1.5">
            <p className="font-display text-xl font-extrabold capitalize tracking-tight text-primary-text">
              {entitlements.plan}
            </p>
            {entitlements.plan === 'free' && onOpenPricing && (
              <button
                type="button"
                onClick={onOpenPricing}
                className="rounded-lg border border-primary-soft2 bg-primary-soft px-2 py-1 text-[11px] font-bold text-primary-text transition-colors hover:bg-primary-soft2"
              >
                Upgrade
              </button>
            )}
          </div>
          <p className="mt-0.5 text-xs text-muted">{entitlements.limits.aiCoachDailyLimit} AI chats/day</p>
        </Card>
      </div>

      {/* Expandable Body Formula Blueprint Card */}
      <AnimatePresence initial={false}>
        {showBlueprint && (
          <motion.div
            id="body-blueprint-panel"
            initial={{ opacity: 0, height: 0 }}
            animate={{ opacity: 1, height: 'auto' }}
            exit={{ opacity: 0, height: 0 }}
            className="overflow-hidden"
          >
            <Card className="space-y-4 border-primary-soft2 p-5 sm:p-6">
              <div className="flex flex-col gap-2 sm:flex-row sm:items-start sm:justify-between">
                <div>
                  <h2 className="font-display text-base font-extrabold text-ink">Your Body &amp; Nutrient Blueprint</h2>
                  <p className="mt-0.5 text-xs leading-relaxed text-muted">{targets.formulaNote}</p>
                </div>
                <Badge tone="brand" className="self-start">
                  {targets.bmiCategory} · healthy {targets.healthyWeightRangeKg[0]}–{targets.healthyWeightRangeKg[1]} kg
                </Badge>
              </div>
              <dl className="grid grid-cols-2 gap-2 text-center sm:grid-cols-4 lg:grid-cols-7">
                {[
                  ['Protein', `${targets.protein}g`, `${targets.proteinPerKg} g/kg`],
                  ['Carbs', `${targets.carbs}g`, 'AMDR balance'],
                  ['Fat', `${targets.fat}g`, '25–28% kcal'],
                  ['Fiber (IOM)', `${targets.fiber}g`, '14g / 1,000 kcal'],
                  ['Sugar Cap', `<${targets.sugarLimit}g`, 'WHO <10% kcal'],
                  ['Sodium Cap', `<${targets.sodiumLimit}mg`, `AHA · ideal ~${targets.sodiumOptimal}mg`],
                  ['Water (EFSA)', `${(targets.waterMl / 1000).toFixed(1)}L`, '35 ml/kg'],
                ].map(([label, val, sub]) => (
                  <div key={label} className="rounded-xl border border-line bg-surface2 p-2.5">
                    <dt className="text-[11px] font-bold uppercase tracking-wide text-muted">{label}</dt>
                    <dd className="mt-1 font-display text-sm font-extrabold tabular-nums text-ink">{val}</dd>
                    <dd className="mt-0.5 text-[11px] text-faint">{sub}</dd>
                  </div>
                ))}
              </dl>
            </Card>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Calorie Ring + Macros + Steps */}
      <div className="grid gap-4 lg:grid-cols-3">
        <Card className="p-5 sm:p-6 lg:col-span-2">
          <div className="mb-5 flex items-center justify-between gap-2">
            <div className="flex items-center gap-2.5">
              <span className="flex h-9 w-9 items-center justify-center rounded-xl border border-warn-line bg-warn-soft text-warn-text">
                <Flame className="h-4 w-4" />
              </span>
              <h2 className="font-display text-base font-extrabold text-ink">Today&apos;s Nutrition</h2>
            </div>
            <Button
              type="button"
              variant="brandSoft"
              size="sm"
              onClick={() => onNavigate('scan')}
              leftIcon={<Barcode className="h-3.5 w-3.5" />}
            >
              Add food
            </Button>
          </div>

          <div className="flex flex-col items-center gap-6 sm:flex-row">
            <CalorieRing eaten={eaten} goal={targets.calories} />
            <div className="w-full flex-1 space-y-3">
              <MacroBar label="Protein" value={protein} goal={targets.protein} unit="g" color="bg-protein" />
              <MacroBar label="Carbs" value={carbs} goal={targets.carbs} unit="g" color="bg-carbs" />
              <MacroBar label="Fat" value={fat} goal={targets.fat} unit="g" color="bg-fat" />
              <div className="grid grid-cols-3 gap-2 pt-1">
                <MiniNutrient label="Fiber" value={`${Math.round(fiber)} / ${targets.fiber}g`} warn={false} />
                <MiniNutrient label="Sugar" value={`${Math.round(sugar)} / ${targets.sugarLimit}g`} warn={sugar > targets.sugarLimit} />
                <MiniNutrient label="Sodium" value={`${Math.round(sodium)} / ${targets.sodiumLimit}mg`} warn={sodium > targets.sodiumLimit} />
              </div>
            </div>
          </div>

          {over && (
            <Alert tone="warning" className="mt-4">
              {Math.round(eaten - targets.calories)} kcal above today&apos;s goal — a relaxed 20 min walk and normal
              meals tomorrow keep your weekly trend smooth.
            </Alert>
          )}
        </Card>

        {/* Daily Steps */}
        <Card className="flex flex-col p-5 sm:p-6">
          <div className="flex items-center gap-2.5">
            <span className="flex h-9 w-9 items-center justify-center rounded-xl border border-primary-soft2 bg-primary-soft text-primary-text">
              <Footprints className="h-4 w-4" />
            </span>
            <h2 className="font-display text-base font-extrabold text-ink">Daily Steps</h2>
          </div>
          <p className="mt-4 font-display text-4xl font-extrabold tabular-nums tracking-tight text-ink">
            {steps.toLocaleString()}
          </p>
          <p className="mt-1 text-xs text-muted">Goal: {targets.steps.toLocaleString()} steps</p>
          <div
            className="mt-3 h-2.5 overflow-hidden rounded-full bg-surface3"
            role="progressbar"
            aria-label="Daily steps progress"
            aria-valuemin={0}
            aria-valuemax={targets.steps}
            aria-valuenow={Math.min(steps, targets.steps)}
          >
            <motion.div
              className="h-full rounded-full bg-primary"
              initial={{ width: 0 }}
              animate={{ width: `${stepsPct}%` }}
              transition={{ duration: 0.7 }}
            />
          </div>
          <form
            onSubmit={(e) => {
              e.preventDefault();
              addSteps();
            }}
            className="mt-auto flex gap-2 pt-5"
          >
            <label htmlFor="steps-input" className="sr-only">
              Add steps
            </label>
            <input
              id="steps-input"
              value={stepsInput}
              onChange={(e) => setStepsInput(e.target.value)}
              type="number"
              min="1"
              inputMode="numeric"
              placeholder="Add steps"
              className="field min-w-0 flex-1"
            />
            <Button
              type="submit"
              variant="primary"
              size="md"
              aria-label="Add steps to today's total"
              className="shrink-0 px-3.5"
              leftIcon={<Plus className="h-4 w-4" />}
            >
              Add
            </Button>
          </form>
          {steps < targets.steps ? (
            <p className="mt-3 text-xs leading-relaxed text-muted">
              ~{Math.ceil((targets.steps - steps) / 120)} min walk ({(targets.steps - steps).toLocaleString()} steps left)
            </p>
          ) : (
            <p className="mt-3 inline-flex items-center gap-1.5 text-xs font-semibold text-primary-text">
              <Check className="h-3.5 w-3.5" /> Daily step target completed!
            </p>
          )}
        </Card>
      </div>

      {/* Quick Trackers: Weigh-in, Hydration, Sleep & Workout */}
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
        {/* Weigh-in */}
        <Card className="p-5">
          <div className="flex items-center gap-2.5">
            <span className="flex h-9 w-9 items-center justify-center rounded-xl border border-info-line bg-info-soft text-info-text">
              <Weight className="h-4 w-4" />
            </span>
            <h2 className="font-display text-base font-extrabold text-ink">Weigh-in</h2>
          </div>
          <p className="mt-3 text-xs leading-relaxed text-muted">
            Current: <strong className="font-semibold text-ink">{log?.weight_kg ?? profile?.weight_kg ?? '—'} kg</strong>{' '}
            — updates your daily formulas automatically.
          </p>
          <form
            onSubmit={(e) => {
              e.preventDefault();
              void weighIn();
            }}
            className="mt-4 flex gap-2"
          >
            <label htmlFor="weight-input" className="sr-only">
              New weight in kilograms
            </label>
            <input
              id="weight-input"
              value={weightInput}
              onChange={(e) => setWeightInput(e.target.value)}
              type="number"
              min="20"
              max="350"
              step="0.1"
              placeholder="Weight (kg)"
              className="field min-w-0 flex-1"
            />
            <Button
              type="submit"
              variant="secondary"
              size="md"
              aria-label="Save weigh-in"
              className="shrink-0 px-3.5"
              leftIcon={<Check className="h-4 w-4" />}
            >
              Log
            </Button>
          </form>
        </Card>

        {/* Hydration */}
        <Card className="p-5">
          <div className="flex items-center gap-2.5">
            <span className="flex h-9 w-9 items-center justify-center rounded-xl border border-info-line bg-water-soft text-water">
              <Droplets className="h-4 w-4" />
            </span>
            <h2 className="font-display text-base font-extrabold text-ink">Hydration</h2>
          </div>
          <p className="mt-3 text-xs leading-relaxed text-muted">
            <strong className="font-semibold text-ink">{(waterMl / 1000).toFixed(2)} L</strong> /{' '}
            {(targets.waterMl / 1000).toFixed(2)} L (EFSA 35 ml/kg)
          </p>
          <div
            className="mt-3 h-2 overflow-hidden rounded-full bg-surface3"
            role="progressbar"
            aria-label="Hydration progress"
            aria-valuemin={0}
            aria-valuemax={targets.waterMl}
            aria-valuenow={Math.min(waterMl, targets.waterMl)}
          >
            <motion.div
              className="h-full rounded-full bg-water"
              initial={{ width: 0 }}
              animate={{ width: `${waterPct}%` }}
              transition={{ duration: 0.6 }}
            />
          </div>
          <div className="mt-4 flex gap-2">
            <Button type="button" variant="brandSoft" size="sm" onClick={() => addWater(250)} className="flex-1">
              +250 ml
            </Button>
            <Button type="button" variant="brandSoft" size="sm" onClick={() => addWater(500)} className="flex-1">
              +500 ml
            </Button>
            <Button
              type="button"
              variant="secondary"
              size="iconSm"
              onClick={() => addWater(-250)}
              aria-label="Remove 250 ml of water"
              title="Remove 250 ml"
            >
              <Minus className="h-3.5 w-3.5" />
            </Button>
          </div>
        </Card>

        {/* Sleep & Workout */}
        <Card className="space-y-4 p-5 sm:col-span-2 lg:col-span-1">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2.5">
              <span className="flex h-9 w-9 items-center justify-center rounded-xl border border-sleep/25 bg-sleep-soft text-sleep">
                <Moon className="h-4 w-4" />
              </span>
              <h2 className="font-display text-base font-extrabold text-ink">Sleep &amp; Workout</h2>
            </div>
            <Badge tone="neutral">{log?.sleep_hours ? `${log.sleep_hours}h sleep` : 'No sleep logged'}</Badge>
          </div>

          <form
            onSubmit={(e) => {
              e.preventDefault();
              saveSleep();
            }}
            className="flex gap-2"
          >
            <label htmlFor="sleep-input" className="sr-only">
              Hours of sleep
            </label>
            <input
              id="sleep-input"
              value={sleepInput}
              onChange={(e) => setSleepInput(e.target.value)}
              type="number"
              min="0.5"
              max="24"
              step="0.5"
              placeholder="Sleep hrs (e.g. 7.5)"
              className="field min-w-0 flex-1"
            />
            <Button type="submit" variant="secondary" size="md" className="shrink-0 px-3.5">
              Log
            </Button>
          </form>

          <form
            onSubmit={(e) => {
              e.preventDefault();
              logWorkout();
            }}
            className="space-y-2"
          >
            <div className="flex gap-2">
              <label htmlFor="workout-name" className="sr-only">
                Workout or activity name
              </label>
              <input
                id="workout-name"
                value={workoutName}
                onChange={(e) => setWorkoutName(e.target.value)}
                placeholder={profile?.track_type === 'gym' ? 'Workout (e.g. Push)' : 'Activity (e.g. Walk)'}
                className="field min-w-0 flex-1"
              />
              <label htmlFor="workout-min" className="sr-only">
                Workout duration in minutes
              </label>
              <input
                id="workout-min"
                value={workoutMin}
                onChange={(e) => setWorkoutMin(e.target.value)}
                type="number"
                min="1"
                max="600"
                title="Minutes"
                className="field w-16 shrink-0 px-2 text-center"
              />
              <Button
                type="submit"
                variant="primary"
                size="icon"
                className="shrink-0"
                aria-label="Log workout"
                title="Log workout"
              >
                <Dumbbell className="h-4 w-4" />
              </Button>
            </div>
            {(log?.workouts?.length ?? 0) > 0 && (
              <p className="rounded-xl border border-line bg-surface2 px-3 py-2 text-[11px] font-medium leading-relaxed text-primary-text">
                Logged: {log!.workouts!.map((w) => `${w.name} (${w.duration_min}m, ~${w.calories_burned} kcal)`).join(' · ')}
              </p>
            )}
          </form>
        </Card>
      </div>

      {/* AI Coach */}
      <CoachCard meals={meals} todayLog={log} recentLogs={recentLogs} />

      {/* Pro Personalized Meal Planner */}
      <Card className="space-y-4 p-5 sm:p-6">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2.5">
            <span className="flex h-9 w-9 items-center justify-center rounded-xl border border-primary-soft2 bg-primary-soft text-primary-text">
              <Sparkles className="h-4 w-4" />
            </span>
            <h2 className="font-display text-base font-extrabold text-ink">Personalized Daily Meal Plan</h2>
          </div>
          <Badge tone="brand">Pro feature</Badge>
        </div>
        {mealPlan ? (
          <div className="grid gap-3 sm:grid-cols-2">
            {mealPlan.meals.map((slot) => (
              <div key={slot.slot} className="rounded-2xl border border-line bg-surface2 p-3.5">
                <div className="flex items-center justify-between gap-2 text-xs font-bold">
                  <span className="text-ink">{slot.slot}</span>
                  <span className="text-primary-text">~{slot.targetKcal} kcal</span>
                </div>
                <p className="mt-1 text-xs leading-relaxed text-ink2">{slot.suggestion}</p>
              </div>
            ))}
          </div>
        ) : (
          <EmptyState
            icon={Lock}
            title="Personalized meal planning is a Pro feature"
            description={
              <>
                Unlock a personalized 4-meal daily structure matched to your {targets.calories} kcal budget, dietary
                preference, and allergen exclusions with SaveYourLife Pro.
              </>
            }
            action={
              onOpenPricing ? (
                <Button type="button" variant="primary" size="sm" onClick={onOpenPricing}>
                  Explore Pro
                </Button>
              ) : undefined
            }
          />
        )}
      </Card>

      {/* Key Points to Stay Healthy */}
      <HealthyKeyPoints />

      {/* Today's Meals */}
      <Card className="p-5 sm:p-6">
        <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2.5">
            <span className="flex h-9 w-9 items-center justify-center rounded-xl border border-primary-soft2 bg-primary-soft text-primary-text">
              <Utensils className="h-4 w-4" />
            </span>
            <div>
              <h2 className="font-display text-base font-extrabold text-ink">Today&apos;s Meals</h2>
              <p className="mt-0.5 text-xs text-muted">Select any meal for product instructions or to edit calories</p>
            </div>
          </div>
          <div className="flex items-center gap-2">
            {meals.length > 0 && <Badge tone="neutral">{meals.length} logged</Badge>}
            <Button
              type="button"
              variant="brandSoft"
              size="sm"
              onClick={() => onNavigate('scan')}
              leftIcon={<Plus className="h-3.5 w-3.5" />}
            >
              Add Food
            </Button>
          </div>
        </div>

        {meals.length === 0 ? (
          <EmptyState
            icon={Utensils}
            title="Nothing logged today yet"
            description="Add your first meal using food search, a barcode scan, or a nutrition label photo. Your calories and macros update instantly."
            action={
              <>
                <Button type="button" size="sm" onClick={() => onNavigate('scan')} leftIcon={<Barcode className="h-3.5 w-3.5" />}>
                  Add Food
                </Button>
                <Button type="button" size="sm" variant="secondary" onClick={() => onNavigate('label')}>
                  Label Check
                </Button>
              </>
            }
          />
        ) : (
          <ul className="space-y-2.5">
            {meals.map((m) => (
              <li
                key={m.id}
                className="flex items-center gap-2.5 rounded-2xl border border-line bg-surface2/70 px-3.5 py-3 transition-colors hover:border-primary-soft2 hover:bg-surface2 sm:gap-3"
              >
                <button
                  type="button"
                  onClick={() => {
                    setInspectMeal(m);
                    setEditCalories(String(m.calories));
                  }}
                  className="min-w-0 flex-1 rounded-lg text-left"
                  aria-label={`View instructions and edit ${m.name}`}
                >
                  <div className="flex flex-wrap items-center gap-2">
                    <p className="truncate text-sm font-bold text-ink">{m.name}</p>
                    <Badge tone="outline" className="capitalize">{m.meal_type}</Badge>
                  </div>
                  <p className="mt-1 text-xs text-muted">
                    <span className="font-semibold text-ink">{m.calories} kcal</span> · P {m.protein_g}g · C {m.carbs_g}g · F {m.fat_g}g
                  </p>
                </button>
                {m.safety_grade && (
                  <span
                    title={`Safety grade ${m.safety_grade}`}
                    className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-xl border text-xs font-extrabold ${
                      GRADE_COLORS[m.safety_grade] || GRADE_COLORS.C
                    }`}
                  >
                    {m.safety_grade}
                  </span>
                )}
                <button
                  type="button"
                  onClick={() => {
                    setInspectMeal(m);
                    setEditCalories(String(m.calories));
                  }}
                  title="Instructions & edit"
                  aria-label={`Instructions and edit for ${m.name}`}
                  className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg text-muted transition-colors hover:bg-surface hover:text-primary-text"
                >
                  <Info className="h-4 w-4" />
                </button>
                <button
                  type="button"
                  onClick={() => handleDeleteMeal(m.id)}
                  title="Remove meal"
                  aria-label={`Remove ${m.name}`}
                  className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg text-muted transition-colors hover:bg-danger-soft hover:text-danger-text"
                >
                  <Trash2 className="h-4 w-4" />
                </button>
              </li>
            ))}
          </ul>
        )}
      </Card>

      {/* Meal Instruction & Portion Edit Modal */}
      <Modal
        open={Boolean(inspectMeal)}
        onClose={() => setInspectMeal(null)}
        labelledBy="inspect-meal-title"
        closeLabel="Close meal details"
        size="lg"
      >
        {inspectMeal && (
          <div className="space-y-5 p-5 sm:p-7">
            <div className="flex items-start gap-3 pr-8">
              {inspectMeal.safety_grade && (
                <span
                  className={`flex h-12 w-12 shrink-0 items-center justify-center rounded-2xl border text-lg font-extrabold ${
                    GRADE_COLORS[inspectMeal.safety_grade] || GRADE_COLORS.C
                  }`}
                >
                  {inspectMeal.safety_grade}
                </span>
              )}
              <div className="min-w-0">
                <h3 id="inspect-meal-title" className="font-display text-lg font-extrabold leading-snug text-ink sm:text-xl">
                  {inspectMeal.name}
                </h3>
                <p className="mt-0.5 text-xs leading-relaxed text-muted">
                  {inspectMeal.brand || 'Logged Meal'} · {inspectMeal.calories} kcal · {inspectMeal.serving_g ?? 100}g ·{' '}
                  <span className="capitalize">{inspectMeal.meal_type}</span>
                </p>
              </div>
            </div>

            <div className="rounded-2xl border border-line bg-surface2 p-3.5">
              <label htmlFor="edit-meal-calories" className="field-label flex items-center gap-1.5 !mb-2">
                <Pencil className="h-3.5 w-3.5 text-primary-text" /> Adjust logged calories (scales macros)
              </label>
              <div className="flex flex-col gap-2 sm:flex-row">
                <input
                  id="edit-meal-calories"
                  type="number"
                  min="0"
                  max="20000"
                  value={editCalories}
                  onChange={(e) => setEditCalories(e.target.value)}
                  className="field min-w-0 flex-1 bg-surface font-bold"
                />
                <Button
                  type="button"
                  variant="primary"
                  onClick={handleSaveMealCalories}
                  className="shrink-0 sm:min-w-[110px]"
                >
                  Update
                </Button>
              </div>
              <p className="mt-2 text-[11px] leading-relaxed text-muted">
                Protein, carbs, fat, fiber, sugar, and sodium scale proportionally to the updated calorie value.
              </p>
            </div>

            <ProductInstructionCards product={mealToProduct(inspectMeal)} profile={profile} />
          </div>
        )}
      </Modal>
    </div>
  );
}

function CalorieRing({ eaten, goal }: { eaten: number; goal: number }) {
  const pct = Math.min(1, eaten / Math.max(1, goal));
  const remaining = Math.round(goal - eaten);
  const R = 54;
  const C = 2 * Math.PI * R;
  const over = eaten > goal;
  return (
    <div
      className="relative h-36 w-36 shrink-0 sm:h-40 sm:w-40"
      role="img"
      aria-label={`${Math.round(eaten)} of ${goal} calories consumed. ${
        over ? `${Math.abs(remaining)} calories over goal.` : `${remaining} calories remaining.`
      }`}
    >
      <svg viewBox="0 0 128 128" className="h-full w-full -rotate-90" aria-hidden="true">
        <circle cx="64" cy="64" r={R} fill="none" stroke="rgb(var(--c-surface-3))" strokeWidth="10" />
        <motion.circle
          cx="64"
          cy="64"
          r={R}
          fill="none"
          stroke={over ? 'rgb(var(--c-danger))' : 'rgb(var(--c-primary))'}
          strokeWidth="10"
          strokeLinecap="round"
          strokeDasharray={C}
          initial={{ strokeDashoffset: C }}
          animate={{ strokeDashoffset: C * (1 - pct) }}
          transition={{ duration: 0.8, ease: 'easeOut' }}
        />
      </svg>
      <div className="absolute inset-0 flex flex-col items-center justify-center text-center">
        <span className="font-display text-3xl font-extrabold tabular-nums leading-none tracking-tight text-ink">
          {Math.round(eaten)}
        </span>
        <span className="mt-1 text-[11px] font-medium text-muted">of {goal} kcal</span>
        <span
          className={`mt-1.5 rounded-full px-2 py-0.5 text-[11px] font-bold tabular-nums ${
            over ? 'bg-danger-soft text-danger-text' : 'bg-primary-soft text-primary-text'
          }`}
        >
          {over ? `${Math.abs(remaining)} over` : `${Math.max(0, remaining)} left`}
        </span>
      </div>
    </div>
  );
}

function MacroBar({
  label,
  value,
  goal,
  unit,
  color,
}: {
  label: string;
  value: number;
  goal: number;
  unit: string;
  color: string;
}) {
  return (
    <div>
      <div className="mb-1.5 flex items-center justify-between gap-2 text-xs">
        <span className="font-semibold text-ink2">{label}</span>
        <span className="font-medium tabular-nums text-muted">
          {Math.round(value)} / {goal}
          {unit}
        </span>
      </div>
      <div
        className="h-2 overflow-hidden rounded-full bg-surface3"
        role="progressbar"
        aria-label={`${label} progress`}
        aria-valuemin={0}
        aria-valuemax={goal}
        aria-valuenow={Math.min(Math.round(value), goal)}
      >
        <motion.div
          className={`h-full rounded-full ${color}`}
          initial={{ width: 0 }}
          animate={{ width: `${Math.min(100, (value / Math.max(1, goal)) * 100)}%` }}
          transition={{ duration: 0.65 }}
        />
      </div>
    </div>
  );
}

function MiniNutrient({ label, value, warn }: { label: string; value: string; warn: boolean }) {
  return (
    <div
      className={`rounded-xl border px-2 py-2 text-center ${
        warn ? 'border-danger-line bg-danger-soft text-danger-text' : 'border-line bg-surface2 text-ink2'
      }`}
    >
      <p className="text-[11px] font-bold uppercase tracking-wide opacity-80">{label}</p>
      <p className="mt-0.5 text-[11px] font-bold tabular-nums sm:text-xs">{value}</p>
    </div>
  );
}
