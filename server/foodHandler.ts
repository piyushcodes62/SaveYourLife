import { jsonResponse, type NormalizedRequest, type NormalizedResponse } from './http.ts';
import { AUTH_POLICIES, getRateLimitStore, type RateLimitStore } from './rateLimit.ts';
import type { FetchLike } from './supabaseServer.ts';
import { sanitizeSearchQuery } from './validation.ts';
import { isRateLimitUnavailableError, rateLimitUnavailableResponse } from './errors.ts';

interface CacheEntry {
  expiresAt: number;
  foods: unknown[];
}

const CACHE_GLOBAL_KEY = '__SYL_USDA_CACHE__';
const CACHE_TTL_MS = 5 * 60 * 1000;
const CACHE_MAX_ENTRIES = 250;

function getCache(): Map<string, CacheEntry> {
  const g = globalThis as Record<string, unknown>;
  if (!g[CACHE_GLOBAL_KEY]) {
    g[CACHE_GLOBAL_KEY] = new Map<string, CacheEntry>();
  }
  return g[CACHE_GLOBAL_KEY] as Map<string, CacheEntry>;
}

function setCacheEntry(cache: Map<string, CacheEntry>, key: string, entry: CacheEntry): void {
  const now = Date.now();
  // Drop expired entries first so stale results never crowd out fresh ones.
  for (const [k, v] of cache) {
    if (v.expiresAt <= now) cache.delete(k);
  }
  // Bound memory with oldest-entry eviction instead of clearing the whole cache.
  while (cache.size >= CACHE_MAX_ENTRIES && !cache.has(key)) {
    const oldest = cache.keys().next();
    if (oldest.done) break;
    cache.delete(oldest.value);
  }
  cache.delete(key);
  cache.set(key, entry);
}

export interface FoodDeps {
  rateLimit?: RateLimitStore;
  fetchFn?: FetchLike;
  usdaApiKey?: string;
}

export async function handleFoodRequest(
  req: NormalizedRequest,
  deps: FoodDeps = {},
): Promise<NormalizedResponse> {
  try {
    return await handleFoodRequestInner(req, deps);
  } catch (err) {
    if (isRateLimitUnavailableError(err)) return rateLimitUnavailableResponse();
    throw err;
  }
}

async function handleFoodRequestInner(
  req: NormalizedRequest,
  deps: FoodDeps = {},
): Promise<NormalizedResponse> {
  if (req.method !== 'GET') {
    return jsonResponse(405, { error: 'Method not allowed.' });
  }

  const usdaKey = (deps.usdaApiKey ?? process.env.USDA_API_KEY ?? '').trim();
  const action = (req.query.action || 'search').trim().toLowerCase();

  if (action === 'status') {
    return jsonResponse(200, { usdaEnabled: Boolean(usdaKey) });
  }

  // Validate the action and query BEFORE consuming rate-limit quota.
  let searchTerm = '';
  let pageSize = 12;

  if (action === 'barcode') {
    const clean = (req.query.code || '').replace(/\D/g, '');
    if (clean.length < 6 || clean.length > 18) {
      return jsonResponse(400, { error: 'Invalid barcode.' });
    }
    searchTerm = clean;
    pageSize = 3;
  } else if (action === 'search') {
    searchTerm = sanitizeSearchQuery(req.query.q, 80);
    if (!searchTerm) {
      return jsonResponse(400, { error: 'Enter a food search term.' });
    }
  } else {
    return jsonResponse(404, { error: 'Unknown food action.' });
  }

  if (!usdaKey || usdaKey.toUpperCase() === 'DEMO_KEY') {
    return jsonResponse(200, { usdaEnabled: false, foods: [] });
  }

  const store = deps.rateLimit ?? getRateLimitStore();
  const rl = await store.incrementWindow(
    `food:ip:${req.ip}`,
    AUTH_POLICIES.food.ipWindowSec,
    AUTH_POLICIES.food.ipLimit,
  );
  if (!rl.allowed) {
    return jsonResponse(
      429,
      { error: 'Food search rate limit reached. Please wait a moment.', retryAfterSeconds: rl.retryAfterSeconds },
      { 'Retry-After': String(rl.retryAfterSeconds) },
    );
  }

  const cacheKey = `${action}:${pageSize}:${searchTerm.toLowerCase()}`;
  const cache = getCache();
  const cached = cache.get(cacheKey);
  if (cached && cached.expiresAt > Date.now()) {
    return jsonResponse(200, { usdaEnabled: true, foods: cached.foods, cached: true });
  }

  const fetchFn = deps.fetchFn ?? fetch;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 9000);
  try {
    const url = `https://api.nal.usda.gov/fdc/v1/foods/search?query=${encodeURIComponent(
      searchTerm,
    )}&pageSize=${pageSize}&api_key=${encodeURIComponent(usdaKey)}`;
    const res = await fetchFn(url, { signal: controller.signal });
    if (!res.ok) {
      return jsonResponse(
        503,
        {
          error: 'Food database is temporarily unavailable. Please try again or use local foods.',
          code: 'FOOD_UPSTREAM_UNAVAILABLE',
        },
        { 'Retry-After': '5' },
      );
    }
    const json = (await res.json()) as { foods?: unknown };
    if (!json || !Array.isArray(json.foods)) {
      return jsonResponse(
        503,
        {
          error: 'Food database returned an unexpected response. Please try again or use local foods.',
          code: 'FOOD_UPSTREAM_UNAVAILABLE',
        },
        { 'Retry-After': '5' },
      );
    }
    const foods = json.foods.slice(0, pageSize);
    setCacheEntry(cache, cacheKey, { expiresAt: Date.now() + CACHE_TTL_MS, foods });
    return jsonResponse(200, { usdaEnabled: true, foods });
  } catch {
    return jsonResponse(
      503,
      {
        error: 'Food database is temporarily unavailable. Please try again or use local foods.',
        code: 'FOOD_UPSTREAM_UNAVAILABLE',
      },
      { 'Retry-After': '5' },
    );
  } finally {
    clearTimeout(timer);
  }
}
