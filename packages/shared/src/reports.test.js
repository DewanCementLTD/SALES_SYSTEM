// Report registry helpers (TASKS P5).
import { describe, expect, it } from 'vitest';
import {
  REPORTS,
  paramText,
  parseNoteGroups,
  zAsOfParams,
  zCustomerRangeParams,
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
