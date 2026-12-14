import mongoose from 'mongoose';
import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { createApp } from '../src/app.js';
import { canReadShowcaseDraft } from '../src/config/roles.js';
import { ClinicSettings } from '../src/models/ClinicSettings.js';
import { User } from '../src/models/User.js';
import { hashPassword } from '../src/services/auth.service.js';
import { projectClinicalNoteForViewer } from '../src/services/clinicalNoteProjection.js';
import { getCsrfToken, loginAs, seedTestUsers, TEST_PASSWORDS } from './helpers/http.js';

describe('X1: Deny-by-Default Role & Ownership Enforcement Across All Route Groups', () => {
  it('enforces role permissions across every route group for unauthenticated, receptionist, doctor, admin, and admin+doctor', async () => {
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

    const app = createApp();
    const unauthCsrf = await getCsrfToken(request.agent(app));

    const receptionist = await loginAs(app, 'reception@clinic.local', TEST_PASSWORDS.receptionist);
    const doctor = await loginAs(app, 'doctor@clinic.local', TEST_PASSWORDS.doctor);
    const admin = await loginAs(app, 'admin@clinic.local', TEST_PASSWORDS.admin);
    const ownerDoc = await loginAs(app, adminDoctor.email, 'AdminDocPass!2026');

    const sampleId = new mongoose.Types.ObjectId().toString();

    type Method = 'get' | 'post' | 'patch' | 'delete';
    interface RouteCase {
      method: Method;
      path: string;
      body?: Record<string, unknown>;
      expected: {
        unauth: number;
        receptionist: number;
        doctor: number;
        admin: number;
        adminDoctor: number;
      };
    }

    const cases: RouteCase[] = [
      // Settings
      {
        method: 'get',
        path: '/api/settings',
        expected: { unauth: 401, receptionist: 200, doctor: 200, admin: 200, adminDoctor: 200 },
      },
      {
        method: 'patch',
        path: '/api/settings',
        body: { name: 'Updated Clinic Name' },
        expected: { unauth: 401, receptionist: 403, doctor: 403, admin: 200, adminDoctor: 200 },
      },
      {
        method: 'post',
        path: '/api/settings/logo',
        expected: { unauth: 401, receptionist: 403, doctor: 403, admin: 400, adminDoctor: 400 },
      },
      {
        method: 'post',
        path: '/api/settings/stamp',
        expected: { unauth: 401, receptionist: 403, doctor: 403, admin: 400, adminDoctor: 400 },
      },
      {
        method: 'get',
        path: '/api/settings/kiosk-tokens',
        expected: { unauth: 401, receptionist: 403, doctor: 403, admin: 200, adminDoctor: 200 },
      },
      {
        method: 'post',
        path: '/api/settings/kiosk-tokens',
        expected: { unauth: 401, receptionist: 403, doctor: 403, admin: 400, adminDoctor: 400 },
      },
      {
        method: 'post',
        path: `/api/settings/kiosk-tokens/${sampleId}/revoke`,
        expected: { unauth: 401, receptionist: 403, doctor: 403, admin: 404, adminDoctor: 404 },
      },
      // Users
      {
        method: 'get',
        path: '/api/users/doctors',
        expected: { unauth: 401, receptionist: 200, doctor: 200, admin: 200, adminDoctor: 200 },
      },
      {
        method: 'get',
        path: '/api/users',
        expected: { unauth: 401, receptionist: 403, doctor: 403, admin: 200, adminDoctor: 200 },
      },
      {
        method: 'patch',
        path: '/api/users/me/signature',
        body: { allowSignatureOnBills: true },
        expected: { unauth: 401, receptionist: 403, doctor: 200, admin: 403, adminDoctor: 200 },
      },
      {
        method: 'post',
        path: '/api/users/me/signature',
        expected: { unauth: 401, receptionist: 403, doctor: 400, admin: 403, adminDoctor: 400 },
      },
      {
        method: 'delete',
        path: `/api/users/${sampleId}`,
        expected: { unauth: 401, receptionist: 403, doctor: 403, admin: 404, adminDoctor: 404 },
      },
      // Audit logs
      {
        method: 'get',
        path: '/api/audit-logs',
        expected: { unauth: 401, receptionist: 403, doctor: 403, admin: 200, adminDoctor: 200 },
      },
      // Patients (Phase 3 active)
      {
        method: 'get',
        path: '/api/patients',
        expected: { unauth: 401, receptionist: 200, doctor: 200, admin: 200, adminDoctor: 200 },
      },
      {
        method: 'post',
        path: '/api/patients/check-duplicates',
        body: { mobile: '+919899990000', name: 'Test Check' },
        expected: { unauth: 401, receptionist: 200, doctor: 200, admin: 200, adminDoctor: 200 },
      },
      {
        method: 'post',
        path: '/api/patients',
        body: { name: 'Invalid Body' },
        expected: { unauth: 401, receptionist: 400, doctor: 400, admin: 400, adminDoctor: 400 },
      },
      {
        method: 'get',
        path: `/api/patients/${sampleId}`,
        expected: { unauth: 401, receptionist: 404, doctor: 404, admin: 404, adminDoctor: 404 },
      },
      {
        method: 'patch',
        path: `/api/patients/${sampleId}`,
        body: { referredBy: 'Dr. Test' },
        expected: { unauth: 401, receptionist: 404, doctor: 404, admin: 404, adminDoctor: 404 },
      },
      {
        method: 'patch',
        path: `/api/patients/${sampleId}/other-treatments`,
        body: { action: 'remove_medication', itemId: sampleId },
        expected: { unauth: 401, receptionist: 404, doctor: 404, admin: 404, adminDoctor: 404 },
      },
      {
        method: 'post',
        path: `/api/patients/${sampleId}/photo`,
        expected: { unauth: 401, receptionist: 400, doctor: 400, admin: 400, adminDoctor: 400 },
      },
      {
        method: 'delete',
        path: `/api/patients/${sampleId}`,
        expected: { unauth: 401, receptionist: 403, doctor: 403, admin: 404, adminDoctor: 404 },
      },
      // Visits (Phase 4 active)
      {
        method: 'get',
        path: '/api/visits',
        expected: { unauth: 401, receptionist: 200, doctor: 200, admin: 200, adminDoctor: 200 },
      },
      {
        method: 'post',
        path: '/api/visits',
        expected: { unauth: 401, receptionist: 400, doctor: 400, admin: 400, adminDoctor: 400 },
      },
      {
        method: 'patch',
        path: `/api/visits/${sampleId}/status`,
        body: { status: 'Arrived' },
        expected: { unauth: 401, receptionist: 404, doctor: 404, admin: 404, adminDoctor: 404 },
      },
      {
        method: 'patch',
        path: `/api/visits/${sampleId}/vitals`,
        body: { tempC: 37.0 },
        expected: { unauth: 401, receptionist: 404, doctor: 404, admin: 404, adminDoctor: 404 },
      },
      {
        method: 'delete',
        path: `/api/visits/${sampleId}`,
        expected: { unauth: 401, receptionist: 403, doctor: 403, admin: 404, adminDoctor: 404 },
      },
      // Next Appointments / Follow-ups
      {
        method: 'get',
        path: '/api/appointments',
        expected: { unauth: 401, receptionist: 200, doctor: 200, admin: 200, adminDoctor: 200 },
      },
      {
        method: 'post',
        path: '/api/appointments',
        expected: { unauth: 401, receptionist: 400, doctor: 400, admin: 400, adminDoctor: 400 },
      },
      {
        method: 'patch',
        path: `/api/appointments/${sampleId}`,
        body: { scheduledDateIST: '2026-12-25' },
        expected: { unauth: 401, receptionist: 404, doctor: 404, admin: 404, adminDoctor: 404 },
      },
      {
        method: 'post',
        path: `/api/appointments/${sampleId}/check-in`,
        body: { queueStatus: 'Waiting' },
        expected: { unauth: 401, receptionist: 404, doctor: 404, admin: 404, adminDoctor: 404 },
      },
      {
        method: 'delete',
        path: `/api/appointments/${sampleId}`,
        expected: { unauth: 401, receptionist: 403, doctor: 403, admin: 404, adminDoctor: 404 },
      },
      // Clinical notes (Phase 5 active; X1: receptionist NEVER reads/writes; non-doctor admin cannot write)
      {
        method: 'get',
        path: `/api/clinical-notes/visit/${sampleId}`,
        expected: { unauth: 401, receptionist: 403, doctor: 404, admin: 404, adminDoctor: 404 },
      },
      {
        method: 'get',
        path: `/api/clinical-notes/patient/${sampleId}`,
        expected: { unauth: 401, receptionist: 403, doctor: 404, admin: 404, adminDoctor: 404 },
      },
      {
        method: 'post',
        path: '/api/clinical-notes',
        expected: { unauth: 401, receptionist: 403, doctor: 400, admin: 403, adminDoctor: 400 },
      },
      {
        method: 'patch',
        path: `/api/clinical-notes/${sampleId}`,
        body: { diagnosis: 'Fever' },
        expected: { unauth: 401, receptionist: 403, doctor: 404, admin: 403, adminDoctor: 404 },
      },
      // Attachments (Phase 3 active) & Treatment Plans (Phase 5 active)
      {
        method: 'get',
        path: `/api/attachments/patient/${sampleId}`,
        expected: { unauth: 401, receptionist: 404, doctor: 404, admin: 404, adminDoctor: 404 },
      },
      {
        method: 'post',
        path: '/api/attachments',
        expected: { unauth: 401, receptionist: 400, doctor: 400, admin: 400, adminDoctor: 400 },
      },
      {
        method: 'delete',
        path: `/api/attachments/${sampleId}`,
        expected: { unauth: 401, receptionist: 403, doctor: 403, admin: 404, adminDoctor: 404 },
      },
      {
        method: 'get',
        path: `/api/treatment-plans/patient/${sampleId}`,
        expected: { unauth: 401, receptionist: 404, doctor: 404, admin: 404, adminDoctor: 404 },
      },
      {
        method: 'post',
        path: '/api/treatment-plans',
        expected: { unauth: 401, receptionist: 403, doctor: 400, admin: 400, adminDoctor: 400 },
      },
      {
        method: 'patch',
        path: `/api/treatment-plans/${sampleId}`,
        body: { status: 'completed' },
        expected: { unauth: 401, receptionist: 403, doctor: 404, admin: 404, adminDoctor: 404 },
      },
      // Services (price list — Phase 6 active)
      {
        method: 'get',
        path: '/api/services',
        expected: { unauth: 401, receptionist: 200, doctor: 200, admin: 200, adminDoctor: 200 },
      },
      {
        method: 'post',
        path: '/api/services',
        expected: { unauth: 401, receptionist: 403, doctor: 403, admin: 400, adminDoctor: 400 },
      },
      {
        method: 'patch',
        path: `/api/services/${sampleId}`,
        body: { isActive: false },
        expected: { unauth: 401, receptionist: 403, doctor: 403, admin: 404, adminDoctor: 404 },
      },
      {
        method: 'delete',
        path: `/api/services/${sampleId}`,
        expected: { unauth: 401, receptionist: 403, doctor: 403, admin: 404, adminDoctor: 404 },
      },
      // Invoices, Payments, Installments (Phase 6 active; X1: doctor read-only; cannot edit payments/bills)
      {
        method: 'get',
        path: '/api/invoices',
        expected: { unauth: 401, receptionist: 200, doctor: 200, admin: 200, adminDoctor: 200 },
      },
      {
        method: 'post',
        path: '/api/invoices',
        expected: { unauth: 401, receptionist: 400, doctor: 403, admin: 400, adminDoctor: 400 },
      },
      {
        method: 'patch',
        path: `/api/invoices/${sampleId}`,
        body: { notes: 'Updated note' },
        expected: { unauth: 401, receptionist: 404, doctor: 403, admin: 404, adminDoctor: 404 },
      },
      {
        method: 'get',
        path: `/api/invoices/${sampleId}/pdf`,
        expected: { unauth: 401, receptionist: 404, doctor: 404, admin: 404, adminDoctor: 404 },
      },
      {
        method: 'post',
        path: `/api/invoices/${sampleId}/finalize`,
        expected: { unauth: 401, receptionist: 404, doctor: 403, admin: 404, adminDoctor: 404 },
      },
      {
        method: 'post',
        path: `/api/invoices/${sampleId}/credit-note`,
        body: { reason: 'Correction required' },
        expected: { unauth: 401, receptionist: 404, doctor: 403, admin: 404, adminDoctor: 404 },
      },
      {
        method: 'delete',
        path: `/api/invoices/${sampleId}`,
        expected: { unauth: 401, receptionist: 403, doctor: 403, admin: 404, adminDoctor: 404 },
      },
      {
        method: 'get',
        path: '/api/payments',
        expected: { unauth: 401, receptionist: 200, doctor: 200, admin: 200, adminDoctor: 200 },
      },
      {
        method: 'get',
        path: '/api/payments/summary',
        expected: { unauth: 401, receptionist: 200, doctor: 200, admin: 200, adminDoctor: 200 },
      },
      {
        method: 'get',
        path: '/api/payments/overdue',
        expected: { unauth: 401, receptionist: 200, doctor: 200, admin: 200, adminDoctor: 200 },
      },
      {
        method: 'get',
        path: `/api/payments/${sampleId}/receipt`,
        expected: { unauth: 401, receptionist: 404, doctor: 404, admin: 404, adminDoctor: 404 },
      },
      {
        method: 'post',
        path: '/api/payments',
        expected: { unauth: 401, receptionist: 400, doctor: 403, admin: 400, adminDoctor: 400 },
      },
      {
        method: 'post',
        path: `/api/payments/${sampleId}/request-reversal`,
        body: { reason: 'Wrong amount entered' },
        expected: { unauth: 401, receptionist: 404, doctor: 403, admin: 404, adminDoctor: 404 },
      },
      {
        method: 'post',
        path: `/api/payments/${sampleId}/reverse`,
        body: { reason: 'Approved mistake reversal' },
        expected: { unauth: 401, receptionist: 403, doctor: 403, admin: 404, adminDoctor: 404 },
      },
      {
        method: 'post',
        path: `/api/payments/${sampleId}/reject-reversal`,
        body: { reason: 'Payment verified' },
        expected: { unauth: 401, receptionist: 403, doctor: 403, admin: 404, adminDoctor: 404 },
      },
      {
        method: 'delete',
        path: `/api/payments/${sampleId}`,
        expected: { unauth: 401, receptionist: 403, doctor: 403, admin: 404, adminDoctor: 404 },
      },
      {
        method: 'get',
        path: '/api/installments',
        expected: { unauth: 401, receptionist: 200, doctor: 200, admin: 200, adminDoctor: 200 },
      },
      {
        method: 'post',
        path: '/api/installments',
        expected: { unauth: 401, receptionist: 400, doctor: 403, admin: 400, adminDoctor: 400 },
      },
      // Showcase (Phase 8 active; X1: receptionist NEVER reads showcase drafts; only admin approves/withdraws/deletes)
      {
        method: 'get',
        path: '/api/showcase/drafts',
        expected: { unauth: 401, receptionist: 403, doctor: 200, admin: 200, adminDoctor: 200 },
      },
      {
        method: 'get',
        path: '/api/showcase',
        expected: { unauth: 401, receptionist: 403, doctor: 200, admin: 200, adminDoctor: 200 },
      },
      {
        method: 'get',
        path: `/api/showcase/${sampleId}`,
        expected: { unauth: 401, receptionist: 403, doctor: 404, admin: 404, adminDoctor: 404 },
      },
      {
        method: 'post',
        path: '/api/showcase',
        expected: { unauth: 401, receptionist: 403, doctor: 400, admin: 400, adminDoctor: 400 },
      },
      {
        method: 'patch',
        path: `/api/showcase/${sampleId}`,
        body: { title: 'Updated Case Title' },
        expected: { unauth: 401, receptionist: 403, doctor: 404, admin: 404, adminDoctor: 404 },
      },
      {
        method: 'post',
        path: `/api/showcase/${sampleId}/images`,
        expected: { unauth: 401, receptionist: 403, doctor: 400, admin: 400, adminDoctor: 400 },
      },
      {
        method: 'post',
        path: `/api/showcase/${sampleId}/consent-file`,
        expected: { unauth: 401, receptionist: 403, doctor: 400, admin: 400, adminDoctor: 400 },
      },
      {
        method: 'post',
        path: `/api/showcase/${sampleId}/submit`,
        expected: { unauth: 401, receptionist: 403, doctor: 404, admin: 404, adminDoctor: 404 },
      },
      {
        method: 'post',
        path: `/api/showcase/${sampleId}/approve`,
        expected: { unauth: 401, receptionist: 403, doctor: 403, admin: 404, adminDoctor: 404 },
      },
      {
        method: 'post',
        path: `/api/showcase/${sampleId}/unpublish`,
        expected: { unauth: 401, receptionist: 403, doctor: 404, admin: 404, adminDoctor: 404 },
      },
      {
        method: 'post',
        path: `/api/showcase/${sampleId}/withdraw-consent`,
        expected: { unauth: 401, receptionist: 403, doctor: 403, admin: 404, adminDoctor: 404 },
      },
      {
        method: 'delete',
        path: `/api/showcase/${sampleId}`,
        expected: { unauth: 401, receptionist: 403, doctor: 403, admin: 404, adminDoctor: 404 },
      },
      // Reports (Phase 8 active; admin only)
      {
        method: 'get',
        path: '/api/reports/daily-collection',
        expected: { unauth: 401, receptionist: 403, doctor: 403, admin: 200, adminDoctor: 200 },
      },
      {
        method: 'get',
        path: '/api/reports/dues',
        expected: { unauth: 401, receptionist: 403, doctor: 403, admin: 200, adminDoctor: 200 },
      },
      {
        method: 'get',
        path: '/api/reports/patient-counts',
        expected: { unauth: 401, receptionist: 403, doctor: 403, admin: 200, adminDoctor: 200 },
      },
    ];

    const sendAs = async (
      session: { agent: ReturnType<typeof request.agent>; csrfToken: string } | null,
      tc: RouteCase,
    ) => {
      const req = session ? session.agent[tc.method](tc.path) : request(app)[tc.method](tc.path);
      if (tc.method !== 'get') {
        const csrf = session ? session.csrfToken : unauthCsrf;
        if (!session) {
          req.set('Cookie', `clinic_csrf_token=${csrf}`);
        }
        req.set('X-CSRF-Token', csrf);
      }
      if (tc.body) {
        req.send(tc.body);
      }
      return req;
    };

    for (const tc of cases) {
      const unauthRes = await sendAs(null, tc);
      expect(unauthRes.status, `unauth ${tc.method.toUpperCase()} ${tc.path}`).toBe(
        tc.expected.unauth,
      );

      const recRes = await sendAs(receptionist, tc);
      expect(recRes.status, `receptionist ${tc.method.toUpperCase()} ${tc.path}`).toBe(
        tc.expected.receptionist,
      );

      const docRes = await sendAs(doctor, tc);
      expect(docRes.status, `doctor ${tc.method.toUpperCase()} ${tc.path}`).toBe(
        tc.expected.doctor,
      );

      const admRes = await sendAs(admin, tc);
      expect(admRes.status, `admin ${tc.method.toUpperCase()} ${tc.path}`).toBe(tc.expected.admin);

      const admDocRes = await sendAs(ownerDoc, tc);
      expect(admDocRes.status, `admin+doctor ${tc.method.toUpperCase()} ${tc.path}`).toBe(
        tc.expected.adminDoctor,
      );
    }

    // Public showcase is off by default (404), kiosk requires token (401)
    await request(app).get('/api/showcase/public').expect(404);
    await request(app).get('/api/showcase/kiosk').expect(401);
  });

  it('strictly hides ClinicalNote.privateNote from non-doctor Admins, Receptionists, and other Doctors', () => {
    const note = {
      id: 'note-1',
      visitId: 'visit-1',
      patientId: 'pat-1',
      doctorId: 'doc-a',
      diagnosis: 'Allergic rhinitis',
      treatmentDone: 'Nebulization',
      sharedNotes: 'Avoid dust exposure',
      privateNote: 'Patient seemed anxious about steroids',
    };

    // Receptionist gets null (never sees clinical notes)
    expect(projectClinicalNoteForViewer(note, { id: 'rec-1', roles: ['receptionist'] })).toBeNull();

    // Non-doctor Admin sees shared fields ONLY — privateNote strictly omitted
    const adminView = projectClinicalNoteForViewer(note, { id: 'adm-1', roles: ['admin'] });
    expect(adminView).not.toBeNull();
    expect(adminView?.diagnosis).toBe('Allergic rhinitis');
    expect(adminView).not.toHaveProperty('privateNote');

    // Another doctor cannot read doc-a's privateNote
    const otherDocView = projectClinicalNoteForViewer(note, { id: 'doc-b', roles: ['doctor'] });
    expect(otherDocView).not.toHaveProperty('privateNote');

    // Authoring doctor reads privateNote
    const authorView = projectClinicalNoteForViewer(note, { id: 'doc-a', roles: ['doctor'] });
    expect(authorView).toHaveProperty('privateNote', 'Patient seemed anxious about steroids');

    // Multi-role admin+doctor has the 'doctor' role and sees privateNote
    const adminDoctorView = projectClinicalNoteForViewer(note, {
      id: 'adm-doc-1',
      roles: ['admin', 'doctor'],
    });
    expect(adminDoctorView).toHaveProperty('privateNote', 'Patient seemed anxious about steroids');
  });

  it('enforces showcase draft ownership per doctor and admin approval', () => {
    expect(canReadShowcaseDraft({ id: 'rec-1', roles: ['receptionist'] }, 'doc-a')).toBe(false);
    expect(canReadShowcaseDraft({ id: 'doc-b', roles: ['doctor'] }, 'doc-a')).toBe(false);
    expect(canReadShowcaseDraft({ id: 'doc-a', roles: ['doctor'] }, 'doc-a')).toBe(true);
    expect(canReadShowcaseDraft({ id: 'adm-1', roles: ['admin'] }, 'doc-a')).toBe(true);
  });

  it('blocks hard deletes on models and performs soft delete via admin DELETE /api/users/:id', async () => {
    await seedTestUsers();
    const app = createApp();
    const adminSession = await loginAs(app, 'admin@clinic.local', TEST_PASSWORDS.admin);
    const doctorUser = await User.findOne({ email: 'doctor@clinic.local' });

    // Direct hard delete on Mongoose model is blocked
    await expect(User.deleteOne({ _id: doctorUser!._id })).rejects.toThrow(/Hard delete/);
    await expect(ClinicSettings.deleteMany({})).rejects.toThrow(/Hard delete/);

    // Admin DELETE /api/users/:id soft-deletes instead of removing
    await adminSession.agent
      .delete(`/api/users/${doctorUser!.id}`)
      .set('X-CSRF-Token', adminSession.csrfToken)
      .expect(200);

    expect(await User.findById(doctorUser!.id)).toBeNull();
    const softDeleted = await User.findById(doctorUser!.id).setOptions({ includeDeleted: true });
    expect(softDeleted).not.toBeNull();
    expect(softDeleted?.isDeleted).toBe(true);
    expect(softDeleted?.isActive).toBe(false);
    expect(String(softDeleted?.deletedBy)).toBe(adminSession.user.id);
  });
});
