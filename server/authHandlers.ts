import {
  formatCookie,
  isSameOriginRequest,
  jsonResponse,
  parseCookies,
  type NormalizedRequest,
  type NormalizedResponse,
} from './http.ts';
import {
  AUTH_POLICIES,
  getRateLimitStore,
  hashIdentifier,
  type RateLimitStore,
} from './rateLimit.ts';
import {
  isRateLimitUnavailableError,
  rateLimitUnavailableResponse,
} from './errors.ts';
import {
  callSupabaseAuth,
  getSupabaseConfig,
  type FetchLike,
  type SupabaseConfig,
  type SupabaseSessionPayload,
  type SupabaseUser,
} from './supabaseServer.ts';
import {
  buildSafeRedirectUrl,
  sanitizeFullName,
  validateEmail,
  validateOtpCode,
  validatePasswordPolicy,
} from './validation.ts';

export interface PublicAuthUser {
  id: string;
  email: string;
  emailVerified: boolean;
  fullName: string | null;
}

export interface AuthDeps {
  config?: SupabaseConfig | null;
  rateLimit?: RateLimitStore;
  fetchFn?: FetchLike;
  autoConfirmSignup?: boolean;
}

const COOKIE_ACCESS = 'syl_at';
const COOKIE_REFRESH = 'syl_rt';
const AUTH_UNAVAILABLE_MESSAGE = 'Authentication service is temporarily unavailable. Please try again shortly.';

function isEmailConfirmed(user: SupabaseUser | undefined | null): boolean {
  return Boolean(user && (user.email_confirmed_at || user.confirmed_at));
}

function toPublicUser(user: SupabaseUser): PublicAuthUser {
  return {
    id: user.id,
    email: user.email || '',
    emailVerified: isEmailConfirmed(user),
    fullName: user.user_metadata?.full_name || null,
  };
}

function sessionCookieHeaders(
  accessToken: string,
  refreshToken: string | undefined,
  expiresIn: number | undefined,
  isSecure: boolean,
): Record<string, string[]> {
  const cookies = [
    formatCookie(COOKIE_ACCESS, accessToken, {
      maxAge: Math.min(86400, Math.max(300, expiresIn ?? 3600)),
      secure: isSecure,
      httpOnly: true,
      sameSite: 'Lax',
    }),
  ];
  if (refreshToken) {
    cookies.push(
      formatCookie(COOKIE_REFRESH, refreshToken, {
        maxAge: 60 * 60 * 24 * 14,
        secure: isSecure,
        httpOnly: true,
        sameSite: 'Lax',
      }),
    );
  }
  return { 'Set-Cookie': cookies };
}

function clearCookieHeaders(isSecure: boolean): Record<string, string[]> {
  return {
    'Set-Cookie': [
      formatCookie(COOKIE_ACCESS, '', { maxAge: 0, secure: isSecure, httpOnly: true, sameSite: 'Lax' }),
      formatCookie(COOKIE_REFRESH, '', { maxAge: 0, secure: isSecure, httpOnly: true, sameSite: 'Lax' }),
    ],
  };
}

function tooManyRequests(retryAfterSeconds: number, message: string): NormalizedResponse {
  return jsonResponse(
    429,
    { error: message, retryAfterSeconds },
    { 'Retry-After': String(Math.max(1, retryAfterSeconds)) },
  );
}

function asObj(body: unknown): Record<string, unknown> {
  return body && typeof body === 'object' && !Array.isArray(body) ? (body as Record<string, unknown>) : {};
}

// When Supabase's built-in email sender is rate-limited (no custom SMTP configured),
// AUTH_AUTO_CONFIRM_SIGNUP=true creates confirmed accounts through the service-role
// Admin API so registration works without sending email. Remove the flag once custom
// SMTP email delivery is verified to restore email verification.
function isAutoConfirmSignupEnabled(): boolean {
  return (process.env.AUTH_AUTO_CONFIRM_SIGNUP || '').trim().toLowerCase() === 'true';
}

function isDuplicateAccountError(code: string | undefined, message: string): boolean {
  return (
    code === 'user_already_exists' ||
    code === 'email_exists' ||
    /already\s+(been\s+)?(registered|exists)|user\s+already|duplicate/i.test(message)
  );
}

function isEmailDeliveryRateLimit(code: string | undefined, message: string): boolean {
  return code === 'over_email_send_rate_limit' || /email rate limit exceeded/i.test(message);
}

export async function handleAuthRequest(
  req: NormalizedRequest,
  deps: AuthDeps = {},
): Promise<NormalizedResponse> {
  try {
    return await handleAuthRequestInner(req, deps);
  } catch (err) {
    if (isRateLimitUnavailableError(err)) return rateLimitUnavailableResponse();
    throw err;
  }
}

function isSecureCookieRequest(req: NormalizedRequest): boolean {
  return req.isSecure || process.env.NODE_ENV === 'production';
}

