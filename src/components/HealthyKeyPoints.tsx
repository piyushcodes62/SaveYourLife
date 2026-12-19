import { HeartPulse, Droplets, Footprints, Moon, Salad, ShieldCheck, Clock, Sparkles } from 'lucide-react';
import { Badge } from '@/components/ui';

interface KeyPoint {
  icon: typeof Salad;
  title: string;
  highlight: string;
  lead: string;
  detail: string;
  tone: string;
  badgeTone: 'brand' | 'info' | 'warning' | 'violet' | 'neutral';
  borderTone: string;
}

const KEY_POINTS: KeyPoint[] = [
  {
    icon: Salad,
    title: 'Prioritize protein & fiber first',
    highlight: '25–35g Protein / Meal',
    lead: 'Build every main plate around lean protein + fiber',
    detail: 'keeps you full longer, protects muscle, and slows down blood-sugar spikes.',
    tone: 'bg-primary-soft text-primary-text',
    badgeTone: 'brand',
    borderTone: 'border-l-primary',
  },
  {
    icon: ShieldCheck,
    title: 'Check the first 3 ingredients',
    highlight: '<10% Sugar · <2,300mg Salt',
    lead: 'Avoid hidden added sugar, excess sodium, and trans fats',
    detail: '— ingredients are listed by weight, so the first three make up most of the packet.',
    tone: 'bg-info-soft text-info-text',
    badgeTone: 'info',
    borderTone: 'border-l-info',
  },
  {
    icon: Footprints,
    title: 'Walk right after eating',
    highlight: '10–15 Min Post-Meal',
    lead: 'A light walk after lunch or dinner',
    detail: 'aids digestion, burns extra energy effortlessly, and smooths post-meal glucose.',
    tone: 'bg-warn-soft text-warn-text',
    badgeTone: 'warning',
    borderTone: 'border-l-warn',
  },
  {
    icon: Droplets,
    title: 'Hydrate before you snack',
    highlight: '35 ml / kg Body Weight',
    lead: 'Drink water consistently across the day',
    detail: '— mild dehydration often mimics hunger and causes afternoon fatigue.',
    tone: 'bg-water-soft text-water',
    badgeTone: 'info',
    borderTone: 'border-l-water',
  },
  {
    icon: Moon,
    title: 'Protect your sleep window',
    highlight: '7–8 Hours Nightly',
    lead: 'Quality sleep regulates appetite hormones',
    detail: '(ghrelin & leptin), improves gym recovery, and reduces late-night sugar cravings.',
    tone: 'bg-sleep-soft text-sleep',
    badgeTone: 'violet',
    borderTone: 'border-l-sleep',
  },
  {
    icon: Clock,
    title: 'Consistency beats perfection',
    highlight: '80 / 20 Habit Rule',
    lead: 'Eat whole foods 80% of the time',
    detail: 'and enjoy treats guilt-free — long-term weekly trends matter far more than one meal.',
    tone: 'bg-danger-soft text-danger-text',
    badgeTone: 'neutral',
    borderTone: 'border-l-fat',
  },
];

export default function HealthyKeyPoints({ compact = false }: { compact?: boolean }) {
  return (
    <section className="card space-y-5 p-5 sm:p-6" aria-labelledby="healthy-key-points-heading">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex items-center gap-3">
          <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-2xl bg-primary text-primary-ink shadow-card">
            <HeartPulse className="h-4 w-4" />
          </div>
          <div>
            <h2 id="healthy-key-points-heading" className="font-display text-base font-extrabold text-ink">
              Key Points to Stay Healthy
            </h2>
            <p className="mt-0.5 text-xs text-muted">Highlighted daily habits backed by nutrition &amp; clinical science</p>
          </div>
        </div>
        <Badge tone="brand" className="self-start sm:self-auto">
          <Sparkles className="h-3 w-3" /> 6 Core Pillars
        </Badge>
      </div>

      <div className={`grid gap-3 ${compact ? 'sm:grid-cols-2' : 'sm:grid-cols-2 lg:grid-cols-3'}`}>
        {KEY_POINTS.map((pt) => (
          <article
            key={pt.title}
            className={`space-y-2.5 rounded-2xl border border-line border-l-4 bg-surface2/60 p-4 ${pt.borderTone}`}
          >
            <div className="flex items-center gap-2.5">
              <span className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-xl ${pt.tone}`}>
                <pt.icon className="h-4 w-4" />
              </span>
              <h3 className="text-sm font-bold leading-snug text-ink">{pt.title}</h3>
            </div>
            <Badge tone={pt.badgeTone}>{pt.highlight}</Badge>
            <p className="text-xs leading-relaxed text-ink2">
              <strong className="font-semibold text-ink">{pt.lead}</strong> {pt.detail}
            </p>
          </article>
        ))}
      </div>
    </section>
  );
}
