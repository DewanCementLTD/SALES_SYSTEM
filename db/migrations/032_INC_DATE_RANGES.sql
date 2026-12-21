-- =====================================================================
--  migrations/032_INC_DATE_RANGES.sql  (BR-INC-07, BR-INC-09, user 21 Dec 2026)
--  Collection incentive: paid for a date range chosen by Accounts (not only a Monday – Sunday week):
--  COLL_WEEK_PAID.DATE_TO = end of the range (WEEK_FROM = its start; rows before = the week's Sunday).
--  Deal incentive: a deal sheet is valid from – to (a deal runs for a set time, not a calendar month):
--  DEAL_INC_SHEET.VALID_FROM / VALID_TO (MNTH = month of VALID_FROM; older sheets = their month).
--  Oracle 11g compatible; nothing dropped.
-- =====================================================================

ALTER TABLE COLL_WEEK_PAID ADD (DATE_TO DATE);
UPDATE COLL_WEEK_PAID SET DATE_TO = WEEK_FROM + 6 WHERE DATE_TO IS NULL;

ALTER TABLE DEAL_INC_SHEET ADD (VALID_FROM DATE, VALID_TO DATE);
UPDATE DEAL_INC_SHEET SET VALID_FROM = TO_DATE(MNTH || '01', 'YYYYMMDD'), VALID_TO = LAST_DAY(TO_DATE(MNTH || '01', 'YYYYMMDD')) WHERE VALID_FROM IS NULL;
