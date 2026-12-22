# SaveYourLife — Authentication Setup Guide

**Last Updated:** 2026-12-22

SaveYourLife uses **Supabase Auth** behind a thin server-side BFF (`/api/auth` on Netlify Functions, with matching Vite dev middleware) for real password hashing, session management, email verification when custom SMTP is available, and password reset, paired with **server-side rate limiting and lockouts** (`server/rateLimit.ts`). While custom SMTP is unavailable, `AUTH_AUTO_CONFIRM_SIGNUP=true` creates confirmed accounts through the service-role Admin API and signs the user in without sending a verification email; password-reset emails still use Supabase's built-in sender (rate-limited).

> **Live status (2026-12-22):** Supabase Auth is live in production (project `saveyourlife-app`, ref `ushmlihvydccqzblyjdo`, West EU Ireland) with Confirm email ON, email provider ON, minimum password length 8 with letters + digits, 6-digit OTP length, anonymous sign-ins/manual linking OFF, Site URL `https://saveyourlife-app.netlify.app`, and redirect URLs for production plus local dev. All four migrations are applied; Netlify production has `SUPABASE_URL`, `SUPABASE_ANON_KEY`, `SUPABASE_SERVICE_ROLE_KEY`, `RATE_LIMIT_PEPPER`, `AUTH_AUTO_CONFIRM_SIGNUP=true`, `UPSTASH_REDIS_REST_URL`, and `UPSTASH_REDIS_REST_TOKEN`. **77 earlier live checks passed** covering login/logout, unverified-email blocking, verification via `token_hash` and 6-digit OTP, password reset via recovery OTP/`accessToken` with global session invalidation, Postgres RPC lockouts/cooldowns, RLS isolation, entitlements, analytics, and account deletion. **Current signup/email mode (auto-confirm):** registration still creates an already-confirmed account via `POST /auth/v1/admin/users` (`email_confirm: true`) and signs in immediately (no verification email; email ownership is not verified). **Password-reset email delivery is now real and live-verified (2026-12-22):** `forgot-password` → `200` → external inbox received "Reset your password" from `noreply@mail.app.supabase.io` → provider verify redirect (`303`, recovery tokens) → app `reset-password` `200` → login with new password `200` → old password `401`; test user deleted. `/api/auth?action=status` reports `{ emailVerification: false, passwordReset: true, serverRateLimiting: true, autoConfirmSignup: true, emailDeliveryLimited: true }`; `resend-verification` returns `503 EMAIL_DELIVERY_UNAVAILABLE`. The built-in sender is rate-limited and unbranded; provider rate-limit errors on `forgot-password` map to truthful `503 EMAIL_DELIVERY_UNAVAILABLE`. Configure custom SMTP and remove `AUTH_AUTO_CONFIRM_SIGNUP` to restore email verification and reliable/branded delivery.

---

## 1. Why Supabase Auth + Thin `/api/auth` BFF?

- `@supabase/supabase-js` and `supabase/migrations/` are already part of the repository.
- Supabase GoTrue handles password hashing, single-use verification tokens, and time-limited password recovery emails on the server.
- Wrapping GoTrue behind `/api/auth` lets SaveYourLife:
  1. Store JWT access & refresh tokens in **`HttpOnly; SameSite=Lax`** cookies (`syl_at`, `syl_rt`, `Secure` on HTTPS) instead of `localStorage`.
  2. Enforce **server-side IP + peppered-email-hash rate limiting, 60s email cooldowns, and 5-failure lockouts (HTTP 429 + `Retry-After`)** before hitting Supabase.
  3. Block unverified email accounts from signing in and prevent email enumeration (uniform responses; duplicate-registration and other provider errors normalized).
  4. Invalidate all sessions globally on password reset (`/logout?scope=global`).

---

## 2. Supabase Configuration (Completed & Remaining)

1. **Supabase project — DONE:** Project `saveyourlife-app` (`ushmlihvydccqzblyjdo`, West EU Ireland) is active and healthy; the earlier paused prototype project was left untouched.
2. **Email Authentication & Verification — DONE (code paths live-verified; email delivery pending custom SMTP):**
   - **Authentication → Providers → Email**: Enable Email provider ON; **Confirm email** ON; anonymous sign-ins OFF; manual linking OFF.
   - While `AUTH_AUTO_CONFIRM_SIGNUP=true` is set in Netlify, signup bypasses Supabase's email sender via the Admin API (`email_confirm: true`), so the Confirm email setting does not block account creation; remove the flag once SMTP is connected.
   - **Passwords:** minimum length `8`; password requirements set to **Letters and digits** (matches server `validatePasswordPolicy`: 8–128 chars, at least one letter and one digit).
   - **OTP:** `MAILER_OTP_LENGTH=6` to match the app's `^\d{6}$` OTP validation; `MAILER_OTP_EXP=3600`.
