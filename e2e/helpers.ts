import { expect, type Page } from '@playwright/test';

export const E2E_CREDENTIALS = {
  admin: {
    email: 'admin@clinic.local',
    password: process.env.E2E_ADMIN_PASSWORD ?? 'E2eAdmin!2026',
  },
  doctor: {
    email: 'doctor@clinic.local',
    password: process.env.E2E_DOCTOR_PASSWORD ?? 'E2eDoctor!2026',
  },
  receptionist: {
    email: 'reception@clinic.local',
    password: process.env.E2E_RECEPTION_PASSWORD ?? 'E2eRecep!2026',
  },
} as const;

export async function signInAs(
  page: Page,
  role: keyof typeof E2E_CREDENTIALS,
  expectedPath: string,
): Promise<void> {
  const creds = E2E_CREDENTIALS[role];
  await page.goto('/login');
  await page.getByLabel('Email address').fill(creds.email);
  await page.getByLabel('Password').fill(creds.password);
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(page).toHaveURL(new RegExp(`${expectedPath}$`));
}

// Minimal valid 1x1 teal PNG (67 bytes) for upload tests
export const TINY_VALID_PNG_BUFFER = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==',
  'base64',
);
