import {
  forwardRef,
  useEffect,
  useId,
  useRef,
  type ButtonHTMLAttributes,
  type HTMLAttributes,
  type ReactNode,
} from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import {
  AlertCircle,
  AlertTriangle,
  CheckCircle2,
  HeartPulse,
  Info,
  Loader2,
  X,
  type LucideIcon,
} from 'lucide-react';

/* -------------------------------------------------------------------------- */
/*  Button                                                                    */
/* -------------------------------------------------------------------------- */

export type ButtonVariant =
  | 'primary'
  | 'secondary'
  | 'outline'
  | 'ghost'
  | 'danger'
  | 'dangerSoft'
  | 'brandSoft'
  | 'onForest'
  | 'onForestGhost';
export type ButtonSize = 'sm' | 'md' | 'lg' | 'icon' | 'iconSm';

const BUTTON_VARIANT: Record<ButtonVariant, string> = {
  primary: 'bg-primary text-primary-ink shadow-[0_10px_28px_-12px_rgba(139,92,246,0.9)] hover:bg-primary-hover',
  secondary: 'bg-surface text-ink border border-line hover:border-line2 hover:bg-surface2',
  outline: 'bg-transparent text-ink border border-line2 hover:bg-surface2',
  ghost: 'bg-transparent text-ink2 hover:bg-surface2 hover:text-ink',
  danger: 'bg-danger-solid text-danger-solid-ink shadow-card hover:brightness-95',
  dangerSoft: 'bg-danger-soft text-danger-text border border-danger-line hover:border-danger/60',
  brandSoft: 'bg-primary-soft text-primary-text border border-primary-soft2 hover:bg-primary-soft2',
  onForest: 'bg-surface text-ink shadow-card hover:bg-surface2',
  onForestGhost: 'bg-transparent text-forest-ink border border-forest-ink/25 hover:bg-forest-ink/10',
};

const BUTTON_SIZE: Record<ButtonSize, string> = {
  sm: 'h-8 px-3 text-xs rounded-lg gap-1.5',
  md: 'h-10 px-4 text-sm rounded-xl gap-2',
  lg: 'h-12 px-5 text-sm rounded-xl gap-2',
  icon: 'h-10 w-10 rounded-xl',
  iconSm: 'h-8 w-8 rounded-lg',
};

export interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: ButtonVariant;
  size?: ButtonSize;
  loading?: boolean;
  leftIcon?: ReactNode;
  rightIcon?: ReactNode;
  fullWidth?: boolean;
}

export const Button = forwardRef<HTMLButtonElement, ButtonProps>(function Button(
  {
    variant = 'primary',
    size = 'md',
    loading = false,
    leftIcon,
    rightIcon,
    fullWidth = false,
    className = '',
    children,
    disabled,
    type = 'button',
    ...rest
  },
  ref,
) {
  return (
    <button
      ref={ref}
      type={type}
      disabled={disabled || loading}
      className={`inline-flex select-none items-center justify-center whitespace-nowrap font-semibold leading-none transition duration-150 active:scale-[0.98] disabled:pointer-events-none disabled:opacity-50 ${
        BUTTON_VARIANT[variant]
      } ${BUTTON_SIZE[size]} ${fullWidth ? 'w-full' : ''} ${className}`}
      {...rest}
    >
      {loading ? (
        <Loader2 className="h-4 w-4 shrink-0 animate-spin" aria-hidden="true" />
      ) : (
        leftIcon
      )}
      {children}
      {!loading && rightIcon}
    </button>
  );
});

/* -------------------------------------------------------------------------- */
/*  Brand mark                                                                */
/* -------------------------------------------------------------------------- */

export function BrandMark({
  className = 'h-10 w-10 rounded-2xl',
  iconClassName = 'h-5 w-5',
}: {
  className?: string;
  iconClassName?: string;
}) {
  return (
    <span
      className={`brand-gradient inline-flex shrink-0 items-center justify-center text-white shadow-[0_8px_24px_-8px_rgba(168,85,247,0.8)] ${className}`}
      aria-hidden="true"
    >
      <HeartPulse className={iconClassName} strokeWidth={2.4} />
    </span>
  );
}

/* -------------------------------------------------------------------------- */
/*  Card                                                                      */
/* -------------------------------------------------------------------------- */

export function Card({ className = '', ...rest }: HTMLAttributes<HTMLDivElement>) {
  return <div className={`card ${className}`} {...rest} />;
}

