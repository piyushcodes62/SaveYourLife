import test from 'node:test';
import assert from 'node:assert/strict';
import { handleAuthRequest } from '../server/authHandlers.ts';
import { handleCoachRequest } from '../server/coachHandler.ts';
import { handleDataRequest } from '../server/dataHandler.ts';
import { handleFoodRequest } from '../server/foodHandler.ts';
import {
  FailoverRateLimitStore,
  MemoryRateLimitStore,
  SupabasePgRateLimitStore,
  UnavailableRateLimitStore,
  UpstashRedisStore,
  getRateLimitStore,
} from '../server/rateLimit.ts';
import { RateLimitUnavailableError } from '../server/errors.ts';
import {
  deriveRequestOrigin,
  formatCookie,
  isSameOriginRequest,
  jsonResponse as httpJsonResponse,
  parseCookies,
} from '../server/http.ts';
import { runWebHandler } from '../server/adapters.ts';
import { getSupabaseConfig } from '../server/supabaseServer.ts';
import { buildSafeRedirectUrl, sanitizeSearchQuery } from '../server/validation.ts';
import type { NormalizedRequest } from '../server/http.ts';
import type { RateLimitStore } from '../server/rateLimit.ts';
import type { SupabaseConfig } from '../server/supabaseServer.ts';

const MOCK_CFG: SupabaseConfig = {
  url: 'https://example-project.supabase.co',
  anonKey: 'test-anon-key',
  serviceRoleKey: 'test-service-role-key',
};

