import type { FoodProduct, Profile } from './types';
import { computeTargetsFromProfile } from './nutrition';

export interface ProductInstructionCard {
  id: string;
  category: 'portion' | 'pairing' | 'ingredients' | 'timing';
  tone: 'emerald' | 'amber' | 'rose' | 'sky';
  title: string;
  badge: string;
  instructions: string[];
}

export function buildProductInstructionCards(
  product: FoodProduct,
  profile: Profile | null,
): ProductInstructionCard[] {
  const targets = computeTargetsFromProfile(profile);
  const { calories, protein, carbs, fat, fiber, sugar, sodium } = product.perServing;
  const nameLower = `${product.name} ${product.brand ?? ''} ${product.ingredientsText ?? ''}`.toLowerCase();
  const notesJoined = product.safetyNotes.join(' ').toLowerCase();

  const calPct = Math.round((calories / Math.max(1, targets.calories)) * 100);
  const proteinPct = Math.round((protein / Math.max(1, targets.protein)) * 100);
  const sugarPct = Math.round((sugar / Math.max(1, targets.sugarLimit)) * 100);
  const sodiumPct = Math.round((sodium / Math.max(1, targets.sodiumLimit)) * 100);

  const cards: ProductInstructionCard[] = [];

  // 1. Portion & Daily Budget Instruction Card
  const isWhole = product.safetyGrade === 'A' || product.safetyGrade === 'B';
  const isCaution = product.safetyGrade === 'D' || product.safetyGrade === 'E';

  const portionInstructions: string[] = [
    `This serving uses ~${calPct}% of your ${targets.calories} kcal daily target and supplies ${proteinPct}% of your ${targets.protein}g protein goal.`,
  ];

  if (sugar > 12 || sugarPct >= 30) {
    portionInstructions.push(
      `Contains ${sugar}g sugar (${sugarPct}% of your WHO ${targets.sugarLimit}g daily limit). Stick to 1 measured serving and avoid pairing with sweetened drinks.`,
    );
  }
  if (sodiumPct >= 20) {
    portionInstructions.push(
      `High sodium: ${sodium}mg is about ${sodiumPct}% of the ${targets.sodiumLimit}mg daily upper limit (aim closer to ${targets.sodiumOptimal}mg where possible). Balance the day with lightly salted meals and drink water.`,
    );
  }
  if (calories >= 450 && profile?.goal === 'lose') {
    portionInstructions.push(
      'Calorie-dense for a fat-loss goal — split into two smaller sittings or balance with a light, vegetable-rich dinner.',
    );
  } else if (isWhole) {
    portionInstructions.push(
      'Nutrient-dense everyday staple — fits cleanly into your daily plan without extra restrictions.',
    );
  } else if (portionInstructions.length === 1) {
    portionInstructions.push(
      `Moderate profile (${Math.round(protein)}g protein, ${Math.round(fiber)}g fiber). Enjoy within your daily calorie budget.`,
    );
  }

  cards.push({
    id: 'portion',
    category: 'portion',
    tone: isCaution ? 'rose' : isWhole ? 'emerald' : 'amber',
    title: 'Portion & Budget Instruction',
    badge: isCaution ? 'Occasional Treat' : isWhole ? 'Everyday Staple' : 'Smart Moderation',
    instructions: portionInstructions,
  });

  // 2. Product-Specific Prep & Pairing Instruction Card
  const pairingInstructions: string[] = [];

  if (/noodle|maggi|ramen|instant/i.test(nameLower)) {
    pairingInstructions.push(
      'Use 50–70% of the seasoning sachet to cut sodium by roughly 30–40% without losing flavor.',
      'Boost satiety by tossing in 1–2 boiled eggs, 60g paneer/tofu, and a handful of peas or spinach.',
    );
  } else if (/biscuit|cookie|oreo|parle|cake|chocolate|jamun|jalebi|ladoo|ice cream|soda|cola/i.test(nameLower)) {
    pairingInstructions.push(
      'Have this right after a balanced meal rather than on an empty stomach — protein and fiber slow down the blood-sugar spike.',
      'Pre-portion into a small bowl instead of eating directly from the packet or box.',
    );
  } else if (/rice|biryani|pasta|bread|dosa|idli|poha|upma/i.test(nameLower) && protein < 12) {
    pairingInstructions.push(
      `Low protein on its own (${protein}g). Pair with curd/Greek yogurt, dal, boiled eggs, paneer, or grilled chicken (+15–25g protein).`,
      'Add a side of raw cucumber, tomato, or sautéed vegetables to increase meal volume and fiber.',
    );
  } else if (/fried|samosa|pakora|bhature|vada|chips|bhujia|kurkure|fries/i.test(nameLower)) {
    pairingInstructions.push(
      'Deep-fried fats digest slowly — keep the rest of the day low in added oils/ghee.',
      'Pair with mint chutney or plain curd instead of sugary ketchup to keep total sugar low.',
    );
  } else if (protein >= 18) {
    pairingInstructions.push(
      `Strong protein anchor (${protein}g). Ideal within 1–2 hours after training or as your breakfast/lunch centerpiece.`,
      fiber < 3
        ? 'Low in fiber on its own — pair with whole grains, greens, or fruit for digestive balance.'
        : 'Great protein-to-fiber balance for sustained fullness.',
    );
  } else if (/oats|muesli|cereal|yogurt|milk/i.test(nameLower)) {
    pairingInstructions.push(
      'Top with nuts, chia seeds, or berries to add healthy omega fats and steady morning energy.',
      sugar > 10
        ? 'Already sweetened — skip extra honey or sugar.'
        : 'Naturally low in sugar; cinnamon or fresh fruit works great for flavor.',
    );
  } else if (fat > 20 && carbs < 10) {
    pairingInstructions.push(
      'Energy-dense healthy fat source — use a measuring spoon (1 tbsp or 1 small handful) so hidden calories do not stack up.',
    );
  } else {
    pairingInstructions.push(
      carbs > 35 && fiber < 3
        ? 'Mostly fast carbs — pair with a lean protein or fibrous vegetable side to stay full longer.'
        : 'Works well alongside a colorful vegetable side and steady hydration.',
      profile?.track_type === 'gym'
        ? 'If eating pre-workout, allow 45–60 minutes before lifting for comfortable digestion.'
        : 'Eat slowly without screens for 10–15 minutes to register fullness cues.',
    );
  }

  cards.push({
    id: 'pairing',
    category: 'pairing',
    tone: 'sky',
    title: 'How to Prepare & Pair This',
    badge: 'Product Guide',
    instructions: pairingInstructions,
  });

  // 3. Ingredients, Additives & Processing Instruction Card
  const ingredientInstructions: string[] = [];
  if (product.additives.length > 0) {
    ingredientInstructions.push(
      `Contains ${product.additives.length} listed food additive${product.additives.length > 1 ? 's' : ''} (${product.additives.slice(0, 4).join(', ').toUpperCase()}).`,
    );
  }
  if (/palm|palmolein/.test(nameLower) || /palm oil/.test(notesJoined)) {
    ingredientInstructions.push('Uses palm oil (higher in saturated fat) — keep frequency to a few times a week.');
  }
  if (/maida|refined/.test(nameLower) || /maida|refined/.test(notesJoined)) {
    ingredientInstructions.push('Made primarily with refined flour (low natural bran/fiber); prefer whole-grain versions when available.');
  }
  if (/hydrogenated|trans/.test(nameLower) || /hydrogenated|trans/.test(notesJoined)) {
    ingredientInstructions.push('Watch out: hydrogenated / trans fats should be avoided whenever possible for heart health.');
  }
  if (product.novaGroup === 4) {
    ingredientInstructions.push('NOVA Group 4 (ultra-processed): convenient occasionally, best kept under 20% of weekly calories.');
  } else if (product.novaGroup === 1) {
    ingredientInstructions.push('NOVA Group 1 (unprocessed or minimally processed whole food) — top tier for long-term metabolic health.');
  }

  if (ingredientInstructions.length === 0) {
    ingredientInstructions.push(
      ...product.safetyNotes.slice(0, 2),
      fiber >= 4
        ? `Provides ${fiber}g fiber toward your ${targets.fiber}g daily IOM target.`
        : 'Check the packet ingredient list order: the first 3 ingredients make up most of the food.',
    );
  }

  cards.push({
    id: 'ingredients',
    category: 'ingredients',
    tone:
      product.additives.length > 2 || /hydrogenated|banned|carcinogen|hyperactivity/i.test(notesJoined)
        ? 'rose'
        : product.novaGroup === 1 || fiber >= 4
          ? 'emerald'
          : 'amber',
    title: 'Label & Safety Breakdown',
    badge: product.source || 'Label Analysis',
    instructions: ingredientInstructions,
  });

  // 4. Ideal Timing & Storage/Habit Tip Card
  const timingInstructions: string[] = [];
  if (sugar > 15 || calories > 450) {
    timingInstructions.push('Best window: midday or around active hours when your muscles use glucose efficiently.');
    timingInstructions.push('Avoid right before bedtime if you notice sluggish sleep or reflux after heavy snacks.');
  } else if (protein >= 15) {
    timingInstructions.push('Best window: breakfast, lunch, or post-workout to support muscle protein synthesis.');
  } else {
    timingInstructions.push('Flexible timing: fits morning, midday, or light evening meals.');
  }
  timingInstructions.push(
    profile?.track_type === 'gym'
      ? 'Gym tip: aim for 25–40g total protein per main meal across 3–4 meals.'
      : 'Habit tip: a 10-minute post-meal walk significantly smooths post-meal blood sugar.',
  );

  cards.push({
    id: 'timing',
    category: 'timing',
    tone: 'emerald',
    title: 'Timing & Habit Guidance',
    badge: profile?.track_type === 'gym' ? 'Training Fit' : 'Daily Wellness',
    instructions: timingInstructions,
  });

  return cards;
}
