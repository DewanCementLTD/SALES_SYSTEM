// Dashboards (PRD 4.17, TASKS P5-09): pure helpers shared by the API and the web.
import { dec, qtyStr } from './money.js';

/** Age buckets for pending documents (days since the document date). */
export const AGE_BUCKETS = Object.freeze([
  { key: 'D0_2', label: '0–2 days', max: 2 },
  { key: 'D3_7', label: '3–7 days', max: 7 },
  { key: 'D8_30', label: '8–30 days', max: 30 },
  { key: 'D30P', label: 'Over 30 days', max: Infinity },
]);

/** @param {number} days @returns {string} bucket key */
export function ageBucket(days) {
  const d = Math.max(0, Number(days) || 0);
  return AGE_BUCKETS.find((b) => d <= b.max).key;
}

/** Empty bucket counts, in order. */
export const emptyBuckets = () => Object.fromEntries(AGE_BUCKETS.map((b) => [b.key, 0]));

/** Dashboard auto-refresh (PRD 4.17: 30 s; SSE events refresh sooner). */
export const DASHBOARD_REFRESH_MS = 30_000;

/**
 * Daily dispatch target: the month target spread over the target's working days, or over the
 * calendar days of the month when no working days are set.
 * @param {string|number} monthTarget tons @param {number|null} workDays @param {number} monthDays
 */
export function dailyTarget(monthTarget, workDays, monthDays) {
  const days = Number(workDays) > 0 ? Number(workDays) : monthDays;
  if (!days || dec(monthTarget).isZero()) return qtyStr(0);
  return qtyStr(dec(monthTarget).div(days));
}

/**
 * Pro-rata month-to-date target: month target × days elapsed / days in month.
 * @param {string|number} monthTarget @param {number} dayOfMonth @param {number} monthDays
 */
export function mtdTarget(monthTarget, dayOfMonth, monthDays) {
  if (!monthDays) return qtyStr(0);
  return qtyStr(dec(monthTarget).times(Math.min(dayOfMonth, monthDays)).div(monthDays));
}

/** Achievement % (1 decimal) or null without a target. */
export function pctOf(actual, target) {
  if (dec(target).isZero()) return null;
  return dec(actual).div(dec(target)).times(100).toDecimalPlaces(1).toNumber();
}

/**
 * One value per day from `from` to `to` (YYYY-MM-DD), 0 where the rows have none.
 * @param {{ day: string, value: string }[]} rows @param {string} from @param {string} to
 * @param {(v: unknown) => string} [fmt]
 */
export function fillDays(rows, from, to, fmt = (v) => dec(v).toFixed(2)) {
  const map = new Map(rows.map((r) => [r.day, r.value]));
  const out = [];
  const d = new Date(`${from}T00:00:00Z`);
  const end = new Date(`${to}T00:00:00Z`);
  while (d <= end) {
    const k = d.toISOString().slice(0, 10);
    out.push({ day: k, value: fmt(map.get(k) ?? 0) });
    d.setUTCDate(d.getUTCDate() + 1);
  }
  return out;
}

/** First day, last day and day count of the month of a YYYY-MM-DD date. */
export function monthOf(isoDate) {
  const [y, m, d] = isoDate.split('-').map(Number);
  const days = new Date(Date.UTC(y, m, 0)).getUTCDate();
  const mm = String(m).padStart(2, '0');
  return {
    mnth: `${y}${mm}`,
    from: `${y}-${mm}-01`,
    to: `${y}-${mm}-${String(days).padStart(2, '0')}`,
    day: d,
    days,
  };
}
