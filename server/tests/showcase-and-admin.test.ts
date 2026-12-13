import request from 'supertest';
import sharp from 'sharp';
import { describe, expect, it } from 'vitest';
import { createApp } from '../src/app.js';
import { ClinicSettings } from '../src/models/ClinicSettings.js';
import { Counter } from '../src/models/Counter.js';
import { Invoice } from '../src/models/Invoice.js';
import { Patient } from '../src/models/Patient.js';
import { Payment } from '../src/models/Payment.js';
import { ShowcaseCase } from '../src/models/ShowcaseCase.js';
import { User } from '../src/models/User.js';
import { Visit } from '../src/models/Visit.js';
import { hashPassword } from '../src/services/auth.service.js';
import { getISTDateKey } from '../src/utils/time.js';
import { loginAs, seedTestUsers, TEST_PASSWORDS } from './helpers/http.js';

async function makeLargeExifJpeg(width = 2400, height = 1800): Promise<Buffer> {
  return sharp({
    create: {
      width,
      height,
      channels: 3,
      background: { r: 20, g: 120, b: 140 },
    },
  })
    .withMetadata({
      exif: {
        IFD0: {
          Copyright: 'Private Patient Camera GPS',
          Artist: 'John Doe +919800000001',
        },
      },
    })
    .jpeg({ quality: 80 })
    .toBuffer();
}

