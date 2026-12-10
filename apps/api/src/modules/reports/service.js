// Reports R1–R13 (TASKS P5-01/02, API_SPEC §16). buildReport() returns the common report document
// (packages/shared/src/reports.js) for the screen grid, the PDF and the Excel file. The API calls
// it for GET /reports/{code}; the worker calls it again for a render job, with the branches the
// user was allowed when the job was queued.
import {
  BANK_RECEIPT_COLUMNS,
  BRANCHES,
  CHANNEL_REPORT_GROUPS,
  CREDIT_NOTE_COLUMNS,
  CUSTOMER_SALES_COLUMNS,
  LEDGER_COLUMNS,
  R6_COLUMNS,
  R6_LINES,
  R7_COLUMNS,
  R10_COLUMNS,
  R11_COLUMNS,
  R14_COLUMNS,
  R15_COLUMNS,
  incentiveGroupOf,
  parseIncentiveGroups,
  retentionPerTon,
  REPORTS,
  TAX_SUMMARY_COLUMNS,
  dec,
  paramText,
  parseNoteGroups,
  runningStatement,
} from '@dcl/shared';
import { Errors } from '../../lib/errors.js';
import { BRV_STATUS_SQL } from '../brv/repo.js';
import { DO_STATUS_SQL } from '../do/service.js';
import { AREA_DOC_NAME_SQL } from '../pricing/rate-sheets.js';
import { lineAmountSql, lineQtySql } from '../permits/sql.js';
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

/** R5 Credit Note: posted credit notes (legacy rows count as posted) by date, day totals. */
async function creditNotes(tx, p, branches) {
  const groups = [];
  let grand = dec(0);
  for (const brnch of branches) {
    const rows = await tx.many(
      `SELECT TO_CHAR(n.DB_CR_DATE, 'YYYY-MM-DD') AS D, n.SRL_NO, n.CUSTOMER_CODE, c.CUSTOMER_NAME,
              n.NOTE_TYPE, t.DESCRIPTION AS TYPE_NAME, n.REMARKS, n.AMOUNT
         FROM CREDIT_NOTE n
         LEFT JOIN CUSTOMER_INFO c ON c.BRNCH = n.BRNCH AND c.CUSTOMER_CODE = n.CUSTOMER_CODE
         LEFT JOIN CREDIT_NOTE_TYPE t ON t.BRNCH = n.BRNCH AND t.CODE = n.NOTE_TYPE
        WHERE n.BRNCH = :b AND n.DB_CR_CD = 'C' AND NVL(n.DOC_STATUS, 'POSTED') = 'POSTED'
          AND n.DB_CR_DATE >= TO_DATE(:f, 'YYYY-MM-DD') AND n.DB_CR_DATE < TO_DATE(:t, 'YYYY-MM-DD') + 1
        ORDER BY n.DB_CR_DATE, n.SRL_NO`,
      { b: brnch, f: p.from, t: p.to },
      { maxRows: REPORT_MAX_LINES + 1 },
    );
    if (rows.length > REPORT_MAX_LINES)
      throw Errors.rule('R5', `More than ${REPORT_MAX_LINES} notes: choose a shorter range`);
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
          adviceNo: String(r.SRL_NO),
          customer: `${r.CUSTOMER_CODE} ${r.CUSTOMER_NAME ?? ''}`.trim(),
          type: `${r.NOTE_TYPE} ${r.TYPE_NAME ?? ''}`.trim(),
          particular: r.REMARKS ?? null,
          amount: dec(r.AMOUNT).toFixed(2),
        })),
        totals: { customer: 'Day total', amount: day.toFixed(2) },
      });
    }
  }
  return {
    columns: CREDIT_NOTE_COLUMNS,
    groups,
    totals: groups.length ? { customer: 'Total', amount: grand.toFixed(2) } : null,
  };
}

/** Comma list of codes from a setting (letters / digits only). */
async function codeList(tx, brnch, key) {
  return String((await new SettingsReader(tx).get(brnch, key)) ?? '')
    .split(',')
    .map((x) => x.trim())
    .filter((x) => /^[A-Z0-9]{1,3}$/.test(x));
}

/**
 * R6 line of one group of DC-ledger rows (spec R6). Invoices by product type (E export, C clinker,
 * the rest local), receipts by instrument (BRV_CASH_INSTRUMENTS = cash), credit notes by type
 * (R6_NOTE_GROUPS), reversals (…_REV) stay on the line of what they reverse.
 */
export function r6Line(r, { productType, cash, noteGroups }) {
  const kind = String(r.ENTRY_KIND).replace(/_REV$/, '');
  if (r.DOC_TYPE === 'OPEN' || kind === 'OPENING') return 'OPENING';
  if (kind === 'TRANSFER_OUT' || kind === 'TRANSFER_IN') return 'TRANSFER';
  if (kind === 'SALE') {
    const t = productType(r.PRODUCT_CODE);
    return t === 'E' ? 'SALE_EXPORT' : t === 'C' ? 'SALE_CLINKER' : 'SALE_LOCAL';
  }
  if (kind === 'WHT') return 'WHT';
  if (r.DOC_TYPE === 'BOUNCE' || kind === 'RETURN') return 'CHEQUE_RETURN';
  if (kind === 'RECEIPT') return cash.includes(r.INST_CODE) ? 'CASH' : 'CHEQUE';
  if (r.DOC_TYPE === 'DN') return 'DEBIT_ADJ';
  if (r.DOC_TYPE === 'CN') return noteGroups.get(r.NOTE_TYPE) ?? 'CREDIT_ADJ';
  return 'OTHER';
}

