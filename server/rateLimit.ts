import { createHash, randomBytes } from 'node:crypto';

// ---------------------------------------------------------------------------
// Server-side Rate Limiter & Temporary Lockout Engine
// Backends (selected automatically in priority order):
//   1. Upstash Redis REST API (UPSTASH_REDIS_REST_URL + UPSTASH_REDIS_REST_TOKEN)
//   2. Supabase Postgres RPC (SUPABASE_URL + SUPABASE_SERVICE_ROLE_KEY -> check_rate_limit)
//   3. Process-memory sliding window + lockout map (dev, single-instance, tests)
// ---------------------------------------------------------------------------

export interface RateLimitResult {
  allowed: boolean;
  retryAfterSeconds: number;
  remaining: number;
  reason?: 'rate_limit' | 'cooldown' | 'lockout';
}

export interface RateLimitStore {
  incrementWindow(key: string, windowSeconds: number, limit: number): Promise<RateLimitResult>;
  checkAndSetCooldown(key: string, cooldownSeconds: number): Promise<RateLimitResult>;
  recordFailureAndCheckLockout(
    key: string,
    maxFailures: number,
    windowSeconds: number,
    lockoutSeconds: number,
  ): Promise<RateLimitResult>;
  isLockedOut(key: string): Promise<RateLimitResult>;
  clearFailures(key: string): Promise<void>;
}

interface MemoryBucket {
  count: number;
  resetAt: number;
}

interface MemoryFailureState {
  failures: number;
  windowResetAt: number;
  lockedUntil: number;
}

const MEMORY_GLOBAL_KEY = '__SYL_RATE_LIMIT_STORE__';

export class MemoryRateLimitStore implements RateLimitStore {
  private windows = new Map<string, MemoryBucket>();
  private cooldowns = new Map<string, number>();
  private failures = new Map<string, MemoryFailureState>();
  private nowFn: () => number;

  constructor(nowFn: () => number = () => Date.now()) {
    this.nowFn = nowFn;
  }

  private pruneIfNeeded(): void {
    if (this.windows.size + this.cooldowns.size + this.failures.size < 2000) return;
    const now = this.nowFn();
    for (const [k, v] of this.windows) {
      if (v.resetAt <= now) this.windows.delete(k);
    }
    for (const [k, until] of this.cooldowns) {
      if (until <= now) this.cooldowns.delete(k);
    }
    for (const [k, v] of this.failures) {
      if (v.windowResetAt <= now && v.lockedUntil <= now) this.failures.delete(k);
    }
  }

  async incrementWindow(key: string, windowSeconds: number, limit: number): Promise<RateLimitResult> {
    this.pruneIfNeeded();
    const now = this.nowFn();
    const existing = this.windows.get(key);
    if (!existing || existing.resetAt <= now) {
      this.windows.set(key, { count: 1, resetAt: now + windowSeconds * 1000 });
      return { allowed: true, retryAfterSeconds: 0, remaining: Math.max(0, limit - 1) };
    }
    if (existing.count >= limit) {
      const retryAfterSeconds = Math.max(1, Math.ceil((existing.resetAt - now) / 1000));
      return { allowed: false, retryAfterSeconds, remaining: 0, reason: 'rate_limit' };
    }
    existing.count += 1;
    return {
      allowed: true,
      retryAfterSeconds: 0,
      remaining: Math.max(0, limit - existing.count),
    };
  }

  async checkAndSetCooldown(key: string, cooldownSeconds: number): Promise<RateLimitResult> {
    this.pruneIfNeeded();
    const now = this.nowFn();
    const until = this.cooldowns.get(key) ?? 0;
    if (until > now) {
      return {
        allowed: false,
        retryAfterSeconds: Math.max(1, Math.ceil((until - now) / 1000)),
        remaining: 0,
        reason: 'cooldown',
      };
    }
    this.cooldowns.set(key, now + cooldownSeconds * 1000);
    return { allowed: true, retryAfterSeconds: 0, remaining: 1 };
  }

