-- =====================================================================
--  migrations/026_COLLECTION_INCENTIVE.sql  (BR-INC-04, user process 10 Dec 2026)
--  Collection (deal) incentive runs: Marketing's sheet "Incentive on collection from … to …".
--  One COLL_INC_RUN per period (number from DOC_SEQUENCE 'CIN'), one COLL_INC_LINE per dealer:
--  collection, cheque returns, collection of another period, booking rate, incentive per ton,
--  incentive qty and amount, and the credit note written on commit (NOTE_SRL). Notes carry the
--  net collection / qty in the legacy CREDIT_NOTE columns COLLECTION_INCENTIVE_AMOUNT /
--  DEAL_INCENTIVE_QUANTITY (Karachi type 011 SP INCENTIVES). Hattar has no 011: its runs use
--  008 INCENTIVE until Finance says otherwise. Rows are never deleted. Oracle 11g compatible.
-- =====================================================================

CREATE TABLE COLL_INC_RUN (
  BRNCH          NUMBER        NOT NULL,
  RUN_NO         NUMBER(10)    NOT NULL,
  DATE_FROM      DATE          NOT NULL,
  DATE_TO        DATE          NOT NULL,
  REMARKS        VARCHAR2(400),
  STATUS         VARCHAR2(10)  DEFAULT 'DRAFT' NOT NULL,
  ROW_VER        NUMBER        DEFAULT 1 NOT NULL,
  CREATED_BY     VARCHAR2(20)  NOT NULL,
  CREATED_ON     DATE          NOT NULL,
  COMMITTED_BY   VARCHAR2(20),
  COMMITTED_ON   DATE,
  CANCELLED_BY   VARCHAR2(20),
  CANCELLED_ON   DATE,
  CANCEL_REASON  VARCHAR2(400),
  CONSTRAINT PK_COLL_INC_RUN PRIMARY KEY (BRNCH, RUN_NO),
  CONSTRAINT CK_CIR_STATUS CHECK (STATUS IN ('DRAFT','COMMITTED','CANCELLED')),
  CONSTRAINT CK_CIR_DATES CHECK (DATE_TO >= DATE_FROM)
);

CREATE TABLE COLL_INC_LINE (
  BRNCH          NUMBER        NOT NULL,
  RUN_NO         NUMBER(10)    NOT NULL,
  LINE_NO        NUMBER(4)     NOT NULL,
  CUSTOMER_CODE  VARCHAR2(11)  NOT NULL,
  COLLECTION     NUMBER(16,2)  NOT NULL,
  RETURNS        NUMBER(16,2)  NOT NULL,
  ADJUSTMENT     NUMBER(16,2)  NOT NULL,
  NET_COLLECTION NUMBER(16,2)  NOT NULL,
  BOOKING_RATE   NUMBER(12,2)  NOT NULL,
  INC_QTY        NUMBER(12,2)  NOT NULL,
  RATE_PER_TON   NUMBER(12,2)  NOT NULL,
  AMOUNT         NUMBER(16,2)  NOT NULL,
  NOTE_SRL       NUMBER(10),
  REMARKS        VARCHAR2(200),
  CONSTRAINT PK_COLL_INC_LINE PRIMARY KEY (BRNCH, RUN_NO, LINE_NO),
  CONSTRAINT FK_CIL_RUN FOREIGN KEY (BRNCH, RUN_NO) REFERENCES COLL_INC_RUN (BRNCH, RUN_NO)
);
CREATE INDEX IX_CIL_CUST ON COLL_INC_LINE (BRNCH, CUSTOMER_CODE);

INSERT INTO DOC_SEQUENCE (BRNCH, YEAR, DOC_TYPE, LAST_NO, COMPC) SELECT s.BRNCH, s.YEAR, 'CIN', 0, s.COMPC FROM DOC_SEQUENCE s WHERE s.DOC_TYPE = 'INC' AND NOT EXISTS (SELECT 1 FROM DOC_SEQUENCE x WHERE x.BRNCH = s.BRNCH AND x.YEAR = s.YEAR AND x.DOC_TYPE = 'CIN');

INSERT INTO APP_SETTING (BRNCH, SETTING_KEY, SETTING_VALUE, VALUE_TYPE, DESCR, UPDATED_BY, UPDATED_ON) SELECT 2, 'NOTE_TYPE_COLLECTION_INC', '008', 'STRING', 'Credit note type of a collection incentive run (Hattar has no 011: 008 INCENTIVE, to confirm)', 'migration', SYSDATE FROM DUAL WHERE NOT EXISTS (SELECT 1 FROM APP_SETTING WHERE BRNCH = 2 AND SETTING_KEY = 'NOTE_TYPE_COLLECTION_INC');
