// Legacy users → new users (TASKS P6-04, PERMISSIONS §5). SALES_NEW, rolled back.
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { buildTestApp } from '../../../test/helpers/app.js';
import { applyReview, buildReview } from './legacy.js';

/** @type {Awaited<ReturnType<typeof buildTestApp>>} */
let t;
beforeEach(async () => {
  t = await buildTestApp();
});
afterEach(async () => {
  await t.close();
});

const actor = () => ({
  userId: null,
  usrid: 'legacy-import',
  scope: [1, 2],
  isSysAdmin: true,
  audit: { usrid: 'legacy-import' },
  now: new Date('2026-12-08T05:00:00Z'),
});

describe('legacy users (P6-04)', () => {
  it('one review row per legacy person, every row with suggested roles', async () => {
    const rows = await t.db.withTx((tx) => buildReview(tx));
    const legacy = await t.db.withTx((tx) => tx.one('SELECT COUNT(*) AS N FROM SEC_USERNAME'));
    const accounts = rows.flatMap((r) => r.legacy.split(' '));
    expect(accounts).toHaveLength(Number(legacy.N));
    expect(new Set(rows.map((r) => r.login)).size).toBe(rows.length);
    for (const r of rows) expect(r.roles1 || r.roles2, r.login).toBeTruthy();
  });

  it('applies only approved rows: user, branches, roles, legacy link, status', async () => {
    const rows = await t.db.withTx((tx) => buildReview(tx));
    const pick = rows.find((r) => !r.existing && r.status === 'DISABLED' && r.roles1);
    const other = rows.find((r) => !r.existing && r !== pick);
    const sheet = [pick, other].map((r) => ({
      LOGIN: `T${r.login}`.slice(0, 20),
      FULL_NAME: r.fullName,
      DESIGNATION: r.designation,
      MOBILE: r.mobile,
      STATUS: r.status,
      HOME_BRNCH: String(r.homeBrnch),
      ROLES_KARACHI: r.roles1,
      ROLES_HATTAR: r.roles2,
      APPROVED_BY: r === pick ? 'Head of sales' : '',
      LEGACY_IDS: r.legacy,
      ALREADY_IN_NEW_SYSTEM: '',
    }));
    const res = await t.db.withTx((tx) => applyReview(tx, actor(), sheet));
    expect(res.created.map((c) => c.login)).toEqual([sheet[0].LOGIN]);
    expect(res.skipped).toEqual([{ login: sheet[1].LOGIN, why: 'not approved' }]);
    const u = await t.db.withTx((tx) =>
      tx.one(
        `SELECT STATUS, LEGACY_USRID, MUST_CHANGE_PWD,
                (SELECT COUNT(*) FROM APP_USER_ROLE r WHERE r.USER_ID = u.USER_ID AND r.BRNCH = 1) AS R1
           FROM APP_USER u WHERE USRID = :u`,
        { u: sheet[0].LOGIN },
      ),
    );
    expect(u).toMatchObject({ STATUS: 'DISABLED', MUST_CHANGE_PWD: 'Y' });
    expect(pick.legacy).toContain(u.LEGACY_USRID);
    expect(Number(u.R1)).toBe(pick.roles1.split(' ').length);
  });
});
