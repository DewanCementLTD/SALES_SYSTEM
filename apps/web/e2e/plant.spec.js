// TASKS P3-04: gate-in screen (scan check, documents, truck form) and plant queue. Sandbox API.
import { expect, test } from '@playwright/test';
import { signQr } from '@dcl/shared';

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

test('P3-04: gate-in refuses a non-DCL QR and keeps the issue button off without documents', async ({
  page,
}) => {
  await login(page);
  await page.goto('/plant/gate-in');
  await expect(page.getByRole('heading', { level: 1, name: 'Gate-in' })).toBeVisible();
  await expect(page.getByText('No document yet.')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Issue gate pass and DC' })).toBeDisabled();
  await page.getByLabel('Scan the DO or permit QR (or paste it)').fill('HELLO-NOT-A-QR');
  await page.getByRole('button', { name: 'Check' }).click();
  await expect(
    page.getByRole('alert').filter({ hasText: 'This is not a DCL document QR' }),
  ).toBeVisible();
  await page.screenshot({ path: `${SHOTS}/32-gate-in.png`, fullPage: true });
});

test('P3-04: a scanned permit adds its open areas for a delivery memo', async ({ page }) => {
  await login(page);
  await page.goto('/plant/gate-in');
  // the permit print's QR, signed with the sandbox API's secret (legacy permit, QR version 1)
  const qr = await signQr(
    { docType: 'PMT', brnch: 1, docNo: '2027639.1', ver: 1 },
    process.env.QR_SECRET,
  );
  await page.getByLabel('Scan the DO or permit QR (or paste it)').fill(qr);
  await page.getByRole('button', { name: 'Check' }).click();
  await expect(page.getByLabel(/^Planned bags for Permit 2027639.1/)).toBeVisible();
  await expect(
    page.getByRole('button', { name: 'Issue gate pass and delivery memo' }),
  ).toBeVisible();
  await page.screenshot({ path: `${SHOTS}/32b-gate-in-permit.png`, fullPage: true });
});

test('P3-04: plant queue lists the trucks inside', async ({ page }) => {
  await login(page);
  await page.goto('/plant/queue');
  await expect(page.getByRole('heading', { level: 1, name: 'Plant queue' })).toBeVisible();
  await expect(page.getByLabel('Loading')).toHaveCount(0);
  await page.screenshot({ path: `${SHOTS}/33-plant-queue.png` });
});

test('P3-05: weighing screen shows the agent state and the trucks to weigh', async ({ page }) => {
  await login(page);
  await page.goto('/plant/weighing');
  await expect(page.getByRole('heading', { level: 1, name: 'Weighing' })).toBeVisible();
  await expect(page.getByText('Weighbridge agent not running on this PC')).toBeVisible();
  await expect(page.getByLabel('Live weight')).toContainText('— — —');
  await page.screenshot({ path: `${SHOTS}/34-weighing.png` });
});

test('P3-08: exit screen refuses a QR that is not a gate pass', async ({ page }) => {
  await login(page);
  await page.goto('/plant/exit');
  await expect(page.getByRole('heading', { level: 1, name: 'Exit' })).toBeVisible();
  await page.getByRole('textbox', { name: 'Gate-pass QR' }).fill('NOT-A-GATE-PASS');
  await page.getByRole('button', { name: 'Check the gate pass' }).click();
  await expect(
    page.getByRole('alert').filter({ hasText: /gate-pass QR|not allowed|need/i }),
  ).toBeVisible();
  await page.screenshot({ path: `${SHOTS}/35-exit.png` });
});

test('P3-10: offline sync screen lists conflicts and what waits on this tablet', async ({
  page,
}) => {
  await login(page);
  await page.goto('/plant/sync');
  await expect(page.getByRole('heading', { level: 1, name: 'Offline sync' })).toBeVisible();
  await expect(page.getByText('Nothing waiting.')).toBeVisible();
  await page.screenshot({ path: `${SHOTS}/36-offline-sync.png` });
});

test('P3-10: offline gate-in checks QRs against the cached documents (BR-OFF-02)', async ({
  page,
  context,
}) => {
  await login(page);
  await page.goto('/plant/gate-in');
  await expect(page.getByRole('heading', { level: 1, name: 'Gate-in' })).toBeVisible();
  await context.setOffline(true);
  await expect(page.getByText('Offline: work is saved on this tablet.')).toBeVisible();
  await page.getByLabel('Scan the DO or permit QR (or paste it)').fill('DCL|DO|1|OS-1|1|abc');
  await page.getByRole('button', { name: 'Check' }).click();
  await expect(page.getByRole('alert').filter({ hasText: /offline check/ })).toBeVisible();
  await context.setOffline(false);
});

test('P3-10: camera scanning opens from the gate-in screen', async ({ page }) => {
  await login(page);
  await page.goto('/plant/gate-in');
  await page.getByRole('button', { name: 'Scan the DO or permit QR with the camera' }).click();
  await expect(page.getByRole('dialog', { name: 'Scan the QR code' })).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.getByRole('dialog')).toHaveCount(0);
});

test('P3-10: the gate-in screen opens without a connection (service worker, last session)', async ({
  page,
  context,
}) => {
  await login(page);
  await page.goto('/plant/gate-in');
  const heading = page.getByRole('heading', { level: 1, name: 'Gate-in' });
  await expect(heading).toBeVisible();
  await page.evaluate(() => navigator.serviceWorker.ready.then(() => true));
  await page.reload(); // now controlled by the service worker, which keeps a copy of the page
  await expect(heading).toBeVisible();

  await context.setOffline(true);
  await page.reload();
  await expect(heading).toBeVisible();
  await expect(page.getByText('Offline: work is saved on this tablet.')).toBeVisible();
  await page.screenshot({ path: `${SHOTS}/38-gate-in-offline.png` });
  await context.setOffline(false);
});
