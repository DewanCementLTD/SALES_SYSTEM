// Report framework + R1 / R13 ledgers (TASKS P5-01/02). SALES_NEW, rolled back.
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { dec, invoiceTax } from '@dcl/shared';
import { Client, buildTestApp, createUser } from '../../../test/helpers/app.js';
import * as ledger from '../ledger/service.js';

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

const row = (customerCode, ledgerType, entryDate, docType, docNo, side, amount, narration) => ({
  brnch: 1,
  customerCode,
  ledgerType,
  entryDate,
  docType,
  docNo,
  entryKind: side === 'debit' ? (docType === 'INV' ? 'SALE' : 'ISSUE') : 'RECEIPT',
  narration,
  [side]: amount,
});

/** 912-351: opening 100,000 Dr on 31 Oct, DO 854,000 Dr, BRV 500,000 Cr in Nov; 102-04: BRV only. */
async function seed() {
  await t.db.withTx((tx) =>
    ledger.post(tx, { usrid: 'test', now: t.clock.now() }, [
      row(
        '912-351',
        'DO',
        '2026-10-31',
        'DO',
        '22799000009',
        'debit',
        '100000',
        'DO # 22799000009',
      ),
      row(
        '912-351',
        'DO',
        '2026-11-05',
        'DO',
        '22799000010',
        'debit',
        '854000',
        'DO # 22799000010 · 35.000 t @ 24,400.00',
      ),
      row(
        '912-351',
        'DO',
        '2026-11-20',
        'BRV',
        '227009001',
        'credit',
        '500000',
        'BRV # 227009001 · IBFT · MBL',
      ),
      row('102-04', 'DO', '2026-11-21', 'BRV', '227009002', 'credit', '25000', 'BRV # 227009002'),
      row(
        '912-351',
        'DC',
        '2026-11-25',
        'INV',
        '8445',
        'debit',
        '850000',
        'DC # 175002 · INV # 8445',
      ),
    ]),
  );
}

describe('reports (P5-01/02)', () => {
  it('R1: opening, lines with running amount, totals, closing per customer (BR-LED sign: debit positive)', async () => {
    await seed();
    const mkt = await as({ 1: ['MARKETING'] });
    let r = await mkt.get('/api/v1/reports/r1?from=2026-11-01&to=2026-11-30&customer=912-351');
    expect(r.statusCode, r.body).toBe(200);
    const doc = r.json();
    expect(doc).toMatchObject({ code: 'r1', legacyCode: 'CLDOB', branches: [1] });
    expect(doc.paramText).toBe('01-11-2026 to 30-11-2026 · customer 912-351 · Karachi');
    const g = doc.groups[0];
    expect(g.title).toMatch(/^912-351 /);
    expect(g.opening).toMatchObject({ running: '100000.00' });
    expect(g.rows.map((x) => [x.srl, x.date, x.docNo, x.debit, x.credit, x.running])).toEqual([
      [1, '2026-11-05', 'DO 22799000010', '854000.00', null, '954000.00'],
      [2, '2026-11-20', 'BRV 227009001', null, '500000.00', '454000.00'],
    ]);
    expect(g.totals).toMatchObject({ debit: '854000.00', credit: '500000.00' });
    expect(g.closing).toMatchObject({ running: '454000.00' });

    // all customers: the two with movement (others only if they have an opening balance)
    r = await mkt.get('/api/v1/reports/r1?from=2026-11-01&to=2026-11-30');
    const all = r.json();
    const mine = all.groups.filter((x) => /^(912-351|102-04) /.test(x.title));
    expect(mine.map((x) => [x.title.slice(0, 7), x.closing.running])).toEqual([
      ['102-04 ', '-25000.00'],
      ['912-351', '454000.00'],
    ]);

    // R13 uses the DC ledger
    r = await mkt.get('/api/v1/reports/r13?from=2026-11-01&to=2026-11-30&customer=912-351');
    expect(r.json().groups[0].rows.map((x) => [x.docNo, x.debit])).toEqual([
      ['INV 8445', '850000.00'],
    ]);
  });

  it('permissions: report.<code>, merge needs report.merge_branches, export queues a job of my own; unbuilt → 409', async () => {
    const plant = await as({ 1: ['PLANT_MANAGER'] }); // no report.r1
    expect((await plant.get('/api/v1/reports/r1?from=2026-11-01&to=2026-11-30')).statusCode).toBe(
      403,
    );
    const mkt = await as({ 1: ['MARKETING'], 2: ['MARKETING'] });
    expect(
      (await mkt.get('/api/v1/reports/r1?from=2026-11-01&to=2026-11-30&brnch=all')).statusCode,
    ).toBe(403);
    expect((await mkt.get('/api/v1/reports/r1?from=2026-11-30&to=2026-11-01')).statusCode).toBe(
      400,
    );
    const fm = await as({ 1: ['FINANCE_MANAGER'], 2: ['FINANCE_MANAGER'] });
    let r = await fm.get(
      '/api/v1/reports/r1?from=2026-11-01&to=2026-11-30&brnch=all&customer=912-351',
    );
    expect(r.statusCode, r.body).toBe(200);
    expect(r.json().branches).toEqual([1, 2]);
    expect((await fm.get('/api/v1/reports/r5?from=2026-11-01&to=2026-11-30')).statusCode).toBe(409);

    const list = (await mkt.get('/api/v1/reports')).json();
    expect(list.items.find((x) => x.code === 'r1')).toMatchObject({
      built: true,
      allowed: true,
      canExport: true,
    });
    expect(list.items.find((x) => x.code === 'r5')).toMatchObject({ built: false, allowed: false });

    r = await mkt.post('/api/v1/reports/r1/render', {
      format: 'xlsx',
      params: { from: '2026-11-01', to: '2026-11-30' },
    });
    expect(r.statusCode, r.body).toBe(202);
    const { jobId } = r.json();
    const job = await t.db.read((tx) =>
      tx.one(
        `SELECT EVENT_TYPE, CHANNEL, STATUS, PAYLOAD FROM NOTIFICATION_OUTBOX WHERE AGGREGATE_TYPE = 'REPORT_JOB' AND AGGREGATE_KEY LIKE :k`,
        { k: `%|${jobId}` },
      ),
    );
    expect(job).toMatchObject({ EVENT_TYPE: 'EXCEL_REPORT', CHANNEL: 'JOB', STATUS: 'PENDING' });
    expect(JSON.parse(job.PAYLOAD).report).toMatchObject({
      code: 'r1',
      branches: [1],
      format: 'xlsx',
    });
    expect((await mkt.get(`/api/v1/jobs/${jobId}`)).json()).toEqual({
      status: 'PENDING',
      attId: null,
      error: null,
    });
    expect((await fm.get(`/api/v1/jobs/${jobId}`)).statusCode).toBe(404); // not my job
  });
});

