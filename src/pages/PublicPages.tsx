import { useEffect, useState, type ReactNode } from 'react';
import {
  AlertTriangle,
  ArrowDown,
  ArrowRight,
  ArrowUpRight,
  Barcode,
  Calculator,
  Check,
  CheckCircle2,
  ChevronDown,
  CircleHelp,
  Download,
  Droplets,
  FileText,
  Footprints,
  Info,
  LayoutDashboard,
  Leaf,
  LineChart,
  Mail,
  Menu,
  Minus,
  Moon,
  Scale,
  ScanLine,
  Search,
  ShieldCheck,
  Sparkles,
  Utensils,
  X,
  type LucideIcon,
} from 'lucide-react';
import { useAuth } from '@/lib/auth';
import GalaxyBackdrop from '@/components/GalaxyBackdrop';
import type { PricingConfig } from '@/lib/types';
import {
  Alert,
  Badge,
  BrandMark,
  Button,
  Card,
  Segmented,
  type BadgeTone,
} from '@/components/ui';

export type PublicRoute =
  | 'home'
  | 'features'
  | 'pricing'
  | 'about'
  | 'faq'
  | 'contact'
  | 'privacy'
  | 'terms'
  | 'disclaimer';

type BillingCycle = 'monthly' | 'annual';

const NAV_ITEMS: { id: PublicRoute; label: string }[] = [
  { id: 'home', label: 'Home' },
  { id: 'features', label: 'Features' },
  { id: 'pricing', label: 'Pricing' },
  { id: 'about', label: 'About' },
  { id: 'faq', label: 'FAQ' },
  { id: 'contact', label: 'Contact' },
];

const TRUST_POINTS: { icon: LucideIcon; title: string; text: string }[] = [
  {
    icon: ShieldCheck,
    title: 'Honest data labels',
    text: 'Verified, estimated, and unavailable nutrients are marked clearly before you log a food.',
  },
  {
    icon: ScanLine,
    title: 'On-device label OCR',
    text: 'Nutrition label photos are read locally in your browser, then left editable for review.',
  },
  {
    icon: Download,
    title: 'Portable by design',
    text: 'Export your complete records as JSON, re-sync local data, or delete your account from Settings.',
  },
];

const FEATURES: {
  icon: LucideIcon;
  title: string;
  text: string;
  badge: string;
  tone: BadgeTone;
}[] = [
  {
    icon: Search,
    title: 'Log food your way',
    text: 'Search curated local foods and community databases, scan a barcode, or enter a homemade meal manually in seconds.',
    badge: 'Free',
    tone: 'neutral',
  },
  {
    icon: ScanLine,
    title: 'Label Check with on-device OCR',
    text: 'Photograph or upload a nutrition label. Nutrients are extracted locally, graded instantly, and stay editable before you log them.',
    badge: 'Free',
    tone: 'neutral',
  },
  {
    icon: LayoutDashboard,
    title: 'One calm view of the whole day',
    text: 'Calories, macros, fiber, water, weight, steps, sleep, and workouts live together on a dashboard built around priorities.',
    badge: 'Free',
    tone: 'neutral',
  },
  {
    icon: Calculator,
    title: 'Transparent, formula-based targets',
    text: 'Targets use published equations — Mifflin-St Jeor BMR, PAL multipliers, ISSN protein ranges, IOM fiber, WHO sugar and sodium limits, and EFSA hydration.',
    badge: 'Free',
    tone: 'neutral',
  },
  {
    icon: Sparkles,
    title: 'A coach that respects boundaries',
    text: 'Ask practical questions with meal context only if you opt in. Quotas are enforced server-side: 5 chats a day on Free, 50 on Pro.',
    badge: 'Free + Pro',
    tone: 'brand',
  },
  {
    icon: LineChart,
    title: 'Progress that goes deeper on Pro',
    text: 'Review 14 days of history on Free or up to 365 days on Pro, with personalized meal planning, saved foods, and CSV analytics exports.',
    badge: 'Pro',
    tone: 'info',
  },
];

const FREE_FEATURES = [
  'Daily nutrition & macro dashboard',
  'Food search, barcode & label OCR',
  'Water, weight, sleep & step tracking',
  '14-day progress history',
  'AI Coach (up to 5 chats / day)',
];

const FREE_HIGHLIGHTS = [
  'Daily calories, macros & micros',
  'Food search, barcodes & label OCR',
  'Water, steps, sleep & weigh-ins',
  '14 days of progress history',
  'AI Coach — 5 chats a day',
];

const PRO_FEATURES = [
  'Everything in Free',
  'Up to 365-day nutrition & weight history',
  'Personalized diet & allergen meal planner',
  'Saved meals & custom foods library',
  'Weekly & monthly CSV analytics exports',
  'AI Coach (up to 50 chats / day)',
];

const PRO_HIGHLIGHTS = [
  'Everything in Free',
  'History up to 365 days',
  'Personalized meal planner',
  'Saved meals & custom foods',
  'CSV analytics report exports',
  'AI Coach — 50 chats a day',
];

const COMPARISON_ROWS: { feature: string; free: boolean | string; pro: boolean | string }[] = [
  { feature: 'Daily calorie & macro dashboard', free: true, pro: true },
  { feature: 'Food search, barcode scan & label OCR', free: true, pro: true },
  { feature: 'Water, weight, steps & sleep tracking', free: true, pro: true },
  { feature: 'AI Wellness Coach', free: '5 chats / day', pro: '50 chats / day' },
  { feature: 'Progress history', free: '14 days', pro: 'Up to 365 days' },
  { feature: 'Personalized meal planner', free: false, pro: true },
  { feature: 'Saved meals & custom foods library', free: false, pro: true },
  { feature: 'CSV analytics report export', free: false, pro: true },
  { feature: 'JSON data export & account deletion', free: true, pro: true },
];

const FAQ_ITEMS: { q: string; a: string }[] = [
  {
    q: 'Is SaveYourLife a medical app?',
    a: 'No. SaveYourLife provides informational wellness and nutrition tracking only. It does not diagnose, treat, or cure any medical condition, and its targets, grades, and coach replies are estimates rather than clinical advice.',
  },
  {
    q: 'Can I use SaveYourLife for free?',
    a: 'Yes. The Free plan (₹0) includes daily calorie and macro tracking, food search, barcode and label OCR scanning, water, weight, sleep and step tracking, 14-day progress history, and 5 AI coach chats per day.',
  },
  {
    q: 'How is my data stored and protected?',
    a: 'When configured, registered accounts authenticate through Supabase Auth with HttpOnly cookies and Row Level Security in PostgreSQL, alongside a local browser cache for responsiveness. Demo mode stays in local browser storage. You can export your data or delete your account from Settings.',
  },
  {
    q: 'What happens if a food has missing nutrients?',
    a: 'Foods from community databases or OCR labels show a clear provenance label. Unreported fields are marked unavailable, displayed as “—” rather than guessed, and counted as 0 in totals so you can verify values before logging.',
  },
  {
    q: 'How accurate are calorie and macro targets?',
    a: 'Targets are estimates calculated from published equations using the age, sex, height, weight, activity level, and goal you enter. They are starting points for awareness, not prescriptions. Consult a qualified physician or registered dietitian before making major dietary changes.',
  },
  {
    q: 'Does the AI Coach receive my meal logs?',
    a: 'Only when you explicitly enable meal context sharing for the coach. Otherwise the coach runs locally without sending meal logs to an external AI provider. You can change this choice at any time from the coach panel or Settings.',
  },
  {
    q: 'How do barcode and label scanning work?',
    a: 'Barcode lookups query Open Food Facts and, when configured on the server, USDA FoodData Central through a proxy that keeps API keys private. Nutrition label photos are processed on-device with Tesseract OCR; the first scan may take a little longer while language assets load.',
  },
  {
    q: 'Does SaveYourLife work offline?',
    a: 'The app is local-first, so your browser cache keeps your logs available. For signed-in accounts, changes made while offline are queued in a per-account outbox and retried while the app is open. Background sync and reminders do not run once the tab is closed.',
  },
];

const PRICING_FAQS: { q: string; a: string }[] = [
  {
    q: 'Is checkout live right now?',
    a: 'Live checkout is disabled by default and is only enabled after the project owner configures and approves billing. Pricing shown here is proposed launch pricing. No payment is collected on this public page, and Pro access is never granted without verified server-side confirmation.',
  },
  {
    q: 'What do Free and Pro cost?',
    a: 'Free is ₹0 forever. Pro is proposed at ₹29 per month or ₹199 per year (about ₹17 per month on annual billing, roughly 43% less than 12 monthly payments).',
  },
  {
    q: 'How will cancellation work once billing is live?',
    a: 'Pro will renew automatically at the selected cycle until cancelled. You will be able to cancel auto-renewal inside Settings and keep Pro access through the end of the paid period. Refund and recurring-payment terms require legal review before commercial launch.',
  },
  {
    q: 'Can I try the app without paying or creating an account?',
    a: 'Yes. The live demo loads a local sandbox profile with illustrative food and activity history. Everything stays in your browser and you can reset it from Settings.',
  },
];

/* -------------------------------------------------------------------------- */
/*  Shared public UI pieces                                                   */
/* -------------------------------------------------------------------------- */

function FaqItem({ q, a }: { q: string; a: string }) {
  return (
    <details className="group rounded-2xl border border-line bg-surface px-5 py-4 shadow-card open:shadow-soft">
      <summary className="flex cursor-pointer list-none items-center justify-between gap-4 text-left font-display text-sm font-bold leading-snug text-ink sm:text-base">
        {q}
        <ChevronDown
          className="h-4 w-4 shrink-0 text-muted transition-transform duration-200 group-open:rotate-180"
          aria-hidden="true"
        />
      </summary>
      <p className="mt-3 pr-4 text-sm leading-relaxed text-ink2">{a}</p>
    </details>
  );
}

