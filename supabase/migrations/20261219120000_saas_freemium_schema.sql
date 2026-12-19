/*
# SaveYourLife — Freemium SaaS Schema, Entitlements, AI Quotas, Analytics & RLS
*/

-- 1. Extend profiles with dietary preferences, allergies, consent, reminders, and role
ALTER TABLE profiles
  ADD COLUMN IF NOT EXISTS dietary_preference text NOT NULL DEFAULT 'none'
    CHECK (dietary_preference IN ('none', 'vegetarian', 'vegan', 'eggetarian', 'pescatarian', 'keto', 'gluten_free')),
  ADD COLUMN IF NOT EXISTS allergies text[] NOT NULL DEFAULT '{}',
  ADD COLUMN IF NOT EXISTS ai_consent boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS reminders_enabled boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS reminder_time text DEFAULT '09:00',
  ADD COLUMN IF NOT EXISTS role text NOT NULL DEFAULT 'user'
    CHECK (role IN ('user', 'admin'));

-- Prevent privilege escalation: regular users cannot change their own role column
CREATE OR REPLACE FUNCTION prevent_profile_role_change()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
AS $$
BEGIN
  IF NEW.role IS DISTINCT FROM OLD.role AND current_setting('request.jwt.claim.role', true) <> 'service_role' THEN
    NEW.role := OLD.role;
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_prevent_profile_role_change ON profiles;
CREATE TRIGGER trg_prevent_profile_role_change
  BEFORE UPDATE ON profiles
  FOR EACH ROW
  EXECUTE FUNCTION prevent_profile_role_change();

-- Allow users to delete their own profile row when deleting account
GRANT DELETE ON profiles TO authenticated;
DROP POLICY IF EXISTS "delete_own_profile" ON profiles;
CREATE POLICY "delete_own_profile" ON profiles FOR DELETE TO authenticated USING (auth.uid() = id);

-- 2. Extend meals with additives & safety notes arrays
ALTER TABLE meals
  ADD COLUMN IF NOT EXISTS additives text[] NOT NULL DEFAULT '{}',
  ADD COLUMN IF NOT EXISTS safety_notes text[] NOT NULL DEFAULT '{}';

