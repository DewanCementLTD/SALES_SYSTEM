// Targets, achievement and incentive slab sheets (BR-INC-02, TASKS P4-04; see shared target.js).
// New targets are one TARGET_MST row per month (CUSTM empty, the Hattar layout) with customer
// lines (TARGET_CUST) and optional city lines (TARGET_CUST_AREA). Karachi's legacy rows (one
// header per customer, CUSTM set) are shown as they are. Line ids (TARGET_CUST.SERNO,
// TARGET_CUST_AREA.LNKNO) continue the branch maximum while the TGT counter row is locked by the
// same transaction. Lines are never deleted: an update changes figures or adds lines.
// BR-INC-06: the slab sheet of the target month (latest one) gives a rate in Rs per ton per
// achievement % for the normal / addition / special target; once the month is over the worker
// (runDueIncentives) posts one credit note per customer that earned an incentive
// (NOTE_TYPE_TARGET_INC) to both ledgers, and the target is then closed for changes. Only targets
// entered in this system (CREATED_ON set) — legacy Hattar months are never paid again.
import {
  INCENTIVE_TIERS,
  achievementPct,
  businessDate,
  dec,
  fiscalYearOf,
  moneyStr,
  monthRange,
  qtyStr,
  slabIncentive,
  slabsOfRow,
} from '@dcl/shared';
import { branchFilter } from '../../lib/branch-scope.js';
import { Errors } from '../../lib/errors.js';
import { paginate } from '../../lib/oracle/paginate.js';
import { recordAudit } from '../audit/service.js';
import { DO_STATUS_SQL } from '../do/service.js';
import { createNote, postAtOnce } from '../notes/service.js';
import { nextNumber } from '../numbering/service.js';
import { SettingsReader } from '../settings/service.js';

const ENTITY = 'TARGET_MST';
const key = (brnch, serno) => `${brnch}|${serno}`;
const toDate = (s) => new Date(`${s}T00:00:00+05:00`);
const tons = (v) => (v === null || v === undefined ? null : qtyStr(v));
const money = (v) => (v === null || v === undefined ? null : moneyStr(v));

const COLS = `t.BRNCH, t.SERNO, TO_CHAR(t.WDATE, 'YYYY-MM-DD') AS WDATE, t.MNTH, t.CUSTM,
  c.CUSTOMER_NAME AS CUSTM_NAME, t.REMRK, t.QTY, t.WORK_DAYS, NVL(t.STATS, 'Y') AS STATS,
  NVL(t.DOC_STATUS, 'ACTIVE') AS STATUS, t.ROW_VER, t.CREATED_BY, t.CREATED_ON, t.INC_STATUS,
  TO_CHAR(t.INC_RUN_ON, 'YYYY-MM-DD') AS INC_RUN_ON, t.INC_ERROR,
  (SELECT COUNT(*) FROM TARGET_CUST l WHERE l.BRNCH = t.BRNCH AND l.TRG_NO = t.SERNO) AS LINES`;
const FROM = `TARGET_MST t LEFT JOIN CUSTOMER_INFO c ON c.BRNCH = t.BRNCH AND c.CUSTOMER_CODE = t.CUSTM`;

function mapHeader(r) {
  return {
    brnch: Number(r.BRNCH),
    serno: String(r.SERNO),
    date: r.WDATE ?? null,
    month: r.MNTH ?? null,
    customerCode: r.CUSTM ?? null, // legacy Karachi layout: one header per customer
    customerName: r.CUSTM_NAME ?? null,
    remarks: r.REMRK ?? null,
    qty: tons(r.QTY),
    workDays: r.WORK_DAYS === null ? null : Number(r.WORK_DAYS),
    active: r.STATS === 'Y',
    status: r.STATUS,
    rowVer: Number(r.ROW_VER ?? 0),
    lineCount: Number(r.LINES ?? 0),
    createdBy: r.CREATED_BY ?? null,
    createdOn: r.CREATED_ON ?? null,
    incentiveStatus: r.INC_STATUS ?? null, // BR-INC-06: POSTED / NONE / FAILED, null = not run
    incentiveRunOn: r.INC_RUN_ON ?? null,
    incentiveError: r.INC_ERROR ?? null,
  };
}

/** @param {{ branches: number[], month?: string, page?: number, pageSize?: number }} o */
export async function listTargets(tx, o) {
  const bf = branchFilter('t.BRNCH', o.branches);
  const binds = { ...bf.binds };
  const where = [bf.sql];
  if (o.month) {
    where.push('t.MNTH = :m');
    binds.m = o.month;
  }
  const page = await paginate(tx, {
    sql: `SELECT ${COLS} FROM ${FROM} WHERE ${where.join(' AND ')}
          ORDER BY t.MNTH DESC NULLS LAST, t.SERNO DESC, t.BRNCH`,
    binds,
    page: o.page,
    pageSize: o.pageSize,
  });
  return { ...page, items: page.items.map(mapHeader) };
}

