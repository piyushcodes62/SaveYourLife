# SaveYourLife — Database Schema & Row Level Security (PostgreSQL / Supabase)

**Last Updated:** 2026-12-21
**Live status:** All four migrations in `supabase/migrations/` have been applied in order to the live Supabase project `saveyourlife-app` (ref `ushmlihvydccqzblyjdo`, West EU Ireland). The tables, functions, triggers, RLS policies, and service-role RPCs listed below exist in production. On 2026-12-21, live API/RLS tests verified two-account isolation, role-escalation normalization on INSERT and UPDATE, `ai_usage_logs` client-write denial, lockout/cooldown RPC behavior, and cascading account deletion. Test users/rows were cleaned up afterward. Backup/restore drills remain unverified.

---

## Migrations (apply in order)

1. `supabase/migrations/20261112125146_create_initial_schema.sql` — base `profiles`, `meals`, `daily_logs` tables, indexes, RLS enablement, owner-scoped CRUD policies.
2. `supabase/migrations/20261217100000_align_schema_and_security.sql` — schema alignment with the app (extended profile fields/targets, meal nutrition breakdown columns, daily log fields) and earlier RLS/constraint tightening.
3. `supabase/migrations/20261219120000_saas_freemium_schema.sql` — freemium SaaS extensions: profile preference/consent/role fields, `saved_foods`, `subscriptions`, `payment_events`, `ai_usage_logs`, `analytics_events`, `auth_rate_limits`, `check_rate_limit()` RPC, `prevent_profile_role_change()` trigger (UPDATE initially).
4. `supabase/migrations/20261219130000_security_hardening.sql` — additive, non-destructive hardening:
   - Recreates `prevent_profile_role_change()` + trigger as `BEFORE INSERT OR UPDATE` on `profiles` (closes INSERT role-escalation gap).
   - Adds CHECK bounds on `ai_usage_logs` (`prompt_tokens`/`completion_tokens` 0–200,000; `estimated_cost_usd` 0–10) and removes client INSERT/UPDATE/DELETE privileges on `ai_usage_logs` (SELECT-only for `authenticated`).
   - Adds `saved_foods` length CHECKs (`brand` NULL or ≤100 chars; `safety_grade` NULL or ≤4 chars).
   - Adds service-role-only distributed lockout RPCs `check_lockout(p_key)`, `record_auth_failure(p_key, p_max_failures, p_window_sec, p_lockout_sec)`, and `clear_auth_lockout(p_key)`.

---

## Tables & Relationships

### 1. `profiles` (`id uuid PK -> auth.users(id) ON DELETE CASCADE`)
- Stores user body metrics, computed targets, `dietary_preference`, `allergies text[]`, `ai_consent boolean`, `reminders_enabled boolean`, `reminder_time text`, and `role ('user' | 'admin')`.
- **CHECKs (migration 3):** `dietary_preference IN ('none','vegetarian','vegan','eggetarian','pescatarian','keto','gluten_free')`; `role IN ('user','admin')`; numeric body/target bounds per the migration.
- **RLS:** `authenticated` may `SELECT`, `INSERT`, `UPDATE`, `DELETE` rows where `auth.uid() = id` (own profile).
- **Privilege-escalation guard (`trg_prevent_profile_role_change`, BEFORE INSERT OR UPDATE):**
  - Determines caller role from `request.jwt.claim.role` with fallback to `request.jwt.claims` JSON `->> 'role'`.
  - Only callers with role `service_role` or direct superuser sessions (`session_user IN ('postgres','supabase_admin')`) may set `role`.
  - All other callers: `INSERT` is forced to `role = 'user'`; `UPDATE` preserves `OLD.role`. This prevents self-promotion to `admin` both on first profile creation and on later updates.

