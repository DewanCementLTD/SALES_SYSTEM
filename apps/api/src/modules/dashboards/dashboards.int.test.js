// Dashboards (TASKS P5-09, PRD 4.17). SALES_NEW, rolled back.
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

describe('dashboards (P5-09)', () => {
  it('sales: an entered BRV shows as awaiting verification', async () => {
    const fin = await as({ 1: ['FINANCE'] });
    const before = (await fin.get('/api/v1/dashboards/sales')).json();
    expect(before.srfPending.byAge.map((b) => b.key)).toEqual(['D0_2', 'D3_7', 'D8_30', 'D30P']);
    expect(before.ocPending.byStatus.map((s) => s.status)).toEqual([
      'DRAFT',
      'REVIEWED',
      'APPROVED',
    ]);
    const brv = await fin.post('/api/v1/brv', {
      brnch: 1,
      brvDate: '2026-12-08',
      customerCode: '102-04',
      instCode: 'N',
      category: 'A',
      chequeNo: 'IBFT-DASH1',
      depositAccount: 'HBL',
      amount: '250000',
    });
    expect(brv.statusCode, brv.body).toBe(201);
    const res = await fin.get('/api/v1/dashboards/sales');
    expect(res.statusCode, res.body).toBe(200);
    const after = res.json();
    expect(after.brvUnverified.count).toBe(before.brvUnverified.count + 1);
    expect(Number(after.brvUnverified.amount) - Number(before.brvUnverified.amount)).toBe(250000);
    expect(after.brvUnverified.oldestDays).toBeGreaterThanOrEqual(0);
  });

  it('plant and management return their figures', async () => {
    const mg = await as({ 1: ['MANAGEMENT'], 2: ['MANAGEMENT'] });
    const plant = await mg.get('/api/v1/dashboards/plant?brnch=2');
    expect(plant.statusCode, plant.body).toBe(200);
    expect(plant.json()).toMatchObject({
      brnch: 2,
      today: '2026-12-08',
      trucksInside: { count: expect.any(Number) },
      dispatchToday: { tons: expect.any(String), target: expect.any(String) },
      fbr: { pending: expect.any(Number), rejected: expect.any(Number) },
    });
    const mgmt = await mg.get('/api/v1/dashboards/management?brnch=all');
    expect(mgmt.statusCode, mgmt.body).toBe(200);
    const m = mgmt.json();
    expect(m.month).toEqual({ from: '2026-12-01', to: '2026-12-31', day: 8, days: 31 });
    expect(m.dispatch.daily).toHaveLength(8);
    expect(m.collection.daily).toHaveLength(8);
    expect(Number(m.collection.amount)).toBeGreaterThanOrEqual(0);
    expect(m.balances).toMatchObject({ receivables: expect.any(String) });
  });

  it('permissions and branch scope', async () => {
    const mk = await as({ 1: ['MARKETING'] });
    expect((await mk.get('/api/v1/dashboards/sales')).statusCode).toBe(200);
    expect((await mk.get('/api/v1/dashboards/management')).statusCode).toBe(403);
    expect((await mk.get('/api/v1/dashboards/plant')).statusCode).toBe(403);
    // branch leak: a branch-1 user cannot read branch 2
    expect((await mk.get('/api/v1/dashboards/sales?brnch=2')).statusCode).toBe(403);
  });
});
