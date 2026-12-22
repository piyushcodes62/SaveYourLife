import { createHash, createHmac, timingSafeEqual } from 'node:crypto';
import {
  isSameOriginRequest,
  jsonResponse,
  parseCookies,
  type NormalizedRequest,
  type NormalizedResponse,
} from './http.ts';
import { getRateLimitStore, type RateLimitStore } from './rateLimit.ts';
import {
  callSupabaseAuth,
  callSupabaseRest,
  getSupabaseConfig,
  type FetchLike,
  type SupabaseConfig,
  type SupabaseUser,
} from './supabaseServer.ts';
import {
  getPricingConfig,
  resolveUserEntitlements,
  type BillingCycle,
  type SubscriptionRow,
} from './entitlements.ts';
import { isRateLimitUnavailableError, rateLimitUnavailableResponse } from './errors.ts';

export interface BillingDeps {
  config?: SupabaseConfig | null;
  rateLimit?: RateLimitStore;
  fetchFn?: FetchLike;
  rawBody?: string;
  webhookSecret?: string;
}

export function verifyRazorpaySignature(rawBody: string, signatureHex: string, secret: string): boolean {
  if (!rawBody || !signatureHex || !secret) return false;
  const expected = createHmac('sha256', secret).update(rawBody).digest('hex');
  const a = Buffer.from(expected, 'utf8');
  const b = Buffer.from(signatureHex.trim(), 'utf8');
  if (a.length !== b.length) return false;
  return timingSafeEqual(a, b);
}

async function fetchWithTimeout(
  fetchFn: FetchLike,
  url: string,
  init: RequestInit,
  ms = 10000,
): Promise<Response> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), ms);
  try {
    return await fetchFn(url, { ...init, signal: controller.signal });
  } finally {
    clearTimeout(timer);
  }
}

export async function handleBillingRequest(
  req: NormalizedRequest,
  deps: BillingDeps = {},
): Promise<NormalizedResponse> {
  try {
    return await handleBillingRequestInner(req, deps);
  } catch (err) {
    if (isRateLimitUnavailableError(err)) return rateLimitUnavailableResponse();
    throw err;
  }
}

