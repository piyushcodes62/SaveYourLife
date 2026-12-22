import test from 'node:test';
import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';

// Vite resolves extensionless relative imports; Node's native TypeScript runner
// needs the explicit .ts extension. Register the hook before dynamically
// importing the client modules under test.
registerHooks({
  resolve(specifier, context, nextResolve) {
    try {
      return nextResolve(specifier, context);
    } catch (err) {
      if ((specifier.startsWith('./') || specifier.startsWith('../')) && !/\.[a-z]+$/i.test(specifier)) {
        return nextResolve(`${specifier}.ts`, context);
      }
      throw err;
    }
  },
});

const nutrition = await import('../src/lib/nutrition.ts');
const labelParser = await import('../src/lib/labelParser.ts');
const productGuidance = await import('../src/lib/productGuidance.ts');
const coach = await import('../src/lib/coach.ts');
const storage = await import('../src/lib/storage.ts');
const sync = await import('../src/lib/sync.ts');

type Profile = import('../src/lib/types.ts').Profile;
type Meal = import('../src/lib/types.ts').Meal;
type DailyLog = import('../src/lib/types.ts').DailyLog;
type FoodProduct = import('../src/lib/types.ts').FoodProduct;
type EntitlementsState = import('../src/lib/types.ts').EntitlementsState;

class MemoryStorage implements Storage {
  private map = new Map<string, string>();
  get length(): number {
    return this.map.size;
  }
  clear(): void {
    this.map.clear();
  }
  getItem(key: string): string | null {
    return this.map.has(key) ? (this.map.get(key) as string) : null;
  }
  key(index: number): string | null {
    return Array.from(this.map.keys())[index] ?? null;
  }
  removeItem(key: string): void {
    this.map.delete(key);
  }
  setItem(key: string, value: string): void {
    this.map.set(key, String(value));
  }
}

function makeProfile(id: string, overrides: Partial<Profile> = {}): Profile {
  return {
    id,
    email: `${id}@example.com`,
    full_name: id,
    track_type: 'no_gym',
    goal: 'maintain',
    sex: 'female',
    age: 28,
    height_cm: 165,
    weight_kg: 60,
    activity_level: 'moderate',
    daily_calorie_goal: 2000,
    daily_step_goal: 8000,
    daily_water_goal_ml: 2500,
    dietary_preference: 'none',
    allergies: [],
    ai_consent: false,
    reminders_enabled: false,
    reminder_time: '09:00',
    role: 'user',
    created_at: '2026-01-01T00:00:00.000Z',
    updated_at: '2026-01-01T00:00:00.000Z',
    ...overrides,
  };
}

function makeMeal(id: string, userId: string, name = 'Oats'): Meal {
  return {
    id,
    user_id: userId,
    name,
    brand: null,
    barcode: null,
    meal_type: 'breakfast',
    serving_g: 100,
    calories: 150,
    protein_g: 5,
    carbs_g: 27,
    fat_g: 3,
    fiber_g: 4,
    sugar_g: 1,
    sodium_mg: 10,
    nutri_score: 'A',
    safety_grade: 'A',
    additives_count: 0,
    logged_at: '2026-01-02T08:00:00.000Z',
  };
}

function makeLog(id: string, userId: string, logDate = '2026-01-02'): DailyLog {
  return {
    id,
    user_id: userId,
    log_date: logDate,
    weight_kg: 60,
    steps: 5000,
    water_ml: 1500,
    sleep_hours: 7,
    workouts: [],
    created_at: '2026-01-02T00:00:00.000Z',
  };
}

function makeEntitlements(): EntitlementsState {
  return {
    plan: 'free',
    status: 'active',
    billingCycle: null,
    currentPeriodEnd: null,
    cancelAtPeriodEnd: false,
    limits: {
      aiCoachDailyLimit: 5,
      historyDaysLimit: 14,
      savedFoodsLimit: 0,
      weeklyMonthlyReports: false,
      mealPlanner: false,
      advancedAnalytics: false,
      reportExport: false,
    },
  };
}

