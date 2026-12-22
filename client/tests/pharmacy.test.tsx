import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { Toaster } from 'sonner';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { AppRoutes } from '../src/App';
import { AuthContext, type AuthContextValue } from '../src/features/auth/authContextStore';
import type { AuthUser, Role } from '../src/types/auth';
import type {
  DispensePrescriptionSuggestion,
  DispenseSummaryResponse,
  MedicineDispenseRecord,
  MedicineRecord,
} from '../src/types/pharmacy';

const mockSocket = {
  connected: false,
  connect: vi.fn(),
  on: vi.fn(() => mockSocket),
  emit: vi.fn(),
  removeAllListeners: vi.fn(),
  disconnect: vi.fn(),
};

vi.mock('socket.io-client', () => ({
  io: vi.fn(() => mockSocket),
}));

function makeUser(roles: Role[], id = 'user-1', name = 'Priya Nair'): AuthUser {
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

const sampleMedicine: MedicineRecord = {
  id: 'med-1',
  name: 'Paracetamol 650mg Tablet',
  genericName: 'Paracetamol',
  batchNo: 'PCM-26A',
  expiryDate: '2028-02-01T12:00:00.000Z',
  expiryDateIST: '2028-02-01',
  unit: 'tablet',
  stockQty: 40,
  reorderLevel: 10,
  mrpPaise: 500,
  taxPct: 5,
  isActive: true,
  isLowStock: false,
  isExpired: false,
  isExpiringSoon: false,
  createdAt: '2026-12-01T00:00:00.000Z',
  updatedAt: '2026-12-01T00:00:00.000Z',
};

describe('Client: Medicine Dispense Cashier Counter & Inventory', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    Object.defineProperty(document, 'cookie', {
      writable: true,
      value: 'clinic_csrf_token=test-csrf',
    });
  });

  it('supports Reception Medicine Counter (M), prescription autofill, checkout receipt links, and Cancel & Restock', async () => {
    let dispenses: MedicineDispenseRecord[] = [];
    const summary: DispenseSummaryResponse = {
      dateIST: '2026-12-20',
      todayDispenseCount: 0,
      todaySalesPaise: 0,
      activeMedicineCount: 1,
      lowStockCount: 0,
      expiredCount: 0,
      expiringSoonCount: 0,
    };

    const prescriptions: DispensePrescriptionSuggestion[] = [
      {
        visitId: 'visit-1',
        visitDate: '2026-12-20T09:30:00.000Z',
        doctorId: 'doc-1',
        doctorName: 'Dr. Rohan Mehta',
        lines: [
          {
            drug: 'Paracetamol 650mg',
            dose: '1 tab',
            frequency: 'SOS',
            duration: '3 days',
            matchedMedicine: sampleMedicine,
          },
        ],
      },
    ];

    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockImplementation((input, init) => {
      const url =
        typeof input === 'string' ? input : input instanceof Request ? input.url : input.toString();
      const method = (init?.method ?? 'GET').toUpperCase();

      if (url.startsWith('/api/settings/public') || url === '/api/settings') {
        return jsonResponse({
          settings: {
            id: 's1',
            name: 'Arogya Outpatient Clinic',
            address: '',
            phone: '',
            registrationNo: 'KMC-01',
            gstin: '',
            invoicePrefix: 'INV',
            receiptPrefix: 'REC',
            singleConsultationPerDoctor: true,
            showcasePublic: false,
          },
        });
      }
      if (url.startsWith('/api/users/doctors')) {
        return jsonResponse({
          doctors: [{ id: 'doc-1', name: 'Dr. Rohan Mehta', speciality: 'General Medicine' }],
        });
      }
      if (url.startsWith('/api/patients/pat-1') && !url.includes('/prescriptions')) {
        return jsonResponse({
          patient: {
            id: 'pat-1',
            uhid: 'CL-2026-000101',
            name: 'Riya Kapoor',
            gender: 'female',
            displayAgeYears: 28,
            mobile: '+919811112233',
            altMobile: '',
            email: '',
            address: { line: '', city: '', pin: '' },
            bloodGroup: 'O+',
            emergencyContact: { name: '', relation: '', mobile: '' },
            referredBy: '',
            idProof: { type: null, last4: '' },
            allergies: ['Penicillin'],
            chronicConditions: [],
            otherMedications: [],
            otherTreatments: [],
            consent: { given: true, givenAt: '2026-12-01T00:00:00.000Z', recordedBy: 'Priya' },
            photoUrl: null,
            createdAt: '2026-12-01T00:00:00.000Z',
          },
          summary: {
            firstVisitDate: '2026-12-01T00:00:00.000Z',
            lastVisitDate: '2026-12-20T09:00:00.000Z',
            visitCount: 2,
            statusBadge: 'RETURNING',
            lastDoctor: { id: 'doc-1', name: 'Dr. Rohan Mehta' },
            activeTreatmentPlans: [],
            totalBilledPaise: 0,
            totalPaidPaise: 0,
            outstandingBalancePaise: 0,
            historyTimeline: [],
          },
          attachments: [],
        });
      }
      if (url.startsWith('/api/patients')) {
        return jsonResponse({ items: [], total: 0 });
      }
      if (url.startsWith('/api/visits')) {
        return jsonResponse({ visits: [], flaggedVisits: [] });
      }
      if (url.startsWith('/api/appointments')) {
        return jsonResponse({
          dateIST: '2026-12-20',
          todayCount: 0,
          overdueCount: 0,
          upcomingCount: 0,
          appointments: [],
        });
      }
      if (url.startsWith('/api/pharmacy/summary')) {
        return jsonResponse(summary);
      }
      if (url.startsWith('/api/pharmacy/medicines')) {
        return jsonResponse({ medicines: [sampleMedicine] });
      }
      if (url.startsWith('/api/pharmacy/patients/pat-1/prescriptions')) {
        return jsonResponse({ prescriptions });
      }
      if (url.startsWith('/api/pharmacy/dispenses') && method === 'GET') {
        return jsonResponse({ dispenses, total: dispenses.length, page: 1, limit: 15 });
      }
      if (url === '/api/pharmacy/dispenses' && method === 'POST') {
        const created: MedicineDispenseRecord = {
          id: 'disp-1',
          dispenseNo: 'DISP/2026-27/0001',
          financialYear: '2026-27',
          patientId: 'pat-1',
          visitId: 'visit-1',
          doctorId: 'doc-1',
          invoiceId: 'inv-disp-1',
          invoiceRef: 'INV/2026-27/0050',
          invoiceStatus: 'finalized',
          paymentStatus: 'PAID',
          items: [
            {
              medicineId: 'med-1',
              name: 'Paracetamol 650mg Tablet',
              batchNo: 'PCM-26A',
              expiryDateIST: '2028-02-01',
              unit: 'tablet',
              quantity: 2,
              unitPricePaise: 500,
              discountPaise: 0,
              taxPct: 5,
              taxPaise: 50,
              amountPaise: 1050,
            },
          ],
          subtotalPaise: 1000,
          discountPaise: 0,
          taxPaise: 50,
          totalPaise: 1050,
          status: 'dispensed',
          notes: '',
          dispensedBy: { id: 'user-1', name: 'Priya Nair' },
          patient: {
            id: 'pat-1',
            uhid: 'CL-2026-000101',
            name: 'Riya Kapoor',
            mobile: '+919811112233',
          },
          doctor: { id: 'doc-1', name: 'Dr. Rohan Mehta' },
          dispensedAt: '2026-12-20T10:00:00.000Z',
          dispensedDateIST: '2026-12-20',
          cancelledAt: null,
          cancelReason: '',
          createdAt: '2026-12-20T10:00:00.000Z',
        };
        dispenses = [created];
        summary.todayDispenseCount = 1;
        summary.todaySalesPaise = 1050;
        return jsonResponse(
          {
            dispense: created,
            invoice: {
              id: 'inv-disp-1',
              invoiceRef: 'INV/2026-27/0050',
              paymentStatus: 'PAID',
              status: 'finalized',
            },
            payment: {
              id: 'pay-disp-1',
              receiptNo: 'REC/2026-27/0090',
              amountPaise: 1050,
            },
            verificationPath: '/verify/tok-123456',
            qrDataUrl: null,
          },
          201,
        );
      }
      if (url === '/api/pharmacy/dispenses/disp-1/cancel' && method === 'POST') {
        dispenses = dispenses.map((d) =>
          d.id === 'disp-1' ? { ...d, status: 'cancelled', cancelReason: 'Returned item' } : d,
        );
        return jsonResponse({ dispense: dispenses[0] });
      }
      return jsonResponse({});
    });

    renderRoute('/reception?patientId=pat-1&tab=dispense', makeUser(['receptionist']));

    const panel = await screen.findByTestId('reception-dispense-panel');
    expect(await within(panel).findByText('Riya Kapoor')).toBeInTheDocument();
    expect(await within(panel).findByText(/ALLERGY ALERT: Penicillin/i)).toBeInTheDocument();

    // Load doctor's prescription into cart
    const loadRxBtn = await within(panel).findByRole('button', { name: 'Load Matched Medicines' });
    fireEvent.click(loadRxBtn);

    // Update qty from 1 to 2 -> subtotal ₹10 + 5% GST = ₹10.50
    const qtyInput = await within(panel).findByLabelText('Qty');
    fireEvent.change(qtyInput, { target: { value: '2' } });
    expect(within(panel).getAllByText('₹10.50').length).toBeGreaterThanOrEqual(2);
    expect(within(panel).getByTestId('dispense-submit-btn')).toHaveTextContent('₹10.50');

    // Checkout and collect
    const checkoutBtn = within(panel).getByTestId('dispense-submit-btn');
    fireEvent.click(checkoutBtn);

    const successCard = await within(panel).findByTestId('dispense-success-card');
    expect(within(successCard).getByText('DISP/2026-27/0001')).toBeInTheDocument();
    expect(within(successCard).getByRole('link', { name: /Receipt PDF/i })).toHaveAttribute(
      'href',
      '/api/payments/pay-disp-1/receipt',
    );
    expect(within(successCard).getByRole('link', { name: /Invoice PDF/i })).toHaveAttribute(
      'href',
      '/api/invoices/inv-disp-1/pdf',
    );

    // Open Cancel & Restock modal and test Escape / Confirm
    const cancelBtn = await within(panel).findByRole('button', { name: 'Cancel & Restock' });
    fireEvent.click(cancelBtn);
    const modal = await screen.findByTestId('cancel-dispense-modal');
    fireEvent.change(within(modal).getByLabelText(/Cancellation \/ return reason/i), {
      target: { value: 'Returned unopened strip' },
    });
    fireEvent.click(within(modal).getByRole('button', { name: 'Confirm Cancel & Restock' }));

    await waitFor(() => {
      expect(fetchSpy).toHaveBeenCalledWith(
        '/api/pharmacy/dispenses/disp-1/cancel',
        expect.objectContaining({ method: 'POST' }),
      );
    });
  });

  it('allows Admin to add medicines & adjust stock on /admin/services and blocks Doctor (X1)', async () => {
    let medicines: MedicineRecord[] = [sampleMedicine];

    vi.spyOn(globalThis, 'fetch').mockImplementation((input, init) => {
      const url =
        typeof input === 'string' ? input : input instanceof Request ? input.url : input.toString();
      const method = (init?.method ?? 'GET').toUpperCase();

      if (url === '/api/settings' || url.startsWith('/api/settings/public')) {
        return jsonResponse({
          settings: {
            id: 's1',
            name: 'Arogya Outpatient Clinic',
            invoicePrefix: 'INV',
            receiptPrefix: 'REC',
            singleConsultationPerDoctor: true,
            showcasePublic: false,
          },
        });
      }
      if (url.startsWith('/api/services')) {
        return jsonResponse({ services: [] });
      }
      if (url.startsWith('/api/payments')) {
        return jsonResponse({ payments: [], total: 0 });
      }
      if (url.startsWith('/api/invoices')) {
        return jsonResponse({ invoices: [], total: 0 });
      }
      if (url.startsWith('/api/pharmacy/medicines') && method === 'GET') {
        return jsonResponse({ medicines });
      }
      if (url === '/api/pharmacy/medicines' && method === 'POST') {
        const added: MedicineRecord = {
          ...sampleMedicine,
          id: 'med-2',
          name: 'Cetirizine 10mg Tablet',
          genericName: 'Cetirizine',
          batchNo: 'CET-26Z',
          stockQty: 25,
          mrpPaise: 450,
          taxPct: 5,
        };
        medicines = [...medicines, added];
        return jsonResponse({ medicine: added }, 201);
      }
      if (url === '/api/pharmacy/medicines/med-1' && method === 'PATCH') {
        medicines = medicines.map((m) =>
          m.id === 'med-1' ? { ...m, stockQty: m.stockQty + 10 } : m,
        );
        return jsonResponse({ medicine: medicines[0] });
      }
      return jsonResponse({});
    });

    // Doctor blocked from /admin/services (X1)
    const docView = renderRoute('/admin/services', makeUser(['doctor'], 'doc-1', 'Dr. Mehta'));
    expect(await screen.findByText('Access denied')).toBeInTheDocument();
    docView.unmount();

    // Admin manages medicines
    renderRoute('/admin/services', makeUser(['admin'], 'admin-1', 'Clinic Owner'));
    const invSection = await screen.findByTestId('medicine-inventory-section');
    expect(await within(invSection).findByText('Paracetamol 650mg Tablet')).toBeInTheDocument();

    fireEvent.click(within(invSection).getByLabelText('Add 10 stock for Paracetamol 650mg Tablet'));
    await waitFor(() => {
      expect(within(invSection).getByText('50')).toBeInTheDocument();
    });

    fireEvent.click(within(invSection).getByRole('button', { name: 'Add Medicine' }));
    fireEvent.change(within(invSection).getByLabelText(/Medicine Name \*/i), {
      target: { value: 'Cetirizine 10mg Tablet' },
    });
    fireEvent.change(within(invSection).getByLabelText(/MRP \(₹\)/i), {
      target: { value: '4.50' },
    });
    fireEvent.click(within(invSection).getByRole('button', { name: 'Save Medicine' }));

    expect(await within(invSection).findByText('Cetirizine 10mg Tablet')).toBeInTheDocument();
  });

  it('resets dispense state when switching patients and enforces pre-tax discount, draft-payment, and ₹0 gating', async () => {
    const highValueMed: MedicineRecord = {
      ...sampleMedicine,
      id: 'med-100',
      name: 'Augmentin 625 Duo Tablet',
      mrpPaise: 10000,
      taxPct: 10,
      stockQty: 20,
    };

    const postedBodies: Array<Record<string, unknown>> = [];

    vi.spyOn(globalThis, 'fetch').mockImplementation((input, init) => {
      const url =
        typeof input === 'string' ? input : input instanceof Request ? input.url : input.toString();
      const method = (init?.method ?? 'GET').toUpperCase();

      if (url.startsWith('/api/settings/public') || url === '/api/settings') {
        return jsonResponse({
          settings: {
            id: 's1',
            name: 'Arogya Outpatient Clinic',
            address: '',
            phone: '',
            registrationNo: 'KMC-01',
            gstin: '',
            invoicePrefix: 'INV',
            receiptPrefix: 'REC',
            singleConsultationPerDoctor: true,
            showcasePublic: false,
          },
        });
      }
      if (url.startsWith('/api/users/doctors')) {
        return jsonResponse({
          doctors: [{ id: 'doc-1', name: 'Dr. Rohan Mehta', speciality: 'General Medicine' }],
        });
      }
      if (url.startsWith('/api/patients/pat-1') && !url.includes('/prescriptions')) {
        return jsonResponse({
          patient: {
            id: 'pat-1',
            uhid: 'CL-2026-000101',
            name: 'Riya Kapoor',
            gender: 'female',
            displayAgeYears: 28,
            mobile: '+919811112233',
            altMobile: '',
            email: '',
            address: { line: '', city: '', pin: '' },
            bloodGroup: 'O+',
            emergencyContact: { name: '', relation: '', mobile: '' },
            referredBy: '',
            idProof: { type: null, last4: '' },
            allergies: [],
            chronicConditions: [],
            otherMedications: [],
            otherTreatments: [],
            consent: { given: true, givenAt: '2026-12-01T00:00:00.000Z', recordedBy: 'Priya' },
            photoUrl: null,
            createdAt: '2026-12-01T00:00:00.000Z',
          },
          summary: {
            firstVisitDate: null,
            lastVisitDate: null,
            visitCount: 1,
            statusBadge: 'NEW',
            lastDoctor: { id: 'doc-1', name: 'Dr. Rohan Mehta' },
            activeTreatmentPlans: [],
            totalBilledPaise: 0,
            totalPaidPaise: 0,
            outstandingBalancePaise: 0,
            historyTimeline: [],
          },
          attachments: [],
        });
      }
      if (url.startsWith('/api/patients/pat-2') && !url.includes('/prescriptions')) {
        return jsonResponse({
          patient: {
            id: 'pat-2',
            uhid: 'CL-2026-000102',
            name: 'Vikram Nair',
            gender: 'male',
            displayAgeYears: 40,
            mobile: '+919822223344',
            altMobile: '',
            email: '',
            address: { line: '', city: '', pin: '' },
            bloodGroup: 'B+',
            emergencyContact: { name: '', relation: '', mobile: '' },
            referredBy: '',
            idProof: { type: null, last4: '' },
            allergies: [],
            chronicConditions: [],
            otherMedications: [],
            otherTreatments: [],
            consent: { given: true, givenAt: '2026-12-01T00:00:00.000Z', recordedBy: 'Priya' },
            photoUrl: null,
            createdAt: '2026-12-01T00:00:00.000Z',
          },
          summary: {
            firstVisitDate: null,
            lastVisitDate: null,
            visitCount: 0,
            statusBadge: 'NEW',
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
      if (url.startsWith('/api/patients?')) {
        return jsonResponse({
          items: url.includes('Vikram')
            ? [
                {
                  id: 'pat-2',
                  uhid: 'CL-2026-000102',
                  name: 'Vikram Nair',
                  gender: 'male',
                  displayAgeYears: 40,
                  mobile: '+919822223344',
                  allergies: [],
                  statusBadge: 'NEW',
                  outstandingBalancePaise: 0,
                },
              ]
            : [],
          total: url.includes('Vikram') ? 1 : 0,
        });
      }
      if (url.startsWith('/api/visits')) {
        return jsonResponse({ visits: [], flaggedVisits: [] });
      }
      if (url.startsWith('/api/appointments')) {
        return jsonResponse({
          dateIST: '2026-12-20',
          todayCount: 0,
          overdueCount: 0,
          upcomingCount: 0,
          appointments: [],
        });
      }
      if (url.startsWith('/api/pharmacy/summary')) {
        return jsonResponse({
          dateIST: '2026-12-20',
          todayDispenseCount: 0,
          todaySalesPaise: 0,
          activeMedicineCount: 1,
          lowStockCount: 0,
          expiredCount: 0,
          expiringSoonCount: 0,
        });
      }
      if (url.startsWith('/api/pharmacy/medicines')) {
        return jsonResponse({ medicines: [highValueMed] });
      }
      if (url.startsWith('/api/pharmacy/patients/pat-1/prescriptions')) {
        return jsonResponse({
          prescriptions: [
            {
              visitId: 'visit-pat-1',
              visitDate: '2026-12-20T09:30:00.000Z',
              doctorId: 'doc-1',
              doctorName: 'Dr. Rohan Mehta',
              lines: [
                {
                  drug: 'Augmentin 625',
                  dose: '1 tab',
                  frequency: 'BD',
                  duration: '5 days',
                  matchedMedicine: highValueMed,
                },
              ],
            },
          ],
        });
      }
      if (url.startsWith('/api/pharmacy/patients/pat-2/prescriptions')) {
        return jsonResponse({ prescriptions: [] });
      }
      if (url.startsWith('/api/pharmacy/dispenses') && method === 'GET') {
        return jsonResponse({ dispenses: [], total: 0, page: 1, limit: 15 });
      }
      if (url === '/api/pharmacy/dispenses' && method === 'POST') {
        postedBodies.push(JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>);
        return jsonResponse(
          {
            dispense: {
              id: 'disp-2',
              dispenseNo: 'DISP/2026-27/0002',
              financialYear: '2026-27',
              patientId: 'pat-2',
              visitId: null,
              doctorId: null,
              invoiceId: 'inv-disp-2',
              invoiceRef: 'INV/2026-27/0051',
              invoiceStatus: 'finalized',
              paymentStatus: 'PAID',
              items: [],
              subtotalPaise: 10000,
              discountPaise: 10000,
              taxPaise: 0,
              totalPaise: 0,
              status: 'dispensed',
              notes: '',
              dispensedBy: { id: 'user-1', name: 'Priya Nair' },
              patient: {
                id: 'pat-2',
                uhid: 'CL-2026-000102',
                name: 'Vikram Nair',
                mobile: '+919822223344',
              },
              doctor: null,
              dispensedAt: '2026-12-20T10:00:00.000Z',
              dispensedDateIST: '2026-12-20',
              cancelledAt: null,
              cancelReason: '',
              createdAt: '2026-12-20T10:00:00.000Z',
            },
            invoice: {
              id: 'inv-disp-2',
              invoiceRef: 'INV/2026-27/0051',
              paymentStatus: 'PAID',
              status: 'finalized',
            },
            payment: null,
            verificationPath: '/verify/tok-zero',
            qrDataUrl: null,
          },
          201,
        );
      }
      return jsonResponse({});
    });

    renderRoute('/reception?patientId=pat-1&tab=dispense', makeUser(['receptionist']));
    const panel = await screen.findByTestId('reception-dispense-panel');
    expect(await within(panel).findByText('Riya Kapoor')).toBeInTheDocument();

    // Load pat-1 prescription (sets selectedVisitId='visit-pat-1' and adds item to cart)
    fireEvent.click(await within(panel).findByRole('button', { name: 'Load Matched Medicines' }));
    expect(within(panel).getByLabelText('Qty')).toBeInTheDocument();

    // Search and switch to pat-2 via Reception patient search, then return to Medicine Counter (M)
    const searchInput = screen.getByLabelText('Name, +91 mobile, or CL-ID (/)');
    fireEvent.change(searchInput, { target: { value: 'Vikram' } });
    const switchBtn = await screen.findByRole('button', { name: /Vikram Nair/i });
    fireEvent.click(switchBtn);
    fireEvent.click(screen.getByRole('tab', { name: /Medicine Counter/i }));

    const switchedPanel = await screen.findByTestId('reception-dispense-panel');
    expect(await within(switchedPanel).findByText('Vikram Nair')).toBeInTheDocument();
    // State from pat-1 (cart item) must be reset cleanly
    expect(within(switchedPanel).queryByLabelText('Qty')).toBeNull();

    // Add ₹100 + 10% GST item (₹110 grand total)
    fireEvent.click(
      await within(switchedPanel).findByRole('button', {
        name: 'Add Augmentin 625 Duo Tablet to dispense cart',
      }),
    );

    // Pre-tax overall discount bound: ₹105 exceeds ₹100 pre-tax net (though < ₹110 post-tax)
    const billDiscInput = within(switchedPanel).getByLabelText(/Overall bill discount/i);
    fireEvent.change(billDiscInput, { target: { value: '105' } });
    expect(within(switchedPanel).getByText(/exceeds pre-tax subtotal/i)).toBeInTheDocument();
    expect(within(switchedPanel).getByTestId('dispense-submit-btn')).toBeDisabled();

    // Reset bill discount and uncheck Finalize -> Collect Now disables and unchecks
    fireEvent.change(billDiscInput, { target: { value: '0' } });
    const finalizeCheckbox = within(switchedPanel).getByLabelText(
      /Finalize medicine invoice immediately/i,
    );
    const collectCheckbox = within(switchedPanel).getByLabelText(/Collect payment at counter now/i);
    fireEvent.click(finalizeCheckbox);
    expect(collectCheckbox).not.toBeChecked();
    expect(collectCheckbox).toBeDisabled();

    // Re-check Finalize and apply 100% line discount -> ₹0 grand total hides payment & keeps Save enabled
    fireEvent.click(finalizeCheckbox);
    fireEvent.change(within(switchedPanel).getByLabelText('Disc (₹)'), {
      target: { value: '100' },
    });
    expect(collectCheckbox).toBeDisabled();
    const submitBtn = within(switchedPanel).getByTestId('dispense-submit-btn');
    expect(submitBtn).toBeEnabled();
    expect(submitBtn).toHaveTextContent('Dispense & Save Bill');

    fireEvent.click(submitBtn);
    await waitFor(() => expect(postedBodies).toHaveLength(1));
    expect(postedBodies[0]?.patientId).toBe('pat-2');
    expect(postedBodies[0]?.visitId).toBeUndefined();
    expect(postedBodies[0]?.payment).toBeUndefined();
  });
});
