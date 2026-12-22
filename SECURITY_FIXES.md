# SaveYourLife — Security Fixes Summary

**Last Updated:** 2026-12-22
**Code State:** Deployed to Netlify (`saveyourlife-app.netlify.app`, latest deploy `6b2a51c09586f1940be5437d`); Supabase project `saveyourlife-app` provisioned with all four migrations applied and production env vars configured (including temporary Upstash Redis primary + Supabase RPC failover). Hardening pass 2 committed/deployed (`7c5de8a`), followed by browser/Lighthouse fixes (`5b1ef7e`, `7572d53`), then final auth/rate-limit fixes (`7c6e8b8` real password-reset emails + Upstash failover; `6dfb15d` Netlify `context.ip` per-client rate limiting).
**Verification:** Local `typecheck`, `lint`, `test` (**62/62**: 22 baseline + 17 server platform/auth + 12 server handlers + 11 client logic), `build`, and `audit` (0 vulnerabilities) pass. Live production verification on 2026-12-21: **60/60** end-to-end + **17/17** OTP/reset checks passed against Supabase + Netlify. Live verification on 2026-12-22 final deploy: **36/36** API smoke checks; browser E2E (signup → onboarding → dashboard/logging/coach/food/Label OCR → settings → account deletion); public Lighthouse routes all **1.0 accessibility / 1.0 best-practices / 1.0 SEO** with zero failures, signed-in Today/Label Check/Progress also 1.0/1.0/1.0; `/robots.txt` and `/sitemap.xml` served correctly; **real password-reset email delivered to an external inbox and reset E2E completed**; **Upstash Redis primary active with real per-client IP keys** (anonymous coach 3×200 then 4th `429 PREVIEW_QUOTA_REACHED`, `Retry-After: 3600`); all test data cleaned up. **Hardening pass 2:** summary in §13; **final fixes:** §14. **Signup/email mode:** Supabase's default sender is rate-limited (public signup returned `429 over_email_send_rate_limit`; no custom SMTP), so production sets `AUTH_AUTO_CONFIRM_SIGNUP=true`: registration creates an already-confirmed account via the service-role Admin API and signs in immediately (no verification email), while `forgot-password` now sends a real recovery email through the default sender (live-verified; provider rate limit → `503 EMAIL_DELIVERY_UNAVAILABLE`) and `resend-verification` returns `503 EMAIL_DELIVERY_UNAVAILABLE`. The "Try Demo Profile" sandbox and phone/SMS verification fields were removed. Razorpay, custom SMTP, Groq, USDA, and `APP_ORIGIN` remain unconfigured (features truthfully disabled/degraded; payments disabled). The temporary Upstash DB expires 2026-12-25T09:58:23Z unless claimed; Supabase RPC is automatic failover.

This document lists the security and reliability fixes implemented in the current codebase, grouped by area.

---

## 1. Real Server-Managed Authentication & Session Hardening
- **Removed client-side fake authentication** (`src/lib/storage.ts`, `src/lib/AuthProvider.tsx`, `src/pages/Login.tsx`):
  - Eliminated localStorage user/password/OTP records (`syl_users_v2`, `syl_session_v2`, `syl_otps_v2`), client-side SHA-256/FNV password hashing, and fake OTP display.
  - Legacy unsafe keys from older builds are purged at startup via `purgeLegacyUnsafeStorage()`.
- **Server-side Auth BFF** (`server/authHandlers.ts`, `netlify/functions/auth.ts`, Vite dev middleware):
  - Proxies Supabase Auth (GoTrue) endpoints for registration, login, logout, session refresh, email verification, resend, forgot-password, and reset-password.
  - Sets **`HttpOnly; SameSite=Lax; Path=/`** cookies (`syl_at`, `syl_rt`, with `Secure` on HTTPS) so JWTs are never stored in localStorage or exposed to client JS.
  - Enforces same-origin checks (`isSameOriginRequest`) on state-changing requests.
  - Supabase provider calls have a 9-second AbortController timeout (`server/supabaseServer.ts`).
- **Local demo sandbox removed**: the "Try Demo Profile" CTA, demo session/seed storage (`syl_demo_session_v1`, `usr_demo_alex`), `isDemo` sync bypasses, and demo-only UI branches were deleted; startup cleanup purges any legacy demo cache left in browsers.

## 2. Email Verification, Password Reset & Removal of Phone/SMS
- **Email verification** (`server/authHandlers.ts`, `src/pages/Login.tsx`):
  - With `AUTH_AUTO_CONFIRM_SIGNUP` off (custom SMTP configured), registration sends a real Supabase verification email and **never** issues a session before verification. With `AUTH_AUTO_CONFIRM_SIGNUP=true` (current production, no custom SMTP), registration creates a confirmed account via the service-role Admin API and signs in immediately without sending email.
  - Login blocks unverified accounts (`403 EMAIL_NOT_VERIFIED`).
  - Supports verification links (`token_hash`), callback tokens, and 6-digit email OTP entry; OTPs are never displayed in the UI or logs.
