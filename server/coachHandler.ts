import {
  isSameOriginRequest,
  jsonResponse,
  parseCookies,
  type NormalizedRequest,
  type NormalizedResponse,
} from './http.ts';
import { AUTH_POLICIES, getRateLimitStore, type RateLimitStore } from './rateLimit.ts';
import {
  callSupabaseAuth,
  callSupabaseRest,
  getSupabaseConfig,
  type FetchLike,
  type SupabaseConfig,
  type SupabaseUser,
} from './supabaseServer.ts';
import { resolveUserEntitlements } from './entitlements.ts';
import { stripControlChars } from './validation.ts';
import { isRateLimitUnavailableError, rateLimitUnavailableResponse } from './errors.ts';

interface CoachMessageInput {
  role: 'user' | 'assistant';
  content: string;
}

interface CoachContextInput {
  aiConsent?: boolean;
  dietaryPreference?: string;
  allergies?: string[];
  trackType?: string;
  goal?: string;
  calorieGoal?: number;
  stepGoal?: number;
  today?: {
    calories?: number;
    protein?: number;
    carbs?: number;
    fat?: number;
    steps?: number;
    waterMl?: number;
    meals?: { name?: string; calories?: number; protein?: number; grade?: string | null }[];
  };
}

function num(v: unknown, fallback = 0): number {
  return typeof v === 'number' && Number.isFinite(v) ? Math.max(0, Math.min(100000, v)) : fallback;
}

function sanitizeTags(raw: unknown): string[] {
  if (!Array.isArray(raw)) return [];
  return raw
    .filter((v): v is string => typeof v === 'string')
    .map((s) => stripControlChars(s).trim().slice(0, 40))
    .filter(Boolean)
    .slice(0, 12);
}

function buildSystemPrompt(ctx: CoachContextInput): string {
  const consent = Boolean(ctx.aiConsent);
  const diet = typeof ctx.dietaryPreference === 'string' ? ctx.dietaryPreference.slice(0, 24) : 'none';
  const allergies = sanitizeTags(ctx.allergies);

  const lines = [
    'You are SaveYourLife Coach, an informational personal nutrition and habit wellness guide.',
    'Keep answers warm, practical, and concise (under 180 words).',
    'IMPORTANT: Clearly note when appropriate that guidance is informational and NOT medical advice. Never diagnose illness, prescribe medication, or recommend extreme calorie restriction.',
  ];

  if (diet !== 'none' || allergies.length > 0) {
    lines.push(
      `CRITICAL DIETARY SAFETY: Dietary preference = ${diet}. Allergies/avoid strictly = ${
        allergies.length ? allergies.join(', ') : 'none'
      }. NEVER suggest any food containing these allergens or violating the dietary preference.`,
    );
  }

  if (!consent) {
    lines.push(
      'User has not enabled personalized meal-log sharing with the AI Coach. Provide general, safe wellness guidance without referencing private meal logs.',
    );
    return lines.join('\n\n');
  }

  const today = ctx.today ?? {};
  const meals = Array.isArray(today.meals)
    ? today.meals
        .slice(0, 12)
        .map(
          (m) =>
            `- ${String(m.name || 'food').slice(0, 80)}: ${num(m.calories)} kcal, ${num(m.protein)}g protein, grade ${String(m.grade || '—').slice(0, 4)}`,
        )
        .join('\n')
    : '- None logged yet';

  lines.push(
    `Profile: ${ctx.trackType === 'gym' ? 'gym/training focused' : 'daily wellness (non-gym)'}, goal ${String(ctx.goal || 'maintain').slice(0, 16)}.`,
    `Targets: ${num(ctx.calorieGoal, 2000)} kcal, ${num(ctx.stepGoal, 8000)} steps.`,
    `Today logged: ${num(today.calories)} kcal, ${num(today.protein)}g protein, ${num(today.carbs)}g carbs, ${num(today.fat)}g fat, ${num(today.steps)} steps, ${num(today.waterMl)} ml water.`,
    `Meals:\n${meals || '- None logged yet'}`,
  );

  return lines.join('\n\n');
}

