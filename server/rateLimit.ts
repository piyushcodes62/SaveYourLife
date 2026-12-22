import { createHash, randomBytes } from 'node:crypto';
import { RateLimitUnavailableError } from './errors.ts';
import { logServerEvent } from './log.ts';

// ---------------------------------------------------------------------------
// Server-side Rate Limiter & Temporary Lockout Engine
// Backends (selected automatically in priority order):
//   1. Upstash Redis REST API (UPSTASH_REDIS_REST_URL + UPSTASH_REDIS_REST_TOKEN)
//   2. Supabase Postgres RPC (SUPABASE_URL + SUPABASE_SERVICE_ROLE_KEY -> check_rate_limit)
//   3. Process-memory sliding window + lockout map (local dev / tests only)
//
// When both Upstash and Supabase are configured, Upstash is primary and
// Supabase Postgres RPC is the failover if Upstash errors or times out.
//
// Production rules:
//   - Persistent distributed backends are REQUIRED.
//   - An outage/error in every configured persistent backend fails CLOSED by
//     throwing RateLimitUnavailableError (handlers translate this into HTTP 503
//     RATE_LIMIT_UNAVAILABLE).
//   - Memory fallback is never used in production.
// ---------------------------------------------------------------------------

export interface RateLimitResult {
  allowed: boolean;
  retryAfterSeconds: number;
  remaining: number;
  reason?: 'rate_limit' | 'cooldown' | 'lockout';
}

export interface RateLimitStore {
  incrementWindow(key: string, windowSeconds: number, limit: number): Promise<RateLimitResult>;
  /** Best-effort rollback of a just-consumed window slot (e.g. paid AI call failed before completion). */
  releaseWindow(key: string): Promise<void>;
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

type FetchLike = typeof fetch;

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

