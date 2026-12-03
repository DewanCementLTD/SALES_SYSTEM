// Delivery Order print in the legacy "Customer Copy" layout (REQUIREMENTS_SPEC 8, page 21 of the
// business document; feedback 3 Dec 2026): customer block and DO barcode on top, quantity / price
// code / product block, special instruction box (bag, registered status, OC remarks), DO barcode,
// prepared by, terms from PRINT_TEXT (DO_TERMS; never invented). Additions of the new system:
// signed QR for the gate (BR-QR-01) and a CANCELLED / ON HOLD stamp (BR-DO-03).
// `delivery-orders` prints several DOs of one customer, one DO per page (feedback 3 Dec 2026).
import { displayDate, formatAmount, signQr } from '@dcl/shared';
import { barcodeSvg, qrSvg } from './codes.js';
import { html, raw } from './html.js';
import { footerTemplate } from './letterhead.js';
import { legacyDocument, legacyHead, row, stamp } from './legacy.js';

const d = (v) => (v ? displayDate(`${v}T00:00:00+05:00`) : '');
const MONTHS = [
  'January',
  'February',
  'March',
  'April',
  'May',
  'June',
  'July',
  'August',
  'September',
  'October',
  'November',
  'December',
];
/** Legacy DO date: "03 July 2026". */
const longDate = (v) => {
  if (!v) return '';
  const [y, m, day] = String(v).slice(0, 10).split('-');
  return `${day} ${MONTHS[Number(m) - 1]} ${y}`;
};
const REG = { R: 'REGISTERED', U: 'UNREGISTERED' };

const CSS = `
  .do-top { display: grid; grid-template-columns: 1.35fr 1fr; gap: 14px; margin-top: 8px; }
  .do-mid { display: grid; grid-template-columns: 1fr 0.8fr 1.3fr; gap: 14px; margin-top: 14px; }
  .do-bot { display: grid; grid-template-columns: 1fr 1.3fr; gap: 14px; margin-top: 10px; }
  .do-bc svg { height: 46px; width: auto; }
  .do-si { min-height: 70px; margin-top: 8px; }
  .do-si .h { color: #c0161b; font-weight: 700; text-decoration: underline; }
  .do-si .l { text-align: center; margin: 3px 0; }
  .do-pc { text-align: center; padding-top: 2px; }
  .do-pc div { margin-bottom: 14px; }
  .do-sig { margin-top: 14px; width: 60%; text-align: center; }
  .do-sig .n { border-bottom: 1px solid #222; padding-bottom: 3px; font-weight: 700; }
  .do-sig .l { font-weight: 700; margin-top: 4px; }
  .do-qr { width: 92px; }
  .do-end { border-bottom: 2.5px solid #111; margin-top: 10px; }
  .do-frame { border: 1px solid #111; padding: 10px 12px 14px; }
`;

/** One DO sheet. @param {any} o DO (service mapDo + print extras) */
async function sheet(o, brnch, terms, qrSecret) {
  const qr = await signQr(
    { docType: 'DO', brnch, docNo: `${o.doType}-${o.doNo}`, ver: o.qrVer ?? 1 },
    qrSecret,
  );
  const mark = o.status === 'CANCELLED' ? 'CANCELLED' : o.status === 'ON_HOLD' ? 'ON HOLD' : null;
  const instr = [o.bagName, REG[o.salesTaxType] ?? null, o.specialInstructions, o.instructions]
    .filter(Boolean)
    .filter((x, i, a) => a.indexOf(x) === i);
  const body = html`<section class="sheet do-frame">
    <div class="bg-mark">YDC</div>
    ${stamp(mark)}
    <div class="z">
      ${legacyHead({
        title: 'Delivery Order',
        right: html`<div class="lg-copy">Customer Copy</div>`,
      })}
      <div class="do-top">
        <div>
          ${row('Customer Code', o.customerCode, '92px')}
          ${row('CustomerName', o.customerName, '92px')}
          ${row('Address', o.customerAddress, '92px')}
        </div>
        <div class="do-bc" style="text-align:right">${raw(barcodeSvg(o.doNo, { height: 12 }))}</div>
      </div>
      <div class="do-mid">
        <div>
          ${row('Quantity Type', o.qtyType ?? 'BAGS', '84px')}
          ${row('Quantity', o.bags ?? '', '84px')}
          ${row('M.Tonnes', formatAmount(o.qtyTon, { decimals: 2 }), '84px')}
        </div>
        <div class="do-pc">
          <div>${o.priceCode ?? ''}</div>
          <div>${o.destName ?? ''}</div>
        </div>
        <div>
          ${row('Product Code', o.productCode, '108px')} ${row('Do Type', o.doType, '108px')}
          ${row('Delivery Order #', o.doNo, '108px')}
          ${row('Date of Issue', longDate(o.issueDate), '108px')}
          ${row('Mode of Delivery', o.transportMode ?? 'TRUCK', '108px')}
        </div>
      </div>
      <div class="do-bot">
        <div>
          <div class="box do-si">
            <div class="h">Special Instruction</div>
            ${instr.map((x) => html`<div class="l">${x}</div>`)}
          </div>
          <div style="display:flex; align-items:flex-end; gap:12px; margin-top:10px">
            <div class="do-bc">${raw(barcodeSvg(o.doNo, { height: 12, includetext: false }))}</div>
            <div class="do-qr">${raw(await qrSvg(qr))}</div>
          </div>
          <div class="do-sig">
            <div class="n">${o.preparedBy ?? o.createdBy ?? ''}</div>
            <div class="l">Prepared By</div>
          </div>
        </div>
        <div class="terms">
          <h4>Terms and Conditions</h4>
          ${
            terms?.length
              ? terms.map((t, i) => html`<p>${i + 1}. ${t}</p>`)
              : html`<p class="muted">Terms text not set up (Admin › Print texts, DO_TERMS).</p>`
          }
          <p style="font-weight:700; margin-top:6px">
            This is an auto-generated document and does not require a signature and/or stamp.
          </p>
        </div>
      </div>
      ${
        o.status === 'CANCELLED' && o.cancelReason
          ? html`<p><b>Cancelled</b> ${d(o.cancelledOn?.slice?.(0, 10))} ${o.cancelledBy ?? ''}:
            ${o.cancelReason}</p>`
          : ''
      }
      <div class="do-end"></div>
    </div>
  </section>`;
  return { body, qr };
}

/** @param {{ brnch: number, do: any, terms: string[] }} data */
async function deliveryOrder(data, { runAt, qrSecret }) {
  const o = data.do;
  const { body, qr } = await sheet(o, data.brnch, data.terms, qrSecret);
  return {
    title: 'Delivery Order',
    html: legacyDocument({
      title: `Delivery Order ${o.doNo}.${data.brnch}`,
      sheets: body,
      extraCss: CSS,
    }),
    footer: footerTemplate(runAt),
    qrPayload: qr,
  };
}

/** Several DOs of one customer, one per page. @param {{ brnch: number, dos: any[], terms: string[] }} data */
export async function deliveryOrders(data, { runAt, qrSecret }) {
  const sheets = [];
  for (const o of data.dos) sheets.push((await sheet(o, data.brnch, data.terms, qrSecret)).body);
  return {
    title: 'Delivery Orders',
    html: legacyDocument({
      title: `Delivery Orders ${data.dos[0]?.customerCode ?? ''}`,
      sheets,
      extraCss: CSS,
    }),
    footer: footerTemplate(runAt),
  };
}

export default deliveryOrder;