async function getTodayAiUsageCount(
  config: SupabaseConfig | null,
  userId: string | null,
  userJwt: string | undefined,
  fetchFn: FetchLike,
): Promise<number | null> {
  if (!config || !userId || !userJwt) return 0;
  const todayUtc = new Date().toISOString().slice(0, 10);
  const res = await callSupabaseRest<{ id: string }[]>(
    config,
    `/ai_usage_logs?user_id=eq.${encodeURIComponent(userId)}&log_date=eq.${todayUtc}&select=id`,
    { method: 'GET', userJwt, useServiceRole: Boolean(config.serviceRoleKey) },
    fetchFn,
  );
  if (!res.ok || !Array.isArray(res.data)) return null;
  return res.data.length;
}

async function recordAiUsage(
  config: SupabaseConfig | null,
  userId: string | null,
  _userJwt: string | undefined,
  mode: 'local' | 'groq',
  promptTokens: number,
  completionTokens: number,
  fetchFn: FetchLike,
): Promise<void> {
  // Usage rows are server-authoritative: writes require the service role.
  if (!config || !userId || !config.serviceRoleKey) return;
  const safePrompt = Math.max(0, Math.min(200000, Math.round(Number.isFinite(promptTokens) ? promptTokens : 0)));
  const safeCompletion = Math.max(0, Math.min(200000, Math.round(Number.isFinite(completionTokens) ? completionTokens : 0)));
  // Approximate llama-3.1-8b-instant blended rate (~$0.05 / $0.08 per 1M tokens)
  const estimatedCostUsd = Number(
    Math.min(10, (safePrompt * 0.00000005) + (safeCompletion * 0.00000008)).toFixed(6),
  );
  await callSupabaseRest(
    config,
    '/ai_usage_logs',
    {
      method: 'POST',
      useServiceRole: true,
      body: {
        user_id: userId,
        log_date: new Date().toISOString().slice(0, 10),
        mode,
        prompt_tokens: safePrompt,
        completion_tokens: safeCompletion,
        estimated_cost_usd: estimatedCostUsd,
      },
    },
    fetchFn,
  );
}

export interface CoachDeps {
  rateLimit?: RateLimitStore;
  fetchFn?: FetchLike;
  groqApiKey?: string;
  config?: SupabaseConfig | null;
}

export async function handleCoachRequest(
  req: NormalizedRequest,
  deps: CoachDeps = {},
): Promise<NormalizedResponse> {
  try {
    return await handleCoachRequestInner(req, deps);
  } catch (err) {
    if (isRateLimitUnavailableError(err)) return rateLimitUnavailableResponse();
    throw err;
  }
}

