import type { IncomingMessage, ServerResponse } from 'node:http';

export interface NormalizedRequest {
  method: string;
  url: string;
  query: Record<string, string | undefined>;
  headers: Record<string, string | undefined>;
  body: unknown;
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

export function extractClientIp(headers: Record<string, string | undefined>, remoteAddr?: string): string {
  const nfIp = headers['x-nf-client-connection-ip'];
  if (nfIp) return nfIp.trim();
  const fwd = headers['x-forwarded-for'];
  if (fwd) {
    const first = fwd.split(',')[0]?.trim();
    if (first) return first;
  }
  const realIp = headers['x-real-ip'];
  if (realIp) return realIp.trim();
  return remoteAddr || '127.0.0.1';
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

export async function readNodeJsonBody(req: IncomingMessage, maxBytes = 65536): Promise<unknown> {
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
      if (chunks.length === 0) return resolve({});
      try {
        const raw = Buffer.concat(chunks).toString('utf8');
        resolve(raw ? JSON.parse(raw) : {});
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
