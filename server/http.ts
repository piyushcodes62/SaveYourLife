import type { IncomingMessage, ServerResponse } from 'node:http';
import { isIP } from 'node:net';

export interface NormalizedRequest {
  method: string;
  url: string;
  query: Record<string, string | undefined>;
  headers: Record<string, string | undefined>;
  body: unknown;
  rawBody?: string;
  ip: string;
  origin: string;
  isSecure: boolean;
}

export interface NormalizedResponse {
  status: number;
  headers: Record<string, string | string[]>;
  body: unknown;
}

export function getHeader(headers: Record<string, string | string[] | undefined>, name: string): string | undefined {
  const lower = name.toLowerCase();
  for (const [k, v] of Object.entries(headers)) {
    if (k.toLowerCase() === lower) {
      return Array.isArray(v) ? v[0] : v;
    }
  }
  return undefined;
}

function normalizeIpCandidate(raw: string | undefined | null): string | null {
  if (!raw) return null;
  let value = raw.trim();
  if (!value) return null;
  // [IPv6]:port -> IPv6
  if (value.startsWith('[')) {
    const end = value.indexOf(']');
    if (end > 1) value = value.slice(1, end);
  } else if (/^\d{1,3}(\.\d{1,3}){3}:\d{1,5}$/.test(value)) {
    // IPv4:port -> IPv4
    value = value.slice(0, value.lastIndexOf(':'));
  }
  const family = isIP(value);
  if (family === 4) return value;
  if (family === 6) return value.toLowerCase();
  return null;
}

function trustedProxyHeaderName(): string | null {
  const explicit = (process.env.TRUSTED_PROXY_IP_HEADER || '').trim().toLowerCase();
  if (explicit) {
    const allowed = new Set([
      'x-forwarded-for',
      'x-real-ip',
      'x-nf-client-connection-ip',
      'cf-connecting-ip',
    ]);
    return allowed.has(explicit) ? explicit : null;
  }
  // Trust provider-set headers only on the matching hosting platform.
  if (process.env.NETLIFY === 'true') return 'x-nf-client-connection-ip';
  return null;
}

export function extractClientIp(
  headers: Record<string, string | undefined>,
  remoteAddr?: string,
  platformIp?: string | null,
): string {
  // Netlify Functions v2 exposes the verified client IP as context.ip (second
  // handler argument). It is platform-controlled and cannot be spoofed by the
  // client, so it takes precedence over forwarding headers.
  const verifiedPlatformIp = normalizeIpCandidate(platformIp);
  if (verifiedPlatformIp) return verifiedPlatformIp;
  const headerName = trustedProxyHeaderName();
  if (headerName) {
    const candidates: string[] = [];
    if (headerName === 'x-real-ip') {
      if (headers['x-real-ip']) candidates.push(headers['x-real-ip']);
      if (headers['x-forwarded-for']) candidates.push(headers['x-forwarded-for'].split(',')[0]);
    } else if (headers[headerName]) {
      // x-forwarded-for may contain a chain; the first hop is the client.
      candidates.push(headerName === 'x-forwarded-for' ? headers[headerName].split(',')[0] : headers[headerName]);
    }
    for (const raw of candidates) {
      const candidate = normalizeIpCandidate(raw);
      if (candidate) return candidate;
    }
  }
  // Never trust client-supplied forwarding headers without a trusted proxy.
  return normalizeIpCandidate(remoteAddr) || '127.0.0.1';
}

const HOST_RE = /^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)*|\[[0-9a-f:]+\])(?::\d{1,5})?$/i;

function sanitizeHost(raw: string | undefined): string | null {
  if (!raw) return null;
  const value = raw.trim().toLowerCase();
  if (!value || value.length > 255) return null;
  if (!HOST_RE.test(value)) return null;
  // Validate the port range when present.
  const portMatch = value.match(/:(\d{1,5})$/);
  if (portMatch) {
    const port = Number(portMatch[1]);
    if (port < 1 || port > 65535) return null;
  }
  return value;
}

/**
 * Derive the canonical public origin of this request from server-controlled
 * host headers. The client-supplied Origin header is intentionally ignored
 * here: it is only used for same-origin validation, never to build redirect
 * links sent in verification or password-reset emails.
 */
export function deriveRequestOrigin(headers: Record<string, string | undefined>, isSecure: boolean): string {
  const host = sanitizeHost(headers['host']) || sanitizeHost(headers['x-forwarded-host']);
  if (!host) return '';
  const forwardedProto = (headers['x-forwarded-proto'] || '').split(',')[0]?.trim().toLowerCase();
  let proto = isSecure ? 'https' : 'http';
  if (!isSecure && forwardedProto === 'https') proto = 'https';
  // Production origins must never be downgraded to http.
  if (process.env.NODE_ENV === 'production') proto = 'https';
  return `${proto}://${host}`;
}