function makeReq(overrides: Partial<NormalizedRequest> = {}): NormalizedRequest {
  return {
    method: 'POST',
    url: '/api/auth',
    query: {},
    headers: { host: 'localhost:5173', origin: 'http://localhost:5173' },
    body: {},
    ip: '198.51.100.10',
    origin: 'http://localhost:5173',
    isSecure: false,
    ...overrides,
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

function setCookieHeaders(res: { headers: Record<string, string | string[]> }): string[] {
  const value = res.headers['Set-Cookie'];
  if (Array.isArray(value)) return value;
  return value ? [value] : [];
}

// ---------------------------------------------------------------------------
// Phase 2: rate limiter, HTTP origin/CSRF, adapters, config, validation
// ---------------------------------------------------------------------------

test('Rate limit: memory store releaseWindow, cooldown, and lockout lifecycle', async () => {
  let now = 1_000_000;
  const store = new MemoryRateLimitStore(() => now);

  assert.deepEqual(await store.incrementWindow('k', 60, 2), {
    allowed: true,
    retryAfterSeconds: 0,
    remaining: 1,
  });
  assert.equal((await store.incrementWindow('k', 60, 2)).remaining, 0);
  const blocked = await store.incrementWindow('k', 60, 2);
  assert.equal(blocked.allowed, false);
  assert.equal(blocked.reason, 'rate_limit');
  assert.equal(blocked.retryAfterSeconds, 60);

  await store.releaseWindow('k');
  assert.equal((await store.incrementWindow('k', 60, 2)).allowed, true);
  await store.releaseWindow('k');
  await store.releaseWindow('k'); // releasing an absent bucket is a no-op
  assert.deepEqual(await store.incrementWindow('k', 60, 2), {
    allowed: true,
    retryAfterSeconds: 0,
    remaining: 1,
  });

  assert.equal((await store.checkAndSetCooldown('cd', 30)).allowed, true);
  const cooling = await store.checkAndSetCooldown('cd', 30);
  assert.equal(cooling.allowed, false);
  assert.equal(cooling.reason, 'cooldown');
  assert.equal(cooling.retryAfterSeconds, 30);
  now += 31_000;
  assert.equal((await store.checkAndSetCooldown('cd', 30)).allowed, true);

  assert.equal((await store.recordFailureAndCheckLockout('lk', 2, 300, 600)).allowed, true);
  const locked = await store.recordFailureAndCheckLockout('lk', 2, 300, 600);
  assert.equal(locked.allowed, false);
  assert.equal(locked.reason, 'lockout');
  assert.equal(locked.retryAfterSeconds, 600);
  assert.equal((await store.isLockedOut('lk')).allowed, false);

  now += 601_000;
  assert.equal((await store.isLockedOut('lk')).allowed, true);
  // After lockout expiry a new failure series begins.
  const fresh = await store.recordFailureAndCheckLockout('lk', 2, 300, 600);
  assert.equal(fresh.allowed, true);
  assert.equal(fresh.remaining, 1);
  await store.clearFailures('lk');
  assert.equal((await store.isLockedOut('lk')).allowed, true);
  assert.equal((await store.recordFailureAndCheckLockout('lk', 2, 300, 600)).remaining, 1);
});

test('Rate limit: unavailable store fails closed and handlers translate it to 503', async () => {
  const store: RateLimitStore = new UnavailableRateLimitStore();
  await assert.rejects(() => store.incrementWindow('k', 60, 1), RateLimitUnavailableError);
  await assert.rejects(() => store.releaseWindow('k'), RateLimitUnavailableError);
  await assert.rejects(() => store.checkAndSetCooldown('k', 60), RateLimitUnavailableError);
  await assert.rejects(() => store.isLockedOut('k'), RateLimitUnavailableError);

  const auth = await handleAuthRequest(
    makeReq({
      query: { action: 'register' },
      body: { email: 'alice@example.com', password: 'Password123!' },
    }),
    { config: MOCK_CFG, rateLimit: store },
  );
  assert.equal(auth.status, 503);
  assert.equal((auth.body as { code?: string }).code, 'RATE_LIMIT_UNAVAILABLE');
  assert.equal(auth.headers['Retry-After'], '5');
  assert.equal(auth.headers['X-Frame-Options'], 'DENY');
  assert.equal(auth.headers['X-Content-Type-Options'], 'nosniff');

  const food = await handleFoodRequest(
    makeReq({ method: 'GET', url: '/api/food?action=search&q=oats', query: { action: 'search', q: 'oats' } }),
    { rateLimit: store, usdaApiKey: 'real-usda-key' },
  );
  assert.equal(food.status, 503);
  assert.equal((food.body as { code?: string }).code, 'RATE_LIMIT_UNAVAILABLE');

  const analytics = await handleDataRequest(
    makeReq({
      url: '/api/data?resource=analytics',
      query: { resource: 'analytics' },
      body: { eventName: 'onboarding_completed' },
    }),
    { config: MOCK_CFG, rateLimit: store },
  );
  assert.equal(analytics.status, 503);
  assert.equal((analytics.body as { code?: string }).code, 'RATE_LIMIT_UNAVAILABLE');

  const coach = await handleCoachRequest(
    makeReq({
      url: '/api/coach',
      body: { messages: [{ role: 'user', content: 'Review my day' }] },
    }),
    { config: null, rateLimit: store, groqApiKey: '' },
  );
  assert.equal(coach.status, 503);
  assert.equal((coach.body as { code?: string }).code, 'RATE_LIMIT_UNAVAILABLE');
});

test('Rate limit: production requires a valid persistent backend and fails closed on misconfiguration', async () => {
  const cleared: Record<string, string | undefined> = {
    UPSTASH_REDIS_REST_URL: undefined,
    UPSTASH_REDIS_REST_TOKEN: undefined,
    SUPABASE_URL: undefined,
    VITE_SUPABASE_URL: undefined,
    SUPABASE_SERVICE_ROLE_KEY: undefined,
  };

  await withEnv({ ...cleared, NODE_ENV: 'production' }, () => {
    assert.ok(getRateLimitStore() instanceof UnavailableRateLimitStore);

    process.env.UPSTASH_REDIS_REST_URL = 'https://cache.example.com';
    assert.ok(getRateLimitStore() instanceof UnavailableRateLimitStore); // token missing

    delete process.env.UPSTASH_REDIS_REST_URL;
    process.env.UPSTASH_REDIS_REST_TOKEN = 'token-without-url';
    assert.ok(getRateLimitStore() instanceof UnavailableRateLimitStore);

    process.env.UPSTASH_REDIS_REST_URL = 'http://cache.example.com';
    assert.ok(getRateLimitStore() instanceof UnavailableRateLimitStore); // plaintext in production

    process.env.UPSTASH_REDIS_REST_URL = 'https://user:pass@cache.example.com';
    assert.ok(getRateLimitStore() instanceof UnavailableRateLimitStore); // credentials in URL

    process.env.UPSTASH_REDIS_REST_URL = 'https://cache.example.com';
    assert.ok(getRateLimitStore() instanceof UpstashRedisStore);

    delete process.env.UPSTASH_REDIS_REST_URL;
    delete process.env.UPSTASH_REDIS_REST_TOKEN;

    process.env.SUPABASE_URL = 'http://project.supabase.co';
    process.env.SUPABASE_SERVICE_ROLE_KEY = 'service-key';
    assert.ok(getRateLimitStore() instanceof UnavailableRateLimitStore);

    process.env.SUPABASE_URL = 'https://project.supabase.co';
    assert.ok(getRateLimitStore() instanceof SupabasePgRateLimitStore);

    delete process.env.SUPABASE_SERVICE_ROLE_KEY;
    assert.ok(getRateLimitStore() instanceof UnavailableRateLimitStore);
  });

  await withEnv({ ...cleared, NODE_ENV: 'test' }, () => {
    // Partial Upstash configuration never silently falls back to memory.
    process.env.UPSTASH_REDIS_REST_URL = 'https://cache.example.com';
    assert.ok(getRateLimitStore() instanceof UnavailableRateLimitStore);
    process.env.UPSTASH_REDIS_REST_URL = 'http://insecure.example.com';
    process.env.UPSTASH_REDIS_REST_TOKEN = 'token';
    assert.ok(getRateLimitStore() instanceof UnavailableRateLimitStore);
    process.env.UPSTASH_REDIS_REST_URL = 'http://localhost:8079';
    assert.ok(getRateLimitStore() instanceof UpstashRedisStore);
    delete process.env.UPSTASH_REDIS_REST_URL;
    delete process.env.UPSTASH_REDIS_REST_TOKEN;

    // No backend configured outside production falls back to the process memory store.
    assert.ok(getRateLimitStore() instanceof MemoryRateLimitStore);

    process.env.SUPABASE_URL = 'http://project.supabase.co';
    process.env.SUPABASE_SERVICE_ROLE_KEY = 'service-key';
    assert.ok(getRateLimitStore() instanceof UnavailableRateLimitStore);
    process.env.SUPABASE_URL = 'http://127.0.0.1:54321';
    assert.ok(getRateLimitStore() instanceof SupabasePgRateLimitStore);
  });

  // With both persistent backends configured, Upstash is primary and Supabase RPC is failover.
  await withEnv(
    {
      ...cleared,
      NODE_ENV: 'production',
      UPSTASH_REDIS_REST_URL: 'https://cache.example.com',
      UPSTASH_REDIS_REST_TOKEN: 'token',
      SUPABASE_URL: 'https://project.supabase.co',
      SUPABASE_SERVICE_ROLE_KEY: 'service-key',
    },
    () => {
      assert.ok(getRateLimitStore() instanceof FailoverRateLimitStore);
      // An invalid/partial Upstash config still fails closed instead of silently swapping backends.
      delete process.env.UPSTASH_REDIS_REST_TOKEN;
      assert.ok(getRateLimitStore() instanceof UnavailableRateLimitStore);
    },
  );
});

test('Rate limit: Upstash outage fails over to Supabase RPC and fails closed only when both backends fail', async () => {
  const primaryCalls: string[] = [];
  const secondaryCalls: string[] = [];
  const now = { value: 1_000_000 };
  const makePrimary = () =>
    new UpstashRedisStore(
      'https://primary.example.com',
      'token',
      (async (input: string | URL | Request) => {
        primaryCalls.push(String(input));
        return new Response('down', { status: 503 });
      }) as typeof fetch,
    );
  const makeSecondary = (ok: boolean) =>
    new SupabasePgRateLimitStore(
      'https://secondary.supabase.co',
      'service-key',
      (async (input: string | URL | Request) => {
        secondaryCalls.push(String(input));
        return ok
          ? jsonRes([{ allowed: true, remaining: 4, retry_after_sec: 0 }])
          : new Response('down', { status: 503 });
      }) as typeof fetch,
    );

  const store = new FailoverRateLimitStore(makePrimary(), makeSecondary(true), 'test-failover-ip', {
    nowFn: () => now.value,
    cooldownMs: 60_000,
  });
  const first = await store.incrementWindow('ip:1', 60, 5);
  assert.deepEqual(first, { allowed: true, retryAfterSeconds: 0, remaining: 4 });
  assert.equal(primaryCalls.length, 1);
  assert.equal(secondaryCalls.length, 1);

  // During the outage cooldown the primary is skipped (no repeated timeout cost).
  const second = await store.incrementWindow('ip:1', 60, 5);
  assert.equal(second.allowed, true);
  assert.equal(primaryCalls.length, 1);
  assert.equal(secondaryCalls.length, 2);

  // After the cooldown the primary is retried.
  now.value += 60_001;
  await store.incrementWindow('ip:1', 60, 5);
  assert.equal(primaryCalls.length, 2);
  assert.equal(secondaryCalls.length, 3);

  // If both persistent backends fail, the error propagates (HTTP 503 fail closed).
  const bothDown = new FailoverRateLimitStore(makePrimary(), makeSecondary(false), 'test-failover-both', {
    nowFn: () => now.value,
  });
  await assert.rejects(() => bothDown.incrementWindow('ip:2', 60, 5), RateLimitUnavailableError);
});

test('Rate limit: Upstash store uses atomic pipeline EVAL and fails closed on outages or malformed replies', async () => {
  const calls: Array<{ url: string; auth: string; commands: unknown[][] }> = [];
  const makeUpstash = (reply: () => Response | Promise<Response>) =>
    new UpstashRedisStore(
      'https://cache.example.com/',
      'secret-token',
      (async (input: string | URL | Request, init?: RequestInit) => {
        const headers = (init?.headers || {}) as Record<string, string>;
        calls.push({
          url: String(input),
          auth: headers.Authorization,
          commands: JSON.parse(String(init?.body || '[]')) as unknown[][],
        });
        return reply();
      }) as typeof fetch,
    );

  let payload: unknown = [{ result: [1, 60] }];
  const store = makeUpstash(() => jsonRes(payload));

  const first = await store.incrementWindow('ip:1', 60, 5);
  assert.deepEqual(first, { allowed: true, retryAfterSeconds: 0, remaining: 4 });
  assert.equal(calls[0].url, 'https://cache.example.com/pipeline');
  assert.equal(calls[0].auth, 'Bearer secret-token');
  assert.equal(calls[0].commands[0][0], 'EVAL');
  assert.match(String(calls[0].commands[0][1]), /INCR/);
  assert.deepEqual(calls[0].commands[0].slice(2), ['1', 'syl:rl:ip:1', 60]);

  payload = [{ result: [6, 42] }];
  const exceeded = await store.incrementWindow('ip:1', 60, 5);
  assert.deepEqual(exceeded, { allowed: false, retryAfterSeconds: 42, remaining: 0, reason: 'rate_limit' });

  payload = [{ result: [1, 60] }];
  assert.equal((await store.checkAndSetCooldown('em', 60)).allowed, true);
  assert.deepEqual(calls[calls.length - 1].commands[0].slice(2), ['1', 'syl:cd:em', 60]);
  payload = [{ result: [0, 45] }];
  const cooling = await store.checkAndSetCooldown('em', 60);
  assert.deepEqual(cooling, { allowed: false, retryAfterSeconds: 45, remaining: 0, reason: 'cooldown' });

  payload = [{ result: 1 }];
  await store.releaseWindow('ip:1');
  assert.match(String(calls[calls.length - 1].commands[0][1]), /DECR/);
  assert.deepEqual(calls[calls.length - 1].commands[0].slice(2), ['1', 'syl:rl:ip:1']);

  payload = [{ result: 30 }];
  const lockedTtl = await store.isLockedOut('ip:1');
  assert.deepEqual(lockedTtl, { allowed: false, retryAfterSeconds: 30, remaining: 0, reason: 'lockout' });
  payload = [{ result: -1 }]; // lock key without expiry is treated as an active lock
  const noExpiry = await store.isLockedOut('ip:1');
  assert.equal(noExpiry.allowed, false);
  assert.equal(noExpiry.reason, 'lockout');
  payload = [{ result: 0 }];
  assert.equal((await store.isLockedOut('ip:1')).allowed, true);

  payload = [{ result: [1, 0, 3, 0] }];
  assert.deepEqual(await store.recordFailureAndCheckLockout('acct', 5, 900, 900), {
    allowed: true,
    retryAfterSeconds: 0,
    remaining: 3,
  });
  assert.deepEqual(calls[calls.length - 1].commands[0].slice(2), [
    '2',
    'syl:fl:acct',
    'syl:lk:acct',
    900,
    5,
    900,
  ]);
  payload = [{ result: [0, 900, 0, 1] }];
  const locked = await store.recordFailureAndCheckLockout('acct', 5, 900, 900);
  assert.deepEqual(locked, { allowed: false, retryAfterSeconds: 900, remaining: 0, reason: 'lockout' });

  payload = [{ result: 1 }, { result: 1 }];
  await store.clearFailures('acct');
  assert.deepEqual(calls[calls.length - 1].commands, [
    ['DEL', 'syl:fl:acct'],
    ['DEL', 'syl:lk:acct'],
  ]);

  // Failure modes: non-2xx, network error, malformed envelope, command error, invalid counter.
  const responses: Array<() => Response | Promise<Response>> = [
    () => new Response('rate limited', { status: 429 }),
    () => Promise.reject(new Error('network down')),
    () => jsonRes({ not: 'an array' }),
    () => jsonRes([{ error: 'ERR syntax' }]),
    () => jsonRes([{ result: 'not-a-number' }]),
    () => jsonRes([]),
  ];
  for (const respond of responses) {
    const failing = makeUpstash(respond);
    await assert.rejects(() => failing.incrementWindow('x', 60, 5), RateLimitUnavailableError);
  }
});

test('Rate limit: Supabase RPC store validates payloads, rolls back windows, and fails closed', async () => {
  const calls: Array<{ url: string; method: string; body: Record<string, unknown> | null; headers: Record<string, string> }> = [];
  const makeSupa = (handler: (url: string, init?: RequestInit) => Response | Promise<Response>) =>
    new SupabasePgRateLimitStore(
      'https://proj.supabase.co/',
      'service-role-key',
      (async (input: string | URL | Request, init?: RequestInit) => {
        calls.push({
          url: String(input),
          method: init?.method || 'GET',
          body: parseBody(init),
          headers: (init?.headers || {}) as Record<string, string>,
        });
        return handler(String(input), init);
      }) as typeof fetch,
    );

  let reply: () => Response = () => jsonRes([{ allowed: true, remaining: 4, retry_after_sec: 0 }]);
  const store = makeSupa(() => reply());

  const allowed = await store.incrementWindow('ip:1', 60, 5);
  assert.deepEqual(allowed, { allowed: true, retryAfterSeconds: 0, remaining: 4 });
  assert.equal(calls[0].url, 'https://proj.supabase.co/rest/v1/rpc/check_rate_limit');
  assert.equal(calls[0].headers.apikey, 'service-role-key');
  assert.equal(calls[0].headers.Authorization, 'Bearer service-role-key');
  assert.deepEqual(calls[0].body, { p_key: 'rl:ip:1', p_window_sec: 60, p_limit: 5 });

  reply = () => jsonRes([{ allowed: false, retry_after_sec: 30, remaining: 0 }]);
  const denied = await store.incrementWindow('ip:1', 60, 5);
  assert.deepEqual(denied, { allowed: false, retryAfterSeconds: 30, remaining: 0, reason: 'rate_limit' });

  reply = () => jsonRes([{ allowed: false, retry_after_sec: 42, remaining: 0 }]);
  const cooldown = await store.checkAndSetCooldown('em', 60);
  assert.equal(cooldown.reason, 'cooldown');
  assert.equal(cooldown.retryAfterSeconds, 42);
  assert.deepEqual(calls[calls.length - 1].body, { p_key: 'cd:em', p_window_sec: 60, p_limit: 1 });

  reply = () => jsonRes([{ locked: true, retry_after_sec: 100 }]);
  const locked = await store.isLockedOut('em');
  assert.deepEqual(locked, { allowed: false, retryAfterSeconds: 100, remaining: 0, reason: 'lockout' });
  assert.ok(calls[calls.length - 1].url.endsWith('/rpc/check_lockout'));
  assert.deepEqual(calls[calls.length - 1].body, { p_key: 'fl:em' });

  reply = () => jsonRes([{ allowed: false, retry_after_sec: 900, remaining: 0 }]);
  const failure = await store.recordFailureAndCheckLockout('em', 5, 900, 900);
  assert.deepEqual(failure, { allowed: false, retryAfterSeconds: 900, remaining: 0, reason: 'lockout' });
  assert.ok(calls[calls.length - 1].url.endsWith('/rpc/record_auth_failure'));
  assert.deepEqual(calls[calls.length - 1].body, {
    p_key: 'fl:em',
    p_max_failures: 5,
    p_window_sec: 900,
    p_lockout_sec: 900,
  });

  reply = () => new Response(null, { status: 204 });
  await store.clearFailures('em');
  assert.ok(calls[calls.length - 1].url.endsWith('/rpc/clear_auth_lockout'));
  assert.deepEqual(calls[calls.length - 1].body, { p_key: 'fl:em' });

  // releaseWindow decrements an existing count and removes the row when count reaches 1.
  let currentCount = 2;
  const supaForRelease = makeSupa((_url, init) => {
    if (!init?.method || init.method === 'GET') return jsonRes([{ count: currentCount }]);
    return new Response(null, { status: 204 });
  });
  await supaForRelease.releaseWindow('ip:1');
  const patchCall = calls[calls.length - 1];
  assert.equal(patchCall.method, 'PATCH');
  assert.equal(patchCall.url, 'https://proj.supabase.co/rest/v1/auth_rate_limits?key=eq.rl%3Aip%3A1');
  assert.deepEqual(patchCall.body, { count: 1 });
  currentCount = 1;
  await supaForRelease.releaseWindow('ip:1');
  assert.equal(calls[calls.length - 1].method, 'DELETE');

  // Malformed / failed RPC responses fail closed.
  const replies: Array<() => Response> = [
    () => jsonRes({ allowed: true }, 200),
    () => jsonRes([{}], 200),
    () => jsonRes([{ allowed: 'yes' }], 200),
    () => jsonRes([], 200),
    () => new Response('', { status: 200 }),
    () => new Response('not-json', { status: 200 }),
    () => jsonRes([{ message: 'boom' }], 500),
    () => new Response(null, { status: 503 }),
  ];
  for (const r of replies) {
    const failing = makeSupa(() => r());
    await assert.rejects(() => failing.incrementWindow('x', 60, 1), RateLimitUnavailableError);
  }
  const unreachable = makeSupa(() => Promise.reject(new Error('offline')));
  await assert.rejects(() => unreachable.isLockedOut('x'), RateLimitUnavailableError);
});

test('HTTP: same-origin validation rejects cross-site and missing-origin state changes', async () => {
  const secure = (headers: Record<string, string>, isSecure = true) =>
    makeReq({ headers, isSecure });

  assert.equal(
    isSameOriginRequest(secure({ host: 'app.example.com', origin: 'https://app.example.com' })),
    true,
  );
  assert.equal(
    isSameOriginRequest(secure({ host: 'app.example.com', origin: 'https://evil.example' })),
    false,
  );
  assert.equal(
    isSameOriginRequest(secure({ host: 'app.example.com', origin: 'http://app.example.com' })),
    false,
  );
  assert.equal(
    isSameOriginRequest(
      secure({ host: 'app.example.com', origin: 'https://app.example.com', 'sec-fetch-site': 'cross-site' }),
    ),
    false,
  );
  assert.equal(
    isSameOriginRequest(
      secure({ host: 'app.example.com', origin: 'https://app.example.com', 'sec-fetch-site': 'same-site' }),
    ),
    false,
  );
  assert.equal(isSameOriginRequest(secure({ host: 'app.example.com' })), false);
  assert.equal(
    isSameOriginRequest(secure({ host: 'app.example.com', 'sec-fetch-site': 'same-origin' })),
    true,
  );
  assert.equal(
    isSameOriginRequest(secure({ host: 'app.example.com', origin: 'https://user:pass@app.example.com' })),
    false,
  );
  assert.equal(
    isSameOriginRequest(secure({ host: 'app.example.com', origin: 'javascript:alert(1)' })),
    false,
  );
  assert.equal(isSameOriginRequest(secure({})), false);

  // Safe methods are not blocked by origin checks.
  assert.equal(
    isSameOriginRequest(makeReq({ method: 'GET', headers: { host: 'app.example.com', 'sec-fetch-site': 'cross-site' } })),
    true,
  );

  await withEnv({ NODE_ENV: 'production' }, () => {
    // Production upgrades expected scheme to https but still allows local HTTP preview.
    assert.equal(
      isSameOriginRequest(makeReq({ headers: { host: 'app.example.com', origin: 'http://app.example.com' } })),
      false,
    );
    assert.equal(
      isSameOriginRequest(makeReq({ headers: { host: 'app.example.com', origin: 'https://app.example.com' } })),
      true,
    );
    assert.equal(
      isSameOriginRequest(
        makeReq({ headers: { host: '127.0.0.1:5173', origin: 'http://127.0.0.1:5173' } }),
      ),
      true,
    );
    assert.equal(
      isSameOriginRequest(makeReq({ headers: { host: 'app.example.com', origin: 'http://app.example.com' } })),
      false,
    );
  });
});

test('HTTP: cookies, derived origin, and JSON responses are hardened', () => {
  const cookies = parseCookies(
    'syl_at=abc; name=hello%20world; __proto__=polluted; constructor=x; prototype=y; broken=%E0%A4%A; =empty; flag',
  );
  assert.equal(Object.getPrototypeOf(cookies), null);
  assert.equal(cookies.syl_at, 'abc');
  assert.equal(cookies.name, 'hello world');
  assert.equal(cookies.broken, '%E0%A4%A');
  assert.equal(cookies.flag, undefined);
  assert.equal(cookies.__proto__, undefined);
  assert.equal(cookies.constructor, undefined);
  assert.equal(cookies.prototype, undefined);
  assert.equal(({} as Record<string, unknown>).polluted, undefined);
  assert.deepEqual(parseCookies(undefined), Object.assign(Object.create(null), {}));

  const cookie = formatCookie('syl_at', 'a b', { maxAge: 3600, secure: true });
  assert.match(cookie, /^syl_at=a%20b;/);
  assert.match(cookie, /Max-Age=3600/);
  assert.match(cookie, /SameSite=Lax/);
  assert.match(cookie, /HttpOnly/);
  assert.match(cookie, /Secure/);
  assert.doesNotMatch(formatCookie('syl_at', '', { maxAge: 0, secure: false }), /Secure/);

  // Derived redirect origins never trust the client Origin header.
  assert.equal(
    deriveRequestOrigin({ host: 'App.Example.com:8443', origin: 'https://evil.example' }, true),
    'https://app.example.com:8443',
  );
  assert.equal(deriveRequestOrigin({ host: 'evil.com\r\nX-Injected: 1' }, true), '');
  assert.equal(deriveRequestOrigin({ 'x-forwarded-host': 'app.example.com' }, true), 'https://app.example.com');
  assert.equal(deriveRequestOrigin({ host: 'app.example.com', 'x-forwarded-proto': 'https' }, false), 'https://app.example.com');
  assert.equal(deriveRequestOrigin({ host: 'bad host' }, true), '');

  const res = httpJsonResponse(200, { ok: true });
  assert.equal(res.headers['Content-Type'], 'application/json; charset=utf-8');
  assert.equal(res.headers['Cache-Control'], 'no-store');
  assert.equal(res.headers['X-Content-Type-Options'], 'nosniff');
  assert.equal(res.headers['X-Frame-Options'], 'DENY');
  assert.equal(res.headers['Referrer-Policy'], 'no-referrer');

  return withEnv({ NODE_ENV: 'production' }, () => {
    assert.equal(deriveRequestOrigin({ host: 'app.example.com' }, false), 'https://app.example.com');
  });
});

test('Adapters: web handler maps failures, validates bodies, and preserves security headers', async () => {
  let seen: NormalizedRequest | null = null;
  const okRes = await runWebHandler(
    new Request('https://app.example.com/api/data?resource=analytics', {
      method: 'POST',
      headers: { origin: 'https://app.example.com', 'content-type': 'application/json' },
      body: JSON.stringify({ eventName: 'onboarding_completed' }),
    }),
    async (req) => {
      seen = req;
      return httpJsonResponse(200, { ok: true });
    },
    'fallback-action',
  );
  assert.equal(okRes.status, 200);
  // Netlify Functions v2 pass the verified client IP as context.ip.
  let platformSeen: NormalizedRequest | null = null;
  const platformRes = await runWebHandler(
    new Request('https://app.example.com/api/auth?action=status', {
      headers: { 'x-forwarded-for': '1.2.3.4', 'x-nf-client-connection-ip': '9.9.9.9' },
    }),
    async (req) => {
      platformSeen = req;
      return httpJsonResponse(200, { ok: true });
    },
    undefined,
    '198.51.100.42',
  );
  assert.equal(platformRes.status, 200);
  assert.equal((platformSeen as NormalizedRequest | null)?.ip, '198.51.100.42');
  assert.equal(okRes.headers.get('x-frame-options'), 'DENY');
  assert.equal(okRes.headers.get('x-content-type-options'), 'nosniff');
  assert.equal(okRes.headers.get('cache-control'), 'no-store');
  assert.deepEqual(await okRes.json(), { ok: true });
  assert.ok(seen);
  const captured = seen as NormalizedRequest;
  assert.equal(captured.method, 'POST');
  assert.equal(captured.query.resource, 'analytics');
  assert.deepEqual(captured.body, { eventName: 'onboarding_completed' });
  assert.equal(captured.rawBody, '{"eventName":"onboarding_completed"}');

  let fallbackSeen: NormalizedRequest | null = null;
  const fallbackRes = await runWebHandler(
    new Request('https://app.example.com/api/auth', { method: 'POST' }),
    async (req) => {
      fallbackSeen = req;
      return httpJsonResponse(200, { ok: true });
    },
    'logout',
  );
  assert.equal(fallbackRes.status, 200);
  assert.equal((fallbackSeen as NormalizedRequest | null)?.query.action, 'logout');

  const limited = await runWebHandler(
    new Request('https://app.example.com/api/food'),
    async () => {
      throw new RateLimitUnavailableError();
    },
  );
  assert.equal(limited.status, 503);
  assert.equal(limited.headers.get('retry-after'), '5');
  assert.equal(limited.headers.get('x-content-type-options'), 'nosniff');
  assert.equal(((await limited.json()) as { code?: string }).code, 'RATE_LIMIT_UNAVAILABLE');

  const crashed = await runWebHandler(
    new Request('https://app.example.com/api/food'),
    async () => {
      throw new Error('sensitive internal failure details');
    },
  );
  assert.equal(crashed.status, 500);
  const crashedText = await crashed.text();
  assert.equal(crashedText, JSON.stringify({ error: 'Internal server error.' }));

  const badJson = await runWebHandler(
    new Request('https://app.example.com/api/data', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: '{not valid json',
    }),
    async () => httpJsonResponse(200, { ok: true }),
  );
  assert.equal(badJson.status, 400);
  assert.equal(badJson.headers.get('x-frame-options'), 'DENY');

  const tooLarge = await runWebHandler(
    new Request('https://app.example.com/api/data', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: 'x'.repeat(65537),
    }),
    async () => httpJsonResponse(200, { ok: true }),
  );
  assert.equal(tooLarge.status, 413);
  assert.equal(tooLarge.headers.get('x-content-type-options'), 'nosniff');
});

