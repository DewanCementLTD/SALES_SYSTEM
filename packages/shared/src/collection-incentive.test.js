import { describe, expect, it } from 'vitest';
import {
  collectionIncentive,
  collectionIncentiveText,
  zCollectionIncRun,
} from './collection-incentive.js';
import { dec } from './money.js';

// "Incentive on Collection from 23 Nov 2026 to 30 Nov 2026" (Marketing sheet, 10 Dec 2026):
// [collection, returns, before/after, booking rate, rate per ton, qty, incentive]
const SHEET = [
  ['50519050', 0, 0, 25100, 700, '2012.71', 1408898],
  ['61134087', 0, 0, 25100, 700, '2435.62', 1704935],
  ['128334634', 0, '24227500', 24900, 800, '4181.01', 3344808],
  ['50800000', '800000', 0, 24690, 700, '2025.11', 1417578],
  ['20150000', 0, 0, 24690, 300, '816.12', 244836],
  ['103770000', 0, 0, 24690, 1000, '4202.92', 4202916],
  ['55950000', 0, '950000', 23450, 700, '2345.42', 1641791],
  ['56691200', 0, '2615000', 23900, 700, '2262.60', 1583822],
  ['32944000', 0, 0, 23250, 400, '1416.95', 566778],
  ['55045004', 0, '5000004', 24900, 700, '2009.84', 1406888],
  ['20000000', 0, 0, 24800, 300, '806.45', 241935],
  ['50000000', 0, 0, 24100, 700, '2074.69', 1452282],
];

describe('collection incentive (BR-INC-04)', () => {
  it('BR-INC-04: reproduces the 23–30 Nov 2026 sheet line by line and in total', () => {
    let total = dec(0);
    let qty = dec(0);
    for (const [collection, returns, adjustment, bookingRate, ratePerTon, q, amt] of SHEET) {
      const r = collectionIncentive({ collection, returns, adjustment, bookingRate, ratePerTon });
      expect(r.qty, collection).toBe(q);
      expect(r.amount, collection).toBe(dec(amt).toFixed(2));
      total = total.plus(r.amount);
      // the sheet totals the unrounded tons (Excel): 26,589.43, the rounded lines give .44
      qty = qty.plus(dec(r.net).div(bookingRate));
    }
    expect(total.toFixed(0)).toBe('19217467');
    expect(qty.toDecimalPlaces(2).toFixed(2)).toBe('26589.43');
  });

  it('BR-INC-04: legacy note 22700054 (50,000,000 at 24,090, Rs 700 a ton)', () => {
    expect(
      collectionIncentive({ collection: '50000000', bookingRate: '24090', ratePerTon: '700' }),
    ).toEqual({ net: '50000000.00', qty: '2075.55', amount: '1452885.00' });
    expect(
      collectionIncentiveText({
        dateFrom: '2026-09-14',
        dateTo: '2026-09-19',
        qty: '2075.55',
        ratePerTon: '700',
      }),
    ).toBe('INCNTV ON COLLECTION 14 SEP TO 19 SEP QTY 2,075.55 @ 700');
  });

  it('BR-INC-04: nothing collected (or returns above it) gives no incentive', () => {
    expect(
      collectionIncentive({
        collection: '100',
        returns: '200',
        bookingRate: '24000',
        ratePerTon: '700',
      }),
    ).toEqual({ net: '0.00', qty: '0.00', amount: '0.00' });
  });

  it('a run needs a period in order and each dealer once', () => {
    const line = { customerCode: '199-294', bookingRate: '25100', ratePerTon: '700' };
    const ok = { dateFrom: '2026-11-23', dateTo: '2026-11-30', lines: [line] };
    expect(zCollectionIncRun.safeParse(ok).success).toBe(true);
    expect(zCollectionIncRun.safeParse({ ...ok, dateTo: '2026-11-22' }).success).toBe(false);
    expect(zCollectionIncRun.safeParse({ ...ok, lines: [line, line] }).success).toBe(false);
    expect(
      zCollectionIncRun.safeParse({ ...ok, lines: [{ ...line, ratePerTon: '0' }] }).success,
    ).toBe(false);
  });
});
