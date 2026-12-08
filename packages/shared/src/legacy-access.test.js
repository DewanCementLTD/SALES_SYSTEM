import { describe, expect, it } from 'vitest';
import { ALL_PERMISSIONS } from './permissions.js';
import { fromCsv, legacyRowKeys, personKey, proposeLogins, suggestRoles } from './legacy-access.js';
import { ROLES } from './roles.js';
import { toCsv } from './dataquality.js';

const sensitive = (k) => ALL_PERMISSIONS.find((p) => p.key === k)?.sensitive;

describe('legacy users and rights (P6-04, PERMISSIONS §5)', () => {
  it('maps a legacy form right by right', () => {
    const r = legacyRowKeys({
      modul: 'SD_SALESREQ',
      extns: 'FMB',
      query: 'Y',
      insrt: 'Y',
      print: 'Y',
    });
    expect(r.keys.sort()).toEqual(['srf.create', 'srf.print', 'srf.view']);
    expect(legacyRowKeys({ modul: 'SD_CHEQUECLEARANCE', extns: 'FMB', updat: 'Y' }).keys).toContain(
      'brv.verify',
    );
  });

  it('maps reports to R-numbers and flags screens without an equivalent', () => {
    expect(legacyRowKeys({ modul: 'SD_PERMIT_VARI', extns: 'RDF', query: 'Y' }).keys).toContain(
      'report.r11',
    );
    expect(legacyRowKeys({ modul: 'SD_CHEQRETADV.RDF', extns: 'RDF', print: 'Y' }).keys).toContain(
      'report.r4',
    );
    expect(legacyRowKeys({ modul: 'SD_CLOSING', extns: 'FMB', query: 'Y' })).toEqual({
      keys: [],
      mapped: false,
    });
  });

  it('suggests the smallest covering roles and never SYS_ADMIN', () => {
    const mk = [
      'srf.view',
      'srf.create',
      'srf.update',
      'srf.print',
      'oc.view',
      'oc.create',
      'oc.update',
      'customer.view',
      'customer.create',
      'do.view',
    ];
    const s = suggestRoles(mk, ROLES, sensitive);
    expect(s.roles).toEqual(['MARKETING']);
    expect(s.notCovered).toEqual([]);
    const a = suggestRoles(['admin.users', 'admin.roles', 'admin.settings'], ROLES, sensitive);
    expect(a.roles).not.toContain('SYS_ADMIN');
  });

  it('one person on both branches; clashing ids get the branch number', () => {
    expect(personKey('KASHIF FAROOQI1')).toBe(personKey('Kashif Farooqi'));
    const people = [
      { person: 'A', brnch: 1, usrid: 'AD', name: 'AAMIR DADAN' },
      { person: 'B', brnch: 2, usrid: 'AD', name: 'AUDIT' },
      { person: 'C', brnch: 1, usrid: '1', name: 'FURQAN' },
      { person: 'C', brnch: 2, usrid: '1', name: 'FURQAN1' },
      { person: 'D', brnch: 2, usrid: 'KF', name: 'X' },
    ];
    const m = proposeLogins(people);
    expect([m.get('A'), m.get('B'), m.get('C'), m.get('D')]).toEqual([
      'AD1',
      'AD2',
      'FURQAN',
      'KF',
    ]);
  });

  it('reads back the CSV it writes', () => {
    const cols = [
      { key: 'a', header: 'A' },
      { key: 'b', header: 'B' },
    ];
    const csv =
      String.fromCharCode(0xfeff) +
      toCsv(
        [
          { a: 'x, y', b: 'say "hi"' },
          { a: '1', b: '' },
        ],
        cols,
      );
    expect(fromCsv(csv)).toEqual([
      { A: 'x, y', B: 'say "hi"' },
      { A: '1', B: '' },
    ]);
  });
});
