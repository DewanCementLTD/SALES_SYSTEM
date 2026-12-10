-- =====================================================================
--  migrations/027_INCENTIVE_NOTE_GROUPS.sql  (BR-INC-05, reports R14 / R15)
--  Credit note types per incentive column of the monthly incentive reports. Karachi uses the
--  company default (settings-keys.js): TARGET 008, COLLECTION 011, PRICE_DIFF 007, FREIGHT
--  002,010. Hattar codes differ: 008 INCENTIVE / 010 TARGET INCENTIVE (a 008 note with a
--  collection amount or deal qty counts as collection incentive), 005 REVISION OF RATE,
--  002 SUBSIDIES / 006 FREIGHT. To confirm with Finance. Re-runnable.
-- =====================================================================

INSERT INTO APP_SETTING (BRNCH, SETTING_KEY, SETTING_VALUE, VALUE_TYPE, DESCR, UPDATED_BY, UPDATED_ON) SELECT 2, 'INCENTIVE_NOTE_GROUPS', 'TARGET:008,010;PRICE_DIFF:005;FREIGHT:002,006', 'STRING', 'Credit note types per incentive report column (Hattar code list)', 'migration', SYSDATE FROM DUAL WHERE NOT EXISTS (SELECT 1 FROM APP_SETTING WHERE BRNCH = 2 AND SETTING_KEY = 'INCENTIVE_NOTE_GROUPS');
