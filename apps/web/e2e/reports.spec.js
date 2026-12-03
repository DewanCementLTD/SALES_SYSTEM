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
  // customers are picked from the master (feedback 3 Dec 2026)
  for (const [label, code] of [
    ['Customer from', '000-000'],
    ['Customer to', '999-999'],
  ]) {
    await page.getByRole('combobox', { name: label }).click();
    await page.getByRole('combobox', { name: 'Search customers' }).fill(code);
    await page
      .getByRole('option', { name: new RegExp(code) })
      .first()
      .click();
    // wait for the list to close before the next picker opens
    await expect(page.getByRole('combobox', { name: 'Search customers' })).toHaveCount(0);
  }
  await page.getByRole('button', { name: 'Run' }).click();
  await expect(
    page.getByRole('heading', { name: /01-11-2026 to 30-11-2026 · customers 000-000 to 999-999/ }),
  ).toBeVisible();
  await expect(page.getByRole('columnheader', { name: 'Avg. price / ton' })).toBeVisible();
  await page.screenshot({ path: `${SHOTS}/52-report-r9.png` });
});

test('P5-04: R4 BRV bank wise shows the bank wise block with its own header', async ({ page }) => {
  await page.goto('/login');
  await page.getByLabel('User ID').fill(USER);
  await page.getByLabel('Password').fill(PASSWORD);
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(page.getByRole('heading', { level: 1 })).toContainText(/Good/);
  await page.goto('/reports/r4');
  await page.getByLabel('From', { exact: true }).fill('2026-09-01');
  await page.getByLabel('To', { exact: true }).fill('2026-09-30');
  await page.getByRole('button', { name: 'Run' }).click();
  await expect(page.getByRole('heading', { name: /01-09-2026 to 30-09-2026/ })).toBeVisible();
  await expect(page.getByRole('row', { name: 'Online', exact: true })).toBeVisible();
  await page
    .getByRole('table')
    .locator('.overflow-auto')
    .evaluate((el) => (el.scrollTop = 1e6));
  await expect(page.getByRole('columnheader', { name: 'Under clearance' })).toBeVisible();
  await page.screenshot({ path: `${SHOTS}/53-report-r4.png` });
});

test('P5-05: R7 takes an as-on date; R6 shows the GL lines', async ({ page }) => {
  await page.goto('/login');
  await page.getByLabel('User ID').fill(USER);
  await page.getByLabel('Password').fill(PASSWORD);
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(page.getByRole('heading', { level: 1 })).toContainText(/Good/);
  await page.goto('/reports/r7');
  await page.getByLabel('As on').fill('2026-11-30');
  await page.getByRole('button', { name: 'Run' }).click();
  await expect(page.getByRole('heading', { name: /As on 30-11-2026/ })).toBeVisible();
  await expect(page.getByRole('columnheader', { name: 'S.D' })).toBeVisible();
  await page.screenshot({ path: `${SHOTS}/54-report-r7.png` });
  await page.goto('/reports/r6');
  await page.getByLabel('From', { exact: true }).fill('2026-11-01');
  await page.getByLabel('To', { exact: true }).fill('2026-11-30');
  await page.getByRole('button', { name: 'Run' }).click();
  await expect(page.getByRole('cell', { name: 'Cheque collection' })).toBeVisible();
  await expect(page.getByRole('cell', { name: 'Closing balance' })).toBeVisible();
  await page.screenshot({ path: `${SHOTS}/55-report-r6.png` });
});
