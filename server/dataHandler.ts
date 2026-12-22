import {
  formatCookie,
  isSameOriginRequest,
  jsonResponse,
  parseCookies,
  type NormalizedRequest,
  type NormalizedResponse,
} from './http.ts';
import { getRateLimitStore, hashIdentifier, type RateLimitStore } from './rateLimit.ts';
import {
  callSupabaseAuth,
  callSupabaseRest,
  getSupabaseConfig,
  type FetchLike,
  type SupabaseCallResult,
  type SupabaseConfig,
  type SupabaseUser,
} from './supabaseServer.ts';
import { evaluateSubscriptionRow, resolveUserEntitlements, type SubscriptionRow } from './entitlements.ts';
import { stripControlChars } from './validation.ts';
import { isRateLimitUnavailableError, rateLimitUnavailableResponse } from './errors.ts';

export interface DataDeps {
  config?: SupabaseConfig | null;
  rateLimit?: RateLimitStore;
  fetchFn?: FetchLike;
}

const VALID_DIETS = new Set(['none', 'vegetarian', 'vegan', 'eggetarian', 'pescatarian', 'keto', 'gluten_free']);
const VALID_ANALYTICS_EVENTS = new Set([
  'registration_completed',
  'onboarding_completed',
  'first_meal_logged',
  'checkout_initiated',
  'subscription_cancelled',
  'api_error',
]);

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

// Only low-cardinality, non-PII metadata keys are persisted.
const ANALYTICS_METADATA_KEYS = new Set([
  'trackType',
  'goal',
  'cycle',
  'source',
  'plan',
  'mode',
  'entry',
  'route',
]);
const ANALYTICS_ENUM_VALUES: Record<string, Set<string>> = {
  trackType: new Set(['gym', 'no_gym']),
  goal: new Set(['lose', 'maintain', 'gain']),
  cycle: new Set(['monthly', 'annual']),
  plan: new Set(['free', 'pro']),
  mode: new Set(['login', 'register', 'local', 'groq']),
};

function isUuid(v: unknown): v is string {
  return typeof v === 'string' && UUID_RE.test(v.trim());
}

function sanitizeAnalyticsMetadata(raw: unknown): Record<string, string | number | boolean> {
  const src = asObj(raw);
  const out: Record<string, string | number | boolean> = {};
  let count = 0;
  for (const [key, value] of Object.entries(src)) {
    if (count >= 8) break;
    if (!ANALYTICS_METADATA_KEYS.has(key)) continue;
    // Enum-constrained keys accept only their exact allowlisted string values.
    if (ANALYTICS_ENUM_VALUES[key]) {
      if (typeof value === 'string') {
        const cleaned = stripControlChars(value).trim().slice(0, 40);
        if (ANALYTICS_ENUM_VALUES[key].has(cleaned)) {
          out[key] = cleaned;
          count++;
        }
      }
      continue;
    }
    if (typeof value === 'boolean') {
      out[key] = value;
      count++;
      continue;
    }
    if (typeof value === 'number' && Number.isFinite(value)) {
      out[key] = Math.max(-1_000_000, Math.min(1_000_000, value));
      count++;
      continue;
    }
    if (typeof value === 'string') {
      const cleaned = stripControlChars(value).trim().slice(0, 40);
      if (cleaned && /^[a-zA-Z0-9_\-/.]{1,40}$/.test(cleaned)) {
        out[key] = cleaned;
        count++;
      }
    }
  }
  return out;
}

function asObj(v: unknown): Record<string, unknown> {
  return v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : {};
}

function clampNum(v: unknown, min: number, max: number, fallback: number): number {
  const n = typeof v === 'number' ? v : Number(v);
  if (!Number.isFinite(n)) return fallback;
  return Math.max(min, Math.min(max, n));
}

