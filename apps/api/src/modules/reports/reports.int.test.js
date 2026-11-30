// Report framework + R1 / R13 ledgers (TASKS P5-01/02). SALES_NEW, rolled back.
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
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
    expect((await fm.get('/api/v1/reports/r2?from=2026-11-01&to=2026-11-30')).statusCode).toBe(409);

    const list = (await mkt.get('/api/v1/reports')).json();
    expect(list.items.find((x) => x.code === 'r1')).toMatchObject({
      built: true,
      allowed: true,
      canExport: true,
    });
    expect(list.items.find((x) => x.code === 'r2')).toMatchObject({ built: false, allowed: false });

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