- **Auto-confirm signup workaround (`AUTH_AUTO_CONFIRM_SIGNUP=true`)**:
  - Enabled in production only because Supabase's built-in email sender is rate-limited without custom SMTP. Registration creates a confirmed user via service-role `POST /auth/v1/admin/users` (`email_confirm: true`), signs in via the password grant, and sets HttpOnly cookies; no verification email is sent.
  - Duplicate emails return a generic `400` without cookies (no account enumeration). `forgot-password` triggers a real Supabase recovery email even in auto-confirm mode, using the provider's built-in sender (`emailDeliveryLimited: true`); provider `over_email_send_rate_limit` maps to truthful `503 EMAIL_DELIVERY_UNAVAILABLE`. `resend-verification` returns `503 EMAIL_DELIVERY_UNAVAILABLE` (no verification emails can be sent in auto-confirm mode).
  - `/api/auth?action=status` reports `{ emailVerification: false, passwordReset: true, serverRateLimiting: true, autoConfirmSignup: true, emailDeliveryLimited: true }`; `AuthProvider` exposes `emailVerificationRequired`, `passwordResetAvailable`, and `emailDeliveryLimited` so UI copy is truthful.
  - Tradeoff: while auto-confirm is active, email ownership is not verified and no verification email is sent; password reset works via the rate-limited/unbranded default sender until custom SMTP is configured and the flag removed. The legacy email-verification registration path remains intact for when SMTP is live.
- **Password reset**:
  - `forgot-password` triggers a real Supabase recovery email with uniform anti-enumeration response. **Live-verified 2026-12-22:** app `forgot-password` `200` → external inbox received "Reset your password" from `noreply@mail.app.supabase.io` → recovery redirect (`303`) → app `reset-password` `200` → new-password login `200` → old password `401`; test user deleted. Default sender is rate-limited; provider rate limits map to `503 EMAIL_DELIVERY_UNAVAILABLE`.
  - `reset-password` validates password policy, accepts a single-use `token_hash`, recovery `accessToken`, or recovery OTP, updates the password, **invalidates all existing sessions via `/logout?scope=global`**, and clears auth cookies.
  - Callback tokens/hashes are stripped from the address bar with `history.replaceState`.
- **Phone/SMS verification removed** (`server/validation.ts`, `server/authHandlers.ts`, `server/dataHandler.ts`, `src/pages/Login.tsx`, `src/App.tsx`):
  - Removed the optional phone input, E.164 validation helper, "SMS OTP reset" / "Phone verification" unavailable cards, and all `phone`, `phoneVerified`, `phoneProvided`, `phoneVerificationAvailable`, and `smsProvider` fields from auth/data responses and payloads.
  - Email is now the sole verification and recovery channel; no unverified phone numbers are collected or stored.

## 3. Server-Side Rate Limiting, Lockouts & Anti-Enumeration
- **Rate limiter** (`server/rateLimit.ts`):
  - Backend priority: Upstash Redis REST primary → Supabase Postgres RPC automatic failover (when both configured) → in-memory (local dev/tests only; **production fails closed with `503 RATE_LIMIT_UNAVAILABLE`** when every configured persistent backend fails and never falls back to memory). `FailoverRateLimitStore` catches primary `RateLimitUnavailableError`, logs `rate_limit_primary_failed_over`, opens a ~60s per-process circuit breaker, and delegates to Postgres RPC; partial/invalid Upstash config still fails closed without fallback. Upstash and Postgres calls use 3-second AbortController timeouts; Upstash uses atomic `/pipeline` Lua `EVAL` scripts (`server/rateLimit.ts`).
  - Enforces per-IP windows, hashed-email identifier limits, 60-second cooldowns on register/resend/forgot, and 5-failure lockouts on login/OTP/reset.
  - Returns HTTP `429` with `Retry-After`.
  - **Pepper hardening:** `hashIdentifier()` now requires `RATE_LIMIT_PEPPER` when `NODE_ENV=production` (fails closed with explicit error), and uses a per-process random 32-byte fallback outside production instead of a hardcoded constant.
  - **Distributed lockouts:** `SupabasePgRateLimitStore` now uses service-role-only RPCs `check_lockout`, `record_auth_failure`, and `clear_auth_lockout` (defined in `20261219130000_security_hardening.sql`) in addition to window/cooldown RPCs, instead of always using per-instance memory for lockouts.
- **Trusted proxy IP extraction** (`server/http.ts`, `server/adapters.ts`, `netlify/functions/*.ts`):
  - Netlify Functions v2 pass the verified client IP as `context.ip`; each function handler forwards it to `runWebHandler` → `extractClientIp`, where it takes precedence over any forwarding header (live-verified 2026-12-22: Upstash keys use the real non-loopback client IP).
  - Forwarding headers are otherwise trusted only via `TRUSTED_PROXY_IP_HEADER` or the `NETLIFY=true` → `x-nf-client-connection-ip` fallback. Local/Node requests use the socket `remoteAddress`.
  - IP candidates are parsed/validated (IPv4/IPv6 forms), ignoring spoofed or malformed values.
