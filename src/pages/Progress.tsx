import { useEffect, useState } from 'react';
import { format, subDays } from 'date-fns';
import {
  Activity, Check, Download, FileSpreadsheet, Flame, Footprints, Lock, Scale, TrendingDown, TrendingUp,
} from 'lucide-react';
import { useAuth } from '@/lib/auth';
import { computeTargetsFromProfile, estimateCaloriesBurned } from '@/lib/nutrition';
import { getDailyLogs, getMealsForDateRange, getMeals } from '@/lib/storage';
import type { DailyLog, Meal } from '@/lib/types';
import { Alert, Badge, Button, Card, EmptyState, PageHeader } from '@/components/ui';

export default function Progress({ onOpenPricing }: { onOpenPricing?: () => void }) {
  const { session, userId, profile, entitlements } = useAuth();
  const [logs, setLogs] = useState<DailyLog[]>([]);
  const [meals, setMeals] = useState<Meal[]>([]);
  const [range, setRange] = useState(7);
  const [exportMsg, setExportMsg] = useState<string | null>(null);

  const maxAllowedDays = entitlements.limits.historyDaysLimit;
  const effectiveRange = Math.min(range, maxAllowedDays);

  useEffect(() => {
    if (!userId) return;
    const from = format(subDays(new Date(), effectiveRange - 1), 'yyyy-MM-dd');
    setLogs(getDailyLogs(userId, from));
    setMeals(getMealsForDateRange(userId, from));
  }, [userId, effectiveRange]);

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

  const chartDays = Array.from({ length: effectiveRange }, (_, i) => {
    const d = format(subDays(new Date(), effectiveRange - 1 - i), 'yyyy-MM-dd');
    const log = logsByDate.get(d);
    const intake = Math.round(caloriesByDate[d] ?? 0);
    const workoutBurn = (log?.workouts ?? []).reduce((s, w) => s + w.calories_burned, 0);
    const burned = estimateCaloriesBurned(profile, log?.steps ?? 0, workoutBurn) ?? 0;
    return { date: d, steps: log?.steps ?? 0, intake, burned, weight: log?.weight_kg ?? null };
  });

  const activeDays = chartDays.filter((d) => d.intake > 0 || d.steps > 0 || d.weight != null);
  const maxCal = Math.max(targets.calories, ...chartDays.map((d) => Math.max(d.intake, d.burned)), 2200);
  const avgIntake = activeDays.length
    ? Math.round(activeDays.reduce((s, d) => s + d.intake, 0) / activeDays.length)
    : 0;

  const downloadBlob = (content: string, filename: string, mime: string) => {
    const blob = new Blob([content], { type: mime });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    a.click();
    URL.revokeObjectURL(url);
  };

  const handleExportCsvReport = async () => {
    setExportMsg(null);
    if (!entitlements.limits.reportExport) {
      onOpenPricing?.();
      return;
    }
    try {
      const res = await fetch(`/api/data?resource=analytics-report&days=${effectiveRange}`, {
        credentials: 'same-origin',
      });
      if (!res.ok) {
        const err = (await res.json()) as { error?: string };
        setExportMsg(err.error || 'Pro subscription required for CSV analytics reports.');
        return;
      }
      const data = (await res.json()) as { csv: string };
      downloadBlob(data.csv, `saveyourlife-report-${effectiveRange}d.csv`, 'text/csv;charset=utf-8');
      setExportMsg('Downloaded CSV analytics report.');
    } catch {
      setExportMsg('Could not export report.');
    }
  };

  const handleExportAllJson = async () => {
    setExportMsg(null);
    if (!userId) return;
    if (!session?.isDemo) {
      try {
        const res = await fetch('/api/data?resource=export', { credentials: 'same-origin' });
        if (res.ok) {
          const json = await res.text();
          downloadBlob(json, 'saveyourlife-personal-data.json', 'application/json');
          setExportMsg('Downloaded your complete JSON data export.');
          return;
        }
      } catch {
        // fallback to local export
      }
    }
    const payload = {
      exportedAt: new Date().toISOString(),
      profile,
      meals: getMeals(userId),
      dailyLogs: getDailyLogs(userId),
    };
    downloadBlob(JSON.stringify(payload, null, 2), 'saveyourlife-local-data.json', 'application/json');
    setExportMsg('Downloaded local JSON data export.');
  };

  const exportIsError = Boolean(exportMsg && /could not|required|error/i.test(exportMsg));

  const chartSummary = activeDays.length
    ? `Calories intake vs estimated burn over the last ${effectiveRange} days. Average active-day intake ${avgIntake} kcal against a ${targets.calories} kcal target. ${activeDays.length} active days logged.`
    : `No nutrition, step, or weight entries logged in the last ${effectiveRange} days yet.`;

  return (
    <div className="mx-auto max-w-4xl space-y-6">
      <PageHeader
        eyebrow="Insights"
        icon={Activity}
        title="Your Progress"
        description={
          <>
            Last {effectiveRange} days of calories, steps, and body weight
            {entitlements.plan === 'free' ? ' (Free plan: up to 14 days)' : ' (Pro history)'}.
          </>
        }
        actions={
          <div className="flex flex-wrap items-center gap-1.5" role="group" aria-label="History range">
            {[7, 14, 30].map((r) => {
              const locked = r > maxAllowedDays;
              const active = effectiveRange === r;
              return (
                <button
                  key={r}
                  type="button"
                  onClick={() => (locked ? onOpenPricing?.() : setRange(r))}
                  aria-pressed={active}
                  aria-label={locked ? `${r} days — Pro feature, opens pricing` : `Show last ${r} days`}
                  className={`inline-flex h-9 items-center gap-1.5 rounded-xl border px-3.5 text-xs font-bold transition-colors ${
                    active
                      ? 'border-primary bg-primary text-primary-ink shadow-card'
                      : locked
                        ? 'border-line bg-surface2 text-muted hover:border-warn-line hover:text-warn-text'
                        : 'border-line bg-surface text-ink2 hover:border-primary-soft2 hover:text-ink'
                  }`}
                >
                  {locked && <Lock className="h-3 w-3" />}
                  {r} days
                </button>
              );
            })}
          </div>
        }
      />

      {/* Export Bar */}
      <Card className="flex flex-col gap-3 p-4 sm:flex-row sm:items-center sm:justify-between sm:px-5">
        <p className="text-xs leading-relaxed text-muted">
          Average active-day intake:{' '}
          <strong className="font-bold text-ink">{avgIntake || '—'} kcal</strong> (target {targets.calories} kcal)
        </p>
        <div className="flex flex-wrap gap-2">
          <Button
            type="button"
            variant="secondary"
            size="sm"
            onClick={() => void handleExportAllJson()}
            leftIcon={<Download className="h-3.5 w-3.5" />}
          >
            Export JSON
          </Button>
          <Button
            type="button"
            variant="brandSoft"
            size="sm"
            onClick={() => void handleExportCsvReport()}
            leftIcon={entitlements.limits.reportExport ? <FileSpreadsheet className="h-3.5 w-3.5" /> : <Lock className="h-3.5 w-3.5" />}
          >
            Export CSV Report (Pro)
          </Button>
        </div>
      </Card>

      {exportMsg && (
        <Alert tone={exportIsError ? 'danger' : 'success'} role={exportIsError ? 'alert' : 'status'}>
          {exportMsg}
        </Alert>
      )}

      {/* Stat Cards */}
      <div className="grid gap-4 sm:grid-cols-3">
        <StatCard
          icon={<Scale className="h-4 w-4" />}
          tone="info"
          label="Weight Change"
          value={delta == null ? '—' : `${delta > 0 ? '+' : ''}${delta.toFixed(1)} kg`}
          sub={weights.length < 2 ? 'Log weight on 2+ days for trend' : `Across ${weights.length} weigh-ins`}
        />
        <StatCard
          icon={<Footprints className="h-4 w-4" />}
          tone="brand"
          label="Average / Best Steps"
          value={avgSteps ? avgSteps.toLocaleString() : '—'}
          sub={`Best: ${bestSteps ? bestSteps.toLocaleString() : '—'} · Goal ${targets.steps.toLocaleString()}`}
        />
        <StatCard
          icon={
            delta != null && delta < 0 ? (
              <TrendingDown className="h-4 w-4" />
            ) : (
              <TrendingUp className="h-4 w-4" />
            )
          }
          tone="brand"
          label="Current Weight & BMI"
          value={profile?.weight_kg ? `${profile.weight_kg} kg` : '—'}
          sub={`BMI ${targets.bmi} (${targets.bmiCategory})`}
        />
      </div>

      {/* Calories Intake vs Burned Chart */}
      <Card className="space-y-5 p-5 sm:p-6">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
          <div className="flex items-start gap-3">
            <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border border-warn-line bg-warn-soft text-warn-text">
              <Flame className="h-4 w-4" />
            </span>
            <div>
              <h2 className="font-display text-base font-extrabold text-ink">Calories Intake vs. Estimated Burn</h2>
              <p className="mt-0.5 text-xs text-muted">Dashed line = {targets.calories} kcal daily target</p>
            </div>
          </div>
          <div className="flex items-center gap-4 text-xs font-semibold text-ink2">
            <span className="flex items-center gap-1.5">
              <span className="h-2.5 w-2.5 rounded-sm bg-primary" aria-hidden="true" /> Intake
            </span>
            <span className="flex items-center gap-1.5">
              <span className="h-2.5 w-2.5 rounded-sm bg-line2" aria-hidden="true" /> Est. Burned
            </span>
          </div>
        </div>

        <div
          role="img"
          aria-label={chartSummary}
          className="relative flex h-48 items-end gap-1.5 border-b border-line pt-4"
        >
          <div
            className="pointer-events-none absolute inset-x-0 border-t border-dashed border-primary/70"
            style={{ bottom: `${(targets.calories / maxCal) * 100}%` }}
          >
            <span className="absolute -top-5 right-0 rounded-md border border-primary-soft2 bg-primary-soft px-1.5 py-0.5 text-[11px] font-bold tabular-nums text-primary-text">
              {targets.calories}
            </span>
          </div>
          {chartDays.map((d) => {
            const inH = Math.round((d.intake / maxCal) * 100);
            const outH = Math.round((d.burned / maxCal) * 100);
            const dayLabel = format(new Date(`${d.date}T12:00:00`), 'EEE, d MMM');
            return (
              <div key={d.date} className="group relative flex h-full min-w-0 flex-1 flex-col items-center justify-end gap-1">
                <div className="flex h-full w-full min-w-0 items-end justify-center gap-0.5">
                  <div
                    className="min-w-0 flex-1 rounded-t bg-primary transition-all sm:max-w-[0.875rem]"
                    style={{ maxWidth: effectiveRange > 14 ? 6 : undefined, height: `${Math.max(d.intake ? 4 : 0, inH)}%` }}
                    title={`${dayLabel}: ${d.intake} kcal in`}
                  />
                  <div
                    className="min-w-0 flex-1 rounded-t bg-line2 transition-all sm:max-w-[0.875rem]"
                    style={{ maxWidth: effectiveRange > 14 ? 6 : undefined, height: `${Math.max(d.burned ? 4 : 0, outH)}%` }}
                    title={`${dayLabel}: ~${d.burned} kcal burned`}
                  />
                </div>
                {effectiveRange <= 14 && (
                  <span className="text-[11px] tabular-nums text-faint">
                    {format(new Date(`${d.date}T12:00:00`), 'd')}
                  </span>
                )}
              </div>
            );
          })}
        </div>

        {activeDays.length === 0 && (
          <p className="rounded-xl border border-dashed border-line2 bg-surface2 px-3.5 py-3 text-center text-xs text-muted">
            No intake, step, or weight entries in this range yet. Your chart will fill in as you log your day.
          </p>
        )}

        <div className="sr-only">
          <table>
            <caption>Daily intake and estimated burn for the selected range</caption>
            <thead>
              <tr>
                <th scope="col">Date</th>
                <th scope="col">Intake (kcal)</th>
                <th scope="col">Estimated burn (kcal)</th>
              </tr>
            </thead>
            <tbody>
              {chartDays.map((d) => (
                <tr key={d.date}>
                  <td>{d.date}</td>
                  <td>{d.intake}</td>
                  <td>{d.burned}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Card>

      {/* Daily Activity Breakdown */}
      <Card className="space-y-5 p-5 sm:p-6">
        <div className="flex flex-col gap-2 sm:flex-row sm:items-start sm:justify-between">
          <div>
            <h2 className="font-display text-base font-extrabold text-ink">Daily Activity</h2>
            <p className="mt-0.5 text-xs text-muted">Steps, food intake, and estimated total daily burn</p>
          </div>
          <Badge tone="neutral" className="self-start">Goal {targets.steps.toLocaleString()} steps</Badge>
        </div>

        {activeDays.length === 0 ? (
          <EmptyState
            icon={Footprints}
            title="No activity logged in this range"
            description="Log meals, steps, or a weigh-in from the Today dashboard and your daily breakdown will appear here."
          />
        ) : (
          <div className="space-y-2.5">
            {[...activeDays].reverse().map((d) => {
              const completed = d.steps >= targets.steps;
              const pct = Math.min(100, Math.round((d.steps / targets.steps) * 100));
              return (
                <div
                  key={d.date}
                  className="rounded-2xl border border-line bg-surface2/70 px-3.5 py-3 sm:grid sm:grid-cols-[118px_minmax(0,1fr)_88px_92px] sm:items-center sm:gap-3"
                >
                  <div className="flex items-center justify-between gap-2 sm:block">
                    <span className="text-sm font-semibold text-ink">
                      {format(new Date(`${d.date}T12:00:00`), 'EEE, d MMM')}
                    </span>
                    <span className="text-xs text-muted sm:hidden">
                      {d.intake ? `${d.intake} in` : '— in'} · {d.burned ? `~${d.burned} out` : '— out'}
                    </span>
                  </div>
                  <div className="mt-2 min-w-0 sm:mt-0">
                    <div className="flex items-center gap-2">
                      <div className="h-2 flex-1 overflow-hidden rounded-full bg-surface3">
                        <div
                          className={`h-full rounded-full ${completed ? 'bg-primary' : 'bg-success'}`}
                          style={{ width: `${pct}%` }}
                        />
                      </div>
                      {completed && <Check className="h-4 w-4 shrink-0 text-primary" aria-label="Step goal met" />}
                    </div>
                    <p className="mt-1 text-xs text-muted">{d.steps.toLocaleString()} steps</p>
                  </div>
                  <div className="hidden text-right sm:block">
                    <p className="text-sm font-bold tabular-nums text-ink">{d.intake || '—'}</p>
                    <p className="text-[11px] text-faint">in kcal</p>
                  </div>
                  <div className="hidden text-right sm:block">
                    <p className="text-sm font-bold tabular-nums text-ink2">{d.burned ? `~${d.burned}` : '—'}</p>
                    <p className="text-[11px] text-faint">out est.</p>
                  </div>
                </div>
              );
            })}
            <p className="pt-1 text-[11px] leading-relaxed text-faint">
              Burned estimates combine Mifflin-St Jeor resting energy + NEAT + logged steps/workouts; informational only.
            </p>
          </div>
        )}
      </Card>

      {/* Weigh-in History */}
      <Card className="space-y-4 p-5 sm:p-6">
        <div className="flex items-center justify-between gap-2">
          <h2 className="font-display text-base font-extrabold text-ink">Weigh-in History</h2>
          <Badge tone="neutral">{weights.length} entries</Badge>
        </div>
        {weights.length === 0 ? (
          <EmptyState
            icon={Scale}
            title="No weigh-ins yet"
            description="Log your weight from the Today dashboard to start tracking your trend over time."
          />
        ) : (
          <ul className="grid gap-2 sm:grid-cols-2">
            {[...weights].reverse().map((l) => (
              <li
                key={l.id}
                className="flex items-center justify-between gap-2 rounded-xl border border-line bg-surface2/70 px-4 py-2.5 text-sm"
              >
                <span className="text-ink2">{format(new Date(`${l.log_date}T12:00:00`), 'EEE, d MMM')}</span>
                <span className="font-bold tabular-nums text-ink">{l.weight_kg} kg</span>
              </li>
            ))}
          </ul>
        )}
      </Card>
    </div>
  );
}

function StatCard({
  icon,
  label,
  value,
  sub,
  tone = 'brand',
}: {
  icon: React.ReactNode;
  label: string;
  value: string;
  sub: string;
  tone?: 'brand' | 'info';
}) {
  return (
    <Card className="p-5">
      <p className="flex items-center gap-2 text-xs font-semibold text-muted">
        <span
          className={`inline-flex h-7 w-7 items-center justify-center rounded-lg ${
            tone === 'info' ? 'bg-info-soft text-info-text' : 'bg-primary-soft text-primary-text'
          }`}
        >
          {icon}
        </span>
        {label}
      </p>
      <p className="mt-3 font-display text-2xl font-extrabold tabular-nums tracking-tight text-ink">{value}</p>
      <p className="mt-1 text-xs leading-relaxed text-muted">{sub}</p>
    </Card>
  );
}
