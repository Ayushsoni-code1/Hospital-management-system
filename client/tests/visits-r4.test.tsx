import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { AppRoutes } from '../src/App';
import { AuthContext, type AuthContextValue } from '../src/features/auth/authContextStore';
import type { AuthUser, Role } from '../src/types/auth';
import type { VisitRecord } from '../src/types/visit';

type SocketHandler = (...args: unknown[]) => void;

const socketListeners = new Map<string, Set<SocketHandler>>();
const mockSocket = {
  connected: false,
  connect: vi.fn(),
  on: vi.fn((event: string, cb: SocketHandler) => {
    if (!socketListeners.has(event)) socketListeners.set(event, new Set());
    socketListeners.get(event)!.add(cb);
    return mockSocket;
  }),
  emit: vi.fn(),
  removeAllListeners: vi.fn(() => {
    socketListeners.clear();
  }),
  disconnect: vi.fn(),
};

function emitServerSocketEvent(event: string, ...args: unknown[]) {
  const handlers = socketListeners.get(event);
  if (!handlers) return;
  for (const h of handlers) {
    h(...args);
  }
}

vi.mock('socket.io-client', () => ({
  io: vi.fn(() => mockSocket),
}));

function makeUser(roles: Role[], id = 'user-rec-1', name = 'Priya Nair'): AuthUser {
  return {
    id,
    name,
    email: 'staff@clinic.local',
    mobile: '+919800000003',
    roles,
    doctorProfile: roles.includes('doctor')
      ? {
          speciality: 'General Medicine',
          registrationNo: 'KMC-44219',
          allowSignatureOnBills: false,
        }
      : null,
    isActive: true,
    lastLoginAt: null,
  };
}

