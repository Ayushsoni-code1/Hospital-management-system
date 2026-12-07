import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { createApp } from '../src/app.js';
import { withTransaction } from '../src/config/db.js';
import { parseEnv } from '../src/config/env.js';
import { AuditLog } from '../src/models/AuditLog.js';
import { Counter, nextSequence } from '../src/models/Counter.js';
import {
  createSignedReadUrl,
  createSignedUrlToken,
  saveUploadedBuffer,
  verifySignedUrlToken,
} from '../src/services/storage.service.js';
import { redactSensitive } from '../src/utils/logger.js';
import { formatDateDDMMYYYY, getFinancialYear, getISTDateKey } from '../src/utils/time.js';
import { loginAs, seedTestUsers, TEST_PASSWORDS } from './helpers/http.js';

describe('Foundations: Settings, Audit, Counters, Transactions, Security & Storage', () => {
  it('updates clinic settings, creates users, records audit logs, and blocks audit mutations', async () => {
    await seedTestUsers();
    const app = createApp();
    const admin = await loginAs(app, 'admin@clinic.local', TEST_PASSWORDS.admin);

    const patchRes = await admin.agent
      .patch('/api/settings')
      .set('X-CSRF-Token', admin.csrfToken)
      .send({
        name: 'Shanti Multi-Speciality Clinic',
        gstin: '29ABCDE1234F1Z5',
        showcasePublic: true,
      })
      .expect(200);

    expect((patchRes.body as { settings: { name: string; gstin: string } }).settings.name).toBe(
      'Shanti Multi-Speciality Clinic',
    );

    // Public settings reflect updated name without leaking private operational flags
    const pubRes = await request(app).get('/api/settings/public').expect(200);
    expect((pubRes.body as { name: string }).name).toBe('Shanti Multi-Speciality Clinic');
    expect(pubRes.body).not.toHaveProperty('gstin');

    // Admin creates a new doctor
    await admin.agent
      .post('/api/users')
      .set('X-CSRF-Token', admin.csrfToken)
      .send({
        name: 'Dr. Kavita Rao',
        email: 'kavita@clinic.local',
        mobile: '+919876543210',
        password: 'StrongPassword!123',
        roles: ['doctor'],
        doctorProfile: {
          speciality: 'Pediatrics',
          registrationNo: 'KMC-77889',
        },
      })
      .expect(201);

    const auditRes = await admin.agent.get('/api/audit-logs?page=1&limit=25').expect(200);
    const actions = (auditRes.body as { items: Array<{ action: string }> }).items.map(
      (i) => i.action,
    );
    expect(actions).toContain('settings.update');
    expect(actions).toContain('user.create');
    expect(actions).toContain('auth.login');

    // AuditLog is strictly append-only
    await expect(AuditLog.updateMany({}, { $set: { action: 'tampered' } })).rejects.toThrow(
      /append-only/,
    );
    await expect(AuditLog.deleteMany({})).rejects.toThrow(/append-only/);
  });

  it('supports atomic Counter increments and MongoDB replica set transactions with rollback', async () => {
    const seq1 = await nextSequence('uhid:2026');
    const seq2 = await nextSequence('uhid:2026');
    expect(seq1).toBe(1);
    expect(seq2).toBe(2);

    await expect(
      withTransaction(async (session) => {
        await nextSequence('invoice:2026-27', session);
        throw new Error('Abort transaction intentionally');
      }),
    ).rejects.toThrow('Abort transaction intentionally');

    const rolledBack = await Counter.findOne({ key: 'invoice:2026-27' });
    expect(rolledBack).toBeNull();

    const committed = await withTransaction(async (session) => {
      return nextSequence('invoice:2026-27', session);
    });
    expect(committed).toBe(1);
  });

  it('blocks NoSQL injection operators, prototype keys, and disallowed CORS origins', async () => {
    await seedTestUsers();
    const app = createApp();
    const admin = await loginAs(app, 'admin@clinic.local', TEST_PASSWORDS.admin);

    // Query operator injection
    const queryAttack = await admin.agent.get('/api/users?email[$ne]=x').expect(400);
    expect((queryAttack.body as { error: { code: string } }).error.code).toBe('INVALID_INPUT_KEY');

    // Body operator injection
    const bodyAttack = await admin.agent
      .patch('/api/settings')
      .set('X-CSRF-Token', admin.csrfToken)
      .send({ $set: { name: 'Injected' } })
      .expect(400);
    expect((bodyAttack.body as { error: { code: string } }).error.code).toBe('INVALID_INPUT_KEY');

    // Disallowed CORS origin
    const corsAttack = await request(app)
      .get('/api/health')
      .set('Origin', 'https://evil.example.com')
      .expect(403);
    expect((corsAttack.body as { error: { code: string } }).error.code).toBe('CORS_REJECTED');

    // Allowed CORS origin
    await request(app).get('/api/health').set('Origin', 'http://localhost:5174').expect(200);
  });

  it('validates file magic bytes and serves local signed URLs with expiry verification', async () => {
    const app = createApp();
    // Valid PNG magic header
    const pngBuffer = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00]);
    const saved = await saveUploadedBuffer(pngBuffer, 'image/png');
    expect(saved.mime).toBe('image/png');
    expect(saved.storageKey).toMatch(/\.png$/);

    // Disguised HTML pretending to be PNG must fail
    const htmlBuffer = Buffer.from('<html><script>alert(1)</script></html>');
    await expect(saveUploadedBuffer(htmlBuffer, 'image/png')).rejects.toThrow(/Unsupported/);

    // Signed URL streams file
    const url = createSignedReadUrl(saved.storageKey, 60);
    const fileRes = await request(app).get(url).expect(200);
    expect(fileRes.headers['x-content-type-options']).toBe('nosniff');
    expect(fileRes.headers['content-type']).toContain('image/png');

    // Expired token rejected
    const expiredToken = createSignedUrlToken(saved.storageKey, -10);
    await request(app).get(`/api/files/signed/${expiredToken}`).expect(403);

    // Tampered token rejected
    expect(() => verifySignedUrlToken(`${expiredToken}tamper`)).toThrow();
  });

  it('redacts PHI and secrets in application log metadata and computes IST dates & financial year', () => {
    const redacted = redactSensitive({
      actorId: 'u1',
      password: 'secret',
      name: 'Ramesh Sharma',
      mobile: '+919876543210',
      privateNote: 'Confidential clinical note',
      status: 200,
    }) as Record<string, unknown>;

    expect(redacted.actorId).toBe('u1');
    expect(redacted.status).toBe(200);
    expect(redacted.password).toBe('[REDACTED]');
    expect(redacted.name).toBe('[REDACTED]');
    expect(redacted.mobile).toBe('[REDACTED]');
    expect(redacted.privateNote).toBe('[REDACTED]');

    // 2026-03-31 19:00 UTC is 2026-04-01 00:30 IST -> FY 2026-27
    const apr1Ist = new Date('2026-03-31T19:00:00.000Z');
    expect(getISTDateKey(apr1Ist)).toBe('2026-04-01');
    expect(formatDateDDMMYYYY(apr1Ist)).toBe('01/04/2026');
    expect(getFinancialYear(apr1Ist)).toBe('2026-27');

    // 2026-03-31 18:00 UTC is 2026-03-31 23:30 IST -> FY 2025-26
    const mar31Ist = new Date('2026-03-31T18:00:00.000Z');
    expect(getISTDateKey(mar31Ist)).toBe('2026-03-31');
    expect(getFinancialYear(mar31Ist)).toBe('2025-26');
  });

  it('validates environment configuration strictly with Zod', () => {
    expect(() =>
      parseEnv({
        NODE_ENV: 'production',
        USE_MEMORY_DB: 'true',
        JWT_ACCESS_SECRET: 'a'.repeat(32),
        JWT_REFRESH_SECRET: 'b'.repeat(32),
        CSRF_SECRET: 'c'.repeat(32),
        SIGNED_URL_SECRET: 'd'.repeat(32),
      }),
    ).toThrow(/USE_MEMORY_DB/);

    expect(() =>
      parseEnv({
        NODE_ENV: 'development',
        USE_MEMORY_DB: 'true',
        JWT_ACCESS_SECRET: 'short',
        JWT_REFRESH_SECRET: 'b'.repeat(32),
        CSRF_SECRET: 'c'.repeat(32),
        SIGNED_URL_SECRET: 'd'.repeat(32),
      }),
    ).toThrow();
  });
});
