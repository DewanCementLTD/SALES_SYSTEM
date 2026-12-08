// Ledger reconciliation (BR-LED-02, TASKS P5-10). For every document of the new system the amount
// it should have on the customer's DO / DC ledger is recomputed from the source tables and
// compared with the CUSTOMER_LEDGER rows of that document (BUSINESS_RULES §13 posting table):
//   BRV     verified → Cr amount, bounced → Dr amount (DO and DC; legacy receipts are in the opening)
//   DO      issue Dr value; adjustment advices (DOA) move it to the current DO_VALUE; a cancel (CXL)
//           releases the undispatched part → current value − undispatched tons × rate
//   PERMIT  issue Dr value; adjustments (PMT-A, and the early "<permit>-n" DOA rows) → current
//           value; a cancel releases the undispatched area amounts
//   INV     DC: sale proceeds + WHT unless cancelled (then 0); DO: memo rows only (0)
//   NOTE    credit note Cr, debit note Dr net amount; transfers Dr A / Cr B (DO and DC)
// Rows of other document types (OPENING, …) are counted as unchecked.
import {
  BRANCHES,
  areaAmount,
  businessDate,
  dec,
  inKarachi,
  reconByCustomer,
  reconDue,
  reconStatus,
  reconcile,
  roundMoney,
} from '@dcl/shared';
import { branchFilter } from '../../lib/branch-scope.js';
import { Errors } from '../../lib/errors.js';
import { lineQtySql, permitValueSql } from '../permits/sql.js';
import { SettingsReader } from '../settings/service.js';

const MAX_DIFF_LINES = 2000;
const BOTH = /** @type {const} */ (['DO', 'DC']);
const neg = (v) =>
  dec(v ?? 0)
    .negated()
    .toFixed(2);
const num = (v) => dec(v ?? 0).toFixed(2);

