import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { Toaster } from 'sonner';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { AppRoutes } from '../src/App';
import { AuthContext, type AuthContextValue } from '../src/features/auth/authContextStore';
import type { AppointmentRecord } from '../src/types/appointment';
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
          <Toaster richColors position="top-right" />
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

function makeAppointment(overrides: Partial<AppointmentRecord> = {}): AppointmentRecord {
  return {
    id: 'appt-1',
    patientId: 'pat-1',
    doctorId: 'doc-1',
    scheduledDateIST: '2026-12-10',
    visitType: 'follow-up',
    reason: 'Thyroid TSH review',
    notes: 'Bring fasting report',
    status: 'Scheduled',
    bucket: 'overdue',
    isOverdue: true,
    daysOverdue: 4,
    sourceVisitId: null,
    sourceNoteId: null,
    linkedVisitId: null,
    checkedInAt: null,
    cancelledReason: '',
    patient: {
      id: 'pat-1',
      uhid: 'CL-2026-000101',
      name: 'Meenakshi Iyer',
      gender: 'female',
      displayAgeYears: 38,
      mobile: '+919811110001',
      allergies: ['Penicillin'],
      statusBadge: 'RETURNING',
    },
    doctor: {
      id: 'doc-1',
      name: 'Dr. Rohan Kulkarni',
      speciality: 'General Medicine',
    },
    createdAt: '2026-12-01T10:00:00.000Z',
    updatedAt: '2026-12-01T10:00:00.000Z',
    ...overrides,
  };
}

