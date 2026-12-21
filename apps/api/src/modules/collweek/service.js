// Weekly collection incentive (BR-INC-09, user 21 Dec 2026; see shared weekly-collection.js).
// Slab sheets (DOC_SEQUENCE 'CSL') are valid from a date until a later one; the sheet of a week is
// the latest ACTIVE sheet valid from on or before the week's Sunday. A customer's net collection of
// the week (BR-INC-04 collection rule, less sales tax paid by the customer, BR-INC-08) picks the
// range it falls in. Accounts selects customers; each gets one credit note posted to both ledgers
// at once (NOTE_TYPE_COLLECTION_INC, SOURCE_RUN 'CWK yyyymmdd'); once per customer and week (BR-INC-03).
import {
  businessDate,
  dec,
  fiscalYearOf,
  moneyStr,
  weeklyIncentiveText,
  weeklySlab,
} from '@dcl/shared';
import { branchFilter } from '../../lib/branch-scope.js';
import { Errors } from '../../lib/errors.js';
import { paginate } from '../../lib/oracle/paginate.js';
import { recordAudit } from '../audit/service.js';
import { collections } from '../collinc/service.js';
import { createNote, postAtOnce } from '../notes/service.js';
import { nextNumber } from '../numbering/service.js';
import { SettingsReader } from '../settings/service.js';

// BR-INC-09 (user 21 Dec 2026): paid for a date range chosen by Accounts; a customer is paid once
// for any day (ranges of the same customer must not overlap).
const ENTITY = 'COLL_SLAB_SHEET';
const keyOf = (brnch, n) => `${brnch}|${n}`;
const toDate = (iso) => new Date(`${iso}T00:00:00+05:00`);
const n2 = (v) => (v === null || v === undefined ? null : moneyStr(v));

const COLS = `s.BRNCH, s.SHEET_NO, TO_CHAR(s.VALID_FROM, 'YYYY-MM-DD') AS VF, s.REMARKS, s.STATUS,
  s.ROW_VER, s.CREATED_BY, s.CREATED_ON, s.CANCELLED_BY, s.CANCELLED_ON, s.CANCEL_REASON,
  (SELECT COUNT(*) FROM COLL_WEEK_PAID p WHERE p.BRNCH = s.BRNCH AND p.SHEET_NO = s.SHEET_NO) AS PAID`;

async function slabsOf(tx, rows) {
  if (!rows.length) return [];
  const out = [];
  for (const r of rows) {
    const slabs = await tx.many(
      `SELECT AMT_FROM, AMT_TO, INC_AMOUNT FROM COLL_SLAB WHERE BRNCH = :b AND SHEET_NO = :n
        ORDER BY AMT_FROM`,
      { b: r.BRNCH, n: r.SHEET_NO },
    );
    out.push({
      brnch: Number(r.BRNCH),
      sheetNo: String(r.SHEET_NO),
      validFrom: r.VF,
      remarks: r.REMARKS ?? null,
      status: r.STATUS,
      rowVer: Number(r.ROW_VER),
      paidCount: Number(r.PAID ?? 0),
      createdBy: r.CREATED_BY,
      createdOn: r.CREATED_ON,
      cancelledBy: r.CANCELLED_BY ?? null,
      cancelledOn: r.CANCELLED_ON ?? null,
      cancelReason: r.CANCEL_REASON ?? null,
      slabs: slabs.map((s) => ({
        from: moneyStr(s.AMT_FROM),
        to: n2(s.AMT_TO),
        amount: moneyStr(s.INC_AMOUNT),
      })),
    });
  }
  return out;
}

/** @param {{ branches: number[], page?: number, pageSize?: number }} o */
export async function listSheets(tx, o) {
  const bf = branchFilter('s.BRNCH', o.branches);
  const page = await paginate(tx, {
    sql: `SELECT ${COLS} FROM COLL_SLAB_SHEET s WHERE ${bf.sql}
          ORDER BY s.VALID_FROM DESC, s.SHEET_NO DESC, s.BRNCH`,
    binds: bf.binds,
    page: o.page,
    pageSize: o.pageSize,
  });
  return { ...page, items: await slabsOf(tx, page.items) };
}

export async function getSheet(tx, brnch, sheetNo, { forUpdate = false } = {}) {
  const k = { b: brnch, n: Number(sheetNo) };
  if (forUpdate)
    await tx.one(
      'SELECT SHEET_NO FROM COLL_SLAB_SHEET WHERE BRNCH = :b AND SHEET_NO = :n FOR UPDATE',
      k,
    );
  const r = await tx.one(
    `SELECT ${COLS} FROM COLL_SLAB_SHEET s WHERE s.BRNCH = :b AND s.SHEET_NO = :n`,
    k,
  );
  if (!r) throw Errors.notFound(`Collection slab sheet ${sheetNo}`);
  return (await slabsOf(tx, [r]))[0];
}