function renderRoute(initialEntry: string, user: AuthUser) {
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
    login: vi.fn(),
    logout: vi.fn().mockResolvedValue(undefined),
    hasAnyRole: (allowed) => allowed.some((r) => user.roles.includes(r)),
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

const SETTINGS_PAYLOAD = {
  settings: {
    id: 's1',
    name: 'Arogya Outpatient Clinic',
    address: 'Bengaluru',
    phone: '+918041234567',
    registrationNo: 'REG-1',
    gstin: '',
    invoicePrefix: 'INV',
    receiptPrefix: 'REC',
    singleConsultationPerDoctor: true,
    showcasePublic: false,
    logoUrl: null,
    stampUrl: null,
    updatedAt: new Date().toISOString(),
  },
};

const DOCTORS_PAYLOAD = {
  doctors: [
    {
      id: 'doc-1',
      name: 'Dr. Rohan Kulkarni',
      roles: ['doctor'],
      doctorProfile: {
        speciality: 'General Medicine',
        registrationNo: 'KMC-44219',
        allowSignatureOnBills: false,
      },
    },
  ],
};

describe('Phase 4 Client: Visits, Live Queue, Optimistic Rollback & Socket.IO Sync (R4)', () => {
  beforeEach(() => {
    window.localStorage.clear();
    document.cookie = 'clinic_csrf_token=test-csrf.sig';
    socketListeners.clear();
    mockSocket.connected = false;
    mockSocket.connect.mockClear();
    mockSocket.emit.mockClear();
    mockSocket.on.mockClear();
    mockSocket.disconnect.mockClear();
    vi.restoreAllMocks();
  });

  it('wires Save & Check In and returning-patient Check In to POST /api/visits', async () => {
    const visitRequests: Array<Record<string, unknown>> = [];
    const createdPatient = {
      id: 'pat-1',
      uhid: 'CL-2026-000101',
      name: 'Neha Verma',
      gender: 'female',
      dob: null,
      ageYears: 29,
      displayAgeYears: 29,
      mobile: '+919877771111',
      altMobile: '',
      email: '',
      address: { line: '', city: '', pin: '' },
      bloodGroup: '',
      emergencyContact: { name: '', relation: '', mobile: '' },
      referredBy: '',
      idProof: null,
      photoUrl: null,
      allergies: [],
      chronicConditions: [],
      otherMedications: [],
      otherTreatments: [],
      consent: {
        given: true,
        givenAt: '2026-12-07T09:00:00.000Z',
        recordedBy: 'Priya Nair',
      },
      initialChiefComplaint: 'Fever',
      createdAt: '2026-12-07T09:00:00.000Z',
      updatedAt: '2026-12-07T09:00:00.000Z',
    };

    const queueVisits: VisitRecord[] = [];

    vi.spyOn(globalThis, 'fetch').mockImplementation((input, init) => {
      const url =
        typeof input === 'string' ? input : input instanceof Request ? input.url : input.toString();
      const method = init?.method ?? 'GET';

      if (url.startsWith('/api/settings')) return jsonResponse(SETTINGS_PAYLOAD);
      if (url === '/api/users/doctors') return jsonResponse(DOCTORS_PAYLOAD);
      if (url.startsWith('/api/patients?')) {
        return jsonResponse({ items: [], total: 0, page: 1, limit: 20 });
      }
      if (url === '/api/patients/check-duplicates') {
        return jsonResponse({ matches: [] });
      }
      if (url === '/api/patients' && method === 'POST') {
        return jsonResponse({ patient: createdPatient }, 201);
      }
      if (url === '/api/patients/pat-1') {
        return jsonResponse({
          patient: createdPatient,
          summary: {
            statusBadge: 'RETURNING',
            firstVisitDate: '2026-10-01T10:00:00.000Z',
            lastVisitDate: '2026-11-10T10:00:00.000Z',
            visitCount: 1,
            lastDoctor: {
              id: 'doc-1',
              name: 'Dr. Rohan Kulkarni',
              speciality: 'General Medicine',
            },
            activeTreatmentPlans: [],
            outstandingBalancePaise: 0,
            historyTimeline: [],
          },
          attachments: [],
        });
      }
      if (url.startsWith('/api/visits') && method === 'GET') {
        return jsonResponse({ date: '2026-12-07', visits: queueVisits, flaggedVisits: [] });
      }
      if (url === '/api/visits' && method === 'POST') {
        const payload = JSON.parse(String(init?.body)) as Record<string, unknown>;
        visitRequests.push(payload);
        const token = queueVisits.length + 1;
        const created: VisitRecord = {
          id: `visit-${token}`,
          patientId: 'pat-1',
          doctorId: 'doc-1',
          date: '2026-12-07',
          token,
          type: (payload.type as 'new' | 'follow-up') ?? 'new',
          chiefComplaint: String(payload.chiefComplaint ?? ''),
          status: 'Waiting',
          holdReason: '',
          statusHistory: [
            {
              from: null,
              to: 'Waiting',
              by: 'user-rec-1',
              byName: 'Priya Nair',
              at: '2026-12-07T09:05:00.000Z',
              reason: '',
            },
          ],
          checkInAt: '2026-12-07T09:05:00.000Z',
          startedAt: null,
          endedAt: null,
          waitingAccumulatedMs: 0,
          waitingSince: '2026-12-07T09:05:00.000Z',
          needsReview: false,
          reviewReason: '',
          createdAt: '2026-12-07T09:05:00.000Z',
          updatedAt: '2026-12-07T09:05:00.000Z',
          patient: {
            id: 'pat-1',
            uhid: 'CL-2026-000101',
            name: 'Neha Verma',
            gender: 'female',
            displayAgeYears: 29,
            mobile: '+919877771111',
            allergies: [],
            statusBadge: 'NEW',
          },
          doctor: {
            id: 'doc-1',
            name: 'Dr. Rohan Kulkarni',
            speciality: 'General Medicine',
          },
          duesPendingPaise: 0,
        };
        queueVisits.push(created);
        return jsonResponse({ visit: created }, 201);
      }

      return jsonResponse({});
    });

    renderRoute('/reception', makeUser(['receptionist']));

    // Wait for doctors to load so Save & Check In enables
    const saveCheckInBtn = await screen.findByRole('button', { name: 'Save & Check In' });
    await waitFor(() => expect(saveCheckInBtn).toBeEnabled());

    fireEvent.change(screen.getByLabelText('Full name *'), { target: { value: 'Neha Verma' } });
    fireEvent.change(screen.getByLabelText('Mobile (+91XXXXXXXXXX) *'), {
      target: { value: '+919877771111' },
    });
    fireEvent.change(screen.getByLabelText('Or age (years)'), { target: { value: '29' } });
    fireEvent.change(screen.getByLabelText("Today's chief complaint"), {
      target: { value: 'Fever' },
    });
    fireEvent.click(screen.getByLabelText(/Patient consents to outpatient treatment/i));

    fireEvent.click(saveCheckInBtn);

    await waitFor(() => {
      expect(visitRequests).toHaveLength(1);
    });
    expect(visitRequests[0]).toMatchObject({
      patientId: 'pat-1',
      doctorId: 'doc-1',
      type: 'new',
      chiefComplaint: 'Fever',
      status: 'Waiting',
    });

    // Profile opens with Check In button active and preselected doctor
    const checkInBtn = await screen.findByRole('button', { name: 'Check In' });
    expect(screen.getByText('Preselected doctor: Dr. Rohan Kulkarni')).toBeInTheDocument();
    fireEvent.click(checkInBtn);

    await waitFor(() => {
      expect(visitRequests).toHaveLength(2);
    });
    expect(visitRequests[1]).toMatchObject({
      patientId: 'pat-1',
      doctorId: 'doc-1',
      type: 'follow-up',
      status: 'Waiting',
    });
  });

  it('supports Expect patient, one-click tags, On Hold quick picks, history, and optimistic rollback on 409', async () => {
    let failNextTransition = false;
    const baseVisit: VisitRecord = {
      id: 'v-100',
      patientId: 'pat-100',
      doctorId: 'doc-1',
      date: '2026-12-07',
      token: null,
      type: 'follow-up',
      chiefComplaint: 'Follow-up check',
      status: 'Expected',
      holdReason: '',
      statusHistory: [
        {
          from: null,
          to: 'Expected',
          by: 'user-rec-1',
          byName: 'Priya Nair',
          at: '2026-12-07T08:30:00.000Z',
          reason: '',
        },
      ],
      checkInAt: null,
      startedAt: null,
      endedAt: null,
      waitingAccumulatedMs: 0,
      waitingSince: null,
      needsReview: false,
      reviewReason: '',
      createdAt: '2026-12-07T08:30:00.000Z',
      updatedAt: '2026-12-07T08:30:00.000Z',
      patient: {
        id: 'pat-100',
        uhid: 'CL-2026-000200',
        name: 'Suresh Menon',
        gender: 'male',
        displayAgeYears: 52,
        mobile: '+919844445555',
        allergies: ['Sulfa'],
        statusBadge: 'RETURNING',
      },
      doctor: {
        id: 'doc-1',
        name: 'Dr. Rohan Kulkarni',
        speciality: 'General Medicine',
      },
      duesPendingPaise: 0,
    };

    let currentVisit: VisitRecord | null = null;

    vi.spyOn(globalThis, 'fetch').mockImplementation((input, init) => {
      const url =
        typeof input === 'string' ? input : input instanceof Request ? input.url : input.toString();
      const method = init?.method ?? 'GET';

      if (url.startsWith('/api/settings')) return jsonResponse(SETTINGS_PAYLOAD);
      if (url === '/api/users/doctors') return jsonResponse(DOCTORS_PAYLOAD);
      if (url.startsWith('/api/patients?')) {
        return jsonResponse({
          items: [
            {
              id: 'pat-100',
              uhid: 'CL-2026-000200',
              name: 'Suresh Menon',
              gender: 'male',
              dob: null,
              ageYears: 52,
              displayAgeYears: 52,
              mobile: '+919844445555',
              altMobile: '',
              email: '',
              address: { line: '', city: '', pin: '' },
              bloodGroup: '',
              emergencyContact: { name: '', relation: '', mobile: '' },
              referredBy: '',
              idProof: null,
              photoUrl: null,
              allergies: ['Sulfa'],
              chronicConditions: [],
              otherMedications: [],
              otherTreatments: [],
              consent: { given: true, givenAt: '2026-11-01T00:00:00.000Z', recordedBy: 'Priya' },
              initialChiefComplaint: '',
              createdAt: '2026-11-01T00:00:00.000Z',
              updatedAt: '2026-11-01T00:00:00.000Z',
              visitCount: 2,
              statusBadge: 'RETURNING',
              lastVisitDate: '2026-11-20T00:00:00.000Z',
              lastDoctorName: 'Dr. Rohan Kulkarni',
              outstandingBalancePaise: 0,
            },
          ],
          total: 1,
          page: 1,
          limit: 20,
        });
      }
      if (url.startsWith('/api/visits') && method === 'GET') {
        return jsonResponse({
          date: '2026-12-07',
          visits: currentVisit ? [currentVisit] : [],
          flaggedVisits: [],
        });
      }
      if (url === '/api/visits' && method === 'POST') {
        currentVisit = { ...baseVisit };
        return jsonResponse({ visit: currentVisit }, 201);
      }
      if (url === '/api/visits/v-100/status' && method === 'PATCH') {
        if (failNextTransition) {
          return jsonResponse(
            {
              error: {
                code: 'INVALID_STATUS_TRANSITION',
                message: 'Server rejected transition',
              },
            },
            409,
          );
        }
        const body = JSON.parse(String(init?.body)) as {
          status: VisitRecord['status'];
          reason?: string;
        };
        const prevStatus = currentVisit!.status;
        currentVisit = {
          ...currentVisit!,
          status: body.status,
          token: body.status === 'Waiting' ? 1 : currentVisit!.token,
          holdReason: body.status === 'On Hold' ? (body.reason ?? '') : '',
          waitingSince:
            body.status === 'Arrived' || body.status === 'Waiting'
              ? '2026-12-07T08:40:00.000Z'
              : null,
          statusHistory: [
            ...currentVisit!.statusHistory,
            {
              from: prevStatus,
              to: body.status,
              by: 'user-rec-1',
              byName: 'Priya Nair',
              at: '2026-12-07T08:45:00.000Z',
              reason: body.reason ?? '',
            },
          ],
        };
        return jsonResponse({ visit: currentVisit });
      }
      return jsonResponse({});
    });

    renderRoute('/reception', makeUser(['receptionist']));

    // Expect patient quick flow
    fireEvent.click(await screen.findByRole('button', { name: 'Expect patient' }));
    const expectTitle = screen.getByText('Mark Expected Patient (Phoned In)');
    const expectPanel = expectTitle.parentElement!.parentElement!;
    fireEvent.change(
      within(expectPanel).getByPlaceholderText('Search patient name, +91, or CL-ID'),
      { target: { value: 'Suresh' } },
    );
    const pickBtn = await within(expectPanel).findByRole('button', {
      name: /Suresh Menon.*CL-2026-000200/i,
    });
    fireEvent.click(pickBtn);
    fireEvent.click(within(expectPanel).getByRole('button', { name: 'Add to Expected' }));

    const queueRow = await screen.findByTestId('queue-row-v-100');
    expect(queueRow).toHaveTextContent('Suresh Menon');

    // One-click Expected -> Arrived -> Waiting (Token #1)
    fireEvent.click(screen.getByRole('button', { name: 'Arrived' }));
    await waitFor(() =>
      expect(screen.getByRole('button', { name: 'Waiting (Issue Token)' })).toBeInTheDocument(),
    );

    fireEvent.click(screen.getByRole('button', { name: 'Waiting (Issue Token)' }));
    await waitFor(() => expect(screen.getByTestId('queue-row-v-100')).toHaveTextContent('#1'));

    // Hold with quick-pick reason "Awaiting report"
    fireEvent.click(screen.getByRole('button', { name: 'Hold' }));
    fireEvent.click(screen.getByRole('button', { name: 'Awaiting report' }));

    await waitFor(() =>
      expect(screen.getByTestId('queue-row-v-100')).toHaveTextContent(
        'Hold reason: awaiting report',
      ),
    );

    // Release back to Waiting -> keeps #1
    fireEvent.click(screen.getByRole('button', { name: 'Release' }));
    await waitFor(() => expect(screen.getByTestId('queue-row-v-100')).toHaveTextContent('#1'));
    await waitFor(() => expect(screen.getByTestId('queue-row-v-100')).toHaveTextContent('Waiting'));

    // Tag history shows who changed each tag
    fireEvent.click(screen.getByRole('button', { name: 'Tag history for Suresh Menon' }));
    expect(screen.getByText('Status Change History')).toBeInTheDocument();
    expect(screen.getByText(/On Hold → Waiting/)).toBeInTheDocument();

    // Optimistic rollback on 409 error when Cancel fails
    failNextTransition = true;
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    await waitFor(() => {
      expect(screen.getByTestId('queue-row-v-100')).toHaveTextContent('Waiting');
      expect(screen.getByTestId('queue-row-v-100')).not.toHaveTextContent('Cancelled');
    });
  });

  it('updates DoctorPage live via Socket.IO visit:updated and triggers queue:resync on reconnect (R4)', async () => {
    const initialVisit: VisitRecord = {
      id: 'v-live-1',
      patientId: 'pat-live-1',
      doctorId: 'doc-1',
      date: '2026-12-07',
      token: null,
      type: 'new',
      chiefComplaint: 'Headache',
      status: 'Arrived',
      holdReason: '',
      statusHistory: [],
      checkInAt: '2026-12-07T09:00:00.000Z',
      startedAt: null,
      endedAt: null,
      waitingAccumulatedMs: 0,
      waitingSince: '2026-12-07T09:00:00.000Z',
      needsReview: false,
      reviewReason: '',
      createdAt: '2026-12-07T09:00:00.000Z',
      updatedAt: '2026-12-07T09:00:00.000Z',
      patient: {
        id: 'pat-live-1',
        uhid: 'CL-2026-000300',
        name: 'Meera Kapoor',
        gender: 'female',
        displayAgeYears: 34,
        mobile: '+919855550000',
        allergies: [],
        statusBadge: 'NEW',
      },
      doctor: {
        id: 'doc-1',
        name: 'Dr. Rohan Kulkarni',
        speciality: 'General Medicine',
      },
      duesPendingPaise: 0,
    };

    vi.spyOn(globalThis, 'fetch').mockImplementation((input) => {
      const url =
        typeof input === 'string' ? input : input instanceof Request ? input.url : input.toString();
      if (url.startsWith('/api/settings')) return jsonResponse(SETTINGS_PAYLOAD);
      if (url.startsWith('/api/visits')) {
        return jsonResponse({ date: '2026-12-07', visits: [initialVisit], flaggedVisits: [] });
      }
      return jsonResponse({});
    });

    renderRoute('/doctor', makeUser(['doctor'], 'doc-1', 'Dr. Rohan Kulkarni'));

    expect(await screen.findByText('Meera Kapoor')).toBeInTheDocument();
    expect(screen.getByText('Arrived')).toBeInTheDocument();

    // Simulate initial connect -> socket emits visit:updated from receptionist tag change
    act(() => {
      emitServerSocketEvent('connect');
      emitServerSocketEvent('visit:updated', {
        visit: {
          ...initialVisit,
          status: 'Waiting',
          token: 7,
        },
      });
    });

    await waitFor(() => {
      expect(screen.getByText('#7')).toBeInTheDocument();
      expect(screen.getByText('Waiting')).toBeInTheDocument();
    });

    // Simulate disconnect then reconnect -> emits queue:resync
    act(() => {
      emitServerSocketEvent('disconnect');
      emitServerSocketEvent('connect');
    });

    expect(mockSocket.emit).toHaveBeenCalledWith('queue:resync');

    // Simulate UNAUTHORIZED connect_error -> triggers /api/auth/refresh and reconnects
    let refreshCalled = false;
    let visitsFetchCount = 0;
    vi.spyOn(globalThis, 'fetch').mockImplementation((input, init) => {
      const url =
        typeof input === 'string' ? input : input instanceof Request ? input.url : input.toString();
      const method = init?.method ?? 'GET';
      if (url === '/api/auth/refresh' && method === 'POST') {
        refreshCalled = true;
        return jsonResponse({ csrfToken: 'fresh-csrf' });
      }
      if (url.startsWith('/api/visits')) {
        visitsFetchCount += 1;
        return jsonResponse({
          date: '2026-12-08',
          visits: [{ ...initialVisit, date: '2026-12-08', status: 'Waiting', token: 1 }],
          flaggedVisits: [],
        });
      }
      if (url.startsWith('/api/settings')) return jsonResponse(SETTINGS_PAYLOAD);
      return jsonResponse({});
    });

    act(() => {
      emitServerSocketEvent('connect_error', new Error('UNAUTHORIZED: token expired'));
    });

    await waitFor(() => {
      expect(refreshCalled).toBe(true);
      expect(mockSocket.connect).toHaveBeenCalled();
    });

    // Simulate visit:updated for a newer IST date -> triggers queue refetch for new day
    act(() => {
      emitServerSocketEvent('visit:updated', {
        visit: { ...initialVisit, date: '2026-12-08', status: 'Waiting', token: 1 },
      });
    });

    await waitFor(() => {
      expect(visitsFetchCount).toBeGreaterThanOrEqual(1);
      expect(screen.getByText('#1')).toBeInTheDocument();
    });
  });

  it('supports custom "Other" On Hold reason submission and cancelling flagged prior-day visits', async () => {
    const flaggedVisit: VisitRecord = {
      id: 'v-flagged-1',
      patientId: 'pat-f-1',
      doctorId: 'doc-1',
      date: '2026-12-06',
      token: 3,
      type: 'new',
      chiefComplaint: 'Cough',
      status: 'Waiting',
      holdReason: '',
      statusHistory: [],
      checkInAt: '2026-12-06T10:00:00.000Z',
      startedAt: null,
      endedAt: null,
      waitingAccumulatedMs: 120_000,
      waitingSince: null,
      needsReview: true,
      reviewReason: 'Unfinished at midnight IST rollover',
      createdAt: '2026-12-06T10:00:00.000Z',
      updatedAt: '2026-12-06T18:30:00.000Z',
      patient: {
        id: 'pat-f-1',
        uhid: 'CL-2026-000150',
        name: 'Kiran Joshi',
        gender: 'male',
        displayAgeYears: 41,
        mobile: '+919866660000',
        allergies: [],
        statusBadge: 'NEW',
      },
      doctor: {
        id: 'doc-1',
        name: 'Dr. Rohan Kulkarni',
        speciality: 'General Medicine',
      },
      duesPendingPaise: 0,
    };

    let todayVisit: VisitRecord = {
      ...flaggedVisit,
      id: 'v-today-1',
      date: '2026-12-07',
      token: 1,
      needsReview: false,
      reviewReason: '',
      patient: { ...flaggedVisit.patient, id: 'pat-t-1', name: 'Anita Rao' },
    };

    let activeFlagged: VisitRecord[] = [flaggedVisit];

    vi.spyOn(globalThis, 'fetch').mockImplementation((input, init) => {
      const url =
        typeof input === 'string' ? input : input instanceof Request ? input.url : input.toString();
      const method = init?.method ?? 'GET';
      if (url.startsWith('/api/settings')) return jsonResponse(SETTINGS_PAYLOAD);
      if (url === '/api/users/doctors') return jsonResponse(DOCTORS_PAYLOAD);
      if (url.startsWith('/api/patients?')) {
        return jsonResponse({ items: [], total: 0, page: 1, limit: 20 });
      }
      if (url.startsWith('/api/visits') && method === 'GET') {
        return jsonResponse({
          date: '2026-12-07',
          visits: [todayVisit],
          flaggedVisits: activeFlagged,
        });
      }
      if (url === '/api/visits/v-today-1/status' && method === 'PATCH') {
        const body = JSON.parse(String(init?.body)) as {
          status: VisitRecord['status'];
          reason?: string;
        };
        todayVisit = {
          ...todayVisit,
          status: body.status,
          holdReason: body.reason ?? '',
        };
        return jsonResponse({ visit: todayVisit });
      }
      if (url === '/api/visits/v-flagged-1/status' && method === 'PATCH') {
        const body = JSON.parse(String(init?.body)) as {
          status: VisitRecord['status'];
          reason?: string;
        };
        activeFlagged = [];
        return jsonResponse({
          visit: {
            ...flaggedVisit,
            status: body.status,
            needsReview: false,
            reviewReason: '',
          },
        });
      }
      return jsonResponse({});
    });

    renderRoute('/reception', makeUser(['receptionist']));

    // Submit custom "Other" On Hold reason on today's visit
    const row = await screen.findByTestId('queue-row-v-today-1');
    fireEvent.click(within(row).getByRole('button', { name: 'Hold' }));
    fireEvent.click(within(row).getByRole('button', { name: 'Other' }));
    fireEvent.change(within(row).getByPlaceholderText('Enter reason...'), {
      target: { value: 'Gone for X-ray' },
    });
    fireEvent.click(within(row).getByRole('button', { name: 'Put On Hold' }));

    await waitFor(() => {
      expect(screen.getByTestId('queue-row-v-today-1')).toHaveTextContent(
        'Hold reason: Gone for X-ray',
      );
    });

    // Cancel prior-day flagged visit from review alert
    expect(screen.getByText('1 prior-day visit(s) flagged for review')).toBeInTheDocument();
    const alertBox = screen.getByText('1 prior-day visit(s) flagged for review').closest('div')!;
    fireEvent.click(within(alertBox).getByRole('button', { name: 'Cancel' }));

    await waitFor(() => {
      expect(screen.queryByText('1 prior-day visit(s) flagged for review')).not.toBeInTheDocument();
    });
  });
});
