# SaveYourLife

**Build Healthier Habits. Understand Your Nutrition.**

SaveYourLife is an everyday nutrition, barcode & label scanning, and AI wellness companion — now with a cosmic purple/black/red dark theme, an interactive 3D galaxy landing page, transparent Free/Pro pricing, and a Supabase-backed server BFF.

**Live app (Netlify):** https://saveyourlife-app.netlify.app

> **Project status (2026-12-22):** Live on Netlify with the cosmic redesign, interactive galaxy landing, and ₹29/month & ₹199/year Pro pricing. Supabase Auth and PostgreSQL (project `saveyourlife-app`) are provisioned with all four migrations applied and production environment variables configured; **77 live checks passed** covering verification via `token_hash` and 6-digit OTP, password reset with global session invalidation, lockouts/cooldowns, RLS tenant isolation, server-enforced Free entitlements, analytics, and cascading account deletion. **Email & auth (final):** password-reset emails are now delivered for real through Supabase's built-in sender (`noreply@mail.app.supabase.io`) and were live-verified end-to-end on 2026-12-22 (app `forgot-password` → external inbox → recovery link → app `reset-password` → new-password login; old password rejected; test user deleted). The default sender is rate-limited/unbranded; provider rate limits return truthful `503 EMAIL_DELIVERY_UNAVAILABLE`. Production still sets `AUTH_AUTO_CONFIRM_SIGNUP=true` (custom SMTP absent): registration creates an already-confirmed account through the service-role Admin API and signs in immediately without sending a verification email (email ownership is not verified; `resend-verification` returns `503`). Custom SMTP is required for verification emails and reliable/branded delivery. **Rate limiting (final):** Upstash Redis is primary in production (temporary Start Redis DB expiring **2026-12-25T09:58:23Z** unless claimed at `https://upstash.com/start-redis/console/e856ebbe-4b06-4a31-ba25-2bbad0fe1926`) with automatic Supabase Postgres RPC failover (`FailoverRateLimitStore`; both failing → `503 RATE_LIMIT_UNAVAILABLE`); Netlify Functions v2 `context.ip` provides per-client IPs. **Payments remain intentionally disabled** (`PAYMENTS_ENABLED=false`; Razorpay not configured) — checkout truthfully returns `503 PAYMENTS_NOT_ACTIVATED` and never unlocks Pro. **Not configured:** custom SMTP, Groq, and USDA; Coach and USDA degrade truthfully to local mode.

---

## Highlights

- **Cosmic dark UI** — dark-only semantic palette (black-violet canvas, purple primary, crimson danger accents), Inter body text, Manrope headings, Lucide icons, and `prefers-reduced-motion` support.
- **Interactive 3D galaxy landing** — dependency-free Canvas 2D spiral galaxy with pointer tilt/parallax, click bursts, and scroll-driven falling stars in either direction. Respects reduced motion with a static frame.
- **Clear Free/Pro pricing** — ₹29/month or ₹199/year proposed launch pricing (annual ≈ ₹17/month, ~43% savings), shown consistently across the landing page, pricing page, pricing modal, backend config, and docs.
- **Privacy-first nutrition tooling** — barcode scanning (`@zxing/library`) and on-device label OCR (`tesseract.js`) run locally; OCR images never leave the device.
- **Truthful integration states** — Supabase Auth/PostgreSQL RLS is live; unconfigured Razorpay, custom SMTP, Groq, or USDA features fail closed or degrade gracefully. Email is the only verification/recovery channel; phone/SMS collection and the former local demo sandbox have been removed. While `AUTH_AUTO_CONFIRM_SIGNUP=true` (no custom SMTP), signup auto-confirms via the Admin API instead of pretending a verification email was sent (password reset works via the rate-limited default sender; `status.features` reports `emailDeliveryLimited: true`).

---

## Key Features

- **Daily Nutrition Dashboard** (`src/lib/nutrition.ts`, `src/pages/Dashboard.tsx`)
  - Mifflin-St Jeor BMR, PAL TDEE, goal adjustments with calorie floors, ISSN/AMDR protein, fat/carbs, IOM fiber, WHO sugar/sodium limits, EFSA hydration, BMI/healthy weight range.
  - Tracks calories, macros, fiber/sugar/sodium, steps, hydration, sleep, workouts, and weigh-ins.
- **Food Search, Barcode Scanner & OCR Label Check** (`src/pages/Scanner.tsx`, `src/pages/LabelCheck.tsx`)
  - Concurrent search across a curated Local Verified database (Indian/global/high-protein/whole foods), Open Food Facts, and optional server-proxied USDA FoodData Central.
  - Webcam/image barcode decoding (`@zxing/library`), on-device label OCR (`tesseract.js`); OCR images never leave the device.
