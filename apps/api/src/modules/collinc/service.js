// Collection (deal) incentive runs (BR-INC-04, user process 10 Dec 2026; Marketing's sheet
// "Incentive on collection from … to …"). A run is entered for a period with one line per dealer
// (booking rate, incentive per ton, collection of another period to leave out); the collection
// and cheque returns come from the BRVs:
//   collection = BRVs dated in the period that were verified (VERIFIED / CLEARED / BOUNCED),
//   returns    = BRVs bounced with a return date in the period.
// DRAFT → commit → one DRAFT credit note per dealer with an amount (type NOTE_TYPE_COLLECTION_INC,
// SOURCE_RUN 'CIN n', net collection and qty in the legacy incentive columns) → the notes follow
// BR-NOTE-03. A dealer cannot be paid twice for overlapping periods (BR-INC-03). A DRAFT run can
// be cancelled; a committed run's notes are cancelled / reversed one by one.
import {
  businessDate,
  collectionIncentive,
  collectionIncentiveText,
  dec,
  fiscalYearOf,
  moneyStr,
} from '@dcl/shared';
import { branchFilter } from '../../lib/branch-scope.js';
import { Errors } from '../../lib/errors.js';
import { paginate } from '../../lib/oracle/paginate.js';
import { BRV_STATUS_SQL } from '../brv/repo.js';
import { recordAudit } from '../audit/service.js';
import { createNote } from '../notes/service.js';
import { nextNumber } from '../numbering/service.js';
import { SettingsReader } from '../settings/service.js';

const ENTITY = 'COLL_INC_RUN';
const MANUAL_RUNS_CLOSED = true; // BR-INC-09: new and draft runs can no longer be paid
export const runTag = (runNo) => `CIN ${runNo}`;
const keyOf = (brnch, runNo) => `${brnch}|${runNo}`;
const toDate = (iso) => new Date(`${iso}T00:00:00+05:00`);

const RUN_COLS = `r.BRNCH, r.RUN_NO, TO_CHAR(r.DATE_FROM, 'YYYY-MM-DD') AS DF,
  TO_CHAR(r.DATE_TO, 'YYYY-MM-DD') AS DT, r.REMARKS, r.STATUS, r.ROW_VER, r.CREATED_BY, r.CREATED_ON,
  r.COMMITTED_BY, r.COMMITTED_ON, r.CANCEL_REASON,
  (SELECT COUNT(*) FROM COLL_INC_LINE l WHERE l.BRNCH = r.BRNCH AND l.RUN_NO = r.RUN_NO) AS LINES,
  (SELECT SUM(l.AMOUNT) FROM COLL_INC_LINE l WHERE l.BRNCH = r.BRNCH AND l.RUN_NO = r.RUN_NO) AS TOTAL,
  (SELECT SUM(l.INC_QTY) FROM COLL_INC_LINE l WHERE l.BRNCH = r.BRNCH AND l.RUN_NO = r.RUN_NO) AS QTY`;

const mapRun = (r) => ({
  brnch: Number(r.BRNCH),
  runNo: String(r.RUN_NO),
  dateFrom: r.DF,
  dateTo: r.DT,
  remarks: r.REMARKS ?? null,
  status: r.STATUS,
  rowVer: Number(r.ROW_VER),
  lines: Number(r.LINES ?? 0),
  total: moneyStr(r.TOTAL ?? 0),
  qty: moneyStr(r.QTY ?? 0),
  createdBy: r.CREATED_BY,
  createdOn: r.CREATED_ON,
  committedBy: r.COMMITTED_BY ?? null,
  committedOn: r.COMMITTED_ON ?? null,
  cancelReason: r.CANCEL_REASON ?? null,
});