function makeProduct(overrides: Partial<FoodProduct> = {}): FoodProduct {
  return {
    name: 'Test Snack',
    brand: 'TestCo',
    barcode: '1234567890123',
    servingG: 100,
    perServing: { calories: 200, protein: 5, carbs: 25, fat: 8, fiber: 2, sugar: 4, sodium: 400 },
    nutriScore: 'C',
    ingredientsText: 'rice, salt',
    additives: [],
    safetyGrade: 'C',
    safetyNotes: [],
    ...overrides,
  };
}

// ---------------------------------------------------------------------------
// Phase 7: nutrition safety and energy estimates
// ---------------------------------------------------------------------------

test('Nutrition: adolescents use FAO/WHO/UNU BMR, growth-safe floors, and expose sodiumOptimal', () => {
  const female15 = nutrition.computeTargets({
    sex: 'female',
    age: 15,
    heightCm: 160,
    weightKg: 50,
    activityLevel: 'moderate',
    goal: 'maintain',
    trackType: 'no_gym',
  });
  // 12.2 * 50 + 746 = 1356
  assert.equal(female15.bmr, 1356);
  assert.match(female15.formulaNote, /FAO\/WHO\/UNU/);
  assert.equal(female15.tdee, Math.round(1356 * 1.55));
  assert.equal(female15.sodiumLimit, 2300);
  assert.equal(female15.sodiumOptimal, 1500);

  const male16 = nutrition.computeTargets({
    sex: 'male',
    age: 16,
    heightCm: 175,
    weightKg: 60,
    activityLevel: 'light',
    goal: 'maintain',
    trackType: 'no_gym',
  });
  // 17.5 * 60 + 651 = 1701
  assert.equal(male16.bmr, 1701);
  assert.match(male16.formulaNote, /FAO\/WHO\/UNU/);

  const other16 = nutrition.computeTargets({
    sex: 'other',
    age: 16,
    heightCm: 170,
    weightKg: 60,
    activityLevel: 'light',
    goal: 'maintain',
    trackType: 'no_gym',
  });
  // Midpoint of 1701 and 1478 = 1589.5 -> 1590
  assert.equal(other16.bmr, Math.round((17.5 * 60 + 651 + 12.2 * 60 + 746) / 2));

  // 15-year-old cutting: 2102 TDEE - 250 deficit = 1852 -> 1850, above the 1,800 floor.
  const female15Lose = nutrition.computeTargets({
    sex: 'female',
    age: 15,
    heightCm: 160,
    weightKg: 50,
    activityLevel: 'moderate',
    goal: 'lose',
    trackType: 'no_gym',
  });
  assert.equal(female15Lose.calories, 1850);

  // 13-year-old sedentary cutting is clamped to the 1,600 floor.
  const female13Lose = nutrition.computeTargets({
    sex: 'female',
    age: 13,
    heightCm: 155,
    weightKg: 45,
    activityLevel: 'sedentary',
    goal: 'lose',
    trackType: 'no_gym',
  });
  assert.equal(female13Lose.bmr, Math.round(12.2 * 45 + 746));
  assert.equal(female13Lose.calories, 1600);

  // Adults use Mifflin-St Jeor.
  const adultMale = nutrition.computeTargets({
    sex: 'male',
    age: 28,
    heightCm: 175,
    weightKg: 70,
    activityLevel: 'moderate',
    goal: 'lose',
    trackType: 'no_gym',
  });
  assert.equal(adultMale.bmr, 1659);
  assert.match(adultMale.formulaNote, /Mifflin-St Jeor/);
  assert.equal(adultMale.calories, 2070); // 1658.75 * 1.55 - 500 = 2071.06 -> 2070
});

