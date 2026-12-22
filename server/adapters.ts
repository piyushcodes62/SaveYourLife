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
import { isRateLimitUnavailableError, rateLimitUnavailableResponse } from './errors.ts';
import { logServerEvent } from './log.ts';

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

function errorResponse(err: unknown): NormalizedResponse {
  if (isRateLimitUnavailableError(err)) {
    // Rate-limit backend outages are expected to fail closed with 503. Log the
    // event without the error message (which may describe backend config).
    logServerEvent('error', 'rate_limit_unavailable');
    return rateLimitUnavailableResponse();
  }
  logServerEvent('error', 'unhandled_api_error', {
    errorName: err instanceof Error ? err.name : typeof err,
  });
  return jsonResponse(500, { error: 'Internal server error.' });
}

function toWebResponse(out: NormalizedResponse): Response {
  const headers = new Headers();
  for (const [k, v] of Object.entries(out.headers)) {
    if (Array.isArray(v)) {
      for (const item of v) headers.append(k, item);
    } else {
      headers.set(k, v);
    }
  }
  return new Response(JSON.stringify(out.body), { status: out.status, headers });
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
      const tooLarge = err instanceof Error && err.message === 'PAYLOAD_TOO_LARGE';
      sendNodeResponse(
        res,
        jsonResponse(tooLarge ? 413 : 400, {
          error: tooLarge ? 'Request payload too large.' : 'Invalid JSON request body.',
        }),
      );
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
  } catch (err) {
    sendNodeResponse(res, errorResponse(err));
  }
}

export async function runWebHandler(
  request: Request,
  handler: NormalizedHandler,
  fallbackAction?: string,
  platformIp?: string | null,
): Promise<Response> {
  const headers: Record<string, string | undefined> = {};
  request.headers.forEach((v, k) => {
    headers[k.toLowerCase()] = v;
  });

  let urlObj: URL;
  try {
    urlObj = new URL(request.url);
  } catch {
    return toWebResponse(jsonResponse(400, { error: 'Invalid request URL.' }));
  }
  const query: Record<string, string | undefined> = {};
  urlObj.searchParams.forEach((v, k) => {
    query[k] = v;
  });
  if (!query.action && fallbackAction) {
    query.action = fallbackAction;
  }

  const isSecure =
    urlObj.protocol === 'https:' ||
    headers['x-forwarded-proto'] === 'https' ||
    process.env.NODE_ENV === 'production';

  let body: unknown = {};
  let rawBody = '';
  if (request.method !== 'GET' && request.method !== 'HEAD') {
    rawBody = await request.text();
    if (rawBody.length > 65536) {
      return toWebResponse(jsonResponse(413, { error: 'Request payload too large.' }));
    }
    if (rawBody) {
      try {
        body = JSON.parse(rawBody);
      } catch {
        return toWebResponse(jsonResponse(400, { error: 'Invalid JSON request body.' }));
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
    ip: extractClientIp(headers, undefined, platformIp),
    origin: deriveRequestOrigin(headers, isSecure),
    isSecure,
  };

  try {
    const result = await handler(normalized);
    return toWebResponse(result);
  } catch (err) {
    return toWebResponse(errorResponse(err));
  }
}
