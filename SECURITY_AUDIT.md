# SaveYourLife — Security Audit Report

**Audit Date:** 2026-12-17  
**Baseline Commit:** `1d006a2`  
**Scope:** Complete frontend (`src/`), Supabase backend (`supabase/`), build/deployment configuration (`vite.config.ts`, `vercel.json`, `index.html`, `package.json`), browser storage, and third-party API integrations.  
**Application Context:** SaveYourLife is a public portfolio/showcase React + TypeScript + Vite + Tailwind CSS application using local-first browser storage.

---

## Executive Summary

The baseline audit identified **6 Critical**, **4 High**, **5 Medium**, and **3 Low/Informational** security and functional issues. Most critically, the baseline application implements **client-only authentication and OTP password recovery inside `localStorage`**, displays generated OTPs directly in the browser UI, performs no real email or phone verification, enforces zero server-side rate limiting, allows unauthenticated public access to the Supabase `coach` Edge Function, stores user-provided API keys in `localStorage`, lacks HTTP security headers (CSP, frame protection, HSTS, MIME-sniffing protection), and contains 16 vulnerable npm dependencies (including 2 Critical advisories in `vite` and `cross-spawn`).

> **Note:** No automated or manual security audit can guarantee an application is completely immune to vulnerabilities. Findings below reflect the exact state observed at baseline commit `1d006a2`.

---

## Audit Findings by Severity

### Critical Severity

| ID | Finding | Location(s) | Risk & Impact |
| --- | --- | --- | --- |
| **CRIT-01** | **Frontend-only authentication & client-side session forgery** | `src/lib/storage.ts`, `src/lib/auth.tsx`, `src/pages/Login.tsx` | User records (`syl_users_v2`), password salts/hashes, and active sessions (`syl_session_v2`) reside entirely in `localStorage`. `AuthProvider` trusts `getSession()` without server verification. Any user or script can forge or modify `syl_session_v2` in DevTools to bypass login or impersonate another local user. |
| **CRIT-02** | **Weak client-side SHA-256 password hashing (with non-crypto FNV-1a fallback)** | `src/lib/storage.ts` (`hashPassword`) | Uses a single round of SHA-256 in browser JS (and falls back to a 32-bit FNV-1a hash if `crypto.subtle` is unavailable) rather than server-side slow password hashing (Argon2id/bcrypt). Exposed hashes in `localStorage` are trivially crackable offline. |
| **CRIT-03** | **Fake OTP password recovery & OTP leaked in UI** | `src/lib/storage.ts` (`requestPasswordOtp`), `src/pages/Login.tsx` (`demoOtpBanner`) | `requestPasswordOtp()` generates a 6-digit OTP in client JavaScript, stores it in plain text in `localStorage` (`syl_otps_v2`), and returns the secret code directly to the UI, which renders it in `Local OTP Verification Preview`. Anyone can reset any local account's password without owning the email or phone. |
| **CRIT-04** | **No genuine email or phone verification** | `src/lib/storage.ts` (`registerLocalUser`), `src/pages/Login.tsx` | Registration only checks `email.includes('@')` and accepts unverified arbitrary emails and phone numbers (`+91...`), immediately activating the account and creating a session without sending or verifying an email link/OTP or SMS OTP. |
| **CRIT-05** | **Absence of server-side authentication rate limiting** | `src/lib/storage.ts`, `src/pages/Login.tsx` | No server-side rate limiting exists for registration, login, email verification, OTP verification, forgot-password, password reset, or verification resend. The 5-attempt OTP limit in `localStorage` is trivially bypassed by editing `localStorage`, clearing storage, or requesting a new OTP. |
| **CRIT-06** | **Unauthenticated Edge Function & critical npm advisories** | `supabase/config.toml`, `supabase/functions/coach/index.ts`, `package.json` / `package-lock.json` | `verify_jwt = false` with `Access-Control-Allow-Origin: *` allows unauthenticated callers to invoke the `coach` function and consume `GROQ_API_KEY` quota if deployed. Additionally, `npm audit` reported 2 Critical advisories (`vite` 7.3.7 network-exposed RCE `GHSA-p4f5-76q4-ffq7`, `cross-spawn` Windows command injection `GHSA-ghv9-86vm-4v8m` / `GHSA-w3gc-668g-rf8f`). |

### High Severity

