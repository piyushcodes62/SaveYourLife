import { useEffect, useState } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import { format, subDays } from 'date-fns';
import {
  Flame, Footprints, Weight, Droplets, Check, Utensils, TrendingUp, TrendingDown,
  Minus, Barcode, Moon, Dumbbell, Trash2, Info, Calculator, X, Pencil,
} from 'lucide-react';
import { useAuth } from '@/lib/auth';
import { computeTargets, computeTargetsFromProfile } from '@/lib/nutrition';
import {
  addWorkoutToDate, deleteMeal, getDailyLogForDate, getDailyLogs, getMeals,
  updateMeal, upsertDailyLog, upsertProfile,
} from '@/lib/storage';
import { GRADE_COLORS } from '@/lib/food';
import type { DailyLog, FoodProduct, Meal, SafetyGrade } from '@/lib/types';
import CoachCard from '@/components/CoachCard';
import ProductInstructionCards from '@/components/ProductInstructionCards';
import HealthyKeyPoints from '@/components/HealthyKeyPoints';

export default function Dashboard({ onNavigate }: { onNavigate: (tab: string) => void }) {
  const { userId, profile, refreshProfile } = useAuth();
  const today = format(new Date(), 'yyyy-MM-dd');

  const [meals, setMeals] = useState<Meal[]>([]);
  const [log, setLog] = useState<DailyLog | null>(null);
  const [recentLogs, setRecentLogs] = useState<DailyLog[]>([]);
  const [showBlueprint, setShowBlueprint] = useState(false);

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
    const allMeals = getMeals(userId).filter((m) => format(new Date(m.logged_at), 'yyyy-MM-dd') === today);
    setMeals(allMeals);
    setLog(getDailyLogForDate(userId, today));
    setRecentLogs(getDailyLogs(userId, format(subDays(new Date(), 6), 'yyyy-MM-dd')));
  };

  useEffect(() => {
    reload();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [userId]);

  const targets = computeTargetsFromProfile(profile);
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
    upsertProfile({
      ...profile,
      weight_kg: w,
      daily_calorie_goal: nextTargets.calories,
      daily_step_goal: nextTargets.steps,
      daily_water_goal_ml: nextTargets.waterMl,
      updated_at: new Date().toISOString(),
    });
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
    setWorkoutName('');
  };

  const handleDeleteMeal = (id: string) => {
    if (!userId) return;
    deleteMeal(userId, id);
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
    if (updated) setInspectMeal(updated);
    setEditCalories('');
    reload();
  };

  const GoalIcon = profile?.goal === 'lose' ? TrendingDown : profile?.goal === 'gain' ? TrendingUp : Minus;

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
      {/* Greeting + Body Formula Blueprint Toggle */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl sm:text-3xl font-display font-bold text-slate-900">
            {profile?.full_name ? `Hi ${profile.full_name.split(' ')[0]}, ` : ''}
            {profile?.track_type === 'gym' ? "let's fuel your training" : "let's build clean habits"}
          </h1>
          <p className="text-sm text-slate-500 flex items-center gap-2 mt-0.5">
            <GoalIcon className="w-4 h-4 text-emerald-600" />
            {profile?.goal === 'lose'
              ? `Fat loss target: ${targets.calories} kcal (TDEE − 500)`
              : profile?.goal === 'gain'
                ? `Lean gain target: ${targets.calories} kcal (TDEE + 300)`
                : `Maintenance target: ${targets.calories} kcal`}
          </p>
        </div>

        <button
          type="button"
          onClick={() => setShowBlueprint((v) => !v)}
          className="self-start sm:self-auto inline-flex items-center gap-2 text-xs font-semibold bg-white border border-slate-200 hover:border-emerald-400 text-slate-700 px-3.5 py-2 rounded-xl shadow-card transition"
        >
          <Calculator className="w-3.5 h-3.5 text-emerald-600" />
          BMI {targets.bmi} · BMR {targets.bmr} · TDEE {targets.tdee}
        </button>
      </div>

      {/* Expandable Official Body Formula Blueprint Card */}
      <AnimatePresence>
        {showBlueprint && (
          <motion.div
            initial={{ opacity: 0, height: 0 }}
            animate={{ opacity: 1, height: 'auto' }}
            exit={{ opacity: 0, height: 0 }}
            className="overflow-hidden"
          >
            <div className="bg-white border border-emerald-200 rounded-3xl p-5 shadow-card space-y-3">
              <div className="flex items-center justify-between">
                <div>
                  <h2 className="font-bold text-slate-900 text-sm">Official Body & Nutrient Blueprint</h2>
                  <p className="text-xs text-slate-500">{targets.formulaNote}</p>
                </div>
                <span className="text-xs font-bold px-2.5 py-1 rounded-full bg-emerald-50 text-emerald-700 border border-emerald-200">
                  {targets.bmiCategory} ({targets.healthyWeightRangeKg[0]}–{targets.healthyWeightRangeKg[1]} kg healthy range)
                </span>
              </div>
              <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-7 gap-2 text-center">
                {[
                  ['Protein', `${targets.protein}g`, `${targets.proteinPerKg} g/kg`],
                  ['Carbs', `${targets.carbs}g`, 'AMDR balance'],
                  ['Fat', `${targets.fat}g`, '25–28% kcal'],
                  ['Fiber (IOM)', `${targets.fiber}g`, '14g / 1,000 kcal'],
                  ['Sugar Cap', `<${targets.sugarLimit}g`, 'WHO <10% kcal'],
                  ['Sodium Cap', `<${targets.sodiumLimit}mg`, 'AHA limit'],
                  ['Water (EFSA)', `${(targets.waterMl / 1000).toFixed(1)}L`, '35 ml/kg'],
                ].map(([label, val, sub]) => (
                  <div key={label} className="bg-slate-50 border border-slate-200/70 rounded-xl p-2.5">
                    <p className="text-[10px] font-bold uppercase tracking-wider text-slate-500">{label}</p>
                    <p className="text-sm font-extrabold text-slate-900 mt-0.5">{val}</p>
                    <p className="text-[10px] text-slate-400">{sub}</p>
                  </div>
                ))}
              </div>
            </div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Calorie Ring + Official Macros + Steps */}
      <div className="grid md:grid-cols-3 gap-4">
        <motion.div
          initial={{ opacity: 0, y: 12 }}
          animate={{ opacity: 1, y: 0 }}
          className="md:col-span-2 bg-white border border-slate-200/80 rounded-3xl p-6 shadow-card"
        >
          <div className="flex items-center justify-between mb-4">
            <h2 className="font-bold text-slate-900 flex items-center gap-2">
              <Flame className="w-4 h-4 text-orange-500" /> Today&apos;s Nutrition
            </h2>
            <button
              onClick={() => onNavigate('scan')}
              className="text-xs font-bold text-emerald-700 bg-emerald-50 hover:bg-emerald-100 border border-emerald-200 px-3 py-1.5 rounded-lg flex items-center gap-1.5 transition"
            >
              <Barcode className="w-3.5 h-3.5" /> Add food
            </button>
          </div>
          <div className="flex flex-col sm:flex-row items-center gap-6">
            <CalorieRing eaten={eaten} goal={targets.calories} />
            <div className="flex-1 w-full space-y-2.5">
              <MacroBar label="Protein" value={protein} goal={targets.protein} unit="g" color="bg-sky-500" />
              <MacroBar label="Carbs" value={carbs} goal={targets.carbs} unit="g" color="bg-amber-500" />
              <MacroBar label="Fat" value={fat} goal={targets.fat} unit="g" color="bg-rose-500" />
              <div className="grid grid-cols-3 gap-2 pt-1.5 text-center">
                <MiniNutrient label="Fiber" value={`${Math.round(fiber)} / ${targets.fiber}g`} warn={false} />
                <MiniNutrient label="Sugar" value={`${Math.round(sugar)} / ${targets.sugarLimit}g`} warn={sugar > targets.sugarLimit} />
                <MiniNutrient label="Sodium" value={`${Math.round(sodium)} / ${targets.sodiumLimit}mg`} warn={sodium > targets.sodiumLimit} />
              </div>
            </div>
          </div>
          {over && (
            <p className="mt-4 text-xs font-medium text-rose-700 bg-rose-50 border border-rose-200 rounded-xl px-3.5 py-2.5">
              {Math.round(eaten - targets.calories)} kcal above today&apos;s goal — a relaxed 20 min walk and normal meals tomorrow keep your weekly trend smooth.
            </p>
          )}
        </motion.div>

        <motion.div
          initial={{ opacity: 0, y: 12 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ delay: 0.05 }}
          className="bg-white border border-slate-200/80 rounded-3xl p-6 shadow-card flex flex-col"
        >
          <h2 className="font-bold text-slate-900 flex items-center gap-2 mb-3">
            <Footprints className="w-4 h-4 text-emerald-600" /> Daily Steps
          </h2>
          <p className="text-4xl font-display font-extrabold tabular-nums text-slate-900">{steps.toLocaleString()}</p>
          <p className="text-xs text-slate-500 mt-1">Goal: {targets.steps.toLocaleString()} steps</p>
          <div className="h-2.5 rounded-full bg-slate-100 mt-3 overflow-hidden">
            <motion.div
              className="h-full bg-emerald-600 rounded-full"
              initial={{ width: 0 }}
              animate={{ width: `${Math.min(100, (steps / targets.steps) * 100)}%` }}
              transition={{ duration: 0.7 }}
            />
          </div>
          <div className="mt-auto pt-4 flex gap-2">
            <input
              value={stepsInput}
              onChange={(e) => setStepsInput(e.target.value)}
              type="number"
              placeholder="Add steps"
              className="flex-1 bg-slate-50 border border-slate-200 rounded-xl px-3 py-2 text-sm text-slate-900 placeholder:text-slate-400 focus:outline-none focus:border-emerald-500"
            />
            <button
              onClick={addSteps}
              className="bg-emerald-600 hover:bg-emerald-700 text-white px-3.5 rounded-xl font-bold text-sm transition"
            >
              +
            </button>
          </div>
          {steps < targets.steps ? (
            <p className="text-xs text-slate-500 mt-3">
              ~{Math.ceil((targets.steps - steps) / 120)} min walk ({(targets.steps - steps).toLocaleString()} steps left)
            </p>
          ) : (
            <p className="text-xs font-semibold text-emerald-700 mt-3">Daily step target completed!</p>
          )}
        </motion.div>
      </div>

      {/* Quick Trackers: Weigh-in, Water, Sleep & Workout */}
      <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-4">
        <div className="bg-white border border-slate-200/80 rounded-3xl p-5 shadow-card">
          <h2 className="font-bold text-slate-900 flex items-center gap-2 mb-2">
            <Weight className="w-4 h-4 text-sky-600" /> Weigh-in
          </h2>
          <p className="text-xs text-slate-500 mb-3">
            Current: {log?.weight_kg ?? profile?.weight_kg ?? '—'} kg (auto-updates formulas)
          </p>
          <div className="flex gap-2">
            <input
              value={weightInput}
              onChange={(e) => setWeightInput(e.target.value)}
              type="number"
              step="0.1"
              placeholder="Weight (kg)"
              className="flex-1 bg-slate-50 border border-slate-200 rounded-xl px-3 py-2 text-sm focus:outline-none focus:border-emerald-500"
            />
            <button
              onClick={weighIn}
              className="bg-sky-600 hover:bg-sky-700 text-white px-3.5 rounded-xl font-bold text-sm transition flex items-center"
            >
              <Check className="w-4 h-4" />
            </button>
          </div>
        </div>

        <div className="bg-white border border-slate-200/80 rounded-3xl p-5 shadow-card">
          <h2 className="font-bold text-slate-900 flex items-center gap-2 mb-2">
            <Droplets className="w-4 h-4 text-cyan-600" /> Hydration
          </h2>
          <p className="text-xs text-slate-500 mb-3">
            {(waterMl / 1000).toFixed(2)} L / {(targets.waterMl / 1000).toFixed(2)} L (EFSA 35ml/kg)
          </p>
          <div className="flex gap-2">
            <button
              onClick={() => addWater(250)}
              className="flex-1 bg-cyan-50 border border-cyan-200 text-cyan-800 rounded-xl py-2 text-xs font-bold hover:bg-cyan-100 transition"
            >
              +250 ml
            </button>
            <button
              onClick={() => addWater(500)}
              className="flex-1 bg-cyan-50 border border-cyan-200 text-cyan-800 rounded-xl py-2 text-xs font-bold hover:bg-cyan-100 transition"
            >
              +500 ml
            </button>
            <button
              onClick={() => addWater(-250)}
              className="bg-slate-50 border border-slate-200 text-slate-600 rounded-xl px-3 text-xs font-bold hover:bg-slate-100 transition"
            >
              −
            </button>
          </div>
        </div>

        <div className="sm:col-span-2 lg:col-span-1 bg-white border border-slate-200/80 rounded-3xl p-5 shadow-card space-y-3">
          <div className="flex items-center justify-between">
            <h2 className="font-bold text-slate-900 flex items-center gap-2 text-sm">
              <Moon className="w-4 h-4 text-indigo-600" /> Sleep & Workout
            </h2>
            <span className="text-xs text-slate-500">
              {log?.sleep_hours ? `${log.sleep_hours}h sleep` : 'No sleep'}
            </span>
          </div>
          <div className="flex gap-2">
            <input
              value={sleepInput}
              onChange={(e) => setSleepInput(e.target.value)}
              type="number"
              step="0.5"
              placeholder="Sleep hrs (e.g. 7.5)"
              className="flex-1 bg-slate-50 border border-slate-200 rounded-xl px-3 py-1.5 text-xs focus:outline-none focus:border-emerald-500"
            />
            <button onClick={saveSleep} className="bg-indigo-600 hover:bg-indigo-700 text-white px-3 rounded-xl text-xs font-bold">
              Log
            </button>
          </div>
          <div className="flex gap-2">
            <input
              value={workoutName}
              onChange={(e) => setWorkoutName(e.target.value)}
              placeholder={profile?.track_type === 'gym' ? 'Workout (e.g. Push)' : 'Activity (e.g. Walk)'}
              className="flex-1 bg-slate-50 border border-slate-200 rounded-xl px-3 py-1.5 text-xs focus:outline-none focus:border-emerald-500"
            />
            <input
              value={workoutMin}
              onChange={(e) => setWorkoutMin(e.target.value)}
              type="number"
              className="w-14 bg-slate-50 border border-slate-200 rounded-xl px-2 py-1.5 text-xs text-center"
              title="Minutes"
            />
            <button
              onClick={logWorkout}
              className="bg-emerald-600 hover:bg-emerald-700 text-white px-3 rounded-xl text-xs font-bold flex items-center gap-1"
            >
              <Dumbbell className="w-3.5 h-3.5" /> +
            </button>
          </div>
          {(log?.workouts?.length ?? 0) > 0 && (
            <p className="text-[11px] text-emerald-700 font-medium">
              Logged: {log!.workouts!.map((w) => `${w.name} (${w.duration_min}m, ~${w.calories_burned} kcal)`).join(' · ')}
            </p>
          )}
        </div>
      </div>

      {/* AI Coach */}
      <CoachCard meals={meals} todayLog={log} recentLogs={recentLogs} />

      {/* Key Points to Stay Healthy */}
      <HealthyKeyPoints />

      {/* Today's Meals */}
      <div className="bg-white border border-slate-200/80 rounded-3xl p-6 shadow-card">
        <div className="flex items-center justify-between mb-4">
          <h2 className="font-bold text-slate-900 flex items-center gap-2">
            <Utensils className="w-4 h-4 text-emerald-600" /> Today&apos;s Meals
          </h2>
          <span className="text-xs text-slate-500">Click any meal for product instructions or editing</span>
        </div>

        {meals.length === 0 ? (
          <p className="text-sm text-slate-500">
            Nothing logged today yet. Use <span className="font-semibold text-emerald-700">Add Food</span> or{' '}
            <span className="font-semibold text-emerald-700">Label Check</span> to log your first meal.
          </p>
        ) : (
          <ul className="space-y-2.5">
            {meals.map((m) => (
              <li
                key={m.id}
                className="flex items-center gap-3 bg-slate-50/80 hover:bg-slate-100/70 border border-slate-200/70 rounded-2xl px-4 py-3 transition"
              >
                <button
                  type="button"
                  onClick={() => {
                    setInspectMeal(m);
                    setEditCalories(String(m.calories));
                  }}
                  className="flex-1 min-w-0 text-left"
                >
                  <div className="flex items-center gap-2">
                    <p className="text-sm font-bold text-slate-900 truncate">{m.name}</p>
                    <span className="text-[10px] uppercase font-bold text-slate-500 bg-white border border-slate-200 px-2 py-0.5 rounded-full">
                      {m.meal_type}
                    </span>
                  </div>
                  <p className="text-xs text-slate-500 mt-0.5">
                    {m.calories} kcal · P {m.protein_g}g · C {m.carbs_g}g · F {m.fat_g}g
                  </p>
                </button>
                {m.safety_grade && (
                  <span
                    className={`shrink-0 w-7 h-7 rounded-lg border flex items-center justify-center text-xs font-bold ${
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
                  title="Instructions & Edit"
                  className="p-1.5 text-slate-400 hover:text-emerald-700 rounded-lg hover:bg-white transition"
                >
                  <Info className="w-4 h-4" />
                </button>
                <button
                  type="button"
                  onClick={() => handleDeleteMeal(m.id)}
                  title="Remove meal"
                  className="p-1.5 text-slate-400 hover:text-rose-600 rounded-lg hover:bg-white transition"
                >
                  <Trash2 className="w-4 h-4" />
                </button>
              </li>
            ))}
          </ul>
        )}
      </div>

      {/* Meal Instruction & Portion Edit Modal */}
      <AnimatePresence>
        {inspectMeal && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            className="fixed inset-0 z-50 bg-slate-900/40 backdrop-blur-sm flex items-end sm:items-center justify-center p-0 sm:p-6"
            onClick={() => setInspectMeal(null)}
          >
            <motion.div
              initial={{ y: 40 }}
              animate={{ y: 0 }}
              exit={{ y: 40 }}
              onClick={(e) => e.stopPropagation()}
              className="w-full sm:max-w-2xl max-h-[90vh] overflow-y-auto bg-white border border-slate-200 rounded-t-3xl sm:rounded-3xl p-6 space-y-5 shadow-soft"
            >
              <div className="flex items-start justify-between gap-3">
                <div>
                  <h3 className="text-xl font-display font-bold text-slate-900">{inspectMeal.name}</h3>
                  <p className="text-xs text-slate-500">
                    {inspectMeal.brand || 'Logged Meal'} · {inspectMeal.calories} kcal · {inspectMeal.serving_g ?? 100}g
                  </p>
                </div>
                <button onClick={() => setInspectMeal(null)} className="text-slate-400 hover:text-slate-700">
                  <X className="w-5 h-5" />
                </button>
              </div>

              <div className="flex flex-wrap items-center gap-2 bg-slate-50 border border-slate-200 rounded-2xl p-3">
                <Pencil className="w-4 h-4 text-slate-500" />
                <span className="text-xs font-semibold text-slate-600">Adjust logged calories (scales macros):</span>
                <input
                  type="number"
                  value={editCalories}
                  onChange={(e) => setEditCalories(e.target.value)}
                  className="w-24 bg-white border border-slate-200 rounded-lg px-2.5 py-1 text-sm font-bold"
                />
                <button
                  type="button"
                  onClick={handleSaveMealCalories}
                  className="bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold px-3 py-1.5 rounded-lg"
                >
                  Update
                </button>
              </div>

              <ProductInstructionCards product={mealToProduct(inspectMeal)} profile={profile} />
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}

function CalorieRing({ eaten, goal }: { eaten: number; goal: number }) {
  const pct = Math.min(1, eaten / Math.max(1, goal));
  const R = 54;
  const C = 2 * Math.PI * R;
  const over = eaten > goal;
  return (
    <div className="relative w-36 h-36 shrink-0">
      <svg viewBox="0 0 128 128" className="w-full h-full -rotate-90">
        <circle cx="64" cy="64" r={R} fill="none" stroke="#e2e8f0" strokeWidth="10" />
        <motion.circle
          cx="64"
          cy="64"
          r={R}
          fill="none"
          stroke={over ? '#e11d48' : '#10b981'}
          strokeWidth="10"
          strokeLinecap="round"
          strokeDasharray={C}
          initial={{ strokeDashoffset: C }}
          animate={{ strokeDashoffset: C * (1 - pct) }}
          transition={{ duration: 0.8, ease: 'easeOut' }}
        />
      </svg>
      <div className="absolute inset-0 flex flex-col items-center justify-center">
        <span className="text-2xl font-display font-extrabold tabular-nums text-slate-900">{Math.round(eaten)}</span>
        <span className="text-[11px] font-medium text-slate-500">of {goal} kcal</span>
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
      <div className="flex justify-between text-xs mb-1">
        <span className="text-slate-600 font-semibold">{label}</span>
        <span className="text-slate-500 tabular-nums font-medium">
          {Math.round(value)} / {goal}
          {unit}
        </span>
      </div>
      <div className="h-2 rounded-full bg-slate-100 overflow-hidden">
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
      className={`rounded-xl px-2 py-1.5 border text-center ${
        warn ? 'bg-rose-50 border-rose-200 text-rose-700' : 'bg-slate-50 border-slate-200/70 text-slate-700'
      }`}
    >
      <p className="text-[10px] font-bold uppercase tracking-wider opacity-75">{label}</p>
      <p className="text-[11px] font-bold tabular-nums mt-0.5">{value}</p>
    </div>
  );
}
