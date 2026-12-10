import type { FoodProduct, SafetyGrade } from './types';

// ---------------------------------------------------------------------------
// Expanded Curated Offline Database (115+ items):
// Indian meals & snacks, American/Global foods, high-protein gym staples,
// everyday fruits/vegetables/grains/dairy, and popular beverages.
// ---------------------------------------------------------------------------

export type FoodCategory = 'indian' | 'protein' | 'whole' | 'packaged' | 'snack' | 'drink';

export interface LocalFood {
  id: string;
  name: string;
  brand: string | null;
  region: 'India' | 'US' | 'Everyday';
  category: FoodCategory;
  tags?: string[];
  servingG: number;
  servingLabel: string;
  per100: {
    calories: number;
    protein: number;
    carbs: number;
    fat: number;
    fiber: number;
    sugar: number;
    sodium: number; // mg
  };
  notes?: string[];
}

export function gradeLocalFood(food: LocalFood): { grade: SafetyGrade; notes: string[] } {
  const { calories, protein, fiber, sugar, sodium, fat } = food.per100;
  let points = 1; // start clean (B)

  if (sugar > 22) points += 2;
  else if (sugar > 10) points += 1;
  else if (sugar <= 3 && food.category !== 'drink') points -= 0.5;

  if (sodium > 650) points += 1.5;
  else if (sodium > 400) points += 0.5;

  if (fat > 25 && protein < 15) points += 1;
  if (calories > 450 && fiber < 3 && protein < 12) points += 1;

  if (fiber >= 4.5) points -= 1;
  if (protein >= 12) points -= 0.75;
  if (food.category === 'whole' && sugar <= 12 && sodium <= 150) points -= 0.5;

  const extra = food.notes ?? [];
  if (extra.some((n) => /deep-fried|pure sugar|very high in sugar|maida|liquid sugar|trans/i.test(n))) {
    points += 1;
  }

  const idx = Math.max(0, Math.min(4, Math.round(points)));
  const grade = (['A', 'B', 'C', 'D', 'E'] as const)[idx];

  const notes = [...extra];
  if (protein >= 15) notes.push(`High protein (${protein}g per 100g)`);
  if (fiber >= 5) notes.push(`High dietary fiber (${fiber}g per 100g)`);
  if (sugar <= 2 && calories > 0 && food.category !== 'drink') notes.push('Very low sugar');
  if (sugar > 20 && !notes.some((n) => /sugar/i.test(n))) notes.push(`High sugar (${sugar}g per 100g)`);
  if (sodium > 600 && !notes.some((n) => /sodium/i.test(n))) notes.push(`High sodium (${sodium}mg per 100g)`);
  if (notes.length === 0) notes.push('Whole or minimally processed choice with balanced nutrients');

  return { grade, notes };
}

