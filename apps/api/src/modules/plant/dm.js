// Permit route: Delivery Memo (BUSINESS_RULES BR-DC-01, BR-GATE-03/06, BR-PMT-05; TASKS P3-04…06).
// One FH_DELIVERY_MEMO row per permit area line on the truck, issued at gate-in.
//
// Column mapping, as the legacy Karachi memos have it (SCLKHI.FH_DELIVERY_MEMO, 77,331 rows to
// Nov 2024: one memo per permit area line per truck, trucks share COMP_NO):
// - DM_NO      DOC_SEQUENCE 'DM', one number per memo (legacy: one running series).
// - DOC_NO     YYYYMMDD + 3-digit serial of the day and branch, per memo (legacy 20241128030).
// - DC_TYPE    'DM' (every legacy row). The gate pass shows DC_TYPE 'DM' and its first DM number.
// - INVOICE_NO 0 until the invoice (legacy rows hold 0 too); INVOICE_DATE = memo date until then.
// - RETAIL_PRICE / RATE_PERMIT = the permit area rate; QUANTITY = planned tons.
// - BILTY is a NUMBER: written only when the bilty is all digits (GATE_PASS keeps the text).
// Line state is read from the row: CANCEL_CODE 'Y' → CANCELLED, INVOICE_ID → INVOICED,
// ALLOC_NET_KG → WEIGHED, else ISSUED.
import { businessDate, dec, overPlanProblem, plannedOf } from '@dcl/shared';
import { Errors } from '../../lib/errors.js';
import { nextNumber } from '../numbering/service.js';
import { getPermit } from '../permits/service.js';
import { AREA_DOC_NAME_SQL } from '../pricing/rate-sheets.js';
import { lineQtySql } from '../permits/sql.js';

export const DM_DC_TYPE = 'DM';
const OPEN_PERMIT = ['ISSUED', 'PARTLY_DISPATCHED'];

const LINE_STATUS_SQL = `CASE WHEN m.CANCEL_CODE = 'Y' THEN 'CANCELLED'
  WHEN m.INVOICE_ID IS NOT NULL THEN 'INVOICED'
  WHEN m.ALLOC_NET_KG IS NOT NULL THEN 'WEIGHED' ELSE 'ISSUED' END`;

/** Delivery-memo lines of a permit-route gate pass, in DM order. */
export async function dmLines(tx, gp) {
  const rows = await tx.many(
    `SELECT m.DM_NO, TO_CHAR(m.PERMIT_NO) AS PERMIT_NO, m.LNKNO, m.AREA_CODE,
            ${AREA_DOC_NAME_SQL.replaceAll('d.AREA_DOC', 'm.AREA_CODE').replaceAll('d.', 'm.')} AS AREA_NAME,
            m.PRODUCT_CODE, m.PLANNED_BAGS, m.PLANNED_TON, m.ALLOC_NET_KG, m.INVOICE_ID,
            ${LINE_STATUS_SQL} AS LINE_STATUS
       FROM FH_DELIVERY_MEMO m
      WHERE m.BRNCH = :b AND m.GP_ID = :g
      ORDER BY m.DM_NO`,
    { b: gp.brnch, g: gp.gpId },
  );
  return rows.map((l, i) => ({
    srNo: i + 1,
    doType: null,
    doNo: null,
    ocNo: null,
    dmNo: String(l.DM_NO),
    permitNo: l.PERMIT_NO,
    lnkno: Number(l.LNKNO),
    areaDoc: l.AREA_CODE === null ? null : String(l.AREA_CODE),
    areaName: l.AREA_NAME ?? null,
    productCode: l.PRODUCT_CODE ?? null,
    plannedBags: l.PLANNED_BAGS === null ? null : Number(l.PLANNED_BAGS),
    plannedTon: dec(l.PLANNED_TON ?? 0).toFixed(3),
    allocNetKg: l.ALLOC_NET_KG === null ? null : Number(l.ALLOC_NET_KG),
    status: l.LINE_STATUS,
    invoiceId: l.INVOICE_ID === null ? null : Number(l.INVOICE_ID),
  }));
}

/** Tons of an area already planned on trucks that are not invoiced or cancelled yet. */
async function openPlannedTon(tx, brnch, lnkno) {
  const r = await tx.one(
    `SELECT NVL(SUM(m.PLANNED_TON), 0) AS T FROM FH_DELIVERY_MEMO m
      WHERE m.BRNCH = :b AND m.LNKNO = :l AND NVL(m.CANCEL_CODE, 'N') <> 'Y' AND m.INVOICE_ID IS NULL`,
    { b: brnch, l: lnkno },
  );
  return dec(r.T ?? 0);
}

/**
 * Checked permit lines of a gate-in: permits open and locked, area open, planned ≤ balance
 * (BR-PMT-05 + tolerance), one customer and product (BR-GATE-03).
 */
