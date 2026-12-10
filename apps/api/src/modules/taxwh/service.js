// Tax withheld by customers (TASKS P4-05, SCHEMA TAX_WITHHELD, REQUIREMENTS_SPEC R12 block 7):
// a register of income tax (IT) / sales tax (ST) that customers deducted when paying DCL, and the
// tax certificates received against each entry (CERT_RECEIVED, never above the amount). It does
// not post to the customer ledgers (BUSINESS_RULES §13 lists no posting for it). Rows are never
// changed except CERT_RECEIVED: a wrong entry is cancelled by a reversing entry (negative amount,
// DOC_TYPE 'REV', DOC_NO = the entry), allowed while no certificate was recorded on it.
// Permissions: note.view / note.create (no tax-withheld permission in PERMISSIONS.md: default to
// confirm with Finance).
//
// Process (user, 10 Dec 2026, corrected the same day; BR-TWH-01…05): DCL holds income tax /
// sales tax (exemption) certificates that cover ALL customers of the branch (TAX_EXEMPT_CERT).
// While none is in effect a customer pays the amount less the tax it withholds. The BRV carries
// that tax (TAX = income tax, SALES_TAX = sales tax); verifying the BRV writes the entries here
// (DOC_TYPE BRV) — the register only, the customer ledger is credited with the amount paid. A
// bounce reverses the entries without a challan. The customer later e-mails the tax challan; it
// is recorded on the income tax form / sales tax form against the withheld
// entry, found by its BRV number (TAX_CHALLAN, dated) and at once posts a withholding-tax credit
// note (NOTE_TYPE_WHT) to the customer's ledgers — the challan is the evidence, so no NOTE_POST
// request. The register then shows that BRV's tax as received (BR-TWH-05).
import { TAX_KINDS, businessDate, certInEffect, challanStatus, dec, moneyStr } from '@dcl/shared';
import { branchFilter } from '../../lib/branch-scope.js';
import { Errors } from '../../lib/errors.js';
import { paginate } from '../../lib/oracle/paginate.js';
import { recordAudit } from '../audit/service.js';
import { createNote, postAtOnce } from '../notes/service.js';
import { SettingsReader } from '../settings/service.js';

const ENTITY = 'TAX_WITHHELD';
const COLS = `w.TW_ID, w.BRNCH, w.CUSTOMER_CODE, c.CUSTOMER_NAME, w.TAX_KIND, w.DOC_TYPE, w.DOC_NO,
  TO_CHAR(w.TW_DATE, 'YYYY-MM-DD') AS TW_DATE, w.AMOUNT, w.CERT_RECEIVED, w.REMARKS, w.CREATED_BY,
  w.CREATED_ON,
  (SELECT MIN(r.TW_ID) FROM TAX_WITHHELD r WHERE r.BRNCH = w.BRNCH AND r.DOC_TYPE = 'REV'
     AND r.DOC_NO = TO_CHAR(w.TW_ID)) AS REVERSED_BY,
  (SELECT TO_CHAR(MAX(ch.CHALLAN_DATE), 'YYYY-MM-DD') FROM TAX_CHALLAN ch WHERE ch.TW_ID = w.TW_ID)
    AS RCV_DATE,
  (SELECT MAX(ch.NOTE_SRL) FROM TAX_CHALLAN ch WHERE ch.TW_ID = w.TW_ID) AS RCV_NOTE`;
const NOT_REVERSED = `NOT EXISTS (SELECT 1 FROM TAX_WITHHELD r WHERE r.BRNCH = w.BRNCH
  AND r.DOC_TYPE = 'REV' AND r.DOC_NO = TO_CHAR(w.TW_ID))`;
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
    challanStatus:
      r.DOC_TYPE === 'REV' || r.REVERSED_BY !== null || amount.lte(0)
        ? 'REVERSED'
        : challanStatus({ amount, certReceived: cert }),
    remarks: r.REMARKS ?? null,
    createdBy: r.CREATED_BY,
    createdOn: r.CREATED_ON,
    reversedBy: r.REVERSED_BY === null ? null : Number(r.REVERSED_BY),
    receivedOn: r.RCV_DATE ?? null,
    noteSrlNo: r.RCV_NOTE === null || r.RCV_NOTE === undefined ? null : String(r.RCV_NOTE),
  };
}