/** Expected nets from the source documents of one branch. */
async function expectedLines(tx, brnch) {
  const out = [];
  const push = (o) => out.push({ brnch, ...o });

  const brvs = await tx.many(
    `SELECT TO_CHAR(r.RECEIPT_NO) AS NO, r.CUSTOMER_CODE, r.AMOUNT, r.VERIFIED_ON, r.BOUNCED_ON
       FROM CASH_CHEQUE_RECEIPTS r
      WHERE r.BRNCH = :b AND (r.VERIFIED_ON IS NOT NULL OR r.BOUNCED_ON IS NOT NULL)`,
    { b: brnch },
  );
  for (const r of brvs) {
    let amt = dec(0);
    if (r.VERIFIED_ON) amt = amt.minus(dec(r.AMOUNT));
    if (r.BOUNCED_ON) amt = amt.plus(dec(r.AMOUNT));
    for (const ledgerType of BOTH)
      push({ ledgerType, customerCode: r.CUSTOMER_CODE, group: 'BRV', ref: r.NO, amount: amt });
  }

  const dos = await tx.many(
    `SELECT TO_CHAR(d.DEL_ORDER_NO) AS NO, d.CUSTOMER_CODE, d.DO_VALUE, d.DO_RATE, d.DO_QUANTITY,
            NVL(d.DISPATCHED_TON, NVL(d.DISPATCHED, 0)) AS DISP, d.DOC_STATUS
       FROM DELIVERY_ORDER d WHERE d.BRNCH = :b AND d.CREATED_BY IS NOT NULL`,
    { b: brnch },
  );
  for (const d of dos) {
    let amt = dec(d.DO_VALUE ?? 0);
    if (d.DOC_STATUS === 'CANCELLED') {
      const qty = dec(d.DO_QUANTITY ?? 0);
      const rate =
        d.DO_RATE !== null && d.DO_RATE !== undefined
          ? dec(d.DO_RATE)
          : qty.gt(0)
            ? amt.div(qty).toDecimalPlaces(2)
            : dec(0);
      const left = qty.minus(dec(d.DISP));
      if (left.gt(0)) amt = amt.minus(roundMoney(left.times(rate)));
    }
    push({ ledgerType: 'DO', customerCode: d.CUSTOMER_CODE, group: 'DO', ref: d.NO, amount: amt });
  }

  const permits = await tx.many(
    `SELECT TO_CHAR(m.PERMIT_NO) AS NO, m.CUSTOMER_CODE, ${permitValueSql()} AS V, m.DOC_STATUS
       FROM PERMIT_MST_CITY m
      WHERE m.BRNCH = :b AND m.ISSUED_ON IS NOT NULL AND m.CREATED_BY IS NOT NULL`,
    { b: brnch },
  );
  const cancelled = permits.filter((p) => p.DOC_STATUS === 'CANCELLED').map((p) => p.NO);
  const released = new Map();
  if (cancelled.length) {
    const areas = await tx.many(
      `SELECT TO_CHAR(d.PERMIT_NO) AS NO, ${lineQtySql()} AS Q, NVL(d.DISPATCHED_TON, 0) AS DISP,
              NVL(d.CRATE, 0) AS RATE
         FROM PERMIT_DTL_CITY d
        WHERE d.BRNCH = :b AND d.PERMIT_NO IN (SELECT m.PERMIT_NO FROM PERMIT_MST_CITY m
              WHERE m.BRNCH = :b AND m.DOC_STATUS = 'CANCELLED' AND m.ISSUED_ON IS NOT NULL)`,
      { b: brnch },
    );
    for (const a of areas) {
      const left = dec(a.Q ?? 0).minus(dec(a.DISP));
      if (left.lte(0)) continue;
      released.set(a.NO, dec(released.get(a.NO) ?? 0).plus(dec(areaAmount(left, a.RATE))));
    }
  }
  for (const p of permits) {
    const amt = dec(p.V ?? 0).minus(released.get(p.NO) ?? 0);
    push({
      ledgerType: 'DO',
      customerCode: p.CUSTOMER_CODE,
      group: 'PERMIT',
      ref: p.NO,
      amount: amt,
    });
  }

  const invs = await tx.many(
    `SELECT TO_CHAR(i.INVOICE_NO) AS NO, i.INVOICE_YEAR AS YR, i.CUSTOMER_CODE, i.SALE_PROCEEDS,
            i.WHT_AMT, i.STATUS
       FROM SALES_INVOICE i WHERE i.BRNCH = :b`,
    { b: brnch },
  );
  for (const i of invs) {
    const ref = `${i.YR}/${i.NO}`;
    const amt =
      i.STATUS === 'CANCELLED' ? dec(0) : dec(i.SALE_PROCEEDS ?? 0).plus(dec(i.WHT_AMT ?? 0));
    push({ ledgerType: 'DC', customerCode: i.CUSTOMER_CODE, group: 'INV', ref, amount: amt });
    push({ ledgerType: 'DO', customerCode: i.CUSTOMER_CODE, group: 'INV', ref, amount: 0 });
  }

  const notes = await tx.many(
    `SELECT TO_CHAR(n.SRL_NO) AS NO, n.DB_CR_CD AS K, n.CUSTOMER_CODE, n.TRANSFER_CUSTOMER,
            NVL(n.NET_AMOUNT, n.AMOUNT) AS NET
       FROM CREDIT_NOTE n
      WHERE n.BRNCH = :b AND n.CREATED_BY IS NOT NULL AND n.DOC_STATUS IN ('POSTED', 'REVERSED')`,
    { b: brnch },
  );
  for (const n of notes) {
    const ref = `${n.K === 'D' ? 'DN' : 'CN'} ${n.NO}`;
    for (const ledgerType of BOTH) {
      if (n.TRANSFER_CUSTOMER) {
        // BR-NOTE-04: Dr A (from), Cr B (to); the reversing debit note swaps the sides
        const from = n.K === 'C' ? n.TRANSFER_CUSTOMER : n.CUSTOMER_CODE;
        const to = n.K === 'C' ? n.CUSTOMER_CODE : n.TRANSFER_CUSTOMER;
        push({ ledgerType, customerCode: from, group: 'NOTE', ref, amount: num(n.NET) });
        push({ ledgerType, customerCode: to, group: 'NOTE', ref, amount: neg(n.NET) });
      } else {
        const amount = n.K === 'D' ? num(n.NET) : neg(n.NET);
        push({ ledgerType, customerCode: n.CUSTOMER_CODE, group: 'NOTE', ref, amount });
      }
    }
  }
  return {
    lines: out,
    doSet: new Set(dos.map((d) => d.NO)),
    permitSet: new Set(permits.map((p) => p.NO)),
  };
}

