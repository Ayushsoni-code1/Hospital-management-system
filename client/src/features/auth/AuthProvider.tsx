import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useCallback, useEffect, useMemo, useRef, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { toast } from 'sonner';
import { apiFetch, ensureCsrfToken, setClientCsrfToken } from '../../lib/api';
import type { AuthUser, Role } from '../../types/auth';
import type { PublicClinicSettings } from '../../types/settings';
import { AuthContext } from './authContextStore';

const IDLE_TIMEOUT_MS = 30 * 60 * 1000;

export function AuthProvider({ children }: { children: ReactNode }) {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const idleTimerRef = useRef<number | null>(null);

  useEffect(() => {
    void ensureCsrfToken().catch(() => undefined);
  }, []);

  const meQuery = useQuery({
    queryKey: ['auth', 'me'],
    queryFn: async () => {
      try {
        const res = await apiFetch<{ user: AuthUser }>('/api/auth/me');
        return res.user;
      } catch {
        return null;
      }
    },
    staleTime: 60_000,
  });

  const publicSettingsQuery = useQuery({
    queryKey: ['settings', 'public'],
    queryFn: () => apiFetch<PublicClinicSettings>('/api/settings/public'),
    staleTime: 5 * 60_000,
  });

  const user = meQuery.data ?? null;

  const login = useCallback(
    async (input: { email: string; password: string }): Promise<AuthUser> => {
      const res = await apiFetch<{ user: AuthUser; csrfToken: string }>('/api/auth/login', {
        method: 'POST',
        body: JSON.stringify(input),
      });
      setClientCsrfToken(res.csrfToken);
      qc.setQueryData(['auth', 'me'], res.user);
      return res.user;
    },
    [qc],
  );

  const clearSensitiveLocalDrafts = () => {
    try {
      window.localStorage.removeItem('clinic_patient_reg_draft_v1');
    } catch {
      // Ignore storage errors
    }
  };

  const logout = useCallback(async () => {
    clearSensitiveLocalDrafts();
    try {
      const res = await apiFetch<{ ok: boolean; csrfToken?: string }>('/api/auth/logout', {
        method: 'POST',
      });
      setClientCsrfToken(res.csrfToken ?? null);
    } finally {
      qc.setQueryData(['auth', 'me'], null);
      qc.removeQueries({ predicate: (query) => query.queryKey[0] !== 'settings' });
    }
  }, [qc]);

  useEffect(() => {
    if (!user) {
      if (idleTimerRef.current !== null) {
        window.clearTimeout(idleTimerRef.current);
        idleTimerRef.current = null;
      }
      return;
    }

    const resetIdleTimer = () => {
      if (idleTimerRef.current !== null) {
        window.clearTimeout(idleTimerRef.current);
      }
      idleTimerRef.current = window.setTimeout(() => {
        void logout().then(() => {
          toast.info(t('app.idleLogout'));
        });
      }, IDLE_TIMEOUT_MS);
    };

    resetIdleTimer();
    const events: Array<keyof WindowEventMap> = ['mousemove', 'keydown', 'click', 'scroll'];
    for (const eventName of events) {
      window.addEventListener(eventName, resetIdleTimer, { passive: true });
    }

    return () => {
      if (idleTimerRef.current !== null) {
        window.clearTimeout(idleTimerRef.current);
        idleTimerRef.current = null;
      }
      for (const eventName of events) {
        window.removeEventListener(eventName, resetIdleTimer);
      }
    };
  }, [user, logout, t]);

  const hasAnyRole = useCallback(
    (allowedRoles: readonly Role[]) => {
      if (!user) return false;
      return allowedRoles.some((role) => user.roles.includes(role));
    },
    [user],
  );

  const value = useMemo(
    () => ({
      user,
      isLoading: meQuery.isLoading,
      publicSettings: publicSettingsQuery.data ?? null,
      login,
      logout,
      hasAnyRole,
    }),
    [user, meQuery.isLoading, publicSettingsQuery.data, login, logout, hasAnyRole],
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}
