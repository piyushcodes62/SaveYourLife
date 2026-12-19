# SaveYourLife — Security Audit Report

**Audit Date:** 2026-12-19  
**Code State:** Working tree on top of commit `f14b1dc` (uncommitted SaaS/security hardening; nothing pushed or deployed)  
**Audit Type:** Static code and configuration review, automated unit/route tests, dependency audit, and local build verification  
**Scope:** `src/`, `server/`, `api/`, `netlify/functions/`, `supabase/migrations/`, `supabase/config.toml`, `vite.config.ts`, `vercel.json`, `netlify.toml`, `package.json`, `package-lock.json`, `.env.example`, documentation  
**Architecture Reviewed:** React/Vite local-first frontend with optional server-side BFF endpoints (`/api/auth`, `/api/data`, `/api/billing`, `/api/coach`, `/api/food`) backed by Supabase Auth and PostgreSQL Row Level Security (RLS), deployed via Vercel/Netlify functions or the local Vite middleware.

> **Important limitation:** No live Supabase project, Razorpay account, Groq key, or USDA key was available in this environment. Database migrations (including trigger, RLS, and RPC changes) were reviewed statically and **were not executed against a live PostgreSQL database**. Live email delivery, payment webhooks, RLS isolation, and third-party proxies therefore remain **implemented but not live-tested** and require integration QA after external configuration. No automated or manual audit can guarantee an application is free of all vulnerabilities.

---

## 1. Executive Summary

The original baseline (`1d006a2`) contained critical flaws: client-only auth with localStorage sessions/passwords, fake OTP recovery displayed in the UI, no email verification, no server rate limiting, user API keys in localStorage, missing security headers, and 16 vulnerable npm dependencies.

The current working tree replaces that design with a server-mediated Supabase Auth BFF, HttpOnly cookies, server-enforced Free/Pro entitlements, PostgreSQL RLS migrations, privacy-safe analytics, a persistent offline sync outbox, and hardened billing/data endpoints. This audit pass found and fixed **12 additional issues** in the in-progress implementation (role escalation on profile INSERT, client-writable AI usage logs, spoofable client IP headers, hardcoded rate-limit pepper and non-distributed Postgres lockouts, incomplete billing activation checks and webhook idempotency races, missing saved-food quota/meal ID validation, partial account deletion reported as success, unrestricted analytics metadata, account enumeration in registration errors, and several frontend reliability/accessibility defects).

**Current verification results (see §2):**
- `npm run typecheck` — Pass (0 errors)
- `npm run lint` — Pass (0 errors/warnings)
- `npm test` — **19 / 19 tests pass** (unit and mocked route tests)
- `npm run build` — Pass (Vite 7.3.8 production bundle with lazy route and vendor chunks)
- `npm audit` — **0 vulnerabilities** (down from 12: 1 high, 9 moderate, 2 low; verified for full tree and `--omit=dev`)
- Dangerous DOM sink scan (`dangerouslySetInnerHTML`, `innerHTML`, `document.write`, `eval(`, `new Function`) — **0 matches** in `src/`, `server/`, `api/`, `netlify/`
- Hardcoded secret scan (`DEMO_KEY`, `gsk_*`, `rzp_live_*`) — no credentials embedded; only the explicit `DEMO_KEY` rejection check in `server/foodHandler.ts`

**Overall risk posture:** Substantially improved and suitable for local demo and security review. **Not yet production-launch ready** because live infrastructure/RLS/payment integration testing, distributed rate-limit verification, legal review, and operational monitoring remain outstanding (§4).

---

## 2. Verification Snapshot (2026-12-19)

| Check | Result | Notes |
| --- | --- | --- |
| `npm run typecheck` | **Pass** | `tsc --noEmit` for app and node configs |
| `npm run lint` | **Pass** | ESLint 9 with TypeScript ESLint; 0 warnings |
| `npm test` | **Pass** | `node --test tests/*.test.ts`: 19 passed, 0 failed (~4.1s) |
| `npm run build` | **Pass** | `vite build`: 2,560 modules; index + lazy chunks + vendor chunks emitted to `dist/` |
| `npm audit` | **Pass** | 0 info/low/moderate/high/critical vulnerabilities |
| `npm audit --omit=dev` | **Pass** | 0 vulnerabilities |
| DOM XSS sink grep | **Pass** | 0 matches for dangerous sinks |
| `.env` handling | **Pass** | `.env`, `.env.local`, `.env.*.local` ignored by `.gitignore`; no secrets in `.env.example` |