  async isLockedOut(key: string): Promise<RateLimitResult> {
    const now = this.nowFn();
    const st = this.failures.get(key);
    if (st && st.lockedUntil > now) {
      return {
        allowed: false,
        retryAfterSeconds: Math.max(1, Math.ceil((st.lockedUntil - now) / 1000)),
        remaining: 0,
        reason: 'lockout',
      };
    }
    return { allowed: true, retryAfterSeconds: 0, remaining: 1 };
  }

  async recordFailureAndCheckLockout(
    key: string,
    maxFailures: number,
    windowSeconds: number,
    lockoutSeconds: number,
  ): Promise<RateLimitResult> {
    this.pruneIfNeeded();
    const now = this.nowFn();
    let st = this.failures.get(key);
    if (!st || (st.windowResetAt <= now && st.lockedUntil <= now)) {
      st = { failures: 1, windowResetAt: now + windowSeconds * 1000, lockedUntil: 0 };
      this.failures.set(key, st);
      return { allowed: true, retryAfterSeconds: 0, remaining: Math.max(0, maxFailures - 1) };
    }
    if (st.lockedUntil > now) {
      return {
        allowed: false,
        retryAfterSeconds: Math.max(1, Math.ceil((st.lockedUntil - now) / 1000)),
        remaining: 0,
        reason: 'lockout',
      };
    }
    st.failures += 1;
    if (st.failures >= maxFailures) {
      st.lockedUntil = now + lockoutSeconds * 1000;
      return {
        allowed: false,
        retryAfterSeconds: lockoutSeconds,
        remaining: 0,
        reason: 'lockout',
      };
    }
    return {
      allowed: true,
      retryAfterSeconds: 0,
      remaining: Math.max(0, maxFailures - st.failures),
    };
  }

  async clearFailures(key: string): Promise<void> {
    this.failures.delete(key);
  }
}

class UpstashRedisStore implements RateLimitStore {
  private url: string;
  private token: string;
  private fallback = new MemoryRateLimitStore();

  constructor(url: string, token: string) {
    this.url = url.replace(/\/$/, '');
    this.token = token;
  }

  private async exec(commands: (string | number)[][]): Promise<unknown[] | null> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 3000);
    try {
      const res = await fetch(`${this.url}/pipeline`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${this.token}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify(commands),
        signal: controller.signal,
      });
      if (!res.ok) return null;
      const json = (await res.json()) as { result?: unknown }[];
      return json.map((item) => item.result);
    } catch {
      return null;
    } finally {
      clearTimeout(timer);
    }
  }

  async incrementWindow(key: string, windowSeconds: number, limit: number): Promise<RateLimitResult> {
    const k = `syl:rl:${key}`;
    const res = await this.exec([
      ['INCR', k],
      ['TTL', k],
    ]);
    if (!res) return this.fallback.incrementWindow(key, windowSeconds, limit);
    const count = Number(res[0] ?? 1);
    let ttl = Number(res[1] ?? -1);
    if (count === 1 || ttl < 0) {
      await this.exec([['EXPIRE', k, windowSeconds]]);
      ttl = windowSeconds;
    }
    if (count > limit) {
      return {
        allowed: false,
        retryAfterSeconds: Math.max(1, ttl),
        remaining: 0,
        reason: 'rate_limit',
      };
    }
    return { allowed: true, retryAfterSeconds: 0, remaining: Math.max(0, limit - count) };
  }

  async checkAndSetCooldown(key: string, cooldownSeconds: number): Promise<RateLimitResult> {
    const k = `syl:cd:${key}`;
    const res = await this.exec([
      ['SET', k, '1', 'NX', 'EX', cooldownSeconds],
      ['TTL', k],
    ]);
    if (!res) return this.fallback.checkAndSetCooldown(key, cooldownSeconds);
    if (res[0] === 'OK') {
      return { allowed: true, retryAfterSeconds: 0, remaining: 1 };
    }
    const ttl = Math.max(1, Number(res[1] ?? cooldownSeconds));
    return { allowed: false, retryAfterSeconds: ttl, remaining: 0, reason: 'cooldown' };
  }

  async isLockedOut(key: string): Promise<RateLimitResult> {
    const lockKey = `syl:lk:${key}`;
    const res = await this.exec([['TTL', lockKey]]);
    if (!res) return this.fallback.isLockedOut(key);
    const ttl = Number(res[0] ?? -1);
    if (ttl > 0) {
      return { allowed: false, retryAfterSeconds: ttl, remaining: 0, reason: 'lockout' };
    }
    return { allowed: true, retryAfterSeconds: 0, remaining: 1 };
  }

  async recordFailureAndCheckLockout(
    key: string,
    maxFailures: number,
    windowSeconds: number,
    lockoutSeconds: number,
  ): Promise<RateLimitResult> {
    const failKey = `syl:fl:${key}`;
    const lockKey = `syl:lk:${key}`;
    const res = await this.exec([
      ['INCR', failKey],
      ['TTL', failKey],
    ]);
    if (!res) {
      return this.fallback.recordFailureAndCheckLockout(key, maxFailures, windowSeconds, lockoutSeconds);
    }
    const count = Number(res[0] ?? 1);
    const ttl = Number(res[1] ?? -1);
    if (count === 1 || ttl < 0) {
      await this.exec([['EXPIRE', failKey, windowSeconds]]);
    }
    if (count >= maxFailures) {
      await this.exec([['SET', lockKey, '1', 'EX', lockoutSeconds]]);
      return { allowed: false, retryAfterSeconds: lockoutSeconds, remaining: 0, reason: 'lockout' };
    }
    return {
      allowed: true,
      retryAfterSeconds: 0,
      remaining: Math.max(0, maxFailures - count),
    };
  }

  async clearFailures(key: string): Promise<void> {
    await this.exec([
      ['DEL', `syl:fl:${key}`],
      ['DEL', `syl:lk:${key}`],
    ]);
    await this.fallback.clearFailures(key);
  }
}

