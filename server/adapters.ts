import type { IncomingMessage, ServerResponse } from 'node:http';
import {
  deriveRequestOrigin,
  extractClientIp,
  jsonResponse,
  normalizeHeaders,
  readNodeJsonBody,
  sendNodeResponse,
  type NormalizedRequest,
  type NormalizedResponse,
} from './http.ts';

export type NormalizedHandler = (req: NormalizedRequest) => Promise<NormalizedResponse>;

function parseQuery(urlStr: string): Record<string, string | undefined> {
  const out: Record<string, string | undefined> = {};
  try {
    const u = new URL(urlStr, 'http://localhost');
    u.searchParams.forEach((v, k) => {
      out[k] = v;
    });
  } catch {
    // ignore malformed URL
  }
  return out;
}

export async function runNodeHandler(
  req: IncomingMessage & { body?: unknown; query?: Record<string, string | string[] | undefined> },
  res: ServerResponse,
  handler: NormalizedHandler,
  fallbackAction?: string,
): Promise<void> {
  const headers = normalizeHeaders(req.headers);
  const proto = headers['x-forwarded-proto'];
  const isSecure = proto === 'https' || process.env.NODE_ENV === 'production';
  const url = req.url || '/';
  const query = parseQuery(url);
  if (req.query) {
    for (const [k, v] of Object.entries(req.query)) {
      query[k] = Array.isArray(v) ? v[0] : v;
    }
  }
  if (!query.action && fallbackAction) {
    query.action = fallbackAction;
  }

  let body: unknown = req.body;
  let rawBody: string | undefined;
  if (body === undefined && req.method !== 'GET' && req.method !== 'HEAD') {
    try {
      const parsed = await readNodeJsonBody(req);
      body = parsed.body;
      rawBody = parsed.rawBody;
    } catch (err) {
      const msg = err instanceof Error && err.message === 'PAYLOAD_TOO_LARGE'
        ? 'Request payload too large.'
        : 'Invalid JSON request body.';
      const status = err instanceof Error && err.message === 'PAYLOAD_TOO_LARGE' ? 413 : 400;
      sendNodeResponse(res, jsonResponse(status, { error: msg }));
      return;
    }
  }

  const normalized: NormalizedRequest = {
    method: (req.method || 'GET').toUpperCase(),
    url,
    query,
    headers,
    body: body ?? {},
    rawBody,
    ip: extractClientIp(headers, req.socket?.remoteAddress),
    origin: deriveRequestOrigin(headers, isSecure),
    isSecure,
  };

  try {
    const result = await handler(normalized);
    sendNodeResponse(res, result);
  } catch {
    sendNodeResponse(res, jsonResponse(500, { error: 'Internal server error.' }));
  }
}

export async function runWebHandler(
  request: Request,
  handler: NormalizedHandler,
  fallbackAction?: string,
): Promise<Response> {
  const headers: Record<string, string | undefined> = {};
  request.headers.forEach((v, k) => {
    headers[k.toLowerCase()] = v;
  });

  const urlObj = new URL(request.url);
  const query: Record<string, string | undefined> = {};
  urlObj.searchParams.forEach((v, k) => {
    query[k] = v;
  });
  if (!query.action && fallbackAction) {
    query.action = fallbackAction;
  }

  const isSecure = urlObj.protocol === 'https:' || headers['x-forwarded-proto'] === 'https';

  let body: unknown = {};
  let rawBody = '';
  if (request.method !== 'GET' && request.method !== 'HEAD') {
    rawBody = await request.text();
    if (rawBody.length > 65536) {
      return new Response(JSON.stringify({ error: 'Request payload too large.' }), {
        status: 413,
        headers: { 'Content-Type': 'application/json; charset=utf-8' },
      });
    }
    if (rawBody) {
      try {
        body = JSON.parse(rawBody);
      } catch {
        return new Response(JSON.stringify({ error: 'Invalid JSON request body.' }), {
          status: 400,
          headers: { 'Content-Type': 'application/json; charset=utf-8' },
        });
      }
    }
  }

  const normalized: NormalizedRequest = {
    method: request.method.toUpperCase(),
    url: request.url,
    query,
    headers,
    body,
    rawBody,
    ip: extractClientIp(headers),
    origin: deriveRequestOrigin(headers, isSecure),
    isSecure,
  };

  try {
    const result = await handler(normalized);
    const outHeaders = new Headers();
    for (const [k, v] of Object.entries(result.headers)) {
      if (Array.isArray(v)) {
        for (const item of v) outHeaders.append(k, item);
      } else {
        outHeaders.set(k, v);
      }
    }
    return new Response(JSON.stringify(result.body), {
      status: result.status,
      headers: outHeaders,
    });
  } catch {
    return new Response(JSON.stringify({ error: 'Internal server error.' }), {
      status: 500,
      headers: { 'Content-Type': 'application/json; charset=utf-8' },
    });
  }
}
