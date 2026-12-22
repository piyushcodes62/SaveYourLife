# SaveYourLife — Environment Variables Reference

**Last Updated:** 2026-12-22
Configure these variables in your Netlify dashboard (Site configuration → Environment variables) or in a local `.env.local` (never commit `.env`, `.env.local`, or real secrets; see `.env.example`).

> **Production status (Netlify, 2026-12-22):** `SUPABASE_URL`, `SUPABASE_ANON_KEY`, `SUPABASE_SERVICE_ROLE_KEY`, `RATE_LIMIT_PEPPER`, `AUTH_AUTO_CONFIRM_SIGNUP=true`, `UPSTASH_REDIS_REST_URL`, and `UPSTASH_REDIS_REST_TOKEN` are configured for production (values stored only in Netlify, not in Git). Upstash is a temporary Start Redis DB (`e856ebbe-4b06-4a31-ba25-2bbad0fe1926`) that expires **2026-12-25T09:58:23Z** unless claimed at `https://upstash.com/start-redis/console/e856ebbe-4b06-4a31-ba25-2bbad0fe1926`; Supabase Postgres RPC is configured as automatic failover. Password-reset emails now send for real via Supabase's built-in sender (`noreply@mail.app.supabase.io`, rate-limited; live-verified 2026-12-22); registration remains auto-confirm (`AUTH_AUTO_CONFIRM_SIGNUP=true`) so no verification email is sent. Groq, USDA, Razorpay, and custom SMTP are **not configured**; `PAYMENTS_ENABLED` remains disabled/unset.

> **Security note:** Never prefix server secrets with `VITE_` — any `VITE_*` variable is bundled into client JavaScript.

---

## 1. Supabase (Required for Live Auth & Persistence)

| Variable | Scope | Required? | Description |
| --- | --- | --- | --- |
| `SUPABASE_URL` | Server | Yes (live auth/data) | Active Supabase project URL (`https://<ref>.supabase.co`). **Configured in Netlify Production.** |
| `SUPABASE_ANON_KEY` | Server | Yes (live auth/data) | Supabase project public anon key used by `/api/auth` and RLS-scoped `/api/data` calls. **Configured in Netlify Production.** |
| `SUPABASE_SERVICE_ROLE_KEY` | Server-only (Secret) | Required for billing writes, account deletion, AI usage logging, analytics ingestion, admin metrics, and Postgres-backed rate-limit/lockout RPCs | Supabase service role key. Prefer using it only server-side. Without it, those features fail closed or degrade (never fake success). **Configured in Netlify Production.** |
| `AUTH_AUTO_CONFIRM_SIGNUP` | Server | Optional (currently **`true` in Netlify Production**) | When exactly `true`, `/api/auth?action=register` creates an already-confirmed account via the service-role Admin API (`email_confirm: true`) and signs in immediately without sending email; requires `SUPABASE_SERVICE_ROLE_KEY`. `status.features` reports `emailVerification: false`, `passwordReset: true`, `serverRateLimiting: true`, `autoConfirmSignup: true`, `emailDeliveryLimited: true`. `forgot-password` still sends via the provider's default sender (may be rate-limited → `503 EMAIL_DELIVERY_UNAVAILABLE`); `resend-verification` returns `503 EMAIL_DELIVERY_UNAVAILABLE`. Remove after custom SMTP is configured to restore email verification and reliable/branded delivery. |

---

## 2. Rate Limiting, Client IP & Auth Redirect Origin

| Variable | Scope | Required? | Description |
| --- | --- | --- | --- |
| `RATE_LIMIT_PEPPER` | Server-only (Secret) | **Required in production** (`NODE_ENV=production`) | Secret (32+ random bytes) used to hash email identifiers in rate-limit keys. `hashIdentifier()` throws in production if unset, and the request fails closed with `503 RATE_LIMIT_UNAVAILABLE`. Outside production a per-process random fallback is used. **Configured in Netlify Production.** |
| `UPSTASH_REDIS_REST_URL` | Server | Optional (currently **configured in Netlify Production** with a temporary DB) | Upstash Redis REST URL (`https://...` in production). Primary shared rate-limit backend when Upstash and Supabase are both configured; Supabase Postgres RPC is the automatic failover. The temporary Start Redis DB expires 2026-12-25T09:58:23Z unless claimed. Partial/invalid Upstash configuration fails closed (`503 RATE_LIMIT_UNAVAILABLE`) instead of silently switching backends. |
| `UPSTASH_REDIS_REST_TOKEN` | Server-only (Secret) | Optional (currently **configured in Netlify Production**) | Upstash Redis REST bearer token. Must be set together with `UPSTASH_REDIS_REST_URL`. |
| `TRUSTED_PROXY_IP_HEADER` | Server | Optional | Explicit allowlist for a trusted reverse-proxy client-IP header. Allowed values: `x-forwarded-for`, `x-real-ip`, `x-nf-client-connection-ip`, `cf-connecting-ip`. Only set this when running behind a proxy you control. |
| `APP_ORIGIN` (or `PUBLIC_APP_URL`) | Server | Optional (recommended in production; not configured yet) | Canonical public origin used to build and allowlist auth email/reset redirect links (e.g. `https://saveyourlife-app.netlify.app`). When set, redirect targets must match this origin exactly or the link-building helper fails closed. If unset, the request's server-controlled host header is used. |

