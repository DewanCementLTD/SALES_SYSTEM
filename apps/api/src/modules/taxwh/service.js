// Tax withheld by customers (TASKS P4-05, SCHEMA TAX_WITHHELD, REQUIREMENTS_SPEC R12 block 7):
// a register of income tax (IT) / sales tax (ST) that customers deducted when paying DCL, and the
// tax certificates received against each entry (CERT_RECEIVED, never above the amount). It does
// not post to the customer ledgers (BUSINESS_RULES §13 lists no posting for it). Rows are never
// changed except CERT_RECEIVED: a wrong entry is cancelled by a reversing entry (negative amount,
// DOC_TYPE 'REV', DOC_NO = the entry), allowed while no certificate was recorded on it.
// Permissions: note.view / note.create (no tax-withheld permission in PERMISSIONS.md: default to
// confirm with Finance).
//
// Process (user, 10 Dec 2026; BR-TWH-01…05): a customer without a tax certificate in effect
// (CUSTOMER_TAX_CERT) pays the amount less the tax it withholds. The BRV carries that tax (TAX =
// income tax, SALES_TAX = sales tax); verifying the BRV writes the entries here (DOC_TYPE BRV), a
// bounce reverses those without a challan. The challan the customer sends later is recorded per
// entry (TAX_CHALLAN, dated) and writes a DRAFT withholding-tax credit note (NOTE_TYPE_WHT) that
// clears the customer's ledger once posted (note life: submit → NOTE_POST → posted).
import { TAX_KINDS, businessDate, certInEffect, dec, moneyStr } from '@dcl/shared';
import { branchFilter } from '../../lib/branch-scope.js';
import { Errors } from '../../lib/errors.js';
import { paginate } from '../../lib/oracle/paginate.js';
import { recordAudit } from '../audit/service.js';
import { createNote } from '../notes/service.js';
import { SettingsReader } from '../settings/service.js';

const ENTITY = 'TAX_WITHHELD';
const COLS = `w.TW_ID, w.BRNCH, w.CUSTOMER_CODE, c.CUSTOMER_NAME, w.TAX_KIND, w.DOC_TYPE, w.DOC_NO,
  TO_CHAR(w.TW_DATE, 'YYYY-MM-DD') AS TW_DATE, w.AMOUNT, w.CERT_RECEIVED, w.REMARKS, w.CREATED_BY,
  w.CREATED_ON,
  (SELECT MIN(r.TW_ID) FROM TAX_WITHHELD r WHERE r.BRNCH = w.BRNCH AND r.DOC_TYPE = 'REV'
     AND r.DOC_NO = TO_CHAR(w.TW_ID)) AS REVERSED_BY`;
const FROM = `TAX_WITHHELD w
  LEFT JOIN CUSTOMER_INFO c ON c.BRNCH = w.BRNCH AND c.CUSTOMER_CODE = w.CUSTOMER_CODE`;

function map(r) {
  const amount = dec(r.AMOUNT);
  const cert = dec(r.CERT_RECEIVED ?? 0);
  return {
    twId: Number(r.TW_ID),
    brnch: Number(r.BRNCH),
    customerCode: r.CUSTOMER_CODE,
    customerName: r.CUSTOMER_NAME ?? null,
    taxKind: r.TAX_KIND,
    docType: r.DOC_TYPE ?? null,
    docNo: r.DOC_NO ?? null,
    date: r.TW_DATE,
    amount: moneyStr(amount),
    certReceived: moneyStr(cert),
    outstanding: moneyStr(amount.minus(cert)),
    remarks: r.REMARKS ?? null,
    createdBy: r.CREATED_BY,
    createdOn: r.CREATED_ON,
    reversedBy: r.REVERSED_BY === null ? null : Number(r.REVERSED_BY),
  };
}