/** @param {{ branches: number[], page?: number, pageSize?: number }} o */
export async function listRuns(tx, o) {
  const bf = branchFilter('r.BRNCH', o.branches);
  const page = await paginate(tx, {
    sql: `SELECT ${RUN_COLS} FROM COLL_INC_RUN r WHERE ${bf.sql} ORDER BY r.DATE_TO DESC, r.RUN_NO DESC`,
    binds: bf.binds,
    page: o.page,
    pageSize: o.pageSize,
  });
  return { ...page, items: page.items.map(mapRun) };
}

export async function getRun(tx, brnch, runNo, { forUpdate = false } = {}) {
  if (forUpdate)
    await tx.one('SELECT RUN_NO FROM COLL_INC_RUN WHERE BRNCH = :b AND RUN_NO = :n FOR UPDATE', {
      b: brnch,
      n: runNo,
    });
  const r = await tx.one(
    `SELECT ${RUN_COLS} FROM COLL_INC_RUN r WHERE r.BRNCH = :b AND r.RUN_NO = :n`,
    { b: brnch, n: runNo },
  );
  if (!r) throw Errors.notFound(`Collection incentive run ${runNo}`);
  const lines = await tx.many(
    `SELECT l.LINE_NO, l.CUSTOMER_CODE, c.CUSTOMER_NAME, l.COLLECTION, l.RETURNS, l.ADJUSTMENT,
            l.NET_COLLECTION, l.BOOKING_RATE, l.INC_QTY, l.RATE_PER_TON, l.AMOUNT, l.NOTE_SRL,
            l.REMARKS, NVL(n.DOC_STATUS, CASE WHEN n.SRL_NO IS NULL THEN NULL ELSE 'POSTED' END) AS NOTE_STATUS
       FROM COLL_INC_LINE l
       LEFT JOIN CUSTOMER_INFO c ON c.BRNCH = l.BRNCH AND c.CUSTOMER_CODE = l.CUSTOMER_CODE
       LEFT JOIN CREDIT_NOTE n ON n.BRNCH = l.BRNCH AND n.SRL_NO = l.NOTE_SRL AND n.DB_CR_CD = 'C'
      WHERE l.BRNCH = :b AND l.RUN_NO = :n ORDER BY l.LINE_NO`,
    { b: brnch, n: runNo },
  );
  return {
    ...mapRun(r),
    lines: lines.map((l) => ({
      lineNo: Number(l.LINE_NO),
      customerCode: l.CUSTOMER_CODE,
      customerName: l.CUSTOMER_NAME ?? null,
      collection: moneyStr(l.COLLECTION),
      returns: moneyStr(l.RETURNS),
      adjustment: moneyStr(l.ADJUSTMENT),
      net: moneyStr(l.NET_COLLECTION),
      bookingRate: moneyStr(l.BOOKING_RATE),
      qty: moneyStr(l.INC_QTY),
      ratePerTon: moneyStr(l.RATE_PER_TON),
      amount: moneyStr(l.AMOUNT),
      noteSrlNo: l.NOTE_SRL === null ? null : String(l.NOTE_SRL),
      noteStatus: l.NOTE_STATUS ?? null,
      remarks: l.REMARKS ?? null,
    })),
  };
}

// BR-INC-08: a BRV with sales tax filled in (the customer pays the ST himself) counts without it
const NET_AMOUNT = '(NVL(r.AMOUNT, 0) - NVL(r.SALES_TAX, 0))';

/**
 * BR-INC-04: collection and cheque returns per dealer in a period (only dealers with either),
 * with the booking rate of the dealer's latest OC up to the period end (consumer price).
 * @param {string[]} [customers] limit to these dealers
 */
