# SaveYourLife — Freemium & Subscription Architecture

**Last Updated:** 2026-12-21
**Live status:** Entitlement enforcement, pricing configuration, and billing route logic are implemented and covered by mocked server tests. Production Supabase is live, and live checks on 2026-12-21 verified server-enforced Free entitlements (`saved-foods`/`meal-plan`/`analytics-report` → `403 PRO_REQUIRED`), free history bootstrap, subscription read, and fail-closed checkout (`503 PAYMENTS_NOT_ACTIVATED`, no Pro unlock). **Razorpay is intentionally not configured** and payments remain disabled (`PAYMENTS_ENABLED=false`) until explicit owner approval, credentials, and sandbox QA.

---

## 1. Plan Tiers & Proposed Pricing

| Feature / Limit | Free Plan (`₹0`) | Pro Plan (`₹29/mo` or `₹199/yr`, configurable) |
| --- | --- | --- |
| Daily nutrition & macro dashboard | Included | Included |
| Food search, barcode & OCR label scan | Included | Included |
| Water, weight, steps & sleep tracking | Included | Included |
| Progress history window | 14 days | Up to 365 days |
| AI Wellness Coach daily limit | 5 messages / day | 50 messages / day |
| Saved meals & custom foods library | Not included | Up to 250 items |
| Personalized allergen-aware meal planner | Not included | Included |
| Exportable CSV analytics reports | Not included | Included |
| Personal JSON data portability export | Included | Included |

Pricing is configurable via `PRO_MONTHLY_PRICE_INR` (default `29`) and `PRO_ANNUAL_PRICE_INR` (default `199`) in `server/entitlements.ts`. The public config endpoint (`GET /api/billing?action=config`) reports prices and whether payments are enabled.

---

## 2. Server-Side Entitlement Enforcement

- The frontend UI never unlocks Pro features from `localStorage` or client state; `EntitlementsState` comes only from server responses (`GET /api/data?resource=bootstrap` and `GET /api/billing?action=subscription`).
- `resolveUserEntitlements()` (`server/entitlements.ts`) reads the user's `subscriptions` row using the user's JWT (RLS allows owner SELECT; writes are service-role only).
- `evaluateSubscriptionRow()` returns Pro **only** when:
  - `plan === 'pro'` AND `status === 'active'` AND `current_period_end` parses to a valid timestamp in the future; OR
  - `plan === 'pro'` AND `status === 'cancelled'` AND `cancel_at_period_end` AND `current_period_end` is still in the future.
  - `pending`, `past_due`, `refunded`, `expired`, missing/invalid/past `current_period_end` → evaluated as Free.
- Server endpoints enforcing entitlements:
  - `POST /api/coach` (`server/coachHandler.ts`): enforces 5/day Free vs 50/day Pro via server-side usage count; writes usage logs only with service role; clamps tokens/cost.
  - `GET /api/data?resource=bootstrap`: history window `14` vs `365` days; saved foods returned up to 250; returns resolved `entitlements`.
  - `POST/GET/DELETE /api/data?resource=saved-foods`: Free → `403 PRO_REQUIRED`; Pro POST counts existing rows and rejects at 250 (`403 SAVED_FOODS_LIMIT`); GET caps at plan limit (max 250); DELETE validates UUID.
  - `GET /api/data?resource=meal-plan`: `403 PRO_REQUIRED` on Free.
  - `GET /api/data?resource=analytics-report`: `403 PRO_REQUIRED` on Free (CSV report).
  - `GET /api/data?resource=admin-metrics`: authenticated `profiles.role = 'admin'` only; aggregates via `evaluateSubscriptionRow()` for `activeProSubscriptions`.

---

## 3. Payment Activation Configuration Gate

`getPricingConfig().paymentsEnabled` is `true` **only when all** of the following are set:
1. `PAYMENTS_ENABLED=true`
2. `RAZORPAY_KEY_ID` and `RAZORPAY_KEY_SECRET`
3. `RAZORPAY_WEBHOOK_SECRET`
4. At least one of `RAZORPAY_MONTHLY_PLAN_ID` / `RAZORPAY_ANNUAL_PLAN_ID`
5. `SUPABASE_SERVICE_ROLE_KEY`

Otherwise checkout returns `503 PAYMENTS_NOT_ACTIVATED`, and no Razorpay call is made.

---

## 4. Checkout, Webhook & Cancellation Lifecycle (Razorpay Ready)

