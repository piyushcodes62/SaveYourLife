import { useEffect, useState } from 'react';
import {
  AlertTriangle, Check, CreditCard, Loader2, ShieldCheck, Sparkles,
} from 'lucide-react';
import { useAuth } from '@/lib/auth';
import { trackLifecycleEvent } from '@/lib/sync';
import type { PricingConfig } from '@/lib/types';
import { Alert, Badge, Button, Modal, Segmented } from '@/components/ui';

const FREE_FEATURES = [
  'Daily nutrition & macro dashboard',
  'Food search, barcode & label OCR',
  'Water, weight, sleep & step tracking',
  '14-day progress history',
  'AI Coach (up to 5 chats / day)',
];

const PRO_FEATURES = [
  'Everything in Free',
  'Up to 365-day nutrition & weight history',
  'Personalized diet & allergen meal planner',
  'Saved meals & custom foods library',
  'Weekly & monthly CSV analytics exports',
  'AI Coach (up to 50 chats / day)',
];

export default function PricingModal({
  open,
  onClose,
}: {
  open: boolean;
  onClose: () => void;
}) {
  const { session, entitlements, refreshEntitlements } = useAuth();
  const [cycle, setCycle] = useState<'monthly' | 'annual'>('annual');
  const [pricing, setPricing] = useState<PricingConfig>({
    currency: 'INR',
    monthlyPriceInr: 29,
    annualPriceInr: 199,
    paymentsEnabled: false,
    provider: 'razorpay',
  });
  const [busy, setBusy] = useState(false);
  const [feedback, setFeedback] = useState<{ tone: 'info' | 'error'; text: string } | null>(null);

  useEffect(() => {
    if (!open) return;
    setFeedback(null);
    void fetch('/api/billing?action=config', { credentials: 'same-origin' })
      .then((r) => (r.ok ? r.json() : null))
      .then((cfg: PricingConfig | null) => {
        if (cfg && typeof cfg.monthlyPriceInr === 'number') setPricing(cfg);
      })
      .catch(() => {});
  }, [open]);

  const handleCheckout = async () => {
    setFeedback(null);
    if (!session || session.isDemo) {
      setFeedback({
        tone: 'error',
        text: 'Create and verify a real account before subscribing to SaveYourLife Pro.',
      });
      return;
    }
    setBusy(true);
    trackLifecycleEvent('checkout_initiated', { cycle });
    try {
      const res = await fetch('/api/billing?action=create-checkout', {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ billingCycle: cycle }),
      });
      const data = (await res.json()) as {
        error?: string;
        code?: string;
        checkoutUrl?: string;
      };
      if (!res.ok) {
        setFeedback({
          tone: 'error',
          text: data.error || 'Checkout is unavailable right now. No charge was made.',
        });
        return;
      }
      if (data.checkoutUrl) {
        window.open(data.checkoutUrl, '_blank', 'noopener,noreferrer');
        setFeedback({
          tone: 'info',
          text: 'Checkout opened in a new tab. Pro features unlock automatically after webhook confirmation.',
        });
      }
    } catch {
      setFeedback({ tone: 'error', text: 'Could not reach billing service.' });
    } finally {
      setBusy(false);
    }
  };

  const handleCancel = async () => {
    setBusy(true);
    setFeedback(null);
    try {
      const res = await fetch('/api/billing?action=cancel', {
        method: 'POST',
        credentials: 'same-origin',
      });
      const data = (await res.json()) as { error?: string; message?: string };
      if (!res.ok) {
        setFeedback({ tone: 'error', text: data.error || 'Could not cancel subscription.' });
        return;
      }
      trackLifecycleEvent('subscription_cancelled');
      await refreshEntitlements();
      setFeedback({ tone: 'info', text: data.message || 'Auto-renewal cancelled.' });
    } catch {
      setFeedback({ tone: 'error', text: 'Network error while cancelling subscription.' });
    } finally {
      setBusy(false);
    }
  };

  const isPro = entitlements.plan === 'pro';
  const price = cycle === 'annual' ? pricing.annualPriceInr : pricing.monthlyPriceInr;
  const checkoutLocked = !pricing.paymentsEnabled;
  const savingsPct =
    pricing.monthlyPriceInr > 0
      ? Math.max(0, Math.round((1 - pricing.annualPriceInr / (pricing.monthlyPriceInr * 12)) * 100))
      : 0;

  return (
    <Modal open={open} onClose={onClose} labelledBy="pricing-title" closeLabel="Close pricing" size="xl">
      <div className="space-y-5 p-5 sm:p-7">
        {/* Header */}
        <div className="pr-8">
          <div className="flex items-center gap-3">
            <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-2xl border border-primary-soft2 bg-primary-soft text-primary-text">
              <Sparkles className="h-5 w-5" />
            </span>
            <div>
              <h2 id="pricing-title" className="font-display text-lg font-extrabold text-ink sm:text-xl">
                SaveYourLife Plans
              </h2>
              <p className="mt-0.5 text-xs leading-relaxed text-muted">
                Start free forever. Upgrade to Pro for deeper analytics, meal planning, and higher AI coach limits.
              </p>
            </div>
          </div>
        </div>

        {/* Current status strip */}
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-line bg-surface2 px-3.5 py-2.5 text-xs">
          <span className="text-muted">Current status</span>
          <div className="flex flex-wrap items-center gap-2">
            {session?.isDemo && <Badge tone="warning">Demo sandbox</Badge>}
            <Badge tone={isPro ? 'brand' : 'neutral'}>{isPro ? 'Pro plan active' : 'Free plan active'}</Badge>
            <Badge tone="outline">Proposed launch pricing</Badge>
          </div>
        </div>

        {/* Billing cycle toggle */}
        <div className="mx-auto w-full max-w-md">
          <Segmented
            ariaLabel="Billing cycle"
            value={cycle}
            onChange={setCycle}
            options={[
              { value: 'monthly', label: `Monthly · ₹${pricing.monthlyPriceInr}` },
              { value: 'annual', label: `Annual · ₹${pricing.annualPriceInr}` },
            ]}
          />
          <p className="mt-1.5 text-center text-[11px] text-muted">
            {savingsPct > 0
              ? `Annual billing saves about ${savingsPct}% compared with 12 monthly payments.`
              : 'Annual billing is charged once per year.'}
          </p>
        </div>

        <div className="grid gap-4 sm:grid-cols-2">
          {/* FREE */}
          <section
            aria-label="Free plan"
            className={`flex flex-col rounded-2xl border p-5 ${
              !isPro ? 'border-primary-soft2 bg-surface2/70' : 'border-line bg-surface'
            }`}
          >
            <div className="flex items-center justify-between gap-2">
              <h3 className="font-display text-base font-extrabold text-ink">Free</h3>
              {!isPro ? <Badge tone="brand">Current plan</Badge> : <Badge tone="neutral">Basic access</Badge>}
            </div>
            <p className="mt-3 flex items-baseline gap-1.5">
              <span className="font-display text-3xl font-extrabold tracking-tight text-ink">₹0</span>
              <span className="text-xs text-muted">/ forever</span>
            </p>
            <ul className="mt-4 flex-1 space-y-2.5 text-xs text-ink2">
              {FREE_FEATURES.map((item) => (
                <li key={item} className="flex items-start gap-2">
                  <Check className="mt-0.5 h-3.5 w-3.5 shrink-0 text-primary" />
                  <span>{item}</span>
                </li>
              ))}
            </ul>
            <div className="mt-5 rounded-xl border border-line bg-surface px-3 py-2.5 text-center text-xs font-semibold text-muted">
              Core tracking is free forever
            </div>
          </section>

          {/* PRO */}
          <section
            aria-label="Pro plan"
            className="relative flex flex-col overflow-hidden rounded-2xl border-2 border-primary bg-surface p-5 shadow-soft"
          >
            <div className="flex items-center justify-between gap-2">
              <h3 className="flex items-center gap-1.5 font-display text-base font-extrabold text-ink">
                <Sparkles className="h-4 w-4 text-primary" /> Pro
              </h3>
              {isPro ? <Badge tone="success">Active</Badge> : <Badge tone="brand">Recommended</Badge>}
            </div>
            <p className="mt-3 flex items-baseline gap-1.5">
              <span className="font-display text-3xl font-extrabold tracking-tight text-ink">₹{price}</span>
              <span className="text-xs text-muted">/ {cycle === 'annual' ? 'year' : 'month'}</span>
            </p>
            {cycle === 'monthly' && (
              <p className="mt-1 text-[11px] text-muted">Or ₹{pricing.annualPriceInr}/year with annual billing.</p>
            )}
            <ul className="mt-4 flex-1 space-y-2.5 text-xs text-ink2">
              {PRO_FEATURES.map((item) => (
                <li key={item} className="flex items-start gap-2">
                  <Check className="mt-0.5 h-3.5 w-3.5 shrink-0 text-primary" />
                  <span>{item}</span>
                </li>
              ))}
            </ul>

            {isPro ? (
              <div className="mt-5 space-y-2 border-t border-line pt-4">
                <p className="text-xs text-ink2">
                  {entitlements.cancelAtPeriodEnd
                    ? `Cancels on ${entitlements.currentPeriodEnd?.slice(0, 10) || 'period end'}`
                    : `Renews on ${entitlements.currentPeriodEnd?.slice(0, 10) || 'next cycle'}`}
                </p>
                {!entitlements.cancelAtPeriodEnd && (
                  <Button
                    type="button"
                    variant="dangerSoft"
                    fullWidth
                    loading={busy}
                    onClick={() => void handleCancel()}
                  >
                    Cancel auto-renewal
                  </Button>
                )}
              </div>
            ) : (
              <div className="mt-5 space-y-2 border-t border-line pt-4">
                <Button
                  type="button"
                  fullWidth
                  loading={busy}
                  disabled={busy || checkoutLocked}
                  onClick={() => void handleCheckout()}
                  leftIcon={checkoutLocked ? <AlertTriangle className="h-4 w-4" /> : <CreditCard className="h-4 w-4" />}
                  aria-describedby={checkoutLocked ? 'checkout-pending-note' : undefined}
                >
                  {checkoutLocked
                    ? 'Upgrade to Pro · Pending approval'
                    : `Subscribe to Pro · ₹${price}`}
                </Button>
                <p className="text-center text-[11px] leading-relaxed text-muted">
                  {session?.isDemo
                    ? 'Demo sandbox cannot subscribe — create a verified account first.'
                    : 'You will be redirected to the payment provider when checkout is enabled.'}
                </p>
              </div>
            )}
          </section>
        </div>

        {checkoutLocked && (
          <Alert tone="warning" title="Live payment checkout is currently disabled" role="status">
            <span id="checkout-pending-note">
              Proposed pricing (₹{pricing.monthlyPriceInr}/mo, ₹{pricing.annualPriceInr}/yr) is configurable. Pro
              entitlements are enforced strictly server-side and never unlocked without verified webhook confirmation.
            </span>
          </Alert>
        )}

        {feedback && (
          <div aria-live="polite">
            <Alert tone={feedback.tone === 'error' ? 'danger' : 'info'}>{feedback.text}</Alert>
          </div>
        )}

        <div className="flex flex-col gap-2 border-t border-line pt-4 text-[11px] leading-relaxed text-muted sm:flex-row sm:items-center sm:justify-between">
          <p className="flex items-start gap-1.5">
            <ShieldCheck className="mt-0.5 h-3.5 w-3.5 shrink-0 text-primary-text" />
            Recurring billing renews automatically at the selected cycle until cancelled. Cancel anytime; access
            continues through the paid period.
          </p>
        </div>
        {busy && (
          <span className="sr-only" role="status">
            <Loader2 className="inline h-3 w-3 animate-spin" /> Processing billing request
          </span>
        )}
      </div>
    </Modal>
  );
}