/** Target with customer lines and their city lines. */
export async function getTarget(tx, brnch, serno, { forUpdate = false } = {}) {
  const k = { b: brnch, n: Number(serno) };
  if (forUpdate)
    await tx.one('SELECT SERNO FROM TARGET_MST WHERE BRNCH = :b AND SERNO = :n FOR UPDATE', k);
  const h = await tx.one(`SELECT ${COLS} FROM ${FROM} WHERE t.BRNCH = :b AND t.SERNO = :n`, k);
  if (!h) throw Errors.notFound(`Target ${serno}`);
  const lines = await tx.many(
    `SELECT l.SERNO, l.CUST_ID, c.CUSTOMER_NAME, l.QTY, l.QTY2, l.QTY3, l.INC_AMOUNT,
            l.INC_NOTE_SRL
       FROM TARGET_CUST l LEFT JOIN CUSTOMER_INFO c ON c.BRNCH = l.BRNCH AND c.CUSTOMER_CODE = l.CUST_ID
      WHERE l.BRNCH = :b AND l.TRG_NO = :n ORDER BY l.SERNO`,
    k,
  );
  const areas = await tx.many(
    `SELECT a.LNKNO, a.CUST_ID, a.AREA_CD, a.QTY, a.QTY2, a.QTY3,
       (SELECT MAX(g.CITY_NAME) FROM GEO_HIERARCHY g WHERE g.BRNCH = a.BRNCH AND g.GEO_LEVEL = 4
          AND g.LEGACY_CODE = TO_CHAR(a.AREA_CD)) AS CITY
       FROM TARGET_CUST_AREA a WHERE a.BRNCH = :b AND a.TRG_NO = :n ORDER BY a.LNKNO`,
    k,
  );
  return {
    ...mapHeader(h),
    lines: lines.map((l) => ({
      lineId: Number(l.SERNO),
      customerCode: l.CUST_ID,
      customerName: l.CUSTOMER_NAME ?? null,
      qty: tons(l.QTY) ?? '0.000',
      additionQty: tons(l.QTY2),
      specialQty: tons(l.QTY3),
      incentivePaid: money(l.INC_AMOUNT),
      incentiveNoteSrlNo: l.INC_NOTE_SRL === null ? null : String(l.INC_NOTE_SRL),
      areas: areas
        .filter((a) => a.CUST_ID === l.CUST_ID)
        .map((a) => ({
          lnkno: Number(a.LNKNO),
          areaCd: Number(a.AREA_CD),
          cityName: a.CITY ?? null,
          qty: tons(a.QTY) ?? '0.000',
          additionQty: tons(a.QTY2),
          specialQty: tons(a.QTY3),
        })),
    })),
  };
}

/** Customers exist in the branch; cities are level-4 geography codes of the branch. */
async function check(tx, brnch, lines) {
  for (const l of lines) {
    const c = await tx.one(
      'SELECT 1 AS X FROM CUSTOMER_INFO WHERE BRNCH = :b AND CUSTOMER_CODE = :c',
      { b: brnch, c: l.customerCode },
    );
    if (!c) throw Errors.rule('BR-INC-02', `Customer ${l.customerCode} does not exist here`);
    for (const a of l.areas ?? []) {
      const g = await tx.one(
        `SELECT 1 AS X FROM GEO_HIERARCHY WHERE BRNCH = :b AND GEO_LEVEL = 4 AND LEGACY_CODE = :c AND ROWNUM = 1`,
        { b: brnch, c: String(a.areaCd) },
      );
      if (!g) throw Errors.rule('BR-INC-02', `City code ${a.areaCd} does not exist here`);
    }
  }
}

const total = (lines) => lines.reduce((s, l) => s.plus(dec(l.qty)), dec(0)).toFixed(3);

