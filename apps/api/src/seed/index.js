// Seed data (pnpm db:seed). Every function only INSERTS what is missing, so it can run any time.
// Existing rows (e.g. a setting changed by an admin) are never overwritten.
import { ALL_PERMISSIONS, ROLES, SETTINGS, fiscalYearOf } from '@dcl/shared';
import { generatePassword, hashPassword } from '../modules/auth/password.js';
import { seedDocSequence } from '../modules/numbering/seed.js';

/** @typedef {import('../lib/oracle/db.js').Tx} Tx */

/** @param {Tx} tx */
export async function seedPermissions(tx) {
  let created = 0;
  for (const p of ALL_PERMISSIONS) {
    created += await tx.exec(
      `INSERT INTO APP_PERMISSION (PERM_KEY, MODULE, ACTION, IS_SENSITIVE)
       SELECT :k, :m, :a, :s FROM DUAL
        WHERE NOT EXISTS (SELECT 1 FROM APP_PERMISSION WHERE PERM_KEY = :k)`,
      { k: p.key, m: p.module, a: p.action, s: p.sensitive ? 'Y' : 'N' },
    );
  }
  return created;
}

/** @param {Tx} tx */
export async function seedRoles(tx) {
  let roles = 0;
  let grants = 0;
  for (const r of ROLES) {
    roles += await tx.exec(
      `INSERT INTO APP_ROLE (ROLE_CODE, ROLE_NAME, DESCR, IS_SYSTEM, ACTIVE)
       SELECT :c, :n, :d, 'Y', 'Y' FROM DUAL
        WHERE NOT EXISTS (SELECT 1 FROM APP_ROLE WHERE ROLE_CODE = :c)`,
      { c: r.code, n: r.name, d: r.descr },
    );
    for (const key of r.permissions) {
      grants += await tx.exec(
        `INSERT INTO APP_ROLE_PERMISSION (ROLE_CODE, PERM_KEY)
         SELECT :c, :k FROM DUAL
          WHERE NOT EXISTS (SELECT 1 FROM APP_ROLE_PERMISSION WHERE ROLE_CODE = :c AND PERM_KEY = :k)`,
        { c: r.code, k: key },
      );
    }
  }
  return { roles, grants };
}

/** @param {Tx} tx */
export async function seedSettings(tx) {
  let created = 0;
  for (const s of Object.values(SETTINGS)) {
    const descr = `${s.descr} (${s.rule}${s.openQ ? `, OPEN-${s.openQ}` : ''})`.slice(0, 400);
    created += await tx.exec(
      `INSERT INTO APP_SETTING (BRNCH, SETTING_KEY, SETTING_VALUE, VALUE_TYPE, DESCR, UPDATED_BY)
       SELECT 0, :k, :v, :t, :d, 'seed' FROM DUAL
        WHERE NOT EXISTS (SELECT 1 FROM APP_SETTING WHERE BRNCH = 0 AND SETTING_KEY = :k)`,
      { k: s.key, v: s.def === '' ? null : s.def, t: s.type, d: descr },
    );
  }
  return created;
}

/**
 * Default approval rules (BR-APR-04). Approver roles marked "default" are not stated in the docs:
 * they follow the PERMISSIONS §3 holder of the matching approve right and are editable in Admin.
 */
