import type { IncomingMessage, ServerResponse } from 'node:http';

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
  const ipv4 = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/;
  const m = value.match(ipv4);
  if (m) {
    const parts = [Number(m[1]), Number(m[2]), Number(m[3]), Number(m[4])];
    return parts.every((n) => n >= 0 && n <= 255) ? parts.join('.') : null;
  }
  // Basic IPv6 (including compressed / IPv4-mapped forms)
  if (/^[0-9a-fA-F:.]+$/.test(value) && value.includes(':') && value.length >= 2 && value.length <= 45) {
    return value.toLowerCase();
  }
  return null;
}

function trustedProxyHeaderName(): string | null {
  const explicit = (process.env.TRUSTED_PROXY_IP_HEADER || '').trim().toLowerCase();
  if (explicit) {
    const allowed = new Set([
      'x-forwarded-for',
      'x-real-ip',
      'x-nf-client-connection-ip',
      'x-vercel-forwarded-for',
      'cf-connecting-ip',
    ]);
    return allowed.has(explicit) ? explicit : null;
  }
  // Trust provider-set headers only on the matching hosting platform.
  if (process.env.NETLIFY === 'true') return 'x-nf-client-connection-ip';
  if (process.env.VERCEL === '1' || process.env.VERCEL_ENV) return 'x-real-ip';
  return null;
}

export function extractClientIp(headers: Record<string, string | undefined>, remoteAddr?: string): string {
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

export function deriveRequestOrigin(headers: Record<string, string | undefined>, isSecure: boolean): string {
  const originHeader = headers['origin'];
  if (originHeader) return originHeader;
  const host = headers['x-forwarded-host'] || headers['host'];
  if (!host) return 'http://localhost:5173';
  const proto = headers['x-forwarded-proto'] || (isSecure ? 'https' : 'http');
  return `${proto}://${host}`;
}

export function isSameOriginRequest(req: NormalizedRequest): boolean {
  if (req.method === 'GET' || req.method === 'HEAD' || req.method === 'OPTIONS') {
    return true;
  }
  const origin = req.headers['origin'];
  const host = req.headers['x-forwarded-host'] || req.headers['host'];
  if (!origin) {
    // Allow non-browser test clients / curl without Origin if Sec-Fetch-Site isn't cross-site
    const secFetch = req.headers['sec-fetch-site'];
    return secFetch !== 'cross-site';
  }
  if (!host) return false;
  try {
    const parsedOrigin = new URL(origin);
    return parsedOrigin.host.toLowerCase() === host.toLowerCase();
  } catch {
    return false;
  }
}

export function parseCookies(cookieHeader: string | undefined): Record<string, string> {
  const out: Record<string, string> = {};
  if (!cookieHeader) return out;
  for (const part of cookieHeader.split(';')) {
    const eq = part.indexOf('=');
    if (eq === -1) continue;
    const k = part.slice(0, eq).trim();
    const v = part.slice(eq + 1).trim();
    if (k) {
      try {
        out[k] = decodeURIComponent(v);
      } catch {
        out[k] = v;
      }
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