/** November invoices via the tax calculator: 912-351 OPC ×2 + OPCB, 102-04 SRC, one cancelled, one in December. */
async function seedInvoices() {
  await t.db.withTx(async (tx) => {
    const gp = await tx.nextId('SEQ_GATE_PASS');
    const now = t.clock.now();
    await tx.exec(
      `INSERT INTO GATE_PASS (GP_ID, BRNCH, COMPC, STATUS, ROUTE, PACKING_TYPE, VEHICLE_NO, GATE_IN_ON,
         GATE_IN_BY, CREATED_ON, ROW_VER)
       VALUES (:gp, 1, 1, 'EXITED', 'DO', 'BAG', 'TKN-1', :now, 'test', :now, 1)`,
      { gp, now },
    );
    let no = 99980000;
    for (const [cust, prod, qty, mrp, rate, status, day] of [
      ['912-351', 'OPC', '35', '30272', '24300', 'FBR_ACCEPTED', '2026-11-03'],
      ['912-351', 'OPC', '20.5', '30272', '24400', 'FINAL', '2026-11-10'],
      ['912-351', 'OPCB', '40', '23703', '21000', 'FINAL', '2026-11-12'],
      ['102-04', 'SRC', '15', '30272', '24900', 'FINAL', '2026-11-20'],
      ['102-04', 'SRC', '50', '30272', '24900', 'CANCELLED', '2026-11-21'],
      ['102-04', 'SRC', '70', '30272', '24900', 'FINAL', '2026-12-01'], // after the range
    ]) {
      no += 1;
      const x = invoiceTax({
        qtyTon: qty,
        mrpPerTon: mrp,
        stPct: '18',
        fedPerTon: '4000',
        ratePerTon: rate,
      });
      await tx.exec(
        `INSERT INTO SALES_INVOICE (INVOICE_ID, BRNCH, COMPC, INVOICE_YEAR, INVOICE_NO, INVOICE_DATE, STATUS,
           GP_ID, SRC_KIND, CUSTOMER_CODE, PRODUCT_CODE, QTY_BASIS, QTY_TON, RATE_INCL, RETAIL_VALUE_EXCL,
           FED_PER_TON, FED_AMT, RETAIL_VALUE, ST_PCT, ST_AMT, FURTHER_TAX_PCT, FURTHER_TAX_AMT, MARKET_VALUE,
           SALE_PROCEEDS, VALUE_EXCL, RATE_EXCL, WHT_PCT, WHT_AMT, TOTAL_COLLECTABLE, CREATED_BY, CREATED_ON,
           ROW_VER)
         VALUES (SEQ_SALES_INVOICE.NEXTVAL, 1, 1, 2027, :no, :d, :st, :gp, 'DC', :c, :p, 'NET_WEIGHT', :q,
           :rate, :rx, 4000, :fed, :rv, 18, :sta, 0, 0, :mv, :sp, :vx, :rex, 0, 0, :sp, 'test', :now, 1)`,
        {
          no,
          d: new Date(`${day}T10:00:00+05:00`),
          st: status,
          gp,
          c: cust,
          p: prod,
          q: qty,
          rate,
          rx: x.retailExcl,
          fed: x.fed,
          rv: x.retailValue,
          sta: x.salesTax,
          mv: x.taxInclusiveValue,
          sp: x.saleProceeds,
          vx: x.valueExcl,
          rex: x.rateExclPerTon,
          now,
        },
      );
    }
  });
}

