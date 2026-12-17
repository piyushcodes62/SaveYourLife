import { useCallback, useEffect, useState, type ReactNode } from 'react';
import {
  activateDemoPortfolioSession,
  clearDemoPortfolioSession,
  getDemoPortfolioSession,
  getProfile,
  purgeLegacyUnsafeStorage,
  type AppSession,
} from './storage';
import type { Profile } from './types';
import { AuthContext } from './authContext';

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
  const [loading, setLoading] = useState(true);
  const [authConfigured, setAuthConfigured] = useState(false);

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
          setProfile(getProfile(serverSession.userId));
          return;
        }
      }
    } catch {
      // Backend auth endpoint unavailable; fall through to check explicit demo mode
    }

    const demo = getDemoPortfolioSession();
    if (demo) {
      setSession(demo);
      setProfile(getProfile(demo.userId));
    } else {
      setSession(null);
      setProfile(null);
    }
  }, []);

  useEffect(() => {
    void (async () => {
      await syncSession();
      setLoading(false);
    })();
  }, [syncSession]);

  const refreshProfile = useCallback(async () => {
    if (session?.userId) {
      setProfile(getProfile(session.userId));
    } else {
      await syncSession();
    }
  }, [session?.userId, syncSession]);

  const enterDemoMode = useCallback(() => {
    const demo = activateDemoPortfolioSession();
    setSession(demo);
    setProfile(getProfile(demo.userId));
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
    clearDemoPortfolioSession();
    setSession(null);
    setProfile(null);
  }, [session]);

  return (
    <AuthContext.Provider
      value={{
        session,
        userId: session?.userId ?? null,
        profile,
        loading,
        authConfigured,
        refreshSession: syncSession,
        refreshProfile,
        enterDemoMode,
        signOut,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
}
