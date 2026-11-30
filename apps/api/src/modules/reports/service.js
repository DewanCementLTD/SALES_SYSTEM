// Reports R1–R13 (TASKS P5-01/02, API_SPEC §16). buildReport() returns the common report document
// (packages/shared/src/reports.js) for the screen grid, the PDF and the Excel file. The API calls
// it for GET /reports/{code}; the worker calls it again for a render job, with the branches the
// user was allowed when the job was queued.
import {
  BANK_RECEIPT_COLUMNS,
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
import { BRV_STATUS_SQL } from '../brv/repo.js';
import { mapRow } from '../ledger/service.js';
import { SettingsReader } from '../settings/service.js';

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

// Receipts that count: verified or cleared BRVs (entered-only, bounced and cancelled ones are out).
const RECEIPT_RANGE = `r.BRNCH = :b AND r.CASH_CHEQ_CD = 'Q' AND ${BRV_STATUS_SQL} IN ('VERIFIED', 'CLEARED')
  AND r.CR_DATE >= TO_DATE(:f, 'YYYY-MM-DD') AND r.CR_DATE < TO_DATE(:t, 'YYYY-MM-DD') + 1`;

/** Instrument codes that need clearing in a branch (setting, codes differ per branch). */
async function clearingCodes(tx, brnch) {
  const v = (await new SettingsReader(tx).get(brnch, 'BRV_CLEARING_INSTRUMENTS')) ?? '';
  return String(v)
    .split(',')
    .map((x) => x.trim())
    .filter((x) => /^[A-Z0-9]{1,3}$/.test(x));
}

/**
 * R4 BRV Bank Wise. Block 1: receipt type (Online, Under clearance) → BRV date, one column per
 * deposit bank short code (COMPANY_BANK.ABBR) + total. Block 2: bank → Online, Under clearance,
 * total; its total row is the grand total. Under clearance = an instrument that needs clearing
 * (setting BRV_CLEARING_INSTRUMENTS) and the BRV is not CLEARED yet (status today, not as of
 * the to-date); online = transfers, deposits and cleared cheques (spec R4).
 */
async function brvBankWise(tx, p, branches) {
  const data = [];
  for (const brnch of branches) {
    const codes = await clearingCodes(tx, brnch);
    const binds = Object.fromEntries(codes.map((c, i) => [`i${i}`, c]));
    const inList = codes.length ? codes.map((_, i) => `:i${i}`).join(', ') : `'-'`;
    const rows = await tx.many(
      `SELECT TO_CHAR(r.CR_DATE, 'YYYY-MM-DD') AS D, NVL(cb.ABBR, NVL(r.BANK, '?')) AS BK,
              CASE WHEN ${BRV_STATUS_SQL} <> 'CLEARED' AND r.INST_CODE IN (${inList})
                   THEN 'U' ELSE 'O' END AS KIND,
              SUM(r.AMOUNT) AS AMT
         FROM CASH_CHEQUE_RECEIPTS r
         LEFT JOIN COMPANY_BANK cb ON cb.BRNCH = r.BRNCH AND cb.BANK_CODE = r.BANK
        WHERE ${RECEIPT_RANGE}
        GROUP BY TO_CHAR(r.CR_DATE, 'YYYY-MM-DD'), NVL(cb.ABBR, NVL(r.BANK, '?')),
              CASE WHEN ${BRV_STATUS_SQL} <> 'CLEARED' AND r.INST_CODE IN (${inList})
                   THEN 'U' ELSE 'O' END`,
      { b: brnch, f: p.from, t: p.to, ...binds },
    );
    for (const r of rows)
      data.push({ brnch, date: r.D, bank: r.BK, kind: r.KIND, amt: dec(r.AMT) });
  }
  const banks = [...new Set(data.map((x) => x.bank))].sort();
  const key = (bk) => `b_${bk}`;
  const columns = [
    { key: 'date', header: 'Date', kind: 'date', width: 11 },
    ...banks.map((bk) => ({ key: key(bk), header: bk, kind: 'money', width: 14 })),
    { key: 'total', header: 'Total', kind: 'money', width: 15 },
  ];
  const groups = [];
  const multi = branches.length > 1;
  const kinds = [
    ['O', 'Online'],
    ['U', 'Under clearance'],
  ];
  for (const brnch of branches) {
    const sfx = multi ? ` · ${branchName(brnch)}` : '';
    for (const [kind, label] of kinds) {
      const mine = data.filter((x) => x.brnch === brnch && x.kind === kind);
      if (!mine.length) continue;
      const byDate = new Map();
      const tot = { date: null, total: dec(0) };
      for (const x of mine) {
        if (!byDate.has(x.date)) byDate.set(x.date, { date: x.date, total: dec(0) });
        const r = byDate.get(x.date);
        r[key(x.bank)] = (r[key(x.bank)] ?? dec(0)).plus(x.amt);
        r.total = r.total.plus(x.amt);
        tot[key(x.bank)] = (tot[key(x.bank)] ?? dec(0)).plus(x.amt);
        tot.total = tot.total.plus(x.amt);
      }
      const fmt = (r) =>
        Object.fromEntries(
          Object.entries(r).map(([k, v]) => [k, v && typeof v === 'object' ? v.toFixed(2) : v]),
        );
      groups.push({
        title: label + sfx,
        rows: [...byDate.keys()].sort().map((d) => fmt(byDate.get(d))),
        totals: { ...fmt(tot), date: null },
      });
    }
  }
  // block 2: bank → online / under clearance / total
  const bankCols = [
    { key: 'bank', header: 'Bank', kind: 'text', width: 12 },
    { key: 'online', header: 'Online', kind: 'money', width: 16 },
    { key: 'clearing', header: 'Under clearance', kind: 'money', width: 16 },
    { key: 'total', header: 'Total', kind: 'money', width: 16 },
  ];
  const sum = (xs) => xs.reduce((a, x) => a.plus(x.amt), dec(0));
  const line = (label, xs) => ({
    bank: label,
    online: sum(xs.filter((x) => x.kind === 'O')).toFixed(2),
    clearing: sum(xs.filter((x) => x.kind === 'U')).toFixed(2),
    total: sum(xs).toFixed(2),
  });
  if (data.length)
    groups.push({
      title: 'Bank wise',
      columns: bankCols,
      rows: banks.map((bk) =>
        line(
          bk,
          data.filter((x) => x.bank === bk),
        ),
      ),
      totals: line('Total', data),
    });
  return { columns, groups, totals: null };
}

/** R8 Bank Receipts: BRVs by date (day totals, grand total), optional customer range. */
async function bankReceipts(tx, p, branches) {
  const groups = [];
  let grand = dec(0);
  let lines = 0;
  for (const brnch of branches) {
    const range = {
      ...(p.customerFrom ? { cf: p.customerFrom } : {}),
      ...(p.customerTo ? { ct: p.customerTo } : {}),
    };
    const rows = await tx.many(
      `SELECT TO_CHAR(r.CR_DATE, 'YYYY-MM-DD') AS D, TO_CHAR(r.RECEIPT_NO) AS NO, r.CUSTOMER_CODE,
              c.CUSTOMER_NAME, cb.BANK_DESC, NVL(cb.ACCOUNT, r.BANK) AS ACC, r.CHEQUE_NO, r.INST_CODE,
              it.INST_DESC, r.AMOUNT
         FROM CASH_CHEQUE_RECEIPTS r
         LEFT JOIN CUSTOMER_INFO c ON c.BRNCH = r.BRNCH AND c.CUSTOMER_CODE = r.CUSTOMER_CODE
         LEFT JOIN INSTRUMENT_TYPE it ON it.BRNCH = r.BRNCH AND it.INST_CODE = r.INST_CODE
         LEFT JOIN COMPANY_BANK cb ON cb.BRNCH = r.BRNCH AND cb.BANK_CODE = r.BANK
        WHERE ${RECEIPT_RANGE}
          ${p.customerFrom ? 'AND r.CUSTOMER_CODE >= :cf' : ''}
          ${p.customerTo ? 'AND r.CUSTOMER_CODE <= :ct' : ''}
        ORDER BY r.CR_DATE, r.RECEIPT_NO`,
      { b: brnch, f: p.from, t: p.to, ...range },
      { maxRows: REPORT_MAX_LINES + 1 },
    );
    lines += rows.length;
    if (lines > REPORT_MAX_LINES)
      throw Errors.rule('R8', `More than ${REPORT_MAX_LINES} receipts: choose a shorter range`);
    const byDate = new Map();
    for (const r of rows) {
      if (!byDate.has(r.D)) byDate.set(r.D, []);
      byDate.get(r.D).push(r);
    }
    for (const [d, items] of byDate) {
      const day = items.reduce((a, r) => a.plus(dec(r.AMOUNT)), dec(0));
      grand = grand.plus(day);
      groups.push({
        title:
          `${d.slice(8, 10)}-${d.slice(5, 7)}-${d.slice(0, 4)}` +
          (branches.length > 1 ? ` · ${branchName(brnch)}` : ''),
        rows: items.map((r) => ({
          receiptNo: r.NO,
          customer: `${r.CUSTOMER_CODE} ${r.CUSTOMER_NAME ?? ''}`.trim(),
          bank: r.BANK_DESC ?? null,
          accountNo: r.ACC ?? null,
          chequeNo: r.CHEQUE_NO ?? null,
          instrument: r.INST_CODE ? `${r.INST_CODE} ${r.INST_DESC ?? ''}`.trim() : null,
          amount: dec(r.AMOUNT).toFixed(2),
        })),
        totals: { customer: 'Day total', amount: day.toFixed(2) },
      });
    }
  }
  return {
    columns: BANK_RECEIPT_COLUMNS,
    groups,
    totals: groups.length ? { customer: 'Total', amount: grand.toFixed(2) } : null,
  };
}

const BUILDERS = {
  r1: (tx, p, br) => ledgerReport(tx, 'DO', p, br),
  r4: (tx, p, br) => brvBankWise(tx, p, br),
  r8: (tx, p, br) => bankReceipts(tx, p, br),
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