/** @param {{ branches: number[], customer?: string, kind?: string, from?: string, to?: string, page?: number, pageSize?: number }} o */
export async function list(tx, o) {
  const bf = branchFilter('w.BRNCH', o.branches);
  const binds = { ...bf.binds };
  const where = [bf.sql];
  if (o.customer) {
    where.push('w.CUSTOMER_CODE = :cu');
    binds.cu = o.customer;
  }
  if (o.kind) {
    where.push('w.TAX_KIND = :k');
    binds.k = o.kind;
  }
  if (o.from) {
    where.push(`w.TW_DATE >= TO_DATE(:fr, 'YYYY-MM-DD')`);
    binds.fr = o.from;
  }
  if (o.to) {
    where.push(`w.TW_DATE < TO_DATE(:tod, 'YYYY-MM-DD') + 1`);
    binds.tod = o.to;
  }
  const page = await paginate(tx, {
    sql: `SELECT ${COLS} FROM ${FROM} WHERE ${where.join(' AND ')} ORDER BY w.TW_DATE DESC, w.TW_ID DESC`,
    binds,
    page: o.page,
    pageSize: o.pageSize,
  });
  return { ...page, items: page.items.map(map) };
}

async function getOne(tx, twId, { forUpdate = false } = {}) {
  if (forUpdate)
    await tx.one('SELECT TW_ID FROM TAX_WITHHELD WHERE TW_ID = :id FOR UPDATE', { id: twId });
  const r = await tx.one(`SELECT ${COLS} FROM ${FROM} WHERE w.TW_ID = :id`, { id: twId });
  if (!r) throw Errors.notFound(`Tax withheld entry ${twId}`);
  return map(r);
}

/** BR-TWH-04: challans recorded against an entry, oldest first. */
export async function challansOf(tx, twId) {
  const rows = await tx.many(
    `SELECT CH_ID, CHALLAN_NO, TO_CHAR(CHALLAN_DATE, 'YYYY-MM-DD') AS CH_DATE, AMOUNT, NOTE_SRL,
            REMARKS, CREATED_BY, CREATED_ON
       FROM TAX_CHALLAN WHERE TW_ID = :id ORDER BY CH_ID`,
    { id: twId },
  );
  return rows.map((r) => ({
    chId: Number(r.CH_ID),
    challanNo: r.CHALLAN_NO,
    challanDate: r.CH_DATE,
    amount: moneyStr(r.AMOUNT),
    noteSrlNo: r.NOTE_SRL === null ? null : String(r.NOTE_SRL),
    remarks: r.REMARKS ?? null,
    createdBy: r.CREATED_BY,
    createdOn: r.CREATED_ON,
  }));
}
export { getOne as getEntry };

/** Per customer and kind as of a date: withheld, certificates received, outstanding. */
export async function summary(tx, { brnch, asOf }) {
  const rows = await tx.many(
    `SELECT w.CUSTOMER_CODE, MAX(c.CUSTOMER_NAME) AS CUSTOMER_NAME, w.TAX_KIND,
            SUM(w.AMOUNT) AS AMT, SUM(w.CERT_RECEIVED) AS CERT
       FROM ${FROM}
      WHERE w.BRNCH = :b AND (:asof IS NULL OR w.TW_DATE < TO_DATE(:asof, 'YYYY-MM-DD') + 1)
      GROUP BY w.CUSTOMER_CODE, w.TAX_KIND
     HAVING SUM(w.AMOUNT) <> 0 OR SUM(w.CERT_RECEIVED) <> 0
      ORDER BY w.CUSTOMER_CODE, w.TAX_KIND`,
    { b: brnch, asof: asOf ?? null },
  );
  return rows.map((r) => ({
    customerCode: r.CUSTOMER_CODE,
    customerName: r.CUSTOMER_NAME ?? null,
    taxKind: r.TAX_KIND,
    amount: moneyStr(r.AMT),
    certReceived: moneyStr(r.CERT),
    outstanding: moneyStr(dec(r.AMT).minus(dec(r.CERT))),
  }));
}

