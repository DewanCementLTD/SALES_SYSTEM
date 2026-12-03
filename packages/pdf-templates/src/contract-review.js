// Contract Review Form (REQUIREMENTS_SPEC 5.1, BR-SRF-07): a print of the SRF, document
// DCL/MKT/FM/003, in the legacy layout (pages 11-12 of the business document; feedback 3 Dec 2026):
// logo + title, SRF # / date, document control box, parties and effective dates, Customer Detail,
// CONTRACTUAL DETAILS, clauses, legal requirements, remarks, Prepared By / Approved By. Clause
// texts come from PRINT_TEXT (per branch, edited by admin); a missing clause is "not set up".
import { displayDate, formatAmount } from '@dcl/shared';
import { html } from './html.js';
import { footerTemplate } from './letterhead.js';
import { legacyDocument, legacyHead, stamp } from './legacy.js';

const d = (v) => (v ? displayDate(`${v}T00:00:00+05:00`) : '—');

/** Clause headings of the form, in print order (text code → heading). */
export const CRF_CLAUSES = Object.freeze([
  ['CRF_DELIVERY_TIME', 'Delivery time'],
  ['CRF_PAYMENT', 'Payment method'],
  ['CRF_VALIDITY', 'Contract validity'],
  ['CRF_PACKING', 'Packing'],
  ['CRF_ESCALATION', 'Escalation'],
]);

/** Document control of the printed legacy form (DCL/MKT/FM/003, issued 10-04-2018). */
const CONTROL = {
  docNo: 'DCL/MKT/FM/003',
  issueDate: '10-04-2018',
  revision: '-',
  revisionDate: '-',
};

const CSS = `
  .cr-ctl { border-collapse: collapse; font-size: 8pt; min-width: 210px; }
  .cr-ctl td { border: 1px solid #222; padding: 1px 6px; }
  .lg-co .n { color: #c0161b; }
  .lg-co .t { color: #0b3a8c; }
  .cr-s { font-weight: 700; font-size: 8.5pt; }
  .cr-h { color: #0b3a8c; font-weight: 700; text-decoration: underline; margin: 12px 0 4px 14px; }
  .cr-k { font-weight: 700; text-decoration: underline; margin: 10px 0 3px; }
  .cr-body { padding: 0 14px; }
  .cr-body p { margin: 0 0 3px; }
  .cr-two { display: grid; grid-template-columns: 1fr 1fr; gap: 6px 40px; }
  .cr-sig { display: grid; grid-template-columns: 1fr 1fr; margin-top: 40px; text-align: center; }
  .cr-sig b { text-decoration: underline; }
`;

/**
 * @param {{ brnch: number, srf: any, customer: any, productName?: string, transportName?: string,
 *   control?: { docNo?: string, issueDate?: string, revision?: string, revisionDate?: string },
 *   clauses: Record<string, string[]>, preparedBy?: string, approvedBy?: string|null }} data
 */
async function contractReview(data, { runAt }) {
  const { srf, customer: c } = data;
  const ctl = { ...CONTROL, ...(data.control ?? {}) };
  const clause = (code) => {
    const lines = data.clauses?.[code] ?? [];
    if (!lines.length)
      return html`<p class="muted">Clause text not set up (Admin › Print texts).</p>`;
    return lines.map((l) => html`<p>${l.replaceAll('{validTo}', d(srf.contractValidTo))}</p>`);
  };
  const row = (k, v) =>
    html`<div class="row"><span class="k" style="min-width:120px">${k} :</span
      ><span class="v">${v ?? ''}</span></div>`;
  const body = html`<section class="sheet">
    ${stamp(srf.status === 'CANCELLED' ? 'CANCELLED' : null)}
    <div class="z">
      ${legacyHead({
        title: 'CONTRACT REVIEW FORM',
        after: html`<div class="cr-s">SRF # : ${srf.srfNo}</div>
          <div class="cr-s">SRF Date : ${d(srf.srfDate)}</div>`,
        right: html`<table class="cr-ctl">
          <tr><td>Doc #</td><td>${ctl.docNo}</td></tr>
          <tr><td>Issue Date</td><td>${ctl.issueDate}</td></tr>
          <tr><td>Revision #</td><td>${ctl.revision}</td></tr>
          <tr><td>Revision Date</td><td>${ctl.revisionDate}</td></tr>
          <tr><td>Page #</td><td>Page 1 of 1</td></tr>
        </table>`,
      })}
      <p style="font-weight:700; margin-top:8px">
        DEWAN CEMENT LIMITED and ${srf.customerCode} ${c.customerName ?? srf.customerName ?? ''}
      </p>
      <p style="font-weight:700">
        This contract has been made effective as on ${d(srf.srfDate)} and shall remain into effect
        till ${d(srf.contractValidTo)}
      </p>
      <div class="cr-h">Customer Detail :-</div>
      <div class="cr-body">
        ${row('Name', c.customerName ?? srf.customerName)}
        ${row('Contact No', c.mobile ?? c.phone)} ${row('Email Address', c.email)}
        ${row('Postal Address', [c.address1, c.address2].filter(Boolean).join(', '))}
      </div>
      <div class="cr-h">CONTRACTUAL DETAILS :</div>
      <div class="cr-body">
        <div class="cr-two">
          ${row('Quantity', `${formatAmount(srf.qtyTon, { decimals: 0 })} - Ton`)}
          ${row('Delivery Mode', data.transportName ?? srf.modeOfTransport)}
        </div>
        ${row('Product Specification', data.productName ?? srf.productCode)}
        ${srf.destName || srf.destGeoCode ? row('Destination', srf.destName ?? srf.destGeoCode) : ''}
        ${CRF_CLAUSES.map(
          ([code, heading]) => html`<div class="cr-k">${heading} :</div>
            ${clause(code)}`,
        )}
        <div class="cr-k">Legal Requirements (If Applicable) :</div>
        <p>${srf.legalRequirements ?? ''}</p>
        <div class="cr-k">Remarks/Comments: :</div>
        <p>${srf.crRemarks ?? srf.specialInstructions ?? ''}</p>
      </div>
      <div class="cr-sig">
        <div><b>Prepared By</b><br />${data.preparedBy ?? srf.createdBy ?? ''}</div>
        <div><b>Approved By</b><br />${data.approvedBy ?? ''}</div>
      </div>
    </div>
  </section>`;
  return {
    title: 'Contract Review Form',
    html: legacyDocument({
      title: `Contract Review Form ${srf.srfNo}`,
      sheets: body,
      extraCss: CSS,
    }),
    footer: footerTemplate(runAt),
  };
}

export default contractReview;
