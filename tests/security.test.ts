import test from 'node:test';
import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';
import { handleAuthRequest } from '../server/authHandlers.ts';
import { handleCoachRequest } from '../server/coachHandler.ts';
import { handleFoodRequest } from '../server/foodHandler.ts';
import { handleDataRequest } from '../server/dataHandler.ts';
import { handleBillingRequest, verifyRazorpaySignature } from '../server/billingHandler.ts';
import { evaluateSubscriptionRow, getPricingConfig } from '../server/entitlements.ts';
import { hashIdentifier, MemoryRateLimitStore } from '../server/rateLimit.ts';
import { extractClientIp } from '../server/http.ts';
import { validateEmail, validatePasswordPolicy } from '../server/validation.ts';
import { computeTargets } from '../src/lib/nutrition.ts';
import type { NormalizedRequest } from '../server/http.ts';
import type { SupabaseConfig } from '../server/supabaseServer.ts';

const MOCK_CFG: SupabaseConfig = {
  url: 'https://example-project.supabase.co',
  anonKey: 'test-anon-key',
  serviceRoleKey: 'test-service-role-key',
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

test('Validation: strict email and password policy', () => {
  assert.equal(validateEmail('User@Example.COM').ok, true);
  assert.equal(validateEmail('bad..email@example.com').ok, false);
  assert.equal(validateEmail('no-tld@localhost').ok, false);

  assert.equal(validatePasswordPolicy('short1').ok, false);
  assert.equal(validatePasswordPolicy('12345678').ok, false);
  assert.equal(validatePasswordPolicy('StrongPass1!').ok, true);
});

test('Auth: status exposes email-only verification capabilities (no phone/SMS)', async () => {
  const res = await handleAuthRequest(
    makeReq({ method: 'GET', query: { action: 'status' } }),
    { config: MOCK_CFG, rateLimit: new MemoryRateLimitStore() },
  );
  assert.equal(res.status, 200);
  const body = res.body as Record<string, unknown>;
  assert.equal(body.configured, true);
  assert.equal(body.phoneVerificationAvailable, undefined);
  assert.equal(body.smsProvider, undefined);
  assert.deepEqual(body.features, {
    emailVerification: true,
    passwordReset: true,
    serverRateLimiting: true,
    autoConfirmSignup: false,
    emailDeliveryLimited: false,
  });
});

test('Nutrition: Mifflin-St Jeor, TDEE, protein, fiber, sugar, sodium, water, and BMI', () => {
  const t = computeTargets({
    sex: 'male',
    age: 28,
    heightCm: 175,
    weightKg: 70,
    activityLevel: 'moderate',
    goal: 'maintain',
    trackType: 'gym',
  });
  assert.equal(t.bmr, 1659);
  assert.equal(t.tdee, 2571);
  assert.ok(t.calories >= 2500 && t.calories <= 2600);
  assert.equal(t.sodiumLimit, 2300);
  assert.equal(t.waterMl, 2950); // 70*35 + 500
  assert.equal(t.bmiCategory, 'Healthy weight');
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
      headers: { host: 'saveyourlife.netlify.app', origin: 'https://evil.example' },
      body: { email: 'alice@example.com', password: 'Password123!' },
    }),
    { config: MOCK_CFG, rateLimit: store },
  );
  assert.equal(res.status, 403);
});

test('Auth: registration requires email verification, blocks unverified login, and prevents enumeration', async () => {
  const store = new MemoryRateLimitStore();
  const mockFetch = (async (url: string | URL | Request) => {
    const u = String(url);
    if (u.endsWith('/auth/v1/signup')) {
      return new Response(
        JSON.stringify({ id: 'usr_1', email: 'alice@example.com', email_confirmed_at: null }),
        { status: 200 },
      );
    }
    if (u.includes('/auth/v1/token?grant_type=password')) {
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
      body: { fullName: 'Alice', email: 'alice@example.com', password: 'Password123!' },
    }),
    { config: MOCK_CFG, rateLimit: store, fetchFn: mockFetch },
  );
  assert.equal(reg.status, 201);
  const regBody = reg.body as Record<string, unknown>;
  assert.equal(regBody.verificationRequired, true);
  assert.equal(regBody.phoneVerified, undefined);
  assert.equal(regBody.phoneProvided, undefined);
  assert.equal(reg.headers['Set-Cookie'], undefined);

  const login = await handleAuthRequest(
    makeReq({
      query: { action: 'login' },
      body: { email: 'alice@example.com', password: 'Password123!' },
    }),
    { config: MOCK_CFG, rateLimit: store, fetchFn: mockFetch },
  );
  assert.equal(login.status, 403);
  assert.equal((login.body as { code?: string }).code, 'EMAIL_NOT_VERIFIED');
});

