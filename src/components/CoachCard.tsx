import { useEffect, useRef, useState } from 'react';
import { motion } from 'framer-motion';
import {
  ArrowRight, Loader2, MessageCircle, RotateCcw, Send, ShieldCheck, Sparkles, UserRound,
} from 'lucide-react';
import { useAuth } from '@/lib/auth';
import { askCoach, type CoachMessage, type CoachQuotaInfo } from '@/lib/coach';
import { upsertProfile } from '@/lib/storage';
import { syncProfileToServer } from '@/lib/sync';
import type { DailyLog, Meal } from '@/lib/types';
import { Alert, Badge } from '@/components/ui';

const QUICK_PROMPTS = [
  'Review my day',
  'What should I eat next?',
  'Explain my calorie formula',
  'Give me a workout',
  'How do I hit protein?',
];

export default function CoachCard({
  meals,
  todayLog,
  recentLogs,
}: {
  meals: Meal[];
  todayLog: DailyLog | null;
  recentLogs: DailyLog[];
}) {
  const { session, profile, entitlements, refreshProfile } = useAuth();
  const [messages, setMessages] = useState<CoachMessage[]>([]);
  const [input, setInput] = useState('');
  const [busy, setBusy] = useState(false);
  const [mode, setMode] = useState<'local' | 'groq'>('local');
  const [quota, setQuota] = useState<CoachQuotaInfo | null>(null);
  const [chatError, setChatError] = useState<string | null>(null);
  const scrollRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    void fetch('/api/coach', { credentials: 'same-origin' })
      .then((r) => (r.ok ? r.json() : null))
      .then((data: { quota?: CoachQuotaInfo; plan?: 'free' | 'pro' } | null) => {
        if (data?.quota) setQuota({ ...data.quota, plan: data.plan });
      })
      .catch(() => {});
  }, [entitlements.plan]);

  useEffect(() => {
    if (!scrollRef.current) return;
    scrollRef.current.scrollTop = scrollRef.current.scrollHeight;
  }, [messages, busy]);

  const toggleConsent = async () => {
    if (!profile) return;
    const updated = upsertProfile({
      ...profile,
      ai_consent: !profile.ai_consent,
      updated_at: new Date().toISOString(),
    });
    await syncProfileToServer(updated, Boolean(session?.isDemo));
    await refreshProfile();
  };

  const sendText = async (questionText: string) => {
    const question = questionText.trim();
    if (!question || busy) return;
    setInput('');
    setBusy(true);
    setChatError(null);
    const next: CoachMessage[] = [...messages, { role: 'user', content: question }];
    setMessages(next);

    try {
      const res = await askCoach(question, messages, {
        profile,
        todayMeals: meals,
        todayLog,
        recentLogs,
      });
      setMode(res.mode);
      if (res.quota) setQuota(res.quota);
      setMessages([...next, { role: 'assistant', content: res.reply }]);
    } catch {
      setChatError('The coach could not respond right now. Check your connection and try again.');
    } finally {
      setBusy(false);
    }
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    void sendText(input);
  };

  const resetChat = () => {
    setMessages([]);
    setChatError(null);
  };

  return (
    <motion.section
      initial={{ opacity: 0, y: 12 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ delay: 0.08 }}
      aria-labelledby="coach-heading"
      className="card overflow-hidden"
    >
      {/* Header */}
      <div className="flex flex-col gap-3 border-b border-line bg-surface2/60 px-5 py-4 sm:flex-row sm:items-center sm:justify-between sm:px-6">
        <div className="flex items-start gap-3">
          <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-2xl bg-primary text-primary-ink shadow-card">
            <Sparkles className="h-5 w-5" />
          </span>
          <div className="min-w-0">
            <h2 id="coach-heading" className="font-display text-base font-extrabold text-ink">
              AI Wellness &amp; Nutrition Coach
            </h2>
            <p className="mt-0.5 text-xs leading-relaxed text-muted">
              Informational wellness guidance — not medical diagnosis or treatment
            </p>
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {quota && (
            <Badge tone="neutral">
              {quota.remaining}/{quota.limit} chats today · {entitlements.plan.toUpperCase()}
            </Badge>
          )}
          <Badge tone={mode === 'groq' ? 'success' : 'brand'}>
            <span className={`h-1.5 w-1.5 rounded-full ${mode === 'groq' ? 'bg-success' : 'bg-primary'}`} aria-hidden="true" />
            {mode === 'groq' ? 'Groq AI Live' : 'Smart Coach'}
          </Badge>
          {messages.length > 0 && (
            <button
              type="button"
              onClick={resetChat}
              title="New chat"
              aria-label="Start a new coach conversation"
              className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-line bg-surface text-muted transition-colors hover:border-line2 hover:text-ink"
            >
              <RotateCcw className="h-3.5 w-3.5" />
            </button>
          )}
        </div>
      </div>

      <div className="space-y-4 p-5 sm:p-6">
        {/* Consent & allergy awareness strip */}
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-line bg-surface2 px-3.5 py-2.5 text-xs text-ink2">
          <span className="flex min-w-0 items-start gap-2">
            <ShieldCheck className="mt-0.5 h-3.5 w-3.5 shrink-0 text-primary-text" />
            <span className="leading-relaxed">
              {profile?.ai_consent
                ? 'Personalized meal context enabled'
                : 'Private mode: meal logs are not sent to external AI'}
              {profile?.dietary_preference && profile.dietary_preference !== 'none'
                ? ` · Diet: ${profile.dietary_preference.replace('_', ' ')}`
                : ''}
              {profile?.allergies && profile.allergies.length > 0
                ? ` · Avoiding: ${profile.allergies.join(', ')}`
                : ''}
            </span>
          </span>
          {profile && (
            <button
              type="button"
              onClick={() => void toggleConsent()}
              className="shrink-0 rounded-lg px-2 py-1 text-xs font-bold text-primary-text transition-colors hover:bg-primary-soft"
            >
              {profile.ai_consent ? 'Pause context sharing' : 'Enable meal context'}
            </button>
          )}
        </div>

        {/* Conversation / empty state */}
        {messages.length === 0 ? (
          <div className="rounded-2xl border border-dashed border-line2 bg-surface2/50 p-5 sm:p-6">
            <div className="flex items-start gap-3">
              <span className="hidden h-9 w-9 shrink-0 items-center justify-center rounded-xl border border-primary-soft2 bg-primary-soft text-primary-text sm:inline-flex">
                <MessageCircle className="h-4 w-4" />
              </span>
              <div>
                <p className="font-display text-sm font-bold text-ink">Ask about today&apos;s meals, macros, or movement</p>
                <p className="mt-1 max-w-xl text-xs leading-relaxed text-muted">
                  Pick a suggested prompt below or type your own question. You stay in control of whether meal context
                  is shared with an external AI provider.
                </p>
              </div>
            </div>
            <div className="mt-4 grid gap-2 sm:grid-cols-2">
              {QUICK_PROMPTS.map((prompt) => (
                <button
                  key={prompt}
                  type="button"
                  disabled={busy}
                  onClick={() => void sendText(prompt)}
                  className="group flex items-center justify-between gap-3 rounded-xl border border-line bg-surface px-3.5 py-2.5 text-left text-xs font-semibold text-ink2 transition-all hover:border-primary-soft2 hover:bg-primary-soft hover:text-primary-text disabled:opacity-50"
                >
                  <span>{prompt}</span>
                  <ArrowRight className="h-3.5 w-3.5 shrink-0 text-faint transition-transform group-hover:translate-x-0.5 group-hover:text-primary-text" />
                </button>
              ))}
            </div>
          </div>
        ) : (
          <div
            ref={scrollRef}
            role="log"
            aria-live="polite"
            aria-label="Coach conversation"
            className="max-h-[420px] space-y-4 overflow-y-auto pr-1"
          >
            {messages.map((m, i) => {
              const isUser = m.role === 'user';
              return (
                <div key={i} className={`flex items-start gap-2.5 ${isUser ? 'flex-row-reverse' : ''}`}>
                  <span
                    className={`mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-lg border ${
                      isUser
                        ? 'border-line bg-surface2 text-ink2'
                        : 'border-primary-soft2 bg-primary-soft text-primary-text'
                    }`}
                    aria-hidden="true"
                  >
                    {isUser ? <UserRound className="h-3.5 w-3.5" /> : <Sparkles className="h-3.5 w-3.5" />}
                  </span>
                  <div
                    className={`max-w-[85%] whitespace-pre-wrap rounded-2xl px-4 py-3 text-sm leading-relaxed sm:max-w-[78%] ${
                      isUser
                        ? 'rounded-tr-md bg-primary font-medium text-primary-ink'
                        : 'rounded-tl-md border border-line bg-surface2 text-ink'
                    }`}
                  >
                    <span className="sr-only">{isUser ? 'You said: ' : 'Coach replied: '}</span>
                    {m.content}
                  </div>
                </div>
              );
            })}
            {busy && (
              <div className="flex items-start gap-2.5">
                <span className="mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-lg border border-primary-soft2 bg-primary-soft text-primary-text">
                  <Sparkles className="h-3.5 w-3.5" />
                </span>
                <div className="flex items-center gap-2 rounded-2xl rounded-tl-md border border-line bg-surface2 px-4 py-3">
                  <span className="flex items-center gap-1" aria-hidden="true">
                    <span className="typing-dot h-1.5 w-1.5 rounded-full bg-primary" />
                    <span className="typing-dot h-1.5 w-1.5 rounded-full bg-primary [animation-delay:150ms]" />
                    <span className="typing-dot h-1.5 w-1.5 rounded-full bg-primary [animation-delay:300ms]" />
                  </span>
                  <span className="text-xs font-medium text-muted">Coach is thinking…</span>
                </div>
              </div>
            )}
          </div>
        )}

        {chatError && <Alert tone="danger">{chatError}</Alert>}

        {/* Composer */}
        <form onSubmit={handleSubmit} className="space-y-2">
          <label htmlFor="coach-input" className="sr-only">
            Message the AI wellness coach
          </label>
          <div className="relative">
            <input
              id="coach-input"
              value={input}
              onChange={(e) => setInput(e.target.value)}
              disabled={busy}
              placeholder={
                messages.length
                  ? 'Ask a follow-up (e.g. "vegetarian options" or "why?")…'
                  : 'Ask anything about your meals, macros, workouts, or progress…'
              }
              className="field h-12 rounded-2xl pl-4 pr-14 text-sm disabled:opacity-60"
            />
            <button
              type="submit"
              disabled={busy || !input.trim()}
              aria-label="Send message to AI Coach"
              className="absolute right-1.5 top-1/2 inline-flex h-9 w-9 -translate-y-1/2 items-center justify-center rounded-xl bg-primary text-primary-ink shadow-card transition-all hover:bg-primary-hover active:scale-95 disabled:pointer-events-none disabled:opacity-40"
            >
              {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Send className="h-4 w-4" />}
            </button>
          </div>
          <div className="flex flex-wrap items-center justify-between gap-2 px-1 text-[11px] text-faint">
            <span>Press Enter to send</span>
            <span>Estimates only — verify labels &amp; consult a professional for medical advice.</span>
          </div>
        </form>
      </div>
    </motion.section>
  );
}