test('Config and validation: Supabase URL rules, redirect allowlist, and search sanitizer', async () => {
  const cleared: Record<string, string | undefined> = {
    SUPABASE_URL: undefined,
    VITE_SUPABASE_URL: undefined,
    SUPABASE_ANON_KEY: undefined,
    VITE_SUPABASE_ANON_KEY: undefined,
    SUPABASE_SERVICE_ROLE_KEY: undefined,
    APP_ORIGIN: undefined,
    PUBLIC_APP_URL: undefined,
  };

  await withEnv({ ...cleared, NODE_ENV: 'test' }, () => {
    assert.equal(getSupabaseConfig(), null);

    process.env.SUPABASE_URL = 'https://proj.supabase.co';
    assert.equal(getSupabaseConfig(), null); // anon key required
    process.env.SUPABASE_ANON_KEY = 'anon-key';
    assert.deepEqual(getSupabaseConfig(), {
      url: 'https://proj.supabase.co',
      anonKey: 'anon-key',
      serviceRoleKey: undefined,
    });

    process.env.SUPABASE_URL = 'https://proj.supabase.co/base/';
    assert.equal(getSupabaseConfig()?.url, 'https://proj.supabase.co/base');

    process.env.SUPABASE_URL = 'https://user:pass@proj.supabase.co';
    assert.equal(getSupabaseConfig(), null);

    process.env.SUPABASE_URL = 'http://proj.supabase.co';
    assert.equal(getSupabaseConfig(), null);

    process.env.SUPABASE_URL = 'ftp://proj.supabase.co';
    assert.equal(getSupabaseConfig(), null);

    process.env.SUPABASE_URL = 'http://localhost:54321/';
    assert.equal(getSupabaseConfig()?.url, 'http://localhost:54321');
    process.env.SUPABASE_URL = 'http://127.0.0.1:54321';
    assert.equal(getSupabaseConfig()?.url, 'http://127.0.0.1:54321');
    process.env.SUPABASE_URL = 'http://[::1]:54321';
    assert.equal(getSupabaseConfig()?.url, 'http://[::1]:54321');

    process.env.SUPABASE_URL = 'https://proj.supabase.co';
    process.env.SUPABASE_SERVICE_ROLE_KEY = 'service-key';
    assert.equal(getSupabaseConfig()?.serviceRoleKey, 'service-key');
  });

  await withEnv({ ...cleared, NODE_ENV: 'production' }, () => {
    process.env.SUPABASE_URL = 'http://localhost:54321';
    process.env.SUPABASE_ANON_KEY = 'anon-key';
    assert.equal(getSupabaseConfig(), null);
    process.env.SUPABASE_URL = 'https://proj.supabase.co';
    assert.equal(getSupabaseConfig()?.url, 'https://proj.supabase.co');
  });

  await withEnv({ APP_ORIGIN: undefined, PUBLIC_APP_URL: undefined }, () => {
    assert.equal(buildSafeRedirectUrl('https://app.example.com', 'auth=verify'), 'https://app.example.com/?auth=verify');
    assert.equal(buildSafeRedirectUrl('http://localhost:5173', 'auth=verify'), 'http://localhost:5173/?auth=verify');
    assert.equal(buildSafeRedirectUrl('http://app.example.com', 'auth=verify'), undefined);
    assert.equal(buildSafeRedirectUrl('javascript:alert(1)', 'auth=verify'), undefined);
    assert.equal(buildSafeRedirectUrl('not a url', 'auth=verify'), undefined);
  });

  await withEnv({ APP_ORIGIN: 'https://app.example.com', PUBLIC_APP_URL: undefined }, () => {
    assert.equal(buildSafeRedirectUrl('https://app.example.com', 'auth=reset'), 'https://app.example.com/?auth=reset');
    assert.equal(buildSafeRedirectUrl('https://app.example.com.evil.example', 'auth=reset'), undefined);
    assert.equal(buildSafeRedirectUrl('http://localhost:5173', 'auth=reset'), undefined);
    process.env.APP_ORIGIN = 'not-a-url';
    assert.equal(buildSafeRedirectUrl('https://app.example.com', 'auth=reset'), undefined);
    delete process.env.APP_ORIGIN;
    process.env.PUBLIC_APP_URL = 'https://app.example.com';
    assert.equal(buildSafeRedirectUrl('https://app.example.com', 'auth=reset'), 'https://app.example.com/?auth=reset');
  });

  assert.equal(sanitizeSearchQuery('  Greek   yogurt  '), 'Greek yogurt');
  assert.equal(sanitizeSearchQuery('a<b>c'), 'a b c');
  assert.equal(sanitizeSearchQuery('दाल चावल'), 'दाल चावल');
  assert.equal(sanitizeSearchQuery('oats & milk (1%)').includes('oats & milk (1%)'), true);
  assert.equal(sanitizeSearchQuery('x'.repeat(200)).length, 80);
  assert.equal(sanitizeSearchQuery(null), '');
  assert.equal(sanitizeSearchQuery('bad\u0000\u0007name'), 'badname');
});