/** Ledger rows of one branch mapped to the document group they belong to. */
async function actualLines(tx, brnch, { doSet, permitSet }) {
  const advices = await tx.many(
    `SELECT TO_CHAR(a.ADVICE_NO) AS NO, TO_CHAR(a.DO_NO) AS DO_NO FROM DO_ADJUSTMENT a
      WHERE a.BRNCH = :b AND a.CREATED_BY IS NOT NULL`,
    { b: brnch },
  );
  const adviceDo = new Map(advices.map((a) => [a.NO, a.DO_NO]));
  const adjs = await tx.many(
    `SELECT DISTINCT TO_CHAR(x.ADJ_NO) || '.' || x.BRNCH AS NO, x.ADJ_YEAR AS YR,
            TO_CHAR(x.PERMIT_NO) AS PERMIT_NO
       FROM PERMIT_ADJ_CITY x WHERE x.BRNCH = :b AND x.ADJ_NO IS NOT NULL`,
    { b: brnch },
  );
  const adjPermit = new Map(adjs.map((a) => [`${a.YR}|${a.NO}`, a.PERMIT_NO]));
  const rows = await tx.many(
    `SELECT l.LEDGER_TYPE, l.CUSTOMER_CODE, l.DOC_TYPE, l.DOC_NO, l.DOC_YEAR,
            SUM(l.DEBIT) - SUM(l.CREDIT) AS NET, COUNT(*) AS N
       FROM CUSTOMER_LEDGER l WHERE l.BRNCH = :b
      GROUP BY l.LEDGER_TYPE, l.CUSTOMER_CODE, l.DOC_TYPE, l.DOC_NO, l.DOC_YEAR`,
    { b: brnch },
  );
  const lines = [];
  let checked = 0;
  let unchecked = 0;
  for (const r of rows) {
    const n = Number(r.N);
    const base = { brnch, ledgerType: r.LEDGER_TYPE, customerCode: r.CUSTOMER_CODE, amount: r.NET };
    const no = String(r.DOC_NO);
    let target = null;
    switch (r.DOC_TYPE) {
      case 'BRV':
      case 'BOUNCE':
        target = { group: 'BRV', ref: no };
        break;
      case 'DO':
        target = { group: 'DO', ref: no };
        break;
      case 'PMT':
        target = { group: 'PERMIT', ref: no };
        break;
      case 'PMT-A': {
        const p = adjPermit.get(`${r.DOC_YEAR}|${no}`);
        target = p
          ? { group: 'PERMIT', ref: p }
          : { group: 'PERMIT', ref: `PMT-A ${no}`, note: 'Adjustment document not found' };
        break;
      }
      case 'DOA': {
        const early = /^(.+)-\d+$/.exec(no); // permit adjustments before migration 022
        if (adviceDo.has(no)) target = { group: 'DO', ref: adviceDo.get(no) };
        else if (early && permitSet.has(early[1])) target = { group: 'PERMIT', ref: early[1] };
        else target = { group: 'DO', ref: `DOA ${no}`, note: 'Adjustment advice not found' };
        break;
      }
      case 'CXL':
        if (doSet.has(no)) target = { group: 'DO', ref: no };
        else if (permitSet.has(no)) target = { group: 'PERMIT', ref: no };
        else target = { group: 'DO', ref: `CXL ${no}`, note: 'Cancelled document not found' };
        break;
      case 'INV':
        target = { group: 'INV', ref: `${r.DOC_YEAR}/${no}` };
        break;
      case 'CN':
      case 'DN':
        target = { group: 'NOTE', ref: `${r.DOC_TYPE} ${no}` };
        break;
      default:
        target = null;
    }
    if (!target) {
      unchecked += n;
      continue;
    }
    checked += n;
    lines.push({ ...base, ...target });
  }
  return { lines, checked, unchecked };
}

/**
 * Recompute one branch and store the run (one transaction).
 * @param {import('../../lib/oracle/db.js').Tx} tx
 * @param {{ brnch: number, kind: 'NIGHTLY'|'MANUAL', usrid: string, now: Date }} o
 */