/** POST /collection-slabs: a slab sheet of my branch, in force from validFrom. */
export async function createSheet(tx, actor, brnch, body) {
  const sheetNo = Number(
    await nextNumber(tx, { brnch, year: fiscalYearOf(actor.now), docType: 'CSL' }),
  );
  await tx.exec(
    `INSERT INTO COLL_SLAB_SHEET (BRNCH, SHEET_NO, VALID_FROM, REMARKS, STATUS, ROW_VER, CREATED_BY, CREATED_ON)
     VALUES (:b, :n, :f, :r, 'ACTIVE', 1, :u, :now)`,
    {
      b: brnch,
      n: sheetNo,
      f: toDate(body.validFrom),
      r: body.remarks ?? null,
      u: actor.usrid.slice(0, 20),
      now: actor.now,
    },
  );
  let i = 0;
  for (const s of body.slabs) {
    i += 1;
    await tx.exec(
      `INSERT INTO COLL_SLAB (BRNCH, SHEET_NO, LINE_NO, AMT_FROM, AMT_TO, INC_AMOUNT)
       VALUES (:b, :n, :i, :f, :t, :a)`,
      { b: brnch, n: sheetNo, i, f: s.from, t: s.to ?? null, a: s.amount },
    );
  }
  await recordAudit(tx, actor.audit, {
    entity: ENTITY,
    key: keyOf(brnch, sheetNo),
    action: 'CREATE',
    brnch,
    newValues: body,
  });
  return getSheet(tx, brnch, sheetNo);
}

/** Cancel a slab sheet nobody has been paid on (never deleted). */
export async function cancelSheet(tx, actor, brnch, sheetNo, rowVer, reason) {
  const s = await getSheet(tx, brnch, sheetNo, { forUpdate: true });
  if (s.rowVer !== rowVer) throw Errors.versionConflict();
  if (s.status !== 'ACTIVE') throw Errors.invalidState(`Slab sheet ${sheetNo} is ${s.status}`);
  if (s.paidCount > 0)
    throw Errors.rule(
      'BR-INC-03',
      `Slab sheet ${sheetNo} has been paid on ${s.paidCount} time(s): enter a new sheet instead`,
    );
  await tx.exec(
    `UPDATE COLL_SLAB_SHEET SET STATUS = 'CANCELLED', CANCELLED_BY = :u, CANCELLED_ON = :now,
       CANCEL_REASON = :r, ROW_VER = ROW_VER + 1 WHERE BRNCH = :b AND SHEET_NO = :n`,
    { u: actor.usrid.slice(0, 20), now: actor.now, r: reason, b: brnch, n: Number(sheetNo) },
  );
  await recordAudit(tx, actor.audit, {
    entity: ENTITY,
    key: keyOf(brnch, sheetNo),
    action: 'CANCEL',
    brnch,
    reason,
  });
  return getSheet(tx, brnch, sheetNo);
}

/**
 * BR-INC-09: a week (Monday weekFrom) — its slab sheet and, per customer with a net collection in
 * a range or already paid, the figures (paid ones as paid, with the credit note).
 */
export async function periodView(tx, brnch, weekFrom, weekTo, now) {
  if (weekTo < weekFrom)
    throw Errors.validation('To must be on or after From', [{ path: 'dateTo' }]);
  const head = await tx.one(
    `SELECT * FROM (SELECT ${COLS} FROM COLL_SLAB_SHEET s
        WHERE s.BRNCH = :b AND s.STATUS = 'ACTIVE' AND s.VALID_FROM <= TO_DATE(:t, 'YYYY-MM-DD')
        ORDER BY s.VALID_FROM DESC, s.SHEET_NO DESC) WHERE ROWNUM = 1`,
    { b: brnch, t: weekTo },
  );
  const sheet = head ? (await slabsOf(tx, [head]))[0] : null;
  const paidRows = await tx.many(
    `SELECT p.CUSTOMER_CODE, c.CUSTOMER_NAME, p.SHEET_NO, p.COLLECTION, p.RETURNS, p.NET_COLLECTION,
            p.AMT_FROM, p.AMT_TO, p.AMOUNT, p.NOTE_SRL, p.PAID_BY, p.PAID_ON
       FROM COLL_WEEK_PAID p
       LEFT JOIN CUSTOMER_INFO c ON c.BRNCH = p.BRNCH AND c.CUSTOMER_CODE = p.CUSTOMER_CODE
      WHERE p.BRNCH = :b AND p.WEEK_FROM <= :t AND NVL(p.DATE_TO, p.WEEK_FROM + 6) >= :f`,
    { b: brnch, f: toDate(weekFrom), t: toDate(weekTo) },
  );
  const lines = paidRows.map((p) => ({
    customerCode: p.CUSTOMER_CODE,
    customerName: p.CUSTOMER_NAME ?? null,
    collection: moneyStr(p.COLLECTION),
    returns: moneyStr(p.RETURNS),
    net: moneyStr(p.NET_COLLECTION),
    from: moneyStr(p.AMT_FROM),
    to: n2(p.AMT_TO),
    amount: moneyStr(p.AMOUNT),
    noteSrlNo: String(p.NOTE_SRL),
    paidBy: p.PAID_BY,
    paidOn: p.PAID_ON,
  }));
  const paid = new Set(lines.map((l) => l.customerCode));
  if (sheet)
    for (const c of await collections(tx, brnch, { dateFrom: weekFrom, dateTo: weekTo })) {
      if (paid.has(c.customerCode)) continue;
      const net = dec(c.collection).minus(dec(c.returns));
      const slab = weeklySlab(net, sheet.slabs);
      if (!slab) continue;
      lines.push({
        customerCode: c.customerCode,
        customerName: c.customerName,
        collection: c.collection,
        returns: c.returns,
        net: moneyStr(net),
        ...slab,
        noteSrlNo: null,
        paidBy: null,
        paidOn: null,
      });
    }
  lines.sort((a, b) => a.customerCode.localeCompare(b.customerCode));
  return {
    brnch,
    dateFrom: weekFrom,
    dateTo: weekTo,
    over: businessDate(now) > weekTo,
    sheet,
    total: moneyStr(lines.reduce((s, l) => s.plus(dec(l.amount)), dec(0))),
    lines,
  };
}

