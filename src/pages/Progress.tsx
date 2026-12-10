import { useEffect, useState } from 'react';
import { format, subDays } from 'date-fns';
import { Scale, TrendingDown, TrendingUp, Flame, Check, Footprints } from 'lucide-react';
import { useAuth } from '@/lib/auth';
import { computeTargetsFromProfile, estimateCaloriesBurned } from '@/lib/nutrition';
import { getDailyLogs, getMealsForDateRange } from '@/lib/storage';
import type { DailyLog, Meal } from '@/lib/types';

export default function Progress() {
  const { userId, profile } = useAuth();
  const [logs, setLogs] = useState<DailyLog[]>([]);
  const [meals, setMeals] = useState<Meal[]>([]);
  const [range, setRange] = useState(7);

  useEffect(() => {
    if (!userId) return;
    const from = format(subDays(new Date(), range - 1), 'yyyy-MM-dd');
    setLogs(getDailyLogs(userId, from));
    setMeals(getMealsForDateRange(userId, from));
  }, [userId, range]);

  const targets = computeTargetsFromProfile(profile);
  const weights = logs.filter((l) => l.weight_kg != null);
  const first = weights[0]?.weight_kg;
  const last = weights[weights.length - 1]?.weight_kg;
  const delta = first != null && last != null ? Number(last) - Number(first) : null;

  const avgSteps = logs.length ? Math.round(logs.reduce((t, l) => t + l.steps, 0) / logs.length) : 0;
  const bestSteps = logs.length ? Math.max(...logs.map((l) => l.steps)) : 0;

  const caloriesByDate = meals.reduce<Record<string, number>>((totals, m) => {
    const d = format(new Date(m.logged_at), 'yyyy-MM-dd');
    totals[d] = (totals[d] ?? 0) + Number(m.calories || 0);
    return totals;
  }, {});

  const logsByDate = new Map(logs.map((l) => [l.log_date, l]));

  // Build ordered full date list for the chart
  const chartDays = Array.from({ length: range }, (_, i) => {
    const d = format(subDays(new Date(), range - 1 - i), 'yyyy-MM-dd');
    const log = logsByDate.get(d);
    const intake = Math.round(caloriesByDate[d] ?? 0);
    const workoutBurn = (log?.workouts ?? []).reduce((s, w) => s + w.calories_burned, 0);
    const burned = estimateCaloriesBurned(profile, log?.steps ?? 0, workoutBurn) ?? 0;
    return { date: d, steps: log?.steps ?? 0, intake, burned, weight: log?.weight_kg ?? null };
  });

  const activeDays = chartDays.filter((d) => d.intake > 0 || d.steps > 0 || d.weight != null);
  const maxCal = Math.max(targets.calories, ...chartDays.map((d) => Math.max(d.intake, d.burned)), 2200);

  return (
    <div className="space-y-6 max-w-4xl">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl sm:text-3xl font-display font-bold text-slate-900">Your Progress</h1>
          <p className="text-sm text-slate-500">Last {range} days of calories, steps, and body weight.</p>
        </div>
        <div className="flex gap-2">
          {[7, 14, 30].map((r) => (
            <button
              key={r}
              onClick={() => setRange(r)}
              className={`px-4 py-2 rounded-xl text-xs font-bold border transition ${
                range === r
                  ? 'bg-emerald-600 text-white border-emerald-600'
                  : 'bg-white border-slate-200 text-slate-600 hover:border-emerald-400'
              }`}
            >
              {r} days
            </button>
          ))}
        </div>
      </div>

      {/* Stat Cards */}
      <div className="grid sm:grid-cols-3 gap-4">
        <StatCard
          icon={<Scale className="w-4 h-4 text-sky-600" />}
          label="Weight Change"
          value={delta == null ? '—' : `${delta > 0 ? '+' : ''}${delta.toFixed(1)} kg`}
          sub={weights.length < 2 ? 'Log weight on 2+ days for trend' : `Across ${weights.length} weigh-ins`}
        />
        <StatCard
          icon={<Footprints className="w-4 h-4 text-emerald-600" />}
          label="Average / Best Steps"
          value={avgSteps ? `${avgSteps.toLocaleString()}` : '—'}
          sub={`Best: ${bestSteps ? bestSteps.toLocaleString() : '—'} · Goal ${targets.steps.toLocaleString()}`}
        />
        <StatCard
          icon={delta != null && delta < 0 ? <TrendingDown className="w-4 h-4 text-emerald-600" /> : <TrendingUp className="w-4 h-4 text-emerald-600" />}
          label="Current Weight & BMI"
          value={profile?.weight_kg ? `${profile.weight_kg} kg` : '—'}
          sub={`BMI ${targets.bmi} (${targets.bmiCategory})`}
        />
      </div>

      {/* Calories Intake vs Burned Chart */}
      <div className="bg-white border border-slate-200/80 rounded-3xl p-6 shadow-card space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="font-bold text-slate-900 flex items-center gap-2">
              <Flame className="w-4 h-4 text-orange-500" /> Calories Intake vs. Estimated Burn
            </h2>
            <p className="text-xs text-slate-500">Dashed line = {targets.calories} kcal daily target</p>
          </div>
          <div className="flex items-center gap-4 text-xs font-semibold text-slate-600">
            <span className="flex items-center gap-1.5">
              <span className="w-2.5 h-2.5 rounded-sm bg-emerald-500" /> Intake
            </span>
            <span className="flex items-center gap-1.5">
              <span className="w-2.5 h-2.5 rounded-sm bg-slate-300" /> Est. Burned
            </span>
          </div>
        </div>

        <div className="relative h-44 flex items-end gap-1.5 pt-4 border-b border-slate-200">
          {/* Goal dashed line */}
          <div
            className="absolute inset-x-0 border-t border-dashed border-emerald-400/80 pointer-events-none"
            style={{ bottom: `${(targets.calories / maxCal) * 100}%` }}
          />
          {chartDays.map((d) => {
            const inH = Math.round((d.intake / maxCal) * 100);
            const outH = Math.round((d.burned / maxCal) * 100);
            return (
              <div key={d.date} className="flex-1 flex flex-col items-center gap-1 h-full justify-end group relative">
                <div className="w-full flex items-end justify-center gap-0.5 h-full">
                  <div
                    className="w-2.5 sm:w-3.5 bg-emerald-500 rounded-t transition-all"
                    style={{ height: `${Math.max(d.intake ? 4 : 0, inH)}%` }}
                    title={`${d.date}: ${d.intake} kcal in`}
                  />
                  <div
                    className="w-2.5 sm:w-3.5 bg-slate-200 rounded-t transition-all"
                    style={{ height: `${Math.max(d.burned ? 4 : 0, outH)}%` }}
                    title={`${d.date}: ~${d.burned} kcal burned`}
                  />
                </div>
                {range <= 14 && (
                  <span className="text-[10px] text-slate-400">
                    {format(new Date(`${d.date}T12:00:00`), 'd')}
                  </span>
                )}
              </div>
            );
          })}
        </div>
      </div>

      {/* Daily Activity Breakdown */}
      <div className="bg-white border border-slate-200/80 rounded-3xl p-6 shadow-card">
        <div className="flex items-start justify-between gap-4 mb-4">
          <div>
            <h2 className="font-bold text-slate-900">Daily Activity</h2>
            <p className="text-xs text-slate-500 mt-0.5">Steps, food intake, and estimated total daily burn</p>
          </div>
          <span className="text-xs text-slate-500 font-semibold">Goal {targets.steps.toLocaleString()} steps</span>
        </div>

        {activeDays.length === 0 ? (
          <p className="text-sm text-slate-500">No entries in this date range yet.</p>
        ) : (
          <div className="space-y-2.5">
            {[...activeDays].reverse().map((d) => {
              const completed = d.steps >= targets.steps;
              const pct = Math.min(100, Math.round((d.steps / targets.steps) * 100));
              return (
                <div
                  key={d.date}
                  className="grid grid-cols-[84px_minmax(0,1fr)_68px_72px] sm:grid-cols-[110px_minmax(0,1fr)_90px_100px] items-center gap-3 bg-slate-50 border border-slate-200/60 rounded-2xl px-3.5 py-3"
                >
                  <span className="text-xs sm:text-sm font-semibold text-slate-700">
                    {format(new Date(`${d.date}T12:00:00`), 'EEE, d MMM')}
                  </span>
                  <div className="min-w-0">
                    <div className="flex items-center gap-2">
                      <div className="h-2 flex-1 rounded-full bg-slate-200 overflow-hidden">
                        <div
                          className={`h-full rounded-full ${completed ? 'bg-emerald-600' : 'bg-emerald-400'}`}
                          style={{ width: `${pct}%` }}
                        />
                      </div>
                      {completed && <Check className="hidden sm:block w-4 h-4 text-emerald-600 shrink-0" />}
                    </div>
                    <p className="text-[11px] text-slate-500 mt-1">{d.steps.toLocaleString()} steps</p>
                  </div>
                  <div className="text-right">
                    <p className="text-sm font-bold tabular-nums text-slate-900">{d.intake || '—'}</p>
                    <p className="text-[10px] text-slate-400">in kcal</p>
                  </div>
                  <div className="text-right">
                    <p className="text-sm font-bold tabular-nums text-slate-700">{d.burned ? `~${d.burned}` : '—'}</p>
                    <p className="text-[10px] text-slate-400">out est.</p>
                  </div>
                </div>
              );
            })}
            <p className="text-[11px] text-slate-400 pt-2">
              Burned estimates combine Mifflin-St Jeor resting energy + NEAT + logged steps/workouts; informational only.
            </p>
          </div>
        )}
      </div>

      {/* Weigh-in History */}
      <div className="bg-white border border-slate-200/80 rounded-3xl p-6 shadow-card">
        <h2 className="font-bold text-slate-900 mb-3">Weigh-in History</h2>
        {weights.length === 0 ? (
          <p className="text-sm text-slate-500">No weigh-ins yet. Log your weight from the Today dashboard.</p>
        ) : (
          <ul className="grid sm:grid-cols-2 gap-2">
            {[...weights].reverse().map((l) => (
              <li
                key={l.id}
                className="flex justify-between items-center bg-slate-50 border border-slate-200/70 rounded-xl px-4 py-2.5 text-sm"
              >
                <span className="text-slate-600">{format(new Date(`${l.log_date}T12:00:00`), 'EEE, d MMM')}</span>
                <span className="font-bold tabular-nums text-slate-900">{l.weight_kg} kg</span>
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  );
}

function StatCard({ icon, label, value, sub }: { icon: React.ReactNode; label: string; value: string; sub: string }) {
  return (
    <div className="bg-white border border-slate-200/80 rounded-3xl p-5 shadow-card">
      <p className="text-xs font-semibold text-slate-500 flex items-center gap-1.5">
        {icon} {label}
      </p>
      <p className="text-2xl font-display font-extrabold mt-2 tabular-nums text-slate-900">{value}</p>
      <p className="text-xs text-slate-500 mt-1">{sub}</p>
    </div>
  );
}
