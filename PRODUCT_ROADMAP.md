# SaveYourLife — Product Roadmap & Implementation Status

**Last Updated:** 2026-12-19  
**Positioning:** Your Everyday Wellness Companion  
**Core Value Proposition:** One simple place to track what you eat, understand your nutrition, monitor your progress, and build healthier daily habits.

---

## 1. Current Implementation Classification

### A. Completed & Locally Tested (unit/mocked tests + typecheck/lint/build)
- **Nutrition engine** (`src/lib/nutrition.ts`): Mifflin-St Jeor BMR, PAL TDEE, goal adjustments with calorie floors, ISSN/AMDR protein, fat/carbs, IOM fiber, WHO sugar/sodium limits, EFSA hydration, BMI/healthy weight range. Covered by tests.
- **Product features built and bundled**: Dashboard with macro/water/steps/sleep/weight tracking, offline Indian/global food database, Open Food Facts search, barcode scanner (`@zxing/library`), on-device OCR label check (`tesseract.js`), product guidance cards, progress charts, JSON export, public marketing/legal pages.
- **Input validation & nutrition bounds** (`server/validation.ts`, `src/lib/storage.ts`): strict email, E.164 phone, password policy, prototype-pollution-safe storage sanitization, corrupt data recovery, scoped reset, UUID meal IDs. Covered by tests.
- **Server-managed authentication BFF** (`server/authHandlers.ts`): HttpOnly cookies, CSRF/origin checks, unverified-email block, registration anti-enumeration (incl. normalized provider errors), verification OTP/link flow, reset-password with global logout, lockouts/cooldowns, production `RATE_LIMIT_PEPPER` enforcement, trusted-proxy IP extraction. Covered by mocked route tests.
- **Server-side Free/Pro entitlements & gating** (`server/entitlements.ts`, `server/dataHandler.ts`, `server/coachHandler.ts`): Free = 5 AI chats/day, 14-day history, no saved foods/meal planner/CSV report; Pro = 50/day, 365-day history, 250 saved foods, meal planner, CSV report; active Pro requires unexpired `current_period_end`; owner-scoped data access, admin-only metrics. Covered by mocked route tests.
- **Data endpoint hardening**: UUID validation/idempotent meal upsert, saved-food 250 quota, analytics metadata allowlist, fail-closed account deletion with cascade, admin metrics using the entitlement evaluator. Covered by mocked route tests.
- **Billing backend logic** (`server/billingHandler.ts`): complete activation-config gate, checkout/cancel timeouts, Razorpay HMAC-SHA256 webhook verification, content-hash event ID fallback, atomic duplicate handling (409/23505), compensating rollback on failed subscription write, cancel works while sales are paused. Covered by mocked tests (live Razorpay sandbox not run).
- **AI/Food proxies**: server-owned keys, `DEMO_KEY` rejection, quota enforcement, graceful local/OFF fallback, consent-gated AI meal context. Covered by mocked tests.
- **Security headers/CSP** in `vercel.json` and `netlify.toml`; Vite bound to `127.0.0.1`; inline handler removed.
- **Dependencies**: `npm audit` 0 vulnerabilities after toolchain updates.
- **Legal/product docs**: `PRIVACY_POLICY.md`, `TERMS_OF_SERVICE.md`, `SECURITY_AUDIT.md`, `SECURITY_FIXES.md`, `DATABASE_SCHEMA.md`, `SUBSCRIPTION_ARCHITECTURE.md`, `AUTHENTICATION_SETUP.md`, `ENVIRONMENT_VARIABLES.md`, `DEPLOYMENT_CHECKLIST.md`, `PRODUCT_ROADMAP.md` aligned with implementation.

### B. Implemented — Not Live-Tested / Needs Browser or Integration QA
- **Offline sync outbox** (`src/lib/sync.ts`): per-user persistent queue, ordered retries, add/delete collapsing, `online` listener, pending banner/retry. Build/typecheck/lint pass; offline browser E2E still required.
- **Frontend reliability/accessibility fixes**: signed-in cache re-sync instead of data drop, delete-account error preservation, reminder permission gating/dedupe/disclosure, dialog roles/labels, public-route `popstate`. Build/lint pass; browser smoke pending.
- **Database migrations** (`supabase/migrations/20261112125146`, `20261217100000`, `20261219120000`, `20261219130000`): RLS policies, role-escalation trigger (INSERT+UPDATE), `ai_usage_logs` write restrictions/CHECKs, distributed lockout RPCs, saved-food length checks. Static review only — not executed on a live Postgres/Supabase instance.
- **Analytics persistence & admin metrics**: mocked tests pass; live SQL/RLS behavior pending.
- **Live email delivery** (verification/reset) and **password reset global logout**: mocked tests pass; requires configured Supabase project + SMTP.

### C. Requires External Configuration / Owner Approval
- **Supabase project**: `SUPABASE_URL`, `SUPABASE_ANON_KEY`, `SUPABASE_SERVICE_ROLE_KEY`; apply all four migrations; enable Confirm Email; set Site URL/Redirect URLs (`https://<domain>/**`, `http://localhost:5173/**`); configure custom SMTP.
- **Rate-limit infrastructure**: `RATE_LIMIT_PEPPER` (required in production) + Upstash Redis (`UPSTASH_REDIS_REST_URL/TOKEN`) or Postgres RPC via service role.
- **AI/Food proxies**: `GROQ_API_KEY`, `USDA_API_KEY` (optional; features degrade gracefully).
- **Razorpay billing (disabled until approval)**: `PAYMENTS_ENABLED=true`, `RAZORPAY_KEY_ID`, `RAZORPAY_KEY_SECRET`, `RAZORPAY_WEBHOOK_SECRET`, `RAZORPAY_MONTHLY_PLAN_ID`, `RAZORPAY_ANNUAL_PLAN_ID`, `SUPABASE_SERVICE_ROLE_KEY`, pricing env vars. Owner approval + Razorpay sandbox QA + legal/tax review required first.
- **Legal review**: India DPDP Act 2023 privacy/consent, Consumer Protection (E-Commerce) Rules, RBI recurring e-mandate rules, GST/tax, medical/FSSAI disclaimer boundaries.

### D. Not Implemented
- Live payment activation/fulfilment in production (intentionally disabled), invoices/receipts, GST tax handling, refund automation, plan upgrade/downgrade proration, pause/resume, dunning emails.
- SMS OTP / phone verification provider (UI labels Unavailable).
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
- Persistent rate limiting (Upstash Redis / PostgreSQL RPC / memory fallback) with production pepper requirement, trusted proxy IP handling, and distributed lockout RPCs.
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

### Phase 6: External Infrastructure & Live QA (Immediate Next)
1. Provision active Supabase project; apply all four migrations in order; verify RLS/trigger/RPC behavior with two real accounts, including role-escalation attempts and `ai_usage_logs` write denial.
2. Enable Confirm Email, set Site URL/Redirect URLs, configure custom SMTP; run live verification, login, reset, and lockout tests.
3. Connect Upstash Redis (or service-role Postgres RPCs), set `RATE_LIMIT_PEPPER`, and verify shared limits/lockouts across instances.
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
