// Ledger reconciliation (BR-LED-02, TASKS P5-10): compare the net amount (debit − credit) each
// source document should have on a customer's DO / DC ledger with what CUSTOMER_LEDGER holds.
import { dec } from './money.js';

/** Document groups the reconciliation recomputes (everything else, e.g. OPENING, is unchecked). */
export const RECON_GROUPS = Object.freeze({
  BRV: 'Bank receipt (verified / bounced)',
  DO: 'Delivery order (issue, adjustment, cancel)',
  PERMIT: 'Permit (issue, adjustment, cancel)',
  INV: 'Sales invoice',
  NOTE: 'Credit / debit note and transfer',
});

/**
 * @typedef {{ brnch: number, ledgerType: 'DO'|'DC', customerCode: string, group: string, ref: string, amount: string|number, note?: string }} ReconLine
 */

const keyOf = (l) => `${l.brnch}|${l.ledgerType}|${l.customerCode}|${l.group}|${l.ref}`;

/**
 * Differences between expected and actual nets, per key (a key missing on one side counts as 0).
 * @param {ReconLine[]} expected @param {ReconLine[]} actual
 * @returns {{ diffs: (ReconLine & { expected: string, actual: string, diff: string })[], docs: number }}
 */
export function reconcile(expected, actual) {
  const map = new Map();
  const add = (l, side) => {
    const k = keyOf(l);
    const e = map.get(k) ?? { line: l, expected: dec(0), actual: dec(0), notes: new Set() };
    e[side] = e[side].plus(dec(l.amount ?? 0));
    if (l.note) e.notes.add(l.note);
    map.set(k, e);
  };
  for (const l of expected) add(l, 'expected');
  for (const l of actual) add(l, 'actual');
  const diffs = [];
  for (const e of map.values()) {
    const d = e.actual.minus(e.expected);
    if (d.isZero()) continue;
    const { amount: _a, note: _n, ...rest } = e.line;
    diffs.push({
      ...rest,
      expected: e.expected.toFixed(2),
      actual: e.actual.toFixed(2),
      diff: d.toFixed(2),
      note:
        [...e.notes].join('; ') ||
        (e.expected.isZero()
          ? 'Ledger rows without a source amount'
          : e.actual.isZero()
            ? 'Not posted'
            : 'Amount differs'),
    });
  }
  diffs.sort(
    (a, b) =>
      dec(b.diff).abs().cmp(dec(a.diff).abs()) || `${keyOf(a)}`.localeCompare(`${keyOf(b)}`),
  );
  return {
    diffs,
    docs: new Set([...map.values()].map((e) => `${e.line.group}|${e.line.ref}`)).size,
  };
}

/** Per customer and ledger: sum of the differences. */
export function reconByCustomer(diffs) {
  const m = new Map();
  for (const d of diffs) {
    const k = `${d.brnch}|${d.customerCode}|${d.ledgerType}`;
    m.set(k, dec(m.get(k) ?? 0).plus(dec(d.diff)));
  }
  return [...m.entries()].map(([k, v]) => {
    const [brnch, customerCode, ledgerType] = k.split('|');
    return { brnch: Number(brnch), customerCode, ledgerType, diff: v.toFixed(2) };
  });
}

/** Run status from its differences. */
export const reconStatus = (diffs) => (diffs.length ? 'DIFF' : 'OK');

/**
 * Is a nightly run due? After `hour` (Karachi time) when the last nightly run is from an earlier day.
 * @param {{ today: string, hourNow: number, hour: number, lastRunDate: string|null }} p
 */
export function reconDue({ today, hourNow, hour, lastRunDate }) {
  return hourNow >= hour && (!lastRunDate || lastRunDate < today);
}
