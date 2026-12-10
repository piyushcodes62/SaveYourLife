import { format, subDays } from 'date-fns';
import type { DailyLog, Meal, Profile, WorkoutEntry } from './types';
import { computeTargets } from './nutrition';

// ---------------------------------------------------------------------------
// Local-first persistent data store (localStorage) with multi-user auth,
// salted SHA-256 password hashing, OTP password recovery (email or phone),
// and one-click realistic demo account seeding.
// ---------------------------------------------------------------------------

const KEYS = {
  USERS: 'syl_users_v2',
  SESSION: 'syl_session_v2',
  PROFILES: 'syl_profiles_v2',
  MEALS: 'syl_meals_v2',
  DAILY_LOGS: 'syl_daily_logs_v2',
  OTPS: 'syl_otps_v2',
  SETTINGS: 'syl_app_settings_v2',
} as const;

export interface StoredUser {
  id: string;
  email: string;
  phone: string | null;
  fullName: string | null;
  salt: string;
  passwordHash: string;
  createdAt: string;
}

export interface LocalSession {
  userId: string;
  email: string;
  phone: string | null;
  signedInAt: string;
}

interface OtpRecord {
  userId: string;
  channel: 'email' | 'phone';
  target: string;
  code: string;
  expiresAt: number;
  attempts: number;
  verified: boolean;
}

export interface AppSettings {
  groqApiKey?: string;
  usdaApiKey?: string;
}

function readJson<T>(key: string, fallback: T): T {
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return fallback;
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

function writeJson<T>(key: string, value: T): void {
  localStorage.setItem(key, JSON.stringify(value));
}

function normalizeEmail(email: string): string {
  return email.trim().toLowerCase();
}

export function normalizePhone(phone: string): string {
  return phone.replace(/[^\d+]/g, '');
}

function randomHex(bytes = 12): string {
  const arr = new Uint8Array(bytes);
  crypto.getRandomValues(arr);
  return Array.from(arr, (b) => b.toString(16).padStart(2, '0')).join('');
}

async function hashPassword(password: string, salt: string): Promise<string> {
  const input = `${salt}:${password}`;
  if (typeof crypto !== 'undefined' && crypto.subtle) {
    const encoded = new TextEncoder().encode(input);
    const digest = await crypto.subtle.digest('SHA-256', encoded);
    return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, '0')).join('');
  }
  // Safe deterministic fallback if subtle is unavailable in non-secure context
  let h = 2166136261;
  for (let i = 0; i < input.length; i++) {
    h ^= input.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return (h >>> 0).toString(16);
}

// ---- Settings (optional external API keys) ----

export function getAppSettings(): AppSettings {
  return readJson<AppSettings>(KEYS.SETTINGS, {});
}

export function saveAppSettings(patch: Partial<AppSettings>): AppSettings {
  const next = { ...getAppSettings(), ...patch };
  writeJson(KEYS.SETTINGS, next);
  return next;
}

// ---- Auth & OTP Password Reset ----

export function getSession(): LocalSession | null {
  return readJson<LocalSession | null>(KEYS.SESSION, null);
}

export function signOutLocal(): void {
  localStorage.removeItem(KEYS.SESSION);
}

export async function registerLocalUser(params: {
  fullName: string;
  email: string;
  phone?: string;
  password: string;
}): Promise<{ user: StoredUser; session: LocalSession }> {
  const email = normalizeEmail(params.email);
  const phone = params.phone?.trim() ? normalizePhone(params.phone) : null;
  if (!email || !email.includes('@')) throw new Error('Enter a valid email address.');
  if (params.password.length < 8) throw new Error('Password must be at least 8 characters.');

  const users = readJson<StoredUser[]>(KEYS.USERS, []);
  if (users.some((u) => u.email === email)) {
    throw new Error('An account with this email already exists. Try signing in instead.');
  }
  if (phone && users.some((u) => u.phone === phone)) {
    throw new Error('An account with this phone number already exists.');
  }

  const salt = randomHex(12);
  const passwordHash = await hashPassword(params.password, salt);
  const user: StoredUser = {
    id: `usr_${randomHex(8)}`,
    email,
    phone,
    fullName: params.fullName.trim() || null,
    salt,
    passwordHash,
    createdAt: new Date().toISOString(),
  };

  users.push(user);
  writeJson(KEYS.USERS, users);

  const session: LocalSession = {
    userId: user.id,
    email: user.email,
    phone: user.phone,
    signedInAt: new Date().toISOString(),
  };
  writeJson(KEYS.SESSION, session);
  return { user, session };
}

