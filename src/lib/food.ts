import type { FoodProduct, SafetyGrade } from './types';
import { searchLocal, type FoodCategory } from './foodDb';

// ---------------------------------------------------------------------------
// Unified Global Food Search & Barcode Lookup:
// 1. Curated Local Verified DB (instant, zero latency, offline-proof)
// 2. Open Food Facts Search-a-licious API (3M+ global packaged products)
// 3. USDA FoodData Central via server-side proxy (/api/food, disabled if unconfigured)
// ---------------------------------------------------------------------------

export function sanitizeImageUrl(raw: string | null | undefined): string | null {
  if (!raw || typeof raw !== 'string') return null;
  try {
    const parsed = new URL(raw.trim());
    return parsed.protocol === 'https:' ? parsed.toString() : null;
  } catch {
    return null;
  }
}

export { computeTargets, computeTargetsFromProfile, estimateCaloriesBurned } from './nutrition';

interface OffNutriments {
  'energy-kcal_100g'?: number;
  'energy-kj_100g'?: number;
  proteins_100g?: number;
  carbohydrates_100g?: number;
  fat_100g?: number;
  'saturated-fat_100g'?: number;
  fiber_100g?: number;
  sugars_100g?: number;
  sodium_100g?: number; // grams
  salt_100g?: number; // grams
}

interface OffProduct {
  code?: string;
  product_name?: string;
  product_name_en?: string;
  brands?: string | string[];
  serving_quantity?: number | string;
  serving_size?: string;
  nutriments?: OffNutriments | null;
  ingredients_text?: string;
  ingredients_analysis_tags?: string[];
  additives_tags?: string[];
  image_small_url?: string;
  image_front_small_url?: string;
  nutrition_grades?: string;
  nutriscore_grade?: string;
  nova_group?: number;
}

interface UsdaFood {
  fdcId: number;
  description: string;
  brandOwner?: string;
  brandName?: string;
  gtinUpc?: string;
  servingSize?: number;
  servingSizeUnit?: string;
  ingredients?: string;
  foodNutrients?: {
    nutrientName?: string;
    nutrientNumber?: string;
    value?: number;
    unitName?: string;
  }[];
}

export const RISKY_ADDITIVES: Record<string, string> = {
  e102: 'Tartrazine (E102) — synthetic yellow dye linked to hyperactivity concerns',
  e110: 'Sunset Yellow (E110) — synthetic dye linked to hyperactivity concerns',
  e124: 'Ponceau 4R (E124) — synthetic red dye restricted in several countries',
  e211: 'Sodium Benzoate (E211) — preservative; can form trace benzene with vitamin C',
  e250: 'Sodium Nitrite (E250) — processed-meat preservative (WHO Group 1 risk context)',
  e251: 'Sodium Nitrate (E251) — processed-meat preservative',
  e320: 'BHA (E320) — synthetic antioxidant with caution flags',
  e321: 'BHT (E321) — synthetic antioxidant with caution flags',
  e951: 'Aspartame (E951) — artificial sweetener',
  e950: 'Acesulfame K (E950) — artificial sweetener',
  e955: 'Sucralose (E955) — artificial sweetener',
  e621: 'MSG (E621) — flavor enhancer; sensitivity trigger for some people',
  e407: 'Carrageenan (E407) — thickener linked to digestive irritation in sensitive users',
  e150d: 'Caramel Color IV (E150d) — ammonium sulfite caramel coloring',
  e133: 'Brilliant Blue (E133) — synthetic blue dye',
  e129: 'Allura Red (E129) — synthetic dye linked to hyperactivity concerns',
  e171: 'Titanium Dioxide (E171) — banned as a food additive in the EU',
};

const GOOD_ANALYSIS = ['en:vegan', 'en:vegetarian', 'en:whole-grain', 'en:organic'];