/** Insert or update the lines of a target (by customer, and by city within a customer). */
async function writeLines(tx, brnch, serno, lines) {
  const ids = await tx.one(
    `SELECT NVL((SELECT MAX(SERNO) FROM TARGET_CUST WHERE BRNCH = :b), 0) AS L,
            NVL((SELECT MAX(LNKNO) FROM TARGET_CUST_AREA WHERE BRNCH = :b), 0) AS A FROM DUAL`,
    { b: brnch },
  );
  let lineId = Number(ids.L);
  let lnk = Number(ids.A);
  for (const l of lines) {
    const q = { q: l.qty, q2: l.additionQty ?? null, q3: l.specialQty ?? null };
    const old = await tx.one(
      'SELECT SERNO FROM TARGET_CUST WHERE BRNCH = :b AND TRG_NO = :n AND CUST_ID = :c',
      { b: brnch, n: serno, c: l.customerCode },
    );
    if (old)
      await tx.exec(
        'UPDATE TARGET_CUST SET QTY = :q, QTY2 = :q2, QTY3 = :q3 WHERE BRNCH = :b AND SERNO = :id AND TRG_NO = :n',
        { ...q, b: brnch, id: old.SERNO, n: serno },
      );
    else {
      lineId += 1;
      await tx.exec(
        `INSERT INTO TARGET_CUST (TRG_NO, SERNO, CUST_ID, QTY, QTY2, QTY3, COMPC, BRNCH)
         VALUES (:n, :id, :c, :q, :q2, :q3, 1, :b)`,
        { ...q, n: serno, id: lineId, c: l.customerCode, b: brnch },
      );
    }
    const custLine = old ? Number(old.SERNO) : lineId;
    for (const a of l.areas ?? []) {
      const qa = { q: a.qty, q2: a.additionQty ?? null, q3: a.specialQty ?? null };
      const oldA = await tx.one(
        `SELECT LNKNO FROM TARGET_CUST_AREA WHERE BRNCH = :b AND TRG_NO = :n AND CUST_ID = :c AND AREA_CD = :a`,
        { b: brnch, n: serno, c: l.customerCode, a: a.areaCd },
      );
      if (oldA)
        await tx.exec(
          'UPDATE TARGET_CUST_AREA SET QTY = :q, QTY2 = :q2, QTY3 = :q3 WHERE BRNCH = :b AND LNKNO = :id AND TRG_NO = :n',
          { ...qa, b: brnch, id: oldA.LNKNO, n: serno },
        );
      else {
        lnk += 1;
        await tx.exec(
          `INSERT INTO TARGET_CUST_AREA (TRG_NO, SERNO, LNKNO, CUST_ID, AREA_CD, QTY, QTY2, QTY3, COMPC, BRNCH)
           VALUES (:n, :line, :id, :c, :a, :q, :q2, :q3, 1, :b)`,
          { ...qa, n: serno, line: custLine, id: lnk, c: l.customerCode, a: a.areaCd, b: brnch },
        );
      }
    }
  }
}

/** POST /targets: one target per month and branch (new layout). */
export async function createTarget(tx, actor, brnch, body) {
  await check(tx, brnch, body.lines);
  const serno = Number(
    await nextNumber(tx, { brnch, year: fiscalYearOf(actor.now), docType: 'TGT' }),
  ); // also serialises the line ids below
  const dup = await tx.one(
    `SELECT SERNO FROM TARGET_MST WHERE BRNCH = :b AND MNTH = :m AND CUSTM IS NULL
        AND NVL(DOC_STATUS, 'ACTIVE') <> 'CANCELLED' AND ROWNUM = 1`,
    { b: brnch, m: body.month },
  );
  if (dup)
    throw Errors.duplicate(`Month ${body.month} already has target ${dup.SERNO}: change that one`, {
      data: { serno: String(dup.SERNO) },
    });
  await tx.exec(
    `INSERT INTO TARGET_MST (SERNO, WDATE, MNTH, CUSTM, REMRK, QTY, STATS, WORK_DAYS, COMPC, BRNCH,
       DOC_STATUS, ROW_VER, CREATED_BY, CREATED_ON)
     VALUES (:n, :d, :m, NULL, :r, :q, 'Y', :wd, 1, :b, 'ACTIVE', 1, :u, :now)`,
    {
      n: serno,
      d: toDate(body.date),
      m: body.month,
      r: body.remarks ?? null,
      q: total(body.lines),
      wd: body.workDays ?? null,
      b: brnch,
      u: actor.usrid,
      now: actor.now,
    },
  );
  await writeLines(tx, brnch, serno, body.lines);
  await recordAudit(tx, actor.audit, {
    entity: ENTITY,
    key: key(brnch, serno),
    action: 'CREATE',
    brnch,
    newValues: { month: body.month, qty: total(body.lines), customers: body.lines.length },
  });
  return getTarget(tx, brnch, serno);
}

