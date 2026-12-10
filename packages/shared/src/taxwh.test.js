import { describe, expect, it } from 'vitest';
import {
  certInEffect,
  challanStatus,
  taxAllowance,
  zTaxExemptCert,
  zTaxReceived,
} from './taxwh.js';

const cert = (o) => ({
  taxKind: 'IT',
  validFrom: '2026-07-01',
  validTo: '2027-06-30',
  status: 'ACTIVE',
  ...o,
});

describe('tax withholding (BR-TWH)', () => {
  it('BR-TWH-01: a certificate is in effect from its first to its last day, per kind', () => {
    const certs = [cert({ certNo: 'A' })];
    expect(certInEffect(certs, 'IT', '2026-07-01')).toMatchObject({ certNo: 'A' });
    expect(certInEffect(certs, 'IT', '2027-06-30')).toMatchObject({ certNo: 'A' });
    expect(certInEffect(certs, 'IT', '2027-07-01')).toBeNull();
    expect(certInEffect(certs, 'IT', '2026-06-30')).toBeNull();
    expect(certInEffect(certs, 'ST', '2026-12-10')).toBeNull();
    expect(certInEffect([cert({ status: 'CANCELLED' })], 'IT', '2026-12-10')).toBeNull();
  });

  it('BR-TWH-01: valid to cannot be before valid from', () => {
    const base = { taxKind: 'IT', certNo: 'X-1', validFrom: '2026-07-01' };
    expect(zTaxExemptCert.safeParse({ ...base, validTo: '2026-06-30' }).success).toBe(false);
    expect(zTaxExemptCert.safeParse({ ...base, validTo: '2026-07-01' }).success).toBe(true);
  });

  it('BR-TWH-03: the OC may be short by the tax withheld on its BRVs, pro rata to the link', () => {
    // paid 9,800 against 10,000: 200 income tax withheld, fully linked
    expect(taxAllowance([{ amount: '9800', tax: '200', linked: '9800' }])).toBe('200.00');
    // half of a BRV linked: half of its tax
    expect(taxAllowance([{ amount: '9800', tax: '150', salesTax: '50', linked: '4900' }])).toBe(
      '100.00',
    );
    // no tax on the BRV, or nothing linked
    expect(taxAllowance([{ amount: '10000', linked: '10000' }])).toBe('0.00');
    expect(taxAllowance([])).toBe('0.00');
    // a link above the BRV amount never gives more than the BRV's tax
    expect(taxAllowance([{ amount: '1000', tax: '10', linked: '5000' }])).toBe('10.00');
  });

  it('BR-TWH-04: the tax form needs the customer, the date and at least one BRV, each once', () => {
    const base = { taxKind: 'IT', customerCode: '912-351', receivedDate: '2026-12-10' };
    const one = { twId: 1, amount: '200' };
    expect(zTaxReceived.safeParse({ ...base, lines: [one] }).success).toBe(true);
    expect(zTaxReceived.safeParse({ ...base, lines: [] }).success).toBe(false);
    expect(
      zTaxReceived.safeParse({ ...base, lines: [one, { twId: 1, amount: '5' }] }).success,
    ).toBe(false);
    expect(zTaxReceived.safeParse({ ...base, lines: [{ twId: 2, amount: '0' }] }).success).toBe(
      false,
    );
    expect(zTaxReceived.safeParse({ ...base, customerCode: '', lines: [one] }).success).toBe(false);
  });

  it('BR-TWH-05: a BRV tax is pending until a challan, partial, then received', () => {
    expect(challanStatus({ amount: '200', certReceived: '0' })).toBe('PENDING');
    expect(challanStatus({ amount: '200', certReceived: '150' })).toBe('PARTIAL');
    expect(challanStatus({ amount: '200', certReceived: '200' })).toBe('RECEIVED');
  });
});
