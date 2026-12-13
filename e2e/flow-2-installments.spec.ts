import { expect, test } from '@playwright/test';
import { signInAs } from './helpers';

test('X3 Flow 2: Installment plan creation, partial/paid allocation, overpayment guard, and overdue list', async ({
  page,
}) => {
  await signInAs(page, 'receptionist', '/reception');

  // Register patient for ₹12,000 installment test
  await page.locator('#reg-name').fill('Sandeep Installment E2E');
  await page.locator('#reg-gender').selectOption('male');
  await page.locator('#reg-age').fill('40');
  await page.locator('#reg-mobile').fill('+919890223344');
  await page
    .getByLabel(/Patient consents to outpatient treatment and clinic data processing/i)
    .check();
  await page.getByRole('button', { name: 'Register Patient' }).click();

  await expect(page.getByRole('heading', { name: 'Sandeep Installment E2E' })).toBeVisible();

  // Switch to Payments tab -> verify seeded Overdue Installments reminder links are present
  await page.getByRole('tab', { name: 'Payments (P)' }).click();
  await expect(page.getByText('Overdue Installments')).toBeVisible();
  await expect(page.locator('a[href^="tel:+91"]').first()).toBeVisible();
  await expect(page.locator('a[href^="https://wa.me/"]').first()).toBeVisible();

  // Create ₹12,000 invoice
  await page.getByRole('button', { name: 'New Draft Invoice' }).click();
  await page.getByLabel('Description 1').fill('Comprehensive Dental Package');
  await page.getByLabel('Rate rupees 1').fill('12000');
  await page.getByRole('button', { name: 'Create Draft Invoice' }).click();

  const invoiceCard = page.locator('[data-testid^="invoice-card-"]').first();
  await expect(invoiceCard).toContainText('₹12,000');

  // Set up ₹4,000 down payment + 4 monthly installments of ₹2,000
  await invoiceCard.getByRole('button', { name: 'Set Up Installments' }).click();
  await invoiceCard.getByLabel('Down payment (₹)').fill('4000');
  await invoiceCard.getByLabel('Installments').fill('4');
  await invoiceCard.getByLabel('Frequency').selectOption('monthly');
  await invoiceCard.getByRole('button', { name: 'Create Schedule' }).click();

  await expect(invoiceCard.getByTestId('installment-row-1')).toContainText('Pending');
  await expect(invoiceCard.getByTestId('installment-row-1')).toContainText('₹2,000');
  await expect(invoiceCard).toContainText('Paid: ₹4,000');
  await expect(invoiceCard).toContainText('Balance: ₹8,000');

  // Pay ₹2,000 -> installment #1 becomes Paid, balance ₹6,000
  await invoiceCard.getByRole('button', { name: 'Record Payment' }).click();
  await invoiceCard.getByLabel('Amount (₹)').fill('2000');
  await invoiceCard.getByRole('button', { name: 'Confirm Payment' }).click();

  await expect(invoiceCard.getByTestId('installment-row-1')).toContainText('Paid');
  await expect(invoiceCard).toContainText('Balance: ₹6,000');

  // Pay ₹500 -> installment #2 becomes Partial, balance ₹5,500
  await invoiceCard.getByRole('button', { name: 'Record Payment' }).click();
  await invoiceCard.getByLabel('Amount (₹)').fill('500');
  await invoiceCard.getByRole('button', { name: 'Confirm Payment' }).click();

  await expect(invoiceCard.getByTestId('installment-row-2')).toContainText('Partial');
  await expect(invoiceCard).toContainText('Balance: ₹5,500');

  // Attempt overpayment (₹6,000 > ₹5,500 balance) -> rejected
  await invoiceCard.getByRole('button', { name: 'Record Payment' }).click();
  await invoiceCard.getByLabel('Amount (₹)').fill('6000');
  await invoiceCard.getByRole('button', { name: 'Confirm Payment' }).click();

  await expect(invoiceCard.getByText(/Payment cannot exceed remaining balance/i)).toBeVisible();
  await expect(invoiceCard).toContainText('Balance: ₹5,500');
});
