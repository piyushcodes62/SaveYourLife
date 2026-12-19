import { motion } from 'framer-motion';
import { Utensils, ShieldAlert, Clock, Scale, CheckCircle2 } from 'lucide-react';
import type { FoodProduct, Profile } from '@/lib/types';
import { buildProductInstructionCards, type ProductInstructionCard } from '@/lib/productGuidance';
import { Badge } from '@/components/ui';

const ICON_MAP: Record<ProductInstructionCard['category'], typeof Scale> = {
  portion: Scale,
  pairing: Utensils,
  ingredients: ShieldAlert,
  timing: Clock,
};

const TONE_CLASSES: Record<
  ProductInstructionCard['tone'],
  { border: string; bg: string; icon: string; badge: 'brand' | 'warning' | 'danger' | 'info' }
> = {
  emerald: {
    border: 'border-primary-soft2',
    bg: 'bg-surface',
    icon: 'bg-primary-soft text-primary-text',
    badge: 'brand',
  },
  amber: {
    border: 'border-warn-line',
    bg: 'bg-surface',
    icon: 'bg-warn-soft text-warn-text',
    badge: 'warning',
  },
  rose: {
    border: 'border-danger-line',
    bg: 'bg-surface',
    icon: 'bg-danger-soft text-danger-text',
    badge: 'danger',
  },
  sky: {
    border: 'border-info-line',
    bg: 'bg-surface',
    icon: 'bg-info-soft text-info-text',
    badge: 'info',
  },
};

export default function ProductInstructionCards({
  product,
  profile,
}: {
  product: FoodProduct;
  profile: Profile | null;
}) {
  const cards = buildProductInstructionCards(product, profile);

  return (
    <section className="space-y-3" aria-label="Product instructions and guidance">
      <div className="flex flex-col gap-1 sm:flex-row sm:items-center sm:justify-between">
        <h3 className="font-display text-base font-extrabold text-ink">Product Instructions &amp; Guidance</h3>
        <span className="text-xs text-muted">Tailored to {product.name}</span>
      </div>
      <div className="grid gap-3 sm:grid-cols-2">
        {cards.map((card, i) => {
          const Icon = ICON_MAP[card.category];
          const cls = TONE_CLASSES[card.tone];
          return (
            <motion.article
              key={card.id}
              initial={{ opacity: 0, y: 10 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ delay: i * 0.05 }}
              className={`rounded-2xl border p-4 shadow-card ${cls.border} ${cls.bg}`}
            >
              <div className="mb-3 flex items-start justify-between gap-2">
                <div className="flex min-w-0 items-center gap-2.5">
                  <div className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-xl ${cls.icon}`}>
                    <Icon className="h-4 w-4" />
                  </div>
                  <h4 className="text-sm font-bold leading-snug text-ink">{card.title}</h4>
                </div>
                <Badge tone={cls.badge} className="shrink-0">
                  {card.badge}
                </Badge>
              </div>
              <ul className="space-y-2">
                {card.instructions.map((line, idx) => (
                  <li key={idx} className="flex items-start gap-2 text-xs leading-relaxed text-ink2">
                    <CheckCircle2 className="mt-0.5 h-3.5 w-3.5 shrink-0 text-primary" />
                    <span>{line}</span>
                  </li>
                ))}
              </ul>
            </motion.article>
          );
        })}
      </div>
    </section>
  );
}
