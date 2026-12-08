// Ledger reconciliation (TASKS P5-10, BR-LED-02). SALES_NEW, rolled back.
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { Client, buildTestApp, createUser } from '../../../test/helpers/app.js';
import { runNightlyIfDue } from './recon.js';
import * as ledger from './service.js';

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
const ifm = (v) => ({ 'if-match': `"${v}"` });

describe('ledger reconciliation (P5-10)', () => {
  it('BR-LED-02: a verified BRV agrees; a stray ledger row is reported', async () => {
    const maker = await as({ 1: ['FINANCE'] });
    const checker = await as({ 1: ['FINANCE_MANAGER'] });
    const brv = (
      await maker.post('/api/v1/brv', {
        brnch: 1,
        brvDate: '2026-12-08',
        customerCode: '102-04',
        instCode: 'N',
        category: 'A',
        chequeNo: 'IBFT-RECON1',
        depositAccount: 'HBL',
        amount: '123456',
      })
    ).json();
    const v = await checker.post(
      `/api/v1/brv/1/${brv.receiptNo}/verify`,
      { method: 'PHONE', bankRef: 'call' },
      { headers: ifm(brv.rowVer) },
    );
    expect(v.statusCode, v.body).toBe(200);

    const run1 = await checker.post('/api/v1/ledger/recon/run', {});
    expect(run1.statusCode, run1.body).toBe(201);
    expect(run1.json()).toMatchObject({ brnch: 1, kind: 'MANUAL', runDate: '2026-12-08' });
    expect(run1.json().docsChecked).toBeGreaterThan(0);
    expect(run1.json().diffs.some((d) => d.ref === brv.receiptNo)).toBe(false);

    // a row posted outside its document (e.g. a manual fix) shows as a difference
    await t.db.withTx((tx) =>
      ledger.post(tx, { usrid: 'test', now: t.clock.now() }, [
        {
          brnch: 1,
          customerCode: '102-04',
          ledgerType: 'DC',
          entryDate: '2026-12-08',
          docType: 'BRV',
          docYear: 2027,
          docNo: brv.receiptNo,
          docLine: 9,
          entryKind: 'RECEIPT',
          narration: 'stray row',
          debit: '1000',
        },
      ]),
    );
    const run2 = (await checker.post('/api/v1/ledger/recon/run', { brnch: 1 })).json();
    expect(run2.status).toBe('DIFF');
    const d = run2.diffs.find((x) => x.ref === brv.receiptNo);
    expect(d).toMatchObject({
      group: 'BRV',
      ledgerType: 'DC',
      customerCode: '102-04',
      expected: '-123456.00',
      actual: '-122456.00',
      diff: '1000.00',
      note: 'Amount differs',
    });
    expect(run2.byCustomer).toContainEqual({
      brnch: 1,
      customerCode: '102-04',
      ledgerType: 'DC',
      diff: '1000.00',
    });

    const list = (await checker.get('/api/v1/ledger/recon/runs')).json();
    expect(list.items.find((r) => r.runId === run2.runId)).toMatchObject({ status: 'DIFF' });
    const one = await checker.get(`/api/v1/ledger/recon/runs/${run2.runId}`);
    expect(one.json().diffs.length).toBe(run2.diffs.length);
  });

  it('BR-LED-02: the worker runs each branch once a night after LEDGER_RECON_HOUR', async () => {
    // 20:00 UTC = 01:00 Karachi: before the default hour 2
    expect(await runNightlyIfDue(t.db, { now: new Date('2026-12-08T20:00:00Z') })).toEqual([]);
    // 22:00 UTC = 03:00 Karachi on 9 Dec
    const runs = await runNightlyIfDue(t.db, { now: new Date('2026-12-08T22:00:00Z') });
    expect(runs.map((r) => [r.brnch, r.kind, r.runDate])).toEqual([
      [1, 'NIGHTLY', '2026-12-09'],
      [2, 'NIGHTLY', '2026-12-09'],
    ]);
    expect(await runNightlyIfDue(t.db, { now: new Date('2026-12-09T05:00:00Z') })).toEqual([]);
  });

  it('permission and branch scope', async () => {
    const fin = await as({ 1: ['FINANCE'] });
    expect((await fin.post('/api/v1/ledger/recon/run', {})).statusCode).toBe(403);
    const fm = await as({ 1: ['FINANCE_MANAGER'] });
    expect((await fm.post('/api/v1/ledger/recon/run', { brnch: 2 })).statusCode).toBe(403);
  });
});