**Security test suite coverage (`tests/security.test.ts`, 19 tests):**
1. Validation: strict email, E.164 phone, password policy
2. Nutrition equations and bounds
3. Unconfigured Supabase auth returns 503 (never fakes success)
4. Cross-origin POST rejected (CSRF/origin check)
5. Registration requires email verification, blocks unverified login, prevents enumeration
6. Email verification rejects invalid/expired OTP and locks out after 5 attempts (429)
7. Forgot-password cooldown, anti-enumeration, reset invalidates global sessions
8. Free vs Pro subscription states evaluated strictly server-side
9. Server-enforced Pro gating, account isolation, admin-only metrics
10. Checkout disabled without approval; webhook HMAC-SHA256 + idempotency
11. Coach/Food proxy quotas, graceful disablement, `DEMO_KEY` rejection
12. Storage hardening: prototype pollution resistance, corrupted data recovery, scoped reset, UUID meal IDs
13. Trusted proxy IP extraction rejects spoofed forwarding headers
14. Production requires `RATE_LIMIT_PEPPER`; identifier hashing deterministic
15. Webhook fallback IDs are content hashes; concurrent duplicate delivery is atomic (409/23505)
16. Pricing gating requires full fulfilment configuration; cancellation works while sales are paused
17. Analytics metadata allowlist; saved-foods 250 quota; owner-scoped UUID meal upsert
18. Delete-account fails closed without service role; cascades admin auth delete when configured
19. Registration provider errors normalized without account enumeration

---

## 3. Findings & Resolution Status

### 3.1 Issues Found and Fixed in This Hardening Pass

