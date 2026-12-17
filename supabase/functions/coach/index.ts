// SaveYourLife coach: authenticated Edge Function using Groq when configured, local fallback otherwise.
function getCorsHeaders(req: Request): Record<string, string> {
  const allowedOrigin = Deno.env.get('ALLOWED_ORIGIN')?.trim();
  const reqOrigin = req.headers.get('origin') ?? '';
  const allowOrigin = allowedOrigin && reqOrigin === allowedOrigin ? allowedOrigin : allowedOrigin || 'null';
  return {
    'Access-Control-Allow-Origin': allowOrigin,
    'Access-Control-Allow-Methods': 'POST, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type, Authorization, X-Client-Info, Apikey',
    Vary: 'Origin',
  };
}

type Role = 'user' | 'assistant';

interface ChatMessage {
  role: Role;
  content: string;
}

interface LoggedMeal {
  name?: string;
  calories?: number;
  protein?: number;
  carbs?: number;
  fat?: number;
  sugar?: number;
  grade?: string | null;
}

interface CoachContext {
  trackType?: 'gym' | 'no_gym' | string;
  goal?: 'lose' | 'maintain' | 'gain' | string;
  calorieGoal?: number;
  stepGoal?: number;
  today?: {
    calories?: number;
    protein?: number;
    carbs?: number;
    fat?: number;
    steps?: number;
    waterMl?: number;
    weightKg?: number | null;
    meals?: LoggedMeal[];
  };
}

function number(value: unknown, fallback = 0): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : fallback;
}

function contextLine(ctx: CoachContext): string {
  const today = ctx.today || {};
  const meals = (today.meals || []).map((meal) => {
    const macros = `${number(meal.protein)}g protein, ${number(meal.carbs)}g carbs, ${number(meal.fat)}g fat`;
    return `- ${meal.name || 'food'}: ${number(meal.calories)} kcal, ${macros}, grade ${meal.grade || 'not graded'}`;
  }).join('\n') || '- No meals logged yet';

  return [
    `Profile: ${ctx.trackType === 'gym' ? 'gym/training focused' : 'not currently training at a gym'}, goal ${ctx.goal || 'maintain'}.`,
    `Targets: ${number(ctx.calorieGoal, 2000)} kcal and ${number(ctx.stepGoal, 8000).toLocaleString()} steps.`,
    `Today: ${number(today.calories)} kcal, ${number(today.protein)}g protein, ${number(today.carbs)}g carbs, ${number(today.fat)}g fat, ${number(today.steps).toLocaleString()} steps, ${Math.round(number(today.waterMl) / 250) * 250}ml water.`,
    `Meals:\n${meals}`,
  ].join('\n');
}

function systemPrompt(ctx: CoachContext): string {
  return [
    'You are SaveYourLife Coach, a practical personal wellness coach for nutrition, walking, strength training, meal planning, food labels, habits, motivation, and daily routines.',
    'Answer the user\'s actual question directly. Do not restrict the user to example questions. Use the profile and logged-day context below when relevant, and say when you are making a general suggestion.',
    'Be warm, specific, and concise: normally 2 to 6 short paragraphs or bullets, under 180 words.',
    'Never diagnose illness, prescribe medication, encourage dangerous restriction, or shame the user. For urgent symptoms or eating-disorder concerns, recommend a qualified professional or urgent care.',
    `Current user context:\n${contextLine(ctx)}`,
  ].join('\n\n');
}

function hasAny(text: string, words: string[]): boolean {
  return words.some((word) => text.includes(word));
}