- **Context-Aware AI Coach** (`src/components/CoachCard.tsx`, `src/lib/coach.ts`, `server/coachHandler.ts`)
  - Server-side Groq proxy when `GROQ_API_KEY` is configured, with consent-gated meal context; otherwise runs as the local Smart Coach.
  - Server-enforced daily quotas: 5/day Free, 50/day Pro.
- **Auth & Accounts** (`server/authHandlers.ts`, `src/pages/Login.tsx`, `src/lib/AuthProvider.tsx`)
  - Supabase Auth behind `/api/auth` with HttpOnly cookies, server-side rate limits/lockouts, and anti-enumeration. With `AUTH_AUTO_CONFIRM_SIGNUP=true` (current production because no custom SMTP), registration creates a confirmed account via the service-role Admin API and signs in immediately; `forgot-password` sends a real recovery email via the provider's default sender (`emailDeliveryLimited: true`), while `resend-verification` truthfully returns `503 EMAIL_DELIVERY_UNAVAILABLE`. With the flag off (after custom SMTP is configured), signup enforces email verification via link or 6-digit OTP and password reset invalidates all sessions. Email is the only verification and recovery channel (no phone/SMS).
- **Pro Features (Server-Enforced)** (`server/entitlements.ts`, `server/dataHandler.ts`, `server/billingHandler.ts`)
  - Free: 14-day history, 5 AI chats/day. Pro: 365-day history, 50 AI chats/day, 250 saved foods, allergen-aware meal planner, CSV analytics report.
  - Razorpay checkout/webhook/cancel logic is implemented and hardened but **disabled by default** (`PAYMENTS_ENABLED=false`).
- **Offline-First Sync** (`src/lib/sync.ts`, `src/lib/storage.ts`)
  - Local cache in `localStorage` with validation/prototype-pollution guards; signed-in writes queue in a per-user persistent outbox (`syl_sync_outbox_v1_<userId>`), retry on reconnect, and show a pending-sync banner with manual Retry.
- **Privacy, Export & Deletion**
  - Settings: JSON export, re-sync local cache, permanent account deletion with fail-closed server confirmation; public marketing/legal pages and consent-controlled analytics.
- **Accessible & Responsive**
  - Keyboard-accessible dialogs/menus, visible focus states, reduced-motion fallbacks, and responsive layouts across mobile and desktop breakpoints.

---

## Pricing (Proposed Launch)

| Plan | Price | Highlights |
| --- | --- | --- |
| **Free** | ₹0 forever | Daily nutrition & macro dashboard, food search/barcode/label OCR, water/weight/sleep/steps tracking, 14-day progress history, 5 AI coach chats/day. |
| **Pro** | **₹29/month** or **₹199/year** | Everything in Free plus 365-day history, 50 AI chats/day, 250 saved foods, personalized diet & allergen-aware meal planner, and weekly/monthly CSV analytics exports. |

Annual billing works out to about **₹17/month (~43% less than 12 monthly payments)**. Checkout is intentionally disabled until payment integration approval: the UI displays “Upgrade to Pro · Pending approval”.

---

## Tech Stack

- **Frontend:** React 18, TypeScript 5.6, Vite 7, Tailwind CSS 3, Framer Motion, Lucide React
- **Scanning & OCR:** `@zxing/library`, `tesseract.js`
- **Backend/BFF:** Netlify Functions (`netlify/functions/*.ts`, shared `server/*.ts`, including Netlify Functions v2 `context.ip` for per-client rate limiting), live Supabase Auth + PostgreSQL (RLS), `@supabase/supabase-js` (server-side), shared rate limiting via Upstash Redis primary with automatic Supabase Postgres RPC failover (fail-closed `503` if both fail), optional Groq/USDA proxies, Razorpay-ready billing logic (disabled by default).
- **Tests:** Node built-in test runner (`node --test tests/*.test.ts`)

---

## Project Structure

```text
project/
├── netlify/functions/        # Netlify Function entry points (auth, coach, food, data, billing)
├── server/                   # Shared BFF logic: authHandlers, coachHandler, foodHandler,
│                             # dataHandler, billingHandler, entitlements, rateLimit,
│                             # http, validation, supabaseServer, adapters
├── src/
│   ├── App.tsx               # Shell, routing/popstate, settings, sync banner, reminders
│   ├── components/           # GalaxyBackdrop, PricingModal, CoachCard, ui primitives, etc.
│   ├── lib/                  # auth.tsx, authContext.ts, AuthProvider.tsx, sync.ts, storage.ts,
│   │                         # nutrition.ts, food.ts, foodDb.ts, coach.ts, labelParser.ts,
│   │                         # productGuidance.ts, types.ts
│   └── pages/                # Dashboard, Scanner, LabelCheck, Progress, Onboarding, Login, PublicPages
├── supabase/
│   ├── config.toml           # Edge Function verify_jwt = true
│   ├── functions/coach/      # Optional Supabase Edge Function
│   └── migrations/           # 4 migrations (initial, align, SaaS schema, security hardening)
├── tests/security.test.ts    # 22 unit/mocked route tests
├── netlify.toml              # Functions, redirects + CSP/security headers
├── vite.config.ts            # Binds 127.0.0.1:5173; mounts API middleware in dev
└── .env.example
```

