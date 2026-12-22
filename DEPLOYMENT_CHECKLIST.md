# SaveYourLife — Deployment Checklist (Netlify)

**Last Updated:** 2026-12-22

> **Production target:** **Netlify** (`netlify.toml` + `netlify/functions/*.ts`) at https://saveyourlife-app.netlify.app (site `saveyourlife-app`, project `75a4b810-74fa-4f19-b350-ebe08d677b7c`).
>
> **Current status:** Local `typecheck`, `lint`, `test` (**62/62**: 22 baseline security + 17 server platform/auth + 12 server handlers + 11 client logic), `build`, and `npm audit` (0 vulnerabilities) pass. The app is live on Netlify with the local demo sandbox and phone/SMS verification removed. Supabase project `saveyourlife-app` (West EU Ireland) is provisioned, all four migrations are applied, production env vars (`SUPABASE_URL`, `SUPABASE_ANON_KEY`, `SUPABASE_SERVICE_ROLE_KEY`, `RATE_LIMIT_PEPPER`, `AUTH_AUTO_CONFIRM_SIGNUP=true`, `UPSTASH_REDIS_REST_URL`, `UPSTASH_REDIS_REST_TOKEN`) are configured, and **77 live production checks passed on 2026-12-21** (60 end-to-end auth/data/RLS/deletion checks + 17 OTP/reset checks). **Hardening pass 2 deployed 2026-12-22** (`7c5de8a`, follow-up fixes `5b1ef7e`/`7572d53`): production rate limiting fails closed (`503 RATE_LIMIT_UNAVAILABLE`) with Upstash Lua scripts and prefix-isolated Supabase Postgres RPCs, CSRF/Origin/Host and cookie/redirect handling hardened, provider outages mapped to generic `503`s, analytics/write endpoints fail closed on service errors, client auth preserves last-known session/entitlements on transient failures, adolescent nutrition uses FAO/WHO/UNU equations with growth-safe floors and age-aware goal/BMR copy, label parsing handles kJ/g sodium, local cache is pruned across accounts, outbox retry semantics are tightened, accessibility/SEO/CSP fixes landed (Lighthouse 1.0/1.0/1.0 on public and signed-in routes), Settings shows honest `Email not verified` status in auto-confirm mode, and minimal structured server logs are enabled. **Final fixes deployed 2026-12-22** (`7c6e8b8` real password-reset emails + Upstash→Supabase failover; `6dfb15d` Netlify `context.ip` per-client rate limiting; latest deploy `6b2a51c09586f1940be5437d`): (1) **password-reset email delivery live-verified end-to-end** — app `forgot-password` `200` → external inbox received "Reset your password" from `noreply@mail.app.supabase.io` → recovery redirect (`303`) → app `reset-password` `200` → new-password login `200` → old password `401`; test user deleted and cleanup verified; registration remains auto-confirm (no verification email); `status.features` now returns `{ emailVerification: false, passwordReset: true, serverRateLimiting: true, autoConfirmSignup: true, emailDeliveryLimited: true }`. (2) **Upstash Redis active primary** (temporary Start Redis DB `e856ebbe-4b06-4a31-ba25-2bbad0fe1926`, expires **2026-12-25T09:58:23Z**, claim at `https://upstash.com/start-redis/console/e856ebbe-4b06-4a31-ba25-2bbad0fe1926`) with **Supabase Postgres RPC automatic failover** (`FailoverRateLimitStore`, ~60s circuit breaker; both failing → `503 RATE_LIMIT_UNAVAILABLE`); live-verified Upstash keys use the real per-client IP from Netlify `context.ip` (not loopback), anonymous coach 3×`200` then 4th `429 PREVIEW_QUOTA_REACHED` (`Retry-After: 3600`), and smoke **36/36**. Failover logic is unit-tested; a live Upstash outage drill was not run. **Not configured / remaining:** custom SMTP (needed for verification emails + reliable/branded delivery; default sender is rate-limited), Groq, USDA, `APP_ORIGIN`, external observability, offline-sync browser E2E, physical-camera capture, backup/restore drills, and Razorpay (intentionally deferred — `PAYMENTS_ENABLED=false`, checkout returns `503 PAYMENTS_NOT_ACTIVATED` and never unlocks Pro). **Action needed:** claim the temporary Upstash DB before 2026-12-25T09:58:23Z (otherwise production continues on Supabase RPC failover).

