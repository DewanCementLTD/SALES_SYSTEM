// Report registry helpers (TASKS P5).
import { describe, expect, it } from 'vitest';
import {
  REPORTS,
  paramText,
  parseNoteGroups,
  zAsOfParams,
  zCustomerRangeParams,
  incentiveGroupOf,
  parseIncentiveGroups,
  retentionPerTon,
} from './reports.js';

describe('reports registry', () => {
  it('R6_NOTE_GROUPS: "GROUP:codes;…" → note type → line; unknown groups ignored', () => {
    const m = parseNoteGroups('INCENTIVE:008, 011;FREIGHT:002,010;TAX_CREDIT:009;BOGUS:001');
    expect([...m]).toEqual([
      ['008', 'INCENTIVE'],
      ['011', 'INCENTIVE'],
      ['002', 'FREIGHT'],
      ['010', 'FREIGHT'],
      ['009', 'TAX_CREDIT'],
    ]);
    expect(parseNoteGroups(null).size).toBe(0);
  });

  it('parameters: customer range must not end before it starts; as-on date', () => {
    expect(
      zCustomerRangeParams.safeParse({
        from: '2026-11-01',
        to: '2026-11-30',
        customerFrom: '5',
        customerTo: '1',
      }).success,
    ).toBe(false);
    expect(zAsOfParams.safeParse({ asOf: '2026-11-30' }).success).toBe(true);
    expect(REPORTS.r7.form).toEqual(['asOf']);
  });

  it('parameter line', () => {
    expect(paramText({ from: '2026-11-01', to: '2026-11-30', customerFrom: '100-00' })).toBe(
      '01-11-2026 to 30-11-2026 · customers 100-00 to last',
    );
    expect(paramText({ asOf: '2026-11-30' })).toBe('As on 30-11-2026');
  });
});

describe('incentive reports R14 / R15 (BR-INC-05)', () => {
  const karachi = parseIncentiveGroups('TARGET:008;COLLECTION:011;PRICE_DIFF:007;FREIGHT:002,010');
  const hattar = parseIncentiveGroups('TARGET:008,010;PRICE_DIFF:005;FREIGHT:002,006');

  it('BR-INC-05: note type → incentive column; a target-type note with collection figures is a collection incentive', () => {
    expect(incentiveGroupOf({ noteType: '011' }, karachi)).toBe('COLLECTION');
    expect(incentiveGroupOf({ noteType: '008' }, karachi)).toBe('TARGET');
    expect(incentiveGroupOf({ noteType: '010' }, karachi)).toBe('FREIGHT');
    expect(incentiveGroupOf({ noteType: '001' }, karachi)).toBeNull();
    expect(incentiveGroupOf({ noteType: '008' }, hattar)).toBe('TARGET');
    expect(
      incentiveGroupOf(
        { noteType: '008', collectionAmount: '50000000', incentiveQty: '2075.55' },
        hattar,
      ),
    ).toBe('COLLECTION');
    expect(parseIncentiveGroups('NOPE:001;TARGET:008').size).toBe(1);
  });

  it('BR-INC-05: retention per ton = (value − sales tax − FED − incentives) ÷ qty (legacy reports)', () => {
    // Customer/Month Wise Retention: 199-293 Sep-2026 → 15,868; 199-294 Jul-2026 → 14,846
    expect(
      retentionPerTon({
        value: '30649500',
        salesTax: '5794842',
        fed: '5004000',
        incentives: '0',
        qty: '1251',
      }),
    ).toBe('15867.83');
    expect(
      retentionPerTon({
        value: '105272575',
        salesTax: '19086062',
        fed: '17175000',
        incentives: '5268607',
        qty: '4293.75',
      }),
    ).toBe('14845.51');
    // SD_MULTY7 Sep-2026: net sale value 1,088,786,671 over 74,098.53 t → 14,694
    expect(
      retentionPerTon({
        value: '1782606471',
        salesTax: '339603607',
        fed: '296394120',
        incentives: '57822073',
        qty: '74098.53',
      }),
    ).toBe('14693.77');
    expect(retentionPerTon({ value: '100', qty: '0' })).toBe('0.00');
  });
});
