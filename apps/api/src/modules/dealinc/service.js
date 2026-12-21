// Deal collection incentive (BR-INC-07, user 17 Dec 2026; see shared deal-incentive.js). A deal
// sheet is offered for a month (one ACTIVE sheet per month and branch, number from DOC_SEQUENCE
// 'DIN') and applies to all customers. Per product: booking rate and collection slabs (Rs per
// bag). A customer's collection of a product comes through the BRV links to confirmed OCs of that
// product (ORDER_CONFIRM_BRV → ORDER_CONFIRM.PRODUCT_CODE), the same collection rule as the
// collection incentive (BR-INC-04):
//   collection = link amounts of BRVs dated in the month that were verified (VERIFIED / CLEARED /
//                BOUNCED), returns = link amounts of BRVs bounced with a return date in the month.
// BRV money not applied to a confirmed OC has no product and does not count. After the month the
// worker posts one credit note per customer (NOTE_TYPE_DEAL_INC, SOURCE_RUN 'DIN n') straight to
// both ledgers and closes the sheet (BR-INC-03: once). A FAILED run can be run again.
import {
  businessDate,
  dealIncentive,
  dealIncentiveText,
  dec,
  fiscalYearOf,
  moneyStr,
} from '@dcl/shared';
import { branchFilter } from '../../lib/branch-scope.js';
import { Errors } from '../../lib/errors.js';
import { paginate } from '../../lib/oracle/paginate.js';
import { recordAudit } from '../audit/service.js';
import { BRV_STATUS_SQL } from '../brv/repo.js';
import { productCodes } from '../masters/repo.js';
import { createNote, postAtOnce } from '../notes/service.js';
import { nextNumber } from '../numbering/service.js';
import { OC_STATUS_SQL } from '../oc/builder.js';
import { SettingsReader } from '../settings/service.js';

const ENTITY = 'DEAL_INC_SHEET';
export const dealTag = (sheetNo) => `DIN ${sheetNo}`;
const keyOf = (brnch, sheetNo) => `${brnch}|${sheetNo}`;

const COLS = `s.BRNCH, s.SHEET_NO, s.MNTH, TO_CHAR(s.VALID_FROM, 'YYYY-MM-DD') AS VF,
  TO_CHAR(s.VALID_TO, 'YYYY-MM-DD') AS VT, s.REMARKS, s.STATUS, s.INC_STATUS,
  TO_CHAR(s.INC_RUN_ON, 'YYYY-MM-DD') AS INC_RUN_ON, s.INC_ERROR, s.ROW_VER, s.CREATED_BY,
  s.CREATED_ON, s.CANCELLED_BY, s.CANCELLED_ON, s.CANCEL_REASON,
  (SELECT COUNT(*) FROM DEAL_INC_PRODUCT p WHERE p.BRNCH = s.BRNCH AND p.SHEET_NO = s.SHEET_NO) AS PRODUCTS,
  (SELECT SUM(l.AMOUNT) FROM DEAL_INC_LINE l WHERE l.BRNCH = s.BRNCH AND l.SHEET_NO = s.SHEET_NO) AS PAID`;

const mapSheet = (r) => ({
  brnch: Number(r.BRNCH),
  sheetNo: String(r.SHEET_NO),
  month: r.MNTH,
  validFrom: r.VF,
  validTo: r.VT,
  remarks: r.REMARKS ?? null,
  status: r.STATUS,
  incentiveStatus: r.INC_STATUS ?? null,
  incentiveRunOn: r.INC_RUN_ON ?? null,
  incentiveError: r.INC_ERROR ?? null,
  rowVer: Number(r.ROW_VER),
  productCount: Number(r.PRODUCTS ?? 0),
  paid: r.PAID === null || r.PAID === undefined ? null : moneyStr(r.PAID),
  createdBy: r.CREATED_BY,
  createdOn: r.CREATED_ON,
  cancelledBy: r.CANCELLED_BY ?? null,
  cancelledOn: r.CANCELLED_ON ?? null,
  cancelReason: r.CANCEL_REASON ?? null,
});

