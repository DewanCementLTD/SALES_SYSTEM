// Permit route: delivery memo at gate-in, weighing, invoice per memo, permit dispatched tons,
// abort and DC cancel (TASKS P3-04/05/06/09; BR-DC-01, BR-GATE-03, BR-PMT-05, BR-INV-01). Rolled back.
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

async function as(roles, brnch = 1) {
  const u = await createUser(t.db, { roles });
  const c = new Client(t.app);
  await c.login(u.usrid, u.password, { brnch });
  return c;
}
let keyNo = 0;
const idem = () => ({ headers: { 'idempotency-key': `dm-test-${Date.now()}-${(keyNo += 1)}` } });
const CUST = '912-351'; // filer (F)
const PERMIT = '2799000001.1';
const day = new Date('2026-11-23T00:00:00+05:00');

/** An issued Karachi OPC permit with two areas (35 t + 15 t at 24,300) and a WHT rate. */
async function seed() {
  return t.db.withTx(async (tx) => {
    const tr = await tx.one(
      'SELECT TRANSP_CODE FROM TRANSPORTER_DESC WHERE BRNCH = 1 AND ROWNUM = 1',
    );
    const l = await tx.one('SELECT NVL(MAX(LNKNO), 0) AS L FROM PERMIT_DTL_CITY WHERE BRNCH = 1');
    const lnk = [Number(l.L) + 1, Number(l.L) + 2];
    await tx.exec(
      `INSERT INTO PERMIT_MST_CITY (PERMIT_NO, BRNCH, COMPC, PERMIT_DATE, VALID_FROM, CUSTOMER_CODE, QTY,
         PRODUCT_CODE, YEAR, DOC_STATUS, ROW_VER, PERMIT_VALUE, QR_VER, CREATED_BY, CREATED_ON)
       VALUES (:n, 1, 1, :d, :d, :c, 50, 'OPC', 2027, 'ISSUED', 1, 1215000, 1, 'test', :d)`,
      { n: PERMIT, c: CUST, d: day },
    );
    for (const [i, [area, qty]] of [
      ['501', 35],
      ['505', 15],
    ].entries())
      await tx.exec(
        `INSERT INTO PERMIT_DTL_CITY (PERMIT_NO, LNKNO, AREA_DOC, QTY, CUSTOMER_CODE, CRATE, AMOUNT, COMPC,
           BRNCH, DISPATCHED_TON, AREA_STATUS, ROW_VER)
         VALUES (:n, :l, :a, :q, :c, 24300, :amt, 1, 1, 0, 'OPEN', 1)`,
        { n: PERMIT, l: lnk[i], a: area, q: qty, c: CUST, amt: qty * 24300 },
      );
    await tx.exec(
      `INSERT INTO TAX_RATE (TAX_RATE_ID, COMPC, BRNCH, TAX_KIND, FILER_STATUS, SECTION, RATE_PCT,
         EFFECTIVE_FROM, DOC_STATUS, ROW_VER, CREATED_BY, CREATED_ON)
       VALUES (SEQ_TAX_RATE.NEXTVAL, 1, 0, 'WHT', 'F', '-', 0.1, :d, 'APPROVED', 1, 'test', :d)`,
      { d: new Date('2026-07-01T00:00:00+05:00') },
    );
    return { transp: tr.TRANSP_CODE, lnk };
  });
}

const truck = (transp, docs, extra = {}) => ({
  route: 'PMT',
  packingType: 'BAG',
  vehicleNo: 'TKN-4522',
  driver: { cnic: '4210112345671', name: 'Ali Khan', mobile: '03001234567' },
  transpCode: transp,
  biltyNo: '7781',
  docs,
  ...extra,
});
const manual = (kg) => ({ weightKg: kg, reason: 'Agent PC under maintenance today' });

