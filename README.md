# SaveYourLife

**Precision Nutrition, Barcode & Label Scanner, and AI Wellness Coach** — now with a Supabase Auth + PostgreSQL BFF, server-enforced Free/Pro entitlements, and privacy-safe analytics.

> **Project status:** Deployed to Netlify at https://saveyourlife-app.netlify.app. The redesigned app (purple/black/red cosmic theme, interactive 3D galaxy landing, ₹29/month & ₹199/year Pro pricing) runs in local-first/demo mode. Security, entitlement, billing-gating, offline-sync, and accessibility work is implemented and covered by local tests/build, but external integrations (live Supabase/PostgreSQL RLS, email delivery, Razorpay, Groq, USDA) have **not** been live-tested, live auth/account endpoints return `503 AUTH_NOT_CONFIGURED`, and payments remain disabled until owner approval and credentials are configured.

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
  - Supabase Auth behind `/api/auth` with HttpOnly cookies, email verification enforcement, password reset with global session invalidation, server-side rate limits/lockouts, anti-enumeration, and **Demo Mode** (local sandbox, no server sync).
- **Pro Features (Server-Enforced)** (`server/entitlements.ts`, `server/dataHandler.ts`, `server/billingHandler.ts`)
  - Free: 14-day history, 5 AI chats/day. Pro: 365-day history, 50 AI chats/day, 250 saved foods, allergen-aware meal planner, CSV analytics report.
  - Razorpay checkout/webhook/cancel logic is implemented and hardened but **disabled by default** (`PAYMENTS_ENABLED=false`).
- **Offline-First Sync** (`src/lib/sync.ts`, `src/lib/storage.ts`)
  - Local cache in `localStorage` with validation/prototype-pollution guards; signed-in writes queue in a per-user persistent outbox (`syl_sync_outbox_v1_<userId>`), retry on reconnect, and show a pending-sync banner with manual Retry.
- **Privacy, Export & Deletion**
  - Settings: JSON export, re-sync local cache (signed-in) / reset demo data, permanent account deletion with fail-closed server confirmation; public marketing/legal pages and consent-controlled analytics.

---

## Tech Stack

- **Frontend:** React 18, TypeScript 5.6, Vite 7, Tailwind CSS 3, Framer Motion, Lucide React
- **Scanning & OCR:** `@zxing/library`, `tesseract.js`
- **Backend/BFF:** Netlify Functions (`netlify/functions/*.ts`, shared `server/*.ts`), Supabase Auth + PostgreSQL (RLS), `@supabase/supabase-js` (server-side), optional Upstash Redis or Postgres RPC rate limiting, optional Groq/USDA proxies, Razorpay-ready billing logic.
- **Tests:** Node built-in test runner (`node --test tests/*.test.ts`).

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
│   ├── components/           # CoachCard, ExerciseSuggestion, HealthyKeyPoints,
│   │                         # ProductInstructionCards, PricingModal, PrivacyModal
│   ├── lib/                  # auth.tsx, authContext.ts, AuthProvider.tsx, sync.ts, storage.ts,
│   │                         # nutrition.ts, food.ts, foodDb.ts, coach.ts, labelParser.ts,
│   │                         # productGuidance.ts, types.ts
│   └── pages/                # Dashboard, Scanner, LabelCheck, Progress, Onboarding, Login, PublicPages
├── supabase/
│   ├── config.toml           # Edge Function verify_jwt = true
│   ├── functions/coach/      # Optional Supabase Edge Function
│   └── migrations/           # 4 migrations (initial, align, SaaS schema, security hardening)
├── tests/security.test.ts    # 19 unit/mocked route tests
├── netlify.toml              # Functions, redirects + CSP/security headers
├── vite.config.ts            # Binds 127.0.0.1:5173; mounts API middleware in dev
└── .env.example
```

---

## Getting Started Locally

**Prerequisites:** Node.js 18+ and npm. (In Windows PowerShell, use `npm.cmd` if script execution is restricted.)

```bash
npm install
npm run dev
```

Open `http://127.0.0.1:5173`. With no Supabase environment configured, account endpoints return `503 AUTH_NOT_CONFIGURED` — use **Try Demo Profile** for full local exploration.

### Available Scripts

| Command | Description |
| --- | --- |
| `npm run dev` | Start Vite dev server (`127.0.0.1:5173`) with local `/api/*` middleware |
| `npm run build` | Type-check/build production bundle into `dist/` |
| `npm run preview` | Preview `dist/` locally |
| `npm run typecheck` | `tsc --noEmit` for app and node configs |
| `npm run lint` | ESLint across the project |
| `npm test` | Run `tests/security.test.ts` (Node test runner) |

---

## Configuration & Documentation

- **`ENVIRONMENT_VARIABLES.md` / `.env.example`** — Supabase, `RATE_LIMIT_PEPPER` (production-required), Upstash, optional Groq/USDA, Razorpay/pricing vars.
- **`AUTHENTICATION_SETUP.md`** — Supabase Auth setup, email templates, SMTP, auth BFF actions, lockouts, anti-enumeration.
- **`DATABASE_SCHEMA.md`** — all four migrations, tables, RLS policies, role-escalation trigger, lockout RPCs, cascades.
- **`SUBSCRIPTION_ARCHITECTURE.md`** — Free/Pro limits, entitlement rules, payment activation gate, webhook idempotency, cancellation.
- **`DEPLOYMENT_CHECKLIST.md`** — Netlify function routes, env vars, migrations, smoke/security QA.
- **`SECURITY_AUDIT.md` / `SECURITY_FIXES.md`** — findings, fixes, verification evidence, residual risks.
- **`PRIVACY_POLICY.md` / `TERMS_OF_SERVICE.md`** — engineering drafts pending legal review.
- **`PRODUCT_ROADMAP.md`** — implementation classification and recommended next phases.

---

## Deployment (Netlify)

Live production: https://saveyourlife-app.netlify.app

`netlify.toml` configures the static Vite output (`npm run build` → `dist`) plus Netlify Functions for `/api/auth`, `/api/coach`, `/api/food`, `/api/data`, and `/api/billing`, with CSP, HSTS, X-Frame-Options, nosniff, Referrer-Policy, and Permissions-Policy headers. Deploy via Netlify's Git integration or `npx netlify-cli deploy --prod`. Configure production environment variables and complete the Supabase migrations (see `DEPLOYMENT_CHECKLIST.md`) before enabling live auth or payments. Live camera features require HTTPS (or localhost).

---

## Disclaimer

Calorie, macro, and burned-energy calculations use standard published equations for general wellness guidance and are not medical advice. OCR and food database results may be inaccurate; always verify packaging labels directly.