### 2. `meals` (`id uuid PK`, `user_id uuid -> auth.users(id) ON DELETE CASCADE`)
- Stores logged meals, nutrition breakdown (`calories`, macros, fiber/sugar/sodium), `nutri_score`, `safety_grade`, `additives text[]`, `safety_notes text[]`, and `logged_at`.
- **Index:** `idx_meals_user_logged (user_id, logged_at DESC)`.
- **RLS:** Owner-scoped CRUD (`auth.uid() = user_id`).
- **API behavior:** meal IDs are UUIDs; client-supplied UUIDs are validated and upserted idempotently (`on_conflict=id`), with `user_id` forced to the authenticated user.

### 3. `daily_logs` (`id uuid PK`, `user_id uuid -> auth.users(id) ON DELETE CASCADE`, `UNIQUE (user_id, log_date)`)
- Stores daily `weight_kg`, `steps`, `water_ml`, `sleep_hours`, and `workouts jsonb` (plus nutrition totals per migration 2).
- **Index:** `idx_daily_logs_user_date (user_id, log_date DESC)`.
- **RLS:** Owner-scoped CRUD (`auth.uid() = user_id`). Sync upserts on `(user_id, log_date)`.

### 4. `saved_foods` (`id uuid PK`, `user_id uuid -> auth.users(id) ON DELETE CASCADE`)
- Stores Pro users' saved favorite meals & custom foods.
- **CHECKs:** numeric bounds on `serving_g`, `calories`, macros, fiber, sugar, sodium (migration 3); `name` 1–160 chars; `brand` ≤100 chars and `safety_grade` ≤4 chars (migration 4).
- **RLS:** Owner-scoped `SELECT`, `INSERT`, `DELETE` (`auth.uid() = user_id`); no client UPDATE policy.
- **Entitlement:** Pro-only + 250-item quota enforced in `server/dataHandler.ts` (Free → `403 PRO_REQUIRED`; exceeding 250 → `403 SAVED_FOODS_LIMIT`).

### 5. `subscriptions` (`id uuid PK`, `user_id uuid UNIQUE -> auth.users(id) ON DELETE CASCADE`)
- Authoritative server-managed freemium entitlement table:
  - `plan ('free' | 'pro')`, `billing_cycle ('monthly' | 'annual')`, `status ('active' | 'pending' | 'past_due' | 'cancelled' | 'refunded' | 'expired')`
  - `provider`, `provider_customer_id`, `provider_subscription_id`, `price_inr int`
  - `current_period_start`, `current_period_end`, `cancel_at_period_end`, timestamps.
- **RLS:** `REVOKE ALL` from `anon, authenticated`, then `GRANT SELECT` only; policy `read_own_subscription` (`auth.uid() = user_id`). All writes occur via `service_role` (billing webhook/checkout).
- **Entitlement rule:** Pro is active only when `status = 'active'` with a valid future `current_period_end`, or `status = 'cancelled'` while `cancel_at_period_end = true` and still before `current_period_end`. Manual grants must set a future `current_period_end`.

### 6. `payment_events` (`id uuid PK`, `provider_event_id text UNIQUE`)
- Webhook idempotency and audit table (`provider`, `provider_event_id UNIQUE`, `event_type`, `user_id`, `status`, `amount_inr`, `payload_summary jsonb`, `created_at`).
- **RLS:** Enabled; all privileges revoked from `anon`/`authenticated` (`service_role` only).
- **Idempotency flow:** the BFF reserves the row before mutating `subscriptions`; a UNIQUE conflict (`409`/SQLSTATE `23505`) returns duplicate-success; if the subscription upsert fails the reserved row is deleted and `503` is returned so the provider retries.

