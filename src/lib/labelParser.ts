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
  out.calories = grab([/calories[:\s]+(\d+(?:\.\d+)?)/i, /energy[:\s]+(\d+(?:\.\d+)?)\s*kcal/i]);
  out.protein = grab([/protein[s]?[:\s]+(\d+(?:\.\d+)?)/i]);
  out.carbs = grab([
    /total carbohydrat\w*[^\d]*(\d+(?:\.\d+)?)/i,
    /carbohydrat\w*[^\d]*(\d+(?:\.\d+)?)/i,
  ]);
  out.fat = grab([/total fat[^\d]*(\d+(?:\.\d+)?)/i, /\bfat[^\d]*(\d+(?:\.\d+)?)/i]);
  out.satFat = grab([/saturated fat[^\d]*(\d+(?:\.\d+)?)/i]);
  out.fiber = grab([/dietary fib\w*[^\d]*(\d+(?:\.\d+)?)/i, /fib\w*[^\d]*(\d+(?:\.\d+)?)/i]);
  out.sugar = grab([/(?:total\s+)?sugars?[^\d]*(\d+(?:\.\d+)?)/i]);
  out.sodium = grab([/sodium[^\d]*(\d+(?:\.\d+)?)\s*m\s*g/i, /sodium[^\d]*(\d+(?:\.\d+)?)/i]);

  const ingMatch = clean.match(/ingredients?[:\s]+(.{10,450})/i);
  if (ingMatch) out.ingredients = ingMatch[1].trim().slice(0, 400);
  return out;
}