### `POST /api/billing?action=create-checkout`
- Requires same-origin + authenticated session; per-user rate limit (10 / 5 min).
- Gated on the full configuration above (`503 PAYMENTS_NOT_ACTIVATED`), and explicitly returns `503 BILLING_NOT_CONFIGURED` if the service role key is missing.
- Accepts `cycle` (`monthly` | `annual`), requires the matching `RAZORPAY_*_PLAN_ID`.
- Calls Razorpay with a 10-second timeout (`504` on timeout, `502` on provider error).
- Creates a subscription record and returns the Razorpay checkout payload; it never unlocks Pro locally or returns a fake success.

### `POST /api/billing?action=webhook`
- Verifies `X-Razorpay-Signature` with HMAC-SHA256 using `timingSafeEqual` against `RAZORPAY_WEBHOOK_SECRET`; invalid signature → `401`.
- **Event ID:** uses `x-razorpay-event-id` header when present; otherwise `sha256(rawBody)`-based stable fallback `${eventType}:${hash.slice(0,48)}` (never an object string).
- **Atomic idempotency:** reserves `payment_events(provider_event_id)` before subscription mutation. A UNIQUE conflict (`409` from PostgREST or SQLSTATE `23505`) returns `200 { ok: true, duplicate: true }` without re-applying. A non-conflict insert failure returns `503`. If the subsequent `subscriptions` upsert fails, the inserted `payment_events` row is deleted (best effort) and `503` is returned so Razorpay retries.
- **Period end handling:** uses provider `current_end` when numeric and in the future; otherwise computes `now + 30 days` (monthly) or `now + 365 days` (annual).
- **Event mapping** (subscription upsert on `on_conflict=user_id` via service role):
  - `subscription.activated` / `subscription.charged` / `payment.captured` → `plan='pro'`, `status='active'`, `cancel_at_period_end=false`
  - `subscription.pending` / `payment.authorized` → `plan='free'`, `status='pending'`
  - `payment.failed` → `plan='free'`, `status='past_due'`
  - `subscription.cancelled` → `plan='pro'` (until period end), `status='cancelled'`, `cancel_at_period_end=true`
  - `refund.created` / `payment.refunded` → `plan='free'`, `status='refunded'`
  - `subscription.halted` / `subscription.completed` / `subscription.expired` → `plan='free'`, `status='expired'`

### `POST /api/billing?action=cancel`
- Gated only on `SUPABASE_SERVICE_ROLE_KEY` + `RAZORPAY_KEY_ID`/`RAZORPAY_KEY_SECRET` (not on `PAYMENTS_ENABLED`), so existing subscribers can cancel auto-renewal even while new sales are paused.
- Calls Razorpay cancel endpoint (10s timeout → `504` on timeout), then updates the local subscription (`status='cancelled'`, `cancel_at_period_end=true`).

### `GET /api/billing?action=subscription`
- Authenticated; returns resolved `entitlements` + safe `pricing` config (no secret flags).

---

## 5. Manual Grants & Admin Operations
- Manual Pro grants (SQL/admin tooling) must write `subscriptions` as `service_role` with `plan='pro'`, `status='active'`, and a **future** `current_period_end` (plus `billing_cycle`/`provider` as appropriate). Without a valid future `current_period_end`, the row evaluates to Free.
- Admin metrics require the target user's `profiles.role = 'admin'` (set via service role; client requests cannot change `role` because of the trigger in migration 4).

---

## 6. Indian Regulatory & Commercial Review Flags

Before enabling live paid subscriptions commercially in India, obtain professional legal/tax review for:
- **RBI Recurring Payment / E-Mandate Rules:** pre-debit notifications, UPI AutoPay / card mandate limits, cancellation links.
- **Consumer Protection (E-Commerce) Rules, 2020 & Dark Patterns Guidelines:** clear total price, renewal frequency, cancellation mechanism, refund policy disclosure.
- **Digital Personal Data Protection (DPDP) Act, 2023:** explicit consent, grievance officer contact details, data deletion workflows.
- **GST / Tax Registration:** applicable GST treatment on digital SaaS subscriptions.

---

## 7. Not Implemented
- Invoices/receipts, GST tax handling, automated refunds, plan upgrade/downgrade proration, pause/resume, dunning email sequences, and a billing admin UI.
- Live payment activation (intentionally disabled pending owner approval).
