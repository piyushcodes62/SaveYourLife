// Server-side Supabase GoTrue client (REST-based for deterministic error/token handling & testability).

export interface SupabaseUser {
  id: string;
  email?: string;
  phone?: string;
  email_confirmed_at?: string | null;
  confirmed_at?: string | null;
  user_metadata?: {
    full_name?: string;
    phone?: string;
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
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return null;
  } catch {
    return null;
  }
  return { url, anonKey, serviceRoleKey };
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