/** PUT /targets/{brnch}/{serno}: header + lines (update or add; never delete). */
export async function updateTarget(tx, actor, brnch, serno, body) {
  const old = await getTarget(tx, brnch, serno, { forUpdate: true });
  if (old.rowVer !== body.rowVer) throw Errors.versionConflict();
  if (old.customerCode)
    throw Errors.invalidState('Legacy per-customer targets are read-only: enter a monthly target');
  if (
    old.incentiveStatus === 'POSTED' ||
    old.incentiveStatus === 'NONE' ||
    old.lines.some((l) => l.incentiveNoteSrlNo)
  )
    throw Errors.rule(
      'BR-INC-03',
      `The incentive of target ${serno} has been paid (to some customers): it cannot change`,
    );
  await check(tx, brnch, body.lines);
  // lock the TGT counter row without moving it: serialises new line ids with createTarget
  await tx.one(
    `SELECT LAST_NO FROM DOC_SEQUENCE WHERE BRNCH = :b AND YEAR = :y AND DOC_TYPE = 'TGT' FOR UPDATE`,
    { b: brnch, y: fiscalYearOf(actor.now) },
  );
  await writeLines(tx, brnch, Number(serno), body.lines);
  const sum = await tx.one(
    'SELECT NVL(SUM(QTY), 0) AS Q FROM TARGET_CUST WHERE BRNCH = :b AND TRG_NO = :n',
    { b: brnch, n: Number(serno) },
  );
  await tx.exec(
    `UPDATE TARGET_MST SET WDATE = :d, REMRK = :r, WORK_DAYS = :wd, QTY = :q, ROW_VER = ROW_VER + 1,
       UPDATED_BY = :u, UPDATED_ON = :now WHERE BRNCH = :b AND SERNO = :n`,
    {
      d: toDate(body.date),
      r: body.remarks ?? null,
      wd: body.workDays ?? null,
      q: sum.Q,
      u: actor.usrid,
      now: actor.now,
      b: brnch,
      n: Number(serno),
    },
  );
  await recordAudit(tx, actor.audit, {
    entity: ENTITY,
    key: key(brnch, serno),
    action: 'UPDATE',
    brnch,
    oldValues: { qty: old.qty },
    newValues: { qty: qtyStr(sum.Q), lines: body.lines.length },
  });
  return getTarget(tx, brnch, serno);
}

/**
 * BR-INC-02: tons of the target month per customer and per city (city legacy code) against the
 * target, addition and special figures. TARGET_ACHIEVEMENT_BASIS (user, 17 Dec 2026): DO = DOs
 * issued in the month (ORDER_DATE), not cancelled — DO_QUANTITY is tons, the city is the DO's
 * destination; INVOICE = invoiced tons (SALES_INVOICE not cancelled, by INVOICE_DATE).
 */
