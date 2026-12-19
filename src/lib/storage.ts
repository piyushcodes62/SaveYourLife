import { format, subDays } from 'date-fns';
import type {
  DailyLog,
  DietaryPreference,
  Meal,
  MealType,
  Profile,
  TrackType,
  Goal,
  Sex,
  ActivityLevel,
  WorkoutEntry,
} from './types';
import { computeTargets } from './nutrition.ts';

// ---------------------------------------------------------------------------
// Hardened Local-First Health Data Store (browser localStorage)
// - Stores ONLY local health/nutrition logs, profile preferences, and demo sandbox data.
// - Real user authentication, sessions, email verification, and password resets are
//   managed server-side (/api/auth -> Supabase Auth), NEVER in localStorage.
// - Browser storage is unencrypted and accessible to same-origin scripts; all reads
//   are validated at runtime and sanitized against prototype-pollution keys.
// ---------------------------------------------------------------------------

const KEYS = {
  PROFILES: 'syl_profiles_v2',
  MEALS: 'syl_meals_v2',
  DAILY_LOGS: 'syl_daily_logs_v2',
  DEMO_SESSION: 'syl_demo_session_v1',
} as const;

const LEGACY_UNSAFE_KEYS = [
  'syl_users_v2',
  'syl_session_v2',
  'syl_otps_v2',
  'syl_app_settings_v2',
] as const;

const FORBIDDEN_KEYS = new Set(['__proto__', 'constructor', 'prototype']);

export interface AppSession {
  userId: string;
  email: string;
  phone: string | null;
  fullName: string | null;
  emailVerified: boolean;
  phoneVerified: false;
  isDemo: boolean;
}

export function purgeLegacyUnsafeStorage(): void {
  try {
    for (const k of LEGACY_UNSAFE_KEYS) {
      localStorage.removeItem(k);
    }
  } catch {
    // Ignore storage access errors in restricted browser contexts
  }
}

function stripUnsafeKeys(value: unknown, depth = 0): unknown {
  if (depth > 12) return null;
  if (value === null || typeof value !== 'object') return value;
  if (Array.isArray(value)) {
    return value.map((item) => stripUnsafeKeys(item, depth + 1));
  }
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
    if (FORBIDDEN_KEYS.has(k)) continue;
    out[k] = stripUnsafeKeys(v, depth + 1);
  }
  return out;
}

function readValidatedJson<T>(key: string, fallback: T, validator: (val: unknown) => val is T): T {
  try {
    const raw = localStorage.getItem(key);
    if (!raw || raw.length > 2_000_000) return fallback;
    const parsed = stripUnsafeKeys(JSON.parse(raw));
    return validator(parsed) ? parsed : fallback;
  } catch {
    return fallback;
  }
}

function writeJson<T>(key: string, value: T): void {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {
    // Ignore quota/storage errors gracefully
  }
}

function randomHex(bytes = 8): string {
  const arr = new Uint8Array(bytes);
  crypto.getRandomValues(arr);
  return Array.from(arr, (b) => b.toString(16).padStart(2, '0')).join('');
}