test('Auth: auto-confirm registration creates a confirmed account and signs in without email delivery', async () => {
  const store = new MemoryRateLimitStore();
  const calls: Array<{ url: string; auth: string; body: Record<string, unknown> }> = [];
  let existingEmailCreated = false;

  const mockFetch = (async (url: string | URL | Request, init?: RequestInit) => {
    const u = String(url);
    const headers = (init?.headers || {}) as Record<string, string>;
    const body = init?.body ? (JSON.parse(String(init.body)) as Record<string, unknown>) : {};
    calls.push({ url: u, auth: headers.Authorization || headers.authorization || '', body });

    if (u.endsWith('/auth/v1/admin/users')) {
      const email = String(body.email || '');
      if (email === 'existing@example.com' || existingEmailCreated) {
        return new Response(
          JSON.stringify({ code: 'email_exists', error_code: 'email_exists', msg: 'A user with this email address has already been registered' }),
          { status: 422 },
        );
      }
      existingEmailCreated = true;
      return new Response(
        JSON.stringify({
          id: 'usr_new',
          email,
          email_confirmed_at: '2026-12-21T00:00:00Z',
          user_metadata: { full_name: body.user_metadata ? (body.user_metadata as { full_name?: string }).full_name : null },
        }),
        { status: 200 },
      );
    }
    if (u.includes('/auth/v1/token?grant_type=password')) {
      return new Response(
        JSON.stringify({
          access_token: 'at_new',
          refresh_token: 'rt_new',
          expires_in: 3600,
          user: {
            id: 'usr_new',
            email: body.email,
            email_confirmed_at: '2026-12-21T00:00:00Z',
            user_metadata: { full_name: 'Alice' },
          },
        }),
        { status: 200 },
      );
    }
    if (u.endsWith('/auth/v1/recover')) {
      return new Response('{}', { status: 200 });
    }
    return new Response('{}', { status: 404 });
  }) as typeof fetch;

  const deps = { config: MOCK_CFG, rateLimit: store, fetchFn: mockFetch, autoConfirmSignup: true };

  const status = await handleAuthRequest(makeReq({ method: 'GET', query: { action: 'status' } }), deps);
  assert.equal(status.status, 200);
  assert.deepEqual((status.body as { features?: unknown }).features, {
    emailVerification: false,
    passwordReset: true,
    serverRateLimiting: true,
    autoConfirmSignup: true,
    emailDeliveryLimited: true,
  });

  const reg = await handleAuthRequest(
    makeReq({
      query: { action: 'register' },
      body: { fullName: 'Alice', email: 'alice@example.com', password: 'Password123!' },
    }),
    deps,
  );
  assert.equal(reg.status, 201);
  const regBody = reg.body as Record<string, unknown>;
  assert.equal(regBody.authenticated, true);
  assert.equal(regBody.verificationRequired, undefined);
  assert.deepEqual(regBody.user, {
    id: 'usr_new',
    email: 'alice@example.com',
    emailVerified: true,
    fullName: 'Alice',
  });
  const cookies = reg.headers['Set-Cookie'];
  assert.ok(Array.isArray(cookies));
  assert.ok(cookies.some((c) => c.startsWith('syl_at=at_new;') && c.includes('HttpOnly')));
  assert.ok(cookies.some((c) => c.startsWith('syl_rt=rt_new;') && c.includes('HttpOnly')));

  const adminCall = calls.find((c) => c.url.endsWith('/auth/v1/admin/users'));
  assert.ok(adminCall);
  assert.ok(adminCall.auth.includes('test-service-role-key'));
  assert.equal(adminCall.body.email_confirm, true);
  assert.deepEqual(adminCall.body.user_metadata, { full_name: 'Alice' });
  assert.equal(calls.some((c) => c.url.endsWith('/auth/v1/signup')), false);

  // Duplicate email returns a generic error without issuing a session or confirming existence.
  const dupe = await handleAuthRequest(
    makeReq({
      query: { action: 'register' },
      ip: '198.51.100.11',
      body: { fullName: 'Other', email: 'existing@example.com', password: 'Password123!' },
    }),
    deps,
  );
  assert.equal(dupe.status, 400);
  assert.equal(dupe.headers['Set-Cookie'], undefined);
  assert.ok(/could not create account/i.test((dupe.body as { error?: string }).error || ''));

  // Password-reset emails are still requested from the provider in auto-confirm
  // mode; the provider's default sender delivers them (subject to its rate limit).
  const beforeForgot = calls.length;
  const forgot = await handleAuthRequest(
    makeReq({ query: { action: 'forgot-password' }, ip: '198.51.100.12', body: { email: 'alice@example.com' } }),
    deps,
  );
  assert.equal(forgot.status, 200);
  assert.match((forgot.body as { message?: string }).message || '', /password-reset link has been sent/i);
  assert.equal(calls.length, beforeForgot + 1);
  const recoverCall = calls[calls.length - 1];
  assert.ok(recoverCall.url.endsWith('/auth/v1/recover'));
  assert.equal(recoverCall.body.email, 'alice@example.com');
});

test('Auth: provider email rate limit surfaces as EMAIL_DELIVERY_UNAVAILABLE (no fake sent email)', async () => {
  const store = new MemoryRateLimitStore();
  const rateLimitedFetch = (async (url: string | URL | Request) => {
    if (String(url).endsWith('/auth/v1/recover')) {
      return new Response(
        JSON.stringify({ code: 'over_email_send_rate_limit', error_code: 'over_email_send_rate_limit', msg: 'email rate limit exceeded' }),
        { status: 429 },
      );
    }
    return new Response('{}', { status: 404 });
  }) as typeof fetch;

  const res = await handleAuthRequest(
    makeReq({ query: { action: 'forgot-password' }, body: { email: 'alice@example.com' } }),
    { config: MOCK_CFG, rateLimit: store, fetchFn: rateLimitedFetch },
  );
  assert.equal(res.status, 503);
  assert.equal((res.body as { code?: string }).code, 'EMAIL_DELIVERY_UNAVAILABLE');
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

  for (let i = 0; i < 4; i++) {
    const bad = await handleAuthRequest(
      makeReq({ query: { action: 'verify-email' }, body: { email: 'verify@example.com', otp: '000000' } }),
      { config: MOCK_CFG, rateLimit: store, fetchFn: mockFetch },
    );
    assert.equal(bad.status, 400);
  }

  const locked = await handleAuthRequest(
    makeReq({ query: { action: 'verify-email' }, body: { email: 'verify@example.com', otp: '000000' } }),
    { config: MOCK_CFG, rateLimit: store, fetchFn: mockFetch },
  );
  assert.equal(locked.status, 429);

  const good = await handleAuthRequest(
    makeReq({ query: { action: 'verify-email' }, body: { email: 'fresh@example.com', otp: '654321' } }),
    { config: MOCK_CFG, rateLimit: store, fetchFn: mockFetch },
  );
  assert.equal(good.status, 200);

  const replay = await handleAuthRequest(
    makeReq({ query: { action: 'verify-email' }, body: { email: 'fresh@example.com', otp: '654321' } }),
    { config: MOCK_CFG, rateLimit: store, fetchFn: mockFetch },
  );
  assert.equal(replay.status, 400);
});

