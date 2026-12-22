import test from 'node:test';
import assert from 'node:assert/strict';
import { handleDataRequest } from '../server/dataHandler.ts';
import { handleCoachRequest } from '../server/coachHandler.ts';
import { handleFoodRequest } from '../server/foodHandler.ts';
import { handleBillingRequest } from '../server/billingHandler.ts';
import { MemoryRateLimitStore, UnavailableRateLimitStore } from '../server/rateLimit.ts';
import type { RateLimitStore } from '../server/rateLimit.ts';
import type { NormalizedRequest } from '../server/http.ts';
import type { SupabaseConfig } from '../server/supabaseServer.ts';

const USER_ID = '11111111-1111-4111-8111-111111111111';
const USER = {
  id: USER_ID,
  email: 'alice@example.com',
  email_confirmed_at: '2026-01-01T00:00:00.000Z',
};

const MOCK_CFG: SupabaseConfig = {
  url: 'https://example-project.supabase.co',
  anonKey: 'test-anon-key',
  serviceRoleKey: 'test-service-role-key',
};

function makeReq(overrides: Partial<NormalizedRequest> = {}): NormalizedRequest {
  return {
    method: 'POST',
    url: '/api/data',
    query: {},
    headers: { host: 'localhost:5173', origin: 'http://localhost:5173' },
    body: {},
    ip: '198.51.100.10',
    origin: 'http://localhost:5173',
    isSecure: false,
    ...overrides,
  };
}

function authedReq(overrides: Partial<NormalizedRequest> = {}): NormalizedRequest {
  const base = makeReq(overrides);
  return {
    ...base,
    headers: { host: 'localhost:5173', origin: 'http://localhost:5173', cookie: 'syl_at=at_1', ...(overrides.headers ?? {}) },
  };
}

function jsonRes(data: unknown, status = 200): Response {
  return new Response(JSON.stringify(data), { status, headers: { 'Content-Type': 'application/json' } });
}

async function withEnv<T>(
  vars: Record<string, string | undefined>,
  fn: () => T | Promise<T>,
): Promise<T> {
  const saved = new Map<string, string | undefined>();
  for (const [k, v] of Object.entries(vars)) {
    saved.set(k, process.env[k]);
    if (v === undefined) delete process.env[k];
    else process.env[k] = v;
  }
  try {
    return await fn();
  } finally {
    for (const [k, v] of saved) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
  }
}

function parseBody(init?: RequestInit): Record<string, unknown> | null {
  if (!init?.body) return null;
  try {
    return JSON.parse(String(init.body)) as Record<string, unknown>;
  } catch {
    return null;
  }
}

type RouteHandler = (
  url: string,
  init: RequestInit | undefined,
  body: Record<string, unknown> | null,
) => Response | Promise<Response>;

function routedFetch(routes: Array<[RegExp, RouteHandler]>, fallback?: RouteHandler): typeof fetch {
  return (async (input: string | URL | Request, init?: RequestInit) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
    const body = parseBody(init);
    for (const [re, handler] of routes) {
      if (re.test(url)) return handler(url, init, body);
    }
    if (fallback) return fallback(url, init, body);
    return jsonRes({ message: 'unmatched mock route' }, 404);
  }) as typeof fetch;
}

const AUTH_OK: [RegExp, RouteHandler] = [/\/auth\/v1\/user$/, () => jsonRes(USER)];
const FREE_SUB: [RegExp, RouteHandler] = [/\/rest\/v1\/subscriptions/, () => jsonRes([])];
const PRO_ROW = {
  user_id: USER_ID,
  plan: 'pro',
  billing_cycle: 'monthly',
  status: 'active',
  provider_subscription_id: 'sub_1',
  current_period_end: '2099-01-01T00:00:00.000Z',
};

function bodyOf(res: { body: unknown }): Record<string, unknown> {
  return res.body as Record<string, unknown>;
}

// ---------------------------------------------------------------------------
// Phase 4/5: data handler
// ---------------------------------------------------------------------------

test('Data: auth outages and unverified accounts fail closed before any data access', async () => {
  let dataCalls = 0;
  const countingRest: [RegExp, RouteHandler] = [/\/rest\/v1\//, () => {
    dataCalls++;
    return jsonRes([]);
  }];
  const bootstrapReq = () =>
    authedReq({ method: 'GET', url: '/api/data?resource=bootstrap', query: { resource: 'bootstrap' } });

  const auth500 = await handleDataRequest(bootstrapReq(), {
    config: MOCK_CFG,
    rateLimit: new MemoryRateLimitStore(),
    fetchFn: routedFetch([
      [/\/auth\/v1\/user$/, () => jsonRes({ msg: 'down' }, 500)],
      countingRest,
    ]),
  });
  assert.equal(auth500.status, 503);
  assert.equal(auth500.headers['Retry-After'], '5');
  assert.equal(dataCalls, 0);

  const authDown = await handleDataRequest(bootstrapReq(), {
    config: MOCK_CFG,
    rateLimit: new MemoryRateLimitStore(),
    fetchFn: routedFetch([
      [/\/auth\/v1\/user$/, () => Promise.reject(new Error('offline'))],
      countingRest,
    ]),
  });
  assert.equal(authDown.status, 503);
  assert.equal(dataCalls, 0);

  const unverified = await handleDataRequest(bootstrapReq(), {
    config: MOCK_CFG,
    rateLimit: new MemoryRateLimitStore(),
    fetchFn: routedFetch([
      [/\/auth\/v1\/user$/, () => jsonRes({ id: USER_ID, email: USER.email, email_confirmed_at: null })],
      countingRest,
    ]),
  });
  assert.equal(unverified.status, 403);
  assert.equal(bodyOf(unverified).code, 'EMAIL_NOT_VERIFIED');
  assert.equal(dataCalls, 0);
});