function randomUuid(): string {
  if (typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  const bytes = new Uint8Array(16);
  crypto.getRandomValues(bytes);
  bytes[6] = (bytes[6] & 0x0f) | 0x40;
  bytes[8] = (bytes[8] & 0x3f) | 0x80;
  const hex = Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

function isPlainRecord(v: unknown): v is Record<string, unknown> {
  return Boolean(v && typeof v === 'object' && !Array.isArray(v));
}

function isFiniteNum(v: unknown, min = -1e6, max = 1e6): v is number {
  return typeof v === 'number' && Number.isFinite(v) && v >= min && v <= max;
}

function isValidIsoDate(v: unknown): v is string {
  return typeof v === 'string' && v.length >= 8 && !Number.isNaN(Date.parse(v));
}

const TRACK_TYPES = new Set<TrackType>(['gym', 'no_gym']);
const GOALS = new Set<Goal>(['lose', 'maintain', 'gain']);
const SEXES = new Set<Sex>(['male', 'female', 'other']);
const ACTIVITIES = new Set<ActivityLevel>(['sedentary', 'light', 'moderate', 'active', 'athlete']);
const MEAL_TYPES = new Set<MealType>(['breakfast', 'lunch', 'dinner', 'snack']);
const DIETS = new Set<DietaryPreference>([
  'none',
  'vegetarian',
  'vegan',
  'eggetarian',
  'pescatarian',
  'keto',
  'gluten_free',
]);

function sanitizeProfile(raw: unknown): Profile | null {
  if (!isPlainRecord(raw)) return null;
  if (typeof raw.id !== 'string' || !raw.id || typeof raw.email !== 'string') return null;
  if (!TRACK_TYPES.has(raw.track_type as TrackType)) return null;
  if (!GOALS.has(raw.goal as Goal)) return null;
  const allergies = Array.isArray(raw.allergies)
    ? raw.allergies.filter((a): a is string => typeof a === 'string').map((a) => a.trim().slice(0, 40)).filter(Boolean).slice(0, 12)
    : [];
  return {
    id: raw.id.slice(0, 128),
    email: raw.email.slice(0, 254),
    phone: typeof raw.phone === 'string' ? raw.phone.slice(0, 24) : null,
    full_name: typeof raw.full_name === 'string' ? raw.full_name.slice(0, 80) : null,
    track_type: raw.track_type as TrackType,
    goal: raw.goal as Goal,
    sex: SEXES.has(raw.sex as Sex) ? (raw.sex as Sex) : null,
    age: isFiniteNum(raw.age, 12, 120) ? raw.age : null,
    height_cm: isFiniteNum(raw.height_cm, 80, 260) ? raw.height_cm : null,
    weight_kg: isFiniteNum(raw.weight_kg, 20, 400) ? raw.weight_kg : null,
    activity_level: ACTIVITIES.has(raw.activity_level as ActivityLevel)
      ? (raw.activity_level as ActivityLevel)
      : 'moderate',
    daily_calorie_goal: isFiniteNum(raw.daily_calorie_goal, 500, 10000) ? raw.daily_calorie_goal : null,
    daily_step_goal: isFiniteNum(raw.daily_step_goal, 500, 100000) ? raw.daily_step_goal : null,
    daily_water_goal_ml: isFiniteNum(raw.daily_water_goal_ml, 500, 15000) ? raw.daily_water_goal_ml : null,
    dietary_preference: DIETS.has(raw.dietary_preference as DietaryPreference)
      ? (raw.dietary_preference as DietaryPreference)
      : 'none',
    allergies,
    ai_consent: Boolean(raw.ai_consent),
    reminders_enabled: Boolean(raw.reminders_enabled),
    reminder_time: typeof raw.reminder_time === 'string' && /^\d{2}:\d{2}$/.test(raw.reminder_time)
      ? raw.reminder_time
      : '09:00',
    role: raw.role === 'admin' ? 'admin' : 'user',
    created_at: isValidIsoDate(raw.created_at) ? raw.created_at : new Date().toISOString(),
    updated_at: isValidIsoDate(raw.updated_at) ? raw.updated_at : new Date().toISOString(),
  };
}

function sanitizeMeal(raw: unknown): Meal | null {
  if (!isPlainRecord(raw)) return null;
  if (typeof raw.id !== 'string' || typeof raw.user_id !== 'string' || typeof raw.name !== 'string') return null;
  if (!isValidIsoDate(raw.logged_at)) return null;
  return {
    id: raw.id.slice(0, 80),
    user_id: raw.user_id.slice(0, 128),
    name: raw.name.slice(0, 160),
    brand: typeof raw.brand === 'string' ? raw.brand.slice(0, 100) : null,
    barcode: typeof raw.barcode === 'string' ? raw.barcode.slice(0, 64) : null,
    meal_type: MEAL_TYPES.has(raw.meal_type as MealType) ? (raw.meal_type as MealType) : 'snack',
    serving_g: isFiniteNum(raw.serving_g, 0, 10000) ? raw.serving_g : null,
    calories: isFiniteNum(raw.calories, 0, 20000) ? raw.calories : 0,
    protein_g: isFiniteNum(raw.protein_g, 0, 2000) ? raw.protein_g : 0,
    carbs_g: isFiniteNum(raw.carbs_g, 0, 2000) ? raw.carbs_g : 0,
    fat_g: isFiniteNum(raw.fat_g, 0, 2000) ? raw.fat_g : 0,
    fiber_g: isFiniteNum(raw.fiber_g, 0, 500) ? raw.fiber_g : 0,
    sugar_g: isFiniteNum(raw.sugar_g, 0, 2000) ? raw.sugar_g : 0,
    sodium_mg: isFiniteNum(raw.sodium_mg, 0, 50000) ? raw.sodium_mg : 0,
    nutri_score: typeof raw.nutri_score === 'string' ? raw.nutri_score.slice(0, 4) : null,
    safety_grade: typeof raw.safety_grade === 'string' ? raw.safety_grade.slice(0, 4) : null,
    additives_count: isFiniteNum(raw.additives_count, 0, 200) ? raw.additives_count : null,
    additives: Array.isArray(raw.additives)
      ? raw.additives.filter((a): a is string => typeof a === 'string').slice(0, 30)
      : undefined,
    safety_notes: Array.isArray(raw.safety_notes)
      ? raw.safety_notes.filter((n): n is string => typeof n === 'string').slice(0, 20)
      : undefined,
    logged_at: raw.logged_at,
  };
}

function sanitizeWorkout(raw: unknown): WorkoutEntry | null {
  if (!isPlainRecord(raw)) return null;
  if (typeof raw.id !== 'string' || typeof raw.name !== 'string') return null;
  const type = raw.type;
  const validType = type === 'strength' || type === 'cardio' || type === 'mobility' || type === 'walk' ? type : 'walk';
  return {
    id: raw.id.slice(0, 64),
    name: raw.name.slice(0, 100),
    duration_min: isFiniteNum(raw.duration_min, 1, 600) ? raw.duration_min : 20,
    calories_burned: isFiniteNum(raw.calories_burned, 0, 5000) ? raw.calories_burned : 0,
    type: validType,
    logged_at: isValidIsoDate(raw.logged_at) ? raw.logged_at : new Date().toISOString(),
  };
}

function sanitizeDailyLog(raw: unknown): DailyLog | null {
  if (!isPlainRecord(raw)) return null;
  if (typeof raw.id !== 'string' || typeof raw.user_id !== 'string') return null;
  if (typeof raw.log_date !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(raw.log_date)) return null;
  const workouts = Array.isArray(raw.workouts)
    ? raw.workouts.map(sanitizeWorkout).filter((w): w is WorkoutEntry => w !== null).slice(0, 25)
    : [];
  return {
    id: raw.id.slice(0, 64),
    user_id: raw.user_id.slice(0, 128),
    log_date: raw.log_date,
    weight_kg: isFiniteNum(raw.weight_kg, 20, 400) ? raw.weight_kg : null,
    steps: isFiniteNum(raw.steps, 0, 200000) ? raw.steps : 0,
    water_ml: isFiniteNum(raw.water_ml, 0, 20000) ? raw.water_ml : 0,
    sleep_hours: isFiniteNum(raw.sleep_hours, 0, 24) ? raw.sleep_hours : null,
    workouts,
    created_at: isValidIsoDate(raw.created_at) ? raw.created_at : new Date().toISOString(),
  };
}

function readProfilesMap(): Record<string, Profile> {
  const raw = readValidatedJson<Record<string, unknown>>(KEYS.PROFILES, {}, isPlainRecord);
  const out: Record<string, Profile> = {};
  for (const [k, v] of Object.entries(raw)) {
    const p = sanitizeProfile(v);
    if (p) out[k] = p;
  }
  return out;
}

function readMealsArray(): Meal[] {
  const raw = readValidatedJson<unknown[]>(KEYS.MEALS, [], Array.isArray);
  return raw.map(sanitizeMeal).filter((m): m is Meal => m !== null);
}

function readDailyLogsArray(): DailyLog[] {
  const raw = readValidatedJson<unknown[]>(KEYS.DAILY_LOGS, [], Array.isArray);
  return raw.map(sanitizeDailyLog).filter((l): l is DailyLog => l !== null);
}

// ---- Local Data Reset / Deletion ----

export function clearUserLocalData(userId: string): void {
  const profiles = readProfilesMap();
  delete profiles[userId];
  writeJson(KEYS.PROFILES, profiles);

  const meals = readMealsArray().filter((m) => m.user_id !== userId);
  writeJson(KEYS.MEALS, meals);

  const logs = readDailyLogsArray().filter((l) => l.user_id !== userId);
  writeJson(KEYS.DAILY_LOGS, logs);

  try {
    localStorage.removeItem(`syl_sync_outbox_v1_${userId}`);
  } catch {
    // Ignore storage errors
  }
}

export function clearAllAppLocalData(): void {
  try {
    const toRemove: string[] = [];
    for (let i = 0; i < localStorage.length; i++) {
      const k = localStorage.key(i);
      if (k && k.startsWith('syl_')) toRemove.push(k);
    }
    for (const k of toRemove) {
      localStorage.removeItem(k);
    }
  } catch {
    // Ignore storage errors
  }
}

export function replaceUserLocalCache(
  userId: string,
  data: { profile: Profile | null; meals: Meal[]; dailyLogs: DailyLog[] },
): void {
  if (data.profile) {
    upsertProfile(data.profile);
  }
  const otherMeals = readMealsArray().filter((m) => m.user_id !== userId);
  const validMeals = data.meals.map(sanitizeMeal).filter((m): m is Meal => m !== null);
  writeJson(KEYS.MEALS, [...otherMeals, ...validMeals]);

  const otherLogs = readDailyLogsArray().filter((l) => l.user_id !== userId);
  const validLogs = data.dailyLogs.map(sanitizeDailyLog).filter((l): l is DailyLog => l !== null);
  writeJson(KEYS.DAILY_LOGS, [...otherLogs, ...validLogs]);
}

// ---- Profiles ----

export function getProfile(userId: string): Profile | null {
  const profiles = readProfilesMap();
  return profiles[userId] ?? null;
}

export function upsertProfile(profile: Profile): Profile {
  const clean = sanitizeProfile(profile);
  if (!clean) throw new Error('Invalid profile data.');
  const profiles = readProfilesMap();
  profiles[clean.id] = clean;
  writeJson(KEYS.PROFILES, profiles);
  return clean;
}

// ---- Meals ----

export function getMeals(userId: string): Meal[] {
  return readMealsArray()
    .filter((m) => m.user_id === userId)
    .sort((a, b) => new Date(b.logged_at).getTime() - new Date(a.logged_at).getTime());
}

export function getMealsForDateRange(userId: string, fromDateYmd: string): Meal[] {
  return getMeals(userId).filter((m) => format(new Date(m.logged_at), 'yyyy-MM-dd') >= fromDateYmd);
}

export function addMeal(meal: Omit<Meal, 'id' | 'logged_at'> & { logged_at?: string }): Meal {
  const all = readMealsArray();
  const candidate: Meal = {
    ...meal,
    id: randomUuid(),
    logged_at: meal.logged_at ?? new Date().toISOString(),
  };
  const clean = sanitizeMeal(candidate);
  if (!clean) throw new Error('Invalid meal data.');
  all.push(clean);
  writeJson(KEYS.MEALS, all);
  return clean;
}

export function updateMeal(userId: string, mealId: string, patch: Partial<Meal>): Meal | null {
  const all = readMealsArray();
  const idx = all.findIndex((m) => m.id === mealId && m.user_id === userId);
  if (idx === -1) return null;
  const merged = sanitizeMeal({ ...all[idx], ...patch, id: all[idx].id, user_id: all[idx].user_id });
  if (!merged) return null;
  all[idx] = merged;
  writeJson(KEYS.MEALS, all);
  return all[idx];
}

export function deleteMeal(userId: string, mealId: string): void {
  const all = readMealsArray();
  writeJson(
    KEYS.MEALS,
    all.filter((m) => !(m.id === mealId && m.user_id === userId)),
  );
}

// ---- Daily Logs ----

export function getDailyLogs(userId: string, fromDateYmd?: string): DailyLog[] {
  return readDailyLogsArray()
    .filter((l) => l.user_id === userId && (!fromDateYmd || l.log_date >= fromDateYmd))
    .sort((a, b) => a.log_date.localeCompare(b.log_date));
}

export function getDailyLogForDate(userId: string, logDate: string): DailyLog | null {
  return readDailyLogsArray().find((l) => l.user_id === userId && l.log_date === logDate) ?? null;
}

export function upsertDailyLog(
  userId: string,
  logDate: string,
  patch: Partial<Omit<DailyLog, 'id' | 'user_id' | 'log_date' | 'created_at'>>,
): DailyLog {
  const all = readDailyLogsArray();
  const idx = all.findIndex((l) => l.user_id === userId && l.log_date === logDate);
  if (idx !== -1) {
    const merged = sanitizeDailyLog({
      ...all[idx],
      ...patch,
      id: all[idx].id,
      user_id: all[idx].user_id,
      log_date: all[idx].log_date,
    });
    if (!merged) throw new Error('Invalid daily log update.');
    all[idx] = merged;
    writeJson(KEYS.DAILY_LOGS, all);
    return all[idx];
  }
  const created = sanitizeDailyLog({
    id: `log_${randomHex(6)}`,
    user_id: userId,
    log_date: logDate,
    weight_kg: patch.weight_kg ?? null,
    steps: patch.steps ?? 0,
    water_ml: patch.water_ml ?? 0,
    sleep_hours: patch.sleep_hours ?? null,
    workouts: patch.workouts ?? [],
    created_at: new Date().toISOString(),
  });
  if (!created) throw new Error('Invalid daily log entry.');
  all.push(created);
  writeJson(KEYS.DAILY_LOGS, all);
  return created;
}

export function addWorkoutToDate(
  userId: string,
  logDate: string,
  workout: Omit<WorkoutEntry, 'id' | 'logged_at'>,
): DailyLog {
  const existing = getDailyLogForDate(userId, logDate);
  const nextWorkouts: WorkoutEntry[] = [
    ...(existing?.workouts ?? []),
    { ...workout, id: `wk_${randomHex(4)}`, logged_at: new Date().toISOString() },
  ];
  return upsertDailyLog(userId, logDate, { workouts: nextWorkouts });
}

// ---- Portfolio Demo Sandbox (clearly labelled, local-only, no fake auth) ----

export const DEMO_USER_ID = 'usr_demo_alex';

function isDemoMarker(v: unknown): v is { active: true; userId: string } {
  return isPlainRecord(v) && v.active === true && v.userId === DEMO_USER_ID;
}

export function getDemoPortfolioSession(): AppSession | null {
  const marker = readValidatedJson<{ active: true; userId: string } | null>(
    KEYS.DEMO_SESSION,
    null,
    (v): v is { active: true; userId: string } | null => v === null || isDemoMarker(v),
  );
  if (!marker) return null;
  return {
    userId: DEMO_USER_ID,
    email: 'demo@saveyourlife.portfolio',
    phone: null,
    fullName: 'Alex Rivera (Demo)',
    emailVerified: false,
    phoneVerified: false,
    isDemo: true,
  };
}

export function clearDemoPortfolioSession(): void {
  try {
    localStorage.removeItem(KEYS.DEMO_SESSION);
  } catch {
    // ignore
  }
}

export function activateDemoPortfolioSession(): AppSession {
  const existingProfile = getProfile(DEMO_USER_ID);
  if (!existingProfile) {
    const targets = computeTargets({
      sex: 'male',
      age: 28,
      heightCm: 176,
      weightKg: 74.5,
      activityLevel: 'moderate',
      goal: 'lose',
      trackType: 'gym',
    });

    upsertProfile({
      id: DEMO_USER_ID,
      email: 'demo@saveyourlife.portfolio',
      phone: null,
      full_name: 'Alex Rivera (Demo)',
      track_type: 'gym',
      goal: 'lose',
      sex: 'male',
      age: 28,
      height_cm: 176,
      weight_kg: 74.5,
      activity_level: 'moderate',
      daily_calorie_goal: targets.calories,
      daily_step_goal: targets.steps,
      daily_water_goal_ml: targets.waterMl,
      created_at: new Date().toISOString(),
      updated_at: new Date().toISOString(),
    });

    const existingLogs = getDailyLogs(DEMO_USER_ID);
    if (existingLogs.length === 0) {
      const sampleSteps = [7400, 9600, 8200, 10800, 6900, 9900, 6450];
      const sampleWeights = [75.4, 75.2, null, 75.0, 74.8, null, 74.5];
      const sampleWater = [2250, 2750, 2500, 3000, 2000, 2750, 1500];
      const sampleSleep = [7.0, 7.5, 6.8, 8.0, 7.2, 7.6, 7.4];

      for (let i = 6; i >= 0; i--) {
        const dayStr = format(subDays(new Date(), i), 'yyyy-MM-dd');
        const idx = 6 - i;
        upsertDailyLog(DEMO_USER_ID, dayStr, {
          steps: sampleSteps[idx],
          weight_kg: sampleWeights[idx],
          water_ml: sampleWater[idx],
          sleep_hours: sampleSleep[idx],
          workouts:
            idx % 2 === 0
              ? [
                  {
                    id: `wk_demo_${idx}`,
                    name: idx === 6 ? 'Morning Push Strength' : 'Upper Body & Core',
                    duration_min: 40,
                    calories_burned: 260,
                    type: 'strength',
                    logged_at: `${dayStr}T08:00:00`,
                  },
                ]
              : [],
        });

        if (i > 0) {
          addMeal({
            user_id: DEMO_USER_ID,
            name: 'Rolled oats with milk & almonds',
            brand: 'Whole food',
            barcode: null,
            meal_type: 'breakfast',
            serving_g: 250,
            calories: 380,
            protein_g: 15,
            carbs_g: 52,
            fat_g: 12,
            fiber_g: 7,
            sugar_g: 9,
            sodium_mg: 90,
            nutri_score: 'A',
            safety_grade: 'A',
            additives_count: 0,
            logged_at: `${dayStr}T08:45:00`,
          });
          addMeal({
            user_id: DEMO_USER_ID,
            name: 'Dal, 2 whole-wheat rotis & paneer',
            brand: 'Home cooked',
            barcode: null,
            meal_type: 'lunch',
            serving_g: 380,
            calories: 640,
            protein_g: 32,
            carbs_g: 70,
            fat_g: 24,
            fiber_g: 12,
            sugar_g: 5,
            sodium_mg: 620,
            nutri_score: 'A',
            safety_grade: 'A',
            additives_count: 0,
            logged_at: `${dayStr}T13:15:00`,
          });
          addMeal({
            user_id: DEMO_USER_ID,
            name: 'Grilled chicken bowl with rice',
            brand: 'Home cooked',
            barcode: null,
            meal_type: 'dinner',
            serving_g: 360,
            calories: 560,
            protein_g: 44,
            carbs_g: 58,
            fat_g: 14,
            fiber_g: 5,
            sugar_g: 3,
            sodium_mg: 540,
            nutri_score: 'A',
            safety_grade: 'A',
            additives_count: 0,
            logged_at: `${dayStr}T20:00:00`,
          });
        }
      }

      const todayStr = format(new Date(), 'yyyy-MM-dd');
      addMeal({
        user_id: DEMO_USER_ID,
        name: 'Greek yogurt & oats bowl',
        brand: 'Whole food',
        barcode: null,
        meal_type: 'breakfast',
        serving_g: 240,
        calories: 340,
        protein_g: 24,
        carbs_g: 40,
        fat_g: 8,
        fiber_g: 5,
        sugar_g: 8,
        sodium_mg: 95,
        nutri_score: 'A',
        safety_grade: 'A',
        additives_count: 0,
        logged_at: `${todayStr}T08:30:00`,
      });
      addMeal({
        user_id: DEMO_USER_ID,
        name: 'Tandoori chicken & brown rice',
        brand: 'Home cooked',
        barcode: null,
        meal_type: 'lunch',
        serving_g: 320,
        calories: 510,
        protein_g: 42,
        carbs_g: 48,
        fat_g: 13,
        fiber_g: 4,
        sugar_g: 2,
        sodium_mg: 560,
        nutri_score: 'A',
        safety_grade: 'A',
        additives_count: 0,
        logged_at: `${todayStr}T13:10:00`,
      });
    }
  }

  writeJson(KEYS.DEMO_SESSION, { active: true, userId: DEMO_USER_ID });
  return getDemoPortfolioSession()!;
}