### 7. `ai_usage_logs` (`id uuid PK`, `user_id uuid -> auth.users(id) ON DELETE CASCADE`)
- Tracks daily AI Coach calls, `log_date`, `mode ('local' | 'groq')`, `prompt_tokens`, `completion_tokens`, `estimated_cost_usd`.
- **CHECKs (migration 4):** `prompt_tokens` 0–200,000; `completion_tokens` 0–200,000; `estimated_cost_usd` 0–10.
- **RLS/privileges:** RLS enabled; `REVOKE ALL` from `anon`; `GRANT SELECT` to `authenticated`; policy `read_own_ai_usage` (`auth.uid() = user_id`). The earlier `insert_own_ai_usage` policy was dropped and INSERT/UPDATE/DELETE revoked from `authenticated`.
- **Writes:** `server/coachHandler.ts` reads/writes usage only via `SUPABASE_SERVICE_ROLE_KEY`; without a service role key, usage rows are not written (daily quota then falls back conservatively; no client-side workaround exists).

### 8. `analytics_events` (`id uuid PK`, `event_name text`, `user_id_hash text`, `metadata jsonb`)
- Privacy-safe lifecycle event log: `event_name` 1–64 chars, `user_id_hash` is a server-side peppered hash (never raw user ID/email), `metadata` allowlisted by the API before insert.
- **RLS:** Enabled; all privileges revoked from `anon`/`authenticated`; `INSERT` via `service_role` from `/api/data?resource=analytics`. `SELECT` policy `admin_read_analytics` allows rows only when the caller's profile has `role = 'admin'`.
- **Metadata allowlist (API):** keys `trackType`, `goal`, `cycle`, `source`, `plan`, `mode`, `entry`, `route` (max 8); enum-constrained keys reject unknown values; strings are stripped of control chars and capped at 40 chars; numbers clamped to ±1,000,000; booleans allowed. Unknown keys/objects dropped.

### 9. `auth_rate_limits` (`key text PK`, `count int`, `reset_at timestamptz`, `locked_until timestamptz`)
- Persistent fixed-window rate-limit counters and lockout state for the Postgres rate-limit backend.
- **RLS:** Enabled; all privileges revoked from `anon`/`authenticated`.
- **RPCs (all `SECURITY DEFINER`, `SET search_path = public`, revoked from PUBLIC/anon/authenticated, granted only to `service_role`):**
  - `check_rate_limit(p_key, p_window_sec, p_limit)` → `(allowed, retry_after_sec, remaining)` — atomic counter increment/reset; window rate limits.
  - `check_lockout(p_key)` → `(locked, retry_after_sec)` — read active lockout.
  - `record_auth_failure(p_key, p_max_failures, p_window_sec, p_lockout_sec)` → `(allowed, retry_after_sec, remaining)` — increments failure counter, sets `locked_until` on threshold.
  - `clear_auth_lockout(p_key)` — removes the lockout/counter row on successful authentication.

---

## Cascade & Account Deletion Semantics
- `profiles`, `meals`, `daily_logs`, `saved_foods`, `subscriptions`, and `ai_usage_logs` all reference `auth.users(id) ON DELETE CASCADE`; `payment_events.user_id` uses `ON DELETE SET NULL` (events are retained for financial audit).
- `POST /api/data?resource=delete-account` requires `SUPABASE_SERVICE_ROLE_KEY` (else `503 ACCOUNT_DELETION_UNAVAILABLE`, nothing deleted), deletes the Supabase Auth user via the admin API first (triggering cascades), then performs best-effort cleanup, and reports success only after admin deletion succeeds.

---

## Notes on Local Cache & Retired Demo Data
- There is no local demo mode: the former "Try Demo Profile" sandbox, its seeded records, and its session key were removed. Startup cleanup deletes any legacy `syl_demo_session_v1` key and `usr_demo_alex` profile/meals/logs/outbox entries.
- The legacy nullable `profiles.phone` column remains in the schema from migration `20261217100000_align_schema_and_security.sql` for migration compatibility, but the app no longer writes or returns phone numbers; no phone/SMS verification is offered.
- The offline sync outbox is client-side `localStorage` (`syl_sync_outbox_v1_<userId>`), not a database table.
