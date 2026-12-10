-- =====================================================================
--  migrations/025_TAX_WITHHOLDING.sql  (BR-TWH-01…05, user process 10 Dec 2026)
--  A customer without a tax certificate in effect pays the amount less the tax it withholds; the
--  BRV carries that tax (CASH_CHEQUE_RECEIPTS.TAX = income tax, SALES_TAX = sales tax) and the
--  verification writes TAX_WITHHELD rows. Later the customer sends the tax challan: one
--  TAX_CHALLAN row per challan line (dated, so R12 can show "received in the period") and a
--  DRAFT withholding-tax credit note (setting NOTE_TYPE_WHT) that clears the ledger once posted.
--  CUSTOMER_TAX_CERT: the customer's certificates (exemption) with validity dates; a certificate
--  in effect means the customer pays in full. Rows are never deleted: a wrong certificate is
--  CANCELLED. Oracle 11g compatible.
-- =====================================================================

CREATE TABLE CUSTOMER_TAX_CERT (
  CERT_ID        NUMBER        NOT NULL,
  BRNCH          NUMBER        NOT NULL,
  CUSTOMER_CODE  VARCHAR2(11)  NOT NULL,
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
  CONSTRAINT PK_CUSTOMER_TAX_CERT PRIMARY KEY (CERT_ID),
  CONSTRAINT CK_CTC_KIND CHECK (TAX_KIND IN ('IT','ST')),
  CONSTRAINT CK_CTC_STATUS CHECK (STATUS IN ('ACTIVE','CANCELLED')),
  CONSTRAINT CK_CTC_DATES CHECK (VALID_TO >= VALID_FROM)
);
CREATE INDEX IX_CTC_CUST ON CUSTOMER_TAX_CERT (BRNCH, CUSTOMER_CODE, TAX_KIND, VALID_FROM);
CREATE SEQUENCE SEQ_CUSTOMER_TAX_CERT START WITH 1 NOCACHE;

CREATE TABLE TAX_CHALLAN (
  CH_ID          NUMBER        NOT NULL,
  BRNCH          NUMBER        NOT NULL,
  TW_ID          NUMBER        NOT NULL,
  CHALLAN_NO     VARCHAR2(60)  NOT NULL,
  CHALLAN_DATE   DATE          NOT NULL,
  AMOUNT         NUMBER(16,2)  NOT NULL,
  NOTE_SRL       NUMBER(10),
  REMARKS        VARCHAR2(400),
  CREATED_BY     VARCHAR2(20)  NOT NULL,
  CREATED_ON     DATE          NOT NULL,
  CONSTRAINT PK_TAX_CHALLAN PRIMARY KEY (CH_ID),
  CONSTRAINT FK_TAX_CHALLAN_TW FOREIGN KEY (TW_ID) REFERENCES TAX_WITHHELD (TW_ID)
);
CREATE INDEX IX_TCH_TW ON TAX_CHALLAN (TW_ID);
CREATE INDEX IX_TCH_DATE ON TAX_CHALLAN (BRNCH, CHALLAN_DATE);
CREATE SEQUENCE SEQ_TAX_CHALLAN START WITH 1 NOCACHE;
