import { HeartPulse, Droplets, Footprints, Moon, Salad, ShieldCheck, Clock, Sparkles } from 'lucide-react';

interface KeyPoint {
  icon: typeof Salad;
  title: string;
  highlight: string;
  lead: string;
  detail: string;
  tone: string;
  badgeTone: string;
  borderTone: string;
}

const KEY_POINTS: KeyPoint[] = [
  {
    icon: Salad,
    title: 'Prioritize protein & fiber first',
    highlight: '25–35g Protein / Meal',
    lead: 'Build every main plate around lean protein + fiber',
    detail: 'keeps you full longer, protects muscle, and slows down blood-sugar spikes.',
    tone: 'bg-emerald-100 text-emerald-700',
    badgeTone: 'bg-emerald-100 text-emerald-800 border-emerald-200',
    borderTone: 'border-l-emerald-500',
  },
  {
    icon: ShieldCheck,
    title: 'Check the first 3 ingredients',
    highlight: '<10% Sugar · <2,300mg Salt',
    lead: 'Avoid hidden added sugar, excess sodium, and trans fats',
    detail: '— ingredients are listed by weight, so the first three make up most of the packet.',
    tone: 'bg-sky-100 text-sky-700',
    badgeTone: 'bg-sky-100 text-sky-800 border-sky-200',
    borderTone: 'border-l-sky-500',
  },
  {
    icon: Footprints,
    title: 'Walk right after eating',
    highlight: '10–15 Min Post-Meal',
    lead: 'A light walk after lunch or dinner',
    detail: 'aids digestion, burns extra energy effortlessly, and smooths post-meal glucose.',
    tone: 'bg-amber-100 text-amber-700',
    badgeTone: 'bg-amber-100 text-amber-800 border-amber-200',
    borderTone: 'border-l-amber-500',
  },
  {
    icon: Droplets,
    title: 'Hydrate before you snack',
    highlight: '35 ml / kg Body Weight',
    lead: 'Drink water consistently across the day',
    detail: '— mild dehydration often mimics hunger and causes afternoon fatigue.',
    tone: 'bg-cyan-100 text-cyan-700',
    badgeTone: 'bg-cyan-100 text-cyan-800 border-cyan-200',
    borderTone: 'border-l-cyan-500',
  },
  {
    icon: Moon,
    title: 'Protect your sleep window',
    highlight: '7–8 Hours Nightly',
    lead: 'Quality sleep regulates appetite hormones',
    detail: '(ghrelin & leptin), improves gym recovery, and reduces late-night sugar cravings.',
    tone: 'bg-indigo-100 text-indigo-700',
    badgeTone: 'bg-indigo-100 text-indigo-800 border-indigo-200',
    borderTone: 'border-l-indigo-500',
  },
  {
    icon: Clock,
    title: 'Consistency beats perfection',
    highlight: '80 / 20 Habit Rule',
    lead: 'Eat whole foods 80% of the time',
    detail: 'and enjoy treats guilt-free — long-term weekly trends matter far more than one meal.',
    tone: 'bg-rose-100 text-rose-700',
    badgeTone: 'bg-rose-100 text-rose-800 border-rose-200',
    borderTone: 'border-l-rose-500',
  },
];

export default function HealthyKeyPoints({ compact = false }: { compact?: boolean }) {
  return (
    <section className="bg-white border border-slate-200/80 rounded-3xl p-6 shadow-card space-y-4">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
        <div className="flex items-center gap-2.5">
          <div className="w-9 h-9 rounded-xl bg-emerald-600 text-white flex items-center justify-center shrink-0 shadow-sm">
            <HeartPulse className="w-4 h-4" />
          </div>
          <div>
            <h2 className="font-bold text-slate-900 text-base">Key Points to Stay Healthy</h2>
            <p className="text-xs text-slate-500">Highlighted daily habits backed by nutrition & clinical science</p>
          </div>
        </div>
        <span className="self-start sm:self-auto inline-flex items-center gap-1.5 text-[11px] font-bold text-emerald-800 bg-emerald-50 border border-emerald-200 px-3 py-1 rounded-full">
          <Sparkles className="w-3 h-3" /> 6 Core Pillars
        </span>
      </div>

      <div className={`grid gap-3 ${compact ? 'sm:grid-cols-2' : 'sm:grid-cols-2 lg:grid-cols-3'}`}>
        {KEY_POINTS.map((pt) => (
          <div
            key={pt.title}
            className={`rounded-2xl border border-slate-200/80 border-l-4 ${pt.borderTone} bg-slate-50/60 p-4 space-y-2`}
          >
            <div className="flex items-start justify-between gap-2">
              <div className="flex items-center gap-2">
                <span className={`w-7 h-7 rounded-lg flex items-center justify-center shrink-0 ${pt.tone}`}>
                  <pt.icon className="w-3.5 h-3.5" />
                </span>
                <h3 className="font-bold text-sm text-slate-900 leading-snug">{pt.title}</h3>
              </div>
            </div>
            <span className={`inline-block text-[10px] font-bold uppercase tracking-wider px-2.5 py-0.5 rounded-full border ${pt.badgeTone}`}>
              {pt.highlight}
            </span>
            <p className="text-xs text-slate-600 leading-relaxed">
              <mark className="bg-emerald-100/75 text-slate-900 font-semibold px-1 py-0.5 rounded">
                {pt.lead}
              </mark>{' '}
              {pt.detail}
            </p>
          </div>
        ))}
      </div>
    </section>
  );
}
