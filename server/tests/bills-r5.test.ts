import request from 'supertest';
import sharp from 'sharp';
import { describe, expect, it } from 'vitest';
import { createApp } from '../src/app.js';
import { Invoice } from '../src/models/Invoice.js';
import { User } from '../src/models/User.js';
import {
  generateInvoicePdf,
  generateInvoicePdfWithPuppeteer,
  renderInvoiceHtml,
} from '../src/services/pdf.service.js';
import { getFinancialYear } from '../src/utils/time.js';
import { loginAs, seedTestUsers, TEST_PASSWORDS } from './helpers/http.js';

async function makeTestPng(r: number, g: number, b: number): Promise<Buffer> {
  return sharp({
    create: { width: 40, height: 20, channels: 4, background: { r, g, b, alpha: 1 } },
  })
    .png()
    .toBuffer();
}

async function makeTestWebp(r: number, g: number, b: number): Promise<Buffer> {
  return sharp({
    create: { width: 40, height: 20, channels: 4, background: { r, g, b, alpha: 1 } },
  })
    .webp()
    .toBuffer();
}

describe('Phase 7: Bills, Finalization, Stamp & Signature, A4 PDF, Duplicate Watermark, Credit Notes & QR Verify (R5, X1, X2)', () => {
  it('uploads logo/stamp/signature, enforces conditional doctor signature, finalizes gapless FY invoice numbers, renders A4 PDF + duplicate watermark, and verifies QR without medical/PII leakage', async () => {
    await seedTestUsers();
    const app = createApp();
    const admin = await loginAs(app, 'admin@clinic.local', TEST_PASSWORDS.admin);
    const reception = await loginAs(app, 'reception@clinic.local', TEST_PASSWORDS.receptionist);
    const doctor = await loginAs(app, 'doctor@clinic.local', TEST_PASSWORDS.doctor);
    const doctorUser = await User.findOne({ email: 'doctor@clinic.local' });

    const logoPng = await makeTestPng(15, 118, 110);
    const stampWebp = await makeTestWebp(30, 64, 175);
    const sigPng = await makeTestPng(15, 23, 42);
    const fakePdf = Buffer.from('%PDF-1.4\n1 0 obj\n<<>>\nendobj\ntrailer\n<<>>\n%%EOF');

    // Only admin can upload logo/stamp; PDF rejected for branding images (400)
    await reception.agent
      .post('/api/settings/logo')
      .set('X-CSRF-Token', reception.csrfToken)
      .attach('file', logoPng, { filename: 'logo.png', contentType: 'image/png' })
      .expect(403);

    await admin.agent
      .post('/api/settings/logo')
      .set('X-CSRF-Token', admin.csrfToken)
      .attach('file', fakePdf, { filename: 'bad.pdf', contentType: 'application/pdf' })
      .expect(400);

    const logoRes = await admin.agent
      .post('/api/settings/logo')
      .set('X-CSRF-Token', admin.csrfToken)
      .attach('file', logoPng, { filename: 'logo.png', contentType: 'image/png' })
      .expect(200);
    expect((logoRes.body as { settings: { logoUrl: string | null } }).settings.logoUrl).toMatch(
      /^\/api\/files\/signed\//,
    );

    const stampRes = await admin.agent
      .post('/api/settings/stamp')
      .set('X-CSRF-Token', admin.csrfToken)
      .attach('file', stampWebp, { filename: 'stamp.webp', contentType: 'image/webp' })
      .expect(200);
    expect((stampRes.body as { settings: { stampUrl: string | null } }).settings.stampUrl).toMatch(
      /^\/api\/files\/signed\//,
    );

    await admin.agent
      .patch('/api/settings')
      .set('X-CSRF-Token', admin.csrfToken)
      .send({
        name: 'Arogya Specialist Clinic',
        address: '42 Residency Road, Bengaluru',
        phone: '+918041239999',
        registrationNo: 'KA-MED-2026-88',
        gstin: '29AABCA1234D1Z5',
      })
      .expect(200);

    // Only doctors can upload their own signature
    await reception.agent
      .post('/api/users/me/signature')
      .set('X-CSRF-Token', reception.csrfToken)
      .attach('file', sigPng, { filename: 'sig.png', contentType: 'image/png' })
      .expect(403);

    const sigUploadRes = await doctor.agent
      .post('/api/users/me/signature')
      .set('X-CSRF-Token', doctor.csrfToken)
      .attach('file', sigPng, { filename: 'sig.png', contentType: 'image/png' })
      .expect(200);
    expect(
      (
        sigUploadRes.body as {
          user: { doctorProfile: { hasSignature: boolean; allowSignatureOnBills: boolean } };
        }
      ).user.doctorProfile,
    ).toMatchObject({
      hasSignature: true,
      allowSignatureOnBills: false,
    });

    // Register patient and create draft invoice #1 (doctor has allowSignatureOnBills = false)
    const patRes = await reception.agent
      .post('/api/patients')
      .set('X-CSRF-Token', reception.csrfToken)
      .send({
        name: 'Aarav Menon',
        gender: 'male',
        ageYears: 38,
        mobile: '+919845055667',
        consentGiven: true,
      })
      .expect(201);
    const patientId = (patRes.body as { patient: { id: string } }).patient.id;

    const inv1DraftRes = await reception.agent
      .post('/api/invoices')
      .set('X-CSRF-Token', reception.csrfToken)
      .send({
        patientId,
        doctorId: doctorUser!.id,
        items: [
          { description: 'Specialist Consultation', quantity: 1, ratePaise: 150000, taxPct: 0 },
          { description: 'ECG Screening', quantity: 1, ratePaise: 50000, taxPct: 18 },
        ],
      })
      .expect(201);
    const inv1Id = (inv1DraftRes.body as { invoice: { id: string; totalPaise: number } }).invoice
      .id;
    // 150000 + (50000 + 9000) = 209000 paise = ₹2,090
    expect((inv1DraftRes.body as { invoice: { totalPaise: number } }).invoice.totalPaise).toBe(
      209000,
    );

    // Partial payment of ₹1,000 before finalization
    await reception.agent
      .post('/api/payments')
      .set('X-CSRF-Token', reception.csrfToken)
      .send({ invoiceId: inv1Id, amountPaise: 100000, mode: 'upi', reference: 'UPI-771' })
      .expect(201);

    // Doctor cannot finalize (403)
    await doctor.agent
      .post(`/api/invoices/${inv1Id}/finalize`)
      .set('X-CSRF-Token', doctor.csrfToken)
      .expect(403);

    // Finalize invoice #1 -> assigns INV/YYYY-YY/0001 and freezes snapshot (with allowSignatureOnBills=false)
    const fy = getFinancialYear(new Date());
    const fin1Res = await reception.agent
      .post(`/api/invoices/${inv1Id}/finalize`)
      .set('X-CSRF-Token', reception.csrfToken)
      .expect(200);
    const fin1Body = fin1Res.body as {
      invoice: {
        invoiceNo: string;
        status: string;
        paymentStatus: string;
        balancePaise: number;
        verificationToken: string;
        snapshot: {
          clinic: { name: string; gstin: string; logoUrl: string | null; stampUrl: string | null };
          doctor: { allowSignatureOnBills: boolean; signatureUrl: string | null };
        };
      };
      verificationPath: string;
      qrDataUrl: string;
    };
    expect(fin1Body.invoice.invoiceNo).toBe(`INV/${fy}/0001`);
    expect(fin1Body.invoice.status).toBe('finalized');
    expect(fin1Body.invoice.paymentStatus).toBe('PARTLY PAID');
    expect(fin1Body.invoice.balancePaise).toBe(109000);
    expect(fin1Body.invoice.snapshot.clinic.name).toBe('Arogya Specialist Clinic');
    expect(fin1Body.invoice.snapshot.clinic.gstin).toBe('29AABCA1234D1Z5');
    expect(fin1Body.invoice.snapshot.clinic.logoUrl).toMatch(/^\/api\/files\/signed\//);
    expect(fin1Body.invoice.snapshot.clinic.stampUrl).toMatch(/^\/api\/files\/signed\//);
    expect(fin1Body.invoice.snapshot.doctor.allowSignatureOnBills).toBe(false);
    expect(fin1Body.invoice.snapshot.doctor.signatureUrl).toBeNull();
    expect(fin1Body.verificationPath).toBe(`/verify/${fin1Body.invoice.verificationToken}`);
    expect(fin1Body.qrDataUrl).toMatch(/^data:image\/png;base64,/);

    // Finalized invoice is immutable via API & Mongoose model
    await reception.agent
      .patch(`/api/invoices/${inv1Id}`)
      .set('X-CSRF-Token', reception.csrfToken)
      .send({ notes: 'Attempt tamper' })
      .expect(409);

    await admin.agent
      .delete(`/api/invoices/${inv1Id}`)
      .set('X-CSRF-Token', admin.csrfToken)
      .expect(409);

    const inv1Doc = await Invoice.findById(inv1Id);
    inv1Doc!.totalPaise = 100;
    await expect(inv1Doc!.save()).rejects.toThrow(/immutable/i);

    const updateAttempt = await Invoice.updateOne({ _id: inv1Id }, { $set: { totalPaise: 100 } });
    expect(updateAttempt.modifiedCount).toBe(0);

    // Second finalize attempt is rejected without burning INV/.../0002
    await reception.agent
      .post(`/api/invoices/${inv1Id}/finalize`)
      .set('X-CSRF-Token', reception.csrfToken)
      .expect(409);

    // 1st PDF download -> original (X-Duplicate-Copy: false); 2nd PDF download -> DUPLICATE COPY
    const pdf1 = await reception.agent.get(`/api/invoices/${inv1Id}/pdf`).expect(200);
    expect(pdf1.headers['content-type']).toContain('application/pdf');
    expect(pdf1.headers['x-duplicate-copy']).toBe('false');
    expect(
      Buffer.from(pdf1.body as Buffer)
        .subarray(0, 4)
        .toString('ascii'),
    ).toBe('%PDF');

    const pdf2 = await reception.agent.get(`/api/invoices/${inv1Id}/pdf`).expect(200);
    expect(pdf2.headers['x-duplicate-copy']).toBe('true');
    expect(
      Buffer.from(pdf2.body as Buffer)
        .subarray(0, 4)
        .toString('ascii'),
    ).toBe('%PDF');

    // Public QR verification works unauthenticated and leaks ZERO patient/medical data
    const verifyRes = await request(app)
      .get(`/api/invoices/verify/${fin1Body.invoice.verificationToken}`)
      .expect(200);
    expect(verifyRes.body).toMatchObject({
      verified: true,
      kind: 'invoice',
      invoiceNo: `INV/${fy}/0001`,
      totalPaise: 209000,
      clinicName: 'Arogya Specialist Clinic',
    });
    expect(Object.keys(verifyRes.body as Record<string, unknown>).sort()).toEqual([
      'clinicName',
      'dateIST',
      'finalizedAt',
      'invoiceNo',
      'kind',
      'totalPaise',
      'verified',
    ]);
    const rawVerifyJson = JSON.stringify(verifyRes.body);
    expect(rawVerifyJson).not.toContain('Aarav');
    expect(rawVerifyJson).not.toContain('9845055667');
    expect(rawVerifyJson).not.toContain('ECG');

    await request(app).get('/api/invoices/verify/invalid_nonexistent_token_12345').expect(404);

    // Doctor enables allowSignatureOnBills -> next finalized invoice #2 gets INV/.../0002 & includes signature
    await doctor.agent
      .patch('/api/users/me/signature')
      .set('X-CSRF-Token', doctor.csrfToken)
      .send({ allowSignatureOnBills: true })
      .expect(200);

    const inv2DraftRes = await reception.agent
      .post('/api/invoices')
      .set('X-CSRF-Token', reception.csrfToken)
      .send({
        patientId,
        doctorId: doctorUser!.id,
        items: [{ description: 'Follow-up Consultation', quantity: 1, ratePaise: 80000 }],
      })
      .expect(201);
    const inv2Id = (inv2DraftRes.body as { invoice: { id: string } }).invoice.id;

    const fin2Res = await reception.agent
      .post(`/api/invoices/${inv2Id}/finalize`)
      .set('X-CSRF-Token', reception.csrfToken)
      .expect(200);
    const fin2Body = fin2Res.body as {
      invoice: {
        invoiceNo: string;
        snapshot: { doctor: { allowSignatureOnBills: boolean; signatureUrl: string | null } };
      };
    };
    expect(fin2Body.invoice.invoiceNo).toBe(`INV/${fy}/0002`);
    expect(fin2Body.invoice.snapshot.doctor.allowSignatureOnBills).toBe(true);
    expect(fin2Body.invoice.snapshot.doctor.signatureUrl).toMatch(/^\/api\/files\/signed\//);

    // Inv2 PDF works cleanly (even with WebP stamp + PNG logo/sig!)
    const inv2Pdf = await doctor.agent.get(`/api/invoices/${inv2Id}/pdf`).expect(200);
    expect(
      Buffer.from(inv2Pdf.body as Buffer)
        .subarray(0, 4)
        .toString('ascii'),
    ).toBe('%PDF');

    // Direct HTML + PDF renderer checks (conditional signature, DUPLICATE COPY watermark, words)
    const htmlWithSig = renderInvoiceHtml({
      kind: 'invoice',
      status: 'finalized',
      isDuplicate: true,
      invoiceNo: `INV/${fy}/0002`,
      issuedAt: new Date('2026-12-09T05:00:00.000Z'),
      clinic: {
        name: 'Arogya <Clinic>',
        address: 'MG Road',
        phone: '+918041239999',
        registrationNo: 'REG-1',
        logoDataUri: `data:image/png;base64,${logoPng.toString('base64')}`,
        stampDataUri: `data:image/webp;base64,${stampWebp.toString('base64')}`,
      },
      patient: {
        name: 'Aarav Menon',
        uhid: 'CL-2026-000001',
        ageYears: 38,
        gender: 'male',
        mobile: '+919845055667',
      },
      doctor: {
        name: 'Dr. Rohan Kulkarni',
        registrationNo: 'KMC-44219',
        signatureDataUri: `data:image/png;base64,${sigPng.toString('base64')}`,
        allowSignatureOnBills: true,
      },
      items: [
        {
          description: 'Surgery Package',
          quantity: 1,
          ratePaise: 12345600,
          discountPaise: 0,
          taxPct: 0,
          taxPaise: 0,
          amountPaise: 12345600,
        },
      ],
      subtotalPaise: 12345600,
      invoiceDiscountPaise: 0,
      discountPaise: 0,
      taxPaise: 0,
      totalPaise: 12345600,
      payments: [],
      paidPaise: 0,
      balancePaise: 12345600,
      paymentStatus: 'DUE',
      qrDataUri: fin1Body.qrDataUrl,
    });
    expect(htmlWithSig).toContain('DUPLICATE COPY');
    expect(htmlWithSig).toContain('Doctor signature');
    expect(htmlWithSig).toContain('Clinic stamp');
    expect(htmlWithSig).toContain(
      'Rupees One Lakh Twenty Three Thousand Four Hundred Fifty Six Only',
    );
    expect(htmlWithSig).toContain('Arogya &lt;Clinic&gt;');

    const kitPdf = await generateInvoicePdf({
      kind: 'invoice',
      status: 'finalized',
      isDuplicate: true,
      invoiceNo: `INV/${fy}/0002`,
      issuedAt: new Date(),
      clinic: {
        name: 'Arogya Clinic',
        address: 'MG Road',
        phone: '+918041239999',
        registrationNo: 'REG-1',
        logoBuffer: logoPng,
        stampBuffer: stampWebp,
      },
      patient: {
        name: 'Aarav Menon',
        uhid: 'CL-2026-000001',
        ageYears: 38,
        gender: 'male',
        mobile: '+919845055667',
      },
      doctor: {
        name: 'Dr. Rohan Kulkarni',
        registrationNo: 'KMC-44219',
        signatureBuffer: sigPng,
        allowSignatureOnBills: true,
      },
      items: [
        {
          description: 'Follow-up',
          quantity: 1,
          ratePaise: 80000,
          discountPaise: 0,
          taxPct: 0,
          taxPaise: 0,
          amountPaise: 80000,
        },
      ],
      subtotalPaise: 80000,
      invoiceDiscountPaise: 0,
      discountPaise: 0,
      taxPaise: 0,
      totalPaise: 80000,
      payments: [],
      paidPaise: 0,
      balancePaise: 80000,
      paymentStatus: 'DUE',
    });
    expect(kitPdf.buffer.subarray(0, 4).toString('ascii')).toBe('%PDF');

    try {
      const pupPdf = await generateInvoicePdfWithPuppeteer(htmlWithSig);
      expect(pupPdf.subarray(0, 4).toString('ascii')).toBe('%PDF');
    } catch (err) {
      expect((err as Error).message).toContain('No Chromium/Chrome/Edge');
    }
  });

  it('issues gapless CN/YYYY-YY/NNNN credit notes with replacement draft invoices, neutralizes credited dues, preserves frozen snapshots, and soft-deletes unpaid drafts', async () => {
    await seedTestUsers();
    const app = createApp();
    const admin = await loginAs(app, 'admin@clinic.local', TEST_PASSWORDS.admin);
    const reception = await loginAs(app, 'reception@clinic.local', TEST_PASSWORDS.receptionist);
    const doctorUser = await User.findOne({ email: 'doctor@clinic.local' });

    const patRes = await reception.agent
      .post('/api/patients')
      .set('X-CSRF-Token', reception.csrfToken)
      .send({
        name: 'Nandini Rao',
        gender: 'female',
        ageYears: 41,
        mobile: '+919845066778',
        consentGiven: true,
      })
      .expect(201);
    const patientId = (patRes.body as { patient: { id: string } }).patient.id;

    // Draft invoice (₹5,000) -> cannot issue credit note before finalizing
    const draftRes = await reception.agent
      .post('/api/invoices')
      .set('X-CSRF-Token', reception.csrfToken)
      .send({
        patientId,
        doctorId: doctorUser!.id,
        items: [{ description: 'Dental Crown', quantity: 1, ratePaise: 500000 }],
      })
      .expect(201);
    const origInvId = (draftRes.body as { invoice: { id: string } }).invoice.id;

    await reception.agent
      .post(`/api/invoices/${origInvId}/credit-note`)
      .set('X-CSRF-Token', reception.csrfToken)
      .send({ reason: 'Not finalized yet' })
      .expect(409);

    // Finalize original invoice -> INV/YYYY-YY/0001
    const fy = getFinancialYear(new Date());
    await reception.agent
      .post(`/api/invoices/${origInvId}/finalize`)
      .set('X-CSRF-Token', reception.csrfToken)
      .expect(200);

    // Update clinic name AFTER finalization -> original invoice snapshot stays frozen!
    await admin.agent
      .patch('/api/settings')
      .set('X-CSRF-Token', admin.csrfToken)
      .send({ name: 'Renamed Clinic Later' })
      .expect(200);

    const origVerifyRes = await Invoice.findById(origInvId);
    const publicOrig = await request(app)
      .get(`/api/invoices/verify/${origVerifyRes!.verificationToken}`)
      .expect(200);
    expect((publicOrig.body as { clinicName: string }).clinicName).toBe('Arogya Outpatient Clinic');

    // Issue Credit Note + Replacement draft invoice (₹4,000)
    const cnRes = await reception.agent
      .post(`/api/invoices/${origInvId}/credit-note`)
      .set('X-CSRF-Token', reception.csrfToken)
      .send({
        reason: 'Applied senior citizen package rate',
        createReplacement: true,
        replacementItems: [
          { description: 'Dental Crown (Revised)', quantity: 1, ratePaise: 400000 },
        ],
      })
      .expect(201);

    const cnBody = cnRes.body as {
      creditNote: {
        id: string;
        kind: string;
        invoiceNo: string;
        creditNoteForInvoiceId: string;
        creditNoteForInvoiceNo: string;
        verificationToken: string;
        totalPaise: number;
      };
      originalInvoice: { hasCreditNote: boolean; balancePaise: number; creditNoteNo: string };
      replacementInvoice: {
        id: string;
        status: string;
        replacesInvoiceId: string;
        totalPaise: number;
      };
    };
    expect(cnBody.creditNote.kind).toBe('credit_note');
    expect(cnBody.creditNote.invoiceNo).toBe(`CN/${fy}/0001`);
    expect(cnBody.creditNote.creditNoteForInvoiceId).toBe(origInvId);
    expect(cnBody.creditNote.creditNoteForInvoiceNo).toBe(`INV/${fy}/0001`);
    expect(cnBody.creditNote.totalPaise).toBe(500000);
    expect(cnBody.originalInvoice.hasCreditNote).toBe(true);
    expect(cnBody.originalInvoice.balancePaise).toBe(0);
    expect(cnBody.originalInvoice.creditNoteNo).toBe(`CN/${fy}/0001`);
    expect(cnBody.replacementInvoice.status).toBe('draft');
    expect(cnBody.replacementInvoice.replacesInvoiceId).toBe(origInvId);
    expect(cnBody.replacementInvoice.totalPaise).toBe(400000);

    // Credit note is also publicly verifiable
    const cnVerify = await request(app)
      .get(`/api/invoices/verify/${cnBody.creditNote.verificationToken}`)
      .expect(200);
    expect(cnVerify.body).toMatchObject({
      verified: true,
      kind: 'credit_note',
      invoiceNo: `CN/${fy}/0001`,
      totalPaise: 500000,
    });

    // Duplicate credit note on same invoice rejected (409)
    await reception.agent
      .post(`/api/invoices/${origInvId}/credit-note`)
      .set('X-CSRF-Token', reception.csrfToken)
      .send({ reason: 'Second attempt' })
      .expect(409);

    // Payments cannot be recorded on credited invoice or credit note (409)
    await reception.agent
      .post('/api/payments')
      .set('X-CSRF-Token', reception.csrfToken)
      .send({ invoiceId: origInvId, amountPaise: 10000, mode: 'cash' })
      .expect(409);

    await reception.agent
      .post('/api/payments')
      .set('X-CSRF-Token', reception.csrfToken)
      .send({ invoiceId: cnBody.creditNote.id, amountPaise: 10000, mode: 'cash' })
      .expect(409);

    // Patient summary & payments summary reflect net ₹4,000 (not ₹9,000!)
    const [patSummaryRes, paySummaryRes] = await Promise.all([
      reception.agent.get(`/api/patients/${patientId}`).expect(200),
      reception.agent.get('/api/payments/summary').expect(200),
    ]);
    expect(
      (
        patSummaryRes.body as {
          summary: { totalBilledPaise: number; outstandingBalancePaise: number };
        }
      ).summary,
    ).toMatchObject({
      totalBilledPaise: 400000,
      outstandingBalancePaise: 400000,
    });
    expect((paySummaryRes.body as { totalOutstandingPaise: number }).totalOutstandingPaise).toBe(
      400000,
    );

    // Finalize replacement invoice -> gapless INV/YYYY-YY/0002
    const repFinRes = await reception.agent
      .post(`/api/invoices/${cnBody.replacementInvoice.id}/finalize`)
      .set('X-CSRF-Token', reception.csrfToken)
      .expect(200);
    expect((repFinRes.body as { invoice: { invoiceNo: string } }).invoice.invoiceNo).toBe(
      `INV/${fy}/0002`,
    );

    // Soft-delete an unpaid draft invoice (Admin only)
    const unpaidDraftRes = await reception.agent
      .post('/api/invoices')
      .set('X-CSRF-Token', reception.csrfToken)
      .send({
        patientId,
        items: [{ description: 'Mistaken Draft', quantity: 1, ratePaise: 25000 }],
      })
      .expect(201);
    const unpaidDraftId = (unpaidDraftRes.body as { invoice: { id: string } }).invoice.id;

    await reception.agent
      .delete(`/api/invoices/${unpaidDraftId}`)
      .set('X-CSRF-Token', reception.csrfToken)
      .expect(403);

    await admin.agent
      .delete(`/api/invoices/${unpaidDraftId}`)
      .set('X-CSRF-Token', admin.csrfToken)
      .expect(200);

    expect(await Invoice.findById(unpaidDraftId)).toBeNull();
    const softDeleted = await Invoice.findById(unpaidDraftId).setOptions({ includeDeleted: true });
    expect(softDeleted?.isDeleted).toBe(true);

    // Credited original invoice PDF renders CREDITED / VOID (never misleading PAID) and handles Referer origin
    const creditedPdf = await reception.agent
      .get(`/api/invoices/${origInvId}/pdf`)
      .set('Referer', 'http://localhost:5174/reception')
      .expect(200);
    expect(
      Buffer.from(creditedPdf.body as Buffer)
        .subarray(0, 4)
        .toString('ascii'),
    ).toBe('%PDF');

    const creditedHtml = renderInvoiceHtml({
      kind: 'invoice',
      status: 'finalized',
      isDuplicate: false,
      hasCreditNote: true,
      creditNoteNo: `CN/${fy}/0001`,
      invoiceNo: `INV/${fy}/0001`,
      issuedAt: new Date('2026-12-09T05:00:00.000Z'),
      clinic: {
        name: 'Arogya Clinic',
        address: 'MG Road',
        phone: '',
        registrationNo: 'REG-99',
      },
      patient: {
        name: 'Nandini Rao',
        uhid: 'CL-2026-000002',
        ageYears: 41,
        gender: 'female',
        mobile: '+919845066778',
      },
      doctor: null,
      items: [
        {
          description: 'Dental Crown',
          quantity: 1,
          ratePaise: 500000,
          discountPaise: 0,
          taxPct: 0,
          taxPaise: 0,
          amountPaise: 500000,
        },
      ],
      subtotalPaise: 500000,
      invoiceDiscountPaise: 0,
      discountPaise: 0,
      taxPaise: 0,
      totalPaise: 500000,
      payments: [],
      paidPaise: 0,
      balancePaise: 0,
      paymentStatus: 'PAID',
    });
    expect(creditedHtml).toContain('CREDITED / VOID');
    expect(creditedHtml).toContain(`Voided by Credit Note:</strong> CN/${fy}/0001`);
    expect(creditedHtml).not.toContain('· Reg: REG-99');
    expect(creditedHtml).toContain('Reg: REG-99');

    // Multi-page PDFKit invoice with 25 items + wrapped payment reference renders cleanly
    const manyItems = Array.from({ length: 25 }, (_, i) => ({
      description: `Diagnostic Procedure #${i + 1} with detailed outpatient clinical description`,
      quantity: 1,
      ratePaise: 10000,
      discountPaise: 0,
      taxPct: 0,
      taxPaise: 0,
      amountPaise: 10000,
    }));
    const multiPagePdf = await generateInvoicePdf({
      kind: 'invoice',
      status: 'finalized',
      isDuplicate: true,
      invoiceNo: `INV/${fy}/0099`,
      issuedAt: new Date('2026-12-09T05:00:00.000Z'),
      clinic: {
        name: 'Arogya Clinic',
        address: 'MG Road',
        phone: '+918041239999',
        registrationNo: 'REG-99',
      },
      patient: {
        name: 'Nandini Rao',
        uhid: 'CL-2026-000002',
        ageYears: 41,
        gender: 'female',
        mobile: '+919845066778',
      },
      doctor: null,
      items: manyItems,
      subtotalPaise: 250000,
      invoiceDiscountPaise: 0,
      discountPaise: 0,
      taxPaise: 0,
      totalPaise: 250000,
      payments: [
        {
          receiptNo: `REC/${fy}/0001`,
          paidAt: new Date('2026-12-09T05:00:00.000Z'),
          mode: 'upi',
          reference:
            'UPI-LONG-REFERENCE-STRING-1234567890-ABCDEFGHIJKLMNOPQRSTUVWXYZ-EXTRA-DETAIL-FOR-LINE-WRAP',
          amountPaise: 100000,
        },
      ],
      paidPaise: 100000,
      balancePaise: 150000,
      paymentStatus: 'PARTLY PAID',
    });
    expect(multiPagePdf.buffer.subarray(0, 4).toString('ascii')).toBe('%PDF');
    expect(multiPagePdf.buffer.length).toBeGreaterThan(2000);
  });
});
