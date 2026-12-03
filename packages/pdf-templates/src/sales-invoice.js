// Commercial / Excise / Sales Tax Invoice in the legacy layout (REQUIREMENTS_SPEC 9.2/9.3, pages
// 25-26 of the business document; feedback 3 Dec 2026; BR-QR-04, BR-TAX-08): company STRN and
// NTN, buyer's information with the product name, invoice / DC / vehicle / TR block, "For
// Computation of Taxes on Retail Price" and "Customer Invoice" blocks with the stored figures of
// invoice 8445. Additions of the new system: FBR invoice number with its QR when FBR accepted the
// invoice, our own signed QR (INV), CANCELLED stamp.
import { displayDate, formatAmount, signQr } from '@dcl/shared';
import { qrSvg } from './codes.js';
import { html, raw } from './html.js';
import { footerTemplate } from './letterhead.js';
import { legacyDocument, stamp } from './legacy.js';

const d = (v) => (v ? displayDate(`${v}T00:00:00+05:00`) : '');
const pkr = (v) => (v === null || v === undefined ? '' : formatAmount(v));

const CSS = `
  .iv { padding: 0 18px; font-size: 9pt; }
  .iv-co { font-size: 22pt; font-weight: 700; color: #555; border-bottom: 2px solid #555; display: inline-block; letter-spacing: 0.5px; }
  .iv-tax { font-size: 7.5pt; font-weight: 700; margin: 6px 0 0 16px; line-height: 1.5; }
  .iv-title { text-align: center; color: #0b3a8c; font-weight: 700; text-decoration: underline; margin: 6px 0 10px; }
  .iv-h { font-weight: 700; text-decoration: underline; font-size: 10pt; }
  .iv-prod { color: #c0161b; font-weight: 700; text-decoration: underline; text-align: right; }
  .kv { display: grid; grid-template-columns: 150px 1fr; gap: 2px 8px; }
  .kv .k { font-weight: 600; }
  .kvr { display: grid; grid-template-columns: 1fr auto; gap: 2px 8px; }
  .kvr .k { font-weight: 600; text-align: right; }
  .iv-buy { display: grid; grid-template-columns: 1.5fr 1fr; gap: 10px 24px; margin-top: 8px; }
  .iv-sec { border-top: 2px solid #111; margin-top: 12px; padding-top: 6px; }
  .iv-sum { width: 100%; border-collapse: collapse; margin-top: 4px; }
  .iv-sum td { padding: 2px 4px; }
  .iv-sum td.num { width: 140px; }
  .iv-sum tr.top td.num { border-top: 1px solid #111; }
  .iv-sum tr.dbl td.num { border-top: 1px solid #111; border-bottom: 3px double #111; font-weight: 700; }
  .iv-codes { display: flex; justify-content: space-between; align-items: flex-end; margin-top: 18px; }
`;