/**
 * R6 Accumulated Debtors Summary from the DC ledger (goods dispatched): opening before `from`,
 * one line per R6_LINES entry (amount = debit − credit, credits in brackets), closing = opening +
 * lines — so it always agrees with R13. Sale lines equal R3 / R9 unless an invoice of the range was
 * cancelled after it.
 */
async function debtorsSummary(tx, p, branches) {
  const groups = [];
  for (const brnch of branches) {
    const info = await productInfo(tx, brnch);
    const cash = await codeList(tx, brnch, 'BRV_CASH_INSTRUMENTS');
    const noteGroups = parseNoteGroups(await new SettingsReader(tx).get(brnch, 'R6_NOTE_GROUPS'));
    const open = await tx.one(
      `SELECT NVL(SUM(DEBIT), 0) - NVL(SUM(CREDIT), 0) AS BAL FROM CUSTOMER_LEDGER
        WHERE BRNCH = :b AND LEDGER_TYPE = 'DC' AND ENTRY_DATE < TO_DATE(:f, 'YYYY-MM-DD')`,
      { b: brnch, f: p.from },
    );
    const rows = await tx.many(
      // scalar lookups (MAX), never joins: a ledger row must count exactly once even if a legacy
      // key matches more than one source row
      `SELECT DOC_TYPE, ENTRY_KIND, PRODUCT_CODE, INST_CODE, NOTE_TYPE,
              NVL(SUM(DEBIT), 0) - NVL(SUM(CREDIT), 0) AS AMT
         FROM (SELECT l.DOC_TYPE, l.ENTRY_KIND, l.DEBIT, l.CREDIT,
                      CASE WHEN l.DOC_TYPE = 'INV' THEN
                        (SELECT MAX(i.PRODUCT_CODE) FROM SALES_INVOICE i WHERE i.BRNCH = l.BRNCH
                            AND i.INVOICE_YEAR = l.DOC_YEAR AND TO_CHAR(i.INVOICE_NO) = l.DOC_NO) END AS PRODUCT_CODE,
                      CASE WHEN l.DOC_TYPE IN ('BRV', 'BOUNCE') THEN
                        (SELECT MAX(r.INST_CODE) FROM CASH_CHEQUE_RECEIPTS r WHERE r.BRNCH = l.BRNCH
                            AND r.CASH_CHEQ_CD = 'Q' AND TO_CHAR(r.RECEIPT_NO) = l.DOC_NO) END AS INST_CODE,
                      CASE WHEN l.DOC_TYPE = 'CN' THEN
                        (SELECT MAX(n.NOTE_TYPE) FROM CREDIT_NOTE n WHERE n.BRNCH = l.BRNCH
                            AND n.DB_CR_CD = 'C' AND TO_CHAR(n.SRL_NO) = l.DOC_NO) END AS NOTE_TYPE
                 FROM CUSTOMER_LEDGER l
                WHERE l.BRNCH = :b AND l.LEDGER_TYPE = 'DC'
                  AND l.ENTRY_DATE >= TO_DATE(:f, 'YYYY-MM-DD')
                  AND l.ENTRY_DATE < TO_DATE(:t, 'YYYY-MM-DD') + 1)
        GROUP BY DOC_TYPE, ENTRY_KIND, PRODUCT_CODE, INST_CODE, NOTE_TYPE`,
      { b: brnch, f: p.from, t: p.to },
    );
    const ctx = {
      productType: (code) => info.product.get(code)?.type ?? null,
      cash,
      noteGroups,
    };
    const sums = new Map(R6_LINES.map((l) => [l.code, dec(0)]));
    for (const r of rows) {
      const line = r6Line(r, ctx);
      sums.set(line, sums.get(line).plus(dec(r.AMT)));
    }
    const opening = dec(open?.BAL ?? 0);
    const closing = [...sums.values()].reduce((a, v) => a.plus(v), opening);
    groups.push({
      title: branches.length > 1 ? branchName(brnch) : 'Debtors',
      opening: { line: 'Opening balance', amount: opening.toFixed(2) },
      rows: R6_LINES.filter((l) => !l.optional || !sums.get(l.code).isZero()).map((l) => ({
        line: l.label,
        account: l.account || null,
        amount: sums.get(l.code).toFixed(2),
      })),
      closing: { line: 'Closing balance', amount: closing.toFixed(2) },
    });
  }
  return { columns: R6_COLUMNS, groups, totals: null };
}

/**
 * R7 List of Advances & Receivables as on a date: DO-ledger balance per customer (positive =
 * receivable, negative = advance in brackets), S.D = current security deposit credit
 * (CREDIT_LIMITS.SECURITY, credit type E) shown as owed to the customer (negative), net =
 * receivable + advance + S.D. Groups = CHANNEL_DESC.REPORT_GROUP of the customer's channel
 * (not yet filled → "No report group"); largest advance first, then receivables.
 */