  async releaseWindow(key: string): Promise<void> {
    const now = this.nowFn();
    const existing = this.windows.get(key);
    if (!existing || existing.resetAt <= now) return;
    if (existing.count <= 1) {
      this.windows.delete(key);
    } else {
      existing.count -= 1;
    }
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
    // A completed lockout or an expired failure window starts a fresh series.
    const lockoutFinished = Boolean(st && st.lockedUntil > 0 && st.lockedUntil <= now);
    if (!st || lockoutFinished || (st.windowResetAt <= now && st.lockedUntil <= now)) {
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

/**
 * Fail-closed store used when production is missing a persistent backend
 * configuration. Every operation throws so callers return HTTP 503 instead of
 * silently degrading to per-instance memory limits.
 */
export class UnavailableRateLimitStore implements RateLimitStore {
  incrementWindow(): Promise<RateLimitResult> {
    return Promise.reject(new RateLimitUnavailableError('No persistent rate limit backend is configured in production.'));
  }
  releaseWindow(): Promise<void> {
    return Promise.reject(new RateLimitUnavailableError('No persistent rate limit backend is configured in production.'));
  }
  checkAndSetCooldown(): Promise<RateLimitResult> {
    return Promise.reject(new RateLimitUnavailableError('No persistent rate limit backend is configured in production.'));
  }
  recordFailureAndCheckLockout(): Promise<RateLimitResult> {
    return Promise.reject(new RateLimitUnavailableError('No persistent rate limit backend is configured in production.'));
  }
  isLockedOut(): Promise<RateLimitResult> {
    return Promise.reject(new RateLimitUnavailableError('No persistent rate limit backend is configured in production.'));
  }
  clearFailures(): Promise<void> {
    return Promise.reject(new RateLimitUnavailableError('No persistent rate limit backend is configured in production.'));
  }
}

// Atomic Redis Lua scripts: each operation is evaluated in a single round trip
// so concurrent serverless instances cannot race between INCR/EXPIRE/TTL/SET.
const LUA_INCREMENT_WINDOW = `
local count = redis.call('INCR', KEYS[1])
local ttl = redis.call('TTL', KEYS[1])
if count == 1 or ttl < 0 then
  redis.call('EXPIRE', KEYS[1], ARGV[1])
  ttl = tonumber(ARGV[1])
end
return {count, ttl}
`;

const LUA_SET_COOLDOWN = `
local ok = redis.call('SET', KEYS[1], '1', 'NX', 'EX', ARGV[1])
if ok then
  return {1, tonumber(ARGV[1])}
end
local ttl = redis.call('TTL', KEYS[1])
if ttl < 0 then
  redis.call('EXPIRE', KEYS[1], ARGV[1])
  ttl = tonumber(ARGV[1])
end
return {0, ttl}
`;

const LUA_RELEASE_WINDOW = `
local c = tonumber(redis.call('GET', KEYS[1]) or '0')
if c <= 1 then
  redis.call('DEL', KEYS[1])
else
  redis.call('DECR', KEYS[1])
end
return 1
`;

const LUA_RECORD_FAILURE = `
local lockTtl = redis.call('TTL', KEYS[2])
if lockTtl > 0 then
  return {0, lockTtl, 0, 1}
end
local count = redis.call('INCR', KEYS[1])
local ttl = redis.call('TTL', KEYS[1])
if count == 1 or ttl < 0 then
  redis.call('EXPIRE', KEYS[1], ARGV[1])
end
if count >= tonumber(ARGV[2]) then
  redis.call('SET', KEYS[2], '1', 'EX', ARGV[3])
  redis.call('DEL', KEYS[1])
  return {0, tonumber(ARGV[3]), 0, 1}
end
return {1, 0, math.max(0, tonumber(ARGV[2]) - count), 0}
`;

export class UpstashRedisStore implements RateLimitStore {
  private url: string;
  private token: string;
  private fetchFn: FetchLike;

  constructor(url: string, token: string, fetchFn: FetchLike = fetch) {
    this.url = url.replace(/\/$/, '');
    this.token = token;
    this.fetchFn = fetchFn;
  }

  private async exec(commands: (string | number)[][]): Promise<unknown[]> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 3000);
    try {
      const res = await this.fetchFn(`${this.url}/pipeline`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${this.token}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify(commands),
        signal: controller.signal,
      });
      if (!res.ok) {
        throw new RateLimitUnavailableError(`Upstash rate limit backend returned HTTP ${res.status}.`);
      }
      const json: unknown = await res.json();
      if (!Array.isArray(json) || json.length !== commands.length) {
        throw new RateLimitUnavailableError('Upstash rate limit backend returned an invalid pipeline response.');
      }
      return json.map((item) => {
        if (!item || typeof item !== 'object' || 'error' in item) {
          throw new RateLimitUnavailableError('Upstash rate limit backend reported a command error.');
        }
        return (item as { result?: unknown }).result;
      });
    } catch (err) {
      if (err instanceof RateLimitUnavailableError) throw err;
      throw new RateLimitUnavailableError('Upstash rate limit backend is unreachable.');
    } finally {
      clearTimeout(timer);
    }
  }

  private async evalScript(script: string, keys: string[], args: (string | number)[]): Promise<unknown> {
    const res = await this.exec([['EVAL', script, String(keys.length), ...keys, ...args]]);
    return res[0];
  }

  async incrementWindow(key: string, windowSeconds: number, limit: number): Promise<RateLimitResult> {
    const result = await this.evalScript(LUA_INCREMENT_WINDOW, [`syl:rl:${key}`], [windowSeconds]);
    if (!Array.isArray(result) || result.length < 2) {
      throw new RateLimitUnavailableError('Upstash rate limit backend returned an invalid counter result.');
    }
    const count = Number(result[0]);
    const ttl = Number(result[1]);
    if (!Number.isFinite(count) || !Number.isFinite(ttl)) {
      throw new RateLimitUnavailableError('Upstash rate limit backend returned non-numeric counter data.');
    }
    if (count > limit) {
      return {
        allowed: false,
        retryAfterSeconds: Math.max(1, Math.ceil(ttl)),
        remaining: 0,
        reason: 'rate_limit',
      };
    }
    return { allowed: true, retryAfterSeconds: 0, remaining: Math.max(0, limit - count) };
  }

