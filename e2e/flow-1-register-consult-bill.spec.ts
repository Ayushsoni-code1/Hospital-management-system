import { expect, test } from '@playwright/test';
import { signInAs } from './helpers';

test('X3 Flow 1: Register, check in, consult (with privateNote), bill, finalize, and verify QR without PII', async ({
  browser,
}) => {
  const receptionContext = await browser.newContext();
  const doctorContext = await browser.newContext();
  const verifyContext = await browser.newContext();

  const receptionPage = await receptionContext.newPage();
  const doctorPage = await doctorContext.newPage();

  try {
    // 1. Receptionist signs in and registers + checks in a new patient
    await signInAs(receptionPage, 'receptionist', '/reception');

    await receptionPage.locator('#reg-name').fill('Kalyani Deshpande E2E');
    await receptionPage.locator('#reg-gender').selectOption('female');
    await receptionPage.locator('#reg-age').fill('33');
    await receptionPage.locator('#reg-mobile').fill('+919890123456');
    await receptionPage.locator('#reg-complaint').fill('Acute sore throat & fever');
    await receptionPage.locator('#reg-allergies').fill('Penicillin');
    await receptionPage
      .getByLabel(/Patient consents to outpatient treatment and clinic data processing/i)
      .check();

    await receptionPage.getByRole('button', { name: 'Save & Check In' }).click();

    await expect(
      receptionPage.getByRole('heading', { name: 'Kalyani Deshpande E2E' }),
    ).toBeVisible();
    await expect(receptionPage.getByText(/ALLERGY ALERT: Penicillin/i)).toBeVisible();

    // 2. Doctor signs in concurrently and sees the patient in At the clinic
    await signInAs(doctorPage, 'doctor', '/doctor');

    const atClinicGroup = doctorPage.getByTestId('group-at-clinic');
    const patientRow = atClinicGroup.locator('li', { hasText: 'Kalyani Deshpande E2E' });
    await expect(patientRow).toBeVisible();

    // Send inside -> moves to Now seeing
    await patientRow.getByRole('button', { name: 'Send inside' }).click();
    const nowSeeingBar = doctorPage.getByTestId('now-seeing-bar');
    await expect(nowSeeingBar).toContainText('Kalyani Deshpande E2E');

    // Open slide-over on Today tab, save vitals and clinical note with privateNote
    await nowSeeingBar.getByRole('button', { name: 'Open record' }).click();
    const slideOver = doctorPage.getByTestId('patient-detail-slideover');
    await expect(slideOver).toBeVisible();

    await slideOver.locator('#vital-temp').fill('38.2');
    await slideOver.locator('#vital-pulse').fill('92');
    await slideOver.getByRole('button', { name: 'Save vitals' }).click();
    await expect(doctorPage.getByText('Vitals updated.')).toBeVisible();

    await slideOver.locator('#note-diagnosis').fill('Acute Streptococcal Pharyngitis');
    await slideOver.locator('#note-treatment').fill('Throat swab and supportive hydration');
    await slideOver.getByRole('button', { name: 'Add medicine' }).click();
    await slideOver.getByLabel('Drug / formulation 1').fill('Tab. Azithromycin 500 mg');
    await slideOver.getByLabel('Dose 1').fill('1 tab');
    await slideOver.getByLabel('Frequency 1').fill('OD');
    await slideOver.getByLabel('Duration 1').fill('5 days');
    await slideOver.locator('#note-shared').fill('Complete full 5-day antibiotic course.');
    await slideOver.locator('#note-private').fill('Doctor-only private note: watch for rash.');

    await slideOver.getByRole('button', { name: 'Save consultation note' }).click();
    await expect(doctorPage.getByText('Consultation note saved.')).toBeVisible();

    await slideOver.getByRole('button', { name: 'Close patient record' }).click();
    await expect(slideOver).toBeHidden();

    // Complete visit
    await nowSeeingBar.getByRole('button', { name: 'Complete' }).click();
    const completeDialog = doctorPage.getByRole('dialog');
    await expect(completeDialog).toBeVisible();
    await expect(completeDialog.locator('#complete-diagnosis')).toHaveValue(
      'Acute Streptococcal Pharyngitis',
    );
    await completeDialog.getByRole('button', { name: 'Mark Completed' }).click();
    await expect(nowSeeingBar).toContainText('No patient currently in consultation.');

    // 3. Reception sees Completed via real-time sync and checks summary hides privateNote
    await receptionPage.reload();
    await receptionPage.getByPlaceholder(/Name, \+91 mobile, or CL-ID/i).fill('Kalyani Deshpande');
    await receptionPage.locator('button', { hasText: 'Kalyani Deshpande E2E' }).first().click();

    await expect(receptionPage.getByText('Acute Streptococcal Pharyngitis')).toBeVisible();
    await expect(receptionPage.getByText('Doctor-only private note: watch for rash.')).toHaveCount(
      0,
    );

    // 4. Reception creates draft invoice linked to the consultation visit, records payment, finalizes bill, and verifies QR
    await receptionPage.getByRole('tab', { name: 'Payments (P)' }).click();
    await receptionPage.getByRole('button', { name: 'New Draft Invoice' }).click();
    await receptionPage.locator('#inv-visit-link').selectOption({ index: 1 });
    await receptionPage.getByLabel('Price list item 1').selectOption({ index: 1 });
    await receptionPage.getByRole('button', { name: 'Create Draft Invoice' }).click();
    await expect(receptionPage.getByText('Draft invoice created.')).toBeVisible();

    await receptionPage.getByRole('button', { name: 'Record Payment' }).click();
    await receptionPage.getByRole('button', { name: 'Confirm Payment' }).click();
    await expect(receptionPage.getByText(/Payment recorded \(REC\//)).toBeVisible();

    await receptionPage.getByRole('button', { name: 'View / Finalize Bill' }).click();
    await receptionPage.getByRole('button', { name: 'Finalize Invoice' }).click();
    await receptionPage.getByRole('button', { name: 'Confirm & Finalize' }).click();

    await expect(receptionPage.getByText(/Invoice finalized: INV\//)).toBeVisible();
    await expect(receptionPage.getByAltText('Clinic stamp')).toBeVisible();
    await expect(receptionPage.getByAltText('Doctor signature')).toBeVisible();
    await expect(receptionPage.getByAltText('Invoice verification QR code')).toBeVisible();

    const verifyHref = await receptionPage.locator('a[href^="/verify/"]').getAttribute('href');
    expect(verifyHref).toBeTruthy();

    // 5. Public verification page shows invoice number/date/amount/clinic only (zero PII)
    const verifyPage = await verifyContext.newPage();
    await verifyPage.goto(verifyHref!);
    await expect(verifyPage.getByText('Verified Authentic Clinic Document')).toBeVisible();
    await expect(verifyPage.getByText('Arogya Outpatient Clinic')).toBeVisible();
    await expect(verifyPage.locator('dd', { hasText: /^INV\// })).toBeVisible();
    await expect(verifyPage.getByText('Kalyani Deshpande E2E')).toHaveCount(0);
    await expect(verifyPage.getByText('Acute Streptococcal Pharyngitis')).toHaveCount(0);
    await verifyPage.close();
  } finally {
    await receptionContext.close();
    await doctorContext.close();
    await verifyContext.close();
  }
});