/** POST /tax-withheld: one entry of my branch. */
export async function create(tx, actor, brnch, body) {
  const c = await tx.one(
    'SELECT 1 AS X FROM CUSTOMER_INFO WHERE BRNCH = :b AND CUSTOMER_CODE = :c',
    {
      b: brnch,
      c: body.customerCode,
    },
  );
  if (!c) throw Errors.notFound(`Customer ${body.customerCode}`);
  const id = await tx.nextId('SEQ_TAX_WITHHELD');
  await tx.exec(
    `INSERT INTO TAX_WITHHELD (TW_ID, BRNCH, CUSTOMER_CODE, TAX_KIND, DOC_TYPE, DOC_NO, TW_DATE, AMOUNT,
       CERT_RECEIVED, REMARKS, CREATED_BY, CREATED_ON)
     VALUES (:id, :b, :c, :k, :dt, :dn, TO_DATE(:d, 'YYYY-MM-DD'), :amt, 0, :rem, :u, :now)`,
    {
      id,
      b: brnch,
      c: body.customerCode,
      k: body.taxKind,
      dt: body.docType ?? null,
      dn: body.docNo ?? null,
      d: body.date,
      amt: body.amount,
      rem: body.remarks ?? null,
      u: actor.usrid,
      now: actor.now,
    },
  );
  await recordAudit(tx, actor.audit, {
    entity: ENTITY,
    key: String(id),
    action: 'CREATE',
    brnch,
    newValues: body,
  });
  return getOne(tx, id);
}

/**
 * BR-TWH-04: record a tax challan received against an entry (total never above the amount) and
 * write a DRAFT withholding-tax credit note for it.
 */
export async function addCertificate(tx, actor, twId, { amount, challanNo, challanDate, remarks }) {
  const e = await getOne(tx, twId, { forUpdate: true });
  if (dec(e.amount).lte(0) || e.docType === 'REV' || e.reversedBy)
    throw Errors.invalidState('Certificates are recorded on open withheld entries only');
  const next = dec(e.certReceived).plus(dec(amount));
  if (next.gt(dec(e.amount)))
    throw Errors.rule(
      'R12',
      `Certificates would exceed the amount withheld (${e.amount}; already received ${e.certReceived})`,
    );
  if (challanDate > businessDate(actor.now))
    throw Errors.rule('BR-DQ-01', 'A challan cannot be dated in the future');
  await tx.exec('UPDATE TAX_WITHHELD SET CERT_RECEIVED = :v WHERE TW_ID = :id', {
    v: moneyStr(next),
    id: twId,
  });
  const chId = await tx.nextId('SEQ_TAX_CHALLAN');
  await tx.exec(
    `INSERT INTO TAX_CHALLAN (CH_ID, BRNCH, TW_ID, CHALLAN_NO, CHALLAN_DATE, AMOUNT, REMARKS,
       CREATED_BY, CREATED_ON)
     VALUES (:id, :b, :tw, :no, TO_DATE(:d, 'YYYY-MM-DD'), :amt, :rem, :u, :now)`,
    {
      id: chId,
      b: e.brnch,
      tw: twId,
      no: challanNo,
      d: challanDate,
      amt: amount,
      rem: remarks ?? null,
      u: actor.usrid,
      now: actor.now,
    },
  );
  // BR-TWH-04: the challan clears the tax the customer kept back → withholding-tax credit note
  const noteType = (await new SettingsReader(tx).get(e.brnch, 'NOTE_TYPE_WHT')) ?? '009';
  const on = e.docType && e.docNo ? ` on ${e.docType} ${e.docNo}` : '';
  const note = await createNote(
    tx,
    actor,
    e.brnch,
    {
      kind: 'C',
      noteType,
      date: challanDate,
      customerCode: e.customerCode,
      remarks:
        `${TAX_KINDS[e.taxKind]} withheld${on}: challan ${challanNo} of ${challanDate}`.slice(
          0,
          500,
        ),
      lines: [{ particular: `${e.taxKind} challan ${challanNo}`, amount }],
    },
    { sourceRun: `TWH ${twId}` },
  );
  await tx.exec('UPDATE TAX_CHALLAN SET NOTE_SRL = :n WHERE CH_ID = :id', {
    n: Number(note.srlNo),
    id: chId,
  });
  await recordAudit(tx, actor.audit, {
    entity: ENTITY,
    key: String(twId),
    action: 'CERTIFICATE',
    brnch: e.brnch,
    reason: remarks ?? null,
    oldValues: { certReceived: e.certReceived },
    newValues: {
      certReceived: moneyStr(next),
      added: amount,
      challanNo,
      challanDate,
      noteSrlNo: note.srlNo,
    },
  });
  return { ...(await getOne(tx, twId)), noteSrlNo: note.srlNo };
}