async function advancesReceivables(tx, p, branches) {
  const groups = [];
  const all = { receivable: dec(0), advance: dec(0), sd: dec(0) };
  const order = [...CHANNEL_REPORT_GROUPS.map((g) => g.value), ''];
  const label = (v) => CHANNEL_REPORT_GROUPS.find((g) => g.value === v)?.label ?? 'No report group';
  for (const brnch of branches) {
    const rows = await tx.many(
      `SELECT c.CUSTOMER_CODE, c.CUSTOMER_NAME, NVL(ch.REPORT_GROUP, ' ') AS RG,
              NVL(b.BAL, 0) AS BAL, NVL(cl.SECURITY, 0) AS SD
         FROM CUSTOMER_INFO c
         LEFT JOIN CHANNEL_DESC ch ON ch.BRNCH = c.BRNCH AND ch.CHANNEL_CODE = c.CHANNEL_CODE
         LEFT JOIN (SELECT CUSTOMER_CODE, NVL(SUM(DEBIT), 0) - NVL(SUM(CREDIT), 0) AS BAL
                      FROM CUSTOMER_LEDGER
                     WHERE BRNCH = :b AND LEDGER_TYPE = 'DO' AND ENTRY_DATE < TO_DATE(:d, 'YYYY-MM-DD') + 1
                     GROUP BY CUSTOMER_CODE) b ON b.CUSTOMER_CODE = c.CUSTOMER_CODE
         LEFT JOIN CREDIT_LIMITS cl ON cl.BRNCH = c.BRNCH AND cl.CUSTOMER_CODE = c.CUSTOMER_CODE
        WHERE c.BRNCH = :b AND (NVL(b.BAL, 0) <> 0 OR NVL(cl.SECURITY, 0) <> 0)`,
      { b: brnch, d: p.asOf },
      { maxRows: REPORT_MAX_LINES + 1 },
    );
    if (rows.length > REPORT_MAX_LINES)
      throw Errors.rule('R7', `More than ${REPORT_MAX_LINES} customers`);
    const byGroup = new Map();
    for (const r of rows) {
      const g = String(r.RG).trim();
      if (!byGroup.has(g)) byGroup.set(g, []);
      byGroup.get(g).push({ ...r, bal: dec(r.BAL), sd: dec(r.SD).negated() });
    }
    for (const g of order.filter((x) => byGroup.has(x))) {
      const items = byGroup
        .get(g)
        .sort(
          (a, b) =>
            (a.bal.isNeg() ? 0 : 1) - (b.bal.isNeg() ? 0 : 1) ||
            (a.bal.isNeg() ? a.bal.comparedTo(b.bal) : b.bal.comparedTo(a.bal)) ||
            a.CUSTOMER_CODE.localeCompare(b.CUSTOMER_CODE),
        );
      const t = { receivable: dec(0), advance: dec(0), sd: dec(0) };
      const out = items.map((x) => {
        const rec = x.bal.isNeg() ? dec(0) : x.bal;
        const adv = x.bal.isNeg() ? x.bal : dec(0);
        t.receivable = t.receivable.plus(rec);
        t.advance = t.advance.plus(adv);
        t.sd = t.sd.plus(x.sd);
        return {
          customer: `${x.CUSTOMER_CODE} ${x.CUSTOMER_NAME ?? ''}`.trim(),
          receivable: rec.isZero() ? null : rec.toFixed(2),
          advance: adv.isZero() ? null : adv.toFixed(2),
          sd: x.sd.isZero() ? null : x.sd.toFixed(2),
          net: x.bal.plus(x.sd).toFixed(2),
        };
      });
      for (const k of Object.keys(all)) all[k] = all[k].plus(t[k]);
      groups.push({
        title: label(g) + (branches.length > 1 ? ` · ${branchName(brnch)}` : ''),
        rows: out,
        totals: {
          customer: 'Group total',
          receivable: t.receivable.toFixed(2),
          advance: t.advance.toFixed(2),
          sd: t.sd.toFixed(2),
          net: t.receivable.plus(t.advance).plus(t.sd).toFixed(2),
        },
      });
    }
  }
  const net = all.receivable.plus(all.advance).plus(all.sd);
  return {
    columns: R7_COLUMNS,
    groups,
    totals: groups.length
      ? {
          customer: net.isNeg() ? 'Net payable' : 'Net receivable',
          receivable: all.receivable.toFixed(2),
          advance: all.advance.toFixed(2),
          sd: all.sd.toFixed(2),
          net: net.toFixed(2),
        }
      : null,
  };
}

const isoOf = (d) =>
  d ? new Date(d).toLocaleDateString('en-CA', { timeZone: 'Asia/Karachi' }) : null;

/**
 * R10 Outstanding D.O (spec R10): DOs issued on or before the date, not cancelled, with tons
 * still to dispatch. Dispatched as on the date = dispatched today minus the new system's invoices
 * dated after it (legacy dispatches carry no date). Value = open tons × DO rate.
 */
