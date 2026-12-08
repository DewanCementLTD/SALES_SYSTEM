// TASKS P6-05: Admin › Data quality — checks with counts, rows linking to the customer screen.
import { expect, test } from '@playwright/test';

const USER = process.env.E2E_USER;
const PASSWORD = process.env.E2E_PASSWORD;
const SHOTS = process.env.SCREENSHOT_DIR ?? 'test-results/screens';

test('P6-05: data quality checks and rows', async ({ page }) => {
  await page.goto('/login');
  await page.getByLabel('User ID').fill(USER);
  await page.getByLabel('Password').fill(PASSWORD);
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(page.getByRole('heading', { level: 1 })).toContainText(/Good/);
  await page.goto('/admin/data-quality');
  const list = page.getByRole('list', { name: 'Data quality checks' });
  await expect(list).toContainText('Open customers without geography');
  await list.getByRole('button', { name: /CNIC not 13 digits/ }).click();
  await expect(page).toHaveURL(/check=cust-cnic/);
  const table = page.getByRole('table', { name: 'CNIC not 13 digits' });
  await expect(table.getByRole('link').first()).toHaveAttribute('href', /^\/customers\/\d\//);
  await expect(page.getByRole('button', { name: 'CSV' })).toBeEnabled();
  await page.screenshot({ path: `${SHOTS}/63-data-quality.png`, fullPage: true });
});
