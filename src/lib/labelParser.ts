export interface LabelValues {
  productName: string;
  servingG: number | null;
  calories: number | null;
  protein: number | null;
  carbs: number | null;
  fat: number | null;
  satFat: number | null;
  fiber: number | null;
  sugar: number | null;
  sodium: number | null;
  ingredients: string | null;
}

export const EMPTY_LABEL_VALUES: LabelValues = {
  productName: 'Scanned Packaged Food',
  servingG: 100,
  calories: null,
  protein: null,
  carbs: null,
  fat: null,
  satFat: null,
  fiber: null,
  sugar: null,
  sodium: null,
  ingredients: null,
};

const KJ_PER_KCAL = 4.184;

export function parseLabelText(text: string): LabelValues {
  const clean = text.replace(/\r/g, ' ').replace(/[|]/g, ' ').replace(/\s+/g, ' ');
  const out: LabelValues = { ...EMPTY_LABEL_VALUES };

  const grab = (patterns: RegExp[]): number | null => {
    for (const p of patterns) {
      const m = clean.match(p);
      if (m) {
        const n = parseFloat(m[1].replace(/,/g, ''));
        if (Number.isFinite(n)) return n;
      }
    }
    return null;
  };

  out.servingG = grab([/serving size[^0-9]*(\d+(?:\.\d+)?)\s*(?:g|ml|gram)/i]) ?? 100;

  // Energy may be printed in kcal, kJ, or both. Prefer kcal; convert kJ-only labels.
  const caloriesKcal = grab([
    /calories[:\s]+(\d+(?:\.\d+)?)/i,
    /energy[^0-9]{0,20}(\d+(?:\.\d+)?)\s*kcal/i,
    /(\d+(?:\.\d+)?)\s*kcal/i,
  ]);
  if (caloriesKcal !== null) {
    out.calories = caloriesKcal;
  } else {
    const kilojoules = grab([
      /energy[^0-9]{0,20}(\d+(?:\.\d+)?)\s*k\s*j/i,
      /(\d+(?:\.\d+)?)\s*k\s*j\b/i,
    ]);
    if (kilojoules !== null) {
      out.calories = Math.round((kilojoules / KJ_PER_KCAL) * 10) / 10;
    }
  }

  out.protein = grab([/protein[s]?[:\s]+(\d+(?:\.\d+)?)/i]);
  out.carbs = grab([
    /total carbohydrat\w*[^\d]*(\d+(?:\.\d+)?)/i,
    /carbohydrat\w*[^\d]*(\d+(?:\.\d+)?)/i,
  ]);
  out.fat = grab([/total fat[^\d]*(\d+(?:\.\d+)?)/i, /\bfat[^\d]*(\d+(?:\.\d+)?)/i]);
  out.satFat = grab([/saturated fat[^\d]*(\d+(?:\.\d+)?)/i]);
  out.fiber = grab([/dietary fib\w*[^\d]*(\d+(?:\.\d+)?)/i, /fib\w*[^\d]*(\d+(?:\.\d+)?)/i]);
  out.sugar = grab([/(?:total\s+)?sugars?[^\d]*(\d+(?:\.\d+)?)/i]);

  // Sodium may be reported in mg or g (e.g. "Sodium 1.2g" or "Sodium (g) 0.45").
  // Labels without an explicit unit are treated as mg (the common convention).
  const sodiumMatch = clean.match(
    /sodium\s*(?:\(\s*(mg|g|milligrams?|grams?)\s*\)|(mg|g|milligrams?|grams?))?[^\d]{0,12}(\d+(?:[.,]\d+)?)\s*(mg|milligrams?|g|grams?)?/i,
  );
  if (sodiumMatch) {
    const n = parseFloat(sodiumMatch[3].replace(/,/g, ''));
    if (Number.isFinite(n)) {
      const unit = (sodiumMatch[4] || sodiumMatch[1] || sodiumMatch[2] || 'mg').toLowerCase();
      const isGrams = unit === 'g' || unit.startsWith('gram');
      out.sodium = isGrams ? Math.round(n * 1000 * 10) / 10 : n;
    }
  }

  // Stop the ingredient capture before the next label section so following
  // nutrition/allergen text does not bleed into the ingredient list.
  const ingMatch = clean.match(
    /ingredients?(?:\s+list)?[:\s]+(.{10,450}?)(?=\s+(?:allergens?|contains|nutrition|typical values|storage|best before|manufactured|packed|marketed)\b|$)/i,
  );
  if (ingMatch) out.ingredients = ingMatch[1].trim().slice(0, 400);
  return out;
}