export async function permitLines(tx, brnch, body, toleranceKg) {
  const seen = new Set();
  const permits = new Map();
  const lines = [];
  for (const d of body.docs) {
    const permitNo = String(d.permitNo);
    const key = `${permitNo}|${d.lnkno}`;
    if (seen.has(key)) throw Errors.validation(`Permit ${permitNo} area line is listed twice`);
    seen.add(key);
    if (!permits.has(permitNo))
      permits.set(permitNo, await getPermit(tx, brnch, permitNo, { forUpdate: true }));
    const p = permits.get(permitNo);
    if (!OPEN_PERMIT.includes(p.status))
      throw Errors.rule('BR-QR-02', `Permit ${p.permitNo} is ${p.status.toLowerCase()}`);
    const a = p.areas.find((x) => x.lnkno === d.lnkno);
    if (!a) throw Errors.validation(`Permit ${p.permitNo} has no area line ${d.lnkno}`);
    if (a.status === 'CANCELLED')
      throw Errors.rule('BR-PMT-05', `Permit ${p.permitNo}: area ${a.areaDoc} is cancelled`);
    const plan = plannedOf(d, body.packingType);
    const left = dec(a.balanceTon).minus(await openPlannedTon(tx, brnch, a.lnkno));
    const over = overPlanProblem(
      plan.plannedTon,
      left.isNegative() ? '0' : left.toFixed(3),
      toleranceKg,
    );
    if (over)
      throw Errors.rule(
        'BR-PMT-05',
        `Permit ${p.permitNo} area ${a.areaName ?? a.areaDoc}: ${over}`,
      );
    lines.push({ p, a, plan });
  }
  return lines;
}

/**
 * Writes the delivery memos of a new gate pass. Returns the first DM number and all of them.
 * @param {{ usrid: string, now: Date }} actor
 */
export async function insertMemos(
  tx,
  actor,
  { brnch, year, today, gpId, body, lines, transpName },
) {
  const c = await tx.one(
    `SELECT SALES_TAX_TYPE, SALES_TAX_NO FROM CUSTOMER_INFO WHERE BRNCH = :b AND CUSTOMER_CODE = :c`,
    { b: brnch, c: lines[0].p.customerCode },
  );
  const nos = [];
  for (let i = 0; i < lines.length; i += 1)
    nos.push(Number(await nextNumber(tx, { brnch, year, docType: 'DM' })));
  // DOC_NO: YYYYMMDDnnn, next serial of the day (the DM counter row above is locked, so serial)
  const day = Number(businessDate(today).replaceAll('-', ''));
  const last = await tx.one(
    `SELECT NVL(MAX(DOC_NO), 0) AS D FROM FH_DELIVERY_MEMO
      WHERE BRNCH = :b AND DOC_NO >= :lo AND DOC_NO < :hi`,
    { b: brnch, lo: day * 1000, hi: (day + 1) * 1000 },
  );
  let docNo = Math.max(Number(last.D), day * 1000);
  const bilty = body.biltyNo && /^\d{1,15}$/.test(body.biltyNo) ? Number(body.biltyNo) : null;
  for (let i = 0; i < lines.length; i += 1) {
    const { p, a, plan } = lines[i];
    await tx.exec(
      `INSERT INTO FH_DELIVERY_MEMO (DM_NO, DM_DATE, DOC_NO, CUSTOMER_CODE, PRODUCT_CODE, DC_TYPE,
         SALES_TAX_TYPE, SALES_TAX_NO, QUANTITY, RETAIL_PRICE, AREA_CODE, PACKING_TYPE, CANCEL_CODE,
         VEHICLE_NO, TRANSP_CODE, INVOICE_NO, INVOICE_DATE, ENTER_BY, ENTER_DATE, YEAR, POST, PERMIT_NO,
         CITY_CD, TRANSP_NAME, DC_DATE, BILTY, REPORTING_TIME, LNKNO, RATE_PERMIT, QTY_BAG, GP_ID,
         PLANNED_BAGS, PLANNED_TON, COMPC, BRNCH)
       VALUES (:dm, :d, :doc, :c, :p, :t, :stt, :stn, :q, :rate, :area, :pk, 'N', :v10, :tc, 0, :d,
         :u10, :now, :y, 'N', :pmt, :city, :tn, :d, :bl, :rt, :l, :rate, :bags, :gp, :bags, :pt, 1, :b)`,
      {
        dm: nos[i],
        d: today,
        doc: (docNo += 1),
        c: p.customerCode,
        p: p.productCode,
        t: DM_DC_TYPE,
        stt: c?.SALES_TAX_TYPE ?? 'U',
        stn: c?.SALES_TAX_NO ?? null,
        q: dec(plan.plannedTon).toFixed(2),
        rate: a.rate,
        area: String(a.areaDoc ?? '').slice(0, 8) || null,
        pk: body.packingType,
        v10: body.vehicleNo.slice(0, 10), // legacy column is 10 wide; GATE_PASS keeps the full number
        tc: body.transpCode,
        u10: actor.usrid.slice(0, 10),
        now: actor.now,
        y: year,
        pmt: p.permitNo,
        city: a.areaDoc && /^\d+$/.test(a.areaDoc) ? Number(a.areaDoc) : null,
        tn: transpName ? transpName.slice(0, 60) : null,
        bl: bilty,
        rt: body.reportingTime ? body.reportingTime.slice(0, 20) : null,
        l: a.lnkno,
        bags: plan.plannedBags,
        gp: gpId,
        pt: plan.plannedTon,
        b: brnch,
      },
    );
  }
  return { firstDmNo: nos[0], dmNos: nos.map(String) };
}

