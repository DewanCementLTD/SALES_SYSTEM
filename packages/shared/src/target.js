// Targets and monthly incentive slabs (BUSINESS_RULES BR-INC-02, TASKS P4-04, REQUIREMENTS_SPEC
// 15.12). A target (TARGET_MST) is one month (MNTH 'YYYYMM') with lines per customer
// (TARGET_CUST: QTY target, QTY2 addition, QTY3 special — names from the spec, OPEN: Hattar's data
// fills QTY3 on customer lines but QTY2 on area lines with the same ×1.3 figure) and optionally
// per city (TARGET_CUST_AREA, AREA_CD = city legacy code). Slab sheets (TARGET_PERC_MST/DTL) map
// an achievement % to an amount for normal, special and addition targets. How a slab turns into
// an incentive amount is not settled yet (OPEN: per ton or lump sum, which slabs combine), so the
// run into credit notes (type 010) is not built.
import { z } from 'zod';
import { dec } from './money.js';
import { zIsoDate } from './validators.js';

const zTons = z
  .string()
  .trim()
  .regex(/^\d{1,9}(\.\d{1,3})?$/, 'Tons: a number with up to 3 decimals');
const zOptTons = zTons.nullable().optional();

export const zTargetMonth = z
  .string()
  .regex(/^20\d{2}(0[1-9]|1[0-2])$/, 'Month as YYYYMM, e.g. 202612');

const zArea = z.object({
  areaCd: z.number().int().positive(),
  qty: zTons,
  additionQty: zOptTons,
  specialQty: zOptTons,
});
const zLine = z.object({
  customerCode: z.string().trim().min(1).max(11),
  qty: zTons,
  additionQty: zOptTons,
  specialQty: zOptTons,
  areas: z.array(zArea).max(50).optional(),
});

const lines = z
  .array(zLine)
  .min(1, 'Add at least one customer')
  .max(2000)
  .refine((ls) => new Set(ls.map((l) => l.customerCode)).size === ls.length, 'Each customer once')
  .refine(
    (ls) =>
      ls.every(
        (l) => new Set((l.areas ?? []).map((a) => a.areaCd)).size === (l.areas ?? []).length,
      ),
    'Each city once per customer',
  );

/** POST /targets */
export const zTargetCreate = z.object({
  month: zTargetMonth,
  date: zIsoDate,
  workDays: z.number().int().min(1).max(31).nullable().optional(),
  remarks: z.string().trim().max(200).nullable().optional(),
  lines,
});
/**
 * PUT /targets/{brnch}/{serno}: header and lines; customers / cities not listed keep their figures
 * (lines are never deleted: set qty 0 to drop one).
 */
export const zTargetUpdate = zTargetCreate
  .omit({ month: true })
  .extend({ rowVer: z.number().int() });

/** Achievement % = invoiced ÷ target × 100, 1 decimal; null when there is no target (BR-INC-02). */
export function achievementPct(invoicedTon, targetTon) {
  const t = dec(targetTon ?? 0);
  if (t.lte(0)) return null;
  return dec(invoicedTon ?? 0)
    .dividedBy(t)
    .times(100)
    .toDecimalPlaces(1)
    .toFixed(1);
}

/** First and last day (ISO) of a YYYYMM month. */
export function monthRange(mnth) {
  const y = Number(mnth.slice(0, 4));
  const m = Number(mnth.slice(4, 6));
  const last = new Date(Date.UTC(y, m, 0)).getUTCDate();
  const mm = String(m).padStart(2, '0');
  return { from: `${y}-${mm}-01`, to: `${y}-${mm}-${String(last).padStart(2, '0')}` };
}

export const SLAB_KINDS = Object.freeze({
  NORMAL: 'Normal target',
  SPECIAL: 'Special target',
  ADDITION: 'Addition target',
});

/** POST /targets/slabs: a slab sheet for a target month. */
export const zSlabSheet = z.object({
  month: zTargetMonth,
  date: zIsoDate,
  remarks: z.string().trim().max(200).nullable().optional(),
  slabs: z
    .array(
      z.object({
        kind: z.enum(['NORMAL', 'SPECIAL', 'ADDITION']),
        pct: z
          .string()
          .trim()
          .regex(/^\d{1,4}(\.\d{1,2})?$/, 'Achievement %'),
        amount: z
          .string()
          .trim()
          .regex(/^\d{1,9}(\.\d{1,2})?$/, 'Amount'),
      }),
    )
    .min(1, 'Add at least one slab')
    .max(30),
});

/**
 * Legacy TARGET_PERC_DTL rows hold up to three slabs each (normal TAR_PERC/AMOUNT, special
 * SEPCIAL_TAR_PERC/SPECIAL_AMOUNT, addition ADDITION_TAR_PERC/ADDITION_AMOUNT) → flat slab list.
 * TAR_PERC_1 / TAR_PERC_2 / AMOUNT_2 are returned as `other` (meaning unknown).
 */
export function slabsOfRow(r) {
  const n = (v) => (v === null || v === undefined ? null : String(v));
  const out = [];
  if (r.TAR_PERC !== null && r.TAR_PERC !== undefined)
    out.push({ kind: 'NORMAL', pct: n(r.TAR_PERC), amount: n(r.AMOUNT) });
  if (r.SEPCIAL_TAR_PERC !== null && r.SEPCIAL_TAR_PERC !== undefined)
    out.push({ kind: 'SPECIAL', pct: n(r.SEPCIAL_TAR_PERC), amount: n(r.SPECIAL_AMOUNT) });
  if (r.ADDITION_TAR_PERC !== null && r.ADDITION_TAR_PERC !== undefined)
    out.push({ kind: 'ADDITION', pct: n(r.ADDITION_TAR_PERC), amount: n(r.ADDITION_AMOUNT) });
  const has = (v) => v !== null && v !== undefined;
  if (has(r.TAR_PERC_1) || has(r.TAR_PERC_2) || has(r.AMOUNT_2))
    out.push({
      kind: 'OTHER',
      pct: n(r.TAR_PERC_1 ?? r.TAR_PERC_2),
      amount: n(r.AMOUNT_2),
    });
  return out;
}