// Expand common unspaced brand/food terms so global APIs return full matches
const COMPOUND_EXPANSIONS: [RegExp, string][] = [
  [/\bredbull\b/gi, 'red bull'],
  [/\bcocacola\b/gi, 'coca cola'],
  [/\bkitkat\b/gi, 'kit kat'],
  [/\bpeanutbutter\b/gi, 'peanut butter'],
  [/\bgreedyogurt\b|\bgreekyogurt\b/gi, 'greek yogurt'],
  [/\bicecream\b/gi, 'ice cream'],
  [/\bproteinbar\b/gi, 'protein bar'],
  [/\bproteinshake\b/gi, 'protein shake'],
  [/\bcoldcoffee\b/gi, 'cold coffee'],
  [/\bdarkchocolate\b/gi, 'dark chocolate'],
  [/\benergy\s*drink\b/gi, 'energy drink'],
];

export function normalizeFoodQuery(raw: string): string {
  let q = raw.trim();
  for (const [pattern, replacement] of COMPOUND_EXPANSIONS) {
    q = q.replace(pattern, replacement);
  }
  return q;
}

function toNum(v: unknown): number {
  const n = typeof v === 'string' ? parseFloat(v) : (v as number);
  return Number.isFinite(n) ? n : 0;
}

function cleanBrand(brands: string | string[] | undefined): string | null {
  if (!brands) return null;
  const first = Array.isArray(brands) ? brands[0] : brands.split(',')[0];
  if (!first) return null;
  return first.replace(/^[a-z]{2}:/i, '').replace(/-/g, ' ').trim() || null;
}

async function fetchJson(url: string, timeoutMs = 9000): Promise<unknown> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, { signal: controller.signal });
    if (!res.ok) throw new Error(`Request failed (${res.status})`);
    return await res.json();
  } finally {
    clearTimeout(timer);
  }
}

export function gradeFromMetrics(params: {
  nutriScore?: string | null;
  additives?: string[];
  sugarPer100: number;
  sodiumMgPer100: number;
  satFatPer100: number;
  fiberPer100: number;
  proteinPer100: number;
}): SafetyGrade {
  let points = 0;
  switch ((params.nutriScore || '').toLowerCase()) {
    case 'a': break;
    case 'b': points += 1; break;
    case 'c': points += 2; break;
    case 'd': points += 3; break;
    case 'e': points += 4; break;
    default: points += 1.5;
  }
  const additives = params.additives ?? [];
  points += Math.min(2, Math.floor(additives.length / 3));
  if (params.sugarPer100 > 22) points += 1;
  else if (params.sugarPer100 > 12) points += 0.5;
  if (params.sodiumMgPer100 > 600) points += 1;
  if (params.satFatPer100 > 8) points += 1;
  if (additives.some((a) => RISKY_ADDITIVES[a])) points += 1;
  if (params.fiberPer100 >= 5) points -= 0.75;
  if (params.proteinPer100 >= 14) points -= 0.5;

  const clamped = Math.max(0, Math.min(4, Math.round(points)));
  return (['A', 'B', 'C', 'D', 'E'] as const)[clamped];
}