3. **Site URL & Redirect URLs — DONE:**
   - **Authentication → URL Configuration**: Site URL `https://saveyourlife-app.netlify.app`.
   - Redirect URLs: `https://saveyourlife-app.netlify.app/**`, `http://localhost:5173/**`, `http://127.0.0.1:5173/**`.
4. **Email Templates — default link flow works (live-verified for password reset):**
   - Default **Confirm signup** `{{ .ConfirmationURL }}` redirects to `/?auth=verify` and the app verifies the returned session; **Reset password** redirects to `/?auth=reset` with recovery tokens. Admin-generated `token_hash` links were live-tested, and the default reset email was live-delivered to an external inbox on 2026-12-22.
   - Optional: include `{{ .Token }}` in the templates to also show the 6-digit OTP in emails (the app's verify/reset screens accept a 6-digit code via `/api/auth?action=verify-email` or `reset-password`).
5. **Custom SMTP — NOT CONFIGURED (required before public launch):** Supabase's built-in sender remains active (`smtp_host=default`). It delivered a real password-reset email on 2026-12-22 but has a low sending rate limit (`over_email_send_rate_limit` observed on signup) and is unbranded/unreliable for volume. Connect Resend/Brevo/Postmark/etc. under **Project Settings → Authentication → SMTP Settings**, then test real signup/reset emails end-to-end.
6. **Database Migrations — DONE:** All four SQL files were applied in order to the live project and verified on 2026-12-21 (tables, RLS policies, profile role trigger on INSERT/UPDATE, `ai_usage_logs` write denial, saved-food checks, service-role lockout RPCs, cascades):
   1. `20261112125146_create_initial_schema.sql`
   2. `20261217100000_align_schema_and_security.sql`
   3. `20261219120000_saas_freemium_schema.sql`
   4. `20261219130000_security_hardening.sql`
7. **Server environment — DONE:** Netlify production has `SUPABASE_URL`, `SUPABASE_ANON_KEY`, `SUPABASE_SERVICE_ROLE_KEY`, `RATE_LIMIT_PEPPER`, `AUTH_AUTO_CONFIRM_SIGNUP=true`, `UPSTASH_REDIS_REST_URL`, and `UPSTASH_REDIS_REST_TOKEN` configured (values not committed; auto-confirm and the temporary Upstash DB are transitional — see §5). Service role is required for account deletion, AI usage logging, analytics/billing writes, admin metrics, Postgres rate-limit/lockout failover RPCs, and auto-confirm account creation.

---

## 3. Auth BFF Endpoints (`/api/auth?action=...`)

| Action | Purpose |
| --- | --- |
| `status` | Reports whether Supabase auth is configured and current capabilities: `features.emailVerification`, `features.passwordReset`, `features.serverRateLimiting`, `features.autoConfirmSignup`, and `features.emailDeliveryLimited`. |
| `register` | **With `AUTH_AUTO_CONFIRM_SIGNUP=true`:** creates an already-confirmed user via service-role `POST /auth/v1/admin/users`, signs in via the password grant, sets HttpOnly cookies, and returns `201 { ok: true, authenticated: true, user }`. Duplicate emails return a generic `400` with no cookies (no enumeration). **Without the flag:** creates a Supabase user, sends a verification email, and returns `201 { ok: true, verificationRequired: true }` with a generic message (no session issued; duplicates normalized to the same shape). |
| `login` | Signs in only verified accounts; unverified → `403 EMAIL_NOT_VERIFIED`; failures are uniform (`Invalid email or password.`); sets HttpOnly cookies on success. |
| `session` | Returns public user or `authenticated: false` (no `me` action). |
| `verify-email` | Accepts verification `token_hash`/callback token (`accessToken` + `refreshToken`) or 6-digit email OTP; lockout after 5 failures. |
| `resend-verification` | Uniform response + per-email cooldown; in auto-confirm mode returns `503 EMAIL_DELIVERY_UNAVAILABLE` (no emails can be sent). |
| `forgot-password` | Uniform response + per-email cooldown; triggers a real Supabase recovery email (live-verified via the built-in sender on 2026-12-22). In auto-confirm mode it still sends through the provider's default sender (`emailDeliveryLimited: true`); provider rate-limit errors map to truthful `503 EMAIL_DELIVERY_UNAVAILABLE`. |
| `reset-password` | Accepts single-use `token_hash`, recovery `accessToken`, or recovery OTP; enforces password policy; invalidates global sessions and clears cookies. |
| `logout` | Revokes Supabase session and clears auth cookies. |

- State-changing requests require same-origin (`Origin`/`Sec-Fetch-Site`/host validation).
- Provider calls have a 9-second timeout (`server/supabaseServer.ts`).
- Legacy client-side auth keys and retired local demo data (`syl_users_v2`, `syl_session_v2`, `syl_otps_v2`, `syl_app_settings_v2`, `syl_demo_session_v1`, `usr_demo_alex` profile/meals/logs/outbox) are purged at startup and no longer used.

---

## 4. Phone / SMS Verification (Not Offered)

- Phone numbers are **not collected or stored**; the optional phone field, E.164 validation, and `phoneVerified`/`phoneVerificationAvailable`/`smsProvider` fields were removed.
- `phoneVerificationAvailable: false`, `smsProvider`, and `phoneVerified` no longer appear in `/api/auth` responses; `status` returns only `configured` and email/password capability flags (`emailVerification`, `passwordReset`, `serverRateLimiting`, `autoConfirmSignup`, `emailDeliveryLimited`).
- Email is the sole verification and recovery channel. If phone/SMS auth is added later, connect a real SMS provider in Supabase and add a server-side verification endpoint rather than storing unverified numbers.

---

## 5. Rate Limiting Configuration (`server/rateLimit.ts`)

| Action | IP Limit | Account/Email Limit | Cooldown / Lockout |
| --- | --- | --- | --- |
| `register` | 6 / 15 min | 3 / 15 min | 60s cooldown per email |
| `login` | 20 / 15 min | — | 5 failed attempts → 15 min lockout |
| `verify-email` | 15 / 15 min | — | 5 failed attempts → 15 min lockout |
| `resend-verification` | 6 / 15 min | 3 / 15 min | 60s cooldown per email |
| `forgot-password` | 6 / 15 min | 3 / 15 min | 60s cooldown per email |
| `reset-password` | 10 / 15 min | — | 5 failed attempts → 15 min lockout |
| `coach` (`/api/coach`) | 20 / 10 min | — | HTTP 429 on exceed; daily AI quota 5 Free / 50 Pro |
| `food` (`/api/food`) | 40 / 5 min | — | HTTP 429 on exceed |
| `data` (`/api/data`, per user) | — | 90 / min | HTTP 429 on exceed |
| `billing` mutations (`/api/billing`, per user) | — | 10 / 5 min | HTTP 429 on exceed |
| `analytics` (`/api/data?resource=analytics`) | 30 / min | — | HTTP 429 on exceed |

### Backends & Production Requirements
Priority: **Upstash Redis REST** (primary when configured) → **Supabase Postgres RPC** (automatic failover when Upstash and Supabase are both configured) → in-memory (local dev / tests only).
- **Production active backend (verified 2026-12-22):** Netlify production has **Upstash Redis** primary (`UPSTASH_REDIS_REST_URL`/`UPSTASH_REDIS_REST_TOKEN`, temporary Start Redis DB `e856ebbe-4b06-4a31-ba25-2bbad0fe1926` at `https://native-impala-163593.upstash.io`, expires **2026-12-25T09:58:23Z**) with **Supabase Postgres RPC** as failover. **Action required:** claim the temporary DB via `https://upstash.com/start-redis/console/e856ebbe-4b06-4a31-ba25-2bbad0fe1926` before it expires; if it expires unclaimed, production stays up on the Postgres RPC failover but loses Upstash. Live-verified 2026-12-22: Upstash keys are written with the real per-client IP from Netlify `context.ip` (not `127.0.0.1`), anonymous coach POSTs returned `200` ×3 then `429 PREVIEW_QUOTA_REACHED` (`Retry-After: 3600`), and earlier Postgres RPC checks verified 5-failure login lockout (`429`, `Retry-After: 900`) and 60-second forgot-password cooldown (`429`).
- **Failover behavior:** `FailoverRateLimitStore` catches only `RateLimitUnavailableError` from Upstash, logs `rate_limit_primary_failed_over`, opens a ~60s per-process circuit breaker to skip the failing primary, and delegates to the Supabase RPC store. Failover logic is unit-tested (primary down → secondary, cooldown skip, both failing → `RateLimitUnavailableError`); a live Upstash outage drill was not run. Partial/invalid Upstash config still returns an unavailable store (no silent fallback). If both persistent backends fail, handlers return `503 RATE_LIMIT_UNAVAILABLE`.
- **Pepper:** In production (`NODE_ENV=production`), `RATE_LIMIT_PEPPER` is **mandatory** and is configured in Netlify; `hashIdentifier()` throws if it is missing (auth fails closed). Outside production, a per-process random 32-byte fallback is used (no hardcoded pepper).
- **Fail-closed production behavior:** a persistent distributed backend is required. If Upstash/Postgres are both unconfigured, the Upstash configuration is partial/invalid, or every configured persistent backend errors/times out, the rate-limit store throws and handlers return **HTTP `503` `RATE_LIMIT_UNAVAILABLE`** (`Retry-After: 5`). Production never falls back to per-instance memory (memory is used only outside production).
- **Atomic shared limits & lockouts:** Upstash uses REST `/pipeline` with atomic Lua `EVAL` scripts and a 3-second AbortController timeout. The Postgres backend calls service-role-only RPCs `check_rate_limit`, `check_lockout`, `record_auth_failure`, and `clear_auth_lockout` (migrations 3 and 4) with 3-second timeouts. Account/email window keys use `rl:`, cooldown keys use `cd:`, and failure/lockout keys use `fl:` prefixes, so each primitive is isolated.
- **Client IP:** Netlify Functions v2 expose the verified client IP as `context.ip` (second handler argument), which `netlify/functions/*.ts` pass through `runWebHandler` to `extractClientIp`; it takes precedence over any forwarding header. `x-nf-client-connection-ip` remains usable via `TRUSTED_PROXY_IP_HEADER` or the `NETLIFY=true` fallback; otherwise forwarding headers are ignored and the socket/fallback address is used. See `ENVIRONMENT_VARIABLES.md`.

---

## 6. Anti-Enumeration Behavior
- Login failure message is always `Invalid email or password.`
- `register`, `resend-verification`, and `forgot-password` return uniform responses.
- In email-verification mode, duplicate-email provider errors on registration return the same `201 verificationRequired` shape as a fresh registration; other provider 4xx messages are replaced with a generic `400` (raw provider text is never forwarded).
- In auto-confirm mode, duplicate-email admin errors (`email_exists`) return the same generic `400` (`Could not create account. If this email is already registered, please sign in instead.`) without setting cookies; raw provider text is never forwarded.

---

## 7. Environment Variables Quick Reference

| Variable | Required? | Purpose |
| --- | --- | --- |
| `SUPABASE_URL` | Required for live auth/data (**configured in Netlify**) | Supabase project URL |
| `SUPABASE_ANON_KEY` | Required for live auth/data (**configured in Netlify**) | Public anon key used by `/api/auth` and RLS-scoped data calls |
| `SUPABASE_SERVICE_ROLE_KEY` | Required for deletion/billing/AI-logging/admin/RPCs (**configured in Netlify**) | Service-role operations server-side only |
| `RATE_LIMIT_PEPPER` | **Required in production** (**configured in Netlify**) | Secret pepper for identifier hashing |
| `AUTH_AUTO_CONFIRM_SIGNUP` | Optional, currently **`true` in Netlify** | When exactly `true`, registration creates a confirmed account via the service-role Admin API and signs in immediately (no email sent). Requires `SUPABASE_SERVICE_ROLE_KEY`. Remove after custom SMTP is configured. |
| `UPSTASH_REDIS_REST_URL` / `UPSTASH_REDIS_REST_TOKEN` | Optional, **configured in Netlify production** (temporary DB) | Primary shared Upstash Redis rate limiting with automatic Supabase Postgres RPC failover. The temporary DB expires 2026-12-25T09:58:23Z unless claimed via the Upstash console URL. Partial/invalid config fails closed (`503 RATE_LIMIT_UNAVAILABLE`). |
| `TRUSTED_PROXY_IP_HEADER` | Optional | Explicit trusted proxy header allowlist |
| `APP_ORIGIN` (or `PUBLIC_APP_URL`) | Optional (recommended in production; not configured yet) | Canonical public origin used to build/allowlist auth email verification and password-reset redirect links |
| `GROQ_API_KEY` | Optional (not configured) | Enables live Groq AI Coach via `/api/coach`; falls back to local coach |
| `USDA_API_KEY` | Optional (not configured) | Enables USDA FoodData Central via `/api/food`; falls back to Local DB + OFF |

Full list: `ENVIRONMENT_VARIABLES.md` and `.env.example`.
