# SaveYourLife — Product Roadmap & Implementation Status

**Last Updated:** 2026-12-22
**Positioning:** Your Everyday Wellness Companion  
**Core Value Proposition:** One simple place to track what you eat, understand your nutrition, monitor your progress, and build healthier daily habits.

> **Live status (2026-12-22):** Deployed on Netlify with Supabase Auth/PostgreSQL (`saveyourlife-app`) live and all four migrations applied. **77 live production checks passed** (60/60 E2E + 17/17 OTP/reset), plus hardening pass 2 and final verification on 2026-12-22: **36/36** API smoke checks, browser E2E, Lighthouse 1.0/1.0/1.0, and **real password-reset email E2E** (forgot-password → external inbox "Reset your password" via `noreply@mail.app.supabase.io` → recovery link → reset-password → new-password login; old password rejected; test user deleted). Production keeps `AUTH_AUTO_CONFIRM_SIGNUP=true` because Supabase's built-in sender is rate-limited on signup: registration creates an already-confirmed account via the service-role Admin API and signs in immediately (no verification email; email ownership unverified; `resend-verification` returns `503 EMAIL_DELIVERY_UNAVAILABLE`). Password-reset emails use the default sender (rate-limited; provider rate limit → truthful `503`; `status.features` reports `passwordReset: true`, `autoConfirmSignup: true`, `emailDeliveryLimited: true`). **Upstash Redis** is configured as primary rate-limit backend (temporary DB expiring **2026-12-25T09:58:23Z** unless claimed at `https://upstash.com/start-redis/console/e856ebbe-4b06-4a31-ba25-2bbad0fe1926`) with automatic Supabase Postgres RPC failover (`FailoverRateLimitStore`); both failing → `503 RATE_LIMIT_UNAVAILABLE`. Netlify Functions v2 `context.ip` supplies per-client IPs (live-verified per-IP Upstash keys and anonymous coach 4th-request `429`). Razorpay, custom SMTP, Groq, and USDA are not configured; payments remain disabled (`PAYMENTS_ENABLED=false`).

---

## 1. Current Implementation Classification

### A. Completed & Locally Tested (unit/mocked tests + typecheck/lint/build)
- **Nutrition engine** (`src/lib/nutrition.ts`): Mifflin-St Jeor BMR, PAL TDEE, goal adjustments with calorie floors, ISSN/AMDR protein, fat/carbs, IOM fiber, WHO sugar/sodium limits, EFSA hydration, BMI/healthy weight range. Covered by tests.
- **Product features built and bundled**: Dashboard with macro/water/steps/sleep/weight tracking, offline Indian/global food database, Open Food Facts search, barcode scanner (`@zxing/library`), on-device OCR label check (`tesseract.js`), product guidance cards, progress charts, JSON export, public marketing/legal pages.
- **Input validation & nutrition bounds** (`server/validation.ts`, `src/lib/storage.ts`): strict email and password policy, prototype-pollution-safe storage sanitization, corrupt data recovery, scoped reset, UUID meal IDs. Covered by tests.
- **Server-managed authentication BFF** (`server/authHandlers.ts`): HttpOnly cookies, CSRF/origin checks, unverified-email block, registration anti-enumeration (incl. normalized provider errors), verification OTP/link flow when email delivery is configured, auto-confirm Admin API registration mode (`AUTH_AUTO_CONFIRM_SIGNUP=true`, live-verified), real password-reset email delivery via the provider's default sender (live-verified end-to-end through an external inbox on 2026-12-22), reset-password with global logout, lockouts/cooldowns, production `RATE_LIMIT_PEPPER` enforcement, and platform `context.ip`/trusted-proxy IP extraction. Covered by mocked route tests and live production checks (login/logout, verify link & 6-digit OTP, reset OTP/`accessToken`, lockout/cooldown, auto-confirm register → session → login, forgot-password → external email → reset → new login); custom SMTP still needed for verification emails and reliable/branded delivery.
- **Server-side Free/Pro entitlements & gating** (`server/entitlements.ts`, `server/dataHandler.ts`, `server/coachHandler.ts`): Free = 5 AI chats/day, 14-day history, no saved foods/meal planner/CSV report; Pro = 50/day, 365-day history, 250 saved foods, meal planner, CSV report; active Pro requires unexpired `current_period_end`; owner-scoped data access, admin-only metrics. Covered by mocked route tests.
- **Data endpoint hardening**: UUID validation/idempotent meal upsert, saved-food 250 quota, analytics metadata allowlist, fail-closed account deletion with cascade, admin metrics using the entitlement evaluator. Covered by mocked route tests.
- **Billing backend logic** (`server/billingHandler.ts`): complete activation-config gate, checkout/cancel timeouts, Razorpay HMAC-SHA256 webhook verification, content-hash event ID fallback, atomic duplicate handling (409/23505), compensating rollback on failed subscription write, cancel works while sales are paused. Covered by mocked tests (live Razorpay sandbox not run).
- **AI/Food proxies**: server-owned keys, `DEMO_KEY` rejection, quota enforcement, graceful local/OFF fallback, consent-gated AI meal context. Covered by mocked tests.
- **Security headers/CSP** in `netlify.toml`; Vite bound to `127.0.0.1`; inline handler removed.
- **Dependencies**: `npm audit` 0 vulnerabilities after toolchain updates.
- **Legal/product docs**: `PRIVACY_POLICY.md`, `TERMS_OF_SERVICE.md`, `SECURITY_AUDIT.md`, `SECURITY_FIXES.md`, `DATABASE_SCHEMA.md`, `SUBSCRIPTION_ARCHITECTURE.md`, `AUTHENTICATION_SETUP.md`, `ENVIRONMENT_VARIABLES.md`, `DEPLOYMENT_CHECKLIST.md`, `PRODUCT_ROADMAP.md` aligned with implementation.
- **Live Supabase production deployment (`saveyourlife-app`, 2026-12-21):** all four migrations applied and verified; Netlify production env vars configured; **77 live checks passed** covering verification `token_hash`/6-digit OTP, reset OTP/`accessToken` + global session invalidation, Postgres RPC lockouts/cooldowns, data CRUD/bootstrap/export, cross-account RLS isolation, role-escalation normalization (INSERT/UPDATE), `ai_usage_logs` write denial, Free-plan gating, non-admin metrics `403`, fail-closed checkout, and cascading account deletion. Test users/rows cleaned up.

