// TASKS P5-08: sharing. Mail account set-up, share buttons on a report (enabled only after Run:
// they send exactly what is on screen), share log screen, public link page. The PDF itself is made
// by the worker, which e2e does not run: sending is covered by the API tests.
import { expect, test } from '@playwright/test';

const USER = process.env.E2E_USER;
const PASSWORD = process.env.E2E_PASSWORD;
const SHOTS = process.env.SCREENSHOT_DIR ?? 'test-results/screens';

async function login(page) {
  await page.goto('/login');
  await page.getByLabel('User ID').fill(USER);
  await page.getByLabel('Password').fill(PASSWORD);
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(page.getByRole('heading', { level: 1 })).toContainText(/Good/);
}

test('P5-08: my mail account is saved without showing the password again', async ({ page }) => {
  await login(page);
  await page.goto('/profile/mail-account');
  await expect(page.getByRole('heading', { level: 1, name: 'My mail account' })).toBeVisible();
  await page.getByLabel('E-mail address', { exact: true }).fill('sales.user@example.com');
  await page.getByLabel('User name (usually the e-mail address)').fill('sales.user@example.com');
  await page.getByLabel('Mail server (SMTP)').fill('smtp.example.com');
  await page.getByLabel('Password', { exact: true }).fill('app-password-1');
  await page.getByRole('button', { name: 'Save' }).click();
  await expect(page.getByText('Mail account saved')).toBeVisible();
  await expect(page.getByLabel('New password (blank = keep)')).toHaveValue('');
  await expect(page.getByRole('button', { name: 'Send test mail' })).toBeVisible();
  await page.screenshot({ path: `${SHOTS}/60-mail-account.png` });
});

test('P5-08: report share buttons work only after Run; share log; expired link page', async ({
  page,
}) => {
  await login(page);
  await page.goto('/reports/r1');
  await expect(page.getByRole('button', { name: 'Email' })).toBeDisabled();
  await expect(page.getByRole('button', { name: 'WhatsApp' })).toBeDisabled();
  await page.getByLabel('From', { exact: true }).fill('2026-11-01');
  await page.getByLabel('To', { exact: true }).fill('2026-11-30');
  await page.getByRole('button', { name: 'Run' }).click();
  await expect(page.getByRole('heading', { name: /01-11-2026 to 30-11-2026/ })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Email' })).toBeEnabled();
  await expect(page.getByRole('button', { name: 'Share PDF' })).toBeEnabled();
  await page.screenshot({ path: `${SHOTS}/61-report-share-buttons.png` });

  await page.goto('/reports/share-log');
  await expect(page.getByRole('heading', { level: 1, name: 'Share log' })).toBeVisible();
  await expect(page.getByRole('tab', { name: 'WhatsApp' })).toBeVisible();
  await page.screenshot({ path: `${SHOTS}/62-share-log.png` });

  await page.goto(`/s/${'x'.repeat(43)}`);
  await expect(page.getByRole('heading', { name: 'Link not found' })).toBeVisible();
});