describe('reports R2, R3, R9 (P5-03)', () => {
  it('R2 / R3 group by product type with FED and sales tax per ton; R9 by customer; R3 total = R9 total', async () => {
    await seedInvoices();
    const fm = await as({ 1: ['FINANCE_MANAGER'] });
    const q = '?from=2026-11-01&to=2026-11-30';

    let r = await fm.get(`/api/v1/reports/r3${q}`);
    expect(r.statusCode, r.body).toBe(200);
    const r3 = r.json();
    const types = r3.groups.map((g) => g.title);
    expect(types).toEqual(['Local Bulk', 'Local']); // PRODUCT_TYPE order (B before L)
    const opc = r3.groups[1].rows.find((x) => x.product.startsWith('OPC '));
    // 35 t @ 24,300 + 20.5 t @ 24,400 = 850,500 + 500,200; FED 4,000 / t; ST 4,617.76 / t
    expect(opc).toMatchObject({
      qty: '55.500',
      fed: '222000.00',
      salesTax: '256285.68',
      total: '1350700.00',
      fedPerTon: '4000.00',
      stPerTon: '4617.76',
    });
    expect(dec(opc.valueExFed).plus(opc.fed).plus(opc.salesTax).toFixed(2)).toBe(opc.total);
    expect(r3.totals).toMatchObject({ qty: '110.500', total: '2564200.00' }); // cancelled + December out

    r = await fm.get(`/api/v1/reports/r2${q}`);
    const r2 = r.json();
    const opc2 = r2.groups[1].rows.find((x) => x.product.startsWith('OPC '));
    // retail: MRP 30,272 × 55.5 = 1,680,096; same FED and sales tax as R3
    expect(opc2).toMatchObject({
      qty: '55.500',
      fed: '222000.00',
      salesTax: '256285.68',
      rate: '30272.00',
    });
    expect(dec(opc2.valueIncFed).plus(opc2.salesTax).toFixed(2)).toBe(opc2.total);

    r = await fm.get(`/api/v1/reports/r9${q}`);
    expect(r.statusCode, r.body).toBe(200);
    const r9 = r.json();
    const g = r9.groups.find((x) => x.title.startsWith('912-351'));
    expect(g.rows.map((x) => [x.product.split(' ')[0], x.qty, x.amount, x.avg])).toEqual([
      ['OPC', '55.500', '1350700.00', '24336.94'],
      ['OPCB', '40.000', '840000.00', '21000.00'],
    ]);
    expect(g.totals).toMatchObject({ qty: '95.500', amount: '2190700.00' });
    expect(r9.totals.amount).toBe(r3.totals.total); // spec R3: grand total = R9 total
    expect(r9.totals.qty).toBe(r3.totals.qty);

    // customer range keeps only 102-04
    r = await fm.get(`/api/v1/reports/r9${q}&customerFrom=100-00&customerTo=199-99`);
    expect(r.json().groups.map((x) => x.title.slice(0, 6))).toEqual(['102-04']);
    expect(r.json().paramText).toContain('customers 100-00 to 199-99');
    expect(
      (await fm.get(`/api/v1/reports/r9${q}&customerFrom=500&customerTo=100`)).statusCode,
    ).toBe(400);
  });
});