function LegalPage({
  icon: Icon,
  title,
  description,
  children,
}: {
  icon: LucideIcon;
  title: string;
  description: string;
  children: ReactNode;
}) {
  return (
    <div className="mx-auto max-w-3xl px-4 py-12 sm:px-6 sm:py-16">
      <div className="mb-8">
        <span className="mb-4 inline-flex h-12 w-12 items-center justify-center rounded-2xl border border-primary-soft2 bg-primary-soft text-primary-text">
          <Icon className="h-5 w-5" />
        </span>
        <h1 className="font-display text-3xl font-extrabold tracking-tight text-ink sm:text-4xl">{title}</h1>
        <p className="mt-3 text-base leading-relaxed text-muted">{description}</p>
        <p className="mt-2 text-xs font-semibold text-faint">Last updated: December 2026</p>
      </div>
      <Card className="space-y-7 p-6 sm:p-8">{children}</Card>
    </div>
  );
}

function LegalSection({ heading, children }: { heading: string; children: ReactNode }) {
  return (
    <section className="space-y-2.5">
      <h2 className="font-display text-lg font-bold text-ink">{heading}</h2>
      <div className="space-y-2.5 text-sm leading-7 text-ink2">{children}</div>
    </section>
  );
}

/* -------------------------------------------------------------------------- */
/*  Dashboard preview (truthful, illustrative product UI)                     */
/* -------------------------------------------------------------------------- */

