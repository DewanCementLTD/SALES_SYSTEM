import { describe, expect, it } from 'vitest';
import {
  achievementPct,
  monthRange,
  slabsOfRow,
  targetIncentive,
  zTargetCreate,
} from './target.js';

describe('targets (BR-INC-02)', () => {
  it('BR-INC-02: achievement % = invoiced ÷ target, one decimal; none without a target', () => {
    expect(achievementPct('1700', '2000')).toBe('85.0');
    expect(achievementPct('2166.11', '2000')).toBe('108.3');
    expect(achievementPct('10', '0')).toBeNull();
  });

  it('BR-INC-02: a target month runs over the whole calendar month', () => {
    expect(monthRange('202612')).toEqual({ from: '2026-12-01', to: '2026-12-31' });
    expect(monthRange('202802')).toEqual({ from: '2028-02-01', to: '2028-02-29' });
  });

  it('BR-INC-02: each customer once, each city once per customer, YYYYMM month', () => {
    const t = {
      month: '202612',
      date: '2026-11-30',
      lines: [{ customerCode: '912-351', qty: '2000', areas: [{ areaCd: 2160, qty: '500' }] }],
    };
    expect(zTargetCreate.safeParse(t).success).toBe(true);
    expect(zTargetCreate.safeParse({ ...t, month: '202613' }).success).toBe(false);
    expect(zTargetCreate.safeParse({ ...t, lines: [t.lines[0], t.lines[0]] }).success).toBe(false);
    expect(
      zTargetCreate.safeParse({
        ...t,
        lines: [{ ...t.lines[0], areas: [t.lines[0].areas[0], t.lines[0].areas[0]] }],
      }).success,
    ).toBe(false);
  });

  it('BR-INC-02: legacy slab rows split into normal / special / addition slabs', () => {
    expect(
      slabsOfRow({
        TAR_PERC: 95,
        AMOUNT: 200,
        SEPCIAL_TAR_PERC: 95,
        SPECIAL_AMOUNT: 200,
        ADDITION_TAR_PERC: 100,
        ADDITION_AMOUNT: 200,
      }),
    ).toEqual([
      { kind: 'NORMAL', pct: '95', amount: '200' },
      { kind: 'SPECIAL', pct: '95', amount: '200' },
      { kind: 'ADDITION', pct: '100', amount: '200' },
    ]);
  });
});

describe('target incentive (BR-INC-06)', () => {
  const line = {
    qty: '2000',
    additionQty: '2400',
    specialQty: '2600',
    rate: '100',
    additionRate: '150',
    specialRate: '200',
  };

  it('BR-INC-06: below the target nothing is earned', () => {
    expect(targetIncentive({ ...line, achievedTon: '1999.999' })).toEqual({
      tiers: [],
      amount: '0.00',
    });
  });

  it('BR-INC-06: every target reached pays its rate on all tons of the month, added together', () => {
    const r = targetIncentive({ ...line, achievedTon: '2500' });
    expect(r.tiers.map((x) => [x.tier, x.amount])).toEqual([
      ['NORMAL', '250000.00'],
      ['ADDITION', '375000.00'],
    ]);
    expect(r.amount).toBe('625000.00');
    expect(targetIncentive({ ...line, achievedTon: '2000' }).amount).toBe('200000.00');
  });

  it('BR-INC-06: a target without a rate or qty pays nothing; amounts round half up to paisa', () => {
    const r = targetIncentive({
      achievedTon: '2600.005',
      qty: '2000',
      rate: '0.25',
      additionQty: null,
      additionRate: '150',
      specialQty: '2600',
      specialRate: null,
    });
    expect(r).toEqual({
      tiers: [{ tier: 'NORMAL', qty: '2000.000', rate: '0.25', amount: '650.00' }],
      amount: '650.00',
    });
  });

  it('BR-INC-06: rates are Rs per ton with up to 2 decimals', () => {
    const base = { month: '202612', date: '2026-11-30', lines: [{ customerCode: 'X', qty: '1' }] };
    expect(
      zTargetCreate.safeParse({ ...base, lines: [{ ...base.lines[0], rate: '100.50' }] }).success,
    ).toBe(true);
    expect(
      zTargetCreate.safeParse({ ...base, lines: [{ ...base.lines[0], rate: '1.005' }] }).success,
    ).toBe(false);
  });
});
