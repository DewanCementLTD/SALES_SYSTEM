// Active products and the next-number preview (feedback 4 Dec 2026). SALES_NEW, rolled back.
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { Client, buildTestApp, createUser } from '../../../test/helpers/app.js';

/** @type {Awaited<ReturnType<typeof buildTestApp>>} */
let t;
beforeEach(async () => {
  t = await buildTestApp();
  t.clock.set('2026-11-23T05:00:00Z');
});
afterEach(async () => {
  await t.close();
});

async function as(roles, brnch = 2) {
  const u = await createUser(t.db, { roles });
  const c = new Client(t.app);
  await c.login(u.usrid, u.password, { brnch });
  return c;
}
const srfBody = (o = {}) => ({
  brnch: 2,
  srfDate: '2026-11-23',
  customerCode: '1210-21-001',
  productCode: 'OPS',
  destGeoCode: 'Z12-T12-A01-C2172',
  bagCode: 101,
  qtyTon: '40',
  bags: 800,
  modeOfDelivery: 'BAGS',
  modeOfTransport: '001',
  schedule: [{ srNo: 1, date: '2026-11-24', qtyTon: '40' }],
  ...o,
});

describe('active products (feedback 4 Dec 2026)', () => {
  it('a deactivated product is not offered and a new SRF refuses it; activate brings it back', async () => {
    const admin = await as({ 2: ['SYS_ADMIN'] });
    const mk = await as({ 2: ['MARKETING'] });
    const list = (await admin.get('/api/v1/products')).json().items;
    expect(list.find((p) => p.value === 'OPS')).toMatchObject({ active: true });
    let r = await admin.post('/api/v1/products/OPS/deactivate', {});
    expect(r.statusCode, r.body).toBe(200);
    expect(r.json().active).toBe(false);
    const lk = (await mk.get('/api/v1/lookups?types=product-codes')).json();
    expect(lk['product-codes'].find((p) => p.value === 'OPS').active).toBe(false);
    r = await mk.post('/api/v1/srf', srfBody());
    expect(r.statusCode).toBe(400);
    expect(r.json().errors).toContainEqual(
      expect.objectContaining({ message: 'Product is inactive' }),
    );
    expect((await mk.post('/api/v1/products/OPS/activate', {})).statusCode).toBe(403);
    r = await admin.post('/api/v1/products/OPS/activate', {});
    expect(r.json().active).toBe(true);
    expect((await mk.post('/api/v1/srf', srfBody())).statusCode).toBe(201);
  });

  it('next-number preview is the number the save takes', async () => {
    const mk = await as({ 2: ['MARKETING'] });
    const next = (await mk.get('/api/v1/numbering/next?docType=SRF&date=2026-11-23')).json();
    expect(next.next).toMatch(/^\d+$/);
    const r = await mk.post('/api/v1/srf', srfBody());
    expect(r.statusCode, r.body).toBe(201);
    expect(String(r.json().srfNo)).toBe(next.next);
    // a user without BRV rights gets no BRV number
    const plant = await as({ 2: ['GATE_OPERATOR'] });
    expect((await plant.get('/api/v1/numbering/next?docType=BRV&date=2026-11-23')).statusCode).toBe(
      403,
    );
  });
});
