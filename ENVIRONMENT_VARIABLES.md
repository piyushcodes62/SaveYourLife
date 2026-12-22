# SaveYourLife — Environment Variables Reference

**Last Updated:** 2026-12-21
Configure these variables in your Netlify dashboard (Site configuration → Environment variables) or in a local `.env.local` (never commit `.env`, `.env.local`, or real secrets; see `.env.example`).

> **Production status (Netlify, 2026-12-21):** `SUPABASE_URL`, `SUPABASE_ANON_KEY`, `SUPABASE_SERVICE_ROLE_KEY`, `RATE_LIMIT_PEPPER`, and `AUTH_AUTO_CONFIRM_SIGNUP=true` are configured for production (values stored only in Netlify, not in Git). Upstash, Groq, USDA, Razorpay, and custom SMTP are **not configured**; `PAYMENTS_ENABLED` remains disabled/unset. `AUTH_AUTO_CONFIRM_SIGNUP` is a temporary workaround while Supabase's built-in email sender is rate-limited.

> **Security note:** Never prefix server secrets with `VITE_` — any `VITE_*` variable is bundled into client JavaScript.

---

## 1. Supabase (Required for Live Auth & Persistence)

| Variable | Scope | Required? | Description |
| --- | --- | --- | --- |
| `SUPABASE_URL` | Server | Yes (live auth/data) | Active Supabase project URL (`https://<ref>.supabase.co`). **Configured in Netlify Production.** |
| `SUPABASE_ANON_KEY` | Server | Yes (live auth/data) | Supabase project public anon key used by `/api/auth` and RLS-scoped `/api/data` calls. **Configured in Netlify Production.** |
| `SUPABASE_SERVICE_ROLE_KEY` | Server-only (Secret) | Required for billing writes, account deletion, AI usage logging, analytics ingestion, admin metrics, and Postgres-backed rate-limit/lockout RPCs | Supabase service role key. Prefer using it only server-side. Without it, those features fail closed or degrade (never fake success). **Configured in Netlify Production.** |
| `AUTH_AUTO_CONFIRM_SIGNUP` | Server | Optional (currently **`true` in Netlify Production**) | When exactly `true`, `/api/auth?action=register` creates an already-confirmed account via the service-role Admin API (`email_confirm: true`) and signs in immediately without sending email; requires `SUPABASE_SERVICE_ROLE_KEY`. `status.features` reports `emailVerification: false`, `passwordReset: false`, `autoConfirmSignup: true`; forgot-password/resend-verification return `503 EMAIL_DELIVERY_UNAVAILABLE`. Remove after custom SMTP is configured to restore email verification and reset emails. |

---

## 2. Rate Limiting, Client IP & Auth Redirect Origin

| Variable | Scope | Required? | Description |
| --- | --- | --- | --- |
| `RATE_LIMIT_PEPPER` | Server-only (Secret) | **Required in production** (`NODE_ENV=production`) | Secret (32+ random bytes) used to hash email identifiers in rate-limit keys. `hashIdentifier()` throws in production if unset, and the request fails closed with `503 RATE_LIMIT_UNAVAILABLE`. Outside production a per-process random fallback is used. **Configured in Netlify Production.** |
| `UPSTASH_REDIS_REST_URL` | Server | Optional (not configured) | Upstash Redis REST URL (`https://...` in production). Highest-priority shared rate-limit backend. Partial/invalid Upstash configuration fails closed (`503 RATE_LIMIT_UNAVAILABLE`) instead of silently switching backends. |
| `UPSTASH_REDIS_REST_TOKEN` | Server-only (Secret) | Optional (not configured) | Upstash Redis REST bearer token. Must be set together with `UPSTASH_REDIS_REST_URL`. |
| `TRUSTED_PROXY_IP_HEADER` | Server | Optional | Explicit allowlist for a trusted reverse-proxy client-IP header. Allowed values: `x-forwarded-for`, `x-real-ip`, `x-nf-client-connection-ip`, `cf-connecting-ip`. Only set this when running behind a proxy you control. |
| `APP_ORIGIN` (or `PUBLIC_APP_URL`) | Server | Optional (recommended in production; not configured yet) | Canonical public origin used to build and allowlist auth email/reset redirect links (e.g. `https://saveyourlife-app.netlify.app`). When set, redirect targets must match this origin exactly or the link-building helper fails closed. If unset, the request's server-controlled host header is used. |

