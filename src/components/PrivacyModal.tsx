import { ShieldCheck } from 'lucide-react';
import { Alert, Button, Modal } from '@/components/ui';

export default function PrivacyModal({ open, onClose }: { open: boolean; onClose: () => void }) {
  return (
    <Modal open={open} onClose={onClose} labelledBy="privacy-title" closeLabel="Close privacy notice" size="lg">
      <div className="space-y-5 p-5 sm:p-7">
        <div className="flex items-start gap-3 border-b border-line pb-4 pr-8">
          <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-2xl border border-primary-soft2 bg-primary-soft text-primary-text">
            <ShieldCheck className="h-5 w-5" />
          </span>
          <div className="min-w-0">
            <h2 id="privacy-title" className="font-display text-lg font-extrabold text-ink">
              Privacy &amp; Portfolio Notice
            </h2>
            <p className="mt-0.5 text-xs text-muted">SaveYourLife — Portfolio / Demo Showcase</p>
          </div>
        </div>

        <div className="space-y-4 text-[13px] leading-relaxed text-ink2">
          <Alert tone="warning" title="Portfolio Demo & Non-Medical Disclaimer">
            SaveYourLife is an educational portfolio/showcase project, not a medical service or clinical device.
            Calorie, macro, BMI, and workout suggestions are informational estimates only.
          </Alert>

          <section className="space-y-1.5">
            <h3 className="font-display text-sm font-bold text-ink">1. Local Browser Storage</h3>
            <p>
              Your profile targets, meals, weight, water, sleep, and activity logs (as well as the optional Demo
              Sandbox) are stored locally in your browser&apos;s <code className="code-chip">localStorage</code>.
              Browser storage is <strong className="font-semibold text-ink">not encrypted</strong> and can be accessed by
              scripts running in the same browser origin. Avoid storing sensitive medical records here on shared
              devices.
            </p>
          </section>

          <section className="space-y-1.5">
            <h3 className="font-display text-sm font-bold text-ink">2. Account Authentication</h3>
            <p>
              When configured, account registration, email verification, password reset, and session cookies are managed
              server-side via Supabase Auth with <code className="code-chip">HttpOnly</code> cookies. Phone verification
              is currently unavailable because no SMS provider is configured.
            </p>
          </section>

          <section className="space-y-1.5">
            <h3 className="font-display text-sm font-bold text-ink">3. External APIs</h3>
            <ul className="list-disc space-y-1.5 pl-5">
              <li>
                <strong className="font-semibold text-ink">Open Food Facts:</strong> Receives food search terms and
                barcode numbers directly from your browser.
              </li>
              <li>
                <strong className="font-semibold text-ink">USDA FoodData Central:</strong> When enabled by a server-side{' '}
                <code className="code-chip">USDA_API_KEY</code>, food queries pass through our{' '}
                <code className="code-chip">/api/food</code> endpoint without exposing keys.
              </li>
              <li>
                <strong className="font-semibold text-ink">Groq AI Coach:</strong> When enabled by a server-side{' '}
                <code className="code-chip">GROQ_API_KEY</code>, your coach prompt and daily summary pass through{' '}
                <code className="code-chip">/api/coach</code>. Otherwise, coaching runs 100% locally.
              </li>
              <li>
                <strong className="font-semibold text-ink">OCR Label Check:</strong> Images are processed locally
                on-device using Tesseract.js (language model assets load from jsDelivr/ProjectNaptha CDN).
              </li>
            </ul>
          </section>

          <section className="space-y-1.5">
            <h3 className="font-display text-sm font-bold text-ink">4. Managing &amp; Deleting Your Data</h3>
            <p>
              In <strong className="font-semibold text-ink">Settings</strong> you can export a JSON copy, re-sync your
              signed-in local cache from the server (or reset demo data), and permanently delete a registered account.
              Signed-in changes made while offline are queued in a per-account{' '}
              <code className="code-chip">localStorage</code> outbox and retried while the app is open. Daily reminders
              use browser notifications and only fire while SaveYourLife is open in a tab.
            </p>
          </section>
        </div>

        <div className="flex justify-end border-t border-line pt-4">
          <Button type="button" onClick={onClose} className="w-full sm:w-auto sm:min-w-[140px]">
            Close
          </Button>
        </div>
      </div>
    </Modal>
  );
}
