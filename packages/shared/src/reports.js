// Reports R1–R13 (REQUIREMENTS_SPEC 10.2, PRD 4.18, TASKS P5). One registry for the API (data),
// the worker (PDF / Excel) and the web (parameter form, grid). Every report returns the same
// document shape, so the screen grid, the PDF and the Excel file come from one source:
//
//   { code, title, legacyCode, params, paramText, branches, generatedAt, columns, groups, totals }
//   column: { key, header, kind: 'text'|'date'|'money'|'qty'|'int', width? }
//   group:  { title, opening?: row, rows: row[], totals?: row, closing?: row }
//   row:    { [column key]: string|number|null }  (money/qty as strings)
import { z } from 'zod';
import { zIsoDate } from './validators.js';

const zBranchParam = z
  .union([z.literal('all'), z.coerce.number().int().min(1).max(9)])
  .optional()
  .describe('branch, or "all" (report.merge_branches)');

const zRange = z
  .object({
    brnch: zBranchParam,
    from: zIsoDate,
    to: zIsoDate,
  })
  .refine((v) => v.from <= v.to, { path: ['to'], message: 'The range ends before it starts' });

/** R1 / R13: date range and one customer, or all customers with movements / a balance. */
export const zLedgerReportParams = z
  .object({
    brnch: zBranchParam,
    from: zIsoDate,
    to: zIsoDate,
    customer: z.string().trim().max(11).optional(),
  })
  .refine((v) => v.from <= v.to, { path: ['to'], message: 'The range ends before it starts' });

/**
 * @typedef {{ code: string, title: string, legacyCode?: string, params: z.ZodTypeAny,
 *   form: ('range'|'customer'|'asOf'|'customerRange')[], built: boolean, groupBy: string }} ReportDef
 */
/** @type {Record<string, ReportDef>} */
export const REPORTS = Object.freeze({
  r1: {
    code: 'r1',
    title: 'Customer Ledger (DO Based)',
    legacyCode: 'CLDOB',
    params: zLedgerReportParams,
    form: ['range', 'customer'],
    built: true,
    groupBy: 'Customer',
  },
  r2: {
    code: 'r2',
    title: 'Sales Tax Summary (MRP Base)',
    params: zRange,
    form: ['range'],
    built: false,
    groupBy: 'Product type → product',
  },
  r3: {
    code: 'r3',
    title: 'Product wise Invoice Summary',
    params: zRange,
    form: ['range'],
    built: false,
    groupBy: 'Product type → product',
  },
  r4: {
    code: 'r4',
    title: 'BRV Bank Wise',
    params: zRange,
    form: ['range'],
    built: false,
    groupBy: 'Receipt type → date × bank',
  },
  r5: {
    code: 'r5',
    title: 'Credit Note',
    params: zRange,
    form: ['range'],
    built: false,
    groupBy: 'Date',
  },
  r6: {
    code: 'r6',
    title: 'Accumulated Debtors Summary',
    params: zRange,
    form: ['range'],
    built: false,
    groupBy: 'GL account line',
  },
  r7: {
    code: 'r7',
    title: 'List of Advances & Receivables',
    params: zRange,
    form: ['asOf'],
    built: false,
    groupBy: 'Customer group',
  },
  r8: {
    code: 'r8',
    title: 'Bank Receipts',
    params: zRange,
    form: ['range', 'customerRange'],
    built: false,
    groupBy: 'Date',
  },
  r9: {
    code: 'r9',
    title: 'Customer Wise Sales Summary (Dispatches)',
    legacyCode: 'CWSS',
    params: zRange,
    form: ['range', 'customerRange'],
    built: false,
    groupBy: 'Customer → product',
  },
  r10: {
    code: 'r10',
    title: 'Outstanding D.O',
    params: zRange,
    form: ['asOf'],
    built: false,
    groupBy: 'Customer → DO',
  },
  r11: {
    code: 'r11',
    title: 'Permit Vs Dispatch',
    params: zRange,
    form: ['range'],
    built: false,
    groupBy: 'Customer → permit → dispatch',
  },
  r12: {
    code: 'r12',
    title: 'Sales Analysis (daily MIS)',
    params: zRange,
    form: ['range'],
    built: false,
    groupBy: 'Seven blocks',
  },
  r13: {
    code: 'r13',
    title: 'Customer Ledger (DC Based)',
    legacyCode: 'CLDCB',
    params: zLedgerReportParams,
    form: ['range', 'customer'],
    built: true,
    groupBy: 'Customer',
  },
});
export const REPORT_CODES = Object.freeze(Object.keys(REPORTS));

/** Render request (POST /reports/{code}/render). */
export const zRenderRequest = z.object({
  format: z.enum(['pdf', 'xlsx']),
  params: z.record(z.string(), z.unknown()),
});

/** Columns of the ledger reports R1 / R13 (spec R1 table). */
export const LEDGER_COLUMNS = Object.freeze([
  { key: 'srl', header: 'Srl #', kind: 'int', width: 6 },
  { key: 'date', header: 'Doc date', kind: 'date', width: 11 },
  { key: 'docNo', header: 'Doc no', kind: 'text', width: 17 },
  { key: 'narration', header: 'Narration', kind: 'text', width: 50 },
  { key: 'debit', header: 'Debit', kind: 'money', width: 15 },
  { key: 'credit', header: 'Credit', kind: 'money', width: 15 },
  { key: 'running', header: 'Amount', kind: 'money', width: 16 },
]);

/** "01-11-2026 to 30-11-2026 · customer 912-351" — the parameter line under the title. */
export function paramText(p, extra = []) {
  const d = (s) => (s ? `${s.slice(8, 10)}-${s.slice(5, 7)}-${s.slice(0, 4)}` : '');
  return [
    p.from && p.to ? `${d(p.from)} to ${d(p.to)}` : p.asOf ? `As on ${d(p.asOf)}` : null,
    p.customer ? `customer ${p.customer}` : null,
    ...extra,
  ]
    .filter(Boolean)
    .join(' · ');
}
