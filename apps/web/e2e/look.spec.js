// The DCL_Sales look (adopted 30 Nov 2026): login with the plant photo, the shell, and the dark
// theme toggle remembered across pages. Screenshots for review.
import { expect, test } from '@playwright/test';

const USER = process.env.E2E_USER;
const PASSWORD = process.env.E2E_PASSWORD;
const SHOTS = process.env.SCREENSHOT_DIR ?? 'test-results/screens';

test('look: login, shell and pages in light and dark', async ({ page }) => {
  await page.goto('/login');
  await expect(page.getByRole('heading', { name: 'Sign in to your workspace' })).toBeVisible();
  await expect(page.getByRole('img', { name: 'Dewan Cement Limited' }).first()).toBeVisible();
  await page.screenshot({ path: `${SHOTS}/90-look-login.png` });
  await page.getByLabel('User ID').fill(USER);
  await page.getByLabel('Password').fill(PASSWORD);
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(page.getByRole('heading', { level: 1 })).toContainText(/Good/);
  await page.screenshot({ path: `${SHOTS}/91-look-dashboard.png` });
  for (const [path, name] of [
    ['/customers', '92-look-customers'],
    ['/accounts/notes', '93-look-notes'],
    ['/plant/weighing', '94-look-weighing'],
  ]) {
    await page.goto(path);
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
    await page.waitForTimeout(400);
    await page.screenshot({ path: `${SHOTS}/${name}.png` });
  }
  // dark theme: toggled in the top bar, kept after a reload
  await page.getByRole('button', { name: 'Dark' }).click();
  await expect(page.locator('html')).toHaveClass(/dark/);
  await page.reload();
  await expect(page.locator('html')).toHaveClass(/dark/);
  await expect(page.getByRole('button', { name: 'Light' })).toBeVisible();
  await page.screenshot({ path: `${SHOTS}/95-look-dark-weighing.png` });
  await page.goto('/customers');
  await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
  await page.waitForTimeout(400);
  await page.screenshot({ path: `${SHOTS}/96-look-dark-customers.png` });
  await page.getByRole('button', { name: 'Light' }).click();
  await expect(page.locator('html')).not.toHaveClass(/dark/);
});
