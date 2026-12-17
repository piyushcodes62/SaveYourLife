# SaveYourLife — Security Fixes Summary

This document summarizes every security and functional fix implemented after the baseline audit (`1d006a2`).

## 1. Real Server-Managed Authentication & Session Hardening
- **Removed client-side fake authentication (`src/lib/storage.ts`, `src/lib/auth.tsx`)**:
  - Eliminated `syl_users_v2`, `syl_session_v2`, `syl_otps_v2`, client-side SHA-256 + FNV-1a password hashing, and local user/OTP storage.
  - Added automatic cleanup (`purgeLegacyUnsafeStorage()`) to purge legacy unsafe `localStorage` keys if present from older builds.
- **Added server-side Auth BFF (`server/authHandlers.ts`, `api/auth.ts`, `netlify/functions/auth.ts`, `vite.config.ts`)**:
  - Integrates with **Supabase Auth** (`@supabase/supabase-js` / GoTrue REST) for server-side password hashing, token validation, and session lifecycle.
  - Sets **`HttpOnly; SameSite=Lax; Path=/`** cookies (`syl_at`, `syl_rt`, with `Secure` in HTTPS/production) so JWT tokens are never stored in `localStorage` or readable by client JS.
  - Enforces same-origin checks (`isSameOriginRequest`) on state-changing `POST` requests.
- **Preserved clearly labelled Portfolio Demo Mode (`src/lib/storage.ts`, `src/pages/Login.tsx`)**:
  - Kept the 7-day pre-loaded **Try Demo Profile** as an explicit local-only browser sandbox (`isDemo: true`, no fake password hashing, no fake OTPs).

## 2. Real Email Verification & Honest Phone Status
- **Email verification (`server/authHandlers.ts`, `src/pages/Login.tsx`)**:
  - Strict email syntax & domain validation on frontend and backend (`validateEmail`).
  - Registration sends a real verification email via Supabase Auth (`/signup`) and **never** issues an active session before verification.
  - Login explicitly rejects unverified accounts (`email_confirmed_at == null`) with HTTP `403` (`EMAIL_NOT_VERIFIED`).
  - Supports real verification links (`?auth=verify` / `token_hash` / callback tokens) and 6-digit email OTP verification (`/verify`), without ever displaying OTPs in the UI or console.
- **Phone verification (`server/validation.ts`, `src/pages/Login.tsx`, `src/App.tsx`)**:
  - Validates optional phone numbers in E.164 format with country code (`+[country][number]`).
  - Explicitly labels phone verification and SMS OTP recovery as **Unavailable (no SMS provider configured)** and sets `phoneVerified: false`.

## 3. Server-Side Authentication Rate Limiting & Anti-Enumeration
- **Server-side rate limiter (`server/rateLimit.ts`)**:
  - Enforces per-IP limits, hashed email-identifier limits, 60-second cooldowns on email/OTP requests, and temporary 15-minute lockouts after 5 failed login or OTP/reset attempts.
  - Covers `register`, `login`, `verify-email`, `resend-verification`, `forgot-password`, `reset-password`, `coach`, and `food`.
  - Returns HTTP `429 Too Many Requests` with `Retry-After` headers.
  - Supports persistent Upstash Redis (`UPSTASH_REDIS_REST_URL` / `UPSTASH_REDIS_REST_TOKEN`) across serverless instances, with process-memory fallback for single-instance/local dev.
- **Account enumeration prevention**:
  - `register`, `resend-verification`, and `forgot-password` return uniform non-enumerating messages; `login` returns generic `"Invalid email or password."`.

## 4. Complete Forgot-Password & Reset Flow
- **End-to-end reset (`server/authHandlers.ts`, `src/pages/Login.tsx`)**:
  - `POST /api/auth?action=forgot-password` triggers a real Supabase `/recover` email with a time-limited single-use link/OTP.
  - Callback URL tokens/hashes are immediately stripped from the browser address bar via `window.history.replaceState`.
  - `POST /api/auth?action=reset-password` validates password policy, exchanges the single-use `token_hash` or recovery OTP (rejecting expired/used/invalid tokens), updates the password, **invalidates all existing sessions (`/logout?scope=global`)**, and clears auth cookies.

## 5. Third-Party API Key Protection
- **Removed `localStorage` API key inputs (`src/App.tsx`, `src/lib/storage.ts`)**.
- **Groq AI Coach (`server/coachHandler.ts`, `src/lib/coach.ts`)**: Moved behind rate-limited server endpoint `/api/coach` using server-only `GROQ_API_KEY`; falls back gracefully to Smart Local Coach when unconfigured.
- **USDA FoodData Central (`server/foodHandler.ts`, `src/lib/food.ts`)**: Removed frontend `DEMO_KEY` fallback; moved behind rate-limited & cached `/api/food` proxy using server-only `USDA_API_KEY`; disables USDA gracefully when unconfigured while preserving Open Food Facts and Local Verified DB.
- **Hardened Supabase Edge Function (`supabase/config.toml`, `supabase/functions/coach/index.ts`)**: Enabled `verify_jwt = true`, restricted CORS via `ALLOWED_ORIGIN`, and rejected unauthenticated requests.

## 6. Browser Storage, Input & Frontend Hardening
- **Storage validation (`src/lib/storage.ts`)**: Added `stripUnsafeKeys` (`__proto__`, `constructor`, `prototype` filtering), strict schema/bounds validators (`sanitizeProfile`, `sanitizeMeal`, `sanitizeDailyLog`), and **Settings → Reset / Delete Local Data** scoped strictly to `syl_*` keys.
- **Frontend & Config (`src/pages/Scanner.tsx`, `src/pages/LabelCheck.tsx`, `src/pages/Dashboard.tsx`, `index.html`, `vite.config.ts`)**:
  - Added `sanitizeImageUrl()` (`https:` only) for external product images.
  - Added file size (10 MB) and MIME-type checks for OCR uploads, and numeric bounds checks in Dashboard/Settings/Scanner.
  - Removed inline `onload` JS from `index.html` Google Fonts link.
  - Bound Vite dev/preview server to `127.0.0.1` instead of `0.0.0.0`.
- **HTTP Security Headers (`vercel.json`, `netlify.toml`)**: Added `Content-Security-Policy` (tuned for Tesseract OCR workers, Open Food Facts, and Google Fonts), `X-Frame-Options: DENY`, `X-Content-Type-Options: nosniff`, `Referrer-Policy`, `Permissions-Policy`, and `Strict-Transport-Security`.