function mapOffProduct(off: OffProduct, barcode: string): FoodProduct | null {
  const n = off.nutriments;
  if (!n) return null;

  const kcalFromKj = n['energy-kj_100g'] ? toNum(n['energy-kj_100g']) / 4.184 : 0;
  const hasExplicitZeroKcal = n['energy-kcal_100g'] === 0;
  const sodiumG = n.sodium_100g != null ? toNum(n.sodium_100g) : toNum(n.salt_100g) / 2.5;

  const per100 = {
    calories: toNum(n['energy-kcal_100g']) || kcalFromKj,
    protein: toNum(n.proteins_100g),
    carbs: toNum(n.carbohydrates_100g),
    fat: toNum(n.fat_100g),
    satFat: toNum(n['saturated-fat_100g']),
    fiber: toNum(n.fiber_100g),
    sugar: toNum(n.sugars_100g),
    sodium: sodiumG * 1000,
  };

  const baseName = (off.product_name_en || off.product_name || '').trim();
  const brand = cleanBrand(off.brands);
  if (!baseName && !brand) return null;

  const hasAnyNutrition =
    hasExplicitZeroKcal ||
    per100.calories > 0 ||
    per100.carbs > 0 ||
    per100.fat > 0 ||
    per100.protein > 0 ||
    per100.sugar > 0 ||
    per100.sodium > 0;
  if (!hasAnyNutrition) return null;

  let servingG = toNum(off.serving_quantity);
  if (!servingG || servingG <= 0) {
    const m = (off.serving_size || '').match(/([\d.]+)\s*(?:g|ml)/i);
    servingG = m ? parseFloat(m[1]) : 100;
  }

  const factor = servingG / 100;
  const additives = (off.additives_tags || []).map((t) => t.replace('en:', '').toLowerCase());
  const risky = additives.filter((a) => RISKY_ADDITIVES[a]).map((a) => RISKY_ADDITIVES[a]);
  const notes: string[] = [...risky];

  const tags = off.ingredients_analysis_tags || [];
  if (tags.includes('en:palm-oil')) notes.push('Contains palm oil');
  if (tags.includes('en:high-fructose-corn-syrup')) notes.push('Contains high-fructose corn syrup');
  if (per100.sugar > 22) notes.push(`Very high in sugar (${Math.round(per100.sugar)}g per 100g)`);
  else if (per100.sugar > 10) notes.push(`High in sugar (${Math.round(per100.sugar)}g per 100g)`);
  if (per100.sodium > 600) notes.push(`High in sodium (${Math.round(per100.sodium)}mg per 100g)`);
  if (per100.satFat > 8) notes.push(`High saturated fat (${per100.satFat.toFixed(1)}g per 100g)`);
  if (per100.fiber >= 5) notes.push(`Good fiber source (${per100.fiber.toFixed(1)}g per 100g)`);
  if (per100.protein >= 12) notes.push(`Good protein density (${per100.protein.toFixed(1)}g per 100g)`);
  if (tags.some((t) => GOOD_ANALYSIS.includes(t))) notes.push('Plant-friendly or organic-tagged ingredients');
  if (!notes.length) notes.push('Global Open Food Facts verified product');

  const rawGrade = (off.nutriscore_grade || off.nutrition_grades || '').toLowerCase();
  const nutriscore = ['a', 'b', 'c', 'd', 'e'].includes(rawGrade) ? rawGrade.toUpperCase() : null;

  const displayName =
    brand && baseName && !baseName.toLowerCase().includes(brand.toLowerCase())
      ? `${brand} — ${baseName}`
      : baseName || brand || 'Unknown product';

  const missingNutrients: string[] = [];
  if (n.fiber_100g == null) missingNutrients.push('fiber');
  if (n.sugars_100g == null) missingNutrients.push('sugar');
  if (n.sodium_100g == null && n.salt_100g == null) missingNutrients.push('sodium');

  return {
    name: displayName,
    brand,
    barcode,
    servingG: Math.round(servingG),
    servingLabel: off.serving_size || `${Math.round(servingG)}g`,
    category: 'packaged',
    source: 'Open Food Facts',
    isEstimated: missingNutrients.length > 0,
    missingNutrients,
    perServing: {
      calories: Math.round(per100.calories * factor),
      protein: Math.round(per100.protein * factor * 10) / 10,
      carbs: Math.round(per100.carbs * factor * 10) / 10,
      fat: Math.round(per100.fat * factor * 10) / 10,
      fiber: Math.round(per100.fiber * factor * 10) / 10,
      sugar: Math.round(per100.sugar * factor * 10) / 10,
      sodium: Math.round(per100.sodium * factor),
    },
    nutriScore: nutriscore,
    novaGroup: off.nova_group ?? null,
    ingredientsText: off.ingredients_text || null,
    additives,
    safetyGrade: gradeFromMetrics({
      nutriScore: nutriscore,
      additives,
      sugarPer100: per100.sugar,
      sodiumMgPer100: per100.sodium,
      satFatPer100: per100.satFat || per100.fat * 0.35,
      fiberPer100: per100.fiber,
      proteinPer100: per100.protein,
    }),
    safetyNotes: notes,
    image: sanitizeImageUrl(off.image_front_small_url || off.image_small_url),
  };
}

