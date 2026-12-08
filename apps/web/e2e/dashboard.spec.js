// TASKS P5-09: role dashboards on Home (PRD 4.17). The sandbox user has the sales and
// management dashboards (FINANCE_MANAGER), not the plant one.
import { expect, test } from '@playwright/test';

const USER = process.env.E2E_USER;
const PASSWORD = process.env.E2E_PASSWORD;
const SHOTS = process.env.SCREENSHOT_DIR ?? 'test-results/screens';

test('P5-09: sales and management dashboards on Home', async ({ page }) => {
  await page.goto('/login');
  await page.getByLabel('User ID').fill(USER);
  await page.getByLabel('Password').fill(PASSWORD);
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(page.getByRole('heading', { level: 1 })).toContainText(/Good/);

  await expect(page.getByRole('tab', { name: 'Sales' })).toHaveAttribute('aria-selected', 'true');
  await expect(page.getByRole('tab', { name: 'Plant' })).toHaveCount(0);
  await expect(page.getByText('BRVs to verify')).toBeVisible();
  await expect(page.getByRole('heading', { name: 'OCs short of balance' })).toBeVisible();
  await expect(page.getByRole('list', { name: 'SRFs pending by age' })).toContainText('0–2 days');
  await page.screenshot({ path: `${SHOTS}/60-dashboard-sales.png`, fullPage: true });

  await page.getByRole('tab', { name: 'Management' }).click();
  await expect(page).toHaveURL(/board=management/);
  await expect(page.getByText('Collection month to date')).toBeVisible();
  await expect(page.getByRole('img', { name: 'Collection per day this month' })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Top customers this month' })).toBeVisible();
  await page.screenshot({ path: `${SHOTS}/61-dashboard-management.png`, fullPage: true });
});