function isValidYmd(value: unknown): value is string {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const parsed = new Date(`${value}T00:00:00.000Z`);
  return !Number.isNaN(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value;
}

function isValidReminderTime(value: unknown): value is string {
  return typeof value === 'string' && /^([01]\d|2[0-3]):[0-5]\d$/.test(value);
}

function sanitizeStringList(raw: unknown, maxItems: number, maxLen: number): string[] {
  if (!Array.isArray(raw)) return [];
  return raw
    .filter((item): item is string => typeof item === 'string')
    .map((item) => stripControlChars(item).trim().slice(0, maxLen))
    .filter(Boolean)
    .slice(0, maxItems);
}

interface SanitizedWorkout {
  id: string;
  name: string;
  duration_min: number;
  calories_burned: number;
  type: 'strength' | 'cardio' | 'mobility' | 'walk';
  logged_at: string;
}

const WORKOUT_TYPES = new Set(['strength', 'cardio', 'mobility', 'walk']);

function sanitizeWorkouts(raw: unknown): SanitizedWorkout[] {
  if (!Array.isArray(raw)) return [];
  const out: SanitizedWorkout[] = [];
  for (const item of raw.slice(0, 25)) {
    if (!item || typeof item !== 'object' || Array.isArray(item)) continue;
    const w = item as Record<string, unknown>;
    const name = typeof w.name === 'string' ? stripControlChars(w.name).trim().slice(0, 100) : '';
    if (!name) continue;
    const id = typeof w.id === 'string' ? stripControlChars(w.id).trim().slice(0, 64) : '';
    const type = typeof w.type === 'string' && WORKOUT_TYPES.has(w.type) ? w.type : 'walk';
    let loggedAt = new Date().toISOString();
    if (typeof w.logged_at === 'string' && !Number.isNaN(Date.parse(w.logged_at))) {
      loggedAt = new Date(w.logged_at).toISOString();
    }
    out.push({
      id: id || `wk_${out.length + 1}`,
      name,
      duration_min: Math.round(clampNum(w.duration_min, 1, 600, 20)),
      calories_burned: Math.round(clampNum(w.calories_burned, 0, 5000, 0)),
      type: type as SanitizedWorkout['type'],
      logged_at: loggedAt,
    });
  }
  return out;
}

function restUnavailable(res: SupabaseCallResult<unknown>): NormalizedResponse | null {
  if (res.unreachable || res.status >= 500) {
    return jsonResponse(503, {
      error: 'Database service is temporarily unavailable. Please try again shortly.',
      code: 'DATA_UNAVAILABLE',
    });
  }
  return null;
}

function csvEscape(v: unknown): string {
  const s = String(v ?? '').replace(/\r?\n/g, ' ');
  return /[",]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

async function requireAuthenticatedUser(
  req: NormalizedRequest,
  config: SupabaseConfig | null,
  fetchFn: FetchLike,
): Promise<{ ok: true; user: SupabaseUser; jwt: string } | { ok: false; response: NormalizedResponse }> {
  if (!config) {
    return {
      ok: false,
      response: jsonResponse(503, { error: 'Backend database requires Supabase configuration.', code: 'AUTH_NOT_CONFIGURED' }),
    };
  }
  const cookies = parseCookies(req.headers['cookie']);
  const jwt = cookies['syl_at'];
  if (!jwt) {
    return { ok: false, response: jsonResponse(401, { error: 'Authentication required.' }) };
  }
  const uRes = await callSupabaseAuth<SupabaseUser>(config, '/user', { method: 'GET', bearerToken: jwt }, fetchFn);
  if (uRes.unreachable || uRes.status >= 500) {
    return { ok: false, response: jsonResponse(503, { error: 'Authentication service temporarily unavailable.' }, { 'Retry-After': '5' }) };
  }
  if (!uRes.ok || !uRes.data?.id) {
    return { ok: false, response: jsonResponse(401, { error: 'Invalid or expired session.' }) };
  }
  if (!uRes.data.email_confirmed_at && !uRes.data.confirmed_at) {
    return { ok: false, response: jsonResponse(403, { error: 'Email verification required.', code: 'EMAIL_NOT_VERIFIED' }) };
  }
  return { ok: true, user: uRes.data, jwt };
}

export async function handleDataRequest(
  req: NormalizedRequest,
  deps: DataDeps = {},
): Promise<NormalizedResponse> {
  try {
    return await handleDataRequestInner(req, deps);
  } catch (err) {
    if (isRateLimitUnavailableError(err)) return rateLimitUnavailableResponse();
    throw err;
  }
}

async function handleDataRequestInner(
  req: NormalizedRequest,
  deps: DataDeps = {},
): Promise<NormalizedResponse> {
  if (!isSameOriginRequest(req)) {
    return jsonResponse(403, { error: 'Cross-origin request rejected.' });
  }

  const config = deps.config !== undefined ? deps.config : getSupabaseConfig();
  const store = deps.rateLimit ?? getRateLimitStore();
  const fetchFn = deps.fetchFn ?? fetch;
  const resource = (req.query.resource || '').trim().toLowerCase();

  // Privacy-safe analytics event ingestion (hashed identifier only; never stores PII)
  if (resource === 'analytics' && req.method === 'POST') {
    const body = asObj(req.body);
    const eventName = typeof body.eventName === 'string' ? body.eventName.trim() : '';
    if (!VALID_ANALYTICS_EVENTS.has(eventName)) {
      return jsonResponse(400, { error: 'Invalid analytics event.' });
    }
    const rl = await store.incrementWindow(`analytics:ip:${req.ip}`, 60, 30);
    if (!rl.allowed) {
      return jsonResponse(429, { error: 'Too many analytics events.' }, { 'Retry-After': String(rl.retryAfterSeconds) });
    }
    if (!config?.serviceRoleKey) {
      return jsonResponse(503, {
        error: 'Analytics storage is not configured.',
        code: 'ANALYTICS_UNAVAILABLE',
      });
    }

    const cookies = parseCookies(req.headers['cookie']);
    let userIdHash: string | null = null;
    if (cookies['syl_at']) {
      const uRes = await callSupabaseAuth<SupabaseUser>(config, '/user', { method: 'GET', bearerToken: cookies['syl_at'] }, fetchFn);
      if (uRes.ok && uRes.data?.id) userIdHash = hashIdentifier(uRes.data.id);
    }
    const insertRes = await callSupabaseRest(
      config,
      '/analytics_events',
      {
        method: 'POST',
        useServiceRole: true,
        body: {
          event_name: eventName,
          user_id_hash: userIdHash,
          metadata: sanitizeAnalyticsMetadata(body.metadata),
        },
      },
      fetchFn,
    );
    if (!insertRes.ok) {
      const unavailable = restUnavailable(insertRes);
      if (unavailable) return unavailable;
      return jsonResponse(503, { error: 'Could not persist analytics event. Please try again.', code: 'ANALYTICS_UNAVAILABLE' });
    }
    return jsonResponse(202, { ok: true, persisted: true });
  }

  const auth = await requireAuthenticatedUser(req, config, fetchFn);
  if (!auth.ok) return auth.response;
  const { user, jwt } = auth;
  const cfg = config!;

  const rl = await store.incrementWindow(`data:${user.id}`, 60, 90);
  if (!rl.allowed) {
    return jsonResponse(429, { error: 'Rate limit exceeded. Please slow down.' }, { 'Retry-After': String(rl.retryAfterSeconds) });
  }

  const entitlements = await resolveUserEntitlements(cfg, user.id, jwt, fetchFn);

  // ---- Bootstrap: return profile, meals, daily logs, saved foods & entitlements ----
  if (resource === 'bootstrap' && req.method === 'GET') {
    const daysBack = entitlements.limits.historyDaysLimit;
    const fromDate = new Date(Date.now() - daysBack * 86400_000).toISOString();
    const fromYmd = fromDate.slice(0, 10);

    const [pRes, mRes, lRes, sRes] = await Promise.all([
      callSupabaseRest<Record<string, unknown>[]>(cfg, `/profiles?id=eq.${encodeURIComponent(user.id)}&select=*`, { userJwt: jwt }, fetchFn),
      callSupabaseRest<Record<string, unknown>[]>(
        cfg,
        `/meals?user_id=eq.${encodeURIComponent(user.id)}&logged_at=gte.${encodeURIComponent(fromDate)}&order=logged_at.desc&limit=500`,
        { userJwt: jwt },
        fetchFn,
      ),
      callSupabaseRest<Record<string, unknown>[]>(
        cfg,
        `/daily_logs?user_id=eq.${encodeURIComponent(user.id)}&log_date=gte.${fromYmd}&order=log_date.asc&limit=366`,
        { userJwt: jwt },
        fetchFn,
      ),
      callSupabaseRest<Record<string, unknown>[]>(
        cfg,
        `/saved_foods?user_id=eq.${encodeURIComponent(user.id)}&order=created_at.desc&limit=250`,
        { userJwt: jwt },
        fetchFn,
      ),
    ]);

    if (!pRes.ok || !mRes.ok || !lRes.ok || !sRes.ok) {
      return jsonResponse(503, {
        error: 'Could not load your saved data right now. Please try again.',
        code: 'DATA_UNAVAILABLE',
      });
    }
    if (!Array.isArray(pRes.data) || !Array.isArray(mRes.data) || !Array.isArray(lRes.data) || !Array.isArray(sRes.data)) {
      return jsonResponse(503, {
        error: 'The saved data response was incomplete. Please try again.',
        code: 'DATA_UNAVAILABLE',
      });
    }

    return jsonResponse(200, {
      profile: pRes.data[0] ?? null,
      meals: mRes.data,
      dailyLogs: lRes.data,
      savedFoods: sRes.data,
      entitlements,
    });
  }

  // ---- Profile upsert ----
  if (resource === 'profile' && req.method === 'POST') {
    const body = asObj(req.body);
    const diet = typeof body.dietary_preference === 'string' && VALID_DIETS.has(body.dietary_preference)
      ? body.dietary_preference
      : 'none';
    const allergies = sanitizeStringList(body.allergies, 12, 40);

    const payload = {
      id: user.id,
      email: user.email || '',
      full_name: typeof body.full_name === 'string' ? stripControlChars(body.full_name).trim().slice(0, 80) || null : null,
      track_type: body.track_type === 'gym' ? 'gym' : 'no_gym',
      goal: body.goal === 'lose' || body.goal === 'gain' ? body.goal : 'maintain',
      sex: body.sex === 'male' || body.sex === 'female' ? body.sex : 'other',
      age: Math.round(clampNum(body.age, 12, 100, 28)),
      height_cm: clampNum(body.height_cm, 100, 240, 172),
      weight_kg: clampNum(body.weight_kg, 30, 280, 70),
      activity_level: ['sedentary', 'light', 'moderate', 'active', 'athlete'].includes(String(body.activity_level))
        ? String(body.activity_level)
        : 'moderate',
      daily_calorie_goal: Math.round(clampNum(body.daily_calorie_goal, 1000, 6000, 2000)),
      daily_step_goal: Math.round(clampNum(body.daily_step_goal, 1000, 40000, 8000)),
      daily_water_goal_ml: Math.round(clampNum(body.daily_water_goal_ml, 1000, 8000, 2500)),
      dietary_preference: diet,
      allergies,
      ai_consent: Boolean(body.ai_consent),
      reminders_enabled: Boolean(body.reminders_enabled),
      reminder_time: isValidReminderTime(body.reminder_time) ? body.reminder_time : '09:00',
      updated_at: new Date().toISOString(),
    };

    const res = await callSupabaseRest<Record<string, unknown>[]>(
      cfg,
      '/profiles?on_conflict=id',
      { method: 'POST', userJwt: jwt, prefer: 'resolution=merge-duplicates,return=representation', body: payload },
      fetchFn,
    );
    if (!res.ok) {
      const unavailable = restUnavailable(res);
      if (unavailable) return unavailable;
      return jsonResponse(400, { error: 'Could not save profile.' });
    }
    return jsonResponse(200, { profile: Array.isArray(res.data) ? res.data[0] ?? payload : payload });
  }

  // ---- Meals CRUD ----
  if (resource === 'meal') {
    if (req.method === 'POST') {
      const b = asObj(req.body);
      const name = typeof b.name === 'string' ? stripControlChars(b.name).trim().slice(0, 160) : '';
      if (!name) return jsonResponse(400, { error: 'Meal name is required.' });
      const clientId = typeof b.id === 'string' && isUuid(b.id) ? b.id.trim().toLowerCase() : null;
      const payload = {
        ...(clientId ? { id: clientId } : {}),
        user_id: user.id,
        name,
        brand: typeof b.brand === 'string' ? stripControlChars(b.brand).trim().slice(0, 100) || null : null,
        barcode: typeof b.barcode === 'string' ? b.barcode.replace(/\D/g, '').slice(0, 32) || null : null,
        meal_type: ['breakfast', 'lunch', 'dinner', 'snack'].includes(String(b.meal_type)) ? String(b.meal_type) : 'snack',
        serving_g: clampNum(b.serving_g, 1, 10000, 100),
        calories: Math.round(clampNum(b.calories, 0, 20000, 0)),
        protein_g: clampNum(b.protein_g, 0, 2000, 0),
        carbs_g: clampNum(b.carbs_g, 0, 2000, 0),
        fat_g: clampNum(b.fat_g, 0, 2000, 0),
        fiber_g: clampNum(b.fiber_g, 0, 500, 0),
        sugar_g: clampNum(b.sugar_g, 0, 2000, 0),
        sodium_mg: clampNum(b.sodium_mg, 0, 50000, 0),
        nutri_score: typeof b.nutri_score === 'string' ? b.nutri_score.slice(0, 4) : null,
        safety_grade: typeof b.safety_grade === 'string' ? b.safety_grade.slice(0, 4) : 'C',
        additives_count: Math.round(clampNum(b.additives_count, 0, 200, 0)),
        additives: sanitizeStringList(b.additives, 30, 100),
        safety_notes: sanitizeStringList(b.safety_notes, 20, 300),
        logged_at: typeof b.logged_at === 'string' && !Number.isNaN(Date.parse(b.logged_at)) ? b.logged_at : new Date().toISOString(),
      };
      const res = await callSupabaseRest<Record<string, unknown>[]>(
        cfg,
        clientId ? '/meals?on_conflict=id' : '/meals',
        {
          method: 'POST',
          userJwt: jwt,
          prefer: clientId ? 'resolution=merge-duplicates,return=representation' : 'return=representation',
          body: payload,
        },
        fetchFn,
      );
      if (!res.ok) {
        const unavailable = restUnavailable(res);
        if (unavailable) return unavailable;
        return jsonResponse(400, { error: 'Could not log meal.' });
      }
      return jsonResponse(201, { meal: Array.isArray(res.data) ? res.data[0] : payload });
    }

    if (req.method === 'DELETE') {
      const id = (req.query.id || '').trim();
      if (!id || !isUuid(id)) return jsonResponse(400, { error: 'A valid meal id is required.' });
      const res = await callSupabaseRest(
        cfg,
        `/meals?id=eq.${encodeURIComponent(id)}&user_id=eq.${encodeURIComponent(user.id)}`,
        { method: 'DELETE', userJwt: jwt },
        fetchFn,
      );
      if (!res.ok) {
        const unavailable = restUnavailable(res);
        if (unavailable) return unavailable;
        return jsonResponse(400, { error: 'Could not delete meal.' });
      }
      return jsonResponse(200, { ok: true });
    }
  }

  // ---- Daily log upsert ----
  if (resource === 'daily-log' && req.method === 'POST') {
    const b = asObj(req.body);
    const logDate = isValidYmd(b.log_date)
      ? b.log_date
      : new Date().toISOString().slice(0, 10);
    const payload = {
      user_id: user.id,
      log_date: logDate,
      weight_kg: b.weight_kg != null ? clampNum(b.weight_kg, 20, 400, 70) : null,
      steps: Math.round(clampNum(b.steps, 0, 200000, 0)),
      water_ml: Math.round(clampNum(b.water_ml, 0, 20000, 0)),
      sleep_hours: b.sleep_hours != null ? clampNum(b.sleep_hours, 0, 24, 7) : null,
      workouts: sanitizeWorkouts(b.workouts),
    };
    const res = await callSupabaseRest<Record<string, unknown>[]>(
      cfg,
      '/daily_logs?on_conflict=user_id,log_date',
      { method: 'POST', userJwt: jwt, prefer: 'resolution=merge-duplicates,return=representation', body: payload },
      fetchFn,
    );
    if (!res.ok) {
      const unavailable = restUnavailable(res);
      if (unavailable) return unavailable;
      return jsonResponse(400, { error: 'Could not update daily log.' });
    }
    return jsonResponse(200, { dailyLog: Array.isArray(res.data) ? res.data[0] : payload });
  }

  // ---- PRO: Saved Foods & Custom Meals ----
  if (resource === 'saved-foods') {
    if (req.method === 'GET') {
      const listLimit = Math.max(1, Math.min(250, entitlements.limits.savedFoodsLimit || 100));
      const res = await callSupabaseRest<Record<string, unknown>[]>(
        cfg,
        `/saved_foods?user_id=eq.${encodeURIComponent(user.id)}&order=created_at.desc&limit=${listLimit}`,
        { userJwt: jwt },
        fetchFn,
      );
      if (!res.ok || !Array.isArray(res.data)) {
        const unavailable = restUnavailable(res);
        if (unavailable) return unavailable;
        return jsonResponse(502, { error: 'Could not load saved foods. Please try again.', code: 'DATA_UNAVAILABLE' });
      }
      return jsonResponse(200, { savedFoods: res.data, plan: entitlements.plan });
    }
    if (req.method === 'POST') {
      const maxSavedFoods = entitlements.limits.savedFoodsLimit;
      if (!maxSavedFoods) {
        return jsonResponse(403, {
          error: 'Saving custom foods and favorite meals is a Pro feature.',
          code: 'PRO_REQUIRED',
        });
      }
      const b = asObj(req.body);
      const name = typeof b.name === 'string' ? stripControlChars(b.name).trim().slice(0, 160) : '';
      if (!name) return jsonResponse(400, { error: 'Food name is required.' });

      const countRes = await callSupabaseRest<{ id: string }[]>(
        cfg,
        `/saved_foods?user_id=eq.${encodeURIComponent(user.id)}&select=id`,
        { userJwt: jwt },
        fetchFn,
      );
      if (!countRes.ok || !Array.isArray(countRes.data)) {
        return jsonResponse(503, { error: 'Could not verify saved foods quota. Please try again.' });
      }
      if (countRes.data.length >= maxSavedFoods) {
        return jsonResponse(403, {
          error: `Saved foods limit reached (${maxSavedFoods}). Delete an item before adding another.`,
          code: 'SAVED_FOODS_LIMIT',
          limit: maxSavedFoods,
        });
      }

      const res = await callSupabaseRest<Record<string, unknown>[]>(
        cfg,
        '/saved_foods',
        {
          method: 'POST',
          userJwt: jwt,
          prefer: 'return=representation',
          body: {
            user_id: user.id,
            name,
            brand: typeof b.brand === 'string' ? stripControlChars(b.brand).trim().slice(0, 100) || null : null,
            serving_g: clampNum(b.serving_g, 1, 10000, 100),
            calories: Math.round(clampNum(b.calories, 0, 20000, 0)),
            protein_g: clampNum(b.protein_g, 0, 2000, 0),
            carbs_g: clampNum(b.carbs_g, 0, 2000, 0),
            fat_g: clampNum(b.fat_g, 0, 2000, 0),
            fiber_g: clampNum(b.fiber_g, 0, 500, 0),
            sugar_g: clampNum(b.sugar_g, 0, 2000, 0),
            sodium_mg: clampNum(b.sodium_mg, 0, 50000, 0),
            safety_grade: typeof b.safety_grade === 'string' ? b.safety_grade.slice(0, 4) : 'B',
          },
        },
        fetchFn,
      );
      if (!res.ok) {
        const unavailable = restUnavailable(res);
        if (unavailable) return unavailable;
        return jsonResponse(400, { error: 'Could not save food.' });
      }
      return jsonResponse(201, { savedFood: Array.isArray(res.data) ? res.data[0] : null });
    }
    if (req.method === 'DELETE') {
      const id = (req.query.id || '').trim();
      if (!id || !isUuid(id)) return jsonResponse(400, { error: 'A valid food id is required.' });
      const res = await callSupabaseRest(
        cfg,
        `/saved_foods?id=eq.${encodeURIComponent(id)}&user_id=eq.${encodeURIComponent(user.id)}`,
        { method: 'DELETE', userJwt: jwt },
        fetchFn,
      );
      if (!res.ok) {
        const unavailable = restUnavailable(res);
        if (unavailable) return unavailable;
        return jsonResponse(502, { error: 'Could not delete saved food. Please try again.' });
      }
      return jsonResponse(200, { ok: true });
    }
  }

  // ---- PRO: Personalized Meal Planner ----
  if (resource === 'meal-plan' && req.method === 'GET') {
    if (!entitlements.limits.mealPlanner) {
      return jsonResponse(403, { error: 'Personalized meal planning requires SaveYourLife Pro.', code: 'PRO_REQUIRED' });
    }
    const pRes = await callSupabaseRest<Record<string, unknown>[]>(
      cfg,
      `/profiles?id=eq.${encodeURIComponent(user.id)}&select=*`,
      { userJwt: jwt },
      fetchFn,
    );
    if (!pRes.ok || !Array.isArray(pRes.data)) {
      const unavailable = restUnavailable(pRes);
      if (unavailable) return unavailable;
      return jsonResponse(503, { error: 'Could not load your profile for meal planning. Please try again.', code: 'DATA_UNAVAILABLE' });
    }
    const prof = pRes.data[0] ?? {};
    const calGoal = Number(prof.daily_calorie_goal || 2000);
    const diet = String(prof.dietary_preference || 'none');
    const allergies = Array.isArray(prof.allergies) ? (prof.allergies as string[]).map((a) => a.toLowerCase()) : [];

    const isVeg = diet === 'vegetarian' || diet === 'vegan' || diet === 'eggetarian';
    const isVegan = diet === 'vegan';
    const noDairy = isVegan || allergies.some((a) => /milk|dairy|lactose|paneer|yogurt/.test(a));
    const noNuts = allergies.some((a) => /nut|peanut|almond/.test(a));

    const meals = [
      {
        slot: 'Breakfast (25%)',
        targetKcal: Math.round(calGoal * 0.25),
        suggestion: noDairy
          ? 'Moong dal chilla (2) with mint chutney + chia berry bowl'
          : isVeg
            ? `Rolled oats + Greek yogurt + ${noNuts ? 'pumpkin seeds' : 'almonds & berries'}`
            : '2 whole eggs + 2 egg whites omelette + 2 whole-wheat toast + fruit',
      },
      {
        slot: 'Lunch (35%)',
        targetKcal: Math.round(calGoal * 0.35),
        suggestion: isVeg
          ? `Rajma or chole bowl + brown rice + ${noDairy ? 'tofu stir-fry' : '100g paneer bhurji'} + salad`
          : '150g grilled/tandoori chicken + 1 bowl dal + brown rice + kachumber salad',
      },
      {
        slot: 'Snack (15%)',
        targetKcal: Math.round(calGoal * 0.15),
        suggestion: noNuts
          ? 'Roasted makhana or boiled chana chaat + apple'
          : 'Apple or banana + roasted peanuts/sprouts',
      },
      {
        slot: 'Dinner (25%)',
        targetKcal: Math.round(calGoal * 0.25),
        suggestion: isVeg
          ? 'Soya chunks curry or firm tofu + 2 whole-wheat rotis + steamed greens'
          : 'Grilled fish/chicken or tofu stir-fry + 2 rotis + mixed vegetables',
      },
    ];

    return jsonResponse(200, {
      plan: entitlements.plan,
      dailyCalorieGoal: calGoal,
      dietaryPreference: diet,
      excludedAllergens: allergies,
      meals,
      disclaimer: 'Informational meal structure only — verify all packaged labels for allergens.',
    });
  }

  // ---- PRO: Exportable Weekly/Monthly Analytics Report (CSV) ----
  if (resource === 'analytics-report' && req.method === 'GET') {
    if (!entitlements.limits.reportExport) {
      return jsonResponse(403, { error: 'Exportable analytics reports require SaveYourLife Pro.', code: 'PRO_REQUIRED' });
    }
    const days = Math.min(90, Math.max(7, Number(req.query.days) || 30));
    const fromYmd = new Date(Date.now() - days * 86400_000).toISOString().slice(0, 10);
    const [mRes, lRes] = await Promise.all([
      callSupabaseRest<Record<string, unknown>[]>(
        cfg,
        `/meals?user_id=eq.${encodeURIComponent(user.id)}&logged_at=gte.${fromYmd}&order=logged_at.asc`,
        { userJwt: jwt },
        fetchFn,
      ),
      callSupabaseRest<Record<string, unknown>[]>(
        cfg,
        `/daily_logs?user_id=eq.${encodeURIComponent(user.id)}&log_date=gte.${fromYmd}&order=log_date.asc`,
        { userJwt: jwt },
        fetchFn,
      ),
    ]);
    if (!mRes.ok || !lRes.ok || !Array.isArray(mRes.data) || !Array.isArray(lRes.data)) {
      return jsonResponse(503, {
        error: 'Could not build your analytics report right now. Please try again.',
        code: 'DATA_UNAVAILABLE',
      });
    }
    const logs = lRes.data;
    const meals = mRes.data;
    const header = 'date,steps,water_ml,weight_kg,sleep_hours,meals_logged,total_calories,total_protein_g';
    const byDate = new Map<string, { count: number; cal: number; pro: number }>();
    for (const m of meals) {
      const d = String(m.logged_at || '').slice(0, 10);
      const cur = byDate.get(d) ?? { count: 0, cal: 0, pro: 0 };
      cur.count += 1;
      cur.cal += Number(m.calories || 0);
      cur.pro += Number(m.protein_g || 0);
      byDate.set(d, cur);
    }
    const rows = logs.map((l) => {
      const d = String(l.log_date || '');
      const m = byDate.get(d) ?? { count: 0, cal: 0, pro: 0 };
      return [d, l.steps ?? 0, l.water_ml ?? 0, l.weight_kg ?? '', l.sleep_hours ?? '', m.count, Math.round(m.cal), Math.round(m.pro)]
        .map(csvEscape)
        .join(',');
    });
    return jsonResponse(200, { format: 'csv', days, csv: [header, ...rows].join('\n') });
  }

  // ---- Data Portability Export (JSON for all authenticated users) ----
  if (resource === 'export' && req.method === 'GET') {
    const [pRes, mRes, lRes, sRes] = await Promise.all([
      callSupabaseRest<Record<string, unknown>[]>(cfg, `/profiles?id=eq.${encodeURIComponent(user.id)}`, { userJwt: jwt }, fetchFn),
      callSupabaseRest<Record<string, unknown>[]>(cfg, `/meals?user_id=eq.${encodeURIComponent(user.id)}&order=logged_at.desc`, { userJwt: jwt }, fetchFn),
      callSupabaseRest<Record<string, unknown>[]>(cfg, `/daily_logs?user_id=eq.${encodeURIComponent(user.id)}&order=log_date.desc`, { userJwt: jwt }, fetchFn),
      callSupabaseRest<Record<string, unknown>[]>(cfg, `/saved_foods?user_id=eq.${encodeURIComponent(user.id)}`, { userJwt: jwt }, fetchFn),
    ]);
    if (!pRes.ok || !mRes.ok || !lRes.ok || !sRes.ok) {
      return jsonResponse(503, {
        error: 'Could not load all of your data for export right now. Nothing was exported; please try again.',
        code: 'DATA_UNAVAILABLE',
      });
    }
    if (!Array.isArray(pRes.data) || !Array.isArray(mRes.data) || !Array.isArray(lRes.data) || !Array.isArray(sRes.data)) {
      return jsonResponse(503, {
        error: 'The export response was incomplete. Nothing was exported; please try again.',
        code: 'DATA_UNAVAILABLE',
      });
    }
    return jsonResponse(200, {
      exportedAt: new Date().toISOString(),
      account: { id: user.id, email: user.email },
      profile: pRes.data[0] ?? null,
      meals: mRes.data,
      dailyLogs: lRes.data,
      savedFoods: sRes.data,
    });
  }

  // ---- Account Deletion ----
  if (resource === 'delete-account' && req.method === 'POST') {
    const b = asObj(req.body);
    if (b.confirmText !== 'DELETE MY ACCOUNT') {
      return jsonResponse(400, { error: 'Type "DELETE MY ACCOUNT" to confirm permanent deletion.' });
    }
    // Refuse before touching any data if full deletion cannot be completed.
    if (!cfg.serviceRoleKey) {
      return jsonResponse(503, {
        error:
          'Account deletion is temporarily unavailable because server SUPABASE_SERVICE_ROLE_KEY is not configured. No data was deleted.',
        code: 'ACCOUNT_DELETION_UNAVAILABLE',
      });
    }
    // Delete the auth user first; FK ON DELETE CASCADE removes profiles, meals,
    // daily_logs, saved_foods, subscriptions and ai_usage_logs atomically.
    const delRes = await callSupabaseAuth(
      cfg,
      `/admin/users/${encodeURIComponent(user.id)}`,
      { method: 'DELETE', useServiceRole: true },
      fetchFn,
    );
    if (delRes.unreachable || delRes.status >= 500) {
      return jsonResponse(503, { error: 'Authentication service unreachable. No data was deleted; please retry.' });
    }
    if (!delRes.ok) {
      return jsonResponse(502, {
        error: 'Could not delete the account. No wellness records were removed; please contact support.',
        code: 'ACCOUNT_DELETION_FAILED',
      });
    }

    // Best-effort cleanup in case a deployment is missing one of the cascades.
    await Promise.all([
      callSupabaseRest(cfg, `/meals?user_id=eq.${encodeURIComponent(user.id)}`, { method: 'DELETE', useServiceRole: true }, fetchFn),
      callSupabaseRest(cfg, `/daily_logs?user_id=eq.${encodeURIComponent(user.id)}`, { method: 'DELETE', useServiceRole: true }, fetchFn),
      callSupabaseRest(cfg, `/saved_foods?user_id=eq.${encodeURIComponent(user.id)}`, { method: 'DELETE', useServiceRole: true }, fetchFn),
      callSupabaseRest(cfg, `/profiles?id=eq.${encodeURIComponent(user.id)}`, { method: 'DELETE', useServiceRole: true }, fetchFn),
    ]);

    return jsonResponse(
      200,
      {
        ok: true,
        authDeleted: true,
        message: 'Your account and wellness records have been permanently deleted.',
      },
      {
        'Set-Cookie': [
          formatCookie('syl_at', '', {
            maxAge: 0,
            secure: req.isSecure || process.env.NODE_ENV === 'production',
            httpOnly: true,
            sameSite: 'Lax',
          }),
          formatCookie('syl_rt', '', {
            maxAge: 0,
            secure: req.isSecure || process.env.NODE_ENV === 'production',
            httpOnly: true,
            sameSite: 'Lax',
          }),
        ],
      },
    );
  }

  // ---- Authenticated Admin-Only Metrics ----
  if (resource === 'admin-metrics' && req.method === 'GET') {
    const pRes = await callSupabaseRest<{ role?: string }[]>(
      cfg,
      `/profiles?id=eq.${encodeURIComponent(user.id)}&select=role`,
      { userJwt: jwt },
      fetchFn,
    );
    if (!pRes.ok || !Array.isArray(pRes.data)) {
      return jsonResponse(503, {
        error: 'Could not verify admin access right now. Please try again.',
        code: 'DATA_UNAVAILABLE',
      });
    }
    const role = pRes.data[0]?.role;
    if (role !== 'admin') {
      return jsonResponse(403, { error: 'Admin privileges required.' });
    }
    type AdminSubRow = Pick<SubscriptionRow, 'plan' | 'billing_cycle' | 'status' | 'current_period_end'>;
    const [evRes, subRes, aiRes] = await Promise.all([
      callSupabaseRest<{ event_name: string }[]>(cfg, '/analytics_events?select=event_name&limit=1000', { useServiceRole: true, userJwt: jwt }, fetchFn),
      callSupabaseRest<AdminSubRow[]>(
        cfg,
        '/subscriptions?select=plan,billing_cycle,status,current_period_end&limit=1000',
        { useServiceRole: true, userJwt: jwt },
        fetchFn,
      ),
      callSupabaseRest<{ estimated_cost_usd: number }[]>(cfg, '/ai_usage_logs?select=estimated_cost_usd&limit=1000', { useServiceRole: true, userJwt: jwt }, fetchFn),
    ]);
    if (
      !evRes.ok ||
      !subRes.ok ||
      !aiRes.ok ||
      !Array.isArray(evRes.data) ||
      !Array.isArray(subRes.data) ||
      !Array.isArray(aiRes.data)
    ) {
      return jsonResponse(503, {
        error: 'Could not load admin metrics right now. Please try again.',
        code: 'DATA_UNAVAILABLE',
      });
    }
    const events = evRes.data;
    const subs = subRes.data;
    const aiLogs = aiRes.data;

    const eventCounts: Record<string, number> = {};
    for (const e of events) eventCounts[e.event_name] = (eventCounts[e.event_name] ?? 0) + 1;
    // Use the same server-side entitlement evaluator as live requests.
    const activePro = subs.filter(
      (s) => evaluateSubscriptionRow({ user_id: '', ...s }).plan === 'pro',
    ).length;
    const totalAiCostUsd = Number(aiLogs.reduce((s, r) => s + Number(r.estimated_cost_usd || 0), 0).toFixed(4));

    return jsonResponse(200, {
      eventCounts,
      activeProSubscriptions: activePro,
      totalTrackedSubscriptions: subs.length,
      totalAiCallsSampled: aiLogs.length,
      estimatedAiCostUsd: totalAiCostUsd,
    });
  }

  return jsonResponse(404, { error: 'Unknown data resource.' });
}