/* -------------------------------------------------------------------------- */
/*  Badge                                                                     */
/* -------------------------------------------------------------------------- */

export type BadgeTone = 'neutral' | 'brand' | 'success' | 'warning' | 'danger' | 'info' | 'violet' | 'outline';

const BADGE_TONE: Record<BadgeTone, string> = {
  neutral: 'border-line bg-surface2 text-ink2',
  brand: 'border-primary-soft2 bg-primary-soft text-primary-text',
  success: 'border-success-line bg-success-soft text-success-text',
  warning: 'border-warn-line bg-warn-soft text-warn-text',
  danger: 'border-danger-line bg-danger-soft text-danger-text',
  info: 'border-info-line bg-info-soft text-info-text',
  violet: 'border-sleep/25 bg-sleep-soft text-sleep',
  outline: 'border-line2 bg-transparent text-muted',
};

export function Badge({
  tone = 'neutral',
  children,
  className = '',
}: {
  tone?: BadgeTone;
  children: ReactNode;
  className?: string;
}) {
  return (
    <span
      className={`inline-flex items-center gap-1 whitespace-nowrap rounded-full border px-2 py-0.5 text-[11px] font-semibold leading-none ${BADGE_TONE[tone]} ${className}`}
    >
      {children}
    </span>
  );
}

/* -------------------------------------------------------------------------- */
/*  Alert                                                                     */
/* -------------------------------------------------------------------------- */

export type AlertTone = 'info' | 'success' | 'warning' | 'danger' | 'brand';

const ALERT_TONE: Record<AlertTone, string> = {
  info: 'border-info-line bg-info-soft text-info-text',
  success: 'border-success-line bg-success-soft text-success-text',
  warning: 'border-warn-line bg-warn-soft text-warn-text',
  danger: 'border-danger-line bg-danger-soft text-danger-text',
  brand: 'border-primary-soft2 bg-primary-soft text-primary-text',
};

const ALERT_ICON: Record<AlertTone, LucideIcon> = {
  info: Info,
  success: CheckCircle2,
  warning: AlertTriangle,
  danger: AlertCircle,
  brand: Info,
};

export function Alert({
  tone = 'info',
  title,
  children,
  icon,
  className = '',
  role,
}: {
  tone?: AlertTone;
  title?: ReactNode;
  children?: ReactNode;
  icon?: ReactNode;
  className?: string;
  role?: 'status' | 'alert';
}) {
  const Icon = ALERT_ICON[tone];
  return (
    <div
      role={role ?? (tone === 'danger' ? 'alert' : 'status')}
      className={`flex items-start gap-2.5 rounded-2xl border px-3.5 py-3 text-xs ${ALERT_TONE[tone]} ${className}`}
    >
      <span className="mt-0.5 shrink-0" aria-hidden="true">
        {icon ?? <Icon className="h-4 w-4" />}
      </span>
      <div className="min-w-0 flex-1 leading-relaxed">
        {title ? <p className="font-bold">{title}</p> : null}
        {children ? <div className={title ? 'mt-0.5' : ''}>{children}</div> : null}
      </div>
    </div>
  );
}

/* -------------------------------------------------------------------------- */
/*  Field                                                                     */
/* -------------------------------------------------------------------------- */

export function Field({
  label,
  hint,
  children,
  className = '',
}: {
  label: ReactNode;
  hint?: ReactNode;
  children: ReactNode;
  className?: string;
}) {
  return (
    <label className={`block ${className}`}>
      <span className="field-label">{label}</span>
      {children}
      {hint ? <span className="field-hint block">{hint}</span> : null}
    </label>
  );
}

/* -------------------------------------------------------------------------- */
/*  Segmented control                                                         */
/* -------------------------------------------------------------------------- */

export interface SegmentedOption<T extends string> {
  value: T;
  label: ReactNode;
  icon?: ReactNode;
  disabled?: boolean;
}