function originMatchesRequest(origin: string, req: NormalizedRequest): boolean {
  let parsed: URL;
  try {
    parsed = new URL(origin);
  } catch {
    return false;
  }
  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return false;
  if (parsed.username || parsed.password) return false;

  const host = sanitizeHost(req.headers['host']) || sanitizeHost(req.headers['x-forwarded-host']);
  if (!host) return false;
  if (parsed.host.toLowerCase() !== host) return false;

  const forwardedProto = (req.headers['x-forwarded-proto'] || '').split(',')[0]?.trim().toLowerCase();
  const expectedProto = req.isSecure || forwardedProto === 'https' || process.env.NODE_ENV === 'production'
    ? 'https:'
    : 'http:';
  if (parsed.protocol === expectedProto) return true;
  // Local Vite preview runs with NODE_ENV=production while still served over
  // http://127.0.0.1 or http://localhost. Permit that exact local origin only.
  const hostname = parsed.hostname.toLowerCase();
  return (
    parsed.protocol === 'http:' &&
    (hostname === 'localhost' || hostname === '127.0.0.1' || hostname === '[::1]')
  );
}

export function isSameOriginRequest(req: NormalizedRequest): boolean {
  if (req.method === 'GET' || req.method === 'HEAD' || req.method === 'OPTIONS') {
    return true;
  }
  const secFetchSite = (req.headers['sec-fetch-site'] || '').trim().toLowerCase();
  if (secFetchSite === 'cross-site' || secFetchSite === 'same-site') {
    return false;
  }
  const origin = (req.headers['origin'] || '').trim();
  if (!origin) {
    // State-changing requests without Origin are only accepted when the browser
    // explicitly marks them same-origin. Non-browser clients must send Origin.
    return secFetchSite === 'same-origin';
  }
  return originMatchesRequest(origin, req);
}

const FORBIDDEN_COOKIE_KEYS = new Set(['__proto__', 'constructor', 'prototype']);

export function parseCookies(cookieHeader: string | undefined): Record<string, string> {
  const out: Record<string, string> = Object.create(null);
  if (!cookieHeader) return out;
  for (const part of cookieHeader.split(';')) {
    const eq = part.indexOf('=');
    if (eq === -1) continue;
    const k = part.slice(0, eq).trim();
    const v = part.slice(eq + 1).trim();
    if (!k || FORBIDDEN_COOKIE_KEYS.has(k)) continue;
    try {
      out[k] = decodeURIComponent(v);
    } catch {
      out[k] = v;
    }
  }
  return out;
}

export function formatCookie(
  name: string,
  value: string,
  opts: { maxAge: number; secure: boolean; httpOnly?: boolean; sameSite?: 'Lax' | 'Strict' },
): string {
  const parts = [
    `${name}=${encodeURIComponent(value)}`,
    'Path=/',
    `Max-Age=${Math.max(0, Math.floor(opts.maxAge))}`,
    `SameSite=${opts.sameSite ?? 'Lax'}`,
  ];
  if (opts.httpOnly !== false) parts.push('HttpOnly');
  if (opts.secure) parts.push('Secure');
  return parts.join('; ');
}

export function jsonResponse(
  status: number,
  body: unknown,
  headers: Record<string, string | string[]> = {},
): NormalizedResponse {
  return {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff',
      'X-Frame-Options': 'DENY',
      'Referrer-Policy': 'no-referrer',
      ...headers,
    },
    body,
  };
}

export async function readNodeJsonBody(
  req: IncomingMessage,
  maxBytes = 65536,
): Promise<{ body: unknown; rawBody: string }> {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks: Buffer[] = [];
    req.on('data', (chunk: Buffer) => {
      size += chunk.length;
      if (size > maxBytes) {
        reject(new Error('PAYLOAD_TOO_LARGE'));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      if (chunks.length === 0) return resolve({ body: {}, rawBody: '' });
      try {
        const raw = Buffer.concat(chunks).toString('utf8');
        resolve({ body: raw ? JSON.parse(raw) : {}, rawBody: raw });
      } catch {
        reject(new Error('INVALID_JSON'));
      }
    });
    req.on('error', reject);
  });
}

export function sendNodeResponse(res: ServerResponse, out: NormalizedResponse): void {
  res.statusCode = out.status;
  for (const [k, v] of Object.entries(out.headers)) {
    res.setHeader(k, v);
  }
  res.end(JSON.stringify(out.body));
}

export function normalizeHeaders(raw: Record<string, string | string[] | undefined>): Record<string, string | undefined> {
  const out: Record<string, string | undefined> = {};
  for (const [k, v] of Object.entries(raw)) {
    out[k.toLowerCase()] = Array.isArray(v) ? v[0] : v;
  }
  return out;
}