---

## Getting Started Locally

**Prerequisites:** Node.js 22+ and npm. (In Windows PowerShell, use `npm.cmd` if script execution is restricted.)

```bash
npm install
npm run dev
```

Open `http://127.0.0.1:5173`. With no Supabase environment configured, account endpoints return `503 AUTH_NOT_CONFIGURED`; configure `SUPABASE_URL` and `SUPABASE_ANON_KEY` (see `AUTHENTICATION_SETUP.md`) to register, optionally `AUTH_AUTO_CONFIRM_SIGNUP=true` + `SUPABASE_SERVICE_ROLE_KEY` to create confirmed accounts without email, and use the dashboard, food search, scanner, label check, progress, and pricing flows.

### Available Scripts

| Command | Description |
| --- | --- |
| `npm run dev` | Start Vite dev server (`127.0.0.1:5173`) with local `/api/*` middleware |
| `npm run build` | Build production bundle into `dist/` |
| `npm run preview` | Preview `dist/` locally |
| `npm run typecheck` | `tsc --noEmit` for app and node configs |
| `npm run lint` | ESLint across the project |
| `npm test` | Run `node --test tests/*.test.ts` (server security, platform, handler, and client-logic tests) |

---

## Deployment (Netlify)

**Live production:** https://saveyourlife-app.netlify.app

`netlify.toml` configures:

- Build command `npm run build`, publish directory `dist`, and functions directory `netlify/functions` (esbuild bundler).
- API redirects for `/api/auth`, `/api/auth/*`, `/api/coach`, `/api/food`, `/api/food/*`, `/api/data`, `/api/billing`, `/api/billing/*` to the matching Netlify Function, plus SPA fallback `/* → /index.html`.
- Security headers: `Content-Security-Policy`, `X-Frame-Options: DENY`, `X-Content-Type-Options: nosniff`, `Referrer-Policy`, `Permissions-Policy`, and `Strict-Transport-Security`.

Deploy through Netlify's Git integration or Netlify CLI (`npx netlify-cli deploy --prod`). The production Supabase project is provisioned, migrations are applied, and Netlify environment variables are configured (including `AUTH_AUTO_CONFIRM_SIGNUP=true`, `UPSTASH_REDIS_REST_URL`, and `UPSTASH_REDIS_REST_TOKEN`). Remaining external setup: claim the temporary Upstash DB at `https://upstash.com/start-redis/console/e856ebbe-4b06-4a31-ba25-2bbad0fe1926` before **2026-12-25T09:58:23Z** (otherwise production continues on Supabase RPC failover), configure a custom SMTP provider for verification emails and reliable/branded delivery (then remove `AUTH_AUTO_CONFIRM_SIGNUP`), optionally add `GROQ_API_KEY`/`USDA_API_KEY`, and Razorpay (intentionally deferred; leave `PAYMENTS_ENABLED=false`). Live camera/scanning features require HTTPS (or localhost). See `DEPLOYMENT_CHECKLIST.md` for the verified checklist and remaining items.

---

## Configuration & Documentation

- **`ENVIRONMENT_VARIABLES.md` / `.env.example`** — Supabase, `RATE_LIMIT_PEPPER` (production-required), Upstash, fail-closed rate-limit rules, `APP_ORIGIN`, optional Groq/USDA, Razorpay/pricing vars.
- **`AUTHENTICATION_SETUP.md`** — Supabase Auth setup, email templates, SMTP, auth BFF actions, lockouts, anti-enumeration.
- **`DATABASE_SCHEMA.md`** — all four migrations, tables, RLS policies, role-escalation trigger, lockout RPCs, cascades.
- **`SUBSCRIPTION_ARCHITECTURE.md`** — Free/Pro limits, entitlement rules, payment activation gate, webhook idempotency, cancellation.
- **`DEPLOYMENT_CHECKLIST.md`** — Netlify function routes, env vars, migrations, smoke/security QA.
- **`SECURITY_AUDIT.md` / `SECURITY_FIXES.md`** — findings, fixes, verification evidence, residual risks.
- **`PRIVACY_POLICY.md` / `TERMS_OF_SERVICE.md`** — engineering drafts pending legal review.
- **`PRODUCT_ROADMAP.md`** — implementation classification and recommended next phases.

---

## Disclaimer

Calorie, macro, and burned-energy calculations use standard published equations for general wellness guidance and are not medical advice. OCR and food database results may be inaccurate; always verify packaging labels directly.