test('Auth: forgot-password cooldown (429), anti-enumeration, and reset-password global logout', async () => {
  const store = new MemoryRateLimitStore();
  let globalLogoutCalled = false;

  const mockFetch = (async (url: string | URL | Request, init?: RequestInit) => {
    const u = String(url);
    if (u.endsWith('/auth/v1/recover')) return new Response('{}', { status: 200 });
    if (u.endsWith('/auth/v1/verify')) {
      const b = JSON.parse(String(init?.body || '{}')) as { token_hash?: string };
      if (b.token_hash === 'valid_hash_once') {
        return new Response(JSON.stringify({ access_token: 'recovery_at' }), { status: 200 });
      }
      return new Response(JSON.stringify({ msg: 'Invalid' }), { status: 400 });
    }
    if (u.endsWith('/auth/v1/user') && init?.method === 'PUT') {
      return new Response(JSON.stringify({ id: 'usr_1' }), { status: 200 });
    }
    if (u.endsWith('/auth/v1/logout?scope=global')) {
      globalLogoutCalled = true;
      return new Response('{}', { status: 204 });
    }
    return new Response('{}', { status: 404 });
  }) as typeof fetch;

  const fp1 = await handleAuthRequest(
    makeReq({ query: { action: 'forgot-password' }, body: { email: 'bob@example.com' } }),
    { config: MOCK_CFG, rateLimit: store, fetchFn: mockFetch },
  );
  assert.equal(fp1.status, 200);

  const fp2 = await handleAuthRequest(
    makeReq({ query: { action: 'forgot-password' }, body: { email: 'bob@example.com' } }),
    { config: MOCK_CFG, rateLimit: store, fetchFn: mockFetch },
  );
  assert.equal(fp2.status, 429);

  const rp = await handleAuthRequest(
    makeReq({ query: { action: 'reset-password' }, body: { tokenHash: 'valid_hash_once', newPassword: 'NewPassword9!' } }),
    { config: MOCK_CFG, rateLimit: store, fetchFn: mockFetch },
  );
  assert.equal(rp.status, 200);
  assert.equal(globalLogoutCalled, true);
});

test('Entitlements: Free vs Pro subscription states evaluated strictly server-side', () => {
  const future = new Date(Date.now() + 86400_000 * 10).toISOString();
  const past = new Date(Date.now() - 86400_000).toISOString();

  assert.equal(evaluateSubscriptionRow(null).plan, 'free');
  assert.equal(evaluateSubscriptionRow({ user_id: 'u1', plan: 'pro', billing_cycle: 'monthly', status: 'pending' }).plan, 'free');
  assert.equal(evaluateSubscriptionRow({ user_id: 'u1', plan: 'pro', billing_cycle: 'monthly', status: 'past_due', current_period_end: future }).plan, 'free');
  assert.equal(evaluateSubscriptionRow({ user_id: 'u1', plan: 'pro', billing_cycle: 'monthly', status: 'refunded', current_period_end: future }).plan, 'free');
  assert.equal(evaluateSubscriptionRow({ user_id: 'u1', plan: 'pro', billing_cycle: 'monthly', status: 'expired', current_period_end: future }).plan, 'free');
  assert.equal(evaluateSubscriptionRow({ user_id: 'u1', plan: 'pro', billing_cycle: 'monthly', status: 'cancelled', current_period_end: past }).plan, 'free');

  // Active Pro without a verified, unexpired paid period is not trusted.
  assert.equal(evaluateSubscriptionRow({ user_id: 'u1', plan: 'pro', billing_cycle: 'monthly', status: 'active' }).plan, 'free');
  assert.equal(evaluateSubscriptionRow({ user_id: 'u1', plan: 'pro', billing_cycle: 'monthly', status: 'active', current_period_end: past }).plan, 'free');

  const cancelledActive = evaluateSubscriptionRow({
    user_id: 'u1',
    plan: 'pro',
    billing_cycle: 'annual',
    status: 'cancelled',
    current_period_end: future,
  });
  assert.equal(cancelledActive.plan, 'pro');
  assert.equal(cancelledActive.cancelAtPeriodEnd, true);

  const activePro = evaluateSubscriptionRow({
    user_id: 'u1',
    plan: 'pro',
    billing_cycle: 'monthly',
    status: 'active',
    current_period_end: future,
  });
  assert.equal(activePro.plan, 'pro');
  assert.equal(activePro.limits.aiCoachDailyLimit, 50);
});

