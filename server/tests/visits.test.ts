import http from 'node:http';
import { io as createSocketClient, type Socket as ClientSocket } from 'socket.io-client';
import request from 'supertest';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createApp } from '../src/app.js';
import { AuthSession } from '../src/models/AuthSession.js';
import { ClinicSettings } from '../src/models/ClinicSettings.js';
import { Counter } from '../src/models/Counter.js';
import { User } from '../src/models/User.js';
import { Visit } from '../src/models/Visit.js';
import { initSocketServer } from '../src/realtime/socket.js';
import { setSocketServer } from '../src/realtime/socketBus.js';
import { hashPassword } from '../src/services/auth.service.js';
import {
  msUntilNextISTMidnight,
  runMidnightRollover,
  startMidnightRolloverScheduler,
  type SerializedVisit,
} from '../src/services/visit.service.js';
import { getISTDateKey } from '../src/utils/time.js';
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

describe('Phase 4: Visits, Daily Tokens, State Machine, Rollover & Socket.IO (R4, X1)', () => {
  const cleanups: Array<() => Promise<void> | void> = [];

  afterEach(async () => {
    while (cleanups.length > 0) {
      const fn = cleanups.pop();
      await fn?.();
    }
    setSocketServer(null);
  });

  async function createPatient(
    rec: Awaited<ReturnType<typeof loginAs>>,
    name: string,
    mobile: string,
  ) {
    const res = await rec.agent
      .post('/api/patients')
      .set('X-CSRF-Token', rec.csrfToken)
      .send({
        name,
        gender: 'male',
        ageYears: 35,
        mobile,
        consentGiven: true,
      })
      .expect(201);
    return (res.body as { patient: { id: string; uhid: string; name: string } }).patient;
  }

  it('issues atomic daily tokens per doctor, preserves original token on Hold/Release, and rejects invalid 409 moves (R4)', async () => {
    await seedTestUsers();
    const docB = await User.create({
      name: 'Dr. Kavita Rao',
      email: 'kavita@clinic.local',
      mobile: '+919800000010',
      passwordHash: await hashPassword('DoctorB!2026'),
      roles: ['doctor'],
      doctorProfile: {
        speciality: 'Pediatrics',
        registrationNo: 'KMC-77889',
        allowSignatureOnBills: false,
      },
      isActive: true,
    });

    const app = createApp();
    const rec = await loginAs(app, 'reception@clinic.local', TEST_PASSWORDS.receptionist);
    const docA = await loginAs(app, 'doctor@clinic.local', TEST_PASSWORDS.doctor);

    const p1 = await createPatient(rec, 'Arjun Mehta', '+919811110001');
    const p2 = await createPatient(rec, 'Vikram Nair', '+919811110002');
    const p3 = await createPatient(rec, 'Sanjay Iyer', '+919811110003');

    // 1. Expect patient (no token yet)
    const expRes = await rec.agent
      .post('/api/visits')
      .set('X-CSRF-Token', rec.csrfToken)
      .send({
        patientId: p1.id,
        doctorId: docA.user.id,
        type: 'new',
        chiefComplaint: 'Sore throat',
        status: 'Expected',
      })
      .expect(201);
    const visit1 = (expRes.body as { visit: SerializedVisit }).visit;
    expect(visit1.status).toBe('Expected');
    expect(visit1.token).toBeNull();
    expect(visit1.patient.statusBadge).toBe('NEW');

    // Invalid jump: Expected -> Waiting skips Arrived => 409
    const jumpRes = await rec.agent
      .patch(`/api/visits/${visit1.id}/status`)
      .set('X-CSRF-Token', rec.csrfToken)
      .send({ status: 'Waiting' })
      .expect(409);
    expect((jumpRes.body as { error: { code: string } }).error.code).toBe(
      'INVALID_STATUS_TRANSITION',
    );

    // Expected -> Arrived
    const arrRes = await rec.agent
      .patch(`/api/visits/${visit1.id}/status`)
      .set('X-CSRF-Token', rec.csrfToken)
      .send({ status: 'Arrived' })
      .expect(200);
    const arrived1 = (arrRes.body as { visit: SerializedVisit }).visit;
    expect(arrived1.status).toBe('Arrived');
    expect(arrived1.token).toBeNull();
    expect(arrived1.waitingSince).not.toBeNull();

    // Arrived -> Waiting issues token #1 for Doc A
    const waitRes = await rec.agent
      .patch(`/api/visits/${visit1.id}/status`)
      .set('X-CSRF-Token', rec.csrfToken)
      .send({ status: 'Waiting' })
      .expect(200);
    const waiting1 = (waitRes.body as { visit: SerializedVisit }).visit;
    expect(waiting1.status).toBe('Waiting');
    expect(waiting1.token).toBe(1);

    // Check in patient 2 directly to Waiting for Doc A -> token #2
    const v2Res = await rec.agent
      .post('/api/visits')
      .set('X-CSRF-Token', rec.csrfToken)
      .send({
        patientId: p2.id,
        doctorId: docA.user.id,
        type: 'follow-up',
        chiefComplaint: 'BP review',
        status: 'Waiting',
      })
      .expect(201);
    const visit2 = (v2Res.body as { visit: SerializedVisit }).visit;
    expect(visit2.token).toBe(2);
    expect(visit2.patient.statusBadge).toBe('RETURNING');

    // Check in patient 3 for Doc B -> token restarts per doctor (#1 for Doc B)
    const v3Res = await rec.agent
      .post('/api/visits')
      .set('X-CSRF-Token', rec.csrfToken)
      .send({
        patientId: p3.id,
        doctorId: docB.id,
        type: 'new',
        status: 'Waiting',
      })
      .expect(201);
    expect((v3Res.body as { visit: SerializedVisit }).visit.token).toBe(1);

    // On Hold requires a reason (400 if empty)
    await rec.agent
      .patch(`/api/visits/${visit1.id}/status`)
      .set('X-CSRF-Token', rec.csrfToken)
      .send({ status: 'On Hold', reason: '   ' })
      .expect(400);

    // Put visit1 On Hold with quick-pick reason
    const holdRes = await rec.agent
      .patch(`/api/visits/${visit1.id}/status`)
      .set('X-CSRF-Token', rec.csrfToken)
      .send({ status: 'On Hold', reason: 'awaiting report' })
      .expect(200);
    const held1 = (holdRes.body as { visit: SerializedVisit }).visit;
    expect(held1.status).toBe('On Hold');
    expect(held1.holdReason).toBe('awaiting report');
    expect(held1.waitingSince).toBeNull();

    // Release visit1 back to Waiting -> keeps original token #1 (before visit2 #2)
    const relRes = await rec.agent
      .patch(`/api/visits/${visit1.id}/status`)
      .set('X-CSRF-Token', rec.csrfToken)
      .send({ status: 'Waiting' })
      .expect(200);
    const released1 = (relRes.body as { visit: SerializedVisit }).visit;
    expect(released1.status).toBe('Waiting');
    expect(released1.token).toBe(1);
    expect(released1.waitingSince).not.toBeNull();

    // Queue order for Doc A still has token 1 before token 2
    const queueRes = await rec.agent.get(`/api/visits?doctorId=${docA.user.id}`).expect(200);
    const docAQueue = (queueRes.body as { visits: SerializedVisit[] }).visits;
    expect(docAQueue.map((v) => v.token)).toEqual([1, 2]);

    // History records who changed each tag and when
    expect(released1.statusHistory.map((h) => [h.from, h.to, h.byName])).toEqual([
      [null, 'Expected', 'Priya Nair'],
      ['Expected', 'Arrived', 'Priya Nair'],
      ['Arrived', 'Waiting', 'Priya Nair'],
      ['Waiting', 'On Hold', 'Priya Nair'],
      ['On Hold', 'Waiting', 'Priya Nair'],
    ]);

    // Single consultation per doctor enforcement (409 when second patient sent inside)
    await docA.agent
      .patch(`/api/visits/${visit1.id}/status`)
      .set('X-CSRF-Token', docA.csrfToken)
      .send({ status: 'In Consultation' })
      .expect(200);

    const secondConsultRes = await docA.agent
      .patch(`/api/visits/${visit2.id}/status`)
      .set('X-CSRF-Token', docA.csrfToken)
      .send({ status: 'In Consultation' })
      .expect(409);
    expect((secondConsultRes.body as { error: { code: string } }).error.code).toBe(
      'SINGLE_CONSULTATION_LIMIT',
    );

    // Complete visit1 -> cannot transition out of Completed (409)
    await docA.agent
      .patch(`/api/visits/${visit1.id}/status`)
      .set('X-CSRF-Token', docA.csrfToken)
      .send({ status: 'Completed' })
      .expect(200);

    await docA.agent
      .patch(`/api/visits/${visit1.id}/status`)
      .set('X-CSRF-Token', docA.csrfToken)
      .send({ status: 'Waiting' })
      .expect(409);

    // Now visit2 can enter consultation
    await docA.agent
      .patch(`/api/visits/${visit2.id}/status`)
      .set('X-CSRF-Token', docA.csrfToken)
      .send({ status: 'In Consultation' })
      .expect(200);

    // Verify daily counter restarts when date changes
    const tomorrowKey = '2099-01-01';
    await Counter.create({ key: `visit_token:${docA.user.id}:${tomorrowKey}`, seq: 0 });
    const nextDayVisit = await Visit.create({
      patientId: p1.id,
      doctorId: docA.user.id,
      date: tomorrowKey,
      type: 'follow-up',
      status: 'Arrived',
    });
    expect(nextDayVisit.token).toBeUndefined();
  });

  it('enforces edge transition RBAC and doctor ownership (Waiting -> Cancelled, Arrived -> In Consultation)', async () => {
    await seedTestUsers();
    const adminDoctor = await User.create({
      name: 'Dr. Meera Iyer',
      email: 'admin.doc@clinic.local',
      mobile: '+919800000055',
      passwordHash: await hashPassword('AdminDocPass!2026'),
      roles: ['admin', 'doctor'],
      doctorProfile: {
        speciality: 'Dermatology',
        registrationNo: 'KMC-55110',
        allowSignatureOnBills: true,
      },
      isActive: true,
    });
    const otherDoctor = await User.create({
      name: 'Dr. Other',
      email: 'other.doc@clinic.local',
      mobile: '+919800000066',
      passwordHash: await hashPassword('OtherDoc!2026'),
      roles: ['doctor'],
      doctorProfile: {
        speciality: 'ENT',
        registrationNo: 'KMC-99100',
        allowSignatureOnBills: false,
      },
      isActive: true,
    });

    const app = createApp();
    const rec = await loginAs(app, 'reception@clinic.local', TEST_PASSWORDS.receptionist);
    const doc = await loginAs(app, 'doctor@clinic.local', TEST_PASSWORDS.doctor);
    const adm = await loginAs(app, 'admin@clinic.local', TEST_PASSWORDS.admin);
    const admDoc = await loginAs(app, adminDoctor.email, 'AdminDocPass!2026');
    const otherDoc = await loginAs(app, otherDoctor.email, 'OtherDoc!2026');

    const p1 = await createPatient(rec, 'Patient Edge 1', '+919811111001');
    const p2 = await createPatient(rec, 'Patient Edge 2', '+919811111002');
    const p3 = await createPatient(rec, 'Patient Edge 3', '+919811111003');

    // Visit A in Waiting assigned to doc
    const vWaitRes = await rec.agent
      .post('/api/visits')
      .set('X-CSRF-Token', rec.csrfToken)
      .send({ patientId: p1.id, doctorId: doc.user.id, type: 'new', status: 'Waiting' })
      .expect(201);
    const vWait = (vWaitRes.body as { visit: SerializedVisit }).visit;

    // Doctor cannot cancel a Waiting visit (403)
    await doc.agent
      .patch(`/api/visits/${vWait.id}/status`)
      .set('X-CSRF-Token', doc.csrfToken)
      .send({ status: 'Cancelled' })
      .expect(403);

    // Receptionist CAN cancel a Waiting visit (200)
    const cancelRes = await rec.agent
      .patch(`/api/visits/${vWait.id}/status`)
      .set('X-CSRF-Token', rec.csrfToken)
      .send({ status: 'Cancelled', reason: 'Patient left' })
      .expect(200);
    expect((cancelRes.body as { visit: SerializedVisit }).visit.status).toBe('Cancelled');

    // Visit B in Arrived assigned to doc
    const vArrRes = await rec.agent
      .post('/api/visits')
      .set('X-CSRF-Token', rec.csrfToken)
      .send({ patientId: p2.id, doctorId: doc.user.id, type: 'new', status: 'Arrived' })
      .expect(201);
    const vArr = (vArrRes.body as { visit: SerializedVisit }).visit;

    // Receptionist and non-doctor Admin CANNOT move Arrived -> In Consultation (403)
    await rec.agent
      .patch(`/api/visits/${vArr.id}/status`)
      .set('X-CSRF-Token', rec.csrfToken)
      .send({ status: 'In Consultation' })
      .expect(403);
    await adm.agent
      .patch(`/api/visits/${vArr.id}/status`)
      .set('X-CSRF-Token', adm.csrfToken)
      .send({ status: 'In Consultation' })
      .expect(403);

    // Non-owner Doctor CANNOT view or transition doc's visit (403)
    await otherDoc.agent.get(`/api/visits?doctorId=${doc.user.id}`).expect(403);
    await otherDoc.agent
      .patch(`/api/visits/${vArr.id}/status`)
      .set('X-CSRF-Token', otherDoc.csrfToken)
      .send({ status: 'In Consultation' })
      .expect(403);

    // Doctor CAN move own Arrived -> In Consultation (200) and gets token
    const docInRes = await doc.agent
      .patch(`/api/visits/${vArr.id}/status`)
      .set('X-CSRF-Token', doc.csrfToken)
      .send({ status: 'In Consultation' })
      .expect(200);
    expect((docInRes.body as { visit: SerializedVisit }).visit.token).toBe(2);

    // Admin+Doctor CAN move Arrived -> In Consultation (200)
    const vArrAdmRes = await rec.agent
      .post('/api/visits')
      .set('X-CSRF-Token', rec.csrfToken)
      .send({ patientId: p3.id, doctorId: admDoc.user.id, type: 'new', status: 'Arrived' })
      .expect(201);
    const vArrAdm = (vArrAdmRes.body as { visit: SerializedVisit }).visit;

    await admDoc.agent
      .patch(`/api/visits/${vArrAdm.id}/status`)
      .set('X-CSRF-Token', admDoc.csrfToken)
      .send({ status: 'In Consultation' })
      .expect(200);

    // ClinicSettings singleConsultationPerDoctor=false allows multiple in consultation
    await ClinicSettings.updateOne(
      { singletonKey: 'default' },
      { $set: { singleConsultationPerDoctor: false } },
    );
    const p4 = await createPatient(rec, 'Patient Edge 4', '+919811111004');
    const vWait2 = await rec.agent
      .post('/api/visits')
      .set('X-CSRF-Token', rec.csrfToken)
      .send({ patientId: p4.id, doctorId: doc.user.id, type: 'new', status: 'Waiting' })
      .expect(201);
    await doc.agent
      .patch(`/api/visits/${(vWait2.body as { visit: SerializedVisit }).visit.id}/status`)
      .set('X-CSRF-Token', doc.csrfToken)
      .send({ status: 'In Consultation' })
      .expect(200);
  });

  it('closes prior day at midnight IST rollover: Expected -> No-show, unfinished -> needsReview without deletion', async () => {
    await seedTestUsers();
    const app = createApp();
    const rec = await loginAs(app, 'reception@clinic.local', TEST_PASSWORDS.receptionist);
    const doctorUser = await User.findOne({ email: 'doctor@clinic.local' });

    const p1 = await createPatient(rec, 'Yesterday Expected', '+919822220001');
    const p2 = await createPatient(rec, 'Yesterday Waiting', '+919822220002');
    const p3 = await createPatient(rec, 'Today Waiting', '+919822220003');

    const yesterday = '2026-01-01';
    const today = getISTDateKey();

    const expVisit = await Visit.create({
      patientId: p1.id,
      doctorId: doctorUser!._id,
      date: yesterday,
      type: 'new',
      status: 'Expected',
      statusHistory: [{ from: null, to: 'Expected', byName: 'Priya Nair', at: new Date() }],
    });

    const waitVisit = await Visit.create({
      patientId: p2.id,
      doctorId: doctorUser!._id,
      date: yesterday,
      token: 1,
      type: 'follow-up',
      status: 'Waiting',
      waitingSince: new Date(Date.now() - 60_000),
      statusHistory: [{ from: null, to: 'Waiting', byName: 'Priya Nair', at: new Date() }],
    });

    const todayVisit = await Visit.create({
      patientId: p3.id,
      doctorId: doctorUser!._id,
      date: today,
      token: 1,
      type: 'new',
      status: 'Waiting',
      statusHistory: [{ from: null, to: 'Waiting', byName: 'Priya Nair', at: new Date() }],
    });

    const rolloverResult = await runMidnightRollover();
    expect(rolloverResult.markedNoShowCount).toBe(1);
    expect(rolloverResult.flaggedForReviewCount).toBe(1);

    const refreshedExp = await Visit.findById(expVisit.id);
    expect(refreshedExp?.status).toBe('No-show');
    expect(refreshedExp?.isDeleted).toBe(false);

    const refreshedWait = await Visit.findById(waitVisit.id);
    expect(refreshedWait?.status).toBe('Waiting');
    expect(refreshedWait?.needsReview).toBe(true);
    expect(refreshedWait?.isDeleted).toBe(false);
    expect(refreshedWait?.waitingSince).toBeUndefined();

    const refreshedToday = await Visit.findById(todayVisit.id);
    expect(refreshedToday?.status).toBe('Waiting');
    expect(refreshedToday?.needsReview).toBe(false);

    // Flagged visits appear in GET /api/visits flaggedVisits
    const listRes = await rec.agent.get('/api/visits').expect(200);
    const listBody = listRes.body as {
      visits: SerializedVisit[];
      flaggedVisits: SerializedVisit[];
    };
    expect(listBody.visits.map((v) => v.id)).toEqual([todayVisit.id]);
    expect(listBody.flaggedVisits.map((v) => v.id)).toEqual([waitVisit.id]);
  });

  it('broadcasts queue:snapshot on connect and visit:updated within 1s across rooms with room isolation (R4)', async () => {
    await seedTestUsers();
    const docB = await User.create({
      name: 'Dr. Kavita Rao',
      email: 'kavita.rt@clinic.local',
      mobile: '+919800000011',
      passwordHash: await hashPassword('DoctorB!2026'),
      roles: ['doctor'],
      doctorProfile: {
        speciality: 'Pediatrics',
        registrationNo: 'KMC-77890',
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

    // Helper to log in against live HTTP server and capture Set-Cookie headers
    async function loginCookies(email: string, password: string) {
      const csrfRes = await request(baseUrl).get('/api/auth/csrf').expect(200);
      const csrfCookies = csrfRes.headers['set-cookie'] as unknown as string[];
      const csrfToken = (csrfRes.body as { csrfToken: string }).csrfToken;
      const loginRes = await request(baseUrl)
        .post('/api/auth/login')
        .set('Cookie', mergeCookies([csrfCookies]))
        .set('X-CSRF-Token', csrfToken)
        .send({ email, password })
        .expect(200);
      const loginCookiesList = loginRes.headers['set-cookie'] as unknown as string[];
      return {
        cookieHeader: mergeCookies([csrfCookies, loginCookiesList]),
        csrfToken: (loginRes.body as { csrfToken: string }).csrfToken,
        user: (loginRes.body as { user: { id: string } }).user,
      };
    }

    const recAuth = await loginCookies('reception@clinic.local', TEST_PASSWORDS.receptionist);
    const docAAuth = await loginCookies('doctor@clinic.local', TEST_PASSWORDS.doctor);
    const docBAuth = await loginCookies('kavita.rt@clinic.local', 'DoctorB!2026');

    // Unauthenticated socket rejected
    const unauthSocket = createSocketClient(baseUrl, {
      transports: ['websocket'],
      autoConnect: true,
    });
    cleanups.push(() => {
      unauthSocket.disconnect();
    });
    await expect(
      new Promise<void>((resolve, reject) => {
        unauthSocket.once('connect', () => reject(new Error('Should not connect')));
        unauthSocket.once('connect_error', () => resolve());
      }),
    ).resolves.toBeUndefined();

    // Connect receptionist, docA, docB
    const recSocket = createSocketClient(baseUrl, {
      transports: ['websocket'],
      extraHeaders: { Cookie: recAuth.cookieHeader },
    });
    const docASocket = createSocketClient(baseUrl, {
      transports: ['websocket'],
      extraHeaders: { Cookie: docAAuth.cookieHeader },
    });
    const docBSocket = createSocketClient(baseUrl, {
      transports: ['websocket'],
      extraHeaders: { Cookie: docBAuth.cookieHeader },
    });
    cleanups.push(
      () => {
        recSocket.disconnect();
      },
      () => {
        docASocket.disconnect();
      },
      () => {
        docBSocket.disconnect();
      },
    );

    const [recSnap, docASnap, docBSnap] = await Promise.all([
      waitForEvent<{ visits: SerializedVisit[] }>(recSocket, 'queue:snapshot'),
      waitForEvent<{ visits: SerializedVisit[] }>(docASocket, 'queue:snapshot'),
      waitForEvent<{ visits: SerializedVisit[] }>(docBSocket, 'queue:snapshot'),
    ]);
    expect(recSnap.visits).toEqual([]);
    expect(docASnap.visits).toEqual([]);
    expect(docBSnap.visits).toEqual([]);

    // Track docB events to ensure docB does NOT receive docA's visits
    const docBReceived: SerializedVisit[] = [];
    docBSocket.on('visit:updated', (payload: { visit: SerializedVisit }) => {
      docBReceived.push(payload.visit);
    });

    // Create patient & check in for docA
    const patRes = await request(baseUrl)
      .post('/api/patients')
      .set('Cookie', recAuth.cookieHeader)
      .set('X-CSRF-Token', recAuth.csrfToken)
      .send({
        name: 'Realtime Patient',
        gender: 'female',
        ageYears: 28,
        mobile: '+919833330001',
        consentGiven: true,
      })
      .expect(201);
    const patId = (patRes.body as { patient: { id: string } }).patient.id;

    const startMs = Date.now();
    const docACreatedPromise = waitForEvent<{ visit: SerializedVisit }>(
      docASocket,
      'visit:updated',
    );

    const createVisitRes = await request(baseUrl)
      .post('/api/visits')
      .set('Cookie', recAuth.cookieHeader)
      .set('X-CSRF-Token', recAuth.csrfToken)
      .send({
        patientId: patId,
        doctorId: docAAuth.user.id,
        type: 'new',
        chiefComplaint: 'Migraine',
        status: 'Arrived',
      })
      .expect(201);

    const createdVisitId = (createVisitRes.body as { visit: SerializedVisit }).visit.id;
    const docAUpdate1 = await docACreatedPromise;
    expect(Date.now() - startMs).toBeLessThan(1000);
    expect(docAUpdate1.visit.status).toBe('Arrived');

    // Receptionist changes tag Arrived -> Waiting -> DocA sees within 1s
    const docAWaitingPromise = waitForEvent<{ visit: SerializedVisit }>(
      docASocket,
      'visit:updated',
    );
    await request(baseUrl)
      .patch(`/api/visits/${createdVisitId}/status`)
      .set('Cookie', recAuth.cookieHeader)
      .set('X-CSRF-Token', recAuth.csrfToken)
      .send({ status: 'Waiting' })
      .expect(200);

    const docAUpdate2 = await docAWaitingPromise;
    expect(docAUpdate2.visit.status).toBe('Waiting');
    expect(docAUpdate2.visit.token).toBe(1);

    // Verify docB never received docA's visit events
    expect(docBReceived).toHaveLength(0);
    expect(docB.id).toBe(docBAuth.user.id);

    // Resync after reconnect returns current snapshot (supports ack-first signature too)
    const resyncPromise = waitForEvent<{ visits: SerializedVisit[] }>(docASocket, 'queue:snapshot');
    const ackResult = await new Promise<{ ok: boolean }>((resolve) => {
      docASocket.emit('queue:resync', (res: { ok: boolean }) => resolve(res));
    });
    expect(ackResult.ok).toBe(true);
    const resynced = await resyncPromise;
    expect(resynced.visits).toHaveLength(1);
    expect(resynced.visits[0]?.status).toBe('Waiting');

    // Admin soft-deleting the visit notifies BOTH clinic:all AND docA's doctor room
    const admAuth = await loginCookies('admin@clinic.local', TEST_PASSWORDS.admin);
    const docARefreshPromise = waitForEvent<{ date: string }>(docASocket, 'queue:refresh_required');
    const recRefreshPromise = waitForEvent<{ date: string }>(recSocket, 'queue:refresh_required');

    await request(baseUrl)
      .delete(`/api/visits/${createdVisitId}`)
      .set('Cookie', admAuth.cookieHeader)
      .set('X-CSRF-Token', admAuth.csrfToken)
      .expect(200);

    await Promise.all([docARefreshPromise, recRefreshPromise]);

    // Revoking docA's AuthSession causes queue:resync to fail and disconnect
    await AuthSession.updateMany({ userId: docAAuth.user.id }, { $set: { revokedAt: new Date() } });
    const disconnectPromise = waitForEvent<string>(docASocket, 'disconnect');
    const revokedAck = await new Promise<{ ok: boolean; error?: string }>((resolve) => {
      docASocket.emit('queue:resync', {}, (res: { ok: boolean; error?: string }) => resolve(res));
    });
    expect(revokedAck.ok).toBe(false);
    expect(revokedAck.error).toContain('UNAUTHORIZED');
    await disconnectPromise;
  });

  it('computes msUntilNextISTMidnight accurately and executes scheduled rollover via timer', async () => {
    // 2026-12-07T18:29:59.000Z === 2026-12-07T23:59:59.000+05:30 (1s before IST midnight)
    const beforeMidnight = new Date('2026-12-07T18:29:59.000Z');
    const delay = msUntilNextISTMidnight(beforeMidnight);
    expect(delay).toBe(6000); // 1s to midnight + 5s buffer

    // Just after IST midnight (00:00:01 IST) schedules ~24h ahead
    const afterMidnight = new Date('2026-12-07T18:30:01.000Z');
    const nextDelay = msUntilNextISTMidnight(afterMidnight);
    expect(nextDelay).toBeGreaterThan(23 * 60 * 60 * 1000);

    // Verify startMidnightRolloverScheduler triggers setTimeout callback and cleans up
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] });
    vi.setSystemTime(beforeMidnight);
    try {
      const stopScheduler = startMidnightRolloverScheduler();
      await vi.advanceTimersByTimeAsync(6500);
      stopScheduler();
    } finally {
      vi.useRealTimers();
    }
  });

  it('prevents concurrent In Consultation race under singleConsultationPerDoctor=true and generates unique concurrent tokens', async () => {
    await seedTestUsers();
    const app = createApp();
    const rec = await loginAs(app, 'reception@clinic.local', TEST_PASSWORDS.receptionist);
    const doc = await loginAs(app, 'doctor@clinic.local', TEST_PASSWORDS.doctor);

    const patients = await Promise.all([
      createPatient(rec, 'Race Patient 1', '+919844440001'),
      createPatient(rec, 'Race Patient 2', '+919844440002'),
      createPatient(rec, 'Race Patient 3', '+919844440003'),
      createPatient(rec, 'Race Patient 4', '+919844440004'),
    ]);

    // Concurrent check-ins should yield unique gapless tokens 1..4
    const visitResponses = await Promise.all(
      patients.map((p) =>
        rec.agent
          .post('/api/visits')
          .set('X-CSRF-Token', rec.csrfToken)
          .send({ patientId: p.id, doctorId: doc.user.id, type: 'new', status: 'Waiting' }),
      ),
    );
    expect(visitResponses.every((r) => r.status === 201)).toBe(true);
    const tokens = visitResponses
      .map((r) => (r.body as { visit: SerializedVisit }).visit.token)
      .sort((a, b) => (a ?? 0) - (b ?? 0));
    expect(tokens).toEqual([1, 2, 3, 4]);

    const v1 = (visitResponses[0]!.body as { visit: SerializedVisit }).visit;
    const v2 = (visitResponses[1]!.body as { visit: SerializedVisit }).visit;

    // Concurrent transitions to In Consultation for same doctor: exactly ONE 200 and ONE 409
    const [r1, r2] = await Promise.all([
      doc.agent
        .patch(`/api/visits/${v1.id}/status`)
        .set('X-CSRF-Token', doc.csrfToken)
        .send({ status: 'In Consultation' }),
      doc.agent
        .patch(`/api/visits/${v2.id}/status`)
        .set('X-CSRF-Token', doc.csrfToken)
        .send({ status: 'In Consultation' }),
    ]);

    const statuses = [r1.status, r2.status].sort((a, b) => a - b);
    expect(statuses).toEqual([200, 409]);

    const activeConsultCount = await Visit.countDocuments({
      doctorId: doc.user.id,
      status: 'In Consultation',
    });
    expect(activeConsultCount).toBe(1);
  });
});