export async function signInLocalUser(identifier: string, password: string): Promise<LocalSession> {
  const raw = identifier.trim();
  const isEmail = raw.includes('@');
  const normEmail = normalizeEmail(raw);
  const normPhone = normalizePhone(raw);

  const users = readJson<StoredUser[]>(KEYS.USERS, []);
  const user = users.find((u) => (isEmail ? u.email === normEmail : u.phone && u.phone === normPhone));
  if (!user) throw new Error('Account not found. Check your email/phone or create an account.');

  const hash = await hashPassword(password, user.salt);
  if (hash !== user.passwordHash) throw new Error('Incorrect password. Use Forgot password if needed.');

  const session: LocalSession = {
    userId: user.id,
    email: user.email,
    phone: user.phone,
    signedInAt: new Date().toISOString(),
  };
  writeJson(KEYS.SESSION, session);
  return session;
}

export function requestPasswordOtp(channel: 'email' | 'phone', target: string): {
  code: string;
  maskedTarget: string;
  expiresInSeconds: number;
} {
  const cleanTarget = channel === 'email' ? normalizeEmail(target) : normalizePhone(target);
  if (!cleanTarget) {
    throw new Error(channel === 'email' ? 'Enter your registered email.' : 'Enter your registered phone number.');
  }

  const users = readJson<StoredUser[]>(KEYS.USERS, []);
  const user = users.find((u) => (channel === 'email' ? u.email === cleanTarget : u.phone === cleanTarget));
  if (!user) {
    throw new Error(
      channel === 'email'
        ? 'No local account found with that email address.'
        : 'No local account found with that phone number.',
    );
  }

  // Generate 6-digit numeric OTP
  const arr = new Uint32Array(1);
  crypto.getRandomValues(arr);
  const code = String(100000 + (arr[0] % 900000));

  const otps = readJson<Record<string, OtpRecord>>(KEYS.OTPS, {});
  const expiresInSeconds = 300;
  otps[`${channel}:${cleanTarget}`] = {
    userId: user.id,
    channel,
    target: cleanTarget,
    code,
    expiresAt: Date.now() + expiresInSeconds * 1000,
    attempts: 0,
    verified: false,
  };
  writeJson(KEYS.OTPS, otps);

  const maskedTarget =
    channel === 'email'
      ? cleanTarget.replace(/(^.).*(@.*$)/, '$1***$2')
      : cleanTarget.replace(/.(?=.{4})/g, '*');

  return { code, maskedTarget, expiresInSeconds };
}

export function verifyPasswordOtp(channel: 'email' | 'phone', target: string, enteredCode: string): boolean {
  const cleanTarget = channel === 'email' ? normalizeEmail(target) : normalizePhone(target);
  const otps = readJson<Record<string, OtpRecord>>(KEYS.OTPS, {});
  const key = `${channel}:${cleanTarget}`;
  const rec = otps[key];

  if (!rec) throw new Error('No verification code requested. Please request a new OTP.');
  if (Date.now() > rec.expiresAt) throw new Error('This OTP has expired. Please request a new code.');
  if (rec.attempts >= 5) throw new Error('Too many incorrect attempts. Request a new OTP.');

  if (enteredCode.trim() !== rec.code) {
    rec.attempts += 1;
    otps[key] = rec;
    writeJson(KEYS.OTPS, otps);
    throw new Error(`Invalid OTP. ${5 - rec.attempts} attempt(s) remaining.`);
  }

  rec.verified = true;
  otps[key] = rec;
  writeJson(KEYS.OTPS, otps);
  return true;
}