- **Anti-enumeration**:
  - Login failures return generic `"Invalid email or password."`.
  - `register`, `resend-verification`, and `forgot-password` return uniform messages.
  - In email-verification mode, duplicate-email (`user_already_exists` / provider message) and other provider 4xx registration errors are normalized to `201 verificationRequired` or a generic 400 — provider text is never forwarded.
  - In auto-confirm mode, duplicate-email admin errors (`email_exists`) return a generic `400` without cookies; other provider errors are also normalized.
  - Provider email send rate limits (`over_email_send_rate_limit` / `email rate limit exceeded`) on forgot-password/resend map to truthful `503 EMAIL_DELIVERY_UNAVAILABLE`.

## 4. Third-Party API Key Protection
- Removed API key inputs and localStorage persistence from the frontend.
- **Groq AI Coach** (`server/coachHandler.ts`, `src/lib/coach.ts`): proxied via rate-limited `/api/coach` using server-only `GROQ_API_KEY`; gracefully returns local-coach mode when unset. Meal context is sent only when `ai_consent` is true. Daily quotas: 5/day Free, 50/day Pro, 3/day/IP for unauthenticated requests.
- **USDA FoodData Central** (`server/foodHandler.ts`, `src/lib/food.ts`): proxied via `/api/food` using server-only `USDA_API_KEY`; `DEMO_KEY` is rejected; gracefully disabled when unset, preserving Open Food Facts + local verified DB.
- **Supabase Edge Function** (`supabase/config.toml`, `supabase/functions/coach/index.ts`): `verify_jwt = true`, requires bearer auth, and restricts CORS via `ALLOWED_ORIGIN`.

## 5. Browser Storage, Offline Sync & Frontend Hardening
- **Storage validation** (`src/lib/storage.ts`): prototype-pollution key stripping (`__proto__`, `constructor`, `prototype`), schema/bounds sanitizers (`sanitizeProfile`, `sanitizeMeal`, `sanitizeDailyLog`, etc.), corrupted JSON recovery.
- **UUID meal IDs**: `addMeal()` now generates UUID v4 (`crypto.randomUUID()` with `getRandomValues` fallback) so local IDs are valid PostgreSQL `uuid` values.
- **Persistent offline outbox** (`src/lib/sync.ts`, `src/lib/AuthProvider.tsx`, `src/App.tsx`):
  - Writes to profile, meals, meal deletes, and daily logs are queued per user (`syl_sync_outbox_v1_<userId>`) and flushed sequentially with a 12s timeout.
  - Deduplicates profile/daily-log ops, collapses pending add+delete pairs, drops permanent 4xx responses, retries network/auth/429/5xx with `online` listener + 15s retry timer.
  - `bootstrapUserData(..., { preserveLocal })` avoids overwriting optimistic cache while items are pending; pending count exposed via `syl-sync-status` event and a UI banner with manual **Retry now**.
  - Outbox is cleared on scoped user reset and full app reset.
- **Reset semantics** (`src/App.tsx`, `src/lib/AuthProvider.tsx`): "Re-sync Local Cache" re-bootstraps from the server (no longer drops users to onboarding by re-reading empty cache). `refreshProfile()` now flushes/re-bootstraps from server for signed-in accounts.
- **Account deletion UX**: requires server `200` + `authDeleted === true` before clearing local data; otherwise shows the server error and preserves local data.
- **Reminders**: enabling checks/requests `Notification` permission and reports denial/unavailability; reminder check runs every 30s with per-day/minute dedupe; Settings discloses that reminders only fire while the app is open in a tab.
- **Accessibility/routing**: `aria-current` on nav, dialog roles/labels for Settings/Pricing/Privacy, close-button `aria-label`s, and `popstate` handling for public routes.
- **Input/URL hardening**: strict email/password validation, `sanitizeImageUrl()` (`https:` only), OCR upload MIME/size limits, numeric bounds checks across Dashboard/Settings/Scanner/LabelCheck.
- Removed inline `onload` handler from `index.html`; bound Vite dev/preview server to `127.0.0.1:5173` (`strictPort`).

## 6. HTTP Security Headers & CSP
- `netlify.toml` defines `Content-Security-Policy` (tuned for Tesseract OCR workers/CDN, Open Food Facts images/APIs, Google Fonts, and `'wasm-unsafe-eval'`), `X-Frame-Options: DENY`, `X-Content-Type-Options: nosniff`, `Referrer-Policy: strict-origin-when-cross-origin`, `Permissions-Policy` (camera self only; microphone/geolocation/payment/usb disabled), and `Strict-Transport-Security` (1 year, includeSubDomains).

