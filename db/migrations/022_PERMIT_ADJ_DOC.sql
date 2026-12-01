-- =====================================================================
--  migrations/022_PERMIT_ADJ_DOC.sql  (BR-PMT-06, user decision 1 Dec 2026)
--  A permit adjustment no longer changes the issued permit rows (PERMIT_MST_CITY /
--  PERMIT_DTL_CITY). Each adjustment is its own document in PERMIT_ADJ_CITY with the number
--  PMT-A <n>.<branch> from DOC_SEQUENCE 'PMT-A'; QTY / AMOUNT hold the signed change.
--  Current quantity of an area = PERMIT_DTL_CITY.QTY + SUM(adjustments with ADJ_NO).
--  Legacy rows (ADJ_NO NULL) are history only: legacy permit rows already carry their result.
--  Oracle 11g compatible.
-- =====================================================================

ALTER TABLE PERMIT_ADJ_CITY ADD (ADJ_NO NUMBER(10), ADJ_YEAR NUMBER(4), REASON VARCHAR2(500), CREATED_BY VARCHAR2(20), CREATED_ON DATE);

CREATE INDEX IX_PERMIT_ADJ_LNK ON PERMIT_ADJ_CITY (BRNCH, LNKNO);

INSERT INTO DOC_SEQUENCE (BRNCH, YEAR, DOC_TYPE, LAST_NO, COMPC) SELECT s.BRNCH, s.YEAR, 'PMT-A', 0, s.COMPC FROM DOC_SEQUENCE s WHERE s.DOC_TYPE = 'PMT' AND NOT EXISTS (SELECT 1 FROM DOC_SEQUENCE x WHERE x.BRNCH = s.BRNCH AND x.YEAR = s.YEAR AND x.DOC_TYPE = 'PMT-A');
