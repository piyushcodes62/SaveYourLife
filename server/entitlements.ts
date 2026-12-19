// Server-side Freemium Plan Configuration & Entitlement Resolution.
// All entitlements are enforced server-side from verified subscription records.

import { callSupabaseRest, type FetchLike, type SupabaseConfig } from './supabaseServer.ts';

export type PlanTier = 'free' | 'pro';
export type BillingCycle = 'monthly' | 'annual';
export type SubscriptionStatus = 'active' | 'pending' | 'past_due' | 'cancelled' | 'refunded' | 'expired';

export interface PlanEntitlements {
  plan: PlanTier;
  status: SubscriptionStatus;
  billingCycle: BillingCycle | null;
  currentPeriodEnd: string | null;
  cancelAtPeriodEnd: boolean;
  limits: {
    aiCoachDailyLimit: number;
    historyDaysLimit: number;
    savedFoodsLimit: number;
    weeklyMonthlyReports: boolean;
    mealPlanner: boolean;
    advancedAnalytics: boolean;
    reportExport: boolean;
  };
}

export interface SubscriptionRow {
  user_id: string;
  plan: PlanTier;
  billing_cycle: BillingCycle | null;
  status: SubscriptionStatus;
  provider?: string | null;
  provider_subscription_id?: string | null;
  price_inr?: number;
  current_period_start?: string | null;
  current_period_end?: string | null;
  cancel_at_period_end?: boolean;
}

function parsePositiveInt(raw: string | undefined, fallback: number): number {
  const n = Number(raw);
  return Number.isFinite(n) && n > 0 ? Math.round(n) : fallback;
}

export function getPricingConfig() {
  const hasRazorpayKeys = Boolean(
    process.env.RAZORPAY_KEY_ID?.trim() && process.env.RAZORPAY_KEY_SECRET?.trim(),
  );
  const hasWebhookSecret = Boolean(process.env.RAZORPAY_WEBHOOK_SECRET?.trim());
  const hasPlanIds = Boolean(
    process.env.RAZORPAY_MONTHLY_PLAN_ID?.trim() || process.env.RAZORPAY_ANNUAL_PLAN_ID?.trim(),
  );
  const hasServiceRole = Boolean(process.env.SUPABASE_SERVICE_ROLE_KEY?.trim());
  return {
    currency: 'INR' as const,
    monthlyPriceInr: parsePositiveInt(process.env.PRO_MONTHLY_PRICE_INR, 29),
    annualPriceInr: parsePositiveInt(process.env.PRO_ANNUAL_PRICE_INR, 199),
    // Checkout is only advertised as enabled when the complete fulfilment path
    // (provider keys, webhook verification, plan IDs, service-role writes) exists.
    paymentsEnabled:
      process.env.PAYMENTS_ENABLED === 'true' &&
      hasRazorpayKeys &&
      hasWebhookSecret &&
      hasPlanIds &&
      hasServiceRole,
    provider: 'razorpay' as const,
  };
}

export function freeEntitlements(status: SubscriptionStatus = 'active'): PlanEntitlements {
  return {
    plan: 'free',
    status,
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

export function proEntitlements(row: SubscriptionRow): PlanEntitlements {
  return {
    plan: 'pro',
    status: row.status,
    billingCycle: row.billing_cycle ?? 'monthly',
    currentPeriodEnd: row.current_period_end ?? null,
    cancelAtPeriodEnd: Boolean(row.cancel_at_period_end),
    limits: {
      aiCoachDailyLimit: 50,
      historyDaysLimit: 365,
      savedFoodsLimit: 250,
      weeklyMonthlyReports: true,
      mealPlanner: true,
      advancedAnalytics: true,
      reportExport: true,
    },
  };
}

export function evaluateSubscriptionRow(row: SubscriptionRow | null | undefined, nowMs = Date.now()): PlanEntitlements {
  if (!row || row.plan !== 'pro') {
    return freeEntitlements(row?.status ?? 'active');
  }
  const periodEndMs = row.current_period_end ? Date.parse(row.current_period_end) : NaN;
  const stillInPaidPeriod = Number.isFinite(periodEndMs) ? periodEndMs > nowMs : false;

  // Active Pro requires a verified, unexpired paid period. Manual grants must
  // set a future current_period_end; an open-ended row is not trusted.
  if (row.status === 'active' && Number.isFinite(periodEndMs) && stillInPaidPeriod) {
    return proEntitlements(row);
  }
  // Cancelled subscriptions keep Pro access until current_period_end if still in paid window
  if (row.status === 'cancelled' && stillInPaidPeriod) {
    return proEntitlements({ ...row, cancel_at_period_end: true });
  }
  return freeEntitlements(row.status);
}

export async function resolveUserEntitlements(
  config: SupabaseConfig | null,
  userId: string | null,
  userJwt?: string,
  fetchFn: FetchLike = fetch,
): Promise<PlanEntitlements> {
  if (!config || !userId || (!userJwt && !config.serviceRoleKey)) {
    return freeEntitlements();
  }
  const res = await callSupabaseRest<SubscriptionRow[]>(
    config,
    `/subscriptions?user_id=eq.${encodeURIComponent(userId)}&select=*`,
    {
      method: 'GET',
      userJwt,
      useServiceRole: Boolean(config.serviceRoleKey && !userJwt),
    },
    fetchFn,
  );
  if (!res.ok || !Array.isArray(res.data) || res.data.length === 0) {
    return freeEntitlements();
  }
  return evaluateSubscriptionRow(res.data[0]);
}
