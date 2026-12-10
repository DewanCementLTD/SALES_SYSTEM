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
    expect((await fm.get('/api/v1/reports/r12?from=2026-11-01&to=2026-11-30')).statusCode).toBe(
      409,
    );

    const list = (await mkt.get('/api/v1/reports')).json();
    expect(list.items.find((x) => x.code === 'r1')).toMatchObject({
      built: true,
      allowed: true,
      canExport: true,
    });
    expect(list.items.find((x) => x.code === 'r12')).toMatchObject({
      built: false,
      allowed: false,
    });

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

/** BRVs in December 2099 (no real receipts there): online UBL002 (UB1) ×2 days, cheque at MZB (MB) not cleared, cleared cheque, bounced, entered. */
async function seedBrvs() {
  await t.db.withTx(async (tx) => {
    for (const [no, day, cust, inst, bank, status, amount] of [
      [2099120001, '2099-12-01', '912-351', 'N', 'UBL002', 'VERIFIED', '500000'],
      [2099120002, '2099-12-01', '102-04', 'C', 'MZB', 'VERIFIED', '250000'],
      [2099120003, '2099-12-02', '912-351', 'C', 'UBL002', 'CLEARED', '100000'],
      [2099120004, '2099-12-02', '912-351', 'N', 'MZB', 'VERIFIED', '75000.50'],
      [2099120005, '2099-12-02', '912-351', 'C', 'MZB', 'BOUNCED', '999999'],
      [2099120006, '2099-12-02', '102-04', 'N', 'MZB', 'ENTERED', '888888'],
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
    const q = '?from=2099-12-01&to=2099-12-02';
    let r = await fm.get(`/api/v1/reports/r4${q}`);
    expect(r.statusCode, r.body).toBe(200);
    const r4 = r.json();
    expect(r4.columns.map((c) => c.header)).toEqual(['Date', 'MB', 'UB1', 'Total']);
    expect(r4.groups.map((g) => g.title)).toEqual(['Online', 'Under clearance', 'Bank wise']);
    expect(r4.groups[0].rows).toEqual([
      { date: '2099-12-01', b_UB1: '500000.00', total: '500000.00' },
      { date: '2099-12-02', b_MB: '75000.50', b_UB1: '100000.00', total: '175000.50' },
    ]);
    expect(r4.groups[1].rows).toEqual([
      { date: '2099-12-01', b_MB: '250000.00', total: '250000.00' },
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
      ['01-12-2099', 2, '750000.00'],
      ['02-12-2099', 2, '175000.50'],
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

const lines = (doc) => Object.fromEntries(doc.groups[0].rows.map((r) => [r.line, r.amount]));
const diff = (after, before, key) =>
  dec(after[key] ?? 0)
    .minus(before[key] ?? 0)
    .toFixed(2);

describe('reports R5, R6, R7 (P5-05)', () => {
  it('R6: DC ledger lines by source (sales by product type, cash vs cheque, notes by type); closing = opening + lines; sale = R3', async () => {
    const fm = await as({ 1: ['FINANCE_MANAGER'] });
    const q = '?from=2026-11-01&to=2026-11-30';
    const before = lines((await fm.get(`/api/v1/reports/r6${q}`)).json());
    await seedInvoices();
    await seedBrvs();
    await t.db.withTx(async (tx) => {
      await tx.exec(
        `INSERT INTO CASH_CHEQUE_RECEIPTS (RECEIPT_NO, CASH_CHEQ_CD, BRNCH, COMPC, CR_DATE, CUSTOMER_CODE,
           INST_CODE, BANK, AMOUNT, DOC_STATUS, ROW_VER)
         VALUES (2099120007, 'Q', 1, 1, DATE '2026-11-10', '912-351', 'E', 'UBL002', 75000, 'VERIFIED', 1)`,
      );
      for (const [srl, type, amt] of [
        [99999001, '008', 30000],
        [99999002, '001', 1000],
        [99999003, '010', 2000],
      ])
        await tx.exec(
          `INSERT INTO CREDIT_NOTE (SRL_NO, DB_CR_DATE, CUSTOMER_CODE, DB_CR_CD, NOTE_TYPE, AMOUNT, COMPC, BRNCH,
             DOC_STATUS, ROW_VER)
           VALUES (:s, DATE '2027-01-15', '912-351', 'C', :t, :a, 1, 1, 'POSTED', 1)`,
          { s: srl, t: type, a: amt },
        );
      const dc = (docType, docNo, entryKind, side, amount, extra = {}) => ({
        brnch: 1,
        customerCode: '912-351',
        ledgerType: 'DC',
        entryDate: '2026-11-15',
        docType,
        docNo,
        entryKind,
        narration: `${docType} ${docNo}`,
        [side]: amount,
        ...extra,
      });
      await ledger.post(tx, { usrid: 'test', now: t.clock.now() }, [
        // the four November invoices of seedInvoices() that are not cancelled (R3 total 2,564,200)
        dc('INV', '99980001', 'SALE', 'debit', '850500', { docYear: 2027 }),
        dc('INV', '99980002', 'SALE', 'debit', '500200', { docYear: 2027 }),
        dc('INV', '99980003', 'SALE', 'debit', '840000', { docYear: 2027 }),
        dc('INV', '99980004', 'SALE', 'debit', '373500', { docYear: 2027 }),
        dc('INV', '99980001', 'WHT', 'debit', '850.50', { docYear: 2027 }),
        dc('BRV', '2099120001', 'RECEIPT', 'credit', '500000'),
        dc('BRV', '2099120007', 'RECEIPT', 'credit', '75000'),
        dc('BOUNCE', '2099120001', 'RETURN', 'debit', '20000'),
        dc('CN', '99999001', 'NOTE', 'credit', '30000'),
        dc('CN', '99999002', 'NOTE', 'credit', '1000'),
        dc('CN', '99999003', 'NOTE', 'credit', '2000'),
        dc('DN', '99999004', 'NOTE', 'debit', '5000'),
        dc('TRF', '99999005', 'TRANSFER_OUT', 'debit', '7000'),
        dc('TRF', '99999005', 'TRANSFER_IN', 'credit', '7000', { customerCode: '102-04' }),
      ]);
    });

    const r6 = (await fm.get(`/api/v1/reports/r6${q}`)).json();
    const after = lines(r6);
    const delta = (k) => diff(after, before, k);
    expect(delta('Sale – cement local')).toBe('2564200.00'); // OPC, OPCB (bulk), SRC
    expect(delta('Sale – cement export')).toBe('0.00');
    expect(delta('Withholding tax on invoices')).toBe('850.50');
    expect(delta('Cheque collection')).toBe('-500000.00');
    expect(delta('Cash collection')).toBe('-75000.00'); // instrument E (BRV_CASH_INSTRUMENTS)
    expect(delta('Cheque return')).toBe('20000.00');
    expect(delta('Incentive')).toBe('-30000.00'); // 008
    expect(delta('Freight subsidies')).toBe('-2000.00'); // 010
    expect(delta('Credit adjustment')).toBe('-1000.00'); // 001
    expect(delta('Debit adjustment')).toBe('5000.00');
    expect(after['Balance transfers between customers'] ?? '0.00').toBe('0.00'); // nets to zero
    const g = r6.groups[0];
    const sum = g.rows.reduce((a, r) => a.plus(r.amount), dec(g.opening.amount));
    expect(sum.toFixed(2)).toBe(g.closing.amount);
    expect(g.rows.find((r) => r.line === 'Incentive').account).toBe('6401010000');

    // spec cross-check: R6 sale during the period = R3 grand total = R9 total
    const r3 = (await fm.get(`/api/v1/reports/r3${q}`)).json();
    expect(diff(after, before, 'Sale – cement local')).toBe(r3.totals.total);

    // R5: posted credit notes by date
    const r5 = (await fm.get('/api/v1/reports/r5?from=2027-01-15&to=2027-01-15')).json();
    expect(r5.groups.map((x) => [x.title, x.totals.amount])).toEqual([['15-01-2027', '33000.00']]);
    expect(r5.groups[0].rows[0]).toMatchObject({
      adviceNo: '99999001',
      type: '008 INSENTIVE',
      amount: '30000.00',
    });
  });

  it('R7: receivable / advance from the DO ledger as on a date, S.D, groups by channel report group', async () => {
    const fm = await as({ 1: ['FINANCE_MANAGER'] });
    const q = '?asOf=2026-11-30';
    const row = (doc, code) =>
      doc.groups
        .flatMap((g) => g.rows.map((r) => ({ ...r, group: g.title })))
        .find((r) => r.customer.startsWith(`${code} `));
    const before = (await fm.get(`/api/v1/reports/r7${q}`)).json();
    const b1 = dec(row(before, '912-351')?.net ?? 0);
    const b2 = dec(row(before, '102-04')?.net ?? 0);
    await t.db.withTx(async (tx) => {
      await tx.exec(
        `UPDATE CHANNEL_DESC SET REPORT_GROUP = 'DEALER' WHERE BRNCH = 1 AND CHANNEL_CODE = '001'`,
      );
      await tx.exec(
        `INSERT INTO CREDIT_LIMITS (CUSTOMER_CODE, COMPC, BRNCH) SELECT '102-04', 1, 1 FROM DUAL
          WHERE NOT EXISTS (SELECT 1 FROM CREDIT_LIMITS WHERE BRNCH = 1 AND CUSTOMER_CODE = '102-04')`,
      );
      await tx.exec(
        `UPDATE CREDIT_LIMITS SET SECURITY = 50000 WHERE BRNCH = 1 AND CUSTOMER_CODE = '102-04'`,
      );
      const d = (customerCode, side, amount, entryDate) => ({
        brnch: 1,
        customerCode,
        ledgerType: 'DO',
        entryDate,
        docType: 'DO',
        docNo: `T${customerCode}${entryDate}`,
        entryKind: side === 'debit' ? 'ISSUE' : 'RECEIPT',
        narration: 'test',
        [side]: amount,
      });
      await ledger.post(tx, { usrid: 'test', now: t.clock.now() }, [
        d('912-351', 'debit', '900000000', '2026-11-20'),
        d('102-04', 'credit', '800000000', '2026-11-21'),
        d('102-04', 'credit', '5', '2026-12-01'), // after the date
      ]);
    });
    const r7 = (await fm.get(`/api/v1/reports/r7${q}`)).json();
    const a = row(r7, '912-351');
    const c = row(r7, '102-04');
    expect(a.group).toBe('Dealer');
    expect(dec(a.net).minus(b1).toFixed(2)).toBe('900000000.00');
    expect(a.advance).toBeNull();
    // advance in brackets (negative), S.D owed to the customer (negative), net = sum
    expect(c.receivable).toBeNull();
    expect(c.sd).toBe('-50000.00');
    expect(dec(c.net).minus(b2).toFixed(2)).toBe('-800050000.00');
    expect(dec(c.advance).plus(c.sd).toFixed(2)).toBe(c.net);
    // largest advance first, receivables after
    const dealer = r7.groups.find((g) => g.title === 'Dealer');
    expect(dealer.rows[0].customer).toMatch(/^102-04 /);
    expect(r7.paramText).toBe('As on 30-11-2026 · Karachi');
  });
});

describe('reports R10, R11 (P5-06)', () => {
  it('R10: open DOs as on a date with open tons × DO rate; dispatched and later DOs are out', async () => {
    const fm = await as({ 1: ['FINANCE_MANAGER'] });
    await t.db.withTx(async (tx) => {
      for (const [no, date, qty, disp] of [
        ['22799000021', '2026-11-05', 35, 10], // 25 t open
        ['22799000022', '2026-11-06', 15, 15], // fully dispatched
        ['22799000023', '2026-12-05', 20, 0], // after the date
      ])
        await tx.exec(
          `INSERT INTO DELIVERY_ORDER (DEL_ORDER_NO, DO_TYPE, BRNCH, COMPC, YEAR, CUSTOMER_CODE, ORDER_NO,
             SR_NO, ORDER_DATE, SCHED_DATE, DO_QUANTITY, QTY_TYPE, CANCEL_CODE, POST, DOC_STATUS, ROW_VER,
             DO_RATE, DO_VALUE, PRODUCT_CODE, DISPATCHED_TON, QR_VER, CREATED_BY, CREATED_ON)
           VALUES (:n, 'OS', 1, 1, 2027, '912-351', 227000758, 1, :d, :d, :q, 'TONS', 'N', 'N', :st, 1,
             24300, :v, 'OPC', :disp, 1, 'test', :d)`,
          {
            n: no,
            d: new Date(`${date}T00:00:00+05:00`),
            q: qty,
            v: qty * 24300,
            disp,
            st: disp >= qty ? 'DISPATCHED' : disp > 0 ? 'PARTLY_DISPATCHED' : 'ISSUED',
          },
        );
    });
    const r = await fm.get('/api/v1/reports/r10?asOf=2026-11-30&customer=912-351');
    expect(r.statusCode, r.body).toBe(200);
    const doc = r.json();
    const rows = doc.groups.flatMap((g) => g.rows);
    expect(rows.find((x) => x.doNo === 'OS 22799000021')).toMatchObject({
      qtyTon: '35.000',
      dispatchedTon: '10.000',
      openTon: '25.000',
      value: '607500.00',
    });
    expect(rows.some((x) => /2279900002[23]$/.test(x.doNo))).toBe(false);
    const sum = rows.reduce((s, x) => s.plus(x.value), dec(0));
    expect(doc.totals.value).toBe(sum.toFixed(2));
  });

  it('R11: permit area booking, its invoiced delivery memos, totals per permit and customer', async () => {
    const fm = await as({ 1: ['FINANCE_MANAGER'] });
    const PERMIT = '2799000002.1';
    await t.db.withTx(async (tx) => {
      const l = await tx.one(
        'SELECT NVL(MAX(LNKNO), 0) + 1 AS L FROM PERMIT_DTL_CITY WHERE BRNCH = 1',
      );
      const d = new Date('2026-11-10T00:00:00+05:00');
      await tx.exec(
        `INSERT INTO PERMIT_MST_CITY (PERMIT_NO, BRNCH, COMPC, PERMIT_DATE, CUSTOMER_CODE, QTY, PRODUCT_CODE,
           YEAR, DOC_STATUS, ROW_VER, PERMIT_VALUE, QR_VER, CREATED_BY, CREATED_ON)
         VALUES (:n, 1, 1, :d, '912-351', 40, 'OPC', 2027, 'PARTLY_DISPATCHED', 1, 972000, 1, 'test', :d)`,
        { n: PERMIT, d },
      );
      await tx.exec(
        `INSERT INTO PERMIT_DTL_CITY (PERMIT_NO, LNKNO, AREA_DOC, QTY, CUSTOMER_CODE, CRATE, AMOUNT, COMPC,
           BRNCH, DISPATCHED_TON, AREA_STATUS, ROW_VER)
         VALUES (:n, :l, '519', 40, '912-351', 24300, 972000, 1, 1, 12, 'OPEN', 1)`,
        { n: PERMIT, l: l.L },
      );
      // a legacy memo (no gate pass) of 12 t and a cancelled one that does not count
      for (const [no, cancel] of [
        [99000001, 'N'],
        [99000002, 'Y'],
      ])
        await tx.exec(
          `INSERT INTO FH_DELIVERY_MEMO (DM_NO, DM_DATE, DOC_NO, CUSTOMER_CODE, PRODUCT_CODE, DC_TYPE,
             SALES_TAX_TYPE, QUANTITY, RETAIL_PRICE, AREA_CODE, PACKING_TYPE, CANCEL_CODE, TRANSP_CODE,
             INVOICE_NO, INVOICE_DATE, YEAR, PERMIT_NO, BILTY, LNKNO, RATE_PERMIT, COMPC, BRNCH)
           VALUES (:no, :d, :no, '912-351', 'OPC', 'DM', 'U', 12, 24300, '519', 'BAG', :cx, '001',
             0, :d, 2027, :n, 4455, :l, 24300, 1, 1)`,
          { no, d: new Date('2026-11-12T00:00:00+05:00'), cx: cancel, n: PERMIT, l: l.L },
        );
    });
    const r = await fm.get('/api/v1/reports/r11?from=2026-11-10&to=2026-11-10&customer=912-351');
    expect(r.statusCode, r.body).toBe(200);
    const doc = r.json();
    const g = doc.groups.find((x) => x.title.startsWith('912-351'));
    const i = g.rows.findIndex((x) => x.permit === PERMIT);
    expect(g.rows[i]).toMatchObject({
      city: '519 Nawabshah',
      qty: '40.000',
      amount: '972000.00',
      dispatched: '12.000',
      balance: '28.000',
    });
    expect(g.rows[i + 1]).toMatchObject({
      permit: '  DM 99000001',
      bilty: '4455',
      dispatched: '12.000',
    });
    expect(g.rows[i + 2]).toMatchObject({ permit: `Permit ${PERMIT} total`, balance: '28.000' });
    expect(g.rows.some((x) => x.permit === '  DM 99000002')).toBe(false);
  });
});

describe('reports R14, R15 (BR-INC-05)', () => {
  /** Posted credit / debit notes of 912-351 in November 2026 with incentive figures. */
  async function seedIncentiveNotes() {
    await t.db.withTx(async (tx) => {
      let n = 99990100;
      for (const [kind, type, amt, cia, diq, tq] of [
        ['C', '011', '1452885', '50000000', '2075.55', null], // collection (deal) incentive
        ['C', '008', '24000', null, null, '40'], // target incentive
        ['C', '010', '10000', null, null, null], // freight
        ['D', '011', '100000', '3500000', '145.29', null], // part reversed
        ['C', '001', '777', null, null, null], // adjustment: not an incentive
      ]) {
        n += 1;
        await tx.exec(
          `INSERT INTO CREDIT_NOTE (SRL_NO, DB_CR_DATE, CUSTOMER_CODE, DB_CR_CD, NOTE_TYPE, AMOUNT,
             NET_AMOUNT, POST, COMPC, BRNCH, DOC_STATUS, ROW_VER, CREATED_BY, CREATED_ON,
             COLLECTION_INCENTIVE_AMOUNT, DEAL_INCENTIVE_QUANTITY, TARGET_QUANTITY)
           VALUES (:n, :d, '912-351', :k, :t, :a, :a, 'Y', 1, 1, 'POSTED', 1, 'test', :d, :cia, :diq, :tq)`,
          { n, d: new Date('2026-11-15T10:00:00+05:00'), k: kind, t: type, a: amt, cia, diq, tq },
        );
      }
    });
  }
  const nov = (doc) =>
    doc.groups
      .find((g) => g.title.startsWith('912-351'))
      ?.rows.find((r) => r.month === 'Nov-2026') ?? {};
  const d = (a, b, k) =>
    dec(a[k] ?? 0)
      .minus(dec(b[k] ?? 0))
      .toFixed(2);

  it('R14 per customer and month; R15 per month: dispatch, incentives by column, retention', async () => {
    const fm = await as({ 1: ['FINANCE_MANAGER'] });
    const q = '?from=2026-11-01&to=2026-11-30&customerFrom=912-351&customerTo=912-351';
    let r = await fm.get(`/api/v1/reports/r14${q}`);
    expect(r.statusCode, r.body).toBe(200);
    const before = nov(r.json());
    const r15Before = (await fm.get('/api/v1/reports/r15?from=2026-11-01&to=2026-11-30')).json();
    await seedInvoices();
    await seedIncentiveNotes();
    r = await fm.get(`/api/v1/reports/r14${q}`);
    const doc = r.json();
    expect(doc.columns.map((c) => c.key)).toContain('retention');
    const after = nov(doc);
    expect(d(after, before, 'qty')).toBe('95.50'); // 35 + 20.5 + 40
    expect(d(after, before, 'special')).toBe('1352885.00'); // 1,452,885 − 100,000 debit
    expect(d(after, before, 'target')).toBe('24000.00');
    expect(d(after, before, 'freight')).toBe('10000.00');
    expect(d(after, before, 'total')).toBe('1386885.00');
    const f = (k) => dec(after[k]);
    expect(after.retention).toBe(
      f('value')
        .minus(f('salesTax'))
        .minus(f('fed'))
        .minus(f('total'))
        .div(f('qty'))
        .toDecimalPlaces(2)
        .toFixed(2),
    );

    const r15 = (await fm.get('/api/v1/reports/r15?from=2026-11-01&to=2026-11-30')).json();
    const m = (doc2) => doc2.groups[0]?.rows.find((x) => x.month === 'Nov-2026') ?? {};
    expect(d(m(r15), m(r15Before), 'dealCollection')).toBe('46500000.00');
    expect(d(m(r15), m(r15Before), 'dealQty')).toBe('1930.26');
    expect(d(m(r15), m(r15Before), 'targetQty')).toBe('40.00');
    expect(d(m(r15), m(r15Before), 'qty')).toBe('110.50'); // + 102-04 SRC 15 t
    const isb = await as({ 2: ['MARKETING'] }, 2);
    expect((await isb.get(`/api/v1/reports/r14${q}`)).statusCode).toBe(403);
  });
});