/** @param {{ branches: number[], month?: string, page?: number, pageSize?: number }} o */
export async function listSheets(tx, o) {
  const bf = branchFilter('s.BRNCH', o.branches);
  const binds = { ...bf.binds };
  const where = [bf.sql];
  if (o.month) {
    where.push('s.MNTH = :m');
    binds.m = o.month;
  }
  const page = await paginate(tx, {
    sql: `SELECT ${COLS} FROM DEAL_INC_SHEET s WHERE ${where.join(' AND ')}
          ORDER BY s.VALID_FROM DESC, s.SHEET_NO DESC, s.BRNCH`,
    binds,
    page: o.page,
    pageSize: o.pageSize,
  });
  return { ...page, items: page.items.map(mapSheet) };
}

/** A deal sheet with its products, slabs and (once worked out) the lines paid. */
export async function getSheet(tx, brnch, sheetNo, { forUpdate = false } = {}) {
  const k = { b: brnch, n: Number(sheetNo) };
  if (forUpdate)
    await tx.one(
      'SELECT SHEET_NO FROM DEAL_INC_SHEET WHERE BRNCH = :b AND SHEET_NO = :n FOR UPDATE',
      k,
    );
  const h = await tx.one(
    `SELECT ${COLS} FROM DEAL_INC_SHEET s WHERE s.BRNCH = :b AND s.SHEET_NO = :n`,
    k,
  );
  if (!h) throw Errors.notFound(`Deal sheet ${sheetNo}`);
  const products = await tx.many(
    `SELECT PRODUCT_CODE, BOOKING_RATE FROM DEAL_INC_PRODUCT WHERE BRNCH = :b AND SHEET_NO = :n
      ORDER BY PRODUCT_CODE`,
    k,
  );
  const slabs = await tx.many(
    `SELECT PRODUCT_CODE, MIN_COLLECTION, RATE_PER_BAG FROM DEAL_INC_SLAB
      WHERE BRNCH = :b AND SHEET_NO = :n ORDER BY PRODUCT_CODE, MIN_COLLECTION`,
    k,
  );
  const lines = await tx.many(
    `SELECT l.*, c.CUSTOMER_NAME FROM DEAL_INC_LINE l
       LEFT JOIN CUSTOMER_INFO c ON c.BRNCH = l.BRNCH AND c.CUSTOMER_CODE = l.CUSTOMER_CODE
      WHERE l.BRNCH = :b AND l.SHEET_NO = :n ORDER BY l.LINE_NO`,
    k,
  );
  const names = new Map((await productCodes(tx, brnch)).map((p) => [p.value, p.label]));
  return {
    ...mapSheet(h),
    products: products.map((p) => ({
      productCode: p.PRODUCT_CODE,
      productName: names.get(p.PRODUCT_CODE) ?? null,
      bookingRate: Number(p.BOOKING_RATE) > 0 ? moneyStr(p.BOOKING_RATE) : null,
      slabs: slabs
        .filter((s) => s.PRODUCT_CODE === p.PRODUCT_CODE)
        .map((s) => ({
          minCollection: moneyStr(s.MIN_COLLECTION),
          ratePerBag: moneyStr(s.RATE_PER_BAG),
        })),
    })),
    lines: lines.map(mapLine),
  };
}

const mapLine = (l) => ({
  customerCode: l.CUSTOMER_CODE,
  customerName: l.CUSTOMER_NAME ?? null,
  productCode: l.PRODUCT_CODE,
  collection: moneyStr(l.COLLECTION),
  returns: moneyStr(l.RETURNS),
  net: moneyStr(l.NET_COLLECTION),
  bookingRate: moneyStr(l.BOOKING_RATE),
  qty: moneyStr(l.QTY_TON),
  bags: moneyStr(l.BAGS),
  minCollection: moneyStr(l.MIN_COLLECTION),
  ratePerBag: moneyStr(l.RATE_PER_BAG),
  amount: moneyStr(l.AMOUNT),
  noteSrlNo: l.NOTE_SRL === null || l.NOTE_SRL === undefined ? null : String(l.NOTE_SRL),
});

