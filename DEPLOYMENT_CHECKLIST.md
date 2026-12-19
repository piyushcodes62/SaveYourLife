# SaveYourLife — Deployment Checklist (Vercel & Netlify)

**Last Updated:** 2026-12-19

> **Primary Production Deployment Recommendation:** Use **Vercel** (`vercel.json` + `api/*.ts` Node.js Serverless Functions). Keep `netlify.toml` + `netlify/functions/*` in sync as a verified mirror target.
>
> **Current status:** All items below are deployment/QA steps, not claims of completed live deployment. This checklist itself was **not executed against production** in the current work; the local build/test results are listed in §1.

---

## 1. Pre-Deployment Verification

- [ ] Run `npm run typecheck` (must pass with 0 errors).
- [ ] Run `npm run lint` (must pass with 0 errors/warnings).
- [ ] Run `npm test` (all tests pass — currently 19/19).
- [ ] Run `npm audit` (currently 0 vulnerabilities; check for new advisories).
- [ ] Run `npm run build` (`dist/` compiles cleanly).
- [ ] Confirm `.env`, `.env.local`, and `.env.*.local` are **not** tracked by Git.
- [ ] Confirm no `VITE_`-prefixed secret variables exist.

---

## 2. Environment Variables (Set in Vercel & Netlify Dashboards)

See `ENVIRONMENT_VARIABLES.md` and `.env.example`. Never prefix server secrets with `VITE_`.

| Variable | Required? | Notes |
| --- | --- | --- |
| `SUPABASE_URL` | Required (live auth/data) | Active Supabase project URL (`https://<ref>.supabase.co`) |
| `SUPABASE_ANON_KEY` | Required (live auth/data) | Public anon key |
| `SUPABASE_SERVICE_ROLE_KEY` | Required for billing, account deletion, AI usage logging, analytics, admin metrics, Postgres lockouts | Server-only secret |
| `RATE_LIMIT_PEPPER` | **Required in production** (`NODE_ENV=production`) | 32+ byte random secret; auth fails closed if missing |
| `UPSTASH_REDIS_REST_URL` | Recommended (production) | Shared rate limiting; takes priority over Postgres RPC |
| `UPSTASH_REDIS_REST_TOKEN` | Recommended (production) | Upstash bearer token (secret) |
| `TRUSTED_PROXY_IP_HEADER` | Optional | Only for a custom trusted reverse proxy; Vercel/Netlify auto-detected |
| `GROQ_API_KEY` | Optional | Live AI Coach via `/api/coach` (falls back to Smart Local Coach) |
| `USDA_API_KEY` | Optional | USDA proxy via `/api/food` (`DEMO_KEY` rejected); falls back to OFF + Local DB |
| `PRO_MONTHLY_PRICE_INR` / `PRO_ANNUAL_PRICE_INR` | Optional | Defaults `29` / `199` |
| `PAYMENTS_ENABLED` | Leave `false` until approval | Must be exactly `'true'` to enable checkout |
| `RAZORPAY_KEY_ID` / `RAZORPAY_KEY_SECRET` | Required only for billing | Razorpay API credentials |
| `RAZORPAY_WEBHOOK_SECRET` | Required only for billing | Webhook HMAC-SHA256 secret |
| `RAZORPAY_MONTHLY_PLAN_ID` / `RAZORPAY_ANNUAL_PLAN_ID` | Required only for billing | At least one plan ID required for checkout |

**Serverless build note:** Vercel/Netlify inject `NODE_ENV=production` for deployed functions. Ensure `RATE_LIMIT_PEPPER` is set in production or auth requests will fail closed.

---

## 3. Supabase Setup Checklist

- [ ] Create/activate Supabase project; set `SUPABASE_URL`, `SUPABASE_ANON_KEY`, `SUPABASE_SERVICE_ROLE_KEY`.
- [ ] **Confirm email** enabled (Auth → Providers → Email); minimum password length `8`.
- [ ] Production **Site URL** and **Redirect URLs** (`https://<your-domain>/**`, `http://localhost:5173/**`) configured.
- [ ] Custom SMTP configured for reliable verification/reset email delivery.
- [ ] **Apply all four migrations in order** (`supabase/migrations/`):
  1. `20261112125146_create_initial_schema.sql`
  2. `20261217100000_align_schema_and_security.sql`
  3. `20261219120000_saas_freemium_schema.sql`
  4. `20261219130000_security_hardening.sql`
  > These migrations have not been run against a live database in this environment; review and back up before applying.
- [ ] Verify RLS/triggers/RPCs with two test accounts (see §6).
- [ ] Configure database backups (Supabase plan) and confirm restore procedure.

---

## 4. Deploying to Vercel

