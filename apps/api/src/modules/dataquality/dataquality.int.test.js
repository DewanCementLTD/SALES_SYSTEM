// Data quality checks (TASKS P6-05, BR-DQ-*). SALES_NEW, rolled back.
import { writeFileSync } from 'node:fs';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { Client, buildTestApp, createUser } from '../../../test/helpers/app.js';

/** @type {Awaited<ReturnType<typeof buildTestApp>>} */
let t;
beforeEach(async () => {
  t = await buildTestApp();
  t.clock.set('2026-12-08T05:00:00Z');
});
afterEach(async () => {
  await t.close();
});

async function as(roles, brnch = 1) {
  const u = await createUser(t.db, { roles });
  const c = new Client(t.app);
  await c.login(u.usrid, u.password, { brnch });
  return c;
}

describe('data quality (P6-05)', () => {
  it('BR-DQ-01/02: a bad CNIC and a far-future date are listed', async () => {
    await t.db.withTx(async (tx) => {
      await tx.exec(
        `UPDATE CUSTOMER_INFO SET CNIC = '12345' WHERE BRNCH = 1 AND CUSTOMER_CODE = '102-04'`,
      );
      await tx.exec(
        `UPDATE CASH_CHEQUE_RECEIPTS SET CHEQUE_DATE = DATE '2099-01-01'
          WHERE BRNCH = 1 AND RECEIPT_NO = (SELECT MAX(RECEIPT_NO) FROM CASH_CHEQUE_RECEIPTS WHERE BRNCH = 1)`,
      );
    });
    const au = await as({ 1: ['AUDITOR'], 2: ['AUDITOR'] });
    const sum = await au.get('/api/v1/data-quality?brnch=all');
    expect(sum.statusCode, sum.body).toBe(200);
    const byId = Object.fromEntries(sum.json().checks.map((c) => [c.id, c]));
    expect(Object.keys(byId)).toContain('cust-dup-name');
    expect(byId['cust-cnic'].count).toBeGreaterThan(0);
    if (process.env.DQ_OUT)
      writeFileSync(
        process.env.DQ_OUT,
        JSON.stringify(sum.json().checks.map((c) => [c.id, c.byBranch])),
      );

    const cnic = (await au.get('/api/v1/data-quality/cust-cnic?brnch=1&pageSize=10000')).json();
    expect(cnic.items.find((r) => r.key === '102-04')).toMatchObject({
      brnch: 1,
      field: 'CNIC',
      value: '12345',
      problem: 'CNIC must have 13 digits',
      link: '/customers/1/102-04',
    });
    const dates = (await au.get('/api/v1/data-quality/doc-dates?brnch=1&pageSize=10000')).json();
    expect(
      dates.items.some(
        (r) => r.field === 'CASH_CHEQUE_RECEIPTS.CHEQUE_DATE' && r.value === '2099-01-01',
      ),
    ).toBe(true);
  });

  it('permission and branch scope', async () => {
    const mk = await as({ 1: ['MARKETING'] });
    expect((await mk.get('/api/v1/data-quality')).statusCode).toBe(403);
    const au = await as({ 1: ['AUDITOR'] });
    expect((await au.get('/api/v1/data-quality?brnch=2')).statusCode).toBe(403);
    expect((await au.get('/api/v1/data-quality/nope')).statusCode).toBe(400);
  });
});