---

## 1. Pre-Deployment Verification

- [x] Run `npm run typecheck` (passes with 0 errors).
- [x] Run `npm run lint` (passes with 0 errors/warnings).
- [x] Run `npm test` (all tests pass — 62/62 across `tests/security.test.ts`, `tests/server-platform.test.ts`, `tests/server-handlers.test.ts`, `tests/client-logic.test.ts`).
- [x] Run `npm audit` (0 vulnerabilities, full tree and production dependencies).
- [x] Run `npm run build` (`dist/` compiles cleanly).
- [x] Confirm `.env`, `.env.local`, and `.env.*.local` are **not** tracked by Git.
- [x] Confirm no `VITE_`-prefixed secret variables exist.

---

## 2. Environment Variables (Netlify Dashboard → Site configuration → Environment variables)

See `ENVIRONMENT_VARIABLES.md` and `.env.example`. Never prefix server secrets with `VITE_`.

**Production status (2026-12-22):** `SUPABASE_URL`, `SUPABASE_ANON_KEY`, `SUPABASE_SERVICE_ROLE_KEY`, `RATE_LIMIT_PEPPER`, `AUTH_AUTO_CONFIRM_SIGNUP=true`, `UPSTASH_REDIS_REST_URL`, and `UPSTASH_REDIS_REST_TOKEN` are configured in Netlify Production (values not stored in Git). The Upstash DB is temporary (expires 2026-12-25T09:58:23Z unless claimed); Supabase Postgres RPC is automatic failover. Groq, USDA, Razorpay, and custom SMTP are **not configured**; `PAYMENTS_ENABLED` is disabled.

| Variable | Required? | Notes |
| --- | --- | --- |
| `SUPABASE_URL` | Required (live auth/data) | Active Supabase project URL (`https://<ref>.supabase.co`) |
| `SUPABASE_ANON_KEY` | Required (live auth/data) | Public anon key |
| `SUPABASE_SERVICE_ROLE_KEY` | Required for billing, account deletion, AI usage logging, analytics, admin metrics, Postgres lockouts | Server-only secret |
| `RATE_LIMIT_PEPPER` | **Required in production** (`NODE_ENV=production`) | 32+ byte random secret; auth fails closed if missing |
| `AUTH_AUTO_CONFIRM_SIGNUP` | Optional (currently `true` in production) | Auto-confirms registration via Admin API and signs in immediately (no verification email). Password-reset emails still send via the built-in sender (`emailDeliveryLimited: true`). Remove after custom SMTP is live. |
| `UPSTASH_REDIS_REST_URL` | Optional, **configured in Production (temporary DB)** | Primary shared rate limiting; Supabase Postgres RPC is automatic failover; HTTPS required; partial/invalid config fails closed (`503 RATE_LIMIT_UNAVAILABLE`). Claim temporary DB before 2026-12-25T09:58:23Z. |
| `UPSTASH_REDIS_REST_TOKEN` | Optional, **configured in Production** | Upstash bearer token (secret) |
| `TRUSTED_PROXY_IP_HEADER` | Optional | Only for a custom trusted reverse proxy; Netlify Functions v2 `context.ip` is used automatically |
| `APP_ORIGIN` (or `PUBLIC_APP_URL`) | Optional (recommended; not configured yet) | Canonical public origin for auth email/reset redirect links; other origins are rejected |
| `GROQ_API_KEY` | Optional | Live AI Coach via `/api/coach` (falls back to Smart Local Coach) |
| `USDA_API_KEY` | Optional | USDA proxy via `/api/food` (`DEMO_KEY` rejected); falls back to OFF + Local DB |
| `PRO_MONTHLY_PRICE_INR` / `PRO_ANNUAL_PRICE_INR` | Optional | Defaults `29` / `199` |
| `PAYMENTS_ENABLED` | Leave `false` until approval | Must be exactly `'true'` to enable checkout |
| `RAZORPAY_KEY_ID` / `RAZORPAY_KEY_SECRET` | Required only for billing | Razorpay API credentials |
| `RAZORPAY_WEBHOOK_SECRET` | Required only for billing | Webhook HMAC-SHA256 secret |
| `RAZORPAY_MONTHLY_PLAN_ID` / `RAZORPAY_ANNUAL_PLAN_ID` | Required only for billing | At least one plan ID required for checkout |