// ---------------------------------------------------------------------------
// Phase 3: authentication handler hardening
// ---------------------------------------------------------------------------

test('Auth: registration validates before consuming quota and fails closed on limiter outage', async () => {
  const unavailable: RateLimitStore = new UnavailableRateLimitStore();

  const badEmail = await handleAuthRequest(
    makeReq({ query: { action: 'register' }, body: { email: 'not-an-email', password: 'Password123!' } }),
    { config: MOCK_CFG, rateLimit: unavailable },
  );
  assert.equal(badEmail.status, 400);

  const badPassword = await handleAuthRequest(
    makeReq({ query: { action: 'register' }, body: { email: 'alice@example.com', password: 'short' } }),
    { config: MOCK_CFG, rateLimit: unavailable },
  );
  assert.equal(badPassword.status, 400);

  const unconfigured = await handleAuthRequest(
    makeReq({ query: { action: 'register' }, body: { email: 'alice@example.com', password: 'Password123!' } }),
    { config: null, rateLimit: unavailable },
  );
  assert.equal(unconfigured.status, 503);
  assert.equal((unconfigured.body as { code?: string }).code, 'AUTH_NOT_CONFIGURED');

  const noServiceRole = await handleAuthRequest(
    makeReq({ query: { action: 'register' }, body: { email: 'alice@example.com', password: 'Password123!' } }),
    {
      config: { url: MOCK_CFG.url, anonKey: MOCK_CFG.anonKey },
      rateLimit: unavailable,
      autoConfirmSignup: true,
    },
  );
  assert.equal(noServiceRole.status, 503);
  assert.equal((noServiceRole.body as { code?: string }).code, 'AUTH_NOT_CONFIGURED');

  const outage = await handleAuthRequest(
    makeReq({ query: { action: 'register' }, body: { email: 'alice@example.com', password: 'Password123!' } }),
    { config: MOCK_CFG, rateLimit: unavailable, autoConfirmSignup: true },
  );
  assert.equal(outage.status, 503);
  assert.equal((outage.body as { code?: string }).code, 'RATE_LIMIT_UNAVAILABLE');
  assert.equal(outage.headers['Retry-After'], '5');
});

