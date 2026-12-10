'use client';

// One tax challan (BR-TWH-04): the BRVs it covers and the credit note it posted.
import { TAX_KINDS } from '@dcl/shared';
import { useQuery } from '@tanstack/react-query';
import { FileCheck2, Loader2 } from 'lucide-react';
import Link from 'next/link';
import { useParams } from 'next/navigation';
import { PageHeader, ProblemAlert, Section } from '@/components/common/page';
import { api } from '@/lib/api';
import { fmtDate, fmtDateTime, fmtPKR } from '@/lib/format';

export default function TaxChallanPage() {
  const p = useParams();
  const challanNo = decodeURIComponent(p.challanNo);
  const q = useQuery({
    queryKey: ['tax-challans', p.brnch, p.kind, challanNo],
    queryFn: () => api(`/tax-challans/${p.brnch}/${p.kind}/${encodeURIComponent(challanNo)}`),
  });
  const c = q.data;
  return (
    <>
      <PageHeader
        icon={FileCheck2}
        title={`${TAX_KINDS[p.kind] ?? 'Tax'} challan ${challanNo}`}
        subtitle={
          c ? `${c.customerCode} ${c.customerName ?? ''} · ${fmtDate(c.challanDate)}` : undefined
        }
        crumbs={[
          { label: 'Accounts' },
          { label: 'Tax challans', href: '/accounts/tax-challans' },
          { label: challanNo },
        ]}
      />
      <ProblemAlert error={q.error} className="mb-3" />
      {q.isLoading && <Loader2 className="mx-auto size-6 animate-spin" aria-label="Loading" />}
      {c && (
        <Section title="BRVs on this challan">
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b text-left text-xs text-muted-foreground">
                  <th className="py-2 pr-2">Document</th>
                  <th className="py-2 pr-2">Date</th>
                  <th className="py-2 pr-2 text-right">Withheld</th>
                  <th className="py-2 text-right">On this challan</th>
                </tr>
              </thead>
              <tbody>
                {c.lines.map((l) => (
                  <tr key={l.twId} className="border-b last:border-0">
                    <td className="py-2 pr-2 font-mono">
                      {[l.docType, l.docNo].filter(Boolean).join(' ') || `#${l.twId}`}
                    </td>
                    <td className="py-2 pr-2">{fmtDate(l.date)}</td>
                    <td className="py-2 pr-2 text-right tabular-nums">{fmtPKR(l.withheld)}</td>
                    <td className="py-2 text-right tabular-nums">{fmtPKR(l.amount)}</td>
                  </tr>
                ))}
              </tbody>
              <tfoot>
                <tr className="border-t font-semibold">
                  <td colSpan={3} className="py-2 pr-2 text-right">
                    Total credited
                  </td>
                  <td className="py-2 text-right tabular-nums">{fmtPKR(c.amount)}</td>
                </tr>
              </tfoot>
            </table>
          </div>
          <p className="mt-3 text-xs text-muted-foreground">
            {c.noteSrlNo && (
              <>
                Credit note{' '}
                <Link
                  className="text-primary hover:underline"
                  href={`/accounts/notes/${c.brnch}/C/${c.noteSrlNo}`}
                >
                  CN {c.noteSrlNo}
                </Link>{' '}
                ·{' '}
              </>
            )}
            recorded by {c.createdBy} on {fmtDateTime(c.createdOn)}
            {c.remarks && ` · ${c.remarks}`}
          </p>
        </Section>
      )}
    </>
  );
}