function fallbackReply(question: string, ctx: CoachContext): string {
  const q = question.toLowerCase().trim();
  const today = ctx.today || {};
  const eaten = number(today.calories);
  const goal = number(ctx.calorieGoal, 2000);
  const protein = number(today.protein);
  const stepGoal = number(ctx.stepGoal, 8000);
  const steps = number(today.steps);
  const waterMl = number(today.waterMl);
  const remaining = Math.max(0, goal - eaten);
  const mealNames = (today.meals || []).map((meal) => meal.name).filter(Boolean).join(', ');

  if (!q) {
    return `I’m ready to coach you. I can review today’s food, plan your next meal, explain macros or label grades, suggest a workout or walking routine, and help you build a sustainable habit.`;
  }

  if (hasAny(q, ['hello', 'hi ', 'hey', 'who are you', 'what can you do', 'help'])) {
    return `I’m your personal wellness coach. I can review your logged meals, explain calories and macros, suggest what to eat next, build a gym or bodyweight routine, plan your steps, and help you make a realistic routine. Today you’re at ${Math.round(eaten)} of ${goal} kcal and ${steps.toLocaleString()} of ${stepGoal.toLocaleString()} steps.`;
  }

  if (hasAny(q, ['pain', 'injury', 'injured', 'dizzy', 'faint', 'chest', 'bleed', 'vomit', 'medical', 'symptom', 'diagnose'])) {
    return 'I can offer general wellness information, but I cannot diagnose or treat symptoms. Stop exercise if you feel unwell. Severe, sudden, or concerning symptoms should be assessed by a qualified clinician or urgent care.';
  }

  if (hasAny(q, ['review', 'summary', 'progress', 'day', 'today'])) {
    const calorieStatus = eaten > goal ? `${Math.round(eaten - goal)} kcal over target` : `${Math.round(remaining)} kcal remaining`;
    const mealStatus = mealNames || 'no meals logged yet';
    return `Here’s your snapshot: ${Math.round(eaten)} / ${goal} kcal (${calorieStatus}), ${Math.round(protein)}g protein, and ${steps.toLocaleString()} / ${stepGoal.toLocaleString()} steps. Water logged: ${Math.round(waterMl)}ml. Foods: ${mealStatus}. Your best next move is one balanced meal with a clear protein source, produce, and enough carbs for your activity.`;
  }

  if (hasAny(q, ['calorie', 'calories', 'overeat', 'ate too much', 'too much', 'deficit', 'surplus'])) {
    return eaten > goal
      ? `You’re about ${Math.round(eaten - goal)} kcal above today’s target. That is not a failure and does not need to be “punished.” Keep the next meal lighter but satisfying, drink water, and take an easy ${Math.max(15, Math.ceil((eaten - goal) / 8))}-minute walk if comfortable. Return to your normal target tomorrow.`
      : `You’re at ${Math.round(eaten)} of ${goal} kcal, with about ${Math.round(remaining)} kcal available. Use the remaining budget for protein, vegetables, fruit, whole grains, or a meal you genuinely enjoy rather than skipping food.`;
  }

  if (hasAny(q, ['protein', 'macro', 'macros', 'carb', 'carbs', 'fat'])) {
    const proteinGap = Math.max(0, Math.round(goal * 0.3 / 4 - protein));
    return `You’ve logged about ${Math.round(protein)}g protein so far. A practical next target is roughly ${proteinGap}g more: Greek yogurt, eggs, chicken, fish, tofu, beans, cottage cheese, or a protein-rich meal. Pair it with produce and carbs based on your hunger and training. Macros are guides, not a pass/fail score.`;
  }

  if (hasAny(q, ['eat', 'meal', 'dinner', 'lunch', 'breakfast', 'snack', 'recipe', 'food'])) {
    const base = `You have about ${Math.round(remaining)} kcal left in today’s target. Try a plate with a palm-sized protein, two handfuls of vegetables or fruit, and a fist-sized portion of rice, potatoes, oats, or whole-grain bread.`;
    return ctx.trackType === 'gym'
      ? `${base} Since you train, add extra carbs around your workout and include a protein source after training.`
      : `${base} Keep it simple and satisfying; you do not need a special “diet” food to make progress.`;
  }

  if (hasAny(q, ['workout', 'exercise', 'training', 'gym', 'lift', 'strength', 'routine', 'bodyweight'])) {
    return ctx.trackType === 'gym'
      ? 'Try a balanced session today: squat or leg press 3×8–10, a push such as bench press 3×8–10, a pull such as rows 3×8–12, then 10 minutes easy cardio. Leave 1–3 good reps in reserve and stop if form breaks down.'
      : 'Try a gentle 15-minute circuit: 10 chair squats, 8 wall push-ups, 12 calf raises, and a 30-second comfortable march. Repeat 2–3 times, then take an easy walk. Consistency matters more than intensity.';
  }

  if (hasAny(q, ['step', 'steps', 'walk', 'walking', 'cardio'])) {
    const gap = Math.max(0, stepGoal - steps);
    return gap === 0
      ? `You’ve reached your ${stepGoal.toLocaleString()}-step goal. Extra movement is optional; recovery counts too.`
      : `You have about ${gap.toLocaleString()} steps left. That is roughly ${Math.ceil(gap / 120)} minutes of comfortable walking. Split it into short walks after meals if that feels easier.`;
  }

  if (hasAny(q, ['water', 'hydration', 'drink'])) {
    return `You’ve logged about ${Math.round(waterMl)}ml of water. Sip regularly and use thirst, urine color, heat, and activity as clues. A glass with each meal and one between meals is a simple rhythm; avoid forcing excessive water.`;
  }

  if (hasAny(q, ['weight', 'lose', 'gain', 'maintain', 'cut', 'bulk'])) {
    return ctx.goal === 'lose'
      ? 'For steady fat loss, keep the planned modest calorie deficit, prioritize protein and fiber, walk consistently, and judge progress from a multi-week trend rather than one weigh-in.'
      : ctx.goal === 'gain'
        ? 'For muscle gain, keep a small calorie surplus, include protein at each meal, train progressively, and protect sleep. More food is not automatically more muscle.'
        : 'For maintenance, keep your meals and movement consistent, watch your weekly trend, and adjust only when the trend stays meaningfully different for a few weeks.';
  }

  return `I can help with that. Based on your day (${Math.round(eaten)} / ${goal} kcal and ${steps.toLocaleString()} / ${stepGoal.toLocaleString()} steps), start with one practical next action: choose a protein-rich meal, take a short walk, or log the food you have not recorded yet. Ask in your own words — you do not need to use a specific question format.`;
}

