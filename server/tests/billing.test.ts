import { describe, expect, it } from 'vitest';
import { createApp } from '../src/app.js';
import {
  generatePaymentReceiptPdf,
  generateReceiptPdfWithPuppeteer,
  renderReceiptHtml,
} from '../src/services/pdf.service.js';
import { User } from '../src/models/User.js';
import { paiseToIndianWords } from '../src/utils/money.js';
import { addISTDays, getFinancialYear, getISTDateKey } from '../src/utils/time.js';
import { loginAs, seedTestUsers, TEST_PASSWORDS } from './helpers/http.js';

describe('Phase 6: Services, Invoices, Payments, Installments, Reversals & PDF Receipts (R3, X1, X2)', () => {
  it('runs the full R3 ₹12,000 installment scenario, gapless receipts, overpayment guard, rounding, and overdue list', async () => {
    await seedTestUsers();
    const app = createApp();
    const admin = await loginAs(app, 'admin@clinic.local', TEST_PASSWORDS.admin);
    const reception = await loginAs(app, 'reception@clinic.local', TEST_PASSWORDS.receptionist);
    const doctor = await loginAs(app, 'doctor@clinic.local', TEST_PASSWORDS.doctor);
    const doctorUser = await User.findOne({ email: 'doctor@clinic.local' });

    // Admin creates a service in price list (integer paise only)
    await admin.agent
      .post('/api/services')
      .set('X-CSRF-Token', admin.csrfToken)
      .send({ name: 'Bad Float', defaultPricePaise: 100.5 })
      .expect(400);

    const svcRes = await admin.agent
      .post('/api/services')
      .set('X-CSRF-Token', admin.csrfToken)
      .send({
        name: 'Root Canal & Crown Package',
        category: 'Dental',
        defaultPricePaise: 1200000, // ₹12,000
        taxPct: 0,
        isActive: true,
      })
      .expect(201);
    const serviceId = (svcRes.body as { service: { id: string } }).service.id;

    // Receptionist registers a patient and checks in
    const patRes = await reception.agent
      .post('/api/patients')
      .set('X-CSRF-Token', reception.csrfToken)
      .send({
        name: 'Kavya Sharma',
        gender: 'female',
        ageYears: 34,
        mobile: '+919845011223',
        consentGiven: true,
      })
      .expect(201);
    const patientId = (patRes.body as { patient: { id: string } }).patient.id;

    const visitRes = await reception.agent
      .post('/api/visits')
      .set('X-CSRF-Token', reception.csrfToken)
      .send({
        patientId,
        doctorId: doctorUser!.id,
        type: 'new',
        chiefComplaint: 'Toothache',
        status: 'Waiting',
      })
      .expect(201);
    const visitId = (visitRes.body as { visit: { id: string } }).visit.id;

    // Doctor cannot create invoice (X1)
    await doctor.agent
      .post('/api/invoices')
      .set('X-CSRF-Token', doctor.csrfToken)
      .send({
        patientId,
        items: [{ serviceId, quantity: 1 }],
      })
      .expect(403);

    // Receptionist creates ₹12,000 draft invoice from service catalog
    const invRes = await reception.agent
      .post('/api/invoices')
      .set('X-CSRF-Token', reception.csrfToken)
      .send({
        patientId,
        visitId,
        items: [{ serviceId, quantity: 1 }],
      })
      .expect(201);
    const invoice = (
      invRes.body as {
        invoice: {
          id: string;
          totalPaise: number;
          paidPaise: number;
          balancePaise: number;
          paymentStatus: string;
          status: string;
        };
      }
    ).invoice;
    expect(invoice.status).toBe('draft');
    expect(invoice.totalPaise).toBe(1200000);
    expect(invoice.paidPaise).toBe(0);
    expect(invoice.balancePaise).toBe(1200000);
    expect(invoice.paymentStatus).toBe('DUE');

    // Create InstallmentPlan: ₹4,000 down payment + 4 monthly installments of ₹2,000
    const futureFirstDue = addISTDays(getISTDateKey(new Date()), 10);
    const planRes = await reception.agent
      .post('/api/installments')
      .set('X-CSRF-Token', reception.csrfToken)
      .send({
        invoiceId: invoice.id,
        downPaymentPaise: 400000,
        numberOfInstallments: 4,
        frequency: 'monthly',
        firstDueDate: futureFirstDue,
        downPaymentMode: 'upi',
        downPaymentReference: 'UPI-DOWN-001',
      })
      .expect(201);

    const fy = getFinancialYear(new Date());
    const planBody = planRes.body as {
      installmentPlan: {
        id: string;
        downPaymentPaise: number;
        schedule: Array<{
          sequence: number;
          amountPaise: number;
          paidPaise: number;
          status: string;
        }>;
      };
      downPaymentReceipt: { id: string; receiptNo: string; amountPaise: number };
      invoice: { paidPaise: number; balancePaise: number; paymentStatus: string };
    };
    expect(planBody.downPaymentReceipt.receiptNo).toBe(`REC/${fy}/0001`);
    expect(planBody.downPaymentReceipt.amountPaise).toBe(400000);
    expect(planBody.invoice.paidPaise).toBe(400000);
    expect(planBody.invoice.balancePaise).toBe(800000);
    expect(planBody.invoice.paymentStatus).toBe('PARTLY PAID');
    expect(planBody.installmentPlan.schedule).toHaveLength(4);
    expect(planBody.installmentPlan.schedule.map((s) => s.amountPaise)).toEqual([
      200000, 200000, 200000, 200000,
    ]);

    // PDF receipt downloads cleanly with %PDF header
    const pdfRes = await reception.agent
      .get(`/api/payments/${planBody.downPaymentReceipt.id}/receipt`)
      .expect(200);
    expect(pdfRes.headers['content-type']).toContain('application/pdf');
    expect(
      Buffer.from(pdfRes.body as Buffer)
        .subarray(0, 4)
        .toString('ascii'),
    ).toBe('%PDF');

    // Pay ₹2,000 -> Installment 1 becomes Paid, balance = ₹6,000
    const pay1Res = await reception.agent
      .post('/api/payments')
      .set('X-CSRF-Token', reception.csrfToken)
      .send({
        invoiceId: invoice.id,
        amountPaise: 200000,
        mode: 'cash',
        note: 'Installment 1',
      })
      .expect(201);
    const pay1Body = pay1Res.body as {
      payment: { id: string; receiptNo: string };
      invoice: { paidPaise: number; balancePaise: number };
      installmentPlan: { schedule: Array<{ sequence: number; paidPaise: number; status: string }> };
    };
    expect(pay1Body.payment.receiptNo).toBe(`REC/${fy}/0002`);
    expect(pay1Body.invoice.paidPaise).toBe(600000);
    expect(pay1Body.invoice.balancePaise).toBe(600000);
    expect(pay1Body.installmentPlan.schedule[0]?.status).toBe('Paid');
    expect(pay1Body.installmentPlan.schedule[0]?.paidPaise).toBe(200000);
    expect(pay1Body.installmentPlan.schedule[1]?.status).toBe('Pending');

    // Pay ₹500 -> Installment 2 becomes Partial (paidPaise 50000)
    const pay2Res = await reception.agent
      .post('/api/payments')
      .set('X-CSRF-Token', reception.csrfToken)
      .send({
        invoiceId: invoice.id,
        amountPaise: 50000,
        mode: 'card',
        reference: 'CARD-4421',
      })
      .expect(201);
    const pay2Body = pay2Res.body as {
      payment: { id: string; receiptNo: string };
      invoice: { balancePaise: number };
      installmentPlan: { schedule: Array<{ sequence: number; paidPaise: number; status: string }> };
    };
    expect(pay2Body.payment.receiptNo).toBe(`REC/${fy}/0003`);
    expect(pay2Body.invoice.balancePaise).toBe(550000);
    expect(pay2Body.installmentPlan.schedule[1]?.status).toBe('Partial');
    expect(pay2Body.installmentPlan.schedule[1]?.paidPaise).toBe(50000);

    // Overpayment (> ₹5,500) is rejected and does NOT burn receipt number 0004
    const overRes = await reception.agent
      .post('/api/payments')
      .set('X-CSRF-Token', reception.csrfToken)
      .send({
        invoiceId: invoice.id,
        amountPaise: 550100,
        mode: 'cash',
      })
      .expect(409);
    expect((overRes.body as { error: { code: string } }).error.code).toBe('OVERPAYMENT_REJECTED');

    // Editing invoice total below already-paid (₹6,500) or while installment plan exists is rejected
    await reception.agent
      .patch(`/api/invoices/${invoice.id}`)
      .set('X-CSRF-Token', reception.csrfToken)
      .send({
        items: [{ description: 'Reduced Fee', quantity: 1, ratePaise: 500000 }],
      })
      .expect(409);

    // Visit queue & Patient detail show exact duesPendingPaise / outstandingBalancePaise
    const [patDetailRes, queueRes] = await Promise.all([
      doctor.agent.get(`/api/patients/${patientId}`).expect(200),
      doctor.agent.get('/api/visits').expect(200),
    ]);
    expect(
      (
        patDetailRes.body as {
          summary: {
            totalBilledPaise: number;
            totalPaidPaise: number;
            outstandingBalancePaise: number;
          };
        }
      ).summary,
    ).toMatchObject({
      totalBilledPaise: 1200000,
      totalPaidPaise: 650000,
      outstandingBalancePaise: 550000,
    });
    const queueVisit = (
      queueRes.body as { visits: Array<{ id: string; duesPendingPaise: number }> }
    ).visits.find((v) => v.id === visitId);
    expect(queueVisit?.duesPendingPaise).toBe(550000);

    // Rounding + Past-due Overdue Installment Test
    const inv2Res = await reception.agent
      .post('/api/invoices')
      .set('X-CSRF-Token', reception.csrfToken)
      .send({
        patientId,
        items: [{ description: 'Ortho Aligners', quantity: 1, ratePaise: 1000000 }], // ₹10,000
      })
      .expect(201);
    const inv2Id = (inv2Res.body as { invoice: { id: string } }).invoice.id;

    const pastDueDate = addISTDays(getISTDateKey(new Date()), -5);
    const roundingPlanRes = await reception.agent
      .post('/api/installments')
      .set('X-CSRF-Token', reception.csrfToken)
      .send({
        invoiceId: inv2Id,
        downPaymentPaise: 0,
        numberOfInstallments: 3,
        frequency: 'monthly',
        firstDueDate: pastDueDate,
      })
      .expect(201);
    const roundingSchedule = (
      roundingPlanRes.body as {
        installmentPlan: { schedule: Array<{ amountPaise: number; status: string }> };
      }
    ).installmentPlan.schedule;
    // Last installment absorbs rounding: 333333 + 333333 + 333334 = 1000000
    expect(roundingSchedule.map((s) => s.amountPaise)).toEqual([333333, 333333, 333334]);
    expect(roundingSchedule[0]?.status).toBe('Overdue');

    // Overdue endpoint lists the past-due installment with patient details
    const overdueRes = await reception.agent.get('/api/payments/overdue').expect(200);
    const overdueItems = (
      overdueRes.body as {
        items: Array<{
          invoiceId: string;
          patientName: string;
          patientMobile: string;
          daysOverdue: number;
          remainingPaise: number;
        }>;
      }
    ).items;
    const match = overdueItems.find((item) => item.invoiceId === inv2Id);
    expect(match).toBeDefined();
    expect(match?.patientName).toBe('Kavya Sharma');
    expect(match?.patientMobile).toBe('+919845011223');
    expect(match?.daysOverdue).toBeGreaterThanOrEqual(5);
    expect(match?.remainingPaise).toBe(333333);

    // Next valid payment gets gapless REC/.../0004 (proving rejected overpayment didn't skip a number!)
    const pay3Res = await reception.agent
      .post('/api/payments')
      .set('X-CSRF-Token', reception.csrfToken)
      .send({
        invoiceId: invoice.id,
        amountPaise: 100000,
        mode: 'bank_transfer',
        reference: 'NEFT-99',
      })
      .expect(201);
    expect((pay3Res.body as { payment: { receiptNo: string } }).payment.receiptNo).toBe(
      `REC/${fy}/0004`,
    );
  });

  it('enforces payment reversal request + admin approval/rejection, installment rollback, summary by mode, and concurrent overpayment prevention', async () => {
    await seedTestUsers();
    const app = createApp();
    const admin = await loginAs(app, 'admin@clinic.local', TEST_PASSWORDS.admin);
    const reception = await loginAs(app, 'reception@clinic.local', TEST_PASSWORDS.receptionist);

    const patRes = await reception.agent
      .post('/api/patients')
      .set('X-CSRF-Token', reception.csrfToken)
      .send({
        name: 'Vikram Joshi',
        gender: 'male',
        ageYears: 45,
        mobile: '+919845099887',
        consentGiven: true,
      })
      .expect(201);
    const patientId = (patRes.body as { patient: { id: string } }).patient.id;

    // Server-computed tax & discount in integer paise (X2)
    const invRes = await reception.agent
      .post('/api/invoices')
      .set('X-CSRF-Token', reception.csrfToken)
      .send({
        patientId,
        items: [
          {
            description: 'Lab Panel',
            quantity: 2,
            ratePaise: 150000, // 2 * 1500 = 3000
            discountPaise: 50000, // -500 = 2500 taxable
            taxPct: 18, // 18% of 2500 = 450 -> 2950 total
          },
        ],
      })
      .expect(201);
    const invoice = (
      invRes.body as {
        invoice: {
          id: string;
          subtotalPaise: number;
          discountPaise: number;
          taxPaise: number;
          totalPaise: number;
        };
      }
    ).invoice;
    expect(invoice.subtotalPaise).toBe(300000);
    expect(invoice.discountPaise).toBe(50000);
    expect(invoice.taxPaise).toBe(45000);
    expect(invoice.totalPaise).toBe(295000);

    // Setup 2-part installment plan (₹950 down + 2 x ₹1,000)
    const futureDate = addISTDays(getISTDateKey(new Date()), 14);
    await reception.agent
      .post('/api/installments')
      .set('X-CSRF-Token', reception.csrfToken)
      .send({
        invoiceId: invoice.id,
        downPaymentPaise: 95000,
        numberOfInstallments: 2,
        frequency: 'weekly',
        firstDueDate: futureDate,
        downPaymentMode: 'cash',
      })
      .expect(201);

    // Pay ₹1,000 via UPI -> Installment 1 Paid
    const payRes = await reception.agent
      .post('/api/payments')
      .set('X-CSRF-Token', reception.csrfToken)
      .send({
        invoiceId: invoice.id,
        amountPaise: 100000,
        mode: 'upi',
        reference: 'UPI-ERR-1',
      })
      .expect(201);
    const paymentId = (payRes.body as { payment: { id: string } }).payment.id;

    // Receptionist requests reversal; cannot approve directly (403)
    const reqRevRes = await reception.agent
      .post(`/api/payments/${paymentId}/request-reversal`)
      .set('X-CSRF-Token', reception.csrfToken)
      .send({ reason: 'Double-swiped UPI entry' })
      .expect(200);
    expect(
      (reqRevRes.body as { payment: { reversalRequestStatus: string } }).payment
        .reversalRequestStatus,
    ).toBe('pending');

    await reception.agent
      .post(`/api/payments/${paymentId}/reverse`)
      .set('X-CSRF-Token', reception.csrfToken)
      .send({ reason: 'Unauthorized attempt' })
      .expect(403);

    // Summary reflects pending reversal count & collection by mode
    const summaryBefore = await reception.agent.get('/api/payments/summary').expect(200);
    expect(
      summaryBefore.body as {
        todayTotalPaise: number;
        byMode: { cash: number; upi: number };
        pendingReversalCount: number;
      },
    ).toMatchObject({
      todayTotalPaise: 195000,
      byMode: { cash: 95000, upi: 100000 },
      pendingReversalCount: 1,
    });

    // Admin approves reversal -> creates negative entry (-100000) & rolls back Installment 1 to Pending
    const revRes = await admin.agent
      .post(`/api/payments/${paymentId}/reverse`)
      .set('X-CSRF-Token', admin.csrfToken)
      .send({})
      .expect(201);
    const revBody = revRes.body as {
      reversalPayment: { amountPaise: number; reversalOf: string; reversalReason: string };
      invoice: { paidPaise: number; balancePaise: number };
      installmentPlan: { schedule: Array<{ paidPaise: number; status: string }> };
    };
    expect(revBody.reversalPayment.amountPaise).toBe(-100000);
    expect(revBody.reversalPayment.reversalOf).toBe(paymentId);
    expect(revBody.reversalPayment.reversalReason).toBe('Double-swiped UPI entry');
    expect(revBody.invoice.paidPaise).toBe(95000);
    expect(revBody.invoice.balancePaise).toBe(200000);
    expect(revBody.installmentPlan.schedule[0]?.paidPaise).toBe(0);
    expect(revBody.installmentPlan.schedule[0]?.status).toBe('Pending');

    // Second reversal of same payment is blocked
    await admin.agent
      .post(`/api/payments/${paymentId}/reverse`)
      .set('X-CSRF-Token', admin.csrfToken)
      .send({ reason: 'Duplicate reversal' })
      .expect(409);

    // Summary after reversal: UPI net = 0, cash = 95000, totalOutstanding = 200000, pending = 0
    const summaryAfter = await reception.agent.get('/api/payments/summary').expect(200);
    expect(
      summaryAfter.body as {
        todayTotalPaise: number;
        byMode: { cash: number; upi: number };
        totalOutstandingPaise: number;
        pendingReversalCount: number;
      },
    ).toMatchObject({
      todayTotalPaise: 95000,
      byMode: { cash: 95000, upi: 0 },
      totalOutstandingPaise: 200000,
      pendingReversalCount: 0,
    });

    // Concurrent full-balance payments race: only 1 succeeds, never overpays!
    const [race1, race2] = await Promise.all([
      reception.agent
        .post('/api/payments')
        .set('X-CSRF-Token', reception.csrfToken)
        .send({ invoiceId: invoice.id, amountPaise: 200000, mode: 'card' }),
      reception.agent
        .post('/api/payments')
        .set('X-CSRF-Token', reception.csrfToken)
        .send({ invoiceId: invoice.id, amountPaise: 200000, mode: 'cash' }),
    ]);
    const statuses = [race1.status, race2.status].sort();
    expect(statuses).toEqual([201, 409]);

    const finalInvRes = await reception.agent.get(`/api/invoices/${invoice.id}`).expect(200);
    expect(
      (finalInvRes.body as { invoice: { balancePaise: number; paymentStatus: string } }).invoice,
    ).toMatchObject({
      balancePaise: 0,
      paymentStatus: 'PAID',
    });
  });

  it('escapes HTML in receipt template, converts Indian words cleanly, and generates PDF via PDFKit (and Puppeteer if browser installed)', async () => {
    expect(paiseToIndianWords(12345600)).toBe(
      'Rupees One Lakh Twenty Three Thousand Four Hundred Fifty Six Only',
    );
    expect(paiseToIndianWords(1234560000)).toBe(
      'Rupees One Crore Twenty Three Lakh Forty Five Thousand Six Hundred Only',
    );
    expect(paiseToIndianWords(1200050)).toBe('Rupees Twelve Thousand and Fifty Paise Only');

    const html = renderReceiptHtml({
      clinicName: 'Arogya <Script> Clinic',
      clinicAddress: '14 MG Road',
      clinicPhone: '+918041234567',
      clinicRegistrationNo: 'KA-001',
      receiptNo: 'REC/2026-27/0001',
      paidAt: new Date('2026-12-07T06:30:00.000Z'),
      patientName: '<img src=x onerror=alert(1)>',
      patientUhid: 'CL-2026-000001',
      patientMobile: '+919800000001',
      invoiceRef: 'DRAFT-123456',
      invoiceTotalPaise: 1200000,
      invoicePaidPaise: 400000,
      invoiceBalancePaise: 800000,
      amountPaise: 400000,
      mode: 'upi',
      reference: 'UPI-123',
      receivedByName: 'Priya Nair',
    });
    expect(html).not.toContain('<script>');
    expect(html).not.toContain('<img src=x');
    expect(html).toContain('&lt;img src=x onerror=alert(1)&gt;');
    expect(html).toContain('Rupees Four Thousand Only');

    const kitPdf = await generatePaymentReceiptPdf({
      clinicName: 'Arogya Clinic',
      clinicAddress: '14 MG Road',
      clinicPhone: '+918041234567',
      clinicRegistrationNo: 'KA-001',
      receiptNo: 'REC/2026-27/0001',
      paidAt: new Date('2026-12-07T06:30:00.000Z'),
      patientName: 'Test Patient',
      patientUhid: 'CL-2026-000001',
      patientMobile: '+919800000001',
      invoiceRef: 'DRAFT-123456',
      invoiceTotalPaise: 1200000,
      invoicePaidPaise: 400000,
      invoiceBalancePaise: 800000,
      amountPaise: 400000,
      mode: 'cash',
      receivedByName: 'Priya Nair',
    });
    expect(kitPdf.engine).toBe('pdfkit');
    expect(kitPdf.buffer.subarray(0, 4).toString('ascii')).toBe('%PDF');

    // Verify Puppeteer path works if Chrome/Edge exists on host
    try {
      const pupBuffer = await generateReceiptPdfWithPuppeteer(html);
      expect(pupBuffer.subarray(0, 4).toString('ascii')).toBe('%PDF');
    } catch (err) {
      // Acceptable only when Chromium/Chrome/Edge is absent on host
      expect((err as Error).message).toContain('No Chromium/Chrome/Edge');
    }
  });

  it('handles invoiceDiscountPaise partial PATCH, custom installment dates & guards, reject-reversal, softDeletePayment integrity, and multi-invoice patient balances', async () => {
    await seedTestUsers();
    const app = createApp();
    const admin = await loginAs(app, 'admin@clinic.local', TEST_PASSWORDS.admin);
    const reception = await loginAs(app, 'reception@clinic.local', TEST_PASSWORDS.receptionist);
    const doctorUser = await User.findOne({ email: 'doctor@clinic.local' });

    const patRes = await reception.agent
      .post('/api/patients')
      .set('X-CSRF-Token', reception.csrfToken)
      .send({
        name: 'Meera Deshmukh',
        gender: 'female',
        ageYears: 29,
        mobile: '+919845077889',
        consentGiven: true,
      })
      .expect(201);
    const patientId = (patRes.body as { patient: { id: string } }).patient.id;

    const visitRes = await reception.agent
      .post('/api/visits')
      .set('X-CSRF-Token', reception.csrfToken)
      .send({
        patientId,
        doctorId: doctorUser!.id,
        type: 'new',
        chiefComplaint: 'Checkup',
        status: 'Waiting',
      })
      .expect(201);
    const visitId = (visitRes.body as { visit: { id: string } }).visit.id;

    // 1. Draft invoice with invoiceDiscountPaise, then PATCH invoiceDiscountPaise alone, then PATCH items preserving invoiceDiscountPaise
    const inv1Res = await reception.agent
      .post('/api/invoices')
      .set('X-CSRF-Token', reception.csrfToken)
      .send({
        patientId,
        visitId,
        items: [{ description: 'Consultation', quantity: 1, ratePaise: 100000 }],
        invoiceDiscountPaise: 10000,
      })
      .expect(201);
    const inv1Id = (inv1Res.body as { invoice: { id: string; totalPaise: number } }).invoice.id;
    expect((inv1Res.body as { invoice: { totalPaise: number } }).invoice.totalPaise).toBe(90000);

    const patchDiscRes = await reception.agent
      .patch(`/api/invoices/${inv1Id}`)
      .set('X-CSRF-Token', reception.csrfToken)
      .send({ invoiceDiscountPaise: 20000 })
      .expect(200);
    expect(
      (patchDiscRes.body as { invoice: { totalPaise: number; invoiceDiscountPaise: number } })
        .invoice,
    ).toMatchObject({ totalPaise: 80000, invoiceDiscountPaise: 20000 });

    const patchItemsRes = await reception.agent
      .patch(`/api/invoices/${inv1Id}`)
      .set('X-CSRF-Token', reception.csrfToken)
      .send({ items: [{ description: 'Extended Consult', quantity: 1, ratePaise: 120000 }] })
      .expect(200);
    expect(
      (patchItemsRes.body as { invoice: { totalPaise: number; invoiceDiscountPaise: number } })
        .invoice,
    ).toMatchObject({ totalPaise: 100000, invoiceDiscountPaise: 20000 });

    // Pay inv1 in full (₹1,000)
    await reception.agent
      .post('/api/payments')
      .set('X-CSRF-Token', reception.csrfToken)
      .send({ invoiceId: inv1Id, amountPaise: 100000, mode: 'cash' })
      .expect(201);

    // Installment plan on already-paid invoice is rejected with 409 INVOICE_ALREADY_PAID
    const paidPlanRes = await reception.agent
      .post('/api/installments')
      .set('X-CSRF-Token', reception.csrfToken)
      .send({
        invoiceId: inv1Id,
        downPaymentPaise: 0,
        numberOfInstallments: 2,
        frequency: 'monthly',
      })
      .expect(409);
    expect((paidPlanRes.body as { error: { code: string } }).error.code).toBe(
      'INVOICE_ALREADY_PAID',
    );

    // 2. Second invoice (₹500) + invalid calendar date + small financed amount guard + custom dates
    const inv2Res = await reception.agent
      .post('/api/invoices')
      .set('X-CSRF-Token', reception.csrfToken)
      .send({
        patientId,
        items: [{ description: 'Dressing', quantity: 1, ratePaise: 50000 }],
      })
      .expect(201);
    const inv2Id = (inv2Res.body as { invoice: { id: string } }).invoice.id;

    await reception.agent
      .post('/api/installments')
      .set('X-CSRF-Token', reception.csrfToken)
      .send({
        invoiceId: inv2Id,
        downPaymentPaise: 0,
        numberOfInstallments: 2,
        frequency: 'custom',
        customDates: ['2026-02-30', '2026-03-30'],
      })
      .expect(400);

    await reception.agent
      .post('/api/installments')
      .set('X-CSRF-Token', reception.csrfToken)
      .send({
        invoiceId: inv2Id,
        downPaymentPaise: 49999,
        numberOfInstallments: 3,
        frequency: 'monthly',
      })
      .expect(400);

    const d1 = addISTDays(getISTDateKey(new Date()), 5);
    const d2 = addISTDays(getISTDateKey(new Date()), 20);
    const customPlanRes = await reception.agent
      .post('/api/installments')
      .set('X-CSRF-Token', reception.csrfToken)
      .send({
        invoiceId: inv2Id,
        downPaymentPaise: 10000,
        numberOfInstallments: 2,
        frequency: 'custom',
        customDates: [d1, d2],
        downPaymentMode: 'upi',
      })
      .expect(201);
    expect(
      (
        customPlanRes.body as {
          installmentPlan: { frequency: string; schedule: Array<{ dueDateIST: string }> };
        }
      ).installmentPlan.schedule.map((s) => s.dueDateIST),
    ).toEqual([d1, d2]);

    // Multi-invoice patient balance: inv1 (100000 paid) + inv2 (50000 total - 10000 paid = 40000 due)
    const patDetail = await reception.agent.get(`/api/patients/${patientId}`).expect(200);
    expect(
      (patDetail.body as { summary: { totalBilledPaise: number; outstandingBalancePaise: number } })
        .summary,
    ).toMatchObject({
      totalBilledPaise: 150000,
      outstandingBalancePaise: 40000,
    });

    // 3. Reject reversal flow + re-request + approve + soft-delete protection
    const payInv2Res = await reception.agent
      .post('/api/payments')
      .set('X-CSRF-Token', reception.csrfToken)
      .send({ invoiceId: inv2Id, amountPaise: 20000, mode: 'cash' })
      .expect(201);
    const payInv2Id = (payInv2Res.body as { payment: { id: string } }).payment.id;

    await reception.agent
      .post(`/api/payments/${payInv2Id}/request-reversal`)
      .set('X-CSRF-Token', reception.csrfToken)
      .send({ reason: 'Check amount' })
      .expect(200);

    const rejRes = await admin.agent
      .post(`/api/payments/${payInv2Id}/reject-reversal`)
      .set('X-CSRF-Token', admin.csrfToken)
      .send({ reason: 'Verified cash drawer matches' })
      .expect(200);
    expect(
      (rejRes.body as { payment: { reversalRequestStatus: string } }).payment.reversalRequestStatus,
    ).toBe('rejected');

    // Can re-request and approve reversal
    await reception.agent
      .post(`/api/payments/${payInv2Id}/request-reversal`)
      .set('X-CSRF-Token', reception.csrfToken)
      .send({ reason: 'Confirmed mistake' })
      .expect(200);

    const revRes = await admin.agent
      .post(`/api/payments/${payInv2Id}/reverse`)
      .set('X-CSRF-Token', admin.csrfToken)
      .send({})
      .expect(201);
    const revPayId = (revRes.body as { reversalPayment: { id: string } }).reversalPayment.id;

    // Cannot soft-delete original payment while its reversal is active
    const delOrigRes = await admin.agent
      .delete(`/api/payments/${payInv2Id}`)
      .set('X-CSRF-Token', admin.csrfToken)
      .expect(409);
    expect((delOrigRes.body as { error: { code: string } }).error.code).toBe(
      'PAYMENT_HAS_REVERSAL',
    );

    // Soft-deleting the reversal resets original reversalRequestStatus to 'none' and restores paid amount,
    // then soft-deleting the original rolls back installment schedule cleanly.
    await admin.agent
      .delete(`/api/payments/${revPayId}`)
      .set('X-CSRF-Token', admin.csrfToken)
      .expect(200);

    const afterRevDelete = await reception.agent.get(`/api/invoices/${inv2Id}`).expect(200);
    expect(
      (
        afterRevDelete.body as {
          invoice: { paidPaise: number; balancePaise: number };
          payments: Array<{ id: string; reversalRequestStatus: string }>;
          installmentPlan: { schedule: Array<{ status: string }> };
        }
      ).payments.find((p) => p.id === payInv2Id)?.reversalRequestStatus,
    ).toBe('none');
    expect(
      (afterRevDelete.body as { installmentPlan: { schedule: Array<{ status: string }> } })
        .installmentPlan.schedule[0]?.status,
    ).toBe('Paid');

    await admin.agent
      .delete(`/api/payments/${payInv2Id}`)
      .set('X-CSRF-Token', admin.csrfToken)
      .expect(200);

    const afterOrigDelete = await reception.agent.get(`/api/invoices/${inv2Id}`).expect(200);
    expect(
      (
        afterOrigDelete.body as {
          invoice: { paidPaise: number; balancePaise: number };
          installmentPlan: { schedule: Array<{ paidPaise: number; status: string }> };
        }
      ).invoice,
    ).toMatchObject({ paidPaise: 10000, balancePaise: 40000 });
    expect(
      (
        afterOrigDelete.body as {
          installmentPlan: { schedule: Array<{ paidPaise: number; status: string }> };
        }
      ).installmentPlan.schedule[0],
    ).toMatchObject({ paidPaise: 0, status: 'Pending' });
  });
});
