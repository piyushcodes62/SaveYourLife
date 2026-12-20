# SaveYourLife — Authentication Setup Guide

**Last Updated:** 2026-12-19

SaveYourLife uses **Supabase Auth** behind a thin server-side BFF (`/api/auth` on Netlify Functions, with matching Vite dev middleware) for real email verification, password hashing, session management, and password reset, paired with **server-side rate limiting and lockouts** (`server/rateLimit.ts`).

> **Live status:** The BFF and rate-limit logic are implemented and covered by mocked unit/route tests (`tests/security.test.ts`, 19 passing). Live Supabase email delivery, GoTrue endpoints, and Postgres RPCs have **not been executed against a provisioned project** in this environment.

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

## 2. Required Supabase Configuration (Manual Steps)

1. **Create/activate a Supabase project** at https://supabase.com/dashboard (the stale `.env` hostname from the original prototype no longer resolves).
2. **Enable Email Authentication & Verification**:
   - **Authentication → Providers → Email**: Enable Email provider; enable **Confirm email** (required so unverified users cannot sign in); set minimum password length to `8`.
3. **Configure Site URL & Redirect URLs**:
   - **Authentication → URL Configuration**: set **Site URL** to your production URL.
   - Add **Redirect URLs**: `http://localhost:5173/**`, `https://<your-domain>/**` (and any preview domains).
4. **Email Templates (Verification & Reset Password)**:
   - **Confirm signup**: default `{{ .ConfirmationURL }}` works; you can also support 6-digit OTP entry via `{{ .Token }}` or `{{ .SiteURL }}/?auth=verify&token_hash={{ .TokenHash }}&type=signup`.
   - **Reset password**: default `{{ .ConfirmationURL }}` works (`redirect_to` sends `?auth=reset` + token), or `{{ .SiteURL }}/?auth=reset&token_hash={{ .TokenHash }}&type=recovery` (optionally `{{ .Token }}` for recovery OTP).
5. **Configure Custom SMTP (recommended for production)**: Supabase's built-in sender has a low hourly limit; connect a provider such as Resend, Brevo, or Postmark under **Project Settings → Authentication → SMTP Settings**.
6. **Apply Database Migrations (required for persistence, RLS, lockouts, billing)**:
   - Run the four SQL files in `supabase/migrations/` **in order** (SQL Editor or Supabase CLI):
     1. `20261112125146_create_initial_schema.sql`
     2. `20261217100000_align_schema_and_security.sql`
     3. `20261219120000_saas_freemium_schema.sql`
     4. `20261219130000_security_hardening.sql`
   - These are **not yet applied/tested against a live database**; verify RLS, the profile role trigger, `ai_usage_logs` write denial, and lockout RPCs with two real test accounts (see `DEPLOYMENT_CHECKLIST.md`).
7. **Server environment**: set `SUPABASE_URL`, `SUPABASE_ANON_KEY`, and `SUPABASE_SERVICE_ROLE_KEY` (the service role is required for account deletion, AI usage logging, analytics/billing writes, admin metrics, and Postgres rate-limit/lockout RPCs).

---

## 3. Auth BFF Endpoints (`/api/auth?action=...`)

| Action | Purpose |
| --- | --- |
| `status` | Reports whether Supabase auth is configured (`configured: true/false`). |
| `register` | Creates a Supabase user, sends verification email; returns `201 { ok: true, verificationRequired: true }` with a generic message (no session issued; duplicates normalized to the same shape to prevent enumeration). |
| `login` | Signs in only verified accounts; unverified → `403 EMAIL_NOT_VERIFIED`; failures are uniform (`Invalid email or password.`); sets HttpOnly cookies on success. |
| `session` | Returns public user or `authenticated: false` (no `me` action). |
| `verify-email` | Accepts verification `token_hash`/callback token or 6-digit email OTP; lockout after 5 failures. |
| `resend-verification` | Uniform response + per-email cooldown. |
| `forgot-password` | Uniform response + per-email cooldown; sends Supabase recovery email. |
| `reset-password` | Accepts single-use `token_hash` or recovery OTP; enforces password policy; invalidates global sessions and clears cookies. |
| `logout` | Revokes Supabase session and clears auth cookies. |

- State-changing requests require same-origin (`Origin`/`Sec-Fetch-Site`/host validation).
- Provider calls have a 9-second timeout (`server/supabaseServer.ts`).
- Legacy client-side auth keys (`syl_users_v2`, `syl_session_v2`, `syl_otps_v2`) are purged at startup and no longer used.

---

## 4. Phone / SMS Verification Status

- Phone inputs validate **E.164 format with country code** (e.g., `+919876543210`).
- **SMS OTP verification is intentionally unavailable** and labelled as **Unavailable** in the UI because no SMS provider (Twilio, MessageBird, Vonage) is connected; `phoneVerified` is always `false`.
- To enable later: configure a phone provider in Supabase **Authentication → Providers → Phone**, connect an SMS provider, and add a server-side verification endpoint.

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
Priority: **Upstash Redis REST** → **Supabase Postgres RPC** → in-memory fallback (dev/single-instance).
- **Pepper:** In production (`NODE_ENV=production`), `RATE_LIMIT_PEPPER` is **mandatory**; `hashIdentifier()` throws if it is missing (auth fails closed). Outside production, a per-process random 32-byte fallback is used (no hardcoded pepper).
- **Shared rate limits & lockouts:** Upstash uses REST with a 3-second AbortController timeout. The Postgres backend calls service-role-only RPCs `check_rate_limit`, `check_lockout`, `record_auth_failure`, and `clear_auth_lockout` (created by migrations 3 and 4) with 3-second timeouts, sharing both window counters and lockout state across instances. If the shared backend is unreachable, the code falls back to per-instance memory, which is weaker across serverless instances — configure Upstash or the service role key in production.
- **Client IP:** on Netlify (`NETLIFY=true`), `x-nf-client-connection-ip` is trusted automatically; otherwise forwarding headers are used only via an explicit `TRUSTED_PROXY_IP_HEADER` allowlist, and the socket `remoteAddress` is used as the fallback. See `ENVIRONMENT_VARIABLES.md`.

---

## 6. Anti-Enumeration Behavior
- Login failure message is always `Invalid email or password.`
- `register`, `resend-verification`, and `forgot-password` return uniform responses.
- Duplicate-email provider errors on registration return the same `201 verificationRequired` shape as a fresh registration; other provider 4xx messages are replaced with a generic `400` (raw provider text is never forwarded).

---

## 7. Environment Variables Quick Reference

| Variable | Required? | Purpose |
| --- | --- | --- |
| `SUPABASE_URL` | Required for live auth/data | Supabase project URL |
| `SUPABASE_ANON_KEY` | Required for live auth/data | Public anon key used by `/api/auth` and RLS-scoped data calls |
| `SUPABASE_SERVICE_ROLE_KEY` | Required for deletion/billing/AI-logging/admin/RPCs | Service-role operations server-side only |
| `RATE_LIMIT_PEPPER` | **Required in production** | Secret pepper for identifier hashing |
| `UPSTASH_REDIS_REST_URL` / `UPSTASH_REDIS_REST_TOKEN` | Recommended (production) | Shared Upstash Redis rate limiting |
| `TRUSTED_PROXY_IP_HEADER` | Optional | Explicit trusted proxy header allowlist |
| `GROQ_API_KEY` | Optional | Enables live Groq AI Coach via `/api/coach` |
| `USDA_API_KEY` | Optional | Enables USDA FoodData Central via `/api/food` |

Full list: `ENVIRONMENT_VARIABLES.md` and `.env.example`.
