// Tax withheld by customers (TASKS P4-05, BR-TWH-01…04). SALES_NEW, rolled back.
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { Client, buildTestApp, createUser } from '../../../test/helpers/app.js';

/** @type {Awaited<ReturnType<typeof buildTestApp>>} */
let t;
beforeEach(async () => {
  t = await buildTestApp();
  t.clock.set('2026-11-25T05:00:00Z');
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

describe('tax withheld (P4-05)', () => {
  it('entries, certificates up to the amount, reversal, summary per customer; branch scope', async () => {
    const fin = await as({ 1: ['FINANCE'] });
    const entry = {
      customerCode: '912-351',
      taxKind: 'IT',
      date: '2026-11-10',
      amount: '12500',
      docType: 'BRV',
      docNo: '997002357',
      remarks: 'u/s 153 on BRV',
    };
    expect((await fin.post('/api/v1/tax-withheld', { ...entry, amount: '0' })).statusCode).toBe(
      400,
    );
    let r = await fin.post('/api/v1/tax-withheld', entry);
    expect(r.statusCode, r.body).toBe(201);
    const e = r.json();
    expect(e).toMatchObject({ amount: '12500.00', certReceived: '0.00', outstanding: '12500.00' });

    // BR-TWH-04: the income tax form — the tax on a BRV has come, found by the BRV number
    const e2 = (
      await fin.post('/api/v1/tax-withheld', { ...entry, docNo: '997002358', amount: '3000' })
    ).json();
    expect(
      (await fin.get('/api/v1/tax-withheld?customer=912-351&status=PENDING'))
        .json()
        .items.map((x) => x.twId),
    ).toEqual(expect.arrayContaining([e.twId, e2.twId]));
    const ledgerCr = async (n) =>
      Number(
        (
          await t.db.read((tx) =>
            tx.one(
              `SELECT SUM(CREDIT) AS CR FROM CUSTOMER_LEDGER WHERE BRNCH = 1 AND DOC_TYPE = 'CN'
                AND DOC_NO = :n AND LEDGER_TYPE = 'DC'`,
              { n },
            ),
          )
        ).CR ?? 0,
      );
    const form = { taxKind: 'IT', brvNo: '997002357', receivedDate: '2026-11-24', amount: '10000' };
    r = await fin.post('/api/v1/tax-withheld/received', { ...form, receivedDate: '2026-11-26' });
    expect(r.json().ruleId).toBe('BR-DQ-01'); // future date
    r = await fin.post('/api/v1/tax-withheld/received', { ...form, amount: '12500.01' });
    expect(r.json().ruleId).toBe('BR-TWH-04'); // above what is outstanding
    r = await fin.post('/api/v1/tax-withheld/received', { ...form, taxKind: 'ST' });
    expect(r.statusCode).toBe(404); // no sales tax kept back on that BRV
    r = await fin.post('/api/v1/tax-withheld/received', form);
    expect(r.statusCode, r.body).toBe(201);
    expect(r.json()).toMatchObject({
      twId: e.twId,
      certReceived: '10000.00',
      outstanding: '2500.00',
      challanStatus: 'PARTIAL',
      receivedOn: '2026-11-24',
      noteStatus: 'POSTED',
    });
    const noteNo = r.json().noteSrlNo;
    // the customer is credited at once: a posted withholding-tax credit note (009)
    expect((await fin.get(`/api/v1/notes/1/C/${noteNo}`)).json()).toMatchObject({
      noteType: '009',
      status: 'POSTED',
      customerCode: '912-351',
      net: '10000.00',
    });
    expect(await ledgerCr(noteNo)).toBe(10000);
    r = await fin.post('/api/v1/tax-withheld/received', {
      ...form,
      brvNo: '997002358',
      amount: '3000',
    });
    expect(r.json().challanStatus).toBe('RECEIVED');
    r = await fin.post('/api/v1/tax-withheld/received', {
      ...form,
      brvNo: '997002358',
      amount: '1',
    });
    expect(r.json().ruleId).toBe('BR-TWH-04'); // already received
    const byBrv = (await fin.get('/api/v1/tax-withheld?brv=997002357')).json().items;
    expect(byBrv.map((x) => [x.challanStatus, x.noteSrlNo])).toEqual([['PARTIAL', noteNo]]);
    expect((await fin.get(`/api/v1/tax-withheld/${e.twId}`)).json().challans).toEqual([
      expect.objectContaining({ challanNo: '997002357', amount: '10000.00', noteSrlNo: noteNo }),
    ]);
    const cs = (await fin.get('/api/v1/tax-withheld/challan-summary?from=2026-11-10&to=2026-11-10'))
      .json()
      .items.find((x) => x.taxKind === 'IT');
    expect(cs.received).toBeGreaterThanOrEqual(1);
    expect(cs.partial).toBeGreaterThanOrEqual(1);
    r = await fin.post(`/api/v1/tax-withheld/${e.twId}/reverse`, {
      reason: 'Entered on the wrong customer',
    });
    expect(r.statusCode).toBe(409); // a challan is on it

    const wrong = (
      await fin.post('/api/v1/tax-withheld', { ...entry, taxKind: 'ST', amount: '800' })
    ).json();
    r = await fin.post(`/api/v1/tax-withheld/${wrong.twId}/reverse`, {
      reason: 'Entered on the wrong customer',
    });
    expect(r.statusCode, r.body).toBe(200);
    expect(r.json()).toMatchObject({
      amount: '-800.00',
      docType: 'REV',
      docNo: String(wrong.twId),
    });
    r = await fin.post(`/api/v1/tax-withheld/${wrong.twId}/reverse`, {
      reason: 'Second time round',
    });
    expect(r.statusCode).toBe(409);

    const sum = (await fin.get('/api/v1/tax-withheld/summary')).json().items;
    expect(sum.filter((x) => x.customerCode === '912-351')).toEqual([
      expect.objectContaining({
        taxKind: 'IT',
        amount: '15500.00',
        certReceived: '13000.00',
        outstanding: '2500.00',
      }),
    ]); // the ST entry and its reversal net to zero
    const asOfBefore = (await fin.get('/api/v1/tax-withheld/summary?asOf=2026-11-09')).json().items;
    expect(asOfBefore.some((x) => x.customerCode === '912-351')).toBe(false);

    const isb = await as({ 2: ['FINANCE'] }, 2);
    r = await isb.post('/api/v1/tax-withheld/received', {
      ...form,
      brvNo: '997002357',
      amount: '1',
    });
    expect(r.statusCode).toBe(404); // a Karachi BRV is not found from Hattar
    expect((await isb.get('/api/v1/tax-withheld')).json().items.every((x) => x.brnch === 2)).toBe(
      true,
    );
  });

  it('BR-TWH-01: DCL certificates for all customers, no overlap, cancel; in effect today', async () => {
    const mk = await as({ 1: ['FINANCE'] });
    const url = '/api/v1/tax-certs/1';
    const cert = {
      taxKind: 'IT',
      certNo: 'EXM-159-01',
      validFrom: '2026-07-01',
      validTo: '2027-06-30',
    };
    let r = await mk.post(url, cert);
    expect(r.statusCode, r.body).toBe(201);
    const c = r.json();
    expect(c).toMatchObject({ status: 'ACTIVE', validTo: '2027-06-30' });
    r = await mk.post(url, { ...cert, certNo: 'EXM-2', validFrom: '2027-01-01' });
    expect(r.json().ruleId).toBe('BR-TWH-01'); // overlaps
    expect((await mk.post(url, { ...cert, validTo: '2026-06-01' })).statusCode).toBe(400);
    r = await mk.get(url);
    expect(r.json().inEffect).toMatchObject({ IT: { certNo: 'EXM-159-01' }, ST: null });
    r = await mk.post(`/api/v1/tax-certs/${c.certId}/cancel`, {
      reason: 'Wrong certificate number',
    });
    expect(r.json()).toMatchObject({ status: 'CANCELLED' });
    expect((await mk.get(url)).json().inEffect.IT).toBeNull();
    const isb = await as({ 2: ['FINANCE'] }, 2);
    expect((await isb.get(url)).statusCode).toBe(403);
    expect((await isb.get('/api/v1/tax-certs/2')).json().inEffect.IT).toBeNull();
  });

  it('BR-TWH-01/02: tax kept back on a BRV goes to the register at verification, not with a certificate', async () => {
    const mk = await as({ 1: ['MARKETING', 'FINANCE'] });
    const fin = await as({ 1: ['FINANCE'] });
    const brv = {
      brnch: 1,
      brvDate: '2026-11-25',
      customerCode: '912-351',
      instCode: 'C',
      category: 'A',
      chequeNo: '000123',
      depositAccount: 'HBL',
      amount: '980000',
      tax: '20000',
      salesTax: '5000',
    };
    let r = await mk.post('/api/v1/brv', brv);
    expect(r.statusCode, r.body).toBe(201);
    const b = r.json();
    r = await fin.post(
      `/api/v1/brv/1/${b.receiptNo}/verify`,
      { method: 'PHONE', bankRef: 'HBL call' },
      { headers: { 'if-match': `"${b.rowVer}"` } },
    );
    expect(r.statusCode, r.body).toBe(200);
    const items = (await fin.get(`/api/v1/tax-withheld?customer=912-351`))
      .json()
      .items.filter((x) => x.docNo === b.receiptNo);
    expect(items.map((x) => [x.taxKind, x.amount, x.docType]).sort()).toEqual([
      ['IT', '20000.00', 'BRV'],
      ['ST', '5000.00', 'BRV'],
    ]);
    // the ledger carries what was paid, not the gross
    const led = await t.db.read((tx) =>
      tx.one(
        `SELECT SUM(CREDIT) AS CR FROM CUSTOMER_LEDGER WHERE BRNCH = 1 AND DOC_TYPE = 'BRV'
          AND DOC_NO = :n AND LEDGER_TYPE = 'DC'`,
        { n: b.receiptNo },
      ),
    );
    expect(Number(led.CR)).toBe(980000);

    // with DCL's income-tax certificate in effect, no customer keeps income tax back
    await fin.post('/api/v1/tax-certs/1', {
      taxKind: 'IT',
      certNo: 'EXM-9',
      validFrom: '2026-11-01',
      validTo: '2026-12-31',
    });
    r = await mk.post('/api/v1/brv', brv);
    expect(r.json().ruleId).toBe('BR-TWH-01');
    r = await mk.post('/api/v1/brv', { ...brv, tax: null });
    expect(r.statusCode, r.body).toBe(201); // sales tax may still be withheld
  });
});
