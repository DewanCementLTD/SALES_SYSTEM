// Legacy users → new users (PERMISSIONS §5, TASKS P6-04). `buildReview` reads SEC_USERNAME,
// SEC_USERCMPN, SEC_USERPERM and SEC_LHISTORY (read-only) and returns one review row per person
// with suggested roles. `applyReview` creates the signed-off rows: it runs only from the CLI with
// --apply and a reviewed sheet. Legacy passwords are not copied: the administrator resets the
// password when handing the account over (MUST_CHANGE_PWD = Y).
import {
  ALL_PERMISSIONS,
  ROLES,
  legacyRowKeys,
  personKey,
  proposeLogins,
  suggestRoles,
  zMobile,
} from '@dcl/shared';
import { Errors } from '../../lib/errors.js';
import { recordAudit } from '../audit/service.js';
import * as repo from './repo.js';
import { createUser } from './service.js';

const SENSITIVE = new Set(ALL_PERMISSIONS.filter((p) => p.sensitive).map((p) => p.key));
const isSensitive = (k) => SENSITIVE.has(k);

/** Columns of the review sheet, in order. Columns marked `edit` are read back by --apply. */
export const REVIEW_COLUMNS = [
  { key: 'login', header: 'LOGIN', edit: true },
  { key: 'fullName', header: 'FULL_NAME', edit: true },
  { key: 'designation', header: 'DESIGNATION', edit: true },
  { key: 'mobile', header: 'MOBILE', edit: true },
  { key: 'status', header: 'STATUS', edit: true },
  { key: 'homeBrnch', header: 'HOME_BRNCH', edit: true },
  { key: 'roles1', header: 'ROLES_KARACHI', edit: true },
  { key: 'roles2', header: 'ROLES_HATTAR', edit: true },
  { key: 'approved', header: 'APPROVED_BY', edit: true },
  { key: 'legacy', header: 'LEGACY_IDS' },
  { key: 'legacyStatus', header: 'LEGACY_STATUS' },
  { key: 'legacyLevel', header: 'LEGACY_LEVEL' },
  { key: 'expires', header: 'LEGACY_EXPIRES' },
  { key: 'lastLogin', header: 'LEGACY_LAST_LOGIN' },
  { key: 'screens', header: 'LEGACY_SCREENS' },
  { key: 'notCovered', header: 'RIGHTS_NOT_COVERED' },
  { key: 'addedSensitive', header: 'SENSITIVE_RIGHTS_ADDED' },
  { key: 'noEquivalent', header: 'LEGACY_SCREENS_WITHOUT_EQUIVALENT' },
  { key: 'existing', header: 'ALREADY_IN_NEW_SYSTEM' },
];

const mobileOf = (v) => {
  if (v === null || v === undefined) return '';
  const s = String(v);
  const r = zMobile.safeParse(s.length === 10 && s.startsWith('3') ? `0${s}` : s);
  return r.success ? r.data : '';
};

/** Read-only load of the legacy security tables. @param {import('../../lib/oracle/db.js').Tx} tx */
async function loadLegacy(tx) {
  const users = await tx.many(
    `SELECT u.BRNCH, u.UNIT_ID, u.USRID, u.DESCR, u.ULEVL, u.DESIG, u.STATS, u.MOBILE,
            TO_CHAR(u.EXPDT, 'YYYY-MM-DD') AS EXPDT,
            (SELECT TO_CHAR(MAX(h.LDATE), 'YYYY-MM-DD') FROM SEC_LHISTORY h
              WHERE h.BRNCH = u.BRNCH AND h.USRID = u.USRID) AS LAST_LOGIN
       FROM SEC_USERNAME u ORDER BY u.BRNCH, u.USRID`,
    {},
    { maxRows: 5000 },
  );
  const perms = await tx.many(
    `SELECT BRNCH, USRID, MODUL, EXTNS, INSRT, QUERY, UPDAT, DELET, PRINT
       FROM SEC_USERPERM WHERE NVL(STATS, 'E') = 'E'`,
    {},
    { maxRows: 100000 },
  );
  const branches = await tx.many(
    `SELECT BRNCH, USRID, UNIT_ID FROM SEC_USERCMPN`,
    {},
    { maxRows: 5000 },
  );
  const existing = await tx.many(
    `SELECT USER_ID, USRID, FULL_NAME, LEGACY_UNIT_ID, LEGACY_USRID, HOME_BRNCH FROM APP_USER`,
    {},
    { maxRows: 5000 },
  );
  return { users, perms, branches, existing };
}

