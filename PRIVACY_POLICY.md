# SaveYourLife — Privacy Policy

**Last Updated:** 2026-12-17  
**Project Status:** Public Portfolio / Demonstration Application

---

## 1. Portfolio & Non-Medical Disclaimer
SaveYourLife is an educational **portfolio and demonstration web application**. It is **not** a medical service, clinical tool, or substitute for professional healthcare, nutrition, or fitness advice. All calorie, macronutrient, hydration, BMI, and workout calculations are informational estimates based on published general equations (Mifflin-St Jeor, IOM, WHO/AHA, EFSA).

---

## 2. What Information the Application Collects & Stores Locally
SaveYourLife uses a local-first architecture. The following data you enter (or explore in Demo Mode) is stored locally in your web browser's `localStorage`:
- Profile preferences (display name, lifestyle track, goal, biological sex, age, height, weight, activity level, and computed daily targets)
- Logged meals and nutrition breakdown (calories, protein, carbs, fat, fiber, sugar, sodium, grades)
- Daily wellness logs (steps, water intake, weigh-ins, sleep hours, and workout entries)
- Optional local Demo Portfolio Sandbox state (`syl_demo_session_v1`)

> **Important Security Notice on Browser Storage:** Data stored in `localStorage` is **not encrypted** and is accessible to JavaScript running on the same browser origin. Do not store sensitive personal medical information on shared or public computers.

---

## 3. Authentication & Account Information
When live authentication is configured by the site operator:
- Account registration, login, email verification, and password recovery are handled server-side through `/api/auth` backed by **Supabase Auth**.
- Your email address, server-hashed password, and session tokens are managed by Supabase Auth; active session tokens are stored in `HttpOnly` browser cookies rather than `localStorage`.
- **Phone numbers:** Optional E.164 phone numbers are validated for format only; SMS OTP verification is currently **unavailable** because no SMS provider is connected.
- For server-side rate limiting, a one-way cryptographic hash (never plain-text password, and hashed email identifier) and client IP address are temporarily processed to enforce cooldowns and brute-force lockouts.

---

## 4. External APIs & Third-Party Data Sharing
- **Open Food Facts (`search.openfoodfacts.org`, `world.openfoodfacts.org`):** When you search for foods or scan barcodes, the search query or barcode digits are sent from your browser to Open Food Facts.
- **USDA FoodData Central:** Only active if the operator configures a server-side `USDA_API_KEY`. Queries are proxied through `/api/food` without exposing keys in the browser.
- **Groq AI Coach:** Only active if the operator configures a server-side `GROQ_API_KEY`. Your chat message and an anonymized daily nutrition/activity summary are sent through `/api/coach` to Groq. Otherwise, coaching runs 100% locally in your browser.
- **Tesseract.js OCR:** Nutrition label images are processed locally on your device. OCR engine/language files are fetched from `cdn.jsdelivr.net` / `tessdata.projectnaptha.com`.
- **Google Fonts:** Loads the Roboto font stylesheet from Google Fonts.

---

## 5. How to Reset or Delete Your Local Data
You can delete all SaveYourLife local profile, meal, and activity records at any time from inside the app:
1. Open **Settings** (sidebar or top bar).
2. Click **Reset / Delete Local Data** and confirm.
This removes only SaveYourLife's `syl_*` browser storage keys and leaves unrelated browser data untouched.

---

## 6. No Guarantees
As a portfolio showcase, SaveYourLife is provided **"as is"** without warranties of uptime, data persistence across browser resets, nutritional database accuracy, or fitness/health outcomes.
