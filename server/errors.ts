// Shared server error types and response helpers.

import { jsonResponse, type NormalizedResponse } from './http.ts';

export class RateLimitUnavailableError extends Error {
  readonly code = 'RATE_LIMIT_UNAVAILABLE';

  constructor(message = 'Persistent rate limiting is temporarily unavailable.') {
    super(message);
    this.name = 'RateLimitUnavailableError';
  }
}

export function isRateLimitUnavailableError(err: unknown): err is RateLimitUnavailableError {
  return err instanceof RateLimitUnavailableError;
}

export const RATE_LIMIT_UNAVAILABLE_BODY = {
  error: 'Service temporarily unavailable because rate limiting is offline. Please try again shortly.',
  code: 'RATE_LIMIT_UNAVAILABLE',
} as const;

/**
 * Fail-closed response returned whenever the persistent rate-limit backend
 * cannot be reached or is misconfigured in production. We never fall back to
 * per-instance memory counters or silently skip throttling.
 */
export function rateLimitUnavailableResponse(): NormalizedResponse {
  return jsonResponse(503, RATE_LIMIT_UNAVAILABLE_BODY, { 'Retry-After': '5' });
}
