// Weekly collection incentive (BR-INC-09, BR-INC-08, BR-INC-03). SALES_NEW, rolled back.
import { weeklySlab } from '@dcl/shared';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { Client, buildTestApp, createUser } from '../../../test/helpers/app.js';

/** @type {Awaited<ReturnType<typeof buildTestApp>>} */
let t;
beforeEach(async () => {
  t = await buildTestApp();
  t.clock.set('2026-12-10T05:00:00Z'); // Thursday of the week 7–13 Dec 2026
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
const ifm = (v) => ({ headers: { 'if-match': `"${v}"` } });
const CUST = '199-294'; // IMRAN ASSOCIATES (Karachi)
const WEEK = '2026-12-07';

describe('weekly collection incentive (BR-INC-09)', () => {
  it('slab of the week, less sales tax and returns; pay selected customers once', async () => {
    const fin = await as({ 1: ['FINANCE'] });
    const fin2 = await as({ 1: ['FINANCE'] });
    const mk = await as({ 1: ['SALES_MANAGER', 'FINANCE_MANAGER'] });
    const url = `/api/v1/collection-periods/1?dateFrom=${WEEK}&dateTo=2026-12-13`;
    const payUrl = '/api/v1/collection-periods/1/pay';
    const range = { dateFrom: WEEK, dateTo: '2026-12-13' };
    const before = (await mk.get(url)).json();
    expect(before.dateTo).toBe('2026-12-13');
    const base = Number(
      before.lines.find((l) => l.customerCode === CUST && !l.noteSrlNo)?.net ?? 0,
    );

    const slabs = [
      { from: '10000000', to: '29999999.99', amount: '100000' },
      { from: '30000000', to: null, amount: '250000' },
    ];
    let r = await mk.post('/api/v1/collection-slabs', { validFrom: WEEK, slabs });
    expect(r.statusCode, r.body).toBe(201);
    const sheet = r.json();

    // 25M with 5M sales tax paid by the dealer (counts 20M), 3M bounced in the week (nets to 0)
    const brvs = [];
    for (const [no, amount, salesTax] of [
      ['772001', '25000000', '5000000'],
      ['772002', '3000000', null],
    ]) {
      const b = (
        await fin.post('/api/v1/brv', {
          brnch: 1,
          brvDate: '2026-12-08',
          customerCode: CUST,
          instCode: 'C',
          chequeNo: no,
          depositAccount: 'HBL',
          amount,
          salesTax,
        })
      ).json();
      const v = await fin2.post(
        `/api/v1/brv/1/${b.receiptNo}/verify`,
        { method: 'PHONE', bankRef: 'HBL call' },
        ifm(b.rowVer),
      );
      expect(v.statusCode, v.body).toBe(200);
      brvs.push(v.json());
    }
    r = await fin2.post(
      `/api/v1/brv/1/${brvs[1].receiptNo}/bounce`,
      { reason: 'Insufficient funds per bank', returnDate: '2026-12-09' },
      ifm(brvs[1].rowVer),
    );
    expect(r.statusCode, r.body).toBe(200);

    const net = base + 20000000;
    let week = (await mk.get(url)).json();
    expect(week.sheet.sheetNo).toBe(sheet.sheetNo);
    expect(week.over).toBe(false);
    const line = week.lines.find((l) => l.customerCode === CUST);
    expect(Number(line.net)).toBe(net);
    expect(line.amount).toBe(weeklySlab(String(net), slabs).amount);
    r = await mk.post(payUrl, { ...range, customers: [CUST] });
    expect(r.json().ruleId).toBe('BR-INC-09'); // week not over

    t.clock.set('2026-12-14T05:00:00Z');
    const fm = await as({ 1: ['SALES_MANAGER', 'FINANCE_MANAGER'] });
    r = await fm.post(payUrl, { ...range, customers: [CUST] });
    expect(r.statusCode, r.body).toBe(200);
    week = r.json();
    const paid = week.lines.find((l) => l.customerCode === CUST);
    expect(paid.noteSrlNo).toBeTruthy();
    const note = (await fm.get(`/api/v1/notes/1/C/${paid.noteSrlNo}`)).json();
    expect(note).toMatchObject({ status: 'POSTED', customerCode: CUST, net: paid.amount });

    // BR-INC-03: once per customer and week; a sheet paid on cannot be cancelled
    expect((await fm.post(payUrl, { ...range, customers: [CUST] })).json().ruleId).toBe(
      'BR-INC-03',
    );
    r = await fm.post(
      `/api/v1/collection-slabs/1/${sheet.sheetNo}/cancel`,
      { reason: 'Wrong slabs' },
      ifm(sheet.rowVer),
    );
    expect(r.json().ruleId).toBe('BR-INC-03');
    // an overlapping range shows the customer as paid; it cannot be paid again for those days
    const wide = (
      await fm.get('/api/v1/collection-periods/1?dateFrom=2026-12-01&dateTo=2026-12-13')
    ).json();
    expect(wide.lines.find((l) => l.customerCode === CUST).noteSrlNo).toBe(paid.noteSrlNo);
    expect(
      (
        await fm.post(payUrl, { dateFrom: '2026-12-01', dateTo: '2026-12-13', customers: [CUST] })
      ).json().ruleId,
    ).toBe('BR-INC-03');
    expect(
      (await fm.get('/api/v1/collection-periods/1?dateFrom=2026-12-09&dateTo=2026-12-08'))
        .statusCode,
    ).toBe(400);
    // branch scope
    const isb = await as({ 2: ['FINANCE_MANAGER'] }, 2);
    expect((await isb.get(url)).statusCode).toBe(403);
    expect(
      (await isb.get('/api/v1/collection-slabs')).json().items.every((x) => x.brnch === 2),
    ).toBe(true);
  });
});