export function Segmented<T extends string>({
  options,
  value,
  onChange,
  ariaLabel,
  className = '',
  size = 'md',
}: {
  options: SegmentedOption<T>[];
  value: T;
  onChange: (next: T) => void;
  ariaLabel: string;
  className?: string;
  size?: 'sm' | 'md';
}) {
  const layoutId = useId();
  const sizeCls = size === 'sm' ? 'h-8 px-3 text-xs' : 'h-9 px-3 text-[13px]';
  return (
    <div
      role="group"
      aria-label={ariaLabel}
      className={`inline-flex w-full items-center rounded-xl border border-line bg-surface2 p-1 ${className}`}
    >
      {options.map((opt) => {
        const active = opt.value === value;
        return (
          <button
            key={opt.value}
            type="button"
            aria-pressed={active}
            disabled={opt.disabled}
            onClick={() => onChange(opt.value)}
            className={`relative flex flex-1 items-center justify-center gap-1.5 rounded-lg font-semibold transition-colors disabled:opacity-50 ${
              sizeCls
            } ${active ? 'text-ink' : 'text-muted hover:text-ink'}`}
          >
            {active ? (
              <motion.span
                layoutId={layoutId}
                className="absolute inset-0 rounded-lg bg-surface shadow-card"
                transition={{ type: 'spring', bounce: 0.15, duration: 0.4 }}
              />
            ) : null}
            <span className="relative flex items-center gap-1.5 whitespace-nowrap">
              {opt.icon}
              {opt.label}
            </span>
          </button>
        );
      })}
    </div>
  );
}

/* -------------------------------------------------------------------------- */
/*  Toggle (role=switch)                                                      */
/* -------------------------------------------------------------------------- */

export function Toggle({
  checked,
  onChange,
  label,
  description,
  disabled = false,
  className = '',
}: {
  checked: boolean;
  onChange: (next: boolean) => void;
  label: ReactNode;
  description?: ReactNode;
  disabled?: boolean;
  className?: string;
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      disabled={disabled}
      onClick={() => onChange(!checked)}
      className={`flex w-full items-start justify-between gap-3 rounded-2xl border border-line bg-surface2 px-3.5 py-3 text-left transition-colors hover:border-line2 disabled:opacity-50 ${className}`}
    >
      <span className="min-w-0">
        <span className="block text-xs font-semibold text-ink">{label}</span>
        {description ? (
          <span className="mt-0.5 block text-[11px] leading-relaxed text-muted">{description}</span>
        ) : null}
      </span>
      <span
        aria-hidden="true"
        className={`relative mt-0.5 inline-flex h-5 w-9 shrink-0 items-center rounded-full border transition-colors ${
          checked ? 'border-primary bg-primary' : 'border-line2 bg-surface3'
        }`}
      >
        <span
          className={`inline-block h-3.5 w-3.5 rounded-full shadow-sm transition-transform ${
            checked
              ? 'translate-x-[19px] bg-primary-ink'
              : 'translate-x-[3px] bg-muted'
          }`}
        />
      </span>
    </button>
  );
}

/* -------------------------------------------------------------------------- */
/*  Modal                                                                     */
/* -------------------------------------------------------------------------- */

const modalStack: symbol[] = [];

const MODAL_SIZE = {
  sm: 'sm:max-w-md',
  md: 'sm:max-w-lg',
  lg: 'sm:max-w-2xl',
  xl: 'sm:max-w-3xl',
} as const;

