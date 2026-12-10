import { useState } from 'react';
import { motion } from 'framer-motion';
import { Send, Sparkles, Loader2, RotateCcw } from 'lucide-react';
import { useAuth } from '@/lib/auth';
import { askCoach, type CoachMessage } from '@/lib/coach';
import type { DailyLog, Meal } from '@/lib/types';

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
  const { profile } = useAuth();
  const [messages, setMessages] = useState<CoachMessage[]>([]);
  const [input, setInput] = useState('');
  const [busy, setBusy] = useState(false);
  const [mode, setMode] = useState<'local' | 'groq'>('local');

  const sendText = async (questionText: string) => {
    const question = questionText.trim();
    if (!question || busy) return;
    setInput('');
    setBusy(true);
    const next: CoachMessage[] = [...messages, { role: 'user', content: question }];
    setMessages(next);

    const res = await askCoach(question, messages, {
      profile,
      todayMeals: meals,
      todayLog,
      recentLogs,
    });
    setMode(res.mode);
    setMessages([...next, { role: 'assistant', content: res.reply }]);
    setBusy(false);
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    void sendText(input);
  };

  return (
    <motion.div
      initial={{ opacity: 0, y: 12 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ delay: 0.15 }}
      className="bg-white border border-slate-200/80 rounded-3xl p-6 shadow-card"
    >
      <div className="flex items-center justify-between gap-2 mb-1">
        <div className="flex items-center gap-2">
          <div className="w-8 h-8 rounded-xl bg-emerald-100 text-emerald-700 flex items-center justify-center">
            <Sparkles className="w-4 h-4" />
          </div>
          <div>
            <h2 className="font-bold text-slate-900 leading-none">AI Nutrition & Fitness Coach</h2>
            <p className="text-xs text-slate-500 mt-1">
              Context-aware guidance from your body blueprint, logged meals & activity
            </p>
          </div>
        </div>
        <div className="flex items-center gap-2">
          <span className="text-[10px] font-bold uppercase tracking-wider text-emerald-700 bg-emerald-50 border border-emerald-200 rounded-full px-2.5 py-1">
            {mode === 'groq' ? 'Groq AI Live' : 'Smart Coach'}
          </span>
          {messages.length > 0 && (
            <button
              type="button"
              onClick={() => setMessages([])}
              title="New chat"
              className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 hover:bg-slate-100 transition"
            >
              <RotateCcw className="w-4 h-4" />
            </button>
          )}
        </div>
      </div>

      {messages.length === 0 && (
        <div className="flex flex-wrap gap-2 my-4">
          {QUICK_PROMPTS.map((prompt) => (
            <button
              key={prompt}
              type="button"
              onClick={() => void sendText(prompt)}
              className="text-xs font-semibold text-slate-700 bg-slate-50 border border-slate-200 hover:border-emerald-400 hover:bg-emerald-50 hover:text-emerald-800 rounded-full px-3.5 py-1.5 transition"
            >
              {prompt}
            </button>
          ))}
        </div>
      )}

      {messages.length > 0 && (
        <div className="space-y-3 my-4 max-h-80 overflow-y-auto pr-1">
          {messages.map((m, i) => (
            <div key={i} className={`flex ${m.role === 'user' ? 'justify-end' : 'justify-start'}`}>
              <div
                className={`max-w-[85%] rounded-2xl px-4 py-2.5 text-sm whitespace-pre-wrap leading-relaxed ${
                  m.role === 'user'
                    ? 'bg-emerald-600 text-white font-medium rounded-br-md shadow-sm'
                    : 'bg-slate-50 border border-slate-200 text-slate-800 rounded-bl-md'
                }`}
              >
                {m.content}
              </div>
            </div>
          ))}
          {busy && (
            <div className="flex justify-start">
              <div className="bg-slate-50 border border-slate-200 rounded-2xl rounded-bl-md px-4 py-3">
                <Loader2 className="w-4 h-4 animate-spin text-emerald-600" />
              </div>
            </div>
          )}
        </div>
      )}

      <form onSubmit={handleSubmit} className="relative mt-2">
        <input
          value={input}
          onChange={(e) => setInput(e.target.value)}
          placeholder={messages.length ? 'Ask a follow-up (e.g. "vegetarian options" or "why?")…' : 'Ask anything about your meals, macros, workouts, or progress…'}
          className="w-full bg-slate-50 border border-slate-200 rounded-xl pl-4 pr-12 py-3 text-sm text-slate-900 placeholder:text-slate-400 focus:outline-none focus:bg-white focus:border-emerald-500 focus:ring-2 focus:ring-emerald-500/15 transition"
        />
        <button
          type="submit"
          disabled={busy || !input.trim()}
          className="absolute right-1.5 top-1/2 -translate-y-1/2 bg-emerald-600 hover:bg-emerald-700 disabled:opacity-40 text-white rounded-lg p-2 transition"
        >
          <Send className="w-4 h-4" />
        </button>
      </form>
    </motion.div>
  );
}
