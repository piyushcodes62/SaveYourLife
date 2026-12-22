import { format } from 'date-fns';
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

// ---------------------------------------------------------------------------
// Hardened Local-First Health Data Store (browser localStorage)
// - Stores ONLY local health/nutrition logs and profile preferences.
// - Real user authentication, sessions, email verification, and password resets are
//   managed server-side (/api/auth -> Supabase Auth), NEVER in localStorage.
// - Browser storage is unencrypted and accessible to same-origin scripts; all reads
//   are validated at runtime and sanitized against prototype-pollution keys.
// ---------------------------------------------------------------------------

const KEYS = {
  PROFILES: 'syl_profiles_v2',
  MEALS: 'syl_meals_v2',
  DAILY_LOGS: 'syl_daily_logs_v2',
} as const;

const LEGACY_UNSAFE_KEYS = [
  'syl_users_v2',
  'syl_session_v2',
  'syl_otps_v2',
  'syl_app_settings_v2',
  'syl_demo_session_v1',
] as const;

const RETIRED_DEMO_USER_ID = 'usr_demo_alex';

const FORBIDDEN_KEYS = new Set(['__proto__', 'constructor', 'prototype']);

export interface AppSession {
  userId: string;
  email: string;
  fullName: string | null;
  emailVerified: boolean;
}

export function purgeLegacyUnsafeStorage(): void {
  try {
    for (const k of LEGACY_UNSAFE_KEYS) {
      localStorage.removeItem(k);
    }
    // Scrub any profile/log data left behind by the retired local demo profile.
    const profiles = readProfilesMap();
    if (RETIRED_DEMO_USER_ID in profiles) {
      delete profiles[RETIRED_DEMO_USER_ID];
      writeJson(KEYS.PROFILES, profiles);
    }
    const meals = readMealsArray();
    if (meals.some((m) => m.user_id === RETIRED_DEMO_USER_ID)) {
      writeJson(
        KEYS.MEALS,
        meals.filter((m) => m.user_id !== RETIRED_DEMO_USER_ID),
      );
    }
    const logs = readDailyLogsArray();
    if (logs.some((l) => l.user_id === RETIRED_DEMO_USER_ID)) {
      writeJson(
        KEYS.DAILY_LOGS,
        logs.filter((l) => l.user_id !== RETIRED_DEMO_USER_ID),
      );
    }
    localStorage.removeItem(`syl_sync_outbox_v1_${RETIRED_DEMO_USER_ID}`);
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
    reminder_time: typeof raw.reminder_time === 'string' && /^([01]\d|2[0-3]):[0-5]\d$/.test(raw.reminder_time)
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

/**
 * Removes all locally cached health data that belongs to any user other than
 * `userId`. Called when a session is established so a shared device never
 * retains a previous account's health records after an account switch.
 */
export function pruneLocalDataExceptUser(userId: string): void {
  try {
    const profiles = readProfilesMap();
    const kept: Record<string, Profile> = {};
    if (profiles[userId]) kept[userId] = profiles[userId];
    writeJson(KEYS.PROFILES, kept);
    writeJson(KEYS.MEALS, readMealsArray().filter((m) => m.user_id === userId));
    writeJson(KEYS.DAILY_LOGS, readDailyLogsArray().filter((l) => l.user_id === userId));

    const ownOutboxKey = `syl_sync_outbox_v1_${userId}`;
    const staleKeys: string[] = [];
    for (let i = 0; i < localStorage.length; i++) {
      const k = localStorage.key(i);
      if (k && k.startsWith('syl_sync_outbox_v1_') && k !== ownOutboxKey) staleKeys.push(k);
    }
    for (const k of staleKeys) localStorage.removeItem(k);
  } catch {
    // Ignore storage access errors in restricted browser contexts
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
  // The server payload is authoritative for this user's cached slice: replace
  // it even when the server returns an empty history.
  const profiles = readProfilesMap();
  delete profiles[userId];
  if (data.profile) {
    const cleanProfile = sanitizeProfile(data.profile);
    if (cleanProfile && cleanProfile.id === userId) profiles[userId] = cleanProfile;
  }
  writeJson(KEYS.PROFILES, profiles);

  const otherMeals = readMealsArray().filter((m) => m.user_id !== userId);
  const validMeals = data.meals
    .map(sanitizeMeal)
    .filter((m): m is Meal => m !== null && m.user_id === userId);
  writeJson(KEYS.MEALS, [...otherMeals, ...validMeals]);

  const otherLogs = readDailyLogsArray().filter((l) => l.user_id !== userId);
  const validLogs = data.dailyLogs
    .map(sanitizeDailyLog)
    .filter((l): l is DailyLog => l !== null && l.user_id === userId);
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
