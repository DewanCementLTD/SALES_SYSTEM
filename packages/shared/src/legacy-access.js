// Legacy users and rights → new users and roles (PERMISSIONS §5, TASKS P6-04).
// SEC_USERPERM gives I/Q/U/D/P per user × legacy screen (SEC_MODULE_S). Each screen maps to
// permission keys here; the review sheet then suggests the smallest set of roles that covers
// them. Nothing is granted from this file alone: the sheet is reviewed and signed off first.
import { hasPermission } from './permissions.js';
import { nameKey } from './dataquality.js';

/**
 * Forms (FMB): legacy module → keys per right. `Q` = query (view), `I` = insert, `U` = update,
 * `D` = delete (in the new system: cancel/reverse), `P` = print.
 * @type {Record<string, Partial<Record<'Q'|'I'|'U'|'D'|'P', string[]>>>}
 */
const FORM_MAP = {};
const form = (mods, rights) => mods.forEach((m) => (FORM_MAP[m] = rights));

form(['SD_CUSTINFO', 'SD_CUSTOMER_MASTER', 'SD_CUST_BNK', 'SD_CUST_BNK_INFO'], {
  Q: ['customer.view', 'customer.view_balance'],
  I: ['customer.create'],
  U: ['customer.update'],
});
form(['SD_CUST_CREDIT'], {
  Q: ['customer.view'],
  I: ['customer.credit_limit'],
  U: ['customer.credit_limit'],
});
form(['SD_CRLMT'], {
  Q: ['customer.view'],
  I: ['customer.credit_limit_approve'],
  U: ['customer.credit_limit_approve'],
});
form(['SD_SALESREQ', 'SD_SALESREQ2', 'SD_SAL_REQ1'], {
  Q: ['srf.view'],
  I: ['srf.create'],
  U: ['srf.update'],
  D: ['srf.cancel'],
  P: ['srf.print'],
});
form(['SD_OCCONFIRM', 'SD_ORDERCONF', 'SD_SAL_ORD1'], {
  Q: ['oc.view'],
  I: ['oc.create'],
  U: ['oc.update'],
  P: ['oc.print'],
});
form(['SD_DO_GENERATE'], { Q: ['oc.view', 'do.view'], I: ['oc.confirm'], U: ['oc.confirm'] });
form(['SD_OCANCEL', 'SD_ORDCANCLE', 'SD_OCA'], {
  Q: ['oc.view'],
  I: ['oc.cancel'],
  U: ['oc.cancel'],
});
form(['SD_ORD_CANCL'], { Q: ['do.view'], I: ['do.cancel'], U: ['do.cancel'] });
form(['SD_DELORDER', 'SD_SAL_DO1', 'SD_MARKETING'], { Q: ['do.view'], P: ['do.print'] });
form(['SD_DO_ADJN'], { Q: ['do.view'], I: ['do.adjust'], U: ['do.adjust'] });
form(
  ['SD_BRV_NEW', 'SD_BRV_FM', 'SD_CASHCRV', 'SD_CRV_FM', 'SD_BANK_DEPOSIT', 'SD_CHEQUEDEPOSIT'],
  {
    Q: ['brv.view'],
    I: ['brv.create'],
    U: ['brv.update'],
    D: ['brv.cancel'],
    P: ['brv.print'],
  },
);
form(['SD_CHEQUECLEARANCE'], { Q: ['brv.view'], U: ['brv.verify'], I: ['brv.verify'] });
form(['SD_CHEQUE_CANCEL', 'SD_CHQ_RET_VOUCHER'], {
  Q: ['brv.view'],
  I: ['brv.bounce'],
  U: ['brv.bounce'],
});
form(['SD_RECP_VOUCHER'], { Q: ['brv.view', 'ledger.view'] });
form(['SD_PERMIT_CITY', 'SD_PERMIT_BOND'], {
  Q: ['permit.view'],
  I: ['permit.create', 'permit.issue'],
  U: ['permit.update'],
  D: ['permit.cancel'],
  P: ['permit.print'],
});
form(
  ['SD_CREDIT_NOTE', 'SD_CREDIT_NOTE2', 'SD_CREDIT_NOTE_EXP', 'SD_CREDIT_NOTE_WHT', 'SD_BRV_TAX'],
  {
    Q: ['note.view'],
    I: ['note.create'],
    U: ['note.create'],
    D: ['note.reverse'],
    P: ['note.print'],
  },
);
form(['SD_SAL_TRANS', 'SD_SAL_TRNS'], {
  Q: ['note.view'],
  I: ['note.transfer'],
  U: ['note.transfer'],
});
form(
  [
    'SD_CREDIT_NOTE_TYPE',
    'SD_CRTYPE',
    'SD_CATEGORY',
    'SD_CHANNELDESC',
    'SD_AREA',
    'SD_AREA_N',
    'SD_AREA_ZONE',
    'SD_ZONEDESC',
    'SD_INSTRUMENT',
    'SD_MODEOFT',
    'SD_TRANPORTER',
  ],
  { Q: ['masters.view'], I: ['masters.create'], U: ['masters.update'] },
);
form(
  [
    'SD_CITY_RT',
    'SD_CITY_RT_D',
    'SD_RATEINFO',
    'SD_RATE_UPDATE',
    'SD_DIST_DTL',
    'SD_FRGHT',
    'SD_FRGHT2',
    'SD_TRADE_DISC',
    'SD_PRODUCT',
  ],
  { Q: ['pricing.view'], I: ['pricing.create'], U: ['pricing.create'] },
);
form(['SD_IMCOM_TAX', 'SD_SALES_TAXPAID'], {
  Q: ['tax.view'],
  I: ['tax.update'],
  U: ['tax.update'],
});
form(['SD_TARGET_F', 'SD_TARGET_FF', 'SD_TERGT_PER', 'SD_BUDGET'], {
  Q: ['target.view'],
  I: ['target.update'],
  U: ['target.update'],
});
form(['SD_INVGEN'], { Q: ['invoice.view'], P: ['invoice.print'] });
form(['SD_INV_VIEW'], { Q: ['invoice.view', 'invoice.fbr_view'], P: ['invoice.print'] });
form(['SD_DASH_BOARD', 'SD_DCL_DB', 'SD_ALL_REPORTS'], { Q: ['dashboard.sales'] });
form(['SC_UNAME', 'SC_UPERM', 'SC_MAIN_MENU', 'CM_MMENU'], {
  Q: ['admin.users'],
  I: ['admin.users'],
  U: ['admin.users', 'admin.roles'],
});

