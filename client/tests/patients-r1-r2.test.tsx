import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { AppRoutes } from '../src/App';
import { AuthContext, type AuthContextValue } from '../src/features/auth/authContextStore';
import type { AuthUser, Role } from '../src/types/auth';

function makeUser(roles: Role[], name = 'Priya Nair'): AuthUser {
  return {
    id: 'user-rec-1',
    name,
    email: 'reception@clinic.local',
    mobile: '+919800000003',
    roles,
    doctorProfile: null,
    isActive: true,
    lastLoginAt: null,
  };
}

function renderReception(user: AuthUser) {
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
      <MemoryRouter initialEntries={['/reception']}>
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

describe('Phase 3 Client: Reception Patient Registration, Search & Profile (R1, R2)', () => {
  beforeEach(() => {
    window.localStorage.clear();
    document.cookie = 'clinic_csrf_token=test-csrf.sig';
    vi.restoreAllMocks();
  });

  it('validates registration, restores autosaved draft, and handles duplicate override (R1)', async () => {
    const fetchMock = vi.spyOn(globalThis, 'fetch').mockImplementation((input, init) => {
      const url =
        typeof input === 'string' ? input : input instanceof Request ? input.url : input.toString();
      const method = init?.method ?? 'GET';

      if (url.startsWith('/api/settings')) {
        return jsonResponse({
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
        });
      }

      if (url.startsWith('/api/patients?')) {
        return jsonResponse({ items: [], total: 0, page: 1, limit: 20 });
      }

      if (url === '/api/patients/check-duplicates' && method === 'POST') {
        return jsonResponse({ matches: [] });
      }

      if (url === '/api/patients' && method === 'POST') {
        const parsed = JSON.parse(String(init?.body)) as { confirmDuplicate?: boolean };
        if (!parsed.confirmDuplicate) {
          return jsonResponse(
            {
              error: {
                code: 'POTENTIAL_DUPLICATE',
                message: 'A matching patient record already exists.',
                details: {
                  matches: [
                    {
                      id: 'pat-existing',
                      uhid: 'CL-2026-000001',
                      name: 'Ramesh Sharma',
                      gender: 'male',
                      dob: '1988-05-14T00:00:00.000Z',
                      ageYears: null,
                      displayAgeYears: 38,
                      mobile: '+919811112222',
                      reasons: ['mobile'],
                    },
                  ],
                },
              },
            },
            409,
          );
        }
        return jsonResponse(
          {
            patient: {
              id: 'pat-new-2',
              uhid: 'CL-2026-000002',
              name: 'Sita Sharma',
              gender: 'female',
              dob: null,
              ageYears: 34,
              displayAgeYears: 34,
              mobile: '+919811112222',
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
                givenAt: new Date().toISOString(),
                recordedBy: 'Priya Nair',
              },
              initialChiefComplaint: '',
              createdAt: new Date().toISOString(),
              updatedAt: new Date().toISOString(),
            },
          },
          201,
        );
      }

      if (url === '/api/patients/pat-new-2') {
        return jsonResponse({
          patient: {
            id: 'pat-new-2',
            uhid: 'CL-2026-000002',
            name: 'Sita Sharma',
            gender: 'female',
            dob: null,
            ageYears: 34,
            displayAgeYears: 34,
            mobile: '+919811112222',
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
              givenAt: new Date().toISOString(),
              recordedBy: 'Priya Nair',
            },
            initialChiefComplaint: '',
            createdAt: new Date().toISOString(),
            updatedAt: new Date().toISOString(),
          },
          summary: {
            statusBadge: 'NEW',
            firstVisitDate: null,
            lastVisitDate: null,
            visitCount: 0,
            lastDoctor: null,
            activeTreatmentPlans: [],
            outstandingBalancePaise: 0,
            historyTimeline: [],
          },
          attachments: [],
        });
      }

      return jsonResponse({});
    });

    const user = makeUser(['receptionist']);
    const firstView = renderReception(user);

    // Inline validation on empty submit
    fireEvent.click(screen.getByRole('button', { name: 'Register Patient' }));
    expect(await screen.findByText('Full name is required')).toBeInTheDocument();

    // Fill fields and verify autosaved draft persists across unmount/remount
    fireEvent.change(screen.getByLabelText('Full name *'), {
      target: { value: 'Sita Sharma' },
    });
    fireEvent.change(screen.getByLabelText('Mobile (+91XXXXXXXXXX) *'), {
      target: { value: '+919811112222' },
    });
    fireEvent.change(screen.getByLabelText('Or age (years)'), {
      target: { value: '34' },
    });
    firstView.unmount();

    renderReception(user);
    expect(screen.getByText('Unsaved registration draft restored.')).toBeInTheDocument();
    expect(screen.getByLabelText('Full name *')).toHaveValue('Sita Sharma');

    // Check consent and submit -> triggers 409 duplicate warning
    fireEvent.click(screen.getByLabelText(/Patient consents to outpatient treatment/i));
    fireEvent.click(screen.getByRole('button', { name: 'Register Patient' }));

    expect(await screen.findByText('Possible duplicate patient found')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Open existing' })).toBeInTheDocument();

    // Override with "Register as new person"
    fireEvent.click(screen.getByRole('button', { name: 'Register as new person' }));

    await waitFor(() => {
      expect(screen.getByText('CL-2026-000002')).toBeInTheDocument();
    });
    expect(fetchMock).toHaveBeenCalled();
  });

  it('shows NEW/RETURNING badges, allergy banner, history summary, and lets receptionist add other medications (R2)', async () => {
    const returningPatient = {
      id: 'pat-ret-1',
      uhid: 'CL-2026-000010',
      name: 'Ramesh Kulkarni',
      gender: 'male' as const,
      dob: '1980-01-01T00:00:00.000Z',
      ageYears: null,
      displayAgeYears: 46,
      mobile: '+919822223333',
      altMobile: '',
      email: '',
      address: { line: '', city: 'Bengaluru', pin: '' },
      bloodGroup: 'O+',
      emergencyContact: { name: '', relation: '', mobile: '' },
      referredBy: '',
      idProof: null,
      photoUrl: null,
      allergies: ['Penicillin'],
      chronicConditions: ['Hypertension'],
      otherMedications: [],
      otherTreatments: [],
      consent: {
        given: true,
        givenAt: '2026-11-01T09:00:00.000Z',
        recordedBy: 'Priya Nair',
      },
      initialChiefComplaint: '',
      createdAt: '2026-11-01T09:00:00.000Z',
      updatedAt: '2026-11-01T09:00:00.000Z',
    };

    let currentMeds: Array<{
      id: string;
      name: string;
      dose: string;
      prescribedBy: 'other_doctor' | 'this_clinic' | 'self';
      since: string;
      active: boolean;
      updatedAt: string;
    }> = [];

    vi.spyOn(globalThis, 'fetch').mockImplementation((input, init) => {
      const url =
        typeof input === 'string' ? input : input instanceof Request ? input.url : input.toString();
      const method = init?.method ?? 'GET';

      if (url.startsWith('/api/settings')) {
        return jsonResponse({
          settings: {
            id: 's1',
            name: 'Arogya Outpatient Clinic',
            address: '',
            phone: '',
            registrationNo: '',
            gstin: '',
            invoicePrefix: 'INV',
            receiptPrefix: 'REC',
            singleConsultationPerDoctor: true,
            showcasePublic: false,
            logoUrl: null,
            stampUrl: null,
            updatedAt: new Date().toISOString(),
          },
        });
      }

      if (url.startsWith('/api/patients?')) {
        return jsonResponse({
          items: [
            {
              ...returningPatient,
              visitCount: 2,
              statusBadge: 'RETURNING',
              lastVisitDate: '2026-11-20T10:00:00.000Z',
              lastDoctorName: 'Dr. Rohan Kulkarni',
              outstandingBalancePaise: 100000,
            },
          ],
          total: 1,
          page: 1,
          limit: 20,
        });
      }

      if (url === '/api/patients/pat-ret-1' && method === 'GET') {
        return jsonResponse({
          patient: { ...returningPatient, otherMedications: currentMeds },
          summary: {
            statusBadge: 'RETURNING',
            firstVisitDate: '2026-10-10T10:00:00.000Z',
            lastVisitDate: '2026-11-20T10:00:00.000Z',
            visitCount: 2,
            lastDoctor: {
              id: 'doc-1',
              name: 'Dr. Rohan Kulkarni',
              speciality: 'General Medicine',
            },
            activeTreatmentPlans: [],
            outstandingBalancePaise: 100000,
            historyTimeline: [
              {
                visitId: 'v-1',
                date: '2026-11-20T10:00:00.000Z',
                doctorId: 'doc-1',
                doctorName: 'Dr. Rohan Kulkarni',
                type: 'follow-up',
                chiefComplaint: 'BP check',
                diagnosis: 'Essential hypertension',
                treatmentDone: 'Lifestyle advice',
                medicines: ['Telmisartan 40 mg'],
              },
            ],
          },
          attachments: [],
        });
      }

      if (url === '/api/patients/pat-ret-1/other-treatments' && method === 'PATCH') {
        currentMeds = [
          {
            id: 'med-1',
            name: 'Metformin',
            dose: '500 mg OD',
            prescribedBy: 'other_doctor',
            since: '2024-05',
            active: true,
            updatedAt: new Date().toISOString(),
          },
        ];
        return jsonResponse({
          patient: { ...returningPatient, otherMedications: currentMeds },
        });
      }

      return jsonResponse({});
    });

    renderReception(makeUser(['receptionist']));

    // Search list shows RETURNING badge and allergy
    const resultBtn = await screen.findByRole('button', { name: /Ramesh Kulkarni/i });
    expect(resultBtn).toBeInTheDocument();
    expect(screen.getByText('RETURNING')).toBeInTheDocument();

    fireEvent.click(resultBtn);

    // Allergy banner + summary + history timeline visible
    expect(await screen.findByText(/ALLERGY ALERT: Penicillin/i)).toBeInTheDocument();
    expect(screen.getByText('Essential hypertension — Lifestyle advice')).toBeInTheDocument();
    expect(screen.getByText('Preselected doctor: Dr. Rohan Kulkarni')).toBeInTheDocument();

    // Add entry for a medicine from another doctor
    fireEvent.change(screen.getByLabelText('Medication name'), {
      target: { value: 'Metformin' },
    });
    fireEvent.change(screen.getByLabelText('Dose (free text)'), {
      target: { value: '500 mg OD' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Add medication' }));

    expect(await screen.findByText('Metformin')).toBeInTheDocument();
  });

  it('switches to profile from top-bar global search, resets edit state across patients, and handles attachments upload & admin soft-delete', async () => {
    const patA = {
      id: 'pat-a',
      uhid: 'CL-2026-000021',
      name: 'Anita Desai',
      gender: 'female' as const,
      dob: null,
      ageYears: 31,
      displayAgeYears: 31,
      mobile: '+919855551111',
      altMobile: '',
      email: 'anita@example.com',
      address: { line: '5 MG Road', city: 'Bengaluru', pin: '560001' },
      bloodGroup: 'A+',
      emergencyContact: { name: 'Raj Desai', relation: 'Spouse', mobile: '+919855552222' },
      referredBy: '',
      idProof: { type: 'aadhaar', last4: '7890' },
      photoUrl: null,
      allergies: [],
      chronicConditions: [],
      otherMedications: [],
      otherTreatments: [],
      consent: {
        given: true,
        givenAt: '2026-11-01T09:00:00.000Z',
        recordedBy: 'Priya Nair',
      },
      initialChiefComplaint: 'Checkup',
      createdAt: '2026-11-01T09:00:00.000Z',
      updatedAt: '2026-11-01T09:00:00.000Z',
    };

    const patB = {
      ...patA,
      id: 'pat-b',
      uhid: 'CL-2026-000022',
      name: 'Bharath Rao',
      gender: 'male' as const,
      mobile: '+919866661111',
      email: '',
      address: { line: '', city: '', pin: '' },
      emergencyContact: { name: '', relation: '', mobile: '' },
      idProof: null,
    };

    let attachments: Array<{
      id: string;
      patientId: string;
      visitId: string | null;
      kind: 'report' | 'xray' | 'photo' | 'consent';
      title: string;
      originalName: string;
      mime: string;
      size: number;
      url: string;
      createdAt: string;
    }> = [];

    const emptySummary = {
      statusBadge: 'NEW' as const,
      firstVisitDate: null,
      lastVisitDate: null,
      visitCount: 0,
      lastDoctor: null,
      activeTreatmentPlans: [],
      outstandingBalancePaise: 0,
      historyTimeline: [],
    };

    vi.spyOn(globalThis, 'fetch').mockImplementation((input, init) => {
      const url =
        typeof input === 'string' ? input : input instanceof Request ? input.url : input.toString();
      const method = init?.method ?? 'GET';

      if (url.startsWith('/api/settings')) {
        return jsonResponse({
          settings: {
            id: 's1',
            name: 'Arogya Outpatient Clinic',
            address: '',
            phone: '',
            registrationNo: '',
            gstin: '',
            invoicePrefix: 'INV',
            receiptPrefix: 'REC',
            singleConsultationPerDoctor: true,
            showcasePublic: false,
            logoUrl: null,
            stampUrl: null,
            updatedAt: new Date().toISOString(),
          },
        });
      }

      if (url.startsWith('/api/patients?')) {
        const items = url.includes('Anita')
          ? [
              {
                ...patA,
                visitCount: 0,
                statusBadge: 'NEW',
                lastVisitDate: null,
                lastDoctorName: null,
                outstandingBalancePaise: 0,
              },
            ]
          : [
              {
                ...patA,
                visitCount: 0,
                statusBadge: 'NEW',
                lastVisitDate: null,
                lastDoctorName: null,
                outstandingBalancePaise: 0,
              },
              {
                ...patB,
                visitCount: 0,
                statusBadge: 'NEW',
                lastVisitDate: null,
                lastDoctorName: null,
                outstandingBalancePaise: 0,
              },
            ];
        return jsonResponse({ items, total: items.length, page: 1, limit: 20 });
      }

      if (url === '/api/patients/pat-a' && method === 'GET') {
        return jsonResponse({ patient: patA, summary: emptySummary, attachments });
      }

      if (url === '/api/patients/pat-b' && method === 'GET') {
        return jsonResponse({ patient: patB, summary: emptySummary, attachments: [] });
      }

      if (url === '/api/attachments' && method === 'POST') {
        const created = {
          id: 'att-1',
          patientId: 'pat-a',
          visitId: null,
          kind: 'report' as const,
          title: 'CBC Report',
          originalName: 'cbc.pdf',
          mime: 'application/pdf',
          size: 2048,
          url: '/api/files/signed/tok123',
          createdAt: '2026-11-20T10:00:00.000Z',
        };
        attachments = [created];
        return jsonResponse({ attachment: created }, 201);
      }

      if (url === '/api/attachments/att-1' && method === 'DELETE') {
        attachments = [];
        return jsonResponse({ ok: true });
      }

      return jsonResponse({});
    });

    renderReception(makeUser(['admin'], 'Dr. Admin'));

    // Start on New Patient (N) tab, use top-bar global search to open Anita Desai
    const header = screen.getByRole('banner');
    const globalSearch = within(header).getByLabelText('Search patient name, mobile, or ID (/)');
    fireEvent.focus(globalSearch);
    fireEvent.change(globalSearch, { target: { value: 'Anita' } });

    const globalResult = await within(header).findByRole('button', {
      name: /Anita Desai.*CL-2026-000021/i,
    });
    fireEvent.click(globalResult);

    // Profile tab opens automatically and displays address & masked ID proof
    expect(await screen.findByText(/Address: 5 MG Road, Bengaluru, 560001/i)).toBeInTheDocument();
    expect(screen.getByText(/\*7890/)).toBeInTheDocument();
    expect(within(header).queryByRole('button', { name: /Anita Desai/i })).not.toBeInTheDocument();

    // Open Edit Details on Anita, then switch to Bharath Rao -> edit form must reset
    fireEvent.click(screen.getByRole('button', { name: 'Edit details' }));
    expect(screen.getByDisplayValue('Anita Desai')).toBeInTheDocument();

    const patBBtn = await screen.findByRole('button', { name: /Bharath Rao/i });
    fireEvent.click(patBBtn);
    await waitFor(() => {
      expect(screen.getByRole('heading', { name: 'Bharath Rao' })).toBeInTheDocument();
    });
    expect(screen.queryByRole('button', { name: 'Save changes' })).not.toBeInTheDocument();

    // Switch back to Anita and test Files & Reports tab
    const patABtn = await screen.findByRole('button', { name: /Anita Desai/i });
    fireEvent.click(patABtn);
    expect(await screen.findByRole('heading', { name: 'Anita Desai' })).toBeInTheDocument();

    fireEvent.click(screen.getByRole('tab', { name: 'Files & Reports' }));
    expect(await screen.findByText('No files uploaded for this patient yet.')).toBeInTheDocument();

    // Reject unsupported file type client-side
    const fileInput = screen.getByLabelText('Choose file');
    const badFile = new File(['bad'], 'script.txt', { type: 'text/plain' });
    fireEvent.change(fileInput, { target: { files: [badFile] } });
    expect(
      screen.getByText('Unsupported file type; allowed: JPG, PNG, WebP, PDF'),
    ).toBeInTheDocument();

    // Upload valid PDF
    const pdfFile = new File(['%PDF-1.4'], 'cbc.pdf', { type: 'application/pdf' });
    fireEvent.change(screen.getByLabelText('Label / caption (optional)'), {
      target: { value: 'CBC Report' },
    });
    fireEvent.change(fileInput, { target: { files: [pdfFile] } });
    fireEvent.click(screen.getByRole('button', { name: 'Upload file' }));

    const signedLink = await screen.findByRole('link', { name: 'Open (signed URL)' });
    expect(signedLink).toHaveAttribute('href', '/api/files/signed/tok123');

    // Admin soft-deletes attachment with confirmation
    fireEvent.click(screen.getByRole('button', { name: 'Delete CBC Report' }));
    fireEvent.click(screen.getByRole('button', { name: 'Confirm' }));

    expect(await screen.findByText('No files uploaded for this patient yet.')).toBeInTheDocument();
  });
});