async function outstandingDos(tx, p, branches) {
  const groups = [];
  let gOpen = dec(0);
  let gVal = dec(0);
  let lines = 0;
  for (const brnch of branches) {
    const rows = await tx.many(
      `SELECT * FROM (
         SELECT d.CUSTOMER_CODE, c.CUSTOMER_NAME, d.DO_TYPE, TO_CHAR(d.DEL_ORDER_NO) AS DO_NO, d.ORDER_DATE,
                NVL(d.PRODUCT_CODE, t.PRODUCT_CODE) AS PRODUCT_CODE, NVL(d.DO_QUANTITY, 0) AS QTY, d.DO_RATE,
                NVL(d.DISPATCHED_TON, NVL(d.DISPATCHED, 0))
                  - NVL((SELECT SUM(i.QTY_TON) FROM SALES_INVOICE i
                          WHERE i.BRNCH = d.BRNCH AND i.DO_NO = d.DEL_ORDER_NO AND i.SRC_KIND = 'DC'
                            AND i.STATUS <> 'CANCELLED' AND i.INVOICE_DATE >= TO_DATE(:d, 'YYYY-MM-DD') + 1), 0)
                  AS DISP
           FROM DELIVERY_ORDER d
           LEFT JOIN CUSTOMER_INFO c ON c.BRNCH = d.BRNCH AND c.CUSTOMER_CODE = d.CUSTOMER_CODE
           LEFT JOIN DELIVERY_ORDER_TYPE t ON t.BRNCH = d.BRNCH AND t.DO_CODE = d.DO_TYPE
          WHERE d.BRNCH = :b AND d.ORDER_DATE < TO_DATE(:d, 'YYYY-MM-DD') + 1
            AND ${DO_STATUS_SQL} NOT IN ('CANCELLED', 'DRAFT')
            ${p.customer ? 'AND d.CUSTOMER_CODE = :c' : ''})
        WHERE QTY - DISP > 0
        ORDER BY CUSTOMER_CODE, ORDER_DATE, DO_NO`,
      { b: brnch, d: p.asOf, ...(p.customer ? { c: p.customer } : {}) },
      { maxRows: REPORT_MAX_LINES + 1 },
    );
    lines += rows.length;
    if (lines > REPORT_MAX_LINES)
      throw Errors.rule('R10', `More than ${REPORT_MAX_LINES} lines: choose one customer`);
    const byCust = new Map();
    for (const r of rows) {
      if (!byCust.has(r.CUSTOMER_CODE))
        byCust.set(r.CUSTOMER_CODE, { name: r.CUSTOMER_NAME, items: [] });
      byCust.get(r.CUSTOMER_CODE).items.push(r);
    }
    for (const [code, { name, items }] of byCust) {
      let open = dec(0);
      let val = dec(0);
      const out = items.map((r) => {
        const o = dec(r.QTY).minus(dec(r.DISP));
        const v = r.DO_RATE === null ? dec(0) : o.times(dec(r.DO_RATE)).toDecimalPlaces(2);
        open = open.plus(o);
        val = val.plus(v);
        return {
          doNo: `${r.DO_TYPE} ${r.DO_NO}`,
          date: isoOf(r.ORDER_DATE),
          product: r.PRODUCT_CODE ?? null,
          qtyTon: dec(r.QTY).toFixed(3),
          dispatchedTon: dec(r.DISP).toFixed(3),
          openTon: o.toFixed(3),
          rate: r.DO_RATE === null ? null : dec(r.DO_RATE).toFixed(2),
          value: v.toFixed(2),
        };
      });
      gOpen = gOpen.plus(open);
      gVal = gVal.plus(val);
      groups.push({
        title:
          `${code} ${name ?? ''}`.trim() + (branches.length > 1 ? ` · ${branchName(brnch)}` : ''),
        rows: out,
        totals: { doNo: 'Customer total', openTon: open.toFixed(3), value: val.toFixed(2) },
      });
    }
  }
  return {
    columns: R10_COLUMNS,
    groups,
    totals: groups.length
      ? { doNo: 'Total', openTon: gOpen.toFixed(3), value: gVal.toFixed(2) }
      : null,
  };
}

/**
 * R11 Permit Vs Dispatch (spec R11): permits dated in the range (not draft / cancelled) → each
 * area line (booking: city, qty after adjustments, rate, amount) → its delivery memos (date, bilty,
 * DM #, tons, city, rate). A memo counts once it is invoiced (new system: tons = invoice qty) or,
 * for legacy memos, unless cancelled. Totals per permit, customer and overall.
 */
