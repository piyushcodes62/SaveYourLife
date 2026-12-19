# SaveYourLife — Environment Variables Reference

**Last Updated:** 2026-12-19
Configure these variables in your hosting provider dashboard (Vercel / Netlify) or in a local `.env.local` (never commit `.env`, `.env.local`, or real secrets; see `.env.example`).

> **Security note:** Never prefix server secrets with `VITE_` — any `VITE_*` variable is bundled into client JavaScript.

---

## 1. Supabase (Required for Live Auth & Persistence)

| Variable | Scope | Required? | Description |
| --- | --- | --- | --- |
| `SUPABASE_URL` | Server | Yes (live auth/data) | Active Supabase project URL (`https://<ref>.supabase.co`). |
| `SUPABASE_ANON_KEY` | Server | Yes (live auth/data) | Supabase project public anon key used by `/api/auth` and RLS-scoped `/api/data` calls. |
| `SUPABASE_SERVICE_ROLE_KEY` | Server-only (Secret) | Required for billing writes, account deletion, AI usage logging, analytics ingestion, admin metrics, and Postgres-backed rate-limit/lockout RPCs | Supabase service role key. Prefer using it only server-side. Without it, those features fail closed or degrade (never fake success). |

---

## 2. Rate Limiting & Client IP

| Variable | Scope | Required? | Description |
| --- | --- | --- | --- |
| `RATE_LIMIT_PEPPER` | Server-only (Secret) | **Required in production** (`NODE_ENV=production`) | Secret (32+ random bytes) used to hash email identifiers in rate-limit keys. `hashIdentifier()` throws in production if unset; outside production a per-process random fallback is used. |
| `UPSTASH_REDIS_REST_URL` | Server | Recommended (production) | Upstash Redis REST URL; highest-priority shared rate-limit backend (takes precedence over Postgres RPC). |
| `UPSTASH_REDIS_REST_TOKEN` | Server-only (Secret) | Recommended (production) | Upstash Redis REST bearer token. |
| `TRUSTED_PROXY_IP_HEADER` | Server | Optional | Explicit allowlist for a trusted reverse-proxy client-IP header. Allowed values: `x-forwarded-for`, `x-real-ip`, `x-nf-client-connection-ip`, `x-vercel-forwarded-for`, `cf-connecting-ip`. Only set this when running behind a proxy you control. |

**Automatic proxy detection:** without `TRUSTED_PROXY_IP_HEADER`, forwarding headers are trusted only on the matching platform:
- Netlify (`NETLIFY=true`) → `x-nf-client-connection-ip`
- Vercel (`VERCEL=1` or `VERCEL_ENV` set) → `x-real-ip` (fallback first hop of `x-forwarded-for`)
- Otherwise the socket `remoteAddress` is used (fallback `127.0.0.1`); spoofed/malformed values are ignored.

---

## 3. Freemium Pricing & Razorpay Billing (Disabled by Default)

| Variable | Scope | Default | Description |
| --- | --- | --- | --- |
| `PRO_MONTHLY_PRICE_INR` | Server | `29` | Configurable Pro monthly price in INR. |
| `PRO_ANNUAL_PRICE_INR` | Server | `199` | Configurable Pro annual price in INR. |
| `PAYMENTS_ENABLED` | Server | `false` | Must be exactly `'true'` to enable checkout. Leave `false` until owner approval and sandbox QA. |
| `RAZORPAY_KEY_ID` | Server | — | Razorpay API Key ID. |
| `RAZORPAY_KEY_SECRET` | Server-only (Secret) | — | Razorpay API Key Secret. |
| `RAZORPAY_WEBHOOK_SECRET` | Server-only (Secret) | — | HMAC-SHA256 secret used to verify `X-Razorpay-Signature` on webhooks. |
| `RAZORPAY_MONTHLY_PLAN_ID` | Server | — | Razorpay Plan ID for monthly recurring billing. |
| `RAZORPAY_ANNUAL_PLAN_ID` | Server | — | Razorpay Plan ID for annual recurring billing. |

**Checkout activation prerequisites (all required):** `PAYMENTS_ENABLED=true`, `RAZORPAY_KEY_ID`, `RAZORPAY_KEY_SECRET`, `RAZORPAY_WEBHOOK_SECRET`, at least one plan ID, and `SUPABASE_SERVICE_ROLE_KEY`. Cancellation requires only the Razorpay key ID/secret + service role key (works while sales are paused). See `SUBSCRIPTION_ARCHITECTURE.md`.

---

## 4. Optional Third-Party Feature Proxies

| Variable | Scope | Description |
| --- | --- | --- |
| `GROQ_API_KEY` | Server-only (Secret) | Enables live Groq LLM replies via `/api/coach`; falls back to the Smart Local Coach when unset. |
| `USDA_API_KEY` | Server-only (Secret) | Enables USDA FoodData Central proxy via `/api/food`; gracefully disabled when unset; `DEMO_KEY` is rejected. |
| `ALLOWED_ORIGIN` | Supabase Edge Function (`supabase/functions/coach`) | Allowed frontend origin for the optional Edge Function's CORS response. |

---

## 5. Not Configured / Unavailable
- **SMS provider (Twilio/MessageBird/Vonage):** none configured; phone verification is intentionally unavailable (`phoneVerified: false`).
- **Custom SMTP:** configure in Supabase dashboard (Auth → SMTP Settings) for reliable production verification/reset emails.
- **Observability (Sentry, etc.):** not implemented yet.

See `.env.example` for a copy-paste template with all server-side variables commented where optional.