test('Server-enforced Pro gating, account isolation, and admin-only metrics', async () => {
  const store = new MemoryRateLimitStore();
  const future = new Date(Date.now() + 86400_000 * 10).toISOString();
  const queriedUrls: string[] = [];

  const mockFetch = (async (url: string | URL | Request, init?: RequestInit) => {
    const u = String(url);
    queriedUrls.push(u);
    const authHdr = (init?.headers as Record<string, string> | undefined)?.['Authorization'] || '';

    if (u.endsWith('/auth/v1/user')) {
      if (authHdr.includes('jwt_alice_free')) {
        return new Response(JSON.stringify({ id: 'usr_alice', email: 'alice@example.com', email_confirmed_at: '2026-12-01T00:00:00Z' }), { status: 200 });
      }
      if (authHdr.includes('jwt_bob_pro')) {
        return new Response(JSON.stringify({ id: 'usr_bob', email: 'bob@example.com', email_confirmed_at: '2026-12-01T00:00:00Z' }), { status: 200 });
      }
      return new Response('{}', { status: 401 });
    }
    if (u.includes('/rest/v1/subscriptions')) {
      if (u.includes('usr_bob')) {
        return new Response(JSON.stringify([{ user_id: 'usr_bob', plan: 'pro', status: 'active', billing_cycle: 'annual', current_period_end: future }]), { status: 200 });
      }
      return new Response(JSON.stringify([]), { status: 200 });
    }
    if (u.includes('/rest/v1/profiles') && u.includes('select=role')) {
      return new Response(JSON.stringify([{ role: 'user' }]), { status: 200 });
    }
    if (u.includes('/rest/v1/profiles')) {
      return new Response(JSON.stringify([{ id: 'usr_bob', daily_calorie_goal: 2200, dietary_preference: 'vegetarian', allergies: ['peanuts'] }]), { status: 200 });
    }
    if (u.includes('/rest/v1/meals') || u.includes('/rest/v1/daily_logs')) {
      return new Response(JSON.stringify([]), { status: 200 });
    }
    return new Response('[]', { status: 200 });
  }) as typeof fetch;

  // Unauthenticated request rejected
  const anon = await handleDataRequest(
    makeReq({ method: 'GET', url: '/api/data?resource=bootstrap', query: { resource: 'bootstrap' } }),
    { config: MOCK_CFG, rateLimit: store, fetchFn: mockFetch },
  );
  assert.equal(anon.status, 401);

  // Free user (Alice) blocked from Pro meal-plan & saved-foods & admin metrics
  const alicePlan = await handleDataRequest(
    makeReq({
      method: 'GET',
      url: '/api/data?resource=meal-plan',
      query: { resource: 'meal-plan' },
      headers: { host: 'localhost:5173', cookie: 'syl_at=jwt_alice_free' },
    }),
    { config: MOCK_CFG, rateLimit: store, fetchFn: mockFetch },
  );
  assert.equal(alicePlan.status, 403);
  assert.equal((alicePlan.body as { code?: string }).code, 'PRO_REQUIRED');

  const aliceAdmin = await handleDataRequest(
    makeReq({
      method: 'GET',
      url: '/api/data?resource=admin-metrics',
      query: { resource: 'admin-metrics' },
      headers: { host: 'localhost:5173', cookie: 'syl_at=jwt_alice_free' },
    }),
    { config: MOCK_CFG, rateLimit: store, fetchFn: mockFetch },
  );
  assert.equal(aliceAdmin.status, 403);

  // Pro user (Bob) gets meal plan scoped only to Bob's user_id & dietary/allergy exclusions
  const bobPlan = await handleDataRequest(
    makeReq({
      method: 'GET',
      url: '/api/data?resource=meal-plan',
      query: { resource: 'meal-plan' },
      headers: { host: 'localhost:5173', cookie: 'syl_at=jwt_bob_pro' },
    }),
    { config: MOCK_CFG, rateLimit: store, fetchFn: mockFetch },
  );
  assert.equal(bobPlan.status, 200);
  assert.equal((bobPlan.body as { dietaryPreference?: string }).dietaryPreference, 'vegetarian');
  assert.ok(queriedUrls.some((u) => u.includes('usr_bob')));
});

test('Billing: checkout disabled without approval, webhook verifies HMAC-SHA256 and idempotency', async () => {
  const store = new MemoryRateLimitStore();
  const seenEvents = new Set<string>();
  const subUpdates: unknown[] = [];

  const mockFetch = (async (url: string | URL | Request, init?: RequestInit) => {
    const u = String(url);
    if (u.endsWith('/auth/v1/user')) {
      return new Response(JSON.stringify({ id: 'usr_alice', email: 'alice@example.com' }), { status: 200 });
    }
    if (u.includes('/rest/v1/payment_events') && (!init?.method || init.method === 'GET')) {
      const id = decodeURIComponent(u.split('provider_event_id=eq.')[1].split('&')[0]);
      return new Response(JSON.stringify(seenEvents.has(id) ? [{ id: 'ev_1' }] : []), { status: 200 });
    }
    if (u.includes('/rest/v1/payment_events') && init?.method === 'POST') {
      const b = JSON.parse(String(init.body)) as { provider_event_id: string };
      seenEvents.add(b.provider_event_id);
      return new Response('{}', { status: 201 });
    }
    if (u.includes('/rest/v1/subscriptions')) {
      subUpdates.push(JSON.parse(String(init?.body || '{}')));
      return new Response('{}', { status: 200 });
    }
    return new Response('{}', { status: 200 });
  }) as typeof fetch;

  // Checkout disabled by default -> 503 PAYMENTS_NOT_ACTIVATED
  const chk = await handleBillingRequest(
    makeReq({
      method: 'POST',
      url: '/api/billing?action=create-checkout',
      query: { action: 'create-checkout' },
      headers: { host: 'localhost:5173', origin: 'http://localhost:5173', cookie: 'syl_at=jwt_alice' },
      body: { billingCycle: 'monthly' },
    }),
    { config: MOCK_CFG, rateLimit: store, fetchFn: mockFetch },
  );
  assert.equal(chk.status, 503);
  assert.equal((chk.body as { code?: string }).code, 'PAYMENTS_NOT_ACTIVATED');

  // Webhook with invalid signature rejected -> 401
  const payloadObj = {
    event: 'subscription.activated',
    payload: { subscription: { entity: { id: 'sub_123', notes: { user_id: 'usr_alice', billing_cycle: 'annual' } } } },
  };
  const rawBody = JSON.stringify(payloadObj);
  const badWh = await handleBillingRequest(
    makeReq({
      method: 'POST',
      url: '/api/billing?action=webhook',
      query: { action: 'webhook' },
      headers: { 'x-razorpay-signature': 'deadbeef', 'x-razorpay-event-id': 'evt_1' },
      body: payloadObj,
    }),
    { config: MOCK_CFG, rateLimit: store, fetchFn: mockFetch, rawBody, webhookSecret: 'whsec_test_123' },
  );
  assert.equal(badWh.status, 401);

  // Valid HMAC signature activates Pro & ignores duplicate replay
  const validSig = createHmac('sha256', 'whsec_test_123').update(rawBody).digest('hex');
  assert.equal(verifyRazorpaySignature(rawBody, validSig, 'whsec_test_123'), true);

  const okWh = await handleBillingRequest(
    makeReq({
      method: 'POST',
      url: '/api/billing?action=webhook',
      query: { action: 'webhook' },
      headers: { 'x-razorpay-signature': validSig, 'x-razorpay-event-id': 'evt_1' },
      body: payloadObj,
    }),
    { config: MOCK_CFG, rateLimit: store, fetchFn: mockFetch, rawBody, webhookSecret: 'whsec_test_123' },
  );
  assert.equal(okWh.status, 200);
  assert.equal(subUpdates.length, 1);

  const dupWh = await handleBillingRequest(
    makeReq({
      method: 'POST',
      url: '/api/billing?action=webhook',
      query: { action: 'webhook' },
      headers: { 'x-razorpay-signature': validSig, 'x-razorpay-event-id': 'evt_1' },
      body: payloadObj,
    }),
    { config: MOCK_CFG, rateLimit: store, fetchFn: mockFetch, rawBody, webhookSecret: 'whsec_test_123' },
  );
  assert.equal(dupWh.status, 200);
  assert.equal((dupWh.body as { duplicate?: boolean }).duplicate, true);
  assert.equal(subUpdates.length, 1); // idempotent!
});