Deno.serve(async (req) => {
  const corsHeaders = getCorsHeaders(req);
  if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: corsHeaders });
  if (req.method !== 'POST') {
    return new Response(JSON.stringify({ error: 'Method not allowed' }), {
      status: 405,
      headers: { ...corsHeaders, 'Content-Type': 'application/json' },
    });
  }

  const authHeader = req.headers.get('Authorization') ?? '';
  if (!authHeader.startsWith('Bearer ')) {
    return new Response(JSON.stringify({ error: 'Unauthorized' }), {
      status: 401,
      headers: { ...corsHeaders, 'Content-Type': 'application/json' },
    });
  }

  try {
    const body = await req.json().catch(() => ({}));
    const messages: ChatMessage[] = Array.isArray(body.messages)
      ? body.messages
        .filter((message: unknown) => message && typeof (message as ChatMessage).content === 'string')
        .slice(-10)
        .map((message: ChatMessage) => ({
          role: message.role === 'assistant' ? 'assistant' : 'user',
          content: message.content.slice(0, 1200),
        }))
      : [];
    const ctx: CoachContext = body.context && typeof body.context === 'object' ? body.context : {};
    const lastUser = [...messages].reverse().find((message) => message.role === 'user');
    const groqKey = Deno.env.get('GROQ_API_KEY');

    if (groqKey && lastUser) {
      const groqResponse = await fetch('https://api.groq.com/openai/v1/chat/completions', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${groqKey}` },
        body: JSON.stringify({
          model: 'llama-3.1-8b-instant',
          messages: [{ role: 'system', content: systemPrompt(ctx) }, ...messages],
          max_tokens: 450,
          temperature: 0.65,
        }),
      });
      if (groqResponse.ok) {
        const result = await groqResponse.json();
        const reply = result?.choices?.[0]?.message?.content;
        if (typeof reply === 'string' && reply.trim()) {
          return new Response(JSON.stringify({ reply: reply.trim(), mode: 'groq' }), {
            headers: { ...corsHeaders, 'Content-Type': 'application/json' },
          });
        }
      }
    }

    return new Response(JSON.stringify({
      reply: fallbackReply(lastUser?.content || '', ctx),
      mode: 'local',
    }), { headers: { ...corsHeaders, 'Content-Type': 'application/json' } });
  } catch {
    return new Response(JSON.stringify({ error: 'Coach unavailable' }), {
      status: 500,
      headers: { ...corsHeaders, 'Content-Type': 'application/json' },
    });
  }
});