| ID | Severity | Finding (before fix) | Fix Implemented | Verification |
| --- | --- | --- | --- | --- |
| **H-01** | High | `prevent_profile_role_change()` ran only `BEFORE UPDATE`; a new authenticated user could `INSERT` a profile row with `role='admin'` via PostgREST. | `supabase/migrations/20261219130000_security_hardening.sql` recreates the function with JSON claims fallback and a `BEFORE INSERT OR UPDATE` trigger; non-`service_role` inserts are forced to `'user'`, updates preserve `OLD.role`. | SQL review only; **not executed on live DB**. |
| **H-02** | High | Authenticated users had `INSERT` privilege/RLS policy on `ai_usage_logs`, allowing quota/cost metric pollution with unbounded values. | Migration adds CHECK bounds (tokens 0–200,000; cost 0–10 USD), drops the client insert policy, revokes INSERT/UPDATE/DELETE from `authenticated`; `server/coachHandler.ts` now writes usage only with the service role and clamps values. | SQL review; unit tests exercise coach gating. Live DB pending. |
| **H-03** | High | `extractClientIp()` trusted `x-nf-client-connection-ip`, `x-forwarded-for`, and `x-real-ip` unconditionally, allowing rate-limit/lockout bypass via spoofed headers. | `server/http.ts` trusts provider headers only on matching platforms (Netlify `NETLIFY=true`, Vercel `VERCEL=1`/`VERCEL_ENV`) or an explicit `TRUSTED_PROXY_IP_HEADER` allowlist; IPs are format-validated; falls back to socket `remoteAddress` or `127.0.0.1`. | Covered by HTTP spoofing test. |
| **M-01** | Medium | Hardcoded fallback rate-limit pepper; `SupabasePgRateLimitStore` used `check_rate_limit` but lockouts fell back to per-instance memory only. | `hashIdentifier()` now throws in production if `RATE_LIMIT_PEPPER` is unset and uses a per-process random fallback outside production. Migration adds service-role-only `check_lockout`, `record_auth_failure`, `clear_auth_lockout` RPCs; store uses them with 3s AbortController timeouts and memory fallback. | Pepper behavior tested. Distributed RPC path mocked/static only (**not live-tested**). |
| **H-04** | High | Billing issues: checkout could advertise enabled without webhook secret/plan IDs/service role; cancellation was blocked when new sales were disabled; webhook fallback event ID collapsed to `[object Object]`; concurrent webhook duplicate could double-process; subscription update failure was ignored; `status='active'` Pro was trusted without an unexpired period end. | `server/entitlements.ts`: paymentsEnabled requires `PAYMENTS_ENABLED=true` + Razorpay key ID/secret + webhook secret + ≥1 plan ID + service role; active Pro requires parseable future `current_period_end` (cancelled keeps Pro only until period end). `server/billingHandler.ts`: webhook event ID = `x-razorpay-event-id` or `${eventType}:${sha256(rawBody)[:48]}`; reserved via UNIQUE insert with 409/23505 duplicate handling and compensating delete on failure; uses provider `current_end` if future; 10s provider timeouts; cancel gated on provider keys + service role, not `PAYMENTS_ENABLED`; explicit `BILLING_NOT_CONFIGURED`. | Covered by billing tests 10, 15, 16; **Razorpay sandbox not tested**. |
| **M-02** | Medium | Meal POST accepted arbitrary client IDs; meal/food DELETE lacked UUID validation; saved-foods 250 Pro limit was not enforced server-side; saved-foods list was capped at 100; saved-foods DELETE ignored provider failure. | `server/dataHandler.ts`: client meal UUID validated and lowercased, owner forced to `user.id`, idempotent upsert via `/meals?on_conflict=id`; deletes require valid UUID; saved-foods POST counts rows first and rejects at 250 (`SAVED_FOODS_LIMIT`); list limit is plan-aware up to 250; DELETE checks provider response. | Covered by data tests 9, 17. Live RLS pending. |
| **H-05** | High | `delete-account` deleted rows first and returned HTTP 200 with `authDeleted:false` when `SUPABASE_SERVICE_ROLE_KEY` was missing, leaving the auth account and reporting success; UI cleared local data regardless. | `server/dataHandler.ts`: fails closed with 503 `ACCOUNT_DELETION_UNAVAILABLE` before touching data when service role is missing; deletes auth user via admin endpoint first (FK `ON DELETE CASCADE`), returns 503 on unreachable or 502 on failure; UI now verifies `res.ok && authDeleted === true` before clearing local data. | Covered by data test 18. Live Supabase admin delete pending. |
| **M-03** | Medium | Analytics ingestion stored arbitrary `metadata` JSON (potential PII, oversized, or high-cardinality data). | `server/dataHandler.ts` allowlists 8 keys, enforces enum values (`trackType`, `goal`, `cycle`, `plan`, `mode`), strips control characters, caps strings at 40 chars and numeric range, drops unknown keys/objects; 30 events/min/IP. | Covered by data test 17. |
| **M-04** | Medium | Registration forwarded provider 4xx error text, and duplicate-email provider messages could differ from fresh registrations (account enumeration). | `server/authHandlers.ts`: duplicate/user-exists errors return the same generic `201 verificationRequired` response as a fresh registration; other provider 4xx text is replaced with a generic 400. | Covered by auth test 19 and test 5. |
| **M-05** | Medium | Dependency audit initially reported 12 vulnerabilities (1 high `brace-expansion`, 9 moderate, 2 low; dev toolchain chain incl. eslint/typescript-eslint/vite). | Ran `npm audit fix` and verified toolchain upgrades (`eslint@9.39.5`, `typescript-eslint@8.76.0`, `vite@7.3.8`, `typescript@5.6.3`, `postcss@8.5.30`); re-ran typecheck/lint/test/build. | `npm audit` reports 0 vulnerabilities. |
| **L-01** | Low | Client sync calls were fire-and-forget; failed/offline writes were silently dropped with no retry or user feedback. | New `src/lib/sync.ts` persistent per-user outbox (`syl_sync_outbox_v1_<userId>`): dedupes profile/daily-log ops, collapses add+delete pairs, flushes sequentially with 12s timeout, drops permanent 4xx, retries network/401/403/429/5xx, `online` listener + 15s retry timer, `syl-sync-status` event, pending-count banner with Retry in `App.tsx`. `AuthProvider` flushes before bootstrap and preserves optimistic local cache while ops remain pending. | Code review, typecheck, lint, build; **no browser offline E2E test yet**. |
| **L-02** | Low | Local meal IDs used `meal_<hex>` which PostgreSQL `uuid` columns reject. | `src/lib/storage.ts` generates UUID v4 via `crypto.randomUUID()` with `getRandomValues` fallback; legacy non-UUID IDs are skipped by sync delete. | Storage test asserts UUID format. |
| **L-03** | Low | UX defects: Settings "Reset Local Data" cleared signed-in cache then re-read empty local cache (dropped user to onboarding); reminder checkbox enabled even when notification permission denied/unavailable; reminder timer could double-fire and missed mid-minute start; modal close buttons lacked labels; public routes ignored browser back/forward. | `App.tsx`: signed-in action is now "Re-sync Local Cache" (server-authoritative bootstrap; demo clears local data only); reminder toggle requests/checks permission and reports errors; reminder check runs every 30s with per-day/minute dedupe guard and in-UI disclosure that reminders only fire while the app is open; dialog roles/labels added; `popstate` listener syncs public routes. `PricingModal`/`PrivacyModal` got dialog semantics and aria-labels; `PrivacyModal` content updated. | Typecheck/lint/build pass; browser smoke **pending** at time of writing (see final report). |

