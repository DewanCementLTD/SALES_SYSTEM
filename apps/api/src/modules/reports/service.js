// Reports R1–R13 (TASKS P5-01/02, API_SPEC §16). buildReport() returns the common report document
// (packages/shared/src/reports.js) for the screen grid, the PDF and the Excel file. The API calls
// it for GET /reports/{code}; the worker calls it again for a render job, with the branches the
// user was allowed when the job was queued.
import {
  BRANCHES,
  CUSTOMER_SALES_COLUMNS,
  LEDGER_COLUMNS,
  REPORTS,
  TAX_SUMMARY_COLUMNS,
  dec,
  paramText,
  runningStatement,
} from '@dcl/shared';
import { Errors } from '../../lib/errors.js';
import { mapRow } from '../ledger/service.js';

/** More lines than this → choose a shorter range or one customer (NFR: < 10 s on screen). */
export const REPORT_MAX_LINES = 20000;
const branchName = (b) => BRANCHES.find((x) => x.brnch === b)?.name ?? `Branch ${b}`;
const nz = (v) => (dec(v).isZero() ? null : dec(v).toFixed(2));

/**
 * R1 (DO ledger) / R13 (DC ledger): per customer opening, lines with the running amount, totals,
 * closing (spec R1 / R13). One customer, or every customer with a balance or movement.
 */
async function ledgerReport(tx, ledgerType, p, branches) {
  const groups = [];
  let lines = 0;
  let dr = dec(0);
  let cr = dec(0);
  for (const brnch of branches) {
    const cust = p.customer ? { c: p.customer } : {};
    const custSql = p.customer ? 'AND CUSTOMER_CODE = :c' : '';
    const openings = await tx.many(
      `SELECT CUSTOMER_CODE, NVL(SUM(DEBIT), 0) - NVL(SUM(CREDIT), 0) AS BAL FROM CUSTOMER_LEDGER
        WHERE BRNCH = :b AND LEDGER_TYPE = :lt AND ENTRY_DATE < TO_DATE(:f, 'YYYY-MM-DD') ${custSql}
        GROUP BY CUSTOMER_CODE`,
      { b: brnch, lt: ledgerType, f: p.from, ...cust },
    );
    const rows = await tx.many(
      `SELECT LEDGER_ID, BRNCH, CUSTOMER_CODE, LEDGER_TYPE, TO_CHAR(ENTRY_DATE, 'YYYY-MM-DD') AS ED,
              DOC_TYPE, DOC_YEAR, DOC_NO, DOC_LINE, ENTRY_KIND, NARRATION, DEBIT, CREDIT, QTY_TON,
              GL_CODE, REVERSAL_OF, CREATED_BY, CREATED_ON
         FROM CUSTOMER_LEDGER
        WHERE BRNCH = :b AND LEDGER_TYPE = :lt ${custSql}
          AND ENTRY_DATE >= TO_DATE(:f, 'YYYY-MM-DD') AND ENTRY_DATE < TO_DATE(:t, 'YYYY-MM-DD') + 1
        ORDER BY CUSTOMER_CODE, ENTRY_DATE, LEDGER_ID`,
      { b: brnch, lt: ledgerType, f: p.from, t: p.to, ...cust },
      { maxRows: REPORT_MAX_LINES + 1 },
    );
    lines += rows.length;
    if (lines > REPORT_MAX_LINES)
      throw Errors.rule(
        'R1',
        `More than ${REPORT_MAX_LINES} ledger lines: choose a shorter range or one customer`,
      );
    const open = new Map(openings.map((o) => [o.CUSTOMER_CODE, dec(o.BAL)]));
    const byCust = new Map();
    for (const r of rows.map(mapRow)) {
      if (!byCust.has(r.customerCode)) byCust.set(r.customerCode, []);
      byCust.get(r.customerCode).push(r);
    }
    const codes = [...new Set([...open.keys(), ...byCust.keys()])]
      .filter((c) => byCust.has(c) || !open.get(c).isZero() || p.customer)
      .sort();
    if (p.customer && !codes.includes(p.customer)) codes.push(p.customer);
    const names = new Map();
    for (const c of codes) {
      const n = await tx.one(
        'SELECT CUSTOMER_NAME FROM CUSTOMER_INFO WHERE BRNCH = :b AND CUSTOMER_CODE = :c',
        { b: brnch, c },
      );
      names.set(c, n?.CUSTOMER_NAME ?? null);
    }
    for (const c of codes) {
      const s = runningStatement((open.get(c) ?? dec(0)).toFixed(2), byCust.get(c) ?? []);
      dr = dr.plus(dec(s.totals.debit));
      cr = cr.plus(dec(s.totals.credit));
      groups.push({
        title:
          `${c} ${names.get(c) ?? ''}`.trim() +
          (branches.length > 1 ? ` · ${branchName(brnch)}` : ''),
        opening: { narration: 'Opening balance', running: s.opening },
        rows: s.lines.map((l, i) => ({
          srl: i + 1,
          date: l.entryDate,
          docNo: `${l.docType} ${l.docNo}`,
          narration: l.narration,
          debit: nz(l.debit),
          credit: nz(l.credit),
          running: l.running,
        })),
        totals: { narration: 'Total', debit: s.totals.debit, credit: s.totals.credit },
        closing: { narration: 'Closing balance', running: s.closing },
      });
    }
  }
  return {
    columns: LEDGER_COLUMNS,
    groups,
    totals:
      groups.length > 1
        ? { narration: 'All customers', debit: dr.toFixed(2), credit: cr.toFixed(2) }
        : null,
  };
}

