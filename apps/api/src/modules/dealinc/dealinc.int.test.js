// Deal collection incentive (BR-INC-07, BR-INC-03). SALES_NEW, rolled back.
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { Client, buildTestApp, createUser } from '../../../test/helpers/app.js';
import { OC_STATUS_SQL } from '../oc/builder.js';
import { collectionsByProduct, runDueDealIncentives } from './service.js';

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
const CUST = '900-423'; // Karachi dealer with confirmed OPC and SRC OCs

describe('deal collection incentive (BR-INC-07)', () => {
  it('per product slabs, one slab only, collection through confirmed OCs; posted after the month, once', async () => {
    const fin = await as({ 1: ['FINANCE'] });
    const fin2 = await as({ 1: ['FINANCE'] });
    const mk = await as({ 1: ['SALES_MANAGER', 'FINANCE_MANAGER'] });
    const base = await t.db.read((tx) => collectionsByProduct(tx, 1, '2026-12-01', '2026-12-31'));
    expect(base.filter((x) => x.customerCode === CUST)).toEqual([]); // nothing of the dealer yet

    // the deal sheet of the month: one active sheet; a cancelled one makes room for a new one
    const sheet = {
      validFrom: '2026-12-01',
      validTo: '2026-12-31',
      remarks: 'December deal',
      products: [
        {
          productCode: 'OPC',
          slabs: [
            { minCollection: '1000000', ratePerBag: '20' },
            { minCollection: '2000000', ratePerBag: '30' },
          ],
        },
        {
          productCode: 'SRC',
          slabs: [{ minCollection: '1000000', ratePerBag: '40' }],
        },
      ],
    };
    // sheets entered on SALES_NEW for these dates would overlap (rolled back with the test)
    await t.db.withTx((tx) =>
      tx.exec(
        "UPDATE DEAL_INC_SHEET SET STATUS = 'CANCELLED' WHERE BRNCH = 1 AND STATUS = 'ACTIVE'",
      ),
    );
    let r = await mk.post('/api/v1/deal-incentives', sheet);
    expect(r.statusCode, r.body).toBe(201);
    const first = r.json();
    expect((await mk.post('/api/v1/deal-incentives', sheet)).statusCode).toBe(409);
    r = await mk.post(
      `/api/v1/deal-incentives/1/${first.sheetNo}/cancel`,
      { reason: 'Rates were wrong' },
      ifm(first.rowVer),
    );
    expect(r.json()).toMatchObject({ status: 'CANCELLED' });
    r = await mk.post('/api/v1/deal-incentives', sheet);
    expect(r.statusCode, r.body).toBe(201);
    const s = r.json();
    expect(s.products.map((p) => [p.productCode, p.slabs.length])).toEqual([
      ['OPC', 2],
      ['SRC', 1],
    ]);

    // BRVs of the dealer applied to its confirmed OCs: OPC 2.5M + 1M (bounces), SRC 1.5M with
    // 0.25M sales tax paid by the dealer himself → counts 1.25M (BR-INC-08)
    const ocs = await t.db.read((tx) =>
      tx.many(
        `SELECT o.PRODUCT_CODE, MIN(o.ORDER_NO) AS ORDER_NO FROM ORDER_CONFIRM o
          WHERE o.BRNCH = 1 AND o.CUSTOMER_CODE = :c AND ${OC_STATUS_SQL} IN ('CONFIRMED', 'CLOSED')
            AND o.PRODUCT_CODE IN ('OPC', 'SRC') GROUP BY o.PRODUCT_CODE`,
        { c: CUST },
      ),
    );
    const oc = Object.fromEntries(ocs.map((o) => [o.PRODUCT_CODE, o.ORDER_NO]));
    // the tons come from each OC's net booking price per ton
    for (const [p, price] of [
      ['OPC', 1000],
      ['SRC', 1250],
    ])
      await t.db.withTx((tx) =>
        tx.exec('UPDATE ORDER_CONFIRM SET NET_BOOK_PRICE = :p WHERE BRNCH = 1 AND ORDER_NO = :o', {
          p: price,
          o: oc[p],
        }),
      );
    const brvs = [];
    for (const [no, amount, product, salesTax] of [
      ['881001', '2500000', 'OPC'],
      ['881002', '1000000', 'OPC'],
      ['881003', '1500000', 'SRC', '250000'],
      ['881004', '9000000', null], // not applied to any OC: no product, does not count
    ]) {
      const b = (
        await fin.post('/api/v1/brv', {
          brnch: 1,
          brvDate: '2026-12-05',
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
      if (product)
        await t.db.withTx((tx) =>
          tx.exec(
            `INSERT INTO ORDER_CONFIRM_BRV (SERNO, ORDER_NO, RECEIPT_NO, CR_DATE, CASH_CHEQ_CD, AMOUNT, COMPC, BRNCH)
             VALUES (SEQ_OC_BRV.NEXTVAL, :o, :r, :d, 'Q', :a, 1, 1)`,
            { o: oc[product], r: b.receiptNo, d: new Date('2026-12-05T00:00:00+05:00'), a: amount },
          ),
        );
    }
    r = await fin2.post(
      `/api/v1/brv/1/${brvs[1].receiptNo}/bounce`,
      { reason: 'Insufficient funds per bank', returnDate: '2026-12-08' },
      ifm(brvs[1].rowVer),
    );
    expect(r.statusCode, r.body).toBe(200);

    // preview: OPC net 2.5M → only the 2M slab (30/bag) on 2,500 t = 50,000 bags; SRC 1.25M → 40/bag
    const url = `/api/v1/deal-incentives/1/${s.sheetNo}`;
    let got = (await mk.get(url)).json();
    const mine = got.preview.lines.filter((l) => l.customerCode === CUST);
    expect(
      mine.map((l) => [l.productCode, l.net, l.bookingRate, l.ratePerBag, l.bags, l.amount]),
    ).toEqual([
      ['OPC', '2500000.00', '1000.00', '30.00', '50000.00', '1500000.00'],
      ['SRC', '1250000.00', '1250.00', '40.00', '20000.00', '800000.00'],
    ]);
    r = await mk.post(`${url}/run`, {});
    expect(r.json().ruleId).toBe('BR-INC-07'); // the deal still runs

    // after the month the worker posts one credit note for the dealer
    const now = new Date('2027-01-01T05:00:00Z');
    t.clock.set(now.toISOString());
    expect(await runDueDealIncentives(t.db, { now })).toContainEqual({
      brnch: 1,
      sheetNo: s.sheetNo,
      ok: true,
    });
    const fm = await as({ 1: ['SALES_MANAGER', 'FINANCE_MANAGER'] }); // the clock moved on
    got = (await fm.get(url)).json();
    expect(got).toMatchObject({
      incentiveStatus: 'POSTED',
      incentiveRunOn: '2027-01-01',
      preview: null,
    });
    const paid = got.lines.filter((l) => l.customerCode === CUST);
    expect(paid.map((l) => [l.productCode, l.amount])).toEqual([
      ['OPC', '1500000.00'],
      ['SRC', '800000.00'],
    ]);
    expect(paid[0].noteSrlNo).toBe(paid[1].noteSrlNo);
    const note = (await fm.get(`/api/v1/notes/1/C/${paid[0].noteSrlNo}`)).json();
    expect(note).toMatchObject({
      status: 'POSTED',
      customerCode: CUST,
      net: '2300000.00',
      noteType: '011',
    });
    const cr = await t.db.read((tx) =>
      tx.one(
        `SELECT SUM(CREDIT) AS CR FROM CUSTOMER_LEDGER WHERE BRNCH = 1 AND DOC_TYPE = 'CN'
          AND DOC_NO = :n AND LEDGER_TYPE = 'DC'`,
        { n: paid[0].noteSrlNo },
      ),
    );
    expect(Number(cr.CR)).toBe(2300000);

    // BR-INC-03: once
    expect((await runDueDealIncentives(t.db, { now })).some((x) => x.sheetNo === s.sheetNo)).toBe(
      false,
    );
    expect((await fm.post(`${url}/run`, {})).json().ruleId).toBe('BR-INC-03');
    r = await fm.post(`${url}/cancel`, { reason: 'Too late now' }, ifm(got.rowVer));
    expect(r.json().ruleId).toBe('BR-INC-03');
    // branch scope
    const isb = await as({ 2: ['FINANCE_MANAGER'] }, 2);
    expect((await isb.get(url)).statusCode).toBe(403);
    expect(
      (await isb.get('/api/v1/deal-incentives')).json().items.every((x) => x.brnch === 2),
    ).toBe(true);
  });
});
