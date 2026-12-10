-- =====================================================================
--  migrations/028_TAX_EXEMPT_CERT.sql  (BR-TWH-01/04, user correction 10 Dec 2026)
--  The tax (exemption) certificate is DCL's own and covers ALL customers of the branch, not one
--  customer: while an income tax / sales tax certificate is in effect no customer withholds that
--  tax. TAX_EXEMPT_CERT holds them with validity dates; rows are never deleted (a wrong one is
--  CANCELLED). CUSTOMER_TAX_CERT (025) is superseded and no longer read; it stays (never drop).
--  TAX_CHALLAN.TAX_KIND: one challan (income tax form / sales tax form) may cover several BRVs of
--  a customer: one TAX_CHALLAN row per BRV entry, same CHALLAN_NO and credit note (NOTE_SRL).
--  Oracle 11g compatible.
-- =====================================================================

CREATE TABLE TAX_EXEMPT_CERT (
  CERT_ID        NUMBER        NOT NULL,
  BRNCH          NUMBER        NOT NULL,
  TAX_KIND       VARCHAR2(2)   NOT NULL,
  CERT_NO        VARCHAR2(60)  NOT NULL,
  VALID_FROM     DATE          NOT NULL,
  VALID_TO       DATE          NOT NULL,
  REMARKS        VARCHAR2(400),
  STATUS         VARCHAR2(10)  DEFAULT 'ACTIVE' NOT NULL,
  ROW_VER        NUMBER        DEFAULT 1 NOT NULL,
  CREATED_BY     VARCHAR2(20)  NOT NULL,
  CREATED_ON     DATE          NOT NULL,
  CANCELLED_BY   VARCHAR2(20),
  CANCELLED_ON   DATE,
  CANCEL_REASON  VARCHAR2(400),
  CONSTRAINT PK_TAX_EXEMPT_CERT PRIMARY KEY (CERT_ID),
  CONSTRAINT CK_TEC_KIND CHECK (TAX_KIND IN ('IT','ST')),
  CONSTRAINT CK_TEC_STATUS CHECK (STATUS IN ('ACTIVE','CANCELLED')),
  CONSTRAINT CK_TEC_DATES CHECK (VALID_TO >= VALID_FROM)
);
CREATE INDEX IX_TEC_BR ON TAX_EXEMPT_CERT (BRNCH, TAX_KIND, VALID_FROM);
CREATE SEQUENCE SEQ_TAX_EXEMPT_CERT START WITH 1 NOCACHE;

ALTER TABLE TAX_CHALLAN ADD (TAX_KIND VARCHAR2(2), CUSTOMER_CODE VARCHAR2(11));
CREATE INDEX IX_TCH_NO ON TAX_CHALLAN (BRNCH, TAX_KIND, CHALLAN_NO);
