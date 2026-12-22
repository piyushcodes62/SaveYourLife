import type { ActivityLevel, Goal, Profile, Sex, TrackType } from './types';

// ---------------------------------------------------------------------------
// Official Clinical & Sports Nutrition Formulas
// - BMR (adults 18+): Mifflin-St Jeor Equation (1990) — Academy of Nutrition & Dietetics
// - BMR (ages 12–17): FAO/WHO/UNU (1985) weight-based adolescent equations
// - TDEE: BMR × FAO/WHO/UNU Physical Activity Level (PAL)
// - Macros: AMDR (Acceptable Macronutrient Distribution Ranges) & ISSN
// - Fiber: National Academies (IOM) DRI — 14 g per 1,000 kcal
// - Sugar: WHO / AHA — <10% total energy (<5% ideal)
// - Sodium: WHO / AHA — 2,300 mg upper limit (1,500 mg optimal)
// - Hydration: EFSA / IOM — 35 ml/kg body weight (+500 ml active/gym)
// ---------------------------------------------------------------------------

export interface MacroTargets {
  bmr: number;
  tdee: number;
  calories: number;
  protein: number;
  carbs: number;
  fat: number;
  fiber: number;
  sugarLimit: number;
  sodiumLimit: number;
  sodiumOptimal: number;
  waterMl: number;
  steps: number;
  bmi: number;
  bmiCategory: 'Underweight' | 'Healthy weight' | 'Overweight' | 'Obese';
  healthyWeightRangeKg: [number, number];
  proteinPerKg: number;
  formulaNote: string;
  equation: string;
}

/** Rounded gap (10 kcal precision) between TDEE and the final target, clamped at 0. */
export function calorieDeficit(t: Pick<MacroTargets, 'tdee' | 'calories'>): number {
  return Math.max(0, Math.round((t.tdee - t.calories) / 10) * 10);
}

/** Rounded gap (10 kcal precision) between the final target and TDEE, clamped at 0. */
export function calorieSurplus(t: Pick<MacroTargets, 'tdee' | 'calories'>): number {
  return Math.max(0, Math.round((t.calories - t.tdee) / 10) * 10);
}

const PAL_FACTORS: Record<ActivityLevel, number> = {
  sedentary: 1.2,
  light: 1.375,
  moderate: 1.55,
  active: 1.725,
  athlete: 1.9,
};

function computeBmrRaw(
  sex: Sex,
  age: number,
  heightCm: number,
  weightKg: number,
): { bmrRaw: number; equation: string } {
  if (age < 18) {
    // FAO/WHO/UNU (1985) equations for adolescents aged 10–18 years.
    // "other" uses the midpoint of the male and female equations.
    const male = 17.5 * weightKg + 651;
    const female = 12.2 * weightKg + 746;
    const bmrRaw = sex === 'male' ? male : sex === 'female' ? female : (male + female) / 2;
    return { bmrRaw, equation: 'FAO/WHO/UNU adolescent (10-18y)' };
  }
  const sexOffset = sex === 'male' ? 5 : sex === 'female' ? -161 : -78;
  return {
    bmrRaw: 10 * weightKg + 6.25 * heightCm - 5 * age + sexOffset,
    equation: 'Mifflin-St Jeor',
  };
}

