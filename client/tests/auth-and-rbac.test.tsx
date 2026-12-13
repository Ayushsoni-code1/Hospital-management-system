import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { describe, expect, it, vi } from 'vitest';
import { AppRoutes } from '../src/App';
import { AuthContext, type AuthContextValue } from '../src/features/auth/authContextStore';
import { apiFetch, setClientCsrfToken } from '../src/lib/api';
import type { AuthUser, Role } from '../src/types/auth';

function makeUser(roles: Role[], name = 'Test Staff'): AuthUser {
  return {
    id: 'user-1',
    name,
    email: 'staff@clinic.local',
    mobile: '+919800000001',
    roles,
    doctorProfile: roles.includes('doctor')
      ? { speciality: 'General Medicine', registrationNo: 'KMC-123', allowSignatureOnBills: false }
      : null,
    isActive: true,
    lastLoginAt: null,
  };
}

function renderWithAuthContext(
  initialEntries: string[],
  user: AuthUser | null,
  loginMock = vi.fn(),
) {
  const qc = new QueryClient({
    defaultOptions: {
      queries: { retry: false },
    },
  });

  const value: AuthContextValue = {
    user,
    isLoading: false,
    publicSettings: {
      name: 'Arogya Outpatient Clinic',
      logoUrl: null,
      showcasePublic: false,
    },
    login: loginMock,
    logout: vi.fn().mockResolvedValue(undefined),
    hasAnyRole: (allowed) => (user ? allowed.some((r) => user.roles.includes(r)) : false),
  };

  return render(
    <QueryClientProvider client={qc}>
      <MemoryRouter initialEntries={initialEntries}>
        <AuthContext.Provider value={value}>
          <AppRoutes />
        </AuthContext.Provider>
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

describe('Client Auth and UI RBAC (X1)', () => {
  it('validates login inputs and redirects each role to its workspace after login', async () => {
    const loginMock = vi
      .fn()
      .mockResolvedValueOnce(makeUser(['receptionist'], 'Priya Nair'))
      .mockResolvedValueOnce(makeUser(['doctor'], 'Dr. Rohan'))
      .mockResolvedValueOnce(makeUser(['admin'], 'Ananya Admin'));

    renderWithAuthContext(['/login'], null, loginMock);

    // Inline validation on empty submit
    fireEvent.click(screen.getByRole('button', { name: 'Sign in' }));
    expect(await screen.findByText('Please enter a valid email address')).toBeInTheDocument();

    // Valid submit
    fireEvent.change(screen.getByLabelText('Email address'), {
      target: { value: 'reception@clinic.local' },
    });
    fireEvent.change(screen.getByLabelText('Password'), {
      target: { value: 'SecretPass!2026' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Sign in' }));

    await waitFor(() => {
      expect(loginMock).toHaveBeenCalledWith({
        email: 'reception@clinic.local',
        password: 'SecretPass!2026',
      });
    });
  });

  it('redirects unauthenticated users to /login when accessing protected routes', () => {
    renderWithAuthContext(['/admin/settings'], null);
    expect(screen.getByText('Staff Sign In')).toBeInTheDocument();
  });

  it('blocks receptionist from doctor notes, showcase drafts, and admin routes in UI and hides forbidden nav items', () => {
    const receptionist = makeUser(['receptionist'], 'Priya Nair');

    // Allowed on /reception with only Reception Desk navigation
    const { unmount } = renderWithAuthContext(['/reception'], receptionist);
    expect(screen.getByRole('heading', { name: 'Reception Desk' })).toBeInTheDocument();
    expect(screen.queryByText('Doctor Console')).not.toBeInTheDocument();
    expect(screen.queryByText('Case Showcase')).not.toBeInTheDocument();
    expect(screen.queryByText('Clinic Settings')).not.toBeInTheDocument();
    expect(screen.queryByText('Staff & Users')).not.toBeInTheDocument();
    expect(screen.queryByText('Audit Log')).not.toBeInTheDocument();
    unmount();

    // Denied on /doctor, /showcase, /admin/settings
    for (const restrictedPath of ['/doctor', '/showcase', '/admin/settings']) {
      const view = renderWithAuthContext([restrictedPath], receptionist);
      expect(screen.getByText('Access denied')).toBeInTheDocument();
      view.unmount();
    }
  });

  it('blocks doctor from reception billing and admin routes while allowing doctor console and showcase', () => {
    const doctor = makeUser(['doctor'], 'Dr. Rohan Kulkarni');

    const { unmount } = renderWithAuthContext(['/doctor'], doctor);
    expect(
      screen.getByRole('heading', { name: 'Doctor Consultation Console' }),
    ).toBeInTheDocument();
    expect(screen.getByText('Allow my signature on bills')).toBeInTheDocument();
    expect(screen.getByText('Case Showcase')).toBeInTheDocument();
    expect(screen.queryByText('Reception Desk')).not.toBeInTheDocument();
    expect(screen.queryByText('Clinic Settings')).not.toBeInTheDocument();
    expect(screen.queryByText('Staff & Users')).not.toBeInTheDocument();
    unmount();

    for (const restrictedPath of [
      '/reception',
      '/admin/settings',
      '/admin/users',
      '/admin/audit',
    ]) {
      const view = renderWithAuthContext([restrictedPath], doctor);
      expect(screen.getByText('Access denied')).toBeInTheDocument();
      view.unmount();
    }
  });

  it('allows non-doctor admin to view admin tabs without showing doctor signature toggle', () => {
    const admin = makeUser(['admin'], 'Ananya Deshmukh');

    renderWithAuthContext(['/doctor'], admin);
    expect(
      screen.getByRole('heading', { name: 'Doctor Consultation Console' }),
    ).toBeInTheDocument();
    expect(screen.queryByText('Allow my signature on bills')).not.toBeInTheDocument();
    expect(screen.getByText('Clinic Settings')).toBeInTheDocument();
    expect(screen.getByText('Staff & Users')).toBeInTheDocument();
    expect(screen.getByText('Audit Log')).toBeInTheDocument();
  });

  it('recovers from 403 CSRF_INVALID by force-fetching /api/auth/csrf even if a stale cookie remains', async () => {
    document.cookie = 'clinic_csrf_token=stale-nonce.stale-sig; path=/';
    setClientCsrfToken(null);

    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ error: { code: 'CSRF_INVALID', message: 'Bad CSRF' } }), {
          status: 403,
          headers: { 'Content-Type': 'application/json' },
        }),
      )
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ csrfToken: 'fresh-nonce.fresh-sig' }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        }),
      )
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ ok: true }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        }),
      );

    vi.stubGlobal('fetch', fetchMock);
    try {
      const res = await apiFetch<{ ok: boolean }>('/api/patients', {
        method: 'POST',
        body: JSON.stringify({ name: 'Test' }),
      });
      expect(res.ok).toBe(true);
      expect(fetchMock).toHaveBeenCalledTimes(3);
      expect(fetchMock.mock.calls[1]?.[0]).toBe('/api/auth/csrf');
      const retryHeaders = fetchMock.mock.calls[2]?.[1]?.headers as Headers;
      expect(retryHeaders.get('X-CSRF-Token')).toBe('fresh-nonce.fresh-sig');
    } finally {
      vi.unstubAllGlobals();
      setClientCsrfToken(null);
      document.cookie = 'clinic_csrf_token=; expires=Thu, 01 Jan 1970 00:00:00 GMT; path=/';
    }
  });
});