class SupabasePgRateLimitStore implements RateLimitStore {
  private url: string;
  private serviceKey: string;
  private fallback = new MemoryRateLimitStore();

  constructor(url: string, serviceKey: string) {
    this.url = url.replace(/\/$/, '');
    this.serviceKey = serviceKey;
  }

  private async rpc<T>(fn: string, body: Record<string, unknown>): Promise<T[] | null> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 3000);
    try {
      const res = await fetch(`${this.url}/rest/v1/rpc/${fn}`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          apikey: this.serviceKey,
          Authorization: `Bearer ${this.serviceKey}`,
        },
        body: JSON.stringify(body),
        signal: controller.signal,
      });
      if (!res.ok) return null;
      const parsed: unknown = await res.json();
      return Array.isArray(parsed) ? (parsed as T[]) : null;
    } catch {
      return null;
    } finally {
      clearTimeout(timer);
    }
  }

  private async rpcLimit(key: string, windowSec: number, limit: number): Promise<RateLimitResult | null> {
    const rows = await this.rpc<{ allowed?: boolean; retry_after_sec?: number; remaining?: number }>(
      'check_rate_limit',
      { p_key: key, p_window_sec: windowSec, p_limit: limit },
    );
    const row = rows?.[0];
    if (!row || typeof row.allowed !== 'boolean') return null;
    return {
      allowed: row.allowed,
      retryAfterSeconds: Number(row.retry_after_sec ?? 0),
      remaining: Number(row.remaining ?? 0),
      reason: row.allowed ? undefined : 'rate_limit',
    };
  }

  async incrementWindow(key: string, windowSeconds: number, limit: number): Promise<RateLimitResult> {
    const res = await this.rpcLimit(`rl:${key}`, windowSeconds, limit);
    return res ?? this.fallback.incrementWindow(key, windowSeconds, limit);
  }

  async checkAndSetCooldown(key: string, cooldownSeconds: number): Promise<RateLimitResult> {
    const res = await this.rpcLimit(`cd:${key}`, cooldownSeconds, 1);
    if (!res) return this.fallback.checkAndSetCooldown(key, cooldownSeconds);
    return res.allowed ? res : { ...res, reason: 'cooldown' };
  }

  async isLockedOut(key: string): Promise<RateLimitResult> {
    const rows = await this.rpc<{ locked?: boolean; retry_after_sec?: number }>('check_lockout', {
      p_key: `fl:${key}`,
    });
    const row = rows?.[0];
    if (!row || typeof row.locked !== 'boolean') {
      return this.fallback.isLockedOut(key);
    }
    if (row.locked) {
      return {
        allowed: false,
        retryAfterSeconds: Math.max(1, Number(row.retry_after_sec ?? 1)),
        remaining: 0,
        reason: 'lockout',
      };
    }
    return { allowed: true, retryAfterSeconds: 0, remaining: 1 };
  }

  async recordFailureAndCheckLockout(
    key: string,
    maxFailures: number,
    windowSeconds: number,
    lockoutSeconds: number,
  ): Promise<RateLimitResult> {
    const rows = await this.rpc<{ allowed?: boolean; retry_after_sec?: number; remaining?: number }>(
      'record_auth_failure',
      {
        p_key: `fl:${key}`,
        p_max_failures: maxFailures,
        p_window_sec: windowSeconds,
        p_lockout_sec: lockoutSeconds,
      },
    );
    const row = rows?.[0];
    if (!row || typeof row.allowed !== 'boolean') {
      return this.fallback.recordFailureAndCheckLockout(key, maxFailures, windowSeconds, lockoutSeconds);
    }
    if (row.allowed) {
      return { allowed: true, retryAfterSeconds: 0, remaining: Math.max(0, Number(row.remaining ?? 0)) };
    }
    return {
      allowed: false,
      retryAfterSeconds: Math.max(1, Number(row.retry_after_sec ?? lockoutSeconds)),
      remaining: 0,
      reason: 'lockout',
    };
  }

  async clearFailures(key: string): Promise<void> {
    await this.rpc('clear_auth_lockout', { p_key: `fl:${key}` });
    await this.fallback.clearFailures(key);
  }
}