### 3.2 Previously Remediated Issues (Verified in Current Working Tree)

| Baseline ID | Original Issue | Current Status |
| --- | --- | --- |
| CRIT-01/02 | Client-only localStorage auth and weak SHA-256/FNV password hashing | Fixed: server-side Supabase Auth BFF (`server/authHandlers.ts`), HttpOnly `syl_at`/`syl_rt` cookies (`Secure` on HTTPS, `SameSite=Lax`), legacy unsafe local keys purged (`purgeLegacyUnsafeStorage`). |
| CRIT-03/04 | Fake client OTP recovery rendered in UI; no real email/phone verification | Fixed: real Supabase verification/recovery flows; OTPs never displayed; unverified accounts cannot sign in (403 `EMAIL_NOT_VERIFIED`); phone SMS explicitly labelled Unavailable (`phoneVerified: false`). |
| CRIT-05 | No server rate limiting | Fixed: `server/rateLimit.ts` with Upstash Redis → Supabase Postgres RPC → memory backends, IP + hashed-email limits, 60s cooldowns, 5-failure 15m lockouts, HTTP 429 + `Retry-After`. |
| CRIT-06 | Unauthenticated coach Edge Function; 2 critical npm advisories | Fixed: `supabase/config.toml` sets `verify_jwt = true`; Edge Function requires bearer auth and restricts CORS via `ALLOWED_ORIGIN`; `npm audit` now 0. |
| HIGH-01 | User API keys / `DEMO_KEY` in frontend & localStorage | Fixed: removed key inputs/local storage; Groq and USDA moved to server proxies (`/api/coach`, `/api/food`) using server env keys; `DEMO_KEY` rejected. |
| HIGH-02 | Missing CSP/security headers | Fixed: `vercel.json` and `netlify.toml` set CSP, `X-Frame-Options: DENY`, `X-Content-Type-Options: nosniff`, `Referrer-Policy`, `Permissions-Policy`, HSTS. |
| HIGH-03 | Dev/preview server bound to `0.0.0.0` | Fixed: `vite.config.ts` binds `127.0.0.1:5173` (`strictPort`). |
| HIGH-04 / MED-05 | Vulnerable npm dependencies | Fixed: `npm audit` 0 vulnerabilities; build/test/lint re-verified. |
| MED-01 | Account enumeration | Fixed: uniform login 401 message; uniform register/resend/forgot responses; duplicate registration normalized (M-04). |
| MED-02 | Unvalidated localStorage deserialization; no reset/export/delete | Fixed: schema/bounds sanitizers, prototype-key filtering, scoped `syl_*` reset, JSON export endpoint, account deletion flow. |
| MED-03 | Missing input bounds & external URL validation | Fixed: validation module on server + frontend, `sanitizeImageUrl` (https only), OCR upload MIME/size checks. |
| MED-04 | Missing privacy policy / storage disclosure | Fixed: in-app Privacy modal/public pages + `PRIVACY_POLICY.md`/`TERMS_OF_SERVICE.md` drafts (legal review still required). |
| LOW-01/02 | Inline `onload` vs CSP; ESLint refresh warning | Fixed: inline handler removed; lint passes with 0 warnings. |
| LOW-03 | Schema drift / stale Supabase project config | Addressed by migration `20261217100000_align_schema_and_security.sql` + new SaaS/security migrations; live project provisioning still required. |

---

## 4. Residual Risks & Unverified Areas

