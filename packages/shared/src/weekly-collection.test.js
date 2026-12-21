import { describe, expect, it } from 'vitest';
import {
  addDaysIso,
  weekStart,
  weeklyIncentiveText,
  weeklySlab,
  zCollSlabSheet,
} from './weekly-collection.js';

const slabs = [
  { from: '5000000', to: '9999999.99', amount: '50000' },
  { from: '10000000', to: null, amount: '120000' },
];

describe('weekly collection incentive (BR-INC-09)', () => {
  it('BR-INC-09: the net collection picks the one range it falls in, a fixed amount', () => {
    expect(weeklySlab('4999999.99', slabs)).toBeNull();
    expect(weeklySlab('0', slabs)).toBeNull();
    expect(weeklySlab('5000000', slabs)).toEqual({
      from: '5000000.00',
      to: '9999999.99',
      amount: '50000.00',
    });
    expect(weeklySlab('9999999.99', slabs)?.amount).toBe('50000.00');
    expect(weeklySlab('25000000', slabs)).toMatchObject({ to: null, amount: '120000.00' });
  });

  it('BR-INC-09: slab ranges must not overlap; to above from; only the last open', () => {
    const ok = { validFrom: '2026-12-14', slabs };
    expect(zCollSlabSheet.safeParse(ok).success).toBe(true);
    const bad = (s) => zCollSlabSheet.safeParse({ validFrom: '2026-12-14', slabs: s }).success;
    expect(bad([{ from: '100', to: '50', amount: '1' }])).toBe(false);
    expect(
      bad([
        { from: '0', to: '1000', amount: '1' },
        { from: '1000', to: null, amount: '2' },
      ]),
    ).toBe(false);
    expect(
      bad([
        { from: '0', to: null, amount: '1' },
        { from: '5000', to: '6000', amount: '2' },
      ]),
    ).toBe(false);
  });

  it('BR-INC-09: weeks run Monday to Sunday', () => {
    expect(weekStart('2026-12-20')).toBe('2026-12-14'); // Sunday
    expect(weekStart('2026-12-21')).toBe('2026-12-21'); // Monday
    expect(weekStart('2026-12-23')).toBe('2026-12-21');
    expect(addDaysIso('2026-12-28', 6)).toBe('2027-01-03');
    expect(weeklyIncentiveText('2026-12-14')).toBe('COLL INC 14-12-2026 TO 20-12-2026');
    expect(weeklyIncentiveText('2026-12-01', '2026-12-31')).toBe(
      'COLL INC 01-12-2026 TO 31-12-2026',
    );
  });
});
