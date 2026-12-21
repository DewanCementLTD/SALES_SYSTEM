// Targets, achievement and slab sheets (TASKS P4-04; BR-INC-02). SALES_NEW, rolled back.
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { Client, buildTestApp, createUser } from '../../../test/helpers/app.js';

/** @type {Awaited<ReturnType<typeof buildTestApp>>} */
let t;
beforeEach(async () => {
  t = await buildTestApp();
  t.clock.set('2026-11-30T05:00:00Z');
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

/** Two Karachi cities and November invoices of 912-351 (1,700 t, 1,200 t to city A) and 102-04. */
async function seed() {
  return t.db.withTx(async (tx) => {
    const cities = (
      await tx.many(
        `SELECT LEGACY_CODE FROM GEO_HIERARCHY WHERE BRNCH = 1 AND GEO_LEVEL = 4
          AND REGEXP_LIKE(LEGACY_CODE, '^[0-9]+$') AND ROWNUM <= 2 ORDER BY LEGACY_CODE`,
      )
    ).map((r) => Number(r.LEGACY_CODE));
    const gp = await tx.nextId('SEQ_GATE_PASS');
    const now = t.clock.now();
    await tx.exec(
      `INSERT INTO GATE_PASS (GP_ID, BRNCH, COMPC, STATUS, ROUTE, PACKING_TYPE, VEHICLE_NO, GATE_IN_ON,
         GATE_IN_BY, CREATED_ON, ROW_VER)
       VALUES (:gp, 1, 1, 'EXITED', 'DO', 'BAG', 'TKN-1', :now, 'test', :now, 1)`,
      { gp, now },
    );
    let no = 99990100;
    for (const [cust, qty, city, status, day] of [
      ['912-351', 1200, cities[0], 'FBR_ACCEPTED', '2026-11-03'],
      ['912-351', 500, cities[1], 'FINAL', '2026-11-29'],
      ['912-351', 300, cities[0], 'CANCELLED', '2026-11-10'],
      ['912-351', 999, cities[0], 'FINAL', '2026-10-31'], // other month
      ['102-04', 35, cities[0], 'FINAL', '2026-11-15'],
    ]) {
      no += 1;
      await tx.exec(
        `INSERT INTO SALES_INVOICE (INVOICE_ID, BRNCH, COMPC, INVOICE_YEAR, INVOICE_NO, INVOICE_DATE, STATUS,
           GP_ID, SRC_KIND, CUSTOMER_CODE, PRODUCT_CODE, QTY_BASIS, QTY_TON, RATE_INCL, RETAIL_VALUE_EXCL,
           FED_PER_TON, FED_AMT, RETAIL_VALUE, ST_PCT, ST_AMT, FURTHER_TAX_PCT, FURTHER_TAX_AMT, MARKET_VALUE,
           SALE_PROCEEDS, VALUE_EXCL, RATE_EXCL, WHT_PCT, WHT_AMT, TOTAL_COLLECTABLE, DEST_AREA, CREATED_BY,
           CREATED_ON, ROW_VER)
         VALUES (SEQ_SALES_INVOICE.NEXTVAL, 1, 1, 2027, :no, :d, :st, :gp, 'DC', :c, 'OPC', 'NET_WEIGHT', :q,
           1, 1, 0, 0, 1, 18, 0, 0, 0, 1, 1, 1, 1, 0, 0, 1, :city, 'test', :now, 1)`,
        {
          no,
          d: new Date(`${day}T10:00:00+05:00`),
          st: status,
          gp,
          c: cust,
          q: qty,
          city: String(city),
          now,
        },
      );
    }
    return cities;
  });
}

describe('targets (P4-04)', () => {
  it('BR-INC-02: monthly target with customer and city lines; achievement from invoices (setting INVOICE); update adds, never deletes', async () => {
    const [a, b] = await seed();
    const sm = await as({ 1: ['SALES_MANAGER'] });
    const body = {
      month: '202611',
      date: '2026-10-31',
      workDays: 25,
      remarks: 'Target of Nov-2026',
      lines: [
        {
          customerCode: '912-351',
          qty: '2000',
          specialQty: '2600',
          areas: [
            { areaCd: a, qty: '1500' },
            { areaCd: b, qty: '500' },
          ],
        },
      ],
    };
    expect(
      (
        await sm.post('/api/v1/targets', {
          ...body,
          lines: [{ customerCode: '912-351', qty: '1', areas: [{ areaCd: 99999999, qty: '1' }] }],
        })
      ).json().ruleId,
    ).toBe('BR-INC-02');
    let r = await sm.post('/api/v1/targets', body);
    expect(r.statusCode, r.body).toBe(201);
    const tg = r.json();
    expect(tg).toMatchObject({
      month: '202611',
      qty: '2000.000',
      workDays: 25,
      customerCode: null,
    });
    expect(tg.lines[0]).toMatchObject({
      customerCode: '912-351',
      qty: '2000.000',
      specialQty: '2600.000',
    });
    expect(tg.lines[0].areas.map((x) => [x.areaCd, x.qty])).toEqual([
      [a, '1500.000'],
      [b, '500.000'],
    ]);
    expect((await sm.post('/api/v1/targets', body)).statusCode).toBe(409); // one per month

    await t.db.withTx((tx) =>
      tx.exec(
        `INSERT INTO APP_SETTING (BRNCH, SETTING_KEY, SETTING_VALUE, VALUE_TYPE, DESCR, UPDATED_BY, UPDATED_ON)
         VALUES (1, 'TARGET_ACHIEVEMENT_BASIS', 'INVOICE', 'STRING', 'test', 'test', SYSDATE)`,
      ),
    );

    r = await sm.get(`/api/v1/targets/1/${tg.serno}/achievement`);
    expect(r.statusCode, r.body).toBe(200);
    const ach = r.json();
    expect(ach).toMatchObject({
      from: '2026-11-01',
      to: '2026-11-30',
      basis: 'INVOICE',
      qty: '2000.000',
      achievedTon: '1700.000',
      pct: '85.0',
    });
    expect(ach.lines[0]).toMatchObject({
      achievedTon: '1700.000',
      pct: '85.0',
      pctSpecial: '65.4',
      pctAddition: null,
    });
    expect(ach.lines[0].areas.map((x) => [x.areaCd, x.achievedTon, x.pct])).toEqual([
      [a, '1200.000', '80.0'],
      [b, '500.000', '100.0'],
    ]);

    // update: change 912-351, add 102-04; lines not sent keep their figures
    r = await sm.put(`/api/v1/targets/1/${tg.serno}`, {
      date: '2026-10-31',
      workDays: 26,
      remarks: 'Revised',
      rowVer: tg.rowVer,
      lines: [
        { customerCode: '102-04', qty: '50' },
        { customerCode: '912-351', qty: '1800', areas: [{ areaCd: a, qty: '1300' }] },
      ],
    });
    expect(r.statusCode, r.body).toBe(200);
    const up = r.json();
    expect(up).toMatchObject({ qty: '1850.000', workDays: 26 });
    expect(up.lines.map((l) => [l.customerCode, l.qty])).toEqual([
      ['912-351', '1800.000'],
      ['102-04', '50.000'],
    ]);
    expect(up.lines[0].areas.map((x) => x.qty)).toEqual(['1300.000', '500.000']);
    expect(
      (
        await sm.put(`/api/v1/targets/1/${tg.serno}`, {
          ...body,
          month: undefined,
          rowVer: tg.rowVer,
        })
      ).statusCode,
    ).toBe(409);

    const mkt = await as({ 1: ['MARKETING'] }); // target.view only
    expect((await mkt.post('/api/v1/targets', { ...body, month: '202612' })).statusCode).toBe(403);
    expect(
      (await mkt.get('/api/v1/targets?month=202611')).json().items.map((x) => x.serno),
    ).toEqual([tg.serno]);
  });

  it('BR-INC-02: slab sheets by kind; legacy rows split into slabs', async () => {
    const sm = await as({ 1: ['SALES_MANAGER'] });
    const r = await sm.post('/api/v1/targets/slabs', {
      month: '202612',
      date: '2026-11-30',
      remarks: 'Approved by CFO',
      slabs: [
        { kind: 'NORMAL', pct: '75', amount: '100' },
        { kind: 'NORMAL', pct: '95', amount: '200' },
        { kind: 'ADDITION', pct: '100', amount: '200' },
      ],
    });
    expect(r.statusCode, r.body).toBe(201);
    expect(r.json()).toMatchObject({ month: '202612', remarks: 'Approved by CFO', warning: null });
    // BR-INC-06: a month without a target is saved with a warning (pays nothing until one exists)
    const lone = await sm.post('/api/v1/targets/slabs', {
      month: '203512',
      date: '2026-11-30',
      slabs: [{ kind: 'NORMAL', pct: '100', amount: '200' }],
    });
    expect(lone.statusCode, lone.body).toBe(201);
    expect(lone.json().warning).toMatch(/^No target exists for month 203512/);
    expect(r.json().slabs.map((x) => [x.kind, x.pct, x.amount])).toEqual([
      ['NORMAL', '75', '100'],
      ['NORMAL', '95', '200'],
      ['ADDITION', '100', '200'],
    ]);
    const isb = await as({ 2: ['SALES_MANAGER'] }, 2);
    const sheets = (await isb.get('/api/v1/targets/slabs')).json().items;
    expect(sheets.length).toBeGreaterThanOrEqual(19); // Hattar legacy sheets
    expect(sheets.find((x) => x.month === '202601').slabs).toContainEqual({
      kind: 'SPECIAL',
      pct: '95',
      amount: '200',
    });
  });
  it('BR-INC-02: by default achievement counts DOs issued in the month (not cancelled), per city', async () => {
    const [a, b] = await seed();
    const sm = await as({ 1: ['SALES_MANAGER'] });
    await t.db.withTx(async (tx) => {
      const geo = async (c) =>
        (
          await tx.one(
            `SELECT MIN(GEO_CODE) AS G FROM GEO_HIERARCHY WHERE BRNCH = 1 AND GEO_LEVEL = 4 AND LEGACY_CODE = :c`,
            { c: String(c) },
          )
        ).G;
      let no = 22799100000;
      for (const [qty, city, status, day] of [
        [800, a, 'ISSUED', '2030-02-05'],
        [300, b, 'DISPATCHED', '2030-02-28'],
        [200, a, 'CANCELLED', '2030-02-10'],
        [999, a, 'ISSUED', '2030-01-31'], // other month
      ]) {
        no += 1;
        await tx.exec(
          `INSERT INTO DELIVERY_ORDER (DEL_ORDER_NO, DO_TYPE, BRNCH, COMPC, YEAR, CUSTOMER_CODE, ORDER_NO, SR_NO,
             ORDER_DATE, SCHED_DATE, DO_QUANTITY, QTY_TYPE, NO_OF_BAGS, CANCEL_CODE, POST, DOC_STATUS, ROW_VER,
             DO_RATE, DO_VALUE, PRICE_CODE, PRODUCT_CODE, DISPATCHED_TON, QR_VER, CREATED_BY, CREATED_ON, DEST_GEO_CODE)
           VALUES (:n, 'OS', 1, 1, 2027, '912-351', 227000758, 1, :d, :d, :q, 'BAGS', 0, :cc, 'N', :st, 1,
             1, 1, 'MRMOSDDU03', 'OPC', 0, 1, 'test', :d, :g)`,
          {
            n: no,
            d: new Date(`${day}T10:00:00+05:00`),
            q: qty,
            cc: status === 'CANCELLED' ? 'Y' : 'N',
            st: status,
            g: await geo(city),
          },
        );
      }
    });
    const r = await sm.post('/api/v1/targets', {
      month: '203002',
      date: '2030-01-31',
      workDays: 24,
      lines: [
        {
          customerCode: '912-351',
          qty: '2000',
          areas: [
            { areaCd: a, qty: '1500' },
            { areaCd: b, qty: '500' },
          ],
        },
      ],
    });
    expect(r.statusCode, r.body).toBe(201);
    const ach = (await sm.get(`/api/v1/targets/1/${r.json().serno}/achievement`)).json();
    expect(ach).toMatchObject({ basis: 'DO', achievedTon: '1100.000', pct: '55.0' });
    expect(ach.lines[0].areas.map((x) => [x.areaCd, x.achievedTon, x.pct])).toEqual([
      [a, '800.000', '53.3'],
      [b, '300.000', '60.0'],
    ]);
  });
  it('BR-INC-06: after the month the worker posts the slab-sheet incentive (rate × all tons, targets added) to the ledger, once', async () => {
    t.clock.set('2026-08-15T05:00:00Z');
    const sm = await as({ 1: ['SALES_MANAGER', 'FINANCE_MANAGER'] });
    await t.db.withTx(async (tx) => {
      for (const [no, qty, day] of [
        [22799200001, 700, '2026-08-02'],
        [22799200002, 500, '2026-08-31'],
      ])
        await tx.exec(
          `INSERT INTO DELIVERY_ORDER (DEL_ORDER_NO, DO_TYPE, BRNCH, COMPC, YEAR, CUSTOMER_CODE, ORDER_NO, SR_NO,
             ORDER_DATE, SCHED_DATE, DO_QUANTITY, QTY_TYPE, NO_OF_BAGS, CANCEL_CODE, POST, DOC_STATUS, ROW_VER,
             DO_RATE, DO_VALUE, PRICE_CODE, PRODUCT_CODE, DISPATCHED_TON, QR_VER, CREATED_BY, CREATED_ON)
           VALUES (:n, 'OS', 1, 1, 2027, '912-351', 227000758, 1, :d, :d, :q, 'BAGS', 0, 'N', 'N', 'ISSUED', 1,
             1, 1, 'MRMOSDDU03', 'OPC', 0, 1, 'test', :d)`,
          { n: no, d: new Date(`${day}T10:00:00+05:00`), q: qty },
        );
    });
    let r = await sm.post('/api/v1/targets', {
      month: '202608',
      date: '2026-07-31',
      lines: [
        {
          customerCode: '912-351',
          qty: '1000',
          additionQty: '1100',
          specialQty: '2000',
        },
        { customerCode: '102-04', qty: '500' },
      ],
    });
    expect(r.statusCode, r.body).toBe(201);
    const tg = r.json();
    const url = `/api/v1/targets/1/${tg.serno}`;
    let ach = (await sm.get(`${url}/achievement`)).json();
    expect(ach).toMatchObject({ slabSheet: null, incentive: '0.00' }); // no slab sheet yet

    const slabs = (rows) =>
      sm.post('/api/v1/targets/slabs', { month: '202608', date: '2026-07-31', slabs: rows });
    expect((await slabs([{ kind: 'NORMAL', pct: '100', amount: '1' }])).statusCode).toBe(201);
    r = await slabs([
      { kind: 'NORMAL', pct: '100', amount: '100' },
      { kind: 'NORMAL', pct: '120', amount: '110' },
      { kind: 'ADDITION', pct: '100', amount: '150' },
      { kind: 'SPECIAL', pct: '100', amount: '200' },
    ]);
    expect(r.statusCode, r.body).toBe(201);
    const sheet = r.json().percId;

    // during the month: the incentive so far shows from the latest sheet, nothing is posted
    ach = (await sm.get(`${url}/achievement`)).json();
    // 1200 t: normal 120% → 110/t, addition 109.1% → 150/t, special 60% → nothing
    expect(ach.lines[0].incentive.tiers.map((x) => [x.tier, x.slabPct, x.amount])).toEqual([
      ['NORMAL', '120', '132000.00'],
      ['ADDITION', '100', '180000.00'],
    ]);
    expect(ach).toMatchObject({ slabSheet: sheet, incentive: '312000.00', incentiveStatus: null });
    r = await sm.post(`${url}/incentive`, {});
    expect(r.json().ruleId).toBe('BR-INC-06'); // month not over

    const now = new Date('2026-09-01T05:00:00Z');
    t.clock.set(now.toISOString());
    const fin = await as({ 1: ['SALES_MANAGER', 'FINANCE_MANAGER'] }); // the clock moved on
    // the date range lists every customer of the target; Accounts ticks who gets paid
    const list = (await fin.get('/api/v1/targets/incentives?dateFrom=2026-08-01&dateTo=2026-08-31'))
      .json()
      .items.filter((x) => x.serno === tg.serno);
    expect(list.map((x) => [x.customerCode, x.amount, x.monthOver, x.noteSrlNo])).toEqual([
      ['912-351', '312000.00', true, null],
      [list[1].customerCode, '0.00', true, null],
    ]);
    const pick = [{ brnch: 1, serno: tg.serno, customerCode: list[1].customerCode }];
    r = await fin.post('/api/v1/targets/incentives/pay', { items: pick });
    expect(r.json().ruleId, r.body).toBe('BR-INC-06'); // nothing earned
    pick[0].customerCode = '912-351';
    r = await fin.post('/api/v1/targets/incentives/pay', { items: pick });
    expect(r.json(), r.body).toEqual({ notes: 1 });
    ach = (await fin.get(`${url}/achievement`)).json();
    expect(ach).toMatchObject({ incentiveStatus: 'POSTED', incentiveRunOn: '2026-09-01' });
    const [l1, l2] = ach.lines;
    expect(l1).toMatchObject({ incentivePaid: '312000.00' });
    expect(l2).toMatchObject({ incentiveNoteSrlNo: null });
    const note = (await fin.get(`/api/v1/notes/1/C/${l1.incentiveNoteSrlNo}`)).json();
    expect(note).toMatchObject({
      status: 'POSTED',
      customerCode: '912-351',
      net: '312000.00',
      noteType: '008', // Karachi (migration 029)
    });
    const cr = await t.db.read((tx) =>
      tx.one(
        `SELECT SUM(CREDIT) AS CR FROM CUSTOMER_LEDGER WHERE BRNCH = 1 AND DOC_TYPE = 'CN'
          AND DOC_NO = :n AND LEDGER_TYPE = 'DC'`,
        { n: l1.incentiveNoteSrlNo },
      ),
    );
    expect(Number(cr.CR)).toBe(312000);

    // BR-INC-03: once worked out, never again and the target is closed
    r = await fin.post('/api/v1/targets/incentives/pay', { items: pick });
    expect(r.json().ruleId).toBe('BR-INC-03');
    expect((await fin.post(`${url}/incentive`, {})).json().ruleId).toBe('BR-INC-03');
    const cur = (await fin.get(url)).json();
    r = await fin.put(url, {
      date: '2026-07-31',
      rowVer: cur.rowVer,
      lines: [{ customerCode: '912-351', qty: '900' }],
    });
    expect(r.json().ruleId).toBe('BR-INC-03');
    r = await fin.post('/api/v1/targets/slabs', {
      month: '202608',
      date: '2026-08-31',
      slabs: [{ kind: 'NORMAL', pct: '100', amount: '999' }],
    });
    expect(r.json().ruleId).toBe('BR-INC-03'); // the paid month keeps its sheet
  });
});