export async function resetPasswordWithOtp(params: {
  channel: 'email' | 'phone';
  target: string;
  code: string;
  newPassword: string;
}): Promise<LocalSession> {
  if (params.newPassword.length < 8) {
    throw new Error('New password must be at least 8 characters.');
  }
  const cleanTarget = params.channel === 'email' ? normalizeEmail(params.target) : normalizePhone(params.target);
  const otps = readJson<Record<string, OtpRecord>>(KEYS.OTPS, {});
  const key = `${params.channel}:${cleanTarget}`;
  const rec = otps[key];

  if (!rec || !rec.verified || rec.code !== params.code.trim()) {
    throw new Error('OTP verification required before resetting password.');
  }
  if (Date.now() > rec.expiresAt) {
    throw new Error('OTP session expired. Request a new verification code.');
  }

  const users = readJson<StoredUser[]>(KEYS.USERS, []);
  const idx = users.findIndex((u) => u.id === rec.userId);
  if (idx === -1) throw new Error('Account not found.');

  const salt = randomHex(12);
  const passwordHash = await hashPassword(params.newPassword, salt);
  users[idx] = { ...users[idx], salt, passwordHash };
  writeJson(KEYS.USERS, users);

  delete otps[key];
  writeJson(KEYS.OTPS, otps);

  const session: LocalSession = {
    userId: users[idx].id,
    email: users[idx].email,
    phone: users[idx].phone,
    signedInAt: new Date().toISOString(),
  };
  writeJson(KEYS.SESSION, session);
  return session;
}

// ---- Profiles ----

export function getProfile(userId: string): Profile | null {
  const profiles = readJson<Record<string, Profile>>(KEYS.PROFILES, {});
  return profiles[userId] ?? null;
}

export function upsertProfile(profile: Profile): Profile {
  const profiles = readJson<Record<string, Profile>>(KEYS.PROFILES, {});
  profiles[profile.id] = profile;
  writeJson(KEYS.PROFILES, profiles);
  return profile;
}

// ---- Meals ----

export function getMeals(userId: string): Meal[] {
  const all = readJson<Meal[]>(KEYS.MEALS, []);
  return all
    .filter((m) => m.user_id === userId)
    .sort((a, b) => new Date(b.logged_at).getTime() - new Date(a.logged_at).getTime());
}

export function getMealsForDateRange(userId: string, fromDateYmd: string): Meal[] {
  return getMeals(userId).filter((m) => format(new Date(m.logged_at), 'yyyy-MM-dd') >= fromDateYmd);
}

export function addMeal(meal: Omit<Meal, 'id' | 'logged_at'> & { logged_at?: string }): Meal {
  const all = readJson<Meal[]>(KEYS.MEALS, []);
  const created: Meal = {
    ...meal,
    id: `meal_${randomHex(6)}`,
    logged_at: meal.logged_at ?? new Date().toISOString(),
  };
  all.push(created);
  writeJson(KEYS.MEALS, all);
  return created;
}

export function updateMeal(userId: string, mealId: string, patch: Partial<Meal>): Meal | null {
  const all = readJson<Meal[]>(KEYS.MEALS, []);
  const idx = all.findIndex((m) => m.id === mealId && m.user_id === userId);
  if (idx === -1) return null;
  all[idx] = { ...all[idx], ...patch };
  writeJson(KEYS.MEALS, all);
  return all[idx];
}

export function deleteMeal(userId: string, mealId: string): void {
  const all = readJson<Meal[]>(KEYS.MEALS, []);
  writeJson(
    KEYS.MEALS,
    all.filter((m) => !(m.id === mealId && m.user_id === userId)),
  );
}

// ---- Daily Logs ----

export function getDailyLogs(userId: string, fromDateYmd?: string): DailyLog[] {
  const all = readJson<DailyLog[]>(KEYS.DAILY_LOGS, []);
  return all
    .filter((l) => l.user_id === userId && (!fromDateYmd || l.log_date >= fromDateYmd))
    .sort((a, b) => a.log_date.localeCompare(b.log_date));
}

