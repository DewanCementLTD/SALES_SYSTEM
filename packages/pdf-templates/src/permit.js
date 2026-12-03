// City Wise Permit print in the legacy layout (REQUIREMENTS_SPEC 7.1, page 20 of the business
// document; feedback 3 Dec 2026): permit no, date, valid to, customer, permit quantity, product and
// the Zone → Territory → Area/City grid with quantity; terms from PRINT_TEXT PERMIT_TERMS (48-hour
// wording, never invented). Additions of the new system: signed QR (BR-QR-01), CANCELLED stamp,
// rate and amount per area.
import { BRANCHES, displayDate, displayDateTime, formatAmount, signQr } from '@dcl/shared';
import { qrSvg } from './codes.js';
import { html, raw } from './html.js';
import { footerTemplate } from './letterhead.js';
import { legacyDocument, legacyHead, row, stamp } from './legacy.js';

const d = (v) => (v ? displayDate(`${v}T00:00:00+05:00`) : '');
const CSS = `
  .pm-top { display: grid; grid-template-columns: 1fr 1fr 1fr; gap: 6px 24px; margin-top: 10px; }
  .pm-grid { margin-top: 12px; }
  .pm-grid tfoot td { background: #e6e6e6; font-weight: 700; }
  .pm-foot { display: grid; grid-template-columns: 1fr 100px; gap: 16px; margin-top: 24px; align-items: end; }
`;

/** @param {{ brnch: number, permit: any, terms: string[] }} data */
async function permit(data, { runAt, qrSecret }) {
  const p = data.permit;
  const qr = await signQr(
    { docType: 'PMT', brnch: data.brnch, docNo: p.permitNo, ver: p.qrVer ?? 1 },
    qrSecret,
  );
  const areas = p.areas.filter((a) => a.status !== 'CANCELLED');
  const city = BRANCHES.find((b) => b.brnch === data.brnch)?.name ?? '';
  const body = html`<section class="sheet">
    ${stamp(p.status === 'CANCELLED' ? 'CANCELLED' : null)}
    <div class="z">
      ${legacyHead({
        title: 'City Wise Permit',
        name: `Dewan Cement Limited ${city}`.trim(),
        right: html`<div class="muted">${displayDateTime(runAt)}</div>`,
      })}
      <div class="pm-top">
        ${row('Permit No', p.permitNo, '86px')} ${row('Permit Date', d(p.permitDate), '86px')}
        ${row('Valid To', p.validTo ? d(p.validTo) : 'No expiry', '70px')}
        <div style="grid-column: span 2">
          ${row('Customer', `${p.customerCode}   ${p.customerName ?? ''}`, '86px')}
        </div>
        <div></div>
        ${row('Permit Quantity', formatAmount(p.qtyTon, { decimals: 2 }), '86px')}
        <div></div>
        ${row('Product', p.productCode, '70px')}
      </div>
      <table class="g pm-grid">
        <thead>
          <tr>
            <th>Zone Code</th>
            <th>Zone Name</th>
            <th>Territory Code</th>
            <th>Territory Name</th>
            <th>Area Code</th>
            <th>Area / City Name</th>
            <th class="num">Quantity</th>
            <th class="num">Rate</th>
            <th class="num">Amount</th>
          </tr>
        </thead>
        <tbody>
          ${areas.map(
            (a) =>
              html`<tr>
                <td class="c">${a.zoneCode ?? ''}</td>
                <td>${a.zoneName ?? ''}</td>
                <td class="c">${a.territoryCode ?? ''}</td>
                <td>${a.territoryName ?? ''}</td>
                <td class="c">${a.areaDoc}</td>
                <td>${a.areaName ?? ''}</td>
                <td class="num">${formatAmount(a.qtyTon, { decimals: 2 })}</td>
                <td class="num">${formatAmount(a.rate)}</td>
                <td class="num">${formatAmount(a.amount)}</td>
              </tr>`,
          )}
        </tbody>
        <tfoot>
          <tr>
            <td colspan="6" class="c">Total:</td>
            <td class="num">${formatAmount(p.qtyTon, { decimals: 2 })}</td>
            <td></td>
            <td class="num">${p.value ? formatAmount(p.value) : ''}</td>
          </tr>
        </tfoot>
      </table>
      <div class="pm-foot">
        <div class="terms">
          <h4>Terms and Conditions</h4>
          ${
            data.terms?.length
              ? data.terms.map((t, i) => html`<p>${i + 1}. ${t}</p>`)
              : html`<p class="muted">Terms text not set up (Admin › Print texts, PERMIT_TERMS).</p>`
          }
          <p style="margin-top:6px">
            This is an auto-generated document and does not require a signature and/or stamp.
          </p>
        </div>
        <div>${raw(await qrSvg(qr))}</div>
      </div>
    </div>
  </section>`;
  return {
    title: 'City Wise Permit',
    html: legacyDocument({ title: `City Wise Permit ${p.permitNo}`, sheets: body, extraCss: CSS }),
    footer: footerTemplate(runAt),
    qrPayload: qr,
  };
}

export default permit;