// Invoices that count as sales: every invoice of the range except cancelled ones (spec R2/R3/R9).
const INVOICE_RANGE = `i.BRNCH = :b AND i.STATUS <> 'CANCELLED'
  AND i.INVOICE_DATE >= TO_DATE(:f, 'YYYY-MM-DD') AND i.INVOICE_DATE < TO_DATE(:t, 'YYYY-MM-DD') + 1`;

/** Product name and type (latest period of PRODUCT_DESC_T) and the type names of one branch. */
async function productInfo(tx, brnch) {
  const prods = await tx.many(
    `SELECT PRODUCT_CODE,
            MAX(PRODUCT_NAME) KEEP (DENSE_RANK LAST ORDER BY PERIOD#) AS PNAME,
            MAX(PRODUCT_TYPE) KEEP (DENSE_RANK LAST ORDER BY PERIOD#) AS PTYPE
       FROM PRODUCT_DESC_T WHERE BRNCH = :b GROUP BY PRODUCT_CODE`,
    { b: brnch },
  );
  const types = await tx.many('SELECT PROD_ID, NAME, ORD_BY FROM PRODUCT_TYPE WHERE BRNCH = :b', {
    b: brnch,
  });
  return {
    product: new Map(prods.map((r) => [r.PRODUCT_CODE, { name: r.PNAME, type: r.PTYPE }])),
    type: new Map(types.map((r) => [r.PROD_ID, { name: r.NAME, order: Number(r.ORD_BY ?? 99) }])),
  };
}

const perTon = (amount, qty) => (qty.isZero() ? null : amount.dividedBy(qty).toFixed(2));
const SUMS = ['qty', 'valueExFed', 'fed', 'valueIncFed', 'salesTax', 'total'];
function taxRow(product, s) {
  return {
    product,
    qty: s.qty.toFixed(3),
    valueExFed: s.valueExFed.toFixed(2),
    fed: s.fed.toFixed(2),
    valueIncFed: s.valueIncFed.toFixed(2),
    salesTax: s.salesTax.toFixed(2),
    total: s.total.toFixed(2),
    rate: perTon(s.total, s.qty),
    fedPerTon: perTon(s.fed, s.qty),
    stPerTon: perTon(s.salesTax, s.qty),
  };
}
const zero = () => Object.fromEntries(SUMS.map((k) => [k, dec(0)]));
const addTo = (acc, s) => {
  for (const k of SUMS) acc[k] = acc[k].plus(s[k]);
};

