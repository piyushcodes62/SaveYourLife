export type TrackType = 'gym' | 'no_gym';
export type Goal = 'lose' | 'maintain' | 'gain';
export type MealType = 'breakfast' | 'lunch' | 'dinner' | 'snack';
export type ActivityLevel = 'sedentary' | 'light' | 'moderate' | 'active' | 'athlete';
export type Sex = 'male' | 'female' | 'other';
export type SafetyGrade = 'A' | 'B' | 'C' | 'D' | 'E';
export type DietaryPreference =
  | 'none'
  | 'vegetarian'
  | 'vegan'
  | 'eggetarian'
  | 'pescatarian'
  | 'keto'
  | 'gluten_free';

export interface Profile {
  id: string;
  email: string;
  phone: string | null;
  full_name: string | null;
  track_type: TrackType;
  goal: Goal;
  sex: Sex | null;
  age: number | null;
  height_cm: number | null;
  weight_kg: number | null;
  activity_level: ActivityLevel | null;
  daily_calorie_goal: number | null;
  daily_step_goal: number | null;
  daily_water_goal_ml?: number | null;
  dietary_preference?: DietaryPreference;
  allergies?: string[];
  ai_consent?: boolean;
  reminders_enabled?: boolean;
  reminder_time?: string | null;
  role?: 'user' | 'admin';
  created_at: string;
  updated_at: string;
}

export interface Meal {
  id: string;
  user_id: string;
  name: string;
  brand: string | null;
  barcode: string | null;
  meal_type: MealType;
  serving_g: number | null;
  calories: number;
  protein_g: number;
  carbs_g: number;
  fat_g: number;
  fiber_g: number;
  sugar_g: number;
  sodium_mg: number;
  nutri_score: string | null;
  safety_grade: SafetyGrade | string | null;
  additives_count: number | null;
  additives?: string[];
  safety_notes?: string[];
  logged_at: string;
}

export interface SavedFood {
  id: string;
  user_id: string;
  name: string;
  brand: string | null;
  serving_g: number;
  calories: number;
  protein_g: number;
  carbs_g: number;
  fat_g: number;
  fiber_g: number;
  sugar_g: number;
  sodium_mg: number;
  safety_grade: SafetyGrade | string | null;
  created_at: string;
}

export interface WorkoutEntry {
  id: string;
  name: string;
  duration_min: number;
  calories_burned: number;
  type: 'strength' | 'cardio' | 'mobility' | 'walk';
  logged_at: string;
}

export interface DailyLog {
  id: string;
  user_id: string;
  log_date: string;
  weight_kg: number | null;
  steps: number;
  water_ml: number;
  sleep_hours: number | null;
  workouts?: WorkoutEntry[];
  created_at: string;
}

export interface FoodProduct {
  name: string;
  brand: string | null;
  barcode: string;
  servingG: number;
  servingLabel?: string;
  category?: 'indian' | 'protein' | 'whole' | 'packaged' | 'snack' | 'drink';
  source?: 'Local Verified' | 'Open Food Facts' | 'USDA FoodData' | 'Label Scan' | 'Manual' | 'Saved Food';
  isEstimated?: boolean;
  missingNutrients?: string[];
  perServing: {
    calories: number;
    protein: number;
    carbs: number;
    fat: number;
    fiber: number;
    sugar: number;
    sodium: number;
  };
  nutriScore: string | null;
  novaGroup?: number | null;
  ingredientsText?: string | null;
  additives: string[];
  safetyGrade: SafetyGrade;
  safetyNotes: string[];
  image?: string | null;
}

export interface EntitlementsState {
  plan: 'free' | 'pro';
  status: 'active' | 'pending' | 'past_due' | 'cancelled' | 'refunded' | 'expired';
  billingCycle: 'monthly' | 'annual' | null;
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

export interface PricingConfig {
  currency: 'INR';
  monthlyPriceInr: number;
  annualPriceInr: number;
  paymentsEnabled: boolean;
  provider: 'razorpay';
}