test('Nutrition: goal adjustment helpers reflect the actual target gap and BMR equation', () => {
  const teenLose = nutrition.computeTargets({
    sex: 'male',
    age: 16,
    heightCm: 165,
    weightKg: 55,
    activityLevel: 'moderate',
    goal: 'lose',
    trackType: 'no_gym',
  });
  // 17.5 * 55 + 651 = 1613.5 -> 1614; TDEE 2501; 2250 target => growth-safe 250 kcal gap.
  assert.equal(teenLose.tdee, 2501);
  assert.equal(teenLose.calories, 2250);
  assert.equal(nutrition.calorieDeficit(teenLose), 250);
  assert.match(teenLose.equation, /FAO\/WHO\/UNU/);

  // The 1,600 kcal floor raises the target to/above TDEE: never advertise a deficit.
  const teenFloor = nutrition.computeTargets({
    sex: 'female',
    age: 13,
    heightCm: 155,
    weightKg: 45,
    activityLevel: 'sedentary',
    goal: 'lose',
    trackType: 'no_gym',
  });
  assert.equal(teenFloor.calories, 1600);
  assert.equal(nutrition.calorieDeficit(teenFloor), 0);

  const adultLose = nutrition.computeTargets({
    sex: 'male',
    age: 28,
    heightCm: 175,
    weightKg: 70,
    activityLevel: 'moderate',
    goal: 'lose',
    trackType: 'no_gym',
  });
  assert.equal(adultLose.equation, 'Mifflin-St Jeor');
  assert.equal(nutrition.calorieDeficit(adultLose), 500);

  const adultGain = nutrition.computeTargets({
    sex: 'male',
    age: 28,
    heightCm: 175,
    weightKg: 70,
    activityLevel: 'moderate',
    goal: 'gain',
    trackType: 'no_gym',
  });
  assert.equal(nutrition.calorieSurplus(adultGain), 300);
  assert.equal(nutrition.calorieDeficit(adultGain), 0);
});

test('Nutrition: burned estimate equals resting energy + step energy + logged workouts', () => {
  const profile = makeProfile('u1', {
    sex: 'male',
    age: 28,
    height_cm: 175,
    weight_kg: 70,
  });
  // Mifflin BMR 1658.75 + 10000 * 70 * 0.0005 (350) + 200 = 2208.75 -> 2209
  assert.equal(nutrition.estimateCaloriesBurned(profile, 10000, 200), 2209);
  assert.equal(nutrition.estimateCaloriesBurned(profile, 0, 0), 1659);
  assert.equal(nutrition.estimateCaloriesBurned(profile, -500, -100), 1659);
  assert.equal(nutrition.estimateCaloriesBurned(makeProfile('u2', { sex: null }), 1000, 0), null);
  assert.equal(nutrition.estimateCaloriesBurned(null, 1000, 0), null);
});

// ---------------------------------------------------------------------------
// Phase 7: label parsing and product guidance copy
// ---------------------------------------------------------------------------

test('Label parser: kJ-only energy converts to kcal, sodium handles mg/g, ingredients stop before allergens', () => {
  const kj = labelParser.parseLabelText('Energy 840 kJ Protein 5 g');
  assert.equal(kj.calories, 200.8);
  assert.equal(kj.protein, 5);

  const kcalPreferred = labelParser.parseLabelText('Energy 840 kJ (200 kcal)');
  assert.equal(kcalPreferred.calories, 200);

  const spacedKj = labelParser.parseLabelText('Energy 418 k J');
  assert.equal(spacedKj.calories, 99.9);

  assert.equal(labelParser.parseLabelText('Sodium 480mg').sodium, 480);
  assert.equal(labelParser.parseLabelText('Sodium 1.2g').sodium, 1200);
  assert.equal(labelParser.parseLabelText('Sodium (g) 0.45').sodium, 450);
  assert.equal(labelParser.parseLabelText('Sodium (mg) 320').sodium, 320);
  assert.equal(labelParser.parseLabelText('Sodium 250').sodium, 250);

  const ingredients = labelParser.parseLabelText(
    'Test Chips. Ingredients: potato, sunflower oil, salt. Contains: milk. Nutrition Typical values per 100g: Energy 500 kcal',
  );
  assert.equal(ingredients.ingredients, 'potato, sunflower oil, salt.');

  const storageStop = labelParser.parseLabelText(
    'Ingredients: oats, sugar, almonds, salt Storage: cool dry place Nutrition Energy 400 kcal',
  );
  assert.equal(storageStop.ingredients, 'oats, sugar, almonds, salt');
  assert.equal(storageStop.calories, 400);
});