describe('delivery memo — permit route (P3-04…06)', () => {
  it('BR-DC-01: gate-in → one DM per area → weigh → invoice per DM → permit dispatched → exit checklist', async () => {
    const { transp, lnk } = await seed();
    const gate = await as({ 1: ['GATE_OPERATOR'] });
    const sup = await as({ 1: ['DISPATCH_SUPERVISOR'] });

    // BR-PMT-05: no more than the area balance (+ tolerance)
    const over = await gate.post(
      '/api/v1/plant/gate-passes',
      truck(transp, [{ permitNo: PERMIT, lnkno: lnk[1], plannedBags: 400 }]),
      idem(),
    );
    expect(over.statusCode).toBe(422);
    expect(over.json().ruleId).toBe('BR-PMT-05');

    const r = await gate.post(
      '/api/v1/plant/gate-passes',
      truck(transp, [
        { permitNo: PERMIT, lnkno: lnk[0], plannedBags: 700 },
        { permitNo: PERMIT, lnkno: lnk[1], plannedBags: 300 },
      ]),
      idem(),
    );
    expect(r.statusCode, r.body).toBe(201);
    const gp = r.json();
    expect(gp).toMatchObject({ route: 'PMT', dcType: 'DM', status: 'IN', plannedKg: 50000 });
    expect(gp.lines).toHaveLength(2);
    const [m1, m2] = gp.lines;
    expect(Number(m2.dmNo)).toBe(Number(m1.dmNo) + 1); // BR-NUM: DOC_SEQUENCE DM
    expect(gp.dcNo).toBe(m1.dmNo); // the gate pass shows its first DM
    expect(m1).toMatchObject({ permitNo: PERMIT, areaDoc: '501', plannedTon: '35.000' });
    const memo = await t.db.read((tx) =>
      tx.one(
        `SELECT DOC_NO, DC_TYPE, INVOICE_NO, QUANTITY, RETAIL_PRICE, BILTY, CUSTOMER_CODE, PRODUCT_CODE
           FROM FH_DELIVERY_MEMO WHERE BRNCH = 1 AND DM_NO = :n`,
        { n: m2.dmNo },
      ),
    );
    expect(memo).toMatchObject({
      DC_TYPE: 'DM',
      INVOICE_NO: 0,
      DOC_NO: 20261123002, // YYYYMMDD + serial of the day, per memo
      QUANTITY: '15',
      RETAIL_PRICE: '24300',
      BILTY: 7781,
      CUSTOMER_CODE: CUST,
      PRODUCT_CODE: 'OPC',
    });

    // the same area cannot be planned twice beyond its balance while the first truck is inside
    const second = await gate.post(
      '/api/v1/plant/gate-passes',
      truck(transp, [{ permitNo: PERMIT, lnkno: lnk[1], plannedBags: 100 }], {
        vehicleNo: 'TKN-4523',
      }),
      idem(),
    );
    expect(second.json().ruleId).toBe('BR-PMT-05');

    const base = `/api/v1/plant/gate-passes/${gp.gpId}`;
    await sup.post(`${base}/tare`, manual(15000), idem());
    const g = await sup.post(`${base}/gross`, manual(65000), idem());
    expect(g.statusCode, g.body).toBe(200);
    const res = g.json();
    expect(res.invoiceProblem).toBeNull();
    expect(res.gatePass.status).toBe('INVOICED');
    const [a, b] = res.invoices;
    expect(Number(b.invoiceNo)).toBe(Number(a.invoiceNo) + 1);
    // 35 t of OPC at 24,300: the invoice 8445 figures (BR-TAX)
    expect(a).toMatchObject({
      dmNo: m1.dmNo,
      permitNo: PERMIT,
      qtyTon: '35.000',
      saleProceeds: '850500.00',
      salesTax: '161621.60',
      wht: '850.50',
    });

    const after = await t.db.read((tx) =>
      tx.many(
        `SELECT d.AREA_DOC, d.DISPATCHED_TON, m.DOC_STATUS FROM PERMIT_DTL_CITY d
           JOIN PERMIT_MST_CITY m ON m.BRNCH = d.BRNCH AND m.PERMIT_NO = d.PERMIT_NO
          WHERE d.BRNCH = 1 AND d.PERMIT_NO = :n ORDER BY d.LNKNO`,
        { n: PERMIT },
      ),
    );
    expect(after.map((x) => [x.AREA_DOC, Number(x.DISPATCHED_TON), x.DOC_STATUS])).toEqual([
      ['501', 35, 'DISPATCHED'],
      ['505', 15, 'DISPATCHED'],
    ]);
    const inv = await t.db.read((tx) =>
      tx.one(
        `SELECT m.INVOICE_NO, m.INVOICE_ID, i.SRC_KIND, i.DM_NO, i.PERMIT_LNKNO FROM FH_DELIVERY_MEMO m
           JOIN SALES_INVOICE i ON i.INVOICE_ID = m.INVOICE_ID WHERE m.BRNCH = 1 AND m.DM_NO = :n`,
        { n: m1.dmNo },
      ),
    );
    expect(inv).toMatchObject({
      INVOICE_NO: Number(a.invoiceNo),
      SRC_KIND: 'DM',
      DM_NO: Number(m1.dmNo),
      PERMIT_LNKNO: lnk[0],
    });
    const led = await t.db.read((tx) =>
      tx.one(
        `SELECT NARRATION FROM CUSTOMER_LEDGER WHERE DOC_TYPE = 'INV' AND DOC_NO = :n AND ENTRY_KIND = 'SALE'`,
        { n: a.invoiceNo },
      ),
    );
    expect(led.NARRATION).toContain(`DM # ${m1.dmNo} · Permit # ${PERMIT}`);

    // exit waits only for FBR numbers
    const c = (await sup.get(`${base}/exit-check`)).json();
    expect(c.checklist.missing.every((x) => /FBR/.test(x))).toBe(true);
  });

  it('BR-GATE-03: DOs and permits never share a truck; BR-DC-CXL-01/02 abort and cancel restore the permit', async () => {
    const { transp, lnk } = await seed();
    const gate = await as({ 1: ['GATE_OPERATOR'] });
    const sup = await as({ 1: ['PLANT_MANAGER'] });
    const fin = await as({ 1: ['FINANCE_MANAGER'] });
    const mixed = await gate.post(
      '/api/v1/plant/gate-passes',
      truck(transp, [
        { permitNo: PERMIT, lnkno: lnk[0], plannedBags: 100 },
        { doType: 'OS', doNo: '22799000001', plannedBags: 100 },
      ]),
      idem(),
    );
    expect(mixed.statusCode).toBe(400);

    // abort before the invoice: memos cancelled, the area can be planned again
    let gp = (
      await gate.post(
        '/api/v1/plant/gate-passes',
        truck(transp, [{ permitNo: PERMIT, lnkno: lnk[1], plannedBags: 300 }]),
        idem(),
      )
    ).json();
    const ab = await sup.post(
      `/api/v1/plant/gate-passes/${gp.gpId}/abort`,
      { reason: 'Truck broke down at the gate' },
      idem(),
    );
    expect(ab.statusCode, ab.body).toBe(200);
    expect(ab.json().lines[0].status).toBe('CANCELLED');

    gp = (
      await gate.post(
        '/api/v1/plant/gate-passes',
        truck(transp, [{ permitNo: PERMIT, lnkno: lnk[1], plannedBags: 300 }]),
        idem(),
      )
    ).json();
    const base = `/api/v1/plant/gate-passes/${gp.gpId}`;
    await sup.post(`${base}/tare`, manual(15000), idem());
    const g = (await sup.post(`${base}/gross`, manual(30000), idem())).json();
    expect(g.gatePass.status).toBe('INVOICED');

    // cancel before FBR: the invoice cancelled and the permit area back to 0 dispatched
    const cx = await sup.post(
      `/api/v1/plant/dc/1/DM/${gp.dcNo}/cancel`,
      { reason: 'Wrong customer loaded, cement unloaded' },
      idem(),
    );
    expect(cx.statusCode, cx.body).toBe(200);
    expect(cx.json().requestId).toEqual(expect.any(Number));
    expect(
      (await fin.post(`/api/v1/approvals/${cx.json().requestId}/approve`, {})).statusCode,
    ).toBe(200);
    const area = await t.db.read((tx) =>
      tx.one(
        `SELECT d.DISPATCHED_TON, m.DOC_STATUS FROM PERMIT_DTL_CITY d
           JOIN PERMIT_MST_CITY m ON m.BRNCH = d.BRNCH AND m.PERMIT_NO = d.PERMIT_NO
          WHERE d.BRNCH = 1 AND d.LNKNO = :l`,
        { l: lnk[1] },
      ),
    );
    expect([Number(area.DISPATCHED_TON), area.DOC_STATUS]).toEqual([0, 'ISSUED']);
  });
});
