# SaveYourLife — Deployment Checklist (Netlify)

**Last Updated:** 2026-12-22

> **Production target:** **Netlify** (`netlify.toml` + `netlify/functions/*.ts`) at https://saveyourlife-app.netlify.app (site `saveyourlife-app`, project `75a4b810-74fa-4f19-b350-ebe08d677b7c`).
>
> **Current status:** Local `typecheck`, `lint`, `test` (**61/61**: 22 baseline security + 16 server platform/auth + 12 server handlers + 11 client logic), `build`, and `npm audit` (0 vulnerabilities) pass. The app is live on Netlify with the local demo sandbox and phone/SMS verification removed. Supabase project `saveyourlife-app` (West EU Ireland) is provisioned, all four migrations are applied, production env vars (`SUPABASE_URL`, `SUPABASE_ANON_KEY`, `SUPABASE_SERVICE_ROLE_KEY`, `RATE_LIMIT_PEPPER`, `AUTH_AUTO_CONFIRM_SIGNUP=true`) are configured, and **77 live production checks passed on 2026-12-21** (60 end-to-end auth/data/RLS/deletion checks + 17 OTP/reset checks). **Hardening pass 2 deployed 2026-12-22** (`7c5de8a`, follow-up fixes `5b1ef7e`/`7572d53`; latest deploy `6b2a472d50cfb586c89a4885`): production rate limiting fails closed (`503 RATE_LIMIT_UNAVAILABLE`) with Upstash Lua scripts and prefix-isolated Supabase Postgres RPCs, CSRF/Origin/Host and cookie/redirect handling hardened, provider outages mapped to generic `503`s, analytics/write endpoints fail closed on service errors, client auth preserves last-known session/entitlements on transient failures, adolescent nutrition uses FAO/WHO/UNU equations with growth-safe floors and age-aware goal/BMR copy, label parsing handles kJ/g sodium, local cache is pruned across accounts, outbox retry semantics are tightened, accessibility/SEO/CSP fixes landed (Lighthouse 1.0/1.0/1.0 on public and signed-in routes), Settings shows honest `Email not verified` status in auto-confirm mode, and minimal structured server logs are enabled. Live verification on the latest deploy: **36/36** API smoke checks, browser E2E (signup → onboarding → logging/coach/food/Label OCR with 0 console errors → settings → account deletion), live coach rate limit (`429` + `Retry-After: 3600`), `/robots.txt` and `/sitemap.xml` served, and all test accounts cleaned up. **Not configured / remaining:** custom SMTP, Groq, USDA, Upstash (optional), `APP_ORIGIN`, external observability, offline-sync browser E2E, physical-camera capture, backup/restore drills, and Razorpay (intentionally deferred — `PAYMENTS_ENABLED=false`, checkout returns `503 PAYMENTS_NOT_ACTIVATED` and never unlocks Pro).

---

## 1. Pre-Deployment Verification

- [x] Run `npm run typecheck` (passes with 0 errors).
- [x] Run `npm run lint` (passes with 0 errors/warnings).
- [x] Run `npm test` (all tests pass — 61/61 across `tests/security.test.ts`, `tests/server-platform.test.ts`, `tests/server-handlers.test.ts`, `tests/client-logic.test.ts`).
- [x] Run `npm audit` (0 vulnerabilities, full tree and production dependencies).
- [x] Run `npm run build` (`dist/` compiles cleanly).
- [x] Confirm `.env`, `.env.local`, and `.env.*.local` are **not** tracked by Git.
- [x] Confirm no `VITE_`-prefixed secret variables exist.

---

## 2. Environment Variables (Netlify Dashboard → Site configuration → Environment variables)

See `ENVIRONMENT_VARIABLES.md` and `.env.example`. Never prefix server secrets with `VITE_`.

**Production status (2026-12-21):** `SUPABASE_URL`, `SUPABASE_ANON_KEY`, `SUPABASE_SERVICE_ROLE_KEY`, `RATE_LIMIT_PEPPER`, and `AUTH_AUTO_CONFIRM_SIGNUP=true` are configured in Netlify Production (values not stored in Git). Upstash, Groq, USDA, Razorpay, and custom SMTP are **not configured**; `PAYMENTS_ENABLED` is disabled.

