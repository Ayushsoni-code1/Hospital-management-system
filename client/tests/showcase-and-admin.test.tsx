import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AppRoutes } from '../src/App';
import { AuthContext, type AuthContextValue } from '../src/features/auth/authContextStore';
import type { AuthUser, Role } from '../src/types/auth';
import type { PublicShowcaseCase, StaffShowcaseCase } from '../src/types/showcase';

function makeUser(roles: Role[], id = 'user-1', name = 'Ananya Admin'): AuthUser {
  return {
    id,
    name,
    email: `${roles[0]}@clinic.local`,
    mobile: '+919800000001',
    roles,
    doctorProfile: roles.includes('doctor')
      ? {
          speciality: 'Dermatology',
          registrationNo: 'KMC-44219',
          allowSignatureOnBills: false,
          hasSignature: false,
          signatureUrl: null,
        }
      : null,
    isActive: true,
    lastLoginAt: null,
  };
}

function renderRoute(user: AuthUser | null, initialEntry: string, showcasePublic = false) {
  const qc = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });

  const value: AuthContextValue = {
    user,
    isLoading: false,
    publicSettings: {
      name: 'Arogya Specialist Clinic',
      logoUrl: null,
      showcasePublic,
    },
    login: vi.fn(),
    logout: vi.fn().mockResolvedValue(undefined),
    hasAnyRole: (allowed) => (user ? allowed.some((r) => user.roles.includes(r)) : false),
  };

  return render(
    <QueryClientProvider client={qc}>
      <MemoryRouter initialEntries={[initialEntry]}>
        <AuthContext.Provider value={value}>
          <AppRoutes />
        </AuthContext.Provider>
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

function jsonResponse(body: unknown, status = 200) {
  return Promise.resolve(
    new Response(JSON.stringify(body), {
      status,
      headers: { 'Content-Type': 'application/json' },
    }),
  );
}

const BASE_SETTINGS = {
  settings: {
    id: 's1',
    name: 'Arogya Specialist Clinic',
    address: '14 MG Road, Bengaluru',
    phone: '+918041234567',
    registrationNo: 'KA-BLR-OPD-2026-001',
    gstin: '',
    invoicePrefix: 'INV',
    receiptPrefix: 'REC',
    singleConsultationPerDoctor: true,
    showcasePublic: false,
    logoUrl: null,
    stampUrl: null,
    updatedAt: '2026-12-09T00:00:00.000Z',
  },
};

describe('Phase 8 Client: Showcase, Kiosk Display, Public Gate, Reports & Admin Tools (D3, X1)', () => {
  beforeEach(() => {
    window.localStorage.clear();
    document.cookie = 'clinic_csrf_token=test-csrf.sig';
    vi.restoreAllMocks();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('supports showcase editor, consent gate, admin approval, instant consent withdrawal, and tag-filtered consultation view', async () => {
    let currentCase: StaffShowcaseCase = {
      id: 'sc-1',
      doctorId: 'doc-1',
      title: 'Acne Scar Remodelling',
      tags: ['Dermatology', 'Laser'],
      story: {
        problem: 'Grade 3 rolling scars on cheeks.',
        treatment: '3 fractional laser sessions spaced 4 weeks apart.',
        outcome: 'Significant texture smoothing with zero downtime issues.',
      },
      durationText: '12 weeks',
      ageBand: '25-34',
      gender: 'female',
      doctorName: 'Dr. Rohan Kulkarni',
      doctorSpeciality: 'Dermatology',
      identifiersRemoved: true,
      images: [
        {
          id: 'img-1',
          url: '/api/files/signed/before-tok',
          caption: 'Baseline',
          alt: 'Cheek texture before laser treatment',
          kind: 'before',
        },
      ],
      consent: {
        obtained: true,
        date: '2026-12-08T00:00:00.000Z',
        recordedBy: 'Dr. Rohan Kulkarni',
        fileUrl: null,
        withdrawnAt: null,
        withdrawalReason: '',
      },
      status: 'Pending approval',
      submittedAt: '2026-12-08T10:00:00.000Z',
      approvedBy: null,
      approvedAt: null,
      publishedAt: null,
      unpublishedAt: null,
      createdAt: '2026-12-08T09:00:00.000Z',
      updatedAt: '2026-12-08T10:00:00.000Z',
    };

    const fetchMock = vi.spyOn(globalThis, 'fetch').mockImplementation((input, init) => {
      const url =
        typeof input === 'string' ? input : input instanceof Request ? input.url : input.toString();
      const method = (init?.method ?? 'GET').toUpperCase();

      if (url === '/api/settings') return jsonResponse(BASE_SETTINGS);
      if (url.startsWith('/api/showcase/drafts')) {
        return jsonResponse({ cases: [currentCase] });
      }
      if (url === '/api/showcase/sc-1/approve' && method === 'POST') {
        currentCase = {
          ...currentCase,
          status: 'Published',
          approvedAt: '2026-12-09T09:00:00.000Z',
          publishedAt: '2026-12-09T09:00:00.000Z',
        };
        return jsonResponse({ caseItem: currentCase });
      }
      if (url === '/api/showcase/sc-1/withdraw-consent' && method === 'POST') {
        currentCase = {
          ...currentCase,
          status: 'Unpublished',
          consent: {
            ...currentCase.consent,
            obtained: false,
            withdrawnAt: '2026-12-09T10:00:00.000Z',
            withdrawalReason: 'Patient requested removal',
          },
        };
        return jsonResponse({ caseItem: currentCase });
      }
      if (url.startsWith('/api/showcase')) {
        const tagParam = new URL(url, 'http://localhost').searchParams.get('tag');
        const publishedList: PublicShowcaseCase[] =
          currentCase.status === 'Published' && currentCase.consent.obtained ? [currentCase] : [];
        const filtered = tagParam
          ? publishedList.filter((c) => c.tags.includes(tagParam))
          : publishedList;
        return jsonResponse({
          cases: filtered,
          availableTags: publishedList.flatMap((c) => c.tags),
        });
      }
      return jsonResponse({});
    });

    const admin = makeUser(['admin'], 'adm-1', 'Ananya Deshmukh');
    renderRoute(admin, '/showcase');

    expect(await screen.findByText('Acne Scar Remodelling')).toBeInTheDocument();
    const caseCard = screen.getByText('Acne Scar Remodelling').closest('li')!;
    expect(within(caseCard).getByText('Pending approval')).toBeInTheDocument();

    // Admin approves & publishes
    fireEvent.click(screen.getByRole('button', { name: 'Approve & Publish' }));
    await waitFor(() => {
      expect(within(caseCard).getByText('Published')).toBeInTheDocument();
    });

    // Switch to In-Consultation View and filter by tag
    fireEvent.click(screen.getByRole('button', { name: 'In-Consultation View' }));
    expect(
      await screen.findByText('Significant texture smoothing with zero downtime issues.'),
    ).toBeInTheDocument();
    expect(screen.getByAltText('Cheek texture before laser treatment')).toBeInTheDocument();

    // Switch back and Withdraw Consent with confirmation dialog
    fireEvent.click(screen.getByRole('button', { name: 'Drafts & Case Editor' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Withdraw Consent' }));
    const dialog = screen.getByRole('dialog');
    fireEvent.change(within(dialog).getByLabelText('Reason (optional)'), {
      target: { value: 'Patient requested removal' },
    });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Confirm & Unpublish Now' }));

    await waitFor(() => {
      const updatedCard = screen.getByText('Acne Scar Remodelling').closest('li')!;
      expect(within(updatedCard).getByText('Unpublished')).toBeInTheDocument();
      expect(within(updatedCard).getByText('No active consent')).toBeInTheDocument();
    });

    expect(fetchMock).toHaveBeenCalledWith(
      '/api/showcase/sc-1/withdraw-consent',
      expect.objectContaining({ method: 'POST' }),
    );
  });

  it('auto-rotates waiting-room /showcase/display every 8 seconds and pauses on tap', async () => {
    const cases: PublicShowcaseCase[] = [
      {
        id: 'pub-1',
        title: 'First Dental Restoration',
        tags: ['Dental'],
        story: {
          problem: 'Chipped incisor',
          treatment: 'Composite bonding',
          outcome: 'Natural shade match',
        },
        durationText: '1 visit',
        ageBand: '20-30',
        gender: 'male',
        doctorName: 'Dr. Rohan Kulkarni',
        doctorSpeciality: 'Dentistry',
        images: [],
        publishedAt: '2026-12-09T08:00:00.000Z',
      },
      {
        id: 'pub-2',
        title: 'Second Skin Renewal',
        tags: ['Dermatology'],
        story: { problem: 'Sun spots', treatment: 'Topical peel', outcome: 'Even skin tone' },
        durationText: '4 weeks',
        ageBand: '30-40',
        gender: 'female',
        doctorName: 'Dr. Rohan Kulkarni',
        doctorSpeciality: 'Dermatology',
        images: [],
        publishedAt: '2026-12-09T08:30:00.000Z',
      },
    ];

    vi.spyOn(globalThis, 'fetch').mockImplementation((input) => {
      const url =
        typeof input === 'string' ? input : input instanceof Request ? input.url : input.toString();
      if (url.startsWith('/api/showcase/kiosk')) {
        return jsonResponse({
          cases,
          clinic: { name: 'Arogya Specialist Clinic', logoUrl: null },
          kioskLabel: 'Lobby Screen',
        });
      }
      return jsonResponse({});
    });

    vi.useFakeTimers({ shouldAdvanceTime: true });
    renderRoute(null, '/showcase/display?token=valid-kiosk-tok');

    expect(await screen.findByText('First Dental Restoration')).toBeInTheDocument();

    // Advance 8 seconds -> rotates to second case
    await act(async () => {
      vi.advanceTimersByTime(8000);
    });
    expect(screen.getByText('Second Skin Renewal')).toBeInTheDocument();

    // Tap slideshow surface -> pauses rotation
    fireEvent.click(screen.getByTestId('kiosk-slideshow-surface'));
    expect(screen.getByTestId('kiosk-playback-status')).toHaveTextContent(
      'Paused — tap anywhere to resume',
    );

    await act(async () => {
      vi.advanceTimersByTime(16000);
    });
    // Still on second case while paused
    expect(screen.getByText('Second Skin Renewal')).toBeInTheDocument();

    vi.useRealTimers();
  });

  it('gates public /showcase by ClinicSettings.showcasePublic', async () => {
    vi.spyOn(globalThis, 'fetch').mockImplementation((input) => {
      const url =
        typeof input === 'string' ? input : input instanceof Request ? input.url : input.toString();
      if (url.startsWith('/api/showcase/public')) {
        return jsonResponse({
          cases: [
            {
              id: 'pub-9',
              title: 'Public Knee Rehab',
              tags: ['Ortho'],
              story: { problem: 'Stiffness', treatment: 'Physio', outcome: 'Full ROM' },
              durationText: '6 weeks',
              ageBand: '40-50',
              gender: 'male',
              doctorName: 'Dr. Rohan',
              doctorSpeciality: 'Ortho',
              images: [],
              publishedAt: null,
            },
          ],
          availableTags: ['Ortho'],
          clinic: { name: 'Arogya Specialist Clinic', logoUrl: null },
        });
      }
      return jsonResponse({});
    });

    const offView = renderRoute(null, '/showcase', false);
    expect(
      await screen.findByText(
        'The public case showcase is currently turned off in Clinic Settings.',
      ),
    ).toBeInTheDocument();
    offView.unmount();

    renderRoute(null, '/showcase', true);
    expect(await screen.findByRole('heading', { name: 'Public Knee Rehab' })).toBeInTheDocument();
  });

  it('renders admin kiosk tokens on /admin/settings and reports on /admin/reports', async () => {
    let tokens = [
      {
        id: 'kt-1',
        label: 'Waiting Room TV',
        createdBy: { id: 'adm-1', name: 'Ananya Deshmukh' },
        createdAt: '2026-12-09T08:00:00.000Z',
        revokedAt: null,
        isActive: true,
      },
    ];

    vi.spyOn(globalThis, 'fetch').mockImplementation((input, init) => {
      const url =
        typeof input === 'string' ? input : input instanceof Request ? input.url : input.toString();
      const method = (init?.method ?? 'GET').toUpperCase();

      if (url === '/api/settings') return jsonResponse(BASE_SETTINGS);
      if (url === '/api/settings/kiosk-tokens' && method === 'GET') {
        return jsonResponse({ kioskTokens: tokens });
      }
      if (url === '/api/settings/kiosk-tokens' && method === 'POST') {
        const created = {
          id: 'kt-2',
          label: 'Upper Floor Screen',
          createdBy: { id: 'adm-1', name: 'Ananya Deshmukh' },
          createdAt: '2026-12-09T09:00:00.000Z',
          revokedAt: null,
          isActive: true,
        };
        tokens = [created, ...tokens];
        return jsonResponse(
          {
            token: 'new-raw-token-xyz',
            kioskToken: created,
            displayPath: '/showcase/display?token=new-raw-token-xyz',
          },
          201,
        );
      }
      if (url.startsWith('/api/reports/daily-collection')) {
        return jsonResponse({
          fromIST: '2026-12-03',
          toIST: '2026-12-09',
          summary: {
            totalPaise: 1250000,
            paymentCount: 4,
            reversalCount: 0,
            byMode: { cash: 450000, upi: 800000, card: 0, bank_transfer: 0, cheque: 0 },
          },
          days: [
            {
              dateIST: '2026-12-09',
              totalPaise: 1250000,
              paymentCount: 4,
              reversalCount: 0,
              byMode: { cash: 450000, upi: 800000, card: 0, bank_transfer: 0, cheque: 0 },
            },
          ],
        });
      }
      if (url === '/api/reports/dues') {
        return jsonResponse({
          dateIST: '2026-12-09',
          totalOutstandingPaise: 600000,
          unpaidInvoiceCount: 2,
          overdueInstallmentCount: 1,
          overdueTotalPaise: 200000,
          patientsWithDues: [
            {
              patientId: 'pat-1',
              uhid: 'CL-2026-000010',
              name: 'Meena Rao',
              mobile: '+919845011223',
              invoiceCount: 1,
              totalBilledPaise: 1200000,
              totalPaidPaise: 600000,
              balancePaise: 600000,
              oldestInvoiceDateIST: '2026-12-01',
            },
          ],
          overdueInstallments: [
            {
              installmentPlanId: 'plan-1',
              scheduleItemId: 'sch-1',
              sequence: 2,
              dueDateIST: '2026-12-05',
              daysOverdue: 4,
              amountPaise: 200000,
              paidPaise: 0,
              remainingPaise: 200000,
              invoiceId: 'inv-1',
              invoiceRef: 'INV/2026-27/0002',
              patientId: 'pat-1',
              patientName: 'Meena Rao',
              patientUhid: 'CL-2026-000010',
              patientMobile: '+919845011223',
            },
          ],
        });
      }
      if (url.startsWith('/api/reports/patient-counts')) {
        return jsonResponse({
          fromIST: '2026-12-03',
          toIST: '2026-12-09',
          totalPatients: 30,
          newRegistrationsInRange: 6,
          totalVisitsInRange: 18,
          byStatus: { Completed: 12, Waiting: 4, Expected: 2 },
          byType: { new: 6, 'follow-up': 12 },
          byDoctor: [
            {
              doctorId: 'doc-1',
              doctorName: 'Dr. Rohan Kulkarni',
              totalVisits: 18,
              completedVisits: 12,
            },
          ],
          days: [],
        });
      }
      return jsonResponse({});
    });

    const admin = makeUser(['admin'], 'adm-1', 'Ananya Deshmukh');

    // Admin Settings kiosk tokens
    const settingsView = renderRoute(admin, '/admin/settings');
    expect(await screen.findByText('Waiting Room TV')).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText('Kiosk screen label'), {
      target: { value: 'Upper Floor Screen' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Generate Kiosk Link' }));
    expect(await screen.findByText(/new-raw-token-xyz/)).toBeInTheDocument();
    settingsView.unmount();

    // Admin Reports
    renderRoute(admin, '/admin/reports');
    expect((await screen.findAllByText('₹12,500')).length).toBeGreaterThanOrEqual(1);
    expect((await screen.findAllByText(/Meena Rao/)).length).toBeGreaterThanOrEqual(1);
    expect(await screen.findByText('30')).toBeInTheDocument();
  });
});
