// pnpm --filter @dcl/api legacy:users                    → review sheet only (reads, writes nothing to the DB)
// pnpm --filter @dcl/api legacy:users --apply <sheet.csv> [--dry-run]
//   creates the rows that carry APPROVED_BY (PERMISSIONS §5 step 4); --dry-run rolls back.
// The sheet goes to db/reports/ (git-ignored: it holds staff names and mobiles).
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { fromCsv, systemClock, toCsv } from '@dcl/shared';
import { loadConfig } from '../config.js';
import { createDb } from '../lib/oracle/db.js';
import { REVIEW_COLUMNS, applyReview, buildReview } from '../modules/users/legacy.js';

const args = process.argv.slice(2);
const applyAt = args.indexOf('--apply');
const sheetPath = applyAt >= 0 ? args[applyAt + 1] : null;
const dryRun = args.includes('--dry-run');
const reports = resolve(dirname(fileURLToPath(import.meta.url)), '../../../../db/reports');

const cfg = loadConfig();
const db = await createDb({ ...cfg, DB_POOL_MIN: 0, DB_POOL_MAX: 2 });
try {
  if (!sheetPath) {
    const rows = await db.withTx((tx) => buildReview(tx), {
      usrid: 'legacy-users',
      action: 'review',
      rollback: true,
    });
    mkdirSync(reports, { recursive: true });
    const out = resolve(reports, 'LEGACY_USERS_REVIEW.csv');
    writeFileSync(out, String.fromCharCode(0xfeff) + toCsv(rows, REVIEW_COLUMNS));
    const n = (f) => rows.filter(f).length;
    console.log(`review sheet: ${out}`);
    console.log(
      `people: ${rows.length} (active ${n((r) => r.status === 'ACTIVE')}, disabled ${n((r) => r.status === 'DISABLED')})`,
    );
    console.log(`already in the new system: ${n((r) => r.existing)}`);
    console.log(`without suggested roles: ${n((r) => !r.roles1 && !r.roles2)}`);
    for (const r of rows)
      console.log(
        `  ${r.login.padEnd(8)} ${r.fullName.padEnd(24)} ${r.status.padEnd(8)} K: ${(r.roles1 || '-').padEnd(40)} H: ${r.roles2 || '-'}`,
      );
  } else {
    const sheet = fromCsv(readFileSync(sheetPath, 'utf8'));
    const actor = {
      userId: null,
      usrid: 'legacy-import',
      scope: [1, 2],
      isSysAdmin: true,
      audit: { usrid: 'legacy-import' },
      now: systemClock.now(),
    };
    const res = await db.withTx((tx) => applyReview(tx, actor, sheet), {
      usrid: 'legacy-import',
      action: 'legacy-users',
      rollback: dryRun,
    });
    console.log(`${dryRun ? '[dry run, rolled back] ' : ''}created ${res.created.length}`);
    for (const c of res.created)
      console.log(
        `  ${c.login} ${c.status} ${c.access.map((a) => `${a.brnch}: ${a.roles.join(' ')}`).join(' | ')}`,
      );
    console.log(`skipped ${res.skipped.length}`);
    for (const s of res.skipped) console.log(`  ${s.login}: ${s.why}`);
    if (!dryRun && res.created.length)
      console.log(
        '\nPasswords are not shown: reset each password in Admin › Users when handing over.',
      );
  }
} catch (err) {
  console.error(err.message);
  process.exitCode = 1;
} finally {
  await db.close(0);
}
