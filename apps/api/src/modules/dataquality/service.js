// Data quality report (TASKS P6-05, BR-DQ-01/02/03): read-only checks on legacy + new rows of the
// user's branches. Nothing is changed here: rows link to the screen where they are fixed, and
// legacy document dates are corrected by reviewed SQL with sign-off.
import { DQ_CHECKS, DQ_MIN_DATE, businessDate, duplicateGroups, idProblem } from '@dcl/shared';
import { branchFilter } from '../../lib/branch-scope.js';
import { Errors } from '../../lib/errors.js';
import { SettingsReader } from '../settings/service.js';

/** Document date columns checked by BR-DQ-01 (table, date column, number expression, label). */
const DATE_COLUMNS = Object.freeze([
  ['SALES_REQUEST_MASTER', 'SRF_DATE', 'TO_CHAR(t.SRF_NO)', 'SRF'],
  ['ORDER_CONFIRM', 'ORDER_DATE', 'TO_CHAR(t.ORDER_NO)', 'OC'],
  ['DELIVERY_ORDER', 'ORDER_DATE', "t.DO_TYPE || ' ' || TO_CHAR(t.DEL_ORDER_NO)", 'DO'],
  ['CASH_CHEQUE_RECEIPTS', 'CR_DATE', 'TO_CHAR(t.RECEIPT_NO)', 'BRV'],
  ['CASH_CHEQUE_RECEIPTS', 'CHEQUE_DATE', 'TO_CHAR(t.RECEIPT_NO)', 'BRV cheque'],
  ['PERMIT_MST_CITY', 'PERMIT_DATE', 'TO_CHAR(t.PERMIT_NO)', 'Permit'],
  ['CREDIT_NOTE', 'DB_CR_DATE', "t.DB_CR_CD || ' ' || TO_CHAR(t.SRL_NO)", 'Note'],
  ['TRADE_PRICE', 'EF_DATE', 't.AREA_CODE', 'Trade price'],
]);

const custLink = (r) => `/customers/${r.brnch}/${encodeURIComponent(r.code)}`;

async function customers(tx, branches) {
  const bf = branchFilter('c.BRNCH', branches);
  const rows = await tx.many(
    `SELECT c.BRNCH, c.CUSTOMER_CODE, c.CUSTOMER_NAME, c.GEO_CODE, g.GEO_CODE AS GEO_FOUND,
            g.ACTIVE AS GEO_ACTIVE, g.CITY_NAME, c.CNIC, c.NTN, c.SALES_TAX_NO, c.MOBILE_NO
       FROM CUSTOMER_INFO c
       LEFT JOIN GEO_HIERARCHY g ON g.BRNCH = c.BRNCH AND g.GEO_CODE = c.GEO_CODE
      WHERE ${bf.sql} AND NVL(c.CLOSED, 'N') <> 'Y' AND NVL(c.DOC_STATUS, 'APPROVED') <> 'CLOSED'
      ORDER BY c.BRNCH, c.CUSTOMER_CODE`,
    bf.binds,
    { maxRows: 50000 },
  );
  return rows.map((r) => ({
    brnch: Number(r.BRNCH),
    code: r.CUSTOMER_CODE,
    name: r.CUSTOMER_NAME ?? '',
    geoCode: r.GEO_CODE ?? null,
    geoFound: !!r.GEO_FOUND,
    geoActive: r.GEO_ACTIVE === 'Y',
    cityName: r.CITY_NAME ?? null,
    cnic: r.CNIC,
    ntn: r.NTN,
    strn: r.SALES_TAX_NO,
    mobile: r.MOBILE_NO,
  }));
}

