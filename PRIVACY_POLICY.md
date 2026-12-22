# SaveYourLife — Privacy Policy

**Last Updated:** 2026-12-22
**Status:** Engineering draft — must be reviewed by qualified legal counsel before commercial launch or enabling payments.

---

## 1. Nature of the Service & Non-Medical Disclaimer
SaveYourLife is an informational nutrition, habit, and wellness tracking web application. It is **not** a medical service, clinical tool, or substitute for professional healthcare, nutrition, or fitness advice. Calorie, macronutrient, hydration, BMI, and workout calculations are estimates based on published general equations (Mifflin-St Jeor, IOM, WHO/AHA, EFSA). Always consult a qualified professional before making medical or major dietary decisions.

---

## 2. Data We Store Locally in Your Browser
SaveYourLife caches the following in your browser's `localStorage` (under `syl_*` keys):
- Profile preferences and body metrics (display name, lifestyle track, goal, biological sex, age, height, weight, activity level, dietary preference, allergies, AI consent choice, reminder settings, computed daily targets).
- Logged meals and nutrition breakdown (calories, macros, fiber/sugar/sodium, food safety grade/notes).
- Daily wellness logs (steps, water intake, weight, sleep hours, workouts).
- **Offline sync outbox** (`syl_sync_outbox_v1_<userId>`): when you are signed in, changes that could not yet reach the server are queued here and retried while the app is open, then cleared after successful sync.
- Legacy local demo sandbox keys (`syl_demo_session_v1`, `usr_demo_alex` records) are purged at startup and are no longer created.

> **Browser storage notice:** Data in `localStorage` is **not encrypted** and is readable by JavaScript running on the same origin. Avoid using shared or public devices for sensitive health information.

---

## 3. Account & Cloud Data (Live)
When Supabase is configured (live in production):
- Registration, sign-in, email verification (when email delivery is configured), and password recovery are handled via the server-side BFF `/api/auth` backed by **Supabase Auth**. Your email address, hashed password, and session tokens are managed by Supabase; active session tokens are held in `HttpOnly` cookies (`syl_at`, `syl_rt`) not readable by browser JavaScript.
- **Current deployment signup & email mode:** because custom SMTP is not configured yet, registration creates an already-confirmed account through Supabase's server-side Admin API and signs you in immediately without sending a verification email. In this mode email ownership is not verified. Password-reset emails are sent through Supabase's built-in email sender (rate-limited and unbranded); if the provider rejects a send due to rate limits, the endpoint returns `503 EMAIL_DELIVERY_UNAVAILABLE` instead of pretending an email was sent. Verification emails (`resend-verification`) are unavailable in this mode. Once custom SMTP is configured, registration requires email verification before sign-in and reliable/branded email delivery is enabled.
- Your profile, logged meals, daily logs, and saved foods are stored in **Supabase PostgreSQL** with Row Level Security restricting each row to your authenticated user ID. Subscription entitlement records are server-managed and readable only by you.
- **No phone/SMS data:** phone numbers are not collected, and SMS verification/recovery is not offered. Email is the only verification and account-recovery channel (subject to email delivery availability described above).
- **Rate limiting & abuse prevention:** the server processes your IP address and a one-way keyed hash (using a server-side secret pepper) of your email identifier to enforce rate limits, cooldowns, and lockouts. IP addresses are obtained from the hosting platform's verified client IP (`context.ip` on Netlify Functions v2, or the socket/trusted-proxy address); spoofed client headers are ignored. Rate-limit keys (IP address/hashed identifier + counters) are stored in Upstash Redis (primary, with automatic failover) and Supabase PostgreSQL RPC state (failover/backup).
- **AI usage logs:** per-user daily request counts, token counts, and estimated cost are stored server-side for quota and cost control. Raw email addresses are not included.
- **Payment records (if billing is later enabled):** payment provider events, subscription identifiers, status, and amounts in INR are stored server-side for entitlement and audit purposes. Card/UPI credentials are handled by the payment provider, not SaveYourLife.

---

## 4. Analytics
Usage events are recorded server-side as low-cardinality event names with a **hashed user identifier** (never plain email) and an allowlisted metadata object (keys such as `trackType`, `goal`, `cycle`, `source`, `plan`, `mode`, `entry`, `route`; enum values checked; free-text strings stripped of control characters and capped at 40 characters; unknown keys/objects dropped). Only administrators can read aggregate analytics, via a server-enforced admin role check.

---

## 5. Cookies & Browser Notifications
- **Cookies:** `syl_at` and `syl_rt` are `HttpOnly`, `SameSite=Lax` authentication cookies set by `/api/auth` (with `Secure` on HTTPS). There are no advertising or third-party tracking cookies.
- **Notifications (optional):** If you enable daily reminders, the app requests browser notification permission and fires a reminder only **while SaveYourLife is open in a tab** (there is no background push service worker). You can disable reminders in Settings or revoke permission in your browser.

---

## 6. External Services & Data Sharing
- **Open Food Facts** (`search.openfoodfacts.org`, `world.openfoodfacts.org`, `images.openfoodfacts.org`): your search query or scanned barcode is sent from your browser to retrieve product data and images.
- **USDA FoodData Central:** only active if the operator configures a server-side `USDA_API_KEY`; queries are proxied through `/api/food`.
- **Groq AI Coach:** only active if the operator configures a server-side `GROQ_API_KEY` and you have enabled `ai_consent`. Your chat message and an anonymized daily nutrition/activity summary are sent through `/api/coach` to Groq for a response. Without consent or key, coaching runs locally in your browser.
- **Tesseract.js OCR:** nutrition label images are processed locally on your device; OCR engine and language data are downloaded from `cdn.jsdelivr.net` / `tessdata.projectnaptha.com`.
- **Google Fonts:** the Roboto font stylesheet is loaded from Google Fonts.
- **Supabase (Auth/PostgreSQL/Email):** cloud account, tracking, and rate-limit failover data described in §3; authentication emails (including password-reset emails while custom SMTP is not configured) are delivered via Supabase's built-in email sender.
- **Upstash Redis:** stores rate-limit counters and lockout keys (IP address or keyed email hash + timestamps) for abuse prevention, with automatic fallback to Supabase PostgreSQL; no health or meal data is stored there.
- **Razorpay:** if commercial billing is enabled, checkout and payment processing are handled by Razorpay.

---

## 7. Exporting, Resetting & Deleting Your Data
From **Settings** (and **Progress**):
1. **Export Data (JSON):** downloads your profile, meals, daily logs, saved foods, and account email.
2. **Re-sync Local Cache (signed-in):** replaces the local cache with server-authoritative data (pending offline changes in the outbox are preserved and retried). Clearing browser storage removes only the local cache; server records remain until account deletion.
3. **Delete Account:** enter `DELETE MY ACCOUNT` to permanently delete your Supabase Auth user and associated records (cascaded by foreign keys). This requires the operator to have configured the server `SUPABASE_SERVICE_ROLE_KEY`; if not configured, the server refuses the request (no partial deletion or fake success) and your local data is kept.
4. Clearing browser storage or using a different browser does not delete server-side records; use Delete Account for that.

---

## 8. Legal & Regulatory Notice (India DPDP Act 2023)
Before commercial launch, have qualified legal counsel review this Privacy Policy, consent flows, grievance redressal contact details, retention schedules, and cross-border processing against India's Digital Personal Data Protection (DPDP) Act, 2023 and applicable consumer protection rules. Publish operator contact and grievance officer details before launch.

---

## 9. No Guarantees
SaveYourLife is provided **"as is"** without warranties of uptime, data persistence across browser resets, nutritional database accuracy, or health outcomes.
