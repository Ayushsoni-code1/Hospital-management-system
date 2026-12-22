import http from 'node:http';
import { io as createSocketClient, type Socket as ClientSocket } from 'socket.io-client';
import request from 'supertest';
import { afterEach, describe, expect, it } from 'vitest';
import { createApp } from '../src/app.js';
import { Appointment } from '../src/models/Appointment.js';
import { AuditLog } from '../src/models/AuditLog.js';
import { User } from '../src/models/User.js';
import { initSocketServer } from '../src/realtime/socket.js';
import { setSocketServer } from '../src/realtime/socketBus.js';
import type { SerializedAppointment } from '../src/services/appointment.service.js';
import { hashPassword } from '../src/services/auth.service.js';
import { runMidnightRollover, type SerializedVisit } from '../src/services/visit.service.js';
import { addISTDays, getISTDateKey } from '../src/utils/time.js';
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

describe('Next Appointments / Follow-Up List (RBAC, Sync, Check-In, Buckets & Socket.IO)', () => {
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
        gender: 'female',
        ageYears: 34,
        mobile,
        allergies: ['Sulfa'],
        consentGiven: true,
      })
      .expect(201);
    return (res.body as { patient: { id: string; uhid: string; name: string } }).patient;
  }

  it('schedules, lists by Today/Overdue/Upcoming buckets, prevents duplicate booking, reschedules, cancels, and soft-deletes', async () => {
    await seedTestUsers();
    const otherDocUser = await User.create({
      name: 'Dr. Kavita Rao',
      email: 'kavita.appt@clinic.local',
      mobile: '+919800000044',
      passwordHash: await hashPassword('KavitaAppt!2026'),
      roles: ['doctor'],
      doctorProfile: {
        speciality: 'Pediatrics',
        registrationNo: 'KMC-77441',
        allowSignatureOnBills: false,
      },
      isActive: true,
    });

    const app = createApp();
    const rec = await loginAs(app, 'reception@clinic.local', TEST_PASSWORDS.receptionist);
    const doc = await loginAs(app, 'doctor@clinic.local', TEST_PASSWORDS.doctor);
    const otherDoc = await loginAs(app, otherDocUser.email, 'KavitaAppt!2026');
    const adm = await loginAs(app, 'admin@clinic.local', TEST_PASSWORDS.admin);

    const p1 = await createPatient(rec, 'Meenakshi Iyer', '+919812340001');
    const p2 = await createPatient(rec, 'Raghav Menon', '+919812340002');
    const p3 = await createPatient(rec, 'Sonia Verma', '+919812340003');

    const todayIST = getISTDateKey();
    const pastIST = addISTDays(todayIST, -3);
    const futureIST = addISTDays(todayIST, 5);

    // Invalid calendar date rejected (400)
    await rec.agent
      .post('/api/appointments')
      .set('X-CSRF-Token', rec.csrfToken)
      .send({
        patientId: p1.id,
        doctorId: doc.user.id,
        scheduledDateIST: '2026-02-30',
      })
      .expect(400);

    // Receptionist without doctorId rejected (400)
    await rec.agent
      .post('/api/appointments')
      .set('X-CSRF-Token', rec.csrfToken)
      .send({
        patientId: p1.id,
        scheduledDateIST: todayIST,
      })
      .expect(400);

    // Doctor cannot schedule for another doctor (403)
    await doc.agent
      .post('/api/appointments')
      .set('X-CSRF-Token', doc.csrfToken)
      .send({
        patientId: p1.id,
        doctorId: otherDoc.user.id,
        scheduledDateIST: todayIST,
      })
      .expect(403);

    // 1. Overdue appointment (scheduled 3 days ago, still Scheduled)
    const overdueRes = await rec.agent
      .post('/api/appointments')
      .set('X-CSRF-Token', rec.csrfToken)
      .send({
        patientId: p1.id,
        doctorId: doc.user.id,
        scheduledDateIST: pastIST,
        reason: 'Thyroid TSH lab review',
        notes: 'Fasting sample needed',
      })
      .expect(201);
    const overdueAppt = (overdueRes.body as { appointment: SerializedAppointment }).appointment;
    expect(overdueAppt.bucket).toBe('overdue');
    expect(overdueAppt.isOverdue).toBe(true);
    expect(overdueAppt.daysOverdue).toBe(3);

    // Duplicate booking for same patient + doctor + date rejected (409)
    const dupRes = await rec.agent
      .post('/api/appointments')
      .set('X-CSRF-Token', rec.csrfToken)
      .send({
        patientId: p1.id,
        doctorId: doc.user.id,
        scheduledDateIST: pastIST,
      })
      .expect(409);
    expect((dupRes.body as { error: { code: string } }).error.code).toBe(
      'APPOINTMENT_ALREADY_SCHEDULED',
    );

    // 2. Today appointment (created by doctor omitting doctorId -> defaults to doctor)
    const todayRes = await doc.agent
      .post('/api/appointments')
      .set('X-CSRF-Token', doc.csrfToken)
      .send({
        patientId: p2.id,
        scheduledDateIST: todayIST,
        reason: 'BP & ECG follow-up',
      })
      .expect(201);
    const todayAppt = (todayRes.body as { appointment: SerializedAppointment }).appointment;
    expect(todayAppt.bucket).toBe('today');
    expect(todayAppt.doctorId).toBe(doc.user.id);

    // 3. Upcoming appointment for otherDoc
    const upcomingRes = await rec.agent
      .post('/api/appointments')
      .set('X-CSRF-Token', rec.csrfToken)
      .send({
        patientId: p3.id,
        doctorId: otherDoc.user.id,
        scheduledDateIST: futureIST,
        reason: 'Vaccination booster',
      })
      .expect(201);
    expect((upcomingRes.body as { appointment: SerializedAppointment }).appointment.bucket).toBe(
      'upcoming',
    );

    // List all as receptionist -> 3 active, 1 overdue, 1 today, 1 upcoming
    const recListRes = await rec.agent.get('/api/appointments?bucket=active').expect(200);
    const recList = recListRes.body as {
      todayIST: string;
      appointments: SerializedAppointment[];
      counts: {
        overdue: number;
        today: number;
        upcoming: number;
        closed: number;
        activeTotal: number;
      };
    };
    expect(recList.counts).toEqual({
      overdue: 1,
      today: 1,
      upcoming: 1,
      closed: 0,
      activeTotal: 3,
    });
    expect(recList.appointments.map((a) => a.bucket)).toEqual(['overdue', 'today', 'upcoming']);

    // Search filter q=Thyroid narrows to p1
    const searchRes = await rec.agent.get('/api/appointments?q=Thyroid').expect(200);
    expect((searchRes.body as { appointments: SerializedAppointment[] }).appointments).toHaveLength(
      1,
    );

    // Doctor cannot view otherDoc's list (403) and default list scopes to doc's own
    await doc.agent.get(`/api/appointments?doctorId=${otherDoc.user.id}`).expect(403);
    const docListRes = await doc.agent.get('/api/appointments').expect(200);
    expect(
      (docListRes.body as { appointments: SerializedAppointment[] }).appointments.map((a) => a.id),
    ).toEqual([overdueAppt.id, todayAppt.id]);

    // Other doctor cannot modify doc's appointment (403)
    await otherDoc.agent
      .patch(`/api/appointments/${overdueAppt.id}`)
      .set('X-CSRF-Token', otherDoc.csrfToken)
      .send({ status: 'Missed' })
      .expect(403);

    // Mark overdue as Missed, then reschedule to futureIST -> reopens as Scheduled (upcoming)
    const missedRes = await rec.agent
      .patch(`/api/appointments/${overdueAppt.id}`)
      .set('X-CSRF-Token', rec.csrfToken)
      .send({ status: 'Missed' })
      .expect(200);
    expect((missedRes.body as { appointment: SerializedAppointment }).appointment.status).toBe(
      'Missed',
    );
    expect((missedRes.body as { appointment: SerializedAppointment }).appointment.bucket).toBe(
      'overdue',
    );

    const reschedRes = await rec.agent
      .patch(`/api/appointments/${overdueAppt.id}`)
      .set('X-CSRF-Token', rec.csrfToken)
      .send({ scheduledDateIST: futureIST, notes: 'Patient requested next week' })
      .expect(200);
    const rescheduled = (reschedRes.body as { appointment: SerializedAppointment }).appointment;
    expect(rescheduled.status).toBe('Scheduled');
    expect(rescheduled.bucket).toBe('upcoming');
    expect(rescheduled.scheduledDateIST).toBe(futureIST);

    // Cancel appointment
    const cancelRes = await rec.agent
      .patch(`/api/appointments/${overdueAppt.id}`)
      .set('X-CSRF-Token', rec.csrfToken)
      .send({ status: 'Cancelled', cancelledReason: 'Patient out of station' })
      .expect(200);
    expect((cancelRes.body as { appointment: SerializedAppointment }).appointment.status).toBe(
      'Cancelled',
    );
    expect((cancelRes.body as { appointment: SerializedAppointment }).appointment.bucket).toBe(
      'closed',
    );

    // Receptionist/Doctor cannot DELETE (403); Admin soft-deletes (200); hard delete blocked
    await rec.agent
      .delete(`/api/appointments/${overdueAppt.id}`)
      .set('X-CSRF-Token', rec.csrfToken)
      .expect(403);
    await adm.agent
      .delete(`/api/appointments/${overdueAppt.id}`)
      .set('X-CSRF-Token', adm.csrfToken)
      .expect(200);
    expect(await Appointment.findById(overdueAppt.id)).toBeNull();
    const softDeleted = await Appointment.findById(overdueAppt.id).setOptions({
      includeDeleted: true,
    });
    expect(softDeleted?.isDeleted).toBe(true);
    await expect(Appointment.deleteOne({ _id: overdueAppt.id })).rejects.toThrow(/Hard delete/);

    // Audit log omits PHI text (reason/notes)
    const audit = await AuditLog.findOne({
      action: 'appointment.create',
      entityId: overdueAppt.id,
    });
    expect(audit).not.toBeNull();
    expect(JSON.stringify(audit?.diff ?? {})).not.toContain('Thyroid TSH');
    expect(JSON.stringify(audit?.diff ?? {})).not.toContain('Fasting sample');
  });

  it('checks scheduled patients into today queue atomically, blocks concurrent double check-in, and syncs Visit completion/no-show', async () => {
    await seedTestUsers();
    const app = createApp();
    const rec = await loginAs(app, 'reception@clinic.local', TEST_PASSWORDS.receptionist);
    const doc = await loginAs(app, 'doctor@clinic.local', TEST_PASSWORDS.doctor);

    const p1 = await createPatient(rec, 'Arundhati Sen', '+919823450001');
    const p2 = await createPatient(rec, 'Karthik Rao', '+919823450002');
    const todayIST = getISTDateKey();

    const a1Res = await rec.agent
      .post('/api/appointments')
      .set('X-CSRF-Token', rec.csrfToken)
      .send({
        patientId: p1.id,
        doctorId: doc.user.id,
        scheduledDateIST: todayIST,
        reason: 'Follow-up wound dressing',
      })
      .expect(201);
    const a1 = (a1Res.body as { appointment: SerializedAppointment }).appointment;

    const a2Res = await rec.agent
      .post('/api/appointments')
      .set('X-CSRF-Token', rec.csrfToken)
      .send({
        patientId: p2.id,
        doctorId: doc.user.id,
        scheduledDateIST: todayIST,
        reason: 'Suture removal',
      })
      .expect(201);
    const a2 = (a2Res.body as { appointment: SerializedAppointment }).appointment;

    // Concurrent check-in on a1: exactly one 201 and one 409
    const [ci1, ci2] = await Promise.all([
      rec.agent
        .post(`/api/appointments/${a1.id}/check-in`)
        .set('X-CSRF-Token', rec.csrfToken)
        .send({ queueStatus: 'Waiting' }),
      rec.agent
        .post(`/api/appointments/${a1.id}/check-in`)
        .set('X-CSRF-Token', rec.csrfToken)
        .send({ queueStatus: 'Waiting' }),
    ]);
    const ciStatuses = [ci1.status, ci2.status].sort((a, b) => a - b);
    expect(ciStatuses).toEqual([201, 409]);

    const successBody = (ci1.status === 201 ? ci1.body : ci2.body) as {
      appointment: SerializedAppointment;
      visit: SerializedVisit;
    };
    expect(successBody.appointment.status).toBe('Checked In');
    expect(successBody.appointment.linkedVisitId).toBe(successBody.visit.id);
    expect(successBody.visit.status).toBe('Waiting');
    expect(successBody.visit.token).toBe(1);
    expect(successBody.visit.chiefComplaint).toBe('Follow-up wound dressing');

    // Cannot edit a Checked In appointment (409)
    await rec.agent
      .patch(`/api/appointments/${a1.id}`)
      .set('X-CSRF-Token', rec.csrfToken)
      .send({ scheduledDateIST: addISTDays(todayIST, 2) })
      .expect(409);

    // Doctor sends inside and completes visit -> linked appointment automatically becomes Completed
    await doc.agent
      .patch(`/api/visits/${successBody.visit.id}/status`)
      .set('X-CSRF-Token', doc.csrfToken)
      .send({ status: 'In Consultation' })
      .expect(200);
    await doc.agent
      .patch(`/api/visits/${successBody.visit.id}/status`)
      .set('X-CSRF-Token', doc.csrfToken)
      .send({ status: 'Completed' })
      .expect(200);

    const updatedA1 = await Appointment.findById(a1.id);
    expect(updatedA1?.status).toBe('Completed');

    // Check in a2 as Expected -> mark No-show -> linked appointment becomes Missed
    const ciA2Res = await rec.agent
      .post(`/api/appointments/${a2.id}/check-in`)
      .set('X-CSRF-Token', rec.csrfToken)
      .send({ queueStatus: 'Expected' })
      .expect(201);
    const a2Visit = (ciA2Res.body as { visit: SerializedVisit }).visit;
    expect(a2Visit.status).toBe('Expected');
    expect(a2Visit.token).toBeNull();

    await rec.agent
      .patch(`/api/visits/${a2Visit.id}/status`)
      .set('X-CSRF-Token', rec.csrfToken)
      .send({ status: 'No-show' })
      .expect(200);

    const updatedA2 = await Appointment.findById(a2.id);
    expect(updatedA2?.status).toBe('Missed');

    // Midnight rollover on an Expected visit also marks linked appointment Missed
    const p3 = await createPatient(rec, 'Midnight Followup', '+919823450003');
    const a3Res = await rec.agent
      .post('/api/appointments')
      .set('X-CSRF-Token', rec.csrfToken)
      .send({ patientId: p3.id, doctorId: doc.user.id, scheduledDateIST: todayIST })
      .expect(201);
    const a3Id = (a3Res.body as { appointment: SerializedAppointment }).appointment.id;
    const ciA3Res = await rec.agent
      .post(`/api/appointments/${a3Id}/check-in`)
      .set('X-CSRF-Token', rec.csrfToken)
      .send({ queueStatus: 'Expected' })
      .expect(201);
    const a3VisitId = (ciA3Res.body as { visit: SerializedVisit }).visit.id;
    await Appointment.updateOne(
      { _id: a3Id },
      { $set: { scheduledDateIST: addISTDays(todayIST, -1) } },
    );
    const { Visit } = await import('../src/models/Visit.js');
    await Visit.updateOne({ _id: a3VisitId }, { $set: { date: addISTDays(todayIST, -1) } });

    await runMidnightRollover();
    expect((await Appointment.findById(a3Id))?.status).toBe('Missed');
  });

  it('auto-syncs ClinicalNote followUpDate to Next Appointments and broadcasts appointment:updated via Socket.IO', async () => {
    await seedTestUsers();
    const otherDocUser = await User.create({
      name: 'Dr. Kavita Rao',
      email: 'kavita.rt.appt@clinic.local',
      mobile: '+919800000045',
      passwordHash: await hashPassword('KavitaRT!2026'),
      roles: ['doctor'],
      doctorProfile: {
        speciality: 'Pediatrics',
        registrationNo: 'KMC-77442',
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
      return {
        cookieHeader: mergeCookies([
          csrfCookies,
          loginRes.headers['set-cookie'] as unknown as string[],
        ]),
        csrfToken: (loginRes.body as { csrfToken: string }).csrfToken,
        user: (loginRes.body as { user: { id: string } }).user,
      };
    }

    const recAuth = await loginCookies('reception@clinic.local', TEST_PASSWORDS.receptionist);
    const docAuth = await loginCookies('doctor@clinic.local', TEST_PASSWORDS.doctor);
    const otherAuth = await loginCookies(otherDocUser.email, 'KavitaRT!2026');

    const recSocket = createSocketClient(baseUrl, {
      transports: ['websocket'],
      extraHeaders: { Cookie: recAuth.cookieHeader },
    });
    const docSocket = createSocketClient(baseUrl, {
      transports: ['websocket'],
      extraHeaders: { Cookie: docAuth.cookieHeader },
    });
    const otherSocket = createSocketClient(baseUrl, {
      transports: ['websocket'],
      extraHeaders: { Cookie: otherAuth.cookieHeader },
    });
    cleanups.push(
      () => {
        recSocket.disconnect();
      },
      () => {
        docSocket.disconnect();
      },
      () => {
        otherSocket.disconnect();
      },
    );
    await Promise.all([
      waitForEvent(recSocket, 'queue:snapshot'),
      waitForEvent(docSocket, 'queue:snapshot'),
      waitForEvent(otherSocket, 'queue:snapshot'),
    ]);

    const otherReceived: SerializedAppointment[] = [];
    otherSocket.on('appointment:updated', (p: { appointment: SerializedAppointment }) => {
      otherReceived.push(p.appointment);
    });

    // Create patient and running consultation
    const patRes = await request(baseUrl)
      .post('/api/patients')
      .set('Cookie', recAuth.cookieHeader)
      .set('X-CSRF-Token', recAuth.csrfToken)
      .send({
        name: 'Sync Patient',
        gender: 'male',
        ageYears: 40,
        mobile: '+919855551234',
        consentGiven: true,
      })
      .expect(201);
    const patientId = (patRes.body as { patient: { id: string } }).patient.id;

    const visitRes = await request(baseUrl)
      .post('/api/visits')
      .set('Cookie', recAuth.cookieHeader)
      .set('X-CSRF-Token', recAuth.csrfToken)
      .send({
        patientId,
        doctorId: docAuth.user.id,
        type: 'new',
        chiefComplaint: 'High fever',
        status: 'Waiting',
      })
      .expect(201);
    const visitId = (visitRes.body as { visit: SerializedVisit }).visit.id;

    const todayIST = getISTDateKey();
    const followUp1 = addISTDays(todayIST, 4);
    const followUp2 = addISTDays(todayIST, 8);

    // Doctor creates ClinicalNote with followUpDate -> reception socket receives appointment:updated
    const recApptPromise = waitForEvent<{ appointment: SerializedAppointment }>(
      recSocket,
      'appointment:updated',
    );
    const noteRes = await request(baseUrl)
      .post('/api/clinical-notes')
      .set('Cookie', docAuth.cookieHeader)
      .set('X-CSRF-Token', docAuth.csrfToken)
      .send({
        visitId,
        diagnosis: 'Dengue fever recovery',
        followUpDate: followUp1,
      })
      .expect(201);
    const noteId = (noteRes.body as { note: { id: string } }).note.id;

    const event1 = await recApptPromise;
    expect(event1.appointment.scheduledDateIST).toBe(followUp1);
    expect(event1.appointment.reason).toBe('Dengue fever recovery');
    expect(event1.appointment.sourceNoteId).toBe(noteId);

    // Updating ClinicalNote followUpDate updates the SAME linked Appointment
    const recApptPromise2 = waitForEvent<{ appointment: SerializedAppointment }>(
      recSocket,
      'appointment:updated',
    );
    await request(baseUrl)
      .patch(`/api/clinical-notes/${noteId}`)
      .set('Cookie', docAuth.cookieHeader)
      .set('X-CSRF-Token', docAuth.csrfToken)
      .send({ followUpDate: followUp2 })
      .expect(200);

    const event2 = await recApptPromise2;
    expect(event2.appointment.id).toBe(event1.appointment.id);
    expect(event2.appointment.scheduledDateIST).toBe(followUp2);

    // Clearing followUpDate cancels the auto-linked appointment
    await request(baseUrl)
      .patch(`/api/clinical-notes/${noteId}`)
      .set('Cookie', docAuth.cookieHeader)
      .set('X-CSRF-Token', docAuth.csrfToken)
      .send({ followUpDate: null })
      .expect(200);

    const clearedAppt = await Appointment.findById(event1.appointment.id);
    expect(clearedAppt?.status).toBe('Cancelled');
    expect(otherReceived).toHaveLength(0);
  });

  it('preserves rescheduled/cancelled appointments when ClinicalNote is edited without changing followUpDate, reverts appointment when checked-in Visit is cancelled, auto-links direct visit, and prevents >500 closed appointment starvation', async () => {
    await seedTestUsers();
    const app = createApp();
    const rec = await loginAs(app, 'reception@clinic.local', TEST_PASSWORDS.receptionist);
    const doc = await loginAs(app, 'doctor@clinic.local', TEST_PASSWORDS.doctor);

    const p1 = await createPatient(rec, 'Preservation Patient', '+919877770001');
    const p2 = await createPatient(rec, 'Direct CheckIn Patient', '+919877770002');
    const todayIST = getISTDateKey();
    const followUp1 = addISTDays(todayIST, 5);
    const followUpResched = addISTDays(todayIST, 9);

    // 1. Doctor creates visit + ClinicalNote with followUp1
    const v1Res = await rec.agent
      .post('/api/visits')
      .set('X-CSRF-Token', rec.csrfToken)
      .send({
        patientId: p1.id,
        doctorId: doc.user.id,
        type: 'new',
        chiefComplaint: 'Fever',
        status: 'Waiting',
      })
      .expect(201);
    const v1Id = (v1Res.body as { visit: SerializedVisit }).visit.id;

    const noteRes = await doc.agent
      .post('/api/clinical-notes')
      .set('X-CSRF-Token', doc.csrfToken)
      .send({
        visitId: v1Id,
        diagnosis: 'Viral pyrexia',
        followUpDate: followUp1,
      })
      .expect(201);
    const noteId = (noteRes.body as { note: { id: string } }).note.id;

    const linkedAppt = await Appointment.findOne({ sourceNoteId: noteId });
    expect(linkedAppt?.scheduledDateIST).toBe(followUp1);

    // Receptionist reschedules appointment to followUpResched
    await rec.agent
      .patch(`/api/appointments/${linkedAppt!.id}`)
      .set('X-CSRF-Token', rec.csrfToken)
      .send({ scheduledDateIST: followUpResched })
      .expect(200);

    // Doctor edits ClinicalNote sharedNotes while still passing unchanged followUp1 -> must NOT overwrite reschedule!
    await doc.agent
      .patch(`/api/clinical-notes/${noteId}`)
      .set('X-CSRF-Token', doc.csrfToken)
      .send({ sharedNotes: 'Updated advice', followUpDate: followUp1 })
      .expect(200);

    expect((await Appointment.findById(linkedAppt!.id))?.scheduledDateIST).toBe(followUpResched);

    // Receptionist cancels the appointment, then doctor updates note again with unchanged followUp1 -> must NOT resurrect!
    await rec.agent
      .patch(`/api/appointments/${linkedAppt!.id}`)
      .set('X-CSRF-Token', rec.csrfToken)
      .send({ status: 'Cancelled', cancelledReason: 'Patient postponed' })
      .expect(200);

    await doc.agent
      .patch(`/api/clinical-notes/${noteId}`)
      .set('X-CSRF-Token', doc.csrfToken)
      .send({ sharedNotes: 'Added hydration note', followUpDate: followUp1 })
      .expect(200);

    expect(await Appointment.find({ patientId: p1.id, status: 'Scheduled' })).toHaveLength(0);
    expect((await Appointment.findById(linkedAppt!.id))?.status).toBe('Cancelled');

    // 2. Direct POST /api/visits auto-links today's Scheduled appointment, and cancelling that Visit reverts appointment to Scheduled
    const a2Res = await rec.agent
      .post('/api/appointments')
      .set('X-CSRF-Token', rec.csrfToken)
      .send({
        patientId: p2.id,
        doctorId: doc.user.id,
        scheduledDateIST: todayIST,
        reason: 'Follow-up check',
      })
      .expect(201);
    const a2Id = (a2Res.body as { appointment: SerializedAppointment }).appointment.id;

    const directVisitRes = await rec.agent
      .post('/api/visits')
      .set('X-CSRF-Token', rec.csrfToken)
      .send({
        patientId: p2.id,
        doctorId: doc.user.id,
        type: 'follow-up',
        status: 'Waiting',
      })
      .expect(201);
    const directVisitId = (directVisitRes.body as { visit: SerializedVisit }).visit.id;

    const afterDirectVisit = await Appointment.findById(a2Id);
    expect(afterDirectVisit?.status).toBe('Checked In');
    expect(String(afterDirectVisit?.linkedVisitId)).toBe(directVisitId);

    // Cancelling the checked-in visit reverts appointment back to Scheduled so patient isn't missed
    await rec.agent
      .patch(`/api/visits/${directVisitId}/status`)
      .set('X-CSRF-Token', rec.csrfToken)
      .send({ status: 'Cancelled' })
      .expect(200);

    const afterCancelVisit = await Appointment.findById(a2Id);
    expect(afterCancelVisit?.status).toBe('Scheduled');
    expect(afterCancelVisit?.linkedVisitId).toBeUndefined();

    // 3. >500 closed historical appointments do NOT starve active appointments or search
    const oldDate = addISTDays(todayIST, -30);
    const bulkClosed = Array.from({ length: 505 }, (_, i) => ({
      patientId: p1.id,
      doctorId: doc.user.id,
      scheduledDateIST: oldDate,
      visitType: 'follow-up',
      reason: i === 0 ? 'RareNeedleSearchTerm' : `Historical closed #${i}`,
      notes: '',
      status: 'Completed',
    }));
    await Appointment.insertMany(bulkClosed);

    const activeListRes = await rec.agent.get('/api/appointments?bucket=active').expect(200);
    const activeBody = activeListRes.body as {
      appointments: SerializedAppointment[];
      counts: { today: number; closed: number; activeTotal: number };
    };
    expect(activeBody.appointments.some((a) => a.id === a2Id)).toBe(true);
    expect(activeBody.counts.activeTotal).toBe(1);
    expect(activeBody.counts.closed).toBe(506);

    const rareSearchRes = await rec.agent
      .get('/api/appointments?q=RareNeedleSearchTerm')
      .expect(200);
    expect(
      (rareSearchRes.body as { appointments: SerializedAppointment[] }).appointments,
    ).toHaveLength(1);
  });
});
