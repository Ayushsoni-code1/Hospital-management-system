import { createContext, useContext } from 'react';
import type { AuthUser, Role } from '../../types/auth';
import type { PublicClinicSettings } from '../../types/settings';

export interface AuthContextValue {
  user: AuthUser | null;
  isLoading: boolean;
  publicSettings: PublicClinicSettings | null;
  login: (input: { email: string; password: string }) => Promise<AuthUser>;
  logout: () => Promise<void>;
  hasAnyRole: (roles: readonly Role[]) => boolean;
}

export const AuthContext = createContext<AuthContextValue | null>(null);

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) {
    throw new Error('useAuth must be used inside AuthProvider');
  }
  return ctx;
}

export function getDefaultRouteForRoles(roles: readonly Role[]): string {
  if (roles.includes('admin')) return '/admin/settings';
  if (roles.includes('doctor')) return '/doctor';
  return '/reception';
}
