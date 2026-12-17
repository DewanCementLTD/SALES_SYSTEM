// Targets and monthly incentive slabs (BUSINESS_RULES BR-INC-02, TASKS P4-04, REQUIREMENTS_SPEC
// 15.12). A target (TARGET_MST) is one month (MNTH 'YYYYMM') with lines per customer
// (TARGET_CUST: QTY target, QTY2 addition, QTY3 special — names from the spec, OPEN: Hattar's data
// fills QTY3 on customer lines but QTY2 on area lines with the same ×1.3 figure) and optionally
// per city (TARGET_CUST_AREA, AREA_CD = city legacy code). Slab sheets (TARGET_PERC_MST/DTL) map
// an achievement % to a rate in Rs per ton for normal, special and addition targets. Target
// incentive (BR-INC-06, user 17 Dec 2026): the slab sheet of the target month sets the rate; see
// slabIncentive.
import { z } from 'zod';
import { dec, moneyStr, roundMoney } from './money.js';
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

export const INCENTIVE_TIERS = Object.freeze({
  NORMAL: 'Normal',
  ADDITION: 'Addition',
  SPECIAL: 'Special',
});

/**
 * BR-INC-06: target incentive of one customer line from the month's slab sheet. For each target
 * (normal → qty, addition → additionQty, special → specialQty) the achievement % against that
 * target picks the highest slab of its kind reached (achievement % ≥ slab %); its rate (Rs per
 * ton) × all tons achieved in the month is paid. The targets reached are added together.
 * @param {{ achievedTon: any, qty: any, additionQty?: any, specialQty?: any }} l
 * @param {Array<{ kind: string, pct: any, amount: any }>} slabs  amount = Rs per ton
 * @returns {{ tiers: Array<{ tier: string, qty: string, slabPct: string, rate: string, amount: string }>, amount: string }}
 */
export function slabIncentive(l, slabs) {
  const got = dec(l.achievedTon ?? 0);
  const tiers = [];
  let sum = dec(0);
  for (const [tier, qty] of [
    ['NORMAL', l.qty],
    ['ADDITION', l.additionQty],
    ['SPECIAL', l.specialQty],
  ]) {
    const q = dec(qty ?? 0);
    if (q.lte(0)) continue;
    const pct = got.times(100).dividedBy(q); // unrounded: 99.99% is not 100%
    let best = null;
    for (const s of slabs ?? []) {
      if (s.kind !== tier || s.pct === null || s.pct === undefined) continue;
      const sp = dec(s.pct);
      const rate = dec(s.amount ?? 0);
      if (rate.lte(0) || pct.lt(sp)) continue;
      if (!best || sp.gt(best.sp)) best = { sp, rate };
    }
    if (!best) continue;
    const amount = roundMoney(got.times(best.rate));
    sum = sum.plus(amount);
    tiers.push({
      tier,
      qty: q.toFixed(3),
      slabPct: best.sp.toString(),
      rate: best.rate.toFixed(2),
      amount: moneyStr(amount),
    });
  }
  return { tiers, amount: moneyStr(sum) };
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
          .regex(/^\d{1,9}(\.\d{1,2})?$/, 'Rate: Rs per ton with up to 2 decimals'),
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