| Variable | Required? | Notes |
| --- | --- | --- |
| `SUPABASE_URL` | Required (live auth/data) | Active Supabase project URL (`https://<ref>.supabase.co`) |
| `SUPABASE_ANON_KEY` | Required (live auth/data) | Public anon key |
| `SUPABASE_SERVICE_ROLE_KEY` | Required for billing, account deletion, AI usage logging, analytics, admin metrics, Postgres lockouts | Server-only secret |
| `RATE_LIMIT_PEPPER` | **Required in production** (`NODE_ENV=production`) | 32+ byte random secret; auth fails closed if missing |
| `UPSTASH_REDIS_REST_URL` | Optional (production requires Upstash **or** Postgres RPC) | Shared rate limiting; takes priority over Postgres RPC; HTTPS required in production; partial/invalid config fails closed (`503 RATE_LIMIT_UNAVAILABLE`) |
| `UPSTASH_REDIS_REST_TOKEN` | Optional (set with URL) | Upstash bearer token (secret) |
| `TRUSTED_PROXY_IP_HEADER` | Optional | Only for a custom trusted reverse proxy; Netlify is auto-detected |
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
- [ ] Custom SMTP configured for reliable verification/reset email delivery. **Not configured** — Supabase default sender is active and rate-limited (a live public signup probe returned `over_email_send_rate_limit`); delivery to external inboxes remains unverified. Production currently uses `AUTH_AUTO_CONFIRM_SIGNUP=true` as the signup workaround; remove it after SMTP is live.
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

> **Platform env vars:** Netlify sets `NETLIFY=true` and supplies the client address in `x-nf-client-connection-ip`. `server/http.ts` trusts that header only when `NETLIFY=true` or when `TRUSTED_PROXY_IP_HEADER` explicitly names an allowed header.

---

## 5. Post-Deployment Smoke Test & Security QA

**Headers & config**
- [x] Load `/` over HTTPS; confirm theme-color `#090511`, no legacy theme script, and CSP/HSTS/X-Frame-Options/nosniff/Referrer-Policy/Permissions-Policy headers.
- [x] `GET /api/auth?action=status` → `configured: true`, features `emailVerification: false`, `passwordReset: false`, `serverRateLimiting: true`, `autoConfirmSignup: true` while `AUTH_AUTO_CONFIRM_SIGNUP=true` (no phone/SMS flags). With the flag off and custom SMTP configured, `emailVerification/passwordReset` report `true` and `autoConfirmSignup: false`.
- [x] `GET /api/billing?action=config` → `{"currency":"INR","monthlyPriceInr":29,"annualPriceInr":199,"paymentsEnabled":false,"provider":"razorpay"}`.
- [x] Confirm SPA routes `/pricing`, `/login`, `/features`, `/faq`, `/privacy`, `/terms`, `/about`, `/contact`, `/disclaimer` load on refresh (all 200 with CSP + `X-Frame-Options: DENY`).

**Auth flows**
- [x] Unverified login blocked (`403 EMAIL_NOT_VERIFIED`); verification via `token_hash` link and 6-digit OTP succeeds and sets HttpOnly `syl_at`/`syl_rt` cookies with `Secure; SameSite=Lax`; logout clears session.
- [x] Auto-confirm signup (`AUTH_AUTO_CONFIRM_SIGNUP=true`): `POST /api/auth?action=register` returned `201 authenticated: true` with `HttpOnly; Secure; SameSite=Lax` `syl_at`/`syl_rt` cookies; session and fresh login succeeded; duplicate registration normalized (rate-limited `429`, no cookies); test user deleted via Admin API.
- [x] `POST /api/auth?action=forgot-password` in auto-confirm mode returns truthful `503 EMAIL_DELIVERY_UNAVAILABLE` (no fake email).
- [ ] Once custom SMTP is configured and `AUTH_AUTO_CONFIRM_SIGNUP` removed: public signup via `/api/auth?action=register` → verification email delivered to an external inbox → verify link/OTP. **Blocked by missing custom SMTP:** Supabase default sender is rate-limited (`over_email_send_rate_limit` observed); the verification logic itself passed via admin-generated links/OTP.
- [x] Register with an existing email in verification mode (mocked) returns the same generic `201 verificationRequired` shape; in auto-confirm mode duplicates return a generic `400` without cookies. *(Live public verification-mode signup blocked by SMTP rate limit.)*
- [x] Password reset flows verified with admin-generated recovery OTP and recovery `accessToken`: invalid OTP rejected, password updated, old password rejected, previous sessions globally invalidated.
- [ ] Once custom SMTP is configured: forgot-password → recovery email delivered to an external inbox. *(Requires custom SMTP; anti-enumeration uniform 200 + 60s cooldown 429 passed live; auto-confirm mode truthfully returns 503.)*
- [x] Rapid failures return HTTP `429` with `Retry-After`: 5 failed logins → 429 lockout (900s), duplicate forgot-password → 60s cooldown; enforced via Supabase Postgres RPC state.
- [x] Spoofed `X-Forwarded-For` ignored unless a trusted proxy is configured *(local unit test; Netlify uses `x-nf-client-connection-ip`)*.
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
