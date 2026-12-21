// Deal collection incentive (BUSINESS_RULES BR-INC-07, user 17 Dec 2026). A deal sheet is offered
// for a month and applies to all customers of the branch. Per product it has slabs of net
// collection (minimum → Rs per bag). A customer's net collection of a product picks the ONE
// highest slab reached (not added up, unlike the target incentive). The tons come from the OCs
// (user 21 Dec 2026): each BRV amount applied to an OC ÷ that OC's net booking price per ton;
//   bags = tons × 1000 ÷ bag kg, incentive = bags × rate per bag,
// rounded to the rupee from the unrounded bags (as the collection incentive, BR-INC-04).
import { z } from 'zod';
import { BAG_KG_DEFAULT, dec, moneyStr } from './money.js';
import { zIsoDate } from './validators.js';

const zMoneyPos = (label) =>
  z
    .string()
    .trim()
    .regex(/^\d{1,13}(\.\d{1,2})?$/, `${label}: a number with up to 2 decimals`)
    .refine((v) => dec(v).gt(0), `${label} must be more than 0`);

const zProduct = z.object({
  productCode: z.string().trim().min(1, 'Choose the product').max(4),
  slabs: z
    .array(
      z.object({
        minCollection: zMoneyPos('Collection'),
        ratePerBag: zMoneyPos('Rate per bag'),
      }),
    )
    .min(1, 'Add at least one slab')
    .max(20)
    .refine(
      (ss) => new Set(ss.map((s) => dec(s.minCollection).toFixed(2))).size === ss.length,
      'Each collection amount once per product',
    ),
});

/** POST /deal-incentives: a deal sheet valid from – to (user 21 Dec 2026: a deal runs for a set time). */
export const zDealSheet = z
  .object({
    validFrom: zIsoDate,
    validTo: zIsoDate,
    remarks: z.string().trim().max(400).nullable().optional(),
    products: z
      .array(zProduct)
      .min(1, 'Add at least one product')
      .max(20)
      .refine(
        (ps) => new Set(ps.map((p) => p.productCode)).size === ps.length,
        'Each product once',
      ),
  })
  .refine((d) => d.validTo >= d.validFrom, {
    path: ['validTo'],
    message: 'Valid to must be on or after valid from',
  });

/**
 * BR-INC-07: deal incentive of one customer and product, or null when no slab is reached.
 * @param {{ net: any, qty: any, slabs: Array<{ minCollection: any, ratePerBag: any }>,
 *   bagKg?: number }} p
 * @returns {null | { minCollection: string, ratePerBag: string, qty: string, bookingRate: string, bags: string,
 *   amount: string }}
 */
export function dealIncentive({ net, qty, slabs, bagKg = BAG_KG_DEFAULT }) {
  const n = dec(net ?? 0);
  const tons = dec(qty ?? 0);
  if (n.lte(0) || tons.lte(0)) return null;
  let best = null;
  for (const s of slabs ?? []) {
    const min = dec(s.minCollection);
    if (n.gte(min) && dec(s.ratePerBag).gt(0) && (!best || min.gt(best.min)))
      best = { min, perBag: dec(s.ratePerBag) };
  }
  if (!best) return null;
  const bags = tons.times(1000).div(bagKg);
  return {
    minCollection: moneyStr(best.min),
    ratePerBag: moneyStr(best.perBag),
    qty: tons.toDecimalPlaces(2).toFixed(2),
    bookingRate: moneyStr(n.div(tons)),
    bags: bags.toDecimalPlaces(2).toFixed(2),
    amount: bags.times(best.perBag).toDecimalPlaces(0).toFixed(2),
  };
}

/** Note line text: "DEAL INC OPC NOV-2026 1,234.50 BAGS @ 20" (≤ 60). */
export function dealIncentiveText({ productCode, month, bags, ratePerBag }) {
  const mon = ['JAN', 'FEB', 'MAR', 'APR', 'MAY', 'JUN', 'JUL', 'AUG', 'SEP', 'OCT', 'NOV', 'DEC'];
  const n = (v, dp) =>
    dec(v)
      .toNumber()
      .toLocaleString('en-US', { minimumFractionDigits: dp, maximumFractionDigits: dp });
  const m = `${mon[Number(month.slice(4, 6)) - 1]}-${month.slice(0, 4)}`;
  return `DEAL INC ${productCode} ${m} ${n(bags, 2)} BAGS @ ${n(ratePerBag, 2)}`.slice(0, 60);
}