test('Auth: per-email registration quota and cooldown span different client IPs', async () => {
  const store = new MemoryRateLimitStore();
  let signupCalls = 0;
  const fetchFn = routedFetch([
    [
      /\/auth\/v1\/signup$/,
      () => {
        signupCalls++;
        return jsonRes({ id: 'usr_1', email: 'alice@example.com', email_confirmed_at: null });
      },
    ],
  ]);
  const deps = { config: MOCK_CFG, rateLimit: store, fetchFn };
  const register = (email: string, ip: string) =>
    handleAuthRequest(
      makeReq({
        query: { action: 'register' },
        ip,
        body: { email, password: 'Password123!' },
      }),
      deps,
    );

  assert.equal((await register('alice@example.com', '198.51.100.20')).status, 201);
  const cooling = await register('alice@example.com', '198.51.100.21');
  assert.equal(cooling.status, 429);
  assert.match((cooling.body as { error?: string }).error || '', /Please wait/);
  assert.equal((await register('bob@example.com', '198.51.100.22')).status, 201);

  const third = await register('alice@example.com', '198.51.100.23');
  assert.equal(third.status, 429);
  const idLimited = await register('alice@example.com', '198.51.100.24');
  assert.equal(idLimited.status, 429);
  assert.match((idLimited.body as { error?: string }).error || '', /Too many registration requests for this email/);
  assert.equal(signupCalls, 2);
});