/**
 * BR-INC-07: collection and cheque returns per customer and product in a month, through the BRV
 * links to confirmed OCs (CONFIRMED / CLOSED) of the product. A BRV with sales tax filled in (the
 * customer pays the ST himself) counts without it: each link amount × (amount − ST) ÷ amount (BR-INC-08).
 * Tons = each net link amount ÷ the net booking price per ton of its OC (user 21 Dec 2026).
 */
export async function collectionsByProduct(tx, brnch, from, to) {
  const linked = `FROM CASH_CHEQUE_RECEIPTS r
       JOIN ORDER_CONFIRM_BRV l ON l.BRNCH = r.BRNCH AND l.RECEIPT_NO = r.RECEIPT_NO
        AND NVL(l.AMOUNT, 0) > 0
       JOIN ORDER_CONFIRM o ON o.BRNCH = l.BRNCH AND o.ORDER_NO = l.ORDER_NO
      WHERE r.BRNCH = :b AND r.CASH_CHEQ_CD = 'Q' AND ${OC_STATUS_SQL} IN ('CONFIRMED', 'CLOSED')`;
  const net = `l.AMOUNT * (NVL(r.AMOUNT, 0) - NVL(r.SALES_TAX, 0)) / NULLIF(r.AMOUNT, 0)`;
  const ton = `CASE WHEN NVL(o.NET_BOOK_PRICE, 0) > 0 THEN ${net} / o.NET_BOOK_PRICE ELSE 0 END`;
  const rows = await tx.many(
    `SELECT x.CUSTOMER_CODE, x.PRODUCT_CODE, MAX(c.CUSTOMER_NAME) AS CUSTOMER_NAME,
            SUM(x.COLL) AS COLL, SUM(x.RET) AS RET, SUM(x.TON) AS TON
       FROM (SELECT r.CUSTOMER_CODE, o.PRODUCT_CODE, ${net} AS COLL, 0 AS RET, ${ton} AS TON ${linked}
                AND ${BRV_STATUS_SQL} IN ('VERIFIED', 'CLEARED', 'BOUNCED')
                AND r.CR_DATE >= TO_DATE(:f, 'YYYY-MM-DD') AND r.CR_DATE < TO_DATE(:t, 'YYYY-MM-DD') + 1
             UNION ALL
             SELECT r.CUSTOMER_CODE, o.PRODUCT_CODE, 0, ${net}, -(${ton}) ${linked}
                AND ${BRV_STATUS_SQL} = 'BOUNCED'
                AND r.RETURN_DATE >= TO_DATE(:f, 'YYYY-MM-DD')
                AND r.RETURN_DATE < TO_DATE(:t, 'YYYY-MM-DD') + 1) x
       LEFT JOIN CUSTOMER_INFO c ON c.BRNCH = :b AND c.CUSTOMER_CODE = x.CUSTOMER_CODE
      GROUP BY x.CUSTOMER_CODE, x.PRODUCT_CODE
      ORDER BY x.CUSTOMER_CODE, x.PRODUCT_CODE`,
    { b: brnch, f: from, t: to },
    { maxRows: 20000 },
  );
  return rows.map((r) => ({
    customerCode: r.CUSTOMER_CODE,
    customerName: r.CUSTOMER_NAME ?? null,
    productCode: r.PRODUCT_CODE,
    collection: moneyStr(r.COLL ?? 0),
    returns: moneyStr(r.RET ?? 0),
    tons: String(r.TON ?? 0),
  }));
}