test('Coach & Food proxies: quota limits, graceful disablement, and DEMO_KEY rejection', async () => {
  const store = new MemoryRateLimitStore();

  // Demo/unauth IP limited to 3/day on coach
  for (let i = 0; i < 3; i++) {
    const ok = await handleCoachRequest(
      makeReq({ url: '/api/coach', body: { messages: [{ role: 'user', content: 'Review my day' }] } }),
      { rateLimit: store, groqApiKey: '', config: null },
    );
    assert.equal(ok.status, 200);
    assert.equal((ok.body as { mode?: string }).mode, 'local');
  }
  const blocked = await handleCoachRequest(
    makeReq({ url: '/api/coach', body: { messages: [{ role: 'user', content: 'Another' }] } }),
    { rateLimit: store, groqApiKey: '', config: null },
  );
  assert.equal(blocked.status, 429);

  const foodDemoBlocked = await handleFoodRequest(
    makeReq({ method: 'GET', url: '/api/food?action=search&q=oats', query: { action: 'search', q: 'oats' } }),
    { rateLimit: store, usdaApiKey: 'DEMO_KEY' },
  );
  assert.equal(foodDemoBlocked.status, 200);
  assert.equal((foodDemoBlocked.body as { usdaEnabled?: boolean }).usdaEnabled, false);
});

test('Storage hardening: prototype pollution resistance, corrupted data recovery, scoped reset, and retired demo cleanup', async () => {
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
  localStorage.setItem('unrelated_theme_pref', 'dark');
  localStorage.setItem('syl_meals_v2', '[{"id":"m1","user_id":"u1","name":"Oats","logged_at":"invalid-date"},{"__proto__":{"polluted":true}}]');
  assert.equal(storage.getMeals('u1').length, 0);
  assert.equal(({} as Record<string, unknown>).polluted, undefined);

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
  assert.match(storage.getMeals('u1')[0].id, /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i);

  storage.clearUserLocalData('u1');
  assert.equal(storage.getMeals('u1').length, 0);
  assert.equal(localStorage.getItem('unrelated_theme_pref'), 'dark');

  // Retired demo sandbox keys and records are scrubbed by startup cleanup.
  localStorage.setItem('syl_demo_session_v1', JSON.stringify({ active: true, userId: 'usr_demo_alex' }));
  localStorage.setItem(
    'syl_profiles_v2',
    JSON.stringify({
      usr_demo_alex: { id: 'usr_demo_alex', email: 'demo@local', track_type: 'gym', goal: 'maintain' },
      u1: { id: 'u1', email: 'u1@example.com', track_type: 'gym', goal: 'maintain' },
    }),
  );
  localStorage.setItem('syl_sync_outbox_v1_usr_demo_alex', '[]');
  storage.purgeLegacyUnsafeStorage();
  assert.equal(localStorage.getItem('syl_demo_session_v1'), null);
  assert.equal(localStorage.getItem('syl_sync_outbox_v1_usr_demo_alex'), null);
  const profilesAfter = JSON.parse(localStorage.getItem('syl_profiles_v2') || '{}') as Record<string, unknown>;
  assert.equal('usr_demo_alex' in profilesAfter, false);
  assert.equal('u1' in profilesAfter, true);
});

test('HTTP: spoofed forwarding headers are ignored unless a trusted proxy is configured', () => {
  const envKeys = ['NETLIFY', 'TRUSTED_PROXY_IP_HEADER'] as const;
  const saved = Object.fromEntries(envKeys.map((k) => [k, process.env[k]]));
  for (const k of envKeys) delete process.env[k];
  try {
    assert.equal(
      extractClientIp(
        {
          'x-forwarded-for': '1.2.3.4',
          'x-real-ip': '5.6.7.8',
          'x-nf-client-connection-ip': '9.9.9.9',
        },
        '203.0.113.5',
      ),
      '203.0.113.5',
    );
    assert.equal(extractClientIp({ 'x-forwarded-for': 'not-an-ip' }, '2001:db8::1'), '2001:db8::1');
    // Platform-verified IP (Netlify context.ip) wins over any forwarding header.
    assert.equal(
      extractClientIp(
        { 'x-forwarded-for': '1.2.3.4', 'x-nf-client-connection-ip': '9.9.9.9' },
        '127.0.0.1',
        '198.51.100.23',
      ),
      '198.51.100.23',
    );
    assert.equal(extractClientIp({ 'x-forwarded-for': '1.2.3.4' }, '127.0.0.1', 'not-an-ip'), '127.0.0.1');

    process.env.TRUSTED_PROXY_IP_HEADER = 'x-forwarded-for';
    assert.equal(extractClientIp({ 'x-forwarded-for': '1.2.3.4, 10.0.0.1' }, '10.0.0.1'), '1.2.3.4');
    assert.equal(extractClientIp({ 'x-forwarded-for': 'bad' }, '10.0.0.1'), '10.0.0.1');
    delete process.env.TRUSTED_PROXY_IP_HEADER;

    process.env.NETLIFY = 'true';
    assert.equal(
      extractClientIp({ 'x-nf-client-connection-ip': '198.51.100.8', 'x-forwarded-for': '1.2.3.4' }),
      '198.51.100.8',
    );
  } finally {
    for (const k of envKeys) {
      if (saved[k] === undefined) delete process.env[k];
      else process.env[k] = saved[k];
    }
  }
});