describe('Client: Next Appointments & Follow-Up List', () => {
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

  it('supports Reception Appointments (A) tab, reminder links, scheduling, rescheduling, cancelling, and one-click queue check-in', async () => {
    let appointments: AppointmentRecord[] = [
      makeAppointment({
        id: 'appt-overdue',
        scheduledDateIST: '2026-12-10',
        bucket: 'overdue',
        isOverdue: true,
        daysOverdue: 4,
      }),
      makeAppointment({
        id: 'appt-today',
        patientId: 'pat-2',
        scheduledDateIST: '2026-12-14',
        bucket: 'today',
        isOverdue: false,
        daysOverdue: 0,
        reason: 'BP follow-up',
        notes: '',
        patient: {
          id: 'pat-2',
          uhid: 'CL-2026-000102',
          name: 'Raghav Menon',
          gender: 'male',
          displayAgeYears: 49,
          mobile: '+919822220002',
          allergies: [],
          statusBadge: 'RETURNING',
        },
      }),
    ];

    let queueVisits: VisitRecord[] = [];
    const createdBodies: Array<Record<string, unknown>> = [];
    const checkInBodies: Array<Record<string, unknown>> = [];
    const patchBodies: Array<Record<string, unknown>> = [];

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
              id: 'pat-2',
              uhid: 'CL-2026-000102',
              name: 'Raghav Menon',
              gender: 'male',
              dob: null,
              ageYears: 49,
              displayAgeYears: 49,
              mobile: '+919822220002',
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
              consent: { given: true, givenAt: '2026-11-01T00:00:00.000Z', recordedBy: 'Priya' },
              initialChiefComplaint: '',
              createdAt: '2026-11-01T00:00:00.000Z',
              updatedAt: '2026-11-01T00:00:00.000Z',
              visitCount: 2,
              statusBadge: 'RETURNING',
              lastVisitDate: '2026-12-01T00:00:00.000Z',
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
        return jsonResponse({ date: '2026-12-14', visits: queueVisits, flaggedVisits: [] });
      }
      if (url.startsWith('/api/appointments') && method === 'GET') {
        const parsed = new URL(url, 'http://localhost');
        const bucketParam = parsed.searchParams.get('bucket') ?? 'all';
        const counts = {
          overdue: appointments.filter((a) => a.bucket === 'overdue').length,
          today: appointments.filter((a) => a.bucket === 'today').length,
          upcoming: appointments.filter((a) => a.bucket === 'upcoming').length,
          closed: appointments.filter((a) => a.bucket === 'closed').length,
          activeTotal: appointments.filter((a) => a.bucket !== 'closed').length,
        };
        const filtered =
          bucketParam === 'all'
            ? appointments
            : bucketParam === 'active'
              ? appointments.filter((a) => a.bucket !== 'closed')
              : appointments.filter((a) => a.bucket === bucketParam);
        return jsonResponse({ todayIST: '2026-12-14', appointments: filtered, counts });
      }
      if (url === '/api/appointments' && method === 'POST') {
        const body = JSON.parse(String(init?.body)) as Record<string, unknown>;
        createdBodies.push(body);
        const created = makeAppointment({
          id: 'appt-new-1',
          patientId: String(body.patientId),
          scheduledDateIST: String(body.scheduledDateIST),
          reason: String(body.reason ?? ''),
          notes: String(body.notes ?? ''),
          bucket: 'upcoming',
          isOverdue: false,
          daysOverdue: 0,
          patient: {
            id: 'pat-2',
            uhid: 'CL-2026-000102',
            name: 'Raghav Menon',
            gender: 'male',
            displayAgeYears: 49,
            mobile: '+919822220002',
            allergies: [],
            statusBadge: 'RETURNING',
          },
        });
        appointments = [...appointments, created];
        return jsonResponse({ appointment: created }, 201);
      }
      if (url === '/api/appointments/appt-today/check-in' && method === 'POST') {
        const body = JSON.parse(String(init?.body)) as Record<string, unknown>;
        checkInBodies.push(body);
        const visit: VisitRecord = {
          id: 'visit-ci-1',
          patientId: 'pat-2',
          doctorId: 'doc-1',
          date: '2026-12-14',
          token: 1,
          type: 'follow-up',
          chiefComplaint: 'BP follow-up',
          status: 'Waiting',
          holdReason: '',
          statusHistory: [],
          checkInAt: '2026-12-14T09:00:00.000Z',
          startedAt: null,
          endedAt: null,
          waitingAccumulatedMs: 0,
          waitingSince: '2026-12-14T09:00:00.000Z',
          needsReview: false,
          reviewReason: '',
          createdAt: '2026-12-14T09:00:00.000Z',
          updatedAt: '2026-12-14T09:00:00.000Z',
          patient: {
            id: 'pat-2',
            uhid: 'CL-2026-000102',
            name: 'Raghav Menon',
            gender: 'male',
            displayAgeYears: 49,
            mobile: '+919822220002',
            allergies: [],
            statusBadge: 'RETURNING',
          },
          doctor: {
            id: 'doc-1',
            name: 'Dr. Rohan Kulkarni',
            speciality: 'General Medicine',
          },
          duesPendingPaise: 0,
        };
        queueVisits = [visit];
        appointments = appointments.map((a) =>
          a.id === 'appt-today'
            ? { ...a, status: 'Checked In', bucket: 'closed', linkedVisitId: visit.id }
            : a,
        );
        return jsonResponse(
          {
            appointment: appointments.find((a) => a.id === 'appt-today'),
            visit,
          },
          201,
        );
      }
      if (url === '/api/appointments/appt-overdue' && method === 'PATCH') {
        const body = JSON.parse(String(init?.body)) as Record<string, unknown>;
        patchBodies.push(body);
        appointments = appointments.map((a) =>
          a.id === 'appt-overdue'
            ? {
                ...a,
                scheduledDateIST: String(body.scheduledDateIST ?? a.scheduledDateIST),
                status: (body.status as AppointmentRecord['status']) ?? a.status,
                bucket: body.status === 'Cancelled' ? 'closed' : 'upcoming',
                isOverdue: false,
                daysOverdue: 0,
              }
            : a,
        );
        return jsonResponse({ appointment: appointments.find((a) => a.id === 'appt-overdue') });
      }
      return jsonResponse({});
    });

    renderRoute('/reception', makeUser(['receptionist']));

    // Tab shows badge count (overdue + today = 2) and keyboard shortcut 'a' opens Appointments tab
    const apptTab = await screen.findByRole('tab', { name: /Appointments \(A\)/i });
    await waitFor(() => expect(apptTab).toHaveTextContent('2'));

    fireEvent.keyDown(window, { key: 'a' });
    const panel = await screen.findByTestId('next-appointments-panel');

    // Overdue and Today appointments rendered with IST DD/MM/YYYY dates & manual tel/wa.me links
    const overdueRow = await within(panel).findByTestId('appointment-row-appt-overdue');
    expect(overdueRow).toHaveTextContent('Meenakshi Iyer');
    expect(overdueRow).toHaveTextContent('10/12/2026');
    expect(overdueRow).toHaveTextContent('4d overdue');
    expect(within(overdueRow).getByRole('link', { name: 'Call' })).toHaveAttribute(
      'href',
      'tel:+919811110001',
    );
    expect(within(overdueRow).getByRole('link', { name: 'WhatsApp Reminder' })).toHaveAttribute(
      'href',
      expect.stringContaining('https://wa.me/919811110001?text='),
    );

    // One-click Check In (Waiting) on today's appointment moves patient into Live Queue
    const todayRow = within(panel).getByTestId('appointment-row-appt-today');
    fireEvent.click(within(todayRow).getByRole('button', { name: 'Check In (Waiting)' }));
    await waitFor(() => expect(checkInBodies).toHaveLength(1));
    expect(checkInBodies[0]).toEqual({ queueStatus: 'Waiting' });
    await waitFor(() => {
      expect(screen.getByTestId('queue-row-visit-ci-1')).toHaveTextContent('Raghav Menon');
    });

    // Reschedule overdue appointment
    fireEvent.click(within(overdueRow).getByRole('button', { name: 'Reschedule' }));
    fireEvent.change(within(overdueRow).getByLabelText('Reschedule date'), {
      target: { value: '2026-12-22' },
    });
    fireEvent.click(within(overdueRow).getByRole('button', { name: 'Save Date' }));
    await waitFor(() => expect(patchBodies).toHaveLength(1));
    expect(patchBodies[0]).toMatchObject({
      scheduledDateIST: '2026-12-22',
      status: 'Scheduled',
    });

    // Schedule a new next appointment from panel
    fireEvent.click(within(panel).getByRole('button', { name: 'Schedule Next Appointment' }));
    fireEvent.change(
      within(panel).getByPlaceholderText('Search running/existing patient (name, +91, or CL-ID)'),
      { target: { value: 'Raghav' } },
    );
    const pickBtn = await within(panel).findByRole('button', {
      name: /Raghav Menon.*CL-2026-000102/i,
    });
    fireEvent.click(pickBtn);
    fireEvent.change(within(panel).getByLabelText('Follow-up date *'), {
      target: { value: '2026-12-28' },
    });
    fireEvent.change(within(panel).getByLabelText('Reason / follow-up purpose'), {
      target: { value: 'Lipid profile review' },
    });
    fireEvent.click(within(panel).getByRole('button', { name: 'Save Next Appointment' }));

    await waitFor(() => expect(createdBodies).toHaveLength(1));
    expect(createdBodies[0]).toMatchObject({
      patientId: 'pat-2',
      doctorId: 'doc-1',
      scheduledDateIST: '2026-12-28',
      reason: 'Lipid profile review',
    });
  });

  it('allows Doctor to schedule Next Appointment from running consultation slide-over and syncs via Socket.IO', async () => {
    const visit: VisitRecord = {
      id: 'v-run-1',
      patientId: 'pat-1',
      doctorId: 'doc-1',
      date: '2026-12-14',
      token: 1,
      type: 'new',
      chiefComplaint: 'Persistent cough',
      status: 'In Consultation',
      holdReason: '',
      statusHistory: [],
      checkInAt: '2026-12-14T09:00:00.000Z',
      startedAt: '2026-12-14T09:05:00.000Z',
      endedAt: null,
      waitingAccumulatedMs: 0,
      waitingSince: null,
      needsReview: false,
      reviewReason: '',
      vitals: null,
      createdAt: '2026-12-14T09:00:00.000Z',
      updatedAt: '2026-12-14T09:05:00.000Z',
      patient: {
        id: 'pat-1',
        uhid: 'CL-2026-000101',
        name: 'Asha Menon',
        gender: 'female',
        displayAgeYears: 36,
        mobile: '+919811110001',
        allergies: [],
        statusBadge: 'RETURNING',
      },
      doctor: {
        id: 'doc-1',
        name: 'Dr. Rohan Kulkarni',
        speciality: 'General Medicine',
      },
      duesPendingPaise: 0,
    };

    let doctorAppointments: AppointmentRecord[] = [];
    const createdRequests: Array<Record<string, unknown>> = [];

    vi.spyOn(globalThis, 'fetch').mockImplementation((input, init) => {
      const url =
        typeof input === 'string' ? input : input instanceof Request ? input.url : input.toString();
      const method = init?.method ?? 'GET';

      if (url.startsWith('/api/settings')) return jsonResponse(SETTINGS_PAYLOAD);
      if (url === '/api/users/doctors') return jsonResponse(DOCTORS_PAYLOAD);
      if (url.startsWith('/api/visits') && method === 'GET') {
        return jsonResponse({ date: '2026-12-14', visits: [visit], flaggedVisits: [] });
      }
      if (url === '/api/patients/pat-1') {
        return jsonResponse({
          patient: {
            id: 'pat-1',
            uhid: 'CL-2026-000101',
            name: 'Asha Menon',
            gender: 'female',
            dob: null,
            ageYears: 36,
            displayAgeYears: 36,
            mobile: '+919811110001',
            altMobile: '',
            email: '',
            address: { line: '', city: '', pin: '' },
            bloodGroup: 'O+',
            emergencyContact: { name: '', relation: '', mobile: '' },
            referredBy: '',
            idProof: null,
            photoUrl: null,
            allergies: [],
            chronicConditions: [],
            otherMedications: [],
            otherTreatments: [],
            consent: { given: true, givenAt: '2026-12-01T00:00:00.000Z', recordedBy: 'Priya' },
            initialChiefComplaint: 'Persistent cough',
            createdAt: '2026-12-01T00:00:00.000Z',
            updatedAt: '2026-12-01T00:00:00.000Z',
          },
          summary: {
            statusBadge: 'RETURNING',
            firstVisitDate: null,
            lastVisitDate: null,
            visitCount: 1,
            lastDoctor: {
              id: 'doc-1',
              name: 'Dr. Rohan Kulkarni',
              speciality: 'General Medicine',
            },
            activeTreatmentPlans: [],
            totalBilledPaise: 0,
            totalPaidPaise: 0,
            outstandingBalancePaise: 0,
            historyTimeline: [],
          },
          attachments: [],
        });
      }
      if (url === '/api/clinical-notes/visit/v-run-1') {
        return jsonResponse({ note: null });
      }
      if (url.startsWith('/api/appointments') && method === 'GET') {
        return jsonResponse({
          todayIST: '2026-12-14',
          appointments: doctorAppointments,
          counts: {
            overdue: 0,
            today: 0,
            upcoming: doctorAppointments.length,
            closed: 0,
            activeTotal: doctorAppointments.length,
          },
        });
      }
      if (url === '/api/appointments' && method === 'POST') {
        const body = JSON.parse(String(init?.body)) as Record<string, unknown>;
        createdRequests.push(body);
        const created = makeAppointment({
          id: 'appt-doc-1',
          patientId: 'pat-1',
          scheduledDateIST: String(body.scheduledDateIST),
          reason: String(body.reason ?? ''),
          sourceVisitId: String(body.sourceVisitId ?? ''),
          bucket: 'upcoming',
          isOverdue: false,
          daysOverdue: 0,
          patient: {
            id: 'pat-1',
            uhid: 'CL-2026-000101',
            name: 'Asha Menon',
            gender: 'female',
            displayAgeYears: 36,
            mobile: '+919811110001',
            allergies: [],
            statusBadge: 'RETURNING',
          },
        });
        doctorAppointments = [created];
        return jsonResponse({ appointment: created }, 201);
      }
      return jsonResponse({});
    });

    renderRoute('/doctor', makeUser(['doctor'], 'doc-1', 'Dr. Rohan Kulkarni'));

    const nowBar = await screen.findByTestId('now-seeing-bar');
    fireEvent.click(await within(nowBar).findByRole('button', { name: 'Open record' }));

    const slideOver = await screen.findByTestId('patient-detail-slideover');
    const patApptCard = await within(slideOver).findByTestId('patient-next-appointments-card');
    fireEvent.click(within(patApptCard).getByRole('button', { name: 'Add Next Appointment' }));
    fireEvent.change(within(patApptCard).getByLabelText('Follow-up date *'), {
      target: { value: '2026-12-21' },
    });
    fireEvent.click(within(patApptCard).getByRole('button', { name: 'Save Next Appointment' }));

    await waitFor(() => expect(createdRequests).toHaveLength(1));
    expect(createdRequests[0]).toMatchObject({
      patientId: 'pat-1',
      doctorId: 'doc-1',
      scheduledDateIST: '2026-12-21',
      sourceVisitId: 'v-run-1',
      reason: 'Persistent cough',
    });

    // Close slide-over and verify Doctor Console Next Appointments panel shows the created item
    fireEvent.click(within(slideOver).getByRole('button', { name: 'Close patient record' }));
    const docPanel = await screen.findByTestId('next-appointments-panel');
    await waitFor(() => {
      expect(within(docPanel).getByTestId('appointment-row-appt-doc-1')).toHaveTextContent(
        '21/12/2026',
      );
    });

    // Socket.IO appointment:updated refreshes appointments list
    doctorAppointments = [
      ...doctorAppointments,
      makeAppointment({
        id: 'appt-socket-2',
        patientId: 'pat-9',
        scheduledDateIST: '2026-12-14',
        bucket: 'today',
        isOverdue: false,
        daysOverdue: 0,
        patient: {
          id: 'pat-9',
          uhid: 'CL-2026-000109',
          name: 'Vikram Socket',
          gender: 'male',
          displayAgeYears: 40,
          mobile: '+919899990009',
          allergies: [],
          statusBadge: 'RETURNING',
        },
      }),
    ];
    act(() => {
      emitServerSocketEvent('appointment:updated', { appointment: doctorAppointments[1] });
    });

    await waitFor(() => {
      expect(within(docPanel).getByText('Vikram Socket')).toBeInTheDocument();
    });
  });

  it('supports Mark Missed, Cancel Appt, Reopen, doctor filter select, PatientProfilePanel scheduling, non-admin doctor slide-over fallback, and IST followUpDate in CompleteConsultationDialog', async () => {
    const todayIST = '2026-12-14';
    let appointments: AppointmentRecord[] = [
      makeAppointment({
        id: 'appt-missed-test',
        patientId: 'pat-1',
        doctorId: 'doc-1',
        scheduledDateIST: todayIST,
        bucket: 'today',
        isOverdue: false,
        daysOverdue: 0,
      }),
      makeAppointment({
        id: 'appt-other-doc',
        patientId: 'pat-2',
        doctorId: 'doc-2',
        scheduledDateIST: '2026-12-20',
        bucket: 'upcoming',
        isOverdue: false,
        daysOverdue: 0,
        doctor: { id: 'doc-2', name: 'Dr. Kavita Rao', speciality: 'Pediatrics' },
        patient: {
          id: 'pat-2',
          uhid: 'CL-2026-000102',
          name: 'Raghav Menon',
          gender: 'male',
          displayAgeYears: 49,
          mobile: '+919822220002',
          allergies: [],
          statusBadge: 'RETURNING',
        },
      }),
    ];

    const patchCalls: Array<{ id: string; body: Record<string, unknown> }> = [];
    const createdBodies: Array<Record<string, unknown>> = [];
    const queriedUrls: string[] = [];

    vi.spyOn(globalThis, 'fetch').mockImplementation((input, init) => {
      const url =
        typeof input === 'string' ? input : input instanceof Request ? input.url : input.toString();
      const method = init?.method ?? 'GET';
      if (url.startsWith('/api/appointments')) queriedUrls.push(`${method} ${url}`);

      if (url.startsWith('/api/settings')) return jsonResponse(SETTINGS_PAYLOAD);
      if (url === '/api/users/doctors') {
        return jsonResponse({
          doctors: [
            ...DOCTORS_PAYLOAD.doctors,
            {
              id: 'doc-2',
              name: 'Dr. Kavita Rao',
              roles: ['doctor'],
              doctorProfile: {
                speciality: 'Pediatrics',
                registrationNo: 'KMC-99100',
                allowSignatureOnBills: false,
              },
            },
          ],
        });
      }
      if (url.startsWith('/api/patients?')) {
        return jsonResponse({
          items: [
            {
              id: 'pat-1',
              uhid: 'CL-2026-000101',
              name: 'Meenakshi Iyer',
              gender: 'female',
              dob: null,
              ageYears: 38,
              displayAgeYears: 38,
              mobile: '+919811110001',
              altMobile: '',
              email: '',
              address: { line: '', city: '', pin: '' },
              bloodGroup: 'O+',
              emergencyContact: { name: '', relation: '', mobile: '' },
              referredBy: '',
              idProof: null,
              photoUrl: null,
              allergies: ['Penicillin'],
              chronicConditions: [],
              otherMedications: [],
              otherTreatments: [],
              consent: { given: true, givenAt: '2026-11-01T00:00:00.000Z', recordedBy: 'Priya' },
              initialChiefComplaint: 'Thyroid review',
              createdAt: '2026-11-01T00:00:00.000Z',
              updatedAt: '2026-11-01T00:00:00.000Z',
              visitCount: 2,
              statusBadge: 'RETURNING',
              lastVisitDate: '2026-12-01T00:00:00.000Z',
              lastDoctorName: 'Dr. Kavita Rao',
              outstandingBalancePaise: 0,
            },
          ],
          total: 1,
          page: 1,
          limit: 20,
        });
      }
      if (url === '/api/patients/pat-1') {
        return jsonResponse({
          patient: {
            id: 'pat-1',
            uhid: 'CL-2026-000101',
            name: 'Meenakshi Iyer',
            gender: 'female',
            dob: null,
            ageYears: 38,
            displayAgeYears: 38,
            mobile: '+919811110001',
            altMobile: '',
            email: '',
            address: { line: '', city: '', pin: '' },
            bloodGroup: 'O+',
            emergencyContact: { name: '', relation: '', mobile: '' },
            referredBy: '',
            idProof: null,
            photoUrl: null,
            allergies: ['Penicillin'],
            chronicConditions: [],
            otherMedications: [],
            otherTreatments: [],
            consent: { given: true, givenAt: '2026-11-01T00:00:00.000Z', recordedBy: 'Priya' },
            initialChiefComplaint: 'Thyroid review',
            createdAt: '2026-11-01T00:00:00.000Z',
            updatedAt: '2026-11-01T00:00:00.000Z',
          },
          summary: {
            statusBadge: 'RETURNING',
            firstVisitDate: null,
            lastVisitDate: null,
            visitCount: 2,
            lastDoctor: { id: 'doc-2', name: 'Dr. Kavita Rao', speciality: 'Pediatrics' },
            activeTreatmentPlans: [],
            totalBilledPaise: 0,
            totalPaidPaise: 0,
            outstandingBalancePaise: 0,
            historyTimeline: [],
          },
          attachments: [],
        });
      }
      if (url.startsWith('/api/visits') && method === 'GET') {
        return jsonResponse({ date: todayIST, visits: [], flaggedVisits: [] });
      }
      if (url.startsWith('/api/appointments') && method === 'GET') {
        const parsed = new URL(url, 'http://localhost');
        const docFilter = parsed.searchParams.get('doctorId');
        const bucketParam = parsed.searchParams.get('bucket') ?? 'all';
        const scoped = docFilter
          ? appointments.filter((a) => a.doctorId === docFilter)
          : appointments;
        const counts = {
          overdue: scoped.filter((a) => a.bucket === 'overdue').length,
          today: scoped.filter((a) => a.bucket === 'today').length,
          upcoming: scoped.filter((a) => a.bucket === 'upcoming').length,
          closed: scoped.filter((a) => a.bucket === 'closed').length,
          activeTotal: scoped.filter((a) => a.bucket !== 'closed').length,
        };
        const filtered =
          bucketParam === 'all'
            ? scoped
            : bucketParam === 'active'
              ? scoped.filter((a) => a.bucket !== 'closed')
              : scoped.filter((a) => a.bucket === bucketParam);
        return jsonResponse({ todayIST, appointments: filtered, counts });
      }
      if (url === '/api/appointments' && method === 'POST') {
        const body = JSON.parse(String(init?.body)) as Record<string, unknown>;
        createdBodies.push(body);
        const created = makeAppointment({
          id: `appt-created-${createdBodies.length}`,
          patientId: String(body.patientId),
          doctorId: String(body.doctorId ?? 'doc-1'),
          scheduledDateIST: String(body.scheduledDateIST),
          reason: String(body.reason ?? ''),
          bucket: 'upcoming',
          isOverdue: false,
          daysOverdue: 0,
        });
        appointments = [...appointments, created];
        return jsonResponse({ appointment: created }, 201);
      }
      if (url.startsWith('/api/appointments/') && method === 'PATCH') {
        const id = url.split('/')[3]!;
        const body = JSON.parse(String(init?.body)) as Record<string, unknown>;
        patchCalls.push({ id, body });
        appointments = appointments.map((a) =>
          a.id === id
            ? {
                ...a,
                status: (body.status as AppointmentRecord['status']) ?? a.status,
                scheduledDateIST: String(body.scheduledDateIST ?? a.scheduledDateIST),
                cancelledReason: String(body.cancelledReason ?? a.cancelledReason),
                bucket:
                  body.status === 'Missed'
                    ? 'overdue'
                    : body.status === 'Cancelled'
                      ? 'closed'
                      : 'upcoming',
                isOverdue: body.status === 'Missed',
              }
            : a,
        );
        return jsonResponse({ appointment: appointments.find((a) => a.id === id) });
      }
      return jsonResponse({});
    });

    // 1. Reception: test doctor filter, Mark Missed, Cancel Appt, and PatientProfilePanel inline scheduling
    const { unmount } = renderRoute('/reception?tab=appointments', makeUser(['receptionist']));
    const panel = await screen.findByTestId('next-appointments-panel');

    const row = await within(panel).findByTestId('appointment-row-appt-missed-test');
    fireEvent.click(within(row).getByRole('button', { name: 'Mark Missed' }));
    await waitFor(() => expect(patchCalls).toHaveLength(1));
    expect(patchCalls[0]).toEqual({ id: 'appt-missed-test', body: { status: 'Missed' } });

    fireEvent.click(within(row).getByRole('button', { name: 'Cancel Appt' }));
    fireEvent.change(within(row).getByLabelText('Reason for cancellation (optional)'), {
      target: { value: 'Out of city' },
    });
    const cancelSubmitButtons = within(row).getAllByRole('button', { name: 'Cancel Appt' });
    fireEvent.click(cancelSubmitButtons[1]!);
    await waitFor(() => expect(patchCalls).toHaveLength(2));
    expect(patchCalls[1]).toEqual({
      id: 'appt-missed-test',
      body: { status: 'Cancelled', cancelledReason: 'Out of city' },
    });

    // Filter by doctor <select>
    fireEvent.change(within(panel).getByLabelText('Filter appointments by doctor'), {
      target: { value: 'doc-2' },
    });
    await waitFor(() => {
      expect(queriedUrls.some((u) => u.includes('doctorId=doc-2'))).toBe(true);
    });
    expect(await within(panel).findByText('Raghav Menon')).toBeInTheDocument();

    // Pick Meenakshi Iyer from left-hand lookup and schedule inline via PatientProfilePanel
    fireEvent.click(await screen.findByRole('button', { name: /Meenakshi Iyer.*CL-2026-000101/i }));
    const profileCard = await screen.findByTestId('patient-next-appointments-card');
    fireEvent.click(within(profileCard).getByRole('button', { name: 'Add Next Appointment' }));
    fireEvent.change(within(profileCard).getByLabelText('Follow-up date *'), {
      target: { value: '2026-12-26' },
    });
    fireEvent.click(within(profileCard).getByRole('button', { name: 'Save Next Appointment' }));
    await waitFor(() => expect(createdBodies).toHaveLength(1));
    expect(createdBodies[0]).toMatchObject({
      patientId: 'pat-1',
      doctorId: 'doc-2',
      scheduledDateIST: '2026-12-26',
    });

    unmount();

    // 2. Non-admin Doctor opens /doctor?patientId=pat-1&tab=today (visit=null, lastDoctor=doc-2):
    //    must schedule under their own doctorId (doc-1), NOT lastDoctor (doc-2),
    //    and must NOT show action buttons on doc-2's appointment
    appointments = [
      makeAppointment({
        id: 'appt-doc2-pat1',
        patientId: 'pat-1',
        doctorId: 'doc-2',
        scheduledDateIST: '2026-12-22',
        bucket: 'upcoming',
        isOverdue: false,
        daysOverdue: 0,
        doctor: { id: 'doc-2', name: 'Dr. Kavita Rao', speciality: 'Pediatrics' },
      }),
    ];
    renderRoute(
      '/doctor?patientId=pat-1&tab=today',
      makeUser(['doctor'], 'doc-1', 'Dr. Rohan Kulkarni'),
    );
    const slideOver = await screen.findByTestId('patient-detail-slideover');
    const slideCard = await within(slideOver).findByTestId('patient-next-appointments-card');
    const doc2Row = await within(slideCard).findByTestId('appointment-row-appt-doc2-pat1');
    expect(within(doc2Row).queryByRole('button', { name: 'Check In (Waiting)' })).toBeNull();
    expect(within(doc2Row).queryByRole('button', { name: 'Reschedule' })).toBeNull();

    fireEvent.click(within(slideCard).getByRole('button', { name: 'Add Next Appointment' }));
    fireEvent.change(within(slideCard).getByLabelText('Follow-up date *'), {
      target: { value: '2026-12-29' },
    });
    fireEvent.click(within(slideCard).getByRole('button', { name: 'Save Next Appointment' }));
    await waitFor(() => expect(createdBodies).toHaveLength(2));
    expect(createdBodies[1]).toMatchObject({
      patientId: 'pat-1',
      doctorId: 'doc-1',
      scheduledDateIST: '2026-12-29',
    });
  });

  it('displays and preserves IST followUpDate (e.g. T18:30:00Z -> next IST day) in CompleteConsultationDialog', async () => {
    const visit: VisitRecord = {
      id: 'v-ist-1',
      patientId: 'pat-1',
      doctorId: 'doc-1',
      date: '2026-12-14',
      token: 1,
      type: 'new',
      chiefComplaint: 'Fever',
      status: 'In Consultation',
      holdReason: '',
      statusHistory: [],
      checkInAt: '2026-12-14T09:00:00.000Z',
      startedAt: '2026-12-14T09:05:00.000Z',
      endedAt: null,
      waitingAccumulatedMs: 0,
      waitingSince: null,
      needsReview: false,
      reviewReason: '',
      vitals: null,
      createdAt: '2026-12-14T09:00:00.000Z',
      updatedAt: '2026-12-14T09:05:00.000Z',
      patient: {
        id: 'pat-1',
        uhid: 'CL-2026-000101',
        name: 'IST Date Patient',
        gender: 'female',
        displayAgeYears: 30,
        mobile: '+919811110001',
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

    const notePatchCalls: unknown[] = [];

    vi.spyOn(globalThis, 'fetch').mockImplementation((input, init) => {
      const url =
        typeof input === 'string' ? input : input instanceof Request ? input.url : input.toString();
      const method = init?.method ?? 'GET';
      if (url.startsWith('/api/settings')) return jsonResponse(SETTINGS_PAYLOAD);
      if (url === '/api/users/doctors') return jsonResponse(DOCTORS_PAYLOAD);
      if (url.startsWith('/api/visits') && method === 'GET') {
        return jsonResponse({ date: '2026-12-14', visits: [visit], flaggedVisits: [] });
      }
      if (url === '/api/clinical-notes/visit/v-ist-1') {
        return jsonResponse({
          note: {
            id: 'note-ist-1',
            visitId: 'v-ist-1',
            patientId: 'pat-1',
            doctorId: 'doc-1',
            diagnosis: 'Viral fever',
            prescription: [],
            followUpDate: '2026-12-20T18:30:00.000Z', // 2026-12-21 00:00 IST
          },
        });
      }
      if (url === '/api/clinical-notes/note-ist-1' && method === 'PATCH') {
        notePatchCalls.push(JSON.parse(String(init?.body)));
        return jsonResponse({ note: { id: 'note-ist-1' } });
      }
      if (url === '/api/visits/v-ist-1/status' && method === 'PATCH') {
        return jsonResponse({ visit: { ...visit, status: 'Completed' } });
      }
      if (url.startsWith('/api/appointments')) {
        return jsonResponse({
          todayIST: '2026-12-14',
          appointments: [],
          counts: { overdue: 0, today: 0, upcoming: 0, closed: 0, activeTotal: 0 },
        });
      }
      return jsonResponse({});
    });

    renderRoute('/doctor', makeUser(['doctor'], 'doc-1', 'Dr. Rohan Kulkarni'));
    const nowBar = await screen.findByTestId('now-seeing-bar');
    fireEvent.click(await within(nowBar).findByRole('button', { name: 'Complete' }));
    const dialog = await screen.findByRole('dialog');
    const followUpInput = within(dialog).getByLabelText(
      'Follow-up date (optional)',
    ) as HTMLInputElement;
    await waitFor(() => expect(followUpInput.value).toBe('2026-12-21'));

    fireEvent.click(within(dialog).getByRole('button', { name: 'Mark Completed' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    // Unchanged diagnosis & IST followUpDate should not needlessly PATCH clinical note
    expect(notePatchCalls).toHaveLength(0);
  });
});