/** Legacy screens with no counterpart in the new system (shown in the sheet, nothing granted). */
const NO_EQUIVALENT = new Set([
  'SD_CLOSING',
  'CLOSING',
  'SD_APCAMA',
  'SD_MOV_D',
  'SD_TEST',
  'HR_BANK_ADV_RANG',
]);

/** Reports (RDF): first matching pattern gives the keys (R1–R13, PERMISSIONS §1). */
const REPORT_RULES = [
  [/LEDGERDO|LEDGEROC|LEDGERDC_FH/, ['report.r1', 'ledger.view']],
  [/LEDGERDC/, ['report.r13', 'ledger.view']],
  [/PERMIT|PERM_DTL/, ['report.r11']],
  [/SALES_ANAL|KASHIF|COGM|CONTRIBUTION|IMRN|SALE_REPORT_ALL|COL_DES/, ['report.r12']],
  [/ACUDEBT|ACC_DEBT|TRAIL|TRIAL|CUS_BAL/, ['report.r6']],
  [/ADV_RECEV|OST_KP|AGING|DATE_DR|CUST_QTY_DC|CUST_BRV2/, ['report.r7']],
  [/CRN_|CRDR|DR_CR|CREDIT_ADJ|DEBIT_ADJ|INCENTIVE|REBATE/, ['report.r5', 'note.view']],
  [
    /BRV|BANK|BNK|CHEQ|CHQ|CASH|CUSRCPT|COLLECTION|MON_COL|BOUN|LISTOB|CUST_BRV/,
    ['report.r4', 'report.r8'],
  ],
  [/TAX|SL_MRP|SALESVSMRP|SLMRP|MRP|236|256|DPF/, ['report.r2', 'report.r3']],
  [/INV|DEL_CHLN/, ['report.r3', 'invoice.view']],
  [
    /OUTST|OS_DO|PENDING|DO_BAL|NET_DO|NET_BOOK|BOOK|ORD|OCDTL|BK_DTL|AUTHDTL|DELIVERYORDER|CANCEL/,
    ['report.r10'],
  ],
  [/TAR|MATRIX|DEALER_SAL|MON_Q|RETN|RETENTION|RET_XL|MULTY|ADD_TAR/, ['report.r9', 'target.view']],
  [/./, ['report.r9']],
];

/**
 * Keys for one legacy right row.
 * @param {{ modul: string, extns: string, insrt?: string, query?: string, updat?: string, delet?: string, print?: string }} p
 * @returns {{ keys: string[], mapped: boolean }}
 */
export function legacyRowKeys(p) {
  const modul = String(p.modul)
    .toUpperCase()
    .replace(/\.RDF$/, '');
  if (NO_EQUIVALENT.has(modul)) return { keys: [], mapped: false };
  const yes = (v) => v === 'Y';
  const f = FORM_MAP[modul];
  if (f) {
    const keys = [];
    if (yes(p.query) || yes(p.insrt) || yes(p.updat) || yes(p.print)) keys.push(...(f.Q ?? []));
    if (yes(p.insrt)) keys.push(...(f.I ?? []));
    if (yes(p.updat)) keys.push(...(f.U ?? []));
    if (yes(p.delet)) keys.push(...(f.D ?? []));
    if (yes(p.print)) keys.push(...(f.P ?? []));
    return { keys, mapped: true };
  }
  // every other legacy screen is a report (SEC_USERPERM.EXTNS is not always right)
  if (!(yes(p.query) || yes(p.print))) return { keys: [], mapped: true };
  const rule = REPORT_RULES.find(([re]) => re.test(modul));
  return { keys: [...rule[1], 'report.export'], mapped: true };
}

