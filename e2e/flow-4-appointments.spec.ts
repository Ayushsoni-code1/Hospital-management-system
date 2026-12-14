import { expect, test } from '@playwright/test';
import { signInAs } from './helpers';

test('X3 Flow 4: Running consultation follow-up -> Next Appointments list, manual reminders, reschedule, and one-click queue check-in', async ({
  browser,
}) => {
  const receptionContext = await browser.newContext();
  const doctorContext = await browser.newContext();

  const receptionPage = await receptionContext.newPage();
  const doctorPage = await doctorContext.newPage();

  try {
    // 1. Receptionist registers & checks in a running patient
    await signInAs(receptionPage, 'receptionist', '/reception');

    await receptionPage.locator('#reg-name').fill('Ananya FollowUp E2E');
    await receptionPage.locator('#reg-gender').selectOption('female');
    await receptionPage.locator('#reg-age').fill('31');
    await receptionPage.locator('#reg-mobile').fill('+919890334455');
    await receptionPage.locator('#reg-complaint').fill('Persistent cough review');
    await receptionPage
      .getByLabel(/Patient consents to outpatient treatment and clinic data processing/i)
      .check();

    await receptionPage.getByRole('button', { name: 'Save & Check In' }).click();
    await expect(receptionPage.getByRole('heading', { name: 'Ananya FollowUp E2E' })).toBeVisible();

    // 2. Doctor sends the running patient inside and schedules Next Appointment from the slide-over
    await signInAs(doctorPage, 'doctor', '/doctor');
    const atClinicGroup = doctorPage.getByTestId('group-at-clinic');
    const patientRow = atClinicGroup.locator('li', { hasText: 'Ananya FollowUp E2E' });
    await expect(patientRow).toBeVisible();
    await patientRow.getByRole('button', { name: 'Send inside' }).click();

    const nowSeeingBar = doctorPage.getByTestId('now-seeing-bar');
    await expect(nowSeeingBar).toContainText('Ananya FollowUp E2E');
    await nowSeeingBar.getByRole('button', { name: 'Open record' }).click();

    const slideOver = doctorPage.getByTestId('patient-detail-slideover');
    await expect(slideOver).toBeVisible();

    const nextApptCard = slideOver.getByTestId('patient-next-appointments-card');
    await nextApptCard.getByRole('button', { name: 'Add Next Appointment' }).click();
    // Schedule for today (IST) so reception can check them in right away, or +7 days
    const todayIST = new Intl.DateTimeFormat('en-CA', {
      timeZone: 'Asia/Kolkata',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).format(new Date());
    await nextApptCard.getByLabel('Follow-up date *').fill(todayIST);
    await nextApptCard.getByLabel('Reason / follow-up purpose').fill('Chest X-ray review');
    await nextApptCard.getByRole('button', { name: 'Save Next Appointment' }).click();

    await expect(
      doctorPage.getByText(/Next appointment scheduled for Ananya FollowUp E2E/),
    ).toBeVisible();

    await slideOver.getByRole('button', { name: 'Close patient record' }).click();

    // Complete consultation
    await nowSeeingBar.getByRole('button', { name: 'Complete' }).click();
    const completeDialog = doctorPage.getByRole('dialog');
    await completeDialog.locator('#complete-diagnosis').fill('Acute bronchitis');
    await completeDialog.getByRole('button', { name: 'Mark Completed' }).click();
    await expect(nowSeeingBar).toContainText('No patient currently in consultation.');

    // 3. Reception opens Appointments (A) tab -> sees synced follow-up + seeded overdue reminder links
    await receptionPage.getByRole('tab', { name: /Appointments \(A\)/i }).click();
    const apptPanel = receptionPage.getByTestId('next-appointments-panel');
    await expect(apptPanel).toBeVisible();
    await expect(apptPanel.locator('a[href^="tel:+91"]').first()).toBeVisible();
    await expect(apptPanel.locator('a[href^="https://wa.me/"]').first()).toBeVisible();

    // Reschedule seeded overdue appointment so patient isn't missed
    const overdueRow = apptPanel.locator('li', { hasText: 'Aarav Sharma' });
    await expect(overdueRow).toBeVisible();
    await overdueRow.getByRole('button', { name: 'Reschedule' }).click();
    await overdueRow.getByRole('button', { name: 'Save Date' }).click();
    await expect(receptionPage.getByText(/Appointment updated\./)).toBeVisible();

    const ananyaApptRow = apptPanel.locator('li', { hasText: 'Ananya FollowUp E2E' });
    await expect(ananyaApptRow).toBeVisible();
    await expect(ananyaApptRow).toContainText('Chest X-ray review');

    // One-click Check In (Waiting) moves scheduled patient back into today's live queue
    await ananyaApptRow.getByRole('button', { name: 'Check In (Waiting)' }).click();
    await expect(
      receptionPage.getByText(/Ananya FollowUp E2E added to today's queue/),
    ).toBeVisible();

    // Doctor sees Ananya FollowUp E2E in At the clinic via Socket.IO real-time sync
    await expect(atClinicGroup).toContainText('Ananya FollowUp E2E');
  } finally {
    await receptionContext.close();
    await doctorContext.close();
  }
});
