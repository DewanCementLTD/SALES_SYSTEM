// Reports R1–R13 (REQUIREMENTS_SPEC 10.2, PRD 4.18, TASKS P5). One registry for the API (data),
// the worker (PDF / Excel) and the web (parameter form, grid). Every report returns the same
// document shape, so the screen grid, the PDF and the Excel file come from one source:
//
//   { code, title, legacyCode, params, paramText, branches, generatedAt, columns, groups, totals }
//   column: { key, header, kind: 'text'|'date'|'money'|'qty'|'int', width? }
//   group:  { title, opening?: row, rows: row[], totals?: row, closing?: row }
//   row:    { [column key]: string|number|null }  (money/qty as strings)
import { z } from 'zod';
import { dec } from './money.js';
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

/** R7: balances as on one date. */
export const zAsOfParams = z.object({ brnch: zBranchParam, asOf: zIsoDate });

/** R10: open DOs as on one date, one customer or all. */
export const zOutstandingDoParams = zAsOfParams.extend({
  customer: z.string().trim().max(11).optional(),
});

/** R11: permits dated in the range, one customer or all. */
export const zPermitDispatchParams = z
  .object({
    brnch: zBranchParam,
    from: zIsoDate,
    to: zIsoDate,
    customer: z.string().trim().max(11).optional(),
  })
  .refine((v) => v.from <= v.to, { path: ['to'], message: 'The range ends before it starts' });

/** R8 / R9: date range and an optional customer code range (codes compare as text, like legacy). */
export const zCustomerRangeParams = z
  .object({
    brnch: zBranchParam,
    from: zIsoDate,
    to: zIsoDate,
    customerFrom: z.string().trim().max(11).optional(),
    customerTo: z.string().trim().max(11).optional(),
  })
  .refine((v) => v.from <= v.to, { path: ['to'], message: 'The range ends before it starts' })
  .refine((v) => !v.customerFrom || !v.customerTo || v.customerFrom <= v.customerTo, {
    path: ['customerTo'],
    message: 'The customer range ends before it starts',
  });

/**
 * @typedef {{ code: string, title: string, legacyCode?: string, params: z.ZodTypeAny,
 *   form: ('range'|'customer'|'asOf'|'customerRange')[], built: boolean, groupBy: string,
 *   permission?: string }} ReportDef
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
    built: true,
    groupBy: 'Product type → product',
  },
  r3: {
    code: 'r3',
    title: 'Product wise Invoice Summary',
    params: zRange,
    form: ['range'],
    built: true,
    groupBy: 'Product type → product',
  },
  r4: {
    code: 'r4',
    title: 'BRV Bank Wise',
    params: zRange,
    form: ['range'],
    built: true,
    groupBy: 'Receipt type → date × bank',
  },
  r5: {
    code: 'r5',
    title: 'Credit Note',
    params: zRange,
    form: ['range'],
    built: true,
    groupBy: 'Date',
  },
  r6: {
    code: 'r6',
    title: 'Accumulated Debtors Summary',
    params: zRange,
    form: ['range'],
    built: true,
    groupBy: 'GL account line',
  },
  r7: {
    code: 'r7',
    title: 'List of Advances & Receivables',
    params: zAsOfParams,
    form: ['asOf'],
    built: true,
    groupBy: 'Customer group',
  },
  r8: {
    code: 'r8',
    title: 'Bank Receipts',
    params: zCustomerRangeParams,
    form: ['range', 'customerRange'],
    built: true,
    groupBy: 'Date',
  },
  r9: {
    code: 'r9',
    title: 'Customer Wise Sales Summary (Dispatches)',
    legacyCode: 'CWSS',
    params: zCustomerRangeParams,
    form: ['range', 'customerRange'],
    built: true,
    groupBy: 'Customer → product',
  },
  r10: {
    code: 'r10',
    title: 'Outstanding D.O',
    params: zOutstandingDoParams,
    form: ['asOf', 'customer'],
    built: true,
    groupBy: 'Customer → DO',
  },
  r11: {
    code: 'r11',
    title: 'Permit Vs Dispatch',
    params: zPermitDispatchParams,
    form: ['range', 'customer'],
    built: true,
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
  r14: {
    code: 'r14',
    title: 'Customer / Month Wise Retention (incentives)',
    params: zCustomerRangeParams,
    form: ['range', 'customerRange'],
    built: true,
    groupBy: 'Customer → month',
    // R12 family (retention, incentives): no own permission until the roles are seeded again
    permission: 'report.r12',
  },
  r15: {
    code: 'r15',
    title: 'Collection - Dispatch + Incentives - Retention',
    legacyCode: 'SD_MULTY7',
    params: zRange,
    form: ['range'],
    built: true,
    groupBy: 'Month',
    permission: 'report.r12',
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

/** Permission needed to run a report (`report.<code>` unless the report names another). */
export const reportPermission = (code) => REPORTS[code]?.permission ?? `report.${code}`;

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