async function permitVsDispatch(tx, p, branches) {
  const groups = [];
  const g = { qty: dec(0), amount: dec(0), disp: dec(0) };
  let lines = 0;
  for (const brnch of branches) {
    const areas = await tx.many(
      `SELECT m.CUSTOMER_CODE, c.CUSTOMER_NAME, TO_CHAR(m.PERMIT_NO) AS PERMIT_NO, m.PERMIT_DATE,
              m.PRODUCT_CODE, d.LNKNO, d.AREA_DOC, ${AREA_DOC_NAME_SQL} AS AREA_NAME,
              ${lineQtySql()} AS QTY, d.CRATE, ${lineAmountSql()} AS AMOUNT
         FROM PERMIT_MST_CITY m
         JOIN PERMIT_DTL_CITY d ON d.BRNCH = m.BRNCH AND d.PERMIT_NO = m.PERMIT_NO
         LEFT JOIN CUSTOMER_INFO c ON c.BRNCH = m.BRNCH AND c.CUSTOMER_CODE = m.CUSTOMER_CODE
        WHERE m.BRNCH = :b AND m.PERMIT_DATE >= TO_DATE(:f, 'YYYY-MM-DD')
          AND m.PERMIT_DATE < TO_DATE(:t, 'YYYY-MM-DD') + 1
          AND NVL(m.DOC_STATUS, 'ISSUED') NOT IN ('DRAFT', 'PENDING_CFO', 'CANCELLED')
          AND NVL(d.AREA_STATUS, 'OPEN') <> 'CANCELLED'
          ${p.customer ? 'AND m.CUSTOMER_CODE = :c' : ''}
        ORDER BY m.CUSTOMER_CODE, m.PERMIT_DATE, m.PERMIT_NO, d.LNKNO`,
      { b: brnch, f: p.from, t: p.to, ...(p.customer ? { c: p.customer } : {}) },
      { maxRows: REPORT_MAX_LINES + 1 },
    );
    const memos = await tx.many(
      `SELECT dm.LNKNO, dm.DM_NO, dm.DM_DATE, dm.BILTY, dm.AREA_CODE,
              ${AREA_DOC_NAME_SQL.replaceAll('d.AREA_DOC', 'dm.AREA_CODE').replaceAll('d.', 'dm.')} AS AREA_NAME,
              NVL(i.QTY_TON, dm.QUANTITY) AS QTY, NVL(i.RATE_INCL, NVL(dm.RATE_PERMIT, dm.RETAIL_PRICE)) AS RATE
         FROM FH_DELIVERY_MEMO dm
         LEFT JOIN SALES_INVOICE i ON i.INVOICE_ID = dm.INVOICE_ID
        WHERE dm.BRNCH = :b AND NVL(dm.CANCEL_CODE, 'N') <> 'Y'
          AND (dm.GP_ID IS NULL OR (dm.INVOICE_ID IS NOT NULL AND i.STATUS <> 'CANCELLED'))
          AND (dm.BRNCH, dm.LNKNO) IN (
            SELECT d.BRNCH, d.LNKNO FROM PERMIT_MST_CITY m
              JOIN PERMIT_DTL_CITY d ON d.BRNCH = m.BRNCH AND d.PERMIT_NO = m.PERMIT_NO
             WHERE m.BRNCH = :b AND m.PERMIT_DATE >= TO_DATE(:f, 'YYYY-MM-DD')
               AND m.PERMIT_DATE < TO_DATE(:t, 'YYYY-MM-DD') + 1
               ${p.customer ? 'AND m.CUSTOMER_CODE = :c' : ''})
        ORDER BY dm.DM_DATE, dm.DM_NO`,
      { b: brnch, f: p.from, t: p.to, ...(p.customer ? { c: p.customer } : {}) },
      { maxRows: REPORT_MAX_LINES + 1 },
    );
    lines += areas.length + memos.length;
    if (lines > REPORT_MAX_LINES)
      throw Errors.rule('R11', `More than ${REPORT_MAX_LINES} lines: choose a shorter range`);
    const byLnk = new Map();
    for (const dm of memos) {
      const k = Number(dm.LNKNO);
      if (!byLnk.has(k)) byLnk.set(k, []);
      byLnk.get(k).push(dm);
    }
    const byCust = new Map();
    for (const a of areas) {
      if (!byCust.has(a.CUSTOMER_CODE))
        byCust.set(a.CUSTOMER_CODE, { name: a.CUSTOMER_NAME, items: [] });
      byCust.get(a.CUSTOMER_CODE).items.push(a);
    }
    for (const [code, { name, items }] of byCust) {
      const c = { qty: dec(0), amount: dec(0), disp: dec(0) };
      const rows = [];
      let pm = null;
      const closePermit = () => {
        if (!pm) return;
        rows.push({
          permit: `Permit ${pm.no} total`,
          qty: pm.qty.toFixed(3),
          amount: pm.amount.toFixed(2),
          dispatched: pm.disp.toFixed(3),
          balance: pm.qty.minus(pm.disp).toFixed(3),
        });
      };
      for (const a of items) {
        if (!pm || pm.no !== a.PERMIT_NO) {
          closePermit();
          pm = { no: a.PERMIT_NO, qty: dec(0), amount: dec(0), disp: dec(0) };
        }
        const qty = dec(a.QTY ?? 0);
        const amount = dec(a.AMOUNT ?? 0);
        const dms = byLnk.get(Number(a.LNKNO)) ?? [];
        const disp = dms.reduce((s, x) => s.plus(dec(x.QTY ?? 0)), dec(0));
        rows.push({
          permit: a.PERMIT_NO,
          date: isoOf(a.PERMIT_DATE),
          product: a.PRODUCT_CODE ?? null,
          city: `${a.AREA_DOC ?? ''} ${a.AREA_NAME ?? ''}`.trim() || null,
          qty: qty.toFixed(3),
          rate: a.CRATE === null ? null : dec(a.CRATE).toFixed(2),
          amount: amount.toFixed(2),
          dispatched: disp.toFixed(3),
          balance: qty.minus(disp).toFixed(3),
        });
        for (const x of dms)
          rows.push({
            permit: `  DM ${x.DM_NO}`,
            date: isoOf(x.DM_DATE),
            city: `${x.AREA_CODE ?? ''} ${x.AREA_NAME ?? ''}`.trim() || null,
            bilty: x.BILTY === null ? null : String(x.BILTY),
            rate: x.RATE === null ? null : dec(x.RATE).toFixed(2),
            dispatched: dec(x.QTY ?? 0).toFixed(3),
          });
        pm.qty = pm.qty.plus(qty);
        pm.amount = pm.amount.plus(amount);
        pm.disp = pm.disp.plus(disp);
        c.qty = c.qty.plus(qty);
        c.amount = c.amount.plus(amount);
        c.disp = c.disp.plus(disp);
      }
      closePermit();
      for (const k of Object.keys(g)) g[k] = g[k].plus(c[k]);
      groups.push({
        title:
          `${code} ${name ?? ''}`.trim() + (branches.length > 1 ? ` · ${branchName(brnch)}` : ''),
        rows,
        totals: {
          permit: 'Customer total',
          qty: c.qty.toFixed(3),
          amount: c.amount.toFixed(2),
          dispatched: c.disp.toFixed(3),
          balance: c.qty.minus(c.disp).toFixed(3),
        },
      });
    }
  }
  return {
    columns: R11_COLUMNS,
    groups,
    totals: groups.length
      ? {
          permit: 'Total',
          qty: g.qty.toFixed(3),
          amount: g.amount.toFixed(2),
          dispatched: g.disp.toFixed(3),
          balance: g.qty.minus(g.disp).toFixed(3),
        }
      : null,
  };
}

