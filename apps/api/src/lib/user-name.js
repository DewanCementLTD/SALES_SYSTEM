// Display name of a user id for prints ("Prepared by"): the new-system user (APP_USER.FULL_NAME),
// else the legacy user of the branch (SEC_USERNAME.DESCR, e.g. SJ = SHAHID JAMIL), else the id.

/**
 * @param {{ one: Function }} tx
 * @param {number} brnch
 * @param {string|null|undefined} usrid
 * @returns {Promise<string|null>}
 */
export async function userDisplayName(tx, brnch, usrid) {
  if (!usrid) return null;
  const r = await tx.one(
    `SELECT NVL((SELECT MIN(FULL_NAME) FROM APP_USER WHERE UPPER(USRID) = UPPER(:u)),
       (SELECT MIN(DESCR) FROM SEC_USERNAME WHERE BRNCH = :b AND USRID = :u)) AS NAME FROM DUAL`,
    { u: usrid, b: brnch },
  );
  return r?.NAME ?? usrid;
}