/** December BRVs: online UBL002 (UB1) ×2 days, cheque at MZB (MB) not cleared, cleared cheque, bounced, entered. */
async function seedBrvs() {
  await t.db.withTx(async (tx) => {
    for (const [no, day, cust, inst, bank, status, amount] of [
      [2099120001, '2026-12-01', '912-351', 'N', 'UBL002', 'VERIFIED', '500000'],
      [2099120002, '2026-12-01', '102-04', 'C', 'MZB', 'VERIFIED', '250000'],
      [2099120003, '2026-12-02', '912-351', 'C', 'UBL002', 'CLEARED', '100000'],
      [2099120004, '2026-12-02', '912-351', 'N', 'MZB', 'VERIFIED', '75000.50'],
      [2099120005, '2026-12-02', '912-351', 'C', 'MZB', 'BOUNCED', '999999'],
      [2099120006, '2026-12-02', '102-04', 'N', 'MZB', 'ENTERED', '888888'],
    ])
      await tx.exec(
        `INSERT INTO CASH_CHEQUE_RECEIPTS (RECEIPT_NO, CASH_CHEQ_CD, BRNCH, COMPC, CR_DATE, CUSTOMER_CODE,
           INST_CODE, BANK, CHEQUE_NO, AMOUNT, DOC_STATUS, ROW_VER)
         VALUES (:no, 'Q', 1, 1, :d, :c, :i, :bk, :chq, :amt, :st, 1)`,
        {
          no,
          d: new Date(`${day}T00:00:00+05:00`),
          c: cust,
          i: inst,
          bk: bank,
          chq: `CHQ ${no}`,
          amt: amount,
          st: status,
        },
      );
  });
}

describe('reports R4, R8 (P5-04)', () => {
  it('R4: online vs under clearance by date × bank short code, then bank wise; R8 by date with customer range', async () => {
    await seedBrvs();
    const fm = await as({ 1: ['FINANCE_MANAGER'] });
    const q = '?from=2026-12-01&to=2026-12-02';
    let r = await fm.get(`/api/v1/reports/r4${q}`);
    expect(r.statusCode, r.body).toBe(200);
    const r4 = r.json();
    expect(r4.columns.map((c) => c.header)).toEqual(['Date', 'MB', 'UB1', 'Total']);
    expect(r4.groups.map((g) => g.title)).toEqual(['Online', 'Under clearance', 'Bank wise']);
    expect(r4.groups[0].rows).toEqual([
      { date: '2026-12-01', b_UB1: '500000.00', total: '500000.00' },
      { date: '2026-12-02', b_MB: '75000.50', b_UB1: '100000.00', total: '175000.50' },
    ]);
    expect(r4.groups[1].rows).toEqual([
      { date: '2026-12-01', b_MB: '250000.00', total: '250000.00' },
    ]);
    expect(r4.groups[2].columns.map((c) => c.key)).toEqual(['bank', 'online', 'clearing', 'total']);
    expect(r4.groups[2].rows).toEqual([
      { bank: 'MB', online: '75000.50', clearing: '250000.00', total: '325000.50' },
      { bank: 'UB1', online: '600000.00', clearing: '0.00', total: '600000.00' },
    ]);
    expect(r4.groups[2].totals.total).toBe('925000.50'); // bounced and entered-only are out

    r = await fm.get(`/api/v1/reports/r8${q}`);
    expect(r.statusCode, r.body).toBe(200);
    const r8 = r.json();
    expect(r8.groups.map((g) => [g.title, g.rows.length, g.totals.amount])).toEqual([
      ['01-12-2026', 2, '750000.00'],
      ['02-12-2026', 2, '175000.50'],
    ]);
    expect(r8.groups[0].rows[0]).toMatchObject({
      receiptNo: '2099120001',
      bank: 'UNITED BANK LIMITED',
      chequeNo: 'CHQ 2099120001',
      instrument: 'N ONLINE TRANSFER',
      amount: '500000.00',
    });
    expect(r8.totals.amount).toBe('925000.50');
    r = await fm.get(`/api/v1/reports/r8${q}&customerFrom=900-00`);
    expect(r.json().totals.amount).toBe('675000.50');
  });
});