  async releaseWindow(key: string): Promise<void> {
    await this.evalScript(LUA_RELEASE_WINDOW, [`syl:rl:${key}`], []);
  }

  async checkAndSetCooldown(key: string, cooldownSeconds: number): Promise<RateLimitResult> {
    const result = await this.evalScript(LUA_SET_COOLDOWN, [`syl:cd:${key}`], [cooldownSeconds]);
    if (!Array.isArray(result) || result.length < 2) {
      throw new RateLimitUnavailableError('Upstash rate limit backend returned an invalid cooldown result.');
    }
    const acquired = Number(result[0]) === 1;
    const ttl = Number(result[1]);
    if (!Number.isFinite(ttl) || ttl < 0) {
      throw new RateLimitUnavailableError('Upstash rate limit backend returned an invalid cooldown TTL.');
    }
    if (acquired) {
      return { allowed: true, retryAfterSeconds: 0, remaining: 1 };
    }
    return { allowed: false, retryAfterSeconds: Math.max(1, Math.ceil(ttl)), remaining: 0, reason: 'cooldown' };
  }

  async isLockedOut(key: string): Promise<RateLimitResult> {
    const res = await this.exec([['TTL', `syl:lk:${key}`]]);
    const ttl = Number(res[0]);
    if (!Number.isFinite(ttl)) {
      throw new RateLimitUnavailableError('Upstash rate limit backend returned an invalid lockout TTL.');
    }
    if (ttl > 0) {
      return { allowed: false, retryAfterSeconds: Math.max(1, ttl), remaining: 0, reason: 'lockout' };
    }
    if (ttl === -1) {
      // A lock key without an expiry is treated as an active lock (fail closed).
      return { allowed: false, retryAfterSeconds: 60, remaining: 0, reason: 'lockout' };
    }
    return { allowed: true, retryAfterSeconds: 0, remaining: 1 };
  }

  async recordFailureAndCheckLockout(
    key: string,
    maxFailures: number,
    windowSeconds: number,
    lockoutSeconds: number,
  ): Promise<RateLimitResult> {
    const result = await this.evalScript(
      LUA_RECORD_FAILURE,
      [`syl:fl:${key}`, `syl:lk:${key}`],
      [windowSeconds, maxFailures, lockoutSeconds],
    );
    if (!Array.isArray(result) || result.length < 4) {
      throw new RateLimitUnavailableError('Upstash rate limit backend returned an invalid failure result.');
    }
    const allowed = Number(result[0]) === 1;
    const retry = Number(result[1]);
    const remaining = Number(result[2]);
    const locked = Number(result[3]) === 1;
    if (!Number.isFinite(retry) || !Number.isFinite(remaining)) {
      throw new RateLimitUnavailableError('Upstash rate limit backend returned non-numeric failure data.');
    }
    if (allowed) {
      return { allowed: true, retryAfterSeconds: 0, remaining: Math.max(0, remaining) };
    }
    return {
      allowed: false,
      retryAfterSeconds: Math.max(1, retry || lockoutSeconds),
      remaining: 0,
      reason: locked ? 'lockout' : 'rate_limit',
    };
  }

  async clearFailures(key: string): Promise<void> {
    await this.exec([
      ['DEL', `syl:fl:${key}`],
      ['DEL', `syl:lk:${key}`],
    ]);
  }
}

export class SupabasePgRateLimitStore implements RateLimitStore {
  private url: string;
  private serviceKey: string;
  private fetchFn: FetchLike;

  constructor(url: string, serviceKey: string, fetchFn: FetchLike = fetch) {
    this.url = url.replace(/\/$/, '');
    this.serviceKey = serviceKey;
    this.fetchFn = fetchFn;
  }