test('Data: analytics validates before rate limiting, fails closed without storage, and hashes identifiers', async () => {
  const unavailable: RateLimitStore = new UnavailableRateLimitStore();
  const analyticsReq = (body: Record<string, unknown>, cookie = false) =>
    makeReq({
      query: { resource: 'analytics' },
      body,
      headers: {
        host: 'localhost:5173',
        origin: 'http://localhost:5173',
        ...(cookie ? { cookie: 'syl_at=at_1' } : {}),
      },
    });

  // Invalid event name is rejected before the unavailable limiter is touched.
  const invalid = await handleDataRequest(analyticsReq({ eventName: '<script>' }), {
    config: MOCK_CFG,
    rateLimit: unavailable,
  });
  assert.equal(invalid.status, 400);

  const limited = await handleDataRequest(analyticsReq({ eventName: 'onboarding_completed' }), {
    config: MOCK_CFG,
    rateLimit: unavailable,
  });
  assert.equal(limited.status, 503);
  assert.equal(bodyOf(limited).code, 'RATE_LIMIT_UNAVAILABLE');

  const noService = await handleDataRequest(analyticsReq({ eventName: 'onboarding_completed' }), {
    config: { url: MOCK_CFG.url, anonKey: MOCK_CFG.anonKey },
    rateLimit: new MemoryRateLimitStore(),
  });
  assert.equal(noService.status, 503);
  assert.equal(bodyOf(noService).code, 'ANALYTICS_UNAVAILABLE');

  const insert500 = await handleDataRequest(analyticsReq({ eventName: 'onboarding_completed' }), {
    config: MOCK_CFG,
    rateLimit: new MemoryRateLimitStore(),
    fetchFn: routedFetch([[/\/rest\/v1\/analytics_events$/, () => jsonRes({ message: 'db down' }, 500)]]),
  });
  assert.equal(insert500.status, 503);
  assert.equal(bodyOf(insert500).code, 'DATA_UNAVAILABLE');

  const insert400 = await handleDataRequest(analyticsReq({ eventName: 'onboarding_completed' }), {
    config: MOCK_CFG,
    rateLimit: new MemoryRateLimitStore(),
    fetchFn: routedFetch([[/\/rest\/v1\/analytics_events$/, () => jsonRes({ message: 'bad row' }, 400)]]),
  });
  assert.equal(insert400.status, 503);
  assert.equal(bodyOf(insert400).code, 'ANALYTICS_UNAVAILABLE');

  let inserted: Record<string, unknown> | null = null;
  const success = await handleDataRequest(
    analyticsReq(
      {
        eventName: 'onboarding_completed',
        metadata: {
          plan: 'pro',
          cycle: 'annual',
          source: 'landing-page',
          goal: 'not-a-goal',
          badKey: 'ignored',
          secret: 'user@example.com',
        },
        userEmail: 'alice@example.com',
      },
      true,
    ),
    {
      config: MOCK_CFG,
      rateLimit: new MemoryRateLimitStore(),
      fetchFn: routedFetch([
        AUTH_OK,
        [
          /\/rest\/v1\/analytics_events$/,
          (_url, _init, body) => {
            inserted = body;
            return jsonRes({}, 201);
          },
        ],
      ]),
    },
  );
  assert.equal(success.status, 202);
  assert.deepEqual(success.body, { ok: true, persisted: true });
  assert.ok(inserted);
  const row = inserted as unknown as Record<string, unknown>;
  assert.equal(row.event_name, 'onboarding_completed');
  assert.deepEqual(row.metadata, { plan: 'pro', cycle: 'annual', source: 'landing-page' });
  assert.match(String(row.user_id_hash), /^[0-9a-f]{24}$/);
  assert.notEqual(row.user_id_hash, USER_ID);
  assert.doesNotMatch(JSON.stringify(row), /alice@example\.com/);
});