-- 3. Pro Saved Meals & Custom Foods
CREATE TABLE IF NOT EXISTS saved_foods (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL DEFAULT auth.uid() REFERENCES auth.users(id) ON DELETE CASCADE,
  name text NOT NULL CHECK (char_length(name) BETWEEN 1 AND 160),
  brand text,
  serving_g numeric NOT NULL DEFAULT 100 CHECK (serving_g > 0 AND serving_g <= 10000),
  calories numeric NOT NULL DEFAULT 0 CHECK (calories >= 0 AND calories <= 20000),
  protein_g numeric NOT NULL DEFAULT 0 CHECK (protein_g >= 0 AND protein_g <= 2000),
  carbs_g numeric NOT NULL DEFAULT 0 CHECK (carbs_g >= 0 AND carbs_g <= 2000),
  fat_g numeric NOT NULL DEFAULT 0 CHECK (fat_g >= 0 AND fat_g <= 2000),
  fiber_g numeric NOT NULL DEFAULT 0 CHECK (fiber_g >= 0 AND fiber_g <= 500),
  sugar_g numeric NOT NULL DEFAULT 0 CHECK (sugar_g >= 0 AND sugar_g <= 2000),
  sodium_mg numeric NOT NULL DEFAULT 0 CHECK (sodium_mg >= 0 AND sodium_mg <= 50000),
  safety_grade text DEFAULT 'B',
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_saved_foods_user ON saved_foods (user_id, created_at DESC);
ALTER TABLE saved_foods ENABLE ROW LEVEL SECURITY;
GRANT SELECT, INSERT, DELETE ON saved_foods TO authenticated;

DROP POLICY IF EXISTS "read_own_saved_foods" ON saved_foods;
CREATE POLICY "read_own_saved_foods" ON saved_foods FOR SELECT TO authenticated USING (auth.uid() = user_id);
DROP POLICY IF EXISTS "insert_own_saved_foods" ON saved_foods;
CREATE POLICY "insert_own_saved_foods" ON saved_foods FOR INSERT TO authenticated WITH CHECK (auth.uid() = user_id);
DROP POLICY IF EXISTS "delete_own_saved_foods" ON saved_foods;
CREATE POLICY "delete_own_saved_foods" ON saved_foods FOR DELETE TO authenticated USING (auth.uid() = user_id);

-- 4. Subscriptions (server/webhook authoritative; clients can ONLY read their own row)
CREATE TABLE IF NOT EXISTS subscriptions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL UNIQUE REFERENCES auth.users(id) ON DELETE CASCADE,
  plan text NOT NULL DEFAULT 'free' CHECK (plan IN ('free', 'pro')),
  billing_cycle text CHECK (billing_cycle IN ('monthly', 'annual')),
  status text NOT NULL DEFAULT 'active'
    CHECK (status IN ('active', 'pending', 'past_due', 'cancelled', 'refunded', 'expired')),
  provider text CHECK (provider IN ('razorpay', 'stripe')),
  provider_customer_id text,
  provider_subscription_id text,
  price_inr int NOT NULL DEFAULT 0,
  current_period_start timestamptz,
  current_period_end timestamptz,
  cancel_at_period_end boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_subscriptions_user ON subscriptions (user_id);
CREATE INDEX IF NOT EXISTS idx_subscriptions_provider_sub ON subscriptions (provider_subscription_id);
ALTER TABLE subscriptions ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON subscriptions FROM anon, authenticated;
GRANT SELECT ON subscriptions TO authenticated;

DROP POLICY IF EXISTS "read_own_subscription" ON subscriptions;
CREATE POLICY "read_own_subscription" ON subscriptions FOR SELECT TO authenticated USING (auth.uid() = user_id);

-- 5. Payment webhook idempotency log (service_role only)
CREATE TABLE IF NOT EXISTS payment_events (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  provider text NOT NULL,
  provider_event_id text NOT NULL UNIQUE,
  event_type text NOT NULL,
  user_id uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  status text NOT NULL,
  amount_inr int,
  payload_summary jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE payment_events ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON payment_events FROM anon, authenticated;

-- 6. AI Usage & Cost Tracking (per user per day)
CREATE TABLE IF NOT EXISTS ai_usage_logs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  log_date date NOT NULL DEFAULT (CURRENT_DATE AT TIME ZONE 'utc'),
  mode text NOT NULL CHECK (mode IN ('local', 'groq')),
  prompt_tokens int NOT NULL DEFAULT 0,
  completion_tokens int NOT NULL DEFAULT 0,
  estimated_cost_usd numeric(10, 6) NOT NULL DEFAULT 0,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_ai_usage_user_date ON ai_usage_logs (user_id, log_date DESC);
ALTER TABLE ai_usage_logs ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON ai_usage_logs FROM anon;
GRANT SELECT, INSERT ON ai_usage_logs TO authenticated;

DROP POLICY IF EXISTS "read_own_ai_usage" ON ai_usage_logs;
CREATE POLICY "read_own_ai_usage" ON ai_usage_logs FOR SELECT TO authenticated USING (auth.uid() = user_id);
DROP POLICY IF EXISTS "insert_own_ai_usage" ON ai_usage_logs;
CREATE POLICY "insert_own_ai_usage" ON ai_usage_logs FOR INSERT TO authenticated WITH CHECK (auth.uid() = user_id);

-- 7. Privacy-safe Analytics Events (hashed user id; admin-only reads)
CREATE TABLE IF NOT EXISTS analytics_events (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  event_name text NOT NULL CHECK (char_length(event_name) BETWEEN 1 AND 64),
  user_id_hash text,
  metadata jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_analytics_event_time ON analytics_events (event_name, created_at DESC);
ALTER TABLE analytics_events ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON analytics_events FROM anon, authenticated;

DROP POLICY IF EXISTS "admin_read_analytics" ON analytics_events;
CREATE POLICY "admin_read_analytics" ON analytics_events
  FOR SELECT TO authenticated
  USING (
    EXISTS (
      SELECT 1 FROM profiles p WHERE p.id = auth.uid() AND p.role = 'admin'
    )
  );

-- 8. Persistent Shared Auth Rate Limit Table + Atomic RPC (service_role only)
CREATE TABLE IF NOT EXISTS auth_rate_limits (
  key text PRIMARY KEY,
  count int NOT NULL DEFAULT 0,
  reset_at timestamptz NOT NULL,
  locked_until timestamptz
);

ALTER TABLE auth_rate_limits ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON auth_rate_limits FROM anon, authenticated;

CREATE OR REPLACE FUNCTION check_rate_limit(
  p_key text,
  p_window_sec int,
  p_limit int
)
RETURNS TABLE(allowed boolean, retry_after_sec int, remaining int)
LANGUAGE plpgsql
SECURITY DEFINER
AS $$
DECLARE
  v_now timestamptz := now();
  v_row auth_rate_limits%ROWTYPE;
BEGIN
  INSERT INTO auth_rate_limits (key, count, reset_at)
  VALUES (p_key, 1, v_now + make_interval(secs => p_window_sec))
  ON CONFLICT (key) DO UPDATE
    SET count = CASE
          WHEN auth_rate_limits.reset_at <= v_now THEN 1
          ELSE auth_rate_limits.count + 1
        END,
        reset_at = CASE
          WHEN auth_rate_limits.reset_at <= v_now THEN v_now + make_interval(secs => p_window_sec)
          ELSE auth_rate_limits.reset_at
        END
  RETURNING * INTO v_row;

  IF v_row.count > p_limit THEN
    RETURN QUERY SELECT false, GREATEST(1, CEIL(EXTRACT(EPOCH FROM (v_row.reset_at - v_now)))::int), 0;
  ELSE
    RETURN QUERY SELECT true, 0, GREATEST(0, p_limit - v_row.count);
  END IF;
END;
$$;

REVOKE ALL ON FUNCTION check_rate_limit(text, int, int) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION check_rate_limit(text, int, int) TO service_role;