function DashboardPreview() {
  const radius = 40;
  const circumference = 2 * Math.PI * radius;
  const progress = 0.676;
  const macros = [
    { label: 'Protein', value: '96 / 130g', pct: 74, bar: 'bg-protein' },
    { label: 'Carbs', value: '148 / 230g', pct: 64, bar: 'bg-carbs' },
    { label: 'Fat', value: '42 / 65g', pct: 65, bar: 'bg-fat' },
  ];

  return (
    <figure className="relative isolate">
      <div
        className="pointer-events-none absolute -inset-5 -z-10 rounded-[40px] bg-[radial-gradient(circle_at_55%_38%,rgba(139,92,246,0.42),rgba(225,29,72,0.18)_46%,transparent_72%)]"
        aria-hidden="true"
      />
      <div className="overflow-hidden rounded-[28px] border border-line bg-surface shadow-float">
        <div className="flex items-center justify-between gap-2 border-b border-line bg-surface2 px-3.5 py-2.5">
          <div className="flex items-center gap-1.5" aria-hidden="true">
            <span className="h-2.5 w-2.5 rounded-full bg-danger/70" />
            <span className="h-2.5 w-2.5 rounded-full bg-warn/70" />
            <span className="h-2.5 w-2.5 rounded-full bg-success/70" />
          </div>
          <span className="truncate rounded-lg border border-line bg-surface px-2.5 py-1 text-[11px] font-medium text-muted">
            SaveYourLife · Today
          </span>
          <Badge tone="outline">Product preview</Badge>
        </div>

        <div className="grid md:grid-cols-[140px_minmax(0,1fr)]" aria-hidden="true">
          <div className="hidden flex-col border-r border-line bg-surface2/60 p-3 md:flex">
            <div className="flex items-center gap-2 px-1.5 py-1">
              <BrandMark className="h-7 w-7 rounded-lg" iconClassName="h-3.5 w-3.5" />
              <span className="font-display text-xs font-extrabold tracking-tight text-ink">SaveYourLife</span>
            </div>
            <div className="mt-4 space-y-1">
              {[
                { label: 'Today', icon: LayoutDashboard, active: true },
                { label: 'Add Food', icon: Barcode },
                { label: 'Label Check', icon: ScanLine },
                { label: 'Progress', icon: LineChart },
              ].map((item) => (
                <div
                  key={item.label}
                  className={`flex items-center gap-2 rounded-lg px-2 py-1.5 text-[11px] font-semibold ${
                    item.active ? 'bg-primary-soft text-primary-text' : 'text-muted'
                  }`}
                >
                  <item.icon className="h-3.5 w-3.5" />
                  {item.label}
                </div>
              ))}
            </div>
            <div className="mt-auto rounded-xl border border-line bg-surface p-2.5">
              <div className="flex items-center justify-between gap-1">
                <span className="text-[11px] font-bold text-ink">Free plan</span>
                <span className="rounded-full bg-primary-soft px-1.5 py-0.5 text-[11px] font-bold text-primary-text">
                  ₹0
                </span>
              </div>
              <p className="mt-1 text-[11px] leading-snug text-muted">Core tracking, free forever.</p>
            </div>
          </div>

          <div className="space-y-3 p-3.5 sm:p-4">
            <div className="flex items-start justify-between gap-2">
              <div>
                <p className="font-display text-sm font-extrabold tracking-tight text-ink sm:text-base">
                  Good morning, Alex
                </p>
                <p className="mt-0.5 text-[11px] text-muted">Illustrative values · Balanced day</p>
              </div>
              <span className="inline-flex items-center gap-1 rounded-full border border-primary-soft2 bg-primary-soft px-2 py-1 text-[11px] font-bold text-primary-text">
                <Sparkles className="h-3 w-3" /> Coach
              </span>
            </div>

            <div className="rounded-2xl border border-line bg-surface2/70 p-3">
              <div className="flex items-center gap-3.5">
                <div className="relative h-[92px] w-[92px] shrink-0">
                  <svg viewBox="0 0 100 100" className="h-full w-full -rotate-90">
                    <circle
                      cx="50"
                      cy="50"
                      r={radius}
                      fill="none"
                      stroke="rgb(var(--c-surface-3))"
                      strokeWidth="8"
                    />
                    <circle
                      cx="50"
                      cy="50"
                      r={radius}
                      fill="none"
                      stroke="rgb(var(--c-primary))"
                      strokeWidth="8"
                      strokeLinecap="round"
                      strokeDasharray={circumference}
                      strokeDashoffset={circumference * (1 - progress)}
                    />
                  </svg>
                  <div className="absolute inset-0 flex flex-col items-center justify-center">
                    <span className="font-display text-lg font-extrabold leading-none tabular-nums text-ink">
                      1,420
                    </span>
                    <span className="mt-0.5 text-[11px] font-medium text-muted">of 2,100 kcal</span>
                  </div>
                </div>
                <div className="min-w-0 flex-1 space-y-2.5">
                  {macros.map((m) => (
                    <div key={m.label}>
                      <div className="mb-1 flex items-center justify-between gap-2 text-[11px]">
                        <span className="font-semibold text-ink2">{m.label}</span>
                        <span className="tabular-nums text-muted">{m.value}</span>
                      </div>
                      <div className="h-1.5 overflow-hidden rounded-full bg-surface3">
                        <div className={`h-full rounded-full ${m.bar}`} style={{ width: `${m.pct}%` }} />
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            </div>

            <div className="grid grid-cols-3 gap-2">
              {[
                { icon: Droplets, label: 'Water', value: '1.75 L', sub: 'of 2.5 L', color: 'text-water' },
                { icon: Footprints, label: 'Steps', value: '7,420', sub: 'of 10,000', color: 'text-primary-text' },
                { icon: Moon, label: 'Sleep', value: '7.5 h', sub: 'last night', color: 'text-sleep' },
              ].map((stat) => (
                <div key={stat.label} className="rounded-xl border border-line bg-surface p-2.5">
                  <div className="flex items-center gap-1 text-[11px] font-semibold text-muted">
                    <stat.icon className={`h-3.5 w-3.5 ${stat.color}`} />
                    {stat.label}
                  </div>
                  <p className="mt-1 font-display text-sm font-extrabold tabular-nums text-ink">{stat.value}</p>
                  <p className="text-[11px] text-faint">{stat.sub}</p>
                </div>
              ))}
            </div>

            <div className="rounded-2xl border border-line bg-surface p-3">
              <div className="flex items-center justify-between gap-2">
                <span className="text-[11px] font-bold uppercase tracking-[0.12em] text-muted">Recent meals</span>
                <span className="rounded-full border border-line bg-surface2 px-2 py-0.5 text-[11px] font-semibold text-muted">
                  2 logged
                </span>
              </div>
              <div className="mt-2 space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <div className="flex min-w-0 items-center gap-2">
                    <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-primary-soft text-primary-text">
                      <Utensils className="h-3.5 w-3.5" />
                    </span>
                    <div className="min-w-0">
                      <p className="truncate text-xs font-bold text-ink">Paneer bhurji &amp; roti</p>
                      <p className="text-[11px] text-muted">Lunch · 1 serving</p>
                    </div>
                  </div>
                  <div className="flex shrink-0 items-center gap-1.5">
                    <Badge tone="success">Verified</Badge>
                    <span className="text-[11px] font-bold tabular-nums text-ink">420</span>
                  </div>
                </div>
                <div className="flex items-center justify-between gap-2">
                  <div className="flex min-w-0 items-center gap-2">
                    <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-warn-soft text-warn-text">
                      <Utensils className="h-3.5 w-3.5" />
                    </span>
                    <div className="min-w-0">
                      <p className="truncate text-xs font-bold text-ink">Masala oats bowl</p>
                      <p className="text-[11px] text-muted">Breakfast · 1 bowl</p>
                    </div>
                  </div>
                  <div className="flex shrink-0 items-center gap-1.5">
                    <Badge tone="warning">Estimated</Badge>
                    <span className="text-[11px] font-bold tabular-nums text-ink">310</span>
                  </div>
                </div>
              </div>
            </div>
          </div>
        </div>
      </div>
      <figcaption className="mt-3 flex items-start gap-2 px-1 text-xs leading-relaxed text-muted">
        <Info className="mt-0.5 h-3.5 w-3.5 shrink-0 text-primary-text" aria-hidden="true" />
        <span>
          A preview of the Today workspace with illustrative values. Your real targets are calculated from your own
          profile after onboarding.
        </span>
      </figcaption>
    </figure>
  );
}

/* -------------------------------------------------------------------------- */
/*  Landing page                                                              */
/* -------------------------------------------------------------------------- */

function LandingPage({
  onNavigate,
  onOpenAuth,
  onDemo,
}: {
  onNavigate: (r: PublicRoute) => void;
  onOpenAuth: (mode?: 'login' | 'register') => void;
  onDemo: () => void;
}) {
  const iconTone = (index: number) =>
    index % 2 === 1
      ? 'border-danger-line bg-danger-soft text-danger-text'
      : 'border-primary-soft2 bg-primary-soft text-primary-text';

  return (
    <div className="relative isolate">
      <GalaxyBackdrop />

      {/* Hero */}
      <section className="relative overflow-hidden border-b border-line/70">
        <div className="relative mx-auto grid max-w-6xl items-center gap-12 px-4 pb-16 pt-12 sm:px-6 sm:pb-20 sm:pt-16 lg:grid-cols-[minmax(0,1.03fr)_minmax(0,0.97fr)] lg:gap-10 lg:pb-24 lg:pt-20">
          <div>
            <span className="inline-flex items-center gap-2 rounded-full border border-primary-soft2 bg-primary-soft/75 px-3 py-1.5 text-xs font-bold text-primary-text backdrop-blur-sm">
              <Sparkles className="h-3.5 w-3.5 text-[#fb7185]" aria-hidden="true" />
              Everyday nutrition &amp; habit tracking
            </span>
            <h1 className="mt-5 text-balance font-display text-[2.2rem] font-extrabold leading-[1.08] tracking-tight text-ink min-[420px]:text-[2.6rem] sm:text-5xl lg:text-[3.25rem]">
              Build Healthier Habits.{' '}
              <span className="text-aurora block">Understand Your Nutrition.</span>
            </h1>
            <p className="mt-5 max-w-xl text-pretty text-base leading-relaxed text-ink2 sm:text-lg">
              Track your food, monitor your progress and make everyday wellness simpler with SaveYourLife.
            </p>

            <div className="mt-7 flex flex-wrap items-center gap-3">
              <Button
                type="button"
                size="lg"
                onClick={() => onOpenAuth('register')}
                rightIcon={<ArrowRight className="h-4 w-4" aria-hidden="true" />}
              >
                Create free account
              </Button>
              <Button
                type="button"
                variant="secondary"
                size="lg"
                className="border-primary-soft2 bg-surface/80 backdrop-blur-sm hover:border-[#fb7185]/60"
                onClick={onDemo}
                leftIcon={<Sparkles className="h-4 w-4 text-[#fb7185]" aria-hidden="true" />}
              >
                Explore live demo
              </Button>
            </div>

            <div className="mt-5 flex flex-wrap items-center gap-x-5 gap-y-2 text-xs font-medium text-muted">
              <span className="inline-flex items-center gap-1.5">
                <Check className="h-4 w-4 text-primary-text" aria-hidden="true" /> Free plan forever
              </span>
              <span className="inline-flex items-center gap-1.5">
                <Check className="h-4 w-4 text-primary-text" aria-hidden="true" /> No card required
              </span>
              <a
                href="#how-it-works"
                className="inline-flex items-center gap-1.5 rounded-md font-semibold text-primary-text underline-offset-4 hover:text-[#fda4af] hover:underline"
              >
                See how it works <ArrowDown className="h-3.5 w-3.5" aria-hidden="true" />
              </a>
            </div>

            <p className="mt-6 max-w-lg text-xs leading-relaxed text-faint">
              Informational wellness guidance only — SaveYourLife is not a medical device and does not diagnose or treat
              conditions.
            </p>
          </div>

          <DashboardPreview />
        </div>
      </section>

      {/* Trust strip */}
      <section aria-label="Built on transparency" className="relative border-b border-line/70 bg-surface/50 backdrop-blur-md">
        <div className="mx-auto grid max-w-6xl gap-6 px-4 py-8 sm:px-6 md:grid-cols-3 md:gap-8">
          {TRUST_POINTS.map((point) => (
            <div key={point.title} className="flex items-start gap-3.5">
              <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-primary-soft2 bg-primary-soft text-primary-text">
                <point.icon className="h-[18px] w-[18px]" aria-hidden="true" />
              </span>
              <div>
                <h2 className="font-display text-sm font-bold text-ink">{point.title}</h2>
                <p className="mt-1 text-sm leading-relaxed text-muted">{point.text}</p>
              </div>
            </div>
          ))}
        </div>
      </section>

      <div className="relative mx-auto max-w-6xl space-y-20 px-4 py-16 sm:px-6 sm:py-20 lg:space-y-24">
        {/* Features */}
        <section id="features" className="scroll-mt-24" aria-labelledby="landing-features-heading">
          <div className="max-w-2xl">
            <p className="text-xs font-bold uppercase tracking-[0.16em] text-primary-text">Everything in one calm workspace</p>
            <h2
              id="landing-features-heading"
              className="mt-2 text-balance font-display text-3xl font-extrabold tracking-tight text-ink sm:text-4xl"
            >
              Built to make nutrition feel clear, not complicated.
            </h2>
            <p className="mt-3 text-base leading-relaxed text-muted">
              From the first meal you log to the trends you review weeks later, every screen is shaped around a few
              useful answers — without clutter or guilt.
            </p>
          </div>

          <div className="mt-8 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
            {FEATURES.map((feature, index) => (
              <Card key={feature.title} className="flex flex-col p-5 sm:p-6">
                <div className="flex items-start justify-between gap-3">
                  <span
                    className={`flex h-11 w-11 items-center justify-center rounded-2xl border ${iconTone(index)}`}
                  >
                    <feature.icon className="h-5 w-5" aria-hidden="true" />
                  </span>
                  <Badge tone={feature.tone}>{feature.badge}</Badge>
                </div>
                <h3 className="mt-4 font-display text-base font-bold leading-snug text-ink">{feature.title}</h3>
                <p className="mt-2 text-sm leading-relaxed text-muted">{feature.text}</p>
              </Card>
            ))}
          </div>
        </section>

        {/* How it works */}
        <section id="how-it-works" className="scroll-mt-24" aria-labelledby="how-it-works-heading">
          <div className="max-w-2xl">
            <p className="text-xs font-bold uppercase tracking-[0.16em] text-primary-text">How it works</p>
            <h2
              id="how-it-works-heading"
              className="mt-2 text-balance font-display text-3xl font-extrabold tracking-tight text-ink sm:text-4xl"
            >
              Three small steps, repeated at your own pace.
            </h2>
            <p className="mt-3 text-base leading-relaxed text-muted">
              No complicated setup and no perfect streak required. Start with one meal, then let the picture fill in.
            </p>
          </div>

          <ol className="mt-8 grid gap-4 md:grid-cols-3">
            {[
              {
                step: '01',
                icon: Barcode,
                title: 'Log in seconds',
                text: 'Search local and global foods, scan a barcode, photograph a nutrition label, or enter a homemade meal manually.',
                tags: ['Search', 'Barcode', 'Label OCR', 'Manual'],
              },
              {
                step: '02',
                icon: Calculator,
                title: 'Understand the numbers',
                text: 'See per-serving macros, scale your portion, check the safety grade, and read practical guidance for that specific product.',
                tags: ['Portion scaling', 'Grade A–E', 'Data provenance'],
              },
              {
                step: '03',
                icon: LineChart,
                title: 'Build your rhythm',
                text: 'Track water, steps, sleep, and weigh-ins, review weekly trends, and ask the coach for everyday ideas when you feel stuck.',
                tags: ['Daily dashboard', 'Progress charts', 'AI Coach'],
              },
            ].map((item, index) => (
              <li key={item.step}>
                <Card className="flex h-full flex-col p-5 sm:p-6">
                  <div className="flex items-center justify-between gap-3">
                    <span
                      className={`flex h-11 w-11 items-center justify-center rounded-2xl border ${iconTone(index)}`}
                    >
                      <item.icon className="h-5 w-5" aria-hidden="true" />
                    </span>
                    <span className="font-display text-3xl font-extrabold tracking-tight text-primary-soft2" aria-hidden="true">
                      {item.step}
                    </span>
                  </div>
                  <h3 className="mt-4 font-display text-lg font-bold text-ink">
                    <span className="sr-only">Step {Number(item.step)}: </span>
                    {item.title}
                  </h3>
                  <p className="mt-2 flex-1 text-sm leading-relaxed text-muted">{item.text}</p>
                  <div className="mt-4 flex flex-wrap gap-1.5 border-t border-line pt-4">
                    {item.tags.map((tag) => (
                      <span
                        key={tag}
                        className="rounded-full border border-line bg-surface2 px-2.5 py-1 text-[11px] font-semibold text-ink2"
                      >
                        {tag}
                      </span>
                    ))}
                  </div>
                </Card>
              </li>
            ))}
          </ol>
        </section>

        {/* Free vs Pro */}
        <section aria-labelledby="plans-preview-heading">
          <Card className="grid overflow-hidden p-0 lg:grid-cols-[0.88fr_1.12fr]">
            <div className="cosmic-band flex flex-col justify-between gap-6 p-7 text-forest-ink sm:p-9">
              <div>
                <p className="text-xs font-bold uppercase tracking-[0.16em] text-forest-ink/70">Free vs Pro</p>
                <h2
                  id="plans-preview-heading"
                  className="mt-2 text-balance font-display text-3xl font-extrabold tracking-tight text-forest-ink"
                >
                  Start free. Go deeper when you need to.
                </h2>
                <p className="mt-3 text-sm leading-relaxed text-forest-ink/80">
                  Core tracking stays free forever. Pro adds longer history, personalized meal planning, saved foods,
                  CSV reports, and a higher AI coach limit — planned at ₹29/month or ₹199/year.
                </p>
              </div>
              <div>
                <Button
                  type="button"
                  variant="onForestGhost"
                  onClick={() => onNavigate('pricing')}
                  rightIcon={<ArrowRight className="h-4 w-4" aria-hidden="true" />}
                >
                  Compare plans in detail
                </Button>
                <p className="mt-3 flex items-start gap-1.5 text-xs leading-relaxed text-forest-ink/70">
                  <Info className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                  Prices shown are proposed launch pricing in INR. Live checkout is not activated here.
                </p>
              </div>
            </div>

            <div className="grid gap-4 bg-surface p-6 sm:grid-cols-2 sm:p-8">
              <div className="flex flex-col rounded-2xl border border-line bg-surface2/60 p-5">
                <div className="flex items-center justify-between gap-2">
                  <h3 className="font-display text-base font-extrabold text-ink">Free</h3>
                  <Badge tone="neutral">₹0 forever</Badge>
                </div>
                <ul className="mt-4 flex-1 space-y-2.5">
                  {FREE_HIGHLIGHTS.map((item) => (
                    <li key={item} className="flex items-start gap-2 text-sm leading-snug text-ink2">
                      <Check className="mt-0.5 h-4 w-4 shrink-0 text-primary-text" aria-hidden="true" />
                      {item}
                    </li>
                  ))}
                </ul>
                <Button
                  type="button"
                  variant="secondary"
                  fullWidth
                  className="mt-5"
                  onClick={() => onOpenAuth('register')}
                >
                  Start free
                </Button>
              </div>

              <div className="flex flex-col rounded-2xl border-2 border-primary bg-surface p-5 shadow-soft">
                <div className="flex items-center justify-between gap-2">
                  <h3 className="flex items-center gap-1.5 font-display text-base font-extrabold text-ink">
                    <Sparkles className="h-4 w-4 text-primary-text" aria-hidden="true" /> Pro
                  </h3>
                  <Badge tone="brand">Proposed pricing</Badge>
                </div>
                <p className="mt-3 flex items-baseline gap-1.5">
                  <span className="font-display text-2xl font-extrabold tracking-tight text-ink">₹29</span>
                  <span className="text-xs text-muted">/ month</span>
                </p>
                <p className="text-xs text-muted">or ₹199 / year</p>
                <ul className="mt-4 flex-1 space-y-2.5">
                  {PRO_HIGHLIGHTS.map((item) => (
                    <li key={item} className="flex items-start gap-2 text-sm leading-snug text-ink2">
                      <Check className="mt-0.5 h-4 w-4 shrink-0 text-primary-text" aria-hidden="true" />
                      {item}
                    </li>
                  ))}
                </ul>
                <Button
                  type="button"
                  fullWidth
                  className="mt-5"
                  onClick={() => onOpenAuth('register')}
                  rightIcon={<ArrowRight className="h-4 w-4" aria-hidden="true" />}
                >
                  Create account to upgrade
                </Button>
              </div>
            </div>
          </Card>
        </section>

        {/* FAQ preview */}
        <section aria-labelledby="landing-faq-heading" className="grid gap-8 lg:grid-cols-[0.75fr_1.25fr]">
          <div>
            <p className="text-xs font-bold uppercase tracking-[0.16em] text-primary-text">Good to know</p>
            <h2
              id="landing-faq-heading"
              className="mt-2 font-display text-3xl font-extrabold tracking-tight text-ink"
            >
              Questions people ask before starting.
            </h2>
            <p className="mt-3 text-sm leading-relaxed text-muted">
              Clear answers about what SaveYourLife is, how it handles your data, and where its limits are.
            </p>
            <Button
              type="button"
              variant="secondary"
              className="mt-5"
              onClick={() => onNavigate('faq')}
              rightIcon={<ArrowRight className="h-4 w-4" aria-hidden="true" />}
            >
              View all FAQs
            </Button>
          </div>
          <div className="space-y-3">
            {FAQ_ITEMS.slice(0, 4).map((item) => (
              <FaqItem key={item.q} q={item.q} a={item.a} />
            ))}
          </div>
        </section>

        {/* Closing CTA */}
        <section className="cosmic-band relative overflow-hidden rounded-4xl px-6 py-10 text-forest-ink shadow-soft sm:px-10 sm:py-12">
          <div
            className="pointer-events-none absolute -right-20 -top-24 h-72 w-72 rounded-full border border-forest-ink/10"
            aria-hidden="true"
          />
          <div
            className="pointer-events-none absolute -bottom-28 right-24 h-64 w-64 rounded-full border border-forest-ink/10"
            aria-hidden="true"
          />
          <div className="relative grid items-center gap-7 lg:grid-cols-[minmax(0,1fr)_auto]">
            <div>
              <p className="text-xs font-bold uppercase tracking-[0.16em] text-forest-ink/70">Begin with one meal</p>
              <h2 className="mt-2 max-w-2xl text-balance font-display text-2xl font-extrabold tracking-tight text-forest-ink sm:text-3xl">
                A clearer picture of your health starts with one meal.
              </h2>
              <p className="mt-3 max-w-xl text-sm leading-relaxed text-forest-ink/80">
                Track what you eat, see how the day adds up, and build habits that fit real life — free to start, with
                no card required.
              </p>
            </div>
            <div className="flex flex-col gap-2.5 sm:flex-row lg:flex-col xl:flex-row">
              <Button
                type="button"
                variant="onForest"
                size="lg"
                onClick={() => onOpenAuth('register')}
                rightIcon={<ArrowRight className="h-4 w-4" aria-hidden="true" />}
              >
                Create free account
              </Button>
              <Button
                type="button"
                variant="onForestGhost"
                size="lg"
                onClick={onDemo}
                leftIcon={<Sparkles className="h-4 w-4" aria-hidden="true" />}
              >
                Try live demo
              </Button>
            </div>
          </div>
        </section>
      </div>
    </div>
  );
}

/* -------------------------------------------------------------------------- */
/*  Features page                                                             */
/* -------------------------------------------------------------------------- */

function FeaturesPage({ onOpenAuth, onDemo }: { onOpenAuth: (mode?: 'login' | 'register') => void; onDemo: () => void }) {
  return (
    <div className="mx-auto max-w-6xl space-y-14 px-4 py-12 sm:px-6 sm:py-16">
      <div className="max-w-2xl">
        <Badge tone="brand">
          <Sparkles className="h-3 w-3" aria-hidden="true" /> Features
        </Badge>
        <h1 className="mt-4 text-balance font-display text-3xl font-extrabold tracking-tight text-ink sm:text-4xl lg:text-5xl">
          Everything you need for everyday nutrition.
        </h1>
        <p className="mt-4 text-base leading-relaxed text-muted sm:text-lg">
          Simple free tracking for everyone, with Pro analytics and planning when you want to go deeper.
        </p>
        <div className="mt-6 flex flex-wrap gap-3">
          <Button
            type="button"
            onClick={() => onOpenAuth('register')}
            rightIcon={<ArrowRight className="h-4 w-4" aria-hidden="true" />}
          >
            Create free account
          </Button>
          <Button type="button" variant="secondary" onClick={onDemo} leftIcon={<Sparkles className="h-4 w-4 text-primary-text" aria-hidden="true" />}>
            Explore live demo
          </Button>
        </div>
      </div>

      <section aria-label="Feature list" className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
        {FEATURES.map((feature) => (
          <Card key={feature.title} className="flex flex-col p-5 sm:p-6">
            <div className="flex items-start justify-between gap-3">
              <span className="flex h-11 w-11 items-center justify-center rounded-2xl border border-primary-soft2 bg-primary-soft text-primary-text">
                <feature.icon className="h-5 w-5" aria-hidden="true" />
              </span>
              <Badge tone={feature.tone}>{feature.badge}</Badge>
            </div>
            <h2 className="mt-4 font-display text-base font-bold leading-snug text-ink">{feature.title}</h2>
            <p className="mt-2 text-sm leading-relaxed text-muted">{feature.text}</p>
          </Card>
        ))}
      </section>

      {/* Data provenance */}
      <section aria-labelledby="data-provenance-heading" className="space-y-5">
        <div className="max-w-2xl">
          <p className="text-xs font-bold uppercase tracking-[0.16em] text-primary-text">Clear data provenance</p>
          <h2 id="data-provenance-heading" className="mt-2 font-display text-2xl font-extrabold tracking-tight text-ink sm:text-3xl">
            You always know what kind of number you are looking at.
          </h2>
          <p className="mt-3 text-sm leading-relaxed text-muted">
            Nutrition databases vary in completeness. Instead of hiding gaps, SaveYourLife labels every food so you can
            judge how much to trust a value before logging it.
          </p>
        </div>
        <div className="grid gap-4 md:grid-cols-3">
          <Card className="space-y-3 p-5">
            <Badge tone="success">Verified</Badge>
            <h3 className="font-display text-base font-bold text-ink">Curated or reviewed values</h3>
            <p className="text-sm leading-relaxed text-muted">
              Curated local foods, saved foods, and label scans you have reviewed yourself. Even here, packaging can
              change — check the physical label when precision matters.
            </p>
          </Card>
          <Card className="space-y-3 p-5">
            <Badge tone="warning">Estimated</Badge>
            <h3 className="font-display text-base font-bold text-ink">Community entries with gaps</h3>
            <p className="text-sm leading-relaxed text-muted">
              Records from community databases that are missing a nutrient field or explicitly flagged as estimates.
              Values may vary with recipe, preparation, or brand.
            </p>
          </Card>
          <Card className="space-y-3 p-5">
            <Badge tone="outline">Unavailable</Badge>
            <h3 className="font-display text-base font-bold text-ink">Missing means missing</h3>
            <p className="text-sm leading-relaxed text-muted">
              Unreported nutrients appear as “—” and count as zero in totals. Nothing is silently invented to make a
              food look complete. You can still edit a manual entry with your own label values.
            </p>
          </Card>
        </div>
        <Alert tone="info" title="Informational heuristics, not lab testing">
          Safety grades, portion tips, and product instruction cards are generated from nutrition values using simple
          rules. They are educational prompts — not allergen certifications, lab analyses, or medical advice.
        </Alert>
      </section>

      {/* Free vs Pro link */}
      <Card className="flex flex-col items-start justify-between gap-5 p-6 sm:flex-row sm:items-center sm:p-8">
        <div className="max-w-2xl">
          <h2 className="font-display text-xl font-extrabold tracking-tight text-ink">Ready to see it with your own numbers?</h2>
          <p className="mt-1.5 text-sm leading-relaxed text-muted">
            Create a free account in under a minute, or open the live demo first and explore at your own pace.
          </p>
        </div>
        <div className="flex flex-wrap gap-2.5">
          <Button type="button" onClick={() => onOpenAuth('register')} rightIcon={<ArrowRight className="h-4 w-4" aria-hidden="true" />}>
            Get started free
          </Button>
          <Button type="button" variant="secondary" onClick={onDemo}>
            Open demo
          </Button>
        </div>
      </Card>
    </div>
  );
}

/* -------------------------------------------------------------------------- */
/*  Pricing page                                                              */
/* -------------------------------------------------------------------------- */

function ComparisonCell({ value }: { value: boolean | string }) {
  if (value === true) {
    return (
      <span className="inline-flex items-center justify-center">
        <Check className="h-4 w-4 text-primary-text" aria-hidden="true" />
        <span className="sr-only">Included</span>
      </span>
    );
  }
  if (value === false) {
    return (
      <span className="inline-flex items-center justify-center">
        <Minus className="h-4 w-4 text-faint" aria-hidden="true" />
        <span className="sr-only">Not included</span>
      </span>
    );
  }
  return <span className="text-xs font-semibold tabular-nums text-ink2 sm:text-sm">{value}</span>;
}

function PricingPage({
  billingCycle,
  setBillingCycle,
  billingCfg,
  onOpenAuth,
  onDemo,
}: {
  billingCycle: BillingCycle;
  setBillingCycle: (cycle: BillingCycle) => void;
  billingCfg: PricingConfig | null;
  onOpenAuth: (mode?: 'login' | 'register') => void;
  onDemo: () => void;
}) {
  const monthly = billingCfg?.monthlyPriceInr ?? 29;
  const annual = billingCfg?.annualPriceInr ?? 199;
  const price = billingCycle === 'annual' ? annual : monthly;
  const annualPerMonth = Math.round(annual / 12);
  const savingsPct = monthly > 0 ? Math.max(0, Math.round((1 - annual / (monthly * 12)) * 100)) : 0;
  const paymentsKnown = billingCfg !== null;
  const paymentsEnabled = billingCfg?.paymentsEnabled === true;
  const checkoutBadgeTone: BadgeTone = !paymentsKnown ? 'outline' : paymentsEnabled ? 'success' : 'warning';
  const checkoutBadgeLabel = !paymentsKnown
    ? 'Proposed pricing'
    : paymentsEnabled
      ? 'Checkout active in-app'
      : 'Checkout not yet activated';

  return (
    <div className="mx-auto max-w-6xl space-y-12 px-4 py-12 sm:px-6 sm:py-16">
      <div className="mx-auto max-w-2xl text-center">
        <Badge tone="brand">Plans &amp; pricing</Badge>
        <h1 className="mt-4 text-balance font-display text-3xl font-extrabold tracking-tight text-ink sm:text-4xl lg:text-5xl">
          Simple pricing for everyday wellness.
        </h1>
        <p className="mt-4 text-base leading-relaxed text-muted">
          Start free forever. Pro is planned at ₹{monthly}/month or ₹{annual}/year — clearly proposed launch pricing in
          INR, with no surprise charges.
        </p>
      </div>

      {/* Current status */}
      <Card className="flex flex-col gap-4 p-4 sm:flex-row sm:items-center sm:justify-between sm:px-5">
        <div className="flex items-start gap-3">
          <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-line bg-surface2 text-info-text">
            <Info className="h-[18px] w-[18px]" aria-hidden="true" />
          </span>
          <div>
            <p className="text-sm font-bold text-ink">Your status: Not signed in</p>
            <p className="mt-0.5 text-xs leading-relaxed text-muted">
              You are viewing public pricing. The Free plan is available to every account — no card required.
            </p>
          </div>
        </div>
        <div className="flex flex-wrap gap-2 sm:justify-end">
          <Badge tone="neutral">Guest</Badge>
          <Badge tone={checkoutBadgeTone}>{checkoutBadgeLabel}</Badge>
        </div>
      </Card>

      {/* Cycle switch */}
      <div className="mx-auto max-w-md">
        <Segmented<BillingCycle>
          ariaLabel="Billing cycle"
          value={billingCycle}
          onChange={setBillingCycle}
          options={[
            { value: 'monthly', label: `Monthly · ₹${monthly}` },
            { value: 'annual', label: `Annual · ₹${annual}` },
          ]}
        />
        <p className="mt-2 text-center text-xs text-muted">
          {billingCycle === 'annual'
            ? savingsPct > 0
              ? `Annual billing is about ₹${annualPerMonth}/month — roughly ${savingsPct}% less than 12 monthly payments.`
              : `Annual billing is about ₹${annualPerMonth}/month, billed once a year.`
            : `Switch to annual billing at ₹${annual}/year to save compared with 12 monthly payments.`}
        </p>
      </div>

      {/* Plan cards */}
      <div className="mx-auto grid max-w-4xl gap-5 md:grid-cols-2">
        <Card className="flex flex-col p-6 sm:p-7">
          <div className="flex items-center justify-between gap-2">
            <h2 className="font-display text-xl font-extrabold text-ink">Free</h2>
            <Badge tone="neutral">₹0 forever</Badge>
          </div>
          <p className="mt-1.5 text-sm text-muted">Core tracking to build daily awareness.</p>
          <p className="mt-5 flex items-baseline gap-1.5">
            <span className="font-display text-4xl font-extrabold tracking-tight text-ink">₹0</span>
            <span className="text-sm text-muted">/ forever</span>
          </p>
          <ul className="mt-5 flex-1 space-y-3">
            {FREE_FEATURES.map((item) => (
              <li key={item} className="flex items-start gap-2.5 text-sm leading-snug text-ink2">
                <span className="mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-primary-soft text-primary-text">
                  <Check className="h-3 w-3" aria-hidden="true" />
                </span>
                {item}
              </li>
            ))}
          </ul>
          <Button
            type="button"
            variant="secondary"
            size="lg"
            fullWidth
            className="mt-6"
            onClick={() => onOpenAuth('register')}
            rightIcon={<ArrowRight className="h-4 w-4" aria-hidden="true" />}
          >
            Start free
          </Button>
          <p className="mt-2.5 text-center text-xs text-muted">No card required.</p>
        </Card>

        <Card className="relative flex flex-col border-2 border-primary p-6 shadow-soft sm:p-7">
          <div className="flex items-center justify-between gap-2">
            <h2 className="flex items-center gap-1.5 font-display text-xl font-extrabold text-ink">
              <Sparkles className="h-4 w-4 text-primary-text" aria-hidden="true" /> Pro
            </h2>
            <Badge tone="brand">Recommended</Badge>
          </div>
          <p className="mt-1.5 text-sm text-muted">Deeper history, planning, and coaching.</p>
          <p className="mt-5 flex items-baseline gap-1.5">
            <span className="font-display text-4xl font-extrabold tracking-tight text-ink">₹{price}</span>
            <span className="text-sm text-muted">/ {billingCycle === 'annual' ? 'year' : 'month'}</span>
          </p>
          <p className="mt-1 text-xs text-muted">
            {billingCycle === 'annual'
              ? 'Billed annually. Proposed launch pricing.'
              : `Or ₹${annual}/year with annual billing. Proposed launch pricing.`}
          </p>
          <ul className="mt-5 flex-1 space-y-3">
            {PRO_FEATURES.map((item) => (
              <li key={item} className="flex items-start gap-2.5 text-sm leading-snug text-ink2">
                <span className="mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-primary-soft text-primary-text">
                  <Check className="h-3 w-3" aria-hidden="true" />
                </span>
                {item}
              </li>
            ))}
          </ul>
          <Button
            type="button"
            size="lg"
            fullWidth
            className="mt-6"
            onClick={() => onOpenAuth('register')}
            rightIcon={<ArrowRight className="h-4 w-4" aria-hidden="true" />}
          >
            Create account to upgrade
          </Button>
          <p className="mt-2.5 text-center text-xs leading-relaxed text-muted">
            {paymentsEnabled
              ? 'Create a verified account, then subscribe from Plans & Billing in the app.'
              : 'Checkout is not activated here. Create a free account now — you can upgrade once live billing is enabled.'}
          </p>
        </Card>
      </div>

      {!paymentsEnabled && (
        <Alert tone="warning" title="Proposed launch pricing — checkout is not active on this page" className="mx-auto max-w-4xl">
          {paymentsKnown
            ? 'Live payment checkout is currently disabled. No charge can be made from this page or in the app. Pro access is only ever granted after server-side verification of an active subscription.'
            : 'Prices shown are proposed launch pricing in INR. No payment is taken on this page; plan availability and checkout status are confirmed after sign-in.'}
        </Alert>
      )}

      {/* Comparison */}
      <section aria-labelledby="compare-heading" className="mx-auto max-w-4xl">
        <div className="mb-4">
          <h2 id="compare-heading" className="font-display text-2xl font-extrabold tracking-tight text-ink">
            Compare Free and Pro
          </h2>
          <p className="mt-1.5 text-sm text-muted">Every feature is enforced against your plan on the server.</p>
        </div>
        <Card className="overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full min-w-[520px] border-collapse text-left">
              <caption className="sr-only">Comparison of Free and Pro plan features and proposed prices</caption>
              <thead>
                <tr className="border-b border-line bg-surface2/70">
                  <th scope="col" className="px-5 py-3.5 text-xs font-bold uppercase tracking-[0.12em] text-muted">
                    Feature
                  </th>
                  <th scope="col" className="w-28 px-4 py-3.5 text-center font-display text-sm font-extrabold text-ink">
                    Free
                  </th>
                  <th scope="col" className="w-36 px-4 py-3.5 text-center font-display text-sm font-extrabold text-primary-text">
                    Pro
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-line">
                {COMPARISON_ROWS.map((row) => (
                  <tr key={row.feature}>
                    <th scope="row" className="px-5 py-3.5 text-sm font-medium text-ink2">
                      {row.feature}
                    </th>
                    <td className="px-4 py-3.5 text-center">
                      <ComparisonCell value={row.free} />
                    </td>
                    <td className="px-4 py-3.5 text-center">
                      <ComparisonCell value={row.pro} />
                    </td>
                  </tr>
                ))}
              </tbody>
              <tfoot className="border-t border-line bg-surface2/50">
                <tr>
                  <th scope="row" className="px-5 py-3.5 text-sm font-bold text-ink">
                    Monthly price (proposed)
                  </th>
                  <td className="px-4 py-3.5 text-center text-sm font-bold tabular-nums text-ink">₹0</td>
                  <td className="px-4 py-3.5 text-center text-sm font-bold tabular-nums text-primary-text">
                    ₹{monthly}
                  </td>
                </tr>
                <tr className="border-t border-line">
                  <th scope="row" className="px-5 py-3.5 text-sm font-bold text-ink">
                    Annual price (proposed)
                  </th>
                  <td className="px-4 py-3.5 text-center text-sm font-bold tabular-nums text-ink">₹0</td>
                  <td className="px-4 py-3.5 text-center text-sm font-bold tabular-nums text-primary-text">
                    ₹{annual}
                  </td>
                </tr>
              </tfoot>
            </table>
          </div>
        </Card>
      </section>

      {/* Pricing FAQ */}
      <section aria-labelledby="pricing-faq-heading" className="mx-auto max-w-4xl">
        <h2 id="pricing-faq-heading" className="mb-4 font-display text-2xl font-extrabold tracking-tight text-ink">
          Pricing questions
        </h2>
        <div className="space-y-3">
          {PRICING_FAQS.map((item) => (
            <FaqItem key={item.q} q={item.q} a={item.a} />
          ))}
        </div>
      </section>

      <Card className="mx-auto flex max-w-4xl flex-col items-start justify-between gap-5 p-6 sm:flex-row sm:items-center sm:p-7">
        <div>
          <h2 className="font-display text-lg font-extrabold tracking-tight text-ink">Not sure yet? Try the demo first.</h2>
          <p className="mt-1 text-sm leading-relaxed text-muted">
            Explore the dashboard, food logging, and label check with local sample data. No account needed.
          </p>
        </div>
        <div className="flex flex-wrap gap-2.5">
          <Button type="button" variant="secondary" onClick={onDemo} leftIcon={<Sparkles className="h-4 w-4 text-primary-text" aria-hidden="true" />}>
            Try live demo
          </Button>
          <Button type="button" onClick={() => onOpenAuth('register')} rightIcon={<ArrowRight className="h-4 w-4" aria-hidden="true" />}>
            Create free account
          </Button>
        </div>
      </Card>
    </div>
  );
}

/* -------------------------------------------------------------------------- */
/*  Inner pages                                                               */
/* -------------------------------------------------------------------------- */

function AboutPage({ onOpenAuth }: { onOpenAuth: (mode?: 'login' | 'register') => void }) {
  const principles = [
    {
      icon: Calculator,
      title: 'Transparent formulas',
      text: 'Every target comes from published equations — Mifflin-St Jeor BMR, FAO/WHO/UNU PAL multipliers, ISSN protein ranges, IOM dietary fiber, WHO free-sugar and sodium limits, and EFSA hydration baselines.',
    },
    {
      icon: Leaf,
      title: 'Calm, not clinical',
      text: 'SaveYourLife is built as an everyday wellness companion for students, working professionals, and fitness beginners who want clear food awareness without bloated interfaces or aggressive diet culture.',
    },
    {
      icon: ShieldCheck,
      title: 'Honest about limits',
      text: 'Missing nutrients, estimated entries, and automated grades are labelled clearly. The app gives informational guidance and points you to qualified professionals for medical decisions.',
    },
  ];

  return (
    <div className="mx-auto max-w-6xl space-y-12 px-4 py-12 sm:px-6 sm:py-16">
      <div className="max-w-3xl">
        <Badge tone="brand">About SaveYourLife</Badge>
        <h1 className="mt-4 text-balance font-display text-3xl font-extrabold tracking-tight text-ink sm:text-4xl lg:text-5xl">
          A calmer way to understand your everyday nutrition.
        </h1>
        <p className="mt-4 text-base leading-relaxed text-ink2 sm:text-lg">
          SaveYourLife brings food logging, label reading, daily habits, and practical coaching into one focused
          workspace. It is designed to answer a simple question — “how is today going?” — without turning wellness into
          a second job.
        </p>
      </div>

      <div className="grid gap-4 md:grid-cols-3">
        {principles.map((item) => (
          <Card key={item.title} className="p-5 sm:p-6">
            <span className="flex h-11 w-11 items-center justify-center rounded-2xl border border-primary-soft2 bg-primary-soft text-primary-text">
              <item.icon className="h-5 w-5" aria-hidden="true" />
            </span>
            <h2 className="mt-4 font-display text-base font-bold text-ink">{item.title}</h2>
            <p className="mt-2 text-sm leading-relaxed text-muted">{item.text}</p>
          </Card>
        ))}
      </div>

      <div className="grid gap-5 lg:grid-cols-[1.15fr_0.85fr]">
        <Card className="p-6 sm:p-8">
          <h2 className="font-display text-xl font-extrabold tracking-tight text-ink">What the product focuses on</h2>
          <div className="mt-5 grid gap-4 sm:grid-cols-2">
            {[
              ['Food clarity', 'Search, barcode lookup, on-device label OCR, portion scaling, and provenance badges that separate verified, estimated, and unavailable values.'],
              ['Everyday habits', 'Water, steps, sleep, weigh-ins, workouts, and meal history all contribute to one weekly picture rather than isolated scores.'],
              ['Practical coaching', 'An opt-in AI wellness coach and rule-based product guidance turn numbers into simple next steps, with clear limits on what they can advise.'],
              ['Data ownership', 'Self-serve JSON export, local cache controls, and account deletion give you direct control over your records.'],
            ].map(([title, text]) => (
              <div key={title} className="rounded-2xl border border-line bg-surface2/60 p-4">
                <h3 className="flex items-center gap-2 font-display text-sm font-bold text-ink">
                  <CheckCircle2 className="h-4 w-4 shrink-0 text-primary-text" aria-hidden="true" /> {title}
                </h3>
                <p className="mt-1.5 text-sm leading-relaxed text-muted">{text}</p>
              </div>
            ))}
          </div>
        </Card>

        <div className="space-y-4">
          <Card className="p-6">
            <h2 className="font-display text-lg font-extrabold tracking-tight text-ink">A portfolio showcase</h2>
            <p className="mt-2 text-sm leading-relaxed text-muted">
              SaveYourLife is an educational portfolio project. It is not a commercial medical service, a clinical
              device, or a substitute for care from a qualified physician or registered dietitian.
            </p>
            <Button
              type="button"
              className="mt-4"
              onClick={() => onOpenAuth('register')}
              rightIcon={<ArrowRight className="h-4 w-4" aria-hidden="true" />}
            >
              Create free account
            </Button>
          </Card>
          <Alert tone="warning" title="Important boundary">
            Calorie targets, macro splits, BMI, safety grades, burned-energy estimates, OCR readings, and AI coach
            replies are informational estimates only.
          </Alert>
        </div>
      </div>
    </div>
  );
}

function FaqPage({ onNavigate }: { onNavigate: (r: PublicRoute) => void }) {
  return (
    <div className="mx-auto max-w-4xl px-4 py-12 sm:px-6 sm:py-16">
      <div className="mx-auto max-w-2xl text-center">
        <Badge tone="brand">
          <CircleHelp className="h-3 w-3" aria-hidden="true" /> Help centre
        </Badge>
        <h1 className="mt-4 text-balance font-display text-3xl font-extrabold tracking-tight text-ink sm:text-4xl lg:text-5xl">
          Frequently asked questions
        </h1>
        <p className="mt-3 text-base leading-relaxed text-muted">
          Straight answers about the app, your data, scanning accuracy, and where the boundaries are.
        </p>
      </div>

      <div className="mt-10 space-y-3">
        {FAQ_ITEMS.map((item) => (
          <FaqItem key={item.q} q={item.q} a={item.a} />
        ))}
      </div>

      <Card className="mt-10 flex flex-col items-start justify-between gap-4 p-6 sm:flex-row sm:items-center">
        <div>
          <h2 className="font-display text-lg font-extrabold tracking-tight text-ink">Still have a question?</h2>
          <p className="mt-1 text-sm text-muted">Browse support options or send a note through the project repository.</p>
        </div>
        <Button
          type="button"
          variant="secondary"
          onClick={() => onNavigate('contact')}
          rightIcon={<ArrowRight className="h-4 w-4" aria-hidden="true" />}
        >
          Contact &amp; support
        </Button>
      </Card>
    </div>
  );
}

function ContactPage({ onNavigate }: { onNavigate: (r: PublicRoute) => void }) {
  return (
    <div className="mx-auto max-w-5xl px-4 py-12 sm:px-6 sm:py-16">
      <div className="max-w-2xl">
        <Badge tone="brand">
          <Mail className="h-3 w-3" aria-hidden="true" /> Support
        </Badge>
        <h1 className="mt-4 text-balance font-display text-3xl font-extrabold tracking-tight text-ink sm:text-4xl">
          Contact &amp; support
        </h1>
        <p className="mt-3 text-base leading-relaxed text-muted">
          For support, bug reports, data export or deletion questions, and security disclosures, reach out through the
          project repository.
        </p>
      </div>

      <div className="mt-8 grid gap-5 lg:grid-cols-[1.05fr_0.95fr]">
        <Card className="p-6 sm:p-7">
          <span className="flex h-11 w-11 items-center justify-center rounded-2xl border border-primary-soft2 bg-primary-soft text-primary-text">
            <ArrowUpRight className="h-5 w-5" aria-hidden="true" />
          </span>
          <h2 className="mt-4 font-display text-xl font-extrabold tracking-tight text-ink">GitHub Issues</h2>
          <p className="mt-2 text-sm leading-relaxed text-muted">
            The best place for bug reports and feature suggestions. Include what you were doing, what you expected, and
            what happened instead. Screenshots help — but never include passwords, session cookies, or private health
            details.
          </p>
          <a
            href="https://github.com/piyushcodes62/SaveYourLife/issues"
            target="_blank"
            rel="noopener noreferrer"
            className="mt-5 inline-flex h-10 items-center justify-center gap-2 rounded-xl bg-primary px-4 text-sm font-semibold leading-none text-primary-ink shadow-card transition-colors hover:bg-primary-hover active:scale-[0.98]"
          >
            Open GitHub Issues
            <ArrowUpRight className="h-4 w-4" aria-hidden="true" />
          </a>
          <p className="mt-3 break-all text-xs text-faint">
            github.com/piyushcodes62/SaveYourLife/issues
          </p>
        </Card>

        <div className="space-y-4">
          <Card className="p-6">
            <h2 className="font-display text-lg font-extrabold tracking-tight text-ink">Account, export &amp; deletion</h2>
            <p className="mt-2 text-sm leading-relaxed text-muted">
              Once signed in, most requests are self-serve inside Settings:
            </p>
            <ul className="mt-3 space-y-2 text-sm text-ink2">
              <li className="flex items-start gap-2">
                <Check className="mt-0.5 h-4 w-4 shrink-0 text-primary-text" aria-hidden="true" /> Download your complete
                records as JSON.
              </li>
              <li className="flex items-start gap-2">
                <Check className="mt-0.5 h-4 w-4 shrink-0 text-primary-text" aria-hidden="true" /> Re-sync your local
                cache or reset demo data.
              </li>
              <li className="flex items-start gap-2">
                <Check className="mt-0.5 h-4 w-4 shrink-0 text-primary-text" aria-hidden="true" /> Permanently delete a
                registered account after typing a confirmation phrase.
              </li>
            </ul>
          </Card>
          <Card className="p-6">
            <h2 className="font-display text-lg font-extrabold tracking-tight text-ink">Security disclosures</h2>
            <p className="mt-2 text-sm leading-relaxed text-muted">
              Please report suspected vulnerabilities privately through the repository before public disclosure. Do not
              test against other people&apos;s accounts or include real user data in reports.
            </p>
            <Button
              type="button"
              variant="ghost"
              size="sm"
              className="mt-3 px-2"
              onClick={() => onNavigate('privacy')}
              rightIcon={<ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />}
            >
              Read the privacy policy
            </Button>
          </Card>
        </div>
      </div>
    </div>
  );
}

function PrivacyPage() {
  return (
    <LegalPage
      icon={FileText}
      title="Privacy Policy"
      description="How SaveYourLife handles your information, in plain language. This portfolio project is designed around local-first storage, minimal data collection, and self-serve controls."
    >
      <Alert tone="warning" title="Portfolio demo & non-medical notice">
        SaveYourLife is an educational portfolio and showcase project, not a medical service or clinical device.
        Calorie, macro, BMI, and workout suggestions are informational estimates only.
      </Alert>

      <LegalSection heading="1. What we collect and why">
        <p>
          <strong className="font-semibold text-ink">Account details:</strong> email address, optional full name, and an
          optional phone number in E.164 format. These are used for authentication, account recovery, and identifying
          your workspace.
        </p>
        <p>
          <strong className="font-semibold text-ink">Wellness profile and logs:</strong> body metrics and goals you
          enter (age, sex, height, weight, activity level, goal, dietary preference, optional allergies) plus the meals,
          water, weight, steps, sleep, workouts, and notes you log. They are used to calculate targets, display your
          dashboard and progress, and sync your records across devices when you are signed in.
        </p>
        <p>
          <strong className="font-semibold text-ink">Preferences:</strong> AI context consent, reminder settings, and
          theme choice. Reminder settings are used only to decide whether to show an in-browser check-in while the app
          is open.
        </p>
      </LegalSection>

      <LegalSection heading="2. Storage and security">
        <p>
          For registered accounts, authentication and session cookies are managed server-side via Supabase Auth with{' '}
          <code className="code-chip">HttpOnly</code> cookies, and synced wellness records are stored in Supabase
          PostgreSQL protected by Row Level Security (RLS). Phone verification and SMS one-time codes are unavailable
          because no SMS provider is configured.
        </p>
        <p>
          Your browser keeps a local cache in <code className="code-chip">localStorage</code> for responsiveness. Local
          browser storage is <strong className="font-semibold text-ink">not encrypted</strong> and can be accessed by
          scripts running in the same browser origin. Avoid storing sensitive medical records here on shared devices.
          Demo mode stays entirely in local browser storage.
        </p>
        <p>
          Signed-in changes made while offline are queued in a per-account <code className="code-chip">localStorage</code>{' '}
          outbox and retried while the app is open. Daily reminders use browser notifications and only fire while
          SaveYourLife is open in a tab — there is no background push service.
        </p>
      </LegalSection>

      <LegalSection heading="3. External services and processors">
        <ul className="list-disc space-y-2 pl-5">
          <li>
            <strong className="font-semibold text-ink">Open Food Facts:</strong> receives food search terms and barcode
            numbers directly from your browser to look up product data.
          </li>
          <li>
            <strong className="font-semibold text-ink">USDA FoodData Central:</strong> when enabled by a server-side{' '}
            <code className="code-chip">USDA_API_KEY</code>, food queries pass through our{' '}
            <code className="code-chip">/api/food</code> endpoint so the key is never exposed to the browser.
          </li>
          <li>
            <strong className="font-semibold text-ink">Groq AI Coach:</strong> when enabled by a server-side{' '}
            <code className="code-chip">GROQ_API_KEY</code>, your prompt and the meal context you consented to share pass
            through <code className="code-chip">/api/coach</code>. Otherwise, coaching runs locally without sending meal
            logs to an external AI provider.
          </li>
          <li>
            <strong className="font-semibold text-ink">OCR Label Check:</strong> images are processed locally on-device
            using Tesseract.js; language model assets load from the jsDelivr / ProjectNaptha CDN.
          </li>
          <li>
            <strong className="font-semibold text-ink">Payments (proposed):</strong> Razorpay is the intended payment
            provider once live checkout is approved and activated. Checkout is currently disabled, so no payment data is
            collected.
          </li>
        </ul>
        <p>
          Server-side analytics, when enabled, store only allowlisted, low-cardinality metadata with a hashed user
          identifier — never plain email or phone numbers — and only administrators can read them.
        </p>
      </LegalSection>

      <LegalSection heading="4. Your controls and rights">
        <p>
          Inside Settings you can export your complete records as JSON, re-sync a signed-in local cache from the server
          (or reset demo data), and permanently delete your registered account. Account deletion removes cloud records
          and cascades to associated data only when server-side deletion is configured; if it is unavailable, the
          request is refused with no data deleted.
        </p>
        <p>
          You can turn AI meal-context sharing, daily reminders, and browser notifications on or off at any time. You
          can also clear local browser storage through your browser settings.
        </p>
      </LegalSection>

      <LegalSection heading="5. Commercial launch notice">
        <p>
          This is a portfolio showcase. A commercial launch in India requires formal legal review and updated notices
          for compliance with the Digital Personal Data Protection (DPDP) Act, 2023, along with a published grievance
          contact and retention schedule.
        </p>
      </LegalSection>
    </LegalPage>
  );
}

function TermsPage() {
  return (
    <LegalPage
      icon={Scale}
      title="Terms of Service"
      description="The ground rules for using SaveYourLife. By accessing the app or public pages, you agree to these terms."
    >
      <LegalSection heading="1. Service scope">
        <p>
          SaveYourLife is an informational wellness and nutrition tracking tool. By using the platform, you agree not to
          misuse APIs, attempt unauthorized access, scrape or overload shared services, or rely on app outputs as
          medical advice. You must be old enough to consent to data processing in your jurisdiction or use the service
          with a parent or guardian.
        </p>
      </LegalSection>

      <LegalSection heading="2. Accounts and acceptable use">
        <p>
          When server-side authentication is configured, you must register with an email address you control and verify
          it before signing in. Keep your credentials confidential, use one account per person, and notify the project
          through the support channel if you suspect unauthorized access. Demo mode is a local browser sandbox and must
          not be used to store real sensitive medical records.
        </p>
      </LegalSection>

      <LegalSection heading="3. Subscriptions and billing (proposed)">
        <p>
          Proposed Pro pricing is ₹29 per month or ₹199 per year, billed on a recurring cycle only when live payment
          checkout is enabled and approved. Paid access is granted solely from verified server-side subscription records
          whose current paid period is unexpired. Pending, failed, refunded, or expired subscriptions revert to Free.
        </p>
        <p>
          When billing is live, you will be able to cancel auto-renewal anytime from Settings and retain Pro access
          through the end of the paid period. Live checkout is currently disabled by default. Refund, cancellation, and
          e-mandate terms require professional legal review under Indian Consumer Protection and RBI recurring-payment
          rules prior to commercial activation.
        </p>
      </LegalSection>

      <LegalSection heading="4. Estimates and content">
        <p>
          Calorie targets, macro splits, safety grades, food data, burned-energy estimates, OCR extractions, and AI
          Coach replies are provided for general informational purposes only. They may be incomplete or inaccurate, and
          they do not create a clinical relationship. Always verify packaging and labels directly for allergens and
          consult a qualified professional before making major dietary or medical changes.
        </p>
      </LegalSection>

      <LegalSection heading="5. Account deletion and data">
        <p>
          Permanent deletion from Settings removes your cloud account and cascaded records only when server-side
          deletion is configured; otherwise, the request is refused without deleting data. You can export your JSON data
          at any time.
        </p>
      </LegalSection>

      <LegalSection heading="6. Changes and governing terms">
        <p>
          Features and these terms may evolve as the project develops; material changes will be reflected by the “last
          updated” date above. SaveYourLife is currently a portfolio showcase, and formal governing-law,
          dispute-resolution, and consumer-grievance terms require legal review before commercial launch.
        </p>
      </LegalSection>
    </LegalPage>
  );
}

function DisclaimerPage() {
  return (
    <LegalPage
      icon={AlertTriangle}
      title="Wellness & Nutrition Disclaimer"
      description="Please read this before relying on any number, grade, or suggestion shown in SaveYourLife."
    >
      <Alert tone="warning" title="Not a medical device or healthcare provider">
        SaveYourLife is not a medical device, diagnostic platform, or healthcare provider. Nothing in the app is a
        diagnosis, treatment plan, prescription, or substitute for professional medical or dietetic care.
      </Alert>

      <LegalSection heading="Estimates, not prescriptions">
        <p>
          Calorie targets, macro splits, BMI, burned energy, hydration goals, and fiber or sugar limits are calculated
          from published equations using the details you provide. They are starting points for awareness and may be
          inaccurate if your inputs are incomplete or your health situation differs from the general population.
        </p>
      </LegalSection>

      <LegalSection heading="Food data, grades, and OCR">
        <p>
          Food search, barcode lookups, and community databases can contain errors or missing values. Unreported
          nutrients are marked unavailable and counted as zero, which can understate totals. OCR Label Check can misread
          damaged or low-contrast labels. Safety grades, ingredient flags, portion tips, and product instruction cards
          are simple rule-based heuristics — not lab testing or allergen certifications.
        </p>
      </LegalSection>

      <LegalSection heading="AI Wellness Coach">
        <p>
          Coach responses are generated automatically and may be incomplete, out of date, or unsuitable for your
          circumstances. They are informational wellness suggestions only. Never disregard advice from a qualified
          professional or delay seeking it because of something the coach said.
        </p>
      </LegalSection>

      <LegalSection heading="Allergies and emergencies">
        <p>
          Always verify packaged food labels directly for allergens and cross-contact warnings. If you experience a
          severe allergic reaction or any medical emergency, contact local emergency services immediately. SaveYourLife
          does not provide emergency monitoring or crisis support.
        </p>
      </LegalSection>
    </LegalPage>
  );
}

/* -------------------------------------------------------------------------- */
/*  Shell                                                                     */
/* -------------------------------------------------------------------------- */

export default function PublicPages({
  route,
  onNavigate,
  onOpenAuth,
}: {
  route: PublicRoute;
  onNavigate: (r: PublicRoute) => void;
  onOpenAuth: (initialMode?: 'login' | 'register') => void;
}) {
  const { enterDemoMode } = useAuth();
  const [billingCycle, setBillingCycle] = useState<BillingCycle>('annual');
  const [billingCfg, setBillingCfg] = useState<PricingConfig | null>(null);
  const [mobileNavOpen, setMobileNavOpen] = useState(false);

  useEffect(() => {
    setMobileNavOpen(false);
    window.scrollTo(0, 0);
  }, [route]);

  useEffect(() => {
    if (route !== 'pricing') return;
    let active = true;
    void fetch('/api/billing?action=config', { credentials: 'same-origin' })
      .then((res) => (res.ok ? res.json() : null))
      .then((cfg: PricingConfig | null) => {
        if (
          active &&
          cfg &&
          typeof cfg.monthlyPriceInr === 'number' &&
          typeof cfg.annualPriceInr === 'number'
        ) {
          setBillingCfg(cfg);
        }
      })
      .catch(() => {
        // Public pricing remains clearly labelled as proposed pricing if config cannot be reached.
      });
    return () => {
      active = false;
    };
  }, [route]);

  const handleDemo = () => {
    enterDemoMode();
  };

  const go = (target: PublicRoute) => {
    setMobileNavOpen(false);
    onNavigate(target);
  };

  const footerLinks: { heading: string; links: { label: string; route: PublicRoute }[] }[] = [
    {
      heading: 'Product',
      links: [
        { label: 'Features', route: 'features' },
        { label: 'Pricing', route: 'pricing' },
        { label: 'About', route: 'about' },
      ],
    },
    {
      heading: 'Explore',
      links: [
        { label: 'FAQ', route: 'faq' },
        { label: 'Contact & support', route: 'contact' },
      ],
    },
    {
      heading: 'Legal',
      links: [
        { label: 'Privacy Policy', route: 'privacy' },
        { label: 'Terms of Service', route: 'terms' },
        { label: 'Wellness Disclaimer', route: 'disclaimer' },
      ],
    },
  ];

  return (
    <div className="flex min-h-screen flex-col bg-canvas text-ink">
      <a
        href="#main-content"
        className="sr-only z-50 rounded-xl bg-primary px-4 py-2 text-sm font-semibold text-primary-ink focus:not-sr-only focus:fixed focus:left-4 focus:top-4"
      >
        Skip to main content
      </a>

      <header
        className={`sticky top-0 z-40 border-b border-line/80 backdrop-blur-xl ${
          route === 'home' ? 'bg-canvas/55' : 'bg-canvas/85'
        }`}
      >
        <div className="mx-auto flex h-16 max-w-6xl items-center justify-between gap-4 px-4 sm:px-6">
          <button
            type="button"
            onClick={() => go('home')}
            aria-label="SaveYourLife home"
            className="flex shrink-0 items-center gap-2.5 rounded-xl text-left"
          >
            <BrandMark className="h-9 w-9 rounded-xl" iconClassName="h-[18px] w-[18px]" />
            <span className="font-display text-lg font-extrabold tracking-tight text-ink">SaveYourLife</span>
          </button>

          <nav aria-label="Primary" className="hidden items-center gap-0.5 lg:flex">
            {NAV_ITEMS.map((item) => {
              const active = route === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => go(item.id)}
                  aria-current={active ? 'page' : undefined}
                  className={`rounded-lg px-3 py-2 text-sm font-semibold transition-colors ${
                    active
                      ? 'bg-primary-soft text-primary-text'
                      : 'text-ink2 hover:bg-surface2 hover:text-ink'
                  }`}
                >
                  {item.label}
                </button>
              );
            })}
          </nav>

          <div className="flex items-center gap-2">
            <div className="hidden items-center gap-2 sm:flex">
              <Button type="button" variant="ghost" size="sm" onClick={() => onOpenAuth('login')}>
                Sign in
              </Button>
              <Button
                type="button"
                size="sm"
                onClick={() => onOpenAuth('register')}
                rightIcon={<ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />}
              >
                Get started
              </Button>
            </div>
            <button
              type="button"
              onClick={() => setMobileNavOpen((open) => !open)}
              aria-expanded={mobileNavOpen}
              aria-controls="public-mobile-nav"
              aria-label={mobileNavOpen ? 'Close navigation menu' : 'Open navigation menu'}
              className="inline-flex h-9 w-9 items-center justify-center rounded-xl border border-line bg-surface text-ink2 transition-colors hover:bg-surface2 hover:text-ink lg:hidden"
            >
              {mobileNavOpen ? <X className="h-[18px] w-[18px]" /> : <Menu className="h-[18px] w-[18px]" />}
            </button>
          </div>
        </div>

        {mobileNavOpen && (
          <div id="public-mobile-nav" className="border-t border-line bg-surface shadow-soft lg:hidden">
            <nav aria-label="Mobile" className="mx-auto grid max-w-6xl grid-cols-2 gap-1.5 px-4 py-4 sm:px-6">
              {NAV_ITEMS.map((item) => {
                const active = route === item.id;
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => go(item.id)}
                    aria-current={active ? 'page' : undefined}
                    className={`flex min-h-11 items-center rounded-xl px-3.5 text-sm font-semibold transition-colors ${
                      active
                        ? 'bg-primary-soft text-primary-text'
                        : 'text-ink2 hover:bg-surface2 hover:text-ink'
                    }`}
                  >
                    {item.label}
                  </button>
                );
              })}
            </nav>
            <div className="mx-auto flex max-w-6xl gap-2 border-t border-line px-4 py-3 sm:hidden">
              <Button
                type="button"
                variant="secondary"
                className="flex-1"
                onClick={() => {
                  setMobileNavOpen(false);
                  onOpenAuth('login');
                }}
              >
                Sign in
              </Button>
              <Button
                type="button"
                className="flex-1"
                onClick={() => {
                  setMobileNavOpen(false);
                  onOpenAuth('register');
                }}
              >
                Get started
              </Button>
            </div>
          </div>
        )}
      </header>

      <main id="main-content" className="flex-1">
        {route === 'home' && <LandingPage onNavigate={go} onOpenAuth={onOpenAuth} onDemo={handleDemo} />}
        {route === 'features' && <FeaturesPage onOpenAuth={onOpenAuth} onDemo={handleDemo} />}
        {route === 'pricing' && (
          <PricingPage
            billingCycle={billingCycle}
            setBillingCycle={setBillingCycle}
            billingCfg={billingCfg}
            onOpenAuth={onOpenAuth}
            onDemo={handleDemo}
          />
        )}
        {route === 'about' && <AboutPage onOpenAuth={onOpenAuth} />}
        {route === 'faq' && <FaqPage onNavigate={go} />}
        {route === 'contact' && <ContactPage onNavigate={go} />}
        {route === 'privacy' && <PrivacyPage />}
        {route === 'terms' && <TermsPage />}
        {route === 'disclaimer' && <DisclaimerPage />}
      </main>

      <footer className="border-t border-line bg-surface/85 backdrop-blur-xl">
        <div className="mx-auto max-w-6xl px-4 py-12 sm:px-6">
          <div className="grid gap-10 md:grid-cols-[1.4fr_0.7fr_0.8fr_0.8fr]">
            <div className="max-w-sm">
              <button
                type="button"
                onClick={() => go('home')}
                className="flex items-center gap-2.5 rounded-xl text-left"
                aria-label="SaveYourLife home"
              >
                <BrandMark className="h-9 w-9 rounded-xl" iconClassName="h-[18px] w-[18px]" />
                <span className="font-display text-lg font-extrabold tracking-tight text-ink">SaveYourLife</span>
              </button>
              <p className="mt-3 text-sm leading-relaxed text-muted">
                Track your food, understand your nutrition, and build healthier daily habits — with clear data labels
                and boundaries you can trust.
              </p>
              <div className="mt-4 flex flex-wrap gap-2">
                <Button type="button" size="sm" onClick={() => onOpenAuth('register')}>
                  Create free account
                </Button>
                <Button type="button" size="sm" variant="secondary" onClick={handleDemo}>
                  Live demo
                </Button>
              </div>
            </div>

            {footerLinks.map((column) => (
              <div key={column.heading}>
                <h2 className="text-xs font-bold uppercase tracking-[0.14em] text-muted">{column.heading}</h2>
                <ul className="mt-4 space-y-2.5">
                  {column.links.map((link) => (
                    <li key={link.route}>
                      <button
                        type="button"
                        onClick={() => go(link.route)}
                        className="rounded-md text-left text-sm text-ink2 transition-colors hover:text-primary-text"
                      >
                        {link.label}
                      </button>
                    </li>
                  ))}
                </ul>
              </div>
            ))}
          </div>

          <div className="mt-10 flex flex-col gap-2 border-t border-line pt-6 text-xs leading-relaxed text-muted sm:flex-row sm:items-center sm:justify-between">
            <p>© {new Date().getFullYear()} SaveYourLife. Informational wellness tracking only — not medical advice.</p>
            <p>Portfolio showcase · Built with privacy-minded defaults.</p>
          </div>
        </div>
      </footer>
    </div>
  );
}
