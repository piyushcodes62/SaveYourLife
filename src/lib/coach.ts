import type { DailyLog, Meal, Profile } from './types';
import { calorieDeficit, calorieSurplus, computeTargetsFromProfile } from './nutrition';
import { searchLocal } from './foodDb';

export interface CoachMessage {
  role: 'user' | 'assistant';
  content: string;
}

export interface CoachContext {
  profile: Profile | null;
  todayMeals: Meal[];
  todayLog: DailyLog | null;
  recentLogs: DailyLog[];
}

function detectVegetarianPreference(history: CoachMessage[]): boolean {
  const joined = history.map((m) => m.content.toLowerCase()).join(' ');
  return /\b(veg|vegetarian|vegan|eggless|no meat)\b/.test(joined);
}

function tryFoodQuestionLookup(q: string): string | null {
  // Match questions like: "is maggi healthy", "calories in banana", "can i eat paneer", "about red bull"
  const m =
    q.match(/(?:is|are|about|calories in|nutrition of|protein in|can i eat|should i eat)\s+([a-z0-9\s'-]{3,32}?)(?:\s+(?:healthy|good|bad|safe|ok|okay|fattening|for weight loss|at night|daily|every day))?\??$/i);
  const candidate = m?.[1]?.trim();
  if (!candidate || /^(it|this|that|food|water|rice and|carbs|sugar|fat|protein|breakfast|lunch|dinner|a meal)$/i.test(candidate)) {
    return null;
  }

  const hits = searchLocal(candidate, 2, 'all');
  if (!hits.length) return null;

  const food = hits[0];
  const { calories, protein, carbs, fat, fiber, sugar, sodium } = food.perServing;
  const verdict =
    food.safetyGrade === 'A' || food.safetyGrade === 'B'
      ? 'Great everyday choice'
      : food.safetyGrade === 'C'
        ? 'Fine in moderate portions'
        : 'Best kept as an occasional treat';

  return (
    `${food.name} (${food.servingLabel || `${food.servingG}g`} · Grade ${food.safetyGrade} — ${verdict}):\n` +
    `• ${calories} kcal · ${protein}g protein · ${carbs}g carbs · ${fat}g fat · ${fiber}g fiber · ${sugar}g sugar · ${sodium}mg sodium\n` +
    `• Key notes: ${food.safetyNotes.join('; ')}.\n\n` +
    (food.safetyGrade === 'D' || food.safetyGrade === 'E'
      ? 'Tip: keep the portion small and pair it with protein or vegetables so you stay full without a blood-sugar crash.'
      : 'Tip: fits cleanly into a balanced daily plan — adjust the portion size to match your remaining calorie budget.')
  );
}

function hasAllergen(text: string, allergies: string[]): boolean {
  const lower = text.toLowerCase();
  return allergies.some((a) => {
    const k = a.toLowerCase().trim();
    if (!k) return false;
    if (k === 'dairy' || k === 'milk' || k === 'lactose') {
      return /\b(milk|curd|yogurt|paneer|cheese|whey|butter|ghee|lassi)\b/.test(lower);
    }
    if (k === 'nuts' || k === 'peanut' || k === 'peanuts') {
      return /\b(peanut|almond|walnut|cashew|nut)\b/.test(lower);
    }
    if (k === 'gluten' || k === 'wheat') {
      return /\b(wheat|roti|bread|toast|oats|noodle|maida|pasta)\b/.test(lower);
    }
    if (k === 'soy' || k === 'soya') {
      return /\b(soy|soya|tofu|edamame)\b/.test(lower);
    }
    if (k === 'egg' || k === 'eggs') {
      return /\b(egg|eggs|omelette)\b/.test(lower);
    }
    return lower.includes(k);
  });
}

function buildSmartLocalReply(question: string, history: CoachMessage[], ctx: CoachContext): string {
  const q = question.toLowerCase().trim();
  const targets = computeTargetsFromProfile(ctx.profile);
  const meals = ctx.todayMeals;
  const eaten = Math.round(meals.reduce((s, m) => s + Number(m.calories), 0));
  const protein = Math.round(meals.reduce((s, m) => s + Number(m.protein_g), 0));
  const carbs = Math.round(meals.reduce((s, m) => s + Number(m.carbs_g), 0));
  const fat = Math.round(meals.reduce((s, m) => s + Number(m.fat_g), 0));
  const fiber = Math.round(meals.reduce((s, m) => s + Number(m.fiber_g), 0));
  const sugar = Math.round(meals.reduce((s, m) => s + Number(m.sugar_g), 0));
  const sodium = Math.round(meals.reduce((s, m) => s + Number(m.sodium_mg), 0));

  const steps = ctx.todayLog?.steps ?? 0;
  const waterMl = ctx.todayLog?.water_ml ?? 0;
  const sleepHours = ctx.todayLog?.sleep_hours ?? null;
  const weightKg = ctx.todayLog?.weight_kg ?? ctx.profile?.weight_kg ?? null;

  const calRem = targets.calories - eaten;
  const proteinRem = Math.max(0, targets.protein - protein);
  const fiberRem = Math.max(0, targets.fiber - fiber);
  const waterRem = Math.max(0, targets.waterMl - waterMl);
  const stepRem = Math.max(0, targets.steps - steps);

  const isGym = ctx.profile?.track_type === 'gym';
  const goal = ctx.profile?.goal ?? 'maintain';
  const isAdolescent = (ctx.profile?.age ?? 28) < 18;
  const deficit = calorieDeficit(targets);
  const surplus = calorieSurplus(targets);
  const dietPref = ctx.profile?.dietary_preference ?? 'none';
  const allergies = ctx.profile?.allergies ?? [];
  const vegOnly =
    dietPref === 'vegetarian' ||
    dietPref === 'vegan' ||
    dietPref === 'eggetarian' ||
    detectVegetarianPreference([...history, { role: 'user', content: question }]);
  const mealNames = meals.map((m) => m.name);

  const lastAssistant = [...history].reverse().find((m) => m.role === 'assistant')?.content.toLowerCase() ?? '';
  const isFollowUp = /^(more|another|else|other|different|why|how|what about|veg|vegetarian|under \d+)/i.test(q);

  // 1. Safety / medical boundary
  if (/\b(pain|chest|dizzy|faint|bleed|vomit|diagnose|medication|pill|disease|eating disorder|starve|purge)\b/.test(q)) {
    return (
      'I can guide daily nutrition and fitness habits, but I cannot diagnose symptoms or give medical advice. ' +
      'If you feel dizzy, have chest pain, or are experiencing severe symptoms, please stop exercising and seek a qualified clinician or urgent care.'
    );
  }

  // 2. Polite acknowledgements
  if (/^(thanks|thank you|thx|ok|okay|cool|got it|great|awesome|nice)\b/.test(q)) {
    return 'Anytime! Keep logging your meals, water, and steps — ask whenever you want a quick check-in or meal idea.';
  }

  // 3. Greetings / capabilities
  if (/^(hi|hello|hey|good morning|good afternoon|good evening|who are you|what can you do|help)\b/.test(q)) {
    const firstName = ctx.profile?.full_name?.split(' ')[0] || 'there';
    return (
      `Hey ${firstName}! I am tuned to your ${targets.calories} kcal / ${targets.protein}g protein blueprint (${targets.formulaNote}).\n\n` +
      `Right now you have logged ${eaten} kcal, ${protein}g protein, ${steps.toLocaleString()} steps, and ${(waterMl / 1000).toFixed(1)}L water. ` +
      'Ask me basic questions like "How many calories should I eat?", "Is rice bad at night?", "Give me a full day diet plan", "Best veg protein sources", or "Review my day".'
    );
  }

  // 4. Specific "How many / how much" target questions (calories, protein, water, steps, carbs, fiber, BMI)
  if (/\b(how many|how much|what is my|what's my|my daily)\b/.test(q)) {
    if (/\b(calorie|kcal|eat per day|calories should i)\b/.test(q)) {
      return (
        `Your official daily calorie target is ${targets.calories} kcal/day (remaining today: ${calRem >= 0 ? `${calRem} kcal` : `${Math.abs(calRem)} kcal over`}).\n` +
        `• Formula: ${targets.formulaNote}\n` +
        `• Goal (${goal}): ${
          goal === 'lose'
            ? deficit > 0
              ? `TDEE − ${deficit} kcal${isAdolescent ? ' (growth-safe deficit)' : ' for ~0.45 kg/week fat loss'}`
              : 'At the calorie safety floor for your age'
            : goal === 'gain'
              ? `TDEE + ${surplus} kcal lean surplus`
              : 'Matches TDEE for steady maintenance'
        }.`
      );
    }
    if (/\b(protein)\b/.test(q)) {
      return `Your daily protein target is ${targets.protein}g/day (${targets.proteinPerKg} g/kg for your ${isGym ? 'gym' : 'daily wellness'} plan). You have logged ${protein}g today (${proteinRem}g remaining).`;
    }
    if (/\b(water|drink|hydration)\b/.test(q)) {
      return `Your EFSA hydration target is ${(targets.waterMl / 1000).toFixed(1)}L (${targets.waterMl} ml) per day based on 35 ml/kg body weight${isGym ? ' + 500 ml for training' : ''}. You have ${(waterMl / 1000).toFixed(2)}L logged today.`;
    }
    if (/\b(step|steps|walk)\b/.test(q)) {
      return `Your daily step target is ${targets.steps.toLocaleString()} steps. You have ${steps.toLocaleString()} logged today (${stepRem.toLocaleString()} to go).`;
    }
    if (/\b(fiber|carb|carbs|fat|sugar|sodium|bmi)\b/.test(q)) {
      return (
        `Your daily targets & metrics:\n` +
        `• Carbs: ${targets.carbs}g · Fat: ${targets.fat}g · Fiber: ${targets.fiber}g (14g/1,000 kcal)\n` +
        `• Sugar limit: <${targets.sugarLimit}g · Sodium limit: <${targets.sodiumLimit}mg\n` +
        `• BMI: ${targets.bmi} (${targets.bmiCategory}; healthy range ${targets.healthyWeightRangeKg[0]}–${targets.healthyWeightRangeKg[1]} kg)`
      );
    }
  }

  // 5. Conceptual / educational nutrition basics ("what is bmi / bmr / tdee / macros / fiber", "can i eat rice at night", "is coffee good", "cravings", "belly fat")
  if (/\b(what is|what are|explain)\b.*\b(macro|macros|bmr|tdee|bmi|fiber|protein|carb|carbs|calorie|calories|deficit)\b/.test(q)) {
    return (
      `Quick breakdown:\n` +
      `• BMR (${targets.bmr} kcal): energy your body burns just staying alive at rest (${targets.equation}).\n` +
      `• TDEE (${targets.tdee} kcal): BMR multiplied by your daily movement level.\n` +
      `• Macros: Protein (${targets.protein}g, 4 kcal/g — muscle & fullness), Carbs (${targets.carbs}g, 4 kcal/g — primary energy), Fat (${targets.fat}g, 9 kcal/g — hormones & vitamins).\n` +
      `• Fiber (${targets.fiber}g): indigestible plant carb that keeps digestion smooth and hunger low.`
    );
  }

  if (/\b(rice at night|carbs at night|eat at night|late night|dinner time)\b/.test(q)) {
    return (
      'You can absolutely eat rice or carbs at night — total daily calories and portions matter far more than the clock.\n' +
      'Keep dinner comfortable: pair 1 bowl of rice or 2 rotis with a clear protein (dal, paneer, curd, eggs, or chicken) and vegetables, and try to finish 2 hours before sleep.'
    );
  }

  if (/\b(belly fat|spot reduce|stubborn fat|not losing weight|plateau|why am i not losing)\b/.test(q)) {
    return (
      'You cannot spot-reduce fat from one area, but overall fat loss reliably trims waist size over weeks. If the scale stalls:\n' +
      '1. Check hidden calories (cooking oil, ghee, sauces, sugary tea/coffee, handfuls of snacks).\n' +
      `2. Keep protein near ${targets.protein}g and fiber near ${targets.fiber}g to control hunger.\n` +
      `3. Keep daily steps steady (~${targets.steps.toLocaleString()}) and sleep 7+ hours — water retention from poor sleep or salty meals often hides real fat loss for a few days.`
    );
  }

  if (/\b(craving|cravings|sweet tooth|always hungry|feel hungry)\b/.test(q)) {
    return (
      'To calm cravings without starving yourself:\n' +
      '• Drink a glass of water first and wait 10 minutes.\n' +
      '• Eat a high-protein, high-volume snack (Greek yogurt + berries, roasted chana, boiled eggs, or an apple with peanut butter).\n' +
      '• Avoid skipping meals — going too long without protein usually triggers late-day sugar cravings.'
    );
  }

  if (/\b(coffee|caffeine|tea|chai|green tea)\b/.test(q)) {
    return (
      'Black coffee and unsweetened tea/green tea are very low calorie (~2 kcal) and can boost alertness before workouts. ' +
      'Just watch added sugar and heavy creamers in lattes or multiple cups of sweet chai, and try to keep caffeine 8+ hours before bedtime.'
    );
  }

  // 6. Food-specific basic questions ("is maggi healthy", "calories in banana", "is paneer good")
  const foodReply = tryFoodQuestionLookup(q);
  if (foodReply) return foodReply;

  // 7. Full-day diet plan / meal plan
  if (/\b(diet plan|meal plan|full day|whole day|what to eat in a day|daily menu)\b/.test(q)) {
    const plan = vegOnly
      ? [
          `• Breakfast: Rolled oats (45g) + 200g curd/Greek yogurt + chia & almonds (~420 kcal, 24g protein)`,
          `• Lunch: 2 whole-wheat rotis + 1 bowl rajma/dal + 100g paneer bhurji + salad (~620 kcal, 34g protein)`,
          `• Snack: 1 apple or banana + roasted peanuts/sprouts (~220 kcal, 9g protein)`,
          `• Dinner: Moong dal chilla (2) or soya chunks curry + brown rice + veggies (~520 kcal, 32g protein)`,
        ]
      : [
          `• Breakfast: 2 whole eggs + 2 egg whites omelette + 2 whole-wheat toast + fruit (~420 kcal, 28g protein)`,
          `• Lunch: 150g grilled/tandoori chicken + 1 bowl dal/rice + kachumber salad (~620 kcal, 46g protein)`,
          `• Snack: 150g Greek yogurt or whey scoop + berries/almonds (~240 kcal, 24g protein)`,
          `• Dinner: Paneer/tofu stir-fry or fish curry + 2 rotis/quinoa + veggies (~540 kcal, 36g protein)`,
        ];
    return (
      `Sample ${vegOnly ? 'vegetarian ' : ''}day aligned with your ${targets.calories} kcal / ${targets.protein}g protein target:\n` +
      plan.join('\n') +
      `\n\nAdjust rice/roti/oil portions to hit your exact ${targets.calories} kcal target.`
    );
  }

  // 8. Pre-workout / post-workout nutrition
  if (/\b(pre[- ]?workout|before workout|before gym|post[- ]?workout|after workout|after gym)\b/.test(q)) {
    return (
      'Workout fueling basics:\n' +
      '• Before workout (45–60 min prior): easy carbs + light protein — e.g. 1 banana + black coffee, or 2 whole-wheat toast with peanut butter.\n' +
      '• After workout (within 1–2 hrs): 25–40g protein + carbs — e.g. whey shake + fruit, chicken & rice, paneer/tofu + roti, or Greek yogurt bowl.'
    );
  }

  // 9. Vegetarian / best protein or fiber sources
  if (/\b(veg protein|vegetarian protein|vegan protein|best protein|high protein food|sources of protein)\b/.test(q)) {
    return (
      'Top high-protein options:\n' +
      '• Vegetarian: Paneer (18.5g/100g), Soya chunks (17.5g cooked/100g), Greek yogurt (10g/100g), Tofu, Besan chilla, Moong sprouts, Dal + Rice, Whey protein.\n' +
      '• Non-veg: Chicken breast (31g/100g), Tandoori chicken, Salmon/Tuna, Whole eggs (6.5g each) & Egg whites.'
    );
  }

  // 10. Body formula / calorie / macro calculation explanation
  if (/\b(formula|bmr|tdee|bmi|calculate|target|targets|nutrient|micronutrient)\b/.test(q)) {
    return (
      `Your daily targets are built using official clinical formulas:\n` +
      `• BMR (${targets.equation}): ${targets.bmr} kcal/day\n` +
      `• TDEE (× activity factor): ${targets.tdee} kcal/day\n` +
      `• Goal Target (${goal}): ${targets.calories} kcal/day\n` +
      `• Macros: ${targets.protein}g protein (${targets.proteinPerKg} g/kg), ${targets.fat}g fat, ${targets.carbs}g carbs\n` +
      `• Daily Guardrails: ${targets.fiber}g fiber (14g/1,000 kcal), <${targets.sugarLimit}g sugar (<10% kcal), <${targets.sodiumLimit}mg sodium, ${(targets.waterMl / 1000).toFixed(1)}L water\n` +
      `• BMI: ${targets.bmi} (${targets.bmiCategory}; healthy range ${targets.healthyWeightRangeKg[0]}–${targets.healthyWeightRangeKg[1]} kg)`
    );
  }

  // 11. Review / snapshot / how am I doing today
  if (/\b(review|summary|how am i doing|snapshot|today|status|audit)\b/.test(q)) {
    const flags: string[] = [];
    if (proteinRem > 25) flags.push(`you still need ~${proteinRem}g protein`);
    if (fiberRem > 8) flags.push(`fiber is low (${fiber}/${targets.fiber}g)`);
    if (sugar > targets.sugarLimit) flags.push(`sugar is high (${sugar}g vs <${targets.sugarLimit}g limit)`);
    if (sodium > targets.sodiumLimit) flags.push(`sodium crossed ${targets.sodiumLimit}mg (${sodium}mg)`);
    if (waterRem >= 750) flags.push(`drink ~${waterRem} ml more water`);
    if (stepRem > 1500) flags.push(`${stepRem.toLocaleString()} steps left (~${Math.ceil(stepRem / 120)} min walk)`);

    const calLine =
      calRem >= 0
        ? `${eaten} / ${targets.calories} kcal eaten (${calRem} kcal remaining)`
        : `${eaten} / ${targets.calories} kcal (${Math.abs(calRem)} kcal over target)`;

    return (
      `Today's Snapshot:\n` +
      `• Calories: ${calLine}\n` +
      `• Macros: ${protein}/${targets.protein}g P · ${carbs}/${targets.carbs}g C · ${fat}/${targets.fat}g F · ${fiber}/${targets.fiber}g Fiber\n` +
      `• Activity & Recovery: ${steps.toLocaleString()}/${targets.steps.toLocaleString()} steps · ${(waterMl / 1000).toFixed(1)}/${(targets.waterMl / 1000).toFixed(1)}L water${sleepHours ? ` · ${sleepHours}h sleep` : ''}\n` +
      `• Meals (${meals.length}): ${mealNames.length ? mealNames.join(', ') : 'none logged yet'}\n\n` +
      (flags.length
        ? `Best next focus: ${flags.slice(0, 3).join('; ')}.`
        : 'Everything is balanced right now — keep up the steady momentum!')
    );
  }

  // 12. Meal suggestions ("what should I eat next", dinner, lunch, breakfast, snack, options)
  if (
    /\b(eat|meal|dinner|lunch|breakfast|snack|hungry|recipe|food|dish|suggest)\b/.test(q) ||
    (isFollowUp && /eat|meal|protein|kcal|options|yogurt|paneer|chicken|dal/.test(lastAssistant))
  ) {
    const budgetMatch = q.match(/under\s+(\d{2,4})/);
    const maxKcal = budgetMatch ? parseInt(budgetMatch[1], 10) : Math.max(250, Math.min(700, calRem > 120 ? calRem : 400));
    const needProtein = proteinRem > 15;

    if (calRem < 0) {
      return (
        `You are ${Math.abs(calRem)} kcal above your ${targets.calories} kcal target today, so if you are still genuinely hungry, keep it light (~180–250 kcal) and protein-first:\n` +
        `• 150g plain Greek yogurt or curd + cucumber/berries (~120 kcal, 15g protein)\n` +
        `• Clear vegetable soup + 2 boiled egg whites or 80g tofu (~160 kcal, 16g protein)\n` +
        `Add a relaxed 15–20 min walk tonight — no stress, tomorrow starts fresh.`
      );
    }

    const vegOptions = [
      `• Paneer / Tofu Bhurji (120g) + 1 whole-wheat roti + cucumber salad (~420 kcal, 26g protein, 6g fiber)`,
      `• Moong Dal Chilla (2) stuffed with 60g paneer + mint chutney (~380 kcal, 24g protein)`,
      `• Greek Yogurt (200g) + 30g rolled oats + chia seeds + berries (~330 kcal, 24g protein, 7g fiber)`,
      `• Rajma or Chole (1 bowl) + 100g brown rice + sautéed veggies (~440 kcal, 18g protein, 10g fiber)`,
    ];
    const mixedOptions = [
      `• Tandoori chicken (150g) + 1 cup brown rice + kachumber salad (~460 kcal, 40g protein)`,
      `• 2 whole eggs + 3 egg whites omelette + 2 whole-wheat toast (~360 kcal, 29g protein)`,
      `• Grilled salmon or chicken bowl with quinoa & broccoli (~450 kcal, 38g protein, 6g fiber)`,
      `• Whey scoop (30g) + 1 banana + 1 tbsp peanut butter smoothie (~310 kcal, 28g protein)`,
    ];

    const rawPicks = vegOnly ? vegOptions : [...mixedOptions.slice(0, 2), ...vegOptions.slice(0, 2)];
    const safePicks = rawPicks.filter((line) => !hasAllergen(line, allergies));
    const picks =
      safePicks.length > 0
        ? safePicks
        : [
            '• Steamed rice or quinoa + sautéed vegetables + chickpeas or lentils (verify seasoning for your allergens)',
            '• Fresh fruit bowl + roasted seeds (sunflower/pumpkin) tailored to your dietary preferences',
          ];
    const header = needProtein
      ? `You have ${calRem} kcal and ${proteinRem}g protein remaining (aiming around ~${maxKcal} kcal for this meal):`
      : `You have ${calRem} kcal remaining today. Balanced picks around ~${maxKcal} kcal:`;

    const allergyNote = allergies.length
      ? `\n\nFiltered for your listed allergies (${allergies.join(', ')}). Always verify food labels.`
      : '';
    return `${header}\n${picks.join('\n')}${allergyNote}\n\nInformational guidance only — not medical advice.`;
  }

  // 13. Protein, macros, fiber, sugar, sodium
  if (/\b(protein|macro|macros|carb|carbs|fat|fiber|sugar|sodium|salt)\b/.test(q)) {
    if (q.includes('sodium') || q.includes('salt')) {
      return (
        `Today's sodium is ${sodium}mg against the ${targets.sodiumLimit}mg AHA/WHO daily cap. ` +
        (sodium > 1800
          ? 'Keep dinner focused on fresh home-cooked ingredients, avoid packaged sauces/noodles, and drink extra water with potassium-rich foods like banana, spinach, or curd.'
          : 'You are in a healthy sodium range today.')
      );
    }
    if (q.includes('sugar')) {
      return (
        `You have had ${sugar}g sugar today (WHO guideline: under ${targets.sugarLimit}g). ` +
        'Most hidden sugars come from sweetened drinks, biscuits, and flavored yogurts — pairing carbs with protein/fiber keeps energy steady.'
      );
    }
    if (q.includes('fiber')) {
      return (
        `You have ${fiber} / ${targets.fiber}g fiber today (IOM formula: 14g per 1,000 kcal). ` +
        'Easy fiber boosters: oats, chia seeds, rajma/chole, dal, broccoli, apple, or whole-wheat roti.'
      );
    }
    return (
      `Macro check today:\n` +
      `• Protein: ${protein} / ${targets.protein}g (${proteinRem}g left — target is ${targets.proteinPerKg}g/kg)\n` +
      `• Carbs: ${carbs} / ${targets.carbs}g · Fat: ${fat} / ${targets.fat}g · Fiber: ${fiber} / ${targets.fiber}g\n\n` +
      `Easy +25g protein boosters: 150g tandoori chicken, 100g paneer, 1 cup Greek yogurt + almonds, 200g soya chunks/tofu, or 1 scoop whey.`
    );
  }

  // 14. Workout / exercise / training
  if (/\b(workout|exercise|training|gym|lift|strength|muscle|routine|cardio|abs|hiit)\b/.test(q)) {
    const minutesMatch = q.match(/(\d{2})\s*min/);
    const mins = minutesMatch ? parseInt(minutesMatch[1], 10) : 25;
    if (isGym) {
      return (
        `Here is a crisp ${mins}-minute gym session matched to your ${eaten} kcal fuel today:\n` +
        `1. Goblet Squat or Leg Press — 3 × 8–10 (90s rest)\n` +
        `2. Incline Dumbbell Press — 3 × 8–10 (90s rest)\n` +
        `3. Seated Cable Row or Lat Pulldown — 3 × 10–12 (75s rest)\n` +
        `4. Overhead Dumbbell Press — 2 × 10\n` +
        `5. Finisher: 10 min brisk incline walk (10% grade, 4.5 km/h)\n\n` +
        `Leave 1–2 solid reps in reserve and hit ~30g protein within 2 hours after.`
      );
    }
    return (
      `Here is a joint-friendly ${mins}-minute home routine (no gym needed):\n` +
      `• Repeat 3 rounds (60s rest between rounds):\n` +
      `  1. Chair or bodyweight squats × 12\n` +
      `  2. Wall or incline push-ups × 10\n` +
      `  3. Glute bridges × 12\n` +
      `  4. Brisk marching in place × 45s\n` +
      `• Finish with a ${Math.max(10, Math.min(20, Math.ceil(stepRem / 120)))}-minute walk.`
    );
  }

  // 15. Steps / walking / calories burned
  if (/\b(step|steps|walk|walking|burn|burned|overeat|ate too much|over|calorie|calories)\b/.test(q)) {
    if (q.includes('calorie') || q.includes('overeat') || q.includes('ate too much')) {
      return calRem < 0
        ? `You are ${Math.abs(calRem)} kcal over your ${targets.calories} kcal goal today. No guilt needed — take an easy ${Math.max(15, Math.ceil(Math.abs(calRem) / 8))}-minute walk and return to your normal meals tomorrow.`
        : `You have eaten ${eaten} of ${targets.calories} kcal today (${calRem} kcal remaining).`;
    }
    return stepRem === 0
      ? `You crushed your ${targets.steps.toLocaleString()}-step target today (${steps.toLocaleString()} steps logged)! Extra walking is purely bonus.`
      : `You are at ${steps.toLocaleString()} / ${targets.steps.toLocaleString()} steps (${stepRem.toLocaleString()} to go). ` +
          `That is roughly ${Math.ceil(stepRem / 115)} minutes of comfortable walking — even two 10-minute walks after meals will knock it out.`;
  }

  // 16. Hydration & sleep
  if (/\b(water|hydrat|drink|sleep|tired|fatigue|recovery)\b/.test(q)) {
    return (
      `Hydration & Recovery check:\n` +
      `• Water: ${(waterMl / 1000).toFixed(2)}L / ${(targets.waterMl / 1000).toFixed(2)}L (EFSA 35 ml/kg formula${isGym ? ' + 500ml training buffer' : ''}). ` +
      (waterRem > 0 ? `Sip ~${waterRem} ml across the rest of the day.\n` : 'Target reached!\n') +
      `• Sleep: ${sleepHours ? `${sleepHours} hrs logged today.` : 'Not logged yet.'} Aim for 7–8.5 hrs — poor sleep raises hunger hormones the next day.`
    );
  }

  // 17. Weight loss / gain / plateau / weekly trend
  if (/\b(weight|lose|gain|bulk|cut|scale|trend|week|healthy)\b/.test(q)) {
    const weights = ctx.recentLogs.filter((l) => l.weight_kg != null);
    const trendStr =
      weights.length >= 2
        ? `Your recent trend is ${weights[0].weight_kg} kg -> ${weights[weights.length - 1].weight_kg} kg across ${weights.length} weigh-ins.`
        : weightKg
          ? `Current weight is ${weightKg} kg (BMI ${targets.bmi}, ${targets.bmiCategory}).`
          : 'Log your weight 2–3 mornings a week after waking to see a clean trend.';

    return (
      `${trendStr}\n\n` +
      (goal === 'lose'
        ? deficit > 0
          ? `For steady fat loss at ${targets.calories} kcal/day (${deficit} kcal below TDEE${isAdolescent ? ', growth-safe' : ''}), focus on ${targets.protein}g protein + ${targets.fiber}g fiber and judge progress by weekly averages rather than single-day fluctuations.`
          : `Your calorie target is at the safety floor for your age (${targets.calories} kcal/day). Focus on ${targets.protein}g protein + ${targets.fiber}g fiber and steady habits rather than restricting further.`
        : goal === 'gain'
          ? `For lean muscle gain at ${targets.calories} kcal/day (+300 kcal surplus), keep protein steady at ${targets.protein}g and progress gradually in training.`
          : `For maintenance around ${targets.calories} kcal/day, stay within ±150 kcal of target and keep steps steady.`)
    );
  }

  // 18. Label / food quality questions
  if (/\b(label|grade|additive|palm oil|maida|good for me|bad for me)\b/.test(q)) {
    return (
      'When checking any food or label, watch 4 key signals:\n' +
      '1. Protein & Fiber vs. Sugar: aim for >=5g fiber or >=10g protein per serving, and <10g added sugar.\n' +
      '2. Sodium: >500mg in a single snack uses more than 20% of the 2,300mg daily upper limit (aim under 1,500mg where possible).\n' +
      '3. Fats: avoid hydrogenated/trans fats and limit heavy palm-oil snacks.\n' +
      '4. First 3 ingredients: they make up most of the packet! Try the Label Check tab to scan any packet.'
    );
  }

  // 19. Context-aware helpful fallback
  return (
    `Here is where your day stands (${eaten}/${targets.calories} kcal, ${protein}/${targets.protein}g protein, ${steps.toLocaleString()}/${targets.steps.toLocaleString()} steps):\n` +
    (calRem > 150 && proteinRem > 20
      ? `• Best next move: aim for a meal with ~${Math.min(40, proteinRem)}g protein inside your remaining ${calRem} kcal budget.\n`
      : calRem < 0
        ? `• Best next move: you are ${Math.abs(calRem)} kcal over today — take a ${Math.max(15, Math.ceil(Math.abs(calRem) / 8))}-minute walk and keep tomorrow normal.\n`
        : '• Best next move: your calories are on track — focus on water, fiber, and hitting your steps.\n') +
    'Try asking things like "How many calories should I eat?", "Is Maggi healthy?", "Give me a vegetarian diet plan", "Best veg protein sources", or "Why am I not losing weight?".'
  );
}

export interface CoachQuotaInfo {
  used: number;
  limit: number;
  remaining: number;
  plan?: 'free' | 'pro';
}

export async function askCoach(
  question: string,
  history: CoachMessage[],
  ctx: CoachContext,
): Promise<{ reply: string; mode: 'local' | 'groq'; quota?: CoachQuotaInfo; quotaExceeded?: boolean }> {
  try {
    const targets = computeTargetsFromProfile(ctx.profile);
    const eaten = Math.round(ctx.todayMeals.reduce((s, m) => s + Number(m.calories), 0));
    const protein = Math.round(ctx.todayMeals.reduce((s, m) => s + Number(m.protein_g), 0));
    const carbs = Math.round(ctx.todayMeals.reduce((s, m) => s + Number(m.carbs_g), 0));
    const fat = Math.round(ctx.todayMeals.reduce((s, m) => s + Number(m.fat_g), 0));
    const aiConsent = Boolean(ctx.profile?.ai_consent);

    const res = await fetch('/api/coach', {
      method: 'POST',
      credentials: 'same-origin',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        messages: [...history.slice(-8), { role: 'user', content: question }],
        context: {
          aiConsent,
          dietaryPreference: ctx.profile?.dietary_preference ?? 'none',
          allergies: ctx.profile?.allergies ?? [],
          trackType: ctx.profile?.track_type,
          goal: ctx.profile?.goal,
          calorieGoal: targets.calories,
          stepGoal: targets.steps,
          ...(aiConsent
            ? {
                today: {
                  calories: eaten,
                  protein,
                  carbs,
                  fat,
                  steps: ctx.todayLog?.steps ?? 0,
                  waterMl: ctx.todayLog?.water_ml ?? 0,
                  meals: ctx.todayMeals.slice(0, 10).map((m) => ({
                    name: m.name,
                    calories: m.calories,
                    protein: m.protein_g,
                    grade: m.safety_grade,
                  })),
                },
              }
            : {}),
        },
      }),
    });

    if (res.status === 429) {
      const errJson = (await res.json()) as { error?: string; quota?: CoachQuotaInfo; plan?: 'free' | 'pro' };
      return {
        reply: errJson.error || 'Daily AI Coach usage limit reached. Try again later or upgrade to Pro.',
        mode: 'local',
        quota: errJson.quota ? { ...errJson.quota, plan: errJson.plan } : undefined,
        quotaExceeded: true,
      };
    }

    if (res.ok) {
      const json = (await res.json()) as {
        mode?: string;
        reply?: string | null;
        quota?: CoachQuotaInfo;
        plan?: 'free' | 'pro';
      };
      const quota = json.quota ? { ...json.quota, plan: json.plan } : undefined;
      if (json.mode === 'groq' && typeof json.reply === 'string' && json.reply.trim()) {
        return { reply: json.reply.trim(), mode: 'groq', quota };
      }
      return {
        reply: buildSmartLocalReply(question, history, ctx),
        mode: 'local',
        quota,
      };
    }
  } catch {
    // Seamlessly fall back to Smart Local Coach
  }

  return {
    reply: buildSmartLocalReply(question, history, ctx),
    mode: 'local',
  };
}
