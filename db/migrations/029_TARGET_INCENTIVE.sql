-- =====================================================================
--  migrations/029_TARGET_INCENTIVE.sql  (BR-INC-02 / BR-INC-06, user 17 Dec 2026)
--  Monthly target incentive: each customer line of a target carries three rates in Rs per ton —
--  normal, addition and special. After the month ends the worker pays, for every target of the
--  line reached (achieved ≥ target qty), rate × all tons achieved in the month, the tiers added
--  together, as one posted credit note per customer (TARGET_CUST.INC_AMOUNT / INC_NOTE_SRL).
--  TARGET_MST.INC_STATUS: NULL not run yet, POSTED, NONE (nothing earned), FAILED (INC_ERROR).
--  Note type: setting NOTE_TYPE_TARGET_INC, default 010 (Hattar 010 TARGET INCENTIVE); Karachi's
--  010 is FREIGHT, so Karachi uses 008 INSENTIVE until Finance says otherwise.
--  Rows are never deleted. Oracle 11g compatible.
-- =====================================================================

ALTER TABLE TARGET_CUST ADD (INC_RATE NUMBER(12,2), ADD_INC_RATE NUMBER(12,2), SPC_INC_RATE NUMBER(12,2), INC_AMOUNT NUMBER(16,2), INC_NOTE_SRL NUMBER(10));

ALTER TABLE TARGET_MST ADD (INC_STATUS VARCHAR2(10), INC_RUN_ON DATE, INC_RUN_BY VARCHAR2(20), INC_ERROR VARCHAR2(400));

INSERT INTO APP_SETTING (BRNCH, SETTING_KEY, SETTING_VALUE, VALUE_TYPE, DESCR, UPDATED_BY, UPDATED_ON) SELECT 1, 'NOTE_TYPE_TARGET_INC', '008', 'STRING', 'Credit note type of the monthly target incentive (Karachi 010 is FREIGHT: 008 INSENTIVE, to confirm)', 'migration', SYSDATE FROM DUAL WHERE NOT EXISTS (SELECT 1 FROM APP_SETTING WHERE BRNCH = 1 AND SETTING_KEY = 'NOTE_TYPE_TARGET_INC');
