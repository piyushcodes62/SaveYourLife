import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import {
  getProfile,
  pruneLocalDataExceptUser,
  purgeLegacyUnsafeStorage,
  type AppSession,
} from './storage';
import { bootstrapUserData, flushSyncOutbox, getPendingSyncCount, setActiveSyncUser } from './sync';
import type { EntitlementsState, Profile } from './types';
import { AuthContext, DEFAULT_FREE_ENTITLEMENTS } from './authContext';

interface SessionApiPayload {
  authenticated?: boolean;
  configured?: boolean;
  user?: {
    id: string;
    email: string;
    emailVerified: boolean;
    fullName: string | null;
  } | null;
}

export function AuthProvider({ children }: { children: ReactNode }) {
  const [session, setSession] = useState<AppSession | null>(null);
  const [profile, setProfile] = useState<Profile | null>(null);
  const [entitlements, setEntitlements] = useState<EntitlementsState>(DEFAULT_FREE_ENTITLEMENTS);
  const [loading, setLoading] = useState(true);
  const [authConfigured, setAuthConfigured] = useState(false);
  const [emailVerificationRequired, setEmailVerificationRequired] = useState(true);
  const [autoConfirmSignup, setAutoConfirmSignup] = useState(false);
  const [passwordResetAvailable, setPasswordResetAvailable] = useState(true);
  const [emailDeliveryLimited, setEmailDeliveryLimited] = useState(false);
  const sessionRef = useRef<AppSession | null>(null);

  const applySignedOut = useCallback(() => {
    sessionRef.current = null;
    setActiveSyncUser(null);
    setSession(null);
    setProfile(null);
    setEntitlements(DEFAULT_FREE_ENTITLEMENTS);
  }, []);

  const refreshEntitlements = useCallback(async () => {
    try {
      const res = await fetch('/api/billing?action=subscription', {
        method: 'GET',
        credentials: 'same-origin',
      });
      if (res.status === 401) {
        setEntitlements(DEFAULT_FREE_ENTITLEMENTS);
        return;
      }
      // Transient errors (network, 429, 5xx) keep the last known entitlements
      // instead of silently downgrading a Pro user to Free.
      if (!res.ok) return;
      const json = (await res.json()) as { entitlements?: EntitlementsState };
      if (json.entitlements && (json.entitlements.plan === 'free' || json.entitlements.plan === 'pro')) {
        setEntitlements(json.entitlements);
      }
    } catch {
      // Network failure: keep current entitlements.
    }
  }, []);

  const syncSession = useCallback(async () => {
    purgeLegacyUnsafeStorage();
    let res: Response;
    try {
      res = await fetch('/api/auth?action=session', {
        method: 'GET',
        credentials: 'same-origin',
      });
    } catch {
      // Auth endpoint unreachable: keep current session state instead of
      // falsely signing the user out.
      return;
    }
    // 429 / 5xx responses mean the auth provider is temporarily unavailable;
    // preserve the existing session and entitlements.
    if (!res.ok) return;

    let data: SessionApiPayload;
    try {
      data = (await res.json()) as SessionApiPayload;
    } catch {
      return;
    }
    if (typeof data.configured === 'boolean') setAuthConfigured(data.configured);

    if (data.authenticated && data.user && data.user.emailVerified) {
      const serverSession: AppSession = {
        userId: data.user.id,
        email: data.user.email,
        fullName: data.user.fullName,
        emailVerified: data.user.emailVerified,
      };
      const identityChanged = sessionRef.current?.userId !== serverSession.userId;
      if (identityChanged) {
        setProfile(null);
        setEntitlements(DEFAULT_FREE_ENTITLEMENTS);
      }
      sessionRef.current = serverSession;
      // A shared device must not retain cached health data from a previous account.
      pruneLocalDataExceptUser(serverSession.userId);
      setSession(serverSession);
      setActiveSyncUser(serverSession.userId);
      await flushSyncOutbox(serverSession.userId);
      const pending = getPendingSyncCount(serverSession.userId);
      const boot = await bootstrapUserData(serverSession.userId, { preserveLocal: pending > 0 });
      if (boot) {
        setEntitlements(boot.entitlements);
        setProfile(
          pending > 0
            ? getProfile(serverSession.userId) ?? boot.profile
            : boot.profile ?? getProfile(serverSession.userId),
        );
      } else {
        // Bootstrap failed transiently: keep the local profile (and existing
        // entitlements when the same user was already signed in).
        setProfile((prev) => (identityChanged ? null : prev) ?? getProfile(serverSession.userId));
      }
      return;
    }

    if (data.authenticated === false) {
      // Only an explicit unauthenticated answer from the server signs the user out.
      applySignedOut();
    }
  }, [applySignedOut]);

  useEffect(() => {
    let cancelled = false;
    fetch('/api/auth?action=status', { credentials: 'same-origin' })
      .then((res) => (res.ok ? res.json() : null))
      .then(
        (
          data: {
            features?: {
              emailVerification?: boolean;
              passwordReset?: boolean;
              autoConfirmSignup?: boolean;
              emailDeliveryLimited?: boolean;
            };
          } | null,
        ) => {
          if (!cancelled && data?.features) {
            setEmailVerificationRequired(data.features.emailVerification !== false);
            setAutoConfirmSignup(data.features.autoConfirmSignup === true);
            setPasswordResetAvailable(data.features.passwordReset !== false);
            setEmailDeliveryLimited(data.features.emailDeliveryLimited === true);
          }
        },
      )
      .catch(() => {
        // Keep the conservative default when status cannot be reached.
      });
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    void (async () => {
      await syncSession();
      setLoading(false);
    })();
  }, [syncSession]);

  const refreshProfile = useCallback(async () => {
    if (!session) {
      await syncSession();
      return;
    }
    await flushSyncOutbox(session.userId);
    const pending = getPendingSyncCount(session.userId);
    const boot = await bootstrapUserData(session.userId, { preserveLocal: pending > 0 });
    if (boot) setEntitlements(boot.entitlements);
    setProfile(
      pending > 0
        ? getProfile(session.userId) ?? boot?.profile ?? null
        : boot?.profile ?? getProfile(session.userId),
    );
  }, [session, syncSession]);

  const signOut = useCallback(async () => {
    try {
      await fetch('/api/auth?action=logout', {
        method: 'POST',
        credentials: 'same-origin',
      });
    } catch {
      // Best-effort server logout; local state still clears below.
    }
    applySignedOut();
  }, [applySignedOut]);

  return (
    <AuthContext.Provider
      value={{
        session,
        userId: session?.userId ?? null,
        profile,
        entitlements,
        loading,
        authConfigured,
        emailVerificationRequired,
        autoConfirmSignup,
        passwordResetAvailable,
        emailDeliveryLimited,
        refreshSession: syncSession,
        refreshProfile,
        refreshEntitlements,
        signOut,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
}