// ---------------------------------------------------------------- R14 / R15 (BR-INC-05)
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const monthLabel = (ym) => `${MONTHS[Number(ym.slice(5, 7)) - 1]}-${ym.slice(0, 4)}`;
const FACT_KEYS = [
  'qty',
  'value',
  'salesTax',
  'fed',
  'collection',
  'returns',
  'target',
  'special',
  'priceDiff',
  'freight',
  'targetQty',
  'dealQty',
  'dealCollection',
];
const emptyFacts = () => Object.fromEntries(FACT_KEYS.map((k) => [k, dec(0)]));
const addFacts = (a, b) => {
  for (const k of FACT_KEYS) a[k] = a[k].plus(b[k]);
  return a;
};
const NOTE_COL = {
  TARGET: 'target',
  COLLECTION: 'special',
  PRICE_DIFF: 'priceDiff',
  FREIGHT: 'freight',
};

/**
 * Per customer and month of one branch: dispatch (invoices), collection (verified BRVs, bounced
 * included as collected), cheque returns (by return date) and incentive notes by column
 * (INCENTIVE_NOTE_GROUPS; debit notes and reversals count negative). Map 'customer|YYYY-MM' →
 * { customerCode, customerName, month, facts }.
 */
async function incentiveFacts(tx, brnch, p) {
  const range = {
    ...(p.customerFrom ? { cf: p.customerFrom } : {}),
    ...(p.customerTo ? { ct: p.customerTo } : {}),
  };
  const cust = (alias) =>
    `${p.customerFrom ? `AND ${alias}.CUSTOMER_CODE >= :cf` : ''} ${p.customerTo ? `AND ${alias}.CUSTOMER_CODE <= :ct` : ''}`;
  const binds = { b: brnch, f: p.from, t: p.to, ...range };
  const out = new Map();
  const at = (code, name, ym) => {
    const k = `${code}|${ym}`;
    if (!out.has(k))
      out.set(k, { customerCode: code, customerName: name, month: ym, facts: emptyFacts() });
    const e = out.get(k);
    if (!e.customerName && name) e.customerName = name;
    return e.facts;
  };
  const names = new Map();
  const nameOf = async (code) => {
    if (!names.has(code)) {
      const r = await tx.one(
        'SELECT CUSTOMER_NAME FROM CUSTOMER_INFO WHERE BRNCH = :b AND CUSTOMER_CODE = :c',
        { b: brnch, c: code },
      );
      names.set(code, r?.CUSTOMER_NAME ?? null);
    }
    return names.get(code);
  };

  const inv = await tx.many(
    `SELECT i.CUSTOMER_CODE, TO_CHAR(i.INVOICE_DATE, 'YYYY-MM') AS YM, SUM(i.QTY_TON) AS QTY,
            SUM(i.SALE_PROCEEDS) AS VAL, SUM(i.ST_AMT) AS ST, SUM(i.FED_AMT) AS FED
       FROM SALES_INVOICE i WHERE ${INVOICE_RANGE} ${cust('i')}
      GROUP BY i.CUSTOMER_CODE, TO_CHAR(i.INVOICE_DATE, 'YYYY-MM')`,
    binds,
    { maxRows: 50000 },
  );
  for (const r of inv) {
    const f = at(r.CUSTOMER_CODE, await nameOf(r.CUSTOMER_CODE), r.YM);
    f.qty = f.qty.plus(dec(r.QTY ?? 0));
    f.value = f.value.plus(dec(r.VAL ?? 0));
    f.salesTax = f.salesTax.plus(dec(r.ST ?? 0));
    f.fed = f.fed.plus(dec(r.FED ?? 0));
  }
  const coll = await tx.many(
    `SELECT r.CUSTOMER_CODE, TO_CHAR(r.CR_DATE, 'YYYY-MM') AS YM, SUM(r.AMOUNT) AS AMT
       FROM CASH_CHEQUE_RECEIPTS r
      WHERE r.BRNCH = :b AND r.CASH_CHEQ_CD = 'Q' AND ${BRV_STATUS_SQL} IN ('VERIFIED', 'CLEARED', 'BOUNCED')
        AND r.CR_DATE >= TO_DATE(:f, 'YYYY-MM-DD') AND r.CR_DATE < TO_DATE(:t, 'YYYY-MM-DD') + 1
        ${cust('r')}
      GROUP BY r.CUSTOMER_CODE, TO_CHAR(r.CR_DATE, 'YYYY-MM')`,
    binds,
    { maxRows: 50000 },
  );
  for (const r of coll) {
    const f = at(r.CUSTOMER_CODE, await nameOf(r.CUSTOMER_CODE), r.YM);
    f.collection = f.collection.plus(dec(r.AMT ?? 0));
  }
  const ret = await tx.many(
    `SELECT r.CUSTOMER_CODE, TO_CHAR(r.RETURN_DATE, 'YYYY-MM') AS YM, SUM(r.AMOUNT) AS AMT
       FROM CASH_CHEQUE_RECEIPTS r
      WHERE r.BRNCH = :b AND r.CASH_CHEQ_CD = 'Q' AND ${BRV_STATUS_SQL} = 'BOUNCED'
        AND r.RETURN_DATE >= TO_DATE(:f, 'YYYY-MM-DD') AND r.RETURN_DATE < TO_DATE(:t, 'YYYY-MM-DD') + 1
        ${cust('r')}
      GROUP BY r.CUSTOMER_CODE, TO_CHAR(r.RETURN_DATE, 'YYYY-MM')`,
    binds,
    { maxRows: 50000 },
  );
  for (const r of ret) {
    const f = at(r.CUSTOMER_CODE, await nameOf(r.CUSTOMER_CODE), r.YM);
    f.returns = f.returns.plus(dec(r.AMT ?? 0));
  }
  const groups = parseIncentiveGroups(
    await new SettingsReader(tx).get(brnch, 'INCENTIVE_NOTE_GROUPS'),
  );
  const types = [...groups.keys()].filter((c) => /^\d{3}$/.test(c));
  if (types.length) {
    const tb = Object.fromEntries(types.map((c, i) => [`nt${i}`, c]));
    const notes = await tx.many(
      `SELECT n.CUSTOMER_CODE, TO_CHAR(n.DB_CR_DATE, 'YYYY-MM') AS YM, n.NOTE_TYPE, n.DB_CR_CD,
              NVL(n.NET_AMOUNT, n.AMOUNT) AS AMT, n.COLLECTION_INCENTIVE_AMOUNT AS CIA,
              n.DEAL_INCENTIVE_QUANTITY AS DIQ, n.TARGET_QUANTITY AS TQ
         FROM CREDIT_NOTE n
        WHERE n.BRNCH = :b AND NVL(n.DOC_STATUS, 'POSTED') IN ('POSTED', 'REVERSED')
          AND n.DB_CR_DATE >= TO_DATE(:f, 'YYYY-MM-DD') AND n.DB_CR_DATE < TO_DATE(:t, 'YYYY-MM-DD') + 1
          AND n.NOTE_TYPE IN (${types.map((_, i) => `:nt${i}`).join(', ')})
          ${cust('n')}`,
      { ...binds, ...tb },
      { maxRows: 50000 },
    );
    for (const r of notes) {
      const g = incentiveGroupOf(
        { noteType: r.NOTE_TYPE, collectionAmount: r.CIA, incentiveQty: r.DIQ },
        groups,
      );
      if (!g) continue;
      const sign = r.DB_CR_CD === 'D' ? -1 : 1;
      const f = at(r.CUSTOMER_CODE, await nameOf(r.CUSTOMER_CODE), r.YM);
      f[NOTE_COL[g]] = f[NOTE_COL[g]].plus(dec(r.AMT ?? 0).times(sign));
      if (g === 'COLLECTION') {
        f.dealQty = f.dealQty.plus(dec(r.DIQ ?? 0).times(sign));
        f.dealCollection = f.dealCollection.plus(dec(r.CIA ?? 0).times(sign));
      }
      if (g === 'TARGET') f.targetQty = f.targetQty.plus(dec(r.TQ ?? 0).times(sign));
    }
  }
  return out;
}

