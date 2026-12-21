// TASKS P4-01: credit / debit notes. New note with WHT → draft → submit → waits for the Finance
// Manager (NOTE_POST); the sandbox has one user, so approval itself is covered by the API tests.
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

test('P4-01: credit note with WHT → draft → submitted for approval', async ({ page }) => {
  await login(page);
  await page.goto('/accounts/notes/new');
  await expect(
    page.getByRole('heading', { level: 1, name: 'New credit / debit note' }),
  ).toBeVisible();
  await page.getByRole('combobox', { name: 'Type' }).click();
  await page.getByRole('option', { name: /^001 ·/ }).click();
  await page.getByRole('combobox', { name: 'Customer', exact: true }).click();
  await page.getByRole('combobox', { name: 'Search customers' }).fill('102-04');
  await page
    .getByRole('option', { name: /102-04/ })
    .first()
    .click();
  await page.getByLabel('Remarks').fill('Commission Oct-26');
  await page.getByLabel('Particular 1').fill('Commission on 400 t');
  await page.getByLabel('Amount').fill('100000');
  await page.getByLabel('WHT %').fill('12');
  await page.getByRole('button', { name: 'Add line' }).click();
  await page.getByLabel('Particular 2').fill('Freight support');
  await page.getByLabel('Amount').nth(1).fill('5000');
  await expect(page.getByText('Credit to the customer').locator('..')).toContainText('93,000.00');
  await page.screenshot({ path: `${SHOTS}/40-note-new.png`, fullPage: true });
  await page.getByRole('button', { name: 'Save draft' }).click();

  await expect(page.getByRole('heading', { level: 1, name: /^Credit note \d+/ })).toBeVisible();
  await expect(page.getByText('draft', { exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Submit' }).click();
  await expect(page.getByText('pending approval', { exact: true })).toBeVisible();
  await expect(page.getByRole('link', { name: /request #\d+/ })).toBeVisible();
  await page.screenshot({ path: `${SHOTS}/41-note-submitted.png`, fullPage: true });

  await page.goto('/accounts/notes?status=PENDING_APPROVAL');
  await expect(page.getByRole('link', { name: /^CN \d+/ }).first()).toBeVisible();
});

test('P4-02: balance transfer A → B saved as a draft credit note to B', async ({ page }) => {
  await login(page);
  await page.goto('/accounts/transfers');
  await expect(page.getByRole('heading', { level: 1, name: 'Balance transfers' })).toBeVisible();
  await page.getByRole('button', { name: 'New transfer' }).click();
  const dlg = page.getByRole('dialog');
  for (const [name, code] of [
    ['From (debited)', '102-04'],
    ['To (credited)', '912-351'],
  ]) {
    await dlg.getByRole('combobox', { name, exact: true }).click();
    await page.getByRole('combobox', { name: 'Search customers' }).fill(code);
    await page
      .getByRole('option', { name: new RegExp(code) })
      .first()
      .click();
    // wait for the list to close before the next picker opens
    await expect(page.getByRole('combobox', { name: 'Search customers' })).toHaveCount(0);
  }
  await dlg.getByLabel('Amount (PKR)').fill('50000');
  await dlg.getByLabel('Particular').fill('Advance of sister concern');
  await page.screenshot({ path: `${SHOTS}/42-transfer-new.png` });
  await dlg.getByRole('button', { name: 'Save draft' }).click();
  await expect(page.getByRole('heading', { level: 1, name: /^Credit note \d+/ })).toBeVisible();
  await expect(page.getByText('102-04 → 912-351')).toBeVisible();
});

test('P4-03: incentive scheme → preview (no invoices in the sandbox period)', async ({ page }) => {
  await login(page);
  await page.goto('/accounts/incentives');
  await expect(page.getByRole('heading', { level: 1, name: 'Incentive runs' })).toBeVisible();
  await page.getByRole('button', { name: 'New scheme' }).click();
  const dlg = page.getByRole('dialog');
  await dlg.getByLabel('Memo #').fill('MKT/INC/E2E');
  await dlg.getByLabel('Period from').fill('2020-01-01');
  await dlg.getByLabel('Period to').fill('2020-01-31');
  for (const [label, code] of [
    ['First customer', '000-000'],
    ['Last customer', '999-999'],
  ]) {
    await dlg.getByRole('combobox', { name: label }).click();
    await page.getByRole('combobox', { name: 'Search customers' }).fill(code);
    await page
      .getByRole('option', { name: new RegExp(code) })
      .first()
      .click();
    // wait for the list to close before the next picker opens
    await expect(page.getByRole('combobox', { name: 'Search customers' })).toHaveCount(0);
  }
  await dlg.getByRole('combobox', { name: 'Product 1' }).click();
  await page.getByRole('option', { name: /^OPC ·/ }).click();
  await dlg.getByLabel('Rate / t').fill('700');
  await page.screenshot({ path: `${SHOTS}/43-incentive-new.png` });
  await dlg.getByRole('button', { name: 'Save scheme' }).click();
  await expect(
    page.getByRole('heading', { level: 1, name: /^Incentive scheme INC \d+/ }),
  ).toBeVisible();
  await page.getByRole('button', { name: 'Preview' }).click();
  await expect(page.getByText('No invoiced quantity in this period')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Commit' })).toBeDisabled();
  await page.screenshot({ path: `${SHOTS}/44-incentive-preview.png` });
});

test('P4-05: record tax withheld on a BRV, income tax form for its BRV, entry shows received', async ({
  page,
}) => {
  const brvNo = String(Date.now()).slice(-9);
  await login(page);
  await page.goto('/accounts/tax-withheld');
  await page.getByRole('button', { name: 'Record tax withheld' }).click();
  const dlg = page.getByRole('dialog');
  await dlg.getByRole('combobox', { name: 'Customer', exact: true }).click();
  await page.getByRole('combobox', { name: 'Search customers' }).fill('102-04');
  await page
    .getByRole('option', { name: /102-04/ })
    .first()
    .click();
  await dlg.getByLabel('Amount (PKR)').fill('12500');
  await dlg.getByLabel('Doc', { exact: true }).fill('BRV');
  await dlg.getByLabel('Doc #').fill(brvNo);
  await dlg.getByRole('button', { name: 'Save' }).click();
  await expect(page.getByRole('cell', { name: `BRV ${brvNo}` }).first()).toBeVisible();
  // BR-TWH-04: the income tax form from the entry — customer chosen, the BRV ticked
  await page
    .getByRole('link', { name: `Income tax form for BRV ${brvNo}` })
    .first()
    .click();
  await expect(page.getByRole('heading', { name: 'Income tax form' })).toBeVisible();
  await expect(page.getByRole('checkbox', { name: `Include BRV ${brvNo}` })).toBeChecked();
  await page.getByRole('textbox', { name: `Tax received for BRV ${brvNo}` }).fill('10000');
  await page.screenshot({ path: `${SHOTS}/45b-income-tax-form.png` });
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  // back on Tax withheld, filtered to the BRV: the entry's challan column shows it received
  await expect(page.getByRole('heading', { name: 'Tax withheld' })).toBeVisible();
  const row = page.getByRole('row', { name: new RegExp(`BRV ${brvNo}`) });
  await expect(row).toContainText('part received');
  await expect(row).toContainText('2,500.00');
  await page.screenshot({ path: `${SHOTS}/45-tax-withheld.png` });
});

test('P4-04: monthly target → achievement page; slab sheets tab', async ({ page }) => {
  await login(page);
  await page.goto('/accounts/targets/new');
  await page.getByLabel('Target month (YYYYMM)').fill('203001');
  await page.getByLabel('Working days').fill('25');
  await page.getByRole('combobox', { name: 'Customer 1' }).click();
  await page.getByRole('combobox', { name: 'Search customers' }).fill('102-04');
  await page
    .getByRole('option', { name: /102-04/ })
    .first()
    .click();
  await page.getByLabel('Target (t)').fill('500');
  await page.getByLabel('Special (t)').fill('650');
  await page.screenshot({ path: `${SHOTS}/46-target-new.png`, fullPage: true });
  await page.getByRole('button', { name: 'Save target' }).click();
  await expect(page.getByRole('heading', { level: 1, name: /^Target \d+ · 203001/ })).toBeVisible();
  await expect(page.getByText('0.000 of 500.000 t')).toBeVisible();
  // BR-INC-06: nothing earned yet; posted after the month
  await expect(page.getByText(/Earned so far/)).toBeVisible();
  await page.screenshot({ path: `${SHOTS}/47-target-achievement.png`, fullPage: true });
  await page.goto('/accounts/targets?view=slabs');
  await expect(page.getByRole('button', { name: 'New slab sheet' })).toBeVisible();
});

test('BR-INC-07: deal sheet with product slabs → sheet page earned so far', async ({ page }) => {
  await login(page);
  await page.goto('/accounts/deal-incentives/new');
  await page.getByLabel('Valid from').fill('2030-01-01');
  await page.getByLabel('Valid to').fill('2030-01-31');
  await page.getByLabel('Product', { exact: true }).click();
  await page.getByRole('option', { name: /^OPC/ }).first().click();
  await page.getByLabel('Net collection from (Rs)').fill('5000000');
  await page.getByLabel('Rs per bag').fill('20');
  await page.getByRole('button', { name: 'Add slab' }).click();
  await page.getByLabel('Net collection from (Rs)').nth(1).fill('10000000');
  await page.getByLabel('Rs per bag').nth(1).fill('30');
  await page.screenshot({ path: `${SHOTS}/48-deal-sheet-new.png`, fullPage: true });
  await page.getByRole('button', { name: 'Save deal sheet' }).click();
  await expect(
    page.getByRole('heading', { level: 1, name: /^Deal sheet DIN \d+ · 01-01-2030 – 31-01-2030/ }),
  ).toBeVisible();
  await expect(page.getByText('Rs 30.00/bag')).toBeVisible();
  await expect(page.getByText('Earned so far', { exact: true })).toBeVisible();
  await page.screenshot({ path: `${SHOTS}/49-deal-sheet.png`, fullPage: true });
});

test('BR-INC-09: weekly collection slab sheet → week page with search', async ({ page }) => {
  await login(page);
  await page.goto('/accounts/collection-incentives/slabs/new');
  await page.getByLabel('Valid from').fill('2026-12-07');
  await page.getByLabel('Collection from (Rs)').fill('5000000');
  await page.getByLabel('To (Rs, empty = and above)').fill('9999999.99');
  await page.getByLabel('Incentive (Rs)').fill('50000');
  await page.getByRole('button', { name: 'Add slab' }).click();
  await page.getByLabel('Collection from (Rs)').nth(1).fill('10000000');
  await page.getByLabel('Incentive (Rs)').nth(1).fill('120000');
  await page.screenshot({ path: `${SHOTS}/50-collection-slabs-new.png`, fullPage: true });
  await page.getByRole('button', { name: 'Save slab sheet' }).click();
  await expect(
    page.getByRole('heading', { level: 1, name: 'Collection incentives' }),
  ).toBeVisible();
  await page.goto('/accounts/collection-incentives?from=2026-12-07&to=2026-12-13');
  await expect(page.getByText(/^07-12-2026 – 13-12-2026/)).toBeVisible();
  await expect(page.getByText('Rs 120,000.00').first()).toBeVisible();
  await expect(page.getByLabel('Search customers')).toBeVisible();
  await page.screenshot({ path: `${SHOTS}/51-collection-week.png`, fullPage: true });
});
