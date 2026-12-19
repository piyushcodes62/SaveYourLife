import { motion } from 'framer-motion';
import { Dumbbell, Footprints, Timer } from 'lucide-react';
import type { FoodProduct, TrackType } from '@/lib/types';

interface Suggestion {
  title: string;
  items: { name: string; detail: string }[];
  cardio: string;
}

function buildSuggestion(product: FoodProduct, trackType: TrackType): Suggestion {
  const { calories, sugar, carbs, fat } = product.perServing;
  const heavy = calories > 400;
  const sugary = sugar > 15;
  const fatty = fat > 15;
  const carby = carbs > 40;

  if (trackType === 'gym') {
    if (carby && !sugary) {
      return {
        title: 'Great carb fuel — put it to work',
        items: [
          { name: 'Back squat or leg press', detail: '4 × 8 controlled tempo' },
          { name: 'Romanian deadlift', detail: '3 × 10, slow eccentric' },
          { name: 'Pull-ups or lat pulldown', detail: '3 sets near technical failure' },
        ],
        cardio: 'Finish with 10 min steady incline walk or easy row.',
      };
    }
    if (sugary) {
      return {
        title: 'Fast sugar — use an active finisher',
        items: [
          { name: 'Kettlebell swings', detail: '5 × 20, 30s rest' },
          { name: 'Incline push-ups / burpees', detail: '4 × 12' },
          { name: 'Step-ups', detail: '3 × 12 each leg' },
        ],
        cardio: '12–15 min brisk intervals or post-meal walk.',
      };
    }
    if (fatty || heavy) {
      return {
        title: 'Heavy meal — favor strength over sprints',
        items: [
          { name: 'Deadlift or hip hinge', detail: '4 × 6, leave 2 reps in reserve' },
          { name: 'Dumbbell bench press', detail: '4 × 8' },
          { name: 'Farmer carries', detail: '3 × 40m heavy' },
        ],
        cardio: 'Skip high-intensity cardio right after; take a 20 min walk later.',
      };
    }
    return {
      title: 'Balanced fuel — steady training session',
      items: [
        { name: 'Push-ups', detail: '4 × 15' },
        { name: 'Goblet squats', detail: '3 × 12' },
        { name: 'Forearm plank', detail: '3 × 45s' },
      ],
      cardio: '20 min moderate pace walk.',
    };
  }

  const walkMin = Math.max(10, Math.round(calories / 4.5 / 5) * 5);
  if (sugary || heavy) {
    return {
      title: `Gentle counterbalance: ${walkMin} min walk`,
      items: [
        { name: 'Brisk post-meal walk', detail: `${walkMin} min outdoors or indoors` },
        { name: 'Standing marches', detail: '3 × 40 steps at comfortable pace' },
        { name: 'Wall push-ups', detail: '2 × 10' },
      ],
      cardio: 'Splitting it into two 10–15 min walks works just as well for blood sugar.',
    };
  }
  return {
    title: `Light movement match: ${walkMin} min walk`,
    items: [
      { name: 'Easy walk', detail: `${walkMin} min today` },
      { name: 'Chair squats', detail: '2 × 10 slow & controlled' },
      { name: 'Standing calf raises', detail: '2 × 15 near a wall' },
    ],
    cardio: 'Keep it relaxed and consistent — no harsh punishment workouts needed.',
  };
}

export default function ExerciseSuggestion({ product, trackType }: { product: FoodProduct; trackType: TrackType }) {
  const s = buildSuggestion(product, trackType);
  return (
    <motion.section
      initial={{ opacity: 0, y: 12 }}
      animate={{ opacity: 1, y: 0 }}
      aria-labelledby="exercise-suggestion-heading"
      className="card space-y-4 p-5"
    >
      <div className="flex items-center gap-3">
        <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border border-primary-soft2 bg-primary-soft text-primary-text">
          {trackType === 'gym' ? <Dumbbell className="h-4 w-4" /> : <Footprints className="h-4 w-4" />}
        </span>
        <div>
          <p className="text-[11px] font-bold uppercase tracking-[0.14em] text-primary-text">Post-meal movement idea</p>
          <h3 id="exercise-suggestion-heading" className="font-display text-sm font-extrabold text-ink">
            {s.title}
          </h3>
        </div>
      </div>
      <ul className="space-y-2">
        {s.items.map((it) => (
          <li
            key={it.name}
            className="flex flex-col gap-0.5 rounded-xl border border-line bg-surface2 px-3.5 py-2.5 sm:flex-row sm:items-center sm:justify-between sm:gap-3"
          >
            <span className="text-sm font-semibold text-ink">{it.name}</span>
            <span className="text-xs text-muted sm:text-right">{it.detail}</span>
          </li>
        ))}
      </ul>
      <p className="flex items-start gap-2 text-xs leading-relaxed text-muted">
        <Timer className="mt-0.5 h-3.5 w-3.5 shrink-0 text-primary-text" /> {s.cardio}
      </p>
    </motion.section>
  );
}
