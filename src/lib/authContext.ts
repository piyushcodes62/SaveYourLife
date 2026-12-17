import { createContext, useContext } from 'react';
import type { AppSession } from './storage';
import type { Profile } from './types';

export interface AuthContextValue {
  session: AppSession | null;
  userId: string | null;
  profile: Profile | null;
  loading: boolean;
  authConfigured: boolean;
  refreshSession: () => Promise<void>;
  refreshProfile: () => Promise<void>;
  enterDemoMode: () => void;
  signOut: () => Promise<void>;
}

export const AuthContext = createContext<AuthContextValue>({
  session: null,
  userId: null,
  profile: null,
  loading: true,
  authConfigured: false,
  refreshSession: async () => {},
  refreshProfile: async () => {},
  enterDemoMode: () => {},
  signOut: async () => {},
});

export function useAuth(): AuthContextValue {
  return useContext(AuthContext);
}
