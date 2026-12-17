/*
# SaveYourLife — initial schema

1. New Tables
- `profiles` — one row per user, extends the built-in auth user.
  - `id` (uuid, primary key, matches the auth user id)
  - `email` (text)
  - `full_name` (text)
  - `track_type` (text, 'gym' | 'no_gym') — which dashboard the user gets
  - `goal` (text, 'lose' | 'maintain' | 'gain')
  - `sex` (text, 'male' | 'female' | 'other')
  - `age` (int)
  - `height_cm` (numeric)
  - `weight_kg` (numeric)
  - `activity_level` (text, 'sedentary' | 'light' | 'moderate' | 'active' | 'athlete')
  - `daily_calorie_goal` (int, computed at onboarding)
  - `daily_step_goal` (int, default 8000)
  - `created_at`, `updated_at` (timestamps)

- `meals` — one row per logged food item.
  - `id` (uuid, primary key)
  - `user_id` (uuid, defaults to the authenticated user)
  - `name` (text), `brand` (text)
  - `barcode` (text)
  - `meal_type` (text: breakfast/lunch/dinner/snack)
  - `serving_g` (numeric), `calories` (numeric), `protein_g`, `carbs_g`, `fat_g`, `fiber_g`, `sugar_g`, `sodium_mg` (numeric)
  - `nutri_score` (text, A–E or null), `safety_grade` (text, A–E), `additives_count` (int)
  - `logged_at` (timestamptz)

- `daily_logs` — one row per user per day with health metrics.
  - `id` (uuid, primary key)
  - `user_id` (uuid, defaults to the authenticated user)
  - `log_date` (date)
  - `weight_kg` (numeric, nullable — updated when the user weighs in)
  - `steps` (int, default 0)
  - `water_ml` (int, default 0)
  - `sleep_hours` (numeric)
  - `unique(user_id, log_date)` — one row per day

2. Security
- Enable RLS on all three tables.
- Grant full CRUD on `meals` and `daily_logs` to `authenticated` only, plus
  SELECT/UPDATE on `profiles` for authenticated, INSERT on profiles.
- Owner-scoped policies: every user can only read/write their own rows via
  auth.uid() checks.
- profiles.id defaults to auth.uid() so the onboarding insert works without
  threading the user id from the client.
- unique constraint on (user_id, log_date) prevents duplicate daily rows.
*/
CREATE TABLE IF NOT EXISTS profiles (
  id uuid PRIMARY KEY DEFAULT auth.uid() REFERENCES auth.users(id) ON DELETE CASCADE,
  email text,
  full_name text,
  track_type text NOT NULL DEFAULT 'no_gym' CHECK (track_type IN ('gym', 'no_gym')),
  goal text NOT NULL DEFAULT 'maintain' CHECK (goal IN ('lose', 'maintain', 'gain')),
  sex text CHECK (sex IN ('male', 'female', 'other')),
  age int,
  height_cm numeric,
  weight_kg numeric,
  activity_level text DEFAULT 'moderate',
  daily_calorie_goal int,
  daily_step_goal int DEFAULT 8000,
  created_at timestamptz DEFAULT now(),
  updated_at timestamptz DEFAULT now()
);

CREATE TABLE IF NOT EXISTS meals (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL DEFAULT auth.uid() REFERENCES auth.users(id) ON DELETE CASCADE,
  name text NOT NULL,
  brand text,
  barcode text,
  meal_type text NOT NULL DEFAULT 'snack' CHECK (meal_type IN ('breakfast', 'lunch', 'dinner', 'snack')),
  serving_g numeric,
  calories numeric NOT NULL DEFAULT 0,
  protein_g numeric DEFAULT 0,
  carbs_g numeric DEFAULT 0,
  fat_g numeric DEFAULT 0,
  fiber_g numeric DEFAULT 0,
  sugar_g numeric DEFAULT 0,
  sodium_mg numeric DEFAULT 0,
  nutri_score text,
  safety_grade text,
  additives_count int,
  logged_at timestamptz DEFAULT now()
);

CREATE TABLE IF NOT EXISTS daily_logs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL DEFAULT auth.uid() REFERENCES auth.users(id) ON DELETE CASCADE,
  log_date date NOT NULL DEFAULT (CURRENT_DATE AT TIME ZONE 'utc'),
  weight_kg numeric,
  steps int NOT NULL DEFAULT 0,
  water_ml int NOT NULL DEFAULT 0,
  sleep_hours numeric,
  created_at timestamptz DEFAULT now(),
  UNIQUE (user_id, log_date)
);

CREATE INDEX IF NOT EXISTS idx_meals_user_logged ON meals (user_id, logged_at DESC);
CREATE INDEX IF NOT EXISTS idx_daily_logs_user_date ON daily_logs (user_id, log_date DESC);

ALTER TABLE profiles ENABLE ROW LEVEL SECURITY;
ALTER TABLE meals ENABLE ROW LEVEL SECURITY;
ALTER TABLE daily_logs ENABLE ROW LEVEL SECURITY;

GRANT SELECT, INSERT, UPDATE ON profiles TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON meals TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON daily_logs TO authenticated;

-- profiles: user can read + update their own, insert their own at onboarding
DROP POLICY IF EXISTS "read_own_profile" ON profiles;
CREATE POLICY "read_own_profile" ON profiles FOR SELECT TO authenticated USING (auth.uid() = id);

DROP POLICY IF EXISTS "insert_own_profile" ON profiles;
CREATE POLICY "insert_own_profile" ON profiles FOR INSERT TO authenticated WITH CHECK (auth.uid() = id);

DROP POLICY IF EXISTS "update_own_profile" ON profiles;
CREATE POLICY "update_own_profile" ON profiles FOR UPDATE TO authenticated USING (auth.uid() = id) WITH CHECK (auth.uid() = id);

-- meals: owner-scoped CRUD
DROP POLICY IF EXISTS "read_own_meals" ON meals;
CREATE POLICY "read_own_meals" ON meals FOR SELECT TO authenticated USING (auth.uid() = user_id);

DROP POLICY IF EXISTS "insert_own_meals" ON meals;
CREATE POLICY "insert_own_meals" ON meals FOR INSERT TO authenticated WITH CHECK (auth.uid() = user_id);

DROP POLICY IF EXISTS "update_own_meals" ON meals;
CREATE POLICY "update_own_meals" ON meals FOR UPDATE TO authenticated USING (auth.uid() = user_id) WITH CHECK (auth.uid() = user_id);

DROP POLICY IF EXISTS "delete_own_meals" ON meals;
CREATE POLICY "delete_own_meals" ON meals FOR DELETE TO authenticated USING (auth.uid() = user_id);

-- daily_logs: owner-scoped CRUD
DROP POLICY IF EXISTS "read_own_daily_logs" ON daily_logs;
CREATE POLICY "read_own_daily_logs" ON daily_logs FOR SELECT TO authenticated USING (auth.uid() = user_id);

DROP POLICY IF EXISTS "insert_own_daily_logs" ON daily_logs;
CREATE POLICY "insert_own_daily_logs" ON daily_logs FOR INSERT TO authenticated WITH CHECK (auth.uid() = user_id);

DROP POLICY IF EXISTS "update_own_daily_logs" ON daily_logs;
CREATE POLICY "update_own_daily_logs" ON daily_logs FOR UPDATE TO authenticated USING (auth.uid() = user_id) WITH CHECK (auth.uid() = user_id);

DROP POLICY IF EXISTS "delete_own_daily_logs" ON daily_logs;
CREATE POLICY "delete_own_daily_logs" ON daily_logs FOR DELETE TO authenticated USING (auth.uid() = user_id);