function mapUsdaFood(item: UsdaFood): FoodProduct | null {
  const nutrients = item.foodNutrients || [];
  const getVal = (names: string[]): number | null => {
    for (const n of nutrients) {
      const label = (n.nutrientName || '').toLowerCase();
      if (names.some((k) => label.includes(k))) {
        return toNum(n.value);
      }
    }
    return null;
  };

  const calVal = getVal(['energy']);
  const calories = calVal ?? 0;
  const protein = getVal(['protein']) ?? 0;
  const carbs = getVal(['carbohydrate']) ?? 0;
  const fat = getVal(['total lipid', 'fat']) ?? 0;
  const fiberVal = getVal(['fiber']);
  const sugarVal = getVal(['sugars']);
  const sodiumVal = getVal(['sodium']);
  const fiber = fiberVal ?? 0;
  const sugar = sugarVal ?? 0;
  const sodium = sodiumVal ?? 0;
  const satFat = getVal(['fatty acids, total saturated', 'saturated']) ?? 0;
  const missingNutrients: string[] = [];
  if (fiberVal === null) missingNutrients.push('fiber');
  if (sugarVal === null) missingNutrients.push('sugar');
  if (sodiumVal === null) missingNutrients.push('sodium');

  if (!item.description || (calVal === null && protein <= 0 && carbs <= 0 && fat <= 0)) return null;

  const servingG = item.servingSize && item.servingSize > 0 ? Math.round(item.servingSize) : 100;
  const factor = servingG / 100;
  const notes: string[] = [];
  if (sugar > 22) notes.push(`High in sugar (${Math.round(sugar)}g per 100g)`);
  if (sodium > 600) notes.push(`High in sodium (${Math.round(sodium)}mg per 100g)`);
  if (fiber >= 5) notes.push(`Good fiber (${fiber.toFixed(1)}g per 100g)`);
  if (protein >= 15) notes.push(`Protein-dense (${protein.toFixed(1)}g per 100g)`);
  if (notes.length === 0) notes.push('Standardized USDA FoodData Central profile');

  const grade = gradeFromMetrics({
    sugarPer100: sugar,
    sodiumMgPer100: sodium,
    satFatPer100: satFat,
    fiberPer100: fiber,
    proteinPer100: protein,
  });

  const cleanName =
    item.description === item.description.toUpperCase()
      ? item.description.toLowerCase().replace(/\b\w/g, (c) => c.toUpperCase())
      : item.description;

  return {
    name: cleanName,
    brand: item.brandName || item.brandOwner || null,
    barcode: item.gtinUpc || `usda-${item.fdcId}`,
    servingG,
    servingLabel: `${servingG}${item.servingSizeUnit || 'g'}`,
    category: item.brandOwner ? 'packaged' : 'whole',
    source: 'USDA FoodData',
    isEstimated: missingNutrients.length > 0,
    missingNutrients,
    perServing: {
      calories: Math.round(calories * factor),
      protein: Math.round(protein * factor * 10) / 10,
      carbs: Math.round(carbs * factor * 10) / 10,
      fat: Math.round(fat * factor * 10) / 10,
      fiber: Math.round(fiber * factor * 10) / 10,
      sugar: Math.round(sugar * factor * 10) / 10,
      sodium: Math.round(sodium * factor),
    },
    nutriScore: null,
    ingredientsText: item.ingredients || null,
    additives: [],
    safetyGrade: grade,
    safetyNotes: notes,
    image: null,
  };
}