**Production rate-limit backend rules (`server/rateLimit.ts`):**
- Production requires a **persistent shared backend**: Upstash Redis REST (primary) or Supabase Postgres RPC (`SUPABASE_URL` + `SUPABASE_SERVICE_ROLE_KEY`, automatic failover when both are configured). Current production uses Upstash Redis primary + Supabase Postgres RPC failover. The Upstash DB is a temporary Start Redis instance (`e856ebbe-4b06-4a31-ba25-2bbad0fe1926`) expiring **2026-12-25T09:58:23Z**; claim it at `https://upstash.com/start-redis/console/e856ebbe-4b06-4a31-ba25-2bbad0fe1926` to keep it. If it expires unclaimed, production continues on the Supabase RPC failover (no outage).
- **Failover (`FailoverRateLimitStore`):** on a primary Upstash `RateLimitUnavailableError` (timeout, non-2xx, malformed payload), the store logs `rate_limit_primary_failed_over`, skips Upstash for a ~60s per-process circuit breaker, and delegates to Supabase Postgres RPC. Secondary errors propagate; if **every** configured persistent backend fails, the request **fails closed with HTTP 503 and `code: "RATE_LIMIT_UNAVAILABLE"`** (`Retry-After: 5`). Production never silently falls back to per-instance memory. Failover logic is unit-tested; a live outage drill was not run.
- Partial/invalid Upstash configuration still returns an unavailable store rather than silently swapping backends.
- In-memory limiting is used only outside production (local dev/tests).
- **Client IP:** Netlify Functions v2 expose the verified client IP as `context.ip` (second handler argument); `netlify/functions/*.ts` pass it through `runWebHandler` to `extractClientIp`, where it takes precedence over forwarding headers. The legacy `NETLIFY=true` → `x-nf-client-connection-ip` path and an explicit `TRUSTED_PROXY_IP_HEADER` allowlist remain supported. Without any of these, forwarding headers are ignored, the socket `remoteAddress` is used (fallback `127.0.0.1`), and malformed IP values are rejected. Live-verified 2026-12-22: Upstash keys use the real client IP, not loopback.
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

## 5. Not Configured / Unavailable (as of 2026-12-22)
- **Razorpay billing:** intentionally not configured; `PAYMENTS_ENABLED=false` and checkout returns `503 PAYMENTS_NOT_ACTIVATED`.
- **SMS provider (Twilio/MessageBird/Vonage):** not integrated; phone/SMS verification is not offered, no phone numbers are collected, and auth responses no longer include phone/SMS fields.
- **Custom SMTP:** not configured. Supabase's built-in sender (`noreply@mail.app.supabase.io`) is active and rate-limited (`over_email_send_rate_limit` observed on signup). It **did deliver a real password-reset email live on 2026-12-22** (verified end-to-end through an external inbox, reset, new-password login, old-password rejection). Production still sets `AUTH_AUTO_CONFIRM_SIGNUP=true` so registration creates confirmed accounts via the Admin API and signs in immediately without a verification email; `forgot-password` sends through the built-in sender (provider rate limit → truthful `503 EMAIL_DELIVERY_UNAVAILABLE`; status reports `emailDeliveryLimited: true`), while `resend-verification` returns `503 EMAIL_DELIVERY_UNAVAILABLE`. Configure custom SMTP in the Supabase dashboard (Auth → SMTP Settings) for reliable/branded verification and reset email delivery, then remove `AUTH_AUTO_CONFIRM_SIGNUP`.
- **Groq / USDA:** optional API keys not configured; `/api/coach` and `/api/food` truthfully report `liveAiEnabled: false` / `usdaEnabled: false` and use local fallbacks.
- **Upstash Redis:** **configured in production (temporary DB, expires 2026-12-25T09:58:23Z)**. Rate limiting and lockouts are primarily served by Upstash (Lua `EVAL` scripts over REST `/pipeline`, live-verified per-IP keys and anonymous-coach 4th-request `429`), with automatic failover to Supabase Postgres RPC. Claim the DB at `https://upstash.com/start-redis/console/e856ebbe-4b06-4a31-ba25-2bbad0fe1926` before expiry to keep Upstash; otherwise Supabase RPC remains active. If both fail, requests fail closed (`503 RATE_LIMIT_UNAVAILABLE`).
- **Observability (Sentry, etc.):** no external APM/error-tracking service is configured. Server handlers emit minimal structured JSON events to Netlify Function logs (`server/log.ts`: `rate_limit_store_unavailable`, `rate_limit_primary_failed_over`, `rate_limit_unavailable`, `unhandled_api_error`) with no PII, request bodies, tokens, or raw provider text. External alerting, uptime checks, and log-based dashboards remain to be configured.

See `.env.example` for a copy-paste template with all server-side variables commented where optional.