export async function achievement(tx, brnch, serno) {
  const t = await getTarget(tx, brnch, serno);
  if (!t.month) throw Errors.invalidState(`Target ${serno} has no month`);
  const { from, to } = monthRange(t.month);
  const basis =
    (await new SettingsReader(tx).raw(brnch, 'TARGET_ACHIEVEMENT_BASIS')) === 'INVOICE'
      ? 'INVOICE'
      : 'DO';
  const rows =
    basis === 'INVOICE'
      ? await tx.many(
          `SELECT CUSTOMER_CODE, DEST_AREA, TO_CHAR(SUM(QTY_TON)) AS Q FROM SALES_INVOICE
            WHERE BRNCH = :b AND STATUS <> 'CANCELLED'
              AND INVOICE_DATE >= TO_DATE(:f, 'YYYY-MM-DD') AND INVOICE_DATE < TO_DATE(:t, 'YYYY-MM-DD') + 1
            GROUP BY CUSTOMER_CODE, DEST_AREA`,
          { b: brnch, f: from, t: to },
        )
      : await tx.many(
          `SELECT x.CUSTOMER_CODE, x.DEST_AREA, TO_CHAR(SUM(x.Q)) AS Q FROM (
             SELECT d.CUSTOMER_CODE, NVL(g.LEGACY_CODE, d.DEST_AREA) AS DEST_AREA, d.DO_QUANTITY AS Q
               FROM DELIVERY_ORDER d
               LEFT JOIN GEO_HIERARCHY g ON g.BRNCH = d.BRNCH AND g.GEO_CODE = d.DEST_GEO_CODE
              WHERE d.BRNCH = :b AND ${DO_STATUS_SQL} <> 'CANCELLED'
                AND d.ORDER_DATE >= TO_DATE(:f, 'YYYY-MM-DD') AND d.ORDER_DATE < TO_DATE(:t, 'YYYY-MM-DD') + 1
           ) x GROUP BY x.CUSTOMER_CODE, x.DEST_AREA`,
          { b: brnch, f: from, t: to },
        );
  const sheet = await slabSheetOf(tx, brnch, t.month);
  const byCust = new Map();
  const byArea = new Map();
  for (const r of rows) {
    byCust.set(r.CUSTOMER_CODE, dec(byCust.get(r.CUSTOMER_CODE) ?? 0).plus(dec(r.Q)));
    const k = `${r.CUSTOMER_CODE}|${r.DEST_AREA ?? ''}`;
    byArea.set(k, dec(byArea.get(k) ?? 0).plus(dec(r.Q)));
  }
  const lines = t.lines.map((l) => {
    const inv = qtyStr(byCust.get(l.customerCode) ?? 0);
    return {
      customerCode: l.customerCode,
      customerName: l.customerName,
      qty: l.qty,
      additionQty: l.additionQty,
      specialQty: l.specialQty,
      achievedTon: inv,
      pct: achievementPct(inv, l.qty),
      pctAddition: l.additionQty ? achievementPct(inv, l.additionQty) : null,
      pctSpecial: l.specialQty ? achievementPct(inv, l.specialQty) : null,
      incentive: slabIncentive({ ...l, achievedTon: inv }, sheet?.slabs ?? []), // BR-INC-06, so far
      incentivePaid: l.incentivePaid,
      incentiveNoteSrlNo: l.incentiveNoteSrlNo,
      areas: l.areas.map((a) => {
        const ai = qtyStr(byArea.get(`${l.customerCode}|${a.areaCd}`) ?? 0);
        return {
          areaCd: a.areaCd,
          cityName: a.cityName,
          qty: a.qty,
          achievedTon: ai,
          pct: achievementPct(ai, a.qty),
        };
      }),
    };
  });
  const tgt = lines.reduce((s, l) => s.plus(dec(l.qty)), dec(0));
  const inv = lines.reduce((s, l) => s.plus(dec(l.achievedTon)), dec(0));
  return {
    serno: t.serno,
    month: t.month,
    basis,
    from,
    to,
    qty: qtyStr(tgt),
    achievedTon: qtyStr(inv),
    pct: achievementPct(inv, tgt),
    slabSheet: sheet?.percId ?? null,
    incentive: moneyStr(lines.reduce((s, l) => s.plus(dec(l.incentive.amount)), dec(0))),
    incentiveStatus: t.incentiveStatus,
    incentiveRunOn: t.incentiveRunOn,
    incentiveError: t.incentiveError,
    lines,
  };
}

// ---- target incentive (BR-INC-06) ----

const MONTHS = 'Jan Feb Mar Apr May Jun Jul Aug Sep Oct Nov Dec'.split(' ');
const monthLabel = (m) => `${MONTHS[Number(m.slice(4, 6)) - 1]}-${m.slice(0, 4)}`;
export const incentiveTag = (serno) => `TGT ${serno}`;

/**
 * BR-INC-06: once the target month is over, post one credit note per SELECTED customer (user
 * 21 Dec 2026: Accounts ticks the customers; `customers` null = all that earned) that earned an
 * incentive (slab rate × tons achieved, per target reached, added together) to both ledgers at once,
 * and close the target (INC_STATUS POSTED, or NONE when nobody earned anything). Runs once
 * (BR-INC-03); a FAILED run may be run again.
 */
