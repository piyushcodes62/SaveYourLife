import { motion, AnimatePresence } from 'framer-motion';
import { ShieldCheck, X } from 'lucide-react';

export default function PrivacyModal({ open, onClose }: { open: boolean; onClose: () => void }) {
  return (
    <AnimatePresence>
      {open && (
        <motion.div
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          className="fixed inset-0 z-50 bg-slate-900/45 backdrop-blur-sm flex items-end sm:items-center justify-center p-0 sm:p-6"
          onClick={onClose}
        >
          <motion.div
            initial={{ y: 40, opacity: 0 }}
            animate={{ y: 0, opacity: 1 }}
            exit={{ y: 40, opacity: 0 }}
            onClick={(e) => e.stopPropagation()}
            className="w-full sm:max-w-xl max-h-[88vh] overflow-y-auto bg-white border border-slate-200 rounded-t-3xl sm:rounded-3xl p-6 space-y-4 shadow-soft text-sm text-slate-700"
          >
            <div className="flex items-center justify-between gap-3 border-b border-slate-100 pb-3">
              <div className="flex items-center gap-2">
                <div className="w-8 h-8 rounded-xl bg-emerald-100 text-emerald-700 flex items-center justify-center">
                  <ShieldCheck className="w-4 h-4" />
                </div>
                <div>
                  <h2 className="text-lg font-display font-bold text-slate-900">Privacy & Portfolio Notice</h2>
                  <p className="text-[11px] text-slate-500">SaveYourLife — Portfolio / Demo Showcase</p>
                </div>
              </div>
              <button type="button" onClick={onClose} className="text-slate-400 hover:text-slate-700">
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="space-y-3 text-xs leading-relaxed">
              <div className="rounded-xl bg-amber-50 border border-amber-200 p-3 text-amber-900">
                <p className="font-bold">Portfolio Demo & Non-Medical Disclaimer</p>
                <p className="mt-0.5">
                  SaveYourLife is an educational portfolio/showcase project, not a medical service or clinical device.
                  Calorie, macro, BMI, and workout suggestions are informational estimates only.
                </p>
              </div>

              <section className="space-y-1">
                <h3 className="font-bold text-slate-900">1. Local Browser Storage</h3>
                <p>
                  Your profile targets, meals, weight, water, sleep, and activity logs (as well as the optional Demo
                  Sandbox) are stored locally in your browser&apos;s <code className="bg-slate-100 px-1 rounded">localStorage</code>.
                  Browser storage is <strong>not encrypted</strong> and can be accessed by scripts running in the same browser
                  origin. Avoid storing sensitive medical records here on shared devices.
                </p>
              </section>

              <section className="space-y-1">
                <h3 className="font-bold text-slate-900">2. Account Authentication</h3>
                <p>
                  When configured, account registration, email verification, password reset, and session cookies are managed
                  server-side via Supabase Auth with <code className="bg-slate-100 px-1 rounded">HttpOnly</code> cookies.
                  Phone verification is currently unavailable because no SMS provider is configured.
                </p>
              </section>

              <section className="space-y-1">
                <h3 className="font-bold text-slate-900">3. External APIs</h3>
                <ul className="list-disc pl-4 space-y-1">
                  <li>
                    <strong>Open Food Facts:</strong> Receives food search terms and barcode numbers directly from your browser.
                  </li>
                  <li>
                    <strong>USDA FoodData Central:</strong> When enabled by a server-side <code className="bg-slate-100 px-1 rounded">USDA_API_KEY</code>,
                    food queries pass through our <code className="bg-slate-100 px-1 rounded">/api/food</code> endpoint without exposing keys.
                  </li>
                  <li>
                    <strong>Groq AI Coach:</strong> When enabled by a server-side <code className="bg-slate-100 px-1 rounded">GROQ_API_KEY</code>,
                    your coach prompt and daily summary pass through <code className="bg-slate-100 px-1 rounded">/api/coach</code>. Otherwise, coaching runs 100% locally.
                  </li>
                  <li>
                    <strong>OCR Label Check:</strong> Images are processed locally on-device using Tesseract.js (language model assets load from jsDelivr/ProjectNaptha CDN).
                  </li>
                </ul>
              </section>

              <section className="space-y-1">
                <h3 className="font-bold text-slate-900">4. Deleting Your Data</h3>
                <p>
                  You can delete all locally stored SaveYourLife profile, meal, and activity data anytime from{' '}
                  <strong>Settings → Reset / Delete Local Data</strong> without affecting unrelated browser storage.
                </p>
              </section>
            </div>

            <button
              type="button"
              onClick={onClose}
              className="w-full bg-slate-900 hover:bg-slate-800 text-white font-bold py-2.5 rounded-xl text-xs transition"
            >
              Close
            </button>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}