test('Auth: login outages, provider rate limits, lockout, unverified accounts, and cookie flags', async () => {
  const unverifiedLogin = await handleAuthRequest(
    makeReq({
      query: { action: 'login' },
      ip: '198.51.100.30',
      body: { email: 'alice@example.com', password: 'Password123!' },
    }),
    {
      config: MOCK_CFG,
      rateLimit: new MemoryRateLimitStore(),
      fetchFn: routedFetch([
        [
          /\/auth\/v1\/token\?grant_type=password$/,
          () =>
            jsonRes({
              access_token: 'at_unverified',
              refresh_token: 'rt_unverified',
              user: { id: 'usr_1', email: 'alice@example.com', email_confirmed_at: null },
            }),
        ],
      ]),
    },
  );
  assert.equal(unverifiedLogin.status, 403);
  assert.equal((unverifiedLogin.body as { code?: string }).code, 'EMAIL_NOT_VERIFIED');

  const networkLogin = await handleAuthRequest(
    makeReq({
      query: { action: 'login' },
      ip: '198.51.100.31',
      body: { email: 'alice@example.com', password: 'Password123!' },
    }),
    {
      config: MOCK_CFG,
      rateLimit: new MemoryRateLimitStore(),
      fetchFn: routedFetch([[/\/auth\/v1\/token/, () => Promise.reject(new Error('offline'))]]),
    },
  );
  assert.equal(networkLogin.status, 503);
  assert.equal((networkLogin.body as { code?: string }).code, 'AUTH_UNREACHABLE');

  const fiveHundredLogin = await handleAuthRequest(
    makeReq({
      query: { action: 'login' },
      ip: '198.51.100.32',
      body: { email: 'alice@example.com', password: 'Password123!' },
    }),
    {
      config: MOCK_CFG,
      rateLimit: new MemoryRateLimitStore(),
      fetchFn: routedFetch([[/\/auth\/v1\/token/, () => jsonRes({ msg: 'provider secret' }, 500)]]),
    },
  );
  assert.equal(fiveHundredLogin.status, 503);
  assert.equal((fiveHundredLogin.body as { code?: string }).code, 'AUTH_UNREACHABLE');

  const provider429 = await handleAuthRequest(
    makeReq({
      query: { action: 'login' },
      ip: '198.51.100.33',
      body: { email: 'alice@example.com', password: 'Password123!' },
    }),
    {
      config: MOCK_CFG,
      rateLimit: new MemoryRateLimitStore(),
      fetchFn: routedFetch([[/\/auth\/v1\/token/, () => jsonRes({ msg: 'slow down' }, 429)]]),
    },
  );
  assert.equal(provider429.status, 429);
  assert.equal(provider429.headers['Retry-After'], '60');

  const store = new MemoryRateLimitStore();
  let passwordValid = false;
  const loginFetch = routedFetch([
    [
      /\/auth\/v1\/token\?grant_type=password$/,
      () => {
        if (!passwordValid) return jsonRes({ error_code: 'invalid_credentials', msg: 'Invalid login credentials' }, 400);
        return jsonRes({
          access_token: 'at_ok',
          refresh_token: 'rt_ok',
          expires_in: 3600,
          user: {
            id: 'usr_1',
            email: 'alice@example.com',
            email_confirmed_at: '2026-12-01T00:00:00Z',
            user_metadata: { full_name: 'Alice' },
          },
        });
      },
    ],
  ]);
  const attempt = (ip: string) =>
    handleAuthRequest(
      makeReq({
        query: { action: 'login' },
        ip,
        body: { email: 'alice@example.com', password: 'Password123!' },
      }),
      { config: MOCK_CFG, rateLimit: store, fetchFn: loginFetch },
    );

  for (let i = 0; i < 4; i++) {
    const fail = await attempt('198.51.100.34');
    assert.equal(fail.status, 401);
    assert.equal((fail.body as { error?: string }).error, 'Invalid email or password.');
  }
  const fifth = await attempt('198.51.100.34');
  assert.equal(fifth.status, 429);
  assert.match((fifth.body as { error?: string }).error || '', /locked/i);

  passwordValid = true;
  const stillLocked = await attempt('198.51.100.34');
  assert.equal(stillLocked.status, 429);

  const success = await attempt('198.51.100.35');
  assert.equal(success.status, 200);
  assert.equal((success.body as { authenticated?: boolean }).authenticated, true);
  const cookies = setCookieHeaders(success);
  assert.equal(cookies.length, 2);
  assert.ok(cookies.some((c) => c.startsWith('syl_at=at_ok;') && c.includes('HttpOnly') && c.includes('SameSite=Lax')));
  assert.ok(cookies.some((c) => c.startsWith('syl_rt=rt_ok;') && c.includes('HttpOnly')));
  assert.ok(cookies.every((c) => !c.includes('Secure')));
});