/** @param {{ branches: number[], customer?: string, brv?: string, kind?: string, status?: string, from?: string, to?: string, page?: number, pageSize?: number }} o */
export async function list(tx, o) {
  const bf = branchFilter('w.BRNCH', o.branches);
  const binds = { ...bf.binds };
  const where = [bf.sql];
  if (o.customer) {
    where.push('w.CUSTOMER_CODE = :cu');
    binds.cu = o.customer;
  }
  if (o.brv) {
    where.push(`w.DOC_TYPE = 'BRV' AND w.DOC_NO = :brv`);
    binds.brv = o.brv;
  }
  if (o.kind) {
    where.push('w.TAX_KIND = :k');
    binds.k = o.kind;
  }
  // BR-TWH-05: open entries (not a reversal, not reversed) by where their challan stands
  const open = `w.AMOUNT > 0 AND NVL(w.DOC_TYPE, ' ') <> 'REV' AND NOT EXISTS (SELECT 1 FROM
    TAX_WITHHELD r WHERE r.BRNCH = w.BRNCH AND r.DOC_TYPE = 'REV' AND r.DOC_NO = TO_CHAR(w.TW_ID))`;
  if (o.status === 'PENDING') where.push(`${open} AND w.CERT_RECEIVED = 0`);
  if (o.status === 'PARTIAL')
    where.push(`${open} AND w.CERT_RECEIVED > 0 AND w.CERT_RECEIVED < w.AMOUNT`);
  if (o.status === 'RECEIVED') where.push(`${open} AND w.CERT_RECEIVED >= w.AMOUNT`);
  if (o.status === 'OPEN') where.push(`${open} AND w.CERT_RECEIVED < w.AMOUNT`);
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
 * BR-TWH-04: the income tax / sales tax form — the tax the customer kept back on a BRV has come
 * (challan e-mailed): found by the BRV number, the amount never above what is outstanding. Writes
 * a TAX_CHALLAN row (CHALLAN_NO = the BRV number) and posts a withholding-tax credit note
 * (NOTE_TYPE_WHT) to the customer's ledgers at once; the entry then shows the tax as received.
 */
export async function recordReceived(tx, actor, brnch, body) {
  const { taxKind, brvNo, receivedDate, amount, remarks } = body;
  const label = TAX_KINDS[taxKind];
  if (receivedDate > businessDate(actor.now))
    throw Errors.rule('BR-DQ-01', 'The date cannot be in the future', { path: 'receivedDate' });
  const hit = await tx.one(
    `SELECT MIN(CASE WHEN w.CERT_RECEIVED < w.AMOUNT THEN w.TW_ID END) AS OPEN_ID, MIN(w.TW_ID) AS ID
       FROM TAX_WITHHELD w
      WHERE w.BRNCH = :b AND w.DOC_TYPE = 'BRV' AND w.DOC_NO = :n AND w.TAX_KIND = :k
        AND w.AMOUNT > 0 AND ${NOT_REVERSED}`,
    { b: brnch, n: brvNo, k: taxKind },
  );
  if (!hit?.ID) throw Errors.notFound(`${label} withheld on BRV ${brvNo}`);
  const e = await getOne(tx, Number(hit.OPEN_ID ?? hit.ID), { forUpdate: true });
  if (dec(e.outstanding).lte(0))
    throw Errors.rule('BR-TWH-04', `${label} on BRV ${brvNo} is already received`, {
      path: 'brvNo',
    });
  if (dec(amount).gt(dec(e.outstanding)))
    throw Errors.rule(
      'BR-TWH-04',
      `More than the ${label.toLowerCase()} outstanding on BRV ${brvNo} (${e.outstanding})`,
      { path: 'amount' },
    );
  const noteType = (await new SettingsReader(tx).get(brnch, 'NOTE_TYPE_WHT')) ?? '009';
  const created = await createNote(
    tx,
    actor,
    brnch,
    {
      kind: 'C',
      noteType,
      date: receivedDate,
      customerCode: e.customerCode,
      remarks: `${label} withheld on BRV ${brvNo} received${remarks ? ` — ${remarks}` : ''}`.slice(
        0,
        500,
      ),
      lines: [{ particular: `${taxKind} withheld BRV ${brvNo}`.slice(0, 60), amount }],
    },
    { sourceRun: `TWH ${e.twId}` },
  );
  const note = await postAtOnce(tx, actor, brnch, 'C', created.srlNo);
  const next = moneyStr(dec(e.certReceived).plus(dec(amount)));
  await tx.exec('UPDATE TAX_WITHHELD SET CERT_RECEIVED = :v WHERE TW_ID = :id', {
    v: next,
    id: e.twId,
  });
  await tx.exec(
    `INSERT INTO TAX_CHALLAN (CH_ID, BRNCH, TW_ID, CHALLAN_NO, CHALLAN_DATE, AMOUNT, NOTE_SRL,
       REMARKS, CREATED_BY, CREATED_ON, TAX_KIND, CUSTOMER_CODE)
     VALUES (:id, :b, :tw, :no, TO_DATE(:d, 'YYYY-MM-DD'), :amt, :n, :rem, :u, :now, :k, :c)`,
    {
      id: await tx.nextId('SEQ_TAX_CHALLAN'),
      b: brnch,
      tw: e.twId,
      no: brvNo,
      d: receivedDate,
      amt: amount,
      n: Number(note.srlNo),
      rem: remarks ?? null,
      u: actor.usrid,
      now: actor.now,
      k: taxKind,
      c: e.customerCode,
    },
  );
  await recordAudit(tx, actor.audit, {
    entity: ENTITY,
    key: String(e.twId),
    action: 'RECEIVED',
    brnch,
    reason: remarks ?? null,
    oldValues: { certReceived: e.certReceived },
    newValues: { certReceived: next, added: amount, receivedDate, noteSrlNo: note.srlNo },
  });
  return { ...(await getOne(tx, e.twId)), noteStatus: note.status };
}

/**
 * BR-TWH-05: how many BRVs' tax has come (challan recorded) and how many not, per kind —
 * open entries (not reversals, not reversed) dated in the period.
 */
export async function challanSummary(tx, { brnch, from, to }) {
  const rows = await tx.many(
    `SELECT w.TAX_KIND,
            SUM(CASE WHEN w.CERT_RECEIVED >= w.AMOUNT THEN 1 ELSE 0 END) AS N_REC,
            SUM(CASE WHEN w.CERT_RECEIVED > 0 AND w.CERT_RECEIVED < w.AMOUNT THEN 1 ELSE 0 END) AS N_PART,
            SUM(CASE WHEN w.CERT_RECEIVED = 0 THEN 1 ELSE 0 END) AS N_PEND,
            SUM(w.AMOUNT) AS AMT, SUM(w.CERT_RECEIVED) AS GOT
       FROM TAX_WITHHELD w
      WHERE w.BRNCH = :b AND w.AMOUNT > 0 AND NVL(w.DOC_TYPE, ' ') <> 'REV'
        AND NOT EXISTS (SELECT 1 FROM TAX_WITHHELD r WHERE r.BRNCH = w.BRNCH AND r.DOC_TYPE = 'REV'
                         AND r.DOC_NO = TO_CHAR(w.TW_ID))
        AND (:fr IS NULL OR w.TW_DATE >= TO_DATE(:fr, 'YYYY-MM-DD'))
        AND (:tod IS NULL OR w.TW_DATE < TO_DATE(:tod, 'YYYY-MM-DD') + 1)
      GROUP BY w.TAX_KIND ORDER BY w.TAX_KIND`,
    { b: brnch, fr: from ?? null, tod: to ?? null },
  );
  return rows.map((r) => ({
    taxKind: r.TAX_KIND,
    received: Number(r.N_REC),
    partial: Number(r.N_PART),
    pending: Number(r.N_PEND),
    withheld: moneyStr(r.AMT),
    challans: moneyStr(r.GOT),
    outstanding: moneyStr(dec(r.AMT).minus(dec(r.GOT))),
  }));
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

// ---------------------------------------------------- DCL tax (exemption) certificates
const CERT_COLS = `CERT_ID, BRNCH, TAX_KIND, CERT_NO,
  TO_CHAR(VALID_FROM, 'YYYY-MM-DD') AS VF, TO_CHAR(VALID_TO, 'YYYY-MM-DD') AS VT, REMARKS, STATUS,
  ROW_VER, CREATED_BY, CREATED_ON, CANCELLED_BY, CANCELLED_ON, CANCEL_REASON`;

const mapCert = (r) => ({
  certId: Number(r.CERT_ID),
  brnch: Number(r.BRNCH),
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

/** BR-TWH-01: the branch's certificates (all customers), newest first. */
export async function listCerts(tx, brnch) {
  const rows = await tx.many(
    `SELECT ${CERT_COLS} FROM TAX_EXEMPT_CERT WHERE BRNCH = :b ORDER BY VALID_FROM DESC, CERT_ID DESC`,
    { b: brnch },
  );
  return rows.map(mapCert);
}

/** BR-TWH-01: certificates in effect on a date → { IT, ST } (null = none). */
export async function certsOn(tx, brnch, date) {
  const certs = await listCerts(tx, brnch);
  return { IT: certInEffect(certs, 'IT', date), ST: certInEffect(certs, 'ST', date) };
}

async function getCert(tx, certId, { forUpdate = false } = {}) {
  const r = await tx.one(
    `SELECT ${CERT_COLS} FROM TAX_EXEMPT_CERT WHERE CERT_ID = :id${forUpdate ? ' FOR UPDATE' : ''}`,
    { id: certId },
  );
  if (!r) throw Errors.notFound(`Tax certificate ${certId}`);
  return mapCert(r);
}
export { getCert };

/** BR-TWH-01: add a certificate; two active certificates of one kind may not overlap. */
export async function createCert(tx, actor, brnch, body) {
  // serialise adds per branch and kind (the overlap check below reads them)
  await tx.many(
    `SELECT CERT_ID FROM TAX_EXEMPT_CERT WHERE BRNCH = :b AND TAX_KIND = :k AND STATUS = 'ACTIVE' FOR UPDATE`,
    { b: brnch, k: body.taxKind },
  );
  const clash = (await listCerts(tx, brnch)).find(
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
  const id = await tx.nextId('SEQ_TAX_EXEMPT_CERT');
  await tx.exec(
    `INSERT INTO TAX_EXEMPT_CERT (CERT_ID, BRNCH, TAX_KIND, CERT_NO, VALID_FROM, VALID_TO, REMARKS,
       STATUS, ROW_VER, CREATED_BY, CREATED_ON)
     VALUES (:id, :b, :k, :no, TO_DATE(:vf, 'YYYY-MM-DD'), TO_DATE(:vt, 'YYYY-MM-DD'), :rem,
       'ACTIVE', 1, :u, :now)`,
    {
      id,
      b: brnch,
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
    entity: 'TAX_EXEMPT_CERT',
    key: String(id),
    action: 'CREATE',
    brnch,
    newValues: body,
  });
  return getCert(tx, id);
}

/** BR-TWH-01: a wrong certificate is cancelled (never deleted). */
export async function cancelCert(tx, actor, certId, reason) {
  const cert = await getCert(tx, certId, { forUpdate: true });
  if (cert.status !== 'ACTIVE')
    throw Errors.invalidState(`Certificate ${cert.certNo} is ${cert.status}`);
  await tx.exec(
    `UPDATE TAX_EXEMPT_CERT SET STATUS = 'CANCELLED', CANCELLED_BY = :u, CANCELLED_ON = :now,
       CANCEL_REASON = :r, ROW_VER = ROW_VER + 1 WHERE CERT_ID = :id`,
    { u: actor.usrid, now: actor.now, r: reason, id: certId },
  );
  await recordAudit(tx, actor.audit, {
    entity: 'TAX_EXEMPT_CERT',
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
