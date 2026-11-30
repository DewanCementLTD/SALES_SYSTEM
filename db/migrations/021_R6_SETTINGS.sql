-- =====================================================================
--  migrations/021_R6_SETTINGS.sql  (TASKS P5-05, report R6)
--  R6 splits collections into cash / cheque by instrument and credit notes into incentive,
--  freight subsidies and tax credit by note type. Both code lists differ per branch:
--  Karachi (company defaults in settings-keys.js): cash = E, notes INCENTIVE 008,011,
--  FREIGHT 002,010, TAX_CREDIT 009. Hattar: cash = F (deposit in company bank A/C),
--  INCENTIVE 008,010 (target incentive), FREIGHT 002,006, TAX_CREDIT 009. To confirm with
--  Finance. Re-runnable.
-- =====================================================================

INSERT INTO APP_SETTING (BRNCH, SETTING_KEY, SETTING_VALUE, VALUE_TYPE, DESCR, UPDATED_BY, UPDATED_ON) SELECT 2, 'BRV_CASH_INSTRUMENTS', 'F', 'STRING', 'Instrument codes counted as cash collection in R6 (Hattar code list)', 'migration', SYSDATE FROM DUAL WHERE NOT EXISTS (SELECT 1 FROM APP_SETTING WHERE BRNCH = 2 AND SETTING_KEY = 'BRV_CASH_INSTRUMENTS');

INSERT INTO APP_SETTING (BRNCH, SETTING_KEY, SETTING_VALUE, VALUE_TYPE, DESCR, UPDATED_BY, UPDATED_ON) SELECT 2, 'R6_NOTE_GROUPS', 'INCENTIVE:008,010;FREIGHT:002,006;TAX_CREDIT:009', 'STRING', 'Credit note types per R6 line (Hattar code list)', 'migration', SYSDATE FROM DUAL WHERE NOT EXISTS (SELECT 1 FROM APP_SETTING WHERE BRNCH = 2 AND SETTING_KEY = 'R6_NOTE_GROUPS');