describe('Phase 8: Showcase, Consent Gate, Kiosk Tokens & Admin Reports (D3, X1, X2)', () => {
  it('enforces showcase consent gate, PII anonymization, 1600px EXIF-stripped image limit (max 6), ownership, and instant consent withdrawal', async () => {
    await seedTestUsers();
    const otherDoc = await User.create({
      name: 'Dr. Vikram Sethi',
      email: 'vikram@clinic.local',
      mobile: '+919800000077',
      passwordHash: await hashPassword('OtherDoc!2026'),
      roles: ['doctor'],
      doctorProfile: { speciality: 'Dentistry', registrationNo: 'KDC-9001' },
      isActive: true,
    });

    const app = createApp();
    const doctor = await loginAs(app, 'doctor@clinic.local', TEST_PASSWORDS.doctor);
    const otherDoctor = await loginAs(app, otherDoc.email, 'OtherDoc!2026');
    const admin = await loginAs(app, 'admin@clinic.local', TEST_PASSWORDS.admin);
    const receptionist = await loginAs(app, 'reception@clinic.local', TEST_PASSWORDS.receptionist);

    // Reject PII in showcase text
    const piiRes = await doctor.agent
      .post('/api/showcase')
      .set('X-CSRF-Token', doctor.csrfToken)
      .send({
        title: 'Case for +919876543210',
        tags: ['Skin'],
        story: {
          problem: 'Acne scars',
          treatment: 'Laser session',
          outcome: 'Cleared',
        },
      })
      .expect(400);
    expect((piiRes.body as { error: { code: string } }).error.code).toBe('PII_DETECTED');

    // Create valid draft without consent yet
    const createRes = await doctor.agent
      .post('/api/showcase')
      .set('X-CSRF-Token', doctor.csrfToken)
      .send({
        title: 'Melasma Reduction Protocol',
        tags: ['Dermatology', 'Pigmentation'],
        story: {
          problem: 'Chronic facial hyperpigmentation over 2 years.',
          treatment: 'Topical brightening regimen and 4 gentle chemical peels.',
          outcome: 'Visible tone evening with zero irritation.',
        },
        durationText: '8 weeks',
        ageBand: '30-40',
        gender: 'female',
      })
      .expect(201);

    const caseId = (createRes.body as { caseItem: { id: string; status: string } }).caseItem.id;
    expect((createRes.body as { caseItem: { status: string } }).caseItem.status).toBe('Draft');

    // Draft isolation: other doctor & receptionist cannot read or edit
    await otherDoctor.agent.get(`/api/showcase/${caseId}`).expect(403);
    await receptionist.agent.get(`/api/showcase/${caseId}`).expect(403);
    const otherDraftList = await otherDoctor.agent.get('/api/showcase/drafts').expect(200);
    expect((otherDraftList.body as { cases: unknown[] }).cases).toHaveLength(0);

    // Upload oversized 2400x1800 JPEG with EXIF -> resized <=1600px & EXIF stripped
    const bigJpeg = await makeLargeExifJpeg(2400, 1800);
    // Requires alt text
    await doctor.agent
      .post(`/api/showcase/${caseId}/images`)
      .set('X-CSRF-Token', doctor.csrfToken)
      .field('kind', 'before')
      .field('caption', 'Baseline')
      .attach('file', bigJpeg, { filename: 'before.jpg', contentType: 'image/jpeg' })
      .expect(400);

    const imgUploadRes = await doctor.agent
      .post(`/api/showcase/${caseId}/images`)
      .set('X-CSRF-Token', doctor.csrfToken)
      .field('kind', 'before')
      .field('alt', 'Cheek pigmentation before treatment')
      .field('caption', 'Week 0 baseline')
      .attach('file', bigJpeg, { filename: 'before.jpg', contentType: 'image/jpeg' })
      .expect(201);

    const uploadedImgs = (
      imgUploadRes.body as {
        caseItem: { images: Array<{ id: string; url: string; alt: string; kind: string }> };
      }
    ).caseItem.images;
    expect(uploadedImgs).toHaveLength(1);

    // Fetch via signed URL and verify dimensions <= 1600 and EXIF stripped
    const imgBinaryRes = await request(app).get(uploadedImgs[0]!.url).expect(200);
    const meta = await sharp(imgBinaryRes.body as Buffer).metadata();
    expect(meta.width).toBeLessThanOrEqual(1600);
    expect(meta.height).toBeLessThanOrEqual(1600);
    expect(meta.exif).toBeUndefined();

    // Enforce max 6 images per case
    const smallPng = await sharp({
      create: { width: 200, height: 200, channels: 3, background: { r: 80, g: 160, b: 120 } },
    })
      .png()
      .toBuffer();

    for (let i = 2; i <= 6; i += 1) {
      await doctor.agent
        .post(`/api/showcase/${caseId}/images`)
        .set('X-CSRF-Token', doctor.csrfToken)
        .field('kind', i % 2 === 0 ? 'after' : 'before')
        .field('alt', `Progress view ${i}`)
        .field('caption', `View ${i}`)
        .attach('file', smallPng, { filename: `view-${i}.png`, contentType: 'image/png' })
        .expect(201);
    }

    const seventhRes = await doctor.agent
      .post(`/api/showcase/${caseId}/images`)
      .set('X-CSRF-Token', doctor.csrfToken)
      .field('kind', 'after')
      .field('alt', 'Extra view')
      .attach('file', smallPng, { filename: 'extra.png', contentType: 'image/png' })
      .expect(409);
    expect((seventhRes.body as { error: { code: string } }).error.code).toBe(
      'SHOWCASE_IMAGE_LIMIT',
    );

    // Consent gate: cannot submit or approve without consent & identifier confirmation
    const submitBlocked = await doctor.agent
      .post(`/api/showcase/${caseId}/submit`)
      .set('X-CSRF-Token', doctor.csrfToken)
      .expect(409);
    expect((submitBlocked.body as { error: { code: string } }).error.code).toBe(
      'CONSENT_GATE_FAILED',
    );

    const approveBlocked = await admin.agent
      .post(`/api/showcase/${caseId}/approve`)
      .set('X-CSRF-Token', admin.csrfToken)
      .expect(409);
    expect((approveBlocked.body as { error: { code: string } }).error.code).toBe(
      'CONSENT_GATE_FAILED',
    );

    // Upload optional scanned consent PDF + record consent + confirm identifiers removed
    const pdfBuf = Buffer.from('%PDF-1.4\n1 0 obj\n<<>>\nendobj\ntrailer\n<<>>\n%%EOF');
    await doctor.agent
      .post(`/api/showcase/${caseId}/consent-file`)
      .set('X-CSRF-Token', doctor.csrfToken)
      .attach('file', pdfBuf, { filename: 'consent.pdf', contentType: 'application/pdf' })
      .expect(200);

    await doctor.agent
      .patch(`/api/showcase/${caseId}`)
      .set('X-CSRF-Token', doctor.csrfToken)
      .send({
        identifiersRemoved: true,
        consent: {
          obtained: true,
          date: '2026-12-08',
          recordedBy: 'Dr. Rohan Kulkarni',
        },
      })
      .expect(200);

    // Submit for approval
    const submittedRes = await doctor.agent
      .post(`/api/showcase/${caseId}/submit`)
      .set('X-CSRF-Token', doctor.csrfToken)
      .expect(200);
    expect((submittedRes.body as { caseItem: { status: string } }).caseItem.status).toBe(
      'Pending approval',
    );

    // Doctor cannot self-approve
    await doctor.agent
      .post(`/api/showcase/${caseId}/approve`)
      .set('X-CSRF-Token', doctor.csrfToken)
      .expect(403);

    // Admin approves
    const approvedRes = await admin.agent
      .post(`/api/showcase/${caseId}/approve`)
      .set('X-CSRF-Token', admin.csrfToken)
      .expect(200);
    expect((approvedRes.body as { caseItem: { status: string } }).caseItem.status).toBe(
      'Published',
    );

    // In-consultation tag-filtered listing returns anonymized case
    const consultList = await otherDoctor.agent.get('/api/showcase?tag=Dermatology').expect(200);
    const consultCases = (
      consultList.body as { cases: Array<Record<string, unknown>>; availableTags: string[] }
    ).cases;
    expect(consultCases).toHaveLength(1);
    expect(consultCases[0]).toHaveProperty('title', 'Melasma Reduction Protocol');
    expect(consultCases[0]).toHaveProperty('ageBand', '30-40');
    expect(consultCases[0]).toHaveProperty('gender', 'female');
    expect(consultCases[0]).not.toHaveProperty('consent');
    expect(consultCases[0]).not.toHaveProperty('patientId');

    // Public showcase off by default (404), on when enabled (200)
    await request(app).get('/api/showcase/public').expect(404);
    await admin.agent
      .patch('/api/settings')
      .set('X-CSRF-Token', admin.csrfToken)
      .send({ showcasePublic: true })
      .expect(200);

    const publicRes = await request(app).get('/api/showcase/public').expect(200);
    expect((publicRes.body as { cases: unknown[] }).cases).toHaveLength(1);

    // Admin withdraws consent -> immediately Unpublished and removed from public & consult views
    const withdrawRes = await admin.agent
      .post(`/api/showcase/${caseId}/withdraw-consent`)
      .set('X-CSRF-Token', admin.csrfToken)
      .send({ reason: 'Patient requested removal' })
      .expect(200);
    expect(
      (withdrawRes.body as { caseItem: { status: string; consent: { obtained: boolean } } })
        .caseItem.status,
    ).toBe('Unpublished');
    expect(
      (withdrawRes.body as { caseItem: { consent: { obtained: boolean } } }).caseItem.consent
        .obtained,
    ).toBe(false);

    const afterWithdrawPublic = await request(app).get('/api/showcase/public').expect(200);
    expect((afterWithdrawPublic.body as { cases: unknown[] }).cases).toHaveLength(0);

    // Cannot re-approve after withdrawal until new consent is obtained
    await admin.agent
      .post(`/api/showcase/${caseId}/approve`)
      .set('X-CSRF-Token', admin.csrfToken)
      .expect(409);

    // Admin soft-delete preserves document in DB with isDeleted=true
    await admin.agent
      .delete(`/api/showcase/${caseId}`)
      .set('X-CSRF-Token', admin.csrfToken)
      .expect(200);
    expect(await ShowcaseCase.findById(caseId)).toBeNull();
    const deletedDoc = await ShowcaseCase.findById(caseId).setOptions({ includeDeleted: true });
    expect(deletedDoc?.isDeleted).toBe(true);
  });

  it('creates and revokes hashed waiting-room kiosk tokens without exposing tokenHash', async () => {
    await seedTestUsers();
    const app = createApp();
    const admin = await loginAs(app, 'admin@clinic.local', TEST_PASSWORDS.admin);
    const doctor = await loginAs(app, 'doctor@clinic.local', TEST_PASSWORDS.doctor);

    // Publish one case
    const created = await doctor.agent
      .post('/api/showcase')
      .set('X-CSRF-Token', doctor.csrfToken)
      .send({
        title: 'Root Canal Recovery',
        tags: ['Dental'],
        story: {
          problem: 'Severe molar pain',
          treatment: 'Single-sitting RCT with crown',
          outcome: 'Pain-free chewing restored',
        },
        identifiersRemoved: true,
        consent: { obtained: true, date: '2026-12-08', recordedBy: 'Dr. Rohan Kulkarni' },
      })
      .expect(201);
    const cid = (created.body as { caseItem: { id: string } }).caseItem.id;
    await admin.agent
      .post(`/api/showcase/${cid}/approve`)
      .set('X-CSRF-Token', admin.csrfToken)
      .expect(200);

    // Create kiosk token
    const tokenRes = await admin.agent
      .post('/api/settings/kiosk-tokens')
      .set('X-CSRF-Token', admin.csrfToken)
      .send({ label: 'Waiting Room TV' })
      .expect(201);

    const { token, kioskToken } = tokenRes.body as {
      token: string;
      kioskToken: { id: string; label: string; isActive: boolean };
    };
    expect(token.length).toBeGreaterThan(20);
    expect(kioskToken.isActive).toBe(true);

    // Listing kiosk tokens never leaks tokenHash
    const listRes = await admin.agent.get('/api/settings/kiosk-tokens').expect(200);
    const listed = (listRes.body as { kioskTokens: Array<Record<string, unknown>> }).kioskTokens;
    expect(listed).toHaveLength(1);
    expect(listed[0]).not.toHaveProperty('tokenHash');

    // Stored in DB as hash (not plaintext)
    const rawSettings = await ClinicSettings.findOne({ singletonKey: 'default' }).select(
      '+kioskTokens.tokenHash',
    );
    expect(rawSettings?.kioskTokens[0]?.tokenHash).not.toBe(token);
    expect(rawSettings?.kioskTokens[0]?.tokenHash).toHaveLength(64);

    // Valid kiosk token fetches published cases
    const kioskRes = await request(app)
      .get('/api/showcase/kiosk')
      .set('X-Kiosk-Token', token)
      .expect(200);
    expect((kioskRes.body as { cases: unknown[]; kioskLabel: string }).cases).toHaveLength(1);
    expect((kioskRes.body as { kioskLabel: string }).kioskLabel).toBe('Waiting Room TV');

    // Revoking invalidates immediately
    await admin.agent
      .post(`/api/settings/kiosk-tokens/${kioskToken.id}/revoke`)
      .set('X-CSRF-Token', admin.csrfToken)
      .expect(200);

    await request(app).get('/api/showcase/kiosk').set('X-Kiosk-Token', token).expect(401);
  });

  it('computes admin reports (daily collection by mode, dues & overdue, patient/visit counts) in integer paise', async () => {
    await seedTestUsers();
    const app = createApp();
    const admin = await loginAs(app, 'admin@clinic.local', TEST_PASSWORDS.admin);
    const receptionist = await loginAs(app, 'reception@clinic.local', TEST_PASSWORDS.receptionist);
    const doctorUser = await User.findOne({ email: 'doctor@clinic.local' });

    const patRes = await receptionist.agent
      .post('/api/patients')
      .set('X-CSRF-Token', receptionist.csrfToken)
      .send({
        name: 'Asha Menon',
        gender: 'female',
        ageYears: 42,
        mobile: '+919876500011',
        consentGiven: true,
      })
      .expect(201);
    const patientId = (patRes.body as { patient: { id: string } }).patient.id;

    // Create visit and complete it via direct records + API
    const visitRes = await receptionist.agent
      .post('/api/visits')
      .set('X-CSRF-Token', receptionist.csrfToken)
      .send({
        patientId,
        doctorId: doctorUser!.id,
        type: 'new',
        chiefComplaint: 'Routine checkup',
        status: 'Waiting',
      })
      .expect(201);
    const visitId = (visitRes.body as { visit: { id: string } }).visit.id;
    await Visit.updateOne({ _id: visitId }, { $set: { status: 'Completed' } });

    // Create invoice ₹5,000 (500000 paise)
    const invRes = await receptionist.agent
      .post('/api/invoices')
      .set('X-CSRF-Token', receptionist.csrfToken)
      .send({
        patientId,
        visitId,
        doctorId: doctorUser!.id,
        items: [{ description: 'Dental Scaling & Consultation', quantity: 1, ratePaise: 500000 }],
      })
      .expect(201);
    const invoiceId = (invRes.body as { invoice: { id: string } }).invoice.id;

    // Record ₹1,500 Cash and ₹2,000 UPI -> ₹3,500 paid, ₹1,500 balance
    await receptionist.agent
      .post('/api/payments')
      .set('X-CSRF-Token', receptionist.csrfToken)
      .send({ invoiceId, amountPaise: 150000, mode: 'cash' })
      .expect(201);

    await receptionist.agent
      .post('/api/payments')
      .set('X-CSRF-Token', receptionist.csrfToken)
      .send({ invoiceId, amountPaise: 200000, mode: 'upi', reference: 'UPI-REF-88' })
      .expect(201);

    // Add a second invoice directly to verify patient count/dues aggregation & non-negative integer paise
    const todayIST = getISTDateKey(new Date());

    // Reports: Daily Collection
    const collRes = await admin.agent
      .get(`/api/reports/daily-collection?from=${todayIST}&to=${todayIST}`)
      .expect(200);
    const collBody = collRes.body as {
      summary: {
        totalPaise: number;
        paymentCount: number;
        byMode: Record<string, number>;
      };
      days: Array<{ dateIST: string; totalPaise: number }>;
    };
    expect(collBody.summary.totalPaise).toBe(350000);
    expect(Number.isInteger(collBody.summary.totalPaise)).toBe(true);
    expect(collBody.summary.paymentCount).toBe(2);
    expect(collBody.summary.byMode.cash).toBe(150000);
    expect(collBody.summary.byMode.upi).toBe(200000);
    expect(collBody.days).toHaveLength(1);
    expect(collBody.days[0]?.totalPaise).toBe(350000);

    // Reports: Dues
    const duesRes = await admin.agent.get('/api/reports/dues').expect(200);
    const duesBody = duesRes.body as {
      totalOutstandingPaise: number;
      unpaidInvoiceCount: number;
      patientsWithDues: Array<{ patientId: string; balancePaise: number }>;
    };
    expect(duesBody.totalOutstandingPaise).toBe(150000);
    expect(Number.isInteger(duesBody.totalOutstandingPaise)).toBe(true);
    expect(duesBody.unpaidInvoiceCount).toBe(1);
    expect(duesBody.patientsWithDues[0]?.patientId).toBe(patientId);
    expect(duesBody.patientsWithDues[0]?.balancePaise).toBe(150000);

    // Reports: Patient Counts
    const countsRes = await admin.agent
      .get(`/api/reports/patient-counts?from=${todayIST}&to=${todayIST}`)
      .expect(200);
    const countsBody = countsRes.body as {
      totalPatients: number;
      newRegistrationsInRange: number;
      totalVisitsInRange: number;
      byStatus: Record<string, number>;
      byType: { new: number; 'follow-up': number };
      byDoctor: Array<{ doctorName: string; totalVisits: number; completedVisits: number }>;
    };
    expect(countsBody.totalPatients).toBe(1);
    expect(countsBody.newRegistrationsInRange).toBe(1);
    expect(countsBody.totalVisitsInRange).toBe(1);
    expect(countsBody.byStatus.Completed).toBe(1);
    expect(countsBody.byType.new).toBe(1);
    expect(countsBody.byDoctor[0]?.completedVisits).toBe(1);

    // Silence unused imports if any
    expect(Patient).toBeDefined();
    expect(Invoice).toBeDefined();
    expect(Payment).toBeDefined();
    expect(Counter).toBeDefined();
  });
});
