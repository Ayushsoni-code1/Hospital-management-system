import { expect, test } from '@playwright/test';
import { signInAs } from './helpers';

test('X3 Flow 5: Admin reviews medicine stock, Doctor prescribes medication, Receptionist dispenses at Medicine Counter & generates bill + receipt', async ({
  browser,
}) => {
  const adminContext = await browser.newContext();
  const doctorContext = await browser.newContext();
  const receptionContext = await browser.newContext();

  const adminPage = await adminContext.newPage();
  const doctorPage = await doctorContext.newPage();
  const receptionPage = await receptionContext.newPage();

  try {
    // 1. Admin signs in, navigates to Services & Medicine Stock, and tops up stock
    await signInAs(adminPage, 'admin', '/admin/settings');
    await adminPage.goto('/admin/services');

    const invSection = adminPage.getByTestId('medicine-inventory-section');
    await expect(invSection).toBeVisible();
    await expect(invSection.getByText('Paracetamol 650mg Tablet')).toBeVisible();
    await invSection.getByLabel('Add 10 stock for Paracetamol 650mg Tablet').click();
    await expect(adminPage.getByText('Medicine stock adjusted.')).toBeVisible();

    // 2. Receptionist registers & checks in a patient
    await signInAs(receptionPage, 'receptionist', '/reception');

    await receptionPage.locator('#reg-name').fill('Vikram Dispense E2E');
    await receptionPage.locator('#reg-gender').selectOption('male');
    await receptionPage.locator('#reg-age').fill('38');
    await receptionPage.locator('#reg-mobile').fill('+919890556677');
    await receptionPage.locator('#reg-complaint').fill('Fever and sore throat');
    await receptionPage
      .getByLabel(/Patient consents to outpatient treatment and clinic data processing/i)
      .check();
    await receptionPage.getByRole('button', { name: 'Save & Check In' }).click();
    await expect(receptionPage.getByRole('heading', { name: 'Vikram Dispense E2E' })).toBeVisible();

    // 3. Doctor sees patient, writes a prescription for Paracetamol 650mg Tablet, and completes consult
    await signInAs(doctorPage, 'doctor', '/doctor');
    const atClinicGroup = doctorPage.getByTestId('group-at-clinic');
    const patientRow = atClinicGroup.locator('li', { hasText: 'Vikram Dispense E2E' });
    await expect(patientRow).toBeVisible();
    await patientRow.getByRole('button', { name: 'Send inside' }).click();

    const nowSeeingBar = doctorPage.getByTestId('now-seeing-bar');
    await expect(nowSeeingBar).toContainText('Vikram Dispense E2E');
    await nowSeeingBar.getByRole('button', { name: 'Open record' }).click();

    const slideOver = doctorPage.getByTestId('patient-detail-slideover');
    await expect(slideOver).toBeVisible();
    await slideOver.locator('#note-diagnosis').fill('Viral pyrexia');
    await slideOver.getByRole('button', { name: 'Add medicine' }).click();
    await slideOver.getByLabel('Drug / formulation 1').fill('Paracetamol 650mg Tablet');
    await slideOver.getByLabel('Dose 1').fill('1 tab');
    await slideOver.getByLabel('Frequency 1').fill('TDS');
    await slideOver.getByLabel('Duration 1').fill('3 days');
    await slideOver.getByRole('button', { name: 'Save consultation note' }).click();
    await expect(doctorPage.getByText('Consultation note saved.')).toBeVisible();
    await slideOver.getByRole('button', { name: 'Close patient record' }).click();

    await nowSeeingBar.getByRole('button', { name: 'Complete' }).click();
    await doctorPage.getByRole('button', { name: 'Mark Completed' }).click();

    // 4. Reception opens Medicine Counter (M), loads prescription, adjusts qty & completes dispense checkout
    await receptionPage.getByRole('tab', { name: /Medicine Counter \(M\)/i }).click();
    const dispensePanel = receptionPage.getByTestId('reception-dispense-panel');
    await expect(dispensePanel).toBeVisible();

    const loadRxBtn = dispensePanel.getByRole('button', { name: 'Load Matched Medicines' });
    await expect(loadRxBtn).toBeVisible();
    await loadRxBtn.click();

    await dispensePanel.getByLabel('Qty').fill('4');
    await dispensePanel.getByTestId('dispense-submit-btn').click();

    const successCard = dispensePanel.getByTestId('dispense-success-card');
    await expect(successCard).toBeVisible();
    await expect(successCard).toContainText(/DISP\/\d{4}-\d{2}\/\d{4}/);
    await expect(successCard).toContainText(/INV\/\d{4}-\d{2}\/\d{4}/);
    await expect(successCard).toContainText(/REC\/\d{4}-\d{2}\/\d{4}/);
    await expect(successCard.getByRole('link', { name: 'Receipt PDF' })).toHaveAttribute(
      'href',
      /\/api\/payments\/[^/]+\/receipt$/,
    );
  } finally {
    await adminContext.close();
    await doctorContext.close();
    await receptionContext.close();
  }
});
