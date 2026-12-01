// Permit quantities after adjustments (BR-PMT-06, decision 1 Dec 2026): an adjustment never
// changes the issued rows; it is a PMT-A document in PERMIT_ADJ_CITY holding the signed change.
// Legacy adjustment rows (ADJ_NO NULL) are history only, so they are not added.
// Fragments take the alias of a PERMIT_DTL_CITY (`d`) or PERMIT_MST_CITY (`m`) row.

const adjSum = (col, where) =>
  `NVL((SELECT SUM(x.${col}) FROM PERMIT_ADJ_CITY x WHERE ${where} AND x.ADJ_NO IS NOT NULL), 0)`;

/** Current quantity of an area line. */
export const lineQtySql = (d = 'd') =>
  `(NVL(${d}.QTY, 0) + ${adjSum('QTY', `x.BRNCH = ${d}.BRNCH AND x.LNKNO = ${d}.LNKNO`)})`;

/** Current amount of an area line. */
export const lineAmountSql = (d = 'd') =>
  `(NVL(${d}.AMOUNT, 0) + ${adjSum('AMOUNT', `x.BRNCH = ${d}.BRNCH AND x.LNKNO = ${d}.LNKNO`)})`;

/** Current quantity of a permit. */
export const permitQtySql = (m = 'm') =>
  `(${m}.QTY + ${adjSum('QTY', `x.BRNCH = ${m}.BRNCH AND x.PERMIT_NO = ${m}.PERMIT_NO`)})`;

/** Current value of a permit. */
export const permitValueSql = (m = 'm') =>
  `(${m}.PERMIT_VALUE + ${adjSum('AMOUNT', `x.BRNCH = ${m}.BRNCH AND x.PERMIT_NO = ${m}.PERMIT_NO`)})`;