export function Modal({
  open,
  onClose,
  labelledBy,
  closeLabel = 'Close dialog',
  size = 'md',
  children,
  className = '',
}: {
  open: boolean;
  onClose: () => void;
  labelledBy: string;
  closeLabel?: string;
  size?: keyof typeof MODAL_SIZE;
  children: ReactNode;
  className?: string;
}) {
  const panelRef = useRef<HTMLDivElement>(null);
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  useEffect(() => {
    if (!open) return;
    const modalId = Symbol('modal');
    modalStack.push(modalId);
    const previouslyFocused = document.activeElement as HTMLElement | null;
    const onKeyDown = (event: KeyboardEvent) => {
      // Only the top-most dialog reacts to Escape / traps focus, so stacked
      // dialogs (e.g. Privacy opened from Settings) never close together.
      if (modalStack[modalStack.length - 1] !== modalId) return;
      if (event.key === 'Escape') {
        event.stopPropagation();
        onCloseRef.current();
        return;
      }
      if (event.key !== 'Tab' || !panelRef.current) return;
      const focusable = Array.from(
        panelRef.current.querySelectorAll<HTMLElement>(
          'a[href], button:not([disabled]), textarea:not([disabled]), input:not([disabled]), select:not([disabled]), [tabindex]:not([tabindex="-1"])',
        ),
      ).filter((el) => el.offsetParent !== null || el === document.activeElement);
      if (focusable.length === 0) return;
      const first = focusable[0];
      const last = focusable[focusable.length - 1];
      if (event.shiftKey && document.activeElement === first) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first.focus();
      }
    };
    document.addEventListener('keydown', onKeyDown);
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    const focusTimer = window.setTimeout(() => panelRef.current?.focus(), 60);
    return () => {
      const stackIndex = modalStack.indexOf(modalId);
      if (stackIndex !== -1) modalStack.splice(stackIndex, 1);
      document.removeEventListener('keydown', onKeyDown);
      document.body.style.overflow = previousOverflow;
      window.clearTimeout(focusTimer);
      previouslyFocused?.focus?.();
    };
  }, [open]);

  return (
    <AnimatePresence>
      {open ? (
        <motion.div
          key="modal-backdrop"
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: 0.18 }}
          className="fixed inset-0 z-50 flex items-end justify-center bg-scrim/60 p-0 backdrop-blur-sm sm:items-center sm:p-6"
          onClick={onClose}
        >
          <motion.div
            key="modal-panel"
            ref={panelRef}
            tabIndex={-1}
            role="dialog"
            aria-modal="true"
            aria-labelledby={labelledBy}
            initial={{ opacity: 0, y: 32, scale: 0.985 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: 24, scale: 0.985 }}
            transition={{ type: 'spring', bounce: 0.12, duration: 0.4 }}
            onClick={(event) => event.stopPropagation()}
            className={`relative w-full ${MODAL_SIZE[size]} max-h-[91dvh] overflow-y-auto rounded-t-[28px] border border-line bg-surface text-ink shadow-float outline-none sm:rounded-3xl ${className}`}
          >
            <button
              type="button"
              onClick={onClose}
              aria-label={closeLabel}
              className="absolute right-3.5 top-3.5 z-20 inline-flex h-9 w-9 items-center justify-center rounded-xl border border-line bg-surface/90 text-muted backdrop-blur transition-colors hover:bg-surface2 hover:text-ink"
            >
              <X className="h-[18px] w-[18px]" />
            </button>
            {children}
          </motion.div>
        </motion.div>
      ) : null}
    </AnimatePresence>
  );
}

/* -------------------------------------------------------------------------- */
/*  PageHeader                                                                */
/* -------------------------------------------------------------------------- */

export function PageHeader({
  eyebrow,
  title,
  description,
  actions,
  icon: Icon,
}: {
  eyebrow?: string;
  title: ReactNode;
  description?: ReactNode;
  actions?: ReactNode;
  icon?: LucideIcon;
}) {
  return (
    <div className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
      <div className="min-w-0">
        {eyebrow ? (
          <p className="mb-1.5 text-[11px] font-bold uppercase tracking-[0.16em] text-primary-text">{eyebrow}</p>
        ) : null}
        <div className="flex items-center gap-3">
          {Icon ? (
            <span className="hidden h-11 w-11 shrink-0 items-center justify-center rounded-2xl border border-primary-soft2 bg-primary-soft text-primary-text sm:inline-flex">
              <Icon className="h-5 w-5" />
            </span>
          ) : null}
          <h1 className="font-display text-[26px] font-extrabold leading-tight tracking-tight text-ink sm:text-3xl">
            {title}
          </h1>
        </div>
        {description ? (
          <p className="mt-1.5 max-w-2xl text-sm leading-relaxed text-muted">{description}</p>
        ) : null}
      </div>
      {actions ? <div className="flex shrink-0 flex-wrap items-center gap-2">{actions}</div> : null}
    </div>
  );
}

/* -------------------------------------------------------------------------- */
/*  EmptyState                                                                */
/* -------------------------------------------------------------------------- */

export function EmptyState({
  icon: Icon,
  title,
  description,
  action,
  className = '',
}: {
  icon: LucideIcon;
  title: string;
  description: ReactNode;
  action?: ReactNode;
  className?: string;
}) {
  return (
    <div
      className={`flex flex-col items-center justify-center rounded-2xl border border-dashed border-line2 bg-surface2/60 px-5 py-8 text-center ${className}`}
    >
      <span className="mb-3 inline-flex h-11 w-11 items-center justify-center rounded-2xl border border-primary-soft2 bg-primary-soft text-primary-text">
        <Icon className="h-5 w-5" />
      </span>
      <p className="font-display text-sm font-bold text-ink">{title}</p>
      <p className="mt-1 max-w-sm text-xs leading-relaxed text-muted">{description}</p>
      {action ? <div className="mt-4 flex flex-wrap justify-center gap-2">{action}</div> : null}
    </div>
  );
}