async function handleBillingRequestInner(
  req: NormalizedRequest,
  deps: BillingDeps = {},
): Promise<NormalizedResponse> {
  const action = (req.query.action || 'config').trim().toLowerCase();
  const config = deps.config !== undefined ? deps.config : getSupabaseConfig();
  const store = deps.rateLimit ?? getRateLimitStore();
  const fetchFn = deps.fetchFn ?? fetch;
  const pricing = getPricingConfig();

  // ---- Public pricing configuration ----
  if (req.method === 'GET' && action === 'config') {
    return jsonResponse(200, pricing);
  }

  // ---- Server-to-Server Razorpay Webhook (HMAC-SHA256 verified, idempotent) ----
  if (req.method === 'POST' && action === 'webhook') {
    const secret = (deps.webhookSecret ?? process.env.RAZORPAY_WEBHOOK_SECRET ?? '').trim();
    const signature = req.headers['x-razorpay-signature'] || '';
    const rawBody = deps.rawBody ?? JSON.stringify(req.body ?? {});

    if (!secret) {
      return jsonResponse(503, { error: 'Payment webhook secret is not configured.' });
    }
    if (!verifyRazorpaySignature(rawBody, signature, secret)) {
      return jsonResponse(401, { error: 'Invalid webhook signature.' });
    }
    if (!config?.serviceRoleKey) {
      return jsonResponse(503, { error: 'Database service role key is required to process webhooks.' });
    }

    const payload = (req.body && typeof req.body === 'object' ? req.body : {}) as Record<string, unknown>;
    const eventType = typeof payload.event === 'string' ? payload.event : 'unknown';
    // Provider event IDs are authoritative; without one, derive a stable
    // content hash so distinct events never collapse to "[object Object]".
    const headerEventId = (req.headers['x-razorpay-event-id'] || '').trim();
    const bodyHash = createHash('sha256').update(rawBody).digest('hex').slice(0, 48);
    const eventId = headerEventId || `${eventType}:${bodyHash}`;

    // Idempotency check
    const existing = await callSupabaseRest<{ id: string }[]>(
      config,
      `/payment_events?provider_event_id=eq.${encodeURIComponent(eventId)}&select=id`,
      { method: 'GET', useServiceRole: true },
      fetchFn,
    );
    if (existing.ok && Array.isArray(existing.data) && existing.data.length > 0) {
      return jsonResponse(200, { ok: true, duplicate: true });
    }

    const inner = (payload.payload && typeof payload.payload === 'object' ? payload.payload : {}) as Record<string, unknown>;
    const subEntity = ((inner.subscription as Record<string, unknown>)?.entity ?? {}) as Record<string, unknown>;
    const payEntity = ((inner.payment as Record<string, unknown>)?.entity ?? {}) as Record<string, unknown>;
    const notes = (subEntity.notes || payEntity.notes || {}) as Record<string, unknown>;
    const userId = typeof notes.user_id === 'string' ? notes.user_id : null;
    const cycle: BillingCycle = notes.billing_cycle === 'annual' ? 'annual' : 'monthly';
    const amountPaise = Number(payEntity.amount ?? 0);
    const amountInr = Number.isFinite(amountPaise) && amountPaise > 0 ? Math.round(amountPaise / 100) : 0;

    let nextPlan: 'free' | 'pro' = 'free';
    let nextStatus: SubscriptionRow['status'] = 'pending';
    let periodEnd: string | null = null;
    let cancelAtPeriodEnd = false;

    const providerPeriodEndMs =
      typeof subEntity.current_end === 'number' && Number.isFinite(subEntity.current_end)
        ? subEntity.current_end * 1000
        : NaN;
    const futureProviderPeriodEnd =
      Number.isFinite(providerPeriodEndMs) && providerPeriodEndMs > Date.now()
        ? new Date(providerPeriodEndMs).toISOString()
        : null;

    if (eventType === 'subscription.activated' || eventType === 'subscription.charged' || eventType === 'payment.captured') {
      nextPlan = 'pro';
      nextStatus = 'active';
      const days = cycle === 'annual' ? 365 : 30;
      periodEnd = futureProviderPeriodEnd ?? new Date(Date.now() + days * 86400_000).toISOString();
    } else if (eventType === 'subscription.pending' || eventType === 'payment.authorized') {
      nextPlan = 'free';
      nextStatus = 'pending';
    } else if (eventType === 'payment.failed') {
      nextPlan = 'free';
      nextStatus = 'past_due';
    } else if (eventType === 'subscription.cancelled') {
      nextPlan = 'pro';
      nextStatus = 'cancelled';
      cancelAtPeriodEnd = true;
      periodEnd = futureProviderPeriodEnd ?? new Date().toISOString();
    } else if (eventType === 'refund.created' || eventType === 'payment.refunded') {
      nextPlan = 'free';
      nextStatus = 'refunded';
    } else if (eventType === 'subscription.halted' || eventType === 'subscription.completed' || eventType === 'subscription.expired') {
      nextPlan = 'free';
      nextStatus = 'expired';
    }

    // Reserve the idempotency key first: the UNIQUE constraint resolves
    // concurrent duplicate deliveries atomically (409 / SQLSTATE 23505).
    const eventInsert = await callSupabaseRest(
      config,
      '/payment_events',
      {
        method: 'POST',
        useServiceRole: true,
        body: {
          provider: 'razorpay',
          provider_event_id: eventId,
          event_type: eventType,
          user_id: userId,
          status: nextStatus,
          amount_inr: amountInr,
          payload_summary: { eventType, cycle },
        },
      },
      fetchFn,
    );
    if (!eventInsert.ok) {
      if (eventInsert.status === 409 || eventInsert.errorCode === '23505') {
        return jsonResponse(200, { ok: true, duplicate: true });
      }
      return jsonResponse(503, { error: 'Could not persist payment event for idempotent processing.' });
    }

    if (userId) {
      const subUpdate = await callSupabaseRest(
        config,
        '/subscriptions?on_conflict=user_id',
        {
          method: 'POST',
          useServiceRole: true,
          prefer: 'resolution=merge-duplicates',
          body: {
            user_id: userId,
            plan: nextPlan,
            billing_cycle: cycle,
            status: nextStatus,
            provider: 'razorpay',
            provider_subscription_id: typeof subEntity.id === 'string' ? subEntity.id : null,
            price_inr: amountInr || (cycle === 'annual' ? pricing.annualPriceInr : pricing.monthlyPriceInr),
            current_period_start: new Date().toISOString(),
            current_period_end: periodEnd,
            cancel_at_period_end: cancelAtPeriodEnd,
            updated_at: new Date().toISOString(),
          },
        },
        fetchFn,
      );
      if (!subUpdate.ok) {
        // Release the idempotency reservation so the provider can retry.
        await callSupabaseRest(
          config,
          `/payment_events?provider_event_id=eq.${encodeURIComponent(eventId)}`,
          { method: 'DELETE', useServiceRole: true },
          fetchFn,
        );
        return jsonResponse(503, { error: 'Could not update subscription; please retry webhook delivery.' });
      }
    }

    return jsonResponse(200, { ok: true, processed: eventType });
  }

  // ---- All remaining billing actions require same-origin & authenticated user ----
  if (!isSameOriginRequest(req)) {
    return jsonResponse(403, { error: 'Cross-origin request rejected.' });
  }
  if (!config) {
    return jsonResponse(503, { error: 'Billing requires Supabase configuration.', code: 'AUTH_NOT_CONFIGURED' });
  }

  const cookies = parseCookies(req.headers['cookie']);
  const jwt = cookies['syl_at'];
  if (!jwt) return jsonResponse(401, { error: 'Sign in to manage subscriptions.' });

  const uRes = await callSupabaseAuth<SupabaseUser>(config, '/user', { method: 'GET', bearerToken: jwt }, fetchFn);
  if (uRes.unreachable || uRes.status >= 500) {
    return jsonResponse(
      503,
      { error: 'Authentication service is temporarily unavailable. Please try again shortly.', code: 'AUTH_UNREACHABLE' },
      { 'Retry-After': '5' },
    );
  }
  if (!uRes.ok || !uRes.data?.id) return jsonResponse(401, { error: 'Invalid or expired session.' });
  const user = uRes.data;

  // ---- Read current user subscription & server-enforced entitlements ----
  if (req.method === 'GET' && action === 'subscription') {
    const entitlements = await resolveUserEntitlements(config, user.id, jwt, fetchFn);
    return jsonResponse(200, { entitlements, pricing });
  }

  if (req.method !== 'POST') {
    return jsonResponse(405, { error: 'Method not allowed.' });
  }

  const rl = await store.incrementWindow(`billing:${user.id}`, 300, 10);
  if (!rl.allowed) {
    return jsonResponse(429, { error: 'Too many billing requests. Please wait.' }, { 'Retry-After': String(rl.retryAfterSeconds) });
  }

  // ---- Create Checkout Session (requires explicit owner approval + Razorpay env vars) ----
  if (action === 'create-checkout') {
    const body = (req.body && typeof req.body === 'object' ? req.body : {}) as Record<string, unknown>;
    const cycle: BillingCycle = body.billingCycle === 'annual' ? 'annual' : 'monthly';
    const priceInr = cycle === 'annual' ? pricing.annualPriceInr : pricing.monthlyPriceInr;

    if (!pricing.paymentsEnabled) {
      return jsonResponse(503, {
        error:
          'Live payments are disabled pending owner approval and Razorpay configuration. Pro status was NOT unlocked.',
        code: 'PAYMENTS_NOT_ACTIVATED',
        requestedCycle: cycle,
        priceInr,
      });
    }

    if (!config.serviceRoleKey) {
      return jsonResponse(503, {
        error: 'Billing is unavailable because server database writes are not configured. No payment was initiated.',
        code: 'BILLING_NOT_CONFIGURED',
      });
    }

    const rzpKey = (process.env.RAZORPAY_KEY_ID || '').trim();
    const rzpSecret = (process.env.RAZORPAY_KEY_SECRET || '').trim();
    const planId = (cycle === 'annual' ? process.env.RAZORPAY_ANNUAL_PLAN_ID : process.env.RAZORPAY_MONTHLY_PLAN_ID)?.trim();
    if (!planId) {
      return jsonResponse(503, { error: 'Razorpay plan ID is not configured for this billing cycle.' });
    }

    const authHeader = `Basic ${Buffer.from(`${rzpKey}:${rzpSecret}`).toString('base64')}`;
    let rzpRes: Response;
    try {
      rzpRes = await fetchWithTimeout(fetchFn, 'https://api.razorpay.com/v1/subscriptions', {
        method: 'POST',
        headers: { Authorization: authHeader, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          plan_id: planId,
          total_count: cycle === 'annual' ? 10 : 60,
          customer_notify: 1,
          notes: { user_id: user.id, billing_cycle: cycle },
        }),
      });
    } catch {
      return jsonResponse(504, { error: 'Payment provider timed out. No payment was initiated.' });
    }
    if (!rzpRes.ok) {
      return jsonResponse(502, { error: 'Could not initialize payment checkout with provider.' });
    }
    const subData = (await rzpRes.json()) as { id?: string; short_url?: string };

    if (!subData.id) {
      return jsonResponse(502, { error: 'Payment provider returned an incomplete checkout response.' });
    }

    const pendingWrite = await callSupabaseRest(
      config,
      '/subscriptions?on_conflict=user_id',
      {
        method: 'POST',
        useServiceRole: true,
        prefer: 'resolution=merge-duplicates',
        body: {
          user_id: user.id,
          plan: 'free',
          billing_cycle: cycle,
          status: 'pending',
          provider: 'razorpay',
          provider_subscription_id: subData.id,
          price_inr: priceInr,
          updated_at: new Date().toISOString(),
        },
      },
      fetchFn,
    );
    if (!pendingWrite.ok) {
      // The pending subscription could not be persisted, so do not hand the
      // browser a checkout URL that cannot be reconciled.
      return jsonResponse(
        503,
        {
          error:
            'Could not save your pending subscription, so checkout was not started. No payment was charged; please try again.',
          code: 'BILLING_SYNC_FAILED',
        },
        { 'Retry-After': '5' },
      );
    }

    return jsonResponse(200, {
      provider: 'razorpay',
      subscriptionId: subData.id,
      checkoutUrl: subData.short_url,
      keyId: rzpKey,
      amountInr: priceInr,
      billingCycle: cycle,
    });
  }

  // ---- Cancel Recurring Subscription ----
  if (action === 'cancel') {
    // Existing subscribers can always cancel auto-renew even while new
    // checkout sales are disabled (PAYMENTS_ENABLED=false).
    if (!config.serviceRoleKey) {
      return jsonResponse(503, { error: 'Subscription management requires server database write configuration.' });
    }
    const rzpKey = (process.env.RAZORPAY_KEY_ID || '').trim();
    const rzpSecret = (process.env.RAZORPAY_KEY_SECRET || '').trim();
    if (!rzpKey || !rzpSecret) {
      return jsonResponse(503, { error: 'Subscription management requires Razorpay provider credentials.' });
    }
    const subRes = await callSupabaseRest<SubscriptionRow[]>(
      config,
      `/subscriptions?user_id=eq.${encodeURIComponent(user.id)}&select=*`,
      { method: 'GET', userJwt: jwt },
      fetchFn,
    );
    if (!subRes.ok || !Array.isArray(subRes.data)) {
      return jsonResponse(
        503,
        { error: 'Could not load your subscription right now. Auto-renewal was not changed; please try again.', code: 'BILLING_UNAVAILABLE' },
        { 'Retry-After': '5' },
      );
    }
    const sub = subRes.data[0] ?? null;
    if (!sub || sub.plan !== 'pro' || !sub.provider_subscription_id) {
      return jsonResponse(400, { error: 'No active recurring Pro subscription found.' });
    }

    const authHeader = `Basic ${Buffer.from(`${rzpKey}:${rzpSecret}`).toString('base64')}`;
    let cancelRes: Response;
    try {
      cancelRes = await fetchWithTimeout(
        fetchFn,
        `https://api.razorpay.com/v1/subscriptions/${encodeURIComponent(sub.provider_subscription_id)}/cancel`,
        {
          method: 'POST',
          headers: { Authorization: authHeader, 'Content-Type': 'application/json' },
          body: JSON.stringify({ cancel_at_cycle_end: 1 }),
        },
      );
    } catch {
      return jsonResponse(504, { error: 'Payment provider timed out. Auto-renewal was not cancelled; please try again.' });
    }
    if (!cancelRes.ok) {
      return jsonResponse(502, { error: 'Could not cancel subscription with payment provider.' });
    }

    const cancelledAtProvider = await callSupabaseRest(
      config,
      `/subscriptions?user_id=eq.${encodeURIComponent(user.id)}`,
      {
        method: 'PATCH',
        useServiceRole: true,
        body: { status: 'cancelled', cancel_at_period_end: true, updated_at: new Date().toISOString() },
      },
      fetchFn,
    );
    if (!cancelledAtProvider.ok) {
      // The provider accepted the cancellation, but our record could not be
      // updated. Be explicit rather than reporting a clean success.
      return jsonResponse(
        503,
        {
          error:
            'Auto-renewal was cancelled with the payment provider, but your local subscription record could not be updated yet. It will be reconciled automatically; please contact support if it does not update.',
          code: 'BILLING_SYNC_PENDING',
          cancelledAtProvider: true,
        },
        { 'Retry-After': '5' },
      );
    }

    return jsonResponse(200, {
      ok: true,
      message: 'Auto-renewal cancelled. Your Pro features remain active until the end of your current billing period.',
    });
  }

  return jsonResponse(404, { error: 'Unknown billing action.' });
}
