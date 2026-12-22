import { createContext, useContext } from 'react';
import type { AppSession } from './storage';
import type { EntitlementsState, Profile } from './types';

export const DEFAULT_FREE_ENTITLEMENTS: EntitlementsState = {
  plan: 'free',
  status: 'active',
  billingCycle: null,
  currentPeriodEnd: null,
  cancelAtPeriodEnd: false,
  limits: {
    aiCoachDailyLimit: 5,
    historyDaysLimit: 14,
    savedFoodsLimit: 0,
    weeklyMonthlyReports: false,
    mealPlanner: false,
    advancedAnalytics: false,
    reportExport: false,
  },
};

export interface AuthContextValue {
  session: AppSession | null;
  userId: string | null;
  profile: Profile | null;
  entitlements: EntitlementsState;
  loading: boolean;
  authConfigured: boolean;
  emailVerificationRequired: boolean;
  autoConfirmSignup: boolean;
  passwordResetAvailable: boolean;
  emailDeliveryLimited: boolean;
  refreshSession: () => Promise<void>;
  refreshProfile: () => Promise<void>;
  refreshEntitlements: () => Promise<void>;
  signOut: () => Promise<void>;
}

export const AuthContext = createContext<AuthContextValue>({
  session: null,
  userId: null,
  profile: null,
  entitlements: DEFAULT_FREE_ENTITLEMENTS,
  loading: true,
  authConfigured: false,
  emailVerificationRequired: true,
  autoConfirmSignup: false,
  passwordResetAvailable: true,
  emailDeliveryLimited: false,
  refreshSession: async () => {},
  refreshProfile: async () => {},
  refreshEntitlements: async () => {},
  signOut: async () => {},
});

export function useAuth(): AuthContextValue {
  return useContext(AuthContext);
}
