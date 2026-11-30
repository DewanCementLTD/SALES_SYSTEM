// TASKS P5-01/02: report list and R1 on screen (export runs in the worker: covered by API and
// worker tests).
import { expect, test } from '@playwright/test';

const USER = process.env.E2E_USER;
const PASSWORD = process.env.E2E_PASSWORD;
const SHOTS = process.env.SCREENSHOT_DIR ?? 'test-results/screens';

test('P5-02: R1 customer ledger runs on screen for a date range', async ({ page }) => {
  await page.goto('/login');
  await page.getByLabel('User ID').fill(USER);
  await page.getByLabel('Password').fill(PASSWORD);
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(page.getByRole('heading', { level: 1 })).toContainText(/Good/);
  await page.goto('/reports');
  await expect(page.getByRole('link', { name: /R1\s*Customer Ledger \(DO Based\)/ })).toBeVisible();
  await expect(page.getByText('coming in P5').first()).toBeVisible();
  await page.screenshot({ path: `${SHOTS}/50-reports.png` });
  await page.getByRole('link', { name: /R1\s*Customer Ledger \(DO Based\)/ }).click();
  await page.getByLabel('From', { exact: true }).fill('2020-01-01');
  await page.getByLabel('To', { exact: true }).fill('2026-11-30');
  await page.getByRole('button', { name: 'Run' }).click();
  await expect(page.getByRole('heading', { name: /01-01-2020 to 30-11-2026/ })).toBeVisible();
  await expect(page.getByRole('columnheader', { name: 'Narration' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Excel' })).toBeEnabled();
  await page.screenshot({ path: `${SHOTS}/51-report-r1.png` });
});

test('P5-03: R9 customer-wise sales takes a customer range', async ({ page }) => {
  await page.goto('/login');
  await page.getByLabel('User ID').fill(USER);
  await page.getByLabel('Password').fill(PASSWORD);
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(page.getByRole('heading', { level: 1 })).toContainText(/Good/);
  await page.goto('/reports/r9');
  await page.getByLabel('From', { exact: true }).fill('2026-11-01');
  await page.getByLabel('To', { exact: true }).fill('2026-11-30');
  await page.getByLabel('Customer from').fill('100-00');
  await page.getByLabel('Customer to').fill('999-99');
  await page.getByRole('button', { name: 'Run' }).click();
  await expect(
    page.getByRole('heading', { name: /01-11-2026 to 30-11-2026 · customers 100-00 to 999-99/ }),
  ).toBeVisible();
  await expect(page.getByRole('columnheader', { name: 'Avg. price / ton' })).toBeVisible();
  await page.screenshot({ path: `${SHOTS}/52-report-r9.png` });
});
