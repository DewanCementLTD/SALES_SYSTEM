// Reports R1–R13 (TASKS P5-01/02, API_SPEC §16). buildReport() returns the common report document
// (packages/shared/src/reports.js) for the screen grid, the PDF and the Excel file. The API calls
// it for GET /reports/{code}; the worker calls it again for a render job, with the branches the
// user was allowed when the job was queued.
import { BRANCHES, LEDGER_COLUMNS, REPORTS, dec, paramText, runningStatement } from '@dcl/shared';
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

const BUILDERS = {
  r1: (tx, p, br) => ledgerReport(tx, 'DO', p, br),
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
