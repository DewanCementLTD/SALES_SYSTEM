// Data quality before cut-over (BR-DQ-01/02, TASKS P6-05): the list of checks and the pure
// helpers the API uses. Rows are only listed; fixing goes through the normal screens (customer
// edit, masters) or reviewed SQL with sign-off.
import { zCnic, zMobile, zNtn, zStrn } from './validators.js';

/** @typedef {{ id: string, group: 'Customers'|'Dates', title: string, rule: string, fix: string }} DqCheck */

/** @type {DqCheck[]} */
export const DQ_CHECKS = Object.freeze([
  {
    id: 'cust-no-geo',
    group: 'Customers',
    title: 'Open customers without geography',
    rule: 'BR-CUS-03',
    fix: 'Customer › Information: choose Zone › Territory › Area › City',
  },
  {
    id: 'cust-geo-inactive',
    group: 'Customers',
    title: 'Open customers on an inactive or unknown city',
    rule: 'BR-CUS-03',
    fix: 'Move the customer to an active city, or re-activate the city in Masters › Geography',
  },
  {
    id: 'cust-cnic',
    group: 'Customers',
    title: 'CNIC not 13 digits',
    rule: 'BR-DQ-02',
    fix: 'Customer › Information: correct or clear the CNIC',
  },
  {
    id: 'cust-ntn',
    group: 'Customers',
    title: 'NTN not 7–8 digits (+ check digit)',
    rule: 'BR-DQ-02',
    fix: 'Customer › Sales tax: correct or clear the NTN',
  },
  {
    id: 'cust-strn',
    group: 'Customers',
    title: 'STRN not 13 digits',
    rule: 'BR-DQ-02',
    fix: 'Customer › Sales tax: correct or clear the STRN',
  },
  {
    id: 'cust-mobile',
    group: 'Customers',
    title: 'Mobile not 03XXXXXXXXX',
    rule: 'BR-DQ-02',
    fix: 'Customer › Contacts: one mobile per line in 03XXXXXXXXX form',
  },
  {
    id: 'cust-dup-name',
    group: 'Customers',
    title: 'Open customers with the same name in a branch',
    rule: 'BR-DQ-03',
    fix: 'Check whether they are one dealer; close or link the duplicate (Group / link tab)',
  },
  {
    id: 'doc-dates',
    group: 'Dates',
    title: 'Impossible document dates (before 1990 or beyond MAX_FUTURE_DAYS)',
    rule: 'BR-DQ-01',
    fix: 'Legacy rows: correct by reviewed SQL with sign-off (documents are never edited in the app)',
  },
]);

export const DQ_CHECK_IDS = Object.freeze(DQ_CHECKS.map((c) => c.id));

/** Earliest believable document date. */
export const DQ_MIN_DATE = '1990-01-01';

/** Customer field checks: problem text or null. Empty values are not a problem (optional fields). */
export function idProblem(kind, value) {
  // empty or a placeholder such as '-' or '0' counts as not given
  if (value === null || value === undefined || !/[1-9A-Za-z]/.test(String(value))) return null;
  if (kind === 'cnic' && /^\d{11}$/.test(String(value).replace(/[\s-]/g, '')))
    return 'Old 11-digit NIC: needs the 13-digit CNIC';
  const schema = { cnic: zCnic, ntn: zNtn, strn: zStrn, mobile: zMobile }[kind];
  const r = schema.safeParse(String(value));
  return r.success ? null : r.error.issues[0].message;
}

/**
 * Name key for duplicate detection: upper case, without M/S / MESSRS, punctuation and extra
 * spaces ("M/S. Al-Noor  Traders" = "AL NOOR TRADERS").
 */
export function nameKey(name) {
  return String(name ?? '')
    .toUpperCase()
    .replace(/^\s*(M\s*\/\s*S\.?|MESSRS\.?|MS\.)\s*/, '')
    .replace(/[^A-Z0-9]+/g, ' ')
    .trim();
}

/** Groups of 2+ rows sharing a name key (per branch). @template {{ brnch: number, name: string }} T */
export function duplicateGroups(rows) {
  const m = new Map();
  for (const r of rows) {
    const k = nameKey(r.name);
    if (!k) continue;
    const key = `${r.brnch}|${k}`;
    if (!m.has(key)) m.set(key, []);
    m.get(key).push(r);
  }
  return [...m.values()].filter((g) => g.length > 1);
}

/** Rows as CSV (header from the keys of the first row), quotes doubled. */
export function toCsv(rows, columns) {
  const esc = (v) => {
    const s = v === null || v === undefined ? '' : String(v);
    return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  return [columns.map((c) => esc(c.header)), ...rows.map((r) => columns.map((c) => esc(r[c.key])))]
    .map((l) => l.join(','))
    .join('\r\n');
}