### B. Implemented — Remaining Browser QA / SMTP Delivery
- **Offline sync outbox** (`src/lib/sync.ts`): per-user persistent queue, ordered retries, add/delete collapsing, `online` listener, pending banner/retry. Build/typecheck/lint pass; offline browser E2E still required.
- **Frontend reliability/accessibility fixes**: signed-in cache re-sync instead of data drop, delete-account error preservation, reminder permission gating/dedupe/disclosure, dialog roles/labels, public-route `popstate`. Build/lint pass; browser smoke pending.
- **Email delivery (final):** **password-reset email delivery is live-verified end-to-end** through an external inbox using Supabase's built-in sender (2026-12-22: forgot-password → external email → recovery redirect → reset-password → new-password login; old password rejected; test user deleted). No custom SMTP is configured, so the default sender remains rate-limited/unbranded (provider rate limit → truthful `503 EMAIL_DELIVERY_UNAVAILABLE`). Production keeps `AUTH_AUTO_CONFIRM_SIGNUP=true` so signup creates a confirmed account and signs in immediately without a verification email; `resend-verification` returns `503`. Custom SMTP is still required for verification emails and reliable/branded volume.
- **Analytics persistence & admin metrics**: live analytics event accepted (`202`), non-admin metrics returns `403`, and admin gating/allowlist/metadata sanitization covered by mocked tests; no admin UI (API only).

### C. Requires External Configuration / Owner Approval
- **Custom SMTP provider:** configure in Supabase (Resend/Brevo/Postmark/etc.) for reliable verification/reset emails; optionally add `{{ .Token }}` to templates to expose the 6-digit OTP.
- **Rate-limit infrastructure:** `RATE_LIMIT_PEPPER` is configured; Upstash Redis is primary in production (temporary Start Redis DB expiring **2026-12-25T09:58:23Z** unless claimed at `https://upstash.com/start-redis/console/e856ebbe-4b06-4a31-ba25-2bbad0fe1926`) with automatic Supabase Postgres RPC failover (`FailoverRateLimitStore`). Live outage drill and concurrent multi-instance load test not run.
- **AI/Food proxies:** `GROQ_API_KEY`, `USDA_API_KEY` (optional; features degrade gracefully and report disabled truthfully).
- **Razorpay billing (disabled until approval):** `PAYMENTS_ENABLED=true`, `RAZORPAY_KEY_ID`, `RAZORPAY_KEY_SECRET`, `RAZORPAY_WEBHOOK_SECRET`, `RAZORPAY_MONTHLY_PLAN_ID`, `RAZORPAY_ANNUAL_PLAN_ID`, `SUPABASE_SERVICE_ROLE_KEY`, pricing env vars. Owner approval + Razorpay sandbox QA + legal/tax review required first.
- **Legal review:** India DPDP Act 2023 privacy/consent, Consumer Protection (E-Commerce) Rules, RBI recurring e-mandate rules, GST/tax, medical/FSSAI disclaimer boundaries.

### D. Not Implemented
- Live payment activation/fulfilment in production (intentionally disabled), invoices/receipts, GST tax handling, refund automation, plan upgrade/downgrade proration, pause/resume, dunning emails.
- SMS OTP / phone verification (removed from the UI/API; email is the only verification channel until a real SMS provider and server verification endpoint are added).
- MFA, social/SSO login, email-change flow, session/device management UI.
- CAPTCHA/WAF/bot protection and breached-password checks.
- Background push reminders/service worker (reminders only fire while app tab is open).
- Admin analytics web UI (API endpoint exists; not surfaced in UI).
- Observability stack (structured logs, error tracking, alerting, cost/quota dashboards), CI pipeline with automated audit/tests, backup/restore drills.
- Native mobile apps, full PWA offline shell, multi-language/localization, family/team plans.