export async function runIncentive(tx, actor, brnch, serno, customers = null) {
  const t = await getTarget(tx, brnch, serno, { forUpdate: true });
  if (t.customerCode) throw Errors.invalidState('Legacy per-customer targets have no incentive');
  if (!t.createdOn)
    throw Errors.invalidState(
      `Target ${serno} came from the old system: its incentive was paid there`,
    );
  if (t.status === 'CANCELLED') throw Errors.invalidState(`Target ${serno} is cancelled`);
  if (t.incentiveStatus === 'POSTED' || t.incentiveStatus === 'NONE')
    throw Errors.rule(
      'BR-INC-03',
      `The incentive of target ${serno} was worked out on ${t.incentiveRunOn}`,
    );
  const today = businessDate(actor.now);
  const ach = await achievement(tx, brnch, serno);
  if (today <= ach.to)
    throw Errors.rule(
      'BR-INC-06',
      `Month ${t.month} is not over yet: the incentive is worked out after ${ach.to}`,
    );
  if (!ach.slabSheet)
    throw Errors.rule(
      'BR-INC-06',
      `Month ${t.month} has no slab sheet: enter one under Targets › Slab sheets`,
    );
  const noteType = (await new SettingsReader(tx).get(brnch, 'NOTE_TYPE_TARGET_INC')) ?? '010';
  const label = monthLabel(t.month);
  const paid = [];
  const pick = customers ? new Set(customers) : null;
  if (pick)
    for (const c of pick) {
      const l = ach.lines.find((x) => x.customerCode === c);
      if (!l) throw Errors.rule('BR-INC-06', `Customer ${c} is not on target ${serno}`);
      if (l.incentiveNoteSrlNo)
        throw Errors.rule('BR-INC-03', `Customer ${c} was paid (CN ${l.incentiveNoteSrlNo})`);
      if (!dec(l.incentive.amount).gt(0))
        throw Errors.rule('BR-INC-06', `Customer ${c} has not earned an incentive`);
    }
  for (const l of ach.lines) {
    if (l.incentiveNoteSrlNo || (pick && !pick.has(l.customerCode))) continue;
    const amount = dec(l.incentive.amount);
    let srl = null;
    if (amount.gt(0)) {
      const note = await createNote(
        tx,
        actor,
        brnch,
        {
          kind: 'C',
          noteType,
          date: today,
          customerCode: l.customerCode,
          remarks: `Target incentive ${label} (target ${serno}, slab sheet ${ach.slabSheet}): ${l.achievedTon} t achieved`,
          lines: l.incentive.tiers.map((x) => ({
            particular:
              `${INCENTIVE_TIERS[x.tier]} ${x.slabPct}% ${label} ${qtyStr(l.achievedTon)}t @${x.rate}`.slice(
                0,
                60,
              ),
            amount: x.amount,
          })),
          targetQty: l.achievedTon,
        },
        { sourceRun: incentiveTag(serno) },
      );
      await postAtOnce(tx, actor, brnch, 'C', note.srlNo);
      srl = Number(note.srlNo);
      paid.push({
        customerCode: l.customerCode,
        amount: l.incentive.amount,
        noteSrlNo: note.srlNo,
      });
    }
    await tx.exec(
      `UPDATE TARGET_CUST SET INC_AMOUNT = :a, INC_NOTE_SRL = :s
        WHERE BRNCH = :b AND TRG_NO = :n AND CUST_ID = :c`,
      { a: l.incentive.amount, s: srl, b: brnch, n: Number(serno), c: l.customerCode },
    );
  }
  // closed when every customer that earned is paid (NONE: nobody earned); else still open
  const after = await achievement(tx, brnch, serno);
  const earning = after.lines.filter((l) => dec(l.incentive.amount).gt(0));
  const status = !earning.length
    ? 'NONE'
    : earning.every((l) => l.incentiveNoteSrlNo)
      ? 'POSTED'
      : null;
  await tx.exec(
    `UPDATE TARGET_MST SET INC_STATUS = :st, INC_RUN_ON = :now, INC_RUN_BY = :u, INC_ERROR = NULL,
       ROW_VER = ROW_VER + 1 WHERE BRNCH = :b AND SERNO = :n`,
    { st: status, now: actor.now, u: actor.usrid.slice(0, 20), b: brnch, n: Number(serno) },
  );
  await recordAudit(tx, actor.audit, {
    entity: ENTITY,
    key: key(brnch, serno),
    action: 'INCENTIVE',
    brnch,
    newValues: { status, noteType, basis: ach.basis, slabSheet: ach.slabSheet, paid },
  });
  return achievement(tx, brnch, serno);
}

/**
 * BR-INC-06 (user 21 Dec 2026): every customer with a monthly target (entered in this system) whose
 * month falls in the date range, with the incentive earned and whether it was paid.
 * @param {{ branches: number[], dateFrom: string, dateTo: string, now: Date }} o
 */
export async function incentiveList(tx, o) {
  const bf = branchFilter('t.BRNCH', o.branches);
  const rows = await tx.many(
    `SELECT t.BRNCH, t.SERNO FROM TARGET_MST t
      WHERE ${bf.sql} AND t.CUSTM IS NULL AND t.CREATED_ON IS NOT NULL
        AND NVL(t.DOC_STATUS, 'ACTIVE') <> 'CANCELLED' AND REGEXP_LIKE(t.MNTH, '^[0-9]{6}$')
        AND t.MNTH BETWEEN :mf AND :mt
      ORDER BY t.MNTH, t.BRNCH, t.SERNO`,
    {
      ...bf.binds,
      mf: o.dateFrom.slice(0, 7).replace('-', ''),
      mt: o.dateTo.slice(0, 7).replace('-', ''),
    },
  );
  const today = businessDate(o.now);
  const items = [];
  for (const r of rows) {
    const brnch = Number(r.BRNCH);
    const ach = await achievement(tx, brnch, String(r.SERNO));
    for (const l of ach.lines)
      items.push({
        brnch,
        serno: String(r.SERNO),
        month: ach.month,
        monthOver: today > ach.to,
        slabSheet: ach.slabSheet,
        customerCode: l.customerCode,
        customerName: l.customerName ?? null,
        qty: l.qty,
        achievedTon: l.achievedTon,
        pct: l.pct,
        amount: l.incentiveNoteSrlNo ? l.incentivePaid : l.incentive.amount,
        noteSrlNo: l.incentiveNoteSrlNo ?? null,
      });
  }
  return { items };
}

