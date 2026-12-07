import { describe, expect, it } from 'vitest';
import {
  SHARE_SOURCES,
  periodText,
  shareTemplateCode,
  shareTitle,
  zShareToken,
  zShareWhatsapp,
} from './share.js';

describe('share (P5-08, spec 10.4)', () => {
  it('titles and template codes per source', () => {
    expect(shareTitle('DELIVERY_ORDER', { docNo: '123' })).toBe('Delivery Order 123');
    expect(shareTitle('REPORT', { reportCode: 'r1' })).toBe('Customer Ledger (DO Based)');
    expect(shareTemplateCode('REPORT', 'r13')).toBe('SHARE_R13');
    expect(shareTemplateCode('SALES_INVOICE')).toBe('SHARE_INV');
    expect(Object.values(SHARE_SOURCES).every((s) => s.perm.endsWith('.share'))).toBe(true);
  });

  it('period text', () => {
    expect(periodText('01-10-2026', '19-10-2026')).toBe(' for 01-10-2026 to 19-10-2026');
    expect(periodText(null, null, '30-11-2026')).toBe(' as on 30-11-2026');
    expect(periodText()).toBe('');
  });

  it('BR-NTF-04: link tokens are 43 base64url characters; WhatsApp number → 92…', () => {
    expect(zShareToken.safeParse('a'.repeat(43)).success).toBe(true);
    expect(zShareToken.safeParse('a'.repeat(42)).success).toBe(false);
    expect(zShareToken.safeParse(`${'a'.repeat(42)}/`).success).toBe(false);
    const w = zShareWhatsapp.parse({ attId: 1, phone: '0300-1234567', message: 'x {LINK}' });
    expect(w.phone).toBe('923001234567');
  });
});