export async function collections(tx, brnch, { dateFrom, dateTo, customers }) {
  const binds = { b: brnch, f: dateFrom, t: dateTo };
  let only = '';
  if (customers?.length) {
    const names = customers.map((c, i) => {
      binds[`c${i}`] = c;
      return `:c${i}`;
    });
    only = `AND r.CUSTOMER_CODE IN (${names.join(', ')})`;
  }
  const rows = await tx.many(
    `SELECT x.CUSTOMER_CODE, MAX(c.CUSTOMER_NAME) AS CUSTOMER_NAME, SUM(x.COLL) AS COLL,
            SUM(x.RET) AS RET,
            (SELECT MAX(o.CONS_PRICE) KEEP (DENSE_RANK LAST ORDER BY o.ORDER_DATE, o.ORDER_NO)
               FROM ORDER_CONFIRM o
              WHERE o.BRNCH = :b AND o.CUSTOMER_CODE = x.CUSTOMER_CODE
                AND o.ORDER_DATE < TO_DATE(:t, 'YYYY-MM-DD') + 1
                AND NVL(o.DOC_STATUS, 'CONFIRMED') <> 'CANCELLED' AND NVL(o.CONS_PRICE, 0) > 0) AS RATE
       FROM (SELECT r.CUSTOMER_CODE, ${NET_AMOUNT} AS COLL, 0 AS RET
               FROM CASH_CHEQUE_RECEIPTS r
              WHERE r.BRNCH = :b AND r.CASH_CHEQ_CD = 'Q'
                AND ${BRV_STATUS_SQL} IN ('VERIFIED', 'CLEARED', 'BOUNCED')
                AND r.CR_DATE >= TO_DATE(:f, 'YYYY-MM-DD') AND r.CR_DATE < TO_DATE(:t, 'YYYY-MM-DD') + 1
                ${only}
             UNION ALL
             SELECT r.CUSTOMER_CODE, 0, ${NET_AMOUNT}
               FROM CASH_CHEQUE_RECEIPTS r
              WHERE r.BRNCH = :b AND r.CASH_CHEQ_CD = 'Q' AND ${BRV_STATUS_SQL} = 'BOUNCED'
                AND r.RETURN_DATE >= TO_DATE(:f, 'YYYY-MM-DD')
                AND r.RETURN_DATE < TO_DATE(:t, 'YYYY-MM-DD') + 1
                ${only}) x
       LEFT JOIN CUSTOMER_INFO c ON c.BRNCH = :b AND c.CUSTOMER_CODE = x.CUSTOMER_CODE
      GROUP BY x.CUSTOMER_CODE
      ORDER BY x.CUSTOMER_CODE`,
    binds,
    { maxRows: 5000 },
  );
  return rows.map((r) => ({
    customerCode: r.CUSTOMER_CODE,
    customerName: r.CUSTOMER_NAME ?? null,
    collection: moneyStr(r.COLL ?? 0),
    returns: moneyStr(r.RET ?? 0),
    bookingRate: r.RATE === null || r.RATE === undefined ? null : moneyStr(r.RATE),
  }));
}

/** BR-INC-03: dealers already in another committed run of an overlapping period. */
async function alreadyPaid(tx, brnch, { dateFrom, dateTo, runNo }, customers) {
  if (!customers.length) return [];
  const binds = { b: brnch, f: dateFrom, t: dateTo, n: runNo ?? -1 };
  const names = customers.map((c, i) => {
    binds[`c${i}`] = c;
    return `:c${i}`;
  });
  const rows = await tx.many(
    `SELECT DISTINCT l.CUSTOMER_CODE, l.RUN_NO
       FROM COLL_INC_LINE l JOIN COLL_INC_RUN r ON r.BRNCH = l.BRNCH AND r.RUN_NO = l.RUN_NO
      WHERE l.BRNCH = :b AND r.STATUS = 'COMMITTED' AND r.RUN_NO <> :n
        AND r.DATE_FROM <= TO_DATE(:t, 'YYYY-MM-DD') AND r.DATE_TO >= TO_DATE(:f, 'YYYY-MM-DD')
        AND l.CUSTOMER_CODE IN (${names.join(', ')})`,
    binds,
  );
  return rows.map((r) => ({ customerCode: r.CUSTOMER_CODE, runNo: String(r.RUN_NO) }));
}