/** Roles never suggested automatically (granted by a system administrator by hand). */
const NOT_SUGGESTED = new Set(['SYS_ADMIN']);

/**
 * Smallest set of roles that covers the legacy keys (greedy). A role is taken when it covers
 * more legacy keys than the sensitive rights it would add beyond legacy (other additions such as
 * share or dashboard count a little).
 * @param {Iterable<string>} legacyKeys
 * @param {ReadonlyArray<{ code: string, permissions: string[] }>} roles
 * @returns {{ roles: string[], notCovered: string[], addedSensitive: string[] }}
 */
export function suggestRoles(legacyKeys, roles, sensitive = () => false) {
  const want = new Set(legacyKeys);
  const left = new Set(want);
  const picked = [];
  const pool = roles.filter((r) => !NOT_SUGGESTED.has(r.code));
  for (;;) {
    let best = null;
    for (const r of pool) {
      if (picked.includes(r.code)) continue;
      const gain = [...left].filter((k) => hasPermission(r.permissions, k)).length;
      if (!gain) continue;
      const extra = r.permissions.filter((k) => !want.has(k));
      // sensitive additions weigh; other additions (view, share, dashboards) only break ties
      const cost = extra.reduce((s, k) => s + (sensitive(k) ? 1 : 0.02), 0);
      const score = gain - cost;
      // a second role must bring at least 3 rights of its own
      if (score > 0 && (!picked.length || gain >= 3) && (!best || score > best.score))
        best = { code: r.code, score, perms: r.permissions };
    }
    if (!best) break;
    picked.push(best.code);
    for (const k of [...left]) if (hasPermission(best.perms, k)) left.delete(k);
    if (!left.size) break;
  }
  const granted = new Set(
    roles.filter((r) => picked.includes(r.code)).flatMap((r) => r.permissions),
  );
  return {
    roles: picked,
    notCovered: [...left].sort(),
    addedSensitive: [...granted].filter((k) => !want.has(k) && sensitive(k)).sort(),
  };
}

/** Same person across branches: name without trailing digits ("KASHIF FAROOQI1" = "KASHIF FAROOQI"). */
export const personKey = (name) => nameKey(String(name ?? '').replace(/\d+\s*$/, ''));

/**
 * Login ids for the new system: the legacy id where it is unique across both branches, else the
 * legacy id + branch number (AD1, AD2). Ids shorter than 2 characters use the first name.
 * @param {Array<{ person: string, brnch: number, usrid: string, name: string }>} people one row per legacy account
 * @returns {Map<string, string>} person → login
 */
export function proposeLogins(people) {
  const byId = new Map();
  for (const p of people) {
    if (!byId.has(p.usrid)) byId.set(p.usrid, new Set());
    byId.get(p.usrid).add(p.person);
  }
  const out = new Map();
  const used = new Set();
  for (const p of people) {
    if (out.has(p.person)) continue;
    let login = byId.get(p.usrid).size > 1 ? `${p.usrid}${p.brnch}` : p.usrid;
    if (login.length < 2) login = nameKey(p.name).split(' ')[0] || `USER${p.usrid}`;
    let n = 2;
    const base = login;
    while (used.has(login)) login = `${base}${n++}`;
    used.add(login);
    out.set(p.person, login);
  }
  return out;
}

/** Minimal CSV reader for the review sheet (quotes, doubled quotes, CRLF). */
export function fromCsv(text) {
  const rows = [];
  let row = [];
  let cell = '';
  let q = false;
  const raw = String(text);
  const s = raw.charCodeAt(0) === 0xfeff ? raw.slice(1) : raw; // byte-order mark
  for (let i = 0; i < s.length; i++) {
    const ch = s[i];
    if (q) {
      if (ch === '"' && s[i + 1] === '"') ((cell += '"'), i++);
      else if (ch === '"') q = false;
      else cell += ch;
    } else if (ch === '"') q = true;
    else if (ch === ',') (row.push(cell), (cell = ''));
    else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && s[i + 1] === '\n') i++;
      row.push(cell);
      rows.push(row);
      row = [];
      cell = '';
    } else cell += ch;
  }
  if (cell || row.length) (row.push(cell), rows.push(row));
  const [head, ...body] = rows.filter((r) => r.some((c) => c !== ''));
  return (body ?? []).map((r) =>
    Object.fromEntries(head.map((h, i) => [h.trim(), (r[i] ?? '').trim()])),
  );
}
