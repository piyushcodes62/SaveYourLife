/*
# SaveYourLife — Security hardening (additive, non-destructive)

1. Prevent profile role escalation on BOTH INSERT and UPDATE.
   - The previous BEFORE UPDATE trigger left a gap: a brand-new authenticated
     user with no profile row could INSERT role = 'admin' directly (RLS only
     checked auth.uid() = id). This trigger closes that gap and normalizes
     role claims using both legacy and JSON JWT claim settings.
2. Bound ai_usage_logs values and stop authenticated clients from inserting
   arbitrary usage/cost rows directly. Usage logging moves to service_role
   (server-side BFF); users may still read their own rows.
3. Add defensive bounds on saved_foods text/brand fields (already numeric-bounded).
4. Distributed lockout RPCs (check_lockout / record_auth_failure / clear_auth_lockout)
   so the Supabase Postgres rate-limit backend shares lockouts across instances.
*/

-- 1. Role escalation guard (INSERT + UPDATE)
CREATE OR REPLACE FUNCTION prevent_profile_role_change()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_claim_role text;
  v_claims text;
BEGIN
  v_claim_role := coalesce(current_setting('request.jwt.claim.role', true), '');
  v_claims := coalesce(nullif(current_setting('request.jwt.claims', true), ''), '{}');
  IF v_claim_role = '' THEN
    BEGIN
      v_claim_role := coalesce(v_claims::jsonb ->> 'role', '');
    EXCEPTION WHEN others THEN
      v_claim_role := '';
    END;
  END IF;

  -- Only service_role (server BFF/admin tooling) or a direct superuser session
  -- may set a non-default role. Regular authenticated callers are normalized.
  IF v_claim_role = 'service_role' OR session_user IN ('postgres', 'supabase_admin') THEN
    RETURN NEW;
  END IF;

  IF TG_OP = 'INSERT' THEN
    NEW.role := 'user';
  ELSE
    NEW.role := OLD.role;
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_prevent_profile_role_change ON profiles;
CREATE TRIGGER trg_prevent_profile_role_change
  BEFORE INSERT OR UPDATE ON profiles
  FOR EACH ROW
  EXECUTE FUNCTION prevent_profile_role_change();

-- 2. AI usage log integrity and write restriction
ALTER TABLE ai_usage_logs
  DROP CONSTRAINT IF EXISTS ai_usage_logs_prompt_tokens_bounds,
  DROP CONSTRAINT IF EXISTS ai_usage_logs_completion_tokens_bounds,
  DROP CONSTRAINT IF EXISTS ai_usage_logs_estimated_cost_bounds;

ALTER TABLE ai_usage_logs
  ADD CONSTRAINT ai_usage_logs_prompt_tokens_bounds
    CHECK (prompt_tokens >= 0 AND prompt_tokens <= 200000),
  ADD CONSTRAINT ai_usage_logs_completion_tokens_bounds
    CHECK (completion_tokens >= 0 AND completion_tokens <= 200000),
  ADD CONSTRAINT ai_usage_logs_estimated_cost_bounds
    CHECK (estimated_cost_usd >= 0 AND estimated_cost_usd <= 10);

-- Clients may only read their own usage rows. Writes happen exclusively via
-- the server BFF using SUPABASE_SERVICE_ROLE_KEY.
DROP POLICY IF EXISTS "insert_own_ai_usage" ON ai_usage_logs;
REVOKE INSERT, UPDATE, DELETE ON ai_usage_logs FROM authenticated;
GRANT SELECT ON ai_usage_logs TO authenticated;

-- 3. Distributed lockout RPCs for the Supabase Postgres rate-limit backend
CREATE OR REPLACE FUNCTION check_lockout(p_key text)
RETURNS TABLE(locked boolean, retry_after_sec int)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_until timestamptz;
BEGIN
  SELECT locked_until INTO v_until FROM auth_rate_limits WHERE key = p_key;
  IF v_until IS NOT NULL AND v_until > now() THEN
    RETURN QUERY SELECT true, GREATEST(1, CEIL(EXTRACT(EPOCH FROM (v_until - now())))::int);
  ELSE
    RETURN QUERY SELECT false, 0;
  END IF;
END;
$$;

CREATE OR REPLACE FUNCTION record_auth_failure(
  p_key text,
  p_max_failures int,
  p_window_sec int,
  p_lockout_sec int
)
RETURNS TABLE(allowed boolean, retry_after_sec int, remaining int)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_now timestamptz := now();
  v_row auth_rate_limits%ROWTYPE;
  v_until timestamptz;
BEGIN
  INSERT INTO auth_rate_limits (key, count, reset_at, locked_until)
  VALUES (p_key, 1, v_now + make_interval(secs => p_window_sec), NULL)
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

  IF v_row.locked_until IS NOT NULL AND v_row.locked_until > v_now THEN
    RETURN QUERY SELECT false, GREATEST(1, CEIL(EXTRACT(EPOCH FROM (v_row.locked_until - v_now)))::int), 0;
    RETURN;
  END IF;

  IF v_row.count >= p_max_failures THEN
    v_until := v_now + make_interval(secs => p_lockout_sec);
    UPDATE auth_rate_limits SET locked_until = v_until WHERE key = p_key;
    RETURN QUERY SELECT false, p_lockout_sec, 0;
  ELSE
    RETURN QUERY SELECT true, 0, GREATEST(0, p_max_failures - v_row.count);
  END IF;
END;
$$;

CREATE OR REPLACE FUNCTION clear_auth_lockout(p_key text)
RETURNS void
LANGUAGE sql
SECURITY DEFINER
SET search_path = public
AS $$
  DELETE FROM auth_rate_limits WHERE key = p_key;
$$;

REVOKE ALL ON FUNCTION check_lockout(text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION record_auth_failure(text, int, int, int) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION clear_auth_lockout(text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION check_lockout(text) TO service_role;
GRANT EXECUTE ON FUNCTION record_auth_failure(text, int, int, int) TO service_role;
GRANT EXECUTE ON FUNCTION clear_auth_lockout(text) TO service_role;

-- 4. Defensive length bounds on saved_foods free-text columns
ALTER TABLE saved_foods
  DROP CONSTRAINT IF EXISTS saved_foods_brand_length,
  DROP CONSTRAINT IF EXISTS saved_foods_grade_length;

ALTER TABLE saved_foods
  ADD CONSTRAINT saved_foods_brand_length CHECK (brand IS NULL OR char_length(brand) <= 100),
  ADD CONSTRAINT saved_foods_grade_length CHECK (safety_grade IS NULL OR char_length(safety_grade) <= 4);
