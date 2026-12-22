import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { AppRoutes } from '../src/App';
import { AuthContext, type AuthContextValue } from '../src/features/auth/authContextStore';
import type { AuthUser, Role } from '../src/types/auth';
import type { InvoiceRecord, PaymentRecord, ServiceRecord } from '../src/types/billing';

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

function renderRoute(user: AuthUser | null, initialEntry: string) {
  const qc = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });

  const value: AuthContextValue = {
    user,
    isLoading: false,
    publicSettings: {
      name: 'Arogya Specialist Clinic',
      logoUrl: null,
      showcasePublic: false,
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

const SETTINGS_WITH_BRANDING = {
  settings: {
    id: 's1',
    name: 'Arogya Specialist Clinic',
    address: '42 Residency Road, Bengaluru',
    phone: '+918041239999',
    registrationNo: 'KA-MED-2026-88',
    gstin: '29AABCA1234D1Z5',
    invoicePrefix: 'INV',
    receiptPrefix: 'REC',
    singleConsultationPerDoctor: true,
    showcasePublic: false,
    logoUrl: '/api/files/signed/logo-tok',
    stampUrl: '/api/files/signed/stamp-tok',
    updatedAt: '2026-12-09T00:00:00.000Z',
  },
};

describe('Phase 7 Client: Bills Tab, A4 Preview, Finalize, Credit Note, QR Verify & Branding Uploads (R5)', () => {
  beforeEach(() => {
    window.localStorage.clear();
    document.cookie = 'clinic_csrf_token=test-csrf.sig';
    vi.restoreAllMocks();
  });

  it('supports B shortcut, A4 letterhead preview, finalize confirmation, QR/WhatsApp/PDF links, duplicate watermark, and credit note + replacement invoice', async () => {
    const patientObj = {
      id: 'pat-1',
      uhid: 'CL-2026-000101',
      name: 'Aarav Menon',
      mobile: '+919845055667',
      ageYears: 38,
      gender: 'male',
    };

    const invoices: InvoiceRecord[] = [
      {
        id: 'inv-1',
        kind: 'invoice',
        invoiceNo: null,
        invoiceRef: 'DRAFT-000001',
        financialYear: '2026-27',
        patientId: 'pat-1',
        visitId: null,
        planId: null,
        doctorId: 'doc-1',
        items: [
          {
            serviceId: 'svc-1',
            description: 'Specialist Consultation',
            quantity: 1,
            ratePaise: 200000,
            discountPaise: 0,
            taxPct: 0,
            taxPaise: 0,
            amountPaise: 200000,
          },
        ],
        subtotalPaise: 200000,
        discountPaise: 0,
        taxPaise: 0,
        totalPaise: 200000,
        totalInWords: 'Rupees Two Thousand Only',
        paidPaise: 100000,
        balancePaise: 100000,
        paymentStatus: 'PARTLY PAID',
        notes: '',
        status: 'draft',
        finalizedAt: null,
        verificationToken: null,
        pdfPrintCount: 0,
        hasInstallmentPlan: false,
        hasCreditNote: false,
        patient: patientObj,
        doctor: {
          id: 'doc-1',
          name: 'Dr. Rohan Kulkarni',
          registrationNo: 'KMC-44219',
          allowSignatureOnBills: true,
        },
        createdAt: '2026-12-09T09:00:00.000Z',
        updatedAt: '2026-12-09T09:00:00.000Z',
      },
    ];

    const payments: PaymentRecord[] = [
      {
        id: 'pay-1',
        receiptNo: 'REC/2026-27/0001',
        financialYear: '2026-27',
        invoiceId: 'inv-1',
        invoiceRef: 'DRAFT-000001',
        patientId: 'pat-1',
        patient: patientObj,
        amountPaise: 100000,
        mode: 'upi',
        reference: 'UPI-771',
        note: '',
        receivedBy: { id: 'user-1', name: 'Priya Nair' },
        paidAt: '2026-12-09T09:05:00.000Z',
        paidDateIST: '2026-12-09',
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
        receiptPdfUrl: '/api/files/signed/rec-1',
        createdAt: '2026-12-09T09:05:00.000Z',
      },
    ];

    const services: ServiceRecord[] = [
      {
        id: 'svc-1',
        name: 'Specialist Consultation',
        category: 'OPD',
        defaultPricePaise: 200000,
        taxPct: 0,
        isActive: true,
        createdAt: '2026-12-01T00:00:00.000Z',
        updatedAt: '2026-12-01T00:00:00.000Z',
      },
    ];

    vi.spyOn(globalThis, 'fetch').mockImplementation((input, init) => {
      const url =
        typeof input === 'string' ? input : input instanceof Request ? input.url : input.toString();
      const method = init?.method ?? 'GET';

      if (url.startsWith('/api/settings')) return jsonResponse(SETTINGS_WITH_BRANDING);
      if (url === '/api/users/doctors') {
        return jsonResponse({
          doctors: [
            {
              id: 'doc-1',
              name: 'Dr. Rohan Kulkarni',
              roles: ['doctor'],
              doctorProfile: {
                speciality: 'General Medicine',
                registrationNo: 'KMC-44219',
                allowSignatureOnBills: true,
                hasSignature: true,
              },
            },
          ],
        });
      }
      if (url.startsWith('/api/services')) return jsonResponse({ services });
      if (url.startsWith('/api/visits')) {
        return jsonResponse({ date: '2026-12-09', visits: [], flaggedVisits: [] });
      }
      if (url.startsWith('/api/patients?')) {
        return jsonResponse({ items: [], total: 0, page: 1, limit: 20 });
      }
      if (url === '/api/patients/pat-1') {
        return jsonResponse({
          patient: {
            ...patientObj,
            dob: null,
            displayAgeYears: 38,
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
            totalBilledPaise: 200000,
            totalPaidPaise: 100000,
            outstandingBalancePaise: 100000,
            historyTimeline: [],
          },
          attachments: [],
        });
      }
      if (url.startsWith('/api/invoices?patientId=pat-1') && method === 'GET') {
        return jsonResponse({ invoices, total: invoices.length, page: 1, limit: 50 });
      }
      if (url === '/api/invoices?limit=20' && method === 'GET') {
        return jsonResponse({ invoices, total: invoices.length, page: 1, limit: 20 });
      }
      if (url.startsWith('/api/invoices/') && method === 'GET') {
        const id = url.split('/')[3]!;
        const inv = invoices.find((i) => i.id === id) ?? invoices[0]!;
        return jsonResponse({
          invoice: inv,
          payments: inv.id === 'inv-1' ? payments : [],
          installmentPlan: null,
          verificationPath: inv.verificationToken ? `/verify/${inv.verificationToken}` : null,
          qrDataUrl: inv.verificationToken ? 'data:image/png;base64,QRTEST' : null,
        });
      }
      if (url === '/api/invoices/inv-1/finalize' && method === 'POST') {
        const inv = invoices[0]!;
        inv.status = 'finalized';
        inv.invoiceNo = 'INV/2026-27/0001';
        inv.invoiceRef = 'INV/2026-27/0001';
        inv.finalizedAt = '2026-12-09T10:00:00.000Z';
        inv.verificationToken = 'verifytok1234567890';
        inv.snapshot = {
          clinic: {
            name: 'Arogya Specialist Clinic',
            address: '42 Residency Road, Bengaluru',
            phone: '+918041239999',
            registrationNo: 'KA-MED-2026-88',
            gstin: '29AABCA1234D1Z5',
            logoUrl: '/api/files/signed/logo-tok',
            stampUrl: '/api/files/signed/stamp-tok',
          },
          doctor: {
            id: 'doc-1',
            name: 'Dr. Rohan Kulkarni',
            speciality: 'General Medicine',
            registrationNo: 'KMC-44219',
            signatureUrl: '/api/files/signed/sig-tok',
            allowSignatureOnBills: true,
          },
          patient: patientObj,
        };
        return jsonResponse({
          invoice: inv,
          verificationPath: '/verify/verifytok1234567890',
          qrDataUrl: 'data:image/png;base64,QRTEST',
        });
      }
      if (url === '/api/invoices/inv-1/credit-note' && method === 'POST') {
        const body = JSON.parse(String(init?.body)) as {
          reason: string;
          replacementItems?: Array<{ description: string; quantity: number; ratePaise: number }>;
        };
        const orig = invoices[0]!;
        orig.hasCreditNote = true;
        orig.creditNoteId = 'cn-1';
        orig.creditNoteNo = 'CN/2026-27/0001';
        orig.balancePaise = 0;

        const cn: InvoiceRecord = {
          ...orig,
          id: 'cn-1',
          kind: 'credit_note',
          invoiceNo: 'CN/2026-27/0001',
          invoiceRef: 'CN/2026-27/0001',
          verificationToken: 'cnverify1234567890',
          creditNoteForInvoiceId: 'inv-1',
          creditNoteForInvoiceNo: 'INV/2026-27/0001',
          creditNoteReason: body.reason,
          hasCreditNote: false,
        };
        const repTotal = (body.replacementItems ?? []).reduce(
          (s, i) => s + i.quantity * i.ratePaise,
          0,
        );
        const rep: InvoiceRecord = {
          ...orig,
          id: 'inv-rep-1',
          kind: 'invoice',
          invoiceNo: null,
          invoiceRef: 'DRAFT-REP001',
          status: 'draft',
          finalizedAt: null,
          verificationToken: null,
          hasCreditNote: false,
          replacesInvoiceId: 'inv-1',
          items: (body.replacementItems ?? []).map((i) => ({
            serviceId: null,
            description: i.description,
            quantity: i.quantity,
            ratePaise: i.ratePaise,
            discountPaise: 0,
            taxPct: 0,
            taxPaise: 0,
            amountPaise: i.quantity * i.ratePaise,
          })),
          subtotalPaise: repTotal,
          totalPaise: repTotal,
          totalInWords: 'Rupees One Thousand Five Hundred Only',
          paidPaise: 0,
          balancePaise: repTotal,
          paymentStatus: 'DUE',
        };
        invoices.push(cn, rep);
        return jsonResponse(
          { creditNote: cn, originalInvoice: orig, replacementInvoice: rep },
          201,
        );
      }
      return jsonResponse({});
    });

    renderRoute(makeUser(['receptionist']), '/reception');

    // Shortcut 'b' switches to Bill tab
    fireEvent.keyDown(window, { key: 'b' });
    expect(await screen.findByText('Recent Clinic Bills')).toBeInTheDocument();

    // Open Aarav's bill
    fireEvent.click(await screen.findByRole('button', { name: 'Open Bill' }));
    expect(await screen.findByText(/Bills & A4 Letterhead — Aarav Menon/)).toBeInTheDocument();
    expect(await screen.findByText('DRAFT')).toBeInTheDocument();
    expect(screen.getByText('PARTLY PAID')).toBeInTheDocument();
    expect(screen.getByText('Rupees Two Thousand Only')).toBeInTheDocument();
    expect(screen.getByAltText('Clinic stamp')).toBeInTheDocument();

    // Finalize confirmation flow
    fireEvent.click(screen.getByRole('button', { name: 'Finalize Invoice' }));
    expect(screen.getByText('Finalize this invoice?')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Confirm & Finalize' }));

    await waitFor(() =>
      expect(screen.getByTestId('bill-selector-inv-1')).toHaveTextContent('INV/2026-27/0001'),
    );
    expect(screen.getByAltText('Invoice verification QR code')).toBeInTheDocument();
    expect(screen.getByAltText('Doctor signature')).toBeInTheDocument();

    const pdfLink = screen.getByRole('link', { name: 'Download A4 PDF' });
    expect(pdfLink).toHaveAttribute('href', '/api/invoices/inv-1/pdf');
    const dupLink = screen.getByRole('link', { name: 'Reprint (Duplicate Copy)' });
    expect(dupLink).toHaveAttribute('href', '/api/invoices/inv-1/pdf?duplicate=true');

    // WhatsApp share link carries invoice ref & verification URL, NO medical diagnosis/items
    const waLink = screen.getByRole('link', { name: 'Share on WhatsApp' });
    const waHref = waLink.getAttribute('href') ?? '';
    expect(waHref).toMatch(/^https:\/\/wa\.me\/919845055667\?text=/);
    expect(decodeURIComponent(waHref)).toContain('INV/2026-27/0001');
    expect(decodeURIComponent(waHref)).toContain('/verify/verifytok1234567890');
    expect(decodeURIComponent(waHref)).not.toContain('Specialist Consultation');

    // Duplicate watermark toggle
    fireEvent.click(screen.getByLabelText('Duplicate copy watermark'));
    expect(screen.getAllByText('DUPLICATE COPY').length).toBeGreaterThanOrEqual(1);

    // Issue Credit Note + replacement invoice
    fireEvent.click(screen.getByRole('button', { name: 'Issue Credit Note' }));
    fireEvent.change(screen.getByLabelText('Reason for credit note (required)'), {
      target: { value: 'Adjusted consultation tariff' },
    });
    fireEvent.change(screen.getByLabelText('Replacement rate 1'), {
      target: { value: '1500' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Confirm Credit Note' }));

    await waitFor(() => expect(screen.getByTestId('bill-selector-inv-rep-1')).toBeInTheDocument());
    expect(screen.getByTestId('bill-selector-cn-1')).toHaveTextContent('CN/2026-27/0001');

    // Selecting the voided original invoice shows CREDITED (never misleading PAID)
    fireEvent.click(screen.getByTestId('bill-selector-inv-1'));
    expect(await screen.findByText('CREDITED')).toBeInTheDocument();
    expect(screen.queryByText('PAID')).not.toBeInTheDocument();
  });

  it('renders public /verify/:token page with ONLY clinic name, invoice number, date, and amount (and error on invalid token)', async () => {
    vi.spyOn(globalThis, 'fetch').mockImplementation((input) => {
      const url =
        typeof input === 'string' ? input : input instanceof Request ? input.url : input.toString();
      if (url === '/api/invoices/verify/validtok1234567890') {
        return jsonResponse({
          verified: true,
          kind: 'invoice',
          invoiceNo: 'INV/2026-27/0001',
          dateIST: '09/12/2026',
          finalizedAt: '2026-12-09T10:00:00.000Z',
          totalPaise: 209000,
          clinicName: 'Arogya Specialist Clinic',
        });
      }
      return jsonResponse({ error: { code: 'NOT_FOUND', message: 'Not found' } }, 404);
    });

    const validView = renderRoute(null, '/verify/validtok1234567890');
    expect(await screen.findByText('Verified Authentic Clinic Document')).toBeInTheDocument();
    expect(screen.getByText('Arogya Specialist Clinic')).toBeInTheDocument();
    expect(screen.getByText('INV/2026-27/0001')).toBeInTheDocument();
    expect(screen.getByText('09/12/2026')).toBeInTheDocument();
    expect(screen.getByText('₹2,090')).toBeInTheDocument();
    validView.unmount();

    renderRoute(null, '/verify/badtoken1234567890');
    expect(
      await screen.findByText(
        /verification link is invalid or the invoice has not been finalized/i,
      ),
    ).toBeInTheDocument();
  });

  it('lets Admin upload logo & stamp on /admin/settings and Doctor upload signature & toggle bill permission on /doctor', async () => {
    vi.spyOn(globalThis, 'fetch').mockImplementation((input, init) => {
      const url =
        typeof input === 'string' ? input : input instanceof Request ? input.url : input.toString();
      const method = init?.method ?? 'GET';

      if (url === '/api/settings' && method === 'GET') return jsonResponse(SETTINGS_WITH_BRANDING);
      if (url === '/api/settings/logo' && method === 'POST') {
        return jsonResponse({
          settings: {
            ...SETTINGS_WITH_BRANDING.settings,
            logoUrl: '/api/files/signed/new-logo',
          },
        });
      }
      if (url === '/api/settings/stamp' && method === 'POST') {
        return jsonResponse({
          settings: {
            ...SETTINGS_WITH_BRANDING.settings,
            stampUrl: '/api/files/signed/new-stamp',
          },
        });
      }
      if (url.startsWith('/api/visits')) {
        return jsonResponse({ date: '2026-12-09', visits: [], flaggedVisits: [] });
      }
      if (url === '/api/users/me/signature' && method === 'POST') {
        const docUser = makeUser(['doctor'], 'doc-1', 'Dr. Rohan Kulkarni');
        docUser.doctorProfile!.hasSignature = true;
        docUser.doctorProfile!.signatureUrl = '/api/files/signed/doc-sig';
        return jsonResponse({ user: docUser });
      }
      if (url === '/api/users/me/signature' && method === 'PATCH') {
        const docUser = makeUser(['doctor'], 'doc-1', 'Dr. Rohan Kulkarni');
        docUser.doctorProfile!.allowSignatureOnBills = true;
        return jsonResponse({ user: docUser });
      }
      return jsonResponse({});
    });

    const adminView = renderRoute(makeUser(['admin'], 'adm-1', 'Ananya Admin'), '/admin/settings');
    expect(await screen.findByText('Clinic Logo & Official Stamp')).toBeInTheDocument();

    const logoInput = screen.getByLabelText('Clinic logo');
    fireEvent.change(logoInput, {
      target: { files: [new File(['png'], 'logo.png', { type: 'image/png' })] },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Upload logo' }));
    await waitFor(() =>
      expect(screen.getByAltText('Current clinic logo')).toHaveAttribute(
        'src',
        '/api/files/signed/new-logo',
      ),
    );

    const stampInput = screen.getByLabelText('Official clinic stamp');
    fireEvent.change(stampInput, {
      target: { files: [new File(['png'], 'stamp.png', { type: 'image/png' })] },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Upload stamp' }));
    await waitFor(() =>
      expect(screen.getByAltText('Current clinic stamp')).toHaveAttribute(
        'src',
        '/api/files/signed/new-stamp',
      ),
    );
    adminView.unmount();

    const docUser = makeUser(['doctor'], 'doc-1', 'Dr. Rohan Kulkarni');
    renderRoute(docUser, '/doctor');
    expect(await screen.findByText('Invoice Signature Preference')).toBeInTheDocument();

    const sigInput = screen.getByLabelText('Doctor signature image (JPG/PNG/WebP)');
    fireEvent.change(sigInput, {
      target: { files: [new File(['png'], 'sig.png', { type: 'image/png' })] },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Upload signature' }));
    await waitFor(() =>
      expect(screen.getByAltText('Doctor signature preview')).toHaveAttribute(
        'src',
        '/api/files/signed/doc-sig',
      ),
    );

    const checkbox = screen.getByLabelText('Allow my signature on bills');
    fireEvent.click(checkbox);
    fireEvent.click(screen.getByRole('button', { name: 'Save preference' }));
    await waitFor(() => expect(within(document.body).getByRole('checkbox')).toBeChecked());
  });
});
