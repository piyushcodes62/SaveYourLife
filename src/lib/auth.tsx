import { createContext, useContext, useEffect, useState } from 'react';
import type { ReactNode } from 'react';
import { getProfile, getSession, signOutLocal, type LocalSession } from './storage';
import type { Profile } from './types';

interface AuthContextValue {
  session: LocalSession | null;
  userId: string | null;
  profile: Profile | null;
  loading: boolean;
  refreshSession: () => void;
  refreshProfile: () => Promise<void>;
  signOut: () => Promise<void>;
}

const AuthContext = createContext<AuthContextValue>({
  session: null,
  userId: null,
  profile: null,
  loading: true,
  refreshSession: () => {},
  refreshProfile: async () => {},
  signOut: async () => {},
});

export function AuthProvider({ children }: { children: ReactNode }) {
  const [session, setSession] = useState<LocalSession | null>(null);
  const [profile, setProfile] = useState<Profile | null>(null);
  const [loading, setLoading] = useState(true);

  const syncFromStorage = () => {
    const s = getSession();
    setSession(s);
    if (s?.userId) {
      setProfile(getProfile(s.userId));
    } else {
      setProfile(null);
    }
  };

  useEffect(() => {
    syncFromStorage();
    setLoading(false);
  }, []);

  const refreshProfile = async () => {
    const s = getSession();
    setSession(s);
    if (s?.userId) {
      setProfile(getProfile(s.userId));
    }
  };

  const signOut = async () => {
    signOutLocal();
    setSession(null);
    setProfile(null);
  };

  return (
    <AuthContext.Provider
      value={{
        session,
        userId: session?.userId ?? null,
        profile,
        loading,
        refreshSession: syncFromStorage,
        refreshProfile,
        signOut,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth() {
  return useContext(AuthContext);
}
