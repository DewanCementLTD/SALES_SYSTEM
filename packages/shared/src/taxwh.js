// Tax withheld by customers (TASKS P4-05, SCHEMA TAX_WITHHELD): income tax (IT) or sales tax (ST)
// a customer deducted when paying (kept in the register, not the ledger), and the tax challans
// received against it, which credit the customer's ledger (R12 block 7).
import { z } from 'zod';
import { dec, moneyStr } from './money.js';
import { zIsoDate } from './validators.js';

const zPos = z
  .string()
  .trim()
  .regex(/^\d{1,14}(\.\d{1,2})?$/, 'Amount must be a number with up to 2 decimals')
  .refine((s) => dec(s).gt(0), 'Amount must be more than 0');

export const TAX_KINDS = Object.freeze({ IT: 'Income tax', ST: 'Sales tax' });

export const zTaxWithheldCreate = z.object({
  customerCode: z.string().trim().min(1, 'Choose the customer').max(11),
  taxKind: z.enum(['IT', 'ST']),
  date: zIsoDate,
  amount: zPos,
  docType: z
    .string()
    .trim()
    .regex(/^[A-Z]{2,10}$/, 'Document type in capitals, e.g. BRV')
    .nullable()
    .optional(),
  docNo: z.string().trim().max(30).nullable().optional(),
  remarks: z.string().trim().max(400).nullable().optional(),
});

/**
 * BR-TWH-04: the income tax form / sales tax form — one challan the customer sent (by e-mail)
 * covering one or more of its BRVs (withheld entries of that kind), with the tax of each.
 */
export const zTaxChallan = z
  .object({
    taxKind: z.enum(['IT', 'ST']),
    customerCode: z.string().trim().min(1, 'Choose the customer').max(11),
    challanNo: z.string().trim().min(1, 'Enter the challan number').max(60),
    challanDate: zIsoDate,
    remarks: z.string().trim().max(400).nullable().optional(),
    lines: z
      .array(z.object({ twId: z.number().int().positive(), amount: zPos }))
      .min(1, 'Tick at least one BRV')
      .max(200),
  })
  .refine((c) => new Set(c.lines.map((l) => l.twId)).size === c.lines.length, {
    path: ['lines'],
    message: 'A BRV appears twice',
  });

/** BR-TWH-01: DCL's tax (exemption) certificate — covers all customers of the branch. */
export const zTaxExemptCert = z
  .object({
    taxKind: z.enum(['IT', 'ST']),
    certNo: z.string().trim().min(1, 'Enter the certificate number').max(60),
    validFrom: zIsoDate,
    validTo: zIsoDate,
    remarks: z.string().trim().max(400).nullable().optional(),
  })
  .refine((c) => c.validTo >= c.validFrom, {
    path: ['validTo'],
    message: 'Valid to must be on or after valid from',
  });

/**
 * BR-TWH-05: where a BRV's withheld tax stands — PENDING (no challan yet), PARTIAL, RECEIVED.
 * @param {{ amount: any, certReceived: any }} e
 */
export function challanStatus(e) {
  const amt = dec(e.amount ?? 0);
  const got = dec(e.certReceived ?? 0);
  if (got.lte(0)) return 'PENDING';
  return got.gte(amt) ? 'RECEIVED' : 'PARTIAL';
}

/**
 * BR-TWH-01: the certificate of a kind in effect on a date (ACTIVE, from ≤ date ≤ to), or null.
 * @param {Array<{ taxKind: string, validFrom: string, validTo: string, status: string }>} certs
 */
export function certInEffect(certs, kind, date) {
  return (
    (certs ?? []).find(
      (c) =>
        c.status === 'ACTIVE' && c.taxKind === kind && c.validFrom <= date && c.validTo >= date,
    ) ?? null
  );
}

/**
 * BR-TWH-03: tax a customer withheld on the BRVs funding an OC — the OC may be confirmed short
 * by this much. Each BRV's tax (income + sales) counts in proportion to the part of the BRV
 * linked to the OC. Negative or missing figures count as 0.
 * @param {Array<{ amount: any, tax?: any, salesTax?: any, linked: any }>} links
 * @returns {string} allowance, 2 decimals
 */
export function taxAllowance(links) {
  let total = dec(0);
  for (const l of links ?? []) {
    const amount = dec(l.amount ?? 0);
    const withheld = dec(l.tax ?? 0).plus(dec(l.salesTax ?? 0));
    if (amount.lte(0) || withheld.lte(0)) continue;
    const linked = dec(l.linked ?? 0);
    const share = linked.gte(amount) ? withheld : withheld.times(linked).div(amount);
    total = total.plus(share);
  }
  return moneyStr(total);
}