/** BR-INC-06: pay the selected target customers — grouped per target, one credit note each. */
export async function payIncentives(tx, actor, picks) {
  const byTarget = new Map();
  for (const p of picks) {
    const k = `${p.brnch}|${p.serno}`;
    byTarget.set(k, [...(byTarget.get(k) ?? []), p.customerCode]);
  }
  let notes = 0;
  for (const [k, customers] of byTarget) {
    const [brnch, serno] = k.split('|');
    await runIncentive(
      tx,
      { ...actor, audit: { ...actor.audit, brnch: Number(brnch) } },
      Number(brnch),
      serno,
      customers,
    );
    notes += customers.length;
  }
  return { notes };
}

/**
 * Worker housekeeping (BR-INC-06): run the incentive of every monthly target whose month is over,
 * that was entered in this system, whose month has a slab sheet with a rate and that has not been
 * worked out. Each target in its own transaction; a
 * failure is kept on the target (INC_STATUS FAILED, INC_ERROR) and not retried automatically —
 * Accounts › Targets can run it again.
 * @param {{ withTx: Function, read: Function }} db
 * @param {{ now: Date, log?: { info: Function, error: Function } }} o
 */
export async function runDueIncentives(db, { now, log }) {
  const ctx = (action) => ({ usrid: 'worker', action });
  const cur = businessDate(now).slice(0, 7).replace('-', '');
  const due = await db.read(
    (tx) =>
      tx.many(
        `SELECT t.BRNCH, t.SERNO FROM TARGET_MST t
          WHERE t.CUSTM IS NULL AND NVL(t.DOC_STATUS, 'ACTIVE') <> 'CANCELLED' AND t.INC_STATUS IS NULL
            AND t.CREATED_ON IS NOT NULL
            AND REGEXP_LIKE(t.MNTH, '^[0-9]{6}$') AND t.MNTH < :cur
            AND EXISTS (SELECT 1 FROM TARGET_PERC_MST m JOIN TARGET_PERC_DTL d
                  ON d.BRNCH = m.BRNCH AND d.PERC_ID = m.PERC_ID
                WHERE m.BRNCH = t.BRNCH AND m.TAR_MNTH = t.MNTH
                  AND (NVL(d.AMOUNT, 0) > 0 OR NVL(d.SPECIAL_AMOUNT, 0) > 0 OR NVL(d.ADDITION_AMOUNT, 0) > 0))
          ORDER BY t.MNTH, t.BRNCH`,
        { cur },
      ),
    ctx('targets.incentive.due'),
  );
  const done = [];
  for (const r of due) {
    const brnch = Number(r.BRNCH);
    const serno = String(r.SERNO);
    const actor = { usrid: 'worker', now, audit: { usrid: 'worker', brnch } };
    try {
      const a = await db.withTx(
        (tx) => runIncentive(tx, actor, brnch, serno),
        ctx('targets.incentive.run'),
      );
      log?.info({ brnch, serno, incentive: a.incentive }, 'target incentive');
      done.push({ brnch, serno, ok: true });
    } catch (err) {
      log?.error({ err, brnch, serno }, 'target incentive failed');
      await db.withTx(
        (tx) =>
          tx.exec(
            `UPDATE TARGET_MST SET INC_STATUS = 'FAILED', INC_RUN_ON = :now, INC_RUN_BY = 'worker',
               INC_ERROR = :e WHERE BRNCH = :b AND SERNO = :n AND INC_STATUS IS NULL`,
            { now, e: String(err.message).slice(0, 400), b: brnch, n: Number(serno) },
          ),
        ctx('targets.incentive.failed'),
      );
      done.push({ brnch, serno, ok: false });
    }
  }
  return done;
}

// ---- slab sheets ----

