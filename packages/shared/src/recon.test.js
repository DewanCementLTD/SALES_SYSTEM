import { describe, expect, it } from 'vitest';
import { reconByCustomer, reconDue, reconStatus, reconcile } from './recon.js';

const L = (o) => ({ brnch: 1, ledgerType: 'DO', customerCode: 'C1', group: 'DO', ref: '10', ...o });

describe('ledger reconciliation (P5-10)', () => {
  it('BR-LED-02: equal nets give no difference; several rows of a document are summed', () => {
    const r = reconcile([L({ amount: '1000' })], [L({ amount: '1500' }), L({ amount: '-500' })]);
    expect(r).toEqual({ diffs: [], docs: 1 });
    expect(reconStatus(r.diffs)).toBe('OK');
  });

  it('BR-LED-02: missing, extra and different amounts are reported, largest first', () => {
    const r = reconcile(
      [L({ amount: '1000' }), L({ ref: '11', amount: '200' }), L({ ref: '12', amount: '50' })],
      [
        L({ amount: '900' }),
        L({ ref: '13', amount: '-75', ledgerType: 'DC' }),
        L({ ref: '12', amount: '50' }),
      ],
    );
    expect(r.docs).toBe(4);
    expect(r.diffs.map((d) => [d.ref, d.expected, d.actual, d.diff, d.note])).toEqual([
      ['11', '200.00', '0.00', '-200.00', 'Not posted'],
      ['10', '1000.00', '900.00', '-100.00', 'Amount differs'],
      ['13', '0.00', '-75.00', '-75.00', 'Ledger rows without a source amount'],
    ]);
    expect(reconStatus(r.diffs)).toBe('DIFF');
    expect(reconByCustomer(r.diffs)).toEqual([
      { brnch: 1, customerCode: 'C1', ledgerType: 'DO', diff: '-300.00' },
      { brnch: 1, customerCode: 'C1', ledgerType: 'DC', diff: '-75.00' },
    ]);
  });

  it('nightly run is due once a day after the hour', () => {
    expect(reconDue({ today: '2026-12-08', hourNow: 1, hour: 2, lastRunDate: null })).toBe(false);
    expect(reconDue({ today: '2026-12-08', hourNow: 2, hour: 2, lastRunDate: '2026-12-07' })).toBe(
      true,
    );
    expect(reconDue({ today: '2026-12-08', hourNow: 9, hour: 2, lastRunDate: '2026-12-08' })).toBe(
      false,
    );
  });
});
