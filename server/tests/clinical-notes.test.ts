import http from 'node:http';
import { io as createSocketClient, type Socket as ClientSocket } from 'socket.io-client';
import request from 'supertest';
import { afterEach, describe, expect, it } from 'vitest';
import { createApp } from '../src/app.js';
import { AuditLog } from '../src/models/AuditLog.js';
import { User } from '../src/models/User.js';
import { initSocketServer } from '../src/realtime/socket.js';
import { setSocketServer } from '../src/realtime/socketBus.js';
import { hashPassword } from '../src/services/auth.service.js';
import type { SerializedClinicalNote } from '../src/services/clinicalNoteProjection.js';
import type { SerializedTreatmentPlan } from '../src/services/treatmentPlan.service.js';
import type { SerializedVisit } from '../src/services/visit.service.js';
import { loginAs, seedTestUsers, TEST_PASSWORDS } from './helpers/http.js';

function mergeCookies(cookieLists: string[][]): string {
  const map = new Map<string, string>();
  for (const list of cookieLists) {
    for (const raw of list) {
      const pair = raw.split(';')[0] ?? '';
      const eq = pair.indexOf('=');
      if (eq > 0) {
        map.set(pair.slice(0, eq).trim(), pair.slice(eq + 1).trim());
      }
    }
  }
  return Array.from(map.entries())
    .map(([k, v]) => `${k}=${v}`)
    .join('; ');
}

function waitForEvent<T>(socket: ClientSocket, event: string, timeoutMs = 2000): Promise<T> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      reject(new Error(`Timed out waiting for socket event "${event}"`));
    }, timeoutMs);
    socket.once(event, (payload: T) => {
      clearTimeout(timer);
      resolve(payload);
    });
  });
}

