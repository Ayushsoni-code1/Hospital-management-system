import { expect, test } from '@playwright/test';
import { signInAs, TINY_VALID_PNG_BUFFER } from './helpers';

test('X3 Flow 3: Showcase draft, consent gate, admin approval, kiosk display, and instant consent withdrawal', async ({
  browser,
}) => {
  const doctorContext = await browser.newContext();
  const adminContext = await browser.newContext();
  const kioskContext = await browser.newContext();

  const doctorPage = await doctorContext.newPage();
  const adminPage = await adminContext.newPage();
  const kioskPage = await kioskContext.newPage();

  const caseTitle = 'E2E Psoriasis Plaque Clearance';

  try {
    // 1. Doctor creates anonymized showcase case, uploads image, and submits for approval
    await signInAs(doctorPage, 'doctor', '/doctor');
    await doctorPage.getByRole('link', { name: 'Case Showcase' }).click();
    await expect(doctorPage).toHaveURL(/\/showcase$/);

    await doctorPage.getByRole('button', { name: 'New Showcase Case' }).click();
    await doctorPage.locator('#sc-title').fill(caseTitle);
    await doctorPage.locator('#sc-tags').fill('Dermatology, Biologics');
    await doctorPage.locator('#sc-duration').fill('10 weeks');
    await doctorPage.locator('#sc-ageband').fill('35-45');
    await doctorPage.locator('#sc-gender').selectOption('male');
    await doctorPage
      .locator('#sc-problem')
      .fill('Chronic erythematous plaques over extensor elbows.');
    await doctorPage
      .locator('#sc-treatment')
      .fill('Topical calcipotriol and narrowband phototherapy.');
    await doctorPage
      .locator('#sc-outcome')
      .fill('90% plaque clearance at week 10 with no adverse events.');

    await doctorPage
      .getByLabel(/confirm all patient names, mobile numbers, addresses, and UHIDs/i)
      .check();
    await doctorPage.getByLabel(/Written patient consent obtained/i).check();
    await doctorPage.locator('#sc-consent-date').fill('2026-12-01');

    await doctorPage.getByRole('button', { name: 'Save Draft' }).click();
    await expect(doctorPage.getByText('Showcase case saved.')).toBeVisible();

    await doctorPage.locator('#sc-img-kind').selectOption('before');
    await doctorPage.locator('#sc-img-alt').fill('Anonymized elbow baseline plaque diagram');
    await doctorPage.locator('#sc-img-file').setInputFiles({
      name: 'before.png',
      mimeType: 'image/png',
      buffer: TINY_VALID_PNG_BUFFER,
    });
    await doctorPage.getByRole('button', { name: 'Upload image' }).click();
    await expect(doctorPage.getByText(/Image processed/i)).toBeVisible();

    const doctorCard = doctorPage.locator('li', { hasText: caseTitle });
    await doctorCard.getByRole('button', { name: 'Submit for Approval' }).click();
    await expect(doctorCard).toContainText('Pending approval');

    // 2. Admin approves & publishes, then creates a waiting-room kiosk link
    await signInAs(adminPage, 'admin', '/admin/settings');
    await adminPage.getByRole('link', { name: 'Case Showcase' }).click();

    const adminCard = adminPage.locator('li', { hasText: caseTitle });
    await expect(adminCard).toBeVisible();
    await adminCard.getByRole('button', { name: 'Approve & Publish' }).click();
    await expect(adminCard).toContainText('Published');

    await adminPage.getByRole('link', { name: 'Clinic Settings' }).click();
    await adminPage.getByLabel('Kiosk screen label').fill('E2E Lobby Display');
    await adminPage.getByRole('button', { name: 'Generate Kiosk Link' }).click();

    const kioskHref = await adminPage
      .locator('a', { hasText: 'Open Display' })
      .getAttribute('href');
    expect(kioskHref).toBeTruthy();

    // 3. Unauthenticated Kiosk display shows newly published case and pauses on tap
    await kioskPage.goto(kioskHref!);
    await expect(kioskPage.getByRole('heading', { name: caseTitle })).toBeVisible();
    await kioskPage.getByTestId('kiosk-slideshow-surface').click();
    await expect(kioskPage.getByTestId('kiosk-playback-status')).toContainText('Paused');

    // 4. Admin withdraws consent -> case unpublishes immediately and disappears from kiosk
    await adminPage.getByRole('link', { name: 'Case Showcase' }).click();
    const publishedCard = adminPage.locator('li', { hasText: caseTitle });
    await publishedCard.getByRole('button', { name: 'Withdraw Consent' }).click();

    const dialog = adminPage.getByRole('dialog');
    await dialog.locator('#withdraw-reason').fill('Patient requested case removal');
    await dialog.getByRole('button', { name: 'Confirm & Unpublish Now' }).click();

    await expect(publishedCard).toContainText('Unpublished');
    await expect(publishedCard).toContainText('No active consent');

    await kioskPage.reload();
    await expect(kioskPage.getByTestId('kiosk-slideshow-surface')).toBeVisible();
    await expect(kioskPage.getByRole('heading', { name: caseTitle })).toHaveCount(0);
  } finally {
    await doctorContext.close();
    await adminContext.close();
    await kioskContext.close();
  }
});
