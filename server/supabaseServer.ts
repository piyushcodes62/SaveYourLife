// Server-side Supabase Auth + PostgREST client helpers.

export interface SupabaseUser {
  id: string;
  email?: string;
  email_confirmed_at?: string | null;
  confirmed_at?: string | null;
  user_metadata?: {
    full_name?: string;
  };
  identities?: unknown[];
}

export interface SupabaseSessionPayload {
  access_token?: string;
  refresh_token?: string;
  expires_in?: number;
  token_type?: string;
  user?: SupabaseUser;
}

export interface SupabaseConfig {
  url: string;
  anonKey: string;
  serviceRoleKey?: string;
}

export function getSupabaseConfig(): SupabaseConfig | null {
  const url = (process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL || '').trim().replace(/\/$/, '');
  const anonKey = (process.env.SUPABASE_ANON_KEY || process.env.VITE_SUPABASE_ANON_KEY || '').trim();
  const serviceRoleKey = (process.env.SUPABASE_SERVICE_ROLE_KEY || '').trim() || undefined;
  if (!url || !anonKey) return null;
  try {
    const parsed = new URL(url);
    if (parsed.username || parsed.password) return null;
    if (parsed.protocol === 'https:') return { url: parsed.origin + parsed.pathname.replace(/\/$/, ''), anonKey, serviceRoleKey };
    if (parsed.protocol !== 'http:') return null;
    // Production must never send service-role keys or auth tokens over plaintext HTTP.
    if (process.env.NODE_ENV === 'production') return null;
    const host = parsed.hostname.toLowerCase();
    if (host !== 'localhost' && host !== '127.0.0.1' && host !== '[::1]') return null;
    return { url: parsed.origin + parsed.pathname.replace(/\/$/, ''), anonKey, serviceRoleKey };
  } catch {
    return null;
  }
}

export interface SupabaseCallResult<T> {
  ok: boolean;
  status: number;
  data: T | null;
  errorMessage?: string;
  errorCode?: string;
  unreachable?: boolean;
}

export type FetchLike = typeof fetch;

export async function callSupabaseAuth<T>(
  config: SupabaseConfig,
  path: string,
  options: {
    method?: string;
    body?: unknown;
    bearerToken?: string;
    useServiceRole?: boolean;
  } = {},
  fetchFn: FetchLike = fetch,
): Promise<SupabaseCallResult<T>> {
  const apiKey = options.useServiceRole && config.serviceRoleKey ? config.serviceRoleKey : config.anonKey;
  const authBearer = options.bearerToken || apiKey;

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 9000);
  try {
    const res = await fetchFn(`${config.url}/auth/v1${path}`, {
      method: options.method ?? 'POST',
      headers: {
        'Content-Type': 'application/json',
        apikey: apiKey,
        Authorization: `Bearer ${authBearer}`,
      },
      body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
      signal: controller.signal,
    });
    const text = await res.text();
    let parsed: Record<string, unknown> | null = null;
    try {
      parsed = text ? (JSON.parse(text) as Record<string, unknown>) : null;
    } catch {
      parsed = null;
    }
    if (!res.ok) {
      const msg =
        (typeof parsed?.msg === 'string' && parsed.msg) ||
        (typeof parsed?.error_description === 'string' && parsed.error_description) ||
        (typeof parsed?.message === 'string' && parsed.message) ||
        (typeof parsed?.error === 'string' && parsed.error) ||
        `Authentication provider error (${res.status})`;
      const code =
        (typeof parsed?.error_code === 'string' && parsed.error_code) ||
        (typeof parsed?.error === 'string' && parsed.error) ||
        undefined;
      return { ok: false, status: res.status, data: parsed as T | null, errorMessage: msg, errorCode: code };
    }
    return { ok: true, status: res.status, data: parsed as T | null };
  } catch {
    return {
      ok: false,
      status: 503,
      data: null,
      errorMessage: 'Authentication provider is currently unreachable. Verify your Supabase configuration.',
      unreachable: true,
    };
  } finally {
    clearTimeout(timer);
  }
}

export async function callSupabaseRest<T>(
  config: SupabaseConfig,
  path: string,
  options: {
    method?: string;
    body?: unknown;
    userJwt?: string;
    useServiceRole?: boolean;
    prefer?: string;
  } = {},
  fetchFn: FetchLike = fetch,
): Promise<SupabaseCallResult<T>> {
  const useSr = Boolean(options.useServiceRole && config.serviceRoleKey);
  const apiKey = useSr ? config.serviceRoleKey! : config.anonKey;
  const authBearer = useSr ? config.serviceRoleKey! : options.userJwt || config.anonKey;

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 9000);
  try {
    const headers: Record<string, string> = {
      'Content-Type': 'application/json',
      apikey: apiKey,
      Authorization: `Bearer ${authBearer}`,
    };
    if (options.prefer) headers['Prefer'] = options.prefer;

    const res = await fetchFn(`${config.url}/rest/v1${path}`, {
      method: options.method ?? 'GET',
      headers,
      body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
      signal: controller.signal,
    });
    const text = await res.text();
    let parsed: unknown = null;
    try {
      parsed = text ? JSON.parse(text) : null;
    } catch {
      parsed = null;
    }
    if (!res.ok) {
      const rec = parsed && typeof parsed === 'object' ? (parsed as Record<string, unknown>) : null;
      return {
        ok: false,
        status: res.status,
        data: null,
        errorMessage: (typeof rec?.message === 'string' && rec.message) || `Database request failed (${res.status})`,
        errorCode: typeof rec?.code === 'string' ? rec.code : undefined,
      };
    }
    return { ok: true, status: res.status, data: parsed as T };
  } catch {
    return {
      ok: false,
      status: 503,
      data: null,
      errorMessage: 'Database service unreachable.',
      unreachable: true,
    };
  } finally {
    clearTimeout(timer);
  }
}