/** BR-TWH-02: entries for the tax a customer withheld on a verified BRV (income / sales tax). */
export async function fromBrv(tx, actor, brv) {
  for (const [kind, amount] of [
    ['IT', brv.tax],
    ['ST', brv.salesTax],
  ]) {
    if (!amount || dec(amount).lte(0)) continue;
    await create(tx, actor, brv.brnch, {
      customerCode: brv.customerCode,
      taxKind: kind,
      date: brv.brvDate,
      amount: moneyStr(amount),
      docType: 'BRV',
      docNo: String(brv.receiptNo),
      remarks: `Withheld on BRV ${brv.receiptNo}`,
    });
  }
}

/** BR-TWH-02: a bounced BRV's entries are reversed (those without a challan). */
export async function reverseForBrv(tx, actor, brnch, receiptNo, reason) {
  const rows = await tx.many(
    `SELECT w.TW_ID FROM TAX_WITHHELD w
      WHERE w.BRNCH = :b AND w.DOC_TYPE = 'BRV' AND w.DOC_NO = :n AND w.CERT_RECEIVED = 0
        AND NOT EXISTS (SELECT 1 FROM TAX_WITHHELD r WHERE r.BRNCH = w.BRNCH AND r.DOC_TYPE = 'REV'
                         AND r.DOC_NO = TO_CHAR(w.TW_ID))`,
    { b: brnch, n: String(receiptNo) },
  );
  for (const r of rows) await reverse(tx, actor, Number(r.TW_ID), reason);
}

// ---------------------------------------------------------------- customer tax certificates
const CERT_COLS = `CERT_ID, BRNCH, CUSTOMER_CODE, TAX_KIND, CERT_NO,
  TO_CHAR(VALID_FROM, 'YYYY-MM-DD') AS VF, TO_CHAR(VALID_TO, 'YYYY-MM-DD') AS VT, REMARKS, STATUS,
  ROW_VER, CREATED_BY, CREATED_ON, CANCELLED_BY, CANCELLED_ON, CANCEL_REASON`;

const mapCert = (r) => ({
  certId: Number(r.CERT_ID),
  brnch: Number(r.BRNCH),
  customerCode: r.CUSTOMER_CODE,
  taxKind: r.TAX_KIND,
  certNo: r.CERT_NO,
  validFrom: r.VF,
  validTo: r.VT,
  remarks: r.REMARKS ?? null,
  status: r.STATUS,
  rowVer: Number(r.ROW_VER),
  createdBy: r.CREATED_BY,
  createdOn: r.CREATED_ON,
  cancelledBy: r.CANCELLED_BY ?? null,
  cancelledOn: r.CANCELLED_ON ?? null,
  cancelReason: r.CANCEL_REASON ?? null,
});

/** BR-TWH-01: a customer's certificates, newest first. */
export async function listCerts(tx, brnch, customerCode) {
  const rows = await tx.many(
    `SELECT ${CERT_COLS} FROM CUSTOMER_TAX_CERT WHERE BRNCH = :b AND CUSTOMER_CODE = :c
      ORDER BY VALID_FROM DESC, CERT_ID DESC`,
    { b: brnch, c: customerCode },
  );
  return rows.map(mapCert);
}

/** BR-TWH-01: certificates in effect on a date → { IT, ST } (null = none). */
export async function certsOn(tx, brnch, customerCode, date) {
  const certs = await listCerts(tx, brnch, customerCode);
  return { IT: certInEffect(certs, 'IT', date), ST: certInEffect(certs, 'ST', date) };
}

async function getCert(tx, certId, { forUpdate = false } = {}) {
  const r = await tx.one(
    `SELECT ${CERT_COLS} FROM CUSTOMER_TAX_CERT WHERE CERT_ID = :id${forUpdate ? ' FOR UPDATE' : ''}`,
    { id: certId },
  );
  if (!r) throw Errors.notFound(`Tax certificate ${certId}`);
  return mapCert(r);
}
export { getCert };