export async function lookupBarcode(barcode: string): Promise<FoodProduct | null> {
  const clean = barcode.replace(/\D/g, '');
  if (!clean) return null;
  try {
    const json = (await fetchJson(
      `https://world.openfoodfacts.org/api/v2/product/${clean}.json`,
    )) as { status?: number; product?: OffProduct };
    if (json.status === 1 && json.product) {
      const mapped = mapOffProduct(json.product, clean);
      if (mapped) return mapped;
    }
  } catch {
    // fall through to USDA UPC lookup
  }

  try {
    const usda = (await fetchJson(
      `/api/food?action=barcode&code=${encodeURIComponent(clean)}`,
    )) as { foods?: UsdaFood[]; usdaEnabled?: boolean };
    const first = usda.foods?.[0];
    if (first) return mapUsdaFood(first);
  } catch {
    // ignore secondary lookup errors (or USDA unconfigured)
  }
  return null;
}

export interface SearchOutput {
  results: FoodProduct[];
  sourcesUsed: string[];
}

export async function searchProducts(
  query: string,
  category: FoodCategory | 'all' = 'all',
): Promise<SearchOutput> {
  const rawQ = query.trim();
  const normalizedQ = normalizeFoodQuery(rawQ);

  // When a text query is entered, always allow matches across ALL local categories
  // so users are never blocked by a previously selected category filter.
  const local = searchLocal(normalizedQ || rawQ, rawQ ? 8 : 16, rawQ ? 'all' : category);
  const sourcesUsed = ['Local Verified'];

  if (!rawQ) {
    return { results: local, sourcesUsed };
  }

  // Query Open Food Facts Search-a-licious (fast global search over 3M+ foods)
  const offPromise = fetchJson(
    `https://search.openfoodfacts.org/search?q=${encodeURIComponent(normalizedQ)}&page_size=24`,
  )
    .then((res) => {
      const json = res as { hits?: OffProduct[] };
      const out: FoodProduct[] = [];
      for (const p of json.hits || []) {
        const mapped = mapOffProduct(p, p.code || `off-${out.length}`);
        if (mapped) out.push(mapped);
      }
      return out;
    })
    .catch(() => [] as FoodProduct[]);

  // Query USDA FoodData Central through server-side proxy (gracefully skipped if unconfigured)
  const usdaPromise = fetchJson(
    `/api/food?action=search&q=${encodeURIComponent(normalizedQ)}`,
  )
    .then((res) => {
      const json = res as { foods?: UsdaFood[]; usdaEnabled?: boolean };
      if (!json.usdaEnabled) return [] as FoodProduct[];
      const out: FoodProduct[] = [];
      for (const f of json.foods || []) {
        const mapped = mapUsdaFood(f);
        if (mapped) out.push(mapped);
      }
      return out;
    })
    .catch(() => [] as FoodProduct[]);

  const [offResults, usdaResults] = await Promise.all([offPromise, usdaPromise]);
  if (offResults.length) sourcesUsed.push('Open Food Facts');
  if (usdaResults.length) sourcesUsed.push('USDA FoodData');

  const seen = new Set<string>();
  const merged: FoodProduct[] = [];

  for (const item of [...local, ...offResults, ...usdaResults]) {
    const key = `${item.name.toLowerCase()}::${(item.brand || '').toLowerCase()}::${item.perServing.calories}`;
    if (!seen.has(key)) {
      seen.add(key);
      merged.push(item);
    }
  }

  return {
    results: merged.slice(0, 24),
    sourcesUsed,
  };
}

export const GRADE_COLORS: Record<string, string> = {
  A: 'bg-success-soft text-success-text border-success-line',
  B: 'bg-primary-soft text-primary-text border-primary-soft2',
  C: 'bg-warn-soft text-warn-text border-warn-line',
  D: 'bg-carbs-soft text-carbs border-carbs/30',
  E: 'bg-danger-soft text-danger-text border-danger-line',
};
