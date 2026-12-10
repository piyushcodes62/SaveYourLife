import { motion } from 'framer-motion';
import { Utensils, ShieldAlert, Clock, Scale, CheckCircle2 } from 'lucide-react';
import type { FoodProduct, Profile } from '@/lib/types';
import { buildProductInstructionCards, type ProductInstructionCard } from '@/lib/productGuidance';

const ICON_MAP: Record<ProductInstructionCard['category'], typeof Scale> = {
  portion: Scale,
  pairing: Utensils,
  ingredients: ShieldAlert,
  timing: Clock,
};

const TONE_CLASSES: Record<
  ProductInstructionCard['tone'],
  { border: string; bg: string; icon: string; badge: string }
> = {
  emerald: {
    border: 'border-emerald-200',
    bg: 'bg-emerald-50/40',
    icon: 'bg-emerald-100 text-emerald-700',
    badge: 'bg-emerald-100 text-emerald-800 border-emerald-200',
  },
  amber: {
    border: 'border-amber-200',
    bg: 'bg-amber-50/40',
    icon: 'bg-amber-100 text-amber-700',
    badge: 'bg-amber-100 text-amber-800 border-amber-200',
  },
  rose: {
    border: 'border-rose-200',
    bg: 'bg-rose-50/40',
    icon: 'bg-rose-100 text-rose-700',
    badge: 'bg-rose-100 text-rose-800 border-rose-200',
  },
  sky: {
    border: 'border-sky-200',
    bg: 'bg-sky-50/40',
    icon: 'bg-sky-100 text-sky-700',
    badge: 'bg-sky-100 text-sky-800 border-sky-200',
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
    <div className="space-y-3">
      <div className="flex items-center justify-between">
        <h3 className="text-sm font-bold text-slate-800">Product Instructions & Guidance</h3>
        <span className="text-xs text-slate-500">Tailored to {product.name}</span>
      </div>
      <div className="grid sm:grid-cols-2 gap-3">
        {cards.map((card, i) => {
          const Icon = ICON_MAP[card.category];
          const cls = TONE_CLASSES[card.tone];
          return (
            <motion.div
              key={card.id}
              initial={{ opacity: 0, y: 10 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ delay: i * 0.05 }}
              className={`rounded-2xl border p-4 shadow-card bg-white ${cls.border}`}
            >
              <div className="flex items-start justify-between gap-2 mb-2.5">
                <div className="flex items-center gap-2.5">
                  <div className={`w-8 h-8 rounded-xl flex items-center justify-center shrink-0 ${cls.icon}`}>
                    <Icon className="w-4 h-4" />
                  </div>
                  <h4 className="font-bold text-sm text-slate-900 leading-snug">{card.title}</h4>
                </div>
                <span className={`text-[10px] font-bold uppercase tracking-wider px-2 py-0.5 rounded-full border shrink-0 ${cls.badge}`}>
                  {card.badge}
                </span>
              </div>
              <ul className="space-y-1.5">
                {card.instructions.map((line, idx) => (
                  <li key={idx} className="text-xs text-slate-600 leading-relaxed flex items-start gap-2">
                    <CheckCircle2 className="w-3.5 h-3.5 text-slate-400 shrink-0 mt-0.5" />
                    <span>{line}</span>
                  </li>
                ))}
              </ul>
            </motion.div>
          );
        })}
      </div>
    </div>
  );
}
