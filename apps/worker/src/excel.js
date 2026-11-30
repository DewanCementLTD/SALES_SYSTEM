// Excel export of a report (TASKS P5-01, PRD 4.18): the common report document as one sheet —
// title and parameter rows, column headers, group title rows, opening / lines / totals / closing,
// grand total. Amounts stay numbers (Excel can add them), formatted #,##0.00.
import ExcelJS from 'exceljs';
import { reportData, storeFile } from './pdf.js';

const FORMAT = { money: '#,##0.00;(#,##0.00)', qty: '#,##0.000;(#,##0.000)', int: '0' };

/** @param {any} doc report document → xlsx buffer */
export async function reportWorkbook(doc) {
  const wb = new ExcelJS.Workbook();
  wb.creator = 'DCL Sales & Dispatch';
  const ws = wb.addWorksheet(doc.code.toUpperCase(), {
    pageSetup: { orientation: 'landscape', fitToPage: true, fitToWidth: 1, fitToHeight: 0 },
  });
  const cols = doc.columns;
  // a group may bring its own columns (a second block, e.g. R4 bank totals): widest per position
  const sets = [cols, ...doc.groups.filter((g) => g.columns).map((g) => g.columns)];
  const n = Math.max(...sets.map((x) => x.length));
  ws.columns = Array.from({ length: n }, (_, i) => ({
    width: Math.max(...sets.map((x) => x[i]?.width ?? (x[i] ? 14 : 0))),
  }));
  ws.addRow([`Dewan Cement Limited · ${doc.code.toUpperCase()} ${doc.title}`]).font = {
    bold: true,
    size: 13,
  };
  ws.addRow([doc.paramText]);
  ws.addRow([
    `System generated ${new Date(doc.generatedAt).toLocaleString('en-GB', { timeZone: 'Asia/Karachi' })}`,
  ]);
  ws.addRow([]);
  const header = (cs) => {
    const row = ws.addRow(cs.map((c) => c.header));
    row.font = { bold: true };
    row.eachCell((cell) => {
      cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFEEF2F6' } };
    });
    return row;
  };
  const head = header(cols);
  ws.views = [{ state: 'frozen', ySplit: head.number }];

  const value = (c, v) => {
    if (v === null || v === undefined || v === '') return null;
    if (c.kind === 'money' || c.kind === 'qty' || c.kind === 'int') return Number(v);
    if (c.kind === 'date') return new Date(`${v}T00:00:00Z`);
    return String(v);
  };
  const add = (r, style, cs = cols) => {
    const row = ws.addRow(cs.map((c) => value(c, r[c.key])));
    cs.forEach((c, i) => {
      const cell = row.getCell(i + 1);
      if (FORMAT[c.kind]) cell.numFmt = FORMAT[c.kind];
      if (c.kind === 'date') cell.numFmt = 'dd-mm-yyyy';
    });
    if (style === 'bold') row.font = { bold: true };
    if (style === 'italic') row.font = { italic: true };
    return row;
  };
  for (const g of doc.groups) {
    const t = ws.addRow([g.title]);
    t.font = { bold: true };
    t.getCell(1).fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFF6F8FA' } };
    const cs = g.columns ?? cols;
    if (g.columns) header(cs);
    if (g.opening) add(g.opening, 'italic', cs);
    for (const r of g.rows) add(r, undefined, cs);
    if (g.totals) add(g.totals, 'bold', cs);
    if (g.closing) add(g.closing, 'italic', cs);
  }
  if (doc.totals) add(doc.totals, 'bold');
  if (!doc.groups.length) ws.addRow(['Nothing in this range.']);
  return Buffer.from(await wb.xlsx.writeBuffer());
}

/** BullMQ processor for the `excel` queue: payload { report: { code, params, branches }, entity, entityKey, fileName }. */
export function createExcelProcessor({ db, storageDir, clock, log }) {
  return async (job) => {
    const { payload, brnch, outboxId } = job.data;
    const now = clock.now();
    const buffer = await reportWorkbook(await reportData(db, payload.report, now));
    const attId = await storeFile(db, {
      buffer,
      brnch,
      entity: payload.entity,
      entityKey: payload.entityKey,
      fileName: payload.fileName,
      storageDir,
      by: 'worker',
      now,
      mime: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      ext: 'xlsx',
    });
    log.info({ outboxId, attId, bytes: buffer.length }, 'excel rendered');
    return { attId };
  };
}
