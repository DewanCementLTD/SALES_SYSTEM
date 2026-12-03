// Delivery Challan print in the legacy layout (REQUIREMENTS_SPEC 9.1, page 23 of the business
// document; feedback 3 Dec 2026): M/S name and address with destination, vehicle / document /
// date / DC no / bilty box, DC type, packing, brand, bags, container, seal, remarks, the S# · DO # ·
// M/Ton · Bags grid with totals, DC-number barcode, DC stamp and supervisor signature.
// Additions of the new system (BR-DC-03, BR-EXIT-01): weights, invoice and FBR number per line and
// the signed gate-pass QR the exit gate scans; CANCELLED stamp on an aborted DC. Terms from
// PRINT_TEXT DC_TERMS when set up (never invented).
// Permit route (data.kind 'DM'): the same layout titled Delivery Memo, one line per memo with the
// permit and area instead of the DO.
import { displayDate, displayDateTime, formatAmount, signQr } from '@dcl/shared';
import { barcodeSvg, qrSvg } from './codes.js';
import { html, raw } from './html.js';
import { footerTemplate } from './letterhead.js';
import { legacyDocument, legacyHead, row, stamp } from './legacy.js';

const d = (v) => (v ? displayDate(`${v}T00:00:00+05:00`) : '');
const kg = (v) => (v === null || v === undefined ? '—' : `${formatAmount(v, { decimals: 0 })} kg`);
/** Plant address under the company name (Karachi from the legacy DC; Hattar to be confirmed). */
const PLANT_ADDRESS = { 1: 'Deh Dhando Bin Qasim Karachi' };

const CSS = `
  .dc-a { display: grid; grid-template-columns: 1.45fr 1fr; gap: 12px; margin-top: 10px; }
  .dc-a .box { min-height: 112px; }
  .dc-ms { display: flex; gap: 14px; }
  .dc-ms b { min-width: 34px; }
  .dc-bc svg { height: 44px; width: auto; }
  .dc-stamp { width: 92px; height: 92px; border: 3px double #222; border-radius: 50%; display: flex; align-items: center; justify-content: center; font-size: 26pt; font-weight: 900; }
  .dc-sig { text-align: center; font-weight: 700; text-decoration: underline; }
  .dc-end { border-bottom: 1.5px dashed #222; margin-top: 10px; }
`;