/** BR-WGT-04/06: weights and the allocated net on each memo. */
export async function weighMemos(tx, gp, parts, grossKg) {
  for (let i = 0; i < gp.lines.length; i += 1) {
    await tx.exec(
      `UPDATE FH_DELIVERY_MEMO SET ALLOC_NET_KG = :kg, QTY_VERIFIED = :t, W_TARE = :tare, WT_GROSS = :g
        WHERE BRNCH = :b AND DM_NO = :n`,
      {
        kg: parts[i],
        t: dec(parts[i]).dividedBy(1000).toFixed(2),
        tare: gp.tareKg,
        g: grossKg,
        b: gp.brnch,
        n: gp.lines[i].dmNo,
      },
    );
  }
}

/** Abort / cancel: every memo of the gate pass CANCELLED (numbers stay used). */
export async function cancelMemos(tx, gp, reason) {
  await tx.exec(
    `UPDATE FH_DELIVERY_MEMO SET CANCEL_CODE = 'Y', REMARKS = :r WHERE BRNCH = :b AND GP_ID = :g`,
    { r: `Cancelled: ${reason}`.slice(0, 100), b: gp.brnch, g: gp.gpId },
  );
}

/**
 * BR-PMT-05 / BR-INV-01: add (or, on a DC cancel, take back) dispatched tons on a permit area and
 * move the permit to PARTLY_DISPATCHED / DISPATCHED (or back to ISSUED).
 */
export async function addDispatched(tx, actor, brnch, permitNo, lnkno, qtyTon) {
  await tx.exec(
    `UPDATE PERMIT_DTL_CITY SET DISPATCHED_TON = GREATEST(NVL(DISPATCHED_TON, 0) + :q, 0),
       ROW_VER = NVL(ROW_VER, 0) + 1
      WHERE BRNCH = :b AND PERMIT_NO = :n AND LNKNO = :l`,
    { q: dec(qtyTon).toFixed(3), b: brnch, n: permitNo, l: lnkno },
  );
  const r = await tx.one(
    `SELECT NVL(SUM(GREATEST(${lineQtySql()} - NVL(d.DISPATCHED_TON, 0), 0)), 0) AS LEFT_TON,
            NVL(SUM(NVL(d.DISPATCHED_TON, 0)), 0) AS DISP_TON
       FROM PERMIT_DTL_CITY d
      WHERE d.BRNCH = :b AND d.PERMIT_NO = :n AND NVL(d.AREA_STATUS, 'OPEN') <> 'CANCELLED'`,
    { b: brnch, n: permitNo },
  );
  let status = 'ISSUED';
  if (dec(r.DISP_TON ?? 0).gt(0))
    status = dec(r.LEFT_TON ?? 0).lte(0) ? 'DISPATCHED' : 'PARTLY_DISPATCHED';
  await tx.exec(
    `UPDATE PERMIT_MST_CITY SET DOC_STATUS = :st, ROW_VER = NVL(ROW_VER, 0) + 1, UPDATED_BY = :u,
       UPDATED_ON = :now
      WHERE BRNCH = :b AND PERMIT_NO = :n AND NVL(DOC_STATUS, 'ISSUED') IN ('ISSUED', 'PARTLY_DISPATCHED', 'DISPATCHED')`,
    { st: status, u: actor.usrid, now: actor.now, b: brnch, n: permitNo },
  );
}

/** Rate, product and permit of each memo for the invoice (checked before any write). */
export async function invoiceSources(tx, gp) {
  const permits = new Map();
  const out = [];
  for (const l of gp.lines) {
    if (!permits.has(l.permitNo))
      permits.set(l.permitNo, await getPermit(tx, gp.brnch, l.permitNo, { forUpdate: true }));
    const p = permits.get(l.permitNo);
    if (p.status === 'CANCELLED')
      throw Errors.rule('BR-INV-01', `Permit ${p.permitNo} is cancelled: it cannot be invoiced`);
    const a = p.areas.find((x) => x.lnkno === l.lnkno);
    if (!a) throw Errors.rule('BR-INV-01', `Permit ${p.permitNo} has no area line ${l.lnkno}`);
    if (!dec(a.rate).gt(0))
      throw Errors.rule('BR-INV-01', `Permit ${p.permitNo} area ${a.areaDoc} has no rate`);
    out.push({ line: l, permit: p, area: a, productCode: p.productCode, rate: a.rate });
  }
  return out;
}
