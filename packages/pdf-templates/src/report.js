// Report PDF (TASKS P5-01, PRD 4.18): the common report document (shared/src/reports.js) on the
// letterhead, landscape A4, with the parameter line, run time and "system generated" footer.
import { displayDate, formatAmount } from '@dcl/shared';
import { html } from './html.js';
import { footerTemplate, page } from './letterhead.js';

const CSS = `
  @page { size: A4 landscape; margin: 12mm 10mm 16mm; }
  table.rep { width: 100%; border-collapse: collapse; font-size: 8pt; }
  table.rep th { background: #eef2f6; text-align: left; padding: 3px 4px; border-bottom: 1px solid #b8c4d2; }
  table.rep td { padding: 2px 4px; border-bottom: 1px solid #e6ebf0; vertical-align: top; }
  table.rep .num { text-align: right; white-space: nowrap; font-variant-numeric: tabular-nums; }
  tr.grp td { background: #f6f8fa; font-weight: bold; padding-top: 6px; border-bottom: 1px solid #b8c4d2; }
  tr.ghead th { background: #eef2f6; text-align: left; padding: 3px 4px; }
  tr.ghead th.num { text-align: right; }
  tr.sub td { font-style: italic; color: #34495e; }
  tr.tot td { font-weight: bold; border-top: 1px solid #b8c4d2; }
  tr.grand td { font-weight: bold; border-top: 2px solid #1c2b3a; background: #eef2f6; }
  .params { margin: 0 0 8px; color: #586a80; }
`;

/** One cell as text: money / qty with separators (negative in brackets), dates DD-MM-YYYY. */
export function cellText(kind, v) {
  if (v === null || v === undefined || v === '') return '';
  if (kind === 'money') return formatAmount(v, { brackets: true });
  if (kind === 'qty') return formatAmount(v, { decimals: 3, brackets: true });
  if (kind === 'date') return displayDate(`${v}T00:00:00+05:00`);
  return String(v);
}

export default async function report(doc, { runAt }) {
  const cols = doc.columns;
  const num = (c) => ['money', 'qty', 'int'].includes(c.kind);
  const row = (r, cls = '', cs = cols) =>
    html`<tr class="${cls}">
      ${cs.map((c) => html`<td class="${num(c) ? 'num' : ''}">${cellText(c.kind, r[c.key])}</td>`)}
    </tr>`;
  // a group with its own columns (second block) gets its own header row
  const width = Math.max(cols.length, ...doc.groups.map((g) => g.columns?.length ?? 0));
  const groupHead = (cs) =>
    html`<tr class="ghead">
      ${cs.map((c) => html`<th class="${num(c) ? 'num' : ''}">${c.header}</th>`)}
    </tr>`;
  const body = html`<p class="params">${doc.paramText}</p>
    <table class="rep">
      <thead>
        <tr>
          ${cols.map((c) => html`<th class="${num(c) ? 'num' : ''}">${c.header}</th>`)}
        </tr>
      </thead>
      <tbody>
        ${doc.groups.map((g) => {
          const cs = g.columns ?? cols;
          return html`<tr class="grp">
              <td colspan="${width}">${g.title}</td>
            </tr>
            ${g.columns ? groupHead(cs) : ''} ${g.opening ? row(g.opening, 'sub', cs) : ''}
            ${g.rows.map((r) => row(r, '', cs))} ${g.totals ? row(g.totals, 'tot', cs) : ''}
            ${g.closing ? row(g.closing, 'sub', cs) : ''}`;
        })}
        ${doc.totals ? row(doc.totals, 'grand') : ''}
        ${
          doc.groups.length
            ? ''
            : html`<tr>
              <td colspan="${cols.length}">Nothing in this range.</td>
            </tr>`
        }
      </tbody>
    </table>`;
  const title = `${doc.code.toUpperCase()} ${doc.title}${doc.legacyCode ? ` (${doc.legacyCode})` : ''}`;
  return {
    title,
    html: page({
      title,
      brnch: doc.branches.length === 1 ? doc.branches[0] : null,
      runAt,
      body,
      extraCss: CSS,
    }),
    footer: footerTemplate(runAt),
  };
}
