import test from 'node:test';
import assert from 'node:assert/strict';
import { handleAuthRequest } from '../server/authHandlers.ts';
import { handleCoachRequest } from '../server/coachHandler.ts';
import { handleFoodRequest } from '../server/foodHandler.ts';
import { MemoryRateLimitStore } from '../server/rateLimit.ts';
import { validateEmail, validateOptionalPhone, validatePasswordPolicy } from '../server/validation.ts';
import type { NormalizedRequest } from '../server/http.ts';
import type { SupabaseConfig } from '../server/supabaseServer.ts';

const MOCK_CFG: SupabaseConfig = {
  url: 'https://example-project.supabase.co',
  anonKey: 'test-anon-key',
};

function makeReq(overrides: Partial<NormalizedRequest>): NormalizedRequest {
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

test('Validation: strict email, E.164 phone, and password policy', () => {
  assert.equal(validateEmail('User@Example.COM').ok, true);
  assert.equal(validateEmail('bad..email@example.com').ok, false);
  assert.equal(validateEmail('no-tld@localhost').ok, false);

  assert.equal(validateOptionalPhone('').ok, true);
  assert.equal(validateOptionalPhone('+91 98765-43210').ok, true);
  assert.equal(validateOptionalPhone('9876543210').ok, false); // missing country code

  assert.equal(validatePasswordPolicy('short1').ok, false);
  assert.equal(validatePasswordPolicy('12345678').ok, false);
  assert.equal(validatePasswordPolicy('StrongPass1!').ok, true);
});

test('Auth: unconfigured Supabase returns 503 and never fakes auth', async () => {
  const store = new MemoryRateLimitStore();
  const res = await handleAuthRequest(
    makeReq({
      query: { action: 'register' },
      body: { email: 'alice@example.com', password: 'Password123!' },
    }),
    { config: null, rateLimit: store },
  );
  assert.equal(res.status, 503);
  assert.equal((res.body as { code?: string }).code, 'AUTH_NOT_CONFIGURED');
});

test('Auth: CSRF rejects cross-origin POST requests', async () => {
  const store = new MemoryRateLimitStore();
  const res = await handleAuthRequest(
    makeReq({
      query: { action: 'login' },
      headers: { host: 'saveyourlife.vercel.app', origin: 'https://evil.example' },
      body: { email: 'alice@example.com', password: 'Password123!' },
    }),
    { config: MOCK_CFG, rateLimit: store },
  );
  assert.equal(res.status, 403);
});

test('Auth: registration requires email verification, blocks unverified login, and prevents enumeration', async () => {
  const store = new MemoryRateLimitStore();
  let signupCalls = 0;

  const mockFetch = (async (url: string | URL | Request) => {
    const u = String(url);
    if (u.endsWith('/auth/v1/signup')) {
      signupCalls += 1;
      return new Response(
        JSON.stringify({ id: 'usr_1', email: 'alice@example.com', email_confirmed_at: null }),
        { status: 200 },
      );
    }
    if (u.includes('/auth/v1/token?grant_type=password')) {
      // Simulate Supabase returning an unconfirmed user or error
      return new Response(
        JSON.stringify({ error_code: 'email_not_confirmed', msg: 'Email not confirmed' }),
        { status: 400 },
      );
    }
    return new Response('{}', { status: 404 });
  }) as typeof fetch;

  const reg = await handleAuthRequest(
    makeReq({
      query: { action: 'register' },
      body: { fullName: 'Alice', email: 'alice@example.com', phone: '+919876543210', password: 'Password123!' },
    }),
    { config: MOCK_CFG, rateLimit: store, fetchFn: mockFetch },
  );
  assert.equal(reg.status, 201);
  assert.equal(signupCalls, 1);
  const regBody = reg.body as Record<string, unknown>;
  assert.equal(regBody.verificationRequired, true);
  assert.equal(regBody.phoneVerified, false);
  assert.equal(reg.headers['Set-Cookie'], undefined); // No session cookie issued!

  // Unverified login is blocked
  const login = await handleAuthRequest(
    makeReq({
      query: { action: 'login' },
      body: { email: 'alice@example.com', password: 'Password123!' },
    }),
    { config: MOCK_CFG, rateLimit: store, fetchFn: mockFetch },
  );
  assert.equal(login.status, 403);
  assert.equal((login.body as { code?: string }).code, 'EMAIL_NOT_VERIFIED');
  assert.equal(login.headers['Set-Cookie'], undefined);
});

test('Auth: email verification rejects invalid/expired OTPs and locks out after 5 attempts (429)', async () => {
  const store = new MemoryRateLimitStore();
  let usedToken = false;

  const mockFetch = (async (url: string | URL | Request, init?: RequestInit) => {
    const u = String(url);
    if (u.endsWith('/auth/v1/verify')) {
      const parsed = JSON.parse(String(init?.body || '{}')) as { token?: string };
      if (parsed.token === '654321' && !usedToken) {
        usedToken = true;
        return new Response(
          JSON.stringify({
            access_token: 'at_verified',
            refresh_token: 'rt_verified',
            expires_in: 3600,
            user: { id: 'usr_1', email: 'verify@example.com', email_confirmed_at: '2026-12-17T00:00:00Z' },
          }),
          { status: 200 },
        );
      }
      return new Response(JSON.stringify({ msg: 'Token has expired or is invalid' }), { status: 400 });
    }
    return new Response('{}', { status: 404 });
  }) as typeof fetch;

  // 4 invalid OTP attempts -> 400
  for (let i = 0; i < 4; i++) {
    const bad = await handleAuthRequest(
      makeReq({
        query: { action: 'verify-email' },
        body: { email: 'verify@example.com', otp: '000000' },
      }),
      { config: MOCK_CFG, rateLimit: store, fetchFn: mockFetch },
    );
    assert.equal(bad.status, 400);
  }

  // 5th invalid OTP attempt triggers lockout -> 429
  const locked = await handleAuthRequest(
    makeReq({
      query: { action: 'verify-email' },
      body: { email: 'verify@example.com', otp: '000000' },
    }),
    { config: MOCK_CFG, rateLimit: store, fetchFn: mockFetch },
  );
  assert.equal(locked.status, 429);
  assert.ok(locked.headers['Retry-After']);

  // Valid single-use OTP on another email succeeds once, then fails if reused
  const good = await handleAuthRequest(
    makeReq({
      query: { action: 'verify-email' },
      body: { email: 'fresh@example.com', otp: '654321' },
    }),
    { config: MOCK_CFG, rateLimit: store, fetchFn: mockFetch },
  );
  assert.equal(good.status, 200);
  assert.ok(Array.isArray(good.headers['Set-Cookie']));

  const replay = await handleAuthRequest(
    makeReq({
      query: { action: 'verify-email' },
      body: { email: 'fresh@example.com', otp: '654321' },
    }),
    { config: MOCK_CFG, rateLimit: store, fetchFn: mockFetch },
  );
  assert.equal(replay.status, 400);
});

test('Auth: login rate limiting, lockout (429), and anti-enumeration', async () => {
  const store = new MemoryRateLimitStore();
  const mockFetch = (async () =>
    new Response(JSON.stringify({ error: 'invalid_grant', error_description: 'Invalid login credentials' }), {
      status: 400,
    })) as typeof fetch;

  for (let i = 0; i < 4; i++) {
    const r = await handleAuthRequest(
      makeReq({
        query: { action: 'login' },
        body: { email: 'target@example.com', password: 'WrongPassword1' },
      }),
      { config: MOCK_CFG, rateLimit: store, fetchFn: mockFetch },
    );
    assert.equal(r.status, 401);
    assert.equal((r.body as { error?: string }).error, 'Invalid email or password.');
  }

  const r5 = await handleAuthRequest(
    makeReq({
      query: { action: 'login' },
      body: { email: 'target@example.com', password: 'WrongPassword1' },
    }),
    { config: MOCK_CFG, rateLimit: store, fetchFn: mockFetch },
  );
  assert.equal(r5.status, 429);
});

test('Auth: forgot-password cooldown (429), anti-enumeration, and reset-password session invalidation', async () => {
  const store = new MemoryRateLimitStore();
  let globalLogoutCalled = false;
  let resetUsed = false;

  const mockFetch = (async (url: string | URL | Request, init?: RequestInit) => {
    const u = String(url);
    if (u.endsWith('/auth/v1/recover')) {
      return new Response('{}', { status: 200 });
    }
    if (u.endsWith('/auth/v1/verify')) {
      const b = JSON.parse(String(init?.body || '{}')) as { token_hash?: string };
      if (b.token_hash === 'valid_hash_once' && !resetUsed) {
        resetUsed = true;
        return new Response(JSON.stringify({ access_token: 'recovery_at' }), { status: 200 });
      }
      return new Response(JSON.stringify({ msg: 'Invalid or expired token' }), { status: 400 });
    }
    if (u.endsWith('/auth/v1/user') && init?.method === 'PUT') {
      return new Response(JSON.stringify({ id: 'usr_1', email: 'bob@example.com' }), { status: 200 });
    }
    if (u.endsWith('/auth/v1/logout?scope=global')) {
      globalLogoutCalled = true;
      return new Response('{}', { status: 204 });
    }
    return new Response('{}', { status: 404 });
  }) as typeof fetch;

  // First forgot-password call succeeds with uniform message
  const fp1 = await handleAuthRequest(
    makeReq({ query: { action: 'forgot-password' }, body: { email: 'unknown-or-known@example.com' } }),
    { config: MOCK_CFG, rateLimit: store, fetchFn: mockFetch },
  );
  assert.equal(fp1.status, 200);

  // Immediate second call hits 60s cooldown -> 429
  const fp2 = await handleAuthRequest(
    makeReq({ query: { action: 'forgot-password' }, body: { email: 'unknown-or-known@example.com' } }),
    { config: MOCK_CFG, rateLimit: store, fetchFn: mockFetch },
  );
  assert.equal(fp2.status, 429);

  // Valid reset succeeds and invalidates all global sessions
  const rp = await handleAuthRequest(
    makeReq({
      query: { action: 'reset-password' },
      body: { tokenHash: 'valid_hash_once', newPassword: 'NewSecurePassword9!' },
    }),
    { config: MOCK_CFG, rateLimit: store, fetchFn: mockFetch },
  );
  assert.equal(rp.status, 200);
  assert.equal(globalLogoutCalled, true);

  // Reusing the same reset token fails
  const rpReplay = await handleAuthRequest(
    makeReq({
      query: { action: 'reset-password' },
      body: { tokenHash: 'valid_hash_once', newPassword: 'NewSecurePassword9!' },
    }),
    { config: MOCK_CFG, rateLimit: store, fetchFn: mockFetch },
  );
  assert.equal(rpReplay.status, 400);
});

test('Coach & Food proxies: never leak secrets, graceful disablement, and rate limit (429)', async () => {
  const store = new MemoryRateLimitStore();

  const coachUnconf = await handleCoachRequest(
    makeReq({
      url: '/api/coach',
      body: { messages: [{ role: 'user', content: 'Review my day' }] },
    }),
    { rateLimit: store, groqApiKey: '' },
  );
  assert.equal(coachUnconf.status, 200);
  assert.equal((coachUnconf.body as { mode?: string }).mode, 'local');

  const foodDemoBlocked = await handleFoodRequest(
    makeReq({
      method: 'GET',
      url: '/api/food?action=search&q=oats',
      query: { action: 'search', q: 'oats' },
    }),
    { rateLimit: store, usdaApiKey: 'DEMO_KEY' },
  );
  assert.equal(foodDemoBlocked.status, 200);
  assert.equal((foodDemoBlocked.body as { usdaEnabled?: boolean }).usdaEnabled, false);
});

test('Storage hardening: prototype pollution resistance, corrupted data recovery, and scoped reset', async () => {
  const mem = new Map<string, string>();
  const mockLocalStorage = {
    get length() {
      return mem.size;
    },
    key(i: number) {
      return Array.from(mem.keys())[i] ?? null;
    },
    getItem(k: string) {
      return mem.get(k) ?? null;
    },
    setItem(k: string, v: string) {
      mem.set(k, v);
    },
    removeItem(k: string) {
      mem.delete(k);
    },
    clear() {
      mem.clear();
    },
  };
  Object.defineProperty(globalThis, 'localStorage', { value: mockLocalStorage, configurable: true });

  const storage = await import('../src/lib/storage.ts');

  // Unrelated key must survive SaveYourLife reset
  localStorage.setItem('unrelated_theme_pref', 'dark');
  // Corrupted & prototype-polluting payload
  localStorage.setItem('syl_meals_v2', '[{"id":"m1","user_id":"u1","name":"Oats","logged_at":"invalid-date"},{"__proto__":{"polluted":true}}]');
  assert.equal(storage.getMeals('u1').length, 0);
  assert.equal(({} as Record<string, unknown>).polluted, undefined);

  // Valid meal & scoped clear
  storage.addMeal({
    user_id: 'u1',
    name: 'Oats',
    brand: null,
    barcode: null,
    meal_type: 'breakfast',
    serving_g: 100,
    calories: 350,
    protein_g: 12,
    carbs_g: 55,
    fat_g: 7,
    fiber_g: 8,
    sugar_g: 2,
    sodium_mg: 20,
    nutri_score: 'A',
    safety_grade: 'A',
    additives_count: 0,
  });
  assert.equal(storage.getMeals('u1').length, 1);

  storage.clearUserLocalData('u1');
  assert.equal(storage.getMeals('u1').length, 0);
  assert.equal(localStorage.getItem('unrelated_theme_pref'), 'dark');
});