const col = (key, header, kind, width) => ({ key, header, kind, width });

/** R2 / R3 (spec): one row per product, grouped by product type; per-ton FED and sales tax. */
export const TAX_SUMMARY_COLUMNS = Object.freeze({
  r2: Object.freeze([
    col('product', 'Product', 'text', 30),
    col('qty', 'Qty (tons)', 'qty', 13),
    col('valueExFed', 'Value Ex-F.E.D', 'money', 16),
    col('fed', 'F.E.D', 'money', 15),
    col('valueIncFed', 'Value Inc F.E.D', 'money', 16),
    col('salesTax', 'Sales tax', 'money', 15),
    col('total', 'Total', 'money', 16),
    col('rate', 'M.R.P / ton', 'money', 11),
    col('fedPerTon', 'F.E.D / ton', 'money', 10),
    col('stPerTon', 'S.T / ton', 'money', 10),
  ]),
  r3: Object.freeze([
    col('product', 'Product', 'text', 30),
    col('qty', 'Qty (tons)', 'qty', 13),
    col('valueExFed', 'Value Ex-F.E.D', 'money', 16),
    col('fed', 'F.E.D', 'money', 15),
    col('valueIncFed', 'Value Inc F.E.D', 'money', 16),
    col('salesTax', 'Sales tax', 'money', 15),
    col('total', 'Sale proceeds', 'money', 16),
    col('rate', 'Rate / ton', 'money', 11),
    col('fedPerTon', 'F.E.D / ton', 'money', 10),
    col('stPerTon', 'S.T / ton', 'money', 10),
  ]),
});

/** R9 (spec): customer → product, tons, sale proceeds, average price per ton. */
export const CUSTOMER_SALES_COLUMNS = Object.freeze([
  col('product', 'Product', 'text', 40),
  col('qty', 'Quantity M.Ton', 'qty', 14),
  col('amount', 'Amount', 'money', 17),
  col('avg', 'Avg. price / ton', 'money', 13),
]);

/** R8 Bank Receipts (spec): one line per BRV, grouped by date. */
export const BANK_RECEIPT_COLUMNS = Object.freeze([
  col('receiptNo', 'Receipt no', 'text', 12),
  col('customer', 'Customer', 'text', 30),
  col('bank', 'Bank', 'text', 22),
  col('accountNo', 'Account no', 'text', 16),
  col('chequeNo', 'Cheque no', 'text', 30),
  col('instrument', 'Instrument', 'text', 24),
  col('amount', 'Amount', 'money', 15),
]);

/** R5 Credit Note (spec): posted credit notes by date, day totals. */
export const CREDIT_NOTE_COLUMNS = Object.freeze([
  col('adviceNo', 'Advice no', 'text', 11),
  col('customer', 'Customer', 'text', 30),
  col('type', 'Type', 'text', 18),
  col('particular', 'Particular', 'text', 50),
  col('amount', 'Amount', 'money', 15),
]);

/**
 * R6 Accumulated Debtors Summary lines (spec R6) with their GL accounts. GL_MAP.ACC_CODE is 8
 * characters and cannot hold these 10-digit codes, so they live here until Finance confirms.
 */
