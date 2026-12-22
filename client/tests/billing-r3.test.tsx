import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { AppRoutes } from '../src/App';
import { AuthContext, type AuthContextValue } from '../src/features/auth/authContextStore';
import type { AuthUser, Role } from '../src/types/auth';
import type {
  InstallmentPlanRecord,
  InvoiceRecord,
  PaymentRecord,
  ServiceRecord,
} from '../src/types/billing';

function makeUser(roles: Role[], id = 'user-1', name = 'Priya Nair'): AuthUser {
  return {
    id,
    name,
    email: `${roles[0]}@clinic.local`,
    mobile: '+919800000003',
    roles,
    doctorProfile: roles.includes('doctor')
      ? {
          speciality: 'General Medicine',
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

function renderRoute(user: AuthUser, initialEntry: string) {
  const qc = new QueryClient({
    defaultOptions: { queries: { retry: false } },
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
    updatedAt: '2026-12-07T00:00:00.000Z',
  },
};

describe('Phase 6 Client: Payments, Installments, Overdue Links, Doctor Read-Only & Admin Services (R3, X1)', () => {
  beforeEach(() => {
    window.localStorage.clear();
    document.cookie = 'clinic_csrf_token=test-csrf.sig';
    vi.restoreAllMocks();
  });

  it('supports P shortcut, overdue tel/wa.me links, invoice creation, installment plan, payment recording, overpayment guard, and reversal request', async () => {
    const services: ServiceRecord[] = [
      {
        id: 'svc-1',
        name: 'Root Canal Package',
        category: 'Dental',
        defaultPricePaise: 1200000,
        taxPct: 0,
        isActive: true,
        createdAt: '2026-12-01T00:00:00.000Z',
        updatedAt: '2026-12-01T00:00:00.000Z',
      },
    ];

    const invoices: InvoiceRecord[] = [];
    const payments: PaymentRecord[] = [];
    const installmentPlans: InstallmentPlanRecord[] = [];

    const patientSummaryObj = {
      id: 'pat-1',
      uhid: 'CL-2026-000101',
      name: 'Kavya Sharma',
      mobile: '+919845011223',
    };

    vi.spyOn(globalThis, 'fetch').mockImplementation((input, init) => {
      const url =
        typeof input === 'string' ? input : input instanceof Request ? input.url : input.toString();
      const method = init?.method ?? 'GET';

      if (url.startsWith('/api/settings')) return jsonResponse(SETTINGS_PAYLOAD);
      if (url === '/api/users/doctors') return jsonResponse({ doctors: [] });
      if (url.startsWith('/api/visits')) {
        return jsonResponse({ date: '2026-12-07', visits: [], flaggedVisits: [] });
      }
      if (url.startsWith('/api/patients?')) {
        return jsonResponse({
          items: [
            {
              ...patientSummaryObj,
              gender: 'female',
              dob: null,
              ageYears: 34,
              displayAgeYears: 34,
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
              consent: { given: true, givenAt: '2026-12-01T00:00:00.000Z', recordedBy: 'Priya' },
              initialChiefComplaint: '',
              createdAt: '2026-12-01T00:00:00.000Z',
              updatedAt: '2026-12-01T00:00:00.000Z',
              visitCount: 1,
              statusBadge: 'RETURNING',
              lastVisitDate: null,
              lastDoctorName: null,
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
            ...patientSummaryObj,
            gender: 'female',
            dob: null,
            ageYears: 34,
            displayAgeYears: 34,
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
            totalBilledPaise: invoices.reduce((s, i) => s + i.totalPaise, 0),
            totalPaidPaise: payments.reduce((s, p) => s + p.amountPaise, 0),
            outstandingBalancePaise: invoices.reduce((s, i) => s + i.balancePaise, 0),
            historyTimeline: [],
          },
          attachments: [],
        });
      }
      if (url.startsWith('/api/services')) return jsonResponse({ services });
      if (url === '/api/payments/summary') {
        const cash = payments
          .filter((p) => p.mode === 'cash')
          .reduce((s, p) => s + p.amountPaise, 0);
        const upi = payments.filter((p) => p.mode === 'upi').reduce((s, p) => s + p.amountPaise, 0);
        return jsonResponse({
          dateIST: '2026-12-07',
          todayTotalPaise: cash + upi,
          todayCount: payments.length,
          todayReversalCount: 0,
          byMode: { cash, upi, card: 0, bank_transfer: 0, cheque: 0 },
          totalOutstandingPaise: invoices.reduce((s, i) => s + i.balancePaise, 0),
          pendingReversalCount: payments.filter((p) => p.reversalRequestStatus === 'pending')
            .length,
        });
      }
      if (url === '/api/payments/overdue') {
        return jsonResponse({
          dateIST: '2026-12-07',
          items: [
            {
              installmentPlanId: 'plan-old',
              scheduleItemId: 'sch-old',
              sequence: 1,
              dueDateIST: '2026-12-01',
              daysOverdue: 6,
              amountPaise: 200000,
              paidPaise: 0,
              remainingPaise: 200000,
              invoiceId: 'inv-old',
              invoiceRef: 'DRAFT-OLD001',
              patientId: 'pat-1',
              patientName: 'Kavya Sharma',
              patientUhid: 'CL-2026-000101',
              patientMobile: '+919845011223',
            },
          ],
        });
      }
      if (url.startsWith('/api/invoices') && method === 'GET') {
        return jsonResponse({ invoices, total: invoices.length, page: 1, limit: 50 });
      }
      if (url.startsWith('/api/payments?') && method === 'GET') {
        return jsonResponse({ payments, total: payments.length, page: 1, limit: 100 });
      }
      if (url.startsWith('/api/installments') && method === 'GET') {
        return jsonResponse({ installmentPlans });
      }
      if (url === '/api/invoices' && method === 'POST') {
        const body = JSON.parse(String(init?.body)) as {
          items: Array<{
            serviceId?: string;
            description: string;
            quantity: number;
            ratePaise: number;
          }>;
        };
        const totalPaise = body.items.reduce((s, i) => s + i.quantity * i.ratePaise, 0);
        const created: InvoiceRecord = {
          id: 'inv-1',
          invoiceNo: null,
          invoiceRef: 'DRAFT-000001',
          financialYear: '2026-27',
          patientId: 'pat-1',
          visitId: null,
          planId: null,
          doctorId: null,
          items: body.items.map((i) => ({
            serviceId: i.serviceId ?? null,
            description: i.description,
            quantity: i.quantity,
            ratePaise: i.ratePaise,
            discountPaise: 0,
            taxPct: 0,
            taxPaise: 0,
            amountPaise: i.quantity * i.ratePaise,
          })),
          subtotalPaise: totalPaise,
          discountPaise: 0,
          taxPaise: 0,
          totalPaise,
          paidPaise: 0,
          balancePaise: totalPaise,
          paymentStatus: 'DUE',
          notes: '',
          status: 'draft',
          finalizedAt: null,
          hasInstallmentPlan: false,
          patient: patientSummaryObj,
          doctor: null,
          createdAt: '2026-12-07T09:00:00.000Z',
          updatedAt: '2026-12-07T09:00:00.000Z',
        };
        invoices.push(created);
        return jsonResponse({ invoice: created }, 201);
      }
      if (url === '/api/invoices/inv-1' && method === 'PATCH') {
        const body = JSON.parse(String(init?.body)) as {
          items: Array<{
            serviceId?: string;
            description: string;
            quantity: number;
            ratePaise: number;
          }>;
        };
        const inv = invoices[0]!;
        inv.items = body.items.map((i) => ({
          serviceId: i.serviceId ?? null,
          description: i.description,
          quantity: i.quantity,
          ratePaise: i.ratePaise,
          discountPaise: 0,
          taxPct: 0,
          taxPaise: 0,
          amountPaise: i.quantity * i.ratePaise,
        }));
        inv.totalPaise = inv.items.reduce((s, i) => s + i.amountPaise, 0);
        inv.balancePaise = inv.totalPaise - inv.paidPaise;
        return jsonResponse({ invoice: inv });
      }
      if (url === '/api/installments' && method === 'POST') {
        const body = JSON.parse(String(init?.body)) as {
          invoiceId: string;
          downPaymentPaise: number;
          numberOfInstallments: number;
          frequency: 'monthly' | 'weekly' | 'custom';
        };
        const inv = invoices[0]!;
        inv.hasInstallmentPlan = true;
        inv.paidPaise = body.downPaymentPaise;
        inv.balancePaise = inv.totalPaise - inv.paidPaise;
        inv.paymentStatus = 'PARTLY PAID';

        const downPayment: PaymentRecord = {
          id: 'pay-down-1',
          receiptNo: 'REC/2026-27/0001',
          financialYear: '2026-27',
          invoiceId: inv.id,
          invoiceRef: inv.invoiceRef,
          patientId: 'pat-1',
          patient: patientSummaryObj,
          amountPaise: body.downPaymentPaise,
          mode: 'cash',
          reference: '',
          note: 'Installment plan down payment',
          receivedBy: { id: 'user-1', name: 'Priya Nair' },
          paidAt: '2026-12-07T09:10:00.000Z',
          paidDateIST: '2026-12-07',
          reversalOf: null,
          isReversal: false,
          isReversed: false,
          reversedByPaymentId: null,
          reversalReason: '',
          approvedBy: null,
          reversalRequestStatus: 'none',
          reversalRequestedByName: null,
          reversalRequestedAt: null,
          reversalRequestReason: '',
          reversalRejectionReason: '',
          receiptPdfUrl: '/api/files/signed/tok',
          createdAt: '2026-12-07T09:10:00.000Z',
        };
        payments.push(downPayment);

        const plan: InstallmentPlanRecord = {
          id: 'plan-1',
          invoiceId: inv.id,
          invoiceRef: inv.invoiceRef,
          invoiceTotalPaise: inv.totalPaise,
          invoicePaidPaise: inv.paidPaise,
          invoiceBalancePaise: inv.balancePaise,
          patientId: 'pat-1',
          patient: patientSummaryObj,
          totalPaise: inv.totalPaise,
          downPaymentPaise: body.downPaymentPaise,
          frequency: body.frequency,
          schedule: [1, 2, 3, 4].map((seq) => ({
            id: `sch-${seq}`,
            sequence: seq,
            dueDate: `2027-0${seq}-07T00:00:00.000Z`,
            dueDateIST: `2027-0${seq}-07`,
            amountPaise: 200000,
            paidPaise: 0,
            remainingPaise: 200000,
            status: 'Pending',
          })),
          createdAt: '2026-12-07T09:10:00.000Z',
          updatedAt: '2026-12-07T09:10:00.000Z',
        };
        installmentPlans.push(plan);
        return jsonResponse(
          { installmentPlan: plan, downPaymentReceipt: downPayment, invoice: inv },
          201,
        );
      }
      if (url === '/api/payments' && method === 'POST') {
        const body = JSON.parse(String(init?.body)) as {
          invoiceId: string;
          amountPaise: number;
          mode: PaymentRecord['mode'];
        };
        const inv = invoices[0]!;
        inv.paidPaise += body.amountPaise;
        inv.balancePaise = inv.totalPaise - inv.paidPaise;
        const pay: PaymentRecord = {
          id: 'pay-2',
          receiptNo: 'REC/2026-27/0002',
          financialYear: '2026-27',
          invoiceId: inv.id,
          invoiceRef: inv.invoiceRef,
          patientId: 'pat-1',
          patient: patientSummaryObj,
          amountPaise: body.amountPaise,
          mode: body.mode,
          reference: '',
          note: '',
          receivedBy: { id: 'user-1', name: 'Priya Nair' },
          paidAt: '2026-12-07T09:20:00.000Z',
          paidDateIST: '2026-12-07',
          reversalOf: null,
          isReversal: false,
          isReversed: false,
          reversedByPaymentId: null,
          reversalReason: '',
          approvedBy: null,
          reversalRequestStatus: 'none',
          reversalRequestedByName: null,
          reversalRequestedAt: null,
          reversalRequestReason: '',
          reversalRejectionReason: '',
          receiptPdfUrl: '/api/files/signed/tok2',
          createdAt: '2026-12-07T09:20:00.000Z',
        };
        payments.push(pay);
        const plan = installmentPlans[0]!;
        plan.schedule[0]!.paidPaise = 200000;
        plan.schedule[0]!.remainingPaise = 0;
        plan.schedule[0]!.status = 'Paid';
        return jsonResponse({ payment: pay, invoice: inv, installmentPlan: plan }, 201);
      }
      if (url.endsWith('/request-reversal') && method === 'POST') {
        const body = JSON.parse(String(init?.body)) as { reason: string };
        payments[1]!.reversalRequestStatus = 'pending';
        payments[1]!.reversalRequestReason = body.reason;
        return jsonResponse({ payment: payments[1] });
      }
      return jsonResponse({});
    });

    renderRoute(makeUser(['receptionist']), '/reception');

    // Shortcut 'p' switches to Payments tab
    fireEvent.keyDown(window, { key: 'p' });
    expect(await screen.findByText('Overdue Installments')).toBeInTheDocument();

    // Overdue list renders tel: and wa.me links
    const callLink = await screen.findByRole('link', { name: 'Call' });
    expect(callLink).toHaveAttribute('href', 'tel:+919845011223');
    const waLink = screen.getByRole('link', { name: 'WhatsApp Reminder' });
    expect(waLink.getAttribute('href')).toMatch(/^https:\/\/wa\.me\/919845011223\?text=/);

    // Click patient name in overdue list to select patient
    fireEvent.click(screen.getByRole('button', { name: 'Kavya Sharma' }));
    expect(await screen.findByText(/Billing for Kavya Sharma/)).toBeInTheDocument();

    // Create Draft Invoice: blank rate on custom line is rejected instead of submitting ₹0
    fireEvent.click(screen.getByRole('button', { name: 'New Draft Invoice' }));
    fireEvent.change(screen.getByLabelText('Description 1'), {
      target: { value: 'Custom Item' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Create Draft Invoice' }));
    expect(await screen.findByText(/Enter a valid rate in ₹/)).toBeInTheDocument();

    // Select from price list (₹12,000) and create
    fireEvent.change(screen.getByLabelText('Price list item 1'), { target: { value: 'svc-1' } });
    fireEvent.click(screen.getByRole('button', { name: 'Create Draft Invoice' }));

    const invCard = await screen.findByTestId('invoice-card-inv-1');
    expect(within(invCard).getByText('DRAFT-000001')).toBeInTheDocument();
    expect(within(invCard).getByText('DUE')).toBeInTheDocument();

    // Draft invoice edit: add a line and remove it, then save
    fireEvent.click(within(invCard).getByRole('button', { name: 'Edit Draft' }));
    fireEvent.click(within(invCard).getByRole('button', { name: 'Add custom line' }));
    expect(within(invCard).getByLabelText('Edit description 2')).toBeInTheDocument();
    fireEvent.click(within(invCard).getByRole('button', { name: 'Remove edit line 2' }));
    fireEvent.click(within(invCard).getByRole('button', { name: 'Save Draft Changes' }));
    await waitFor(() =>
      expect(within(invCard).queryByRole('button', { name: 'Save Draft Changes' })).toBeNull(),
    );

    // Set up ₹4,000 down payment + 4 monthly installments (and verify custom date selector renders)
    fireEvent.click(within(invCard).getByRole('button', { name: 'Set Up Installments' }));
    fireEvent.change(within(invCard).getByLabelText('Frequency'), {
      target: { value: 'custom' },
    });
    expect(within(invCard).getByText('Due #4')).toBeInTheDocument();
    fireEvent.change(within(invCard).getByLabelText('Frequency'), {
      target: { value: 'monthly' },
    });
    fireEvent.change(within(invCard).getByLabelText('Down payment (₹)'), {
      target: { value: '4000' },
    });
    fireEvent.click(within(invCard).getByRole('button', { name: 'Create Schedule' }));

    await waitFor(() => expect(within(invCard).getByText('REC/2026-27/0001')).toBeInTheDocument());
    expect(within(invCard).getByText('PARTLY PAID')).toBeInTheDocument();

    // Record Payment: test overpayment blocked client-side, then pay ₹2,000
    fireEvent.click(within(invCard).getByRole('button', { name: 'Record Payment' }));
    fireEvent.change(within(invCard).getByLabelText('Amount (₹)'), { target: { value: '9000' } });
    fireEvent.click(within(invCard).getByRole('button', { name: 'Confirm Payment' }));
    expect(
      await within(invCard).findByText(/Payment cannot exceed remaining balance/),
    ).toBeInTheDocument();

    fireEvent.change(within(invCard).getByLabelText('Amount (₹)'), { target: { value: '2000' } });
    fireEvent.click(within(invCard).getByRole('button', { name: 'Confirm Payment' }));

    await waitFor(() => expect(within(invCard).getByText('REC/2026-27/0002')).toBeInTheDocument());
    const row1 = within(invCard).getByTestId('installment-row-1');
    expect(within(row1).getByText('Paid')).toBeInTheDocument();

    // Receipt PDF link present
    const receiptLinks = within(invCard).getAllByRole('link', { name: 'Receipt PDF' });
    expect(receiptLinks[1]).toHaveAttribute('href', '/api/payments/pay-2/receipt');

    // Request reversal on pay-2
    const reversalBtns = within(invCard).getAllByRole('button', { name: 'Request Reversal' });
    fireEvent.click(reversalBtns[1]!);
    fireEvent.change(within(invCard).getByPlaceholderText(/Reason for reversal/), {
      target: { value: 'Wrong mode entered' },
    });
    fireEvent.click(within(invCard).getByRole('button', { name: 'Submit Request' }));
    await waitFor(() => expect(within(invCard).getByText('Reversal Pending')).toBeInTheDocument());
  });

  it('allows Admin to manage Service price list and approve payment reversals, while blocking Receptionist from /admin/services (X1)', async () => {
    const services: ServiceRecord[] = [];
    const pendingPayments: PaymentRecord[] = [
      {
        id: 'pay-pend-1',
        receiptNo: 'REC/2026-27/0005',
        financialYear: '2026-27',
        invoiceId: 'inv-1',
        invoiceRef: 'DRAFT-000001',
        patientId: 'pat-1',
        patient: {
          id: 'pat-1',
          uhid: 'CL-2026-000101',
          name: 'Kavya Sharma',
          mobile: '+919845011223',
        },
        amountPaise: 50000,
        mode: 'upi',
        reference: 'UPI-99',
        note: '',
        receivedBy: { id: 'rec-1', name: 'Priya Nair' },
        paidAt: '2026-12-07T10:00:00.000Z',
        paidDateIST: '2026-12-07',
        reversalOf: null,
        isReversal: false,
        isReversed: false,
        reversedByPaymentId: null,
        reversalReason: '',
        approvedBy: null,
        reversalRequestStatus: 'pending',
        reversalRequestedByName: 'Priya Nair',
        reversalRequestedAt: '2026-12-07T10:05:00.000Z',
        reversalRequestReason: 'Duplicate payment',
        reversalRejectionReason: '',
        receiptPdfUrl: null,
        createdAt: '2026-12-07T10:00:00.000Z',
      },
    ];

    vi.spyOn(globalThis, 'fetch').mockImplementation((input, init) => {
      const url =
        typeof input === 'string' ? input : input instanceof Request ? input.url : input.toString();
      const method = init?.method ?? 'GET';

      if (url.startsWith('/api/settings')) return jsonResponse(SETTINGS_PAYLOAD);
      if (url === '/api/services' && method === 'GET') return jsonResponse({ services });
      if (url === '/api/services' && method === 'POST') {
        const body = JSON.parse(String(init?.body)) as {
          name: string;
          category?: string;
          defaultPricePaise: number;
          taxPct: number;
        };
        const created: ServiceRecord = {
          id: 'svc-new',
          name: body.name,
          category: body.category ?? '',
          defaultPricePaise: body.defaultPricePaise,
          taxPct: body.taxPct,
          isActive: true,
          createdAt: '2026-12-07T10:00:00.000Z',
          updatedAt: '2026-12-07T10:00:00.000Z',
        };
        services.push(created);
        return jsonResponse({ service: created }, 201);
      }
      if (url.startsWith('/api/payments?reversalStatus=pending')) {
        return jsonResponse({
          payments: pendingPayments.filter((p) => p.reversalRequestStatus === 'pending'),
        });
      }
      if (url === '/api/payments/pay-pend-1/reverse' && method === 'POST') {
        pendingPayments[0]!.reversalRequestStatus = 'approved';
        return jsonResponse({ reversalPayment: pendingPayments[0] }, 201);
      }
      return jsonResponse({});
    });

    // Receptionist blocked from /admin/services
    const recView = renderRoute(makeUser(['receptionist']), '/admin/services');
    expect(await screen.findByText('Access denied')).toBeInTheDocument();
    recView.unmount();

    // Admin manages services and approves reversal
    renderRoute(makeUser(['admin'], 'adm-1', 'Ananya Admin'), '/admin/services');
    expect(
      await screen.findByText('REC/2026-27/0005 · Kavya Sharma (CL-2026-000101) · ₹500'),
    ).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Approve Reversal' }));
    await waitFor(() =>
      expect(screen.getByText('No pending payment reversal requests.')).toBeInTheDocument(),
    );

    fireEvent.change(screen.getByLabelText('Service name'), {
      target: { value: 'Physiotherapy Session' },
    });
    fireEvent.change(screen.getByLabelText('Default price (₹)'), { target: { value: '750' } });
    fireEvent.click(screen.getByRole('button', { name: 'Add service' }));

    expect(await screen.findByText('Physiotherapy Session')).toBeInTheDocument();
    expect(screen.getByText('₹750')).toBeInTheDocument();
  });

  it('wires Doctor slide-over Payments tab read-only to real invoices, installment schedule, and PDF receipts (D2, X1)', async () => {
    vi.spyOn(globalThis, 'fetch').mockImplementation((input) => {
      const url =
        typeof input === 'string' ? input : input instanceof Request ? input.url : input.toString();
      if (url.startsWith('/api/settings')) return jsonResponse(SETTINGS_PAYLOAD);
      if (url === '/api/users/doctors') {
        return jsonResponse({
          doctors: [
            {
              id: 'doc-1',
              name: 'Dr. Rohan Kulkarni',
              speciality: 'General Medicine',
              registrationNo: 'KMC-44219',
              allowSignatureOnBills: false,
            },
          ],
        });
      }
      if (url.startsWith('/api/visits')) {
        return jsonResponse({ date: '2026-12-07', visits: [], flaggedVisits: [] });
      }
      if (url === '/api/patients/pat-1') {
        return jsonResponse({
          patient: {
            id: 'pat-1',
            uhid: 'CL-2026-000101',
            name: 'Kavya Sharma',
            gender: 'female',
            dob: null,
            ageYears: 34,
            displayAgeYears: 34,
            mobile: '+919845011223',
            altMobile: '',
            email: '',
            address: { line: '', city: '', pin: '' },
            bloodGroup: 'B+',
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
            totalBilledPaise: 1200000,
            totalPaidPaise: 600000,
            outstandingBalancePaise: 600000,
            historyTimeline: [],
          },
          attachments: [],
        });
      }
      if (url.startsWith('/api/treatment-plans/patient/pat-1')) {
        return jsonResponse({ treatmentPlans: [] });
      }
      if (url.startsWith('/api/invoices?patientId=pat-1')) {
        return jsonResponse({
          invoices: [
            {
              id: 'inv-doc-1',
              invoiceNo: null,
              invoiceRef: 'DRAFT-DOC001',
              financialYear: '2026-27',
              patientId: 'pat-1',
              visitId: null,
              planId: null,
              doctorId: 'doc-1',
              items: [],
              subtotalPaise: 1200000,
              discountPaise: 0,
              taxPaise: 0,
              totalPaise: 1200000,
              paidPaise: 600000,
              balancePaise: 600000,
              paymentStatus: 'PARTLY PAID',
              notes: '',
              status: 'draft',
              finalizedAt: null,
              hasInstallmentPlan: true,
              patient: {
                id: 'pat-1',
                uhid: 'CL-2026-000101',
                name: 'Kavya Sharma',
                mobile: '+919845011223',
              },
              doctor: { id: 'doc-1', name: 'Dr. Rohan Kulkarni' },
              createdAt: '2026-12-07T09:00:00.000Z',
              updatedAt: '2026-12-07T09:00:00.000Z',
            },
          ],
        });
      }
      if (url.startsWith('/api/installments?patientId=pat-1')) {
        return jsonResponse({
          installmentPlans: [
            {
              id: 'plan-doc-1',
              invoiceId: 'inv-doc-1',
              invoiceRef: 'DRAFT-DOC001',
              invoiceTotalPaise: 1200000,
              invoicePaidPaise: 600000,
              invoiceBalancePaise: 600000,
              patientId: 'pat-1',
              patient: {
                id: 'pat-1',
                uhid: 'CL-2026-000101',
                name: 'Kavya Sharma',
                mobile: '+919845011223',
              },
              totalPaise: 1200000,
              downPaymentPaise: 400000,
              frequency: 'monthly',
              schedule: [
                {
                  id: 's1',
                  sequence: 1,
                  dueDate: '2027-01-07T00:00:00.000Z',
                  dueDateIST: '2027-01-07',
                  amountPaise: 200000,
                  paidPaise: 200000,
                  remainingPaise: 0,
                  status: 'Paid',
                },
                {
                  id: 's2',
                  sequence: 2,
                  dueDate: '2026-12-01T00:00:00.000Z',
                  dueDateIST: '2026-12-01',
                  amountPaise: 200000,
                  paidPaise: 0,
                  remainingPaise: 200000,
                  status: 'Overdue',
                },
              ],
              createdAt: '2026-12-07T09:00:00.000Z',
              updatedAt: '2026-12-07T09:00:00.000Z',
            },
          ],
        });
      }
      if (url.startsWith('/api/payments?patientId=pat-1')) {
        return jsonResponse({
          payments: [
            {
              id: 'pay-doc-1',
              receiptNo: 'REC/2026-27/0001',
              financialYear: '2026-27',
              invoiceId: 'inv-doc-1',
              invoiceRef: 'DRAFT-DOC001',
              patientId: 'pat-1',
              patient: {
                id: 'pat-1',
                uhid: 'CL-2026-000101',
                name: 'Kavya Sharma',
                mobile: '+919845011223',
              },
              amountPaise: 400000,
              mode: 'upi',
              reference: '',
              note: '',
              receivedBy: { id: 'rec-1', name: 'Priya Nair' },
              paidAt: '2026-12-07T09:00:00.000Z',
              paidDateIST: '2026-12-07',
              reversalOf: null,
              isReversal: false,
              isReversed: false,
              reversedByPaymentId: null,
              reversalReason: '',
              approvedBy: null,
              reversalRequestStatus: 'none',
              reversalRequestedByName: null,
              reversalRequestedAt: null,
              reversalRequestReason: '',
              reversalRejectionReason: '',
              receiptPdfUrl: null,
              createdAt: '2026-12-07T09:00:00.000Z',
            },
          ],
        });
      }
      return jsonResponse({});
    });

    renderRoute(makeUser(['doctor'], 'doc-1', 'Dr. Rohan Kulkarni'), '/doctor?patientId=pat-1');
    const slideOver = await screen.findByTestId('patient-detail-slideover');
    fireEvent.click(within(slideOver).getByRole('tab', { name: 'Payments' }));

    expect(await within(slideOver).findByText('DRAFT-DOC001')).toBeInTheDocument();
    expect(within(slideOver).getByText('PARTLY PAID')).toBeInTheDocument();
    expect(within(slideOver).getByText('Overdue')).toBeInTheDocument();
    expect(within(slideOver).getByText(/REC\/2026-27\/0001/)).toBeInTheDocument();
    expect(within(slideOver).getByRole('link', { name: 'PDF Receipt' })).toHaveAttribute(
      'href',
      '/api/payments/pay-doc-1/receipt',
    );
    expect(within(slideOver).queryByRole('button', { name: /record payment/i })).toBeNull();
    expect(within(slideOver).queryByRole('button', { name: /request reversal/i })).toBeNull();
  });

  it('validates blank line rates, supports draft invoice editing, custom installment dates, and Admin inline service editing & reversal rejection', async () => {
    const services: ServiceRecord[] = [
      {
        id: 'svc-1',
        name: 'Consultation',
        category: 'OPD',
        defaultPricePaise: 50000,
        taxPct: 0,
        isActive: true,
        createdAt: '2026-12-01T00:00:00.000Z',
        updatedAt: '2026-12-01T00:00:00.000Z',
      },
    ];
    const pendingPayments: PaymentRecord[] = [
      {
        id: 'pay-rej-1',
        receiptNo: 'REC/2026-27/0010',
        financialYear: '2026-27',
        invoiceId: 'inv-1',
        invoiceRef: 'DRAFT-000010',
        patientId: 'pat-1',
        patient: {
          id: 'pat-1',
          uhid: 'CL-2026-000101',
          name: 'Kavya Sharma',
          mobile: '+919845011223',
        },
        amountPaise: 50000,
        mode: 'cash',
        reference: '',
        note: '',
        receivedBy: { id: 'rec-1', name: 'Priya Nair' },
        paidAt: '2026-12-07T10:00:00.000Z',
        paidDateIST: '2026-12-07',
        reversalOf: null,
        isReversal: false,
        isReversed: false,
        reversedByPaymentId: null,
        reversalReason: '',
        approvedBy: null,
        reversalRequestStatus: 'pending',
        reversalRequestedByName: 'Priya Nair',
        reversalRequestedAt: '2026-12-07T10:05:00.000Z',
        reversalRequestReason: 'Verify drawer',
        reversalRejectionReason: '',
        receiptPdfUrl: null,
        createdAt: '2026-12-07T10:00:00.000Z',
      },
    ];

    vi.spyOn(globalThis, 'fetch').mockImplementation((input, init) => {
      const url =
        typeof input === 'string' ? input : input instanceof Request ? input.url : input.toString();
      const method = init?.method ?? 'GET';

      if (url.startsWith('/api/settings')) return jsonResponse(SETTINGS_PAYLOAD);
      if (url === '/api/services' && method === 'GET') return jsonResponse({ services });
      if (url === '/api/services/svc-1' && method === 'PATCH') {
        const body = JSON.parse(String(init?.body)) as {
          name?: string;
          defaultPricePaise?: number;
        };
        if (body.name) services[0]!.name = body.name;
        if (body.defaultPricePaise !== undefined) {
          services[0]!.defaultPricePaise = body.defaultPricePaise;
        }
        return jsonResponse({ service: services[0] });
      }
      if (url.startsWith('/api/payments?reversalStatus=pending')) {
        return jsonResponse({
          payments: pendingPayments.filter((p) => p.reversalRequestStatus === 'pending'),
        });
      }
      if (url === '/api/payments/pay-rej-1/reject-reversal' && method === 'POST') {
        pendingPayments[0]!.reversalRequestStatus = 'rejected';
        return jsonResponse({ payment: pendingPayments[0] });
      }
      return jsonResponse({});
    });

    renderRoute(makeUser(['admin'], 'adm-1', 'Ananya Admin'), '/admin/services');
    expect(
      await screen.findByText('REC/2026-27/0010 · Kavya Sharma (CL-2026-000101) · ₹500'),
    ).toBeInTheDocument();

    // Reject reversal
    fireEvent.click(screen.getByRole('button', { name: 'Reject' }));
    fireEvent.change(screen.getByPlaceholderText('Rejection reason (min 3 chars)'), {
      target: { value: 'Cash count matches receipt' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Confirm Reject' }));
    await waitFor(() =>
      expect(screen.getByText('No pending payment reversal requests.')).toBeInTheDocument(),
    );

    // Inline edit existing service price
    fireEvent.click(screen.getByRole('button', { name: 'Edit Consultation' }));
    fireEvent.change(screen.getByLabelText('Edit price for Consultation'), {
      target: { value: '650' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    expect(await screen.findByText('₹650')).toBeInTheDocument();
  });
});
