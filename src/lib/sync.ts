import type { DailyLog, EntitlementsState, Meal, Profile, SavedFood } from './types';
import { replaceUserLocalCache } from './storage';

export interface BootstrapPayload {
  profile: Profile | null;
  meals: Meal[];
  dailyLogs: DailyLog[];
  savedFoods: SavedFood[];
  entitlements: EntitlementsState;
}

// ---------------------------------------------------------------------------
// Offline-tolerant write outbox
// - Optimistic writes already live in localStorage. Each server mutation is
//   also queued per-user so failed/offline requests are retried in order
//   instead of being silently dropped.
// - Items are scoped by user id and only flushed for the currently active
//   authenticated user (never replayed under a different session's cookie).
// ---------------------------------------------------------------------------

const OUTBOX_PREFIX = 'syl_sync_outbox_v1_';
const MAX_OUTBOX_ITEMS = 200;
const RETRY_DELAY_MS = 15000;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

interface OutboxBase {
  opId: string;
  ownerId: string;
  version: string;
  attempts: number;
}

type OutboxOp =
  | (OutboxBase & { kind: 'profile'; profile: Profile })
  | (OutboxBase & { kind: 'meal-add'; meal: Meal })
  | (OutboxBase & { kind: 'meal-delete'; mealId: string })
  | (OutboxBase & { kind: 'daily-log'; log: DailyLog });

type OutboxDraft =
  | { kind: 'profile'; profile: Profile }
  | { kind: 'meal-add'; meal: Meal }
  | { kind: 'meal-delete'; mealId: string }
  | { kind: 'daily-log'; log: DailyLog };

let activeSyncUserId: string | null = null;
let onlineListenerBound = false;
const flushInFlight = new Map<string, Promise<number>>();
const retryTimers = new Map<string, ReturnType<typeof setTimeout>>();

function outboxKey(ownerId: string): string {
  return `${OUTBOX_PREFIX}${ownerId}`;
}

function readOutbox(ownerId: string): OutboxOp[] {
  if (typeof localStorage === 'undefined') return [];
  try {
    const raw = localStorage.getItem(outboxKey(ownerId));
    if (!raw) return [];
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter((item): item is OutboxOp => {
      if (!item || typeof item !== 'object') return false;
      const rec = item as Record<string, unknown>;
      if (typeof rec.opId !== 'string' || rec.ownerId !== ownerId || typeof rec.version !== 'string') return false;
      if (rec.kind === 'profile') return Boolean(rec.profile && typeof rec.profile === 'object');
      if (rec.kind === 'meal-add') return Boolean(rec.meal && typeof rec.meal === 'object');
      if (rec.kind === 'meal-delete') return typeof rec.mealId === 'string';
      if (rec.kind === 'daily-log') return Boolean(rec.log && typeof rec.log === 'object');
      return false;
    });
  } catch {
    return [];
  }
}

function writeOutbox(ownerId: string, ops: OutboxOp[]): void {
  if (typeof localStorage === 'undefined') return;
  try {
    if (ops.length === 0) {
      localStorage.removeItem(outboxKey(ownerId));
    } else {
      localStorage.setItem(outboxKey(ownerId), JSON.stringify(ops.slice(-MAX_OUTBOX_ITEMS)));
    }
  } catch {
    // Storage quota/unavailable: nothing more we can persist locally.
  }
}

function notifySyncStatus(ownerId: string): void {
  if (typeof window === 'undefined') return;
  const pending = getPendingSyncCount(ownerId);
  try {
    window.dispatchEvent(new CustomEvent('syl-sync-status', { detail: { userId: ownerId, pending } }));
  } catch {
    // CustomEvent unavailable in older environments; polling count still works.
  }
}

function makeOpId(ownerId: string, draft: OutboxDraft): string {
  switch (draft.kind) {
    case 'profile':
      return `${ownerId}:profile`;
    case 'meal-add':
      return `${ownerId}:meal-add:${draft.meal.id}`;
    case 'meal-delete':
      return `${ownerId}:meal-delete:${draft.mealId}`;
    case 'daily-log':
      return `${ownerId}:daily-log:${draft.log.log_date}`;
  }
}

