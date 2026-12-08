// Dashboards (PRD 4.17, TASKS P5-09, API_SPEC §16): sales, plant and management KPIs read from
// posted data. Pending counts only cover documents of the new system (DOC_STATUS set): legacy
// rows have no workflow state until the P6-02 status mapping.
// Dispatch figures come from SALES_INVOICE (the new system's invoices, empty until go-live or the
// P6-01 legacy dispatch load); balances from CUSTOMER_LEDGER (opening rows come with P6-03).
import {
  AGE_BUCKETS,
  GATE_PASS_STATUS,
  ageBucket,
  businessDate,
  dailyTarget,
  dec,
  emptyBuckets,
  fillDays,
  monthOf,
  mtdTarget,
  pctOf,
  qtyStr,
} from '@dcl/shared';
import { branchFilter } from '../../lib/branch-scope.js';
import { BRV_STATUS_SQL } from '../brv/repo.js';
import { available } from '../ledger/balance.js';
import { latestRuns } from '../ledger/recon.js';
import { permitValueSql } from '../permits/sql.js';
import { board } from '../plant/gate.js';

const D = (bind) => `TO_DATE(:${bind}, 'YYYY-MM-DD')`;
const money = (v) => dec(v ?? 0).toFixed(2);
/** Oracle date difference in whole days from a document date column to :today. */
const AGE = (col) => `TRUNC(${D('today')}) - TRUNC(${col})`;
const LIVE_INVOICE = `i.STATUS <> 'CANCELLED'`;
const SHORT_OC_LIMIT = 100;

/** Count rows per age bucket. @param {{ AGE: unknown, N: unknown }[]} rows */
function buckets(rows) {
  const b = emptyBuckets();
  for (const r of rows) b[ageBucket(Number(r.AGE))] += Number(r.N);
  return AGE_BUCKETS.map((x) => ({ key: x.key, label: x.label, count: b[x.key] }));
}

/**
 * Sales dashboard: pending SRF/OC by age, OCs short of balance, BRVs awaiting verification,
 * permits pending CFO.
 * @param {import('../../lib/oracle/db.js').Tx} tx
 * @param {{ branches: number[], now: Date }} o
 */