export async function runRecon(tx, { brnch, kind, usrid, now }) {
  const exp = await expectedLines(tx, brnch);
  const act = await actualLines(tx, brnch, exp);
  const { diffs, docs } = reconcile(exp.lines, act.lines);
  const customers = new Set(diffs.map((d) => d.customerCode));
  const total = diffs.reduce((s, d) => s.plus(dec(d.diff).abs()), dec(0));
  const runId = await tx.nextId('SEQ_LEDGER_RECON');
  await tx.exec(
    `INSERT INTO LEDGER_RECON_RUN (RUN_ID, BRNCH, RUN_DATE, RUN_KIND, STATUS, STARTED_ON, FINISHED_ON,
       RUN_BY, DOCS_CHECKED, ROWS_CHECKED, ROWS_UNCHECKED, DIFF_COUNT, DIFF_TOTAL, CUSTOMERS_DIFF)
     VALUES (:id, :b, TO_DATE(:d, 'YYYY-MM-DD'), :k, :st, :now, SYSDATE, :u, :docs, :rc, :ru, :dc,
       :dt, :cd)`,
    {
      id: runId,
      b: brnch,
      d: businessDate(now),
      k: kind,
      st: reconStatus(diffs),
      now,
      u: usrid,
      docs,
      rc: act.checked,
      ru: act.unchecked,
      dc: diffs.length,
      dt: total.toFixed(2),
      cd: customers.size,
    },
  );
  let line = 0;
  for (const d of diffs.slice(0, MAX_DIFF_LINES)) {
    line += 1;
    await tx.exec(
      `INSERT INTO LEDGER_RECON_DIFF (RUN_ID, LINE_NO, BRNCH, LEDGER_TYPE, CUSTOMER_CODE, DOC_GROUP,
         DOC_REF, EXPECTED, ACTUAL, DIFF, NOTE)
       VALUES (:id, :ln, :b, :lt, :c, :g, :r, :e, :a, :df, :n)`,
      {
        id: runId,
        ln: line,
        b: brnch,
        lt: d.ledgerType,
        c: d.customerCode,
        g: d.group,
        r: String(d.ref).slice(0, 40),
        e: d.expected,
        a: d.actual,
        df: d.diff,
        n: d.note.slice(0, 200),
      },
    );
  }
  return getRun(tx, [brnch], runId);
}

const RUN_COLS = `r.RUN_ID, r.BRNCH, TO_CHAR(r.RUN_DATE, 'YYYY-MM-DD') AS RUN_DATE, r.RUN_KIND, r.STATUS,
  r.STARTED_ON, r.FINISHED_ON, r.RUN_BY, r.DOCS_CHECKED, r.ROWS_CHECKED, r.ROWS_UNCHECKED,
  r.DIFF_COUNT, r.DIFF_TOTAL, r.CUSTOMERS_DIFF, r.ERROR_TEXT`;

function mapRun(r) {
  return {
    runId: Number(r.RUN_ID),
    brnch: Number(r.BRNCH),
    runDate: r.RUN_DATE,
    kind: r.RUN_KIND,
    status: r.STATUS,
    startedOn: r.STARTED_ON,
    finishedOn: r.FINISHED_ON ?? null,
    runBy: r.RUN_BY,
    docsChecked: Number(r.DOCS_CHECKED ?? 0),
    rowsChecked: Number(r.ROWS_CHECKED ?? 0),
    rowsUnchecked: Number(r.ROWS_UNCHECKED ?? 0),
    diffCount: Number(r.DIFF_COUNT ?? 0),
    diffTotal: num(r.DIFF_TOTAL),
    customersDiff: Number(r.CUSTOMERS_DIFF ?? 0),
    error: r.ERROR_TEXT ?? null,
  };
}

/** One run with its difference lines and the per-customer totals. */
export async function getRun(tx, branches, runId) {
  const r = await tx.one(`SELECT ${RUN_COLS} FROM LEDGER_RECON_RUN r WHERE r.RUN_ID = :id`, {
    id: runId,
  });
  if (!r || !branches.includes(Number(r.BRNCH)))
    throw Errors.notFound(`Reconciliation run ${runId}`);
  const lines = await tx.many(
    `SELECT d.LINE_NO, d.LEDGER_TYPE, d.CUSTOMER_CODE, c.CUSTOMER_NAME, d.DOC_GROUP, d.DOC_REF,
            d.EXPECTED, d.ACTUAL, d.DIFF, d.NOTE
       FROM LEDGER_RECON_DIFF d
       LEFT JOIN CUSTOMER_INFO c ON c.BRNCH = d.BRNCH AND c.CUSTOMER_CODE = d.CUSTOMER_CODE
      WHERE d.RUN_ID = :id ORDER BY d.LINE_NO`,
    { id: runId },
  );
  const diffs = lines.map((l) => ({
    lineNo: Number(l.LINE_NO),
    brnch: Number(r.BRNCH),
    ledgerType: l.LEDGER_TYPE,
    customerCode: l.CUSTOMER_CODE,
    customerName: l.CUSTOMER_NAME ?? null,
    group: l.DOC_GROUP,
    ref: l.DOC_REF,
    expected: num(l.EXPECTED),
    actual: num(l.ACTUAL),
    diff: num(l.DIFF),
    note: l.NOTE ?? null,
  }));
  return { ...mapRun(r), diffs, byCustomer: reconByCustomer(diffs) };
}

