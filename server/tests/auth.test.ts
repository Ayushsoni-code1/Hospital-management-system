import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { createApp } from '../src/app.js';
import { AuditLog } from '../src/models/AuditLog.js';
import { AuthSession } from '../src/models/AuthSession.js';
import { User } from '../src/models/User.js';
import { hashPassword } from '../src/services/auth.service.js';
import { getCsrfToken, loginAs, seedTestUsers, TEST_PASSWORDS } from './helpers/http.js';

describe('Authentication, Sessions, CSRF, Rate Limits, and Lockout', () => {
  it('allows admin, doctor, receptionist, and multi-role admin+doctor to log in and fetch /me without passwordHash', async () => {
    await seedTestUsers();
    await User.create({
      name: 'Dr. Vikram Rao',
      email: 'owner.doctor@clinic.local',
      mobile: '+919800000099',
      passwordHash: await hashPassword('OwnerDoc!2026'),
      roles: ['admin', 'doctor'],
      doctorProfile: {
        speciality: 'Orthopedics',
        registrationNo: 'KMC-99100',
        allowSignatureOnBills: true,
      },
      isActive: true,
    });

    const app = createApp();
    const accounts = [
      { email: 'admin@clinic.local', password: TEST_PASSWORDS.admin, role: 'admin' },
      { email: 'doctor@clinic.local', password: TEST_PASSWORDS.doctor, role: 'doctor' },
      {
        email: 'reception@clinic.local',
        password: TEST_PASSWORDS.receptionist,
        role: 'receptionist',
      },
      { email: 'owner.doctor@clinic.local', password: 'OwnerDoc!2026', role: 'admin' },
    ];

    for (const acc of accounts) {
      const { agent, user } = await loginAs(app, acc.email, acc.password);
      expect(user.email).toBe(acc.email);
      expect(user.roles).toContain(acc.role);
      expect(user).not.toHaveProperty('passwordHash');

      const meRes = await agent.get('/api/auth/me').expect(200);
      const meUser = (meRes.body as { user: Record<string, unknown> }).user;
      expect(meUser.email).toBe(acc.email);
      expect(meUser).not.toHaveProperty('passwordHash');
    }
  });

  it('sets HttpOnly and SameSite=Strict auth cookies on login', async () => {
    await seedTestUsers();
    const app = createApp();
    const agent = request.agent(app);
    const csrf = await getCsrfToken(agent);

    const res = await agent
      .post('/api/auth/login')
      .set('X-CSRF-Token', csrf)
      .send({ email: 'doctor@clinic.local', password: TEST_PASSWORDS.doctor })
      .expect(200);

    const setCookies = res.headers['set-cookie'] as unknown as string[];
    expect(Array.isArray(setCookies)).toBe(true);
    const accessHeader = setCookies.find((c) => c.startsWith('clinic_access_token='));
    const refreshHeader = setCookies.find((c) => c.startsWith('clinic_refresh_token='));
    expect(accessHeader).toContain('HttpOnly');
    expect(accessHeader).toContain('SameSite=Strict');
    expect(refreshHeader).toContain('HttpOnly');
    expect(refreshHeader).toContain('SameSite=Strict');
  });

  it('enforces CSRF tokens on all state-changing requests', async () => {
    await seedTestUsers();
    const app = createApp();

    // Missing CSRF on login
    await request(app)
      .post('/api/auth/login')
      .send({ email: 'admin@clinic.local', password: TEST_PASSWORDS.admin })
      .expect(403);

    // Mismatched CSRF on authenticated PATCH
    const { agent } = await loginAs(app, 'admin@clinic.local', TEST_PASSWORDS.admin);
    const patchRes = await agent
      .patch('/api/settings')
      .set('X-CSRF-Token', 'forged-invalid-token')
      .send({ name: 'Hacked Clinic' })
      .expect(403);

    expect((patchRes.body as { error: { code: string } }).error.code).toBe('CSRF_INVALID');
  });

  it('rotates refresh tokens and revokes the session on refresh token reuse', async () => {
    await seedTestUsers();
    const app = createApp();
    const agent = request.agent(app);
    const csrf1 = await getCsrfToken(agent);

    const loginRes = await agent
      .post('/api/auth/login')
      .set('X-CSRF-Token', csrf1)
      .send({ email: 'reception@clinic.local', password: TEST_PASSWORDS.receptionist })
      .expect(200);

    const cookiesBeforeRefresh = loginRes.headers['set-cookie'] as unknown as string[];
    const oldRefreshCookie = cookiesBeforeRefresh.find((c) =>
      c.startsWith('clinic_refresh_token='),
    )!;
    const oldRefreshPair = oldRefreshCookie.split(';')[0]!;
    const csrf2 = (loginRes.body as { csrfToken: string }).csrfToken;

    // First refresh succeeds and rotates token
    const refreshRes = await agent.post('/api/auth/refresh').set('X-CSRF-Token', csrf2).expect(200);
    const csrf3 = (refreshRes.body as { csrfToken: string }).csrfToken;

    // Replaying old refresh token triggers reuse detection and revokes the session
    await request(app)
      .post('/api/auth/refresh')
      .set('Cookie', [oldRefreshPair, `clinic_csrf_token=${csrf3}`])
      .set('X-CSRF-Token', csrf3)
      .expect(401);

    // Existing agent session is now revoked too
    await agent.get('/api/auth/me').expect(401);
  });

  it('logs out idle sessions after 30 minutes of inactivity', async () => {
    await seedTestUsers();
    const app = createApp();
    const { agent, csrfToken, user } = await loginAs(
      app,
      'doctor@clinic.local',
      TEST_PASSWORDS.doctor,
    );

    const thirtyOneMinsAgo = new Date(Date.now() - 31 * 60 * 1000);
    await AuthSession.updateMany(
      { userId: user.id },
      { $set: { lastActivityAt: thirtyOneMinsAgo } },
    );

    const res = await agent.get('/api/auth/me').expect(401);
    expect((res.body as { error: { code: string } }).error.code).toBe('SESSION_IDLE_EXPIRED');

    const auditEntry = await AuditLog.findOne({ action: 'auth.session_idle_expired' });
    expect(auditEntry).not.toBeNull();

    // Refresh should also be rejected for the revoked idle session
    await agent.post('/api/auth/refresh').set('X-CSRF-Token', csrfToken).expect(401);
  });

  it('rate-limits login to 5 attempts per 15 minutes per account and IP', async () => {
    await seedTestUsers();
    const app = createApp();
    const agent = request.agent(app);
    const csrf = await getCsrfToken(agent);

    for (let i = 0; i < 5; i += 1) {
      await agent
        .post('/api/auth/login')
        .set('X-CSRF-Token', csrf)
        .send({ email: 'doctor@clinic.local', password: 'WrongPassword!' })
        .expect(401);
    }

    const sixth = await agent
      .post('/api/auth/login')
      .set('X-CSRF-Token', csrf)
      .send({ email: 'doctor@clinic.local', password: TEST_PASSWORDS.doctor })
      .expect(429);

    expect((sixth.body as { error: { code: string } }).error.code).toBe('LOGIN_RATE_LIMITED');
  });

  it('locks the account after 10 failed attempts and allows admin unlock', async () => {
    await seedTestUsers();

    // Simulate 5 failed attempts in window/instance 1, then 5 in instance 2
    const app1 = createApp();
    const agent1 = request.agent(app1);
    const csrf1 = await getCsrfToken(agent1);
    for (let i = 0; i < 5; i += 1) {
      await agent1
        .post('/api/auth/login')
        .set('X-CSRF-Token', csrf1)
        .send({ email: 'reception@clinic.local', password: 'BadPassword!' })
        .expect(401);
    }

    const app2 = createApp();
    const agent2 = request.agent(app2);
    const csrf2 = await getCsrfToken(agent2);
    for (let i = 0; i < 4; i += 1) {
      await agent2
        .post('/api/auth/login')
        .set('X-CSRF-Token', csrf2)
        .send({ email: 'reception@clinic.local', password: 'BadPassword!' })
        .expect(401);
    }

    // 10th failed attempt locks account
    const tenth = await agent2
      .post('/api/auth/login')
      .set('X-CSRF-Token', csrf2)
      .send({ email: 'reception@clinic.local', password: 'BadPassword!' })
      .expect(423);
    expect((tenth.body as { error: { code: string } }).error.code).toBe('ACCOUNT_LOCKED');

    // Even valid password fails while locked
    const app3 = createApp();
    const agent3 = request.agent(app3);
    const csrf3 = await getCsrfToken(agent3);
    await agent3
      .post('/api/auth/login')
      .set('X-CSRF-Token', csrf3)
      .send({ email: 'reception@clinic.local', password: TEST_PASSWORDS.receptionist })
      .expect(423);

    // Admin unlocks account
    const adminSession = await loginAs(app3, 'admin@clinic.local', TEST_PASSWORDS.admin);
    const receptionUser = await User.findOne({ email: 'reception@clinic.local' });
    await adminSession.agent
      .patch(`/api/users/${receptionUser!.id}`)
      .set('X-CSRF-Token', adminSession.csrfToken)
      .send({ unlock: true })
      .expect(200);

    // Receptionist can now log in again
    await loginAs(app3, 'reception@clinic.local', TEST_PASSWORDS.receptionist);
  });

  it('revokes sessions on logout and blocks deactivated accounts immediately', async () => {
    await seedTestUsers();
    const app = createApp();
    const docSession = await loginAs(app, 'doctor@clinic.local', TEST_PASSWORDS.doctor);
    const adminSession = await loginAs(app, 'admin@clinic.local', TEST_PASSWORDS.admin);

    await adminSession.agent
      .patch(`/api/users/${docSession.user.id}`)
      .set('X-CSRF-Token', adminSession.csrfToken)
      .send({ isActive: false })
      .expect(200);

    await docSession.agent.get('/api/auth/me').expect(401);

    const csrf = await getCsrfToken(request.agent(app));
    await request(app)
      .post('/api/auth/login')
      .set('Cookie', `clinic_csrf_token=${csrf}`)
      .set('X-CSRF-Token', csrf)
      .send({ email: 'doctor@clinic.local', password: TEST_PASSWORDS.doctor })
      .expect(403);

    await adminSession.agent
      .post('/api/auth/logout')
      .set('X-CSRF-Token', adminSession.csrfToken)
      .expect(200);
    await adminSession.agent.get('/api/auth/me').expect(401);
  });
});