export const DEFAULT_APPROVAL_RULES = [
  {
    docType: 'CUSTOMER_APPROVE',
    name: 'New customer / customer change',
    role: 'CUSTOMER_APPROVER',
  },
  { docType: 'CREDIT_LIMIT', name: 'Credit limit document', role: 'FINANCE_MANAGER' },
  {
    docType: 'RATE_CHANGE',
    name: 'Trade price / rate sheet / tax rate change',
    role: 'FINANCE_MANAGER',
  },
  { docType: 'OC_PRICE_OVERRIDE', name: 'OC price below master (OPEN-Q8)', role: 'SALES_MANAGER' },
  {
    docType: 'OC_BALANCE_OVERRIDE',
    name: 'OC confirmation with insufficient balance',
    role: 'CFO',
  },
  { docType: 'PERMIT_CFO', name: 'Permit sent to CFO', role: 'CFO' },
  {
    docType: 'PERMIT_BALANCE_OVERRIDE',
    name: 'Permit issue with insufficient balance',
    role: 'CFO',
  },
  { docType: 'DO_CANCEL', name: 'DO cancel after partial dispatch', role: 'FINANCE_MANAGER' },
  // BR-DO-06: approver is a default to confirm (same as DO_CANCEL)
  { docType: 'DO_ADJUST', name: 'DO quantity adjustment advice', role: 'FINANCE_MANAGER' },
  { docType: 'WEIGHT_OVERRIDE', name: 'Weight variance outside tolerance', role: 'PLANT_MANAGER' },
  { docType: 'DC_CANCEL', name: 'DC cancel after invoice (pre-FBR)', role: 'FINANCE_MANAGER' },
  { docType: 'NOTE_POST', name: 'Credit / debit note posting', role: 'FINANCE_MANAGER' },
  { docType: 'EXIT_WITHOUT_FBR', name: 'Exit while FBR pending (OPEN-Q3)', role: 'PLANT_MANAGER' },
];

/** @param {Tx} tx */
export async function seedApprovalRules(tx) {
  let created = 0;
  for (const r of DEFAULT_APPROVAL_RULES) {
    const exists = await tx.one('SELECT COUNT(*) AS N FROM APPROVAL_RULE WHERE DOC_TYPE = :d', {
      d: r.docType,
    });
    if (exists.N > 0) continue;
    const id = await tx.nextId('SEQ_APPROVAL_RULE');
    await tx.exec(
      `INSERT INTO APPROVAL_RULE (RULE_ID, BRNCH, DOC_TYPE, RULE_NAME, LEVELS, LEVEL1_ROLE, SAME_USER_ALLOWED, PRIORITY, ACTIVE)
       VALUES (:id, 0, :d, :n, 1, :r, 'N', 100, 'Y')`,
      { id, d: r.docType, n: r.name, r: r.role },
    );
    created += 1;
  }
  return created;
}

/**
 * First system administrator, only when APP_USER is empty. Returns the one-time password.
 * @param {Tx} tx
 */
export async function seedAdminUser(tx, { usrid = 'admin', password } = {}) {
  const n = await tx.one('SELECT COUNT(*) AS N FROM APP_USER');
  if (n.N > 0) return null;
  const plain = password ?? generatePassword();
  const id = await tx.nextId('SEQ_APP_USER');
  await tx.exec(
    `INSERT INTO APP_USER (USER_ID, USRID, FULL_NAME, PASSWORD_HASH, MUST_CHANGE_PWD, STATUS, HOME_BRNCH, CREATED_BY)
     VALUES (:id, :u, 'System Administrator', :h, 'Y', 'ACTIVE', 1, 'seed')`,
    { id, u: usrid, h: await hashPassword(plain) },
  );
  for (const b of [1, 2]) {
    await tx.exec(`INSERT INTO APP_USER_BRANCH (USER_ID, BRNCH, IS_DEFAULT) VALUES (:id, :b, :d)`, {
      id,
      b,
      d: b === 1 ? 'Y' : 'N',
    });
    await tx.exec(
      `INSERT INTO APP_USER_ROLE (USER_ID, BRNCH, ROLE_CODE, GRANTED_BY) VALUES (:id, :b, 'SYS_ADMIN', 'seed')`,
      { id, b },
    );
  }
  return { usrid, password: plain, userId: id };
}

/**
 * Texts printed on the legacy DO, permit and CRF (REQUIREMENTS_SPEC 5.1, 7.1 and 8, copied word for word
 * from the printed samples; the 48-hour wording is kept as per policy, R5). Company-wide
 * (BRNCH 0); a branch can override them in Admin › Print texts.
 */
