import type { Express } from 'express';
import request from 'supertest';
import { seedFoundations } from '../../src/services/seed.service.js';

export const TEST_PASSWORDS = {
  admin: 'AdminPass!2026',
  doctor: 'DoctorPass!2026',
  receptionist: 'ReceptionPass!2026',
};

export async function seedTestUsers() {
  return seedFoundations({
    fixedPasswords: TEST_PASSWORDS,
  });
}

export async function getCsrfToken(agent: ReturnType<typeof request.agent>): Promise<string> {
  const res = await agent.get('/api/auth/csrf').expect(200);
  return (res.body as { csrfToken: string }).csrfToken;
}

export async function loginAs(app: Express, email: string, password: string) {
  const agent = request.agent(app);
  const initialCsrf = await getCsrfToken(agent);

  const res = await agent
    .post('/api/auth/login')
    .set('X-CSRF-Token', initialCsrf)
    .send({ email, password })
    .expect(200);

  const body = res.body as {
    user: {
      id: string;
      name: string;
      email: string;
      roles: string[];
    };
    csrfToken: string;
  };

  return {
    agent,
    csrfToken: body.csrfToken,
    user: body.user,
  };
}