  private async rpc<T>(fn: string, body: Record<string, unknown>, allowEmpty = false): Promise<T[]> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 3000);
    try {
      const res = await this.fetchFn(`${this.url}/rest/v1/rpc/${fn}`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          apikey: this.serviceKey,
          Authorization: `Bearer ${this.serviceKey}`,
        },
        body: JSON.stringify(body),
        signal: controller.signal,
      });
      if (!res.ok) {
        throw new RateLimitUnavailableError(`Supabase rate limit RPC ${fn} returned HTTP ${res.status}.`);
      }
      const text = await res.text();
      if (!text.trim()) {
        if (allowEmpty) return [];
        throw new RateLimitUnavailableError(`Supabase rate limit RPC ${fn} returned an empty response.`);
      }
      let parsed: unknown;
      try {
        parsed = JSON.parse(text);
      } catch {
        throw new RateLimitUnavailableError(`Supabase rate limit RPC ${fn} returned invalid JSON.`);
      }
      if (parsed == null) {
        if (allowEmpty) return [];
        throw new RateLimitUnavailableError(`Supabase rate limit RPC ${fn} returned no data.`);
      }
      if (!Array.isArray(parsed)) {
        throw new RateLimitUnavailableError(`Supabase rate limit RPC ${fn} returned an unexpected payload.`);
      }
      return parsed as T[];
    } catch (err) {
      if (err instanceof RateLimitUnavailableError) throw err;
      throw new RateLimitUnavailableError('Supabase rate limit backend is unreachable.');
    } finally {
      clearTimeout(timer);
    }
  }

  private async rpcLimit(key: string, windowSec: number, limit: number): Promise<RateLimitResult> {
    const rows = await this.rpc<{ allowed?: boolean; retry_after_sec?: number; remaining?: number }>(
      'check_rate_limit',
      { p_key: key, p_window_sec: windowSec, p_limit: limit },
    );
    const row = rows[0];
    if (!row || typeof row.allowed !== 'boolean') {
      throw new RateLimitUnavailableError('Supabase rate limit RPC returned an invalid row.');
    }
    const retry = Number(row.retry_after_sec ?? 0);
    const remaining = Number(row.remaining ?? 0);
    if (!Number.isFinite(retry) || !Number.isFinite(remaining)) {
      throw new RateLimitUnavailableError('Supabase rate limit RPC returned non-numeric data.');
    }
    return {
      allowed: row.allowed,
      retryAfterSeconds: row.allowed ? 0 : Math.max(1, retry),
      remaining: row.allowed ? Math.max(0, remaining) : 0,
      ...(row.allowed ? {} : { reason: 'rate_limit' as const }),
    };
  }

  async incrementWindow(key: string, windowSeconds: number, limit: number): Promise<RateLimitResult> {
    return this.rpcLimit(`rl:${key}`, windowSeconds, limit);
  }

  async releaseWindow(key: string): Promise<void> {
    const fullKey = `rl:${key}`;
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 3000);
    const headers = {
      'Content-Type': 'application/json',
      apikey: this.serviceKey,
      Authorization: `Bearer ${this.serviceKey}`,
    };
    try {
      const res = await this.fetchFn(
        `${this.url}/rest/v1/auth_rate_limits?key=eq.${encodeURIComponent(fullKey)}&select=count`,
        { method: 'GET', headers, signal: controller.signal },
      );
      if (!res.ok) return;
      const rows = (await res.json()) as { count?: number }[];
      const count = Array.isArray(rows) && rows[0] && typeof rows[0].count === 'number' ? rows[0].count : 0;
      if (count <= 1) {
        await this.fetchFn(
          `${this.url}/rest/v1/auth_rate_limits?key=eq.${encodeURIComponent(fullKey)}`,
          { method: 'DELETE', headers, signal: controller.signal },
        );
      } else {
        await this.fetchFn(
          `${this.url}/rest/v1/auth_rate_limits?key=eq.${encodeURIComponent(fullKey)}`,
          { method: 'PATCH', headers: { ...headers, Prefer: 'return=minimal' }, body: JSON.stringify({ count: count - 1 }), signal: controller.signal },
        );
      }
    } catch {
      // Rollback is best-effort; the original failure response still stands.
    } finally {
      clearTimeout(timer);
    }
  }

  async checkAndSetCooldown(key: string, cooldownSeconds: number): Promise<RateLimitResult> {
    const res = await this.rpcLimit(`cd:${key}`, cooldownSeconds, 1);
    return res.allowed ? res : { ...res, reason: 'cooldown' };
  }

  async isLockedOut(key: string): Promise<RateLimitResult> {
    const rows = await this.rpc<{ locked?: boolean; retry_after_sec?: number }>('check_lockout', {
      p_key: `fl:${key}`,
    });
    const row = rows[0];
    if (!row || typeof row.locked !== 'boolean') {
      throw new RateLimitUnavailableError('Supabase lockout RPC returned an invalid row.');
    }
    if (row.locked) {
      const retry = Number(row.retry_after_sec ?? 1);
      return {
        allowed: false,
        retryAfterSeconds: Math.max(1, Number.isFinite(retry) ? retry : 1),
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
    const row = rows[0];
    if (!row || typeof row.allowed !== 'boolean') {
      throw new RateLimitUnavailableError('Supabase auth-failure RPC returned an invalid row.');
    }
    const retry = Number(row.retry_after_sec ?? lockoutSeconds);
    const remaining = Number(row.remaining ?? 0);
    if (!Number.isFinite(retry) || !Number.isFinite(remaining)) {
      throw new RateLimitUnavailableError('Supabase auth-failure RPC returned non-numeric data.');
    }
    if (row.allowed) {
      return { allowed: true, retryAfterSeconds: 0, remaining: Math.max(0, remaining) };
    }
    return {
      allowed: false,
      retryAfterSeconds: Math.max(1, retry),
      remaining: 0,
      reason: 'lockout',
    };
  }

  async clearFailures(key: string): Promise<void> {
    await this.rpc('clear_auth_lockout', { p_key: `fl:${key}` }, true);
  }
}

// Shared across store instances in the same process so a serverless instance
// that observed a primary outage does not keep paying the timeout on every
// request. Keyed by a non-secret primary identifier (the Upstash REST URL).
const primaryOutageUntil = new Map<string, number>();
const lastPrimaryOutageLog = new Map<string, number>();

/**
 * Prefers the primary persistent distributed backend (Upstash Redis) and fails
 * over to the secondary persistent backend (Supabase Postgres RPC) when the
 * primary errors, times out, or returns malformed data. Memory is never used.
 * If both persistent backends fail, RateLimitUnavailableError propagates and
 * handlers fail closed with HTTP 503 RATE_LIMIT_UNAVAILABLE.
 */
export class FailoverRateLimitStore implements RateLimitStore {
  private primary: RateLimitStore;
  private secondary: RateLimitStore;
  private primaryId: string;
  private nowFn: () => number;
  private cooldownMs: number;

  constructor(
    primary: RateLimitStore,
    secondary: RateLimitStore,
    primaryId: string,
    opts: { nowFn?: () => number; cooldownMs?: number } = {},
  ) {
    this.primary = primary;
    this.secondary = secondary;
    this.primaryId = primaryId;
    this.nowFn = opts.nowFn ?? (() => Date.now());
    this.cooldownMs = opts.cooldownMs ?? 60_000;
  }

  private async run<T>(operation: string, fn: (store: RateLimitStore) => Promise<T>): Promise<T> {
    const now = this.nowFn();
    const outageUntil = primaryOutageUntil.get(this.primaryId) ?? 0;
    if (now >= outageUntil) {
      try {
        return await fn(this.primary);
      } catch (err) {
        if (!(err instanceof RateLimitUnavailableError)) throw err;
        primaryOutageUntil.set(this.primaryId, now + this.cooldownMs);
        const lastLog = lastPrimaryOutageLog.get(this.primaryId) ?? 0;
        if (now - lastLog >= this.cooldownMs) {
          lastPrimaryOutageLog.set(this.primaryId, now);
          logServerEvent('warn', 'rate_limit_primary_failed_over', {
            operation,
            primary: 'upstash',
            fallback: 'supabase',
          });
        }
      }
    }
    // Secondary errors propagate as RateLimitUnavailableError (fail closed).
    return fn(this.secondary);
  }

  incrementWindow(key: string, windowSeconds: number, limit: number): Promise<RateLimitResult> {
    return this.run('increment_window', (store) => store.incrementWindow(key, windowSeconds, limit));
  }

  releaseWindow(key: string): Promise<void> {
    return this.run('release_window', (store) => store.releaseWindow(key));
  }

  checkAndSetCooldown(key: string, cooldownSeconds: number): Promise<RateLimitResult> {
    return this.run('check_and_set_cooldown', (store) => store.checkAndSetCooldown(key, cooldownSeconds));
  }

  recordFailureAndCheckLockout(
    key: string,
    maxFailures: number,
    windowSeconds: number,
    lockoutSeconds: number,
  ): Promise<RateLimitResult> {
    return this.run('record_failure', (store) =>
      store.recordFailureAndCheckLockout(key, maxFailures, windowSeconds, lockoutSeconds),
    );
  }

  isLockedOut(key: string): Promise<RateLimitResult> {
    return this.run('is_locked_out', (store) => store.isLockedOut(key));
  }

  clearFailures(key: string): Promise<void> {
    return this.run('clear_failures', (store) => store.clearFailures(key));
  }
}

function isValidBackendUrl(raw: string, allowLocalHttp: boolean): boolean {
  try {
    const url = new URL(raw);
    if (url.username || url.password) return false;
    if (url.protocol === 'https:') return true;
    if (url.protocol !== 'http:' || !allowLocalHttp) return false;
    const host = url.hostname.toLowerCase();
    return host === 'localhost' || host === '127.0.0.1' || host === '[::1]';
  } catch {
    return false;
  }
}

const loggedStoreIssues = new Set<string>();

function unavailableStore(reason: string): RateLimitStore {
  if (!loggedStoreIssues.has(reason)) {
    loggedStoreIssues.add(reason);
    logServerEvent('warn', 'rate_limit_store_unavailable', { reason });
  }
  return new UnavailableRateLimitStore();
}

export function getRateLimitStore(): RateLimitStore {
  const isProd = process.env.NODE_ENV === 'production';
  const upstashUrl = process.env.UPSTASH_REDIS_REST_URL?.trim();
  const upstashToken = process.env.UPSTASH_REDIS_REST_TOKEN?.trim();
  const supaUrl = (process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL || '').trim();
  const supaSrKey = (process.env.SUPABASE_SERVICE_ROLE_KEY || '').trim();
  if (upstashUrl || upstashToken) {
    // Partial or invalid Upstash configuration fails closed rather than
    // silently changing backend behaviour between deployments.
    if (!upstashUrl || !upstashToken || !isValidBackendUrl(upstashUrl, !isProd)) {
      return unavailableStore('upstash_invalid_config');
    }
    const primary = new UpstashRedisStore(upstashUrl, upstashToken);
    // When the persistent Postgres backend is also configured, use it as a
    // failover so a transient Upstash outage does not take down every
    // rate-limited endpoint. Misconfigured Supabase is ignored (Upstash alone
    // remains the configured backend) and both failing still fails closed.
    if (supaUrl && supaSrKey && isValidBackendUrl(supaUrl, !isProd)) {
      return new FailoverRateLimitStore(
        primary,
        new SupabasePgRateLimitStore(supaUrl, supaSrKey),
        `upstash:${upstashUrl}`,
      );
    }
    return primary;
  }
  if (supaUrl && supaSrKey) {
    if (!isValidBackendUrl(supaUrl, !isProd)) {
      return unavailableStore('supabase_url_invalid');
    }
    return new SupabasePgRateLimitStore(supaUrl, supaSrKey);
  }
  if (isProd) {
    // Never silently downgrade production to per-instance memory limits.
    return unavailableStore('no_persistent_backend');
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
    throw new RateLimitUnavailableError('RATE_LIMIT_PEPPER must be configured in production.');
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
  coach: { ipLimit: 20, ipWindowSec: 600, statusIpLimit: 60, statusIpWindowSec: 600 },
  food: { ipLimit: 40, ipWindowSec: 300 },
} as const;