## 7. Database RLS, Triggers & Schema Hardening
- **SaaS schema** (`supabase/migrations/20261219120000_saas_freemium_schema.sql`):
  - Added `profiles` columns (`dietary_preference`, `allergies`, `ai_consent`, `reminders_enabled`, `reminder_time`, `role`) with CHECK constraints.
  - Created `saved_foods`, `subscriptions`, `payment_events`, `ai_usage_logs`, `analytics_events`, `auth_rate_limits`; enabled RLS on all.
  - `subscriptions` is read-only for `authenticated` (own row); all writes require `service_role`.
  - `payment_events`, `analytics_events`, `auth_rate_limits` have no client privileges; `analytics_events` admin read policy checks `profiles.role = 'admin'`.
  - Added `check_rate_limit` SECURITY DEFINER RPC granted only to `service_role`.
- **Security hardening migration** (`supabase/migrations/20261219130000_security_hardening.sql`):
  - Recreates `prevent_profile_role_change()` with `BEFORE INSERT OR UPDATE` trigger: normalizes `role='user'` on INSERT and preserves `OLD.role` on UPDATE unless the caller is `service_role` (checked via both `request.jwt.claim.role` and `request.jwt.claims` JSON) or a direct superuser session.
  - `ai_usage_logs`: CHECK bounds on tokens (0–200,000) and cost (0–10 USD); drops `insert_own_ai_usage` policy and revokes INSERT/UPDATE/DELETE from `authenticated` (SELECT remains owner-scoped).
  - Adds `check_lockout`, `record_auth_failure`, `clear_auth_lockout` SECURITY DEFINER RPCs, revoked from PUBLIC/anon/authenticated and granted only to `service_role`.
  - Adds length CHECKs on `saved_foods.brand` (≤100) and `safety_grade` (≤4).
- **Status:** applied in order to live Supabase project `saveyourlife-app` and live-verified on 2026-12-21 (role escalation INSERT/UPDATE normalized, `ai_usage_logs` client write denied, lockout/cooldown RPCs active, RLS tenant isolation, cascade deletion).

## 8. Billing & Subscription Hardening (`server/entitlements.ts`, `server/billingHandler.ts`)
- `getPricingConfig().paymentsEnabled` now requires **all** of: `PAYMENTS_ENABLED=true`, `RAZORPAY_KEY_ID`, `RAZORPAY_KEY_SECRET`, `RAZORPAY_WEBHOOK_SECRET`, at least one of `RAZORPAY_MONTHLY_PLAN_ID` / `RAZORPAY_ANNUAL_PLAN_ID`, and `SUPABASE_SERVICE_ROLE_KEY`.
- `create-checkout`: returns `503 PAYMENTS_NOT_ACTIVATED` while disabled; explicit `503 BILLING_NOT_CONFIGURED` when service role is missing; requires the plan ID for the selected cycle; 10s provider timeout (504 on timeout, 502 on provider error); never unlocks Pro.
- `cancel`: gated on Razorpay key ID/secret + service role instead of `paymentsEnabled`, so existing subscribers can cancel auto-renewal even while new sales are paused; 10s timeout; updates local subscription to `cancelled`/`cancel_at_period_end`.
- **Webhook** (`POST /api/billing?action=webhook`):
  - HMAC-SHA256 verification with `timingSafeEqual`.
  - Event ID uses `x-razorpay-event-id` when present, else `${eventType}:${sha256(rawBody).slice(0,48)}` (stable, collision-resistant; no `[object Object]` fallback).
  - Reserves the event row **before** subscription mutation; a UNIQUE conflict (`409` / SQLSTATE `23505`) is treated as `200 { duplicate: true }`; non-conflict insert failures return `503` without updating subscriptions.
  - If the subscription upsert fails, the inserted `payment_events` row is deleted and `503` is returned so the provider retries.
  - For `subscription.activated` / `subscription.charged` / `payment.captured`, uses provider `current_end` (if numeric and in the future), otherwise `now + 30 days` (monthly) / `365 days` (annual). `subscription.cancelled` preserves provider `current_end` when future.
- `evaluateSubscriptionRow()` now treats Pro as active **only** when `status === 'active'` with a parseable future `current_period_end` (or `cancelled` while still within a future period end). Manual Pro grants must set a future `current_period_end`.
- Admin metrics `activeProSubscriptions` reuses `evaluateSubscriptionRow()` so it matches live entitlement evaluation.

