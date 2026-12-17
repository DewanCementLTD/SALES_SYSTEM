import { describe, expect, it } from 'vitest';
import { dealIncentive, dealIncentiveText, zDealSheet } from './deal-incentive.js';

const slabs = [
  { minCollection: '5000000', ratePerBag: '20' },
  { minCollection: '10000000', ratePerBag: '30' },
];

describe('deal collection incentive (BR-INC-07)', () => {
  it('BR-INC-07: below the lowest slab, or no net collection, nothing is earned', () => {
    expect(dealIncentive({ net: '4999999.99', bookingRate: '1250', slabs })).toBeNull();
    expect(dealIncentive({ net: '-10', bookingRate: '1250', slabs })).toBeNull();
    expect(dealIncentive({ net: '6000000', bookingRate: '0', slabs })).toBeNull();
  });

  it('BR-INC-07: only the one highest slab reached applies — on bags of net ÷ booking rate', () => {
    // 50 lakh ÷ 1,250 = 4,000 t = 80,000 bags × 20
    expect(dealIncentive({ net: '5000000', bookingRate: '1250', slabs })).toEqual({
      minCollection: '5000000.00',
      ratePerBag: '20.00',
      qty: '4000.00',
      bags: '80000.00',
      amount: '1600000.00',
    });
    // 1.2 crore: the 1 crore slab only (30/bag), not 20 + 30
    expect(dealIncentive({ net: '12000000', bookingRate: '1250', slabs })).toMatchObject({
      ratePerBag: '30.00',
      bags: '192000.00',
      amount: '5760000.00',
    });
  });

  it('BR-INC-07: rounded to the rupee from the unrounded bags; bag weight from the setting', () => {
    const r = dealIncentive({ net: '5000001', bookingRate: '1234.56', slabs });
    // 5,000,001 ÷ 1,234.56 = 4050.026… t → 81,000.53… bags × 20 = 1,620,010.6… → 1,620,011
    expect(r).toMatchObject({ qty: '4050.03', bags: '81000.53', amount: '1620011.00' });
    expect(dealIncentive({ net: '5000000', bookingRate: '1000', slabs, bagKg: 40 })).toMatchObject({
      bags: '125000.00',
      amount: '2500000.00',
    });
  });

  it('BR-INC-07: a deal sheet has products once, each with slabs of distinct amounts', () => {
    const p = { productCode: 'OPC', bookingRate: '1250', slabs };
    expect(zDealSheet.safeParse({ month: '202611', products: [p] }).success).toBe(true);
    expect(zDealSheet.safeParse({ month: '202611', products: [p, p] }).success).toBe(false);
    expect(
      zDealSheet.safeParse({
        month: '202611',
        products: [{ ...p, slabs: [slabs[0], { ...slabs[0], ratePerBag: '25' }] }],
      }).success,
    ).toBe(false);
    expect(
      zDealSheet.safeParse({ month: '202611', products: [{ ...p, bookingRate: '0' }] }).success,
    ).toBe(false);
  });

  it('BR-INC-07: note line text fits 60 characters', () => {
    const t = dealIncentiveText({
      productCode: 'OPC',
      month: '202611',
      bags: '81000.53',
      ratePerBag: '20',
    });
    expect(t).toBe('DEAL INC OPC NOV-2026 81,000.53 BAGS @ 20.00');
    expect(t.length).toBeLessThanOrEqual(60);
  });
});