/**
 * BR-INC-09: pay the selected customers of a week that is over — one credit note each, posted to
 * both ledgers at once; a customer already paid for the week is refused (BR-INC-03).
 */
export async function payPeriod(tx, actor, brnch, weekFrom, weekTo, customers) {
  let w = await periodView(tx, brnch, weekFrom, weekTo, actor.now);
  if (!w.over) throw Errors.rule('BR-INC-09', `The period ${weekFrom} – ${weekTo} is not over yet`);
  if (!w.sheet)
    throw Errors.rule('BR-INC-09', `No collection slab sheet is in force for ${weekFrom}`);
  // serialise payments on the sheet, then read the week again (PK also stops a double payment)
  await getSheet(tx, brnch, w.sheet.sheetNo, { forUpdate: true });
  w = await periodView(tx, brnch, weekFrom, weekTo, actor.now);
  const byCode = new Map(w.lines.map((l) => [l.customerCode, l]));
  const noteType = (await new SettingsReader(tx).get(brnch, 'NOTE_TYPE_COLLECTION_INC')) ?? '011';
  const today = businessDate(actor.now);
  const text = weeklyIncentiveText(weekFrom, weekTo);
  for (const code of customers) {
    const l = byCode.get(code);
    if (!l) throw Errors.rule('BR-INC-09', `Customer ${code} has no incentive for this week`);
    if (l.noteSrlNo)
      throw Errors.rule('BR-INC-03', `Customer ${code} was paid for this week (CN ${l.noteSrlNo})`);
    const note = await createNote(
      tx,
      actor,
      brnch,
      {
        kind: 'C',
        noteType,
        date: today,
        customerCode: code,
        remarks:
          `Collection incentive ${weekFrom} to ${weekTo} (slab sheet ${w.sheet.sheetNo}): net collection ${l.net}`.slice(
            0,
            500,
          ),
        lines: [{ particular: text, amount: l.amount }],
        collectionAmount: l.net,
      },
      {
        sourceRun: `CWK ${weekFrom.replaceAll('-', '').slice(2)}-${weekTo.replaceAll('-', '').slice(2)}`,
      },
    );
    await postAtOnce(tx, actor, brnch, 'C', note.srlNo);
    await tx.exec(
      `INSERT INTO COLL_WEEK_PAID (BRNCH, WEEK_FROM, CUSTOMER_CODE, SHEET_NO, COLLECTION, RETURNS,
         NET_COLLECTION, AMT_FROM, AMT_TO, AMOUNT, NOTE_SRL, PAID_BY, PAID_ON, DATE_TO)
       VALUES (:b, :w, :c, :s, :coll, :ret, :net, :f, :t, :a, :srl, :u, :now, :dt)`,
      {
        b: brnch,
        w: toDate(weekFrom),
        dt: toDate(weekTo),
        c: code,
        s: Number(w.sheet.sheetNo),
        coll: l.collection,
        ret: l.returns,
        net: l.net,
        f: l.from,
        t: l.to,
        a: l.amount,
        srl: Number(note.srlNo),
        u: actor.usrid.slice(0, 20),
        now: actor.now,
      },
    );
  }
  await recordAudit(tx, actor.audit, {
    entity: 'COLL_WEEK',
    key: `${brnch}|${weekFrom}|${weekTo}`,
    action: 'PAY',
    brnch,
    newValues: { customers, sheetNo: w.sheet.sheetNo, noteType },
  });
  return periodView(tx, brnch, weekFrom, weekTo, actor.now);
}
