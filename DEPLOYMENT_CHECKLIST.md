# SaveYourLife — Deployment Checklist (Vercel & Netlify)

Use this checklist before deploying any release to **Vercel** or **Netlify**.

---

## 1. Pre-Deployment Verification
- [ ] Run `npm run typecheck` (must pass with 0 errors).
- [ ] Run `npm run lint` (must pass with 0 errors).
- [ ] Run `npm test` (all security/auth/rate-limit/storage tests pass).
- [ ] Run `npm audit` (verify no unaddressed critical/high vulnerabilities).
- [ ] Run `npm run build` (`dist/` compiles cleanly).
- [ ] Confirm `.env` is **not** tracked by Git (`git status` never lists `.env`).

---

## 2. Environment Variables (Set in Vercel & Netlify Dashboards)
Configure these server-side environment variables (never prefix private keys with `VITE_`):

| Variable | Value / Source | Required |
| --- | --- | --- |
| `SUPABASE_URL` | Your Supabase Project URL | Required for live auth |
| `SUPABASE_ANON_KEY` | Your Supabase Project Anon Key | Required for live auth |
| `UPSTASH_REDIS_REST_URL` | Upstash Redis REST endpoint | Recommended for prod rate limiting |
| `UPSTASH_REDIS_REST_TOKEN` | Upstash Redis REST token | Recommended for prod rate limiting |
| `RATE_LIMIT_PEPPER` | Random 32+ char secret | Recommended |
| `GROQ_API_KEY` | Groq API key | Optional (falls back to Smart Local Coach) |
| `USDA_API_KEY` | USDA FoodData Central key | Optional (falls back to OFF + Local DB) |

---

## 3. Supabase Auth Checklist
- [ ] **Confirm email** is enabled in Supabase Auth → Providers → Email.
- [ ] Production **Site URL** and **Redirect URLs** (`https://<your-domain>/**`) are added in Supabase URL Configuration.
- [ ] Custom SMTP configured for reliable production email delivery.

---

## 4. Deploying to Vercel
1. Root Directory: `.` (repository root — `package.json`, `vercel.json`, and `api/` are at the GitHub repository root).
2. Framework Preset: `Vite` (Build command `npm run build`, Output directory `dist`).
3. Verify `vercel.json` is active:
   - Serverless functions in `api/auth.ts`, `api/coach.ts`, `api/food.ts`.
   - Security headers (`Content-Security-Policy`, `X-Frame-Options: DENY`, `X-Content-Type-Options: nosniff`, `Referrer-Policy`, `Permissions-Policy`, `Strict-Transport-Security`).
4. Deploy via Vercel CLI (`vercel --prod`) or Git integration.

---

## 5. Deploying to Netlify
1. Base directory: `.` (repository root).
2. Build command: `npm run build`, Publish directory: `dist`, Functions directory: `netlify/functions`.
3. Verify `netlify.toml` is active:
   - Maps `/api/auth`, `/api/coach`, `/api/food` to `netlify/functions/*`.
   - Preserves SPA fallback `/* -> /index.html`.
   - Applies matching HTTP security headers and CSP.
4. Deploy via Netlify CLI (`netlify deploy --prod`) or Git integration.

---

## 6. Post-Deployment Smoke Test
- [ ] Load `/` over HTTPS and confirm security headers via browser DevTools or `curl -I`.
- [ ] Test `/api/auth?action=status` returns `configured: true` (when Supabase vars are set).
- [ ] Test registration → verify email required → cannot login unverified → verify email → sign in.
- [ ] Test Forgot Password → receive email link → reset password → verify old session invalidated.
- [ ] Test rapid invalid logins / OTP attempts return HTTP `429`.
- [ ] Test Demo Mode, Food Search (Open Food Facts), Barcode Scanner, Label OCR, Coach, and Settings Data Reset.
