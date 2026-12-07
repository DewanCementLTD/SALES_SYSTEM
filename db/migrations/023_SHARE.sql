-- =====================================================================
--  migrations/023_SHARE.sql  (TASKS P5-08, REQUIREMENTS_SPEC 10.4, BR-NTF-04)
--  Sharing by e-mail / WhatsApp: indexes on SHARE_LOG (public link lookup by token hash, log
--  screen by branch and date) and the company-level English templates. Template codes:
--  SHARE_DEFAULT for every document and report, SHARE_<code> for one source (R1…R13, DO, PMT,
--  INV, DC, DM, BRV, CN, OC, SRF); admins edit them / add branch rows in Admin › Message templates.
--  Placeholders: {CUSTOMER_NAME} {CUSTOMER_CODE} {DOCUMENT} {PERIOD} {FROM} {TO} {USER_NAME}
--  {EXPIRES} {LINK}. Re-runnable inserts. Oracle 11g compatible.
-- =====================================================================

CREATE INDEX IX_SHARE_LOG_TOKEN ON SHARE_LOG (LINK_TOKEN);

CREATE INDEX IX_SHARE_LOG_DATE ON SHARE_LOG (BRNCH, SENT_ON);

INSERT INTO MSG_TEMPLATE (TEMPLATE_CODE, CHANNEL, SUBJECT, BODY, ACTIVE, BRNCH, COMPC) SELECT 'SHARE_DEFAULT', 'EMAIL', 'Dewan Cement Limited - {DOCUMENT} - {CUSTOMER_NAME}', 'Dear {CUSTOMER_NAME},' || CHR(10) || CHR(10) || 'Please find attached {DOCUMENT}{PERIOD}.' || CHR(10) || CHR(10) || 'Regards,' || CHR(10) || '{USER_NAME}' || CHR(10) || 'Dewan Cement Limited', 'Y', NULL, 1 FROM DUAL WHERE NOT EXISTS (SELECT 1 FROM MSG_TEMPLATE WHERE TEMPLATE_CODE = 'SHARE_DEFAULT' AND CHANNEL = 'EMAIL');

INSERT INTO MSG_TEMPLATE (TEMPLATE_CODE, CHANNEL, SUBJECT, BODY, ACTIVE, BRNCH, COMPC) SELECT 'SHARE_DEFAULT', 'WA', NULL, 'Dear {CUSTOMER_NAME}, Dewan Cement Limited has shared {DOCUMENT}{PERIOD} with you. Download the PDF (link valid until {EXPIRES}): {LINK}', 'Y', NULL, 1 FROM DUAL WHERE NOT EXISTS (SELECT 1 FROM MSG_TEMPLATE WHERE TEMPLATE_CODE = 'SHARE_DEFAULT' AND CHANNEL = 'WA');

INSERT INTO MSG_TEMPLATE (TEMPLATE_CODE, CHANNEL, SUBJECT, BODY, ACTIVE, BRNCH, COMPC) SELECT 'SHARE_R1', 'EMAIL', 'Dewan Cement Limited - Account Statement - {CUSTOMER_NAME} - {FROM} to {TO}', 'Dear {CUSTOMER_NAME},' || CHR(10) || CHR(10) || 'Please find attached your account statement ({CUSTOMER_CODE}) for {FROM} to {TO}.' || CHR(10) || CHR(10) || 'Regards,' || CHR(10) || '{USER_NAME}' || CHR(10) || 'Dewan Cement Limited', 'Y', NULL, 1 FROM DUAL WHERE NOT EXISTS (SELECT 1 FROM MSG_TEMPLATE WHERE TEMPLATE_CODE = 'SHARE_R1' AND CHANNEL = 'EMAIL');

INSERT INTO MSG_TEMPLATE (TEMPLATE_CODE, CHANNEL, SUBJECT, BODY, ACTIVE, BRNCH, COMPC) SELECT 'SHARE_R1', 'WA', NULL, 'Dear {CUSTOMER_NAME}, your Dewan Cement account statement for {FROM} to {TO} is ready. Download the PDF (link valid until {EXPIRES}): {LINK}', 'Y', NULL, 1 FROM DUAL WHERE NOT EXISTS (SELECT 1 FROM MSG_TEMPLATE WHERE TEMPLATE_CODE = 'SHARE_R1' AND CHANNEL = 'WA');

INSERT INTO MSG_TEMPLATE (TEMPLATE_CODE, CHANNEL, SUBJECT, BODY, ACTIVE, BRNCH, COMPC) SELECT 'SHARE_R13', 'EMAIL', 'Dewan Cement Limited - Account Statement - {CUSTOMER_NAME} - {FROM} to {TO}', 'Dear {CUSTOMER_NAME},' || CHR(10) || CHR(10) || 'Please find attached your account statement ({CUSTOMER_CODE}) for {FROM} to {TO}.' || CHR(10) || CHR(10) || 'Regards,' || CHR(10) || '{USER_NAME}' || CHR(10) || 'Dewan Cement Limited', 'Y', NULL, 1 FROM DUAL WHERE NOT EXISTS (SELECT 1 FROM MSG_TEMPLATE WHERE TEMPLATE_CODE = 'SHARE_R13' AND CHANNEL = 'EMAIL');

INSERT INTO MSG_TEMPLATE (TEMPLATE_CODE, CHANNEL, SUBJECT, BODY, ACTIVE, BRNCH, COMPC) SELECT 'SHARE_R13', 'WA', NULL, 'Dear {CUSTOMER_NAME}, your Dewan Cement account statement for {FROM} to {TO} is ready. Download the PDF (link valid until {EXPIRES}): {LINK}', 'Y', NULL, 1 FROM DUAL WHERE NOT EXISTS (SELECT 1 FROM MSG_TEMPLATE WHERE TEMPLATE_CODE = 'SHARE_R13' AND CHANNEL = 'WA');

COMMIT;