export function computeTargets(input: {
  sex: Sex;
  age: number;
  heightCm: number;
  weightKg: number;
  activityLevel: ActivityLevel | string;
  goal: Goal;
  trackType: TrackType;
}): MacroTargets {
  const age = Math.max(12, Math.min(100, Number(input.age) || 28));
  const heightCm = Math.max(100, Math.min(240, Number(input.heightCm) || 170));
  const weightKg = Math.max(30, Math.min(280, Number(input.weightKg) || 70));
  const { sex, goal, trackType } = input;
  const activity = (input.activityLevel as ActivityLevel) in PAL_FACTORS
    ? (input.activityLevel as ActivityLevel)
    : 'moderate';
  const isAdolescent = age < 18;

  // 1. BMR (Mifflin-St Jeor for adults; FAO/WHO/UNU for ages 12-17)
  const { bmrRaw, equation } = computeBmrRaw(sex, age, heightCm, weightKg);
  const bmr = Math.round(bmrRaw);

  // 2. TDEE via PAL multiplier (+150 kcal structured resistance training allowance for gym track if sedentary/light)
  const pal = PAL_FACTORS[activity];
  let tdeeRaw = bmrRaw * pal;
  if (trackType === 'gym' && (activity === 'sedentary' || activity === 'light')) {
    tdeeRaw += 150;
  }
  const tdee = Math.round(tdeeRaw);

  // 3. Goal calorie adjustment with safety floors. Adolescents get a smaller
  // deficit (still growing) and higher minimum intakes (1,600 / 1,800 kcal).
  const minFloor = isAdolescent
    ? age <= 14
      ? 1600
      : 1800
    : sex === 'male'
      ? 1500
      : sex === 'female'
        ? 1200
        : 1350;
  let calories = tdeeRaw;
  if (goal === 'lose') calories = tdeeRaw - (isAdolescent ? 250 : 500); // ~0.45 kg / week for adults
  else if (goal === 'gain') calories = tdeeRaw + 300; // lean surplus
  calories = Math.max(minFloor, Math.round(calories / 10) * 10);

  // 4. Protein (ISSN / Academy guidelines, bounded inside AMDR 10-35% kcal)
  let proteinPerKg = 1.2;
  if (trackType === 'gym') {
    proteinPerKg = goal === 'lose' ? 2.0 : 1.8;
  } else {
    proteinPerKg = goal === 'lose' ? 1.5 : goal === 'gain' ? 1.4 : 1.2;
  }
  let protein = Math.round(weightKg * proteinPerKg);
  const maxProteinByAmdr = Math.round((calories * 0.35) / 4);
  const minProteinByRda = Math.round(weightKg * 0.8);
  protein = Math.max(minProteinByRda, Math.min(maxProteinByAmdr, protein));

  // 5. Fat (AMDR 25-30%, minimum 0.6 g/kg for hormone health)
  const fatShare = trackType === 'gym' ? 0.25 : 0.28;
  const minFat = Math.round(weightKg * 0.6);
  const fat = Math.max(minFat, Math.round((calories * fatShare) / 9));

  // 6. Carbohydrates (remaining calories, min 100g where budget allows)
  const remainingForCarbs = calories - protein * 4 - fat * 9;
  const carbs = Math.max(50, Math.round(remainingForCarbs / 4));

  // 7. Micronutrient & Daily Guidelines (IOM / WHO / AHA / EFSA)
  const fiber = Math.max(20, Math.round((calories / 1000) * 14)); // IOM: 14g per 1,000 kcal
  const sugarLimit = Math.round((calories * 0.1) / 4); // WHO: <10% energy from free sugars
  const sodiumLimit = 2300; // AHA / WHO: 2,300 mg/day upper limit
  const sodiumOptimal = 1500; // AHA: ideal intake closer to 1,500 mg/day
  const waterMl = Math.round((weightKg * 35 + (trackType === 'gym' ? 500 : 0)) / 50) * 50; // EFSA 35ml/kg

  // 8. Daily Step Goal
  const baseSteps = trackType === 'gym' ? 7500 : 8500;
  const steps = goal === 'lose' ? baseSteps + 2000 : baseSteps;

  // 9. BMI & Healthy Weight Range (WHO 18.5–24.9)
  const heightM = heightCm / 100;
  const bmi = Math.round((weightKg / (heightM * heightM)) * 10) / 10;
  const bmiCategory: MacroTargets['bmiCategory'] =
    bmi < 18.5 ? 'Underweight' : bmi < 25 ? 'Healthy weight' : bmi < 30 ? 'Overweight' : 'Obese';
  const healthyWeightRangeKg: [number, number] = [
    Math.round(18.5 * heightM * heightM * 10) / 10,
    Math.round(24.9 * heightM * heightM * 10) / 10,
  ];

  return {
    bmr,
    tdee,
    calories,
    protein,
    carbs,
    fat,
    fiber,
    sugarLimit,
    sodiumLimit,
    sodiumOptimal,
    waterMl,
    steps,
    bmi,
    bmiCategory,
    healthyWeightRangeKg,
    proteinPerKg: Math.round((protein / weightKg) * 10) / 10,
    formulaNote: `${equation} BMR (${bmr} kcal) × ${pal} PAL = ${tdee} kcal TDEE`,
    equation,
  };
}

export function computeTargetsFromProfile(profile: Profile | null): MacroTargets {
  return computeTargets({
    sex: profile?.sex ?? 'other',
    age: profile?.age ?? 28,
    heightCm: profile?.height_cm ?? 172,
    weightKg: profile?.weight_kg ?? 70,
    activityLevel: profile?.activity_level ?? 'moderate',
    goal: profile?.goal ?? 'maintain',
    trackType: profile?.track_type ?? 'no_gym',
  });
}

/**
 * Informational daily energy-expenditure estimate: 24h resting energy (BMR,
 * using the same adult/adolescent equation as targets) plus walking energy for
 * logged steps and user-logged workout calories. It intentionally excludes a
 * separate generic NEAT multiplier so logged steps are not double-counted.
 */
export function estimateCaloriesBurned(profile: Profile | null, steps: number, workoutBurn = 0): number | null {
  if (!profile?.weight_kg || !profile.age || !profile.height_cm || !profile.sex) return null;
  const age = Math.max(12, Math.min(100, Number(profile.age) || 28));
  const heightCm = Math.max(100, Math.min(240, Number(profile.height_cm) || 170));
  const weightKg = Math.max(30, Math.min(280, Number(profile.weight_kg) || 70));
  const { bmrRaw } = computeBmrRaw(profile.sex, age, heightCm, weightKg);
  const safeSteps = Number.isFinite(steps) ? Math.max(0, Math.min(200000, steps)) : 0;
  const safeWorkoutBurn = Number.isFinite(workoutBurn) ? Math.max(0, Math.min(20000, workoutBurn)) : 0;
  const walkingCalories = safeSteps * weightKg * 0.0005;
  return Math.round(bmrRaw + walkingCalories + safeWorkoutBurn);
}
