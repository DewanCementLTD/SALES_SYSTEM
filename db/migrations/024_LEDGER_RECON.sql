-- =====================================================================
--  migrations/024_LEDGER_RECON.sql  (TASKS P5-10, BR-LED-02)
--  Nightly ledger reconciliation: one LEDGER_RECON_RUN row per branch and run (NIGHTLY from the
--  worker, MANUAL from Accounts > Ledger reconciliation) and one LEDGER_RECON_DIFF row per
--  document whose CUSTOMER_LEDGER rows differ from the amount recomputed from the source
--  document. Rows are never updated after the run finishes. Oracle 11g compatible.
-- =====================================================================

CREATE TABLE LEDGER_RECON_RUN (
  RUN_ID          NUMBER        NOT NULL,
  BRNCH           NUMBER        NOT NULL,
  RUN_DATE        DATE          NOT NULL,
  RUN_KIND        VARCHAR2(10)  NOT NULL,
  STATUS          VARCHAR2(10)  NOT NULL,
  STARTED_ON      DATE          NOT NULL,
  FINISHED_ON     DATE,
  RUN_BY          VARCHAR2(20)  NOT NULL,
  DOCS_CHECKED    NUMBER,
  ROWS_CHECKED    NUMBER,
  ROWS_UNCHECKED  NUMBER,
  DIFF_COUNT      NUMBER,
  DIFF_TOTAL      NUMBER(16,2),
  CUSTOMERS_DIFF  NUMBER,
  ERROR_TEXT      VARCHAR2(2000),
  CONSTRAINT PK_LEDGER_RECON_RUN PRIMARY KEY (RUN_ID),
  CONSTRAINT CK_LRR_KIND CHECK (RUN_KIND IN ('NIGHTLY','MANUAL')),
  CONSTRAINT CK_LRR_STATUS CHECK (STATUS IN ('OK','DIFF','FAILED'))
);
CREATE INDEX IX_LRR_BRNCH ON LEDGER_RECON_RUN (BRNCH, RUN_DATE);

CREATE TABLE LEDGER_RECON_DIFF (
  RUN_ID         NUMBER        NOT NULL,
  LINE_NO        NUMBER        NOT NULL,
  BRNCH          NUMBER        NOT NULL,
  LEDGER_TYPE    VARCHAR2(2)   NOT NULL,
  CUSTOMER_CODE  VARCHAR2(11)  NOT NULL,
  DOC_GROUP      VARCHAR2(10)  NOT NULL,
  DOC_REF        VARCHAR2(40)  NOT NULL,
  EXPECTED       NUMBER(16,2)  NOT NULL,
  ACTUAL         NUMBER(16,2)  NOT NULL,
  DIFF           NUMBER(16,2)  NOT NULL,
  NOTE           VARCHAR2(200),
  CONSTRAINT PK_LEDGER_RECON_DIFF PRIMARY KEY (RUN_ID, LINE_NO)
);

CREATE SEQUENCE SEQ_LEDGER_RECON START WITH 1 NOCACHE;