export const LOCAL_FOODS: LocalFood[] = [
  // ---- Indian home food ----
  { id: 'in-dal', name: 'Dal Tadka / Yellow Dal (cooked)', brand: null, region: 'India', category: 'indian', tags: ['lentils', 'toor', 'moong', 'protein'], servingG: 200, servingLabel: '1 bowl (200g)', per100: { calories: 116, protein: 6.2, carbs: 16, fat: 2.2, fiber: 4.5, sugar: 1.5, sodium: 280 } },
  { id: 'in-rajma', name: 'Rajma (kidney bean curry)', brand: null, region: 'India', category: 'indian', tags: ['beans', 'curry', 'fiber'], servingG: 200, servingLabel: '1 bowl (200g)', per100: { calories: 140, protein: 8, carbs: 22, fat: 2.5, fiber: 6, sugar: 2, sodium: 300 } },
  { id: 'in-chole', name: 'Chole (chickpea curry)', brand: null, region: 'India', category: 'indian', tags: ['chana', 'chickpeas'], servingG: 200, servingLabel: '1 bowl (200g)', per100: { calories: 164, protein: 9, carbs: 27, fat: 3.5, fiber: 7.5, sugar: 3, sodium: 350 } },
  { id: 'in-rice', name: 'Steamed white rice', brand: null, region: 'India', category: 'indian', tags: ['chawal', 'basmati'], servingG: 200, servingLabel: '1 bowl (200g)', per100: { calories: 130, protein: 2.7, carbs: 28, fat: 0.3, fiber: 0.4, sugar: 0.1, sodium: 1 } },
  { id: 'in-brown-rice', name: 'Cooked brown rice', brand: null, region: 'Everyday', category: 'whole', tags: ['whole grain', 'rice'], servingG: 180, servingLabel: '1 bowl (180g)', per100: { calories: 123, protein: 2.7, carbs: 25.6, fat: 1, fiber: 1.8, sugar: 0.2, sodium: 4 } },
  { id: 'in-roti', name: 'Roti / Chapati (whole wheat)', brand: null, region: 'India', category: 'indian', tags: ['atta', 'phulka', 'flatbread'], servingG: 40, servingLabel: '1 roti (40g)', per100: { calories: 297, protein: 11, carbs: 46, fat: 7.5, fiber: 5.2, sugar: 2, sodium: 220 } },
  { id: 'in-paratha', name: 'Aloo paratha', brand: null, region: 'India', category: 'indian', tags: ['breakfast', 'stuffed'], servingG: 100, servingLabel: '1 paratha (100g)', per100: { calories: 260, protein: 5.5, carbs: 38, fat: 9.5, fiber: 3, sugar: 2, sodium: 320 }, notes: ['Shallow-fried in oil or ghee'] },
  { id: 'in-idli', name: 'Idli (steamed)', brand: null, region: 'India', category: 'indian', tags: ['south indian', 'breakfast', 'fermented'], servingG: 45, servingLabel: '1 idli (45g)', per100: { calories: 130, protein: 4, carbs: 25, fat: 0.8, fiber: 1, sugar: 0.5, sodium: 90 } },
  { id: 'in-dosa', name: 'Plain dosa', brand: null, region: 'India', category: 'indian', tags: ['south indian', 'breakfast'], servingG: 90, servingLabel: '1 dosa (90g)', per100: { calories: 168, protein: 4, carbs: 30, fat: 3.7, fiber: 1.5, sugar: 0.5, sodium: 130 } },
  { id: 'in-masala-dosa', name: 'Masala dosa', brand: null, region: 'India', category: 'indian', tags: ['south indian', 'potato'], servingG: 150, servingLabel: '1 dosa with filling (150g)', per100: { calories: 200, protein: 4.5, carbs: 30, fat: 7, fiber: 2, sugar: 1.5, sodium: 200 } },
  { id: 'in-upma', name: 'Rava Upma', brand: null, region: 'India', category: 'indian', tags: ['semolina', 'suji', 'breakfast'], servingG: 200, servingLabel: '1 bowl (200g)', per100: { calories: 132, protein: 3.5, carbs: 20, fat: 4, fiber: 1.8, sugar: 1, sodium: 300 } },
  { id: 'in-poha', name: 'Kanda Poha (flattened rice)', brand: null, region: 'India', category: 'indian', tags: ['breakfast', 'light'], servingG: 200, servingLabel: '1 bowl (200g)', per100: { calories: 130, protein: 2.5, carbs: 25, fat: 2.8, fiber: 1.2, sugar: 1, sodium: 280 } },
  { id: 'in-khichdi', name: 'Moong Dal Khichdi', brand: null, region: 'India', category: 'indian', tags: ['comfort', 'rice', 'lentils'], servingG: 250, servingLabel: '1 bowl (250g)', per100: { calories: 118, protein: 4.5, carbs: 19, fat: 2.6, fiber: 2.2, sugar: 0.8, sodium: 240 } },
  { id: 'in-besan-chilla', name: 'Besan Chilla (chickpea pancake)', brand: null, region: 'India', category: 'indian', tags: ['breakfast', 'protein', 'gram flour'], servingG: 90, servingLabel: '1 chilla (90g)', per100: { calories: 195, protein: 10.5, carbs: 23, fat: 6.5, fiber: 4.8, sugar: 2, sodium: 210 } },
  { id: 'in-sprouts', name: 'Moong Sprouts Salad', brand: null, region: 'India', category: 'whole', tags: ['vegan', 'protein', 'raw'], servingG: 120, servingLabel: '1 bowl (120g)', per100: { calories: 78, protein: 6.5, carbs: 12, fat: 0.4, fiber: 4.2, sugar: 1.5, sodium: 20 } },
  { id: 'in-samosa', name: 'Samosa', brand: null, region: 'India', category: 'snack', tags: ['fried', 'street food'], servingG: 100, servingLabel: '1 samosa (100g)', per100: { calories: 308, protein: 5, carbs: 32, fat: 18, fiber: 2.5, sugar: 2, sodium: 400 }, notes: ['Deep-fried snack, maida crust'] },
  { id: 'in-paneer', name: 'Paneer (cottage cheese)', brand: null, region: 'India', category: 'protein', tags: ['dairy', 'vegetarian', 'protein'], servingG: 100, servingLabel: '100g (about 4 cubes)', per100: { calories: 265, protein: 18.5, carbs: 3.4, fat: 20, fiber: 0, sugar: 2.4, sodium: 18 } },
  { id: 'in-curd', name: 'Curd / Plain Dahi', brand: null, region: 'India', category: 'indian', tags: ['yogurt', 'probiotic', 'dairy'], servingG: 150, servingLabel: '1 cup (150g)', per100: { calories: 61, protein: 3.5, carbs: 4.7, fat: 3.3, fiber: 0, sugar: 4.7, sodium: 46 } },
  { id: 'in-chicken-curry', name: 'Home-style Chicken Curry', brand: null, region: 'India', category: 'indian', tags: ['protein', 'meat'], servingG: 200, servingLabel: '1 bowl (200g)', per100: { calories: 130, protein: 12, carbs: 5, fat: 7, fiber: 0.8, sugar: 1.5, sodium: 350 } },
  { id: 'in-butter-chicken', name: 'Butter chicken', brand: null, region: 'India', category: 'indian', tags: ['creamy', 'curry'], servingG: 200, servingLabel: '1 bowl (200g)', per100: { calories: 190, protein: 12, carbs: 6, fat: 13.5, fiber: 0.7, sugar: 3, sodium: 400 }, notes: ['Cream and butter based gravy'] },
  { id: 'in-tandoori', name: 'Tandoori Chicken (grilled)', brand: null, region: 'India', category: 'protein', tags: ['lean', 'bbq', 'gym'], servingG: 150, servingLabel: '2 pieces (150g)', per100: { calories: 165, protein: 25, carbs: 2, fat: 6, fiber: 0.3, sugar: 1, sodium: 380 } },
  { id: 'in-biryani-chicken', name: 'Chicken biryani', brand: null, region: 'India', category: 'indian', tags: ['rice', 'spiced'], servingG: 300, servingLabel: '1 plate (300g)', per100: { calories: 170, protein: 7.5, carbs: 24, fat: 5, fiber: 1.5, sugar: 2, sodium: 400 } },
  { id: 'in-sambar', name: 'Sambar', brand: null, region: 'India', category: 'indian', tags: ['lentils', 'south indian'], servingG: 200, servingLabel: '1 bowl (200g)', per100: { calories: 60, protein: 3, carbs: 8, fat: 2, fiber: 2.5, sugar: 2, sodium: 300 } },
  { id: 'in-palak-paneer', name: 'Palak paneer', brand: null, region: 'India', category: 'indian', tags: ['spinach', 'iron', 'vegetarian'], servingG: 200, servingLabel: '1 bowl (200g)', per100: { calories: 165, protein: 9.5, carbs: 6.5, fat: 11.5, fiber: 2.8, sugar: 2, sodium: 310 } },
  { id: 'in-dal-makhani', name: 'Dal makhani', brand: null, region: 'India', category: 'indian', tags: ['black lentils', 'butter'], servingG: 200, servingLabel: '1 bowl (200g)', per100: { calories: 145, protein: 6, carbs: 14, fat: 7.5, fiber: 4, sugar: 2.5, sodium: 380 }, notes: ['Butter and cream based'] },
  { id: 'in-chole-bhature', name: 'Chole bhature', brand: null, region: 'India', category: 'indian', tags: ['fried', 'maida'], servingG: 350, servingLabel: '1 plate (350g)', per100: { calories: 260, protein: 7, carbs: 30, fat: 12, fiber: 4, sugar: 3, sodium: 480 }, notes: ['Deep-fried maida bhatura'] },
  { id: 'in-pav-bhaji', name: 'Pav bhaji', brand: null, region: 'India', category: 'indian', tags: ['street food', 'butter'], servingG: 300, servingLabel: '1 plate (300g)', per100: { calories: 145, protein: 3.5, carbs: 20, fat: 5.5, fiber: 2.5, sugar: 4, sodium: 420 } },
  { id: 'in-vada-pav', name: 'Vada pav', brand: null, region: 'India', category: 'snack', tags: ['street food', 'fried'], servingG: 150, servingLabel: '1 vada pav (150g)', per100: { calories: 290, protein: 7, carbs: 42, fat: 10, fiber: 2.5, sugar: 3, sodium: 450 }, notes: ['Deep-fried potato vada + refined bun'] },
  { id: 'in-dhokla', name: 'Khaman Dhokla', brand: null, region: 'India', category: 'indian', tags: ['steamed', 'gujarati', 'snack'], servingG: 100, servingLabel: '3-4 pieces (100g)', per100: { calories: 160, protein: 6, carbs: 22, fat: 5, fiber: 2, sugar: 3, sodium: 320 } },
  { id: 'in-uttapam', name: 'Vegetable Uttapam', brand: null, region: 'India', category: 'indian', tags: ['south indian', 'breakfast'], servingG: 150, servingLabel: '1 uttapam (150g)', per100: { calories: 175, protein: 5, carbs: 28, fat: 4.5, fiber: 2, sugar: 1.5, sodium: 250 } },
  { id: 'in-pakora', name: 'Pakora / Bhajji (fried)', brand: null, region: 'India', category: 'snack', tags: ['fried', 'fritter'], servingG: 100, servingLabel: '6-8 pieces (100g)', per100: { calories: 315, protein: 7, carbs: 28, fat: 19, fiber: 2.5, sugar: 1.5, sodium: 400 }, notes: ['Deep-fried in besan batter'] },
  { id: 'in-gulab-jamun', name: 'Gulab jamun', brand: null, region: 'India', category: 'snack', tags: ['sweet', 'dessert'], servingG: 60, servingLabel: '1 piece in syrup (60g)', per100: { calories: 325, protein: 4.5, carbs: 47, fat: 13, fiber: 0.3, sugar: 38, sodium: 90 }, notes: ['Very high in sugar, deep-fried'] },
  { id: 'in-jalebi', name: 'Jalebi', brand: null, region: 'India', category: 'snack', tags: ['sweet', 'dessert'], servingG: 50, servingLabel: '4-5 pieces (50g)', per100: { calories: 380, protein: 3.5, carbs: 62, fat: 14, fiber: 0.2, sugar: 45, sodium: 40 }, notes: ['Very high in sugar, deep-fried'] },
  { id: 'in-kheer', name: 'Kheer (rice pudding)', brand: null, region: 'India', category: 'snack', tags: ['sweet', 'dessert'], servingG: 150, servingLabel: '1 bowl (150g)', per100: { calories: 145, protein: 3.5, carbs: 22, fat: 4.5, fiber: 0.3, sugar: 14, sodium: 70 }, notes: ['High in sugar'] },
  { id: 'in-rasgulla', name: 'Rasgulla', brand: null, region: 'India', category: 'snack', tags: ['sweet', 'dessert'], servingG: 50, servingLabel: '1 piece (50g)', per100: { calories: 186, protein: 4, carbs: 34, fat: 3.5, fiber: 0, sugar: 26, sodium: 60 }, notes: ['High in sugar syrup'] },
  { id: 'in-ladoo', name: 'Besan ladoo', brand: null, region: 'India', category: 'snack', tags: ['sweet', 'dessert'], servingG: 40, servingLabel: '1 ladoo (40g)', per100: { calories: 380, protein: 8, carbs: 50, fat: 17, fiber: 2, sugar: 28, sodium: 60 }, notes: ['High in sugar and ghee'] },
  { id: 'in-ghee', name: 'Desi Ghee', brand: null, region: 'India', category: 'whole', tags: ['fat', 'clarified butter'], servingG: 5, servingLabel: '1 tsp (5g)', per100: { calories: 900, protein: 0, carbs: 0, fat: 100, fiber: 0, sugar: 0, sodium: 0 }, notes: ['Pure fat — measure portion carefully'] },
  { id: 'in-chai', name: 'Masala Chai (milk + sugar)', brand: null, region: 'India', category: 'drink', tags: ['tea', 'beverage'], servingG: 150, servingLabel: '1 cup (150ml)', per100: { calories: 38, protein: 1.2, carbs: 5, fat: 1.3, fiber: 0, sugar: 4.5, sodium: 20 } },
  { id: 'in-lassi', name: 'Sweet Lassi', brand: null, region: 'India', category: 'drink', tags: ['curd', 'yogurt drink'], servingG: 250, servingLabel: '1 glass (250ml)', per100: { calories: 74, protein: 2.6, carbs: 11.5, fat: 1.8, fiber: 0, sugar: 10.5, sodium: 40 } },
  { id: 'in-buttermilk', name: 'Chaas / Spiced Buttermilk', brand: null, region: 'India', category: 'drink', tags: ['probiotic', 'light', 'hydration'], servingG: 250, servingLabel: '1 glass (250ml)', per100: { calories: 22, protein: 1.3, carbs: 2.1, fat: 0.9, fiber: 0, sugar: 1.8, sodium: 120 } },
  { id: 'in-coconut-water', name: 'Fresh Coconut Water', brand: null, region: 'India', category: 'drink', tags: ['electrolytes', 'hydration'], servingG: 250, servingLabel: '1 glass (250ml)', per100: { calories: 19, protein: 0.7, carbs: 3.7, fat: 0.2, fiber: 1.1, sugar: 2.6, sodium: 105 } },

  // ---- Indian brands ----
  { id: 'in-maggi', name: 'Maggi Masala instant noodles', brand: 'Nestlé Maggi', region: 'India', category: 'packaged', tags: ['noodles', 'instant'], servingG: 70, servingLabel: '1 pack (70g dry)', per100: { calories: 445, protein: 9.5, carbs: 61, fat: 17.5, fiber: 2.5, sugar: 3.5, sodium: 900 }, notes: ['Refined flour (maida) based', 'Very high in sodium'] },
  { id: 'in-bhujia', name: "Haldiram's Aloo Bhujia", brand: "Haldiram's", region: 'India', category: 'snack', tags: ['namkeen', 'chips'], servingG: 30, servingLabel: 'small bowl (30g)', per100: { calories: 532, protein: 8, carbs: 51, fat: 33, fiber: 3, sugar: 2, sodium: 900 }, notes: ['Deep-fried, very high in sodium'] },
  { id: 'in-parle-g', name: 'Parle-G biscuits', brand: 'Parle', region: 'India', category: 'packaged', tags: ['biscuit', 'tea time'], servingG: 32, servingLabel: '4 biscuits (32g)', per100: { calories: 455, protein: 6.5, carbs: 76, fat: 14, fiber: 1.5, sugar: 26, sodium: 300 }, notes: ['High in sugar, refined flour'] },
  { id: 'in-marie', name: 'Britannia Marie Gold biscuits', brand: 'Britannia', region: 'India', category: 'packaged', tags: ['biscuit'], servingG: 30, servingLabel: '4 biscuits (30g)', per100: { calories: 440, protein: 7, carbs: 74, fat: 11, fiber: 2.5, sugar: 18, sodium: 290 } },
  { id: 'in-good-day', name: 'Britannia Good Day Cashew cookies', brand: 'Britannia', region: 'India', category: 'snack', tags: ['cookies', 'biscuit'], servingG: 30, servingLabel: '3 cookies (30g)', per100: { calories: 480, protein: 6.5, carbs: 65, fat: 21, fiber: 2, sugar: 25, sodium: 300 }, notes: ['High in sugar'] },
  { id: 'in-kurkure', name: 'Kurkure Masala Munch', brand: 'PepsiCo', region: 'India', category: 'snack', tags: ['chips', 'crunchy'], servingG: 30, servingLabel: '1 pack (30g)', per100: { calories: 540, protein: 6, carbs: 60, fat: 30, fiber: 2.5, sugar: 3, sodium: 950 }, notes: ['Deep-fried, very high in sodium'] },
  { id: 'in-lays-magic', name: "Lay's India's Magic Masala", brand: 'PepsiCo', region: 'India', category: 'snack', tags: ['potato chips'], servingG: 30, servingLabel: '1 pack (30g)', per100: { calories: 547, protein: 6.5, carbs: 53, fat: 34, fiber: 3, sugar: 3, sodium: 850 }, notes: ['Deep-fried, high in sodium'] },
  { id: 'in-amul-butter', name: 'Amul Butter (salted)', brand: 'Amul', region: 'India', category: 'packaged', tags: ['butter', 'dairy'], servingG: 12, servingLabel: '1 tbsp (12g)', per100: { calories: 717, protein: 0.9, carbs: 0.1, fat: 81, fiber: 0, sugar: 0.5, sodium: 640 } },
  { id: 'in-amul-cheese', name: 'Amul Cheese Spread', brand: 'Amul', region: 'India', category: 'packaged', tags: ['cheese', 'dairy'], servingG: 25, servingLabel: '1 wedge (25g)', per100: { calories: 300, protein: 9, carbs: 5, fat: 26, fiber: 0, sugar: 3, sodium: 1200 }, notes: ['Very high in sodium'] },
  { id: 'in-saffola-oats', name: 'Saffola Masala Oats', brand: 'Saffola', region: 'India', category: 'packaged', tags: ['oats', 'breakfast'], servingG: 40, servingLabel: '1 bowl dry (40g)', per100: { calories: 380, protein: 12, carbs: 62, fat: 8, fiber: 8, sugar: 4, sodium: 550 } },
  { id: 'in-amul-lassi-protein', name: 'Amul High-Protein Rose Lassi', brand: 'Amul', region: 'India', category: 'protein', tags: ['protein', 'drink', 'dairy'], servingG: 200, servingLabel: '1 pack (200ml)', per100: { calories: 52, protein: 7.5, carbs: 4.5, fat: 0.4, fiber: 0, sugar: 3.5, sodium: 45 } },
  { id: 'in-yogabar-muesli', name: 'Yoga Bar Protein Muesli', brand: 'Yoga Bar', region: 'India', category: 'packaged', tags: ['cereal', 'oats', 'breakfast'], servingG: 45, servingLabel: '1 bowl (45g)', per100: { calories: 410, protein: 20, carbs: 54, fat: 11, fiber: 9, sugar: 9, sodium: 180 } },

  // ---- High-protein & Gym Staples ----
  { id: 'pr-chicken-breast', name: 'Chicken breast (grilled, skinless)', brand: null, region: 'Everyday', category: 'protein', tags: ['lean', 'gym', 'meat'], servingG: 150, servingLabel: '1 fillet (150g)', per100: { calories: 165, protein: 31, carbs: 0, fat: 3.6, fiber: 0, sugar: 0, sodium: 74 } },
  { id: 'pr-salmon', name: 'Grilled Atlantic Salmon', brand: null, region: 'Everyday', category: 'protein', tags: ['fish', 'omega3', 'seafood'], servingG: 150, servingLabel: '1 fillet (150g)', per100: { calories: 208, protein: 20, carbs: 0, fat: 13, fiber: 0, sugar: 0, sodium: 59 } },
  { id: 'pr-tuna', name: 'Canned Tuna in water (drained)', brand: null, region: 'Everyday', category: 'protein', tags: ['fish', 'lean'], servingG: 100, servingLabel: '1 small can (100g)', per100: { calories: 116, protein: 25.5, carbs: 0, fat: 0.8, fiber: 0, sugar: 0, sodium: 247 } },
  { id: 'pr-egg-whites', name: 'Cooked Egg Whites', brand: null, region: 'Everyday', category: 'protein', tags: ['lean', 'breakfast'], servingG: 132, servingLabel: '4 egg whites (132g)', per100: { calories: 52, protein: 11, carbs: 0.7, fat: 0.2, fiber: 0, sugar: 0.7, sodium: 166 } },
  { id: 'ev-egg-boiled', name: 'Boiled egg (whole)', brand: null, region: 'Everyday', category: 'protein', tags: ['breakfast', 'eggs'], servingG: 50, servingLabel: '1 large egg (50g)', per100: { calories: 155, protein: 13, carbs: 1.1, fat: 11, fiber: 0, sugar: 1.1, sodium: 124 } },
  { id: 'ev-omelette', name: 'Egg Omelette (2 eggs)', brand: null, region: 'Everyday', category: 'protein', tags: ['breakfast', 'eggs'], servingG: 120, servingLabel: '2-egg omelette (120g)', per100: { calories: 196, protein: 14, carbs: 1.5, fat: 15, fiber: 0, sugar: 0.5, sodium: 350 } },
  { id: 'ev-greek-yogurt', name: 'Greek yogurt (plain, low-fat)', brand: null, region: 'Everyday', category: 'protein', tags: ['dairy', 'probiotic', 'breakfast'], servingG: 150, servingLabel: '1 cup (150g)', per100: { calories: 59, protein: 10, carbs: 3.6, fat: 0.4, fiber: 0, sugar: 3.2, sodium: 36 } },
  { id: 'ev-whey', name: 'Whey protein isolate / concentrate', brand: null, region: 'Everyday', category: 'protein', tags: ['shake', 'supplement', 'gym'], servingG: 30, servingLabel: '1 scoop (30g)', per100: { calories: 380, protein: 78, carbs: 7, fat: 4.5, fiber: 1, sugar: 2.5, sodium: 240 } },
  { id: 'ev-tofu', name: 'Firm Tofu', brand: null, region: 'Everyday', category: 'protein', tags: ['vegan', 'soy', 'plant protein'], servingG: 120, servingLabel: '120g block', per100: { calories: 76, protein: 8.5, carbs: 1.9, fat: 4.8, fiber: 0.3, sugar: 0.6, sodium: 7 } },
  { id: 'pr-soya-chunks', name: 'Soya chunks (boiled, drained)', brand: null, region: 'India', category: 'protein', tags: ['vegan', 'vegetarian', 'high protein'], servingG: 100, servingLabel: '1 bowl cooked (100g)', per100: { calories: 115, protein: 17.5, carbs: 10, fat: 0.3, fiber: 4.3, sugar: 0, sodium: 15 } },
  { id: 'pr-edamame', name: 'Steamed Edamame', brand: null, region: 'Everyday', category: 'protein', tags: ['vegan', 'snack'], servingG: 100, servingLabel: '1 cup shelled (100g)', per100: { calories: 121, protein: 11.9, carbs: 8.9, fat: 5.2, fiber: 5.2, sugar: 2.2, sodium: 6 } },
  { id: 'pr-cottage-cheese', name: 'Low-fat Cottage Cheese', brand: null, region: 'US', category: 'protein', tags: ['dairy', 'casein'], servingG: 150, servingLabel: '1/2 cup (150g)', per100: { calories: 82, protein: 11.1, carbs: 4.3, fat: 2.3, fiber: 0, sugar: 4.1, sodium: 330 } },

  // ---- Whole Foods: Fruits, Veggies, Grains, Nuts ----
  { id: 'ev-banana', name: 'Banana', brand: null, region: 'Everyday', category: 'whole', tags: ['fruit', 'potassium', 'pre-workout'], servingG: 118, servingLabel: '1 medium (118g)', per100: { calories: 89, protein: 1.1, carbs: 23, fat: 0.3, fiber: 2.6, sugar: 12, sodium: 1 } },
  { id: 'ev-apple', name: 'Apple', brand: null, region: 'Everyday', category: 'whole', tags: ['fruit', 'snack'], servingG: 182, servingLabel: '1 medium (182g)', per100: { calories: 52, protein: 0.3, carbs: 14, fat: 0.2, fiber: 2.4, sugar: 10.4, sodium: 1 } },
  { id: 'wh-berries', name: 'Mixed Berries (blueberries & strawberries)', brand: null, region: 'Everyday', category: 'whole', tags: ['fruit', 'antioxidants'], servingG: 120, servingLabel: '1 cup (120g)', per100: { calories: 46, protein: 0.7, carbs: 11, fat: 0.3, fiber: 2.4, sugar: 7.5, sodium: 1 } },
  { id: 'wh-orange', name: 'Orange', brand: null, region: 'Everyday', category: 'whole', tags: ['fruit', 'vitamin c'], servingG: 140, servingLabel: '1 medium (140g)', per100: { calories: 47, protein: 0.9, carbs: 12, fat: 0.1, fiber: 2.4, sugar: 9.4, sodium: 0 } },
  { id: 'wh-mango', name: 'Fresh Mango', brand: null, region: 'India', category: 'whole', tags: ['fruit'], servingG: 165, servingLabel: '1 cup diced (165g)', per100: { calories: 60, protein: 0.8, carbs: 15, fat: 0.4, fiber: 1.6, sugar: 13.7, sodium: 1 } },
  { id: 'wh-avocado', name: 'Avocado', brand: null, region: 'Everyday', category: 'whole', tags: ['healthy fat', 'fruit', 'fiber'], servingG: 75, servingLabel: '1/2 avocado (75g)', per100: { calories: 160, protein: 2, carbs: 8.5, fat: 14.7, fiber: 6.7, sugar: 0.7, sodium: 7 } },
  { id: 'wh-sweet-potato', name: 'Boiled / Baked Sweet Potato', brand: null, region: 'Everyday', category: 'whole', tags: ['complex carbs', 'shakarkandi'], servingG: 150, servingLabel: '1 medium (150g)', per100: { calories: 86, protein: 1.6, carbs: 20, fat: 0.1, fiber: 3, sugar: 4.2, sodium: 55 } },
  { id: 'wh-broccoli', name: 'Steamed Broccoli', brand: null, region: 'Everyday', category: 'whole', tags: ['vegetable', 'greens'], servingG: 100, servingLabel: '1 cup (100g)', per100: { calories: 35, protein: 2.4, carbs: 7.2, fat: 0.4, fiber: 3.3, sugar: 1.4, sodium: 41 } },
  { id: 'wh-quinoa', name: 'Cooked Quinoa', brand: null, region: 'Everyday', category: 'whole', tags: ['grain', 'protein', 'gluten free'], servingG: 185, servingLabel: '1 cup cooked (185g)', per100: { calories: 120, protein: 4.4, carbs: 21.3, fat: 1.9, fiber: 2.8, sugar: 0.9, sodium: 7 } },
  { id: 'us-quaker-oats', name: 'Rolled Oats (dry)', brand: 'Quaker Oats', region: 'Everyday', category: 'whole', tags: ['oatmeal', 'breakfast', 'fiber'], servingG: 40, servingLabel: '1/2 cup dry (40g)', per100: { calories: 379, protein: 13, carbs: 67, fat: 6.5, fiber: 10, sugar: 1, sodium: 6 } },
  { id: 'ev-bread-wheat', name: '100% Whole Wheat Bread', brand: null, region: 'Everyday', category: 'whole', tags: ['toast', 'sandwich'], servingG: 32, servingLabel: '1 slice (32g)', per100: { calories: 250, protein: 12, carbs: 46, fat: 3.5, fiber: 6.5, sugar: 5, sodium: 450 } },
  { id: 'ev-bread-white', name: 'White bread', brand: null, region: 'Everyday', category: 'packaged', tags: ['toast', 'refined'], servingG: 30, servingLabel: '1 slice (30g)', per100: { calories: 266, protein: 8, carbs: 49, fat: 3.2, fiber: 2.7, sugar: 5.6, sodium: 490 }, notes: ['Refined flour, low fiber'] },
  { id: 'ev-almonds', name: 'Almonds (raw / dry roasted)', brand: null, region: 'Everyday', category: 'whole', tags: ['nuts', 'snack', 'badam'], servingG: 28, servingLabel: '1 handful / ~23 almonds (28g)', per100: { calories: 579, protein: 21, carbs: 22, fat: 50, fiber: 12.5, sugar: 4.4, sodium: 1 } },
  { id: 'ev-peanuts', name: 'Roasted Peanuts', brand: null, region: 'Everyday', category: 'whole', tags: ['nuts', 'snack', 'moongfali'], servingG: 28, servingLabel: '1 handful (28g)', per100: { calories: 567, protein: 26, carbs: 16, fat: 49, fiber: 8.5, sugar: 4.7, sodium: 6 } },
  { id: 'wh-walnuts', name: 'Walnuts', brand: null, region: 'Everyday', category: 'whole', tags: ['nuts', 'omega3', 'akhrot'], servingG: 28, servingLabel: '7 halves (28g)', per100: { calories: 654, protein: 15.2, carbs: 13.7, fat: 65.2, fiber: 6.7, sugar: 2.6, sodium: 2 } },
  { id: 'wh-chia', name: 'Chia Seeds', brand: null, region: 'Everyday', category: 'whole', tags: ['fiber', 'omega3'], servingG: 15, servingLabel: '1 tbsp (15g)', per100: { calories: 486, protein: 16.5, carbs: 42, fat: 30.7, fiber: 34.4, sugar: 0, sodium: 16 } },

  // ---- Dairy & Everyday Drinks ----
  { id: 'ev-milk', name: 'Whole Milk (full fat)', brand: null, region: 'Everyday', category: 'drink', tags: ['dairy', 'calcium'], servingG: 250, servingLabel: '1 glass (250ml)', per100: { calories: 61, protein: 3.2, carbs: 4.8, fat: 3.3, fiber: 0, sugar: 4.8, sodium: 44 } },
  { id: 'dr-skim-milk', name: 'Toned / Low-Fat Milk', brand: null, region: 'Everyday', category: 'drink', tags: ['dairy', 'milk'], servingG: 250, servingLabel: '1 glass (250ml)', per100: { calories: 42, protein: 3.4, carbs: 4.9, fat: 1.0, fiber: 0, sugar: 4.9, sodium: 45 } },
  { id: 'dr-black-coffee', name: 'Black Coffee (unsweetened)', brand: null, region: 'Everyday', category: 'drink', tags: ['espresso', 'americano', 'caffeine'], servingG: 240, servingLabel: '1 mug (240ml)', per100: { calories: 2, protein: 0.1, carbs: 0, fat: 0, fiber: 0, sugar: 0, sodium: 2 } },
  { id: 'us-latte', name: 'Café Latte with whole milk', brand: null, region: 'US', category: 'drink', tags: ['coffee', 'starbucks'], servingG: 355, servingLabel: '12oz tall cup (355ml)', per100: { calories: 42, protein: 3.1, carbs: 3.8, fat: 1.8, fiber: 0, sugar: 3.8, sodium: 40 } },
  { id: 'dr-green-tea', name: 'Green Tea (unsweetened)', brand: null, region: 'Everyday', category: 'drink', tags: ['tea', 'antioxidants'], servingG: 240, servingLabel: '1 cup (240ml)', per100: { calories: 1, protein: 0, carbs: 0.2, fat: 0, fiber: 0, sugar: 0, sodium: 1 } },
  { id: 'us-coke', name: 'Coca-Cola', brand: 'Coca-Cola', region: 'US', category: 'drink', tags: ['soda', 'cola', 'soft drink'], servingG: 330, servingLabel: '1 can (330ml)', per100: { calories: 42, protein: 0, carbs: 10.6, fat: 0, fiber: 0, sugar: 10.6, sodium: 4 }, notes: ['Liquid sugar — zero fiber or protein'] },
  { id: 'dr-coke-zero', name: 'Coca-Cola Zero Sugar', brand: 'Coca-Cola', region: 'US', category: 'drink', tags: ['diet soda', 'zero calorie'], servingG: 330, servingLabel: '1 can (330ml)', per100: { calories: 0, protein: 0, carbs: 0, fat: 0, fiber: 0, sugar: 0, sodium: 12 }, notes: ['Contains artificial sweeteners (aspartame / acesulfame K)'] },
  { id: 'dr-red-bull', name: 'Red Bull Energy Drink', brand: 'Red Bull', region: 'Everyday', category: 'drink', tags: ['redbull', 'energy drink', 'caffeine', 'taurine'], servingG: 250, servingLabel: '1 can (250ml)', per100: { calories: 45, protein: 0, carbs: 11, fat: 0, fiber: 0, sugar: 11, sodium: 40 }, notes: ['High caffeine (~80mg per 250ml can)', 'Liquid sugar — limit to occasional use'] },
  { id: 'dr-red-bull-sf', name: 'Red Bull Sugarfree', brand: 'Red Bull', region: 'Everyday', category: 'drink', tags: ['redbull', 'energy drink', 'sugar free', 'zero'], servingG: 250, servingLabel: '1 can (250ml)', per100: { calories: 3, protein: 0, carbs: 0, fat: 0, fiber: 0, sugar: 0, sodium: 40 }, notes: ['High caffeine (~80mg per 250ml can)', 'Contains artificial sweeteners'] },
  { id: 'dr-orange-juice', name: 'Packaged Orange Juice', brand: null, region: 'Everyday', category: 'drink', tags: ['juice', 'fruit'], servingG: 250, servingLabel: '1 glass (250ml)', per100: { calories: 45, protein: 0.7, carbs: 10.4, fat: 0.2, fiber: 0.2, sugar: 8.4, sodium: 1 }, notes: ['Fruit juice strips out most natural fiber'] },

  // ---- American / Global Packaged & Fast Food ----
  { id: 'us-big-mac', name: "McDonald's Big Mac", brand: "McDonald's", region: 'US', category: 'packaged', tags: ['burger', 'fast food'], servingG: 219, servingLabel: '1 burger (219g)', per100: { calories: 257, protein: 13, carbs: 20, fat: 14, fiber: 1.6, sugar: 3.4, sodium: 440 } },
  { id: 'us-fries-md', name: "McDonald's Fries (medium)", brand: "McDonald's", region: 'US', category: 'snack', tags: ['french fries', 'fast food'], servingG: 117, servingLabel: 'medium (117g)', per100: { calories: 323, protein: 3.4, carbs: 43, fat: 15, fiber: 3.8, sugar: 0.3, sodium: 194 }, notes: ['Deep-fried'] },
  { id: 'us-kfc', name: 'KFC Fried Chicken (original)', brand: 'KFC', region: 'US', category: 'packaged', tags: ['fast food', 'chicken'], servingG: 100, servingLabel: '2 pieces (100g)', per100: { calories: 245, protein: 13, carbs: 8.5, fat: 17, fiber: 0.3, sugar: 0, sodium: 570 }, notes: ['Deep-fried, high in sodium'] },
  { id: 'us-dominos', name: "Domino's Pepperoni Pizza", brand: "Domino's", region: 'US', category: 'packaged', tags: ['pizza', 'fast food'], servingG: 108, servingLabel: '2 slices (108g)', per100: { calories: 266, protein: 11, carbs: 30, fat: 11, fiber: 1.8, sugar: 3.6, sodium: 590 }, notes: ['High in sodium, processed meat'] },
  { id: 'us-lays', name: "Lay's Classic Potato Chips", brand: 'PepsiCo', region: 'US', category: 'snack', tags: ['chips', 'crisps'], servingG: 28, servingLabel: '1 small bag (28g)', per100: { calories: 536, protein: 6.6, carbs: 53, fat: 34, fiber: 4.4, sugar: 0.4, sodium: 500 }, notes: ['Deep-fried'] },
  { id: 'us-doritos', name: 'Doritos Nacho Cheese', brand: 'PepsiCo', region: 'US', category: 'snack', tags: ['tortilla chips'], servingG: 28, servingLabel: '1 small bag (28g)', per100: { calories: 498, protein: 7, carbs: 60, fat: 25, fiber: 3.4, sugar: 2, sodium: 815 }, notes: ['Very high in sodium'] },
  { id: 'us-pringles', name: 'Pringles Original', brand: 'Kellanova', region: 'US', category: 'snack', tags: ['chips'], servingG: 30, servingLabel: 'about 15 crisps (30g)', per100: { calories: 533, protein: 5, carbs: 53, fat: 34, fiber: 2.4, sugar: 0.6, sodium: 630 } },
  { id: 'us-oreo', name: 'Oreo cookies', brand: 'Mondelez', region: 'US', category: 'snack', tags: ['cookies', 'sweet'], servingG: 34, servingLabel: '3 cookies (34g)', per100: { calories: 471, protein: 4.9, carbs: 71, fat: 20, fiber: 2.4, sugar: 39, sodium: 420 }, notes: ['Very high in sugar'] },
  { id: 'us-frosted-flakes', name: "Kellogg's Frosted Flakes", brand: 'WK Kellogg Co', region: 'US', category: 'packaged', tags: ['cereal', 'breakfast'], servingG: 40, servingLabel: '1 bowl (40g)', per100: { calories: 357, protein: 4, carbs: 90, fat: 0.5, fiber: 1.5, sugar: 36, sodium: 660 }, notes: ['Very high in sugar'] },
  { id: 'us-cheerios', name: 'Cheerios (Original)', brand: 'General Mills', region: 'US', category: 'packaged', tags: ['cereal', 'oats'], servingG: 40, servingLabel: '1 bowl (40g)', per100: { calories: 379, protein: 12, carbs: 74, fat: 6.7, fiber: 9.5, sugar: 4.3, sodium: 620 } },
  { id: 'us-skippy', name: 'Skippy Peanut Butter', brand: 'Hormel', region: 'US', category: 'packaged', tags: ['spread', 'protein'], servingG: 32, servingLabel: '2 tbsp (32g)', per100: { calories: 588, protein: 25, carbs: 20, fat: 50, fiber: 5.7, sugar: 9.4, sodium: 445 } },
  { id: 'us-natural-pb', name: '100% Natural Unsweetened Peanut Butter', brand: null, region: 'Everyday', category: 'protein', tags: ['peanut', 'spread'], servingG: 32, servingLabel: '2 tbsp (32g)', per100: { calories: 590, protein: 25, carbs: 16, fat: 50, fiber: 8, sugar: 4, sodium: 15 } },
  { id: 'us-nutella', name: 'Nutella', brand: 'Ferrero', region: 'US', category: 'packaged', tags: ['chocolate spread', 'sweet'], servingG: 20, servingLabel: '1 tbsp (20g)', per100: { calories: 539, protein: 6, carbs: 57, fat: 31, fiber: 3.2, sugar: 56, sodium: 41 }, notes: ['More than half sugar, contains palm oil'] },
  { id: 'us-kraft-mac', name: 'Kraft Mac & Cheese (prepared)', brand: 'Kraft Heinz', region: 'US', category: 'packaged', tags: ['pasta', 'cheese'], servingG: 200, servingLabel: '1 bowl (200g)', per100: { calories: 160, protein: 6, carbs: 20, fat: 6, fiber: 0.8, sugar: 3.5, sodium: 570 } },
  { id: 'us-heinz-ketchup', name: 'Heinz Tomato Ketchup', brand: 'Kraft Heinz', region: 'US', category: 'packaged', tags: ['sauce', 'condiment'], servingG: 17, servingLabel: '1 tbsp (17g)', per100: { calories: 101, protein: 1.2, carbs: 25, fat: 0.1, fiber: 0.3, sugar: 22, sodium: 907 }, notes: ['High sugar and sodium per 100g'] },
  { id: 'us-ice-cream-choc', name: 'Chocolate ice cream', brand: null, region: 'US', category: 'snack', tags: ['dessert', 'sweet'], servingG: 100, servingLabel: '1 scoop (100g)', per100: { calories: 216, protein: 3.8, carbs: 28, fat: 11, fiber: 0.7, sugar: 25, sodium: 80 }, notes: ['High in sugar'] },
  { id: 'us-kitkat', name: 'Kit Kat bar', brand: 'Hershey', region: 'US', category: 'snack', tags: ['chocolate', 'candy'], servingG: 41, servingLabel: '1 bar (41g)', per100: { calories: 518, protein: 6.3, carbs: 59, fat: 26.7, fiber: 1.9, sugar: 45, sodium: 190 }, notes: ['Very high in sugar'] },
  { id: 'us-snickers', name: 'Snickers bar', brand: 'Mars', region: 'US', category: 'snack', tags: ['chocolate', 'candy'], servingG: 50, servingLabel: '1 bar (50g)', per100: { calories: 484, protein: 8.1, carbs: 60, fat: 24, fiber: 1.7, sugar: 49, sodium: 240 }, notes: ['Very high in sugar'] },
  { id: 'us-reeses', name: "Reese's Peanut Butter Cups", brand: 'Hershey', region: 'US', category: 'snack', tags: ['chocolate', 'candy'], servingG: 42, servingLabel: '2 cups (42g)', per100: { calories: 512, protein: 9.3, carbs: 57, fat: 27, fiber: 3.3, sugar: 50, sodium: 640 }, notes: ['Very high in sugar'] },
  { id: 'ev-fruit-yogurt', name: 'Flavored fruit yogurt', brand: null, region: 'Everyday', category: 'packaged', tags: ['dairy', 'snack'], servingG: 150, servingLabel: '1 cup (150g)', per100: { calories: 95, protein: 3.3, carbs: 17, fat: 1.5, fiber: 0, sugar: 14, sodium: 50 }, notes: ['High in added sugar'] },
  { id: 'ev-pasta', name: 'Pasta (boiled, plain)', brand: null, region: 'Everyday', category: 'whole', tags: ['carbs', 'spaghetti', 'penne'], servingG: 200, servingLabel: '1 bowl (200g)', per100: { calories: 158, protein: 5.8, carbs: 31, fat: 0.9, fiber: 1.8, sugar: 0.6, sodium: 1 } },
  { id: 'ev-fries', name: 'French fries', brand: null, region: 'Everyday', category: 'snack', tags: ['potato', 'fried'], servingG: 150, servingLabel: '1 medium portion (150g)', per100: { calories: 312, protein: 3.4, carbs: 41, fat: 15, fiber: 3.8, sugar: 0.3, sodium: 210 }, notes: ['Deep-fried'] },
  { id: 'ev-dark-choc', name: 'Dark chocolate 70%+', brand: null, region: 'Everyday', category: 'snack', tags: ['cocoa', 'antioxidant'], servingG: 25, servingLabel: '3 squares (25g)', per100: { calories: 598, protein: 7.8, carbs: 46, fat: 43, fiber: 11, sugar: 24, sodium: 20 } },
  { id: 'ev-honey', name: 'Honey', brand: null, region: 'Everyday', category: 'whole', tags: ['sweetener'], servingG: 21, servingLabel: '1 tbsp (21g)', per100: { calories: 304, protein: 0.3, carbs: 82, fat: 0, fiber: 0, sugar: 82, sodium: 4 }, notes: ['Pure sugar — use sparingly'] },
  { id: 'ev-olive-oil', name: 'Extra Virgin Olive Oil', brand: null, region: 'Everyday', category: 'whole', tags: ['healthy fat', 'dressing'], servingG: 14, servingLabel: '1 tbsp (14g)', per100: { calories: 884, protein: 0, carbs: 0, fat: 100, fiber: 0, sugar: 0, sodium: 2 } },
];

