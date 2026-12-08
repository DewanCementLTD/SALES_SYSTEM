import { describe, expect, it } from 'vitest';
import { duplicateGroups, idProblem, nameKey, toCsv } from './dataquality.js';

describe('data quality (P6-05)', () => {
  it('BR-DQ-02: CNIC / NTN / STRN / mobile formats; empty is fine', () => {
    expect(idProblem('cnic', '42101-1234567-1')).toBeNull();
    expect(idProblem('cnic', '4210112345')).toBe('CNIC must have 13 digits');
    expect(idProblem('ntn', '2876543-1')).toBeNull();
    expect(idProblem('ntn', 'N/A')).toMatch(/NTN must be/);
    expect(idProblem('strn', '32-77-8761-123-45')).toBeNull();
    expect(idProblem('strn', '123')).toBe('STRN must have 13 digits');
    expect(idProblem('mobile', '+92 300 1234567')).toBeNull();
    expect(idProblem('mobile', '021-34567890')).toMatch(/03XXXXXXXXX/);
    expect(idProblem('cnic', '  ')).toBeNull();
    expect(idProblem('cnic', '-')).toBeNull();
    expect(idProblem('cnic', '454-89-006275')).toBe('Old 11-digit NIC: needs the 13-digit CNIC');
    expect(idProblem('mobile', null)).toBeNull();
  });

  it('BR-DQ-03: duplicate names ignore M/S, punctuation and spaces', () => {
    expect(nameKey('M/S. Al-Noor  Traders')).toBe('AL NOOR TRADERS');
    expect(nameKey('MESSRS AL NOOR TRADERS')).toBe('AL NOOR TRADERS');
    const g = duplicateGroups([
      { brnch: 1, name: 'M/S Al-Noor Traders', code: 'a' },
      { brnch: 1, name: 'AL NOOR TRADERS', code: 'b' },
      { brnch: 2, name: 'Al Noor Traders', code: 'c' },
      { brnch: 1, name: 'Other', code: 'd' },
    ]);
    expect(g.map((x) => x.map((r) => r.code))).toEqual([['a', 'b']]);
  });

  it('CSV escapes quotes, commas and new lines', () => {
    expect(
      toCsv(
        [{ a: 'x,y', b: 'say "hi"' }],
        [
          { key: 'a', header: 'A' },
          { key: 'b', header: 'B' },
        ],
      ),
    ).toBe('A,B\r\n"x,y","say ""hi"""');
  });
});