async function handleCoachRequestInner(
  req: NormalizedRequest,
  deps: CoachDeps = {},
): Promise<NormalizedResponse> {
  if (!isSameOriginRequest(req)) {
    return jsonResponse(403, { error: 'Cross-origin request rejected.' });
  }

  const groqKey = (deps.groqApiKey ?? process.env.GROQ_API_KEY ?? '').trim();
  const config = deps.config !== undefined ? deps.config : getSupabaseConfig();
  const fetchFn = deps.fetchFn ?? fetch;
  const store = deps.rateLimit ?? getRateLimitStore();

  const cookies = parseCookies(req.headers['cookie']);
  const userJwt = cookies['syl_at'];
  let userId: string | null = null;
  if (config && userJwt) {
    const uRes = await callSupabaseAuth<SupabaseUser>(config, '/user', { method: 'GET', bearerToken: userJwt }, fetchFn);
    if (uRes.unreachable || uRes.status >= 500) {
      return jsonResponse(
        503,
        { error: 'Authentication service is temporarily unavailable. Please try again.', code: 'AUTH_UNREACHABLE' },
        { 'Retry-After': '5' },
      );
    }
    if (uRes.ok && uRes.data?.id) userId = uRes.data.id;
  }

  const entitlements = await resolveUserEntitlements(config, userId, userJwt, fetchFn);
  const dailyLimit = userId ? entitlements.limits.aiCoachDailyLimit : 3;

  if (req.method === 'GET') {
    const statusRl = await store.incrementWindow(
      `coach:status:ip:${req.ip}`,
      AUTH_POLICIES.coach.statusIpWindowSec,
      AUTH_POLICIES.coach.statusIpLimit,
    );
    if (!statusRl.allowed) {
      return jsonResponse(
        429,
        { error: 'Too many Coach status requests. Please wait a moment.', retryAfterSeconds: statusRl.retryAfterSeconds },
        { 'Retry-After': String(statusRl.retryAfterSeconds) },
      );
    }
    const used = await getTodayAiUsageCount(config, userId, userJwt, fetchFn);
    if (used === null) {
      return jsonResponse(503, {
        error: 'Could not load AI Coach usage right now. Please try again.',
        code: 'AI_USAGE_UNAVAILABLE',
      });
    }
    return jsonResponse(200, {
      liveAiEnabled: Boolean(groqKey),
      plan: entitlements.plan,
      quota: {
        used,
        limit: dailyLimit,
        remaining: Math.max(0, dailyLimit - used),
      },
    });
  }

  if (req.method !== 'POST') {
    return jsonResponse(405, { error: 'Method not allowed.' });
  }

  // Validate the request body BEFORE consuming burst/quota windows so malformed
  // or empty requests never burn a user's daily AI quota.
  const body = req.body && typeof req.body === 'object' ? (req.body as Record<string, unknown>) : {};
  const rawMsgs = Array.isArray(body.messages) ? body.messages : [];
  const messages: CoachMessageInput[] = rawMsgs
    .filter((m): m is { role?: unknown; content: string } => Boolean(m && typeof (m as { content?: unknown }).content === 'string'))
    .slice(-10)
    .map((m): CoachMessageInput => ({
      role: m.role === 'assistant' ? 'assistant' : 'user',
      content: stripControlChars(m.content, ' ').trim().slice(0, 1200),
    }))
    .filter((m) => m.content.length > 0);

  if (messages.length === 0) {
    return jsonResponse(400, { error: 'Provide at least one message.' });
  }

  // Per-IP burst protection
  const rl = await store.incrementWindow(
    `coach:ip:${req.ip}`,
    AUTH_POLICIES.coach.ipWindowSec,
    AUTH_POLICIES.coach.ipLimit,
  );
  if (!rl.allowed) {
    return jsonResponse(
      429,
      { error: 'Coach request rate limit reached. Please wait a moment.', retryAfterSeconds: rl.retryAfterSeconds },
      { 'Retry-After': String(rl.retryAfterSeconds) },
    );
  }

  // Server-enforced daily AI quota (Free = 5/day, Pro = 50/day, unauthenticated = 3/day per IP)
  const todayUtc = new Date().toISOString().slice(0, 10);
  let usedCount = 0;
  let quotaKey = '';
  let quotaReleased = false;
  if (userId) {
    const dbCount = await getTodayAiUsageCount(config, userId, userJwt, fetchFn);
    if (dbCount === null) {
      return jsonResponse(503, {
        error: 'Could not verify your AI Coach usage right now. Please try again.',
        code: 'AI_USAGE_UNAVAILABLE',
      });
    }
    quotaKey = `coach:quota:${userId}:${todayUtc}`;
    const quotaCheck = await store.incrementWindow(quotaKey, 86400, dailyLimit);
    usedCount = Math.max(dbCount, dailyLimit - quotaCheck.remaining);
    if (!quotaCheck.allowed || dbCount >= dailyLimit) {
      if (quotaCheck.allowed && quotaKey) await store.releaseWindow(quotaKey);
      return jsonResponse(
        429,
        {
          error:
            entitlements.plan === 'free'
              ? `Daily Free AI Coach limit (${dailyLimit}/day) reached. Upgrade to Pro for ${50}/day or try again tomorrow.`
              : `Daily Pro AI Coach limit (${dailyLimit}/day) reached for today.`,
          code: entitlements.plan === 'free' ? 'PRO_QUOTA_REACHED' : 'AI_QUOTA_REACHED',
          plan: entitlements.plan,
          quota: { used: dailyLimit, limit: dailyLimit, remaining: 0 },
        },
        { 'Retry-After': '3600' },
      );
    }
  } else {
    quotaKey = `coach:anon:${req.ip}:${todayUtc}`;
    const anonCheck = await store.incrementWindow(quotaKey, 86400, dailyLimit);
    usedCount = dailyLimit - anonCheck.remaining;
    if (!anonCheck.allowed) {
      return jsonResponse(
        429,
        {
          error: 'AI Coach preview limit reached. Sign in for your personal quota.',
          code: 'PREVIEW_QUOTA_REACHED',
          plan: 'free',
          quota: { used: dailyLimit, limit: dailyLimit, remaining: 0 },
        },
        { 'Retry-After': '3600' },
      );
    }
  }

  const releaseQuota = async (): Promise<void> => {
    if (quotaReleased || !quotaKey) return;
    quotaReleased = true;
    try {
      await store.releaseWindow(quotaKey);
    } catch {
      // Best-effort rollback; the Groq fallback response still stands.
    }
  };

  const ctx = body.context && typeof body.context === 'object' ? (body.context as CoachContextInput) : {};

  if (!groqKey) {
    await recordAiUsage(config, userId, userJwt, 'local', 0, 0, fetchFn);
    return jsonResponse(200, {
      mode: 'local',
      liveAiEnabled: false,
      reply: null,
      plan: entitlements.plan,
      quota: { used: usedCount, limit: dailyLimit, remaining: Math.max(0, dailyLimit - usedCount) },
    });
  }

  // Fallback after a failed/empty upstream call: no AI reply was delivered, so
  // release the consumed quota slot, never record paid usage, and be truthful
  // that this response is a local-mode fallback.
  const localFallback = async (): Promise<NormalizedResponse> => {
    await releaseQuota();
    const usedAfter = Math.max(0, usedCount - 1);
    return jsonResponse(200, {
      mode: 'local',
      liveAiEnabled: false,
      reply: null,
      fallback: true,
      plan: entitlements.plan,
      quota: { used: usedAfter, limit: dailyLimit, remaining: Math.max(0, dailyLimit - usedAfter) },
    });
  };

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 9000);

  try {
    const res = await fetchFn('https://api.groq.com/openai/v1/chat/completions', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${groqKey}`,
      },
      body: JSON.stringify({
        model: 'llama-3.1-8b-instant',
        messages: [{ role: 'system', content: buildSystemPrompt(ctx) }, ...messages],
        max_tokens: 450,
        temperature: 0.65,
      }),
      signal: controller.signal,
    });

    if (!res.ok) {
      return await localFallback();
    }
    const json = (await res.json()) as {
      choices?: { message?: { content?: string } }[];
      usage?: { prompt_tokens?: number; completion_tokens?: number };
    };
    const reply = typeof json.choices?.[0]?.message?.content === 'string'
      ? json.choices[0].message.content.trim()
      : '';
    if (!reply) {
      return await localFallback();
    }

    const promptTokens = Number(json.usage?.prompt_tokens ?? 250);
    const completionTokens = Number(json.usage?.completion_tokens ?? 120);
    await recordAiUsage(config, userId, userJwt, 'groq', promptTokens, completionTokens, fetchFn);

    return jsonResponse(200, {
      mode: 'groq',
      liveAiEnabled: true,
      reply,
      plan: entitlements.plan,
      quota: { used: usedCount, limit: dailyLimit, remaining: Math.max(0, dailyLimit - usedCount) },
    });
  } catch {
    return await localFallback();
  } finally {
    clearTimeout(timer);
  }
}
