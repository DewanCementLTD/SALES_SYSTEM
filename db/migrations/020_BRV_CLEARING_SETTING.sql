-- =====================================================================
--  migrations/020_BRV_CLEARING_SETTING.sql  (TASKS P5-04, report R4)
--  R4 splits receipts into Online and Under clearance (cheque not yet cleared). Which instrument
--  codes need clearing differs per branch (INSTRUMENT_TYPE): Karachi A draft, C cheque, D pay
--  order, O online cheque, Z travellers cheque (company default A,C,D,O,Z in settings-keys.js);
--  Hattar A draft, C cheque, D travellers cheque, E pay order, O online cheque.
--  To confirm with Finance. Re-runnable.
-- =====================================================================

INSERT INTO APP_SETTING (BRNCH, SETTING_KEY, SETTING_VALUE, VALUE_TYPE, DESCR, UPDATED_BY, UPDATED_ON) SELECT 2, 'BRV_CLEARING_INSTRUMENTS', 'A,C,D,E,O', 'STRING', 'Instrument codes that need bank clearing (Hattar code list)', 'migration', SYSDATE FROM DUAL WHERE NOT EXISTS (SELECT 1 FROM APP_SETTING WHERE BRNCH = 2 AND SETTING_KEY = 'BRV_CLEARING_INSTRUMENTS');