/** @param {{ brnch: number, kind?: 'DC'|'DM', gatePass: any, lines: any[], dc: any, customer: any, destination: string|null, invoices: any[], terms: string[] }} data */
async function deliveryChallan(data, { runAt, qrSecret }) {
  const g = data.gatePass;
  const dm = data.kind === 'DM';
  const title = dm ? 'Delivery Memo' : 'Delivery Challan';
  const qr = await signQr(
    { docType: 'GP', brnch: data.brnch, docNo: String(g.gpId), ver: 1 },
    qrSecret,
  );
  const totalTon = data.lines.reduce((s, l) => s + Number(l.tons ?? 0), 0);
  const totalBags = data.lines.reduce((s, l) => s + Number(l.plannedBags ?? 0), 0);
  const brand = [...new Set(data.lines.map((l) => l.doTypeName).filter(Boolean))].join(', ');
  const lw = '96px';
  const body = html`<section class="sheet">
    ${stamp(g.status === 'ABORTED' ? 'CANCELLED' : null)}
    <div class="z">
      ${legacyHead({
        title,
        sub: PLANT_ADDRESS[data.brnch] ?? null,
        right: html`<div class="muted">${displayDateTime(runAt)}</div>`,
      })}
      <div class="dc-a">
        <div class="box">
          <div class="dc-ms">
            <b>M/S</b>
            <div>
              <b>${data.customer.name ?? ''}</b> <span class="muted">(${data.customer.code})</span
              ><br />${data.customer.address ?? ''}
            </div>
          </div>
          <div style="margin-top:14px">${row('Destination', data.destination, '74px')}</div>
        </div>
        <div class="box">
          ${row('Vehicle No', g.vehicleNo, lw)} ${row('Gate Pass No', g.gpId, lw)}
          ${row('Date', d(data.dc.dcDate), lw)} ${row(dm ? 'DM No' : 'Dc No', g.dcNo, lw)}
          ${row('Bilty No', g.biltyNo, lw)}
          ${row('Transporter', g.transpName ?? g.transpCode, lw)}
        </div>
      </div>
      <div class="dc-a">
        <div class="box">
          ${row(dm ? 'Route' : 'Dc Type', dm ? 'Permit' : g.dcType, '118px')}
          ${row('Packing Type', g.packingType === 'BULK' ? 'BULKER' : 'BAGS', '118px')}
          ${row('Brand Description', brand, '118px')}
          ${row('Bags', [data.dc.bagSupplier, data.dc.bagDesc].filter(Boolean).join('   '), '118px')}
          ${row('Container No', data.dc.containerNo, '118px')}
          ${row('Seal No', data.dc.sealNo, '118px')} ${row('Remarks', data.dc.remarks, '118px')}
        </div>
        <div>
          <table class="g">
            <thead>
              <tr>
                <th class="c">S#</th>
                ${dm ? html`<th>DM #</th><th>Permit # · area</th>` : html`<th>DO #</th>`}
                <th class="num">M/Ton</th>
                <th class="num">Bags</th>
              </tr>
            </thead>
            <tbody>
              ${data.lines.map(
                (l) =>
                  html`<tr>
                    <td class="c">${l.srNo}</td>
                    ${
                      dm
                        ? html`<td>${l.dmNo}</td>
                          <td>${l.permitNo} · ${l.areaDoc ?? ''} ${l.areaName ?? ''}</td>`
                        : html`<td>${l.doNo}</td>`
                    }
                    <td class="num">${formatAmount(l.tons, { decimals: 2 })}</td>
                    <td class="num">${l.plannedBags ?? ''}</td>
                  </tr>`,
              )}
              <tr>
                <td colspan="${dm ? 3 : 2}" class="num"><b>Total :</b></td>
                <td class="num"><b>${formatAmount(totalTon, { decimals: 2 })}</b></td>
                <td class="num"><b>${totalBags || ''}</b></td>
              </tr>
            </tbody>
          </table>
          <p style="margin:6px 0 0">
            <span class="muted">Tare</span> ${kg(g.tareKg)} · <span class="muted">Gross</span>
            ${kg(g.grossKg)} · <span class="muted">Net</span> ${kg(g.netKg)}
          </p>
          ${
            data.invoices?.length
              ? html`<p style="margin:3px 0 0">
                <span class="muted">Invoices</span>
                ${data.invoices
                  .map((i) => `${i.invoiceNo} (FBR ${i.fbrInvoiceNo ?? 'pending'})`)
                  .join(', ')}
              </p>`
              : ''
          }
        </div>
      </div>
      ${
        data.terms?.length
          ? html`<div class="terms" style="margin-top:8px">
            ${data.terms.map((t, i) => html`<p>${i + 1}. ${t}</p>`)}
          </div>`
          : ''
      }
      <div style="display:flex; align-items:flex-end; gap:24px; margin-top:12px">
        <div>
          <div class="dc-bc">${raw(barcodeSvg(String(g.dcNo), { height: 12 }))}</div>
          <div class="dc-stamp" style="margin:10px 0 0 40px">${dm ? 'DM' : 'DC'}</div>
        </div>
        <div class="dc-sig" style="flex:1">Supervisor Signature</div>
        <div style="width:100px; text-align:center">
          ${raw(await qrSvg(qr))}<span class="muted">Exit pass</span>
        </div>
      </div>
      <div class="dc-end"></div>
    </div>
  </section>`;
  return {
    title,
    html: legacyDocument({
      title: `${title} ${g.dcNo}.${data.brnch}`,
      sheets: body,
      extraCss: CSS,
    }),
    footer: footerTemplate(runAt),
    qrPayload: qr,
  };
}

export default deliveryChallan;
