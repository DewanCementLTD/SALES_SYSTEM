import { describe, expect, it } from 'vitest';
import { achievementPct, monthRange, slabsOfRow, slabIncentive, zTargetCreate } from './target.js';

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

describe('target incentive from the slab sheet (BR-INC-06)', () => {
  const line = { qty: '2000', additionQty: '2400', specialQty: '2600' };
  const slabs = [
    { kind: 'NORMAL', pct: '100', amount: '100' },
    { kind: 'NORMAL', pct: '120', amount: '120' },
    { kind: 'ADDITION', pct: '100', amount: '50' },
    { kind: 'SPECIAL', pct: '100', amount: '75' },
    { kind: 'OTHER', pct: '1', amount: '999' },
  ];

  it('BR-INC-06: below the lowest slab nothing is earned (99.99% is not 100%)', () => {
    expect(slabIncentive({ ...line, achievedTon: '1999.999' }, slabs)).toEqual({
      tiers: [],
      amount: '0.00',
    });
  });

  it('BR-INC-06: the highest slab reached per target pays its rate on all tons; targets added', () => {
    // 2500 t: normal 125% → 120/t, addition 104.2% → 50/t, special 96.2% → nothing
    const r = slabIncentive({ ...line, achievedTon: '2500' }, slabs);
    expect(r.tiers.map((x) => [x.tier, x.slabPct, x.rate, x.amount])).toEqual([
      ['NORMAL', '120', '120.00', '300000.00'],
      ['ADDITION', '100', '50.00', '125000.00'],
    ]);
    expect(r.amount).toBe('425000.00');
    expect(slabIncentive({ ...line, achievedTon: '2000' }, slabs).amount).toBe('200000.00');
  });

  it('BR-INC-06: no slab sheet, no target qty or a zero rate pays nothing; paisa rounding', () => {
    expect(slabIncentive({ ...line, achievedTon: '5000' }, []).amount).toBe('0.00');
    expect(
      slabIncentive({ qty: '0', achievedTon: '10' }, [{ kind: 'NORMAL', pct: '0', amount: '5' }])
        .amount,
    ).toBe('0.00');
    expect(
      slabIncentive({ qty: '100', achievedTon: '100.005' }, [
        { kind: 'NORMAL', pct: '100', amount: '0.25' },
        { kind: 'NORMAL', pct: '101', amount: '0' },
      ]).amount,
    ).toBe('25.00');
  });
});