test('Data: bootstrap, export, report, saved-foods, meal-plan, and admin reads fail closed on errors or malformed payloads', async () => {
  const getReq = (resource: string, extra: Record<string, unknown> = {}) =>
    authedReq({ method: 'GET', url: `/api/data?resource=${resource}`, query: { resource, ...extra } });

  const bootstrap500 = await handleDataRequest(getReq('bootstrap'), {
    config: MOCK_CFG,
    rateLimit: new MemoryRateLimitStore(),
    fetchFn: routedFetch([
      AUTH_OK,
      FREE_SUB,
      [/\/rest\/v1\/profiles/, () => jsonRes({ message: 'down' }, 500)],
      [/\/rest\/v1\/(meals|daily_logs|saved_foods)/, () => jsonRes([])],
    ]),
  });
  assert.equal(bootstrap500.status, 503);
  assert.equal(bodyOf(bootstrap500).code, 'DATA_UNAVAILABLE');

  const bootstrapMalformed = await handleDataRequest(getReq('bootstrap'), {
    config: MOCK_CFG,
    rateLimit: new MemoryRateLimitStore(),
    fetchFn: routedFetch([
      AUTH_OK,
      FREE_SUB,
      [/\/rest\/v1\/profiles/, () => jsonRes({ not: 'an array' })],
      [/\/rest\/v1\/(meals|daily_logs|saved_foods)/, () => jsonRes([])],
    ]),
  });
  assert.equal(bootstrapMalformed.status, 503);
  assert.equal(bodyOf(bootstrapMalformed).code, 'DATA_UNAVAILABLE');

  const bootstrapSuccess = await handleDataRequest(getReq('bootstrap'), {
    config: MOCK_CFG,
    rateLimit: new MemoryRateLimitStore(),
    fetchFn: routedFetch([
      AUTH_OK,
      FREE_SUB,
      [/\/rest\/v1\/profiles/, () => jsonRes([{ id: USER_ID }])],
      [/\/rest\/v1\/meals/, () => jsonRes([{ id: 'm1', name: 'Oats' }])],
      [/\/rest\/v1\/daily_logs/, () => jsonRes([])],
      [/\/rest\/v1\/saved_foods/, () => jsonRes([])],
    ]),
  });
  assert.equal(bootstrapSuccess.status, 200);
  assert.deepEqual(bodyOf(bootstrapSuccess).profile, { id: USER_ID });
  assert.deepEqual(bodyOf(bootstrapSuccess).meals, [{ id: 'm1', name: 'Oats' }]);

  const export500 = await handleDataRequest(getReq('export'), {
    config: MOCK_CFG,
    rateLimit: new MemoryRateLimitStore(),
    fetchFn: routedFetch([
      AUTH_OK,
      FREE_SUB,
      [/\/rest\/v1\/meals/, () => jsonRes({ message: 'down' }, 500)],
      [/\/rest\/v1\/(profiles|daily_logs|saved_foods)/, () => jsonRes([])],
    ]),
  });
  assert.equal(export500.status, 503);
  assert.equal(bodyOf(export500).code, 'DATA_UNAVAILABLE');

  const exportMalformed = await handleDataRequest(getReq('export'), {
    config: MOCK_CFG,
    rateLimit: new MemoryRateLimitStore(),
    fetchFn: routedFetch([
      AUTH_OK,
      FREE_SUB,
      [/\/rest\/v1\/saved_foods/, () => jsonRes({ oops: true })],
      [/\/rest\/v1\/(profiles|meals|daily_logs)/, () => jsonRes([])],
    ]),
  });
  assert.equal(exportMalformed.status, 503);
  assert.equal(bodyOf(exportMalformed).code, 'DATA_UNAVAILABLE');

  const saved500 = await handleDataRequest(getReq('saved-foods'), {
    config: MOCK_CFG,
    rateLimit: new MemoryRateLimitStore(),
    fetchFn: routedFetch([
      AUTH_OK,
      FREE_SUB,
      [/\/rest\/v1\/saved_foods/, () => jsonRes({ message: 'down' }, 500)],
    ]),
  });
  assert.equal(saved500.status, 503);
  assert.equal(bodyOf(saved500).code, 'DATA_UNAVAILABLE');

  const saved400 = await handleDataRequest(getReq('saved-foods'), {
    config: MOCK_CFG,
    rateLimit: new MemoryRateLimitStore(),
    fetchFn: routedFetch([
      AUTH_OK,
      FREE_SUB,
      [/\/rest\/v1\/saved_foods/, () => jsonRes({ message: 'bad request' }, 400)],
    ]),
  });
  assert.equal(saved400.status, 502);
  assert.equal(bodyOf(saved400).code, 'DATA_UNAVAILABLE');

  // Free plan gates Pro-only resources server-side.
  let proFetches = 0;
  const proGateFetch = routedFetch([
    AUTH_OK,
    FREE_SUB,
    [/\/rest\/v1\//, () => {
      proFetches++;
      return jsonRes([]);
    }],
  ]);
  const freeReport = await handleDataRequest(getReq('analytics-report'), {
    config: MOCK_CFG,
    rateLimit: new MemoryRateLimitStore(),
    fetchFn: proGateFetch,
  });
  assert.equal(freeReport.status, 403);
  assert.equal(bodyOf(freeReport).code, 'PRO_REQUIRED');
  const freePlan = await handleDataRequest(getReq('meal-plan'), {
    config: MOCK_CFG,
    rateLimit: new MemoryRateLimitStore(),
    fetchFn: proGateFetch,
  });
  assert.equal(freePlan.status, 403);
  assert.equal(bodyOf(freePlan).code, 'PRO_REQUIRED');
  assert.equal(proFetches, 0);

  // Pro report failure and meal-plan profile failure surface 503 instead of empty data.
  const proSub: [RegExp, RouteHandler] = [/\/rest\/v1\/subscriptions/, () => jsonRes([PRO_ROW])];
  const proReportFail = await handleDataRequest(getReq('analytics-report'), {
    config: MOCK_CFG,
    rateLimit: new MemoryRateLimitStore(),
    fetchFn: routedFetch([
      AUTH_OK,
      proSub,
      [/\/rest\/v1\/daily_logs/, () => jsonRes({ message: 'down' }, 500)],
      [/\/rest\/v1\/meals/, () => jsonRes([])],
    ]),
  });
  assert.equal(proReportFail.status, 503);
  assert.equal(bodyOf(proReportFail).code, 'DATA_UNAVAILABLE');

  const proPlanFail = await handleDataRequest(getReq('meal-plan'), {
    config: MOCK_CFG,
    rateLimit: new MemoryRateLimitStore(),
    fetchFn: routedFetch([
      AUTH_OK,
      proSub,
      [/\/rest\/v1\/profiles/, () => jsonRes({ message: 'down' }, 500)],
    ]),
  });
  assert.equal(proPlanFail.status, 503);
  assert.equal(bodyOf(proPlanFail).code, 'DATA_UNAVAILABLE');

  const nonAdmin = await handleDataRequest(getReq('admin-metrics'), {
    config: MOCK_CFG,
    rateLimit: new MemoryRateLimitStore(),
    fetchFn: routedFetch([
      AUTH_OK,
      FREE_SUB,
      [/\/rest\/v1\/profiles\?id=eq\.[^&]+&select=role/, () => jsonRes([{ role: 'user' }])],
    ]),
  });
  assert.equal(nonAdmin.status, 403);

  const adminMetricsFail = await handleDataRequest(getReq('admin-metrics'), {
    config: MOCK_CFG,
    rateLimit: new MemoryRateLimitStore(),
    fetchFn: routedFetch([
      AUTH_OK,
      FREE_SUB,
      [/\/rest\/v1\/profiles\?id=eq\.[^&]+&select=role/, () => jsonRes([{ role: 'admin' }])],
      [/\/rest\/v1\/analytics_events/, () => jsonRes({ message: 'down' }, 500)],
      [/\/rest\/v1\/(subscriptions|ai_usage_logs)/, () => jsonRes([])],
    ]),
  });
  assert.equal(adminMetricsFail.status, 503);
  assert.equal(bodyOf(adminMetricsFail).code, 'DATA_UNAVAILABLE');

  const adminMetrics = await handleDataRequest(getReq('admin-metrics'), {
    config: MOCK_CFG,
    rateLimit: new MemoryRateLimitStore(),
    fetchFn: routedFetch([
      AUTH_OK,
      [/\/rest\/v1\/profiles\?id=eq\.[^&]+&select=role/, () => jsonRes([{ role: 'admin' }])],
      [/\/rest\/v1\/analytics_events/, () => jsonRes([{ event_name: 'onboarding_completed' }, { event_name: 'onboarding_completed' }])],
      [/\/rest\/v1\/subscriptions/, () => jsonRes([PRO_ROW, { ...PRO_ROW, user_id: 'b', status: 'expired' }])],
      [/\/rest\/v1\/ai_usage_logs/, () => jsonRes([{ estimated_cost_usd: 0.5 }, { estimated_cost_usd: 0.25 }])],
    ]),
  });
  assert.equal(adminMetrics.status, 200);
  assert.deepEqual(bodyOf(adminMetrics), {
    eventCounts: { onboarding_completed: 2 },
    activeProSubscriptions: 1,
    totalTrackedSubscriptions: 2,
    totalAiCallsSampled: 2,
    estimatedAiCostUsd: 0.75,
  });
});