---

## 2. Completed Foundation (Phases 1–5)

### Phase 1: Security & SaaS Foundation
- Supabase Auth BFF with HttpOnly cookies, email verification enforcement, reset + global session invalidation, CSRF origin checks, anti-enumeration.
- Persistent fail-closed rate limiting (Upstash Redis primary with automatic PostgreSQL RPC failover; memory local-dev/tests only) with production pepper requirement, Netlify `context.ip`/trusted-proxy IP handling, and distributed lockout RPCs.
- PostgreSQL schema + RLS (`20261219120000`, `20261219130000`) with role-escalation trigger and server-only AI usage writes; server-side API proxies (`/api/coach`, `/api/food`, `/api/data`, `/api/billing`).

### Phase 2: Core Product Quality
- Cloud sync via `/api/data` with offline outbox + browser cache; UUID meal IDs; JSON export/account deletion.
- Food data completeness/estimation disclosures (`missingNutrients`, OCR field detection counts).
- Allergy-aware, consent-gated AI Coach with Free (5/day) vs Pro (50/day) quotas and service-role token/cost logging.

### Phase 3: Retention & UX
- Habit streak counter, 7-day average intake card, opt-in daily check-in reminders (permission-gated, app-open only, disclosed).
- Route-level lazy loading and chunk splitting (`vite.config.ts`, `App.tsx`, `Scanner.tsx`, `LabelCheck.tsx`, `PublicPages`, `PricingModal`), vendor chunks.

### Phase 4: Freemium Architecture
- Free (₹0) vs Pro (configurable ₹29/month or ₹199/year) entitlements strictly server-side.
- Razorpay checkout/webhook/cancel logic hardened and ready, **disabled by default** (`PAYMENTS_ENABLED=false`) pending owner approval.

### Phase 5: Trust, Legal & Launch Preparation
- Public landing, Features, Pricing, About, FAQ, Contact, Privacy, Terms, Disclaimer pages; in-app Privacy modal.
- Self-serve JSON export, Pro CSV analytics report, fail-closed account deletion.
- Privacy-safe analytics ingestion (allowlisted metadata, hashed user ID) & admin-only metrics endpoint.
- Mandatory security/architecture/deployment/legal docs updated to match implementation.

---

## 3. Recommended Next Phases (Post-Setup & Commercial Launch)

### Phase 6: Remaining Infrastructure & Live QA (Next)
1. [Done 2026-12-21] Provision active Supabase project (`saveyourlife-app`); apply all four migrations; verify RLS/triggers/RPCs and data/auth flows with real accounts (60/60 + 17/17 checks).
2. Configure custom SMTP (Resend/Brevo/Postmark/etc.) in Supabase; remove `AUTH_AUTO_CONFIRM_SIGNUP` from Netlify; run a full public signup → inbox verification link/OTP → login browser flow and re-verify forgot-password → inbox reset with the branded SMTP sender. Default Supabase sender is rate-limited (password-reset email delivery itself already passed E2E on 2026-12-22).
3. Claim the temporary Upstash Redis DB before 2026-12-25T09:58:23Z (`https://upstash.com/start-redis/console/e856ebbe-4b06-4a31-ba25-2bbad0fe1926`) or keep Supabase Postgres RPC failover; run a live Upstash outage/failover drill and multi-instance concurrency tests; optionally add Groq/USDA keys and smoke-test real responses.
4. Run browser E2E for offline outbox (queue while offline, retry on reconnect, add/delete collapse, pending banner), reminders permission flow, and accessibility checks.

### Phase 7: Legal Review & Payment Activation
1. Obtain professional legal review for DPDP Act 2023, Consumer Protection (E-Commerce) Rules, RBI e-mandate rules, GST, and health disclaimers; finalize refund/cancellation policy and grievance contact.
2. After explicit owner approval: configure Razorpay test keys, webhook secret, plan IDs, service role; run full sandbox lifecycle (`activated`, `charged`, `failed`, `cancelled`, `refunded`, `expired`) and replay/duplicate webhooks; then enable `PAYMENTS_ENABLED=true` and repeat in live mode with monitoring.

### Phase 8: Post-Launch Growth & Observability
1. Add structured error monitoring (e.g., Sentry) with PII scrubbing, uptime/cost alerts, and CI (audit/typecheck/lint/test/build).
2. Build authenticated admin dashboard UI backed by `GET /api/data?resource=admin-metrics`.
3. Add localized Indian food composition data (IFCT) breadth, barcode community contributions, and optional PWA/background reminder support.
4. Evaluate MFA, email-change flow, CAPTCHA/WAF, and deeper analytics export/reporting.

### Phase 9: Longer-Term Expansion (Not Implemented)
- Family/team plans, annual/monthly proration and upgrade flows, invoices/GST receipts, multi-language support, native/mobile wrappers, wearables integration.