1. Root Directory: `.` (repository root — `package.json`, `vercel.json`, and `api/` at repo root).
2. Framework Preset: `Vite` (Build command `npm run build`, Output directory `dist`).
3. Verify `vercel.json`:
   - Serverless functions: `api/auth.ts`, `api/coach.ts`, `api/food.ts`, `api/data.ts`, `api/billing.ts`.
   - Rewrites map `/api/auth/:action`, `/api/food/:action`, `/api/billing/:action` to query params; `/api/coach`, `/api/data` direct; SPA fallback `/((?!api/).*) -> /index.html`.
   - Security headers: CSP, `X-Frame-Options: DENY`, `X-Content-Type-Options: nosniff`, `Referrer-Policy`, `Permissions-Policy`, `Strict-Transport-Security`.
4. Add all environment variables (Production + Preview as appropriate).
5. Deploy via Git integration or Vercel CLI. **Do not deploy until owner approval.**

---

## 5. Deploying to Netlify

1. Base directory: `.`; Build command `npm run build`; Publish directory `dist`; Functions directory `netlify/functions`.
2. Verify `netlify.toml`:
   - Redirects `/api/auth`, `/api/auth/*`, `/api/coach`, `/api/food`, `/api/food/*`, `/api/data`, `/api/billing`, `/api/billing/*` to the matching function in `netlify/functions/`.
   - SPA fallback `/* -> /index.html`.
   - Matching security headers/CSP.
3. Add environment variables.
4. Deploy via Git integration or Netlify CLI.

> **Platform env vars:** Netlify sets `NETLIFY=true`; Vercel sets `VERCEL=1`/`VERCEL_ENV`. Client IP extraction relies on these when no `TRUSTED_PROXY_IP_HEADER` is set.

---

## 6. Post-Deployment Smoke Test & Security QA

**Headers & config**
- [ ] Load `/` over HTTPS; confirm security headers via DevTools / `curl -I` (CSP, HSTS, X-Frame-Options, nosniff, Referrer-Policy, Permissions-Policy).
- [ ] `GET /api/auth?action=status` → `configured: true`.
- [ ] `GET /api/billing?action=config` → prices returned, `paymentsEnabled: false` unless intentionally enabled.

**Auth flows**
- [ ] Register → verification email received → cannot login while unverified (`403 EMAIL_NOT_VERIFIED`) → verify (link/OTP) → sign in sets HttpOnly `syl_at`/`syl_rt` cookies (`Secure` over HTTPS).
- [ ] Register with an existing email returns the same generic `201 verificationRequired` shape.
- [ ] Forgot Password → reset email → reset password → previous sessions invalidated.
- [ ] Rapid failures return HTTP `429` with `Retry-After`; lockout applies across instances (Upstash or Postgres RPC).
- [ ] Attempt to spoof `X-Forwarded-For` from outside the platform proxy does not bypass limits.
- [ ] Phone field validates E.164 and displays Unavailable for SMS verification.

**Data & RLS (two accounts)**
- [ ] Cross-account data access is denied by RLS; `GET /api/data?resource=export` returns only the caller's data.
- [ ] Client INSERT of a profile with `role='admin'` is normalized to `'user'`; UPDATE cannot change `role`.
- [ ] Authenticated INSERT into `ai_usage_logs` fails (permission denied); SELECT returns only own rows.
- [ ] Meal POST with a client UUID upserts idempotently; invalid IDs rejected.
- [ ] Saved foods: Free → `403 PRO_REQUIRED`; Pro limited to 250 rows.
- [ ] Analytics ingestion stores only allowlisted metadata; `GET /api/data?resource=admin-metrics` is `403` for non-admins.
- [ ] `POST /api/data?resource=delete-account` without service role → `503 ACCOUNT_DELETION_UNAVAILABLE` and no data deleted; with service role → auth user removed and cascade applied.

**Billing (test mode only, after approval)**
- [ ] With `PAYMENTS_ENABLED=false`: `create-checkout` → `503 PAYMENTS_NOT_ACTIVATED`.
- [ ] With full config in Razorpay test mode: checkout → webhook `activated` grants Pro only with future `current_period_end`; replay/duplicate webhook returns `{ duplicate: true }` without double-applying; `subscription.cancelled` keeps Pro until period end; `refunded`/`expired` reverts to Free; cancel works while `PAYMENTS_ENABLED=false`.

**Product**
- [ ] Demo Mode works; Food Search (Open Food Facts), Barcode Scanner, Label OCR, Coach (local fallback or configured Groq), Dashboard, Progress, CSV report (Pro).
- [ ] Offline sync: queue changes while offline, pending banner appears, Retry/reconnect flushes in order; add+delete cancels pending add.
- [ ] Settings: signed-in "Re-sync Local Cache", demo "Reset Demo Data", JSON export, reminders permission flow.