test('Data: profile, daily-log, and saved-food writes sanitize inputs and fail closed on outages', async () => {
  let captured: Record<string, unknown> | null = null;
  const profileWrite = await handleDataRequest(
    authedReq({
      query: { resource: 'profile' },
      body: {
        full_name: '  Alice\u0000  ',
        track_type: 'gym',
        goal: 'gain',
        sex: 'female',
        age: 500,
        height_cm: 9999,
        weight_kg: 1,
        activity_level: 'superhuman',
        daily_calorie_goal: 99999,
        daily_step_goal: -1,
        daily_water_goal_ml: 999999,
        dietary_preference: 'hacker',
        allergies: [' peanuts ', 42, 'x'.repeat(100), ''],
        ai_consent: 1,
        reminders_enabled: 0,
        reminder_time: '25:99',
      },
    }),
    {
      config: MOCK_CFG,
      rateLimit: new MemoryRateLimitStore(),
      fetchFn: routedFetch([
        AUTH_OK,
        FREE_SUB,
        [
          /\/rest\/v1\/profiles\?on_conflict=id$/,
          (_url, init) => {
            captured = parseBody(init);
            return jsonRes([captured], 201);
          },
        ],
      ]),
    },
  );
  assert.equal(profileWrite.status, 200);
  const p = captured as unknown as Record<string, unknown>;
  assert.ok(p);
  assert.equal(p.id, USER_ID);
  assert.equal(p.full_name, 'Alice');
  assert.equal(p.track_type, 'gym');
  assert.equal(p.goal, 'gain');
  assert.equal(p.age, 100);
  assert.equal(p.height_cm, 240);
  assert.equal(p.weight_kg, 30);
  assert.equal(p.activity_level, 'moderate');
  assert.equal(p.daily_calorie_goal, 6000);
  assert.equal(p.daily_step_goal, 1000);
  assert.equal(p.daily_water_goal_ml, 8000);
  assert.equal(p.dietary_preference, 'none');
  assert.deepEqual(p.allergies, ['peanuts', 'x'.repeat(40)]);
  assert.equal(p.ai_consent, true);
  assert.equal(p.reminders_enabled, false);
  assert.equal(p.reminder_time, '09:00');

  const profile500 = await handleDataRequest(
    authedReq({ query: { resource: 'profile' }, body: { reminder_time: '07:30' } }),
    {
      config: MOCK_CFG,
      rateLimit: new MemoryRateLimitStore(),
      fetchFn: routedFetch([
        AUTH_OK,
        FREE_SUB,
        [/\/rest\/v1\/profiles\?on_conflict=id$/, () => jsonRes({ message: 'db down' }, 500)],
      ]),
    },
  );
  assert.equal(profile500.status, 503);
  assert.equal(bodyOf(profile500).code, 'DATA_UNAVAILABLE');

  const profile400 = await handleDataRequest(authedReq({ query: { resource: 'profile' }, body: {} }), {
    config: MOCK_CFG,
    rateLimit: new MemoryRateLimitStore(),
    fetchFn: routedFetch([
      AUTH_OK,
      FREE_SUB,
      [/\/rest\/v1\/profiles\?on_conflict=id$/, () => jsonRes({ message: 'raw provider detail' }, 400)],
    ]),
  });
  assert.equal(profile400.status, 400);
  assert.doesNotMatch(JSON.stringify(profile400.body), /raw provider detail/);

  let logPayload: Record<string, unknown> | null = null;
  const logWrite = await handleDataRequest(
    authedReq({
      query: { resource: 'daily-log' },
      body: {
        log_date: '2026-02-31',
        weight_kg: 5,
        steps: -100,
        water_ml: 999999,
        sleep_hours: 99,
        workouts: [
          { name: '  Run\u0000  ', type: 'bogus', duration_min: 9999, calories_burned: 99999, logged_at: 'not-a-date' },
          { name: '' },
          null,
        ],
      },
    }),
    {
      config: MOCK_CFG,
      rateLimit: new MemoryRateLimitStore(),
      fetchFn: routedFetch([
        AUTH_OK,
        FREE_SUB,
        [
          /\/rest\/v1\/daily_logs\?on_conflict=user_id,log_date$/,
          (_url, init) => {
            logPayload = parseBody(init);
            return jsonRes([logPayload], 201);
          },
        ],
      ]),
    },
  );
  assert.equal(logWrite.status, 200);
  const log = logPayload as unknown as Record<string, unknown>;
  assert.equal(log.user_id, USER_ID);
  assert.equal(log.log_date, new Date().toISOString().slice(0, 10));
  assert.equal(log.weight_kg, 20);
  assert.equal(log.steps, 0);
  assert.equal(log.water_ml, 20000);
  assert.equal(log.sleep_hours, 24);
  const workouts = log.workouts as Array<Record<string, unknown>>;
  assert.equal(workouts.length, 1);
  assert.equal(workouts[0].name, 'Run');
  assert.equal(workouts[0].type, 'walk');
  assert.equal(workouts[0].duration_min, 600);
  assert.equal(workouts[0].calories_burned, 5000);
  assert.equal(workouts[0].id, 'wk_1');
  assert.ok(!Number.isNaN(Date.parse(String(workouts[0].logged_at))));

  // Valid YYYY-MM-DD is preserved.
  let validLog: Record<string, unknown> | null = null;
  await handleDataRequest(
    authedReq({ query: { resource: 'daily-log' }, body: { log_date: '2026-02-28', steps: 5000 } }),
    {
      config: MOCK_CFG,
      rateLimit: new MemoryRateLimitStore(),
      fetchFn: routedFetch([
        AUTH_OK,
        FREE_SUB,
        [
          /\/rest\/v1\/daily_logs/,
          (_url, init) => {
            validLog = parseBody(init);
            return jsonRes([validLog], 201);
          },
        ],
      ]),
    },
  );
  assert.equal((validLog as unknown as Record<string, unknown>).log_date, '2026-02-28');

  const mealPost500 = await handleDataRequest(
    authedReq({ query: { resource: 'meal' }, body: { name: 'Oats', calories: 150, id: 'bogus-id' } }),
    {
      config: MOCK_CFG,
      rateLimit: new MemoryRateLimitStore(),
      fetchFn: routedFetch([
        AUTH_OK,
        FREE_SUB,
        [/\/rest\/v1\/meals/, () => jsonRes({ message: 'db down' }, 500)],
      ]),
    },
  );
  assert.equal(mealPost500.status, 503);
  assert.equal(bodyOf(mealPost500).code, 'DATA_UNAVAILABLE');

  const mealBadDelete = await handleDataRequest(authedReq({ method: 'DELETE', query: { resource: 'meal', id: '../x' } }), {
    config: MOCK_CFG,
    rateLimit: new MemoryRateLimitStore(),
    fetchFn: routedFetch([AUTH_OK, FREE_SUB]),
  });
  assert.equal(mealBadDelete.status, 400);

  const mealDelete500 = await handleDataRequest(
    authedReq({ method: 'DELETE', query: { resource: 'meal', id: USER_ID } }),
    {
      config: MOCK_CFG,
      rateLimit: new MemoryRateLimitStore(),
      fetchFn: routedFetch([
        AUTH_OK,
        FREE_SUB,
        [/\/rest\/v1\/meals/, () => jsonRes({ message: 'db down' }, 500)],
      ]),
    },
  );
  assert.equal(mealDelete500.status, 503);
  assert.equal(bodyOf(mealDelete500).code, 'DATA_UNAVAILABLE');

  // Free plan cannot save foods; Pro limit is enforced and quota check failures surface 503.
  const savedPostReq = authedReq({ query: { resource: 'saved-foods' }, body: { name: 'My oats' } });
  const freeSave = await handleDataRequest(savedPostReq, {
    config: MOCK_CFG,
    rateLimit: new MemoryRateLimitStore(),
    fetchFn: routedFetch([AUTH_OK, FREE_SUB]),
  });
  assert.equal(freeSave.status, 403);
  assert.equal(bodyOf(freeSave).code, 'PRO_REQUIRED');

  const proSub: [RegExp, RouteHandler] = [/\/rest\/v1\/subscriptions/, () => jsonRes([PRO_ROW])];
  const quotaFail = await handleDataRequest(savedPostReq, {
    config: MOCK_CFG,
    rateLimit: new MemoryRateLimitStore(),
    fetchFn: routedFetch([
      AUTH_OK,
      proSub,
      [/\/rest\/v1\/saved_foods\?user_id=eq\.[^&]+&select=id$/, () => jsonRes({ message: 'down' }, 500)],
    ]),
  });
  assert.equal(quotaFail.status, 503);

  const limitRows = Array.from({ length: 250 }, (_, i) => ({ id: `id-${i}` }));
  const limitHit = await handleDataRequest(savedPostReq, {
    config: MOCK_CFG,
    rateLimit: new MemoryRateLimitStore(),
    fetchFn: routedFetch([
      AUTH_OK,
      proSub,
      [/\/rest\/v1\/saved_foods\?user_id=eq\.[^&]+&select=id$/, () => jsonRes(limitRows)],
    ]),
  });
  assert.equal(limitHit.status, 403);
  assert.equal(bodyOf(limitHit).code, 'SAVED_FOODS_LIMIT');
});

