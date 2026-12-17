// Shared server-side input validation and sanitization helpers.

const EMAIL_RE =
  /^[a-z0-9.!#$%&'*+/=?^_`{|}~-]+@[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)+$/i;

const E164_PHONE_RE = /^\+[1-9]\d{7,14}$/;
const OTP_RE = /^\d{6}$/;

const BLOCKED_PASSWORDS = new Set([
  'password',
  'password1',
  'password123',
  '12345678',
  '123456789',
  '1234567890',
  'qwerty123',
  'letmein1',
  'welcome1',
  'admin123',
]);

export type ValidationResult<T> =
  | { ok: true; value: T }
  | { ok: false; error: string };

function hasControlChars(s: string): boolean {
  for (let i = 0; i < s.length; i++) {
    const code = s.charCodeAt(i);
    if (code < 32 || code === 127) return true;
  }
  return false;
}

export function stripControlChars(s: string, replacement = ''): string {
  let out = '';
  for (let i = 0; i < s.length; i++) {
    const code = s.charCodeAt(i);
    out += code < 32 || code === 127 ? replacement : s[i];
  }
  return out;
}

export function validateEmail(raw: unknown): ValidationResult<string> {
  if (typeof raw !== 'string') {
    return { ok: false, error: 'Enter a valid email address.' };
  }
  const email = raw.trim().toLowerCase();
  if (!email || email.length > 254) {
    return { ok: false, error: 'Enter a valid email address.' };
  }
  if (/\s/.test(email) || hasControlChars(email) || email.includes('..')) {
    return { ok: false, error: 'Enter a valid email address.' };
  }
  const [local, domain] = email.split('@');
  if (!local || !domain || local.length > 64 || domain.length > 253) {
    return { ok: false, error: 'Enter a valid email address.' };
  }
  if (!EMAIL_RE.test(email)) {
    return { ok: false, error: 'Enter a valid email address.' };
  }
  const tld = domain.split('.').pop() ?? '';
  if (tld.length < 2 || !/^[a-z]{2,24}$/i.test(tld)) {
    return { ok: false, error: 'Enter a valid email domain.' };
  }
  return { ok: true, value: email };
}

export function normalizePhoneE164(raw: string): string {
  return raw.replace(/[\s().-]/g, '').trim();
}

export function validateOptionalPhone(raw: unknown): ValidationResult<string | null> {
  if (raw == null || (typeof raw === 'string' && raw.trim() === '')) {
    return { ok: true, value: null };
  }
  if (typeof raw !== 'string') {
    return { ok: false, error: 'Enter a valid phone number with country code (e.g. +919876543210).' };
  }
  const normalized = normalizePhoneE164(raw);
  if (!E164_PHONE_RE.test(normalized)) {
    return {
      ok: false,
      error: 'Phone number must include a country code in E.164 format (e.g. +919876543210 or +14155552671).',
    };
  }
  return { ok: true, value: normalized };
}

export function validatePasswordPolicy(raw: unknown): ValidationResult<string> {
  if (typeof raw !== 'string') {
    return { ok: false, error: 'Password must be between 8 and 128 characters.' };
  }
  if (raw.length < 8 || raw.length > 128) {
    return { ok: false, error: 'Password must be between 8 and 128 characters.' };
  }
  if (!/[A-Za-z]/.test(raw) || !/\d/.test(raw)) {
    return { ok: false, error: 'Password must contain at least one letter and one number.' };
  }
  if (BLOCKED_PASSWORDS.has(raw.toLowerCase())) {
    return { ok: false, error: 'Choose a less predictable password.' };
  }
  return { ok: true, value: raw };
}

export function validateOtpCode(raw: unknown): ValidationResult<string> {
  if (typeof raw !== 'string') {
    return { ok: false, error: 'Enter the 6-digit verification code.' };
  }
  const code = raw.trim();
  if (!OTP_RE.test(code)) {
    return { ok: false, error: 'Verification code must be 6 digits.' };
  }
  return { ok: true, value: code };
}

export function sanitizeFullName(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const cleaned = stripControlChars(raw).trim().slice(0, 80);
  return cleaned || null;
}

export function buildSafeRedirectUrl(origin: string, searchParams: string): string | undefined {
  try {
    const parsed = new URL(origin);
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return undefined;
    if (parsed.protocol === 'http:' && parsed.hostname !== 'localhost' && parsed.hostname !== '127.0.0.1') {
      return undefined;
    }
    const cleanQuery = searchParams.startsWith('?') ? searchParams : `?${searchParams}`;
    return `${parsed.origin}/${cleanQuery}`;
  } catch {
    return undefined;
  }
}

export function sanitizeSearchQuery(raw: unknown, maxLen = 80): string {
  if (typeof raw !== 'string') return '';
  return stripControlChars(raw).trim().slice(0, maxLen);
}