test('Rate limit: production requires RATE_LIMIT_PEPPER and hashes identifiers deterministically', () => {
  const prevEnv = process.env.NODE_ENV;
  const prevPepper = process.env.RATE_LIMIT_PEPPER;
  delete process.env.RATE_LIMIT_PEPPER;
  process.env.NODE_ENV = 'production';
  try {
    assert.throws(() => hashIdentifier('alice@example.com'), /RATE_LIMIT_PEPPER/);
    process.env.RATE_LIMIT_PEPPER = 'unit-test-pepper';
    const first = hashIdentifier('Alice@Example.com');
    assert.equal(first, hashIdentifier('alice@example.com'));
    assert.equal(first.length, 24);
  } finally {
    if (prevEnv === undefined) delete process.env.NODE_ENV;
    else process.env.NODE_ENV = prevEnv;
    if (prevPepper === undefined) delete process.env.RATE_LIMIT_PEPPER;
    else process.env.RATE_LIMIT_PEPPER = prevPepper;
  }
});

test('Billing: webhook fallback IDs are content hashes and concurrent duplicates are atomic', async () => {
  const payload = {
    event: 'payment.captured',
    payload: {
      payment: { entity: { amount: 99900, notes: { user_id: 'usr_alice', billing_cycle: 'annual' } } },
    },
  };
  const rawBody = JSON.stringify(payload);
  const signature = createHmac('sha256', 'whsec_hash').update(rawBody).digest('hex');

  const seenIds: string[] = [];
  const mockFetch = (async (url: string | URL | Request, init?: RequestInit) => {
    const u = String(url);
    if (u.includes('/rest/v1/payment_events') && (!init?.method || init.method === 'GET')) {
      return new Response(JSON.stringify(seenIds.length ? [{ id: 'ev_1' }] : []), { status: 200 });
    }
    if (u.includes('/rest/v1/payment_events') && init?.method === 'POST') {
      const b = JSON.parse(String(init.body)) as { provider_event_id: string };
      seenIds.push(b.provider_event_id);
      return new Response('{}', { status: 201 });
    }
    return new Response('{}', { status: 200 });
  }) as typeof fetch;

  const callWebhook = () =>
    handleBillingRequest(
      makeReq({
        url: '/api/billing?action=webhook',
        query: { action: 'webhook' },
        headers: { 'x-razorpay-signature': signature },
        body: payload,
      }),
      { config: MOCK_CFG, rateLimit: new MemoryRateLimitStore(), fetchFn: mockFetch, rawBody, webhookSecret: 'whsec_hash' },
    );

  const first = await callWebhook();
  assert.equal(first.status, 200);
  assert.equal(seenIds.length, 1);
  assert.match(seenIds[0], /^payment\.captured:[0-9a-f]{48}$/);
  assert.ok(!seenIds[0].includes('[object'));

  const replay = await callWebhook();
  assert.equal(replay.status, 200);
  assert.equal((replay.body as { duplicate?: boolean }).duplicate, true);
  assert.equal(seenIds.length, 1);

  // Race: idempotency pre-check misses the concurrent insert, UNIQUE returns 409.
  let subCalls = 0;
  const raceFetch = (async (url: string | URL | Request, init?: RequestInit) => {
    const u = String(url);
    if (u.includes('/rest/v1/payment_events') && (!init?.method || init.method === 'GET')) {
      return new Response('[]', { status: 200 });
    }
    if (u.includes('/rest/v1/payment_events') && init?.method === 'POST') {
      return new Response(JSON.stringify({ code: '23505', message: 'duplicate key value' }), { status: 409 });
    }
    if (u.includes('/rest/v1/subscriptions')) {
      subCalls++;
      return new Response('{}', { status: 200 });
    }
    return new Response('{}', { status: 200 });
  }) as typeof fetch;
  const raced = await handleBillingRequest(
    makeReq({
      url: '/api/billing?action=webhook',
      query: { action: 'webhook' },
      headers: { 'x-razorpay-signature': signature },
      body: payload,
    }),
    { config: MOCK_CFG, rateLimit: new MemoryRateLimitStore(), fetchFn: raceFetch, rawBody, webhookSecret: 'whsec_hash' },
  );
  assert.equal(raced.status, 200);
  assert.equal((raced.body as { duplicate?: boolean }).duplicate, true);
  assert.equal(subCalls, 0);
});