const totalIncentives = (f) => f.target.plus(f.special).plus(f.priceDiff).plus(f.freight);

/** R14 row of one month (or a total). */
function r14Row(label, f) {
  const total = totalIncentives(f);
  return {
    month: label,
    qty: f.qty.toFixed(3),
    value: f.value.toFixed(2),
    avgRate: perTon(f.value, f.qty),
    salesTax: f.salesTax.toFixed(2),
    fed: f.fed.toFixed(2),
    collection: f.collection.toFixed(2),
    target: f.target.toFixed(2),
    special: f.special.toFixed(2),
    priceDiff: f.priceDiff.toFixed(2),
    freight: f.freight.toFixed(2),
    total: total.toFixed(2),
    perTon: perTon(total, f.qty),
    retention: retentionPerTon({ ...f, incentives: total }),
  };
}

/** R14 Customer / Month wise retention with the incentives (legacy "Customerwise Incntv Detail"). */
async function customerMonthRetention(tx, p, branches) {
  const groups = [];
  const grand = emptyFacts();
  for (const brnch of branches) {
    const facts = await incentiveFacts(tx, brnch, p);
    const byCust = new Map();
    for (const e of facts.values()) {
      if (!byCust.has(e.customerCode))
        byCust.set(e.customerCode, { name: e.customerName, months: [] });
      byCust.get(e.customerCode).months.push(e);
    }
    if (byCust.size > REPORT_MAX_LINES)
      throw Errors.rule('R14', `More than ${REPORT_MAX_LINES} customers: choose a customer range`);
    for (const code of [...byCust.keys()].sort()) {
      const { name, months } = byCust.get(code);
      const sub = emptyFacts();
      const rows = months
        .sort((a, b) => a.month.localeCompare(b.month))
        .map((m) => {
          addFacts(sub, m.facts);
          return r14Row(monthLabel(m.month), m.facts);
        });
      addFacts(grand, sub);
      groups.push({
        title:
          `${code} ${name ?? ''}`.trim() + (branches.length > 1 ? ` · ${branchName(brnch)}` : ''),
        rows,
        totals: r14Row('Total', sub),
      });
    }
  }
  return { columns: R14_COLUMNS, groups, totals: groups.length ? r14Row('Total', grand) : null };
}