/** BR-TWH-01: add a certificate; two active certificates of one kind may not overlap. */
export async function createCert(tx, actor, brnch, customerCode, body) {
  const c = await tx.one(
    'SELECT CUSTOMER_CODE FROM CUSTOMER_INFO WHERE BRNCH = :b AND CUSTOMER_CODE = :c FOR UPDATE',
    { b: brnch, c: customerCode },
  );
  if (!c) throw Errors.notFound(`Customer ${customerCode}`);
  const clash = (await listCerts(tx, brnch, customerCode)).find(
    (x) =>
      x.status === 'ACTIVE' &&
      x.taxKind === body.taxKind &&
      x.validFrom <= body.validTo &&
      x.validTo >= body.validFrom,
  );
  if (clash)
    throw Errors.rule(
      'BR-TWH-01',
      `Certificate ${clash.certNo} (${clash.validFrom} to ${clash.validTo}) already covers part of this period`,
    );
  const id = await tx.nextId('SEQ_CUSTOMER_TAX_CERT');
  await tx.exec(
    `INSERT INTO CUSTOMER_TAX_CERT (CERT_ID, BRNCH, CUSTOMER_CODE, TAX_KIND, CERT_NO, VALID_FROM,
       VALID_TO, REMARKS, STATUS, ROW_VER, CREATED_BY, CREATED_ON)
     VALUES (:id, :b, :c, :k, :no, TO_DATE(:vf, 'YYYY-MM-DD'), TO_DATE(:vt, 'YYYY-MM-DD'), :rem,
       'ACTIVE', 1, :u, :now)`,
    {
      id,
      b: brnch,
      c: customerCode,
      k: body.taxKind,
      no: body.certNo,
      vf: body.validFrom,
      vt: body.validTo,
      rem: body.remarks ?? null,
      u: actor.usrid,
      now: actor.now,
    },
  );
  await recordAudit(tx, actor.audit, {
    entity: 'CUSTOMER_TAX_CERT',
    key: String(id),
    action: 'CREATE',
    brnch,
    newValues: { customerCode, ...body },
  });
  return getCert(tx, id);
}

/** BR-TWH-01: a wrong certificate is cancelled (never deleted). */
export async function cancelCert(tx, actor, certId, reason) {
  const cert = await getCert(tx, certId, { forUpdate: true });
  if (cert.status !== 'ACTIVE')
    throw Errors.invalidState(`Certificate ${cert.certNo} is ${cert.status}`);
  await tx.exec(
    `UPDATE CUSTOMER_TAX_CERT SET STATUS = 'CANCELLED', CANCELLED_BY = :u, CANCELLED_ON = :now,
       CANCEL_REASON = :r, ROW_VER = ROW_VER + 1 WHERE CERT_ID = :id`,
    { u: actor.usrid, now: actor.now, r: reason, id: certId },
  );
  await recordAudit(tx, actor.audit, {
    entity: 'CUSTOMER_TAX_CERT',
    key: String(certId),
    action: 'CANCEL',
    brnch: cert.brnch,
    reason,
  });
  return getCert(tx, certId);
}

/** Cancel an entry by a reversing entry (no certificate recorded on it yet). */
export async function reverse(tx, actor, twId, reason) {
  const e = await getOne(tx, twId, { forUpdate: true });
  if (e.docType === 'REV') throw Errors.invalidState('This entry is itself a reversal');
  if (e.reversedBy) throw Errors.invalidState(`Already reversed by entry ${e.reversedBy}`);
  if (dec(e.certReceived).gt(0))
    throw Errors.invalidState('A certificate was recorded on this entry: it cannot be reversed');
  const id = await tx.nextId('SEQ_TAX_WITHHELD');
  await tx.exec(
    `INSERT INTO TAX_WITHHELD (TW_ID, BRNCH, CUSTOMER_CODE, TAX_KIND, DOC_TYPE, DOC_NO, TW_DATE, AMOUNT,
       CERT_RECEIVED, REMARKS, CREATED_BY, CREATED_ON)
     VALUES (:id, :b, :c, :k, 'REV', :dn, TO_DATE(:d, 'YYYY-MM-DD'), :amt, 0, :rem, :u, :now)`,
    {
      id,
      b: e.brnch,
      c: e.customerCode,
      k: e.taxKind,
      dn: String(twId),
      d: e.date,
      amt: dec(e.amount).negated().toFixed(2),
      rem: `Reverses entry ${twId}: ${reason}`.slice(0, 400),
      u: actor.usrid,
      now: actor.now,
    },
  );
  await recordAudit(tx, actor.audit, {
    entity: ENTITY,
    key: String(twId),
    action: 'REVERSE',
    brnch: e.brnch,
    reason,
    newValues: { reversedBy: id },
  });
  return getOne(tx, id);
}