test('Auth: session check keeps cookies on provider outage and clears only on explicit sign-out', async () => {
  const sessionReq = (cookie: string, ip = '198.51.100.40') =>
    makeReq({
      method: 'GET',
      url: '/api/auth?action=session',
      query: { action: 'session' },
      headers: { host: 'localhost:5173', cookie },
      ip,
    });
  const deps = (fetchFn: typeof fetch) => ({ config: MOCK_CFG, rateLimit: new MemoryRateLimitStore(), fetchFn });

  const userOutage = await handleAuthRequest(
    sessionReq('syl_at=at_1; syl_rt=rt_1'),
    deps(routedFetch([[/\/auth\/v1\/user$/, () => Promise.reject(new Error('offline'))]])),
  );
  assert.equal(userOutage.status, 503);
  assert.equal((userOutage.body as { code?: string }).code, 'AUTH_UNREACHABLE');
  assert.equal(userOutage.headers['Retry-After'], '5');
  assert.equal(userOutage.headers['Set-Cookie'], undefined);

  const user500 = await handleAuthRequest(
    sessionReq('syl_at=at_1; syl_rt=rt_1', '198.51.100.41'),
    deps(routedFetch([[/\/auth\/v1\/user$/, () => jsonRes({ msg: 'down' }, 500)]])),
  );
  assert.equal(user500.status, 503);
  assert.equal(user500.headers['Set-Cookie'], undefined);

  const bothDown = await handleAuthRequest(
    sessionReq('syl_at=at_1; syl_rt=rt_1', '198.51.100.42'),
    deps(
      routedFetch([
        [/\/auth\/v1\/user$/, () => jsonRes({ msg: 'expired' }, 401)],
        [/\/auth\/v1\/token\?grant_type=refresh_token$/, () => Promise.reject(new Error('offline'))],
      ]),
    ),
  );
  assert.equal(bothDown.status, 503);
  assert.equal(bothDown.headers['Set-Cookie'], undefined);

  const refresh429 = await handleAuthRequest(
    sessionReq('syl_at=at_1; syl_rt=rt_1', '198.51.100.43'),
    deps(
      routedFetch([
        [/\/auth\/v1\/user$/, () => jsonRes({ msg: 'expired' }, 401)],
        [/\/auth\/v1\/token\?grant_type=refresh_token$/, () => jsonRes({ msg: 'slow down' }, 429)],
      ]),
    ),
  );
  assert.equal(refresh429.status, 429);
  assert.equal(refresh429.headers['Retry-After'], '60');
  assert.equal(refresh429.headers['Set-Cookie'], undefined);

  let providerCalls = 0;
  const explicitAnon = await handleAuthRequest(
    sessionReq('syl_at=at_1', '198.51.100.44'),
    deps(
      routedFetch([
        [
          /\/auth\/v1\/user$/,
          () => {
            providerCalls++;
            return jsonRes({ msg: 'invalid token' }, 401);
          },
        ],
      ]),
    ),
  );
  assert.equal(explicitAnon.status, 200);
  assert.equal((explicitAnon.body as { authenticated?: boolean }).authenticated, false);
  assert.equal(providerCalls, 1);
  const cleared = setCookieHeaders(explicitAnon);
  assert.ok(cleared.some((c) => c.startsWith('syl_at=;') && c.includes('Max-Age=0')));
  assert.ok(cleared.some((c) => c.startsWith('syl_rt=;') && c.includes('Max-Age=0')));

  // Refresh succeeds: new cookies are issued and user is authenticated.
  const refreshPayload = {
    access_token: 'at_2',
    refresh_token: 'rt_2',
    expires_in: 7200,
    user: {
      id: 'usr_1',
      email: 'alice@example.com',
      email_confirmed_at: '2026-12-01T00:00:00Z',
      user_metadata: { full_name: 'Alice' },
    },
  };
  const refreshFetch = routedFetch([
    [/\/auth\/v1\/user$/, () => jsonRes({ msg: 'expired' }, 401)],
    [/\/auth\/v1\/token\?grant_type=refresh_token$/, () => jsonRes(refreshPayload)],
  ]);
  const refreshed = await handleAuthRequest(sessionReq('syl_at=at_1; syl_rt=rt_1', '198.51.100.45'), deps(refreshFetch));
  assert.equal(refreshed.status, 200);
  const refreshedBody = refreshed.body as { authenticated?: boolean; user?: { id?: string; emailVerified?: boolean } };
  assert.equal(refreshedBody.authenticated, true);
  assert.equal(refreshedBody.user?.id, 'usr_1');
  assert.equal(refreshedBody.user?.emailVerified, true);
  const newCookies = setCookieHeaders(refreshed);
  assert.ok(newCookies.some((c) => c.startsWith('syl_at=at_2;') && c.includes('Max-Age=7200')));
  assert.ok(newCookies.some((c) => c.startsWith('syl_rt=rt_2;') && c.includes('Max-Age=1209600')));
  assert.ok(newCookies.every((c) => !c.includes('Secure')));

  // Production forces Secure cookies even if the request arrived over HTTP.
  await withEnv({ NODE_ENV: 'production' }, async () => {
    const prod = await handleAuthRequest(sessionReq('syl_at=at_1; syl_rt=rt_1', '198.51.100.46'), deps(refreshFetch));
    assert.equal(prod.status, 200);
    const prodCookies = setCookieHeaders(prod);
    assert.equal(prodCookies.length, 2);
    assert.ok(prodCookies.every((c) => c.includes('Secure') && c.includes('HttpOnly')));
  });

  // Unverified users are reported as signed out with cookies cleared.
  const unverified = await handleAuthRequest(
    sessionReq('syl_at=at_unv', '198.51.100.47'),
    deps(routedFetch([[/\/auth\/v1\/user$/, () => jsonRes({ id: 'usr_2', email: 'u@example.com', email_confirmed_at: null })]])),
  );
  assert.equal(unverified.status, 200);
  assert.deepEqual(unverified.body, { authenticated: false, user: null, unverified: true, configured: true });
  assert.ok(setCookieHeaders(unverified).some((c) => c.includes('Max-Age=0')));
});

test('Auth: logout revokes sessions, falls back to refresh tokens, and always clears cookies', async () => {
  const logoutReq = (cookie?: string) =>
    makeReq({
      query: { action: 'logout' },
      headers: { host: 'localhost:5173', origin: 'http://localhost:5173', ...(cookie ? { cookie } : {}) },
    });

  const logoutCalls: Array<{ url: string; auth: string }> = [];
  const provider = routedFetch([
    [
      /\/auth\/v1\/logout\?scope=local$/,
      (_url, init) => {
        const auth = ((init?.headers || {}) as Record<string, string>).Authorization;
        logoutCalls.push({ url: _url, auth });
        return new Response(null, { status: 204 });
      },
    ],
  ]);

  const revoked = await handleAuthRequest(logoutReq('syl_at=at_1; syl_rt=rt_1'), {
    config: MOCK_CFG,
    rateLimit: new MemoryRateLimitStore(),
    fetchFn: provider,
  });
  assert.equal(revoked.status, 200);
  assert.deepEqual(revoked.body, { ok: true, revoked: true });
  assert.equal(logoutCalls.length, 1);
  assert.equal(logoutCalls[0].url, `${MOCK_CFG.url}/auth/v1/logout?scope=local`);
  assert.equal(logoutCalls[0].auth, 'Bearer at_1');
  const cleared = setCookieHeaders(revoked);
  assert.ok(cleared.some((c) => c.startsWith('syl_at=;') && c.includes('Max-Age=0') && c.includes('HttpOnly')));
  assert.ok(cleared.some((c) => c.startsWith('syl_rt=;') && c.includes('Max-Age=0')));

  // Access-token revocation fails: refresh token is exchanged and the new token is revoked.
  const fallbackCalls: string[] = [];
  const fallbackFetch = routedFetch([
    [
      /\/auth\/v1\/logout\?scope=local$/,
      (_url, init) => {
        const auth = ((init?.headers || {}) as Record<string, string>).Authorization;
        fallbackCalls.push(auth);
        if (auth === 'Bearer at_expired') return jsonRes({ msg: 'expired' }, 401);
        return new Response(null, { status: 204 });
      },
    ],
    [
      /\/auth\/v1\/token\?grant_type=refresh_token$/,
      () => jsonRes({ access_token: 'at_fresh', refresh_token: 'rt_fresh', user: { id: 'usr_1', email: 'a@example.com' } }),
    ],
  ]);
  const fallback = await handleAuthRequest(logoutReq('syl_at=at_expired; syl_rt=rt_1'), {
    config: MOCK_CFG,
    rateLimit: new MemoryRateLimitStore(),
    fetchFn: fallbackFetch,
  });
  assert.equal(fallback.status, 200);
  assert.deepEqual(fallback.body, { ok: true, revoked: true });
  assert.deepEqual(fallbackCalls, ['Bearer at_expired', 'Bearer at_fresh']);

  // No session cookies: nothing to revoke, still returns OK with cleared cookies.
  let fetchCalls = 0;
  const anonymous = await handleAuthRequest(logoutReq(), {
    config: MOCK_CFG,
    rateLimit: new MemoryRateLimitStore(),
    fetchFn: routedFetch([], () => {
      fetchCalls++;
      return new Response(null, { status: 204 });
    }),
  });
  assert.equal(anonymous.status, 200);
  assert.deepEqual(anonymous.body, { ok: true, revoked: false });
  assert.equal(fetchCalls, 0);
  assert.equal(setCookieHeaders(anonymous).length, 2);
});