/** POST /collection-incentives: a DRAFT run of my branch with the collection worked out. */
export async function createRun(tx, actor, brnch, body) {
  // BR-INC-09 (user 21 Dec 2026): the manual runs are closed; the weekly collection incentive pays
  if (MANUAL_RUNS_CLOSED)
    throw Errors.rule(
      'BR-INC-09',
      'Manual collection incentive runs are closed: use the weekly collection incentive',
    );
  if (body.dateTo > businessDate(actor.now))
    throw Errors.rule('BR-INC-04', 'The period cannot end in the future');
  const codes = body.lines.map((l) => l.customerCode);
  const known = await tx.many(
    `SELECT CUSTOMER_CODE FROM CUSTOMER_INFO WHERE BRNCH = :b AND CUSTOMER_CODE IN (${codes
      .map((_, i) => `:c${i}`)
      .join(', ')})`,
    { b: brnch, ...Object.fromEntries(codes.map((c, i) => [`c${i}`, c])) },
  );
  const missing = codes.filter((c) => !known.some((k) => k.CUSTOMER_CODE === c));
  if (missing.length) throw Errors.notFound(`Customer ${missing.join(', ')}`);
  const paid = await alreadyPaid(tx, brnch, body, codes);
  if (paid.length)
    throw Errors.rule(
      'BR-INC-03',
      `Already paid for an overlapping period: ${paid.map((p) => `${p.customerCode} (run ${p.runNo})`).join(', ')}`,
      { paid },
    );
  const coll = new Map(
    (await collections(tx, brnch, { ...body, customers: codes })).map((c) => [c.customerCode, c]),
  );
  const runNo = Number(
    await nextNumber(tx, { brnch, year: fiscalYearOf(actor.now), docType: 'CIN' }),
  );
  await tx.exec(
    `INSERT INTO COLL_INC_RUN (BRNCH, RUN_NO, DATE_FROM, DATE_TO, REMARKS, STATUS, ROW_VER,
       CREATED_BY, CREATED_ON)
     VALUES (:b, :n, :df, :dt, :rem, 'DRAFT', 1, :u, :now)`,
    {
      b: brnch,
      n: runNo,
      df: toDate(body.dateFrom),
      dt: toDate(body.dateTo),
      rem: body.remarks ?? null,
      u: actor.usrid,
      now: actor.now,
    },
  );
  let lineNo = 0;
  for (const l of body.lines) {
    lineNo += 1;
    const c = coll.get(l.customerCode) ?? { collection: '0.00', returns: '0.00' };
    const calc = collectionIncentive({ ...c, ...l, adjustment: l.adjustment ?? 0 });
    await tx.exec(
      `INSERT INTO COLL_INC_LINE (BRNCH, RUN_NO, LINE_NO, CUSTOMER_CODE, COLLECTION, RETURNS,
         ADJUSTMENT, NET_COLLECTION, BOOKING_RATE, INC_QTY, RATE_PER_TON, AMOUNT, REMARKS)
       VALUES (:b, :n, :ln, :c, :coll, :ret, :adj, :net, :br, :q, :rt, :amt, :rem)`,
      {
        b: brnch,
        n: runNo,
        ln: lineNo,
        c: l.customerCode,
        coll: c.collection,
        ret: c.returns,
        adj: moneyStr(l.adjustment ?? 0),
        net: calc.net,
        br: l.bookingRate,
        q: calc.qty,
        rt: l.ratePerTon,
        amt: calc.amount,
        rem: l.remarks ?? null,
      },
    );
  }
  await recordAudit(tx, actor.audit, {
    entity: ENTITY,
    key: keyOf(brnch, runNo),
    action: 'CREATE',
    brnch,
    newValues: { dateFrom: body.dateFrom, dateTo: body.dateTo, lines: body.lines.length },
  });
  return getRun(tx, brnch, runNo);
}