test('Product guidance: high-sodium warning starts at 20% of the 2,300mg limit and references 1,500mg ideal', () => {
  const profile = makeProfile('u1');
  const low = productGuidance.buildProductInstructionCards(
    makeProduct({ perServing: { calories: 200, protein: 5, carbs: 25, fat: 8, fiber: 2, sugar: 4, sodium: 400 } }),
    profile,
  );
  assert.equal(low[0].instructions.some((line) => /High sodium/i.test(line)), false);

  const below = productGuidance.buildProductInstructionCards(
    makeProduct({ perServing: { calories: 200, protein: 5, carbs: 25, fat: 8, fiber: 2, sugar: 4, sodium: 440 } }),
    profile,
  );
  assert.equal(below[0].instructions.some((line) => /High sodium/i.test(line)), false);

  const high = productGuidance.buildProductInstructionCards(
    makeProduct({ perServing: { calories: 200, protein: 5, carbs: 25, fat: 8, fiber: 2, sugar: 4, sodium: 500 } }),
    profile,
  );
  const note = high[0].instructions.find((line) => /High sodium/i.test(line)) ?? '';
  assert.match(note, /500mg/);
  assert.match(note, /2300mg daily upper limit/);
  assert.match(note, /1500mg/);
});

test('Coach client: 429 and local fallback responses degrade gracefully and keep quota metadata', async () => {
  const originalFetch = globalThis.fetch;
  const ctx = { profile: makeProfile('u1'), todayMeals: [], todayLog: null, recentLogs: [] };
  try {
    globalThis.fetch = (async () =>
      new Response(
        JSON.stringify({ error: 'Daily Free AI Coach limit (5/day) reached.', plan: 'free', quota: { used: 5, limit: 5, remaining: 0 } }),
        { status: 429, headers: { 'Content-Type': 'application/json' } },
      )) as typeof fetch;
    const limited = await coach.askCoach('What should I eat?', [], ctx);
    assert.equal(limited.mode, 'local');
    assert.equal(limited.quotaExceeded, true);
    assert.equal(limited.reply, 'Daily Free AI Coach limit (5/day) reached.');
    assert.deepEqual(limited.quota, { used: 5, limit: 5, remaining: 0, plan: 'free' });

    globalThis.fetch = (async () =>
      new Response(
        JSON.stringify({
          mode: 'local',
          liveAiEnabled: false,
          reply: null,
          fallback: true,
          plan: 'free',
          quota: { used: 0, limit: 5, remaining: 5 },
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      )) as typeof fetch;
    const fallback = await coach.askCoach('Check the label please', [], ctx);
    assert.equal(fallback.mode, 'local');
    assert.equal(fallback.quotaExceeded, undefined);
    assert.deepEqual(fallback.quota, { used: 0, limit: 5, remaining: 5, plan: 'free' });
    assert.match(fallback.reply, /2,300mg/);
    assert.match(fallback.reply, /1,500mg/);

    globalThis.fetch = (async () => {
      throw new Error('offline');
    }) as typeof fetch;
    const offline = await coach.askCoach('What should I eat?', [], ctx);
    assert.equal(offline.mode, 'local');
    assert.ok(offline.reply.length > 0);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('Coach local replies: adolescent guidance uses FAO/WHO/UNU and the real growth-safe deficit', async () => {
  const originalFetch = globalThis.fetch;
  const teenCtx = {
    profile: makeProfile('teen', { age: 16, sex: 'male', height_cm: 165, weight_kg: 55, goal: 'lose' }),
    todayMeals: [],
    todayLog: null,
    recentLogs: [],
  };
  const adultCtx = {
    profile: makeProfile('adult', { age: 28, sex: 'male', height_cm: 175, weight_kg: 70, goal: 'lose' }),
    todayMeals: [],
    todayLog: null,
    recentLogs: [],
  };
  try {
    globalThis.fetch = (async () => {
      throw new Error('offline');
    }) as typeof fetch;

    const calories = await coach.askCoach('How many calories should I eat?', [], teenCtx);
    assert.match(calories.reply, /TDEE − 250 kcal/);
    assert.match(calories.reply, /growth-safe deficit/);
    assert.match(calories.reply, /FAO\/WHO\/UNU/);
    assert.doesNotMatch(calories.reply, /TDEE − 500|Mifflin-St Jeor|0\.45 kg/);

    const formula = await coach.askCoach('Explain my calorie formula', [], teenCtx);
    assert.match(formula.reply, /FAO\/WHO\/UNU/);
    assert.doesNotMatch(formula.reply, /Mifflin-St Jeor/);

    const weight = await coach.askCoach('How do I lose weight?', [], teenCtx);
    assert.match(weight.reply, /250 kcal below TDEE, growth-safe/);
    assert.doesNotMatch(weight.reply, /500 kcal below TDEE/);

    const adultCalories = await coach.askCoach('How many calories should I eat?', [], adultCtx);
    assert.match(adultCalories.reply, /TDEE − 500 kcal/);
    assert.match(adultCalories.reply, /Mifflin-St Jeor/);
    assert.doesNotMatch(adultCalories.reply, /FAO\/WHO\/UNU/);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

// ---------------------------------------------------------------------------
// Phase 7: local storage isolation and authoritative cache replacement
// ---------------------------------------------------------------------------

test('Storage: pruneLocalDataExceptUser removes other users data while keeping unrelated keys', () => {
  const store = new MemoryStorage();
  const prev = (globalThis as { localStorage?: Storage }).localStorage;
  (globalThis as { localStorage?: Storage }).localStorage = store;
  try {
    store.setItem('syl_profiles_v2', JSON.stringify({ A: makeProfile('A'), B: makeProfile('B') }));
    store.setItem('syl_meals_v2', JSON.stringify([makeMeal('mA', 'A', 'A meal'), makeMeal('mB', 'B', 'B meal')]));
    store.setItem('syl_daily_logs_v2', JSON.stringify([makeLog('lA', 'A'), makeLog('lB', 'B')]));
    store.setItem('syl_sync_outbox_v1_A', JSON.stringify([{ marker: 'A' }]));
    store.setItem('syl_sync_outbox_v1_B', JSON.stringify([{ marker: 'B' }]));
    store.setItem('unrelated_pref', 'keep-me');

    storage.pruneLocalDataExceptUser('A');

    assert.deepEqual(Object.keys(JSON.parse(store.getItem('syl_profiles_v2') || '{}')), ['A']);
    const meals = JSON.parse(store.getItem('syl_meals_v2') || '[]') as Meal[];
    assert.deepEqual(meals.map((m) => m.id), ['mA']);
    const logs = JSON.parse(store.getItem('syl_daily_logs_v2') || '[]') as DailyLog[];
    assert.deepEqual(logs.map((l) => l.id), ['lA']);
    assert.equal(store.getItem('syl_sync_outbox_v1_A'), JSON.stringify([{ marker: 'A' }]));
    assert.equal(store.getItem('syl_sync_outbox_v1_B'), null);
    assert.equal(store.getItem('unrelated_pref'), 'keep-me');
  } finally {
    (globalThis as { localStorage?: Storage }).localStorage = prev;
  }
});

test('Storage: replaceUserLocalCache clears the user slice on empty/null data and rejects mismatched records', () => {
  const store = new MemoryStorage();
  const prev = (globalThis as { localStorage?: Storage }).localStorage;
  (globalThis as { localStorage?: Storage }).localStorage = store;
  try {
    store.setItem(
      'syl_profiles_v2',
      JSON.stringify({ A: makeProfile('A'), B: makeProfile('B') }),
    );
    store.setItem('syl_meals_v2', JSON.stringify([makeMeal('mA', 'A'), makeMeal('mB', 'B')]));
    store.setItem('syl_daily_logs_v2', JSON.stringify([makeLog('lA', 'A'), makeLog('lB', 'B')]));

    storage.replaceUserLocalCache('A', { profile: null, meals: [], dailyLogs: [] });
    const profilesAfterEmpty = JSON.parse(store.getItem('syl_profiles_v2') || '{}') as Record<string, Profile>;
    assert.equal(profilesAfterEmpty.A, undefined);
    assert.ok(profilesAfterEmpty.B);
    assert.deepEqual((JSON.parse(store.getItem('syl_meals_v2') || '[]') as Meal[]).map((m) => m.id), ['mB']);
    assert.deepEqual((JSON.parse(store.getItem('syl_daily_logs_v2') || '[]') as DailyLog[]).map((l) => l.id), ['lB']);

    // Profile with mismatched id and records for another user are ignored.
    const wrongMeal = { ...makeMeal('wrong', 'B'), name: 'Smuggled' };
    const malformed = { id: 'bad', user_id: 'A' };
    storage.replaceUserLocalCache('A', {
      profile: makeProfile('B'),
      meals: [makeMeal('ok', 'A', 'Good oats'), wrongMeal, malformed as unknown as Meal],
      dailyLogs: [makeLog('logOther', 'B'), makeLog('logOk', 'A')],
    });
    const profiles = JSON.parse(store.getItem('syl_profiles_v2') || '{}') as Record<string, Profile>;
    assert.deepEqual(Object.keys(profiles).sort(), ['B']);
    const meals = JSON.parse(store.getItem('syl_meals_v2') || '[]') as Meal[];
    assert.deepEqual(meals.map((m) => m.id).sort(), ['mB', 'ok']);
    const logs = JSON.parse(store.getItem('syl_daily_logs_v2') || '[]') as DailyLog[];
    assert.deepEqual(logs.map((l) => l.id).sort(), ['lB', 'logOk']);

    // Invalid reminder_time is sanitized on read.
    storage.replaceUserLocalCache('A', {
      profile: makeProfile('A', { reminder_time: '25:99' }),
      meals: [],
      dailyLogs: [],
    });
    assert.equal(storage.getProfile('A')?.reminder_time, '09:00');
  } finally {
    (globalThis as { localStorage?: Storage }).localStorage = prev;
  }
});

// ---------------------------------------------------------------------------
// Phase 7: offline outbox retry/drop semantics and bootstrap authority
// ---------------------------------------------------------------------------

test('Sync: outbox retries transient and auth failures, drops only permanent validation errors', async () => {
  const store = new MemoryStorage();
  const prevStorage = (globalThis as { localStorage?: Storage }).localStorage;
  const originalFetch = globalThis.fetch;
  (globalThis as { localStorage?: Storage }).localStorage = store;
  const profile = makeProfile('A');
  let status = 500;
  let calls = 0;
  try {
    globalThis.fetch = (async () => {
      calls++;
      return new Response(JSON.stringify({ error: 'x' }), { status });
    }) as typeof fetch;

    const first = await sync.syncProfileToServer(profile);
    assert.equal(first, false);
    assert.equal(sync.getPendingSyncCount('A'), 1);

    for (const s of [404, 409, 401, 403, 429, 500, 503]) {
      status = s;
      const pending = await sync.flushSyncOutbox('A');
      assert.equal(pending, 1, `status ${s} should be retried`);
    }
    assert.equal(calls, 8);

    globalThis.fetch = (async () => {
      calls++;
      throw new Error('offline');
    }) as typeof fetch;
    assert.equal(await sync.flushSyncOutbox('A'), 1);

    // 400 is a permanent validation failure and is dropped.
    status = 400;
    globalThis.fetch = (async () => new Response('{}', { status: 400 })) as typeof fetch;
    assert.equal(await sync.flushSyncOutbox('A'), 0);
    assert.equal(sync.getPendingSyncCount('A'), 0);

    // 413 / 422 are also dropped.
    for (const s of [413, 422]) {
      globalThis.fetch = (async () => new Response('{}', { status: s })) as typeof fetch;
      assert.equal(await sync.syncProfileToServer(profile), true);
      assert.equal(sync.getPendingSyncCount('A'), 0);
    }
  } finally {
    globalThis.fetch = originalFetch;
    (globalThis as { localStorage?: Storage }).localStorage = prevStorage;
  }
});

test('Sync: outbox is scoped to the active user and bootstrap replaces local cache only on valid payloads', async () => {
  const store = new MemoryStorage();
  const prevStorage = (globalThis as { localStorage?: Storage }).localStorage;
  const prevWindow = (globalThis as { window?: unknown }).window;
  const originalFetch = globalThis.fetch;
  (globalThis as { localStorage?: Storage }).localStorage = store;
  try {
    // Minimal window shim so the active-user guard and online listener paths run.
    (globalThis as { window?: unknown }).window = {
      addEventListener: () => {},
      dispatchEvent: () => true,
    };

    const userId = '11111111-1111-4111-8111-111111111111';
    const meal: Meal = makeMeal('22222222-2222-4222-8222-222222222222', userId);
    let fetchCalls = 0;
    globalThis.fetch = (async () => {
      fetchCalls++;
      return new Response('{}', { status: 200 });
    }) as typeof fetch;

    sync.setActiveSyncUser('other-user');
    assert.equal(await sync.syncAddMealToServer(meal), false);
    assert.equal(sync.getPendingSyncCount(userId), 1);
    assert.equal(fetchCalls, 0);
    sync.setActiveSyncUser(null);
    assert.equal(await sync.flushSyncOutbox(userId), 1);
    assert.equal(fetchCalls, 0);

    // Without the browser window guard, the queued op flushes.
    delete (globalThis as { window?: unknown }).window;
    assert.equal(await sync.flushSyncOutbox(userId), 0);
    assert.equal(fetchCalls, 1);

    // Seed stale local data for the user.
    store.setItem('syl_profiles_v2', JSON.stringify({ [userId]: makeProfile(userId, { full_name: 'Stale' }) }));
    store.setItem('syl_meals_v2', JSON.stringify([makeMeal('stale-meal', userId, 'Stale meal')]));

    // Invalid bootstrap payloads leave the local cache untouched.
    const badPayloads = [
      { profile: null, meals: [], dailyLogs: [] }, // missing entitlements
      { profile: null, meals: 'not-array', dailyLogs: [], entitlements: makeEntitlements() },
      { profile: null, meals: [], dailyLogs: [], entitlements: { ...makeEntitlements(), plan: 'platinum' } },
      { profile: null, meals: [], dailyLogs: [], entitlements: { plan: 'free', limits: null } },
      null,
    ];
    for (const payload of badPayloads) {
      globalThis.fetch = (async () =>
        new Response(JSON.stringify(payload), { status: 200, headers: { 'Content-Type': 'application/json' } })) as typeof fetch;
      assert.equal(await sync.bootstrapUserData(userId), null);
      assert.equal((JSON.parse(store.getItem('syl_meals_v2') || '[]') as Meal[]).length, 1);
    }

    globalThis.fetch = (async () => new Response('{}', { status: 503 })) as typeof fetch;
    assert.equal(await sync.bootstrapUserData(userId), null);
    globalThis.fetch = (async () => {
      throw new Error('offline');
    }) as typeof fetch;
    assert.equal(await sync.bootstrapUserData(userId), null);
    assert.equal((JSON.parse(store.getItem('syl_meals_v2') || '[]') as Meal[]).length, 1);

    // Valid authoritative empty payload replaces the user's cached slice.
    const freshEntitlements = makeEntitlements();
    globalThis.fetch = (async () =>
      new Response(
        JSON.stringify({ profile: null, meals: [], dailyLogs: [], entitlements: freshEntitlements }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      )) as typeof fetch;
    const payload = await sync.bootstrapUserData(userId);
    assert.ok(payload);
    assert.deepEqual(payload.meals, []);
    assert.deepEqual(payload.savedFoods, []);
    assert.deepEqual(payload.entitlements, freshEntitlements);
    const profilesAfter = JSON.parse(store.getItem('syl_profiles_v2') || '{}') as Record<string, Profile>;
    assert.equal(profilesAfter[userId], undefined);
    assert.equal((JSON.parse(store.getItem('syl_meals_v2') || '[]') as Meal[]).length, 0);

    // preserveLocal keeps local data even when the payload is authoritative.
    store.setItem('syl_meals_v2', JSON.stringify([makeMeal('local-keep', userId, 'Local keep')]));
    globalThis.fetch = (async () =>
      new Response(
        JSON.stringify({ profile: makeProfile(userId, { full_name: 'Server' }), meals: [], dailyLogs: [], entitlements: freshEntitlements }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      )) as typeof fetch;
    const preserved = await sync.bootstrapUserData(userId, { preserveLocal: true });
    assert.ok(preserved);
    assert.equal(preserved.profile?.full_name, 'Server');
    const mealsPreserved = JSON.parse(store.getItem('syl_meals_v2') || '[]') as Meal[];
    assert.deepEqual(mealsPreserved.map((m) => m.id), ['local-keep']);
  } finally {
    globalThis.fetch = originalFetch;
    (globalThis as { localStorage?: Storage }).localStorage = prevStorage;
    if (prevWindow === undefined) delete (globalThis as { window?: unknown }).window;
    else (globalThis as { window?: unknown }).window = prevWindow;
  }
});
