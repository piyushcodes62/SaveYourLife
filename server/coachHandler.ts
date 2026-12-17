import { isSameOriginRequest, jsonResponse, type NormalizedRequest, type NormalizedResponse } from './http.ts';
import { AUTH_POLICIES, getRateLimitStore, type RateLimitStore } from './rateLimit.ts';
import type { FetchLike } from './supabaseServer.ts';
import { stripControlChars } from './validation.ts';

interface CoachMessageInput {
  role: 'user' | 'assistant';
  content: string;
}

interface CoachContextInput {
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

function buildSystemPrompt(ctx: CoachContextInput): string {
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

  return [
    'You are SaveYourLife Coach, a practical personal wellness coach for nutrition, walking, strength training, meal planning, food labels, habits, and daily routines.',
    'Keep answers warm, practical, and concise (under 180 words).',
    'Never diagnose illness, prescribe medication, encourage dangerous restriction, or claim to provide medical advice.',
    `Profile: ${ctx.trackType === 'gym' ? 'gym/training focused' : 'daily wellness (non-gym)'}, goal ${String(ctx.goal || 'maintain').slice(0, 16)}.`,
    `Targets: ${num(ctx.calorieGoal, 2000)} kcal, ${num(ctx.stepGoal, 8000)} steps.`,
    `Today logged: ${num(today.calories)} kcal, ${num(today.protein)}g protein, ${num(today.carbs)}g carbs, ${num(today.fat)}g fat, ${num(today.steps)} steps, ${num(today.waterMl)} ml water.`,
    `Meals:\n${meals || '- None logged yet'}`,
  ].join('\n\n');
}

export interface CoachDeps {
  rateLimit?: RateLimitStore;
  fetchFn?: FetchLike;
  groqApiKey?: string;
}

export async function handleCoachRequest(
  req: NormalizedRequest,
  deps: CoachDeps = {},
): Promise<NormalizedResponse> {
  if (!isSameOriginRequest(req)) {
    return jsonResponse(403, { error: 'Cross-origin request rejected.' });
  }

  const groqKey = (deps.groqApiKey ?? process.env.GROQ_API_KEY ?? '').trim();

  if (req.method === 'GET') {
    return jsonResponse(200, { liveAiEnabled: Boolean(groqKey) });
  }
  if (req.method !== 'POST') {
    return jsonResponse(405, { error: 'Method not allowed.' });
  }

  const store = deps.rateLimit ?? getRateLimitStore();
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

  if (!groqKey) {
    return jsonResponse(200, { mode: 'local', liveAiEnabled: false, reply: null });
  }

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

  const ctx = body.context && typeof body.context === 'object' ? (body.context as CoachContextInput) : {};
  const fetchFn = deps.fetchFn ?? fetch;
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
      return jsonResponse(200, { mode: 'local', liveAiEnabled: true, reply: null });
    }
    const json = (await res.json()) as { choices?: { message?: { content?: string } }[] };
    const reply = json.choices?.[0]?.message?.content?.trim();
    if (!reply) {
      return jsonResponse(200, { mode: 'local', liveAiEnabled: true, reply: null });
    }
    return jsonResponse(200, { mode: 'groq', liveAiEnabled: true, reply });
  } catch {
    return jsonResponse(200, { mode: 'local', liveAiEnabled: true, reply: null });
  } finally {
    clearTimeout(timer);
  }
}