/** @param {{ brnch: number, seller: any, invoice: any }} data */
async function salesInvoice(data, { runAt, qrSecret }) {
  const i = data.invoice;
  const ours = await signQr(
    { docType: 'INV', brnch: data.brnch, docNo: i.invoiceNo, ver: 1 },
    qrSecret,
  );
  const line = (k, v, cls = '', extra = '') =>
    html`<tr class="${cls}">
      <td>${k}</td>
      <td style="color:#0b3a8c; font-weight:700">${extra}</td>
      <td class="num">${v}</td>
    </tr>`;
  const body = html`<section class="sheet">
    ${stamp(i.status === 'CANCELLED' ? 'CANCELLED' : null)}
    <div class="z iv">
      <div class="iv-co">${data.seller.name}</div>
      <div class="iv-tax">
        SALES TAX REG. NO : ${data.seller.strn || ''}<br />NATIONAL TAX NO :
        ${data.seller.ntn || ''}${data.seller.address ? html`<br />${data.seller.address}` : ''}
      </div>
      <div class="iv-title">COMMERCIAL / EXCISE / SALES TAX INVOICE</div>
      <div class="iv-buy">
        <div class="iv-h">BUYER'S INFORMATION</div>
        <div class="iv-prod">${i.productName ?? i.productCode}</div>
        <div class="kv">
          <span class="k">Customer Name :</span><span>${i.buyer.name ?? ''}</span>
          <span class="k">Customer Code :</span><span>${i.buyer.code}</span>
          <span class="k">Address :</span><span>${i.buyer.address ?? ''}</span>
        </div>
        <div></div>
        <div class="kv" style="margin-top:14px">
          <span class="k">National Tax Number :</span><span>${i.buyer.ntn ?? ''}</span>
          <span class="k">Sales Tax Registration# :</span><span>${i.buyer.strn ?? ''}</span>
          <span class="k">CNIC No :</span><span>${i.buyer.cnic ?? ''}</span>
          <span class="k" style="margin-top:10px">Destination Code :</span
          ><span style="margin-top:10px">${i.destArea ?? ''}</span>
          <span class="k">Destination Name :</span><span>${i.destName ?? ''}</span>
        </div>
        <div class="kvr">
          <span class="k">Invoice No :</span><span>${i.invoiceNo}</span>
          <span class="k">Invoice Date :</span><span>${d(i.invoiceDate)}</span>
          <span class="k">D.C No :</span><span>${i.dcNo ?? ''}</span>
          <span class="k">Vehicle No :</span><span>${i.vehicleNo ?? ''}</span>
          <span class="k">TR No :</span><span>${i.trNo ?? ''}</span>
          <span class="k">D.O No :</span><span>${i.doNo ?? ''}</span>
        </div>
      </div>
      <div class="iv-sec">
        <div class="iv-h">For Computation of Taxes on Retail Price</div>
        <table class="iv-sum">
          ${line('Tax exclusive value', pkr(i.retailExcl))}
          ${line('Federal Excise Duty', pkr(i.fed))}
          ${line('Retail Price', pkr(i.retailValue), 'top', i.priceCode ?? '')}
          ${line(`Sales Tax @ ${i.stPct} %`, pkr(i.salesTax))}
          ${line('Tax inclusive value ( Market Price )', pkr(i.taxInclusiveValue), 'dbl')}
        </table>
      </div>
      <div class="iv-sec">
        <div class="iv-h">Customer Invoice</div>
        <table class="iv-sum">
          ${line('Qty in Tons', formatAmount(i.qtyTon, { decimals: 2 }))}
          ${line('Rate Per Ton', pkr(i.rateExclPerTon))}
          ${line('Value Exclusive (F.E.D & S.T.)', pkr(i.valueExcl))}
          ${line('Federal Excise Duty', pkr(i.fed))}
          ${line(`Sales Tax @ ${i.stPct} % on Retail Price`, pkr(i.salesTax))}
          ${line('Sale Proceed (Value Inclusive F.E.D & S.Tax )', pkr(i.saleProceeds), 'dbl')}
          ${line(`Witholding Tax ${i.whtPct}%`, pkr(i.wht))}
          ${line('Total Collectable', pkr(i.totalCollectable), 'dbl')}
        </table>
      </div>
      <div class="iv-codes">
        <div>
          ${
            i.fbrInvoiceNo
              ? html`<span class="muted">FBR invoice number</span><br /><b>${i.fbrInvoiceNo}</b>`
              : html`<span class="muted">FBR invoice number pending</span>`
          }
        </div>
        <div style="display:flex; gap:16px">
          ${
            i.fbrQrData
              ? html`<div style="width:92px; text-align:center">
                ${raw(await qrSvg(i.fbrQrData))}<span class="muted">FBR</span>
              </div>`
              : ''
          }
          <div style="width:92px; text-align:center">
            ${raw(await qrSvg(ours))}<span class="muted">DCL</span>
          </div>
        </div>
      </div>
    </div>
  </section>`;
  return {
    title: 'Sales Tax Invoice',
    html: legacyDocument({
      title: `Commercial / Excise / Sales Tax Invoice ${i.invoiceNo}.${data.brnch}`,
      sheets: body,
      extraCss: CSS,
    }),
    footer: footerTemplate(runAt),
    qrPayload: ours,
  };
}

export default salesInvoice;