/** DRAFT → COMMITTED: one DRAFT credit note per dealer with an amount (BR-INC-04). */
export async function commitRun(tx, actor, brnch, runNo, rowVer) {
  // BR-INC-09 (user 21 Dec 2026): the manual runs are closed; the weekly collection incentive pays
  if (MANUAL_RUNS_CLOSED)
    throw Errors.rule(
      'BR-INC-09',
      'Manual collection incentive runs are closed: use the weekly collection incentive',
    );
  const run = await getRun(tx, brnch, runNo, { forUpdate: true });
  if (run.rowVer !== rowVer) throw Errors.versionConflict();
  if (run.status !== 'DRAFT') throw Errors.invalidState(`Run ${runNo} is ${run.status}`);
  const paid = await alreadyPaid(
    tx,
    brnch,
    { ...run, runNo: Number(runNo) },
    run.lines.map((l) => l.customerCode),
  );
  if (paid.length)
    throw Errors.rule(
      'BR-INC-03',
      `Already paid for an overlapping period: ${paid.map((p) => `${p.customerCode} (run ${p.runNo})`).join(', ')}`,
      { paid },
    );
  const noteType = (await new SettingsReader(tx).get(brnch, 'NOTE_TYPE_COLLECTION_INC')) ?? '011';
  const today = businessDate(actor.now);
  for (const l of run.lines) {
    if (!dec(l.amount).gt(0)) continue;
    const text = collectionIncentiveText({ ...run, qty: l.qty, ratePerTon: l.ratePerTon });
    const note = await createNote(
      tx,
      actor,
      brnch,
      {
        kind: 'C',
        noteType,
        date: today,
        customerCode: l.customerCode,
        remarks: l.remarks ? `${text} · ${l.remarks}`.slice(0, 500) : text,
        lines: [{ particular: text.slice(0, 60), amount: l.amount }],
        collectionAmount: l.net,
        incentiveQty: l.qty,
      },
      { sourceRun: runTag(runNo) },
    );
    await tx.exec(
      'UPDATE COLL_INC_LINE SET NOTE_SRL = :s WHERE BRNCH = :b AND RUN_NO = :n AND LINE_NO = :ln',
      { s: Number(note.srlNo), b: brnch, n: runNo, ln: l.lineNo },
    );
  }
  await tx.exec(
    `UPDATE COLL_INC_RUN SET STATUS = 'COMMITTED', COMMITTED_BY = :u, COMMITTED_ON = :now,
       ROW_VER = ROW_VER + 1 WHERE BRNCH = :b AND RUN_NO = :n`,
    { u: actor.usrid, now: actor.now, b: brnch, n: runNo },
  );
  await recordAudit(tx, actor.audit, {
    entity: ENTITY,
    key: keyOf(brnch, runNo),
    action: 'COMMIT',
    brnch,
    newValues: { total: run.total, noteType },
  });
  return getRun(tx, brnch, runNo);
}

/** Cancel a DRAFT run (a committed run's notes are cancelled / reversed one by one). */
export async function cancelRun(tx, actor, brnch, runNo, rowVer, reason) {
  const run = await getRun(tx, brnch, runNo, { forUpdate: true });
  if (run.rowVer !== rowVer) throw Errors.versionConflict();
  if (run.status !== 'DRAFT')
    throw Errors.invalidState(
      `Run ${runNo} is ${run.status}: cancel or reverse its credit notes instead`,
    );
  await tx.exec(
    `UPDATE COLL_INC_RUN SET STATUS = 'CANCELLED', CANCELLED_BY = :u, CANCELLED_ON = :now,
       CANCEL_REASON = :r, ROW_VER = ROW_VER + 1 WHERE BRNCH = :b AND RUN_NO = :n`,
    { u: actor.usrid, now: actor.now, r: reason, b: brnch, n: runNo },
  );
  await recordAudit(tx, actor.audit, {
    entity: ENTITY,
    key: keyOf(brnch, runNo),
    action: 'CANCEL',
    brnch,
    reason,
  });
  return getRun(tx, brnch, runNo);
}