**Serverless build note:** Netlify injects `NODE_ENV=production` for deployed functions. Ensure `RATE_LIMIT_PEPPER` is set in Netlify for the production context or auth requests will fail closed.

---

## 3. Supabase Setup Checklist

- [x] Create/activate Supabase project; set `SUPABASE_URL`, `SUPABASE_ANON_KEY`, `SUPABASE_SERVICE_ROLE_KEY` in Netlify. *(Project `saveyourlife-app`, ref `ushmlihvydccqzblyjdo`, West EU Ireland; production env vars upserted and verified.)*
- [x] **Confirm email** enabled (Auth → Providers → Email); minimum password length `8` with letters + digits requirement; email OTP length `6` (matches app's 6-digit OTP validation); anonymous sign-ins and manual linking disabled.
- [x] Production **Site URL** and **Redirect URLs** (`https://saveyourlife-app.netlify.app`, `https://saveyourlife-app.netlify.app/**`, `http://localhost:5173/**`, `http://127.0.0.1:5173/**`) configured.
- [ ] Custom SMTP configured for reliable verification/reset email delivery. **Not configured** — Supabase's default sender is active and rate-limited (a live public signup probe returned `over_email_send_rate_limit`). On 2026-12-22 the default sender delivered a real password-reset email to an external inbox (E2E reset verified), but delivery is rate-limited/unbranded and verification emails are not sent. Production uses `AUTH_AUTO_CONFIRM_SIGNUP=true`; configure custom SMTP and remove it to restore verification emails and reliable delivery.
- [x] **Apply all four migrations in order** (`supabase/migrations/`):
  1. `20261112125146_create_initial_schema.sql`
  2. `20261217100000_align_schema_and_security.sql`
  3. `20261219120000_saas_freemium_schema.sql`
  4. `20261219130000_security_hardening.sql`
  > Applied in order to the live project and verified through API/RLS tests on 2026-12-21 (tables, triggers, RLS policies, RPCs).
- [x] Verify RLS/triggers/RPCs with two test accounts (see §5). *(Passed live: 60/60 E2E + 17/17 OTP/reset checks; test users and data cleaned up afterward.)*
- [ ] Configure database backups (Supabase plan) and confirm restore procedure.

---

## 4. Deploying to Netlify

1. Base directory: `.`; Build command: `npm run build`; Publish directory: `dist`; Functions directory: `netlify/functions` (esbuild bundler).
2. Verify `netlify.toml`:
   - Redirects `/api/auth`, `/api/auth/*`, `/api/coach`, `/api/food`, `/api/food/*`, `/api/data`, `/api/billing`, `/api/billing/*` to the matching function in `netlify/functions/`.
   - SPA fallback `/* -> /index.html`.
   - Security headers: CSP, `X-Frame-Options: DENY`, `X-Content-Type-Options: nosniff`, `Referrer-Policy`, `Permissions-Policy`, `Strict-Transport-Security`.
3. Add environment variables in Netlify (Production deploy context, scope includes Functions/Builds as needed).
4. Deploy via Netlify Git integration or Netlify CLI (`npx netlify-cli deploy --prod`). The linked site is `saveyourlife-app` (`https://saveyourlife-app.netlify.app`).

> **Platform client IP:** Netlify Functions v2 pass the verified client IP as `context.ip` (second handler argument). `netlify/functions/*.ts` forward it through `runWebHandler` to `extractClientIp`, where it takes precedence over any forwarding header. The legacy `x-nf-client-connection-ip` path (`NETLIFY=true` or explicit `TRUSTED_PROXY_IP_HEADER`) remains supported; otherwise forwarding headers are ignored. Live-verified 2026-12-22: Upstash keys use the real client IP, not `127.0.0.1`.

---

## 5. Post-Deployment Smoke Test & Security QA

**Headers & config**
- [x] Load `/` over HTTPS; confirm theme-color `#090511`, no legacy theme script, and CSP/HSTS/X-Frame-Options/nosniff/Referrer-Policy/Permissions-Policy headers.
- [x] `GET /api/auth?action=status` → `configured: true`, features `emailVerification: false`, `passwordReset: true`, `serverRateLimiting: true`, `autoConfirmSignup: true`, `emailDeliveryLimited: true` while `AUTH_AUTO_CONFIRM_SIGNUP=true` (no phone/SMS flags). With the flag off and custom SMTP configured, `emailVerification/passwordReset` report `true`, `autoConfirmSignup: false`, and `emailDeliveryLimited: false`.
- [x] `GET /api/billing?action=config` → `{"currency":"INR","monthlyPriceInr":29,"annualPriceInr":199,"paymentsEnabled":false,"provider":"razorpay"}`.
- [x] Confirm SPA routes `/pricing`, `/login`, `/features`, `/faq`, `/privacy`, `/terms`, `/about`, `/contact`, `/disclaimer` load on refresh (all 200 with CSP + `X-Frame-Options: DENY`).

**Auth flows**
- [x] Unverified login blocked (`403 EMAIL_NOT_VERIFIED`); verification via `token_hash` link and 6-digit OTP succeeds and sets HttpOnly `syl_at`/`syl_rt` cookies with `Secure; SameSite=Lax`; logout clears session.
- [x] Auto-confirm signup (`AUTH_AUTO_CONFIRM_SIGNUP=true`): `POST /api/auth?action=register` returned `201 authenticated: true` with `HttpOnly; Secure; SameSite=Lax` `syl_at`/`syl_rt` cookies; session and fresh login succeeded; duplicate registration normalized (rate-limited `429`, no cookies); test user deleted via Admin API.
- [x] `POST /api/auth?action=forgot-password` in auto-confirm mode now triggers a real recovery email via the provider's built-in sender (`emailDeliveryLimited: true`); provider rate-limit errors map to truthful `503 EMAIL_DELIVERY_UNAVAILABLE`, invalid email returns `400` without a provider send.
- [ ] Once custom SMTP is configured and `AUTH_AUTO_CONFIRM_SIGNUP` removed: public signup via `/api/auth?action=register` → verification email delivered to an external inbox → verify link/OTP. **Blocked by missing custom SMTP:** Supabase default sender is rate-limited (`over_email_send_rate_limit` observed); the verification logic itself passed via admin-generated links/OTP.
- [x] Register with an existing email in verification mode (mocked) returns the same generic `201 verificationRequired` shape; in auto-confirm mode duplicates return a generic `400` without cookies. *(Live public verification-mode signup blocked by SMTP rate limit.)*
- [x] Password reset flows verified with admin-generated recovery OTP and recovery `accessToken`: invalid OTP rejected, password updated, old password rejected, previous sessions globally invalidated.
- [x] **Forgot-password → real recovery email delivered to an external inbox → password reset (live 2026-12-22):** app `forgot-password` returned `200`; external inbox received "Reset your password" from `noreply@mail.app.supabase.io`; provider verify link redirected (`303`) with recovery tokens; app `reset-password` returned `200`; login with the new password returned `200`; old password returned `401`; test user deleted and cleanup verified. *(Uses the rate-limited default sender; custom SMTP still required for reliable/branded delivery and verification emails.)*
- [x] Rapid failures return HTTP `429` with `Retry-After`: 5 failed logins → 429 lockout (900s), duplicate forgot-password → 60s cooldown. Production primary is now Upstash Redis with Supabase Postgres RPC failover; live-verified 2026-12-22: anonymous `/api/coach` POSTs `200`×3 then 4th `429 PREVIEW_QUOTA_REACHED` (`Retry-After: 3600`), Upstash keys written with real client IP from `context.ip`.
- [ ] Claim the temporary Upstash Redis DB before 2026-12-25T09:58:23Z (`https://upstash.com/start-redis/console/e856ebbe-4b06-4a31-ba25-2bbad0fe1926`) and run a live Upstash outage/failover drill. *(Failover to Supabase RPC is unit-tested; a live outage drill was not run. If the DB expires unclaimed, production continues on Supabase RPC failover.)*
- [x] Spoofed forwarding headers ignored; Netlify Functions v2 `context.ip` used as the verified client IP *(unit tests for `extractClientIp`/`runWebHandler`; live Upstash key inspection confirmed non-loopback per-client IP keys)*.
- [x] Phone/SMS fields removed: `/api/auth?action=status` has no phone/SMS keys; `/api/auth?action=session` and data endpoints expose no phone fields. *(Local test + live check after deploy.)*

**Data & RLS (two accounts)**
- [x] Cross-account data access denied by RLS: user B cannot read/update A's profile, read/delete A's meals or daily logs, or read A's AI usage/subscriptions; `GET /api/data?resource=export` returns only the caller's data; BFF delete of A's meal is a no-op.
- [x] Client INSERT of a profile with `role='admin'` is normalized to `'user'`; UPDATE with `role='admin'` stays `'user'`.
- [x] Authenticated INSERT into `ai_usage_logs` fails `403` (permission denied); SELECT returns only own rows; coach usage rows are written by service role.
- [x] Meal POST creates row with server-owned user; cross-user delete isolation and BFF ownership scoping verified. Client UUID idempotent upsert and invalid ID rejection covered by local tests.
- [x] Saved foods: Free POST → `403 PRO_REQUIRED`; GET returns empty list; meal-plan/analytics-report → `403 PRO_REQUIRED`.
- [ ] Saved foods: Pro limited to 250 rows. *(Unit-tested; cannot live-test Pro while payments are disabled.)*
- [x] Analytics event accepted (`202`); `GET /api/data?resource=admin-metrics` → `403` for non-admin; metadata allowlist covered by local tests.
- [x] `POST /api/data?resource=delete-account` requires exact `DELETE MY ACCOUNT`; with service role → auth user deleted (`404` afterward), profiles/meals/daily_logs/ai_usage_logs cascade-deleted, cookies cleared, deleted user can no longer log in. Fail-closed without service role covered by local test.

**Billing (test mode only, after approval)**
- [x] With `PAYMENTS_ENABLED=false`: `create-checkout` → `503 PAYMENTS_NOT_ACTIVATED` (no Pro unlock); subscription endpoint returns Free plan + `paymentsEnabled: false`.
- [ ] With full config in Razorpay test mode: checkout → webhook `activated` grants Pro only with future `current_period_end`; replay/duplicate webhook returns `{ duplicate: true }` without double-applying; `subscription.cancelled` keeps Pro until period end; `refunded`/`expired` reverts to Free; cancel works while `PAYMENTS_ENABLED=false`.

**Product**
- [ ] Product works end-to-end: Food Search (Open Food Facts), Barcode Scanner, Label OCR, Coach (local fallback or configured Groq), Dashboard, Progress, CSV report (Pro); no "Try Demo Profile" CTA or demo-mode UI remains.
- [ ] Offline sync: queue changes while offline, pending banner appears, Retry/reconnect flushes in order; add+delete cancels pending add.
- [ ] Settings: "Re-sync Local Cache", JSON export, reminders permission flow; no demo controls or phone verification card remain.