export const R6_LINES = Object.freeze([
  { code: 'SALE_LOCAL', label: 'Sale – cement local', account: '6101010000' },
  { code: 'SALE_EXPORT', label: 'Sale – cement export', account: '6102010000' },
  { code: 'SALE_CLINKER', label: 'Sale – clinker', account: '6101010001' },
  { code: 'DEBIT_ADJ', label: 'Debit adjustment', account: '2301011801' },
  { code: 'CHEQUE_RETURN', label: 'Cheque return', account: '2901120000' },
  { code: 'WHT', label: 'Withholding tax on invoices', account: '2407060014' },
  { code: 'CASH', label: 'Cash collection', account: '2901110000' },
  { code: 'CHEQUE', label: 'Cheque collection', account: '2901120000' },
  { code: 'INCENTIVE', label: 'Incentive', account: '6401010000' },
  { code: 'FREIGHT', label: 'Freight subsidies', account: '6501010001' },
  { code: 'TAX_CREDIT', label: 'Tax credit allowed', account: '2407060004' },
  { code: 'ST_WITHHELD', label: 'Credit adjustment (sales tax withheld)', account: '2301011801' },
  { code: 'CREDIT_ADJ', label: 'Credit adjustment', account: '2301011801' },
  // only shown when not zero
  { code: 'TRANSFER', label: 'Balance transfers between customers', account: '', optional: true },
  { code: 'OPENING', label: 'Opening entries (migration)', account: '', optional: true },
  { code: 'OTHER', label: 'Other entries', account: '', optional: true },
]);
/** Note groups an R6_NOTE_GROUPS setting may name ("INCENTIVE:008,011;FREIGHT:002,010;…"). */
export const R6_NOTE_GROUP_CODES = Object.freeze([
  'INCENTIVE',
  'FREIGHT',
  'TAX_CREDIT',
  'ST_WITHHELD',
]);

/** "INCENTIVE:008,011;FREIGHT:002" → Map(note type → line code). Unknown groups are ignored. */
export function parseNoteGroups(value) {
  const out = new Map();
  for (const part of String(value ?? '').split(';')) {
    const [group, codes = ''] = part.split(':').map((x) => x.trim());
    if (!R6_NOTE_GROUP_CODES.includes(group)) continue;
    for (const c of codes
      .split(',')
      .map((x) => x.trim())
      .filter(Boolean))
      out.set(c, group);
  }
  return out;
}

export const R6_COLUMNS = Object.freeze([
  col('line', 'Particulars', 'text', 40),
  col('account', 'GL account', 'text', 12),
  col('amount', 'Amount', 'money', 17),
]);

/** R7 List of Advances & Receivables (spec). */
export const R7_COLUMNS = Object.freeze([
  col('customer', 'Customer', 'text', 40),
  col('receivable', 'Receivable', 'money', 16),
  col('advance', 'Advance', 'money', 16),
  col('sd', 'S.D', 'money', 14),
  col('net', 'Net', 'money', 16),
]);

/** R10 Outstanding D.O (spec): open quantity and value per DO, grouped by customer. */
export const R10_COLUMNS = Object.freeze([
  col('doNo', 'D.O #', 'text', 18),
  col('date', 'D.O date', 'date', 11),
  col('product', 'Product', 'text', 10),
  col('qtyTon', 'D.O qty', 'qty', 12),
  col('dispatchedTon', 'Dispatched', 'qty', 12),
  col('openTon', 'Open qty', 'qty', 12),
  col('rate', 'Rate / ton', 'money', 12),
  col('value', 'Value', 'money', 16),
]);

/**
 * R11 Permit Vs Dispatch (spec): booking line per permit area, its dispatches (delivery memos)
 * under it, totals per permit and customer.
 */
export const R11_COLUMNS = Object.freeze([
  col('permit', 'Permit # / DM #', 'text', 18),
  col('date', 'Date', 'date', 11),
  col('product', 'Product', 'text', 8),
  col('city', 'City', 'text', 24),
  col('bilty', 'Bilty #', 'text', 12),
  col('qty', 'Booked (t)', 'qty', 12),
  col('rate', 'Rate', 'money', 11),
  col('amount', 'Amount', 'money', 15),
  col('dispatched', 'Dispatched (t)', 'qty', 13),
  col('balance', 'Balance (t)', 'qty', 12),
]);

/** "01-11-2026 to 30-11-2026 · customer 912-351" — the parameter line under the title. */
export function paramText(p, extra = []) {
  const d = (s) => (s ? `${s.slice(8, 10)}-${s.slice(5, 7)}-${s.slice(0, 4)}` : '');
  return [
    p.from && p.to ? `${d(p.from)} to ${d(p.to)}` : p.asOf ? `As on ${d(p.asOf)}` : null,
    p.customer ? `customer ${p.customer}` : null,
    p.customerFrom || p.customerTo
      ? `customers ${p.customerFrom || 'first'} to ${p.customerTo || 'last'}`
      : null,
    ...extra,
  ]
    .filter(Boolean)
    .join(' · ');
}