function enqueueOp(ownerId: string, draft: OutboxDraft): void {
  let ops = readOutbox(ownerId);

  if (draft.kind === 'meal-delete') {
    const hadPendingAdd = ops.some((op) => op.kind === 'meal-add' && op.meal.id === draft.mealId);
    ops = ops.filter((op) => !(op.kind === 'meal-add' && op.meal.id === draft.mealId));
    if (hadPendingAdd) {
      // The meal was never sent to the server; dropping the pending add is enough.
      ops = ops.filter((op) => !(op.kind === 'meal-delete' && op.mealId === draft.mealId));
      writeOutbox(ownerId, ops);
      notifySyncStatus(ownerId);
      return;
    }
  }

  const opId = makeOpId(ownerId, draft);
  ops = ops.filter((op) => {
    if (draft.kind === 'meal-add' && op.kind === 'meal-delete' && op.mealId === draft.meal.id) return false;
    return op.opId !== opId;
  });

  const version = `${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
  const base: OutboxBase = { opId, ownerId, version, attempts: 0 };
  ops.push({ ...base, ...draft } as OutboxOp);
  writeOutbox(ownerId, ops.slice(-MAX_OUTBOX_ITEMS));
}

type SendResult = 'ok' | 'retry' | 'drop';

async function sendOp(op: OutboxOp): Promise<SendResult> {
  const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
  const timer = controller ? setTimeout(() => controller.abort(), 12000) : null;
  try {
    let url = '';
    let init: RequestInit = { method: 'POST', credentials: 'same-origin' };
    if (op.kind === 'profile') {
      url = '/api/data?resource=profile';
      init = {
        ...init,
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(op.profile),
      };
    } else if (op.kind === 'meal-add') {
      url = '/api/data?resource=meal';
      init = {
        ...init,
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(op.meal),
      };
    } else if (op.kind === 'meal-delete') {
      url = `/api/data?resource=meal&id=${encodeURIComponent(op.mealId)}`;
      init = { method: 'DELETE', credentials: 'same-origin' };
    } else {
      url = '/api/data?resource=daily-log';
      init = {
        ...init,
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(op.log),
      };
    }
    if (controller) init.signal = controller.signal;

    const res = await fetch(url, init);
    if (res.ok) return 'ok';
    // Permanent validation failures: drop rather than retry forever. Auth
    // failures (401/403), rate limits (429), conflicts (409), missing routes
    // (404) and server errors (5xx) are retried so transient issues or a fresh
    // deployment never silently discard an unsynced health record.
    if ([400, 413, 422].includes(res.status)) return 'drop';
    return 'retry';
  } catch {
    return 'retry';
  } finally {
    if (timer) clearTimeout(timer);
  }
}

function scheduleRetry(ownerId: string): void {
  if (typeof window === 'undefined') return;
  if (retryTimers.has(ownerId)) return;
  retryTimers.set(
    ownerId,
    setTimeout(() => {
      retryTimers.delete(ownerId);
      if (activeSyncUserId === ownerId) {
        void flushSyncOutbox(ownerId);
      }
    }, RETRY_DELAY_MS),
  );
}

function ensureOnlineListener(): void {
  if (onlineListenerBound || typeof window === 'undefined') return;
  onlineListenerBound = true;
  window.addEventListener('online', () => {
    if (activeSyncUserId) void flushSyncOutbox(activeSyncUserId);
  });
}

export function setActiveSyncUser(userId: string | null): void {
  activeSyncUserId = userId;
  ensureOnlineListener();
  if (!userId) {
    for (const timer of retryTimers.values()) clearTimeout(timer);
    retryTimers.clear();
  }
}

export function getPendingSyncCount(ownerId: string): number {
  return readOutbox(ownerId).length;
}

export async function flushSyncOutbox(ownerId: string): Promise<number> {
  if (!ownerId) return 0;
  if (typeof window !== 'undefined' && activeSyncUserId !== ownerId) {
    return getPendingSyncCount(ownerId);
  }
  ensureOnlineListener();
  const existing = flushInFlight.get(ownerId);
  if (existing) return existing;

  const run = (async (): Promise<number> => {
    for (let guard = 0; guard < MAX_OUTBOX_ITEMS + 5; guard++) {
      if (typeof window !== 'undefined' && activeSyncUserId !== ownerId) break;
      const ops = readOutbox(ownerId);
      if (ops.length === 0) break;
      const op = ops[0];
      const result = await sendOp(op);
      const fresh = readOutbox(ownerId);
      if (result === 'retry') {
        writeOutbox(
          ownerId,
          fresh.map((item) =>
            item.opId === op.opId && item.version === op.version
              ? { ...item, attempts: item.attempts + 1 }
              : item,
          ),
        );
        break;
      }
      const idx = fresh.findIndex((item) => item.opId === op.opId && item.version === op.version);
      if (idx !== -1) {
        fresh.splice(idx, 1);
        writeOutbox(ownerId, fresh);
      }
    }
    const pending = getPendingSyncCount(ownerId);
    if (pending > 0) scheduleRetry(ownerId);
    notifySyncStatus(ownerId);
    return pending;
  })();

  flushInFlight.set(ownerId, run);
  try {
    return await run;
  } finally {
    flushInFlight.delete(ownerId);
  }
}

export async function bootstrapUserData(
  userId: string,
  options: { preserveLocal?: boolean } = {},
): Promise<BootstrapPayload | null> {
  try {
    const res = await fetch('/api/data?resource=bootstrap', {
      method: 'GET',
      credentials: 'same-origin',
    });
    if (!res.ok) return null;
    const data = (await res.json()) as Partial<BootstrapPayload> | null;
    if (!data || typeof data !== 'object') return null;
    const ent = data.entitlements as Partial<EntitlementsState> | undefined;
    if (
      !Array.isArray(data.meals) ||
      !Array.isArray(data.dailyLogs) ||
      !ent ||
      (ent.plan !== 'free' && ent.plan !== 'pro') ||
      !ent.limits ||
      typeof ent.limits !== 'object'
    ) {
      return null;
    }
    const payload: BootstrapPayload = {
      profile: data.profile ?? null,
      meals: data.meals,
      dailyLogs: data.dailyLogs,
      savedFoods: Array.isArray(data.savedFoods) ? data.savedFoods : [],
      entitlements: ent as EntitlementsState,
    };
    // Replace the local cache with the authoritative server snapshot unless
    // unsynced local operations are still waiting in the outbox.
    if (!options.preserveLocal) {
      replaceUserLocalCache(userId, {
        profile: payload.profile,
        meals: payload.meals,
        dailyLogs: payload.dailyLogs,
      });
    }
    return payload;
  } catch {
    return null;
  }
}

export async function syncProfileToServer(profile: Profile): Promise<boolean> {
  enqueueOp(profile.id, { kind: 'profile', profile });
  return (await flushSyncOutbox(profile.id)) === 0;
}

export async function syncAddMealToServer(meal: Meal): Promise<boolean> {
  if (!UUID_RE.test(meal.id)) return true;
  enqueueOp(meal.user_id, { kind: 'meal-add', meal });
  return (await flushSyncOutbox(meal.user_id)) === 0;
}

export async function syncDeleteMealToServer(mealId: string, ownerId: string): Promise<boolean> {
  // Legacy local-only ids were never persisted server-side.
  if (!UUID_RE.test(mealId)) return true;
  enqueueOp(ownerId, { kind: 'meal-delete', mealId });
  return (await flushSyncOutbox(ownerId)) === 0;
}

export async function syncDailyLogToServer(log: DailyLog): Promise<boolean> {
  enqueueOp(log.user_id, { kind: 'daily-log', log });
  return (await flushSyncOutbox(log.user_id)) === 0;
}

export function trackLifecycleEvent(
  eventName:
    | 'registration_completed'
    | 'onboarding_completed'
    | 'first_meal_logged'
    | 'checkout_initiated'
    | 'subscription_cancelled'
    | 'api_error',
  metadata: Record<string, string | number | boolean> = {},
): void {
  try {
    void fetch('/api/data?resource=analytics', {
      method: 'POST',
      credentials: 'same-origin',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ eventName, metadata }),
    });
  } catch {
    // Non-blocking
  }
}
