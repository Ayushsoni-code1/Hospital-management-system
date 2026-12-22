import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { createApp } from '../src/app.js';
import { AuditLog } from '../src/models/AuditLog.js';
import { ClinicalNote } from '../src/models/ClinicalNote.js';
import { Medicine } from '../src/models/Medicine.js';
import { MedicineDispense } from '../src/models/MedicineDispense.js';
import { seedDemoClinicData } from '../src/services/seed.service.js';
import { addISTDays, getISTDateKey } from '../src/utils/time.js';
import { loginAs, seedTestUsers, TEST_PASSWORDS } from './helpers/http.js';

describe('Medicine Dispense Cashier Counter (RBAC, Atomic Stock, Billing, X1, X2)', () => {
  async function createPatientAndVisit(
    rec: Awaited<ReturnType<typeof loginAs>>,
    doctorId: string,
    name: string,
    mobile: string,
  ) {
    const pRes = await rec.agent
      .post('/api/patients')
      .set('X-CSRF-Token', rec.csrfToken)
      .send({
        name,
        gender: 'female',
        ageYears: 29,
        mobile,
        allergies: ['Sulfa'],
        consentGiven: true,
      })
      .expect(201);
    const patient = (pRes.body as { patient: { id: string; uhid: string; name: string } }).patient;

    const vRes = await rec.agent
      .post('/api/visits')
      .set('X-CSRF-Token', rec.csrfToken)
      .send({
        patientId: patient.id,
        doctorId,
        type: 'new',
        chiefComplaint: 'High fever & body ache',
        status: 'Waiting',
      })
      .expect(201);
    const visit = (vRes.body as { visit: { id: string } }).visit;
    return { patient, visit };
  }

  it('enforces strict X1 RBAC across /api/pharmacy/* routes and validates Admin catalog + integer paise', async () => {
    await seedTestUsers();
    const app = createApp();

    // Unauthenticated blocked
    await request(app).get('/api/pharmacy/medicines').expect(401);
    await request(app).get('/api/pharmacy/summary').expect(401);
    await request(app).get('/api/pharmacy/dispenses').expect(401);

    const admin = await loginAs(app, 'admin@clinic.local', TEST_PASSWORDS.admin);
    const doctor = await loginAs(app, 'doctor@clinic.local', TEST_PASSWORDS.doctor);
    const rec = await loginAs(app, 'reception@clinic.local', TEST_PASSWORDS.receptionist);

    // Doctor cannot mutate catalog, read pharmacy summary/prescriptions-for-dispense, or dispense
    await doctor.agent
      .post('/api/pharmacy/medicines')
      .set('X-CSRF-Token', doctor.csrfToken)
      .send({ name: 'Doc Med', unit: 'tablet', stockQty: 10, mrpPaise: 500 })
      .expect(403);
    await doctor.agent.get('/api/pharmacy/summary').expect(403);
    await doctor.agent.get(`/api/pharmacy/patients/${doctor.user.id}/prescriptions`).expect(403);
    await doctor.agent
      .post('/api/pharmacy/dispenses')
      .set('X-CSRF-Token', doctor.csrfToken)
      .send({
        patientId: doctor.user.id,
        items: [{ name: 'Custom', quantity: 1, ratePaise: 100 }],
      })
      .expect(403);

    // Receptionist can read catalog & summary, but cannot mutate medicine catalog
    await rec.agent.get('/api/pharmacy/medicines').expect(200);
    await rec.agent.get('/api/pharmacy/summary').expect(200);
    await rec.agent
      .post('/api/pharmacy/medicines')
      .set('X-CSRF-Token', rec.csrfToken)
      .send({ name: 'Rec Med', unit: 'tablet', stockQty: 10, mrpPaise: 500 })
      .expect(403);

    // Non-integer paise rejected (X2)
    await admin.agent
      .post('/api/pharmacy/medicines')
      .set('X-CSRF-Token', admin.csrfToken)
      .send({ name: 'Fractional Med', unit: 'tablet', stockQty: 10, mrpPaise: 12.5 })
      .expect(400);

    const futureExpiry = addISTDays(getISTDateKey(new Date()), 90);
    const createdRes = await admin.agent
      .post('/api/pharmacy/medicines')
      .set('X-CSRF-Token', admin.csrfToken)
      .send({
        name: 'Dolo 650mg Tablet',
        genericName: 'Paracetamol',
        batchNo: 'DOLO-99',
        expiryDate: futureExpiry,
        unit: 'tablet',
        stockQty: 8,
        reorderLevel: 10,
        mrpPaise: 320,
        taxPct: 5,
        isActive: true,
      })
      .expect(201);

    const medId = (createdRes.body as { medicine: { id: string; isLowStock: boolean } }).medicine
      .id;
    expect((createdRes.body as { medicine: { isLowStock: boolean } }).medicine.isLowStock).toBe(
      true,
    );

    // Stock delta adjustment
    const patchedRes = await admin.agent
      .patch(`/api/pharmacy/medicines/${medId}`)
      .set('X-CSRF-Token', admin.csrfToken)
      .send({ adjustStockDelta: 12 })
      .expect(200);
    expect(
      (patchedRes.body as { medicine: { stockQty: number; isLowStock: boolean } }).medicine
        .stockQty,
    ).toBe(20);
    expect((patchedRes.body as { medicine: { isLowStock: boolean } }).medicine.isLowStock).toBe(
      false,
    );

    // Over-decrement rejected cleanly
    await admin.agent
      .patch(`/api/pharmacy/medicines/${medId}`)
      .set('X-CSRF-Token', admin.csrfToken)
      .send({ adjustStockDelta: -25 })
      .expect(409);

    // Soft delete hides from active query but preserves record in DB
    await admin.agent
      .delete(`/api/pharmacy/medicines/${medId}`)
      .set('X-CSRF-Token', admin.csrfToken)
      .expect(200);

    const listAfterDelete = await rec.agent
      .get('/api/pharmacy/medicines?activeOnly=true')
      .expect(200);
    expect(
      (listAfterDelete.body as { medicines: Array<{ id: string }> }).medicines.some(
        (m) => m.id === medId,
      ),
    ).toBe(false);

    const dbDeleted = await Medicine.findById(medId).setOptions({ includeDeleted: true });
    expect(dbDeleted?.isDeleted).toBe(true);
    expect(dbDeleted?.isActive).toBe(false);
  });

  it('matches prescriptions without exposing privateNote, dispenses atomically with bill & receipt, prevents race/overpayment/expired, and restocks on cancel', async () => {
    await seedTestUsers();
    const app = createApp();
    const admin = await loginAs(app, 'admin@clinic.local', TEST_PASSWORDS.admin);
    const doctor = await loginAs(app, 'doctor@clinic.local', TEST_PASSWORDS.doctor);
    const rec = await loginAs(app, 'reception@clinic.local', TEST_PASSWORDS.receptionist);

    const futureExpiry = addISTDays(getISTDateKey(new Date()), 120);
    const pastExpiry = addISTDays(getISTDateKey(new Date()), -5);

    const [activeMedRes, expiredMedRes] = await Promise.all([
      admin.agent
        .post('/api/pharmacy/medicines')
        .set('X-CSRF-Token', admin.csrfToken)
        .send({
          name: 'Azithromycin 500mg Tablet',
          genericName: 'Azithromycin',
          batchNo: 'AZI-500',
          expiryDate: futureExpiry,
          unit: 'tablet',
          stockQty: 5,
          reorderLevel: 2,
          mrpPaise: 2000,
          taxPct: 12,
          isActive: true,
        })
        .expect(201),
      admin.agent
        .post('/api/pharmacy/medicines')
        .set('X-CSRF-Token', admin.csrfToken)
        .send({
          name: 'Expired Syrup',
          batchNo: 'OLD-1',
          expiryDate: pastExpiry,
          unit: 'bottle',
          stockQty: 10,
          reorderLevel: 2,
          mrpPaise: 5000,
          taxPct: 5,
          isActive: true,
        })
        .expect(201),
    ]);

    const activeMedId = (activeMedRes.body as { medicine: { id: string } }).medicine.id;
    const expiredMedId = (expiredMedRes.body as { medicine: { id: string } }).medicine.id;

    const { patient, visit } = await createPatientAndVisit(
      rec,
      doctor.user.id,
      'Meera Dispense Test',
      '+919822334455',
    );

    // Doctor moves visit In Consultation & writes prescription + secret privateNote
    await doctor.agent
      .patch(`/api/visits/${visit.id}/status`)
      .set('X-CSRF-Token', doctor.csrfToken)
      .send({ status: 'In Consultation' })
      .expect(200);

    await ClinicalNote.create({
      visitId: visit.id,
      patientId: patient.id,
      doctorId: doctor.user.id,
      diagnosis: 'Bacterial pharyngitis',
      sharedNotes: 'Hydrate well',
      privateNote: 'STRICT_DOCTOR_ONLY_SECRET_TEXT',
      prescription: [
        { drug: 'Azithromycin 500mg', dose: '1 tab', frequency: 'OD', duration: '3 days' },
        { drug: 'Unmatched Vitamin D', dose: '1 cap', frequency: 'Weekly', duration: '4 weeks' },
      ],
    });

    // Receptionist fetches prescription autofill -> matches Azithromycin, NEVER exposes privateNote/diagnosis
    const rxRes = await rec.agent
      .get(`/api/pharmacy/patients/${patient.id}/prescriptions`)
      .expect(200);
    const rxBodyStr = JSON.stringify(rxRes.body);
    expect(rxBodyStr).not.toContain('STRICT_DOCTOR_ONLY_SECRET_TEXT');
    expect(rxBodyStr).not.toContain('Bacterial pharyngitis');
    expect(rxBodyStr).not.toContain('Hydrate well');

    const prescriptions = (
      rxRes.body as {
        prescriptions: Array<{
          lines: Array<{ drug: string; matchedMedicine: { id: string } | null }>;
        }>;
      }
    ).prescriptions;
    expect(prescriptions[0]?.lines[0]?.matchedMedicine?.id).toBe(activeMedId);
    expect(prescriptions[0]?.lines[1]?.matchedMedicine).toBeNull();

    // Reject expired medicine cleanly without modifying stock
    await rec.agent
      .post('/api/pharmacy/dispenses')
      .set('X-CSRF-Token', rec.csrfToken)
      .send({
        patientId: patient.id,
        items: [{ medicineId: expiredMedId, quantity: 1 }],
      })
      .expect(409);

    // Reject overpayment AND roll back stockQty cleanly (stays 5)
    await rec.agent
      .post('/api/pharmacy/dispenses')
      .set('X-CSRF-Token', rec.csrfToken)
      .send({
        patientId: patient.id,
        visitId: visit.id,
        items: [{ medicineId: activeMedId, quantity: 2 }],
        payment: {
          amountPaise: 999999,
          mode: 'cash',
        },
      })
      .expect(409);

    const medAfterRollback = await Medicine.findById(activeMedId);
    expect(medAfterRollback?.stockQty).toBe(5);

    // Concurrent race: 2 cashiers both try to dispense 4 units when only 5 exist -> 1 succeeds, 1 fails 409
    const [raceA, raceB] = await Promise.all([
      rec.agent
        .post('/api/pharmacy/dispenses')
        .set('X-CSRF-Token', rec.csrfToken)
        .send({
          patientId: patient.id,
          visitId: visit.id,
          items: [{ medicineId: activeMedId, quantity: 4 }],
          finalizeInvoice: false,
        }),
      rec.agent
        .post('/api/pharmacy/dispenses')
        .set('X-CSRF-Token', rec.csrfToken)
        .send({
          patientId: patient.id,
          visitId: visit.id,
          items: [{ medicineId: activeMedId, quantity: 4 }],
          finalizeInvoice: false,
        }),
    ]);

    const statuses = [raceA.status, raceB.status].sort();
    expect(statuses).toEqual([201, 409]);

    const medAfterRace = await Medicine.findById(activeMedId);
    expect(medAfterRace?.stockQty).toBe(1);

    const winningBody = (raceA.status === 201 ? raceA.body : raceB.body) as {
      dispense: { id: string; dispenseNo: string; totalPaise: number };
      invoice: { id: string; status: string };
    };
    // 4 * 2000 = 8000 paise + 12% GST (960) = 8960 paise
    expect(winningBody.dispense.dispenseNo).toMatch(/^DISP\/\d{4}-\d{2}\/\d{4}$/);
    expect(winningBody.dispense.totalPaise).toBe(8960);
    expect(winningBody.invoice.status).toBe('draft');

    // Cancel draft dispense -> atomically restores stock back to 5
    await rec.agent
      .post(`/api/pharmacy/dispenses/${winningBody.dispense.id}/cancel`)
      .set('X-CSRF-Token', rec.csrfToken)
      .send({ reason: 'Wrong batch picked at counter' })
      .expect(200);

    const medRestocked = await Medicine.findById(activeMedId);
    expect(medRestocked?.stockQty).toBe(5);

    // Full checkout: 2x Azithromycin + 1x custom syringe, finalized invoice + UPI payment
    // Line 1: 2 * 2000 = 4000 + 12% GST (480) = 4480
    // Line 2: 1 * 500 = 500 + 0% GST = 500
    // Total = 4980 paise
    const fullCheckout = await rec.agent
      .post('/api/pharmacy/dispenses')
      .set('X-CSRF-Token', rec.csrfToken)
      .send({
        patientId: patient.id,
        visitId: visit.id,
        items: [
          { medicineId: activeMedId, quantity: 2 },
          { name: 'Sterile Dressing Pack', quantity: 1, ratePaise: 500, taxPct: 0 },
        ],
        finalizeInvoice: true,
        payment: {
          amountPaise: 4980,
          mode: 'upi',
          reference: 'UPI-PHARM-100',
        },
      })
      .expect(201);

    const fullBody = fullCheckout.body as {
      dispense: { id: string; totalPaise: number; status: string };
      invoice: { id: string; invoiceRef: string; status: string; paymentStatus: string };
      payment: { id: string; receiptNo: string; amountPaise: number };
      verificationPath: string;
    };
    expect(fullBody.dispense.totalPaise).toBe(4980);
    expect(fullBody.invoice.status).toBe('finalized');
    expect(fullBody.invoice.paymentStatus).toBe('PAID');
    expect(fullBody.invoice.invoiceRef).toMatch(/^INV\//);
    expect(fullBody.payment.receiptNo).toMatch(/^REC\//);
    expect(fullBody.verificationPath).toMatch(/^\/verify\//);

    // Finalized invoice dispense cannot be cancelled before issuing credit note
    await rec.agent
      .post(`/api/pharmacy/dispenses/${fullBody.dispense.id}/cancel`)
      .set('X-CSRF-Token', rec.csrfToken)
      .send({ reason: 'Attempt cancel without credit note' })
      .expect(409);

    // Summary reflects today's dispensed total (4980 paise) and catalog counts
    const summaryRes = await rec.agent.get('/api/pharmacy/summary').expect(200);
    expect((summaryRes.body as { todaySalesPaise: number }).todaySalesPaise).toBe(4980);
    expect((summaryRes.body as { todayDispenseCount: number }).todayDispenseCount).toBe(1);

    // Doctor can view dispense list read-only
    const docList = await doctor.agent
      .get(`/api/pharmacy/dispenses?patientId=${patient.id}`)
      .expect(200);
    expect((docList.body as { dispenses: unknown[] }).dispenses.length).toBeGreaterThanOrEqual(2);

    // Admin issues credit note on finalized pharmacy bill -> cancellation & restock succeeds
    await admin.agent
      .post(`/api/invoices/${fullBody.invoice.id}/credit-note`)
      .set('X-CSRF-Token', admin.csrfToken)
      .send({ reason: 'Returned medicines to counter' })
      .expect(201);

    const cancelAfterCredit = await rec.agent
      .post(`/api/pharmacy/dispenses/${fullBody.dispense.id}/cancel`)
      .set('X-CSRF-Token', rec.csrfToken)
      .send({ reason: 'Credit note issued and medicines returned' })
      .expect(200);
    expect((cancelAfterCredit.body as { dispense: { status: string } }).dispense.status).toBe(
      'cancelled',
    );

    const medFinal = await Medicine.findById(activeMedId);
    expect(medFinal?.stockQty).toBe(5);

    const auditCount = await AuditLog.countDocuments({
      entity: { $in: ['Medicine', 'MedicineDispense'] },
    });
    expect(auditCount).toBeGreaterThanOrEqual(3);

    const storedDispense = await MedicineDispense.findById(fullBody.dispense.id);
    expect(storedDispense?.status).toBe('cancelled');
  });

  it('completes cash dispense checkout without 500 errors, validates draft-payment & pre-tax discounts, handles ₹0 dispense, and preserves medicineId/dispenseId on credit-note replacement', async () => {
    await seedTestUsers();
    const app = createApp();
    const admin = await loginAs(app, 'admin@clinic.local', TEST_PASSWORDS.admin);
    const doctor = await loginAs(app, 'doctor@clinic.local', TEST_PASSWORDS.doctor);
    const rec = await loginAs(app, 'reception@clinic.local', TEST_PASSWORDS.receptionist);

    const futureExpiry = addISTDays(getISTDateKey(new Date()), 180);
    const medRes = await admin.agent
      .post('/api/pharmacy/medicines')
      .set('X-CSRF-Token', admin.csrfToken)
      .send({
        name: 'Amoxicillin 500mg Capsule',
        genericName: 'Amoxicillin',
        batchNo: 'AMX-10',
        expiryDate: futureExpiry,
        unit: 'capsule',
        stockQty: 20,
        reorderLevel: 5,
        mrpPaise: 1000,
        taxPct: 10,
        isActive: true,
      })
      .expect(201);
    const medId = (medRes.body as { medicine: { id: string } }).medicine.id;

    const { patient, visit } = await createPatientAndVisit(
      rec,
      doctor.user.id,
      'Cash Counter Patient',
      '+919844556677',
    );

    // Reject payment on unfinalized draft dispense
    await rec.agent
      .post('/api/pharmacy/dispenses')
      .set('X-CSRF-Token', rec.csrfToken)
      .send({
        patientId: patient.id,
        visitId: visit.id,
        items: [{ medicineId: medId, quantity: 1 }],
        finalizeInvoice: false,
        payment: { amountPaise: 1100, mode: 'cash' },
      })
      .expect(400);

    // Reject overall discount exceeding pre-tax net (subtotal 1000, tax 100 -> 1050 exceeds 1000 pre-tax)
    await rec.agent
      .post('/api/pharmacy/dispenses')
      .set('X-CSRF-Token', rec.csrfToken)
      .send({
        patientId: patient.id,
        items: [{ medicineId: medId, quantity: 1 }],
        invoiceDiscountPaise: 1050,
        finalizeInvoice: true,
      })
      .expect(400);

    // Cash checkout succeeds cleanly (no BSONError in serializeDispenses)
    const cashRes = await rec.agent
      .post('/api/pharmacy/dispenses')
      .set('X-CSRF-Token', rec.csrfToken)
      .send({
        patientId: patient.id,
        visitId: visit.id,
        items: [{ medicineId: medId, quantity: 2 }],
        finalizeInvoice: true,
        payment: { amountPaise: 2200, mode: 'cash' },
      })
      .expect(201);

    const cashBody = cashRes.body as {
      dispense: { id: string; invoiceRef: string; invoiceStatus: string; paymentStatus: string };
      invoice: { id: string; dispenseId: string | null; paymentStatus: string };
      payment: { id: string; mode: string; amountPaise: number; receiptPdfUrl: string | null };
    };
    expect(cashBody.dispense.invoiceRef).toMatch(/^INV\//);
    expect(cashBody.dispense.invoiceStatus).toBe('finalized');
    expect(cashBody.dispense.paymentStatus).toBe('PAID');
    expect(cashBody.invoice.dispenseId).toBe(cashBody.dispense.id);
    expect(cashBody.payment.mode).toBe('cash');
    expect(cashBody.payment.amountPaise).toBe(2200);

    // Listing dispenses succeeds and reflects populated invoice fields
    const listRes = await rec.agent
      .get(`/api/pharmacy/dispenses?patientId=${patient.id}`)
      .expect(200);
    const listed = (listRes.body as { dispenses: Array<{ id: string; paymentStatus: string }> })
      .dispenses;
    expect(listed[0]?.id).toBe(cashBody.dispense.id);
    expect(listed[0]?.paymentStatus).toBe('PAID');

    // ₹0 dispense without payment succeeds
    const zeroRes = await rec.agent
      .post('/api/pharmacy/dispenses')
      .set('X-CSRF-Token', rec.csrfToken)
      .send({
        patientId: patient.id,
        items: [{ name: 'Free Sample Pack', quantity: 1, ratePaise: 0, taxPct: 0 }],
        finalizeInvoice: true,
      })
      .expect(201);
    expect((zeroRes.body as { invoice: { paymentStatus: string } }).invoice.paymentStatus).toBe(
      'PAID',
    );

    // Credit note with replacement preserves dispenseId and medicineId
    const cnRes = await admin.agent
      .post(`/api/invoices/${cashBody.invoice.id}/credit-note`)
      .set('X-CSRF-Token', admin.csrfToken)
      .send({
        reason: 'Adjust dispensed quantity',
        createReplacement: true,
        replacementItems: [
          {
            medicineId: medId,
            description: 'Amoxicillin 500mg Capsule [Batch AMX-10]',
            quantity: 1,
            ratePaise: 1000,
            discountPaise: 0,
            taxPct: 10,
          },
        ],
      })
      .expect(201);

    const cnBody = cnRes.body as {
      replacementInvoice: {
        dispenseId: string | null;
        items: Array<{ medicineId: string | null }>;
      };
    };
    expect(cnBody.replacementInvoice.dispenseId).toBe(cashBody.dispense.id);
    expect(cnBody.replacementInvoice.items[0]?.medicineId).toBe(medId);

    // Cancel credited dispense succeeds cleanly
    const cancelRes = await rec.agent
      .post(`/api/pharmacy/dispenses/${cashBody.dispense.id}/cancel`)
      .set('X-CSRF-Token', rec.csrfToken)
      .send({ reason: 'Issued replacement bill' })
      .expect(200);
    expect((cancelRes.body as { dispense: { status: string } }).dispense.status).toBe('cancelled');
    expect((await Medicine.findById(medId))?.stockQty).toBe(20);
  });

  it('seeds default clinic medicine catalog idempotently inside seedDemoClinicData', async () => {
    const first = await seedDemoClinicData();
    const countAfterFirst = await Medicine.countDocuments({});
    expect(countAfterFirst).toBe(8);
    expect(first.medicines).toBe(8);

    const second = await seedDemoClinicData();
    expect(second.medicines).toBe(0);
    expect(await Medicine.countDocuments({})).toBe(8);
  });
});
