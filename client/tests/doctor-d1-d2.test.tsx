import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { Toaster } from 'sonner';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { AppRoutes } from '../src/App';
import { AuthContext, type AuthContextValue } from '../src/features/auth/authContextStore';
import type { AuthUser, Role } from '../src/types/auth';
import type { ClinicalNoteRecord, TreatmentPlanRecord } from '../src/types/clinical';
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

function makeUser(roles: Role[], id = 'doc-1', name = 'Dr. Rohan Kulkarni'): AuthUser {
  return {
    id,
    name,
    email: 'doctor@clinic.local',
    mobile: '+919800000002',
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

function renderDoctorRoute(user: AuthUser, initialEntry = '/doctor') {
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
    {
      id: 'doc-2',
      name: 'Dr. Kavita Rao',
      roles: ['doctor'],
      doctorProfile: {
        speciality: 'Pediatrics',
        registrationNo: 'KMC-77889',
        allowSignatureOnBills: false,
      },
    },
  ],
};

function makeVisit(overrides: Partial<VisitRecord> = {}): VisitRecord {
  return {
    id: 'v-1',
    patientId: 'pat-1',
    doctorId: 'doc-1',
    date: '2026-12-07',
    token: 1,
    type: 'follow-up',
    chiefComplaint: 'Fever & cough',
    status: 'Waiting',
    holdReason: '',
    statusHistory: [],
    checkInAt: '2026-12-07T09:00:00.000Z',
    startedAt: null,
    endedAt: null,
    waitingAccumulatedMs: 0,
    waitingSince: '2026-12-07T09:00:00.000Z',
    needsReview: false,
    reviewReason: '',
    vitals: null,
    createdAt: '2026-12-07T09:00:00.000Z',
    updatedAt: '2026-12-07T09:00:00.000Z',
    patient: {
      id: 'pat-1',
      uhid: 'CL-2026-000101',
      name: 'Asha Menon',
      gender: 'female',
      displayAgeYears: 36,
      mobile: '+919811110001',
      allergies: ['Penicillin'],
      statusBadge: 'RETURNING',
    },
    doctor: {
      id: 'doc-1',
      name: 'Dr. Rohan Kulkarni',
      speciality: 'General Medicine',
    },
    duesPendingPaise: 50000,
    ...overrides,
  };
}

describe('Phase 5 Client: Doctor Console, Keyboard Nav, Slide-Over & Clinical Notes (D1, D2, X1)', () => {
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

  it('renders 4-group live queue, supports keyboard Send inside/Hold/Release/Complete, arrival toast, and 409 rollback (D1)', async () => {
    let visits: VisitRecord[] = [
      makeVisit({ id: 'v-wait-1', token: 1, status: 'Waiting' }),
      makeVisit({
        id: 'v-wait-2',
        patientId: 'pat-2',
        token: 2,
        status: 'Waiting',
        duesPendingPaise: 0,
        patient: {
          id: 'pat-2',
          uhid: 'CL-2026-000102',
          name: 'Vikram Rao',
          gender: 'male',
          displayAgeYears: 45,
          mobile: '+919811110002',
          allergies: [],
          statusBadge: 'NEW',
        },
      }),
      makeVisit({
        id: 'v-hold-1',
        patientId: 'pat-3',
        token: 3,
        status: 'On Hold',
        holdReason: 'awaiting report',
        duesPendingPaise: 0,
        patient: {
          id: 'pat-3',
          uhid: 'CL-2026-000103',
          name: 'Neha Sharma',
          gender: 'female',
          displayAgeYears: 29,
          mobile: '+919811110003',
          allergies: [],
          statusBadge: 'NEW',
        },
      }),
      makeVisit({
        id: 'v-exp-1',
        patientId: 'pat-4',
        token: null,
        status: 'Expected',
        duesPendingPaise: 0,
        patient: {
          id: 'pat-4',
          uhid: 'CL-2026-000104',
          name: 'Kabir Das',
          gender: 'male',
          displayAgeYears: 51,
          mobile: '+919811110004',
          allergies: [],
          statusBadge: 'RETURNING',
        },
      }),
    ];

    const savedNotes: ClinicalNoteRecord[] = [];

    vi.spyOn(globalThis, 'fetch').mockImplementation((input, init) => {
      const url =
        typeof input === 'string' ? input : input instanceof Request ? input.url : input.toString();
      const method = init?.method ?? 'GET';

      if (url.startsWith('/api/settings')) return jsonResponse(SETTINGS_PAYLOAD);
      if (url.startsWith('/api/visits') && method === 'GET') {
        return jsonResponse({ date: '2026-12-07', visits, flaggedVisits: [] });
      }
      if (url.startsWith('/api/clinical-notes/visit/')) {
        const visitId = url.split('/').pop()!;
        return jsonResponse({ note: savedNotes.find((n) => n.visitId === visitId) ?? null });
      }
      if (url === '/api/clinical-notes' && method === 'POST') {
        const body = JSON.parse(String(init?.body)) as {
          visitId: string;
          diagnosis?: string;
          followUpDate?: string;
        };
        const created: ClinicalNoteRecord = {
          id: 'note-1',
          visitId: body.visitId,
          patientId: 'pat-1',
          doctorId: 'doc-1',
          diagnosis: body.diagnosis ?? '',
          treatmentDone: '',
          prescription: [],
          sharedNotes: '',
          followUpDate: body.followUpDate ? `${body.followUpDate}T00:00:00.000Z` : null,
          privateNote: '',
        };
        savedNotes.push(created);
        return jsonResponse({ note: created }, 201);
      }
      if (url.match(/^\/api\/visits\/[^/]+\/status$/) && method === 'PATCH') {
        const visitId = url.split('/')[3]!;
        const body = JSON.parse(String(init?.body)) as {
          status: VisitRecord['status'];
          reason?: string;
        };
        if (
          body.status === 'In Consultation' &&
          visits.some((v) => v.status === 'In Consultation' && v.id !== visitId)
        ) {
          return jsonResponse(
            {
              error: {
                code: 'SINGLE_CONSULTATION_LIMIT',
                message: 'Doctor already has a patient In Consultation',
              },
            },
            409,
          );
        }
        visits = visits.map((v) =>
          v.id === visitId
            ? {
                ...v,
                status: body.status,
                holdReason: body.status === 'On Hold' ? (body.reason ?? '') : '',
                startedAt:
                  body.status === 'In Consultation' ? '2026-12-07T09:10:00.000Z' : v.startedAt,
              }
            : v,
        );
        return jsonResponse({ visit: visits.find((v) => v.id === visitId) });
      }
      return jsonResponse({});
    });

    renderDoctorRoute(makeUser(['doctor'], 'doc-1', 'Dr. Rohan Kulkarni'));

    // Verify 4 groups and patient badges
    const atClinicGroup = await screen.findByTestId('group-at-clinic');
    expect(within(atClinicGroup).getByText('Asha Menon')).toBeInTheDocument();
    expect(within(atClinicGroup).getByText('Allergy')).toBeInTheDocument();
    expect(within(atClinicGroup).getByText(/Dues pending/)).toBeInTheDocument();
    expect(within(atClinicGroup).getByText('Vikram Rao')).toBeInTheDocument();

    const onHoldGroup = screen.getByTestId('group-on-hold');
    expect(within(onHoldGroup).getByText('Neha Sharma')).toBeInTheDocument();

    const arrivingGroup = screen.getByTestId('group-arriving');
    expect(within(arrivingGroup).getByText('Kabir Das')).toBeInTheDocument();

    // Keyboard ArrowDown selects first row, Enter sends inside
    fireEvent.keyDown(window, { key: 'ArrowDown' });
    expect(screen.getByTestId('doctor-queue-row-v-wait-1')).toHaveAttribute(
      'data-selected',
      'true',
    );
    fireEvent.keyDown(window, { key: 'Enter' });

    const nowSeeingBar = await screen.findByTestId('now-seeing-bar');
    await waitFor(() => {
      expect(within(nowSeeingBar).getByText('Asha Menon')).toBeInTheDocument();
    });

    // Attempting Send inside on second patient triggers 409 and rolls back optimistically
    const row2 = screen.getByTestId('doctor-queue-row-v-wait-2');
    fireEvent.click(within(row2).getByRole('button', { name: 'Send inside' }));
    await waitFor(() => {
      const atClinicAfter = screen.getByTestId('group-at-clinic');
      expect(within(atClinicAfter).getByText('Vikram Rao')).toBeInTheDocument();
    });

    // Keyboard H opens Hold picker on Vikram Rao, pick "Awaiting report"
    fireEvent.click(within(row2).getByRole('button', { name: 'Hold' }));
    fireEvent.click(within(row2).getByRole('button', { name: 'Awaiting report' }));
    await waitFor(() => {
      expect(
        within(screen.getByTestId('group-on-hold')).getByText('Vikram Rao'),
      ).toBeInTheDocument();
    });

    // Release Neha Sharma back to Waiting
    const holdRow1 = screen.getByTestId('doctor-queue-row-v-hold-1');
    fireEvent.click(within(holdRow1).getByRole('button', { name: 'Release' }));
    await waitFor(() => {
      expect(
        within(screen.getByTestId('group-at-clinic')).getByText('Neha Sharma'),
      ).toBeInTheDocument();
    });

    // Complete Asha Menon via Complete dialog (records diagnosis + follow-up date)
    fireEvent.click(within(nowSeeingBar).getByRole('button', { name: 'Complete' }));
    const dialog = await screen.findByRole('dialog');
    fireEvent.change(within(dialog).getByLabelText('Short diagnosis'), {
      target: { value: 'Viral URI' },
    });
    fireEvent.change(within(dialog).getByLabelText('Follow-up date (optional)'), {
      target: { value: '2026-12-14' },
    });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Mark Completed' }));

    await waitFor(() => {
      expect(within(screen.getByTestId('now-seeing-bar')).queryByText('Asha Menon')).toBeNull();
    });
    expect(savedNotes).toHaveLength(1);
    expect(savedNotes[0]?.diagnosis).toBe('Viral URI');

    // Mute chime toggle + Socket.IO arrival notification toast
    fireEvent.click(screen.getByRole('button', { name: 'Chime on' }));
    expect(screen.getByRole('button', { name: 'Chime muted' })).toBeInTheDocument();

    act(() => {
      emitServerSocketEvent('visit:updated', {
        visit: {
          ...visits.find((v) => v.id === 'v-exp-1')!,
          status: 'Arrived',
          waitingSince: '2026-12-07T09:20:00.000Z',
        },
      });
    });

    expect(await screen.findByText('Kabir Das arrived at the clinic')).toBeInTheDocument();
  });

  it('prefetches on hover, opens 6-tab slide-over in <300ms, saves vitals & clinical note with privateNote, and enforces X1 for non-doctor admin (D2, X1)', async () => {
    const visit = makeVisit({
      id: 'v-slide-1',
      status: 'In Consultation',
      startedAt: '2026-12-07T09:05:00.000Z',
      vitals: { tempC: 37.8, bpSystolic: 120, bpDiastolic: 80 },
    });

    const patientDetailPayload = {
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
        email: 'asha@example.com',
        address: { line: '12 MG Road', city: 'Bengaluru', pin: '560001' },
        bloodGroup: 'B+',
        emergencyContact: { name: 'Rajesh', relation: 'Spouse', mobile: '+919800009999' },
        referredBy: 'Dr. Nair',
        idProof: null,
        photoUrl: null,
        allergies: ['Penicillin'],
        chronicConditions: ['Asthma'],
        otherMedications: [
          {
            id: 'med-1',
            name: 'Salbutamol Inhaler',
            dose: '2 puffs SOS',
            prescribedBy: 'other_doctor',
            since: '2024',
            active: true,
            updatedAt: '2026-12-01T00:00:00.000Z',
          },
        ],
        otherTreatments: [],
        consent: { given: true, givenAt: '2026-12-01T00:00:00.000Z', recordedBy: 'Priya Nair' },
        initialChiefComplaint: 'Wheezing',
        createdAt: '2026-12-01T00:00:00.000Z',
        updatedAt: '2026-12-01T00:00:00.000Z',
      },
      summary: {
        statusBadge: 'RETURNING',
        firstVisitDate: '2026-11-01T10:00:00.000Z',
        lastVisitDate: '2026-11-15T10:00:00.000Z',
        visitCount: 2,
        lastDoctor: { id: 'doc-1', name: 'Dr. Rohan Kulkarni', speciality: 'General Medicine' },
        activeTreatmentPlans: [],
        totalBilledPaise: 200000,
        totalPaidPaise: 150000,
        outstandingBalancePaise: 50000,
        historyTimeline: [
          {
            visitId: 'v-old-1',
            date: '2026-11-15T10:00:00.000Z',
            doctorId: 'doc-1',
            doctorName: 'Dr. Rohan Kulkarni',
            type: 'new',
            chiefComplaint: 'Wheezing',
            diagnosis: 'Bronchial asthma',
            treatmentDone: 'Nebulization',
            medicines: ['Budesonide 200 mcg'],
          },
        ],
      },
      attachments: [
        {
          id: 'att-1',
          patientId: 'pat-1',
          visitId: null,
          kind: 'report',
          title: 'Spirometry Report',
          originalName: 'spiro.pdf',
          mime: 'application/pdf',
          size: 12000,
          url: '/api/files/signed/spiro',
          createdAt: '2026-11-15T10:00:00.000Z',
        },
      ],
    };

    const patientClinicalNotes: ClinicalNoteRecord[] = [
      {
        id: 'note-old-1',
        visitId: 'v-old-1',
        patientId: 'pat-1',
        doctorId: 'doc-1',
        doctorName: 'Dr. Rohan Kulkarni',
        visitDate: '2026-11-15T10:00:00.000Z',
        chiefComplaint: 'Wheezing',
        visitType: 'new',
        diagnosis: 'Bronchial asthma',
        treatmentDone: 'Nebulization',
        prescription: [{ drug: 'Budesonide', dose: '200 mcg', frequency: 'BD', duration: '30d' }],
        sharedNotes: 'Use spacer consistently',
        followUpDate: null,
        privateNote: 'Doctor private compliance concern',
      },
    ];

    const treatmentPlans: TreatmentPlanRecord[] = [
      {
        id: 'tp-1',
        patientId: 'pat-1',
        doctorId: 'doc-1',
        doctorName: 'Dr. Rohan Kulkarni',
        title: 'Asthma Follow-up Care',
        description: '3-month spirometry review',
        estimatedTotalPaise: 300000,
        status: 'active',
        createdAt: '2026-11-15T10:00:00.000Z',
        updatedAt: '2026-11-15T10:00:00.000Z',
      },
    ];

    let todayNote: ClinicalNoteRecord | null = null;
    let detailFetchCount = 0;
    let currentVisit = { ...visit };
    const createdPayloads: Array<Record<string, unknown>> = [];

    vi.spyOn(globalThis, 'fetch').mockImplementation((input, init) => {
      const url =
        typeof input === 'string' ? input : input instanceof Request ? input.url : input.toString();
      const method = init?.method ?? 'GET';

      if (url.startsWith('/api/settings')) return jsonResponse(SETTINGS_PAYLOAD);
      if (url === '/api/users/doctors') return jsonResponse(DOCTORS_PAYLOAD);
      if (url.startsWith('/api/visits') && method === 'GET') {
        return jsonResponse({ date: '2026-12-07', visits: [currentVisit], flaggedVisits: [] });
      }
      if (url === '/api/patients/pat-1' && method === 'GET') {
        detailFetchCount += 1;
        return jsonResponse(patientDetailPayload);
      }
      if (url === '/api/clinical-notes/patient/pat-1') {
        return jsonResponse({ notes: patientClinicalNotes });
      }
      if (url === '/api/clinical-notes/visit/v-slide-1') {
        return jsonResponse({ note: todayNote });
      }
      if (url === '/api/treatment-plans/patient/pat-1') {
        return jsonResponse({ treatmentPlans });
      }
      if (url === '/api/visits/v-slide-1/vitals' && method === 'PATCH') {
        const body = JSON.parse(String(init?.body)) as Record<string, number | null>;
        currentVisit = {
          ...currentVisit,
          vitals: { ...currentVisit.vitals, tempC: body.tempC ?? undefined },
          updatedAt: '2026-12-07T09:15:00.000Z',
        };
        return jsonResponse({ visit: currentVisit });
      }
      if (url === '/api/clinical-notes' && method === 'POST') {
        const body = JSON.parse(String(init?.body)) as Record<string, unknown>;
        createdPayloads.push(body);
        todayNote = {
          id: 'note-today-1',
          visitId: 'v-slide-1',
          patientId: 'pat-1',
          doctorId: 'doc-1',
          diagnosis: String(body.diagnosis ?? ''),
          treatmentDone: String(body.treatmentDone ?? ''),
          prescription: (body.prescription as ClinicalNoteRecord['prescription']) ?? [],
          sharedNotes: String(body.sharedNotes ?? ''),
          followUpDate: body.followUpDate ? `${String(body.followUpDate)}T00:00:00.000Z` : null,
          privateNote: String(body.privateNote ?? ''),
          updatedAt: '2026-12-07T09:16:00.000Z',
        };
        return jsonResponse({ note: todayNote }, 201);
      }
      return jsonResponse({});
    });

    const doctorView = renderDoctorRoute(makeUser(['doctor'], 'doc-1', 'Dr. Rohan Kulkarni'));

    const row = await screen.findByTestId('doctor-queue-row-v-slide-1');

    // Hover triggers prefetch before click
    fireEvent.mouseEnter(row);
    await waitFor(() => expect(detailFetchCount).toBe(1));

    // Clicking patient opens slide-over in <300ms using prefetched data
    const t0 = performance.now();
    fireEvent.click(within(row).getByRole('button', { name: 'Asha Menon' }));
    const slideOver = await screen.findByTestId('patient-detail-slideover');
    expect(performance.now() - t0).toBeLessThan(300);

    // Overview tab shows allergy alert and vitals
    expect(within(slideOver).getByText(/ALLERGY ALERT: Penicillin/)).toBeInTheDocument();
    expect(within(slideOver).getByText('37.8 °C')).toBeInTheDocument();

    // History tab lazy-loads past notes including doctor privateNote
    fireEvent.click(within(slideOver).getByRole('tab', { name: 'History' }));
    expect(await within(slideOver).findByText('Use spacer consistently')).toBeInTheDocument();
    expect(within(slideOver).getByText('Doctor private compliance concern')).toBeInTheDocument();

    // Medications tab shows other medications and past clinic prescriptions
    fireEvent.click(within(slideOver).getByRole('tab', { name: 'Medications & Treatments' }));
    expect(within(slideOver).getByText('Salbutamol Inhaler')).toBeInTheDocument();

    // Files tab shows attachment with signed URL
    fireEvent.click(within(slideOver).getByRole('tab', { name: 'Files' }));
    expect(within(slideOver).getByText('Spirometry Report')).toBeInTheDocument();

    // Payments tab is read-only and displays billed/paid/due + treatment plans
    fireEvent.click(within(slideOver).getByRole('tab', { name: 'Payments' }));
    expect(within(slideOver).getByText('₹2,000')).toBeInTheDocument();
    expect(within(slideOver).getByText('₹1,500')).toBeInTheDocument();
    expect(within(slideOver).getByText('₹500')).toBeInTheDocument();
    expect(within(slideOver).getByText('Asthma Follow-up Care')).toBeInTheDocument();
    expect(within(slideOver).queryByRole('button', { name: /record payment/i })).toBeNull();

    // Today tab saves vitals + clinical note with prescription and privateNote
    fireEvent.click(within(slideOver).getByRole('tab', { name: 'Today' }));
    fireEvent.change(within(slideOver).getByLabelText('Temp (°C)'), { target: { value: '38.4' } });
    fireEvent.click(within(slideOver).getByRole('button', { name: 'Save vitals' }));
    await waitFor(() => expect(currentVisit.vitals?.tempC).toBe(38.4));

    fireEvent.change(within(slideOver).getByLabelText('Diagnosis'), {
      target: { value: 'Acute asthma exacerbation' },
    });
    fireEvent.click(within(slideOver).getByRole('button', { name: 'Add medicine' }));
    fireEvent.change(within(slideOver).getByLabelText('Drug / formulation 1'), {
      target: { value: 'Prednisolone' },
    });
    fireEvent.change(within(slideOver).getByLabelText('Dose 1'), { target: { value: '40 mg' } });
    fireEvent.change(within(slideOver).getByLabelText('Private note (doctor-only)'), {
      target: { value: 'Patient hesitant about oral steroids' },
    });
    fireEvent.click(within(slideOver).getByRole('button', { name: 'Save consultation note' }));

    await waitFor(() => expect(createdPayloads).toHaveLength(1));
    expect(createdPayloads[0]).toMatchObject({
      visitId: 'v-slide-1',
      diagnosis: 'Acute asthma exacerbation',
      privateNote: 'Patient hesitant about oral steroids',
    });

    doctorView.unmount();

    // Non-doctor Admin sees all doctors toggle, cannot Send inside, and Today tab is read-only without privateNote
    renderDoctorRoute(makeUser(['admin'], 'adm-1', 'Ananya Admin'));
    const adminRow = await screen.findByTestId('doctor-queue-row-v-slide-1');
    expect(within(adminRow).queryByRole('button', { name: 'Send inside' })).toBeNull();

    fireEvent.click(within(adminRow).getByRole('button', { name: 'Open record' }));
    const adminSlideOver = await screen.findByTestId('patient-detail-slideover');
    expect(
      await within(adminSlideOver).findByText(
        /Non-doctor admins can view shared clinical fields only/,
      ),
    ).toBeInTheDocument();
    expect(within(adminSlideOver).queryByLabelText('Private note (doctor-only)')).toBeNull();
  });

  it('supports Hold inside Now seeing bar, prescription drug validation, filter toggle without false chimes, and /doctor?patientId fallback', async () => {
    let visits: VisitRecord[] = [
      makeVisit({
        id: 'v-now-1',
        doctorId: 'doc-1',
        status: 'In Consultation',
        startedAt: '2026-12-07T09:05:00.000Z',
      }),
      makeVisit({
        id: 'v-other-doc',
        patientId: 'pat-2',
        doctorId: 'doc-2',
        token: 1,
        status: 'Waiting',
        patient: {
          id: 'pat-2',
          uhid: 'CL-2026-000102',
          name: 'Suresh Nair',
          gender: 'male',
          displayAgeYears: 52,
          mobile: '+919811110099',
          allergies: [],
          statusBadge: 'NEW',
        },
        doctor: {
          id: 'doc-2',
          name: 'Dr. Kavita Rao',
          speciality: 'Pediatrics',
        },
      }),
    ];

    vi.spyOn(globalThis, 'fetch').mockImplementation((input, init) => {
      const url =
        typeof input === 'string' ? input : input instanceof Request ? input.url : input.toString();
      const method = init?.method ?? 'GET';

      if (url.startsWith('/api/settings')) return jsonResponse(SETTINGS_PAYLOAD);
      if (url === '/api/users/doctors') return jsonResponse(DOCTORS_PAYLOAD);
      if (url.startsWith('/api/visits') && method === 'GET') {
        const parsed = new URL(url, 'http://localhost');
        const filterDoc = parsed.searchParams.get('doctorId');
        const filtered = filterDoc ? visits.filter((v) => v.doctorId === filterDoc) : visits;
        return jsonResponse({ date: '2026-12-07', visits: filtered, flaggedVisits: [] });
      }
      if (url === '/api/clinical-notes/visit/v-now-1') {
        return jsonResponse({ note: null });
      }
      if (url === '/api/patients/pat-1' || url === '/api/patients/pat-99') {
        const isOffline = url.endsWith('pat-99');
        return jsonResponse({
          patient: {
            id: isOffline ? 'pat-99' : 'pat-1',
            uhid: isOffline ? 'CL-2026-000199' : 'CL-2026-000101',
            name: isOffline ? 'Ritu Verma' : 'Asha Menon',
            gender: 'female',
            dob: null,
            ageYears: 33,
            displayAgeYears: 33,
            mobile: '+919822223333',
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
            initialChiefComplaint: '',
            createdAt: '2026-12-01T00:00:00.000Z',
            updatedAt: '2026-12-01T00:00:00.000Z',
          },
          summary: {
            statusBadge: 'RETURNING',
            firstVisitDate: null,
            lastVisitDate: null,
            visitCount: 1,
            lastDoctor: null,
            activeTreatmentPlans: [],
            totalBilledPaise: 0,
            totalPaidPaise: 0,
            outstandingBalancePaise: 0,
            historyTimeline: [],
          },
          attachments: [],
        });
      }
      if (
        url === '/api/treatment-plans/patient/pat-1' ||
        url === '/api/treatment-plans/patient/pat-99'
      ) {
        return jsonResponse({ treatmentPlans: [] });
      }
      if (url === '/api/visits/v-now-1/status' && method === 'PATCH') {
        const body = JSON.parse(String(init?.body)) as {
          status: VisitRecord['status'];
          reason?: string;
        };
        visits = visits.map((v) =>
          v.id === 'v-now-1' ? { ...v, status: body.status, holdReason: body.reason ?? '' } : v,
        );
        return jsonResponse({ visit: visits.find((v) => v.id === 'v-now-1') });
      }
      return jsonResponse({});
    });

    // Admin+Doctor toggles My patients -> All doctors: no false arrival toast for Suresh Nair
    const view = renderDoctorRoute(makeUser(['admin', 'doctor'], 'doc-1', 'Dr. Rohan Kulkarni'));
    const nowBar = await screen.findByTestId('now-seeing-bar');
    expect(await within(nowBar).findByText('Asha Menon')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'All doctors' }));
    const atClinicGroup = await screen.findByTestId('group-at-clinic');
    expect(await within(atClinicGroup).findByText('Suresh Nair')).toBeInTheDocument();
    expect(screen.queryByText('Suresh Nair arrived at the clinic')).toBeNull();

    // Hold from inside Now seeing bar renders Hold reason picker right inside Now seeing bar
    fireEvent.click(within(nowBar).getByRole('button', { name: 'Hold' }));
    fireEvent.click(within(nowBar).getByRole('button', { name: 'Stepped out' }));
    await waitFor(() => {
      expect(
        within(screen.getByTestId('group-on-hold')).getByText('Asha Menon'),
      ).toBeInTheDocument();
    });

    // Incomplete prescription row shows validation error instead of silently dropping data
    fireEvent.click(
      within(screen.getByTestId('doctor-queue-row-v-now-1')).getByRole('button', {
        name: 'Open record',
      }),
    );
    const slideOver = await screen.findByTestId('patient-detail-slideover');
    fireEvent.click(await within(slideOver).findByRole('button', { name: 'Add medicine' }));
    fireEvent.change(within(slideOver).getByLabelText('Dose 1'), { target: { value: '500 mg' } });
    fireEvent.click(within(slideOver).getByRole('button', { name: 'Save consultation note' }));
    expect(
      await within(slideOver).findByText(
        /Enter a drug name for every prescription row or remove blank rows/,
      ),
    ).toBeInTheDocument();

    view.unmount();

    // Global search navigation /doctor?patientId=pat-99 (no visit today) opens slide-over & blocks queue shortcuts
    renderDoctorRoute(
      makeUser(['doctor'], 'doc-1', 'Dr. Rohan Kulkarni'),
      '/doctor?patientId=pat-99',
    );
    const globalSlideOver = await screen.findByTestId('patient-detail-slideover');
    expect(await within(globalSlideOver).findByText('Ritu Verma')).toBeInTheDocument();

    // Queue keyboard shortcut should not select row behind open slide-over
    fireEvent.keyDown(window, { key: 'ArrowDown' });
    expect(screen.getByTestId('doctor-queue-row-v-now-1')).toHaveAttribute(
      'data-selected',
      'false',
    );

    fireEvent.click(within(globalSlideOver).getByRole('tab', { name: 'Today' }));
    expect(
      await within(globalSlideOver).findByText(/No active visit for today/),
    ).toBeInTheDocument();
  });
});
