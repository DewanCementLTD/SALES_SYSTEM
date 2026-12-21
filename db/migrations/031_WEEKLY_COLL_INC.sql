-- =====================================================================
--  migrations/031_WEEKLY_COLL_INC.sql  (BR-INC-09, user 21 Dec 2026)
--  Weekly collection incentive (replaces the manual collection incentive runs of BR-INC-04).
--  A slab sheet (number from DOC_SEQUENCE 'CSL', valid from a date, in force until a later one)
--  gives collection ranges (from – to, Rs) → a fixed incentive amount. Each week (Monday – Sunday)
--  a customer's net collection (verified BRVs of the week less sales tax paid by the customer and
--  cheques bounced in the week) picks the range it falls in. Accounts selects the customers to pay;
--  each gets one posted credit note (COLL_WEEK_PAID keeps the figures; once per customer and week).
--  Rows are never deleted. Oracle 11g compatible.
-- =====================================================================

CREATE TABLE COLL_SLAB_SHEET (
  BRNCH          NUMBER        NOT NULL,
  SHEET_NO       NUMBER(10)    NOT NULL,
  VALID_FROM     DATE          NOT NULL,
  REMARKS        VARCHAR2(400),
  STATUS         VARCHAR2(10)  DEFAULT 'ACTIVE' NOT NULL,
  ROW_VER        NUMBER        DEFAULT 1 NOT NULL,
  CREATED_BY     VARCHAR2(20)  NOT NULL,
  CREATED_ON     DATE          NOT NULL,
  CANCELLED_BY   VARCHAR2(20),
  CANCELLED_ON   DATE,
  CANCEL_REASON  VARCHAR2(400),
  CONSTRAINT PK_COLL_SLAB_SHEET PRIMARY KEY (BRNCH, SHEET_NO),
  CONSTRAINT CK_CSS_STATUS CHECK (STATUS IN ('ACTIVE','CANCELLED'))
);
CREATE INDEX IX_CSS_FROM ON COLL_SLAB_SHEET (BRNCH, VALID_FROM);

CREATE TABLE COLL_SLAB (
  BRNCH          NUMBER        NOT NULL,
  SHEET_NO       NUMBER(10)    NOT NULL,
  LINE_NO        NUMBER(3)     NOT NULL,
  AMT_FROM       NUMBER(16,2)  NOT NULL,
  AMT_TO         NUMBER(16,2),
  INC_AMOUNT     NUMBER(16,2)  NOT NULL,
  CONSTRAINT PK_COLL_SLAB PRIMARY KEY (BRNCH, SHEET_NO, LINE_NO),
  CONSTRAINT FK_CSL_SHEET FOREIGN KEY (BRNCH, SHEET_NO) REFERENCES COLL_SLAB_SHEET (BRNCH, SHEET_NO)
);

CREATE TABLE COLL_WEEK_PAID (
  BRNCH          NUMBER        NOT NULL,
  WEEK_FROM      DATE          NOT NULL,
  CUSTOMER_CODE  VARCHAR2(11)  NOT NULL,
  SHEET_NO       NUMBER(10)    NOT NULL,
  COLLECTION     NUMBER(16,2)  NOT NULL,
  RETURNS        NUMBER(16,2)  NOT NULL,
  NET_COLLECTION NUMBER(16,2)  NOT NULL,
  AMT_FROM       NUMBER(16,2)  NOT NULL,
  AMT_TO         NUMBER(16,2),
  AMOUNT         NUMBER(16,2)  NOT NULL,
  NOTE_SRL       NUMBER(10)    NOT NULL,
  PAID_BY        VARCHAR2(20)  NOT NULL,
  PAID_ON        DATE          NOT NULL,
  CONSTRAINT PK_COLL_WEEK_PAID PRIMARY KEY (BRNCH, WEEK_FROM, CUSTOMER_CODE),
  CONSTRAINT FK_CWP_SHEET FOREIGN KEY (BRNCH, SHEET_NO) REFERENCES COLL_SLAB_SHEET (BRNCH, SHEET_NO)
);

INSERT INTO DOC_SEQUENCE (BRNCH, YEAR, DOC_TYPE, LAST_NO, COMPC) SELECT s.BRNCH, s.YEAR, 'CSL', 0, s.COMPC FROM DOC_SEQUENCE s WHERE s.DOC_TYPE = 'INC' AND NOT EXISTS (SELECT 1 FROM DOC_SEQUENCE x WHERE x.BRNCH = s.BRNCH AND x.YEAR = s.YEAR AND x.DOC_TYPE = 'CSL');