test('Billing: pricing requires complete fulfilment config; cancellation works while sales are paused', async () => {
  const envKeys = [
    'PAYMENTS_ENABLED',
    'RAZORPAY_KEY_ID',
    'RAZORPAY_KEY_SECRET',
    'RAZORPAY_WEBHOOK_SECRET',
    'RAZORPAY_MONTHLY_PLAN_ID',
    'RAZORPAY_ANNUAL_PLAN_ID',
    'SUPABASE_SERVICE_ROLE_KEY',
  ] as const;
  const saved = Object.fromEntries(envKeys.map((k) => [k, process.env[k]]));
  try {
    for (const k of envKeys) delete process.env[k];
    process.env.PAYMENTS_ENABLED = 'true';
    process.env.RAZORPAY_KEY_ID = 'rzp_test_key';
    process.env.RAZORPAY_KEY_SECRET = 'rzp_test_secret';
    process.env.RAZORPAY_MONTHLY_PLAN_ID = 'plan_monthly';
    process.env.SUPABASE_SERVICE_ROLE_KEY = 'service_role_test';
    // Missing webhook secret -> payments stay disabled.
    assert.equal(getPricingConfig().paymentsEnabled, false);
    process.env.RAZORPAY_WEBHOOK_SECRET = 'whsec_test';
    assert.equal(getPricingConfig().paymentsEnabled, true);
    delete process.env.RAZORPAY_WEBHOOK_SECRET;
    assert.equal(getPricingConfig().paymentsEnabled, false);

    const future = new Date(Date.now() + 86400_000 * 10).toISOString();
    let providerCancelUrl = '';
    let patched = false;
    const mockFetch = (async (url: string | URL | Request, init?: RequestInit) => {
      const u = String(url);
      if (u.endsWith('/auth/v1/user')) {
        return new Response(JSON.stringify({ id: 'usr_bob', email: 'bob@example.com' }), { status: 200 });
      }
      if (u.includes('/rest/v1/subscriptions') && (!init?.method || init.method === 'GET')) {
        return new Response(
          JSON.stringify([
            {
              user_id: 'usr_bob',
              plan: 'pro',
              billing_cycle: 'monthly',
              status: 'active',
              provider_subscription_id: 'sub_abc',
              current_period_end: future,
            },
          ]),
          { status: 200 },
        );
      }
      if (u.includes('api.razorpay.com/v1/subscriptions/sub_abc/cancel')) {
        providerCancelUrl = u;
        return new Response('{}', { status: 200 });
      }
      if (u.includes('/rest/v1/subscriptions') && init?.method === 'PATCH') {
        patched = true;
        return new Response('{}', { status: 200 });
      }
      return new Response('{}', { status: 200 });
    }) as typeof fetch;

    const cancel = await handleBillingRequest(
      makeReq({
        url: '/api/billing?action=cancel',
        query: { action: 'cancel' },
        headers: { host: 'localhost:5173', origin: 'http://localhost:5173', cookie: 'syl_at=jwt_bob' },
      }),
      { config: MOCK_CFG, rateLimit: new MemoryRateLimitStore(), fetchFn: mockFetch, webhookSecret: undefined },
    );
    assert.equal(cancel.status, 200);
    assert.ok(providerCancelUrl.includes('/subscriptions/sub_abc/cancel'));
    assert.equal(patched, true);
  } finally {
    for (const k of envKeys) {
      if (saved[k] === undefined) delete process.env[k];
      else process.env[k] = saved[k];
    }
  }
});

test('Data: analytics metadata is allowlisted, quota limits are enforced, and meal IDs are owner-scoped', async () => {
  const future = new Date(Date.now() + 86400_000 * 10).toISOString();
  const user = { id: 'usr_bob', email: 'bob@example.com', email_confirmed_at: '2026-12-01T00:00:00Z' };

  // 1) Analytics metadata sanitization
  const analyticsPosts: unknown[] = [];
  const analyticsFetch = (async (url: string | URL | Request, init?: RequestInit) => {
    if (String(url).includes('/rest/v1/analytics_events') && init?.method === 'POST') {
      analyticsPosts.push(JSON.parse(String(init.body)));
      return new Response('{}', { status: 201 });
    }
    return new Response('[]', { status: 200 });
  }) as typeof fetch;
  const analytics = await handleDataRequest(
    makeReq({
      url: '/api/data?resource=analytics',
      query: { resource: 'analytics' },
      body: {
        eventName: 'onboarding_completed',
        metadata: {
          trackType: 'gym',
          goal: 'lose',
          cycle: 'monthly',
          email: 'alice@example.com',
          source: 'bad value <script>',
          junk: { nested: true },
        },
      },
    }),
    { config: MOCK_CFG, rateLimit: new MemoryRateLimitStore(), fetchFn: analyticsFetch },
  );
  assert.equal(analytics.status, 202);
  assert.equal(analyticsPosts.length, 1);
  assert.deepEqual((analyticsPosts[0] as { metadata: unknown }).metadata, {
    trackType: 'gym',
    goal: 'lose',
    cycle: 'monthly',
  });

  // 2) Saved foods Pro limit (250) enforced server-side
  const fullFetch = (async (url: string | URL | Request, init?: RequestInit) => {
    const u = String(url);
    if (u.endsWith('/auth/v1/user')) return new Response(JSON.stringify(user), { status: 200 });
    if (u.includes('/rest/v1/subscriptions')) {
      return new Response(
        JSON.stringify([
          { user_id: 'usr_bob', plan: 'pro', billing_cycle: 'annual', status: 'active', current_period_end: future },
        ]),
        { status: 200 },
      );
    }
    if (u.includes('/rest/v1/saved_foods') && (!init?.method || init.method === 'GET')) {
      return new Response(
        JSON.stringify(Array.from({ length: 250 }, (_, i) => ({ id: `00000000-0000-4000-8000-${String(i).padStart(12, '0')}` }))),
        { status: 200 },
      );
    }
    return new Response('[]', { status: 200 });
  }) as typeof fetch;
  const limitRes = await handleDataRequest(
    makeReq({
      url: '/api/data?resource=saved-foods',
      query: { resource: 'saved-foods' },
      body: { name: 'Dal', calories: 200 },
      headers: { host: 'localhost:5173', origin: 'http://localhost:5173', cookie: 'syl_at=jwt_bob' },
    }),
    { config: MOCK_CFG, rateLimit: new MemoryRateLimitStore(), fetchFn: fullFetch },
  );
  assert.equal(limitRes.status, 403);
  assert.equal((limitRes.body as { code?: string }).code, 'SAVED_FOODS_LIMIT');

  // 3) Meal POST uses validated client UUID and forces authenticated owner
  let mealUrl = '';
  let mealBody: Record<string, unknown> = {};
  let mealPrefer = '';
  const mealFetch = (async (url: string | URL | Request, init?: RequestInit) => {
    const u = String(url);
    if (u.endsWith('/auth/v1/user')) return new Response(JSON.stringify(user), { status: 200 });
    if (u.includes('/rest/v1/subscriptions')) {
      return new Response(
        JSON.stringify([
          { user_id: 'usr_bob', plan: 'pro', billing_cycle: 'annual', status: 'active', current_period_end: future },
        ]),
        { status: 200 },
      );
    }
    if (u.includes('/rest/v1/meals') && init?.method === 'POST') {
      mealUrl = u;
      mealBody = JSON.parse(String(init.body)) as Record<string, unknown>;
      mealPrefer = (init.headers as Record<string, string>).Prefer || '';
      return new Response(JSON.stringify([mealBody]), { status: 201 });
    }
    return new Response('[]', { status: 200 });
  }) as typeof fetch;
  const clientId = '11111111-1111-4111-8111-111111111111';
  const mealRes = await handleDataRequest(
    makeReq({
      url: '/api/data?resource=meal',
      query: { resource: 'meal' },
      body: { id: clientId, user_id: 'usr_someone_else', name: 'Oats', calories: 300, logged_at: new Date().toISOString() },
      headers: { host: 'localhost:5173', origin: 'http://localhost:5173', cookie: 'syl_at=jwt_bob' },
    }),
    { config: MOCK_CFG, rateLimit: new MemoryRateLimitStore(), fetchFn: mealFetch },
  );
  assert.equal(mealRes.status, 201);
  assert.ok(mealUrl.includes('/rest/v1/meals?on_conflict=id'));
  assert.equal(mealBody.id, clientId);
  assert.equal(mealBody.user_id, 'usr_bob');
  assert.match(mealPrefer, /resolution=merge-duplicates/);
});