export async function sales(tx, { branches, now }) {
  const today = businessDate(now);
  const srfBf = branchFilter('s.BRNCH', branches);
  const srfRows = await tx.many(
    `SELECT ${AGE('s.SRF_DATE')} AS AGE, COUNT(*) AS N FROM SALES_REQUEST_MASTER s
      WHERE ${srfBf.sql} AND s.DOC_STATUS IN ('DRAFT', 'SUBMITTED')
      GROUP BY ${AGE('s.SRF_DATE')}`,
    { ...srfBf.binds, today },
  );
  const ocBf = branchFilter('o.BRNCH', branches);
  const ocRows = await tx.many(
    `SELECT o.DOC_STATUS AS ST, ${AGE('o.ORDER_DATE')} AS AGE, COUNT(*) AS N,
            NVL(SUM(NVL(o.OC_VALUE, o.TOT_NET)), 0) AS V
       FROM ORDER_CONFIRM o
      WHERE ${ocBf.sql} AND o.DOC_STATUS IN ('DRAFT', 'REVIEWED', 'APPROVED')
      GROUP BY o.DOC_STATUS, ${AGE('o.ORDER_DATE')}`,
    { ...ocBf.binds, today },
  );
  const ocByStatus = ['DRAFT', 'REVIEWED', 'APPROVED'].map((st) => {
    const rows = ocRows.filter((r) => r.ST === st);
    return {
      status: st,
      count: rows.reduce((s, r) => s + Number(r.N), 0),
      value: money(rows.reduce((s, r) => s.plus(dec(r.V)), dec(0))),
    };
  });

  // BR-BAL-03: approved OCs waiting for confirmation whose customer cannot cover them
  const approved = await tx.many(
    `SELECT o.BRNCH, o.CUSTOMER_CODE, MAX(c.CUSTOMER_NAME) AS NAME, COUNT(*) AS N,
            NVL(SUM(NVL(o.OC_VALUE, o.TOT_NET)), 0) AS V, MIN(o.ORDER_DATE) AS OLDEST
       FROM ORDER_CONFIRM o
       LEFT JOIN CUSTOMER_INFO c ON c.BRNCH = o.BRNCH AND c.CUSTOMER_CODE = o.CUSTOMER_CODE
      WHERE ${ocBf.sql} AND o.DOC_STATUS = 'APPROVED'
      GROUP BY o.BRNCH, o.CUSTOMER_CODE ORDER BY V DESC`,
    ocBf.binds,
    { maxRows: SHORT_OC_LIMIT },
  );
  const short = [];
  for (const r of approved) {
    const bal = await available(tx, {
      brnch: Number(r.BRNCH),
      customerCode: r.CUSTOMER_CODE,
      now,
      value: money(r.V),
    });
    if (dec(bal.shortfall).gt(0))
      short.push({
        brnch: Number(r.BRNCH),
        customerCode: r.CUSTOMER_CODE,
        customerName: r.NAME ?? null,
        ocCount: Number(r.N),
        value: money(r.V),
        available: money(bal.available),
        shortfall: money(bal.shortfall),
      });
  }

  const brvBf = branchFilter('r.BRNCH', branches);
  const brv = await tx.one(
    `SELECT COUNT(*) AS N, NVL(SUM(r.AMOUNT), 0) AS V, MAX(${AGE('r.CR_DATE')}) AS OLDEST
       FROM CASH_CHEQUE_RECEIPTS r WHERE ${brvBf.sql} AND ${BRV_STATUS_SQL} = 'ENTERED'`,
    { ...brvBf.binds, today },
  );
  const pmBf = branchFilter('m.BRNCH', branches);
  const permits = await tx.one(
    `SELECT COUNT(*) AS N, NVL(SUM(${permitValueSql()}), 0) AS V FROM PERMIT_MST_CITY m
      WHERE ${pmBf.sql} AND m.DOC_STATUS = 'PENDING_CFO'`,
    pmBf.binds,
  );
  return {
    asOf: now,
    today,
    srfPending: {
      count: srfRows.reduce((s, r) => s + Number(r.N), 0),
      byAge: buckets(srfRows),
    },
    ocPending: {
      count: ocByStatus.reduce((s, r) => s + r.count, 0),
      byStatus: ocByStatus,
      byAge: buckets(ocRows),
    },
    ocShort: {
      count: short.reduce((s, r) => s + r.ocCount, 0),
      shortfall: money(short.reduce((s, r) => s.plus(dec(r.shortfall)), dec(0))),
      customers: short.sort((a, b) => dec(b.shortfall).cmp(dec(a.shortfall))).slice(0, 10),
    },
    brvUnverified: {
      count: Number(brv.N),
      amount: money(brv.V),
      oldestDays: brv.OLDEST === null ? null : Number(brv.OLDEST),
    },
    permitsPendingCfo: { count: Number(permits.N), value: money(permits.V) },
  };
}

/** Target tons of a month: new lines (TARGET_CUST) + legacy one-customer headers (CUSTM set). */
async function monthTargets(tx, bf, mnth, { byZone = false } = {}) {
  const zoneJoin = (alias) =>
    byZone ? `LEFT JOIN CUSTOMER_INFO c ON c.BRNCH = t.BRNCH AND c.CUSTOMER_CODE = ${alias}` : '';
  const zoneCol = byZone ? 'c.ZONE_CODE' : `'-'`;
  const rows = await tx.many(
    `SELECT Z, SUM(Q) AS Q, MAX(WD) AS WD FROM (
       SELECT ${zoneCol} AS Z, NVL(l.QTY, 0) AS Q, t.WORK_DAYS AS WD
         FROM TARGET_MST t JOIN TARGET_CUST l ON l.BRNCH = t.BRNCH AND l.TRG_NO = t.SERNO
         ${zoneJoin('l.CUST_ID')}
        WHERE ${bf.sql} AND t.MNTH = :m AND t.CUSTM IS NULL
          AND NVL(t.STATS, 'Y') = 'Y' AND NVL(t.DOC_STATUS, 'ACTIVE') <> 'CANCELLED'
       UNION ALL
       SELECT ${zoneCol} AS Z, NVL(t.QTY, 0) AS Q, t.WORK_DAYS AS WD
         FROM TARGET_MST t ${zoneJoin('t.CUSTM')}
        WHERE ${bf.sql} AND t.MNTH = :m AND t.CUSTM IS NOT NULL
          AND NVL(t.STATS, 'Y') = 'Y' AND NVL(t.DOC_STATUS, 'ACTIVE') <> 'CANCELLED')
     GROUP BY Z`,
    { ...bf.binds, m: mnth },
  );
  const total = rows.reduce((s, r) => s.plus(dec(r.Q ?? 0)), dec(0));
  const workDays = rows.reduce((m, r) => Math.max(m, Number(r.WD ?? 0)), 0) || null;
  return {
    total: qtyStr(total),
    workDays,
    byZone: rows.map((r) => ({ zone: r.Z, qty: qtyStr(r.Q ?? 0) })),
  };
}

