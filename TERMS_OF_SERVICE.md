# SaveYourLife — Terms of Service (Draft — Requires Legal Review Before Commercial Launch)

**Last Updated:** 2026-12-22
**Platform:** SaveYourLife ("Your Everyday Wellness Companion")

---

## 1. Nature of Service & Non-Medical Disclaimer
SaveYourLife is an informational nutrition, habit, and wellness tracking web application. **SaveYourLife is not a medical service, clinic, or diagnostic tool.** Calorie targets, macro guidelines, BMI, energy-burn estimates, food safety grades, OCR label scans, and AI Coach responses are for general educational and self-tracking purposes only and may contain errors. Always verify packaged product labels directly for allergens and consult a qualified healthcare professional before making medical or major dietary decisions.

## 2. Eligibility & User Accounts
- You must provide an accurate email address you control. Cloud accounts may be signed in directly while email verification is disabled for the deployment (auto-confirm signup), and require email verification before signing in once custom SMTP email delivery is configured.
- You are responsible for maintaining the confidentiality of your password and device. Password-reset emails are sent through the authentication provider's built-in sender (which is rate-limited and unbranded); if a reset email cannot be sent, the service reports it as unavailable rather than pretending it was sent.
- Automated scraping, credential stuffing, bypassing rate limits, or tampering with subscription/entitlement APIs is prohibited and may result in rate limiting or account termination.
- Phone/SMS verification is not offered, and phone numbers are not collected. Email is the only verification and account-recovery channel (when email delivery is available).

## 3. Free & Pro Subscriptions (Payments Disabled Until Activated)
- **Free Tier (`₹0`):** core daily tracking, food search, barcode/OCR scanning, 14-day progress history, JSON data export, and limited daily AI Coach usage.
- **Pro Tier (proposed pricing: `₹29/month` or `₹199/year`, configurable):** unlocks extended history (up to 365 days), personalized meal planning, up to 250 saved foods, CSV analytics reports, and higher AI Coach daily limits.
- **Current Billing Status:** paid upgrades are **not active** by default (`PAYMENTS_ENABLED=false`). Clicking upgrade while payments are disabled returns an error and never creates a charge or unlocks Pro. Paid access is granted only from verified server-side subscription records; client-side changes cannot unlock Pro.
- **When Live Billing Is Activated:**
  - Pro subscriptions renew automatically at the selected cycle unless cancelled before renewal. Cancelling stops future charges and keeps Pro access active until the end of the current paid period, provided that period end is still in the future.
  - Pending, failed, refunded, expired, or unconfigured-period subscriptions do not grant Pro access and revert to the Free tier.
  - Refunds, invoices, GST tax handling, plan upgrades/downgrades, and proration are not automated in the current product and must be handled by the operator's published policy once commercial billing is approved.

## 4. Data, Export & Account Deletion
- You may export your personal tracking records (JSON) and, for Pro when enabled, a CSV analytics report, from **Settings/Progress**.
- **Account deletion** is initiated in **Settings** by typing `DELETE MY ACCOUNT`. It permanently removes your Supabase Auth user and cascaded server records. Deletion requires the operator to have configured server-side account-deletion capability; if unavailable, the request is refused with an error and no partial deletion or local-data wipe is reported as success. Local browser cache is cleared only after the server confirms the auth user was deleted.
- Daily reminders are opt-in and fire only while the app is open in a browser tab.

## 5. Offline Use & Third-Party Services
- Changes made offline while signed in are queued in your browser and may be lost if you clear browser storage before they sync.
- Food data from Open Food Facts / USDA and AI responses from Groq (when configured) are third-party services provided without warranty. See `PRIVACY_POLICY.md` for data sharing.

## 6. Limitation of Liability
To the extent permitted by applicable law, the platform is provided **"as is"** without warranties regarding continuous availability, data retention, or third-party food database accuracy.

> **Legal Review Notice:** Before activating commercial payments in India, have qualified legal counsel review these Terms for compliance with the Indian Contract Act, Consumer Protection Act 2019, Consumer Protection (E-Commerce) Rules 2020, RBI recurring e-mandate rules, GST/tax requirements, and the DPDP Act 2023.