/** BR-INC-07: what each customer earns on the sheet (only customer / product pairs that earn). */
export async function preview(tx, sheet) {
  const bagKg = (await new SettingsReader(tx).num(sheet.brnch, 'BAG_WEIGHT_KG')) || 50;
  const byProduct = new Map(sheet.products.map((p) => [p.productCode, p]));
  const lines = [];
  for (const c of await collectionsByProduct(tx, sheet.brnch, sheet.validFrom, sheet.validTo)) {
    const p = byProduct.get(c.productCode);
    if (!p) continue;
    const net = dec(c.collection).minus(dec(c.returns));
    const { tons, ...rest } = c;
    const inc = dealIncentive({ net, qty: tons, slabs: p.slabs, bagKg });
    if (!inc || !dec(inc.amount).gt(0)) continue;
    lines.push({ ...rest, net: moneyStr(net), ...inc, noteSrlNo: null });
  }
  return {
    bagKg,
    total: moneyStr(lines.reduce((s, l) => s.plus(dec(l.amount)), dec(0))),
    lines,
  };
}

/** POST /deal-incentives: a deal sheet valid from – to (active sheets of a branch must not overlap). */
export async function createSheet(tx, actor, brnch, body) {
  const known = new Map((await productCodes(tx, brnch)).map((p) => [p.value, p]));
  for (const p of body.products) {
    const k = known.get(p.productCode);
    if (!k) throw Errors.rule('BR-INC-07', `Product ${p.productCode} does not exist here`);
    if (!k.active) throw Errors.rule('BR-INC-07', `Product ${p.productCode} is closed`);
  }
  const sheetNo = Number(
    await nextNumber(tx, { brnch, year: fiscalYearOf(actor.now), docType: 'DIN' }),
  ); // the counter row lock also serialises the no-overlap check below
  const dup = await tx.one(
    `SELECT SHEET_NO FROM DEAL_INC_SHEET WHERE BRNCH = :b AND STATUS = 'ACTIVE'
        AND VALID_FROM <= TO_DATE(:t, 'YYYY-MM-DD') AND VALID_TO >= TO_DATE(:f, 'YYYY-MM-DD')
        AND ROWNUM = 1`,
    { b: brnch, f: body.validFrom, t: body.validTo },
  );
  if (dup)
    throw Errors.duplicate(
      `Deal sheet ${dup.SHEET_NO} already covers part of ${body.validFrom} – ${body.validTo}: cancel it to enter a new one`,
      { data: { sheetNo: String(dup.SHEET_NO) } },
    );
  await tx.exec(
    `INSERT INTO DEAL_INC_SHEET (BRNCH, SHEET_NO, MNTH, VALID_FROM, VALID_TO, REMARKS, STATUS, ROW_VER,
       CREATED_BY, CREATED_ON)
     VALUES (:b, :n, :m, TO_DATE(:vf, 'YYYY-MM-DD'), TO_DATE(:vt, 'YYYY-MM-DD'), :r, 'ACTIVE', 1, :u, :now)`,
    {
      b: brnch,
      n: sheetNo,
      m: body.validFrom.slice(0, 7).replace('-', ''),
      vf: body.validFrom,
      vt: body.validTo,
      r: body.remarks ?? null,
      u: actor.usrid.slice(0, 20),
      now: actor.now,
    },
  );
  for (const p of body.products) {
    await tx.exec(
      `INSERT INTO DEAL_INC_PRODUCT (BRNCH, SHEET_NO, PRODUCT_CODE, BOOKING_RATE)
       VALUES (:b, :n, :p, :r)`,
      { b: brnch, n: sheetNo, p: p.productCode, r: 0 }, // rates come from the OCs now
    );
    let i = 0;
    for (const s of p.slabs) {
      i += 1;
      await tx.exec(
        `INSERT INTO DEAL_INC_SLAB (BRNCH, SHEET_NO, PRODUCT_CODE, LINE_NO, MIN_COLLECTION, RATE_PER_BAG)
         VALUES (:b, :n, :p, :i, :mc, :rb)`,
        { b: brnch, n: sheetNo, p: p.productCode, i, mc: s.minCollection, rb: s.ratePerBag },
      );
    }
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

/** Cancel a sheet that has not been worked out (never deleted). */
export async function cancelSheet(tx, actor, brnch, sheetNo, rowVer, reason) {
  const s = await getSheet(tx, brnch, sheetNo, { forUpdate: true });
  if (s.rowVer !== rowVer) throw Errors.versionConflict();
  if (s.status !== 'ACTIVE') throw Errors.invalidState(`Deal sheet ${sheetNo} is ${s.status}`);
  if (s.incentiveStatus === 'POSTED' || s.incentiveStatus === 'NONE')
    throw Errors.rule(
      'BR-INC-03',
      `Deal sheet ${sheetNo} was worked out on ${s.incentiveRunOn}: reverse its credit notes instead`,
    );
  await tx.exec(
    `UPDATE DEAL_INC_SHEET SET STATUS = 'CANCELLED', CANCELLED_BY = :u, CANCELLED_ON = :now,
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
 * BR-INC-07: once the month is over, post one credit note per customer that earned a deal
 * incentive (a line per product) to both ledgers at once and close the sheet (POSTED, or NONE
 * when nobody earned anything). Once only (BR-INC-03); a FAILED run may be run again.
 */
export async function runSheet(tx, actor, brnch, sheetNo) {
  const s = await getSheet(tx, brnch, sheetNo, { forUpdate: true });
  if (s.status !== 'ACTIVE') throw Errors.invalidState(`Deal sheet ${sheetNo} is ${s.status}`);
  if (s.incentiveStatus === 'POSTED' || s.incentiveStatus === 'NONE')
    throw Errors.rule('BR-INC-03', `Deal sheet ${sheetNo} was worked out on ${s.incentiveRunOn}`);
  if (businessDate(actor.now) <= s.validTo)
    throw Errors.rule(
      'BR-INC-07',
      `The deal runs until ${s.validTo}: its incentive is worked out after that`,
    );
  const pv = await preview(tx, s);
  const noteType = (await new SettingsReader(tx).get(brnch, 'NOTE_TYPE_DEAL_INC')) ?? '011';
  const today = businessDate(actor.now);
  const byCust = new Map();
  for (const l of pv.lines) byCust.set(l.customerCode, [...(byCust.get(l.customerCode) ?? []), l]);
  let lineNo = 0;
  for (const [customerCode, ls] of byCust) {
    const net = ls.reduce((a, l) => a.plus(dec(l.net)), dec(0));
    const qty = ls.reduce((a, l) => a.plus(dec(l.qty)), dec(0));
    const texts = ls.map((l) =>
      dealIncentiveText({
        productCode: l.productCode,
        month: s.month,
        bags: l.bags,
        ratePerBag: l.ratePerBag,
      }),
    );
    const note = await createNote(
      tx,
      actor,
      brnch,
      {
        kind: 'C',
        noteType,
        date: today,
        customerCode,
        remarks:
          `Deal collection incentive ${s.validFrom} to ${s.validTo} (deal sheet ${sheetNo}): ${texts.join('; ')}`.slice(
            0,
            500,
          ),
        lines: ls.map((l, i) => ({ particular: texts[i], amount: l.amount })),
        collectionAmount: moneyStr(net),
        incentiveQty: qty.toFixed(2),
      },
      { sourceRun: dealTag(sheetNo) },
    );
    await postAtOnce(tx, actor, brnch, 'C', note.srlNo);
    for (const l of ls) {
      lineNo += 1;
      await tx.exec(
        `INSERT INTO DEAL_INC_LINE (BRNCH, SHEET_NO, LINE_NO, CUSTOMER_CODE, PRODUCT_CODE, COLLECTION,
           RETURNS, NET_COLLECTION, BOOKING_RATE, QTY_TON, BAGS, MIN_COLLECTION, RATE_PER_BAG, AMOUNT,
           NOTE_SRL)
         VALUES (:b, :n, :ln, :c, :p, :coll, :ret, :net, :br, :q, :bags, :mc, :rb, :amt, :srl)`,
        {
          b: brnch,
          n: Number(sheetNo),
          ln: lineNo,
          c: customerCode,
          p: l.productCode,
          coll: l.collection,
          ret: l.returns,
          net: l.net,
          br: l.bookingRate,
          q: l.qty,
          bags: l.bags,
          mc: l.minCollection,
          rb: l.ratePerBag,
          amt: l.amount,
          srl: Number(note.srlNo),
        },
      );
    }
  }
  const status = byCust.size ? 'POSTED' : 'NONE';
  await tx.exec(
    `UPDATE DEAL_INC_SHEET SET INC_STATUS = :st, INC_RUN_ON = :now, INC_RUN_BY = :u, INC_ERROR = NULL,
       ROW_VER = ROW_VER + 1 WHERE BRNCH = :b AND SHEET_NO = :n`,
    { st: status, now: actor.now, u: actor.usrid.slice(0, 20), b: brnch, n: Number(sheetNo) },
  );
  await recordAudit(tx, actor.audit, {
    entity: ENTITY,
    key: keyOf(brnch, sheetNo),
    action: 'INCENTIVE',
    brnch,
    newValues: { status, noteType, total: pv.total, customers: byCust.size },
  });
  return getSheet(tx, brnch, sheetNo);
}

/**
 * Worker housekeeping (BR-INC-07): work out every ACTIVE deal sheet whose month is over and that
 * has not been worked out, each in its own transaction; a failure is kept on the sheet (FAILED)
 * and not retried automatically.
 * @param {{ withTx: Function, read: Function }} db
 * @param {{ now: Date, log?: { info: Function, error: Function } }} o
 */
export async function runDueDealIncentives(db, { now, log }) {
  const ctx = (action) => ({ usrid: 'worker', action });
  const today = businessDate(now);
  const due = await db.read(
    (tx) =>
      tx.many(
        `SELECT BRNCH, SHEET_NO FROM DEAL_INC_SHEET
          WHERE STATUS = 'ACTIVE' AND INC_STATUS IS NULL AND VALID_TO < TO_DATE(:d, 'YYYY-MM-DD')
          ORDER BY VALID_TO, BRNCH`,
        { d: today },
      ),
    ctx('dealinc.due'),
  );
  const done = [];
  for (const r of due) {
    const brnch = Number(r.BRNCH);
    const sheetNo = String(r.SHEET_NO);
    const actor = { usrid: 'worker', now, audit: { usrid: 'worker', brnch } };
    try {
      const s = await db.withTx((tx) => runSheet(tx, actor, brnch, sheetNo), ctx('dealinc.run'));
      log?.info({ brnch, sheetNo, status: s.incentiveStatus, paid: s.paid }, 'deal incentive');
      done.push({ brnch, sheetNo, ok: true });
    } catch (err) {
      log?.error({ err, brnch, sheetNo }, 'deal incentive failed');
      await db.withTx(
        (tx) =>
          tx.exec(
            `UPDATE DEAL_INC_SHEET SET INC_STATUS = 'FAILED', INC_RUN_ON = :now, INC_RUN_BY = 'worker',
               INC_ERROR = :e WHERE BRNCH = :b AND SHEET_NO = :n AND INC_STATUS IS NULL`,
            { now, e: String(err.message).slice(0, 400), b: brnch, n: Number(sheetNo) },
          ),
        ctx('dealinc.failed'),
      );
      done.push({ brnch, sheetNo, ok: false });
    }
  }
  return done;
}