/**
 * Plant dashboard (one branch): trucks inside by stage with wait time, today's dispatch against
 * the daily target, weight overrides and manual weights today, FBR pending/rejected, failed
 * notifications (BR-NTF-02).
 * @param {import('../../lib/oracle/db.js').Tx} tx
 * @param {{ brnch: number, now: Date }} o
 */
export async function plant(tx, { brnch, now }) {
  const today = businessDate(now);
  const month = monthOf(today);
  const trucks = await board(tx, brnch, now);
  const stages = Object.values(GATE_PASS_STATUS)
    .map((st) => {
      const rows = trucks.filter((g) => g.status === st);
      return {
        status: st,
        count: rows.length,
        maxWaitMin: rows.length ? Math.max(...rows.map((g) => g.waitMin)) : null,
        avgWaitMin: rows.length
          ? Math.round(rows.reduce((s, g) => s + g.waitMin, 0) / rows.length)
          : null,
      };
    })
    .filter((s) => s.count > 0);
  const longest = [...trucks]
    .sort((a, b) => b.waitMin - a.waitMin)
    .slice(0, 8)
    .map((g) => ({
      gpId: g.gpId,
      vehicleNo: g.vehicleNo,
      status: g.status,
      customerName: g.customerName,
      waitMin: g.waitMin,
    }));

  const b = { b: brnch, today };
  const disp = await tx.many(
    `SELECT i.PRODUCT_CODE AS P, NVL(SUM(i.QTY_TON), 0) AS Q, COUNT(*) AS N FROM SALES_INVOICE i
      WHERE i.BRNCH = :b AND ${LIVE_INVOICE} AND i.INVOICE_DATE >= ${D('today')}
        AND i.INVOICE_DATE < ${D('today')} + 1
      GROUP BY i.PRODUCT_CODE ORDER BY Q DESC`,
    b,
  );
  const dispTon = disp.reduce((s, r) => s.plus(dec(r.Q)), dec(0));
  const tgt = await monthTargets(tx, branchFilter('t.BRNCH', [brnch]), month.mnth);
  const dayTarget = dailyTarget(tgt.total, tgt.workDays, month.days);

  const overrides = await tx.many(
    `SELECT g.GP_ID, g.VEHICLE_NO, g.VARIANCE_KG, g.VARIANCE_PCT, g.VARIANCE_STATUS, g.STATUS
       FROM GATE_PASS g
      WHERE g.BRNCH = :b AND g.WEIGHT_OVR_REQ_ID IS NOT NULL
        AND g.GROSS_ON >= ${D('today')} AND g.GROSS_ON < ${D('today')} + 1
      ORDER BY g.GROSS_ON DESC`,
    b,
    { maxRows: 20 },
  );
  const manual = await tx.one(
    `SELECT COUNT(*) AS N FROM WEIGH_TICKET w WHERE w.BRNCH = :b AND w.SOURCE = 'MANUAL'
        AND w.RECEIVED_ON >= ${D('today')} AND w.RECEIVED_ON < ${D('today')} + 1`,
    b,
  );
  const exited = await tx.one(
    `SELECT COUNT(*) AS N FROM GATE_PASS g WHERE g.BRNCH = :b AND g.STATUS = 'EXITED'
        AND g.EXIT_ON >= ${D('today')} AND g.EXIT_ON < ${D('today')} + 1`,
    b,
  );
  const fbr = await tx.many(
    `SELECT i.STATUS AS ST, COUNT(*) AS N FROM SALES_INVOICE i
      WHERE i.BRNCH = :b AND i.STATUS IN ('FBR_PENDING', 'FBR_REJECTED') GROUP BY i.STATUS`,
    { b: brnch },
  );
  const rejected = await tx.many(
    `SELECT TO_CHAR(i.INVOICE_NO) AS NO, i.INVOICE_YEAR AS YR, i.INVOICE_DATE AS D,
            i.CUSTOMER_CODE, c.CUSTOMER_NAME
       FROM SALES_INVOICE i
       LEFT JOIN CUSTOMER_INFO c ON c.BRNCH = i.BRNCH AND c.CUSTOMER_CODE = i.CUSTOMER_CODE
      WHERE i.BRNCH = :b AND i.STATUS = 'FBR_REJECTED' ORDER BY i.INVOICE_DATE DESC`,
    { b: brnch },
    { maxRows: 10 },
  );
  const ntf = await tx.one(
    `SELECT COUNT(*) AS N FROM NOTIFICATION_OUTBOX WHERE BRNCH = :b AND STATUS IN ('FAILED', 'DEAD')`,
    { b: brnch },
  );
  const fbrCount = (st) => Number(fbr.find((r) => r.ST === st)?.N ?? 0);
  return {
    asOf: now,
    today,
    brnch,
    trucksInside: { count: trucks.length, stages, longest },
    dispatchToday: {
      tons: qtyStr(dispTon),
      invoices: disp.reduce((s, r) => s + Number(r.N), 0),
      target: dayTarget,
      pct: pctOf(dispTon, dayTarget),
      byProduct: disp.map((r) => ({ productCode: r.P, tons: qtyStr(r.Q), invoices: Number(r.N) })),
    },
    exitedToday: Number(exited.N),
    overridesToday: {
      count: overrides.length,
      items: overrides.map((r) => ({
        gpId: Number(r.GP_ID),
        vehicleNo: r.VEHICLE_NO,
        varianceKg: r.VARIANCE_KG === null ? null : Number(r.VARIANCE_KG),
        variancePct: r.VARIANCE_PCT === null ? null : dec(r.VARIANCE_PCT).toFixed(3),
        status: r.STATUS,
      })),
    },
    manualWeightsToday: Number(manual.N),
    fbr: {
      pending: fbrCount('FBR_PENDING'),
      rejected: fbrCount('FBR_REJECTED'),
      rejectedItems: rejected.map((r) => ({
        invoiceNo: r.NO,
        invoiceYear: Number(r.YR),
        invoiceDate: r.D,
        customerCode: r.CUSTOMER_CODE,
        customerName: r.CUSTOMER_NAME ?? null,
      })),
    },
    notificationsFailed: Number(ntf.N),
  };
}

