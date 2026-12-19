import { useCallback, useEffect, useState, type ReactNode } from 'react';
import {
  activateDemoPortfolioSession,
  clearDemoPortfolioSession,
  getDemoPortfolioSession,
  getProfile,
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
    phone: string | null;
    phoneVerified: false;
  } | null;
}

export function AuthProvider({ children }: { children: ReactNode }) {
  const [session, setSession] = useState<AppSession | null>(null);
  const [profile, setProfile] = useState<Profile | null>(null);
  const [entitlements, setEntitlements] = useState<EntitlementsState>(DEFAULT_FREE_ENTITLEMENTS);
  const [loading, setLoading] = useState(true);
  const [authConfigured, setAuthConfigured] = useState(false);

  const refreshEntitlements = useCallback(async () => {
    try {
      const res = await fetch('/api/billing?action=subscription', {
        method: 'GET',
        credentials: 'same-origin',
      });
      if (res.ok) {
        const json = (await res.json()) as { entitlements?: EntitlementsState };
        if (json.entitlements) {
          setEntitlements(json.entitlements);
          return;
        }
      }
    } catch {
      // Fallback to Free
    }
    setEntitlements(DEFAULT_FREE_ENTITLEMENTS);
  }, []);

  const syncSession = useCallback(async () => {
    purgeLegacyUnsafeStorage();
    try {
      const res = await fetch('/api/auth?action=session', {
        method: 'GET',
        credentials: 'same-origin',
      });
      if (res.ok) {
        const data = (await res.json()) as SessionApiPayload;
        setAuthConfigured(Boolean(data.configured));
        if (data.authenticated && data.user && data.user.emailVerified) {
          clearDemoPortfolioSession();
          const serverSession: AppSession = {
            userId: data.user.id,
            email: data.user.email,
            phone: data.user.phone,
            fullName: data.user.fullName,
            emailVerified: data.user.emailVerified,
            phoneVerified: false,
            isDemo: false,
          };
          setSession(serverSession);
          setActiveSyncUser(serverSession.userId);
          await flushSyncOutbox(serverSession.userId);
          const pending = getPendingSyncCount(serverSession.userId);
          const boot = await bootstrapUserData(serverSession.userId, { preserveLocal: pending > 0 });
          if (boot?.entitlements) setEntitlements(boot.entitlements);
          else setEntitlements(DEFAULT_FREE_ENTITLEMENTS);
          setProfile(
            pending > 0
              ? getProfile(serverSession.userId) ?? boot?.profile ?? null
              : boot?.profile ?? getProfile(serverSession.userId),
          );
          return;
        }
      }
    } catch {
      // Backend auth endpoint unavailable; fall through to check explicit demo mode
    }

    const demo = getDemoPortfolioSession();
    if (demo) {
      setActiveSyncUser(null);
      setSession(demo);
      setProfile(getProfile(demo.userId));
      setEntitlements(DEFAULT_FREE_ENTITLEMENTS);
    } else {
      setActiveSyncUser(null);
      setSession(null);
      setProfile(null);
      setEntitlements(DEFAULT_FREE_ENTITLEMENTS);
    }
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
    if (session.isDemo) {
      setProfile(getProfile(session.userId));
      return;
    }
    await flushSyncOutbox(session.userId);
    const pending = getPendingSyncCount(session.userId);
    const boot = await bootstrapUserData(session.userId, { preserveLocal: pending > 0 });
    if (boot?.entitlements) setEntitlements(boot.entitlements);
    setProfile(
      pending > 0
        ? getProfile(session.userId) ?? boot?.profile ?? null
        : boot?.profile ?? getProfile(session.userId),
    );
  }, [session, syncSession]);

  const enterDemoMode = useCallback(() => {
    setActiveSyncUser(null);
    const demo = activateDemoPortfolioSession();
    setSession(demo);
    setProfile(getProfile(demo.userId));
    setEntitlements(DEFAULT_FREE_ENTITLEMENTS);
  }, []);

  const signOut = useCallback(async () => {
    if (session && !session.isDemo) {
      try {
        await fetch('/api/auth?action=logout', {
          method: 'POST',
          credentials: 'same-origin',
        });
      } catch {
        // Best-effort server logout
      }
    }
    setActiveSyncUser(null);
    clearDemoPortfolioSession();
    setSession(null);
    setProfile(null);
    setEntitlements(DEFAULT_FREE_ENTITLEMENTS);
  }, [session]);

  return (
    <AuthContext.Provider
      value={{
        session,
        userId: session?.userId ?? null,
        profile,
        entitlements,
        loading,
        authConfigured,
        refreshSession: syncSession,
        refreshProfile,
        refreshEntitlements,
        enterDemoMode,
        signOut,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
}