async function handleAuthRequestInner(
  req: NormalizedRequest,
  deps: AuthDeps = {},
): Promise<NormalizedResponse> {
  const action = (req.query.action || '').trim().toLowerCase();
  const config = deps.config !== undefined ? deps.config : getSupabaseConfig();
  const store = deps.rateLimit ?? getRateLimitStore();
  const fetchFn = deps.fetchFn ?? fetch;
  const autoConfirmSignup = deps.autoConfirmSignup ?? isAutoConfirmSignupEnabled();

  if (!isSameOriginRequest(req)) {
    return jsonResponse(403, { error: 'Cross-origin state-changing request rejected.' });
  }

  // ---- Status check (safe public metadata only) ----
  if (req.method === 'GET' && action === 'status') {
    return jsonResponse(200, {
      configured: Boolean(config),
      features: {
        emailVerification: !autoConfirmSignup,
        passwordReset: Boolean(config),
        serverRateLimiting: true,
        autoConfirmSignup,
        // In auto-confirm mode the provider's built-in sender handles the rare
        // password-reset emails; it is real delivery but rate-limited compared
        // with a dedicated custom SMTP provider.
        emailDeliveryLimited: autoConfirmSignup,
      },
    });
  }

  // ---- Session check ----
  if (req.method === 'GET' && action === 'session') {
    const secureCookies = isSecureCookieRequest(req);
    if (!config) {
      return jsonResponse(200, { authenticated: false, user: null, configured: false });
    }
    const cookies = parseCookies(req.headers['cookie']);
    const accessToken = cookies[COOKIE_ACCESS];
    const refreshToken = cookies[COOKIE_REFRESH];
    if (!accessToken && !refreshToken) {
      return jsonResponse(200, { authenticated: false, user: null, configured: true });
    }

    if (accessToken) {
      const userRes = await callSupabaseAuth<SupabaseUser>(
        config,
        '/user',
        { method: 'GET', bearerToken: accessToken },
        fetchFn,
      );
      if (userRes.unreachable || userRes.status >= 500) {
        // Provider outage: keep cookies intact and tell the client to retry
        // instead of reporting a signed-out state that could wipe local UI state.
        return jsonResponse(
          503,
          { error: 'Authentication service is temporarily unavailable.', code: 'AUTH_UNREACHABLE', configured: true },
          { 'Retry-After': '5' },
        );
      }
      if (userRes.ok && userRes.data) {
        if (!isEmailConfirmed(userRes.data)) {
          return jsonResponse(
            200,
            { authenticated: false, user: null, unverified: true, configured: true },
            clearCookieHeaders(secureCookies),
          );
        }
        return jsonResponse(200, {
          authenticated: true,
          user: toPublicUser(userRes.data),
          configured: true,
        });
      }
    }

    if (refreshToken) {
      const refRes = await callSupabaseAuth<SupabaseSessionPayload>(
        config,
        '/token?grant_type=refresh_token',
        { method: 'POST', body: { refresh_token: refreshToken } },
        fetchFn,
      );
      if (refRes.unreachable || refRes.status >= 500) {
        return jsonResponse(
          503,
          { error: 'Authentication service is temporarily unavailable.', code: 'AUTH_UNREACHABLE', configured: true },
          { 'Retry-After': '5' },
        );
      }
      if (refRes.status === 429) {
        return tooManyRequests(60, 'Too many session refresh attempts. Please wait a moment.');
      }
      if (refRes.ok && refRes.data?.access_token && refRes.data.user) {
        if (!isEmailConfirmed(refRes.data.user)) {
          return jsonResponse(
            200,
            { authenticated: false, user: null, unverified: true, configured: true },
            clearCookieHeaders(secureCookies),
          );
        }
        return jsonResponse(
          200,
          { authenticated: true, user: toPublicUser(refRes.data.user), configured: true },
          sessionCookieHeaders(
            refRes.data.access_token,
            refRes.data.refresh_token,
            refRes.data.expires_in,
            secureCookies,
          ),
        );
      }
    }

    return jsonResponse(
      200,
      { authenticated: false, user: null, configured: true },
      clearCookieHeaders(secureCookies),
    );
  }

  // ---- Logout ----
  if (req.method === 'POST' && action === 'logout') {
    const cookies = parseCookies(req.headers['cookie']);
    const accessToken = cookies[COOKIE_ACCESS];
    const refreshToken = cookies[COOKIE_REFRESH];
    let revoked = false;
    if (config && (accessToken || refreshToken)) {
      const bearer = accessToken;
      if (bearer) {
        const logoutRes = await callSupabaseAuth(
          config,
          '/logout?scope=local',
          { method: 'POST', bearerToken: bearer },
          fetchFn,
        );
        revoked = logoutRes.ok;
      }
      // If the access token is missing/expired but a refresh token exists,
      // exchange it once and revoke the resulting session so the refresh token
      // cannot be replayed after logout.
      if (!revoked && refreshToken) {
        const refRes = await callSupabaseAuth<SupabaseSessionPayload>(
          config,
          '/token?grant_type=refresh_token',
          { method: 'POST', body: { refresh_token: refreshToken } },
          fetchFn,
        );
        if (refRes.ok && refRes.data?.access_token) {
          const logoutRes = await callSupabaseAuth(
            config,
            '/logout?scope=local',
            { method: 'POST', bearerToken: refRes.data.access_token },
            fetchFn,
          );
          revoked = logoutRes.ok;
        }
      }
    }
    return jsonResponse(200, { ok: true, revoked }, clearCookieHeaders(isSecureCookieRequest(req)));
  }

  if (req.method !== 'POST') {
    return jsonResponse(405, { error: 'Method not allowed.' });
  }

  const body = asObj(req.body);

  // ---- Register ----
  if (action === 'register') {
    const emailCheck = validateEmail(body.email);
    if (!emailCheck.ok) return jsonResponse(400, { error: emailCheck.error });
    const pwCheck = validatePasswordPolicy(body.password);
    if (!pwCheck.ok) return jsonResponse(400, { error: pwCheck.error });

    if (!config) {
      return jsonResponse(503, {
        error: 'Registration requires Supabase Auth configuration. See AUTHENTICATION_SETUP.md.',
        code: 'AUTH_NOT_CONFIGURED',
      });
    }
    if (autoConfirmSignup && !config.serviceRoleKey) {
      return jsonResponse(503, {
        error: 'Account creation is not fully configured on the server.',
        code: 'AUTH_NOT_CONFIGURED',
      });
    }

    const ipCheck = await store.incrementWindow(
      `reg:ip:${req.ip}`,
      AUTH_POLICIES.register.ipWindowSec,
      AUTH_POLICIES.register.ipLimit,
    );
    if (!ipCheck.allowed) {
      return tooManyRequests(ipCheck.retryAfterSeconds, 'Too many registration attempts. Please try again later.');
    }

    // Only valid, deliverable registration requests consume per-email quota
    // and cooldown windows. Existing test counts rely on IP window semantics.
    const emailHash = hashIdentifier(emailCheck.value);
    const idCheck = await store.incrementWindow(
      `reg:id:${emailHash}`,
      AUTH_POLICIES.register.idWindowSec,
      AUTH_POLICIES.register.idLimit,
    );
    if (!idCheck.allowed) {
      return tooManyRequests(idCheck.retryAfterSeconds, 'Too many registration requests for this email. Try again later.');
    }
    const cd = await store.checkAndSetCooldown(`reg:cd:${emailHash}`, AUTH_POLICIES.register.cooldownSec);
    if (!cd.allowed) {
      return tooManyRequests(
        cd.retryAfterSeconds,
        autoConfirmSignup
          ? `Please wait ${cd.retryAfterSeconds}s before trying again.`
          : `Please wait ${cd.retryAfterSeconds}s before requesting another verification email.`,
      );
    }

    const fullName = sanitizeFullName(body.fullName);
    const secureCookies = isSecureCookieRequest(req);

    if (autoConfirmSignup) {
      const created = await callSupabaseAuth<SupabaseUser>(
        config,
        '/admin/users',
        {
          method: 'POST',
          useServiceRole: true,
          body: {
            email: emailCheck.value,
            password: pwCheck.value,
            email_confirm: true,
            ...(fullName ? { user_metadata: { full_name: fullName } } : {}),
          },
        },
        fetchFn,
      );
      if (created.unreachable || created.status >= 500) {
        return jsonResponse(503, { error: AUTH_UNAVAILABLE_MESSAGE, code: 'AUTH_UNREACHABLE' });
      }
      if (!created.ok) {
        if (isDuplicateAccountError(created.errorCode, created.errorMessage || '')) {
          // Do not reveal whether the email is registered; point to sign-in uniformly.
          return jsonResponse(400, {
            error: 'Could not create account. If this email is already registered, please sign in instead.',
          });
        }
        if (created.status === 429) {
          return tooManyRequests(60, 'Account creation is temporarily rate-limited. Please try again shortly.');
        }
        if (created.status >= 400 && created.status < 500) {
          return jsonResponse(400, { error: 'Could not create account. Check your details and try again.' });
        }
        return jsonResponse(502, { error: 'Registration service error. Please try again.' });
      }

      // Sign the newly created account in immediately via the password grant.
      const tokenRes = await callSupabaseAuth<SupabaseSessionPayload>(
        config,
        '/token?grant_type=password',
        {
          method: 'POST',
          body: { email: emailCheck.value, password: pwCheck.value },
        },
        fetchFn,
      );
      if (
        tokenRes.ok &&
        tokenRes.data?.access_token &&
        tokenRes.data.user &&
        isEmailConfirmed(tokenRes.data.user)
      ) {
        return jsonResponse(
          201,
          {
            ok: true,
            authenticated: true,
            user: toPublicUser(tokenRes.data.user),
            message: 'Account created. You are now signed in.',
          },
          sessionCookieHeaders(
            tokenRes.data.access_token,
            tokenRes.data.refresh_token,
            tokenRes.data.expires_in,
            secureCookies,
          ),
        );
      }

      return jsonResponse(201, {
        ok: true,
        authenticated: false,
        ...(created.data ? { user: toPublicUser(created.data) } : {}),
        message: 'Account created. Please sign in with your email and password.',
      });
    }

    const redirectTo = buildSafeRedirectUrl(req.origin, 'auth=verify');
    const supaRes = await callSupabaseAuth<SupabaseSessionPayload & SupabaseUser>(
      config,
      '/signup',
      {
        method: 'POST',
        body: {
          email: emailCheck.value,
          password: pwCheck.value,
          data: {
            full_name: fullName,
          },
          ...(redirectTo ? { gotrue_meta_security: {}, redirect_to: redirectTo } : {}),
        },
      },
      fetchFn,
    );

    if (supaRes.unreachable || supaRes.status >= 500) {
      return jsonResponse(503, { error: AUTH_UNAVAILABLE_MESSAGE, code: 'AUTH_UNREACHABLE' });
    }
    if (!supaRes.ok) {
      if (supaRes.status === 429) {
        return tooManyRequests(60, 'Rate limit exceeded by authentication provider. Please wait and try again.');
      }
      const providerMsg = supaRes.errorMessage || '';
      if (isDuplicateAccountError(supaRes.errorCode, providerMsg)) {
        // Never reveal whether an email is registered; return the same generic response.
        return jsonResponse(201, {
          ok: true,
          verificationRequired: true,
          email: emailCheck.value,
          message:
            'If this email is eligible, a verification link or code has been sent. Please verify your email before signing in.',
        });
      }
      if (supaRes.status >= 400 && supaRes.status < 500) {
        return jsonResponse(400, { error: 'Could not complete registration. Check your details and try again.' });
      }
      return jsonResponse(502, { error: 'Registration service error. Please try again.' });
    }

    // Never issue a session on registration; require email verification before login.
    return jsonResponse(201, {
      ok: true,
      verificationRequired: true,
      email: emailCheck.value,
      message:
        'If this email is eligible, a verification link or code has been sent. Please verify your email before signing in.',
    });
  }

  // ---- Login ----
  if (action === 'login') {
    const ipCheck = await store.incrementWindow(
      `login:ip:${req.ip}`,
      AUTH_POLICIES.login.ipWindowSec,
      AUTH_POLICIES.login.ipLimit,
    );
    if (!ipCheck.allowed) {
      return tooManyRequests(ipCheck.retryAfterSeconds, 'Too many sign-in attempts from this network. Try again later.');
    }

    const emailCheck = validateEmail(body.email);
    if (!emailCheck.ok || typeof body.password !== 'string' || body.password.length === 0 || body.password.length > 128) {
      return jsonResponse(400, { error: 'Enter a valid email address and password.' });
    }

    const emailHash = hashIdentifier(emailCheck.value);
    const lockKey = `login:${req.ip}:${emailHash}`;
    const locked = await store.isLockedOut(lockKey);
    if (!locked.allowed) {
      return tooManyRequests(
        locked.retryAfterSeconds,
        `Too many failed sign-in attempts. Try again in ${Math.ceil(locked.retryAfterSeconds / 60)} minute(s).`,
      );
    }

    if (!config) {
      return jsonResponse(503, {
        error: 'Sign-in requires Supabase Auth configuration. See AUTHENTICATION_SETUP.md.',
        code: 'AUTH_NOT_CONFIGURED',
      });
    }

    const supaRes = await callSupabaseAuth<SupabaseSessionPayload>(
      config,
      '/token?grant_type=password',
      {
        method: 'POST',
        body: { email: emailCheck.value, password: body.password },
      },
      fetchFn,
    );

    if (supaRes.unreachable || supaRes.status >= 500) {
      return jsonResponse(503, { error: AUTH_UNAVAILABLE_MESSAGE, code: 'AUTH_UNREACHABLE' });
    }
    if (supaRes.status === 429) {
      return tooManyRequests(60, 'Too many sign-in attempts. Please wait a moment.');
    }

    // Supabase returns email_not_confirmed only when password matches for an unverified account
    if (
      !supaRes.ok &&
      (supaRes.errorCode === 'email_not_confirmed' ||
        /email not confirmed/i.test(supaRes.errorMessage || ''))
    ) {
      return jsonResponse(403, {
        error: 'Please verify your email address before signing in.',
        code: 'EMAIL_NOT_VERIFIED',
      });
    }

    if (!supaRes.ok || !supaRes.data?.access_token || !supaRes.data.user) {
      const failRes = await store.recordFailureAndCheckLockout(
        lockKey,
        AUTH_POLICIES.login.maxFailures,
        AUTH_POLICIES.login.failureWindowSec,
        AUTH_POLICIES.login.lockoutSec,
      );
      if (!failRes.allowed) {
        return tooManyRequests(
          failRes.retryAfterSeconds,
          `Account temporarily locked due to repeated failed attempts. Try again in ${Math.ceil(failRes.retryAfterSeconds / 60)} minute(s).`,
        );
      }
      // Uniform message prevents account enumeration
      return jsonResponse(401, { error: 'Invalid email or password.' });
    }

    // Enforce verified email even if provider settings allow unconfirmed sessions
    const secureCookies = isSecureCookieRequest(req);
    if (!isEmailConfirmed(supaRes.data.user)) {
      return jsonResponse(
        403,
        { error: 'Please verify your email address before signing in.', code: 'EMAIL_NOT_VERIFIED' },
        clearCookieHeaders(secureCookies),
      );
    }

    await store.clearFailures(lockKey);
    return jsonResponse(
      200,
      { authenticated: true, user: toPublicUser(supaRes.data.user) },
      sessionCookieHeaders(
        supaRes.data.access_token,
        supaRes.data.refresh_token,
        supaRes.data.expires_in,
        secureCookies,
      ),
    );
  }

  // ---- Verify Email (via 6-digit OTP, token_hash link, or callback accessToken) ----
  if (action === 'verify-email') {
    const ipCheck = await store.incrementWindow(
      `verify:ip:${req.ip}`,
      AUTH_POLICIES.verifyEmail.ipWindowSec,
      AUTH_POLICIES.verifyEmail.ipLimit,
    );
    if (!ipCheck.allowed) {
      return tooManyRequests(ipCheck.retryAfterSeconds, 'Too many verification attempts. Try again later.');
    }

    if (!config) {
      return jsonResponse(503, { error: 'Authentication service is not configured.', code: 'AUTH_NOT_CONFIGURED' });
    }
    const secureCookies = isSecureCookieRequest(req);

    const tokenHash = typeof body.tokenHash === 'string' ? body.tokenHash.trim() : '';
    const accessToken = typeof body.accessToken === 'string' ? body.accessToken.trim() : '';
    const refreshToken = typeof body.refreshToken === 'string' ? body.refreshToken.trim() || undefined : undefined;
    if (tokenHash.length > 512 || accessToken.length > 4096) {
      return jsonResponse(400, { error: 'Verification link is invalid or has expired.' });
    }

    if (accessToken) {
      const lockKey = `verify:fail:${req.ip}`;
      const locked = await store.isLockedOut(lockKey);
      if (!locked.allowed) {
        return tooManyRequests(locked.retryAfterSeconds, 'Too many failed verification attempts. Try again later.');
      }
      const userRes = await callSupabaseAuth<SupabaseUser>(
        config,
        '/user',
        { method: 'GET', bearerToken: accessToken },
        fetchFn,
      );
      if (userRes.unreachable || userRes.status >= 500) {
        return jsonResponse(503, { error: AUTH_UNAVAILABLE_MESSAGE });
      }
      if (userRes.status === 429) {
        return tooManyRequests(60, 'Too many verification attempts. Please wait and try again.');
      }
      if (!userRes.ok || !userRes.data || !isEmailConfirmed(userRes.data)) {
        const fail = await store.recordFailureAndCheckLockout(
          lockKey,
          AUTH_POLICIES.verifyEmail.maxFailures,
          AUTH_POLICIES.verifyEmail.failureWindowSec,
          AUTH_POLICIES.verifyEmail.lockoutSec,
        );
        if (!fail.allowed) {
          return tooManyRequests(fail.retryAfterSeconds, 'Too many failed verification attempts. Try again later.');
        }
        return jsonResponse(400, { error: 'Verification link is invalid or has expired.' });
      }
      await store.clearFailures(lockKey);
      return jsonResponse(
        200,
        { ok: true, verified: true, user: toPublicUser(userRes.data), message: 'Email verified! You are now signed in.' },
        sessionCookieHeaders(accessToken, refreshToken, 3600, secureCookies),
      );
    }

    if (tokenHash) {
      const lockKey = `verify:fail:${req.ip}`;
      const locked = await store.isLockedOut(lockKey);
      if (!locked.allowed) {
        return tooManyRequests(locked.retryAfterSeconds, 'Too many failed verification attempts. Try again later.');
      }
      const verRes = await callSupabaseAuth<SupabaseSessionPayload>(
        config,
        '/verify',
        { method: 'POST', body: { type: 'signup', token_hash: tokenHash } },
        fetchFn,
      );
      if (verRes.unreachable || verRes.status >= 500) {
        return jsonResponse(503, { error: AUTH_UNAVAILABLE_MESSAGE });
      }
      if (verRes.status === 429) {
        return tooManyRequests(60, 'Too many verification attempts. Please wait and try again.');
      }
      if (!verRes.ok) {
        const fail = await store.recordFailureAndCheckLockout(
          lockKey,
          AUTH_POLICIES.verifyEmail.maxFailures,
          AUTH_POLICIES.verifyEmail.failureWindowSec,
          AUTH_POLICIES.verifyEmail.lockoutSec,
        );
        if (!fail.allowed) {
          return tooManyRequests(fail.retryAfterSeconds, 'Too many failed verification attempts. Try again later.');
        }
        return jsonResponse(400, { error: 'Verification link is invalid, expired, or has already been used.' });
      }
      await store.clearFailures(lockKey);
      if (verRes.data?.access_token && verRes.data.user && isEmailConfirmed(verRes.data.user)) {
        return jsonResponse(
          200,
          { ok: true, verified: true, user: toPublicUser(verRes.data.user), message: 'Email verified!' },
          sessionCookieHeaders(
            verRes.data.access_token,
            verRes.data.refresh_token,
            verRes.data.expires_in,
            secureCookies,
          ),
        );
      }
      return jsonResponse(200, { ok: true, verified: true, message: 'Email verified! You can now sign in.' });
    }

    const emailCheck = validateEmail(body.email);
    const otpCheck = validateOtpCode(body.otp);
    if (!emailCheck.ok) return jsonResponse(400, { error: emailCheck.error });
    if (!otpCheck.ok) return jsonResponse(400, { error: otpCheck.error });

    const emailHash = hashIdentifier(emailCheck.value);
    const lockKey = `verify:otp:${emailHash}`;
    const locked = await store.isLockedOut(lockKey);
    if (!locked.allowed) {
      return tooManyRequests(
        locked.retryAfterSeconds,
        `Too many invalid verification codes. Please request a new code after ${Math.ceil(locked.retryAfterSeconds / 60)} minute(s).`,
      );
    }

    const verRes = await callSupabaseAuth<SupabaseSessionPayload>(
      config,
      '/verify',
      { method: 'POST', body: { type: 'signup', email: emailCheck.value, token: otpCheck.value } },
      fetchFn,
    );
    if (verRes.unreachable || verRes.status >= 500) {
      return jsonResponse(503, { error: AUTH_UNAVAILABLE_MESSAGE });
    }
    if (verRes.status === 429) {
      return tooManyRequests(60, 'Too many verification attempts. Please wait and try again.');
    }
    if (!verRes.ok) {
      const fail = await store.recordFailureAndCheckLockout(
        lockKey,
        AUTH_POLICIES.verifyEmail.maxFailures,
        AUTH_POLICIES.verifyEmail.failureWindowSec,
        AUTH_POLICIES.verifyEmail.lockoutSec,
      );
      if (!fail.allowed) {
        return tooManyRequests(fail.retryAfterSeconds, 'Too many invalid verification codes. Temporarily locked.');
      }
      return jsonResponse(400, { error: 'Verification code is invalid, expired, or has already been used.' });
    }

    await store.clearFailures(lockKey);
    if (verRes.data?.access_token && verRes.data.user && isEmailConfirmed(verRes.data.user)) {
      return jsonResponse(
        200,
        { ok: true, verified: true, user: toPublicUser(verRes.data.user), message: 'Email verified!' },
        sessionCookieHeaders(
          verRes.data.access_token,
          verRes.data.refresh_token,
          verRes.data.expires_in,
          secureCookies,
        ),
      );
    }
    return jsonResponse(200, { ok: true, verified: true, message: 'Email verified! You can now sign in.' });
  }

  // ---- Resend verification email ----
  if (action === 'resend-verification') {
    const ipCheck = await store.incrementWindow(
      `resend:ip:${req.ip}`,
      AUTH_POLICIES.resendVerification.ipWindowSec,
      AUTH_POLICIES.resendVerification.ipLimit,
    );
    if (!ipCheck.allowed) {
      return tooManyRequests(ipCheck.retryAfterSeconds, 'Too many resend requests. Please wait before trying again.');
    }

    const emailCheck = validateEmail(body.email);
    if (!emailCheck.ok) return jsonResponse(400, { error: emailCheck.error });

    if (autoConfirmSignup) {
      return jsonResponse(503, {
        error:
          'Email verification is unavailable because email delivery is not configured. New accounts are confirmed automatically during sign-up.',
        code: 'EMAIL_DELIVERY_UNAVAILABLE',
      });
    }

    if (!config) {
      return jsonResponse(503, { error: 'Authentication service is not configured.', code: 'AUTH_NOT_CONFIGURED' });
    }

    const emailHash = hashIdentifier(emailCheck.value);
    const idCheck = await store.incrementWindow(
      `resend:id:${emailHash}`,
      AUTH_POLICIES.resendVerification.idWindowSec,
      AUTH_POLICIES.resendVerification.idLimit,
    );
    if (!idCheck.allowed) {
      return tooManyRequests(idCheck.retryAfterSeconds, 'Resend limit reached for this email. Try again later.');
    }

    const cd = await store.checkAndSetCooldown(`resend:cd:${emailHash}`, AUTH_POLICIES.resendVerification.cooldownSec);
    if (!cd.allowed) {
      return tooManyRequests(cd.retryAfterSeconds, `Please wait ${cd.retryAfterSeconds}s before resending.`);
    }

    const redirectTo = buildSafeRedirectUrl(req.origin, 'auth=verify');
    const res = await callSupabaseAuth(
      config,
      '/resend',
      {
        method: 'POST',
        body: {
          type: 'signup',
          email: emailCheck.value,
          ...(redirectTo ? { options: { emailRedirectTo: redirectTo } } : {}),
        },
      },
      fetchFn,
    );
    if (res.unreachable || res.status >= 500) {
      return jsonResponse(503, { error: AUTH_UNAVAILABLE_MESSAGE, code: 'AUTH_UNREACHABLE' });
    }
    if (isEmailDeliveryRateLimit(res.errorCode, res.errorMessage || '')) {
      return jsonResponse(503, {
        error:
          'Verification email delivery is unavailable because the authentication provider email service is rate-limited. Please try again later.',
        code: 'EMAIL_DELIVERY_UNAVAILABLE',
      });
    }
    if (res.status === 429) {
      return tooManyRequests(60, 'Please wait before requesting another verification email.');
    }

    // Uniform response prevents email enumeration
    return jsonResponse(200, {
      ok: true,
      message: 'If an unverified account matches that email, a verification email has been sent.',
    });
  }

  // ---- Forgot password ----
  if (action === 'forgot-password') {
    const ipCheck = await store.incrementWindow(
      `fp:ip:${req.ip}`,
      AUTH_POLICIES.forgotPassword.ipWindowSec,
      AUTH_POLICIES.forgotPassword.ipLimit,
    );
    if (!ipCheck.allowed) {
      return tooManyRequests(ipCheck.retryAfterSeconds, 'Too many password-reset requests. Try again later.');
    }

    const emailCheck = validateEmail(body.email);
    if (!emailCheck.ok) return jsonResponse(400, { error: emailCheck.error });

    if (!config) {
      return jsonResponse(503, {
        error: 'Password reset requires Supabase Auth configuration. See AUTHENTICATION_SETUP.md.',
        code: 'AUTH_NOT_CONFIGURED',
      });
    }

    const emailHash = hashIdentifier(emailCheck.value);
    const idCheck = await store.incrementWindow(
      `fp:id:${emailHash}`,
      AUTH_POLICIES.forgotPassword.idWindowSec,
      AUTH_POLICIES.forgotPassword.idLimit,
    );
    if (!idCheck.allowed) {
      return tooManyRequests(idCheck.retryAfterSeconds, 'Too many reset requests for this email. Try again later.');
    }

    const cd = await store.checkAndSetCooldown(`fp:cd:${emailHash}`, AUTH_POLICIES.forgotPassword.cooldownSec);
    if (!cd.allowed) {
      return tooManyRequests(cd.retryAfterSeconds, `Please wait ${cd.retryAfterSeconds}s before requesting another reset email.`);
    }

    const redirectTo = buildSafeRedirectUrl(req.origin, 'auth=reset');
    const res = await callSupabaseAuth(
      config,
      '/recover',
      {
        method: 'POST',
        body: {
          email: emailCheck.value,
          ...(redirectTo ? { redirect_to: redirectTo } : {}),
        },
      },
      fetchFn,
    );
    if (res.unreachable || res.status >= 500) {
      return jsonResponse(503, { error: AUTH_UNAVAILABLE_MESSAGE, code: 'AUTH_UNREACHABLE' });
    }
    if (isEmailDeliveryRateLimit(res.errorCode, res.errorMessage || '')) {
      return jsonResponse(503, {
        error: autoConfirmSignup
          ? 'Password-reset email delivery is temporarily rate-limited by the authentication provider. Please try again later.'
          : 'Password-reset email could not be sent because the authentication provider email service is rate-limited. Please try again later.',
        code: 'EMAIL_DELIVERY_UNAVAILABLE',
      });
    }
    if (res.status === 429) {
      return tooManyRequests(60, 'Please wait before requesting another password reset.');
    }

    // Uniform response prevents email enumeration
    return jsonResponse(200, {
      ok: true,
      message: 'If an account is registered for that email, a password-reset link has been sent.',
    });
  }

  // ---- Reset password ----
  if (action === 'reset-password') {
    const ipCheck = await store.incrementWindow(
      `rp:ip:${req.ip}`,
      AUTH_POLICIES.resetPassword.ipWindowSec,
      AUTH_POLICIES.resetPassword.ipLimit,
    );
    if (!ipCheck.allowed) {
      return tooManyRequests(ipCheck.retryAfterSeconds, 'Too many password-reset attempts. Try again later.');
    }

    const pwCheck = validatePasswordPolicy(body.newPassword);
    if (!pwCheck.ok) return jsonResponse(400, { error: pwCheck.error });

    if (!config) {
      return jsonResponse(503, { error: 'Authentication service is not configured.', code: 'AUTH_NOT_CONFIGURED' });
    }

    const tokenHash = typeof body.tokenHash === 'string' ? body.tokenHash.trim() : '';
    const accessTokenInput = typeof body.accessToken === 'string' ? body.accessToken.trim() : '';
    const otpInput = typeof body.otp === 'string' ? body.otp.trim() : '';

    const lockKey = otpInput && typeof body.email === 'string'
      ? `rp:otp:${hashIdentifier(body.email)}`
      : `rp:fail:${req.ip}`;
    const locked = await store.isLockedOut(lockKey);
    if (!locked.allowed) {
      return tooManyRequests(locked.retryAfterSeconds, 'Too many failed reset attempts. Request a new reset email later.');
    }

    let recoveryAccessToken = accessTokenInput;

    if (tokenHash) {
      const ver = await callSupabaseAuth<SupabaseSessionPayload>(
        config,
        '/verify',
        { method: 'POST', body: { type: 'recovery', token_hash: tokenHash } },
        fetchFn,
      );
      if (ver.unreachable || ver.status >= 500) {
        return jsonResponse(503, { error: AUTH_UNAVAILABLE_MESSAGE });
      }
      if (ver.status === 429) {
        return tooManyRequests(60, 'Too many password-reset attempts. Please wait and try again.');
      }
      if (!ver.ok || !ver.data?.access_token) {
        const fail = await store.recordFailureAndCheckLockout(
          lockKey,
          AUTH_POLICIES.resetPassword.maxFailures,
          AUTH_POLICIES.resetPassword.failureWindowSec,
          AUTH_POLICIES.resetPassword.lockoutSec,
        );
        if (!fail.allowed) {
          return tooManyRequests(fail.retryAfterSeconds, 'Too many failed reset attempts. Please try again later.');
        }
        return jsonResponse(400, { error: 'This password-reset link is invalid, expired, or already used.' });
      }
      recoveryAccessToken = ver.data.access_token;
    } else if (otpInput) {
      const emailCheck = validateEmail(body.email);
      const otpCheck = validateOtpCode(otpInput);
      if (!emailCheck.ok) return jsonResponse(400, { error: emailCheck.error });
      if (!otpCheck.ok) return jsonResponse(400, { error: otpCheck.error });

      const ver = await callSupabaseAuth<SupabaseSessionPayload>(
        config,
        '/verify',
        { method: 'POST', body: { type: 'recovery', email: emailCheck.value, token: otpCheck.value } },
        fetchFn,
      );
      if (ver.unreachable || ver.status >= 500) {
        return jsonResponse(503, { error: AUTH_UNAVAILABLE_MESSAGE });
      }
      if (ver.status === 429) {
        return tooManyRequests(60, 'Too many password-reset attempts. Please wait and try again.');
      }
      if (!ver.ok || !ver.data?.access_token) {
        const fail = await store.recordFailureAndCheckLockout(
          lockKey,
          AUTH_POLICIES.resetPassword.maxFailures,
          AUTH_POLICIES.resetPassword.failureWindowSec,
          AUTH_POLICIES.resetPassword.lockoutSec,
        );
        if (!fail.allowed) {
          return tooManyRequests(fail.retryAfterSeconds, 'Too many invalid reset codes. Temporarily locked.');
        }
        return jsonResponse(400, { error: 'Recovery code is invalid, expired, or has already been used.' });
      }
      recoveryAccessToken = ver.data.access_token;
    }

    if (!recoveryAccessToken) {
      return jsonResponse(400, { error: 'A valid password-reset token is required.' });
    }

    const upd = await callSupabaseAuth<SupabaseUser>(
      config,
      '/user',
      { method: 'PUT', bearerToken: recoveryAccessToken, body: { password: pwCheck.value } },
      fetchFn,
    );
    if (upd.unreachable || upd.status >= 500) {
      return jsonResponse(503, { error: AUTH_UNAVAILABLE_MESSAGE });
    }
    if (!upd.ok) {
      const fail = await store.recordFailureAndCheckLockout(
        lockKey,
        AUTH_POLICIES.resetPassword.maxFailures,
        AUTH_POLICIES.resetPassword.failureWindowSec,
        AUTH_POLICIES.resetPassword.lockoutSec,
      );
      if (!fail.allowed) {
        return tooManyRequests(fail.retryAfterSeconds, 'Too many failed reset attempts. Please try again later.');
      }
      return jsonResponse(400, { error: 'Password reset token is invalid or expired. Please request a new reset email.' });
    }

    await store.clearFailures(lockKey);

    // Invalidate all existing sessions across devices after password change
    await callSupabaseAuth(
      config,
      '/logout?scope=global',
      { method: 'POST', bearerToken: recoveryAccessToken },
      fetchFn,
    );

    return jsonResponse(
      200,
      {
        ok: true,
        message: 'Password updated successfully and existing sessions invalidated. Please sign in with your new password.',
      },
      clearCookieHeaders(isSecureCookieRequest(req)),
    );
  }

  return jsonResponse(404, { error: 'Unknown authentication action.' });
}