/**
 * R2 Sales Tax Summary (MRP base) / R3 Product wise Invoice Summary: product type → product.
 * R2 values are on the retail price: Ex-FED = RETAIL_VALUE_EXCL, total = MARKET_VALUE (MRP × qty).
 * R3 values are what the customer is invoiced: Ex-FED = VALUE_EXCL, total = SALE_PROCEEDS. FED and
 * sales tax are the same in both (BR-TAX-02/03). Value Inc FED = Ex-FED + FED in both.
 * The R3 grand total equals the R9 total (and R6 "sale during the period", P5-05).
 */
async function taxSummary(tx, code, p, branches) {
  const groups = [];
  const grand = zero();
  for (const brnch of branches) {
    const info = await productInfo(tx, brnch);
    const rows = await tx.many(
      `SELECT i.PRODUCT_CODE, SUM(i.QTY_TON) AS QTY, SUM(i.FED_AMT) AS FED, SUM(i.ST_AMT) AS ST,
              SUM(i.RETAIL_VALUE_EXCL) AS R_EXCL, SUM(i.MARKET_VALUE) AS R_TOT,
              SUM(i.VALUE_EXCL) AS C_EXCL, SUM(i.SALE_PROCEEDS) AS C_TOT
         FROM SALES_INVOICE i WHERE ${INVOICE_RANGE}
        GROUP BY i.PRODUCT_CODE`,
      { b: brnch, f: p.from, t: p.to },
    );
    const byType = new Map();
    for (const r of rows) {
      const pi = info.product.get(r.PRODUCT_CODE);
      const type = pi?.type ?? '?';
      const s = {
        qty: dec(r.QTY),
        fed: dec(r.FED),
        salesTax: dec(r.ST),
        valueExFed: dec(code === 'r2' ? r.R_EXCL : r.C_EXCL),
        total: dec(code === 'r2' ? r.R_TOT : r.C_TOT),
      };
      s.valueIncFed = s.valueExFed.plus(s.fed);
      if (!byType.has(type)) byType.set(type, []);
      byType.get(type).push({ code: r.PRODUCT_CODE, name: pi?.name, s });
    }
    const order = (x) => info.type.get(x)?.order ?? 99;
    const types = [...byType.keys()].sort((a, b) => order(a) - order(b) || a.localeCompare(b));
    for (const type of types) {
      const items = byType.get(type).sort((a, b) => a.code.localeCompare(b.code));
      const sub = zero();
      for (const x of items) addTo(sub, x.s);
      addTo(grand, sub);
      groups.push({
        title:
          (info.type.get(type)?.name ?? `Type ${type}`) +
          (branches.length > 1 ? ` · ${branchName(brnch)}` : ''),
        rows: items.map((x) => taxRow(`${x.code} ${x.name ?? ''}`.trim(), x.s)),
        totals: taxRow('Total', sub),
      });
    }
  }
  return {
    columns: TAX_SUMMARY_COLUMNS[code],
    groups,
    totals: groups.length ? taxRow('Grand total', grand) : null,
  };
}