/** Latest runs of the branches, newest first. */
export async function listRuns(tx, branches, limit = 30) {
  const bf = branchFilter('r.BRNCH', branches);
  const rows = await tx.many(
    `SELECT * FROM (SELECT ${RUN_COLS} FROM LEDGER_RECON_RUN r WHERE ${bf.sql}
        ORDER BY r.STARTED_ON DESC, r.RUN_ID DESC) WHERE ROWNUM <= :lim`,
    { ...bf.binds, lim: limit },
  );
  return rows.map(mapRun);
}

/** Latest run per branch (dashboard tile). */
export async function latestRuns(tx, branches) {
  const out = [];
  for (const b of branches) {
    const [r] = await listRuns(tx, [b], 1);
    out.push(r ?? { brnch: b, status: null });
  }
  return out;
}

/** Date (YYYY-MM-DD) of the last nightly run of a branch, or null. */
export async function lastNightly(tx, brnch) {
  const r = await tx.one(
    `SELECT TO_CHAR(MAX(RUN_DATE), 'YYYY-MM-DD') AS D FROM LEDGER_RECON_RUN
      WHERE BRNCH = :b AND RUN_KIND = 'NIGHTLY'`,
    { b: brnch },
  );
  return r?.D ?? null;
}

/** A run that could not finish (worker error): stored as FAILED in its own transaction. */
export async function recordFailed(tx, { brnch, kind, usrid, now, error }) {
  await tx.exec(
    `INSERT INTO LEDGER_RECON_RUN (RUN_ID, BRNCH, RUN_DATE, RUN_KIND, STATUS, STARTED_ON, FINISHED_ON,
       RUN_BY, ERROR_TEXT)
     VALUES (SEQ_LEDGER_RECON.NEXTVAL, :b, TO_DATE(:d, 'YYYY-MM-DD'), :k, 'FAILED', :now, SYSDATE, :u, :e)`,
    { b: brnch, d: businessDate(now), k: kind, now, u: usrid, e: String(error).slice(0, 2000) },
  );
}

/**
 * Worker housekeeping (BR-LED-02): run the nightly reconciliation of each branch once a day after
 * LEDGER_RECON_HOUR (Karachi time). A failed run is stored as FAILED and not retried that night
 * (Accounts > Ledger reconciliation can run it by hand).
 * @param {{ withTx: Function, read: Function }} db
 * @param {{ now: Date, log?: { info: Function, error: Function } }} o
 * @returns {Promise<object[]>} the runs made
 */
export async function runNightlyIfDue(db, { now, log }) {
  const ctx = (action) => ({ usrid: 'worker', action });
  const done = [];
  const today = businessDate(now);
  const hourNow = inKarachi(now).getHours();
  for (const { brnch } of BRANCHES) {
    const { hour, last } = await db.read(
      async (tx) => ({
        hour: Number((await new SettingsReader(tx).get(brnch, 'LEDGER_RECON_HOUR')) ?? 2),
        last: await lastNightly(tx, brnch),
      }),
      ctx('ledger.recon.due'),
    );
    if (!reconDue({ today, hourNow, hour, lastRunDate: last })) continue;
    try {
      const run = await db.withTx(
        (tx) => runRecon(tx, { brnch, kind: 'NIGHTLY', usrid: 'worker', now }),
        ctx('ledger.recon.nightly'),
      );
      log?.info({ brnch, status: run.status, diffs: run.diffCount }, 'ledger reconciliation');
      done.push(run);
    } catch (err) {
      log?.error({ err, brnch }, 'ledger reconciliation failed');
      await db.withTx(
        (tx) =>
          recordFailed(tx, { brnch, kind: 'NIGHTLY', usrid: 'worker', now, error: err.message }),
        ctx('ledger.recon.failed'),
      );
    }
  }
  return done;
}