| Area | Risk / Status | Required Action |
| --- | --- | --- |
| **Live database RLS, triggers, RPCs** | **Not live-tested.** All four migrations (`20261112125146`, `20261217100000`, `20261219120000`, `20261219130000`) were reviewed statically only; no `SUPABASE_SERVICE_ROLE_KEY`/live project was available. | Apply migrations in Supabase SQL Editor/CLI; test two-account isolation, role escalation (INSERT/UPDATE as authenticated must fail/normalize), `ai_usage_logs` insert denial, saved-food limits, and lockout RPCs. |
| **Payments / Razorpay** | Disabled by default (`PAYMENTS_ENABLED=false`). Checkout, webhook, cancel flows are mocked-tested only; no sandbox credentials or owner approval. | After owner approval: configure complete env set, test sandbox lifecycle (`activated`, `charged`, `failed`, `cancelled`, `refunded`, `expired`), verify webhook 409 idempotency and subscription upsert, then enable. |
| **Rate limiting backend** | Production requires `RATE_LIMIT_PEPPER` (auth actions fail closed if missing). Upstash/Postgres RPC paths are not integration-tested; if shared store is unavailable the code falls back to per-instance memory, which is weaker across serverless instances. | Set `RATE_LIMIT_PEPPER` and either Upstash Redis or `SUPABASE_SERVICE_ROLE_KEY` in production; verify shared counters across multiple function instances. |
| **Email delivery** | Supabase default SMTP is rate-limited; verification/reset delivery not live-tested. | Configure custom SMTP and production Site URL/Redirect URLs; run E2E email flows. |
| **Analytics endpoint** | Unauthenticated, rate-limited 30/min/IP; silently persists nothing when service role is absent. Allowlisted low-cardinality metadata only, but a determined caller could inflate event counts if service role is configured. | Monitor volume or add bot protection/WAF; admin metrics remain behind authenticated `role='admin'` check. |
| **Bot / credential-stuffing protection** | Server rate limits and lockouts exist, but no CAPTCHA, WAF, or breach-password check. | Add WAF/bot protection and optional CAPTCHA on auth if abuse appears; consider leaked-password protection in Supabase. |
| **MFA / advanced account security** | Not implemented (email/password only); no email-change flow or session management UI. | Future roadmap item; Supabase supports MFA enrollment if required. |
| **Phone verification** | Intentionally unavailable; no SMS provider configured (`phoneVerified: false`). | Connect SMS provider + server verification endpoint if phone auth becomes a requirement. |
| **Browser storage & offline outbox** | Local cache and per-user outbox (`syl_sync_outbox_v1_<userId>`) are unencrypted localStorage and readable by same-origin scripts. XSS sink scan is clean and CSP is configured, but this remains a client-side trust boundary. | Documented in privacy policy; avoid shared devices; keep CSP/dependency hygiene; consider encrypting/limiting local cache in future. |
| **Offline sync E2E** | Outbox logic passed static/type checks but was not exercised in a real browser offline scenario yet. | Browser smoke test online/offline/retry before production launch (see final report). |
| **Observability & incident response** | No error tracking, structured logging pipeline, alerting, backup/restore drill, or rate-limit dashboards. | Add Sentry/OpenTelemetry with PII scrubbing, uptime/cost alerts, Supabase backups verification. |
| **Legal / regulatory** | Privacy Policy and Terms are engineering drafts, not legal advice. DPDP Act 2023, Consumer Protection (E-Commerce) Rules, RBI recurring e-mandate, GST, and medical/FSSAI disclaimer boundaries need professional review before commercial launch or enabling payments. | Obtain Indian legal/tax review; publish grievance officer/contact details before launch. |
| **Supply chain** | `npm audit` is clean today; future advisories possible. | Enable Dependabot/Renovate and CI running audit/typecheck/lint/test/build. |

---

## 5. Historical Baseline Reference (commit `1d006a2`)

The original audit (2026-12-17, baseline `1d006a2`) found: **6 Critical** (localStorage auth/session forgery, weak client password hashing, fake OTP recovery displayed in UI, no real email/phone verification, no server rate limiting, unauthenticated coach Edge Function + critical npm advisories), **4 High** (API keys/DEMO_KEY in frontend, missing security headers/CSP, dev server on `0.0.0.0`, high npm advisories), **5 Medium** (account enumeration, unsafe localStorage deserialization & no reset, missing input/URL validation, missing privacy disclosure, moderate npm advisories), and **3 Low/Informational** (inline `onload`, ESLint warning, schema drift/stale Supabase config). All are resolved in the current working tree as summarized in §3.2, subject to the live-verification caveats in §4.