test('Auth: verification enforces lockout before provider calls and treats outages as 503', async () => {
  const verifyReq = (body: Record<string, unknown>, ip = '198.51.100.50') =>
    makeReq({
      query: { action: 'verify-email' },
      body,
      ip,
    });

  // Outage does not count as a failed attempt and does not lock the user out.
  let mode: 'down' | 'ok' = 'down';
  const fetchFn = routedFetch([
    [
      /\/auth\/v1\/user$/,
      () => {
        if (mode === 'down') return Promise.reject(new Error('offline'));
        return jsonRes({ id: 'usr_1', email: 'v@example.com', email_confirmed_at: '2026-12-01T00:00:00Z' });
      },
    ],
  ]);
  const deps = { config: MOCK_CFG, rateLimit: new MemoryRateLimitStore(), fetchFn };
  const outage = await handleAuthRequest(verifyReq({ accessToken: 'tok_good' }), deps);
  assert.equal(outage.status, 503);
  mode = 'ok';
  const verified = await handleAuthRequest(verifyReq({ accessToken: 'tok_good' }), deps);
  assert.equal(verified.status, 200);
  assert.equal((verified.body as { verified?: boolean }).verified, true);
  assert.ok(setCookieHeaders(verified).some((c) => c.startsWith('syl_at=tok_good;')));

  // Oversized tokens are rejected before any provider call.
  let providerCalls = 0;
  const countingFetch = routedFetch([
    [
      /\/auth\/v1\/user$/,
      () => {
        providerCalls++;
        return jsonRes({ msg: 'invalid' }, 401);
      },
    ],
  ]);
  const longToken = await handleAuthRequest(verifyReq({ accessToken: 'x'.repeat(4097) }, '198.51.100.51'), {
    config: MOCK_CFG,
    rateLimit: new MemoryRateLimitStore(),
    fetchFn: countingFetch,
  });
  assert.equal(longToken.status, 400);
  const longHash = await handleAuthRequest(verifyReq({ tokenHash: 'h'.repeat(513) }, '198.51.100.52'), {
    config: MOCK_CFG,
    rateLimit: new MemoryRateLimitStore(),
    fetchFn: countingFetch,
  });
  assert.equal(longHash.status, 400);
  assert.equal(providerCalls, 0);

  // Five invalid access tokens lock out verification for that IP.
  const lockoutStore = new MemoryRateLimitStore();
  const lockoutDeps = { config: MOCK_CFG, rateLimit: lockoutStore, fetchFn: countingFetch };
  for (let i = 0; i < 4; i++) {
    const bad = await handleAuthRequest(verifyReq({ accessToken: 'tok_bad' }, '198.51.100.54'), lockoutDeps);
    assert.equal(bad.status, 400);
  }
  const fifth = await handleAuthRequest(verifyReq({ accessToken: 'tok_bad' }, '198.51.100.54'), lockoutDeps);
  assert.equal(fifth.status, 429);
  const stillLocked = await handleAuthRequest(verifyReq({ accessToken: 'tok_good' }, '198.51.100.54'), {
    config: MOCK_CFG,
    rateLimit: lockoutStore,
    fetchFn,
  });
  assert.equal(stillLocked.status, 429);
});

test('Auth: auto-confirm registration normalizes provider failures and email-dependent flows are explicit', async () => {
  const depsWith = (fetchFn: typeof fetch, store = new MemoryRateLimitStore()) => ({
    config: MOCK_CFG,
    rateLimit: store,
    fetchFn,
    autoConfirmSignup: true,
  });
  const register = (email: string, ip: string, deps: ReturnType<typeof depsWith>) =>
    handleAuthRequest(
      makeReq({ query: { action: 'register' }, ip, body: { email, password: 'Password123!' } }),
      deps,
    );

  let fetchCalls = 0;
  const unusedFetch = routedFetch([], () => {
    fetchCalls++;
    return jsonRes({}, 200);
  });

  const forgot = await handleAuthRequest(
    makeReq({
      query: { action: 'forgot-password' },
      ip: '198.51.100.60',
      body: { email: 'alice@example.com' },
    }),
    depsWith(unusedFetch),
  );
  assert.equal(forgot.status, 200);
  assert.match((forgot.body as { message?: string }).message || '', /password-reset link has been sent/i);

  const resend = await handleAuthRequest(
    makeReq({
      query: { action: 'resend-verification' },
      ip: '198.51.100.61',
      body: { email: 'alice@example.com' },
    }),
    depsWith(unusedFetch),
  );
  assert.equal(resend.status, 503);
  assert.equal((resend.body as { code?: string }).code, 'EMAIL_DELIVERY_UNAVAILABLE');
  assert.equal(fetchCalls, 1);

  const networkCreate = await register(
    'net@example.com',
    '198.51.100.62',
    depsWith(routedFetch([[/\/auth\/v1\/admin\/users$/, () => Promise.reject(new Error('offline'))]])),
  );
  assert.equal(networkCreate.status, 503);
  assert.equal((networkCreate.body as { code?: string }).code, 'AUTH_UNREACHABLE');

  const providerDown = await register(
    'down@example.com',
    '198.51.100.63',
    depsWith(routedFetch([[/\/auth\/v1\/admin\/users$/, () => jsonRes({ msg: 'sensitive provider outage' }, 500)]])),
  );
  assert.equal(providerDown.status, 503);
  assert.equal((providerDown.body as { code?: string }).code, 'AUTH_UNREACHABLE');
  assert.doesNotMatch(String((providerDown.body as { error?: string }).error), /sensitive/);

  const providerLimited = await register(
    'limited@example.com',
    '198.51.100.64',
    depsWith(routedFetch([[/\/auth\/v1\/admin\/users$/, () => jsonRes({ msg: 'slow down' }, 429)]])),
  );
  assert.equal(providerLimited.status, 429);
  assert.equal(providerLimited.headers['Retry-After'], '60');

  const providerRejected = await register(
    'rejected@example.com',
    '198.51.100.65',
    depsWith(routedFetch([[/\/auth\/v1\/admin\/users$/, () => jsonRes({ msg: 'sensitive provider rejection' }, 400)]])),
  );
  assert.equal(providerRejected.status, 400);
  assert.equal(
    (providerRejected.body as { error?: string }).error,
    'Could not create account. Check your details and try again.',
  );

  // Legacy email flows when auto-confirm is off surface provider outages as 503.
  const legacyDeps = (fetchFn: typeof fetch) => ({
    config: MOCK_CFG,
    rateLimit: new MemoryRateLimitStore(),
    fetchFn,
    autoConfirmSignup: false,
  });
  const forgotDown = await handleAuthRequest(
    makeReq({ query: { action: 'forgot-password' }, body: { email: 'alice@example.com' } }),
    legacyDeps(routedFetch([[/\/auth\/v1\/recover$/, () => Promise.reject(new Error('offline'))]])),
  );
  assert.equal(forgotDown.status, 503);
  assert.equal((forgotDown.body as { code?: string }).code, 'AUTH_UNREACHABLE');

  const resendDown = await handleAuthRequest(
    makeReq({ query: { action: 'resend-verification' }, body: { email: 'alice@example.com' } }),
    legacyDeps(routedFetch([[/\/auth\/v1\/resend$/, () => jsonRes({ msg: 'down' }, 502)]])),
  );
  assert.equal(resendDown.status, 503);
  assert.equal((resendDown.body as { code?: string }).code, 'AUTH_UNREACHABLE');

  const forgotInvalid = await handleAuthRequest(
    makeReq({ query: { action: 'forgot-password' }, body: { email: 'not-an-email' } }),
    legacyDeps(unusedFetch),
  );
  assert.equal(forgotInvalid.status, 400);
});
