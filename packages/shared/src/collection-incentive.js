// Collection (deal) incentive (BR-INC-04, user process 10 Dec 2026): Marketing gives a dealer an
// incentive per ton on the money collected in a period (e.g. Rs 15 a bag = Rs 300 a ton for
// buying more than 20 million in a month). The money is turned into tons at the dealer's booking
// rate: incentive qty = net collection ÷ booking rate, incentive = qty × rate per ton (rounded to
// the rupee, from the unrounded qty — legacy note 22700054: 50,000,000 ÷ 24,090 = 2,075.55 t ×
// 700 = 1,452,885). Net collection = collection in the period − cheque returns − collection that
// belongs to another period ("before / after"). Each committed line becomes a credit note
// carrying the net collection (COLLECTION_INCENTIVE_AMOUNT) and the qty (DEAL_INCENTIVE_QUANTITY).
import { z } from 'zod';
import { dec, moneyStr } from './money.js';
import { zIsoDate } from './validators.js';

const zMoney = (label, { positive = false } = {}) =>
  z
    .string()
    .trim()
    .regex(/^\d{1,14}(\.\d{1,2})?$/, `${label}: a number with up to 2 decimals`)
    .refine((s) => !positive || dec(s).gt(0), `${label} must be more than 0`);

export const zCollectionIncLine = z.object({
  customerCode: z.string().trim().min(1, 'Choose the customer').max(11),
  bookingRate: zMoney('Booking rate', { positive: true }),
  ratePerTon: zMoney('Incentive per ton', { positive: true }),
  adjustment: zMoney('Collection before / after').nullable().optional(),
  remarks: z.string().trim().max(200).nullable().optional(),
});

export const zCollectionIncRun = z
  .object({
    dateFrom: zIsoDate,
    dateTo: zIsoDate,
    remarks: z.string().trim().max(400).nullable().optional(),
    lines: z.array(zCollectionIncLine).min(1, 'Add at least one dealer').max(500),
  })
  .refine((r) => r.dateTo >= r.dateFrom, {
    path: ['dateTo'],
    message: 'To must be on or after from',
  })
  .refine((r) => new Set(r.lines.map((l) => l.customerCode)).size === r.lines.length, {
    path: ['lines'],
    message: 'A dealer appears twice',
  });

/**
 * BR-INC-04: one dealer's collection incentive.
 * @param {{ collection: any, returns?: any, adjustment?: any, bookingRate: any, ratePerTon: any }} l
 * @returns {{ net: string, qty: string, amount: string }}
 */
export function collectionIncentive(l) {
  const net = dec(l.collection ?? 0)
    .minus(dec(l.returns ?? 0))
    .minus(dec(l.adjustment ?? 0));
  if (net.lte(0) || dec(l.bookingRate).lte(0))
    return { net: moneyStr(net.gt(0) ? net : 0), qty: '0.00', amount: '0.00' };
  const tons = net.div(dec(l.bookingRate));
  return {
    net: moneyStr(net),
    qty: tons.toDecimalPlaces(2).toFixed(2),
    amount: tons.times(dec(l.ratePerTon)).toDecimalPlaces(0).toFixed(2),
  };
}

/** Legacy-style note text: "INCNTV ON COLLECTION 14 SEP TO 19 SEP 2,075.55 @ 700". */
export function collectionIncentiveText({ dateFrom, dateTo, qty, ratePerTon }) {
  const mon = ['JAN', 'FEB', 'MAR', 'APR', 'MAY', 'JUN', 'JUL', 'AUG', 'SEP', 'OCT', 'NOV', 'DEC'];
  const d = (iso) => `${Number(iso.slice(8, 10))} ${mon[Number(iso.slice(5, 7)) - 1]}`;
  const n = (v, dp) =>
    dec(v)
      .toNumber()
      .toLocaleString('en-US', { minimumFractionDigits: dp, maximumFractionDigits: dp });
  return `INCNTV ON COLLECTION ${d(dateFrom)} TO ${d(dateTo)} QTY ${n(qty, 2)} @ ${n(ratePerTon, 0)}`;
}