| ID | Finding | Location(s) | Risk & Impact |
| --- | --- | --- | --- |
| **HIGH-01** | **API keys stored in `localStorage` & USDA `DEMO_KEY` exposed in frontend** | `src/App.tsx`, `src/lib/storage.ts`, `src/lib/coach.ts`, `src/lib/food.ts` | User-supplied `groqApiKey` and `usdaApiKey` are persisted in plain `localStorage` (`syl_app_settings_v2`), exposing them to any XSS or browser script. `src/lib/food.ts` sends `DEMO_KEY` in client query strings directly to `api.nal.usda.gov`, risking shared-IP rate-limit exhaustion and abuse. |
| **HIGH-02** | **Missing HTTP security headers & Content-Security-Policy** | `vercel.json`, Netlify config (missing) | Neither `vercel.json` nor any Netlify configuration (`netlify.toml` / `_headers`) sets `Content-Security-Policy`, `X-Frame-Options`, `X-Content-Type-Options`, `Referrer-Policy`, `Permissions-Policy`, or `Strict-Transport-Security`. |
| **HIGH-03** | **Dev/preview server bound to `0.0.0.0`** | `vite.config.ts` | `server.host` and `preview.host` are set to `'0.0.0.0'`, exposing the Vite development server across the local network—directly amplifying `vite` advisory `GHSA-p4f5-76q4-ffq7`. |
| **HIGH-04** | **High-severity npm dependency vulnerabilities** | `package-lock.json` | `npm audit` flagged 8 High-severity vulnerabilities across `brace-expansion`, `browserslist`, `flatted`, `glob`, `js-yaml`, `minimatch`, `picomatch`, and `ws`. |

### Medium Severity

| ID | Finding | Location(s) | Risk & Impact |
| --- | --- | --- | --- |
| **MED-01** | **Account enumeration in login & password recovery** | `src/lib/storage.ts` (`signInLocalUser`, `requestPasswordOtp`) | Distinct error messages reveal whether an email or phone number is registered (`"Account not found..."` vs `"Incorrect password..."`, `"No local account found with that email address."`). |
| **MED-02** | **Unvalidated `localStorage` deserialization & missing data reset control** | `src/lib/storage.ts` (`readJson`), `src/App.tsx` | `JSON.parse` output is blindly cast (`as T`) without schema/shape validation, prototype-pollution key filtering (`__proto__`, `constructor`, `prototype`), or date/number bounds checks. Corrupted `localStorage` can crash date formatting (`RangeError`) or calculations. No UI option exists to reset/delete local profile & health data. |
| **MED-03** | **Missing input validation, bounds & external URL validation** | `src/pages/Login.tsx`, `src/App.tsx`, `src/pages/Scanner.tsx` | Email and phone lack strict format/country-code checks; external `product.image` URLs from Open Food Facts are rendered directly without protocol sanitization; Settings numeric inputs accept out-of-range values without validation feedback. |
| **MED-04** | **Missing privacy policy & unencrypted storage disclosure** | App UI & repository docs | No `PRIVACY_POLICY.md` or in-app disclosure informs users that health, nutrition, weight, sleep, and activity data are stored unencrypted in browser `localStorage`, which external APIs receive data, or that the app is a portfolio/demo project rather than a medical service. |
| **MED-05** | **Moderate/Low npm dependency vulnerabilities** | `package-lock.json` | `npm audit` flagged 5 Moderate (`@humanfs/node`, `ajv`, `postcss-selector-parser`, `semver`, `yaml`) and 1 Low (`@eslint/plugin-kit`) advisories. |

### Low / Informational

| ID | Finding | Location(s) | Risk & Impact |
| --- | --- | --- | --- |
| **LOW-01** | **Inline `onload` handler in `index.html`** | `index.html` line 13 | `<link ... media="print" onload="this.media='all'" />` triggers CSP `script-src` violations if `'unsafe-inline'` is removed. |
| **LOW-02** | **ESLint `react-refresh` warning** | `src/lib/auth.tsx` line 77 | `useAuth` exported alongside `AuthProvider` causes a lint warning. |
| **LOW-03** | **Supabase SQL schema drift & unreachable stale `.env` project** | `supabase/migrations/20261112125146_create_initial_schema.sql`, `.env` | SQL schema omits `phone`, `daily_water_goal_ml`, and `workouts` fields present in `src/lib/types.ts`. Additionally, the `.env` `VITE_SUPABASE_URL` hostname does not resolve in DNS, indicating the prototype Supabase project is no longer active and requires fresh project configuration. |

---

## Baseline Verification Snapshot

- `npm run typecheck`: Passed (0 errors)
- `npm run lint`: Passed with 1 warning (`src/lib/auth.tsx`)
- `npm run build`: Passed (`dist/` built; single JS chunk 917.82 kB)
- `npm audit`: **16 vulnerabilities** (1 low, 5 moderate, 8 high, 2 critical)
- XSS sink scan (`dangerouslySetInnerHTML`, `innerHTML`, `document.write`, `eval`, `new Function`): **0 occurrences found** in `src/`.