/** BR-INC-06: the slab sheet of a target month (the latest entered), or null. */
async function slabSheetOf(tx, brnch, month) {
  const h = await tx.one(
    `SELECT MAX(PERC_ID) AS ID FROM TARGET_PERC_MST WHERE BRNCH = :b AND TAR_MNTH = :m`,
    { b: brnch, m: month },
  );
  if (!h || h.ID === null) return null;
  const dtl = await tx.many(
    `SELECT TAR_PERC, AMOUNT, TAR_PERC_1, TAR_PERC_2, AMOUNT_2, SEPCIAL_TAR_PERC, SPECIAL_AMOUNT,
            ADDITION_TAR_PERC, ADDITION_AMOUNT
       FROM TARGET_PERC_DTL WHERE BRNCH = :b AND PERC_ID = :id`,
    { b: brnch, id: h.ID },
  );
  return { percId: String(h.ID), slabs: dtl.flatMap(slabsOfRow) };
}

/** Slab sheets of a branch, newest first (TARGET_PERC_MST/DTL). */
export async function listSlabSheets(tx, brnch) {
  const heads = await tx.many(
    `SELECT PERC_ID, TO_CHAR(MNTH, 'YYYY-MM-DD') AS D, REMARKS, TAR_MNTH FROM TARGET_PERC_MST
      WHERE BRNCH = :b ORDER BY TAR_MNTH DESC NULLS LAST, PERC_ID DESC`,
    { b: brnch },
  );
  const dtl = await tx.many(
    `SELECT PERC_ID, TAR_PERC, AMOUNT, TAR_PERC_1, TAR_PERC_2, AMOUNT_2, SEPCIAL_TAR_PERC,
            SPECIAL_AMOUNT, ADDITION_TAR_PERC, ADDITION_AMOUNT
       FROM TARGET_PERC_DTL WHERE BRNCH = :b ORDER BY PERC_ID, TAR_PERC`,
    { b: brnch },
  );
  return heads.map((h) => ({
    percId: String(h.PERC_ID),
    date: h.D ?? null,
    month: h.TAR_MNTH ?? null,
    remarks: h.REMARKS ?? null,
    slabs: dtl.filter((d) => String(d.PERC_ID) === String(h.PERC_ID)).flatMap(slabsOfRow),
  }));
}

/** POST /targets/slabs: one slab sheet; each slab a TARGET_PERC_DTL row of its kind. */
export async function createSlabSheet(tx, actor, brnch, body) {
  // BR-INC-03: a month whose incentive has been worked out keeps the sheet it was paid on
  const done = await tx.one(
    `SELECT SERNO FROM TARGET_MST WHERE BRNCH = :b AND MNTH = :m AND INC_STATUS IN ('POSTED', 'NONE')
        AND ROWNUM = 1`,
    { b: brnch, m: body.month },
  );
  if (done)
    throw Errors.rule(
      'BR-INC-03',
      `The incentive of month ${body.month} (target ${done.SERNO}) has been worked out: its slab sheet cannot change`,
    );
  const id = Number(await nextNumber(tx, { brnch, year: fiscalYearOf(actor.now), docType: 'TPC' }));
  await tx.exec(
    `INSERT INTO TARGET_PERC_MST (PERC_ID, MNTH, REMARKS, TAR_MNTH, COMPC, BRNCH)
     VALUES (:id, :d, :r, :m, 1, :b)`,
    { id, d: toDate(body.date), r: body.remarks ?? null, m: body.month, b: brnch },
  );
  const COLS_BY_KIND = {
    NORMAL: ['TAR_PERC', 'AMOUNT'],
    SPECIAL: ['SEPCIAL_TAR_PERC', 'SPECIAL_AMOUNT'],
    ADDITION: ['ADDITION_TAR_PERC', 'ADDITION_AMOUNT'],
  };
  for (const s of body.slabs) {
    const [pc, ac] = COLS_BY_KIND[s.kind]; // column names from the allow-list above
    await tx.exec(
      `INSERT INTO TARGET_PERC_DTL (PERC_ID, ${pc}, ${ac}, COMPC, BRNCH) VALUES (:id, :p, :a, 1, :b)`,
      { id, p: s.pct, a: s.amount, b: brnch },
    );
  }
  await recordAudit(tx, actor.audit, {
    entity: 'TARGET_PERC_MST',
    key: key(brnch, id),
    action: 'CREATE',
    brnch,
    newValues: body,
  });
  // BR-INC-06: a slab sheet only pays on a target of the same month — warn when there is none
  const target = await tx.one(
    `SELECT SERNO FROM TARGET_MST WHERE BRNCH = :b AND MNTH = :m AND NVL(DOC_STATUS, 'ACTIVE') <> 'CANCELLED'
        AND ROWNUM = 1`,
    { b: brnch, m: body.month },
  );
  const sheet = (await listSlabSheets(tx, brnch)).find((x) => x.percId === String(id));
  return {
    ...sheet,
    warning: target
      ? null
      : `No target exists for month ${body.month} yet: this slab sheet pays nothing until a target of that month is entered`,
  };
}
