import ExcelJS from 'exceljs';
import { LEDGER_COLUMNS } from '@dcl/shared';
import { describe, expect, it } from 'vitest';
import { reportWorkbook } from './excel.js';

const doc = {
  code: 'r1',
  title: 'Customer Ledger (DO Based)',
  paramText: '01-11-2026 to 30-11-2026 · Karachi',
  generatedAt: '2026-11-30T05:00:00.000Z',
  columns: LEDGER_COLUMNS,
  groups: [
    {
      title: '912-351 MASHALLAH RICE MILL',
      opening: { narration: 'Opening balance', running: '100000.00' },
      rows: [
        {
          srl: 1,
          date: '2026-11-05',
          docNo: 'DO 22799000010',
          narration: 'DO # 22799000010',
          debit: '854000.00',
          credit: null,
          running: '954000.00',
        },
        {
          srl: 2,
          date: '2026-11-20',
          docNo: 'BRV 227009001',
          narration: 'BRV # 227009001',
          debit: null,
          credit: '500000.00',
          running: '454000.00',
        },
      ],
      totals: { narration: 'Total', debit: '854000.00', credit: '500000.00' },
      closing: { narration: 'Closing balance', running: '454000.00' },
    },
  ],
  totals: null,
};

describe('report Excel (P5-01)', () => {
  it('one sheet: title, parameters, headers, group, lines as numbers and dates, totals', async () => {
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(await reportWorkbook(doc));
    const ws = wb.getWorksheet('R1');
    expect(ws.getCell('A1').value).toBe('Dewan Cement Limited · R1 Customer Ledger (DO Based)');
    expect(ws.getCell('A2').value).toBe(doc.paramText);
    expect(ws.getRow(5).values.slice(1)).toEqual(LEDGER_COLUMNS.map((c) => c.header));
    expect(ws.getCell('A6').value).toBe('912-351 MASHALLAH RICE MILL');
    expect(ws.getCell('G7').value).toBe(100000); // opening
    const line = ws.getRow(8);
    expect(line.getCell(2).value).toEqual(new Date('2026-11-05T00:00:00Z'));
    expect(line.getCell(5).value).toBe(854000);
    expect(line.getCell(5).numFmt).toBe('#,##0.00;(#,##0.00)');
    expect(ws.getCell('G11').value).toBe(454000); // closing
  });

  it('a group with its own columns (second block) gets its own header row', async () => {
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(
      await reportWorkbook({
        ...doc,
        code: 'r4',
        groups: [
          {
            title: 'Bank wise',
            columns: [
              { key: 'bank', header: 'Bank', kind: 'text', width: 12 },
              { key: 'total', header: 'Total', kind: 'money', width: 16 },
            ],
            rows: [{ bank: 'UB1', total: '600000.00' }],
          },
        ],
      }),
    );
    const ws = wb.getWorksheet('R4');
    expect(ws.getCell('A6').value).toBe('Bank wise');
    expect(ws.getRow(7).values.slice(1)).toEqual(['Bank', 'Total']);
    expect(ws.getCell('B8').value).toBe(600000);
    expect(ws.getCell('B8').numFmt).toBe('#,##0.00;(#,##0.00)');
  });
});
