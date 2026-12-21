// Weekly collection incentive (BUSINESS_RULES BR-INC-09, user 21 Dec 2026; replaces the manual
// collection incentive runs). A slab sheet, valid from a date until a later sheet, gives collection
// ranges (from – to, Rs; the last may be open) → a fixed incentive amount. Accounts picks the date
// range (default the last Monday – Sunday week; user 21 Dec 2026).
// A customer's net collection of a week falls in at most one range; Accounts picks the customers
// to pay and each gets one credit note.
import { z } from 'zod';
import { dec, moneyStr } from './money.js';
import { zIsoDate } from './validators.js';

const zAmt = (label, { zero = false } = {}) =>
  z
    .string()
    .trim()
    .regex(/^\d{1,13}(\.\d{1,2})?$/, `${label}: a number with up to 2 decimals`)
    .refine((v) => (zero ? dec(v).gte(0) : dec(v).gt(0)), `${label} must be more than 0`);

/** POST /collection-slabs: a slab sheet (ranges must not overlap; only the last may be open). */
export const zCollSlabSheet = z.object({
  validFrom: zIsoDate,
  remarks: z.string().trim().max(400).nullable().optional(),
  slabs: z
    .array(
      z
        .object({
          from: zAmt('From', { zero: true }),
          to: zAmt('To').nullable().optional(),
          amount: zAmt('Incentive'),
        })
        .refine((s) => !s.to || dec(s.to).gt(dec(s.from)), {
          message: 'To must be more than From',
          path: ['to'],
        }),
    )
    .min(1, 'Add at least one slab')
    .max(30)
    .superRefine((ss, ctx) => {
      const sorted = [...ss].sort((a, b) => dec(a.from).cmp(dec(b.from)));
      sorted.forEach((s, i) => {
        const next = sorted[i + 1];
        if (next && (!s.to || dec(next.from).lte(dec(s.to))))
          ctx.addIssue({
            code: 'custom',
            message: `Slabs overlap: ${s.from} – ${s.to ?? 'and above'} and from ${next.from}`,
          });
      });
    }),
});

/**
 * BR-INC-09: the slab a net collection falls in (from ≤ net ≤ to; open to = and above), or null.
 * @param {any} net
 * @param {Array<{ from: any, to?: any, amount: any }>} slabs
 */
export function weeklySlab(net, slabs) {
  const n = dec(net ?? 0);
  if (n.lte(0)) return null;
  const s = (slabs ?? []).find(
    (x) => n.gte(dec(x.from)) && (x.to === null || x.to === undefined || n.lte(dec(x.to))),
  );
  return s
    ? { from: moneyStr(s.from), to: s.to ? moneyStr(s.to) : null, amount: moneyStr(s.amount) }
    : null;
}

/** Monday (YYYY-MM-DD) of the week of a business date. */
export function weekStart(iso) {
  const d = new Date(`${iso}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() - ((d.getUTCDay() + 6) % 7));
  return d.toISOString().slice(0, 10);
}

/** Add days to a YYYY-MM-DD date. */
export function addDaysIso(iso, n) {
  const d = new Date(`${iso}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

/** Note line text: "COLL INC 14-12-2026 TO 20-12-2026" (≤ 60); to = from + 6 when left out. */
export function weeklyIncentiveText(from, to = addDaysIso(from, 6)) {
  const f = (iso) => iso.split('-').reverse().join('-');
  return `COLL INC ${f(from)} TO ${f(to)}`;
}