/**
 * Management dashboard: dispatch MTD vs target by product and zone, collection MTD, outstanding
 * receivables and advances, top customers.
 * @param {import('../../lib/oracle/db.js').Tx} tx
 * @param {{ branches: number[], now: Date }} o
 */
export async function management(tx, { branches, now }) {
  const today = businessDate(now);
  const month = monthOf(today);
  const range = { dfrom: month.from, today };
  const ib = branchFilter('i.BRNCH', branches);
  const mtd = `${ib.sql} AND ${LIVE_INVOICE} AND i.INVOICE_DATE >= ${D('dfrom')}
    AND i.INVOICE_DATE < ${D('today')} + 1`;
  const byProduct = await tx.many(
    `SELECT i.PRODUCT_CODE AS K, NVL(SUM(i.QTY_TON), 0) AS Q, NVL(SUM(i.TOTAL_COLLECTABLE), 0) AS V
       FROM SALES_INVOICE i WHERE ${mtd} GROUP BY i.PRODUCT_CODE ORDER BY Q DESC`,
    { ...ib.binds, ...range },
  );
  const byZone = await tx.many(
    `SELECT c.ZONE_CODE AS K, MAX(zd.ZONE_NAME) AS NAME, NVL(SUM(i.QTY_TON), 0) AS Q
       FROM SALES_INVOICE i
       LEFT JOIN CUSTOMER_INFO c ON c.BRNCH = i.BRNCH AND c.CUSTOMER_CODE = i.CUSTOMER_CODE
       LEFT JOIN ZONE_DESC zd ON zd.BRNCH = c.BRNCH AND zd.ZONE_CODE = c.ZONE_CODE
      WHERE ${mtd} GROUP BY c.ZONE_CODE ORDER BY Q DESC`,
    { ...ib.binds, ...range },
  );
  const daily = await tx.many(
    `SELECT TO_CHAR(i.INVOICE_DATE, 'YYYY-MM-DD') AS DAY, NVL(SUM(i.QTY_TON), 0) AS Q
       FROM SALES_INVOICE i WHERE ${mtd} GROUP BY TO_CHAR(i.INVOICE_DATE, 'YYYY-MM-DD')`,
    { ...ib.binds, ...range },
  );
  const top = await tx.many(
    `SELECT i.BRNCH, i.CUSTOMER_CODE, MAX(c.CUSTOMER_NAME) AS NAME, NVL(SUM(i.QTY_TON), 0) AS Q,
            NVL(SUM(i.TOTAL_COLLECTABLE), 0) AS V
       FROM SALES_INVOICE i
       LEFT JOIN CUSTOMER_INFO c ON c.BRNCH = i.BRNCH AND c.CUSTOMER_CODE = i.CUSTOMER_CODE
      WHERE ${mtd} GROUP BY i.BRNCH, i.CUSTOMER_CODE ORDER BY Q DESC`,
    { ...ib.binds, ...range },
    { maxRows: 10 },
  );
  const tgt = await monthTargets(tx, branchFilter('t.BRNCH', branches), month.mnth, {
    byZone: true,
  });
  const tons = byProduct.reduce((s, r) => s.plus(dec(r.Q)), dec(0));
  const targetToDate = mtdTarget(tgt.total, month.day, month.days);

  // collection MTD: receipts not cancelled or bounced (BR-BRV-*)
  const rb = branchFilter('r.BRNCH', branches);
  const coll = await tx.many(
    `SELECT TO_CHAR(r.CR_DATE, 'YYYY-MM-DD') AS DAY, NVL(SUM(r.AMOUNT), 0) AS V, COUNT(*) AS N
       FROM CASH_CHEQUE_RECEIPTS r
      WHERE ${rb.sql} AND ${BRV_STATUS_SQL} NOT IN ('CANCELLED', 'BOUNCED')
        AND r.CR_DATE >= ${D('dfrom')} AND r.CR_DATE < ${D('today')} + 1
      GROUP BY TO_CHAR(r.CR_DATE, 'YYYY-MM-DD')`,
    { ...rb.binds, ...range },
  );

  // receivables (debit balances) and advances (credit balances) on the DC ledger (BR-LED-01)
  const lb = branchFilter('l.BRNCH', branches);
  const bal = await tx.one(
    `SELECT NVL(SUM(CASE WHEN B > 0 THEN B END), 0) AS RECV, COUNT(CASE WHEN B > 0 THEN 1 END) AS RN,
            NVL(SUM(CASE WHEN B < 0 THEN -B END), 0) AS ADV, COUNT(CASE WHEN B < 0 THEN 1 END) AS AN
       FROM (SELECT l.BRNCH, l.CUSTOMER_CODE, SUM(l.DEBIT) - SUM(l.CREDIT) AS B
               FROM CUSTOMER_LEDGER l WHERE ${lb.sql} AND l.LEDGER_TYPE = 'DC'
              GROUP BY l.BRNCH, l.CUSTOMER_CODE)`,
    lb.binds,
  );
  const tgtZone = new Map(tgt.byZone.map((z) => [z.zone, z.qty]));
  // BR-LED-02: LEDGER_RECON tile = latest reconciliation run per branch
  const ledgerRecon = (await latestRuns(tx, branches)).map((r) => ({
    brnch: r.brnch,
    runId: r.runId ?? null,
    status: r.status ?? null,
    runDate: r.runDate ?? null,
    diffCount: r.diffCount ?? 0,
    diffTotal: r.diffTotal ?? '0.00',
  }));
  return {
    asOf: now,
    today,
    month: { from: month.from, to: month.to, day: month.day, days: month.days },
    dispatch: {
      tons: qtyStr(tons),
      monthTarget: tgt.total,
      targetToDate,
      pct: pctOf(tons, targetToDate),
      pctOfMonth: pctOf(tons, tgt.total),
      daily: fillDays(
        daily.map((r) => ({ day: r.DAY, value: r.Q })),
        month.from,
        today,
        qtyStr,
      ),
      byProduct: byProduct.map((r) => ({ productCode: r.K, tons: qtyStr(r.Q), value: money(r.V) })),
      byZone: byZone.map((r) => ({
        zoneCode: r.K ?? null,
        zoneName: r.NAME ?? null,
        tons: qtyStr(r.Q),
        target: tgtZone.get(r.K) ?? null,
        pct: tgtZone.has(r.K) ? pctOf(r.Q, tgtZone.get(r.K)) : null,
      })),
    },
    collection: {
      amount: money(coll.reduce((s, r) => s.plus(dec(r.V)), dec(0))),
      receipts: coll.reduce((s, r) => s + Number(r.N), 0),
      daily: fillDays(
        coll.map((r) => ({ day: r.DAY, value: r.V })),
        month.from,
        today,
      ),
    },
    balances: {
      receivables: money(bal.RECV),
      receivableCustomers: Number(bal.RN),
      advances: money(bal.ADV),
      advanceCustomers: Number(bal.AN),
    },
    ledgerRecon,
    topCustomers: top.map((r) => ({
      brnch: Number(r.BRNCH),
      customerCode: r.CUSTOMER_CODE,
      customerName: r.NAME ?? null,
      tons: qtyStr(r.Q),
      value: money(r.V),
    })),
  };
}
