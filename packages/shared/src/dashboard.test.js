import { describe, expect, it } from 'vitest';
import {
  ageBucket,
  dailyTarget,
  emptyBuckets,
  fillDays,
  monthOf,
  mtdTarget,
  pctOf,
} from './dashboard.js';

describe('dashboards (P5-09)', () => {
  it('age buckets', () => {
    expect([0, 2, 3, 7, 8, 30, 31, -1].map(ageBucket)).toEqual([
      'D0_2',
      'D0_2',
      'D3_7',
      'D3_7',
      'D8_30',
      'D8_30',
      'D30P',
      'D0_2',
    ]);
    expect(emptyBuckets()).toEqual({ D0_2: 0, D3_7: 0, D8_30: 0, D30P: 0 });
  });

  it('daily and month-to-date targets', () => {
    expect(dailyTarget('2600', 26, 31)).toBe('100.000');
    expect(dailyTarget('3100', null, 31)).toBe('100.000');
    expect(dailyTarget('0', 26, 31)).toBe('0.000');
    expect(mtdTarget('3000', 10, 30)).toBe('1000.000');
    expect(mtdTarget('3000', 40, 30)).toBe('3000.000');
  });

  it('achievement % and day series', () => {
    expect(pctOf('50', '200')).toBe(25);
    expect(pctOf('1', '3')).toBe(33.3);
    expect(pctOf('5', '0')).toBeNull();
    expect(fillDays([{ day: '2026-12-02', value: '5' }], '2026-12-01', '2026-12-03')).toEqual([
      { day: '2026-12-01', value: '0.00' },
      { day: '2026-12-02', value: '5.00' },
      { day: '2026-12-03', value: '0.00' },
    ]);
    expect(monthOf('2026-02-10')).toEqual({
      mnth: '202602',
      from: '2026-02-01',
      to: '2026-02-28',
      day: 10,
      days: 28,
    });
  });
});
