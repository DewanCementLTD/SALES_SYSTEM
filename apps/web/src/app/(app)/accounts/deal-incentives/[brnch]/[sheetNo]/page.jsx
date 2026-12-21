'use client';

// One deal sheet (BR-INC-07): products and slabs; until worked out, what each customer earns so far;
// afterwards what was paid with its credit note. Cancel (not worked out) / run again (failed run).
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { BadgePercent, Ban, Loader2, Play } from 'lucide-react';
import Link from 'next/link';
import { useParams } from 'next/navigation';
import { useState } from 'react';
import { toast } from 'sonner';
import { dealState } from '@/components/accounts/deal-state';
import { ReasonDialog } from '@/components/common/dialogs';
import { PageHeader, ProblemAlert, Section, StatusBadge } from '@/components/common/page';
import { Button } from '@/components/ui/button';
import { api } from '@/lib/api';
import { fmtDate, fmtDateTime, fmtPKR } from '@/lib/format';
import { useSession } from '@/lib/session';

export default function DealSheetPage() {
  const { brnch, sheetNo } = useParams();
  const s = useSession();
  const qc = useQueryClient();
  const q = useQuery({
    queryKey: ['deal-incentives', brnch, sheetNo],
    queryFn: () => api(`/deal-incentives/${brnch}/${sheetNo}`),
  });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const [cancelling, setCancelling] = useState(false);
  const sh = q.data;
  const refresh = () => qc.invalidateQueries({ queryKey: ['deal-incentives'] });
  const open =
    sh?.status === 'ACTIVE' && sh.incentiveStatus !== 'POSTED' && sh.incentiveStatus !== 'NONE';
  const lines = sh ? (sh.preview?.lines ?? sh.lines) : [];
  const total = sh ? (sh.preview?.total ?? sh.paid ?? '0') : '0';

  const runNow = async () => {
    setBusy(true);
    setError(null);
    try {
      await api(`/deal-incentives/${brnch}/${sheetNo}/run`, { method: 'POST', body: {} });
      toast.success('Deal incentive worked out');
      await refresh();
    } catch (e) {
      setError(e);
    } finally {
      setBusy(false);
    }
  };

  const [tone, label] = sh ? dealState(sh) : ['neutral', ''];
  return (
    <>
      <PageHeader
        icon={BadgePercent}
        title={`Deal sheet DIN ${sheetNo}${sh ? ` · ${fmtDate(sh.validFrom)} – ${fmtDate(sh.validTo)}` : ''}`}
        subtitle={sh?.remarks ?? undefined}
        crumbs={[
          { label: 'Accounts' },
          { label: 'Deal incentives', href: '/accounts/deal-incentives' },
          { label: `DIN ${sheetNo}` },
        ]}
        actions={
          sh && (
            <div className="flex gap-2">
              {open && s.can('incentive.run') && (
                <Button variant="outline" onClick={() => setCancelling(true)} disabled={busy}>
                  <Ban className="size-4" /> Cancel sheet
                </Button>
              )}
              {sh.incentiveStatus === 'FAILED' && s.can('incentive.commit') && (
                <Button onClick={runNow} disabled={busy}>
                  {busy ? <Loader2 className="size-4 animate-spin" /> : <Play className="size-4" />}
                  Run again
                </Button>
              )}
            </div>
          )
        }
      />
      <ProblemAlert error={q.error ?? error} className="mb-3" />
      {q.isLoading && <Loader2 className="mx-auto size-6 animate-spin" aria-label="Loading" />}
      {sh && (
        <>
          <Section
            title="Products and slabs"
            actions={<StatusBadge tone={tone}>{label}</StatusBadge>}
          >
            <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
              {sh.products.map((p) => (
                <div key={p.productCode} className="rounded-md border p-3 text-sm">
                  <div className="flex justify-between font-medium">
                    <span>
                      <span className="font-mono">{p.productCode}</span> {p.productName ?? ''}
                    </span>
                    {p.bookingRate && (
                      <span className="text-muted-foreground">
                        booking {fmtPKR(p.bookingRate)}/t
                      </span>
                    )}
                  </div>
                  <table className="mt-2 w-full">
                    <tbody>
                      {p.slabs.map((x) => (
                        <tr key={x.minCollection} className="border-t">
                          <td className="py-1">from {fmtPKR(x.minCollection)}</td>
                          <td className="py-1 text-right tabular-nums">
                            Rs {fmtPKR(x.ratePerBag)}/bag
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              ))}
            </div>
            <p className="mt-3 text-xs text-muted-foreground">
              {sh.status === 'CANCELLED'
                ? `Cancelled by ${sh.cancelledBy} on ${fmtDateTime(sh.cancelledOn)}: ${sh.cancelReason}`
                : sh.incentiveStatus === 'POSTED'
                  ? `Posted on ${fmtDate(sh.incentiveRunOn)} as credit notes to the customers' ledgers.`
                  : sh.incentiveStatus === 'NONE'
                    ? `Worked out on ${fmtDate(sh.incentiveRunOn)}: no customer reached a slab.`
                    : sh.incentiveStatus === 'FAILED'
                      ? `The month-end run failed on ${fmtDate(sh.incentiveRunOn)}: ${sh.incentiveError}`
                      : 'Earned so far below; posted to the ledgers automatically after the valid-to date.'}{' '}
              Entered by {sh.createdBy} on {fmtDateTime(sh.createdOn)}.
            </p>
          </Section>
          {sh.status === 'ACTIVE' && (
            <Section
              title={open ? 'Earned so far' : 'Paid'}
              className="mt-4"
              actions={<span className="font-semibold tabular-nums">{fmtPKR(total)}</span>}
            >
              {lines.length === 0 ? (
                <p className="text-sm text-muted-foreground">No customer has reached a slab.</p>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full min-w-[1000px] text-sm">
                    <thead>
                      <tr className="border-b text-left text-xs text-muted-foreground">
                        <th className="py-2 pr-2">Customer</th>
                        <th className="py-2 pr-2">Product</th>
                        <th className="py-2 pr-2 text-right">Collection</th>
                        <th className="py-2 pr-2 text-right">Cheque returns</th>
                        <th className="py-2 pr-2 text-right">Net</th>
                        <th className="py-2 pr-2 text-right">OC rate/t</th>
                        <th className="py-2 pr-2 text-right">Tons</th>
                        <th className="py-2 pr-2 text-right">Bags</th>
                        <th className="py-2 pr-2 text-right">Slab</th>
                        <th className="py-2 pr-2 text-right">Rs/bag</th>
                        <th className="py-2 pr-2 text-right">Incentive</th>
                        {!open && <th className="py-2">Credit note</th>}
                      </tr>
                    </thead>
                    <tbody>
                      {lines.map((l) => (
                        <tr
                          key={`${l.customerCode}|${l.productCode}`}
                          className="border-b last:border-0"
                        >
                          <td className="py-2 pr-2">
                            <span className="font-mono text-xs">{l.customerCode}</span>{' '}
                            {l.customerName ?? ''}
                          </td>
                          <td className="py-2 pr-2 font-mono">{l.productCode}</td>
                          <td className="py-2 pr-2 text-right tabular-nums">
                            {fmtPKR(l.collection)}
                          </td>
                          <td className="py-2 pr-2 text-right tabular-nums">{fmtPKR(l.returns)}</td>
                          <td className="py-2 pr-2 text-right tabular-nums">{fmtPKR(l.net)}</td>
                          <td className="py-2 pr-2 text-right tabular-nums">
                            {fmtPKR(l.bookingRate)}
                          </td>
                          <td className="py-2 pr-2 text-right tabular-nums">{fmtPKR(l.qty)}</td>
                          <td className="py-2 pr-2 text-right tabular-nums">{fmtPKR(l.bags)}</td>
                          <td className="py-2 pr-2 text-right tabular-nums">
                            {fmtPKR(l.minCollection)}
                          </td>
                          <td className="py-2 pr-2 text-right tabular-nums">
                            {fmtPKR(l.ratePerBag)}
                          </td>
                          <td className="py-2 pr-2 text-right font-medium tabular-nums">
                            {fmtPKR(l.amount)}
                          </td>
                          {!open && (
                            <td className="py-2">
                              {l.noteSrlNo ? (
                                <Link
                                  className="text-primary hover:underline"
                                  href={`/accounts/notes/${sh.brnch}/C/${l.noteSrlNo}`}
                                >
                                  CN {l.noteSrlNo}
                                </Link>
                              ) : (
                                '—'
                              )}
                            </td>
                          )}
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </Section>
          )}
        </>
      )}
      <ReasonDialog
        open={cancelling}
        onOpenChange={setCancelling}
        title={`Cancel deal sheet DIN ${sheetNo}`}
        description="The sheet stays on record as cancelled; no incentive is paid on it. A new sheet can then be entered for the month."
        confirmLabel="Cancel sheet"
        destructive
        onConfirm={async (reason) => {
          await api(`/deal-incentives/${brnch}/${sheetNo}/cancel`, {
            method: 'POST',
            body: { reason },
            headers: { 'if-match': `"${sh.rowVer}"` },
          });
          toast.success('Deal sheet cancelled');
          await refresh();
        }}
      />
    </>
  );
}