/** R9 Customer Wise Sales Summary (CWSS): customer → product, tons, sale proceeds, average. */
async function customerSales(tx, p, branches) {
  const groups = [];
  let gq = dec(0);
  let ga = dec(0);
  const line = (product, q, a) => ({
    product,
    qty: q.toFixed(3),
    amount: a.toFixed(2),
    avg: perTon(a, q),
  });
  let lines = 0;
  for (const brnch of branches) {
    const info = await productInfo(tx, brnch);
    const range = {
      ...(p.customerFrom ? { cf: p.customerFrom } : {}),
      ...(p.customerTo ? { ct: p.customerTo } : {}),
    };
    const rows = await tx.many(
      `SELECT i.CUSTOMER_CODE, MAX(c.CUSTOMER_NAME) AS CNAME, i.PRODUCT_CODE,
              SUM(i.QTY_TON) AS QTY, SUM(i.SALE_PROCEEDS) AS AMT
         FROM SALES_INVOICE i
         LEFT JOIN CUSTOMER_INFO c ON c.BRNCH = i.BRNCH AND c.CUSTOMER_CODE = i.CUSTOMER_CODE
        WHERE ${INVOICE_RANGE}
          ${p.customerFrom ? 'AND i.CUSTOMER_CODE >= :cf' : ''}
          ${p.customerTo ? 'AND i.CUSTOMER_CODE <= :ct' : ''}
        GROUP BY i.CUSTOMER_CODE, i.PRODUCT_CODE
        ORDER BY i.CUSTOMER_CODE, i.PRODUCT_CODE`,
      { b: brnch, f: p.from, t: p.to, ...range },
      { maxRows: REPORT_MAX_LINES + 1 },
    );
    lines += rows.length;
    if (lines > REPORT_MAX_LINES)
      throw Errors.rule('R9', `More than ${REPORT_MAX_LINES} lines: choose a shorter range`);
    const byCust = new Map();
    for (const r of rows) {
      if (!byCust.has(r.CUSTOMER_CODE)) byCust.set(r.CUSTOMER_CODE, { name: r.CNAME, items: [] });
      byCust.get(r.CUSTOMER_CODE).items.push(r);
    }
    for (const [c, { name, items }] of byCust) {
      let q = dec(0);
      let a = dec(0);
      const out = items.map((r) => {
        q = q.plus(dec(r.QTY));
        a = a.plus(dec(r.AMT));
        const pn = info.product.get(r.PRODUCT_CODE)?.name;
        return line(`${r.PRODUCT_CODE} ${pn ?? ''}`.trim(), dec(r.QTY), dec(r.AMT));
      });
      gq = gq.plus(q);
      ga = ga.plus(a);
      groups.push({
        title: `${c} ${name ?? ''}`.trim() + (branches.length > 1 ? ` · ${branchName(brnch)}` : ''),
        rows: out,
        totals: line('Sub total', q, a),
      });
    }
  }
  return {
    columns: CUSTOMER_SALES_COLUMNS,
    groups,
    totals: groups.length ? line('Total', gq, ga) : null,
  };
}

const BUILDERS = {
  r1: (tx, p, br) => ledgerReport(tx, 'DO', p, br),
  r2: (tx, p, br) => taxSummary(tx, 'r2', p, br),
  r3: (tx, p, br) => taxSummary(tx, 'r3', p, br),
  r9: (tx, p, br) => customerSales(tx, p, br),
  r13: (tx, p, br) => ledgerReport(tx, 'DC', p, br),
};

/**
 * @param {import('../../lib/oracle/db.js').Tx} tx
 * @param {string} code r1…r13
 * @param {Record<string, unknown>} params already validated by the report's schema
 * @param {{ branches: number[], now: Date }} ctx branches the user may see (resolved)
 */
export async function buildReport(tx, code, params, { branches, now }) {
  const def = REPORTS[code];
  const build = BUILDERS[code];
  if (!def || !build) throw Errors.notFound(`Report ${code.toUpperCase()}`);
  const body = await build(tx, params, branches);
  return {
    code,
    title: def.title,
    legacyCode: def.legacyCode ?? null,
    params,
    paramText: paramText(params, [branches.length > 1 ? 'all branches' : branchName(branches[0])]),
    branches,
    generatedAt: now.toISOString(),
    ...body,
  };
}

export const builtReports = () => Object.keys(BUILDERS);
