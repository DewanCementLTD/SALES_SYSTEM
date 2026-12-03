// Legacy print texts seed (feedback 3 Dec 2026): DO / permit terms and CRF clauses as printed on
// the legacy documents; only for codes with no rows, never overwriting an edit. Rolled back.
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { buildTestApp } from '../../test/helpers/app.js';
import { printTexts } from '../modules/texts/service.js';
import { LEGACY_PRINT_TEXTS, seedPrintTexts } from './index.js';

/** @type {Awaited<ReturnType<typeof buildTestApp>>} */
let t;
beforeEach(async () => {
  t = await buildTestApp();
});
afterEach(async () => {
  await t.close();
});

describe('legacy print texts seed', () => {
  it('fills DO_TERMS, PERMIT_TERMS and CRF clauses once; a second run adds nothing', async () => {
    await t.db.withTx(async (tx) => {
      const before = await tx.one('SELECT COUNT(*) AS N FROM PRINT_TEXT');
      const n = await seedPrintTexts(tx);
      if (Number(before.N) === 0) expect(n).toBe(Object.values(LEGACY_PRINT_TEXTS).flat().length);
      expect(await seedPrintTexts(tx)).toBe(0);
      const terms = await printTexts(tx, 1, 'DO_TERMS');
      expect(terms[0]).toMatch(/^D\.O is valid for 48 hours/);
      expect(terms).toHaveLength(7);
      expect((await printTexts(tx, 2, 'PERMIT_TERMS'))[3]).toMatch(/Delivery Permit is lost/);
    });
  });
});
