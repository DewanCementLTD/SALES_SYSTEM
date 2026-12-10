// Collection (deal) incentive runs (BR-INC-03/04). SALES_NEW, rolled back.
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { Client, buildTestApp, createUser } from '../../../test/helpers/app.js';

/** @type {Awaited<ReturnType<typeof buildTestApp>>} */
let t;
beforeEach(async () => {
  t = await buildTestApp();
  t.clock.set('2026-12-10T05:00:00Z');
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
const PERIOD = { dateFrom: '2026-12-01', dateTo: '2026-12-09' };

describe('collection incentive runs (BR-INC-04)', () => {
  it('collection from verified BRVs less returns, run → commit → credit notes 011, no double pay', async () => {
    const fin = await as({ 1: ['FINANCE'] });
    const fin2 = await as({ 1: ['FINANCE'] });
    const mk = await as({ 1: ['SALES_MANAGER', 'FINANCE_MANAGER'] });
    const q = `/api/v1/collection-incentives/collections?dateFrom=${PERIOD.dateFrom}&dateTo=${PERIOD.dateTo}`;
    const before = (await mk.get(q)).json().items.find((x) => x.customerCode === CUST);
    const base = Number(before?.collection ?? 0);

    // two cheques of 25,000,000 in the period: one bounces in the period
    const paid = [];
    for (const no of ['771001', '771002']) {
      const b = (
        await fin.post('/api/v1/brv', {
          brnch: 1,
          brvDate: '2026-12-05',
          customerCode: CUST,
          instCode: 'C',
          chequeNo: no,
          depositAccount: 'HBL',
          amount: '25000000',
        })
      ).json();
      const v = await fin2.post(
        `/api/v1/brv/1/${b.receiptNo}/verify`,
        { method: 'PHONE', bankRef: 'HBL call' },
        ifm(b.rowVer),
      );
      expect(v.statusCode, v.body).toBe(200);
      paid.push(v.json());
    }
    const bounce = await fin2.post(
      `/api/v1/brv/1/${paid[1].receiptNo}/bounce`,
      { reason: 'Insufficient funds per bank', returnDate: '2026-12-08' },
      ifm(paid[1].rowVer),
    );
    expect(bounce.statusCode, bounce.body).toBe(200);
    const now = (await mk.get(q)).json().items.find((x) => x.customerCode === CUST);
    expect(Number(now.collection) - base).toBe(50000000);
    expect(Number(now.returns)).toBeGreaterThanOrEqual(25000000);

    const line = { customerCode: CUST, bookingRate: '25100', ratePerTon: '700' };
    let r = await mk.post('/api/v1/collection-incentives', {
      ...PERIOD,
      lines: [{ ...line, adjustment: '1000000', remarks: 'Old cheque of November' }],
    });
    expect(r.statusCode, r.body).toBe(201);
    let run = r.json();
    const l = run.lines[0];
    const net = Number(now.collection) - Number(now.returns) - 1000000;
    expect(Number(l.net)).toBe(net);
    expect(l.qty).toBe((net / 25100).toFixed(2));
    expect(Number(l.amount)).toBe(Math.round((net / 25100) * 700));
    expect(run).toMatchObject({ status: 'DRAFT', dateFrom: '2026-12-01' });

    r = await mk.post(`/api/v1/collection-incentives/1/${run.runNo}/commit`, {}, ifm(run.rowVer));
    expect(r.statusCode, r.body).toBe(200);
    run = r.json();
    expect(run.status).toBe('COMMITTED');
    const note = (await mk.get(`/api/v1/notes/1/C/${run.lines[0].noteSrlNo}`)).json();
    expect(note).toMatchObject({
      noteType: '011',
      status: 'DRAFT',
      customerCode: CUST,
      net: l.amount,
      collectionAmount: l.net,
      incentiveQty: l.qty,
      sourceRun: `CIN ${run.runNo}`,
    });
    expect(note.remarks).toMatch(/^INCNTV ON COLLECTION 1 DEC TO 9 DEC QTY [\d,.]+ @ 700/);

    // BR-INC-03: the dealer is not paid twice for an overlapping period
    r = await mk.post('/api/v1/collection-incentives', {
      dateFrom: '2026-12-09',
      dateTo: '2026-12-09',
      lines: [line],
    });
    expect(r.json().ruleId).toBe('BR-INC-03');

    // a draft run can be cancelled; a committed one cannot
    const other = (
      await mk.post('/api/v1/collection-incentives', {
        dateFrom: '2026-11-23',
        dateTo: '2026-11-30',
        lines: [line],
      })
    ).json();
    r = await mk.post(
      `/api/v1/collection-incentives/1/${other.runNo}/cancel`,
      { reason: 'Entered for the wrong week' },
      ifm(other.rowVer),
    );
    expect(r.json().status).toBe('CANCELLED');
    r = await mk.post(
      `/api/v1/collection-incentives/1/${run.runNo}/cancel`,
      { reason: 'Entered for the wrong week' },
      ifm(run.rowVer),
    );
    expect(r.statusCode).toBe(409);

    // the period cannot end in the future; branch scope
    expect(
      (
        await mk.post('/api/v1/collection-incentives', {
          dateFrom: '2026-12-01',
          dateTo: '2026-12-31',
          lines: [line],
        })
      ).json().ruleId,
    ).toBe('BR-INC-04');
    const isb = await as({ 2: ['SALES_MANAGER'] }, 2);
    expect((await isb.get(`/api/v1/collection-incentives/1/${run.runNo}`)).statusCode).toBe(403);
    expect(
      (await isb.get('/api/v1/collection-incentives')).json().items.every((x) => x.brnch === 2),
    ).toBe(true);
  });
});
