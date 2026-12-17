# SaveYourLife — Authentication Setup Guide

SaveYourLife uses **Supabase Auth** behind a thin server-side BFF (`/api/auth` on Vercel and Netlify) for real email verification, password hashing, session management, and password reset, paired with **server-side rate limiting** (`server/rateLimit.ts`).

---

## 1. Why Supabase Auth + Thin `/api/auth` BFF?
- `@supabase/supabase-js` and `supabase/migrations/` are already part of the repository.
- Supabase GoTrue handles slow password hashing (bcrypt/Argon2), single-use verification tokens, and time-limited password recovery emails on the server.
- Wrapping GoTrue behind `/api/auth` lets SaveYourLife:
  1. Store JWT access & refresh tokens in **`HttpOnly; SameSite=Lax`** cookies instead of `localStorage`.
  2. Enforce **server-side IP + hashed-email rate limiting, 60s email cooldowns, and temporary lockouts (HTTP 429)** before hitting Supabase.
  3. Block unverified email accounts from signing in and prevent email enumeration.

---

## 2. Required Supabase Configuration (Manual Steps)

1. **Create a free Supabase project** at https://supabase.com/dashboard (the stale `.env` hostname from the original prototype no longer resolves in DNS).
2. **Enable Email Authentication & Verification**:
   - Go to **Authentication → Providers → Email**.
   - Ensure **Enable Email provider** is ON.
   - Ensure **Confirm email** is **ON** (required so unverified users cannot sign in).
   - Set **Minimum password length** to `8`.
3. **Configure Site URL & Redirect URLs**:
   - Go to **Authentication → URL Configuration**.
   - Set **Site URL** to your production URL (e.g. `https://your-app.vercel.app` or `https://your-app.netlify.app`).
   - Add **Redirect URLs**:
     - `http://localhost:5173/**`
     - `https://your-app.vercel.app/**`
     - `https://your-app.netlify.app/**`
4. **Email Templates (Verification & Reset Password)**:
   - Under **Authentication → Email Templates**:
     - **Confirm signup**: Default `{{ .ConfirmationURL }}` works directly, or include `{{ .Token }}` if you also want users to enter the 6-digit OTP code on the verification screen, or use `{{ .SiteURL }}/?auth=verify&token_hash={{ .TokenHash }}&type=signup`.
     - **Reset password**: Default `{{ .ConfirmationURL }}` works directly (`redirect_to` sends `?auth=reset` + token), or use `{{ .SiteURL }}/?auth=reset&token_hash={{ .TokenHash }}&type=recovery` (and optionally `{{ .Token }}` for 6-digit recovery OTP).
5. **Configure Custom SMTP (Recommended for Production)**:
   - Supabase's built-in email sender has a strict low hourly limit for testing only.
   - For reliable email delivery, go to **Project Settings → Authentication → SMTP Settings** and connect a free-tier SMTP provider (such as **Resend**, **Brevo**, or **Postmark**).
6. **Optional: Apply Database Migrations**:
   - Run the SQL files in `supabase/migrations/` in the Supabase SQL Editor if you also wish to enable Postgres tables with Row-Level Security.

---

## 3. Phone / SMS Verification Status
- Phone inputs validate **E.164 format with country code** (e.g., `+919876543210`).
- **SMS OTP verification is intentionally disabled** and labelled as **Unavailable** in the UI because no paid SMS provider (Twilio, MessageBird, Vonage) is connected.
- To enable SMS verification later, configure a phone OTP provider in Supabase **Authentication → Providers → Phone** and add a server-side SMS verification endpoint.

---

## 4. Rate Limiting Configuration (`server/rateLimit.ts`)

| Action | IP Limit | Account/Email Limit | Cooldown / Lockout |
| --- | --- | --- | --- |
| `register` | 6 / 15 min | 3 / 15 min | 60s cooldown per email |
| `login` | 20 / 15 min | — | 5 failed attempts → 15 min lockout |
| `verify-email` | 15 / 15 min | — | 5 failed attempts → 15 min lockout |
| `resend-verification` | 6 / 15 min | 3 / 15 min | 60s cooldown per email |
| `forgot-password` | 6 / 15 min | 3 / 15 min | 60s cooldown per email |
| `reset-password` | 10 / 15 min | — | 5 failed attempts → 15 min lockout |
| `coach` (`/api/coach`) | 20 / 10 min | — | HTTP 429 on exceed |
| `food` (`/api/food`) | 40 / 5 min | — | HTTP 429 on exceed |

### Persistent Rate Limiting Across Serverless Cold Starts
By default, `server/rateLimit.ts` uses a process-memory sliding window when no Redis backend is set (sufficient for local dev and warm instances). For globally consistent rate limiting across Vercel/Netlify serverless instances:
1. Create a free Redis database on **Upstash** (https://upstash.com/).
2. Set `UPSTASH_REDIS_REST_URL`, `UPSTASH_REDIS_REST_TOKEN`, and a random `RATE_LIMIT_PEPPER` in your hosting environment variables.

---

## 5. Environment Variables Reference (No Secrets Committed)

| Variable | Required? | Scope | Purpose |
| --- | --- | --- | --- |
| `SUPABASE_URL` | Required for live auth | Server | Supabase project URL (`https://<ref>.supabase.co`) |
| `SUPABASE_ANON_KEY` | Required for live auth | Server | Supabase anon key used by `/api/auth` |
| `UPSTASH_REDIS_REST_URL` | Recommended (prod) | Server | Distributed rate-limit store URL |
| `UPSTASH_REDIS_REST_TOKEN` | Recommended (prod) | Server | Distributed rate-limit bearer token |
| `RATE_LIMIT_PEPPER` | Recommended (prod) | Server | Secret pepper for hashing email keys in rate limits |
| `GROQ_API_KEY` | Optional | Server | Enables live Groq AI Coach via `/api/coach` |
| `USDA_API_KEY` | Optional | Server | Enables USDA FoodData Central via `/api/food` |