test('Data: delete-account refuses partial deletion without service role and cascades when configured', async () => {
  const user = { id: 'usr_alice', email: 'alice@example.com', email_confirmed_at: '2026-12-01T00:00:00Z' };
  let authDeletes = 0;
  let rowDeletes = 0;
  const mockFetch = (async (url: string | URL | Request, init?: RequestInit) => {
    const u = String(url);
    if (u.endsWith('/auth/v1/user')) return new Response(JSON.stringify(user), { status: 200 });
    if (u.includes('/auth/v1/admin/users/') && init?.method === 'DELETE') {
      authDeletes++;
      return new Response(null, { status: 204 });
    }
    if (u.includes('/rest/v1/subscriptions')) return new Response('[]', { status: 200 });
    if (init?.method === 'DELETE') {
      rowDeletes++;
      return new Response(null, { status: 204 });
    }
    return new Response('[]', { status: 200 });
  }) as typeof fetch;

  const makeDeleteReq = () =>
    makeReq({
      url: '/api/data?resource=delete-account',
      query: { resource: 'delete-account' },
      body: { confirmText: 'DELETE MY ACCOUNT' },
      headers: { host: 'localhost:5173', origin: 'http://localhost:5173', cookie: 'syl_at=jwt_alice' },
    });

  const noServiceRole: SupabaseConfig = { url: MOCK_CFG.url, anonKey: MOCK_CFG.anonKey };
  const refused = await handleDataRequest(makeDeleteReq(), {
    config: noServiceRole,
    rateLimit: new MemoryRateLimitStore(),
    fetchFn: mockFetch,
  });
  assert.equal(refused.status, 503);
  assert.equal((refused.body as { code?: string }).code, 'ACCOUNT_DELETION_UNAVAILABLE');
  assert.equal(authDeletes, 0);
  assert.equal(rowDeletes, 0);

  const ok = await handleDataRequest(makeDeleteReq(), {
    config: MOCK_CFG,
    rateLimit: new MemoryRateLimitStore(),
    fetchFn: mockFetch,
  });
  assert.equal(ok.status, 200);
  assert.equal((ok.body as { authDeleted?: boolean }).authDeleted, true);
  assert.equal(authDeletes, 1);
});

test('Auth: registration provider errors are normalized without account enumeration', async () => {
  const existingFetch = (async (url: string | URL | Request) => {
    if (String(url).endsWith('/auth/v1/signup')) {
      return new Response(JSON.stringify({ msg: 'User already registered', error_code: 'user_already_exists' }), {
        status: 422,
      });
    }
    return new Response('{}', { status: 200 });
  }) as typeof fetch;
  const existing = await handleAuthRequest(
    makeReq({
      url: '/api/auth?action=register',
      query: { action: 'register' },
      body: { email: 'existing@example.com', password: 'Password123!' },
    }),
    { config: MOCK_CFG, rateLimit: new MemoryRateLimitStore(), fetchFn: existingFetch },
  );
  assert.equal(existing.status, 201);
  assert.equal((existing.body as { verificationRequired?: boolean }).verificationRequired, true);
  assert.ok(!/already/i.test((existing.body as { message?: string }).message || ''));

  const badFetch = (async (url: string | URL | Request) => {
    if (String(url).endsWith('/auth/v1/signup')) {
      return new Response(JSON.stringify({ msg: 'Signups not allowed for this instance' }), { status: 422 });
    }
    return new Response('{}', { status: 200 });
  }) as typeof fetch;
  const bad = await handleAuthRequest(
    makeReq({
      url: '/api/auth?action=register',
      query: { action: 'register' },
      body: { email: 'new@example.com', password: 'Password123!' },
    }),
    { config: MOCK_CFG, rateLimit: new MemoryRateLimitStore(), fetchFn: badFetch },
  );
  assert.equal(bad.status, 400);
  assert.ok(!/signups not allowed/i.test((bad.body as { error?: string }).error || ''));
});
