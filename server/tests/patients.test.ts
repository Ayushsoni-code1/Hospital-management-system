import mongoose from 'mongoose';
import sharp from 'sharp';
import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { createApp } from '../src/app.js';
import { Attachment } from '../src/models/Attachment.js';
import { AuditLog } from '../src/models/AuditLog.js';
import { Patient } from '../src/models/Patient.js';
import { User } from '../src/models/User.js';
import { createSignedReadUrl, setVirusScanner } from '../src/services/storage.service.js';
import { getISTDateKey } from '../src/utils/time.js';
import { loginAs, seedTestUsers, TEST_PASSWORDS } from './helpers/http.js';

describe('Phase 3: Patients, History Summary, Other Treatments & File Uploads (R1, R2, X1)', () => {
  it('registers patients with atomic UHID, consent stamp, last-4 ID validation, and non-blocking duplicate override (R1)', async () => {
    await seedTestUsers();
    const app = createApp();
    const rec = await loginAs(app, 'reception@clinic.local', TEST_PASSWORDS.receptionist);
    const currentYear = getISTDateKey().slice(0, 4);

    // Missing consent must fail
    await rec.agent
      .post('/api/patients')
      .set('X-CSRF-Token', rec.csrfToken)
      .send({
        name: 'Ramesh Sharma',
        gender: 'male',
        dob: '1988-05-14',
        mobile: '+919811112222',
        consentGiven: false,
      })
      .expect(400);

    // Full Aadhaar (>4 chars) must be rejected
    await rec.agent
      .post('/api/patients')
      .set('X-CSRF-Token', rec.csrfToken)
      .send({
        name: 'Ramesh Sharma',
        gender: 'male',
        dob: '1988-05-14',
        mobile: '+919811112222',
        idProof: { type: 'aadhaar', last4: '123456789012' },
        consentGiven: true,
      })
      .expect(400);

    // Missing both dob and ageYears must fail
    await rec.agent
      .post('/api/patients')
      .set('X-CSRF-Token', rec.csrfToken)
      .send({
        name: 'Ramesh Sharma',
        gender: 'male',
        mobile: '+919811112222',
        consentGiven: true,
      })
      .expect(400);

    // Valid registration
    const createRes1 = await rec.agent
      .post('/api/patients')
      .set('X-CSRF-Token', rec.csrfToken)
      .send({
        name: 'Ramesh Sharma',
        gender: 'male',
        dob: '1988-05-14',
        mobile: '+919811112222',
        address: { line: '12 Indiranagar', city: 'Bengaluru', pin: '560038' },
        bloodGroup: 'O+',
        referredBy: 'Dr. Mehta',
        idProof: { type: 'aadhaar', last4: '4321' },
        allergies: ['Penicillin', 'Sulfa drugs'],
        chronicConditions: ['Type 2 Diabetes'],
        otherMedications: [
          {
            name: 'Metformin',
            dose: '500 mg BD',
            prescribedBy: 'other_doctor',
            since: '2024-01',
            active: true,
          },
        ],
        initialChiefComplaint: 'Persistent cough for 5 days',
        consentGiven: true,
      })
      .expect(201);

    const patient1 = (
      createRes1.body as {
        patient: {
          id: string;
          uhid: string;
          name: string;
          idProof: { type: string; last4: string };
          consent: { given: boolean; givenAt: string; recordedBy: string };
          allergies: string[];
        };
      }
    ).patient;

    expect(patient1.uhid).toBe(`CL-${currentYear}-000001`);
    expect(patient1.idProof).toEqual({ type: 'aadhaar', last4: '4321' });
    expect(patient1.consent.given).toBe(true);
    expect(patient1.consent.recordedBy).toBe('Priya Nair');
    expect(new Date(patient1.consent.givenAt).getTime()).not.toBeNaN();
    expect(patient1.allergies).toEqual(['Penicillin', 'Sulfa drugs']);

    // Duplicate check endpoint detects matching mobile/name/dob
    const dupCheckRes = await rec.agent
      .post('/api/patients/check-duplicates')
      .set('X-CSRF-Token', rec.csrfToken)
      .send({
        name: 'Ramesh Sharma',
        mobile: '+919811112222',
        dob: '1988-05-14',
      })
      .expect(200);

    const dupMatches = (dupCheckRes.body as { matches: Array<{ uhid: string; reasons: string[] }> })
      .matches;
    expect(dupMatches).toHaveLength(1);
    expect(dupMatches[0]?.uhid).toBe(patient1.uhid);
    expect(dupMatches[0]?.reasons).toContain('exact_mobile_name_dob');

    // Submitting without confirmDuplicate returns 409 warning with matching patient
    const warnRes = await rec.agent
      .post('/api/patients')
      .set('X-CSRF-Token', rec.csrfToken)
      .send({
        name: 'Sita Sharma',
        gender: 'female',
        ageYears: 34,
        mobile: '+919811112222',
        consentGiven: true,
      })
      .expect(409);

    expect((warnRes.body as { error: { code: string } }).error.code).toBe('POTENTIAL_DUPLICATE');

    // Overriding with confirmDuplicate: true succeeds ("Register as new person")
    const createRes2 = await rec.agent
      .post('/api/patients')
      .set('X-CSRF-Token', rec.csrfToken)
      .send({
        name: 'Sita Sharma',
        gender: 'female',
        ageYears: 34,
        mobile: '+919811112222',
        consentGiven: true,
        confirmDuplicate: true,
      })
      .expect(201);

    const patient2 = (createRes2.body as { patient: { uhid: string } }).patient;
    expect(patient2.uhid).toBe(`CL-${currentYear}-000002`);
  });

  it('supports fast typo-tolerant search, NEW/RETURNING badges, other-treatments editing, and strict X1 privacy (R2, X1)', async () => {
    await seedTestUsers();
    const app = createApp();
    const rec = await loginAs(app, 'reception@clinic.local', TEST_PASSWORDS.receptionist);
    const doc = await loginAs(app, 'doctor@clinic.local', TEST_PASSWORDS.doctor);
    const doctorUser = await User.findOne({ email: 'doctor@clinic.local' });

    const p1Res = await rec.agent
      .post('/api/patients')
      .set('X-CSRF-Token', rec.csrfToken)
      .send({
        name: 'Ramesh Kulkarni',
        gender: 'male',
        ageYears: 45,
        mobile: '+919822223333',
        allergies: ['Ibuprofen'],
        consentGiven: true,
      })
      .expect(201);
    const p1 = (p1Res.body as { patient: { id: string; uhid: string } }).patient;

    const p2Res = await rec.agent
      .post('/api/patients')
      .set('X-CSRF-Token', rec.csrfToken)
      .send({
        name: 'Kavitha Menon',
        gender: 'female',
        ageYears: 29,
        mobile: '+919833334444',
        consentGiven: true,
      })
      .expect(201);
    const p2 = (p2Res.body as { patient: { id: string; uhid: string } }).patient;

    // Seed visit, clinicalNote (with privateNote), treatmentPlan, invoice & payment for p1
    const db = mongoose.connection.db!;
    const visitId = new mongoose.Types.ObjectId();
    const patient1ObjId = new mongoose.Types.ObjectId(p1.id);
    const visitDate = new Date('2026-11-20T10:00:00.000Z');

    await db.collection('visits').insertOne({
      _id: visitId,
      patientId: patient1ObjId,
      doctorId: doctorUser!._id,
      date: '2026-11-20',
      token: 1,
      type: 'new',
      chiefComplaint: 'Knee pain',
      status: 'Completed',
      checkInAt: visitDate,
      createdAt: visitDate,
      isDeleted: false,
    });

    await db.collection('clinicalnotes').insertOne({
      _id: new mongoose.Types.ObjectId(),
      visitId,
      patientId: patient1ObjId,
      doctorId: doctorUser!._id,
      diagnosis: 'Osteoarthritis',
      treatmentDone: 'Physiotherapy advised',
      prescription: [{ drug: 'Paracetamol', dose: '650 mg', frequency: 'SOS', duration: '5d' }],
      sharedNotes: 'Avoid stairs for 2 weeks',
      privateNote: 'SECRET_DOCTOR_PRIVATE_NOTE_DO_NOT_LEAK',
      isDeleted: false,
    });

    await db.collection('treatmentplans').insertOne({
      _id: new mongoose.Types.ObjectId(),
      patientId: patient1ObjId,
      doctorId: doctorUser!._id,
      title: 'Physiotherapy 6 sessions',
      estimatedTotalPaise: 600000,
      status: 'active',
      isDeleted: false,
    });

    await db.collection('invoices').insertOne({
      _id: new mongoose.Types.ObjectId(),
      patientId: patient1ObjId,
      totalPaise: 150000,
      status: 'finalized',
      isDeleted: false,
    });

    await db.collection('payments').insertOne({
      _id: new mongoose.Types.ObjectId(),
      patientId: patient1ObjId,
      amountPaise: 50000,
      isDeleted: false,
    });

    // Typo-tolerant search: "Rmaesh Kulkrni" matches "Ramesh Kulkarni"
    const searchTypo = await rec.agent.get('/api/patients?q=Rmaesh%20Kulkrni').expect(200);
    const typoItems = (
      searchTypo.body as {
        items: Array<{ id: string; statusBadge: string; outstandingBalancePaise: number }>;
      }
    ).items;
    expect(typoItems.length).toBeGreaterThanOrEqual(1);
    expect(typoItems[0]?.id).toBe(p1.id);
    expect(typoItems[0]?.statusBadge).toBe('RETURNING');
    expect(typoItems[0]?.outstandingBalancePaise).toBe(100000);

    // Search by UHID shows NEW badge for p2
    const searchUhid = await rec.agent.get(`/api/patients?q=${p2.uhid}`).expect(200);
    const uhidItems = (searchUhid.body as { items: Array<{ id: string; statusBadge: string }> })
      .items;
    expect(uhidItems).toHaveLength(1);
    expect(uhidItems[0]?.statusBadge).toBe('NEW');

    // Receptionist fetches p1 profile: sees summary, NEVER privateNote or sharedNotes
    const profileRes = await rec.agent.get(`/api/patients/${p1.id}`).expect(200);
    const rawProfileJson = JSON.stringify(profileRes.body);
    expect(rawProfileJson).not.toContain('SECRET_DOCTOR_PRIVATE_NOTE_DO_NOT_LEAK');
    expect(rawProfileJson).not.toContain('Avoid stairs for 2 weeks');

    const profile = profileRes.body as {
      patient: { id: string; allergies: string[] };
      summary: {
        statusBadge: string;
        visitCount: number;
        lastDoctor: { name: string } | null;
        activeTreatmentPlans: Array<{ title: string }>;
        outstandingBalancePaise: number;
        historyTimeline: Array<{
          diagnosis: string;
          treatmentDone: string;
          medicines: string[];
        }>;
      };
    };

    expect(profile.summary.statusBadge).toBe('RETURNING');
    expect(profile.summary.visitCount).toBe(1);
    expect(profile.summary.lastDoctor?.name).toBe('Dr. Rohan Kulkarni');
    expect(profile.summary.activeTreatmentPlans[0]?.title).toBe('Physiotherapy 6 sessions');
    expect(profile.summary.outstandingBalancePaise).toBe(100000);
    expect(profile.summary.historyTimeline[0]).toMatchObject({
      diagnosis: 'Osteoarthritis',
      treatmentDone: 'Physiotherapy advised',
      medicines: ['Paracetamol 650 mg'],
    });

    // Receptionist adds, updates, and toggles other medication & treatment
    const addMedRes = await rec.agent
      .patch(`/api/patients/${p1.id}/other-treatments`)
      .set('X-CSRF-Token', rec.csrfToken)
      .send({
        action: 'add_medication',
        item: {
          name: 'Amlodipine',
          dose: '5 mg OD',
          prescribedBy: 'other_doctor',
          since: '2023-06',
          active: true,
        },
      })
      .expect(200);

    const addedMedId = (
      addMedRes.body as { patient: { otherMedications: Array<{ id: string; name: string }> } }
    ).patient.otherMedications[0]!.id;

    const editMedRes = await rec.agent
      .patch(`/api/patients/${p1.id}/other-treatments`)
      .set('X-CSRF-Token', rec.csrfToken)
      .send({
        action: 'update_medication',
        itemId: addedMedId,
        item: { dose: '10 mg OD', active: false },
      })
      .expect(200);

    const updatedMed = (
      editMedRes.body as {
        patient: { otherMedications: Array<{ dose: string; active: boolean }> };
      }
    ).patient.otherMedications[0]!;
    expect(updatedMed.dose).toBe('10 mg OD');
    expect(updatedMed.active).toBe(false);

    // Doctor opening patient record creates an audit log entry without PHI in diff
    await doc.agent.get(`/api/patients/${p1.id}`).expect(200);
    const openAudit = await AuditLog.findOne({ action: 'patient.open', entityId: p1.id });
    expect(openAudit).not.toBeNull();
    expect(JSON.stringify(openAudit?.diff ?? {})).not.toContain('Ramesh Kulkarni');
    expect(JSON.stringify(openAudit?.diff ?? {})).not.toContain('9822223333');

    // Hyphenated / punctuation typo search matches
    const hyphenSearch = await rec.agent.get('/api/patients?q=Rmaesh-Kulkrni').expect(200);
    const hyphenItems = (hyphenSearch.body as { items: Array<{ id: string }> }).items;
    expect(hyphenItems.some((item) => item.id === p1.id)).toBe(true);

    // Clearing optional fields on PATCH /:id and PATCH /:id/other-treatments works
    const setOptRes = await rec.agent
      .patch(`/api/patients/${p1.id}`)
      .set('X-CSRF-Token', rec.csrfToken)
      .send({
        referredBy: 'Dr. Gupta',
        email: 'ramesh@example.com',
        altMobile: '+919800001111',
      })
      .expect(200);
    expect((setOptRes.body as { patient: { referredBy: string } }).patient.referredBy).toBe(
      'Dr. Gupta',
    );

    const clearOptRes = await rec.agent
      .patch(`/api/patients/${p1.id}`)
      .set('X-CSRF-Token', rec.csrfToken)
      .send({ referredBy: '', email: '', altMobile: '' })
      .expect(200);
    const clearedPatient = (
      clearOptRes.body as { patient: { referredBy: string; email: string; altMobile: string } }
    ).patient;
    expect(clearedPatient.referredBy).toBe('');
    expect(clearedPatient.email).toBe('');
    expect(clearedPatient.altMobile).toBe('');

    const clearMedDoseRes = await rec.agent
      .patch(`/api/patients/${p1.id}/other-treatments`)
      .set('X-CSRF-Token', rec.csrfToken)
      .send({
        action: 'update_medication',
        itemId: addedMedId,
        item: { dose: '', since: '' },
      })
      .expect(200);
    const clearedMed = (
      clearMedDoseRes.body as {
        patient: { otherMedications: Array<{ dose: string; since: string }> };
      }
    ).patient.otherMedications[0]!;
    expect(clearedMed.dose).toBe('');
    expect(clearedMed.since).toBe('');

    const removeMedRes = await rec.agent
      .patch(`/api/patients/${p1.id}/other-treatments`)
      .set('X-CSRF-Token', rec.csrfToken)
      .send({
        action: 'remove_medication',
        itemId: addedMedId,
      })
      .expect(200);
    expect(
      (removeMedRes.body as { patient: { otherMedications: unknown[] } }).patient.otherMedications,
    ).toHaveLength(0);
  });

  it('strips EXIF on uploaded images, serves attachments via signed URLs, validates MIME, and enforces soft-delete', async () => {
    await seedTestUsers();
    const app = createApp();
    const rec = await loginAs(app, 'reception@clinic.local', TEST_PASSWORDS.receptionist);
    const admin = await loginAs(app, 'admin@clinic.local', TEST_PASSWORDS.admin);

    const pRes = await rec.agent
      .post('/api/patients')
      .set('X-CSRF-Token', rec.csrfToken)
      .send({
        name: 'Vikram Joshi',
        gender: 'male',
        ageYears: 52,
        mobile: '+919844445555',
        consentGiven: true,
      })
      .expect(201);
    const patientId = (pRes.body as { patient: { id: string } }).patient.id;

    // Create a JPEG buffer WITH EXIF metadata
    const jpegWithExif = await sharp({
      create: {
        width: 40,
        height: 40,
        channels: 3,
        background: { r: 120, g: 180, b: 200 },
      },
    })
      .jpeg()
      .withMetadata({
        exif: {
          IFD0: {
            Make: 'TestPhoneCamera',
            ImageDescription: 'SensitiveLocationMetadata',
          },
        },
      })
      .toBuffer();

    const metaBefore = await sharp(jpegWithExif).metadata();
    expect(metaBefore.exif).toBeDefined();

    // Upload as patient attachment
    const uploadRes = await rec.agent
      .post('/api/attachments')
      .set('X-CSRF-Token', rec.csrfToken)
      .field('patientId', patientId)
      .field('kind', 'xray')
      .field('title', 'Chest X-Ray')
      .attach('file', jpegWithExif, { filename: 'xray.jpg', contentType: 'image/jpeg' })
      .expect(201);

    const attachment = (uploadRes.body as { attachment: { id: string; url: string; mime: string } })
      .attachment;
    expect(attachment.mime).toBe('image/jpeg');
    expect(attachment.url).toMatch(/^\/api\/files\/signed\//);

    // Fetch via signed URL and verify EXIF was stripped
    const fetchedRes = await request(app)
      .get(attachment.url)
      .buffer(true)
      .parse((res, cb) => {
        const chunks: Buffer[] = [];
        res.on('data', (chunk: Buffer) => chunks.push(chunk));
        res.on('end', () => cb(null, Buffer.concat(chunks)));
      })
      .expect(200);

    const metaAfter = await sharp(fetchedRes.body as Buffer).metadata();
    expect(metaAfter.exif).toBeUndefined();

    // Upload patient photo
    const photoRes = await rec.agent
      .post(`/api/patients/${patientId}/photo`)
      .set('X-CSRF-Token', rec.csrfToken)
      .attach('file', jpegWithExif, { filename: 'avatar.jpg', contentType: 'image/jpeg' })
      .expect(201);
    expect((photoRes.body as { photoUrl: string }).photoUrl).toMatch(/^\/api\/files\/signed\//);

    // Reject disguised HTML pretending to be JPEG
    await rec.agent
      .post('/api/attachments')
      .set('X-CSRF-Token', rec.csrfToken)
      .field('patientId', patientId)
      .field('kind', 'report')
      .attach('file', Buffer.from('<html>bad</html>'), {
        filename: 'fake.jpg',
        contentType: 'image/jpeg',
      })
      .expect(400);

    // Reject corrupt JPEG bytes on /photo
    await rec.agent
      .post(`/api/patients/${patientId}/photo`)
      .set('X-CSRF-Token', rec.csrfToken)
      .attach('file', Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x01, 0x02]), {
        filename: 'corrupt.jpg',
        contentType: 'image/jpeg',
      })
      .expect(400);

    // Reject PDF on /photo endpoint (images only)
    await rec.agent
      .post(`/api/patients/${patientId}/photo`)
      .set('X-CSRF-Token', rec.csrfToken)
      .attach('file', Buffer.from('%PDF-1.4\n%test'), {
        filename: 'doc.pdf',
        contentType: 'application/pdf',
      })
      .expect(400);

    // Reject >10 MB upload via Multer error handler
    const oversizedBuffer = Buffer.alloc(10 * 1024 * 1024 + 1024, 0x20);
    const oversizedRes = await rec.agent
      .post('/api/attachments')
      .set('X-CSRF-Token', rec.csrfToken)
      .field('patientId', patientId)
      .field('kind', 'report')
      .attach('file', oversizedBuffer, {
        filename: 'huge.pdf',
        contentType: 'application/pdf',
      })
      .expect(400);
    expect((oversizedRes.body as { error: { code: string } }).error.code).toBe('UPLOAD_ERROR');

    // Valid PDF upload & signed URL retrieval + expired signed URL rejection (403)
    const pdfUploadRes = await rec.agent
      .post('/api/attachments')
      .set('X-CSRF-Token', rec.csrfToken)
      .field('patientId', patientId)
      .field('kind', 'consent')
      .field('title', 'Signed Consent PDF')
      .attach('file', Buffer.from('%PDF-1.4\n1 0 obj\n<<>>\nendobj\n%%EOF'), {
        filename: 'consent.pdf',
        contentType: 'application/pdf',
      })
      .expect(201);
    const pdfAtt = (pdfUploadRes.body as { attachment: { id: string; url: string; mime: string } })
      .attachment;
    expect(pdfAtt.mime).toBe('application/pdf');
    await request(app)
      .get(pdfAtt.url)
      .expect(200)
      .expect('Content-Type', /application\/pdf/);

    const pdfRecord = await Attachment.findById(pdfAtt.id);
    const expiredUrl = createSignedReadUrl(pdfRecord!.storageKey, -10);
    await request(app).get(expiredUrl).expect(403);

    // Virus scanner hook rejection works
    setVirusScanner(async () => ({ clean: false, reason: 'EICAR test signature' }));
    try {
      await rec.agent
        .post('/api/attachments')
        .set('X-CSRF-Token', rec.csrfToken)
        .field('patientId', patientId)
        .field('kind', 'report')
        .attach('file', Buffer.from('%PDF-1.4\n%test'), {
          filename: 'doc.pdf',
          contentType: 'application/pdf',
        })
        .expect(400);
    } finally {
      setVirusScanner(async () => ({ clean: true }));
    }

    // Receptionist cannot delete attachment or patient (403); Admin soft-deletes (200)
    await rec.agent
      .delete(`/api/attachments/${attachment.id}`)
      .set('X-CSRF-Token', rec.csrfToken)
      .expect(403);

    await admin.agent
      .delete(`/api/attachments/${attachment.id}`)
      .set('X-CSRF-Token', admin.csrfToken)
      .expect(200);

    expect(await Attachment.findById(attachment.id)).toBeNull();
    const deletedAtt = await Attachment.findById(attachment.id).setOptions({
      includeDeleted: true,
    });
    expect(deletedAtt?.isDeleted).toBe(true);

    await admin.agent
      .delete(`/api/patients/${patientId}`)
      .set('X-CSRF-Token', admin.csrfToken)
      .expect(200);

    expect(await Patient.findById(patientId)).toBeNull();
    const deletedPat = await Patient.findById(patientId).setOptions({ includeDeleted: true });
    expect(deletedPat?.isDeleted).toBe(true);
  });
});