## 9. Data Endpoints Hardening (`server/dataHandler.ts`)
- All `/api/data` resources require a valid authenticated, email-verified Supabase user (except rate-limited analytics ingestion); same-origin checks apply; per-user rate limit 90 requests/min.
- **Bootstrap/export**: history window 14 vs 365 days by plan; saved foods returned up to 250; JSON export for all authenticated users includes profile, meals, daily logs, saved foods, and account email.
- **Meals**: server-validated name/fields with bounds; optional client UUID validated, owner forced to authenticated user, idempotent upsert (`on_conflict=id` with merge-duplicates); DELETE requires valid UUID and filters by `id` + `user_id`.
- **Saved foods (Pro)**: Free returns 403 `PRO_REQUIRED`; Pro POST counts existing rows and rejects at 250 (`SAVED_FOODS_LIMIT`); GET returns up to plan/250 items; DELETE requires UUID and returns 502 on provider failure.
- **Daily logs**: upsert on `(user_id, log_date)` with bounded values and owner forced server-side.
- **Meal planner & analytics report**: Pro-only `403 PRO_REQUIRED` for Free; meal planner respects dietary preference and allergens (`dairy`, `nut` labels).
- **Analytics ingestion**: event names allowlisted; metadata allowlisted/sanitized (max 8 keys, enum checks, 40-char strings, numeric clamp, control chars stripped); user ID stored only as peppered hash; 30 events/min/IP; persisted via service role only.
- **Account deletion**: confirmation text required (`DELETE MY ACCOUNT`); fails closed `503 ACCOUNT_DELETION_UNAVAILABLE` with no deletion when service role is missing; otherwise deletes Supabase Auth user via admin endpoint first (FK cascades), best-effort row cleanup, returns `authDeleted: true` and clears cookies; 503/502 on failures without claiming success.
- **Admin metrics**: requires authenticated user whose `profiles.role = 'admin'`; reads analytics/subscriptions/AI cost via service role; returns aggregate counts/cost only.
- **Account export/delete labels and UI** aligned with actual behavior.

## 10. Auth & Third-Party Proxy Checks
- Coach (`/api/coach`) and food (`/api/food`) enforce same-origin on state-changing calls, per-IP rate limits, input length limits/control-char stripping, bounded upstream timeouts, and graceful fallback when keys are absent.
- `foodHandler` rejects `USDA_API_KEY=DEMO_KEY`.

## 11. Dependency Security
- At the start of this pass, `npm audit` reported **12 vulnerabilities** (1 high `brace-expansion`, 9 moderate, 2 low) in the dev toolchain.
- Ran `npm audit fix`; verified `package-lock.json` updates and toolchain versions (`eslint@9.39.5`, `typescript-eslint@8.76.0`, `vite@7.3.8`, `typescript@5.6.3`, `postcss@8.5.30`).
- Re-ran typecheck, lint, tests, build; `npm audit` and `npm audit --omit=dev` now report **0 vulnerabilities**.

## 12. Verification & Remaining Work

### Passed locally (2026-12-22)
- `npm run typecheck` — 0 errors
- `npm run lint` — 0 errors/warnings
- `npm test` — 62/62 tests pass (`tests/security.test.ts` 22, `tests/server-platform.test.ts` 17, `tests/server-handlers.test.ts` 12, `tests/client-logic.test.ts` 11)
- `npm run build` — successful production build
- `npm audit` — 0 vulnerabilities

### Passed live against production (2026-12-22, final deploy `6b2a51c09586f1940be5437d`)
- **API smoke:** `smoke.mjs` **36/36** passed (auth status/features incl. `passwordReset: true` + `emailDeliveryLimited: true`, security headers CSP/HSTS/frame-deny, CSRF/originless 403, register+cookies, session, bootstrap, profile persistence, truthful coach/food, forgot-password invalid-email 400 without provider send, logout/login/generic 401, delete-account cascade and post-delete 401).
- **Real password-reset email E2E:** app `forgot-password` returned `200` → external inbox received "Reset your password" from `noreply@mail.app.supabase.io` → provider verify link redirected `303` with recovery tokens → app `reset-password` returned `200` → login with new password `200` → old password `401`; test user deleted via Admin API and cleanup verified (0 leftover test users; probe account absent).
- **Rate limiting (Upstash primary + failover configured):** Upstash Redis is primary in production with real per-client IP keys from Netlify `context.ip` (verified non-loopback); 3 anonymous `/api/coach` POSTs returned `200` (`mode: local`), 4th returned `429 PREVIEW_QUOTA_REACHED` with `Retry-After: 3600`; verification keys cleaned up. Failover to Supabase Postgres RPC is unit-tested; live outage drill not run. Temporary Upstash DB expires 2026-12-25T09:58:23Z unless claimed.
- **Browser E2E:** signup (201) → onboarding → dashboard; water/steps/sleep logging persisted after reload; Label Check sample OCR extracted 9/9 fields with **0 console errors/warnings** (CSP `data:` fix verified); Progress burned energy matched BMR + steps; local coach quota and replies; food search + logging Banana 105 kcal; pricing modal focus trap/Escape; sign out → login; account deletion via Settings UI returned to landing, subsequent login 401. All test accounts deleted.
- **Adolescent copy (16-year-old):** onboarding shows FAO/WHO/UNU equation + growth-safe hint; dashboard reads `Fat loss target: 2250 kcal (TDEE − 250 kcal)`; local coach replies use `TDEE − 250 kcal (growth-safe deficit)` and FAO/WHO/UNU BMR — no `TDEE − 500` or `Mifflin-St Jeor` for minors.
- **Honest email status:** Settings shows `Email not verified` with the auto-confirm explanation instead of `Email verified`.
- **Lighthouse:** `/`, `/features`, `/pricing`, `/about`, `/faq`, `/contact`, `/privacy`, `/terms`, `/disclaimer` all score **accessibility 1.0, best-practices 1.0, SEO 1.0** with zero failed audits; signed-in Today (with logged meal), Label Check, and Progress also score **1.0/1.0/1.0** with zero failed audits. Public landing contrast/`label-content-name-mismatch` issues fixed.
- **Crawlers/CSP:** `/robots.txt` returns `200 text/plain` with `Allow: /`, `Disallow: /api/`, sitemap reference; `/sitemap.xml` returns `200 application/xml`; HTML CSP `connect-src` includes `data:`.

