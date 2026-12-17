import { jsonResponse, type NormalizedRequest, type NormalizedResponse } from './http.ts';
import { AUTH_POLICIES, getRateLimitStore, type RateLimitStore } from './rateLimit.ts';
import type { FetchLike } from './supabaseServer.ts';
import { sanitizeSearchQuery } from './validation.ts';

interface CacheEntry {
  expiresAt: number;
  foods: unknown[];
}

const CACHE_GLOBAL_KEY = '__SYL_USDA_CACHE__';

function getCache(): Map<string, CacheEntry> {
  const g = globalThis as Record<string, unknown>;
  if (!g[CACHE_GLOBAL_KEY]) {
    g[CACHE_GLOBAL_KEY] = new Map<string, CacheEntry>();
  }
  return g[CACHE_GLOBAL_KEY] as Map<string, CacheEntry>;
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
  if (req.method !== 'GET') {
    return jsonResponse(405, { error: 'Method not allowed.' });
  }

  const usdaKey = (deps.usdaApiKey ?? process.env.USDA_API_KEY ?? '').trim();
  const action = (req.query.action || 'search').trim().toLowerCase();

  if (action === 'status') {
    return jsonResponse(200, { usdaEnabled: Boolean(usdaKey) });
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

  if (!usdaKey || usdaKey.toUpperCase() === 'DEMO_KEY') {
    return jsonResponse(200, { usdaEnabled: false, foods: [] });
  }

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
      return jsonResponse(200, { usdaEnabled: true, foods: [] });
    }
  } else {
    return jsonResponse(404, { error: 'Unknown food action.' });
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
      return jsonResponse(200, { usdaEnabled: true, foods: [] });
    }
    const json = (await res.json()) as { foods?: unknown[] };
    const foods = Array.isArray(json.foods) ? json.foods.slice(0, pageSize) : [];
    if (cache.size > 200) cache.clear();
    cache.set(cacheKey, { expiresAt: Date.now() + 5 * 60 * 1000, foods });
    return jsonResponse(200, { usdaEnabled: true, foods });
  } catch {
    return jsonResponse(200, { usdaEnabled: true, foods: [] });
  } finally {
    clearTimeout(timer);
  }
}