**Production rate-limit backend rules (`server/rateLimit.ts`):**
- Production requires a **persistent shared backend**: Upstash Redis REST (preferred) or Supabase Postgres RPC (`SUPABASE_URL` + `SUPABASE_SERVICE_ROLE_KEY`). Current production uses the Postgres RPC backend because Upstash is not configured.
- If no persistent backend is configured, the configuration is partial/invalid, or the configured backend errors/times out, the request **fails closed with HTTP 503 and `code: "RATE_LIMIT_UNAVAILABLE"`** (`Retry-After: 5`). Production never silently falls back to per-instance memory.
- In-memory limiting is used only outside production (local dev/tests).
- **Automatic proxy detection:** Netlify sets `NETLIFY=true` and supplies the client address in `x-nf-client-connection-ip`, which is trusted automatically. Without Netlify or `TRUSTED_PROXY_IP_HEADER`, forwarding headers are ignored, the socket `remoteAddress` is used (fallback `127.0.0.1`), and malformed IP values are rejected.
- Non-production Supabase/Upstash URLs must be valid URLs; production requires `https://` (except `localhost`/`127.0.0.1`/`[::1]` outside production).

**Auth redirect origin:** `buildSafeRedirectUrl()` (`server/validation.ts`) uses `APP_ORIGIN`/`PUBLIC_APP_URL` when configured and refuses any other origin; it ignores the client `Origin` header. Set this variable in Netlify if the site is served from multiple hostnames.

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

## 5. Not Configured / Unavailable (as of 2026-12-21)
- **Razorpay billing:** intentionally not configured; `PAYMENTS_ENABLED=false` and checkout returns `503 PAYMENTS_NOT_ACTIVATED`.
- **SMS provider (Twilio/MessageBird/Vonage):** not integrated; phone/SMS verification is not offered, no phone numbers are collected, and auth responses no longer include phone/SMS fields.
- **Custom SMTP:** not configured; Supabase's default email sender is active and rate-limited (`over_email_send_rate_limit` observed on public signup). Production sets `AUTH_AUTO_CONFIRM_SIGNUP=true` so registration creates confirmed accounts via the Admin API and signs in immediately; password-reset/resend endpoints return `503 EMAIL_DELIVERY_UNAVAILABLE`. Configure custom SMTP in the Supabase dashboard (Auth → SMTP Settings) for reliable production verification/reset emails, then remove `AUTH_AUTO_CONFIRM_SIGNUP`.
- **Groq / USDA:** optional API keys not configured; `/api/coach` and `/api/food` truthfully report `liveAiEnabled: false` / `usdaEnabled: false` and use local fallbacks.
- **Upstash Redis:** optional; not configured. Shared rate limiting/lockouts are active via Supabase Postgres RPCs. If a backend becomes unreachable, requests fail closed (`503 RATE_LIMIT_UNAVAILABLE`) rather than using unbounded memory limits.
- **Observability (Sentry, etc.):** no external APM/error-tracking service is configured. Server handlers emit minimal structured JSON events to Netlify Function logs (`server/log.ts`: `rate_limit_store_unavailable`, `rate_limit_unavailable`, `unhandled_api_error`) with no PII, request bodies, tokens, or raw provider text. External alerting, uptime checks, and log-based dashboards remain to be configured.

See `.env.example` for a copy-paste template with all server-side variables commented where optional.