export function getDailyLogForDate(userId: string, logDate: string): DailyLog | null {
  const all = readJson<DailyLog[]>(KEYS.DAILY_LOGS, []);
  return all.find((l) => l.user_id === userId && l.log_date === logDate) ?? null;
}

export function upsertDailyLog(
  userId: string,
  logDate: string,
  patch: Partial<Omit<DailyLog, 'id' | 'user_id' | 'log_date' | 'created_at'>>,
): DailyLog {
  const all = readJson<DailyLog[]>(KEYS.DAILY_LOGS, []);
  const idx = all.findIndex((l) => l.user_id === userId && l.log_date === logDate);
  if (idx !== -1) {
    all[idx] = { ...all[idx], ...patch };
    writeJson(KEYS.DAILY_LOGS, all);
    return all[idx];
  }
  const created: DailyLog = {
    id: `log_${randomHex(6)}`,
    user_id: userId,
    log_date: logDate,
    weight_kg: patch.weight_kg ?? null,
    steps: patch.steps ?? 0,
    water_ml: patch.water_ml ?? 0,
    sleep_hours: patch.sleep_hours ?? null,
    workouts: patch.workouts ?? [],
    created_at: new Date().toISOString(),
  };
  all.push(created);
  writeJson(KEYS.DAILY_LOGS, all);
  return created;
}

export function addWorkoutToDate(userId: string, logDate: string, workout: Omit<WorkoutEntry, 'id' | 'logged_at'>): DailyLog {
  const existing = getDailyLogForDate(userId, logDate);
  const nextWorkouts: WorkoutEntry[] = [
    ...(existing?.workouts ?? []),
    { ...workout, id: `wk_${randomHex(4)}`, logged_at: new Date().toISOString() },
  ];
  return upsertDailyLog(userId, logDate, { workouts: nextWorkouts });
}

// ---- Demo Account Seeder ----

export async function loginOrSeedDemoAccount(): Promise<LocalSession> {
  const demoEmail = 'alex@saveyourlife.local';
  const demoPhone = '+15550199999';
  const users = readJson<StoredUser[]>(KEYS.USERS, []);
  let demoUser = users.find((u) => u.email === demoEmail);

  if (!demoUser) {
    const salt = randomHex(12);
    const passwordHash = await hashPassword('DemoPass123!', salt);
    demoUser = {
      id: 'usr_demo_alex',
      email: demoEmail,
      phone: demoPhone,
      fullName: 'Alex Rivera',
      salt,
      passwordHash,
      createdAt: new Date().toISOString(),
    };
    users.push(demoUser);
    writeJson(KEYS.USERS, users);
  }

  const existingProfile = getProfile(demoUser.id);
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
      id: demoUser.id,
      email: demoUser.email,
      phone: demoUser.phone,
      full_name: 'Alex Rivera',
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

    // Seed 7 days of realistic activity + meals
    const existingLogs = getDailyLogs(demoUser.id);
    if (existingLogs.length === 0) {
      const sampleSteps = [7400, 9600, 8200, 10800, 6900, 9900, 6450];
      const sampleWeights = [75.4, 75.2, null, 75.0, 74.8, null, 74.5];
      const sampleWater = [2250, 2750, 2500, 3000, 2000, 2750, 1500];
      const sampleSleep = [7.0, 7.5, 6.8, 8.0, 7.2, 7.6, 7.4];

      for (let i = 6; i >= 0; i--) {
        const dayStr = format(subDays(new Date(), i), 'yyyy-MM-dd');
        const idx = 6 - i;
        upsertDailyLog(demoUser.id, dayStr, {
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

        // Meals for each past day
        if (i > 0) {
          addMeal({
            user_id: demoUser.id,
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
            user_id: demoUser.id,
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
            user_id: demoUser.id,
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

      // Today's initial meals
      const todayStr = format(new Date(), 'yyyy-MM-dd');
      addMeal({
        user_id: demoUser.id,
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
        user_id: demoUser.id,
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

  const session: LocalSession = {
    userId: demoUser.id,
    email: demoUser.email,
    phone: demoUser.phone,
    signedInAt: new Date().toISOString(),
  };
  writeJson(KEYS.SESSION, session);
  return session;
}