export function localToProduct(food: LocalFood, servingG?: number): FoodProduct {
  const g = servingG && servingG > 0 ? servingG : food.servingG;
  const factor = g / 100;
  const { grade, notes } = gradeLocalFood(food);
  return {
    name: food.name,
    brand: food.brand,
    barcode: `local-${food.id}`,
    servingG: Math.round(g),
    servingLabel: food.servingLabel,
    category: food.category,
    source: 'Local Verified',
    perServing: {
      calories: Math.round(food.per100.calories * factor),
      protein: Math.round(food.per100.protein * factor * 10) / 10,
      carbs: Math.round(food.per100.carbs * factor * 10) / 10,
      fat: Math.round(food.per100.fat * factor * 10) / 10,
      fiber: Math.round(food.per100.fiber * factor * 10) / 10,
      sugar: Math.round(food.per100.sugar * factor * 10) / 10,
      sodium: Math.round(food.per100.sodium * factor),
    },
    nutriScore: grade,
    novaGroup: food.category === 'whole' ? 1 : food.category === 'packaged' || food.category === 'snack' ? 4 : 2,
    additives: [],
    safetyGrade: grade,
    safetyNotes: notes,
    image: null,
  };
}

export function searchLocal(
  query: string,
  limit = 10,
  category?: FoodCategory | 'all',
): FoodProduct[] {
  const q = query.toLowerCase().trim();
  const qCompact = q.replace(/\s+/g, '');
  const pool =
    category && category !== 'all'
      ? LOCAL_FOODS.filter((f) => f.category === category)
      : LOCAL_FOODS;

  if (!q) {
    return pool.slice(0, limit).map((f) => localToProduct(f));
  }

  const words = q.split(/\s+/).filter(Boolean);
  const scored: { food: LocalFood; score: number }[] = [];

  for (const food of pool) {
    const hay = `${food.name} ${food.brand ?? ''} ${food.region} ${food.category} ${(food.tags ?? []).join(' ')}`.toLowerCase();
    const hayCompact = hay.replace(/\s+/g, '');
    let score = 0;
    if (food.name.toLowerCase().startsWith(q)) score += 150;
    else if (hay.includes(q) || (qCompact.length >= 4 && hayCompact.includes(qCompact))) score += 110;
    for (const w of words) {
      if (hay.includes(w)) score += 15;
    }
    if (score > 0) scored.push({ food, score });
  }

  scored.sort((a, b) => b.score - a.score);
  return scored.slice(0, limit).map((s) => localToProduct(s.food));
}