### Passed live against production (2026-12-21)
- **Auth & session:** auth status configured; unverified login blocked `403 EMAIL_NOT_VERIFIED`; verification via `token_hash` and 6-digit OTP; logout clears HttpOnly/Secure/SameSite cookies; password reset via recovery OTP and `accessToken` invalidates all existing sessions.
- **Auto-confirm signup fix (post-deploy live check):** `GET /api/auth?action=status` returned `autoConfirmSignup: true` (`emailVerification: false`, `passwordReset: false`, `serverRateLimiting: true`); public `register` returned `201 authenticated: true` with `HttpOnly; Secure` `syl_at`/`syl_rt` cookies; session and fresh login succeeded; duplicate registration was rate-limited `429` without cookies; `forgot-password` returned `503 EMAIL_DELIVERY_UNAVAILABLE`; test user deleted via Admin API and auth user count back to 0. *(Superseded 2026-12-22: password-reset emails now send via the provider's built-in sender with `passwordReset: true` and `emailDeliveryLimited: true` — see §14.)*
- **Rate limiting:** 5 failed logins → `429` lockout (`Retry-After: 900`); forgot-password 60s cooldown → `429`; Postgres RPC backend active; uniform resend/forgot anti-enumeration responses.
- **Data & RLS:** profile/meal/daily-log CRUD; bootstrap/export; cross-account reads/updates/deletes denied; role escalation normalized on INSERT/UPDATE; `ai_usage_logs` client INSERT denied; lockout RPC denied to authenticated clients; anon profile reads empty.
- **Entitlements & billing gate:** Free plan restrictions (`saved-foods`, `meal-plan`, `analytics-report` → `403 PRO_REQUIRED`); non-admin metrics `403`; `PAYMENTS_ENABLED=false` checkout → `503 PAYMENTS_NOT_ACTIVATED`; truthful `liveAiEnabled: false` / `usdaEnabled: false`.
- **Account deletion:** auth user deleted (`404`), data cascaded (profiles/meals/daily logs/AI usage), cookies cleared. All test users/rows cleaned up.

### Remaining not live-tested / not configured
- **Custom SMTP:** not configured (requires operator credentials). The built-in sender is rate-limited/unbranded; password-reset email delivery is now live-verified end-to-end, but verification-email delivery and reliable/branded volume require custom SMTP. Until then `AUTH_AUTO_CONFIRM_SIGNUP=true` leaves email ownership unverified and `resend-verification` returns `503`.
- **Upstash DB permanence & live failover drill:** the Start Redis DB (id `e856ebbe-4b06-4a31-ba25-2bbad0fe1926`) expires **2026-12-25T09:58:23Z** unless claimed at `https://upstash.com/start-redis/console/e856ebbe-4b06-4a31-ba25-2bbad0fe1926`. If unclaimed, production continues on Supabase Postgres RPC failover. Failover logic is unit-tested; a live Upstash outage drill and concurrent multi-instance load test were not run.
- Razorpay sandbox checkout/webhook/cancel/refund lifecycle (payments intentionally disabled until owner approval; Razorpay credentials absent).
- Live Groq Coach and USDA proxy calls with real API keys (optional; local/OFF fallbacks active).
- Real-browser offline sync/outbox retry (airplane-mode/offline browser scenario) and live camera capture using physical device hardware; online UI flows and sample OCR were browser-verified 2026-12-22.
- Backup/restore drills, legal review, and external production observability (see `SECURITY_AUDIT.md` §4).

---

## 13. Hardening Pass 2 (Phases 1–10 — deployed 2026-12-22)

**Status:** committed (`7c5de8a`), pushed to `origin/main`, and deployed to Netlify; follow-up fixes from live browser/Lighthouse verification committed and deployed (`5b1ef7e`, `7572d53`), followed by final auth/rate-limit fixes (`7c6e8b8`, `6dfb15d`; latest deploy `6b2a51c09586f1940be5437d`). Covered by **62/62** local tests and live API/browser/Lighthouse/email/rate-limit verification listed in §12. Follow-up fixes:
- Age-aware goal and BMR copy derived from the actual `tdee - calories` gap (`MacroTargets.equation`, `calorieDeficit`, `calorieSurplus`) across Dashboard, Onboarding, and local coach; marketing/login/onboarding copy mentions FAO/WHO/UNU for ages 12–17.
- Landing step-number contrast raised to `text-primary-text/70` (~5.6:1 on card surface); accessible names aligned with visible labels on weigh-in (`Log weigh-in`), meal rows, and portion multipliers.
- Added `public/robots.txt` + `public/sitemap.xml`; added `data:` to CSP `connect-src` so Tesseract OCR worker data URLs are allowed.
- Settings now shows `Email not verified` with an auto-confirm explanation while `AUTH_AUTO_CONFIRM_SIGNUP=true`; server session payload unchanged (`emailVerified` still reflects Supabase `email_confirmed_at`).

### 13.1 Rate limiting, sessions & HTTP boundary
- **Fail-closed production rate limiting** (`server/errors.ts`, `server/rateLimit.ts`, `server/adapters.ts`): `RateLimitUnavailableError` and `UnavailableRateLimitStore`; missing persistent backend, partial/invalid Upstash config, invalid/non-HTTPS backend URLs in production, and any backend timeout/error/non-2xx/malformed payload produce `503 RATE_LIMIT_UNAVAILABLE` with `Retry-After: 5`. Memory store is local-dev/test only.
- **Atomic distributed backends:** Upstash uses REST `/pipeline` with Lua `EVAL` scripts for increment/cooldown/failure+lockout/release and rejects TTL `-1`/invalid payloads; Postgres uses service-role RPCs with strict row/type validation, distinct `rl:`/`cd:`/`fl:` key prefixes, `releaseWindow` rollback, and 3-second timeouts.
- **HTTP hardening** (`server/http.ts`): `isIP`-validated client IP parsing; `deriveRequestOrigin` ignores client Origin, validates host, forces HTTPS in production; `isSameOriginRequest` rejects `sec-fetch-site` cross-site/same-site and requires Origin unless `sec-fetch-site: same-origin`; null-prototype cookie parser skips `__proto__`/`constructor`/`prototype`; JSON responses add `X-Frame-Options: DENY`, `Referrer-Policy: no-referrer`, `nosniff`, `no-store`; production Supabase URL rejects credentials and requires HTTPS.
- **Redirect allowlist** (`server/validation.ts`): `buildSafeRedirectUrl` ignores client-supplied origins and, when `APP_ORIGIN`/`PUBLIC_APP_URL` is set, only allows that exact origin (fails closed on mismatch/invalid config). Search sanitizer allows Unicode letters/marks/numbers plus safe food punctuation.

### 13.2 Server handlers (auth, data, coach, food, billing)
- **Auth** (`server/authHandlers.ts`): input validation before rate-limit consumption on register; Secure cookies forced in production; provider 5xx/unreachable mapped to generic `503 AUTH_UNAVAILABLE` (`AUTH_UNREACHABLE`, no raw provider text); session 503 on `/user` or refresh outage; refresh 429 propagated; logout revokes with `/logout?scope=local` plus refresh-token fallback and returns `{ ok, revoked }`; verify-email lockout check before `/user`, 503 not counted as a failure, length bounds on `tokenHash`/`accessToken`.
- **Data** (`server/dataHandler.ts`): `requireAuthenticatedUser` returns `503 DATA_UNAVAILABLE` (with `Retry-After: 5`) on auth outage; unverified users `403 EMAIL_NOT_VERIFIED`; analytics validates event before rate limiting and returns `503 ANALYTICS_UNAVAILABLE` when service role or non-5xx insert fails; reads (bootstrap/export/analytics-report/saved-foods/meal-plan/admin-metrics) fail closed on non-array/non-2xx; profile/meal/daily-log/saved-food writes map 5xx to 503 and non-5xx errors to generic messages; added YMD/reminder-time/list/workout sanitizers; delete-account returns 503 on service outage and 502 `ACCOUNT_DELETION_FAILED` without table deletes on other failures.
- **Coach** (`server/coachHandler.ts`): status endpoint IP rate-limited and `503 AI_USAGE_UNAVAILABLE` if usage lookup fails; POST validates messages before burst/quota; failed/empty/network/parse Groq calls release quota and do not record usage, returning truthful local fallback (`liveAiEnabled: false`, `reply: null`); 429s include `Retry-After`.
- **Food** (`server/foodHandler.ts`): validates action/query before rate limit; unconfigured/`DEMO_KEY` returns `{ usdaEnabled: false, foods: [] }` without consuming limits; upstream non-OK/malformed/network returns `503 FOOD_UPSTREAM_UNAVAILABLE`; bounded cache TTL pruning and oldest-entry eviction (max 250).
- **Billing** (`server/billingHandler.ts`): auth outage → 503; checkout DB pending-write failure → `503 BILLING_SYNC_FAILED` with no checkout URL; provider cancel followed by PATCH failure → `503 BILLING_SYNC_PENDING` with `cancelledAtProvider: true` (subscription GET failure → `503 BILLING_UNAVAILABLE`). Payments remain disabled.

### 13.3 Client reliability, privacy & nutrition correctness
- **Auth state preservation** (`src/lib/AuthProvider.tsx`): only an explicit `authenticated: false` signs out; network/429/5xx/parse failures keep the current session/profile/entitlements; profile/entitlements reset only on user identity change or explicit 401; local cache is pruned to the active user; bootstrap failure preserves the local profile.
- **Local storage isolation** (`src/lib/storage.ts`): `pruneLocalDataExceptUser` scrubs other accounts' profiles/meals/logs/outboxes while keeping unrelated keys; `replaceUserLocalCache` clears the user slice on empty/null data and rejects mismatched records/invalid reminder times.
- **Outbox & bootstrap** (`src/lib/sync.ts`): retries 404/409/401/403/429/5xx/network failures and drops only permanent validation failures (400/413/422); validates bootstrap payload arrays and entitlements shape and replaces local cache when no local ops are pending (even if empty).
- **Adolescent nutrition** (`src/lib/nutrition.ts`): ages 12–17 use FAO/WHO/UNU equations (Mifflin-St Jeor for adults), higher calorie floors (1,600 kcal ≤14, 1,800 kcal 15–17) with a 250 kcal max deficit; burned-energy estimate = resting energy + step energy + logged workouts; `sodiumOptimal` (1,500 mg) exposed and displayed; label parser converts kJ-only energy, parses sodium in mg/g/`(g)`, and stops ingredient extraction before allergen/nutrition/storage sections; high-sodium guidance triggers at ≥20% of the 2,300 mg limit and references the 1,500 mg ideal; coach fallback copy corrected.
- **UI/UX & accessibility** (`src/App.tsx`, `src/pages/Login.tsx`, `src/pages/Scanner.tsx`): signed-in skip link + focusable `main` landmark; auth callback errors no longer echo attacker-controlled URL text into the page (static message); Scanner category loading catches failures with a visible retry message.

### 13.4 Observability
- `server/log.ts` emits allowlisted JSON events to Netlify Function logs (`rate_limit_store_unavailable`, `rate_limit_primary_failed_over`, `rate_limit_unavailable`, `unhandled_api_error`) with no PII, bodies, headers, tokens, or raw provider messages. External APM/alerting and dashboards remain to be configured.

---

## 14. Final Auth & Rate-Limit Fixes (deployed 2026-12-22)

**Commits:** `7c6e8b8` (real password-reset emails + Upstash→Supabase failover), `6dfb15d` (Netlify `context.ip` per-client rate limiting). **Deploy:** `6b2a51c09586f1940be5437d`. **Tests:** 62/62 (failover test added; auth/status tests updated).

- **Real password-reset emails with truthful limits** (`server/authHandlers.ts`, `src/lib/AuthProvider.tsx`, `src/lib/authContext.ts`, `src/pages/Login.tsx`): removed the auto-confirm hard block on `forgot-password`; it now calls Supabase `/auth/v1/recover` and maps provider rate limits to `503 EMAIL_DELIVERY_UNAVAILABLE`. Status now includes `passwordReset: Boolean(config)` and `emailDeliveryLimited: autoConfirmSignup`; Login copy explains the default sender may be rate-limited. Live E2E verified through an external inbox (email → recovery link → reset → new-password login; old password `401`; test user deleted). Registration remains auto-confirm (no verification email; email ownership unverified); `resend-verification` remains truthful `503`. Custom SMTP still required for verification emails and reliable/branded delivery.
- **Upstash primary with Supabase Postgres RPC failover** (`server/rateLimit.ts`): `FailoverRateLimitStore` catches only primary `RateLimitUnavailableError`, logs `rate_limit_primary_failed_over`, skips the primary for ~60s, and delegates to Postgres RPC; secondary/both failures propagate to `503 RATE_LIMIT_UNAVAILABLE`. Partial/invalid Upstash config remains fail-closed with no silent fallback. `getRateLimitStore()` returns the failover store when valid Upstash + valid Supabase config both exist. Live-verified: Upstash keys written and coach `429` after 3 anonymous requests. Temporary Upstash DB `e856ebbe-4b06-4a31-ba25-2bbad0fe1926` expires **2026-12-25T09:58:23Z**; claim at `https://upstash.com/start-redis/console/e856ebbe-4b06-4a31-ba25-2bbad0fe1926` to keep it (otherwise production stays on Supabase RPC failover). Failover unit-tested; live outage drill not run.
- **Verified client IP on Netlify Functions v2** (`server/http.ts`, `server/adapters.ts`, `netlify/functions/*.ts`): function handlers accept `context` and pass `context.ip` through `runWebHandler` to `extractClientIp`, where the platform IP overrides all forwarding headers. Fixed a live finding where keys fell back to loopback (`127.0.0.1`); live verification confirmed non-loopback per-client IP keys in Upstash and correct per-IP quota enforcement.