export function getRateLimitStore(): RateLimitStore {
  const upstashUrl = process.env.UPSTASH_REDIS_REST_URL?.trim();
  const upstashToken = process.env.UPSTASH_REDIS_REST_TOKEN?.trim();
  if (upstashUrl && upstashToken) {
    return new UpstashRedisStore(upstashUrl, upstashToken);
  }
  const supaUrl = (process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL || '').trim();
  const supaSrKey = (process.env.SUPABASE_SERVICE_ROLE_KEY || '').trim();
  if (supaUrl && supaSrKey) {
    return new SupabasePgRateLimitStore(supaUrl, supaSrKey);
  }
  const g = globalThis as Record<string, unknown>;
  if (!g[MEMORY_GLOBAL_KEY]) {
    g[MEMORY_GLOBAL_KEY] = new MemoryRateLimitStore();
  }
  return g[MEMORY_GLOBAL_KEY] as RateLimitStore;
}

let processFallbackPepper: string | null = null;

export function hashIdentifier(value: string): string {
  const configured = process.env.RATE_LIMIT_PEPPER?.trim();
  if (!configured && process.env.NODE_ENV === 'production') {
    throw new Error('RATE_LIMIT_PEPPER must be configured in production.');
  }
  if (!configured && !processFallbackPepper) {
    processFallbackPepper = randomBytes(32).toString('hex');
  }
  const pepper = configured || processFallbackPepper!;
  return createHash('sha256')
    .update(`${pepper}:${value.trim().toLowerCase()}`)
    .digest('hex')
    .slice(0, 24);
}

export const AUTH_POLICIES = {
  register: { ipLimit: 6, ipWindowSec: 900, idLimit: 3, idWindowSec: 900, cooldownSec: 60 },
  login: { ipLimit: 20, ipWindowSec: 900, maxFailures: 5, failureWindowSec: 900, lockoutSec: 900 },
  verifyEmail: { ipLimit: 15, ipWindowSec: 900, maxFailures: 5, failureWindowSec: 900, lockoutSec: 900 },
  resendVerification: { ipLimit: 6, ipWindowSec: 900, idLimit: 3, idWindowSec: 900, cooldownSec: 60 },
  forgotPassword: { ipLimit: 6, ipWindowSec: 900, idLimit: 3, idWindowSec: 900, cooldownSec: 60 },
  resetPassword: { ipLimit: 10, ipWindowSec: 900, maxFailures: 5, failureWindowSec: 900, lockoutSec: 900 },
  coach: { ipLimit: 20, ipWindowSec: 600 },
  food: { ipLimit: 40, ipWindowSec: 300 },
} as const;