/** R15 row of one month (or a total). */
function r15Row(label, f) {
  const total = totalIncentives(f);
  const netSale = f.value.minus(f.fed).minus(f.salesTax).minus(total);
  return {
    month: label,
    collection: f.collection.toFixed(2),
    returns: f.returns.toFixed(2),
    netCollection: f.collection.minus(f.returns).toFixed(2),
    qty: f.qty.toFixed(3),
    value: f.value.toFixed(2),
    fed: f.fed.toFixed(2),
    salesTax: f.salesTax.toFixed(2),
    targetQty: f.targetQty.toFixed(3),
    target: f.target.toFixed(2),
    dealQty: f.dealQty.toFixed(3),
    dealCollection: f.dealCollection.toFixed(2),
    special: f.special.toFixed(2),
    priceDiff: f.priceDiff.toFixed(2),
    freight: f.freight.toFixed(2),
    total: total.toFixed(2),
    netSale: netSale.toFixed(2),
    avgRate: perTon(f.value, f.qty),
    retention: perTon(netSale, f.qty),
    targetPerTon: perTon(f.target, f.targetQty),
    collectionPerTon: perTon(f.special, f.dealQty),
    totalPerTon:
      f.targetQty.isZero() && f.dealQty.isZero()
        ? null
        : dec(perTon(f.target, f.targetQty) ?? 0)
            .plus(dec(perTon(f.special, f.dealQty) ?? 0))
            .toFixed(2),
    avgPerTon: perTon(total, f.qty),
  };
}

/** R15 Collection - Dispatch + Incentives - Retention by month (legacy SD_MULTY7). */
async function collectionDispatchIncentives(tx, p, branches) {
  const groups = [];
  const grand = emptyFacts();
  for (const brnch of branches) {
    const facts = await incentiveFacts(tx, brnch, p);
    const byMonth = new Map();
    for (const e of facts.values()) {
      if (!byMonth.has(e.month)) byMonth.set(e.month, emptyFacts());
      addFacts(byMonth.get(e.month), e.facts);
    }
    const sub = emptyFacts();
    const rows = [...byMonth.keys()].sort().map((m) => {
      addFacts(sub, byMonth.get(m));
      return r15Row(monthLabel(m), byMonth.get(m));
    });
    addFacts(grand, sub);
    if (rows.length) groups.push({ title: branchName(brnch), rows, totals: r15Row('Total', sub) });
  }
  return {
    columns: R15_COLUMNS,
    groups,
    totals: groups.length > 1 ? r15Row('Total', grand) : null,
  };
}

const BUILDERS = {
  r1: (tx, p, br) => ledgerReport(tx, 'DO', p, br),
  r5: (tx, p, br) => creditNotes(tx, p, br),
  r6: (tx, p, br) => debtorsSummary(tx, p, br),
  r7: (tx, p, br) => advancesReceivables(tx, p, br),
  r4: (tx, p, br) => brvBankWise(tx, p, br),
  r8: (tx, p, br) => bankReceipts(tx, p, br),
  r2: (tx, p, br) => taxSummary(tx, 'r2', p, br),
  r3: (tx, p, br) => taxSummary(tx, 'r3', p, br),
  r9: (tx, p, br) => customerSales(tx, p, br),
  r10: (tx, p, br) => outstandingDos(tx, p, br),
  r11: (tx, p, br) => permitVsDispatch(tx, p, br),
  r13: (tx, p, br) => ledgerReport(tx, 'DC', p, br),
  r14: (tx, p, br) => customerMonthRetention(tx, p, br),
  r15: (tx, p, br) => collectionDispatchIncentives(tx, p, br),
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