// ---------------------------------------------------------------- incentive reports (BR-INC-05)
/** Credit note groups of the incentive reports (setting INCENTIVE_NOTE_GROUPS). */
export const INCENTIVE_GROUP_CODES = Object.freeze([
  'TARGET',
  'COLLECTION',
  'PRICE_DIFF',
  'FREIGHT',
]);

/** "TARGET:008;COLLECTION:011;FREIGHT:002,010" → Map(note type → group). Unknown groups ignored. */
export function parseIncentiveGroups(value) {
  const out = new Map();
  for (const part of String(value ?? '').split(';')) {
    const [group, codes = ''] = part.split(':').map((x) => x.trim());
    if (!INCENTIVE_GROUP_CODES.includes(group)) continue;
    for (const c of codes
      .split(',')
      .map((x) => x.trim())
      .filter(Boolean))
      out.set(c, group);
  }
  return out;
}

/**
 * BR-INC-05: which incentive column a credit / debit note counts in, or null. A note of a target
 * type that carries a collection amount or a deal qty is a collection (deal) incentive (Hattar
 * writes both on 008).
 * @param {{ noteType: string, collectionAmount?: any, incentiveQty?: any }} n
 * @param {Map<string, string>} groups
 */
export function incentiveGroupOf(n, groups) {
  const g = groups.get(n.noteType) ?? null;
  if (g === 'TARGET' && (dec(n.collectionAmount ?? 0).gt(0) || dec(n.incentiveQty ?? 0).gt(0)))
    return 'COLLECTION';
  return g;
}

/** Retention per ton = (value − sales tax − FED − incentives) ÷ qty (0 without qty). */
export function retentionPerTon({ value, salesTax, fed, incentives, qty }) {
  const q = dec(qty ?? 0);
  if (q.lte(0)) return '0.00';
  return dec(value ?? 0)
    .minus(dec(salesTax ?? 0))
    .minus(dec(fed ?? 0))
    .minus(dec(incentives ?? 0))
    .div(q)
    .toDecimalPlaces(2)
    .toFixed(2);
}

/** R14 (legacy "Customer/Month Wise Retention"): per customer, one row per month. */
export const R14_COLUMNS = Object.freeze([
  col('month', 'Month', 'text', 10),
  col('qty', 'Qty (t)', 'qty', 12),
  col('value', 'Value', 'money', 16),
  col('avgRate', 'Avg rate', 'money', 10),
  col('salesTax', 'Sales tax', 'money', 14),
  col('fed', 'FED', 'money', 14),
  col('collection', 'Collection', 'money', 16),
  col('target', 'Target incentive', 'money', 14),
  col('special', 'Sp. (collection) incentive', 'money', 14),
  col('priceDiff', 'Price diff', 'money', 12),
  col('freight', 'Freight subsidy', 'money', 12),
  col('total', 'Total incentives', 'money', 14),
  col('perTon', 'Incentive / ton', 'money', 10),
  col('retention', 'Retention / ton', 'money', 10),
]);

/** R15 (legacy SD_MULTY7 "Collection-Despatch+Incentives-Retention Detail"): one row per month. */
export const R15_COLUMNS = Object.freeze([
  col('month', 'Month', 'text', 10),
  col('collection', 'Collection BRV', 'money', 16),
  col('returns', 'Return', 'money', 14),
  col('netCollection', 'Net collection', 'money', 16),
  col('qty', 'Dispatch qty', 'qty', 12),
  col('value', 'Dispatch value', 'money', 16),
  col('fed', 'FED', 'money', 14),
  col('salesTax', 'Sales tax', 'money', 14),
  col('targetQty', 'Target incentive qty', 'qty', 12),
  col('target', 'Target incentive value', 'money', 14),
  col('dealQty', 'Deal collection incentive qty', 'qty', 12),
  col('dealCollection', 'Deal collection', 'money', 16),
  col('special', 'Deal collection incentive', 'money', 14),
  col('priceDiff', 'Price diff incentive', 'money', 12),
  col('freight', 'Freight subsidy', 'money', 12),
  col('total', 'Total incentives', 'money', 14),
  col('netSale', 'Net sale value', 'money', 16),
  col('avgRate', 'Avg rate', 'money', 10),
  col('retention', 'Retention / ton', 'money', 10),
  col('targetPerTon', 'Target incentive / ton', 'money', 10),
  col('collectionPerTon', 'Collection incentive / ton', 'money', 10),
  col('totalPerTon', 'Total incentive / ton', 'money', 10),
  col('avgPerTon', 'Avg incentive / ton', 'money', 10),
]);