describe('Phase 5: Clinical Notes, Treatment Plans, Visit Vitals & Strict Privacy (D1, D2, X1, X2)', () => {
  const cleanups: Array<() => Promise<void> | void> = [];

  afterEach(async () => {
    while (cleanups.length > 0) {
      const fn = cleanups.pop();
      await fn?.();
    }
    setSocketServer(null);
  });

  async function setupPatientAndVisit(
    rec: Awaited<ReturnType<typeof loginAs>>,
    doctorId: string,
    patientName = 'Deepak Sharma',
    mobile = '+919877665544',
  ) {
    const patRes = await rec.agent
      .post('/api/patients')
      .set('X-CSRF-Token', rec.csrfToken)
      .send({
        name: patientName,
        gender: 'male',
        ageYears: 42,
        mobile,
        allergies: ['Penicillin'],
        consentGiven: true,
      })
      .expect(201);
    const patient = (patRes.body as { patient: { id: string; uhid: string } }).patient;

    const visitRes = await rec.agent
      .post('/api/visits')
      .set('X-CSRF-Token', rec.csrfToken)
      .send({
        patientId: patient.id,
        doctorId,
        type: 'new',
        chiefComplaint: 'Persistent headache',
        status: 'Waiting',
      })
      .expect(201);
    const visit = (visitRes.body as { visit: SerializedVisit }).visit;

    return { patient, visit };
  }

  it('creates, reads, and updates ClinicalNotes while strictly hiding privateNote from receptionists, non-doctor admins, and other doctors (D2, X1)', async () => {
    await seedTestUsers();
    const adminDoc = await User.create({
      name: 'Dr. Meera Iyer',
      email: 'admin.doc5@clinic.local',
      mobile: '+919800000055',
      passwordHash: await hashPassword('AdminDoc!2026'),
      roles: ['admin', 'doctor'],
      doctorProfile: {
        speciality: 'Neurology',
        registrationNo: 'KMC-55110',
        allowSignatureOnBills: true,
      },
      isActive: true,
    });
    const otherDocUser = await User.create({
      name: 'Dr. Vikram Seth',
      email: 'other.doc5@clinic.local',
      mobile: '+919800000066',
      passwordHash: await hashPassword('OtherDoc!2026'),
      roles: ['doctor'],
      doctorProfile: {
        speciality: 'ENT',
        registrationNo: 'KMC-88210',
        allowSignatureOnBills: false,
      },
      isActive: true,
    });

    const app = createApp();
    const rec = await loginAs(app, 'reception@clinic.local', TEST_PASSWORDS.receptionist);
    const doc = await loginAs(app, 'doctor@clinic.local', TEST_PASSWORDS.doctor);
    const adm = await loginAs(app, 'admin@clinic.local', TEST_PASSWORDS.admin);
    const admDoc = await loginAs(app, adminDoc.email, 'AdminDoc!2026');
    const otherDoc = await loginAs(app, otherDocUser.email, 'OtherDoc!2026');

    const { patient, visit } = await setupPatientAndVisit(rec, doc.user.id);

    // Before note exists, GET /visit/:visitId returns { note: null }
    const emptyRes = await doc.agent.get(`/api/clinical-notes/visit/${visit.id}`).expect(200);
    expect((emptyRes.body as { note: SerializedClinicalNote | null }).note).toBeNull();

    // Non-doctor admin cannot POST clinical notes (403)
    await adm.agent
      .post('/api/clinical-notes')
      .set('X-CSRF-Token', adm.csrfToken)
      .send({ visitId: visit.id, diagnosis: 'Tension headache' })
      .expect(403);

    // Another doctor cannot POST clinical notes on doc's visit (403)
    await otherDoc.agent
      .post('/api/clinical-notes')
      .set('X-CSRF-Token', otherDoc.csrfToken)
      .send({ visitId: visit.id, diagnosis: 'Hijack attempt' })
      .expect(403);

    // Authoring doctor creates clinical note with prescription, sharedNotes, and privateNote
    const createRes = await doc.agent
      .post('/api/clinical-notes')
      .set('X-CSRF-Token', doc.csrfToken)
      .send({
        visitId: visit.id,
        diagnosis: 'Migraine without aura',
        treatmentDone: 'Rest and hydration counseling',
        prescription: [
          {
            drug: 'Sumatriptan',
            dose: '50 mg',
            frequency: 'SOS',
            duration: '5 days',
            instructions: 'At onset of headache',
          },
        ],
        sharedNotes: 'Avoid bright screens and sleep deprivation',
        privateNote: 'PRIVATE_PSYCHO_STRESS_NOTE',
        followUpDate: '2026-12-20',
      })
      .expect(201);

    const createdNote = (createRes.body as { note: SerializedClinicalNote }).note;
    expect(createdNote.diagnosis).toBe('Migraine without aura');
    expect(createdNote.privateNote).toBe('PRIVATE_PSYCHO_STRESS_NOTE');
    expect(createdNote.prescription).toHaveLength(1);
    expect(createdNote.followUpDate).toContain('2026-12-20');

    // Duplicate POST for same visit returns 409 CLINICAL_NOTE_EXISTS
    const dupRes = await doc.agent
      .post('/api/clinical-notes')
      .set('X-CSRF-Token', doc.csrfToken)
      .send({ visitId: visit.id, diagnosis: 'Duplicate' })
      .expect(409);
    expect((dupRes.body as { error: { code: string } }).error.code).toBe('CLINICAL_NOTE_EXISTS');

    // Receptionist is blocked (403) on clinical notes endpoints
    await rec.agent.get(`/api/clinical-notes/visit/${visit.id}`).expect(403);
    await rec.agent.get(`/api/clinical-notes/patient/${patient.id}`).expect(403);

    // Receptionist's GET /api/patients/:id receives diagnosis/treatment/medicines summary ONLY
    const recProfileRes = await rec.agent.get(`/api/patients/${patient.id}`).expect(200);
    const recJson = JSON.stringify(recProfileRes.body);
    expect(recJson).toContain('Migraine without aura');
    expect(recJson).toContain('Sumatriptan 50 mg');
    expect(recJson).not.toContain('PRIVATE_PSYCHO_STRESS_NOTE');
    expect(recJson).not.toContain('Avoid bright screens');

    // Non-doctor admin sees shared fields ONLY, NEVER privateNote
    const admVisitNoteRes = await adm.agent
      .get(`/api/clinical-notes/visit/${visit.id}`)
      .expect(200);
    const admNote = (admVisitNoteRes.body as { note: SerializedClinicalNote }).note;
    expect(admNote.sharedNotes).toBe('Avoid bright screens and sleep deprivation');
    expect(admNote).not.toHaveProperty('privateNote');

    const admPatientNotesRes = await adm.agent
      .get(`/api/clinical-notes/patient/${patient.id}`)
      .expect(200);
    expect(JSON.stringify(admPatientNotesRes.body)).not.toContain('PRIVATE_PSYCHO_STRESS_NOTE');

    // Another doctor sees shared fields ONLY, NEVER privateNote, and cannot PATCH
    const otherVisitNoteRes = await otherDoc.agent
      .get(`/api/clinical-notes/visit/${visit.id}`)
      .expect(200);
    expect((otherVisitNoteRes.body as { note: SerializedClinicalNote }).note).not.toHaveProperty(
      'privateNote',
    );
    await otherDoc.agent
      .patch(`/api/clinical-notes/${createdNote.id}`)
      .set('X-CSRF-Token', otherDoc.csrfToken)
      .send({ diagnosis: 'Modified by other' })
      .expect(403);

    // Multi-role admin+doctor CAN read privateNote
    const admDocVisitRes = await admDoc.agent
      .get(`/api/clinical-notes/visit/${visit.id}`)
      .expect(200);
    expect((admDocVisitRes.body as { note: SerializedClinicalNote }).note.privateNote).toBe(
      'PRIVATE_PSYCHO_STRESS_NOTE',
    );

    // Authoring doctor updates note and clears followUpDate
    const patchRes = await doc.agent
      .patch(`/api/clinical-notes/${createdNote.id}`)
      .set('X-CSRF-Token', doc.csrfToken)
      .send({
        diagnosis: 'Cluster headache',
        followUpDate: null,
      })
      .expect(200);
    const updatedNote = (patchRes.body as { note: SerializedClinicalNote }).note;
    expect(updatedNote.diagnosis).toBe('Cluster headache');
    expect(updatedNote.followUpDate).toBeNull();
    expect(updatedNote.privateNote).toBe('PRIVATE_PSYCHO_STRESS_NOTE');

    // Audit logs recorded without PHI text
    const createAudit = await AuditLog.findOne({
      action: 'clinical_note.create',
      entityId: createdNote.id,
    });
    expect(createAudit).not.toBeNull();
    expect(JSON.stringify(createAudit?.diff ?? {})).not.toContain('PRIVATE_PSYCHO_STRESS_NOTE');
    expect(JSON.stringify(createAudit?.diff ?? {})).not.toContain('Migraine');
  });

  it('manages TreatmentPlans with integer paise validation and role/ownership enforcement (X1, X2)', async () => {
    await seedTestUsers();
    const otherDocUser = await User.create({
      name: 'Dr. Kavita Rao',
      email: 'kavita.tp@clinic.local',
      mobile: '+919800000077',
      passwordHash: await hashPassword('Kavita!2026'),
      roles: ['doctor'],
      doctorProfile: {
        speciality: 'Dental',
        registrationNo: 'KMC-99001',
        allowSignatureOnBills: false,
      },
      isActive: true,
    });

    const app = createApp();
    const rec = await loginAs(app, 'reception@clinic.local', TEST_PASSWORDS.receptionist);
    const doc = await loginAs(app, 'doctor@clinic.local', TEST_PASSWORDS.doctor);
    const otherDoc = await loginAs(app, otherDocUser.email, 'Kavita!2026');
    const adm = await loginAs(app, 'admin@clinic.local', TEST_PASSWORDS.admin);

    const { patient } = await setupPatientAndVisit(rec, doc.user.id, 'Meena Iyer', '+919866554433');

    // Reject fractional or negative paise (X2)
    await doc.agent
      .post('/api/treatment-plans')
      .set('X-CSRF-Token', doc.csrfToken)
      .send({
        patientId: patient.id,
        title: 'Root Canal',
        estimatedTotalPaise: 1250.5,
      })
      .expect(400);

    await doc.agent
      .post('/api/treatment-plans')
      .set('X-CSRF-Token', doc.csrfToken)
      .send({
        patientId: patient.id,
        title: 'Root Canal',
        estimatedTotalPaise: -500,
      })
      .expect(400);

    // Non-doctor admin creating without doctorId is rejected (400)
    await adm.agent
      .post('/api/treatment-plans')
      .set('X-CSRF-Token', adm.csrfToken)
      .send({
        patientId: patient.id,
        title: 'Root Canal',
        estimatedTotalPaise: 50000,
      })
      .expect(400);

    // Receptionist cannot create treatment plan (403)
    await rec.agent
      .post('/api/treatment-plans')
      .set('X-CSRF-Token', rec.csrfToken)
      .send({
        patientId: patient.id,
        title: 'Root Canal',
        estimatedTotalPaise: 500000,
      })
      .expect(403);

    // Doctor creates treatment plan (₹12,000 = 1,200,000 paise)
    const createRes = await doc.agent
      .post('/api/treatment-plans')
      .set('X-CSRF-Token', doc.csrfToken)
      .send({
        patientId: patient.id,
        title: 'Physiotherapy 10 Sessions',
        description: 'Knee rehab protocol',
        estimatedTotalPaise: 1200000,
        status: 'active',
      })
      .expect(201);

    const plan = (createRes.body as { treatmentPlan: SerializedTreatmentPlan }).treatmentPlan;
    expect(plan.estimatedTotalPaise).toBe(1200000);
    expect(plan.doctorName).toBe('Dr. Rohan Kulkarni');

    // Receptionist CAN read treatment plans for patient
    const recGetRes = await rec.agent.get(`/api/treatment-plans/patient/${patient.id}`).expect(200);
    expect(
      (recGetRes.body as { treatmentPlans: SerializedTreatmentPlan[] }).treatmentPlans,
    ).toHaveLength(1);

    // Patient summary includes active treatment plan
    const summaryRes = await rec.agent.get(`/api/patients/${patient.id}`).expect(200);
    expect(
      (summaryRes.body as { summary: { activeTreatmentPlans: Array<{ title: string }> } }).summary
        .activeTreatmentPlans[0]?.title,
    ).toBe('Physiotherapy 10 Sessions');

    // Other doctor cannot modify doc's treatment plan (403)
    await otherDoc.agent
      .patch(`/api/treatment-plans/${plan.id}`)
      .set('X-CSRF-Token', otherDoc.csrfToken)
      .send({ status: 'completed' })
      .expect(403);

    // Admin can update status
    const admPatchRes = await adm.agent
      .patch(`/api/treatment-plans/${plan.id}`)
      .set('X-CSRF-Token', adm.csrfToken)
      .send({ status: 'in_progress', estimatedTotalPaise: 1100000 })
      .expect(200);
    expect(
      (admPatchRes.body as { treatmentPlan: SerializedTreatmentPlan }).treatmentPlan.status,
    ).toBe('in_progress');
  });

  it('updates visit vitals with bounds validation, ownership check, and Socket.IO broadcast', async () => {
    await seedTestUsers();
    const otherDocUser = await User.create({
      name: 'Dr. Other Vitals',
      email: 'other.vitals@clinic.local',
      mobile: '+919800000088',
      passwordHash: await hashPassword('OtherVitals!2026'),
      roles: ['doctor'],
      doctorProfile: {
        speciality: 'Ortho',
        registrationNo: 'KMC-77123',
        allowSignatureOnBills: false,
      },
      isActive: true,
    });

    const app = createApp();
    const server = http.createServer(app);
    const io = initSocketServer(server);
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const port = (server.address() as { port: number }).port;
    const baseUrl = `http://127.0.0.1:${port}`;

    cleanups.push(async () => {
      io.close();
      await new Promise<void>((resolve) => server.close(() => resolve()));
    });

    const rec = await loginAs(app, 'reception@clinic.local', TEST_PASSWORDS.receptionist);
    const doc = await loginAs(app, 'doctor@clinic.local', TEST_PASSWORDS.doctor);
    const otherDoc = await loginAs(app, otherDocUser.email, 'OtherVitals!2026');

    const { visit } = await setupPatientAndVisit(
      rec,
      doc.user.id,
      'Karan Malhotra',
      '+919812345678',
    );

    // Connect doc socket against baseUrl
    const csrfRes = await request(baseUrl).get('/api/auth/csrf').expect(200);
    const csrfCookies = csrfRes.headers['set-cookie'] as unknown as string[];
    const csrfToken = (csrfRes.body as { csrfToken: string }).csrfToken;
    const loginRes = await request(baseUrl)
      .post('/api/auth/login')
      .set('Cookie', mergeCookies([csrfCookies]))
      .set('X-CSRF-Token', csrfToken)
      .send({ email: 'doctor@clinic.local', password: TEST_PASSWORDS.doctor })
      .expect(200);
    const cookieHeader = mergeCookies([
      csrfCookies,
      loginRes.headers['set-cookie'] as unknown as string[],
    ]);
    const docSocket = createSocketClient(baseUrl, {
      transports: ['websocket'],
      extraHeaders: { Cookie: cookieHeader },
    });
    cleanups.push(() => {
      docSocket.disconnect();
    });
    await waitForEvent(docSocket, 'queue:snapshot');

    // Out-of-bounds vitals rejected (400)
    await doc.agent
      .patch(`/api/visits/${visit.id}/vitals`)
      .set('X-CSRF-Token', doc.csrfToken)
      .send({ spo2Pct: 120 })
      .expect(400);

    // Non-assigned doctor rejected (403)
    await otherDoc.agent
      .patch(`/api/visits/${visit.id}/vitals`)
      .set('X-CSRF-Token', otherDoc.csrfToken)
      .send({ tempC: 37.5 })
      .expect(403);

    // Assigned doctor updates vitals -> Socket.IO emits visit:updated
    const updatePromise = waitForEvent<{ visit: SerializedVisit }>(docSocket, 'visit:updated');
    const vitalsRes = await doc.agent
      .patch(`/api/visits/${visit.id}/vitals`)
      .set('X-CSRF-Token', doc.csrfToken)
      .send({
        tempC: 38.2,
        bpSystolic: 128,
        bpDiastolic: 82,
        pulseBpm: 88,
        spo2Pct: 98,
        weightKg: 72.5,
      })
      .expect(200);

    const updated = (vitalsRes.body as { visit: SerializedVisit }).visit;
    expect(updated.vitals).toEqual({
      tempC: 38.2,
      bpSystolic: 128,
      bpDiastolic: 82,
      pulseBpm: 88,
      spo2Pct: 98,
      weightKg: 72.5,
    });

    const socketEvent = await updatePromise;
    expect(socketEvent.visit.vitals?.tempC).toBe(38.2);

    // Clearing all vitals resets serialized vitals to null (never {})
    const clearedRes = await doc.agent
      .patch(`/api/visits/${visit.id}/vitals`)
      .set('X-CSRF-Token', doc.csrfToken)
      .send({
        tempC: null,
        bpSystolic: null,
        bpDiastolic: null,
        pulseBpm: null,
        spo2Pct: null,
        weightKg: null,
      })
      .expect(200);
    expect((clearedRes.body as { visit: SerializedVisit }).visit.vitals).toBeNull();
  });
});
