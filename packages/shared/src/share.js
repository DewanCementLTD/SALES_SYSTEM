// Sharing documents and reports by e-mail and WhatsApp (REQUIREMENTS_SPEC 10.4, TASKS P5-08,
// BR-NTF-04). What can be shared is a stored PDF (ATTACHMENT): a print of a document or a
// rendered report, so the file sent is exactly the one on screen. Pure helpers used by the API
// and the web share dialog.
import { z } from 'zod';
import { P } from './permissions.js';
import { REPORTS } from './reports.js';
import { zWhatsapp } from './validators.js';

/**
 * Stored-file entity → share code (template SHARE_<code>, SHARE_LOG.REPORT_CODE), label and the
 * permission needed to share it. Reports (entity REPORT) use the report code (R1…R13).
 */
export const SHARE_SOURCES = Object.freeze({
  SALES_REQUEST_MASTER: { code: 'SRF', label: 'Contract Review Form', perm: P.srf.share },
  ORDER_CONFIRM: { code: 'OC', label: 'Order Confirmation', perm: P.oc.share },
  CASH_CHEQUE_RECEIPTS: { code: 'BRV', label: 'Payment Receipt', perm: P.brv.share },
  PERMIT_MST_CITY: { code: 'PMT', label: 'City Wise Permit', perm: P.permit.share },
  DELIVERY_ORDER: { code: 'DO', label: 'Delivery Order', perm: P.do.share },
  FH_DELIVERY_CHALLAN: { code: 'DC', label: 'Delivery Challan', perm: P.dc.share },
  FH_DELIVERY_MEMO: { code: 'DM', label: 'Delivery Memo', perm: P.dc.share },
  SALES_INVOICE: { code: 'INV', label: 'Sales Tax Invoice', perm: P.invoice.share },
  CREDIT_NOTE: { code: 'CN', label: 'Credit / Debit Note', perm: P.note.share },
  REPORT: { code: 'REPORT', label: 'Report', perm: P.report.share },
});

/** SHARE_LOG.CHANNEL values. FILE = PDF handed to the Windows share panel. */
export const SHARE_CHANNELS = Object.freeze(['EMAIL', 'WA', 'FILE']);

/** Built-in texts used when Admin › Message templates has no SHARE_* row (never blank). */
export const DEFAULT_SHARE_TEMPLATES = Object.freeze({
  EMAIL: {
    subject: 'Dewan Cement Limited – {DOCUMENT} – {CUSTOMER_NAME}',
    body:
      'Dear {CUSTOMER_NAME},\n\nPlease find attached {DOCUMENT}{PERIOD}.\n\n' +
      'Regards,\n{USER_NAME}\nDewan Cement Limited',
  },
  WA: {
    subject: null,
    body:
      'Dear {CUSTOMER_NAME}, Dewan Cement Limited has shared {DOCUMENT}{PERIOD} with you. ' +
      'Download the PDF (link valid until {EXPIRES}): {LINK}',
  },
});

/** `{FROM}`/`{TO}` → " for 01-10-2026 to 19-10-2026" (empty when the source has no period). */
export function periodText(from, to, asOf) {
  if (from && to) return ` for ${from} to ${to}`;
  if (asOf) return ` as on ${asOf}`;
  return '';
}

/** Title of a stored file for messages: "Delivery Order 12345", "Customer Ledger (DO Based)". */
export function shareTitle(entity, { reportCode, docNo } = {}) {
  if (entity === 'REPORT') return REPORTS[reportCode]?.title ?? 'Report';
  const s = SHARE_SOURCES[entity];
  return [s?.label ?? 'Document', docNo].filter(Boolean).join(' ');
}

/** Template code of a source: SHARE_R1, SHARE_DO … */
export const shareTemplateCode = (entity, reportCode) =>
  `SHARE_${entity === 'REPORT' ? String(reportCode ?? '').toUpperCase() : SHARE_SOURCES[entity]?.code}`;

/** Random part of a public link: 32 bytes, base64url (43 chars). Only its SHA-256 is stored. */
export const zShareToken = z.string().regex(/^[\w-]{43}$/, 'Not a share link');

const zEmailList = z
  .array(z.string().trim().email('Not an e-mail address').max(100))
  .max(10, 'At most 10 addresses');

export const zShareEmail = z.object({
  attId: z.number().int().positive(),
  customerCode: z.string().max(20).optional(),
  to: zEmailList.min(1, 'Add at least one recipient'),
  cc: zEmailList.default([]),
  bcc: zEmailList.default([]),
  subject: z.string().trim().min(1).max(200),
  body: z.string().max(4000),
});

export const zShareWhatsapp = z.object({
  attId: z.number().int().positive(),
  customerCode: z.string().max(20).optional(),
  phone: zWhatsapp,
  /** The message; `{LINK}` is replaced by the new download link. */
  message: z.string().trim().min(1).max(1500),
});

export const zMailAccount = z.object({
  email: z.string().trim().email().max(100),
  smtpHost: z
    .string()
    .trim()
    .min(3)
    .max(100)
    .regex(/^[\w.-]+$/, 'Host name only (e.g. smtp.office365.com)'),
  smtpPort: z.number().int().min(1).max(65535).default(587),
  smtpUser: z.string().trim().min(1).max(100),
  /** Required the first time; omitted = keep the stored password. */
  password: z.string().min(1).max(200).optional(),
  useTls: z.boolean().default(true),
});