/** One review row per person (same name on both branches = one person). */
export async function buildReview(tx) {
  const { users, perms, branches, existing } = await loadLegacy(tx);
  const accounts = users.map((u) => ({
    brnch: Number(u.BRNCH),
    usrid: String(u.USRID),
    name: u.DESCR,
    person: personKey(u.DESCR),
    level: u.ULEVL,
    desig: u.DESIG,
    active: u.STATS === 'E',
    expires: u.EXPDT,
    lastLogin: u.LAST_LOGIN,
    mobile: mobileOf(u.MOBILE),
    // SEC_USERCMPN: extra branches the account may open (UNIT_ID = branch number)
    opens: branches
      .filter((b) => Number(b.BRNCH) === Number(u.BRNCH) && b.USRID === u.USRID)
      .map((b) => Number(b.UNIT_ID))
      .filter((n) => n === 1 || n === 2),
  }));
  const logins = proposeLogins(accounts);
  const people = new Map();
  for (const a of accounts) {
    if (!people.has(a.person)) people.set(a.person, []);
    people.get(a.person).push(a);
  }
  const rows = [];
  for (const [person, accs] of people) {
    const home = accs.find((a) => a.active) ?? accs[0];
    const byBranch = { 1: new Set(), 2: new Set() };
    const noEq = new Set();
    let screens = 0;
    for (const a of accs) {
      const mine = perms.filter((p) => Number(p.BRNCH) === a.brnch && p.USRID === a.usrid);
      screens += mine.length;
      const target = new Set([a.brnch, ...a.opens]);
      for (const p of mine) {
        const { keys, mapped } = legacyRowKeys({
          modul: p.MODUL,
          extns: p.EXTNS,
          insrt: p.INSRT,
          query: p.QUERY,
          updat: p.UPDAT,
          delet: p.DELET,
          print: p.PRINT,
        });
        if (!mapped) noEq.add(p.MODUL);
        for (const b of target) keys.forEach((k) => byBranch[b]?.add(k));
      }
    }
    const s1 = suggestRoles(byBranch[1], ROLES, isSensitive);
    const s2 = suggestRoles(byBranch[2], ROLES, isSensitive);
    const ex = existing.find(
      (e) =>
        accs.some((a) => e.LEGACY_USRID === a.usrid && Number(e.HOME_BRNCH) === a.brnch) ||
        personKey(e.FULL_NAME) === person,
    );
    rows.push({
      login: ex?.USRID ?? logins.get(person),
      fullName: home.name.replace(/\d+\s*$/, '').trim(),
      designation: accs.map((a) => a.desig).find(Boolean) ?? '',
      mobile: accs.map((a) => a.mobile).find(Boolean) ?? '',
      status: accs.some((a) => a.active) ? 'ACTIVE' : 'DISABLED',
      homeBrnch: home.brnch,
      roles1: s1.roles.join(' '),
      roles2: s2.roles.join(' '),
      approved: '',
      legacy: accs.map((a) => `${a.brnch}:${a.usrid}`).join(' '),
      legacyStatus: accs.map((a) => (a.active ? 'enabled' : 'disabled')).join(' / '),
      legacyLevel: accs.map((a) => a.level).join(' / '),
      expires: accs.map((a) => a.expires).join(' / '),
      lastLogin:
        accs
          .map((a) => a.lastLogin)
          .filter(Boolean)
          .sort()
          .pop() ?? '',
      screens,
      notCovered: [...new Set([...s1.notCovered, ...s2.notCovered])].join(' '),
      addedSensitive: [...new Set([...s1.addedSensitive, ...s2.addedSensitive])].join(' '),
      noEquivalent: [...noEq].sort().join(' '),
      existing: ex ? ex.USRID : '',
    });
  }
  return rows.sort((a, b) => a.homeBrnch - b.homeBrnch || a.login.localeCompare(b.login));
}

const roleList = (s) =>
  String(s ?? '')
    .split(/[\s;,]+/)
    .map((r) => r.trim().toUpperCase())
    .filter(Boolean);

/**
 * Create the signed-off users of a reviewed sheet. Rows without APPROVED_BY, rows already in the
 * new system and rows without roles are skipped (listed in the result). One transaction.
 * @param {import('../../lib/oracle/db.js').Tx} tx
 * @param {object} actor  system-administrator actor (users/service.js)
 * @param {Array<Record<string, string>>} sheet rows read with fromCsv
 */
export async function applyReview(tx, actor, sheet) {
  const created = [];
  const skipped = [];
  const known = new Set(ROLES.map((r) => r.code));
  for (const r of sheet) {
    const login = r.LOGIN;
    if (!r.APPROVED_BY) {
      skipped.push({ login, why: 'not approved' });
      continue;
    }
    if (r.ALREADY_IN_NEW_SYSTEM || (await repo.usridExists(tx, login))) {
      skipped.push({ login, why: 'already in the new system' });
      continue;
    }
    const access = [
      [1, roleList(r.ROLES_KARACHI)],
      [2, roleList(r.ROLES_HATTAR)],
    ]
      .filter(([, roles]) => roles.length)
      .map(([brnch, roles]) => ({ brnch, roles, isDefault: brnch === Number(r.HOME_BRNCH) }));
    if (!access.length) {
      skipped.push({ login, why: 'no roles' });
      continue;
    }
    for (const a of access)
      for (const role of a.roles)
        if (!known.has(role)) throw Errors.validation(`${login}: unknown role ${role}`);
    if (!access.some((a) => a.isDefault)) access[0].isDefault = true;
    const homeBrnch = access.find((a) => a.isDefault).brnch;
    const mobile = mobileOf(r.MOBILE) || null;
    const { userId } = await createUser(tx, actor, {
      usrid: login,
      fullName: r.FULL_NAME,
      designation: r.DESIGNATION || null,
      mobile,
      homeBrnch,
      access,
    });
    const first =
      String(r.LEGACY_IDS ?? '')
        .split(' ')
        .find((x) => x.startsWith(`${homeBrnch}:`)) ?? String(r.LEGACY_IDS ?? '').split(' ')[0];
    const [lb, lu] = (first ?? '').split(':');
    await tx.exec(
      `UPDATE APP_USER SET LEGACY_UNIT_ID = :lb, LEGACY_USRID = :lu WHERE USER_ID = :id`,
      { lb: lb || null, lu: lu || null, id: userId },
    );
    if (r.STATUS === 'DISABLED')
      await repo.setStatus(tx, userId, 'DISABLED', { by: actor.usrid, now: actor.now });
    await recordAudit(tx, actor.audit, {
      entity: 'APP_USER',
      key: userId,
      action: 'LEGACY_IMPORT',
      reason: `Approved by ${r.APPROVED_BY}`,
      newValues: { login, legacy: r.LEGACY_IDS, status: r.STATUS, access },
    });
    created.push({ login, userId, status: r.STATUS || 'ACTIVE', access });
  }
  return { created, skipped };
}