/** Every check's rows. @returns {Promise<Record<string, object[]>>} */
export async function runChecks(tx, { branches, now }) {
  const out = Object.fromEntries(DQ_CHECKS.map((c) => [c.id, []]));
  const cs = await customers(tx, branches);
  const row = (c, field, value, problem) => ({
    brnch: c.brnch,
    key: c.code,
    name: c.name,
    field,
    value: value === null || value === undefined ? null : String(value),
    problem,
    link: custLink(c),
  });
  for (const c of cs) {
    if (!c.geoCode) out['cust-no-geo'].push(row(c, 'GEO_CODE', null, 'No geography'));
    else if (!c.geoFound)
      out['cust-geo-inactive'].push(row(c, 'GEO_CODE', c.geoCode, 'Unknown geography code'));
    else if (!c.geoActive)
      out['cust-geo-inactive'].push(
        row(c, 'GEO_CODE', `${c.geoCode} ${c.cityName ?? ''}`.trim(), 'City is inactive'),
      );
    for (const [id, kind, field, v] of [
      ['cust-cnic', 'cnic', 'CNIC', c.cnic],
      ['cust-ntn', 'ntn', 'NTN', c.ntn],
      ['cust-strn', 'strn', 'SALES_TAX_NO', c.strn],
      ['cust-mobile', 'mobile', 'MOBILE_NO', c.mobile],
    ]) {
      const p = idProblem(kind, v);
      if (p) out[id].push(row(c, field, v, p));
    }
  }
  for (const g of duplicateGroups(cs)) {
    const codes = g.map((c) => c.code).join(', ');
    for (const c of g)
      out['cust-dup-name'].push(row(c, 'CUSTOMER_NAME', c.name, `Same name: ${codes}`));
  }

  // BR-DQ-01: dates before 1990 or further ahead than MAX_FUTURE_DAYS
  const maxDays = Number((await new SettingsReader(tx).get(0, 'MAX_FUTURE_DAYS')) ?? 366);
  const end = new Date(`${businessDate(now)}T00:00:00Z`);
  end.setUTCDate(end.getUTCDate() + maxDays);
  const maxD = end.toISOString().slice(0, 10);
  for (const [table, col, keyExpr, label] of DATE_COLUMNS) {
    const bf = branchFilter('t.BRNCH', branches);
    const rows = await tx.many(
      `SELECT t.BRNCH, ${keyExpr} AS K, t.CUSTOMER_CODE AS C, TO_CHAR(t.${col}, 'YYYY-MM-DD') AS D
         FROM ${table} t
        WHERE ${bf.sql} AND (t.${col} < TO_DATE(:minD, 'YYYY-MM-DD')
              OR t.${col} > TO_DATE(:maxD, 'YYYY-MM-DD'))
        ORDER BY t.${col}`,
      { ...bf.binds, minD: DQ_MIN_DATE, maxD },
      { maxRows: 2000 },
    );
    for (const r of rows)
      out['doc-dates'].push({
        brnch: Number(r.BRNCH),
        key: `${label} ${r.K}`,
        name: r.C ?? '',
        field: `${table}.${col}`,
        value: r.D,
        problem: r.D < DQ_MIN_DATE ? `Before ${DQ_MIN_DATE}` : `After ${maxD}`,
        link: null,
      });
  }
  return out;
}

/** Summary: each check with its count per branch. */
export async function summary(tx, o) {
  const res = await runChecks(tx, o);
  return {
    asOf: o.now,
    branches: o.branches,
    checks: DQ_CHECKS.map((c) => ({
      ...c,
      count: res[c.id].length,
      byBranch: o.branches.map((b) => ({
        brnch: b,
        count: res[c.id].filter((r) => r.brnch === b).length,
      })),
    })),
  };
}

/** One check's rows, paged (pageSize up to 10,000 for the CSV download). */
export async function detail(tx, id, { branches, now, page = 1, pageSize = 50 }) {
  const def = DQ_CHECKS.find((c) => c.id === id);
  if (!def) throw Errors.notFound(`Data quality check ${id}`);
  const rows = (await runChecks(tx, { branches, now }))[id];
  return {
    check: def,
    items: rows.slice((page - 1) * pageSize, page * pageSize),
    page,
    pageSize,
    total: rows.length,
  };
}
