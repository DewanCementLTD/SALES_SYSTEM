// Collection (deal) incentive runs (BR-INC-04), closed by the weekly incentive (BR-INC-09). SALES_NEW, rolled back.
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
describe('collection incentive runs (BR-INC-04) — closed by BR-INC-09', () => {
  it('BR-INC-09: no new manual run; the old runs can still be listed', async () => {
    const mk = await as({ 1: ['SALES_MANAGER', 'FINANCE_MANAGER'] });
    const r = await mk.post('/api/v1/collection-incentives', {
      dateFrom: '2026-12-01',
      dateTo: '2026-12-09',
      lines: [{ customerCode: '199-294', bookingRate: '1000', ratePerTon: '10' }],
    });
    expect(r.json().ruleId).toBe('BR-INC-09');
    expect((await mk.get('/api/v1/collection-incentives')).statusCode).toBe(200);
  });
});