test('Data: account deletion refuses before any data changes when auth deletion fails', async () => {
  const delReq = (confirmText = 'DELETE MY ACCOUNT') =>
    authedReq({ query: { resource: 'delete-account' }, body: { confirmText } });

  const badConfirm = await handleDataRequest(delReq('delete'), {
    config: MOCK_CFG,
    rateLimit: new MemoryRateLimitStore(),
    fetchFn: routedFetch([AUTH_OK, FREE_SUB]),
  });
  assert.equal(badConfirm.status, 400);

  const noService = await handleDataRequest(delReq(), {
    config: { url: MOCK_CFG.url, anonKey: MOCK_CFG.anonKey },
    rateLimit: new MemoryRateLimitStore(),
    fetchFn: routedFetch([AUTH_OK, FREE_SUB]),
  });
  assert.equal(noService.status, 503);
  assert.equal(bodyOf(noService).code, 'ACCOUNT_DELETION_UNAVAILABLE');

  const tableDeletes: string[] = [];
  const auth500 = await handleDataRequest(delReq(), {
    config: MOCK_CFG,
    rateLimit: new MemoryRateLimitStore(),
    fetchFn: routedFetch([
      AUTH_OK,
      FREE_SUB,
      [/\/auth\/v1\/admin\/users\//, () => jsonRes({ message: 'down' }, 500)],
      [
        /\/rest\/v1\/(meals|daily_logs|saved_foods|profiles)/,
        (url, init) => {
          if (init?.method === 'DELETE') tableDeletes.push(url);
          return jsonRes([]);
        },
      ],
    ]),
  });
  assert.equal(auth500.status, 503);
  assert.deepEqual(tableDeletes, []);
});

test('Data: account deletion 4xx failure returns 502 without touching wellness tables, success clears cookies', async () => {
  const delReq = () => authedReq({ query: { resource: 'delete-account' }, body: { confirmText: 'DELETE MY ACCOUNT' } });
  const filterCalls = (calls: string[]) => calls.filter((u) => /\/rest\/v1\/(meals|daily_logs|saved_foods|profiles)/.test(u));

  const failCalls: string[] = [];
  const auth400 = await handleDataRequest(delReq(), {
    config: MOCK_CFG,
    rateLimit: new MemoryRateLimitStore(),
    fetchFn: routedFetch([
      AUTH_OK,
      FREE_SUB,
      [
        /\/auth\/v1\/admin\/users\//,
        (url) => {
          failCalls.push(url);
          return jsonRes({ message: 'cannot delete' }, 400);
        },
      ],
      [
        /\/rest\/v1\//,
        (url) => {
          failCalls.push(url);
          return jsonRes([]);
        },
      ],
    ]),
  });
  assert.equal(auth400.status, 502);
  assert.equal(bodyOf(auth400).code, 'ACCOUNT_DELETION_FAILED');
  assert.equal(filterCalls(failCalls).length, 0);

  const okCalls: string[] = [];
  const deleted = await handleDataRequest(delReq(), {
    config: MOCK_CFG,
    rateLimit: new MemoryRateLimitStore(),
    fetchFn: routedFetch([
      AUTH_OK,
      FREE_SUB,
      [
        /\/auth\/v1\/admin\/users\//,
        (url) => {
          okCalls.push(url);
          return new Response(null, { status: 204 });
        },
      ],
      [
        /\/rest\/v1\//,
        (url) => {
          okCalls.push(url);
          return new Response(null, { status: 204 });
        },
      ],
    ]),
  });
  assert.equal(deleted.status, 200);
  assert.equal(bodyOf(deleted).ok, true);
  assert.equal(filterCalls(okCalls).length, 4);
  const setCookie = deleted.headers['Set-Cookie'];
  const cookies = Array.isArray(setCookie) ? setCookie : [setCookie];
  assert.ok(cookies.some((c) => c.startsWith('syl_at=;') && c.includes('Max-Age=0')));
  assert.ok(cookies.some((c) => c.startsWith('syl_rt=;') && c.includes('Max-Age=0')));
});

// ---------------------------------------------------------------------------
// Phase 5: coach handler
// ---------------------------------------------------------------------------

test('Coach: status rate limit, auth outage, and usage-store outage fail closed', async () => {
  const getReq = (ip = '198.51.100.70', cookie = false) =>
    makeReq({
      method: 'GET',
      url: '/api/coach',
      ip,
      headers: { host: 'localhost:5173', origin: 'http://localhost:5173', ...(cookie ? { cookie: 'syl_at=at_1' } : {}) },
    });

  const store = new MemoryRateLimitStore();
  for (let i = 0; i < 60; i++) {
    await store.incrementWindow('coach:status:ip:198.51.100.71', 600, 60);
  }
  const statusLimited = await handleCoachRequest(getReq('198.51.100.71'), {
    config: null,
    rateLimit: store,
    groqApiKey: '',
  });
  assert.equal(statusLimited.status, 429);
  assert.ok(Number(statusLimited.headers['Retry-After']) > 0);

  const authDown = await handleCoachRequest(getReq('198.51.100.72', true), {
    config: MOCK_CFG,
    rateLimit: new MemoryRateLimitStore(),
    groqApiKey: '',
    fetchFn: routedFetch([[/\/auth\/v1\/user$/, () => jsonRes({ message: 'down' }, 500)]]),
  });
  assert.equal(authDown.status, 503);
  assert.equal(bodyOf(authDown).code, 'AUTH_UNREACHABLE');

  const usageDown = await handleCoachRequest(getReq('198.51.100.73', true), {
    config: MOCK_CFG,
    rateLimit: new MemoryRateLimitStore(),
    groqApiKey: '',
    fetchFn: routedFetch([
      AUTH_OK,
      FREE_SUB,
      [/\/rest\/v1\/ai_usage_logs/, () => jsonRes({ message: 'down' }, 500)],
    ]),
  });
  assert.equal(usageDown.status, 503);
  assert.equal(bodyOf(usageDown).code, 'AI_USAGE_UNAVAILABLE');
});

test('Coach: invalid messages are rejected before consuming quota; failed Groq calls release quota', async () => {
  const postReq = (ip: string, body: Record<string, unknown>, cookie = false) =>
    makeReq({
      ip,
      headers: { host: 'localhost:5173', origin: 'http://localhost:5173', ...(cookie ? { cookie: 'syl_at=at_1' } : {}) },
      body,
    });

  // Validation precedes the rate limiter and quota.
  const unavailable: RateLimitStore = new UnavailableRateLimitStore();
  for (const messages of [[], [{ role: 'user', content: '   ' }], [{ role: 'user' }]]) {
    const invalid = await handleCoachRequest(postReq('198.51.100.80', { messages }), {
      config: null,
      rateLimit: unavailable,
      groqApiKey: '',
    });
    assert.equal(invalid.status, 400);
  }

  // Burst protection rejects before quota.
  const burstStore = new MemoryRateLimitStore();
  for (let i = 0; i < 20; i++) await burstStore.incrementWindow('coach:ip:198.51.100.81', 600, 20);
  const burst = await handleCoachRequest(
    postReq('198.51.100.81', { messages: [{ role: 'user', content: 'Hi' }] }),
    { config: null, rateLimit: burstStore, groqApiKey: '' },
  );
  assert.equal(burst.status, 429);
  assert.ok(Number(burst.headers['Retry-After']) > 0);

  // Signed-in user with Groq enabled: five failed upstream calls must not consume the daily quota or record usage.
  let groqMode: 'ok' | 'error' | 'empty' | 'throw' | 'blank' = 'error';
  let usagePosts = 0;
  const fetchFn = routedFetch([
    AUTH_OK,
    FREE_SUB,
    [
      /\/rest\/v1\/ai_usage_logs/,
      (_url, init) => {
        if (init?.method === 'POST') {
          usagePosts++;
          return jsonRes([{}], 201);
        }
        return jsonRes([]);
      },
    ],
    [
      /api\.groq\.com/,
      () => {
        if (groqMode === 'throw') return Promise.reject(new Error('network down'));
        if (groqMode === 'error') return jsonRes({ error: 'overloaded' }, 500);
        if (groqMode === 'empty') return jsonRes({ choices: [] });
        if (groqMode === 'blank') return jsonRes({ choices: [{ message: { content: '   ' } }] });
        return jsonRes({
          choices: [{ message: { content: 'Eat oats for breakfast.' } }],
          usage: { prompt_tokens: 12, completion_tokens: 6 },
        });
      },
    ],
  ]);
  const store = new MemoryRateLimitStore();
  const call = (ip: string) =>
    handleCoachRequest(postReq(ip, { messages: [{ role: 'user', content: 'What should I eat?' }] }, true), {
      config: MOCK_CFG,
      rateLimit: store,
      groqApiKey: 'test-groq-key',
      fetchFn,
    });

  const modes: Array<'error' | 'empty' | 'throw' | 'blank' | 'error'> = ['error', 'empty', 'throw', 'blank', 'error'];
  for (let i = 0; i < modes.length; i++) {
    groqMode = modes[i];
    const res = await call('198.51.100.82');
    assert.equal(res.status, 200);
    const b = bodyOf(res);
    assert.equal(b.mode, 'local');
    assert.equal(b.liveAiEnabled, false);
    assert.equal(b.reply, null);
    assert.equal(b.fallback, true);
    assert.deepEqual(b.quota, { used: 0, limit: 5, remaining: 5 });
  }
  assert.equal(usagePosts, 0);

  groqMode = 'ok';
  const ok = await call('198.51.100.82');
  assert.equal(ok.status, 200);
  const okBody = bodyOf(ok);
  assert.equal(okBody.mode, 'groq');
  assert.equal(okBody.liveAiEnabled, true);
  assert.equal(okBody.reply, 'Eat oats for breakfast.');
  assert.deepEqual(okBody.quota, { used: 1, limit: 5, remaining: 4 });
  assert.equal(usagePosts, 1);

  // Usage write failures for the DB check reject POST before consuming quota.
  const usageDown = await handleCoachRequest(
    postReq('198.51.100.83', { messages: [{ role: 'user', content: 'Hello' }] }, true),
    {
      config: MOCK_CFG,
      rateLimit: new MemoryRateLimitStore(),
      groqApiKey: '',
      fetchFn: routedFetch([
        AUTH_OK,
        FREE_SUB,
        [/\/rest\/v1\/ai_usage_logs/, () => jsonRes({ message: 'down' }, 500)],
      ]),
    },
  );
  assert.equal(usageDown.status, 503);
  assert.equal(bodyOf(usageDown).code, 'AI_USAGE_UNAVAILABLE');

  const usageStore = new MemoryRateLimitStore();
  const failedUsageCheck = await handleCoachRequest(
    postReq('198.51.100.84', { messages: [{ role: 'user', content: 'Hello' }] }, true),
    {
      config: MOCK_CFG,
      rateLimit: usageStore,
      groqApiKey: '',
      fetchFn: routedFetch([
        AUTH_OK,
        FREE_SUB,
        [/\/rest\/v1\/ai_usage_logs/, () => jsonRes({ message: 'down' }, 500)],
      ]),
    },
  );
  assert.equal(failedUsageCheck.status, 503);
  assert.equal(bodyOf(failedUsageCheck).code, 'AI_USAGE_UNAVAILABLE');

  // Anonymous local-mode quota is still enforced (3/day per IP).
  const anonStore = new MemoryRateLimitStore();
  const anonCall = (ip: string) =>
    handleCoachRequest(postReq(ip, { messages: [{ role: 'user', content: 'Hi' }] }), {
      config: null,
      rateLimit: anonStore,
      groqApiKey: '',
    });
  for (let i = 0; i < 3; i++) {
    const local = await anonCall('198.51.100.85');
    assert.equal(local.status, 200);
    assert.equal(bodyOf(local).mode, 'local');
    assert.equal(bodyOf(local).liveAiEnabled, false);
    assert.equal(bodyOf(local).fallback, undefined);
  }
  const fourthAnon = await anonCall('198.51.100.85');
  assert.equal(fourthAnon.status, 429);
  assert.equal(bodyOf(fourthAnon).code, 'PREVIEW_QUOTA_REACHED');
});

// ---------------------------------------------------------------------------
// Phase 5: food handler
// ---------------------------------------------------------------------------

test('Food: requests are validated before rate limiting and unconfigured upstream returns empty local mode', async () => {
  const unavailable: RateLimitStore = new UnavailableRateLimitStore();
  const foodReq = (query: Record<string, string>) =>
    makeReq({ method: 'GET', url: '/api/food', query });

  assert.equal((await handleFoodRequest(foodReq({ action: 'search', q: '   ' }), { rateLimit: unavailable, usdaApiKey: 'key' })).status, 400);
  assert.equal((await handleFoodRequest(foodReq({ action: 'barcode', code: '12' }), { rateLimit: unavailable, usdaApiKey: 'key' })).status, 400);
  assert.equal((await handleFoodRequest(foodReq({ action: 'delete' }), { rateLimit: unavailable, usdaApiKey: 'key' })).status, 404);

  const status = await handleFoodRequest(foodReq({ action: 'status' }), { rateLimit: unavailable, usdaApiKey: 'key' });
  assert.equal(status.status, 200);
  assert.deepEqual(status.body, { usdaEnabled: true });

  const noKey = await handleFoodRequest(foodReq({ action: 'search', q: 'oats' }), { rateLimit: unavailable, usdaApiKey: '' });
  assert.equal(noKey.status, 200);
  assert.deepEqual(noKey.body, { usdaEnabled: false, foods: [] });

  const demoKey = await handleFoodRequest(foodReq({ action: 'search', q: 'oats' }), { rateLimit: unavailable, usdaApiKey: 'DEMO_KEY' });
  assert.equal(demoKey.status, 200);
  assert.deepEqual(demoKey.body, { usdaEnabled: false, foods: [] });

  const limited = await handleFoodRequest(foodReq({ action: 'search', q: 'oats' }), { rateLimit: unavailable, usdaApiKey: 'real-key' });
  assert.equal(limited.status, 503);
  assert.equal(bodyOf(limited).code, 'RATE_LIMIT_UNAVAILABLE');
});

test('Food: upstream failures return 503, successes are cached, and IP budget is enforced', async () => {
  const foodReq = (query: Record<string, string>, ip = '198.51.100.90') =>
    makeReq({ method: 'GET', url: '/api/food', query, ip });

  let fetchCalls = 0;
  let mode: 'ok' | 'error' | 'malformed' | 'throw' = 'error';
  const fetchFn = routedFetch([
    [
      /api\.nal\.usda\.gov/,
      () => {
        fetchCalls++;
        if (mode === 'throw') return Promise.reject(new Error('offline'));
        if (mode === 'error') return jsonRes({ error: 'upstream down' }, 500);
        if (mode === 'malformed') return jsonRes({ notFoods: [] });
        return jsonRes({ foods: [{ fdcId: 1, description: 'Oats' }, { fdcId: 2, description: 'Oats 2' }] });
      },
    ],
  ]);
  const store = new MemoryRateLimitStore();
  const deps = { rateLimit: store, fetchFn, usdaApiKey: 'usda-secret-key' };

  for (const m of ['error', 'malformed', 'throw'] as const) {
    mode = m;
    const res = await handleFoodRequest(foodReq({ action: 'search', q: 'oats-upstream-test' }), deps);
    assert.equal(res.status, 503);
    assert.equal(bodyOf(res).code, 'FOOD_UPSTREAM_UNAVAILABLE');
    assert.equal(res.headers['Retry-After'], '5');
  }
  assert.equal(fetchCalls, 3);

  mode = 'ok';
  const ok = await handleFoodRequest(foodReq({ action: 'search', q: 'oats-upstream-test' }), deps);
  assert.equal(ok.status, 200);
  assert.equal(bodyOf(ok).usdaEnabled, true);
  assert.equal((bodyOf(ok).foods as unknown[]).length, 2);
  assert.equal(bodyOf(ok).cached, undefined);
  assert.equal(fetchCalls, 4);

  const cached = await handleFoodRequest(foodReq({ action: 'search', q: 'OATS-UPSTREAM-TEST' }), deps);
  assert.equal(cached.status, 200);
  assert.equal(bodyOf(cached).cached, true);
  assert.equal(fetchCalls, 4);

  // Barcode success is also supported and passes the numeric code to USDA.
  let barcodeUrl = '';
  const barcodeRes = await handleFoodRequest(foodReq({ action: 'barcode', code: '0123-4567-8901' }), {
    rateLimit: new MemoryRateLimitStore(),
    usdaApiKey: 'usda-secret-key',
    fetchFn: routedFetch([
      [
        /api\.nal\.usda\.gov/,
        (url) => {
          barcodeUrl = url;
          return jsonRes({ foods: [{ fdcId: 3, description: 'Bar' }] });
        },
      ],
    ]),
  });
  assert.equal(barcodeRes.status, 200);
  assert.match(barcodeUrl, /query=012345678901&pageSize=3/);
  assert.doesNotMatch(JSON.stringify(barcodeRes.body), /usda-secret-key/);

  // 40 requests per 5 minutes per IP.
  const limitedStore = new MemoryRateLimitStore();
  for (let i = 0; i < 40; i++) await limitedStore.incrementWindow('food:ip:198.51.100.91', 300, 40);
  const limited = await handleFoodRequest(foodReq({ action: 'search', q: 'rice' }, '198.51.100.91'), {
    rateLimit: limitedStore,
    fetchFn,
    usdaApiKey: 'usda-secret-key',
  });
  assert.equal(limited.status, 429);
  assert.ok(Number(limited.headers['Retry-After']) > 0);
});

// ---------------------------------------------------------------------------
// Phase 6: billing handler
// ---------------------------------------------------------------------------

test('Billing: auth outage returns 503 and checkout sync failures never return a checkout URL', async () => {
  const authDown = await handleBillingRequest(
    authedReq({ method: 'GET', query: { action: 'subscription' } }),
    {
      config: MOCK_CFG,
      rateLimit: new MemoryRateLimitStore(),
      fetchFn: routedFetch([[/\/auth\/v1\/user$/, () => jsonRes({ message: 'down' }, 500)]]),
    },
  );
  assert.equal(authDown.status, 503);
  assert.equal(bodyOf(authDown).code, 'AUTH_UNREACHABLE');
  assert.equal(authDown.headers['Retry-After'], '5');

  const noAuth = await handleBillingRequest(
    makeReq({ method: 'GET', query: { action: 'subscription' } }),
    { config: MOCK_CFG, rateLimit: new MemoryRateLimitStore() },
  );
  assert.equal(noAuth.status, 401);

  const checkoutEnv = {
    PAYMENTS_ENABLED: 'true',
    SUPABASE_SERVICE_ROLE_KEY: 'test-service-role-key',
    RAZORPAY_KEY_ID: 'rzp_test_key',
    RAZORPAY_KEY_SECRET: 'rzp_test_secret',
    RAZORPAY_WEBHOOK_SECRET: 'whsec_test',
    RAZORPAY_MONTHLY_PLAN_ID: 'plan_monthly',
    RAZORPAY_ANNUAL_PLAN_ID: 'plan_annual',
  };

  await withEnv(checkoutEnv, async () => {
    const noService = await handleBillingRequest(
      authedReq({ query: { action: 'create-checkout' }, body: { billingCycle: 'monthly' } }),
      {
        config: { url: MOCK_CFG.url, anonKey: MOCK_CFG.anonKey },
        rateLimit: new MemoryRateLimitStore(),
        fetchFn: routedFetch([AUTH_OK, FREE_SUB]),
      },
    );
    assert.equal(noService.status, 503);
    assert.equal(bodyOf(noService).code, 'BILLING_NOT_CONFIGURED');

    const dbFail = await handleBillingRequest(
      authedReq({ query: { action: 'create-checkout' }, body: { billingCycle: 'monthly' } }),
      {
        config: MOCK_CFG,
        rateLimit: new MemoryRateLimitStore(),
        fetchFn: routedFetch([
          AUTH_OK,
          [
            /\/rest\/v1\/subscriptions\?on_conflict=user_id$/,
            () => jsonRes({ message: 'db write failed' }, 500),
          ],
          [
            /api\.razorpay\.com\/v1\/subscriptions$/,
            () => jsonRes({ id: 'sub_new', short_url: 'https://rzp.example/checkout/sub_new' }),
          ],
        ]),
      },
    );
    assert.equal(dbFail.status, 503);
    assert.equal(bodyOf(dbFail).code, 'BILLING_SYNC_FAILED');
    assert.equal(bodyOf(dbFail).checkoutUrl, undefined);
    assert.equal(dbFail.headers['Retry-After'], '5');

    const providerError = await handleBillingRequest(
      authedReq({ query: { action: 'create-checkout' }, body: { billingCycle: 'annual' } }),
      {
        config: MOCK_CFG,
        rateLimit: new MemoryRateLimitStore(),
        fetchFn: routedFetch([
          AUTH_OK,
          [/api\.razorpay\.com/, () => jsonRes({ error: 'provider down' }, 502)],
        ]),
      },
    );
    assert.equal(providerError.status, 502);

    const providerTimeout = await handleBillingRequest(
      authedReq({ query: { action: 'create-checkout' }, body: { billingCycle: 'annual' } }),
      {
        config: MOCK_CFG,
        rateLimit: new MemoryRateLimitStore(),
        fetchFn: routedFetch([
          AUTH_OK,
          [/api\.razorpay\.com/, () => Promise.reject(new Error('timed out'))],
        ]),
      },
    );
    assert.equal(providerTimeout.status, 504);

    let pendingWriteBody: Record<string, unknown> | null = null;
    const ok = await handleBillingRequest(
      authedReq({ query: { action: 'create-checkout' }, body: { billingCycle: 'monthly' } }),
      {
        config: MOCK_CFG,
        rateLimit: new MemoryRateLimitStore(),
        fetchFn: routedFetch([
          AUTH_OK,
          [
            /\/rest\/v1\/subscriptions\?on_conflict=user_id$/,
            (_url, init) => {
              pendingWriteBody = parseBody(init);
              return jsonRes([{}], 201);
            },
          ],
          [
            /api\.razorpay\.com\/v1\/subscriptions$/,
            () => jsonRes({ id: 'sub_new', short_url: 'https://rzp.example/checkout/sub_new' }),
          ],
        ]),
      },
    );
    assert.equal(ok.status, 200);
    assert.equal(bodyOf(ok).checkoutUrl, 'https://rzp.example/checkout/sub_new');
    assert.equal((pendingWriteBody as unknown as Record<string, unknown>).status, 'pending');
    assert.equal((pendingWriteBody as unknown as Record<string, unknown>).plan, 'free');
  });

  // Without full Razorpay config, checkout reports payments not activated.
  await withEnv({ ...checkoutEnv, PAYMENTS_ENABLED: undefined }, async () => {
    const disabled = await handleBillingRequest(
      authedReq({ query: { action: 'create-checkout' }, body: { billingCycle: 'monthly' } }),
      {
        config: MOCK_CFG,
        rateLimit: new MemoryRateLimitStore(),
        fetchFn: routedFetch([AUTH_OK, FREE_SUB]),
      },
    );
    assert.equal(disabled.status, 503);
    assert.equal(bodyOf(disabled).code, 'PAYMENTS_NOT_ACTIVATED');
  });
});

test('Billing: cancellation fails closed before provider calls and reports provider/DB divergence explicitly', async () => {
  const cancelEnv = {
    RAZORPAY_KEY_ID: 'rzp_test_key',
    RAZORPAY_KEY_SECRET: 'rzp_test_secret',
    PAYMENTS_ENABLED: undefined,
  };
  const cancelReq = () => authedReq({ query: { action: 'cancel' }, body: {} });

  await withEnv(cancelEnv, async () => {
    let providerCalls = 0;
    let patchStatus = 200;
    let subGetStatus = 200;
    let subRow: Record<string, unknown> | null = PRO_ROW;

    const fetchFn = routedFetch([
      AUTH_OK,
      [
        /\/rest\/v1\/subscriptions/,
        (url, init) => {
          const method = init?.method || 'GET';
          if (method === 'GET') {
            if (subGetStatus !== 200) return jsonRes({ message: 'db down' }, subGetStatus);
            return jsonRes(subRow ? [subRow] : []);
          }
          if (method === 'PATCH') {
            if (patchStatus !== 200) return jsonRes({ message: 'patch failed' }, patchStatus);
            return jsonRes([]);
          }
          return jsonRes({ message: 'unexpected' }, 405);
        },
      ],
      [
        /api\.razorpay\.com\/v1\/subscriptions\/sub_1\/cancel$/,
        () => {
          providerCalls++;
          return jsonRes({ id: 'sub_1', status: 'cancelled' });
        },
      ],
    ]);
    const deps = { config: MOCK_CFG, rateLimit: new MemoryRateLimitStore(), fetchFn };

    // Subscription lookup outage: no provider call, explicit 503.
    subGetStatus = 500;
    const lookupFail = await handleBillingRequest(cancelReq(), deps);
    assert.equal(lookupFail.status, 503);
    assert.equal(bodyOf(lookupFail).code, 'BILLING_UNAVAILABLE');
    assert.equal(lookupFail.headers['Retry-After'], '5');
    assert.equal(providerCalls, 0);
    subGetStatus = 200;

    // No Pro subscription: 400 without calling the provider.
    subRow = null;
    const noSub = await handleBillingRequest(cancelReq(), deps);
    assert.equal(noSub.status, 400);
    assert.equal(providerCalls, 0);
    subRow = PRO_ROW;

    // Provider rejects cancellation: 502.
    patchStatus = 200;
    const providerDownFetch = routedFetch([
      AUTH_OK,
      [/\/rest\/v1\/subscriptions/, () => jsonRes([PRO_ROW])],
      [/api\.razorpay\.com/, () => jsonRes({ error: 'nope' }, 500)],
    ]);
    const providerDown = await handleBillingRequest(cancelReq(), { ...deps, fetchFn: providerDownFetch });
    assert.equal(providerDown.status, 502);

    // Provider succeeds but local DB update fails: explicit partial state.
    patchStatus = 500;
    const syncPending = await handleBillingRequest(cancelReq(), deps);
    assert.equal(providerCalls, 1);
    assert.equal(syncPending.status, 503);
    assert.equal(bodyOf(syncPending).code, 'BILLING_SYNC_PENDING');
    assert.equal(bodyOf(syncPending).cancelledAtProvider, true);
    assert.equal(bodyOf(syncPending).ok, undefined);

    // Full success.
    patchStatus = 200;
    const cancelled = await handleBillingRequest(cancelReq(), deps);
    assert.equal(providerCalls, 2);
    assert.equal(cancelled.status, 200);
    assert.equal(bodyOf(cancelled).ok, true);
  });

  const missingCreds = await withEnv({ RAZORPAY_KEY_ID: undefined, RAZORPAY_KEY_SECRET: undefined }, () =>
    handleBillingRequest(cancelReq(), {
      config: MOCK_CFG,
      rateLimit: new MemoryRateLimitStore(),
      fetchFn: routedFetch([AUTH_OK, FREE_SUB]),
    }),
  );
  assert.equal(missingCreds.status, 503);
});