const COMMON_TERMS = [
  "The rate of supplies will be based on Ex-Factory. Rate is subject to change at Company's discretion without prior notice.",
  'The title of goods shall be transferred once goods are out of DCL factory gate. Transport will be arranged by the Customer.',
];
const TAIL_TERMS = [
  'Delivery of Cement is subject to availability of stock, etc.',
  'Goods once sold shall not be taken back.',
];
export const LEGACY_PRINT_TEXTS = {
  DO_TERMS: [
    'D.O is valid for 48 hours from the date of issue unless revalidated. After cancellation DO cannot be claimed and value of DO will be refunded to Customer account.',
    ...COMMON_TERMS,
    'Dewan Cement Ltd. accept no responsibility, if this Delivery Order is lost and/or presented by any other party.',
    'The Company reserves the right to cancel Delivery Order without assigning any reason.',
    ...TAIL_TERMS,
  ],
  PERMIT_TERMS: [
    'Permit is valid for 48 hours from the date of issue unless revalidated. After cancellation Permit cannot be claimed and value of Permit will be refunded to Customer account.',
    ...COMMON_TERMS,
    'Dewan Cement Ltd. accept no responsibility, if this Delivery Permit is lost and/or presented by any other party.',
    'The Company reserves the right to cancel Delivery Permit without assigning any reason.',
    ...TAIL_TERMS,
  ],
  // Contract Review Form clauses (REQUIREMENTS_SPEC 5.1, printed SRF 21653556); {validTo} is
  // replaced by the contract validity date on the print.
  CRF_DELIVERY_TIME: ['Will be made according to a mutually agreed upon Supply Schedule.'],
  CRF_PAYMENT: [
    'All supplies shall be made by us against 100% advance payment in form of a Pay Order/Demand Draft which should be drawn in favor of Dewan Cement Limited.',
    'Dewan Cement Ltd. is exempted from withholding of GST.',
  ],
  CRF_VALIDITY: [
    'This offer is valid till {validTo} and is subject to the standard company sales conditions as mentioned in our escalation clause',
  ],
  CRF_PACKING: [
    'Cement will be delivered on the basis of 20 bags to a metric ton in Paper sacks/P.P. Bags. Cement is supplied in bags weighing on the average 50 kgs each',
  ],
  CRF_ESCALATION: [
    'Adjustment in prices will be made either due to an increase in the cost of furnace Oil, Coal, Electricity, Natural Gas and other inputs or due to an increase in excise or other direct or indirect taxes, or on a change in Government regulations affecting the Ex-factory Cost/Price of Cement or on a general change in Cement Industry prices and the effective price will be the price prevailing at the time of despatches.',
  ],
};

/** Company-wide print texts, only for a code that has none yet (never overwrites an edit). */
export async function seedPrintTexts(tx) {
  let created = 0;
  for (const [code, lines] of Object.entries(LEGACY_PRINT_TEXTS)) {
    const has = await tx.one('SELECT 1 AS X FROM PRINT_TEXT WHERE TEXT_CODE = :c AND ROWNUM = 1', {
      c: code,
    });
    if (has) continue;
    for (const [i, body] of lines.entries()) {
      created += await tx.exec(
        `INSERT INTO PRINT_TEXT (BRNCH, TEXT_CODE, SR_NO, TEXT_BODY, ACTIVE, ENTER_BY, ENTER_DATE, COMPC)
         VALUES (0, :c, :n, :t, 'Y', 'seed', SYSDATE, 1)`,
        { c: code, n: i + 1, t: body },
      );
    }
  }
  return created;
}

/**
 * Run all seeds in one transaction.
 * @param {Tx} tx
 * @param {{ clock: { now: () => Date }, adminPassword?: string }} opts
 */
export async function seedAll(tx, { clock, adminPassword }) {
  const year = fiscalYearOf(clock.now());
  const permissions = await seedPermissions(tx);
  const roles = await seedRoles(tx);
  const settings = await seedSettings(tx);
  const approvalRules = await seedApprovalRules(tx);
  const numbering = await seedDocSequence(tx, year);
  const printTexts = await seedPrintTexts(tx);
  const admin = await seedAdminUser(tx, { password: adminPassword });
  return { year, permissions, roles, settings, approvalRules, numbering, printTexts, admin };
}
