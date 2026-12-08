// Layout of the legacy DCL prints (REQUIREMENTS_SPEC 5.1, 7.1, 8, 9; feedback 3 Dec 2026: "all
// printable documents as in the business document"): company logo and name on the left, the
// document title under it, the copy label on the right, thin underlined label/value rows.
import { readFileSync } from 'node:fs';
import { html, raw } from './html.js';

/** The group (YDC / Dewan) calligraphy logo, white on transparent: darkened with a CSS filter. */
export const LOGO = `data:image/png;base64,${readFileSync(new URL('../assets/dewan-logo.png', import.meta.url)).toString('base64')}`;

export const LEGACY_CSS = `
  @page { size: A4; margin: 10mm 10mm 14mm 10mm; }
  * { box-sizing: border-box; }
  body { font-family: Arial, Helvetica, sans-serif; font-size: 9pt; color: #111; margin: 0; }
  .sheet { position: relative; break-after: page; }
  .sheet:last-child { break-after: auto; }
  .lg-head { display: flex; align-items: center; gap: 10px; padding-bottom: 6px; border-bottom: 2.5px solid #111; }
  .lg-logo { width: 52px; height: 52px; filter: brightness(0.35); }
  .lg-co { flex: 1; }
  .lg-co .n { font-size: 15pt; font-weight: 700; color: #0b3a8c; }
  .lg-co .t { font-size: 12pt; font-weight: 700; color: #c0161b; }
  .lg-co .s { font-size: 8.5pt; color: #333; }
  .lg-right { text-align: right; }
  .lg-copy { font-size: 11pt; font-weight: 700; text-decoration: underline; color: #555; }
  .row { display: flex; gap: 6px; align-items: baseline; border-bottom: 1px solid #222; padding: 2px 0; min-height: 15px; }
  .row .k { font-weight: 700; white-space: nowrap; text-align: right; }
  .row .v { flex: 1; }
  .box { border: 1.2px solid #222; border-radius: 10px; padding: 6px 8px; }
  .terms { font-size: 6.8pt; line-height: 1.35; }
  .terms p { margin: 0 0 3px; }
  .terms h4 { font-size: 7.5pt; margin: 0 0 3px; }
  table.g { width: 100%; border-collapse: collapse; }
  table.g th, table.g td { border: 1px solid #222; padding: 2px 5px; vertical-align: top; }
  table.g th { background: #e6e6e6; font-weight: 700; }
  .num { text-align: right; font-variant-numeric: tabular-nums; white-space: nowrap; }
  .c { text-align: center; }
  .muted { color: #555; }
  .bg-mark { position: absolute; inset: 0; display: flex; align-items: center; justify-content: center; pointer-events: none; z-index: 0; font-size: 120pt; font-weight: 900; color: rgba(0, 0, 0, 0.06); letter-spacing: 6px; }
  .stamp { position: absolute; inset: 0; display: flex; align-items: center; justify-content: center; pointer-events: none; z-index: 5; }
  .stamp span { font-size: 64pt; font-weight: 800; color: rgba(200, 30, 30, 0.22); transform: rotate(-28deg); letter-spacing: 6px; border: 6px solid rgba(200, 30, 30, 0.22); padding: 0 18px; }
  .z { position: relative; z-index: 1; }
`;

/** Company block: logo, name, optional sub line and the document title. */
export function legacyHead({
  title,
  sub = null,
  right = '',
  name = 'Dewan Cement Limited',
  after = '',
  logo = true,
}) {
  return html`<header class="lg-head">
    ${logo ? html`<img class="lg-logo" src="${raw(LOGO)}" alt="" />` : ''}
    <div class="lg-co">
      <div class="n">${name}</div>
      ${sub ? html`<div class="s">${sub}</div>` : ''}
      <div class="t">${title}</div>
      ${after}
    </div>
    <div class="lg-right">${right}</div>
  </header>`;
}

/** Underlined label/value row (`kw` = label width). */
export const row = (k, v, kw = '') =>
  html`<div class="row"><span class="k" style="${kw ? `min-width:${kw}` : ''}">${k} :</span
    ><span class="v">${v ?? ''}</span></div>`;

/** Full HTML document of one or more sheets. */
export function legacyDocument({ title, sheets, extraCss = '' }) {
  return html`<!doctype html>
    <html lang="en">
      <head>
        <meta charset="utf-8" />
        <title>${title}</title>
        <style>
          ${raw(LEGACY_CSS)}${raw(extraCss)}
        </style>
      </head>
      <body>
        ${sheets}
      </body>
    </html>`.toString();
}

/** Red diagonal stamp for a cancelled / held document (BR-DO-03). */
export const stamp = (text) => (text ? html`<div class="stamp"><span>${text}</span></div>` : '');
